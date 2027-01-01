-- =============================================================================
-- Migration 305: Shift Monitor KPI & Status Filter Exclusivity Fix
-- =============================================================================
-- ROOT CAUSE:
--   _get_today_shift_log_monitor_impl assigns raw row `status` strictly from
--   (log_id, operator_id): 'entered' | 'unassigned' | 'pending'. When an
--   assigned (or unassigned) machine without a log today is in machine health
--   'breakdown' or 'under_maintenance' (or rental status 'under_maintenance'),
--   the UI StatusBadge renders 'Breakdown' / 'Maintenance', yet:
--     1. `get_today_shift_monitor_page` and `_get_today_shift_monitor_summary_impl`
--        counted `status = 'pending'` / `'unassigned'` without excluding
--        breakdown / under_maintenance rows — inflating Pending/Unassigned counts.
--     2. `get_today_shift_monitor_page(p_status => 'pending' | 'unassigned')`
--        matched `d.status = v_status` without excluding breakdown/maintenance,
--        returning Breakdown / Maintenance rows under ?status=pending / unassigned.
--
-- FIX:
--   Align summary counts and p_status filtering in both
--   `get_today_shift_monitor_page` and `_get_today_shift_monitor_summary_impl`
--   with canonical operational precedence:
--     - entered:     has log (d.status = 'entered' / has_log)
--     - breakdown:   machine_health_status = 'breakdown'
--     - maintenance: machine_health_status <> 'breakdown'
--                    AND (machine_health_status = 'under_maintenance'
--                         OR machine_status = 'under_maintenance')
--     - pending:     not entered, operator assigned, NOT breakdown, NOT maintenance
--     - unassigned:  not entered, no operator, NOT breakdown, NOT maintenance
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public._get_today_shift_monitor_summary_impl(
  p_actor_id uuid,
  p_log_date date DEFAULT CURRENT_DATE,
  p_client_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH params AS MATERIALIZED (
    SELECT
      (NOW() AT TIME ZONE 'Asia/Kolkata')::date AS today_ist,
      COALESCE(p_log_date, (NOW() AT TIME ZONE 'Asia/Kolkata')::date) AS target_date,
      COALESCE(
        (SELECT u.role::text FROM public.users u WHERE u.id = p_actor_id)
          IN ('super_admin', 'admin', 'manager'),
        false
      ) AS privileged
  ),
  scope_machines AS MATERIALIZED (
    SELECT m.id
    FROM public.machines m
    CROSS JOIN params p
    WHERE p.privileged
      OR m.current_supervisor_id = p_actor_id
      OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[p_actor_id])
      OR EXISTS (
        SELECT 1 FROM public.client_supervisors cs
        WHERE cs.client_id = m.client_id AND cs.supervisor_id = p_actor_id
      )
  ),
  scope_operators AS MATERIALIZED (
    SELECT u.id AS operator_id
    FROM public.users u
    CROSS JOIN params p
    WHERE p.privileged
      OR EXISTS (SELECT 1 FROM public.user_supervisors us WHERE us.supervisor_id = p_actor_id AND us.user_id = u.id)
      OR u.supervisor_id = p_actor_id
      OR EXISTS (
        SELECT 1
        FROM public.client_operator_assignments coa
        JOIN public.client_supervisors cs ON cs.client_id = coa.client_id
        WHERE coa.operator_id = u.id AND coa.is_active AND cs.supervisor_id = p_actor_id
      )
      OR EXISTS (
        SELECT 1
        FROM public.operator_machine_assignments oma
        JOIN public.machines m ON m.id = oma.machine_id
        WHERE oma.operator_id = u.id
          AND oma.is_active
          AND (m.current_supervisor_id = p_actor_id OR m.supervisor_ids @> ARRAY[p_actor_id])
      )
  ),
  assignments_on_date AS MATERIALIZED (
    SELECT
      oma.id AS assignment_id,
      oma.operator_id,
      oma.machine_id,
      oma.shift_code AS oma_shift_code,
      oma.shift_start_time,
      oma.shift_end_time
    FROM public.operator_machine_assignments oma
    CROSS JOIN params p
    WHERE oma.valid_from <= p.target_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= p.target_date)
      AND (oma.valid_to IS NULL OR oma.valid_from <= oma.valid_to)
      AND (
        oma.is_active = true
        OR p.target_date < p.today_ist
        OR EXISTS (
          SELECT 1 FROM public.machine_hour_logs lg
          WHERE lg.assignment_id = oma.id
            AND lg.log_date = p.target_date
            AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = lg.id)
            AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = lg.id AND r.status = 'rejected')
        )
      )
      AND NOT (
        p.target_date >= p.today_ist
        AND oma.valid_from = oma.valid_to
        AND oma.is_active = false
        AND NOT EXISTS (
          SELECT 1 FROM public.machine_hour_logs lg
          WHERE lg.assignment_id = oma.id
            AND lg.log_date = p.target_date
            AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = lg.id)
            AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = lg.id AND r.status = 'rejected')
        )
      )
  ),
  machines_slim AS MATERIALIZED (
    SELECT
      m.id,
      m.client_id,
      COALESCE(cl.shift_type, 'fixed') AS client_shift_type,
      m.status,
      m.health_status,
      m.current_supervisor_id,
      m.supervisor_ids
    FROM public.machines m
    LEFT JOIN public.clients cl ON cl.id = m.client_id
    WHERE (p_client_id IS NULL OR m.client_id = p_client_id)
  ),
  roster AS MATERIALIZED (
    SELECT a.operator_id, a.machine_id, m.status AS machine_status, m.health_status AS machine_health_status
    FROM assignments_on_date a
    JOIN machines_slim m ON m.id = a.machine_id
    CROSS JOIN params p
    WHERE (
      p.privileged
      OR a.operator_id IN (SELECT operator_id FROM scope_operators)
      OR m.current_supervisor_id = p_actor_id
      OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[p_actor_id])
      OR EXISTS (
        SELECT 1 FROM public.client_supervisors cs
        WHERE cs.client_id = m.client_id AND cs.supervisor_id = p_actor_id
      )
    )
    UNION ALL
    SELECT NULL::uuid, m.id, m.status, m.health_status
    FROM machines_slim m
    CROSS JOIN params p
    WHERE (
        m.status IN ('active', 'rented', 'available', 'under_maintenance')
        OR m.health_status IN ('under_maintenance', 'breakdown')
      )
      AND NOT EXISTS (
        SELECT 1 FROM assignments_on_date a WHERE a.machine_id = m.id
      )
      AND (
        p.privileged
        OR m.current_supervisor_id = p_actor_id
        OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[p_actor_id])
        OR EXISTS (
          SELECT 1 FROM public.client_supervisors cs
          WHERE cs.client_id = m.client_id AND cs.supervisor_id = p_actor_id
        )
      )
  ),
  day_keys AS MATERIALIZED (
    SELECT r.machine_id, r.operator_id
    FROM public.machine_day_rollups r
    CROSS JOIN params p
    WHERE r.log_date = p.target_date
      AND r.active_log_count > 0
    GROUP BY r.machine_id, r.operator_id
  ),
  day_machine_keys AS MATERIALIZED (
    SELECT r.machine_id
    FROM public.machine_day_rollups r
    CROSS JOIN params p
    WHERE r.log_date = p.target_date
      AND r.active_log_count > 0
    GROUP BY r.machine_id
  ),
  scored AS MATERIALIZED (
    SELECT
      r.operator_id,
      r.machine_status,
      r.machine_health_status,
      (dk.machine_id IS NOT NULL OR dm.machine_id IS NOT NULL) AS has_log
    FROM roster r
    LEFT JOIN day_keys dk
      ON r.operator_id IS NOT NULL
     AND dk.machine_id = r.machine_id
     AND dk.operator_id = r.operator_id
    LEFT JOIN day_machine_keys dm
      ON r.operator_id IS NULL AND dm.machine_id = r.machine_id
  )
  SELECT COALESCE(
    jsonb_build_object(
      'total', COUNT(*),
      'entered', COUNT(*) FILTER (WHERE has_log),
      'pending', COUNT(*) FILTER (
        WHERE NOT has_log
          AND operator_id IS NOT NULL
          AND COALESCE(machine_health_status, '') NOT IN ('breakdown', 'under_maintenance')
          AND COALESCE(machine_status, '') <> 'under_maintenance'
      ),
      'unassigned', COUNT(*) FILTER (
        WHERE NOT has_log
          AND operator_id IS NULL
          AND COALESCE(machine_health_status, '') NOT IN ('breakdown', 'under_maintenance')
          AND COALESCE(machine_status, '') <> 'under_maintenance'
      ),
      'breakdown', COUNT(*) FILTER (WHERE machine_health_status = 'breakdown'),
      'maintenance', COUNT(*) FILTER (
        WHERE COALESCE(machine_health_status, '') <> 'breakdown'
          AND (
            machine_health_status = 'under_maintenance'
            OR machine_status = 'under_maintenance'
          )
      )
    ),
    '{"total": 0, "entered": 0, "pending": 0, "unassigned": 0, "breakdown": 0, "maintenance": 0}'::jsonb
  )
  FROM scored;
