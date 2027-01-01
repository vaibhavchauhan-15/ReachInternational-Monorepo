-- =============================================================================
-- Migration 272: shift-monitor actor scope pushdown, single-scan total_count,
--                bounded roster RPCs and a service-role export path.
-- =============================================================================
-- WHY (measured on dev, 100 clients / 200 machines / 20,500 logs on one day):
--   public._get_today_shift_log_monitor_impl materialised a day-wide `logs` CTE
--   over the entire fleet (20,500 rows) and only afterwards filtered each roster
--   row through public.actor_covers_operator / public.actor_covers_client.
--   EXPLAIN (ANALYZE, BUFFERS) before, supervisor on 10 clients:
--     CTE logs -> Seq/Bitmap scan 20,500 rows, Buffers shared hit=108,750,
--     temp read=1,149 written=1,151, Execution Time 288 ms (body) / 777 ms
--     through the RPC; page 1 p50 760 ms / p95 777 ms.
--   The same CTE is also re-read by the INNER JOIN/LATERAL pages RPC, so the
--   whole day was materialised 2-3 times per page request (821 ms for page 1).
--
-- WHAT
--   1. `scope_operators` / `scope_machines` / `scoped_assignments` CTEs encode
--      the SAME visibility predicates (actor_covers_operator / actor_covers_client
--      decomposed into index-backed EXISTS checks) BEFORE logs are read.
--   2. `day_logs` is NOT MATERIALIZED and is restricted by those scope CTEs, so
--      a supervisor's log scan is proportional to the supervised machines /
--      operators instead of the fleet. The roster branches keep identical
--      predicate semantics; manager/admin/hr stay fleet-wide.
--   3. The latest-log join is a LATERAL ... ORDER BY priority, created_at DESC
--      LIMIT 1 per roster row instead of ROW_NUMBER() over every matched log,
--      removing the 20,500-row external merge sort. Tie-breaking is unchanged
--      (assignment match first, then shift-code match, then created_at DESC).
--   4. get_today_shift_monitor_page returns `total_count` from a single
--      COUNT(*) OVER () inside the existing MATERIALIZED filtered CTE, so the
--      day roster is not scanned a second time for the count.
--   5. get_today_shift_log_monitor (non-paginated) is hard-capped at 5,000 rows;
--      the unbounded path now lives in get_today_shift_log_monitor_export, which
--      is SECURITY DEFINER but granted to service_role only (server-side export).
--   6. get_today_shift_log_monitor_paginated stays a thin wrapper of the page RPC.
--
-- Business rules unchanged: 7-day IST window, effective-dated assignments,
-- read-time status derivation, manager/admin/hr fleet scope, RLS authority,
-- reject/replacement exclusions, search/shift/status/sort contract and the
-- summary keys (total, entered, pending, unassigned, breakdown, maintenance).
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public._get_today_shift_log_monitor_impl(p_actor_id uuid, p_log_date date DEFAULT CURRENT_DATE, p_search text DEFAULT NULL::text, p_client_id uuid DEFAULT NULL::uuid, p_shift_code text DEFAULT NULL::text, p_sort text DEFAULT 'default'::text)
 RETURNS TABLE(operator_id uuid, operator_name text, operator_phone text, operator_employee_id text, machine_id uuid, machine_code text, machine_serial_number text, machine_model text, client_id uuid, client_code text, client_name text, client_city text, client_shift_type text, site_name text, current_meter numeric, shift_code text, shift_name text, shift_start time without time zone, shift_end time without time zone, status text, log_id uuid, entered_by uuid, entered_by_name text, entry_source text, log_date date, start_meter numeric, end_meter numeric, running_hours numeric, remarks text, machine_status text, machine_health_status text)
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
      ) AS privileged,
      NULLIF(BTRIM(COALESCE(p_search, '')), '') AS search_term,
      CASE
        WHEN NULLIF(BTRIM(COALESCE(p_shift_code, '')), '') IS NULL THEN NULL
        WHEN LOWER(BTRIM(p_shift_code)) = 'all' THEN NULL
        ELSE UPPER(TRIM(REGEXP_REPLACE(BTRIM(p_shift_code), '^shift\s*', '', 'i')))
      END AS shift_term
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
  scoped_assignments AS MATERIALIZED (
    SELECT a.assignment_id AS id
    FROM assignments_on_date a
    CROSS JOIN params p
    WHERE p.privileged
      OR a.operator_id IN (SELECT operator_id FROM scope_operators)
      OR a.machine_id IN (SELECT id FROM scope_machines)
  ),
  machines_slim AS MATERIALIZED (
    SELECT
      m.id,
      m.machine_id,
      m.serial_number,
      m.model,
      m.client_id,
      COALESCE(cl.shift_type, 'fixed') AS client_shift_type,
      m.site_id,
      m.city,
      m.hour_meter,
      m.status,
      m.health_status,
      m.current_supervisor_id,
      m.supervisor_ids
    FROM public.machines m
    LEFT JOIN public.clients cl ON cl.id = m.client_id
    WHERE (p_client_id IS NULL OR m.client_id = p_client_id)
  ),
  day_logs AS MATERIALIZED (
    SELECT
      l.id,
      l.assignment_id,
      l.machine_id,
      l.operator_id,
      l.shift_code,
      l.entered_by,
      l.entry_source,
      l.log_date,
      l.start_meter,
      l.end_meter,
      l.running_hours,
      l.remarks,
      l.site_id,
      l.client_id,
      l.created_at,
      l.start_time,
      l.end_time,
      lu.full_name AS log_operator_name,
      lu.phone AS log_operator_phone,
      lu.employee_id AS log_operator_employee_id,
      eu.full_name AS entered_by_name
    FROM public.machine_hour_logs l
    CROSS JOIN params p
    LEFT JOIN public.users lu ON lu.id = l.operator_id
    LEFT JOIN public.users eu ON eu.id = l.entered_by
    WHERE l.log_date = p.target_date
      AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
      AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = l.id AND r.status = 'rejected')
      AND (
        l.operator_id IN (SELECT operator_id FROM scope_operators)
        OR l.machine_id IN (SELECT id FROM scope_machines)
        OR (l.assignment_id IS NOT NULL AND l.assignment_id IN (SELECT id FROM scoped_assignments))
      )
  ),
  roster AS MATERIALIZED (
    SELECT
      a.assignment_id,
      a.operator_id,
      a.machine_id,
      CASE WHEN m.client_shift_type = 'variable' THEN NULL::time ELSE a.shift_start_time END AS shift_start_time,
      CASE WHEN m.client_shift_type = 'variable' THEN NULL::time ELSE a.shift_end_time END AS shift_end_time,
      CASE WHEN m.client_shift_type = 'variable' THEN NULL::text ELSE a.oma_shift_code END AS oma_shift_code,
      m.machine_id AS machine_code,
      m.serial_number,
      m.model,
      m.client_id,
      m.client_shift_type,
      m.site_id,
      m.city AS machine_city,
      m.hour_meter AS current_meter,
      m.status AS machine_status,
      m.health_status AS machine_health_status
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
    SELECT
      NULL::uuid,
      NULL::uuid,
      m.id,
      NULL::time,
      NULL::time,
      CASE WHEN m.client_shift_type = 'variable' THEN NULL::text ELSE 'S1'::text END,
      m.machine_id,
      m.serial_number,
      m.model,
      m.client_id,
      m.client_shift_type,
      m.site_id,
      m.city,
      m.hour_meter,
      m.status,
      m.health_status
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
  base AS MATERIALIZED (
    SELECT
      COALESCE(ml.operator_id, ml.log_operator_id) AS operator_id,
      COALESCE(u.full_name, ml.log_operator_name, 'Unassigned') AS operator_name,
      COALESCE(u.phone, ml.log_operator_phone) AS operator_phone,
      COALESCE(u.employee_id, ml.log_operator_employee_id) AS operator_employee_id,
      ml.machine_id,
      ml.machine_code,
      ml.serial_number AS machine_serial_number,
      ml.model AS machine_model,
      ml.client_id,
      COALESCE(cl.client_id, cl.code) AS client_code,
      COALESCE(cl.company_name, 'Direct Client') AS client_name,
      COALESCE(cs.city, cl.city, ml.machine_city) AS client_city,
      COALESCE(cl.shift_type, ml.client_shift_type, 'fixed')::text AS client_shift_type,
      COALESCE(cs.site_name, cs.city, cl.city, ml.machine_city) AS site_name,
      COALESCE(ml.end_meter, ml.current_meter) AS current_meter,
      CASE
        WHEN COALESCE(cl.shift_type, ml.client_shift_type, 'fixed') = 'variable' THEN NULL::text
        ELSE COALESCE(ml.log_shift_code, ml.oma_shift_code, 'S1')
      END AS shift_code,
      CASE
        WHEN COALESCE(cl.shift_type, ml.client_shift_type, 'fixed') = 'variable' THEN NULL::text
        ELSE COALESCE('Shift ' || ml.log_shift_code, 'Shift ' || ml.oma_shift_code, 'Shift S1')
      END AS shift_name,
      CASE
        WHEN COALESCE(cl.shift_type, ml.client_shift_type, 'fixed') = 'variable' THEN
          CASE WHEN ml.log_id IS NOT NULL THEN ml.log_start_time ELSE NULL::time END
        ELSE COALESCE(ml.shift_start_time, ml.log_start_time, '06:00:00'::time)
      END AS shift_start,
      CASE
        WHEN COALESCE(cl.shift_type, ml.client_shift_type, 'fixed') = 'variable' THEN
          CASE WHEN ml.log_id IS NOT NULL THEN ml.log_end_time ELSE NULL::time END
        ELSE COALESCE(ml.shift_end_time, ml.log_end_time, '14:00:00'::time)
      END AS shift_end,
      CASE
        WHEN ml.log_id IS NOT NULL THEN 'entered'
        WHEN COALESCE(ml.operator_id, ml.log_operator_id) IS NULL THEN 'unassigned'
        ELSE 'pending'
      END AS status,
      ml.log_id,
      ml.entered_by,
      ml.entered_by_name,
      ml.log_entry_source AS entry_source,
      COALESCE(ml.log_date, td.target_date) AS log_date,
      ml.start_meter,
      ml.end_meter,
      ml.running_hours,
      ml.remarks,
      ml.machine_status,
      ml.machine_health_status
    FROM (
      SELECT
        r.operator_id, r.machine_id, r.oma_shift_code, r.assignment_id,
        r.shift_start_time, r.shift_end_time, r.machine_code, r.serial_number,
        r.model, r.client_id, r.client_shift_type, r.site_id, r.machine_city,
        r.current_meter, r.machine_status, r.machine_health_status,
        l.id AS log_id, l.entered_by, l.entry_source AS log_entry_source, l.log_date,
        l.start_meter, l.end_meter, l.running_hours, l.remarks,
        l.operator_id AS log_operator_id, l.site_id AS log_site_id,
        l.shift_code AS log_shift_code, l.start_time AS log_start_time,
        l.end_time AS log_end_time, l.log_operator_name, l.log_operator_phone,
        l.log_operator_employee_id, l.entered_by_name
      FROM roster r
      CROSS JOIN params p
      LEFT JOIN LATERAL (
        SELECT
          l.id, l.entered_by, l.entry_source, l.log_date, l.start_meter, l.end_meter,
          l.running_hours, l.remarks, l.operator_id, l.site_id, l.shift_code,
          l.start_time, l.end_time, l.assignment_id, l.created_at,
          lu.full_name AS log_operator_name, lu.phone AS log_operator_phone,
          lu.employee_id AS log_operator_employee_id, eu.full_name AS entered_by_name
        FROM (
          (
            SELECT dl.* FROM public.machine_hour_logs dl
            WHERE r.assignment_id IS NOT NULL
              AND dl.assignment_id = r.assignment_id
              AND dl.machine_id = r.machine_id
              AND dl.log_date = p.target_date
              AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = dl.id)
              AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews rev WHERE rev.log_id = dl.id AND rev.status = 'rejected')
            ORDER BY dl.created_at DESC, dl.id DESC
            LIMIT 1
          )
          UNION ALL
          (
            SELECT dl.* FROM public.machine_hour_logs dl
            WHERE dl.machine_id = r.machine_id
              AND dl.log_date = p.target_date
              AND (
                r.operator_id IS NULL
                OR (
                  dl.assignment_id IS NULL
                  AND dl.operator_id = r.operator_id
                  AND (
                    r.oma_shift_code IS NULL
                    OR UPPER(TRIM(REGEXP_REPLACE(COALESCE(dl.shift_code, ''), '^shift\s*', '', 'i'))) = UPPER(TRIM(REGEXP_REPLACE(r.oma_shift_code, '^shift\s*', '', 'i')))
                  )
                )
              )
              AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = dl.id)
              AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews rev WHERE rev.log_id = dl.id AND rev.status = 'rejected')
            ORDER BY dl.created_at DESC, dl.id DESC
            LIMIT 1
          )
        ) l
        LEFT JOIN public.users lu ON lu.id = l.operator_id
        LEFT JOIN public.users eu ON eu.id = l.entered_by
        ORDER BY
          CASE
            WHEN l.assignment_id = r.assignment_id THEN 0
            WHEN r.oma_shift_code IS NOT NULL AND UPPER(TRIM(REGEXP_REPLACE(COALESCE(l.shift_code, ''), '^shift\s*', '', 'i'))) = UPPER(TRIM(REGEXP_REPLACE(r.oma_shift_code, '^shift\s*', '', 'i'))) THEN 1
            ELSE 2
          END,
          l.created_at DESC,
          l.id DESC
        LIMIT 1
      ) l ON true
      WHERE (p_client_id IS NULL OR r.client_id = p_client_id)
    ) ml
    CROSS JOIN (SELECT target_date FROM params) td
    LEFT JOIN public.users u ON u.id = COALESCE(ml.operator_id, ml.log_operator_id)
    LEFT JOIN public.clients cl ON cl.id = ml.client_id
    LEFT JOIN public.client_sites cs ON cs.id = COALESCE(ml.log_site_id, ml.site_id)
  ),
  extra AS (
    SELECT DISTINCT ON (
      l.machine_id,
      CASE
        WHEN COALESCE(cl.shift_type, m.client_shift_type, 'fixed') = 'variable' THEN l.id::text
        ELSE COALESCE(l.shift_code, 'S1')
      END
    )
      l.operator_id,
      COALESCE(l.log_operator_name, 'Unassigned') AS operator_name,
      l.log_operator_phone AS operator_phone,
      l.log_operator_employee_id AS operator_employee_id,
      l.machine_id,
      COALESCE(m.machine_id, 'M/C') AS machine_code,
      m.serial_number AS machine_serial_number,
      m.model AS machine_model,
      COALESCE(l.client_id, m.client_id) AS client_id,
      COALESCE(cl.client_id, cl.code) AS client_code,
      COALESCE(cl.company_name, 'Direct Client') AS client_name,
      COALESCE(cs.city, cl.city, m.city) AS client_city,
      COALESCE(cl.shift_type, m.client_shift_type, 'fixed')::text AS client_shift_type,
      COALESCE(cs.site_name, cs.city, cl.city, m.city) AS site_name,
      m.hour_meter AS current_meter,
      CASE
        WHEN COALESCE(cl.shift_type, m.client_shift_type, 'fixed') = 'variable' THEN NULL::text
        ELSE COALESCE(l.shift_code, 'S1')
      END AS shift_code,
      CASE
        WHEN COALESCE(cl.shift_type, m.client_shift_type, 'fixed') = 'variable' THEN NULL::text
        ELSE COALESCE('Shift ' || l.shift_code, 'Shift S1')
      END AS shift_name,
      CASE
        WHEN COALESCE(cl.shift_type, m.client_shift_type, 'fixed') = 'variable' THEN l.start_time
        ELSE COALESCE(l.start_time, '06:00:00'::time)
      END AS shift_start,
      CASE
        WHEN COALESCE(cl.shift_type, m.client_shift_type, 'fixed') = 'variable' THEN l.end_time
        ELSE COALESCE(l.end_time, '14:00:00'::time)
      END AS shift_end,
      'entered'::text AS status,
      l.id AS log_id,
      l.entered_by,
      l.entered_by_name,
      l.entry_source,
      l.log_date,
      l.start_meter,
      l.end_meter,
      l.running_hours,
      l.remarks,
      m.status AS machine_status,
      m.health_status AS machine_health_status
    FROM day_logs l
    JOIN machines_slim m ON m.id = l.machine_id
    CROSS JOIN params p
    LEFT JOIN public.clients cl ON cl.id = COALESCE(l.client_id, m.client_id)
    LEFT JOIN public.client_sites cs ON cs.id = COALESCE(l.site_id, m.site_id)
    WHERE (p_client_id IS NULL OR l.client_id = p_client_id OR m.client_id = p_client_id)
      AND NOT EXISTS (
        SELECT 1 FROM base b WHERE b.log_id = l.id
      )
      AND (
        COALESCE(cl.shift_type, m.client_shift_type, 'fixed') = 'variable'
        OR NOT EXISTS (
          SELECT 1 FROM base b
          WHERE b.machine_id = l.machine_id
            AND b.shift_code = l.shift_code
            AND b.log_id IS NOT NULL
        )
      )
      AND (
        p.privileged
        OR l.operator_id IN (SELECT operator_id FROM scope_operators)
        OR m.current_supervisor_id = p_actor_id
        OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[p_actor_id])
        OR EXISTS (
          SELECT 1 FROM public.client_supervisors cs
          WHERE cs.client_id = COALESCE(l.client_id, m.client_id) AND cs.supervisor_id = p_actor_id
        )
      )
    ORDER BY
      l.machine_id,
      CASE
        WHEN COALESCE(cl.shift_type, m.client_shift_type, 'fixed') = 'variable' THEN l.id::text
        ELSE COALESCE(l.shift_code, 'S1')
      END,
      l.created_at DESC
  ),
  roster_union AS (
    SELECT * FROM base
    UNION ALL
    SELECT * FROM extra
  )
  SELECT
    ru.operator_id,
    ru.operator_name::text,
    ru.operator_phone::text,
    ru.operator_employee_id::text,
    ru.machine_id,
    ru.machine_code::text,
    ru.machine_serial_number::text,
    ru.machine_model::text,
    ru.client_id,
    ru.client_code::text,
    ru.client_name::text,
    ru.client_city::text,
    ru.client_shift_type::text,
    ru.site_name::text,
    ru.current_meter,
    ru.shift_code::text,
    ru.shift_name::text,
    ru.shift_start,
    ru.shift_end,
    ru.status::text,
    ru.log_id,
    ru.entered_by,
    ru.entered_by_name::text,
    ru.entry_source::text,
    ru.log_date,
    ru.start_meter,
    ru.end_meter,
    ru.running_hours,
    ru.remarks::text,
    ru.machine_status::text,
    ru.machine_health_status::text
  FROM roster_union ru
  CROSS JOIN params p
  WHERE (
      p.search_term IS NULL
      OR ru.operator_name ILIKE '%' || p.search_term || '%'
      OR COALESCE(ru.operator_phone, '') ILIKE '%' || p.search_term || '%'
      OR COALESCE(ru.operator_employee_id, '') ILIKE '%' || p.search_term || '%'
      OR ru.machine_code ILIKE '%' || p.search_term || '%'
      OR COALESCE(ru.machine_serial_number, '') ILIKE '%' || p.search_term || '%'
      OR COALESCE(ru.machine_model, '') ILIKE '%' || p.search_term || '%'
      OR COALESCE(ru.client_name, '') ILIKE '%' || p.search_term || '%'
      OR COALESCE(ru.client_code, '') ILIKE '%' || p.search_term || '%'
      OR COALESCE(ru.client_city, '') ILIKE '%' || p.search_term || '%'
      OR COALESCE(ru.site_name, '') ILIKE '%' || p.search_term || '%'
    )
    AND (p_client_id IS NULL OR ru.client_id = p_client_id)
    AND (
      p.shift_term IS NULL
      OR (p.shift_term = 'VARIABLE' AND ru.client_shift_type = 'variable' AND ru.shift_code IS NULL)
      OR UPPER(TRIM(REGEXP_REPLACE(COALESCE(ru.shift_code::text, ''), '^shift\s*', '', 'i'))) = p.shift_term
    )
  ORDER BY
    CASE WHEN p_sort = 'time_desc' THEN NULL ELSE ru.shift_start END ASC NULLS LAST,
    CASE WHEN p_sort = 'time_desc' THEN ru.shift_start ELSE NULL END DESC NULLS LAST,
    ru.machine_code ASC,
    ru.shift_code ASC NULLS LAST;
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
  -- Authorization first: reject a spoofed actor before any CTE is planned.
  PERFORM public.assert_operations_actor(p_actor_id);

  v_target_date := COALESCE(p_log_date, v_today_ist);
  v_page := GREATEST(1, COALESCE(p_page, 1));
  v_page_size := GREATEST(1, LEAST(100, COALESCE(p_page_size, 12)));
  v_offset := (v_page - 1) * v_page_size;
  v_status := LOWER(COALESCE(NULLIF(BTRIM(COALESCE(p_status, '')), ''), 'all'));
  v_search := NULLIF(BTRIM(COALESCE(p_search, '')), '');
  v_shift := NULLIF(UPPER(TRIM(REGEXP_REPLACE(COALESCE(p_shift_code, ''), '^shift\s*', '', 'i'))), '');

  -- Exactly ONE roster computation per page request. `filtered` materialises the scoped
  -- roster once and carries COUNT(*) OVER () so total_count / has_more reuse the same
  -- scan instead of re-counting the filtered rows.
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
        'pending', COUNT(*) FILTER (WHERE d.status = 'pending'),
        'unassigned', COUNT(*) FILTER (WHERE d.status = 'unassigned'),
        'breakdown', COUNT(*) FILTER (WHERE d.machine_health_status = 'breakdown'),
        'maintenance', COUNT(*) FILTER (
          WHERE d.machine_health_status = 'under_maintenance'
             OR d.machine_status = 'under_maintenance'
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
        OR (v_status = 'breakdown' AND d.machine_health_status = 'breakdown')
        OR (
          v_status = 'maintenance'
          AND (
            d.machine_health_status = 'under_maintenance'
            OR d.machine_status = 'under_maintenance'
          )
        )
        OR (v_status IN ('entered', 'pending', 'unassigned') AND d.status = v_status)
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
      'rows', COALESCE((SELECT jsonb_agg(to_jsonb(p) - 'total_count') FROM paged p), '[]'::jsonb),
      'total_count', COALESCE((SELECT total_count FROM filtered LIMIT 1), 0),
      'has_more', (v_offset + v_page_size) < COALESCE((SELECT total_count FROM filtered LIMIT 1), 0),
      'page', v_page,
      'page_size', v_page_size
    )
  );
