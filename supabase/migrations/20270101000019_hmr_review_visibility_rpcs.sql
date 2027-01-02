-- =============================================================================
-- Migration: 20270101000019_hmr_review_visibility_rpcs
-- Target: Development (vlmxciuogczumumrwyot)
--
-- 1. Surface is_flagged_for_review, review_status, review_reasons, and
--    review_notes in get_admin_machine_logsheet_data, _get_today_shift_monitor_summary_impl,
--    and get_today_shift_monitor_page (supporting flagged status filter/count).
-- 2. Add scoped get_flagged_machine_log_reviews RPC returning cross-date
--    flagged/approved/rejected logs with chronological prev_log and next_log.
-- =============================================================================
-- ---------------------------------------------------------------------------
-- 4. Update `get_admin_machine_logsheet_data` with Review Columns
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_admin_machine_logsheet_data(
  p_machine_id uuid,
  p_start_date date,
  p_end_date date,
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid          uuid := auth.uid();
  v_actor_id     uuid;
  v_caller_role  text;
  v_caller_stat  text;
  v_machine      RECORD;
  v_client       RECORD;
  v_prev_log     RECORD;
  v_today_ist    date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  IF v_uid IS NOT NULL THEN
    IF p_actor_id IS NOT NULL AND p_actor_id IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'FORBIDDEN: actor claim does not match authenticated user.'
        USING ERRCODE = '42501', DETAIL = 'FORBIDDEN_ACTOR_CLAIM';
    END IF;
    v_actor_id := v_uid;
  ELSIF auth.role() = 'service_role' OR session_user = 'postgres' THEN
    IF p_actor_id IS NULL THEN
      RAISE EXCEPTION 'Authentication required: actor_id must be provided for service execution.'
        USING ERRCODE = '42501';
    END IF;
    v_actor_id := p_actor_id;
  ELSE
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT
    lower(trim(regexp_replace(COALESCE(u.role, ''), '[\s-]+', '_', 'g'))),
    lower(trim(COALESCE(u.status, 'active')))
  INTO v_caller_role, v_caller_stat
  FROM public.users u
  WHERE u.id = v_actor_id;

  IF v_caller_role IS NULL OR v_caller_stat <> 'active' OR v_caller_role NOT IN ('super_admin', 'admin') THEN
    RAISE EXCEPTION 'Forbidden: Only Super Admin or Admin users can access the monthly machine logsheet editor.'
      USING ERRCODE = '42501', DETAIL = 'FORBIDDEN_ADMIN_ONLY';
  END IF;

  IF p_machine_id IS NULL OR p_start_date IS NULL OR p_end_date IS NULL THEN
    RAISE EXCEPTION 'Machine ID, start date, and end date are required.' USING ERRCODE = '22023';
  END IF;

  IF p_start_date > p_end_date THEN
    RAISE EXCEPTION 'Start date (%) must be on or before end date (%).', p_start_date, p_end_date
      USING ERRCODE = '22023';
  END IF;

  IF (p_end_date - p_start_date) > 62 THEN
    RAISE EXCEPTION 'Date range cannot exceed 62 days in a single logsheet view.' USING ERRCODE = '22023';
  END IF;

  SELECT m.id, m.machine_id, m.machine_name, m.model, m.serial_number,
         m.hour_meter, m.status, m.health_status, m.client_id, m.site_id,
         m.city, m.state
  INTO v_machine
  FROM public.machines m
  WHERE m.id = p_machine_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Machine not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_machine.client_id IS NOT NULL THEN
    SELECT c.id, c.code, c.company_name, COALESCE(c.shift_type, 'fixed') AS shift_type,
           COALESCE(c.machine_type, 'fixed') AS machine_type,
           c.city, c.state, COALESCE(c.maintenance_allowance_minutes, 0) AS maintenance_allowance_minutes
    INTO v_client
    FROM public.clients c
    WHERE c.id = v_machine.client_id;
  END IF;

  SELECT l.id, l.log_date, l.end_meter, l.shift_code
  INTO v_prev_log
  FROM public.machine_hour_logs l
  WHERE l.machine_id = p_machine_id
    AND l.log_date < p_start_date
    AND COALESCE(l.is_active_slot, true) = true
    AND l.end_meter IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
    AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = l.id AND r.status = 'rejected')
  ORDER BY
    l.log_date DESC,
    COALESCE(l.end_datetime, (l.log_date::text || ' ' || COALESCE(l.end_time, '00:00:00')::text)::timestamp AT TIME ZONE 'Asia/Kolkata') DESC,
    COALESCE(l.start_datetime, (l.log_date::text || ' ' || COALESCE(l.start_time, '00:00:00')::text)::timestamp AT TIME ZONE 'Asia/Kolkata') DESC,
    l.created_at DESC,
    l.id DESC
  LIMIT 1;

  RETURN jsonb_build_object(
    'today_ist', v_today_ist,
    'machine', jsonb_build_object(
      'id', v_machine.id,
      'machine_id', v_machine.machine_id,
      'machine_name', v_machine.machine_name,
      'model', v_machine.model,
      'serial_number', v_machine.serial_number,
      'hour_meter', COALESCE(v_machine.hour_meter, 0),
      'status', v_machine.status,
      'health_status', v_machine.health_status,
      'client_id', v_machine.client_id,
      'site_id', v_machine.site_id,
      'city', v_machine.city,
      'state', v_machine.state
    ),
    'client', CASE
      WHEN v_client.id IS NOT NULL THEN jsonb_build_object(
        'id', v_client.id,
        'code', v_client.code,
        'company_name', v_client.company_name,
        'shift_type', v_client.shift_type,
        'machine_type', v_client.machine_type,
        'city', v_client.city,
        'state', v_client.state,
        'maintenance_allowance_minutes', v_client.maintenance_allowance_minutes
      )
      ELSE NULL
    END,
    'previous_closing', CASE
      WHEN v_prev_log.id IS NOT NULL THEN jsonb_build_object(
        'log_id', v_prev_log.id,
        'log_date', v_prev_log.log_date,
        'end_meter', v_prev_log.end_meter,
        'shift_code', v_prev_log.shift_code
      )
      ELSE NULL
    END,
    'shift_codes', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', sc.id,
        'code', sc.code,
        'name', sc.name,
        'start_time', to_char(sc.start_time, 'HH24:MI'),
        'end_time', to_char(sc.end_time, 'HH24:MI'),
        'crosses_midnight', sc.crosses_midnight,
        'scheduled_minutes', sc.scheduled_minutes,
        'normal_minutes', sc.normal_minutes,
        'display_order', sc.display_order
      ) ORDER BY sc.display_order ASC, sc.code ASC)
      FROM public.client_shift_codes sc
      WHERE sc.client_id = v_machine.client_id
        AND sc.is_active = true
    ), '[]'::jsonb),
    'client_operators', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', op.id,
          'full_name', op.full_name,
          'employee_id', op.employee_id,
          'role', op.role,
          'status', op.status
        )
        ORDER BY op.full_name ASC, op.employee_id ASC NULLS LAST
      )
      FROM (
        SELECT DISTINCT
          u.id,
          COALESCE(NULLIF(BTRIM(u.full_name), ''), u.email) AS full_name,
          u.employee_id,
          u.role,
          u.status
        FROM public.users u
        WHERE u.role = 'operator'
          AND lower(trim(COALESCE(u.status, 'active'))) = 'active'
          AND (
            (
              v_machine.client_id IS NOT NULL
              AND (
                EXISTS (
                  SELECT 1
                  FROM public.client_operator_assignments coa
                  WHERE coa.client_id = v_machine.client_id
                    AND coa.operator_id = u.id
                    AND coa.is_active = true
                    AND (coa.valid_to IS NULL OR coa.valid_to >= v_today_ist)
                )
                OR EXISTS (
                  SELECT 1
                  FROM public.operator_machine_assignments oma
                  JOIN public.machines cm ON cm.id = oma.machine_id
                  WHERE cm.client_id = v_machine.client_id
                    AND lower(trim(COALESCE(cm.status, ''))) = 'rented'
                    AND oma.operator_id = u.id
                    AND oma.is_active = true
                    AND (oma.valid_to IS NULL OR oma.valid_to >= v_today_ist)
                )
                OR EXISTS (
                  SELECT 1
                  FROM public.machines cm
                  WHERE cm.client_id = v_machine.client_id
                    AND lower(trim(COALESCE(cm.status, ''))) = 'rented'
                    AND (
                      cm.current_operator_id = u.id
                      OR u.id = ANY(COALESCE(cm.operator_ids, '{}'))
                    )
                )
              )
            )
            OR (
              v_machine.client_id IS NULL
              AND (
                EXISTS (
                  SELECT 1
                  FROM public.operator_machine_assignments oma
                  WHERE oma.machine_id = p_machine_id
                    AND oma.operator_id = u.id
                    AND oma.is_active = true
                    AND (oma.valid_to IS NULL OR oma.valid_to >= v_today_ist)
                )
                OR EXISTS (
                  SELECT 1
                  FROM public.machines cm
                  WHERE cm.id = p_machine_id
                    AND (
                      cm.current_operator_id = u.id
                      OR u.id = ANY(COALESCE(cm.operator_ids, '{}'))
                    )
                )
              )
            )
          )
      ) op
    ), '[]'::jsonb),
    'assignments', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', oma.id,
        'operator_id', oma.operator_id,
        'operator_name', COALESCE(NULLIF(BTRIM(u.full_name), ''), u.email),
        'operator_employee_id', u.employee_id,
        'operator_status', u.status,
        'shift_code', oma.shift_code,
        'shift_start_time', CASE WHEN oma.shift_start_time IS NOT NULL THEN to_char(oma.shift_start_time, 'HH24:MI') ELSE NULL END,
        'shift_end_time', CASE WHEN oma.shift_end_time IS NOT NULL THEN to_char(oma.shift_end_time, 'HH24:MI') ELSE NULL END,
        'crosses_midnight', COALESCE(oma.crosses_midnight, false),
        'valid_from', oma.valid_from,
        'valid_to', oma.valid_to,
        'is_active', oma.is_active
      ) ORDER BY oma.valid_from ASC, oma.shift_code ASC NULLS LAST, oma.created_at ASC)
      FROM public.operator_machine_assignments oma
      JOIN public.users u ON u.id = oma.operator_id
      WHERE oma.machine_id = p_machine_id
        AND oma.valid_from <= p_end_date
        AND (oma.valid_to IS NULL OR oma.valid_to >= p_start_date)
    ), '[]'::jsonb),
    'logs', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', l.id,
        'machine_id', l.machine_id,
        'operator_id', l.operator_id,
        'operator_name', COALESCE(NULLIF(BTRIM(op.full_name), ''), op.email),
        'operator_employee_id', op.employee_id,
        'operator_status', op.status,
        'client_id', l.client_id,
        'site_id', l.site_id,
        'assignment_id', l.assignment_id,
        'log_date', l.log_date,
        'end_date', l.end_date,
        'start_time', CASE WHEN l.start_time IS NOT NULL THEN to_char(l.start_time, 'HH24:MI') ELSE NULL END,
        'end_time', CASE WHEN l.end_time IS NOT NULL THEN to_char(l.end_time, 'HH24:MI') ELSE NULL END,
        'start_meter', l.start_meter,
        'end_meter', l.end_meter,
        'running_hours', GREATEST(0, COALESCE(l.running_hours, l.end_meter - l.start_meter)),
        'normal_working_hours', COALESCE(l.normal_working_hours, 0),
        'overtime_hours', COALESCE(l.overtime_hours, 0),
        'ot_basis', COALESCE(l.ot_basis, 'stored'),
        'shift', l.shift,
        'shift_code', l.shift_code,
        'is_breakdown', COALESCE(l.is_breakdown, false),
        'breakdown_start_time', CASE WHEN l.breakdown_start_time IS NOT NULL THEN to_char(l.breakdown_start_time, 'HH24:MI') ELSE NULL END,
        'breakdown_end_time', CASE WHEN l.breakdown_end_time IS NOT NULL THEN to_char(l.breakdown_end_time, 'HH24:MI') ELSE NULL END,
        'breakdown_duration', l.breakdown_duration,
        'breakdown_hours', COALESCE(l.breakdown_hours, 0),
        'breakdown_minutes', COALESCE(l.breakdown_minutes, 0),
        'machine_condition', COALESCE(l.machine_condition, 'good'),
        'is_standby', COALESCE(l.is_standby, false),
        'standby_reason', l.standby_reason,
        'standby_minutes', COALESCE(l.standby_minutes, 0),
        'location', l.location,
        'remarks', l.remarks,
        'entered_by', l.entered_by,
        'entered_by_name', COALESCE(NULLIF(BTRIM(eb.full_name), ''), eb.email),
        'entry_source', l.entry_source,
        'conflict_flag', COALESCE(l.conflict_flag, false),
        'conflict_status', l.conflict_status,
        'created_at', l.created_at,
        'review_status', rev.status,
        'review_reasons', COALESCE(rev.flagged_reasons, '{}'::text[]),
        'review_notes', rev.review_notes
      ) ORDER BY l.log_date ASC, l.start_datetime ASC NULLS LAST, l.shift_code ASC NULLS LAST, l.created_at ASC, l.id ASC)
      FROM public.machine_hour_logs l
      LEFT JOIN public.users op ON op.id = l.operator_id
      LEFT JOIN public.users eb ON eb.id = l.entered_by
      LEFT JOIN public.machine_log_reviews rev ON rev.log_id = l.id
      WHERE l.machine_id = p_machine_id
        AND l.log_date BETWEEN p_start_date AND p_end_date
        AND COALESCE(l.is_active_slot, true) = true
        AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
        AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = l.id AND r.status = 'rejected')
    ), '[]'::jsonb)
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Monitor Read RPCs (`summary` + `page` with Review Columns & `'flagged'` filter)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._get_today_shift_monitor_summary_impl(
  p_actor_id uuid,
  p_log_date date DEFAULT ((now() AT TIME ZONE 'Asia/Kolkata'::text))::date,
  p_client_id uuid DEFAULT NULL::uuid,
  p_end_date date DEFAULT NULL::date
)
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  WITH params AS MATERIALIZED (
    SELECT
      (NOW() AT TIME ZONE 'Asia/Kolkata')::date AS today_ist,
      COALESCE(p_log_date, (NOW() AT TIME ZONE 'Asia/Kolkata')::date) AS start_date,
      LEAST(
        GREATEST(
          COALESCE(p_end_date, COALESCE(p_log_date, (NOW() AT TIME ZONE 'Asia/Kolkata')::date)),
          COALESCE(p_log_date, (NOW() AT TIME ZONE 'Asia/Kolkata')::date)
        ),
        COALESCE(p_log_date, (NOW() AT TIME ZONE 'Asia/Kolkata')::date) + 30
      ) AS end_date,
      COALESCE(
        (SELECT u.role::text FROM public.users u WHERE u.id = p_actor_id)
          IN ('super_admin', 'admin', 'manager'),
        false
      ) AS privileged
  ),
  days AS MATERIALIZED (
    SELECT gs::date AS target_date
    FROM params p,
      generate_series(p.start_date::timestamp, p.end_date::timestamp, interval '1 day') AS gs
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
      d.target_date, oma.id AS assignment_id, oma.operator_id, oma.machine_id,
      oma.shift_code AS oma_shift_code, oma.shift_start_time, oma.shift_end_time
    FROM days d
    JOIN public.operator_machine_assignments oma
      ON oma.valid_from <= d.target_date
     AND (oma.valid_to IS NULL OR oma.valid_to >= d.target_date)
     AND (oma.valid_to IS NULL OR oma.valid_from <= oma.valid_to)
    CROSS JOIN params p
    WHERE (
        oma.is_active = true
        OR d.target_date < p.today_ist
        OR EXISTS (
          SELECT 1 FROM public.machine_hour_logs lg
          WHERE lg.assignment_id = oma.id AND lg.log_date = d.target_date
            AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = lg.id)
            AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = lg.id AND r.status = 'rejected')
        )
      )
      AND NOT (
        d.target_date >= p.today_ist
        AND oma.valid_from = oma.valid_to
        AND oma.is_active = false
        AND NOT EXISTS (
          SELECT 1 FROM public.machine_hour_logs lg
          WHERE lg.assignment_id = oma.id AND lg.log_date = d.target_date
            AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = lg.id)
            AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = lg.id AND r.status = 'rejected')
        )
      )
  ),
  machines_slim AS MATERIALIZED (
    SELECT
      m.id, m.client_id, COALESCE(cl.shift_type, 'fixed') AS client_shift_type,
      m.status, m.health_status, m.current_supervisor_id, m.supervisor_ids
    FROM public.machines m
    LEFT JOIN public.clients cl ON cl.id = m.client_id
    WHERE (p_client_id IS NULL OR m.client_id = p_client_id)
  ),
  roster AS MATERIALIZED (
    SELECT a.target_date, a.operator_id, a.machine_id, m.status AS machine_status, m.health_status AS machine_health_status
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
    SELECT d.target_date, NULL::uuid, m.id, m.status, m.health_status
    FROM days d
    CROSS JOIN machines_slim m
    CROSS JOIN params p
    WHERE (
        m.status IN ('active', 'rented', 'available', 'under_maintenance')
        OR m.health_status IN ('under_maintenance', 'breakdown')
      )
      AND NOT EXISTS (
        SELECT 1 FROM assignments_on_date a
        WHERE a.machine_id = m.id AND a.target_date = d.target_date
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
    SELECT r.log_date, r.machine_id, r.operator_id
    FROM public.machine_day_rollups r
    CROSS JOIN params p
    WHERE r.log_date BETWEEN p.start_date AND p.end_date AND r.active_log_count > 0
    GROUP BY r.log_date, r.machine_id, r.operator_id
  ),
  day_machine_keys AS MATERIALIZED (
    SELECT r.log_date, r.machine_id
    FROM public.machine_day_rollups r
    CROSS JOIN params p
    WHERE r.log_date BETWEEN p.start_date AND p.end_date AND r.active_log_count > 0
    GROUP BY r.log_date, r.machine_id
  ),
  flagged_count AS (
    SELECT COUNT(DISTINCT l.id)::bigint AS cnt
    FROM public.machine_hour_logs l
    JOIN public.machine_log_reviews r
      ON r.log_id = l.id
     AND r.status = 'flagged'
     AND COALESCE(array_length(r.flagged_reasons, 1), 0) > 0
    JOIN machines_slim m ON m.id = l.machine_id
    CROSS JOIN params p
    WHERE l.log_date BETWEEN p.start_date AND p.end_date
      AND COALESCE(l.is_active_slot, true) = true
      AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
      AND (
        p.privileged
        OR l.operator_id IN (SELECT operator_id FROM scope_operators)
        OR m.id IN (SELECT id FROM scope_machines)
      )
  ),
  scored AS MATERIALIZED (
    SELECT
      r.operator_id, r.machine_status, r.machine_health_status,
      (dk.machine_id IS NOT NULL OR dm.machine_id IS NOT NULL) AS has_log
    FROM roster r
    LEFT JOIN day_keys dk
      ON r.operator_id IS NOT NULL AND dk.log_date = r.target_date
     AND dk.machine_id = r.machine_id AND dk.operator_id = r.operator_id
    LEFT JOIN day_machine_keys dm
      ON r.operator_id IS NULL AND dm.log_date = r.target_date
     AND dm.machine_id = r.machine_id
  )
  SELECT COALESCE(
    jsonb_build_object(
      'total', COUNT(*),
      'entered', COUNT(*) FILTER (WHERE has_log),
      'pending', COUNT(*) FILTER (
        WHERE NOT has_log AND operator_id IS NOT NULL
          AND COALESCE(machine_health_status, '') NOT IN ('breakdown', 'under_maintenance')
          AND COALESCE(machine_status, '') <> 'under_maintenance'
      ),
      'unassigned', COUNT(*) FILTER (
        WHERE NOT has_log AND operator_id IS NULL
          AND COALESCE(machine_health_status, '') NOT IN ('breakdown', 'under_maintenance')
          AND COALESCE(machine_status, '') <> 'under_maintenance'
      ),
      'breakdown', COUNT(*) FILTER (WHERE machine_health_status = 'breakdown'),
      'maintenance', COUNT(*) FILTER (
        WHERE COALESCE(machine_health_status, '') <> 'breakdown'
          AND (machine_health_status = 'under_maintenance' OR machine_status = 'under_maintenance')
      ),
      'flagged', COALESCE((SELECT cnt FROM flagged_count), 0)
    ),
    '{"total": 0, "entered": 0, "pending": 0, "unassigned": 0, "breakdown": 0, "maintenance": 0, "flagged": 0}'::jsonb
  )
  FROM scored;
$$;

CREATE OR REPLACE FUNCTION public.get_today_shift_monitor_page(
  p_actor_id uuid,
  p_log_date date DEFAULT ((now() AT TIME ZONE 'Asia/Kolkata'::text))::date,
  p_search text DEFAULT NULL::text,
  p_status text DEFAULT 'all'::text,
  p_client_id uuid DEFAULT NULL::uuid,
  p_shift_code text DEFAULT NULL::text,
  p_sort text DEFAULT 'default'::text,
  p_page integer DEFAULT 1,
  p_page_size integer DEFAULT 12,
  p_end_date date DEFAULT NULL::date
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
#variable_conflict use_column
DECLARE
  v_today_ist date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_start_date date;
  v_end_date date;
  v_page int;
  v_page_size int;
  v_offset int;
  v_status text;
  v_search text;
  v_search_tokens text[];
  v_shift text;
BEGIN
  PERFORM public.assert_operations_actor(p_actor_id);

  v_start_date := COALESCE(p_log_date, v_today_ist);
  v_end_date := COALESCE(p_end_date, v_start_date);

  IF v_end_date < v_start_date THEN
    RAISE EXCEPTION 'INVALID_DATE_RANGE: End date (%) cannot precede start date (%).', v_end_date, v_start_date
      USING ERRCODE = '22023';
  END IF;
  IF (v_end_date - v_start_date) > 30 THEN
    RAISE EXCEPTION 'DATE_RANGE_LIMIT_EXCEEDED: Date range cannot exceed 31 days in Shift Monitor.'
      USING ERRCODE = '22023';
  END IF;

  v_page := GREATEST(1, COALESCE(p_page, 1));
  v_page_size := GREATEST(1, LEAST(100, COALESCE(p_page_size, 12)));
  v_offset := (v_page - 1) * v_page_size;
  v_status := LOWER(COALESCE(NULLIF(BTRIM(COALESCE(p_status, '')), ''), 'all'));
  v_search := NULLIF(
    BTRIM(REGEXP_REPLACE(LOWER(COALESCE(p_search, '')), '\s+', ' ', 'g')),
    ''
  );
  IF v_search IS NOT NULL THEN
    v_search_tokens := string_to_array(v_search, ' ');
  END IF;
  v_shift := NULLIF(UPPER(TRIM(REGEXP_REPLACE(COALESCE(p_shift_code, ''), '^shift\s*', '', 'i'))), '');

  RETURN (
    WITH day AS MATERIALIZED (
      SELECT
        dr.*,
        (rev.id IS NOT NULL AND rev.status = 'flagged' AND COALESCE(array_length(rev.flagged_reasons, 1), 0) > 0) AS is_flagged_for_review,
        rev.status AS review_status,
        COALESCE(rev.flagged_reasons, '{}'::text[]) AS review_reasons,
        rev.review_notes
      FROM public._get_today_shift_log_monitor_impl(
        p_actor_id, v_start_date, NULL, p_client_id, NULL, 'default', v_end_date
      ) dr
      LEFT JOIN public.machine_log_reviews rev ON rev.log_id = dr.log_id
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
            AND (d.machine_health_status = 'under_maintenance' OR d.machine_status = 'under_maintenance')
        ),
        'flagged', COUNT(*) FILTER (WHERE d.is_flagged_for_review)
      ) AS s
      FROM day d
    ),
    filtered AS MATERIALIZED (
      SELECT d.*, (COUNT(*) OVER ())::int AS total_count
      FROM day d
      WHERE (
        v_search_tokens IS NULL
        OR NOT EXISTS (
          SELECT 1
          FROM unnest(v_search_tokens) AS tok
          WHERE POSITION(
            tok IN LOWER(
              CONCAT_WS(
                ' ', d.operator_name, d.operator_phone,
                NULLIF(REGEXP_REPLACE(COALESCE(d.operator_phone, ''), '\D', '', 'g'), ''),
                d.operator_employee_id, d.machine_code, d.machine_serial_number,
                d.machine_model, d.client_name, d.client_code, d.client_city, d.site_name
              )
            )
          ) = 0
        )
      )
      AND (
        v_shift IS NULL
        OR (v_shift = 'VARIABLE' AND d.client_shift_type = 'variable' AND d.shift_code IS NULL)
        OR UPPER(TRIM(REGEXP_REPLACE(COALESCE(d.shift_code, ''), '^shift\s*', '', 'i'))) = v_shift
      )
      AND (
        v_status = 'all'
        OR (v_status = 'entered' AND d.status = 'entered')
        OR (v_status = 'flagged' AND d.is_flagged_for_review = true)
        OR (v_status = 'breakdown' AND d.machine_health_status = 'breakdown')
        OR (
          v_status = 'maintenance'
          AND COALESCE(d.machine_health_status, '') <> 'breakdown'
          AND (d.machine_health_status = 'under_maintenance' OR d.machine_status = 'under_maintenance')
        )
        OR (
          v_status = 'pending' AND d.status = 'pending'
          AND COALESCE(d.machine_health_status, '') NOT IN ('breakdown', 'under_maintenance')
          AND COALESCE(d.machine_status, '') <> 'under_maintenance'
        )
        OR (
          v_status = 'unassigned' AND d.status = 'unassigned'
          AND COALESCE(d.machine_health_status, '') NOT IN ('breakdown', 'under_maintenance')
          AND COALESCE(d.machine_status, '') <> 'under_maintenance'
        )
      )
    ),
    paged AS (
      SELECT
        f.*,
        ROW_NUMBER() OVER (
          ORDER BY
            CASE WHEN v_end_date > v_start_date THEN f.log_date ELSE NULL END DESC NULLS LAST,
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
            f.shift_start ASC NULLS LAST, f.machine_code, f.shift_code NULLS LAST
        ) AS rn
      FROM filtered f
      ORDER BY rn
      OFFSET v_offset
      LIMIT v_page_size
    )
    SELECT jsonb_build_object(
      'summary', COALESCE(
        (SELECT s FROM summary),
        '{"total": 0, "entered": 0, "pending": 0, "unassigned": 0, "breakdown": 0, "maintenance": 0, "flagged": 0}'::jsonb
      ),
      'rows', COALESCE(
        (
          SELECT jsonb_agg(
            (to_jsonb(p) - 'total_count' - 'rn')
            || jsonb_build_object('client_machine_type', COALESCE(c.machine_type, 'fixed'))
            ORDER BY p.rn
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
$$;

-- ---------------------------------------------------------------------------
-- 6. Cross-Date Scoped Flagged Reviews RPC
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_flagged_machine_log_reviews(
  p_actor_id uuid DEFAULT NULL,
  p_status text DEFAULT 'flagged',
  p_machine_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 100
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid        uuid := auth.uid();
  v_actor_id   uuid;
  v_role       text;
  v_status     text := LOWER(COALESCE(NULLIF(BTRIM(p_status), ''), 'flagged'));
  v_limit      integer := LEAST(GREATEST(COALESCE(p_limit, 100), 1), 200);
  v_privileged boolean := false;
  v_counts     jsonb;
  v_rows       jsonb;
BEGIN
  IF v_uid IS NOT NULL AND p_actor_id IS NOT NULL AND p_actor_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN: actor claim does not match authenticated user.'
      USING ERRCODE = '42501', DETAIL = 'FORBIDDEN_ACTOR_CLAIM';
  END IF;

  v_actor_id := COALESCE(v_uid, p_actor_id);
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT lower(trim(regexp_replace(COALESCE(u.role, ''), '[\s-]+', '_', 'g')))
  INTO v_role
  FROM public.users u
  WHERE u.id = v_actor_id AND lower(trim(COALESCE(u.status, 'active'))) = 'active';

  IF v_role IS NULL OR v_role NOT IN ('super_admin', 'admin', 'manager', 'supervisor') THEN
    RAISE EXCEPTION 'Forbidden: Only supervisors, managers, and administrators can view flagged shift log reviews.'
      USING ERRCODE = '42501';
  END IF;

  IF v_status NOT IN ('flagged', 'approved', 'rejected', 'all') THEN
    v_status := 'flagged';
  END IF;

  v_privileged := (v_role IN ('super_admin', 'admin', 'manager'));

  WITH scoped_reviews AS MATERIALIZED (
    SELECT
      r.id AS review_id,
      r.log_id,
      r.status AS review_status,
      COALESCE(r.flagged_reasons, '{}'::text[]) AS flagged_reasons,
      r.review_notes,
      r.reviewed_by,
      r.reviewed_at,
      r.created_at AS flagged_at,
      r.updated_at AS review_updated_at,
      l.machine_id,
      l.operator_id,
      l.client_id,
      l.site_id,
      l.log_date,
      l.end_date,
      l.start_time,
      l.end_time,
      l.start_datetime,
      l.end_datetime,
      l.start_meter,
      l.end_meter,
      GREATEST(0, COALESCE(l.running_hours, l.end_meter - l.start_meter)) AS running_hours,
      l.overtime_hours,
      l.shift,
      l.shift_code,
      COALESCE(l.is_breakdown, false) AS is_breakdown,
      COALESCE(l.breakdown_minutes, 0) AS breakdown_minutes,
      COALESCE(l.is_standby, false) AS is_standby,
      l.standby_reason,
      l.entered_by,
      l.entry_source,
      m.machine_id AS machine_code,
      m.model AS machine_model,
      m.serial_number AS machine_serial_number,
      COALESCE(c.company_name, 'Direct Client') AS client_name,
      COALESCE(c.shift_type, 'fixed') AS client_shift_type,
      COALESCE(NULLIF(BTRIM(op.full_name), ''), op.email, 'Operator') AS operator_name,
      op.employee_id AS operator_employee_id,
      COALESCE(NULLIF(BTRIM(eb.full_name), ''), eb.email) AS entered_by_name,
      COALESCE(NULLIF(BTRIM(rv.full_name), ''), rv.email) AS reviewed_by_name,
      COALESCE(
        l.start_datetime,
        (l.log_date::text || ' ' || COALESCE(l.start_time, '00:00:00')::text)::timestamp AT TIME ZONE 'Asia/Kolkata'
      ) AS eff_start_ts,
      COALESCE(
        l.end_datetime,
        (COALESCE(l.end_date, l.log_date)::text || ' ' || COALESCE(l.end_time, '00:00:00')::text)::timestamp AT TIME ZONE 'Asia/Kolkata'
      ) AS eff_end_ts
    FROM public.machine_log_reviews r
    JOIN public.machine_hour_logs l ON l.id = r.log_id
    JOIN public.machines m ON m.id = l.machine_id
    LEFT JOIN public.clients c ON c.id = COALESCE(l.client_id, m.client_id)
    LEFT JOIN public.users op ON op.id = l.operator_id
    LEFT JOIN public.users eb ON eb.id = l.entered_by
    LEFT JOIN public.users rv ON rv.id = r.reviewed_by
    WHERE NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
      AND (p_machine_id IS NULL OR l.machine_id = p_machine_id)
      AND (
        r.status <> 'flagged'
        OR COALESCE(array_length(r.flagged_reasons, 1), 0) > 0
      )
      AND (
        v_privileged
        OR public.is_operator_under_supervisor(v_actor_id, l.operator_id)
        OR m.current_supervisor_id = v_actor_id
        OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[v_actor_id])
        OR (
          m.client_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM public.client_supervisors cs
            WHERE cs.client_id = m.client_id AND cs.supervisor_id = v_actor_id
          )
        )
      )
  ),
  counts AS (
    SELECT jsonb_build_object(
      'flagged', COUNT(*) FILTER (WHERE review_status = 'flagged'),
      'approved', COUNT(*) FILTER (WHERE review_status = 'approved'),
      'rejected', COUNT(*) FILTER (WHERE review_status = 'rejected'),
      'all', COUNT(*)
    ) AS c
    FROM scoped_reviews
  ),
  selected AS (
    SELECT sr.*
    FROM scoped_reviews sr
    WHERE v_status = 'all' OR sr.review_status = v_status
    ORDER BY
      CASE WHEN sr.review_status = 'flagged' THEN 0 ELSE 1 END ASC,
      sr.log_date DESC,
      sr.eff_start_ts DESC,
      sr.flagged_at DESC
    LIMIT v_limit
  ),
  enriched AS (
    SELECT
      s.*,
      prev_l.id AS prev_log_id,
      prev_l.log_date AS prev_log_date,
      prev_l.shift_code AS prev_shift_code,
      prev_l.end_meter AS prev_end_meter,
      next_l.id AS next_log_id,
      next_l.log_date AS next_log_date,
      next_l.shift_code AS next_shift_code,
      next_l.start_meter AS next_start_meter
    FROM selected s
    LEFT JOIN LATERAL (
      SELECT pl.id, pl.log_date, pl.shift_code, pl.end_meter
      FROM public.machine_hour_logs pl
      WHERE pl.machine_id = s.machine_id
        AND pl.id <> s.log_id
        AND COALESCE(pl.is_active_slot, true) = true
        AND pl.end_meter IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = pl.id)
        AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews rej WHERE rej.log_id = pl.id AND rej.status = 'rejected')
        AND COALESCE(
              pl.start_datetime,
              (pl.log_date::text || ' ' || COALESCE(pl.start_time, '00:00:00')::text)::timestamp AT TIME ZONE 'Asia/Kolkata'
            ) < s.eff_start_ts
      ORDER BY
        COALESCE(pl.start_datetime, (pl.log_date::text || ' ' || COALESCE(pl.start_time, '00:00:00')::text)::timestamp AT TIME ZONE 'Asia/Kolkata') DESC,
        COALESCE(pl.end_datetime, (COALESCE(pl.end_date, pl.log_date)::text || ' ' || COALESCE(pl.end_time, '00:00:00')::text)::timestamp AT TIME ZONE 'Asia/Kolkata') DESC,
        pl.log_date DESC,
        pl.created_at DESC,
        pl.id DESC
      LIMIT 1
    ) prev_l ON true
    LEFT JOIN LATERAL (
      SELECT nl.id, nl.log_date, nl.shift_code, nl.start_meter
      FROM public.machine_hour_logs nl
      WHERE nl.machine_id = s.machine_id
        AND nl.id <> s.log_id
        AND COALESCE(nl.is_active_slot, true) = true
        AND nl.start_meter IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = nl.id)
        AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews rej WHERE rej.log_id = nl.id AND rej.status = 'rejected')
        AND COALESCE(
              nl.start_datetime,
              (nl.log_date::text || ' ' || COALESCE(nl.start_time, '00:00:00')::text)::timestamp AT TIME ZONE 'Asia/Kolkata'
            ) > s.eff_start_ts
      ORDER BY
        COALESCE(nl.start_datetime, (nl.log_date::text || ' ' || COALESCE(nl.start_time, '00:00:00')::text)::timestamp AT TIME ZONE 'Asia/Kolkata') ASC,
        COALESCE(nl.end_datetime, (COALESCE(nl.end_date, nl.log_date)::text || ' ' || COALESCE(nl.end_time, '00:00:00')::text)::timestamp AT TIME ZONE 'Asia/Kolkata') ASC,
        nl.log_date ASC,
        nl.created_at ASC,
        nl.id ASC
      LIMIT 1
    ) next_l ON true
  )
  SELECT
    COALESCE((SELECT c FROM counts), '{"flagged":0,"approved":0,"rejected":0,"all":0}'::jsonb),
    COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'review_id', e.review_id,
          'log_id', e.log_id,
          'status', e.review_status,
          'flagged_reasons', e.flagged_reasons,
          'review_notes', e.review_notes,
          'reviewed_by', e.reviewed_by,
          'reviewed_by_name', e.reviewed_by_name,
          'reviewed_at', e.reviewed_at,
          'flagged_at', e.flagged_at,
          'machine_id', e.machine_id,
          'machine_code', e.machine_code,
          'machine_model', e.machine_model,
          'machine_serial_number', e.machine_serial_number,
          'client_id', e.client_id,
          'client_name', e.client_name,
          'client_shift_type', e.client_shift_type,
          'operator_id', e.operator_id,
          'operator_name', e.operator_name,
          'operator_employee_id', e.operator_employee_id,
          'log_date', e.log_date,
          'end_date', e.end_date,
          'start_time', CASE WHEN e.start_time IS NOT NULL THEN to_char(e.start_time, 'HH24:MI') ELSE NULL END,
          'end_time', CASE WHEN e.end_time IS NOT NULL THEN to_char(e.end_time, 'HH24:MI') ELSE NULL END,
          'shift', e.shift,
          'shift_code', e.shift_code,
          'start_meter', e.start_meter,
          'end_meter', e.end_meter,
          'running_hours', e.running_hours,
          'overtime_hours', COALESCE(e.overtime_hours, 0),
          'is_breakdown', e.is_breakdown,
          'breakdown_minutes', e.breakdown_minutes,
          'is_standby', e.is_standby,
          'standby_reason', e.standby_reason,
          'entered_by_name', e.entered_by_name,
          'entry_source', e.entry_source,
          'prev_log', CASE WHEN e.prev_log_id IS NOT NULL THEN jsonb_build_object(
            'id', e.prev_log_id,
            'log_date', e.prev_log_date,
            'shift_code', e.prev_shift_code,
            'end_meter', e.prev_end_meter
          ) ELSE NULL END,
          'next_log', CASE WHEN e.next_log_id IS NOT NULL THEN jsonb_build_object(
            'id', e.next_log_id,
            'log_date', e.next_log_date,
            'shift_code', e.next_shift_code,
            'start_meter', e.next_start_meter
          ) ELSE NULL END,
          'prev_gap_hours', CASE WHEN e.prev_end_meter IS NOT NULL AND e.start_meter IS NOT NULL THEN ROUND((e.start_meter - e.prev_end_meter)::numeric, 2) ELSE NULL END,
          'next_gap_hours', CASE WHEN e.next_start_meter IS NOT NULL AND e.end_meter IS NOT NULL THEN ROUND((e.next_start_meter - e.end_meter)::numeric, 2) ELSE NULL END
        )
        ORDER BY
          CASE WHEN e.review_status = 'flagged' THEN 0 ELSE 1 END ASC,
          e.log_date DESC,
          e.eff_start_ts DESC,
          e.flagged_at DESC
      )
      FROM enriched e
    ), '[]'::jsonb)
  INTO v_counts, v_rows;

  RETURN jsonb_build_object(
    'counts', v_counts,
    'rows', v_rows
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_flagged_machine_log_reviews(uuid, text, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_flagged_machine_log_reviews(uuid, text, uuid, integer) TO authenticated, service_role;