$function$;

CREATE OR REPLACE FUNCTION public.get_today_shift_monitor_page(
  p_actor_id uuid,
  p_log_date date DEFAULT CURRENT_DATE,
  p_search text DEFAULT NULL::text,
  p_status text DEFAULT 'all'::text,
  p_client_id uuid DEFAULT NULL::uuid,
  p_shift_code text DEFAULT NULL::text,
  p_sort text DEFAULT 'default'::text,
  p_page integer DEFAULT 1,
  p_page_size integer DEFAULT 12
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
DECLARE
  v_today_ist date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_target_date date;
  v_page int;
  v_page_size int;
  v_offset int;
  v_status text;
  v_search text;
  v_shift text;
BEGIN
  PERFORM public.assert_operations_actor(p_actor_id);

  v_target_date := COALESCE(p_log_date, v_today_ist);
  v_page := GREATEST(1, COALESCE(p_page, 1));
  v_page_size := GREATEST(1, LEAST(100, COALESCE(p_page_size, 12)));
  v_offset := (v_page - 1) * v_page_size;
  v_status := LOWER(COALESCE(NULLIF(BTRIM(COALESCE(p_status, '')), ''), 'all'));
  v_search := NULLIF(BTRIM(COALESCE(p_search, '')), '');
  v_shift := NULLIF(UPPER(TRIM(REGEXP_REPLACE(COALESCE(p_shift_code, ''), '^shift\s*', '', 'i'))), '');

  RETURN (
    WITH day AS MATERIALIZED (
      SELECT *
      FROM public._get_today_shift_log_monitor_impl(
        p_actor_id, v_target_date, NULL, p_client_id, NULL, 'default'
      )
    ),
    summary AS (
      SELECT jsonb_build_object(
        'total', COUNT(*),
        'entered', COUNT(*) FILTER (WHERE d.status = 'entered'),
        'pending', COUNT(*) FILTER (
          WHERE d.status = 'pending'
            AND COALESCE(d.machine_health_status, '') NOT IN ('breakdown', 'under_maintenance')
            AND COALESCE(d.machine_status, '') <> 'under_maintenance'
        ),
        'unassigned', COUNT(*) FILTER (
          WHERE d.status = 'unassigned'
            AND COALESCE(d.machine_health_status, '') NOT IN ('breakdown', 'under_maintenance')
            AND COALESCE(d.machine_status, '') <> 'under_maintenance'
        ),
        'breakdown', COUNT(*) FILTER (WHERE d.machine_health_status = 'breakdown'),
        'maintenance', COUNT(*) FILTER (
          WHERE COALESCE(d.machine_health_status, '') <> 'breakdown'
            AND (
              d.machine_health_status = 'under_maintenance'
              OR d.machine_status = 'under_maintenance'
            )
        )
      ) AS s
      FROM day d
    ),
    filtered AS MATERIALIZED (
      SELECT d.*, (COUNT(*) OVER ())::int AS total_count
      FROM day d
      WHERE (
        v_search IS NULL
        OR d.operator_name ILIKE '%' || v_search || '%'
        OR COALESCE(d.operator_phone, '') ILIKE '%' || v_search || '%'
        OR COALESCE(d.operator_employee_id, '') ILIKE '%' || v_search || '%'
        OR d.machine_code ILIKE '%' || v_search || '%'
        OR COALESCE(d.machine_serial_number, '') ILIKE '%' || v_search || '%'
        OR COALESCE(d.machine_model, '') ILIKE '%' || v_search || '%'
        OR COALESCE(d.client_name, '') ILIKE '%' || v_search || '%'
        OR COALESCE(d.client_code, '') ILIKE '%' || v_search || '%'
        OR COALESCE(d.client_city, '') ILIKE '%' || v_search || '%'
        OR COALESCE(d.site_name, '') ILIKE '%' || v_search || '%'
      )
      AND (
        v_shift IS NULL
        OR (v_shift = 'VARIABLE' AND d.client_shift_type = 'variable' AND d.shift_code IS NULL)
        OR UPPER(TRIM(REGEXP_REPLACE(COALESCE(d.shift_code, ''), '^shift\s*', '', 'i'))) = v_shift
      )
      AND (
        v_status = 'all'
        OR (v_status = 'entered' AND d.status = 'entered')
        OR (v_status = 'breakdown' AND d.machine_health_status = 'breakdown')
        OR (
          v_status = 'maintenance'
          AND COALESCE(d.machine_health_status, '') <> 'breakdown'
          AND (
            d.machine_health_status = 'under_maintenance'
            OR d.machine_status = 'under_maintenance'
          )
        )
        OR (
          v_status = 'pending'
          AND d.status = 'pending'
          AND COALESCE(d.machine_health_status, '') NOT IN ('breakdown', 'under_maintenance')
          AND COALESCE(d.machine_status, '') <> 'under_maintenance'
        )
        OR (
          v_status = 'unassigned'
          AND d.status = 'unassigned'
          AND COALESCE(d.machine_health_status, '') NOT IN ('breakdown', 'under_maintenance')
          AND COALESCE(d.machine_status, '') <> 'under_maintenance'
        )
      )
    ),
    paged AS (
      SELECT f.*
      FROM filtered f
      ORDER BY
        CASE WHEN p_sort = 'time_desc' THEN f.shift_start ELSE NULL END DESC NULLS LAST,
        CASE WHEN p_sort = 'time_asc' THEN f.shift_start ELSE NULL END ASC NULLS LAST,
        CASE WHEN p_sort = 'machine_asc' THEN f.machine_code ELSE NULL END ASC,
        CASE WHEN p_sort = 'machine_desc' THEN f.machine_code ELSE NULL END DESC,
        CASE
          WHEN p_sort = 'default' AND f.log_id IS NOT NULL THEN 3
          WHEN p_sort = 'default' AND f.machine_health_status IN ('breakdown', 'under_maintenance') THEN 0
          WHEN p_sort = 'default' AND f.operator_id IS NULL THEN 1
          WHEN p_sort = 'default' THEN 2
          ELSE 0
        END,
        f.shift_start ASC NULLS LAST,
        f.machine_code,
        f.shift_code NULLS LAST
      OFFSET v_offset
      LIMIT v_page_size
    )
    SELECT jsonb_build_object(
      'summary', COALESCE(
        (SELECT s FROM summary),
        '{"total": 0, "entered": 0, "pending": 0, "unassigned": 0, "breakdown": 0, "maintenance": 0}'::jsonb
      ),
      'rows', COALESCE(
        (
          SELECT jsonb_agg(
            (to_jsonb(p) - 'total_count')
            || jsonb_build_object('client_machine_type', COALESCE(c.machine_type, 'fixed'))
          )
          FROM paged p
          LEFT JOIN public.clients c ON c.id = p.client_id
        ),
        '[]'::jsonb
      ),
      'total_count', COALESCE((SELECT total_count FROM filtered LIMIT 1), 0),
      'has_more', (v_offset + v_page_size) < COALESCE((SELECT total_count FROM filtered LIMIT 1), 0),
      'page', v_page,
      'page_size', v_page_size
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public._get_today_shift_monitor_summary_impl(uuid, date, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_today_shift_monitor_summary(uuid, date, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_today_shift_monitor_summary(uuid, date, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_today_shift_monitor_page(uuid, date, text, text, uuid, text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_today_shift_monitor_page(uuid, date, text, text, uuid, text, text, integer, integer) TO authenticated, service_role;

COMMENT ON FUNCTION public._get_today_shift_monitor_summary_impl(uuid, date, uuid) IS
  'Internal 6-metric shift monitor summary implementation (total, entered, pending, unassigned, breakdown, maintenance) excluding breakdown/maintenance from pending/unassigned. Never grant EXECUTE to client roles.';

COMMENT ON FUNCTION public.get_today_shift_monitor_page(uuid, date, text, text, uuid, text, text, integer, integer) IS
  'Single-pass paginated shift monitor roster with 6-metric summary and exclusive pending/unassigned filtering matching StatusBadge precedence.';

NOTIFY pgrst, 'reload schema';

COMMIT;