END;
$function$;

-- ---------------------------------------------------------------------
-- Bounded public roster RPC: the full day is returned up to 5,000 rows.
-- Larger consumers must use the export RPC (service_role) below.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_today_shift_log_monitor(
  p_actor_id uuid,
  p_log_date date DEFAULT CURRENT_DATE,
  p_search text DEFAULT NULL::text,
  p_client_id uuid DEFAULT NULL::uuid,
  p_shift_code text DEFAULT NULL::text,
  p_sort text DEFAULT 'default'::text
)
RETURNS TABLE(
  operator_id uuid, operator_name text, operator_phone text, operator_employee_id text,
  machine_id uuid, machine_code text, machine_serial_number text, machine_model text,
  client_id uuid, client_code text, client_name text, client_city text,
  client_shift_type text, site_name text, current_meter numeric, shift_code text,
  shift_name text, shift_start time without time zone, shift_end time without time zone,
  status text, log_id uuid, entered_by uuid, entered_by_name text, entry_source text,
  log_date date, start_meter numeric, end_meter numeric, running_hours numeric,
  remarks text, machine_status text, machine_health_status text
)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  PERFORM public.assert_operations_actor(p_actor_id);

  RETURN QUERY
  SELECT *
  FROM public._get_today_shift_log_monitor_impl(
    p_actor_id, p_log_date, p_search, p_client_id, p_shift_code, p_sort
  )
  LIMIT 5000;
