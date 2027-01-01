-- =============================================================================
-- Migration 318: Operations Shift Monitor Custom Date Range Support (<= 31 Days)
-- =============================================================================
-- WHY:
--   `/operations` (Today's Shift Logs) previously accepted only a single
--   `p_log_date date`. Redesigning `<CustomDatePicker>` to support both Single
--   Date and Custom Date Range requires the Monitor RPC family to accept an
--   optional trailing `p_end_date date DEFAULT NULL` parameter while keeping
--   single-day behavior (`p_end_date IS NULL` or `p_end_date = p_log_date`)
--   100% identical in SQL logic, output schema, and security grants.
--
-- SAFETY:
--   - Drops prior overloaded signatures before recreating inside one transaction
--     so PostgREST never hits PGRST203 overload ambiguity.
--   - Enforces max 31 inclusive days (`p_end_date - p_log_date <= 30`) and
--     non-inverted ordering (`p_end_date >= p_log_date`) at the DB boundary.
--   - Preserves strict RBAC (`assert_operations_actor`, supervisor scoping) and
--     Migration 294 / 305 REVOKE/GRANT boundaries.
-- =============================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.get_today_shift_log_monitor_paginated(uuid, date, text, text, uuid, text, text, integer, integer);
DROP FUNCTION IF EXISTS public.get_today_shift_monitor_page(uuid, date, text, text, uuid, text, text, integer, integer);
DROP FUNCTION IF EXISTS public.get_today_shift_log_monitor(uuid, date, text, uuid, text, text);
DROP FUNCTION IF EXISTS public.get_today_shift_log_monitor_export(uuid, date, text, uuid, text, text);
DROP FUNCTION IF EXISTS public._get_today_shift_log_monitor_impl(uuid, date, text, uuid, text, text);
DROP FUNCTION IF EXISTS public.get_today_shift_monitor_summary(uuid, date, uuid);
DROP FUNCTION IF EXISTS public._get_today_shift_monitor_summary_impl(uuid, date, uuid);

-- ---------------------------------------------------------------------------
-- 1. Internal roster implementation supporting 1..31 day inclusive windows
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._get_today_shift_log_monitor_impl(
  p_actor_id uuid,
  p_log_date date DEFAULT CURRENT_DATE,
  p_search text DEFAULT NULL::text,
  p_client_id uuid DEFAULT NULL::uuid,
  p_shift_code text DEFAULT NULL::text,
  p_sort text DEFAULT 'default'::text,
  p_end_date date DEFAULT NULL::date
)
RETURNS TABLE(
  operator_id uuid,
  operator_name text,
  operator_phone text,
  operator_employee_id text,
  machine_id uuid,
  machine_code text,
  machine_serial_number text,
  machine_model text,
  client_id uuid,
  client_code text,
  client_name text,
  client_city text,
  client_shift_type text,
  site_name text,
  current_meter numeric,
  shift_code text,
  shift_name text,
  shift_start time without time zone,
  shift_end time without time zone,
  status text,
  log_id uuid,
  entered_by uuid,
  entered_by_name text,
  entry_source text,
  log_date date,
  start_meter numeric,
  end_meter numeric,
  running_hours numeric,
  remarks text,
  machine_status text,
  machine_health_status text
)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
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
      ) AS privileged,
      CASE
        WHEN NULLIF(BTRIM(REGEXP_REPLACE(LOWER(COALESCE(p_search, '')), '\s+', ' ', 'g')), '') IS NULL THEN NULL::text[]
        ELSE string_to_array(
          BTRIM(REGEXP_REPLACE(LOWER(COALESCE(p_search, '')), '\s+', ' ', 'g')),
          ' '
        )
      END AS search_tokens,
      CASE
        WHEN NULLIF(BTRIM(COALESCE(p_shift_code, '')), '') IS NULL THEN NULL
        WHEN LOWER(BTRIM(p_shift_code)) = 'all' THEN NULL
        ELSE UPPER(TRIM(REGEXP_REPLACE(BTRIM(p_shift_code), '^shift\s*', '', 'i')))
      END AS shift_term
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
  valid_day_logs AS MATERIALIZED (
    SELECT
      l.id,
      l.assignment_id,
      l.machine_id,
      l.operator_id,
      l.shift_code,
      UPPER(TRIM(REGEXP_REPLACE(COALESCE(l.shift_code, ''), '^shift\s*', '', 'i'))) AS shift_code_norm,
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
      l.end_time
    FROM public.machine_hour_logs l
    CROSS JOIN params p
    WHERE l.log_date BETWEEN p.start_date AND p.end_date
      AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
      AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = l.id AND r.status = 'rejected')
  ),
  assignments_on_date AS MATERIALIZED (
    SELECT
      d.target_date,
      oma.id AS assignment_id,
      oma.operator_id,
      oma.machine_id,
      oma.shift_code AS oma_shift_code,
      CASE
        WHEN NULLIF(TRIM(COALESCE(oma.shift_code, '')), '') IS NULL THEN NULL
        ELSE UPPER(TRIM(REGEXP_REPLACE(oma.shift_code, '^shift\s*', '', 'i')))
      END AS oma_shift_norm,
      oma.shift_start_time,
      oma.shift_end_time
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
          SELECT 1 FROM valid_day_logs lg
          WHERE lg.assignment_id = oma.id AND lg.log_date = d.target_date
        )
      )
      AND NOT (
        d.target_date >= p.today_ist
        AND oma.valid_from = oma.valid_to
        AND oma.is_active = false
        AND NOT EXISTS (
          SELECT 1 FROM valid_day_logs lg
          WHERE lg.assignment_id = oma.id AND lg.log_date = d.target_date
        )
      )
  ),
  scoped_assignments AS MATERIALIZED (
    SELECT DISTINCT a.assignment_id AS id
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
      l.shift_code_norm,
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
    FROM valid_day_logs l
    CROSS JOIN params p
    LEFT JOIN public.users lu ON lu.id = l.operator_id
    LEFT JOIN public.users eu ON eu.id = l.entered_by
    WHERE p.privileged
       OR l.operator_id IN (SELECT operator_id FROM scope_operators)
       OR l.machine_id IN (SELECT id FROM scope_machines)
       OR (l.assignment_id IS NOT NULL AND l.assignment_id IN (SELECT id FROM scoped_assignments))
  ),
  roster AS MATERIALIZED (
    SELECT
      a.target_date,
      a.assignment_id,
      a.operator_id,
      a.machine_id,
      CASE WHEN m.client_shift_type = 'variable' THEN NULL::time ELSE a.shift_start_time END AS shift_start_time,
      CASE WHEN m.client_shift_type = 'variable' THEN NULL::time ELSE a.shift_end_time END AS shift_end_time,
      CASE WHEN m.client_shift_type = 'variable' THEN NULL::text ELSE a.oma_shift_code END AS oma_shift_code,
      CASE WHEN m.client_shift_type = 'variable' THEN NULL::text ELSE a.oma_shift_norm END AS oma_shift_norm,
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
      d.target_date,
      NULL::uuid,
      NULL::uuid,
      m.id,
      NULL::time,
      NULL::time,
      CASE WHEN m.client_shift_type = 'variable' THEN NULL::text ELSE 'S1'::text END,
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
      COALESCE(ml.log_date, ml.target_date) AS log_date,
      ml.start_meter,
      ml.end_meter,
      ml.running_hours,
      ml.remarks,
      ml.machine_status,
      ml.machine_health_status
    FROM (
      SELECT
        r.target_date,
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
      LEFT JOIN LATERAL (
        SELECT
          dl.id, dl.entered_by, dl.entry_source, dl.log_date, dl.start_meter, dl.end_meter,
          dl.running_hours, dl.remarks, dl.operator_id, dl.site_id, dl.shift_code,
          dl.start_time, dl.end_time, dl.assignment_id, dl.created_at,
          dl.log_operator_name, dl.log_operator_phone,
          dl.log_operator_employee_id, dl.entered_by_name
        FROM day_logs dl
        WHERE dl.machine_id = r.machine_id
          AND dl.log_date = r.target_date
          AND (
            (r.assignment_id IS NOT NULL AND dl.assignment_id = r.assignment_id)
            OR r.operator_id IS NULL
            OR (
              dl.assignment_id IS NULL
              AND dl.operator_id = r.operator_id
              AND (r.oma_shift_norm IS NULL OR dl.shift_code_norm = r.oma_shift_norm)
            )
          )
        ORDER BY
          CASE
            WHEN r.assignment_id IS NOT NULL AND dl.assignment_id = r.assignment_id THEN 0
            WHEN r.oma_shift_norm IS NOT NULL AND dl.shift_code_norm = r.oma_shift_norm THEN 1
            ELSE 2
          END,
          dl.created_at DESC,
          dl.id DESC
        LIMIT 1
      ) l ON true
      WHERE (p_client_id IS NULL OR r.client_id = p_client_id)
    ) ml
    LEFT JOIN public.users u ON u.id = COALESCE(ml.operator_id, ml.log_operator_id)
    LEFT JOIN public.clients cl ON cl.id = ml.client_id
    LEFT JOIN public.client_sites cs ON cs.id = COALESCE(ml.log_site_id, ml.site_id)
  ),
  extra AS (
    SELECT DISTINCT ON (
      l.log_date,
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
          WHERE b.log_date = l.log_date
            AND b.machine_id = l.machine_id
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
      l.log_date,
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
      p.search_tokens IS NULL
      OR NOT EXISTS (
        SELECT 1
        FROM unnest(p.search_tokens) AS tok
        WHERE POSITION(
          tok IN LOWER(
            CONCAT_WS(
              ' ',
              ru.operator_name,
              ru.operator_phone,
              NULLIF(REGEXP_REPLACE(COALESCE(ru.operator_phone, ''), '\D', '', 'g'), ''),
              ru.operator_employee_id,
              ru.machine_code,
              ru.machine_serial_number,
              ru.machine_model,
              ru.client_name,
              ru.client_code,
              ru.client_city,
              ru.site_name
            )
          )
        ) = 0
      )
    )
    AND (p_client_id IS NULL OR ru.client_id = p_client_id)
    AND (
      p.shift_term IS NULL
      OR (p.shift_term = 'VARIABLE' AND ru.client_shift_type = 'variable' AND ru.shift_code IS NULL)
      OR UPPER(TRIM(REGEXP_REPLACE(COALESCE(ru.shift_code::text, ''), '^shift\s*', '', 'i'))) = p.shift_term
    )
  ORDER BY
    CASE WHEN p.end_date > p.start_date THEN ru.log_date ELSE NULL END DESC NULLS LAST,
    CASE WHEN p_sort = 'time_desc' THEN NULL ELSE ru.shift_start END ASC NULLS LAST,
    CASE WHEN p_sort = 'time_desc' THEN ru.shift_start ELSE NULL END DESC NULLS LAST,
    ru.machine_code ASC,
    ru.shift_code ASC NULLS LAST;
$function$;

-- ---------------------------------------------------------------------------
-- 2. Internal summary implementation supporting 1..31 day inclusive windows
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._get_today_shift_monitor_summary_impl(
  p_actor_id uuid,
  p_log_date date DEFAULT CURRENT_DATE,
  p_client_id uuid DEFAULT NULL::uuid,
  p_end_date date DEFAULT NULL::date
)
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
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
      d.target_date,
      oma.id AS assignment_id,
      oma.operator_id,
      oma.machine_id,
      oma.shift_code AS oma_shift_code,
      oma.shift_start_time,
      oma.shift_end_time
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
          WHERE lg.assignment_id = oma.id
            AND lg.log_date = d.target_date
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
          WHERE lg.assignment_id = oma.id
            AND lg.log_date = d.target_date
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
    WHERE r.log_date BETWEEN p.start_date AND p.end_date
      AND r.active_log_count > 0
    GROUP BY r.log_date, r.machine_id, r.operator_id
  ),
  day_machine_keys AS MATERIALIZED (
    SELECT r.log_date, r.machine_id
    FROM public.machine_day_rollups r
    CROSS JOIN params p
    WHERE r.log_date BETWEEN p.start_date AND p.end_date
      AND r.active_log_count > 0
    GROUP BY r.log_date, r.machine_id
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
     AND dk.log_date = r.target_date
     AND dk.machine_id = r.machine_id
     AND dk.operator_id = r.operator_id
    LEFT JOIN day_machine_keys dm
      ON r.operator_id IS NULL
     AND dm.log_date = r.target_date
     AND dm.machine_id = r.machine_id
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

-- ---------------------------------------------------------------------------
-- 3. Public RPCs with strict actor + 31-day boundary enforcement
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_today_shift_monitor_summary(
  p_actor_id uuid,
  p_log_date date DEFAULT CURRENT_DATE,
  p_client_id uuid DEFAULT NULL::uuid,
  p_end_date date DEFAULT NULL::date
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_today_ist date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_start_date date;
  v_end_date date;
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

  RETURN public._get_today_shift_monitor_summary_impl(p_actor_id, v_start_date, p_client_id, v_end_date);
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_today_shift_log_monitor(
  p_actor_id uuid,
  p_log_date date DEFAULT CURRENT_DATE,
  p_search text DEFAULT NULL::text,
  p_client_id uuid DEFAULT NULL::uuid,
  p_shift_code text DEFAULT NULL::text,
  p_sort text DEFAULT 'default'::text,
  p_end_date date DEFAULT NULL::date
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
AS $function$
DECLARE
  v_today_ist date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_start_date date;
  v_end_date date;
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

  RETURN QUERY
  SELECT *
  FROM public._get_today_shift_log_monitor_impl(
    p_actor_id, v_start_date, p_search, p_client_id, p_shift_code, p_sort, v_end_date
  )
  LIMIT 5000;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_today_shift_log_monitor_export(
  p_actor_id uuid,
  p_log_date date DEFAULT CURRENT_DATE,
  p_search text DEFAULT NULL::text,
  p_client_id uuid DEFAULT NULL::uuid,
  p_shift_code text DEFAULT NULL::text,
  p_sort text DEFAULT 'default'::text,
  p_end_date date DEFAULT NULL::date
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
AS $function$
DECLARE
  v_today_ist date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_start_date date;
  v_end_date date;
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

  RETURN QUERY
  SELECT *
  FROM public._get_today_shift_log_monitor_impl(
    p_actor_id, v_start_date, p_search, p_client_id, p_shift_code, p_sort, v_end_date
  );
END;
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
  p_page_size integer DEFAULT 12,
  p_end_date date DEFAULT NULL::date
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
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
      SELECT *
      FROM public._get_today_shift_log_monitor_impl(
        p_actor_id, v_start_date, NULL, p_client_id, NULL, 'default', v_end_date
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
        v_search_tokens IS NULL
        OR NOT EXISTS (
          SELECT 1
          FROM unnest(v_search_tokens) AS tok
          WHERE POSITION(
            tok IN LOWER(
              CONCAT_WS(
                ' ',
                d.operator_name,
                d.operator_phone,
                NULLIF(REGEXP_REPLACE(COALESCE(d.operator_phone, ''), '\D', '', 'g'), ''),
                d.operator_employee_id,
                d.machine_code,
                d.machine_serial_number,
                d.machine_model,
                d.client_name,
                d.client_code,
                d.client_city,
                d.site_name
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
            f.shift_start ASC NULLS LAST,
            f.machine_code,
            f.shift_code NULLS LAST
        ) AS rn
      FROM filtered f
      ORDER BY rn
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
$function$;

CREATE OR REPLACE FUNCTION public.get_today_shift_log_monitor_paginated(
  p_actor_id uuid,
  p_log_date date DEFAULT CURRENT_DATE,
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
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT public.get_today_shift_monitor_page(
    p_actor_id, p_log_date, p_search, p_status, p_client_id, p_shift_code, p_sort, p_page, p_page_size, p_end_date
  );
$function$;

-- ---------------------------------------------------------------------------
-- 4. Least-privilege grants (preserving Migration 294 & 305 boundaries)
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public._get_today_shift_log_monitor_impl(uuid, date, text, uuid, text, text, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._get_today_shift_log_monitor_impl(uuid, date, text, uuid, text, text, date) TO service_role;

REVOKE ALL ON FUNCTION public._get_today_shift_monitor_summary_impl(uuid, date, uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._get_today_shift_monitor_summary_impl(uuid, date, uuid, date) TO service_role;

REVOKE ALL ON FUNCTION public.get_today_shift_log_monitor_export(uuid, date, text, uuid, text, text, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_today_shift_log_monitor_export(uuid, date, text, uuid, text, text, date) TO service_role;

REVOKE ALL ON FUNCTION public.get_today_shift_monitor_summary(uuid, date, uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_today_shift_monitor_summary(uuid, date, uuid, date) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_today_shift_log_monitor(uuid, date, text, uuid, text, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_today_shift_log_monitor(uuid, date, text, uuid, text, text, date) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_today_shift_monitor_page(uuid, date, text, text, uuid, text, text, integer, integer, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_today_shift_monitor_page(uuid, date, text, text, uuid, text, text, integer, integer, date) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_today_shift_log_monitor_paginated(uuid, date, text, text, uuid, text, text, integer, integer, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_today_shift_log_monitor_paginated(uuid, date, text, text, uuid, text, text, integer, integer, date) TO authenticated, service_role;

COMMENT ON FUNCTION public._get_today_shift_log_monitor_impl(uuid, date, text, uuid, text, text, date) IS
  'Internal shift roster implementation supporting single-day and <=31-day inclusive date windows. service_role only.';
COMMENT ON FUNCTION public.get_today_shift_monitor_page(uuid, date, text, text, uuid, text, text, integer, integer, date) IS
  'Single-pass paginated shift monitor roster with 6-metric summary and optional p_end_date (<=31 days).';

NOTIFY pgrst, 'reload schema';

COMMIT;