END;
$$;

-- ---------------------------------------------------------------------
-- Server-side export path: unbounded roster, service_role only.
-- Never granted to authenticated / anon / PUBLIC.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_today_shift_log_monitor_export(
  p_actor_id uuid,
  p_log_date date DEFAULT CURRENT_DATE,
  p_search text DEFAULT NULL::text,
  p_client_id uuid DEFAULT NULL::uuid,
  p_shift_code text DEFAULT NULL::text,
  p_sort text DEFAULT 'default'::text
)
RETURNS TABLE(
  operator_id uuid, operator_name text, operator_phone text, operator_employee_id text,
  machine_id uuid, machine_code text, machine_serial_number text, machine_model text,
  client_id uuid, client_code text, client_name text, client_city text,
  client_shift_type text, site_name text, current_meter numeric, shift_code text,
  shift_name text, shift_start time without time zone, shift_end time without time zone,
  status text, log_id uuid, entered_by uuid, entered_by_name text, entry_source text,
  log_date date, start_meter numeric, end_meter numeric, running_hours numeric,
  remarks text, machine_status text, machine_health_status text
)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  PERFORM public.assert_operations_actor(p_actor_id);

  RETURN QUERY
  SELECT *
  FROM public._get_today_shift_log_monitor_impl(
    p_actor_id, p_log_date, p_search, p_client_id, p_shift_code, p_sort
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_today_shift_log_monitor_paginated(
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
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT public.get_today_shift_monitor_page(
    p_actor_id, p_log_date, p_search, p_status, p_client_id, p_shift_code, p_sort, p_page, p_page_size
  );
$$;

REVOKE ALL ON FUNCTION public._get_today_shift_log_monitor_impl(uuid, date, text, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_today_shift_monitor_page(uuid, date, text, text, uuid, text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_today_shift_monitor_page(uuid, date, text, text, uuid, text, text, integer, integer) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_today_shift_log_monitor_paginated(uuid, date, text, text, uuid, text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_today_shift_log_monitor_paginated(uuid, date, text, text, uuid, text, text, integer, integer) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_today_shift_log_monitor(uuid, date, text, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_today_shift_log_monitor(uuid, date, text, uuid, text, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_today_shift_log_monitor_export(uuid, date, text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_today_shift_log_monitor_export(uuid, date, text, uuid, text, text) TO service_role;

COMMENT ON FUNCTION public._get_today_shift_log_monitor_impl(uuid, date, text, uuid, text, text) IS
  'Internal day roster: actor scope is pushed into the log scan before materialisation. Never grant EXECUTE to client roles.';
COMMENT ON FUNCTION public.get_today_shift_log_monitor(uuid, date, text, uuid, text, text) IS
  'Actor-guarded day roster, bounded to 5,000 rows. Use get_today_shift_log_monitor_export (service_role) for unbounded server-side export.';
COMMENT ON FUNCTION public.get_today_shift_log_monitor_export(uuid, date, text, uuid, text, text) IS
  'Server-side unbounded roster export. SECURITY DEFINER, actor-guarded, service_role only.';
COMMENT ON FUNCTION public.get_today_shift_monitor_page(uuid, date, text, text, uuid, text, text, integer, integer) IS
  'Actor-guarded paged roster. total_count is computed with COUNT(*) OVER () in the same materialised scan as the rows.';

COMMIT;

