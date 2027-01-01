-- =============================================================================
-- Migration 311: AssignOperatorDrawer & Operations Shift Monitor Deep Optimization
-- =============================================================================
-- Builds on Migration 310 (`get_machine_assign_drawer_bootstrap`,
-- `get_assignable_machines_slim`, `get_machine_assign_candidates`) and
-- `_get_today_shift_log_monitor_impl`:
--   1. Covering partial indexes for active fleet `operator_machine_assignments`
--      date-window lookups and active `client_operator_assignments` lookups.
--   2. `_get_today_shift_log_monitor_impl`: Eliminates per-row nested `LATERAL`
--      table probes on `machine_hour_logs` / `users` / `machine_log_reviews`
--      by pre-materializing `valid_day_logs` once and matching against the
--      in-memory `day_logs` CTE with pre-normalized `shift_code_norm`.
--   3. `get_machine_assign_drawer_bootstrap`: Strips null PII keys (`phone`,
--      `email`), removes duplicate `client` metadata inside `machine`, and
--      replaces `REGEXP_REPLACE` inside the `LEFT JOIN` with a pre-normalized
--      `csc_norm` CTE.
--   4. `get_assignable_machines_slim`: Eliminates duplicate flat vs nested
--      `client` metadata (`~35-45%` smaller JSON payload).
--   5. `get_machine_assign_candidates`: Adds optional backward-compatible server
--      multi-token search (`p_search`), pagination (`p_limit`, `p_offset`),
--      `total_count` / `has_more`, restricts `other_assignments` &
--      `client_assignments` strictly to the returned operator page, strips
--      redundant `operatorName` / `machineModel` keys, and eliminates
--      `REGEXP_REPLACE` in the `client_shift_codes` join.
--   6. `save_machine_roster_on_date_atomic`: Enforces `status = 'active'` on
--      caller profile check alongside `auth.uid()` precedence.
--
-- Safety:
--   - Additive `CREATE INDEX IF NOT EXISTS` and `CREATE OR REPLACE FUNCTION`.
--   - 4-arg `get_machine_assign_candidates` is dropped and replaced in the same
--     transaction by the 7-arg signature with identical defaults for first 4
--     args (zero PostgREST overload ambiguity `PGRST203`).
--   - Fail-closed `auth.uid()` / `service_role` caller verification preserved.
-- =============================================================================

BEGIN;

-- 1. Targeted covering partial indexes
CREATE INDEX IF NOT EXISTS idx_coa_active_valid_to_op
  ON public.client_operator_assignments (valid_to, operator_id)
  INCLUDE (client_id, shift_code)
  WHERE is_active = true;

CREATE INDEX IF NOT EXISTS idx_oma_active_valid_window
  ON public.operator_machine_assignments (valid_from, valid_to, machine_id, operator_id)
  INCLUDE (shift_code, shift_start_time, shift_end_time)
  WHERE is_active = true;

-- 2. Optimize Operations Shift Monitor inner SQL function (single pass on day logs)
CREATE OR REPLACE FUNCTION public._get_today_shift_log_monitor_impl(
  p_actor_id uuid,
  p_log_date date DEFAULT CURRENT_DATE,
  p_search text DEFAULT NULL::text,
  p_client_id uuid DEFAULT NULL::uuid,
  p_shift_code text DEFAULT NULL::text,
  p_sort text DEFAULT 'default'::text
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
      COALESCE(p_log_date, (NOW() AT TIME ZONE 'Asia/Kolkata')::date) AS target_date,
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
    WHERE l.log_date = p.target_date
      AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
      AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = l.id AND r.status = 'rejected')
  ),
  assignments_on_date AS MATERIALIZED (
    SELECT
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
    FROM public.operator_machine_assignments oma
    CROSS JOIN params p
    WHERE oma.valid_from <= p.target_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= p.target_date)
      AND (oma.valid_to IS NULL OR oma.valid_from <= oma.valid_to)
      AND (
        oma.is_active = true
        OR p.target_date < p.today_ist
        OR EXISTS (SELECT 1 FROM valid_day_logs lg WHERE lg.assignment_id = oma.id)
      )
      AND NOT (
        p.target_date >= p.today_ist
        AND oma.valid_from = oma.valid_to
        AND oma.is_active = false
        AND NOT EXISTS (SELECT 1 FROM valid_day_logs lg WHERE lg.assignment_id = oma.id)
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
      LEFT JOIN LATERAL (
        SELECT
          dl.id, dl.entered_by, dl.entry_source, dl.log_date, dl.start_meter, dl.end_meter,
          dl.running_hours, dl.remarks, dl.operator_id, dl.site_id, dl.shift_code,
          dl.start_time, dl.end_time, dl.assignment_id, dl.created_at,
          dl.log_operator_name, dl.log_operator_phone,
          dl.log_operator_employee_id, dl.entered_by_name
        FROM day_logs dl
        WHERE dl.machine_id = r.machine_id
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
    CASE WHEN p_sort = 'time_desc' THEN NULL ELSE ru.shift_start END ASC NULLS LAST,
    CASE WHEN p_sort = 'time_desc' THEN ru.shift_start ELSE NULL END DESC NULLS LAST,
    ru.machine_code ASC,
    ru.shift_code ASC NULLS LAST;
$function$;

-- 3. Phase 1 Bootstrap RPC: Slim payload, pre-normalized shift code CTE, zero null PII keys
CREATE OR REPLACE FUNCTION public.get_machine_assign_drawer_bootstrap(
  p_actor_id uuid DEFAULT NULL::uuid,
  p_machine_id uuid DEFAULT NULL::uuid,
  p_assignment_date date DEFAULT NULL::date,
  p_include_machine_count boolean DEFAULT true,
  p_skip_shifts boolean DEFAULT false
)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
DECLARE
  v_actor_id           uuid;
  v_actor_role         text;
  v_actor_status       text;
  v_today_ist          date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_target_date        date;
  v_supervised_clients uuid[] := '{}';
  v_machine            record;
  v_machine_found      boolean := false;
  v_machine_count      int := NULL;
  v_client_shift_type  text := 'fixed';
  v_is_variable        boolean := false;
  v_has_shifts         boolean := false;
  v_client_shifts      jsonb := '[]'::jsonb;
  v_roster             jsonb := '[]'::jsonb;
  v_supervisors        jsonb := '[]'::jsonb;
  v_sup_ids            uuid[];
BEGIN
  IF auth.uid() IS NOT NULL THEN
    v_actor_id := auth.uid();
  ELSIF auth.role() = 'service_role'
     OR current_setting('request.jwt.claim.role', true) = 'service_role' THEN
    v_actor_id := p_actor_id;
  ELSE
    v_actor_id := NULL;
  END IF;

  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT u.role::text, u.status::text
  INTO v_actor_role, v_actor_status
  FROM public.users u
  WHERE u.id = v_actor_id;

  IF v_actor_role IS NULL
     OR v_actor_status <> 'active'
     OR v_actor_role NOT IN ('super_admin', 'admin', 'manager', 'supervisor') THEN
    RAISE EXCEPTION 'Forbidden: your account role does not grant operator assignment access.'
      USING ERRCODE = '42501';
  END IF;

  v_target_date := COALESCE(p_assignment_date, v_today_ist);
  IF v_target_date < (v_today_ist - 7) OR v_target_date > (v_today_ist + 1) THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'DATE_OUT_OF_WINDOW',
      'error', 'The selected assignment date is outside the allowed window.'
    );
  END IF;

  IF v_actor_role = 'supervisor' THEN
    SELECT COALESCE(array_agg(cs.client_id), '{}'::uuid[])
    INTO v_supervised_clients
    FROM public.client_supervisors cs
    WHERE cs.supervisor_id = v_actor_id;
  END IF;

  IF p_machine_id IS NOT NULL THEN
    SELECT
      m.id,
      m.machine_id,
      m.model,
      m.serial_number,
      m.status,
      m.health_status,
      m.client_id,
      m.current_supervisor_id,
      m.supervisor_ids,
      c.company_name AS client_name,
      COALESCE(c.shift_type, 'fixed') AS client_shift_type,
      COALESCE(c.machine_type, 'fixed') AS client_machine_type
    INTO v_machine
    FROM public.machines m
    LEFT JOIN public.clients c ON c.id = m.client_id
    WHERE m.id = p_machine_id;

    v_machine_found := FOUND;
    IF NOT v_machine_found THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'MACHINE_NOT_FOUND',
        'error', 'Machine not found.'
      );
    END IF;

    IF v_actor_role = 'supervisor' THEN
      IF v_machine.current_supervisor_id IS DISTINCT FROM v_actor_id
         AND NOT (v_machine.supervisor_ids IS NOT NULL AND v_actor_id = ANY(v_machine.supervisor_ids))
         AND NOT (v_machine.client_id IS NOT NULL AND v_machine.client_id = ANY(v_supervised_clients)) THEN
        RAISE EXCEPTION 'Forbidden: this machine is outside your assigned or supervised scope.'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  ELSE
    SELECT
      m.id,
      m.machine_id,
      m.model,
      m.serial_number,
      m.status,
      m.health_status,
      m.client_id,
      m.current_supervisor_id,
      m.supervisor_ids,
      c.company_name AS client_name,
      COALESCE(c.shift_type, 'fixed') AS client_shift_type,
      COALESCE(c.machine_type, 'fixed') AS client_machine_type
    INTO v_machine
    FROM public.machines m
    LEFT JOIN public.clients c ON c.id = m.client_id
    WHERE m.status NOT IN ('decommissioned', 'scrapped')
      AND (
        v_actor_role <> 'supervisor'
        OR m.current_supervisor_id = v_actor_id
        OR (m.supervisor_ids IS NOT NULL AND v_actor_id = ANY(m.supervisor_ids))
        OR (m.client_id IS NOT NULL AND m.client_id = ANY(v_supervised_clients))
      )
    ORDER BY m.machine_id ASC, m.id ASC
    LIMIT 1;

    v_machine_found := FOUND;
  END IF;

  IF p_include_machine_count THEN
    SELECT COUNT(*)::int
    INTO v_machine_count
    FROM public.machines m
    WHERE m.status NOT IN ('decommissioned', 'scrapped')
      AND (
        v_actor_role <> 'supervisor'
        OR m.current_supervisor_id = v_actor_id
        OR (m.supervisor_ids IS NOT NULL AND v_actor_id = ANY(m.supervisor_ids))
        OR (m.client_id IS NOT NULL AND m.client_id = ANY(v_supervised_clients))
      );
  END IF;

  IF NOT v_machine_found THEN
    RETURN jsonb_build_object(
      'success', true,
      'machine', NULL,
      'machine_count', COALESCE(v_machine_count, 0),
      'client_shift_type', 'fixed',
      'is_variable_client', false,
      'has_shifts', false,
      'assignment_date', v_target_date,
      'client_shifts', '[]'::jsonb,
      'roster', '[]'::jsonb,
      'supervisors', '[]'::jsonb
    );
  END IF;

  v_client_shift_type := CASE WHEN v_machine.client_shift_type = 'variable' THEN 'variable' ELSE 'fixed' END;
  v_is_variable := (v_client_shift_type = 'variable');

  IF NOT v_is_variable AND v_machine.client_id IS NOT NULL THEN
    IF NOT p_skip_shifts THEN
      SELECT COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'id', csc.id,
            'code', csc.code,
            'name', csc.name,
            'raw_start_time', csc.start_time::text,
            'raw_end_time', csc.end_time::text,
            'start_time', to_char(csc.start_time, 'HH12:MI AM'),
            'end_time', to_char(csc.end_time, 'HH12:MI AM'),
            'crosses_midnight', csc.crosses_midnight
          )
          ORDER BY csc.display_order ASC, csc.code ASC
        ),
        '[]'::jsonb
      )
      INTO v_client_shifts
      FROM public.client_shift_codes csc
      WHERE csc.client_id = v_machine.client_id
        AND csc.is_active = true;

      v_has_shifts := (jsonb_array_length(v_client_shifts) > 0);
    ELSE
      SELECT EXISTS (
        SELECT 1
        FROM public.client_shift_codes csc
        WHERE csc.client_id = v_machine.client_id
          AND csc.is_active = true
      )
      INTO v_has_shifts;
    END IF;
  END IF;

  WITH csc_norm AS (
    SELECT
      csc.name,
      csc.start_time,
      csc.end_time,
      UPPER(BTRIM(REGEXP_REPLACE(csc.code, '^shift\s*', '', 'i'))) AS code_norm
    FROM public.client_shift_codes csc
    WHERE NOT v_is_variable
      AND v_machine.client_id IS NOT NULL
      AND csc.client_id = v_machine.client_id
      AND csc.is_active = true
  ),
  oma_rows AS (
    SELECT
      oma.id,
      oma.operator_id,
      oma.shift_code,
      oma.shift_start_time,
      oma.shift_end_time,
      oma.valid_from,
      oma.valid_to,
      COALESCE(u.full_name, 'Operator') AS operator_name,
      u.employee_id,
      ROW_NUMBER() OVER (ORDER BY COALESCE(oma.shift_code, ''), oma.shift_start_time NULLS LAST, oma.assigned_at ASC) AS rn
    FROM public.operator_machine_assignments oma
    LEFT JOIN public.users u ON u.id = oma.operator_id
    WHERE oma.machine_id = v_machine.id
      AND oma.valid_from <= v_target_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date)
      AND (v_target_date < v_today_ist OR oma.is_active = true)
  ),
  oma_norm AS (
    SELECT
      r.*,
      COALESCE(NULLIF(BTRIM(r.shift_code), ''), 'S' || r.rn::text) AS resolved_code,
      UPPER(BTRIM(REGEXP_REPLACE(COALESCE(NULLIF(BTRIM(r.shift_code), ''), 'S' || r.rn::text), '^shift\s*', '', 'i'))) AS resolved_code_norm
    FROM oma_rows r
  ),
  resolved_rows AS (
    SELECT
      r.*,
      csc.name AS csc_name,
      COALESCE(r.shift_start_time, csc.start_time) AS eff_start,
      COALESCE(r.shift_end_time, csc.end_time) AS eff_end
    FROM oma_norm r
    LEFT JOIN csc_norm csc ON csc.code_norm = r.resolved_code_norm
  )
  SELECT COALESCE(
    jsonb_agg(
      CASE
        WHEN v_is_variable THEN
          jsonb_build_object(
            'operatorId', rr.operator_id,
            'operatorName', rr.operator_name,
            'employeeId', rr.employee_id,
            'shiftCode', NULL,
            'internalShiftCode', NULL,
            'shiftName', NULL,
            'shiftStartTime', NULL,
            'shiftEndTime', NULL,
            'shiftTiming', NULL,
            'assignmentId', rr.id,
            'validFrom', rr.valid_from,
            'validTo', rr.valid_to
          )
        ELSE
          jsonb_build_object(
            'operatorId', rr.operator_id,
            'operatorName', rr.operator_name,
            'employeeId', rr.employee_id,
            'shiftCode', CASE WHEN v_has_shifts THEN rr.resolved_code ELSE NULL END,
            'internalShiftCode', rr.resolved_code,
            'shiftName', CASE WHEN v_has_shifts THEN COALESCE(rr.csc_name, 'Shift ' || rr.resolved_code) ELSE NULL END,
            'shiftStartTime', CASE WHEN v_has_shifts THEN rr.eff_start::text ELSE NULL END,
            'shiftEndTime', CASE WHEN v_has_shifts THEN rr.eff_end::text ELSE NULL END,
            'shiftTiming', CASE
              WHEN v_has_shifts AND rr.eff_start IS NOT NULL AND rr.eff_end IS NOT NULL
              THEN to_char(rr.eff_start, 'HH12:MI AM') || ' – ' || to_char(rr.eff_end, 'HH12:MI AM')
              ELSE NULL
            END,
            'assignmentId', rr.id,
            'validFrom', rr.valid_from,
            'validTo', rr.valid_to
          )
      END
      ORDER BY rr.rn
    ),
    '[]'::jsonb
  )
  INTO v_roster
  FROM resolved_rows rr;

  v_sup_ids := CASE
    WHEN v_machine.supervisor_ids IS NOT NULL AND array_length(v_machine.supervisor_ids, 1) > 0
      THEN v_machine.supervisor_ids
    WHEN v_machine.current_supervisor_id IS NOT NULL
      THEN ARRAY[v_machine.current_supervisor_id]
    ELSE '{}'::uuid[]
  END;

  IF array_length(v_sup_ids, 1) > 0 THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', u.id,
          'full_name', COALESCE(u.full_name, 'Supervisor'),
          'employee_id', u.employee_id,
          'status', u.status
        )
        ORDER BY u.full_name ASC
      ),
      '[]'::jsonb
    )
    INTO v_supervisors
    FROM public.users u
    WHERE u.id = ANY(v_sup_ids);
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'assignment_date', v_target_date,
    'client_shift_type', v_client_shift_type,
    'is_variable_client', v_is_variable,
    'has_shifts', v_has_shifts,
    'machine_count', v_machine_count,
    'machine', jsonb_build_object(
      'id', v_machine.id,
      'machine_id', v_machine.machine_id,
      'model', COALESCE(v_machine.model, ''),
      'serial_number', v_machine.serial_number,
      'status', COALESCE(v_machine.status, 'available'),
      'health_status', COALESCE(v_machine.health_status, 'active'),
      'client_id', v_machine.client_id,
      'current_supervisor_id', v_machine.current_supervisor_id,
      'supervisor_ids', COALESCE(v_machine.supervisor_ids, '{}'::uuid[]),
      'client', CASE
        WHEN v_machine.client_id IS NOT NULL THEN
          jsonb_build_object(
            'id', v_machine.client_id,
            'company_name', v_machine.client_name,
            'shift_type', v_client_shift_type
          )
        ELSE NULL
      END
    ),
    'client_shifts', v_client_shifts,
    'roster', v_roster,
    'supervisors', v_supervisors
  );
END;
$function$;

-- 4. Phase 2 RPC: Deduplicated slim Equipment dropdown payload
CREATE OR REPLACE FUNCTION public.get_assignable_machines_slim(
  p_actor_id uuid DEFAULT NULL::uuid,
  p_search text DEFAULT NULL::text,
  p_limit integer DEFAULT 500,
  p_client_id uuid DEFAULT NULL::uuid
)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
DECLARE
  v_actor_id           uuid;
  v_actor_role         text;
  v_actor_status       text;
  v_supervised_clients uuid[] := '{}';
  v_search             text;
  v_tokens             text[];
  v_limit              int := GREATEST(1, LEAST(2000, COALESCE(p_limit, 500)));
  v_total_count        int := 0;
  v_machines           jsonb := '[]'::jsonb;
BEGIN
  IF auth.uid() IS NOT NULL THEN
    v_actor_id := auth.uid();
  ELSIF auth.role() = 'service_role'
     OR current_setting('request.jwt.claim.role', true) = 'service_role' THEN
    v_actor_id := p_actor_id;
  ELSE
    v_actor_id := NULL;
  END IF;

  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT u.role::text, u.status::text
  INTO v_actor_role, v_actor_status
  FROM public.users u
  WHERE u.id = v_actor_id;

  IF v_actor_role IS NULL
     OR v_actor_status <> 'active'
     OR v_actor_role NOT IN ('super_admin', 'admin', 'manager', 'supervisor') THEN
    RAISE EXCEPTION 'Forbidden: your account role does not grant operator assignment access.'
      USING ERRCODE = '42501';
  END IF;

  IF v_actor_role = 'supervisor' THEN
    SELECT COALESCE(array_agg(cs.client_id), '{}'::uuid[])
    INTO v_supervised_clients
    FROM public.client_supervisors cs
    WHERE cs.supervisor_id = v_actor_id;
  END IF;

  v_search := NULLIF(
    BTRIM(REGEXP_REPLACE(LOWER(COALESCE(p_search, '')), '\s+', ' ', 'g')),
    ''
  );
  IF v_search IS NOT NULL THEN
    v_tokens := string_to_array(v_search, ' ');
  END IF;

  WITH scoped AS (
    SELECT
      m.id,
      m.machine_id,
      COALESCE(m.model, '') AS model,
      m.serial_number,
      COALESCE(m.status, 'available') AS status,
      COALESCE(m.health_status, 'active') AS health_status,
      m.client_id,
      m.current_supervisor_id,
      COALESCE(m.supervisor_ids, '{}'::uuid[]) AS supervisor_ids,
      c.company_name AS client_name,
      CASE WHEN c.shift_type = 'variable' THEN 'variable' ELSE 'fixed' END AS client_shift_type
    FROM public.machines m
    LEFT JOIN public.clients c ON c.id = m.client_id
    WHERE m.status NOT IN ('decommissioned', 'scrapped')
      AND (p_client_id IS NULL OR m.client_id = p_client_id)
      AND (
        v_actor_role <> 'supervisor'
        OR m.current_supervisor_id = v_actor_id
        OR (m.supervisor_ids IS NOT NULL AND v_actor_id = ANY(m.supervisor_ids))
        OR (m.client_id IS NOT NULL AND m.client_id = ANY(v_supervised_clients))
      )
      AND (
        v_tokens IS NULL
        OR NOT EXISTS (
          SELECT 1
          FROM unnest(v_tokens) tok
          WHERE POSITION(
            tok IN LOWER(CONCAT_WS(' ', m.machine_id, m.model, m.serial_number, c.company_name))
          ) = 0
        )
      )
  ),
  counted AS (
    SELECT COUNT(*)::int AS cnt FROM scoped
  ),
  limited AS (
    SELECT *
    FROM scoped
    ORDER BY machine_id ASC, id ASC
    LIMIT v_limit
  )
  SELECT
    (SELECT cnt FROM counted),
    COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', l.id,
            'machine_id', l.machine_id,
            'model', l.model,
            'serial_number', l.serial_number,
            'status', l.status,
            'health_status', l.health_status,
            'client_id', l.client_id,
            'current_supervisor_id', l.current_supervisor_id,
            'supervisor_ids', l.supervisor_ids,
            'client', CASE
              WHEN l.client_id IS NOT NULL THEN
                jsonb_build_object(
                  'id', l.client_id,
                  'company_name', l.client_name,
                  'shift_type', l.client_shift_type
                )
              ELSE NULL
            END
          )
          ORDER BY l.machine_id ASC, l.id ASC
        )
        FROM limited l
      ),
      '[]'::jsonb
    )
  INTO v_total_count, v_machines;

  RETURN jsonb_build_object(
    'success', true,
    'totalCount', COALESCE(v_total_count, 0),
    'machines', v_machines
  );
END;
$function$;

-- 5. Phase 4 RPC: Searchable, paginated, payload-slimmed candidates + scoped conflicts
DROP FUNCTION IF EXISTS public.get_machine_assign_candidates(uuid, uuid, date, boolean);

CREATE OR REPLACE FUNCTION public.get_machine_assign_candidates(
  p_actor_id uuid DEFAULT NULL::uuid,
  p_machine_id uuid DEFAULT NULL::uuid,
  p_assignment_date date DEFAULT NULL::date,
  p_skip_operators boolean DEFAULT false,
  p_search text DEFAULT NULL::text,
  p_limit integer DEFAULT NULL::integer,
  p_offset integer DEFAULT 0
)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
DECLARE
  v_actor_id           uuid;
  v_actor_role         text;
  v_actor_status       text;
  v_today_ist          date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_target_date        date;
  v_supervised_clients uuid[] := '{}';
  v_machine            record;
  v_search             text;
  v_tokens             text[];
  v_limit              int := CASE WHEN p_limit IS NULL THEN NULL ELSE GREATEST(1, LEAST(500, p_limit)) END;
  v_offset             int := GREATEST(0, COALESCE(p_offset, 0));
  v_total_count        int := NULL;
  v_has_more           boolean := false;
  v_op_ids             uuid[] := NULL;
  v_operators          jsonb := NULL;
  v_other_assignments  jsonb := '[]'::jsonb;
  v_client_assignments jsonb := '[]'::jsonb;
BEGIN
  IF auth.uid() IS NOT NULL THEN
    v_actor_id := auth.uid();
  ELSIF auth.role() = 'service_role'
     OR current_setting('request.jwt.claim.role', true) = 'service_role' THEN
    v_actor_id := p_actor_id;
  ELSE
    v_actor_id := NULL;
  END IF;

  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT u.role::text, u.status::text
  INTO v_actor_role, v_actor_status
  FROM public.users u
  WHERE u.id = v_actor_id;

  IF v_actor_role IS NULL
     OR v_actor_status <> 'active'
     OR v_actor_role NOT IN ('super_admin', 'admin', 'manager', 'supervisor') THEN
    RAISE EXCEPTION 'Forbidden: your account role does not grant operator assignment access.'
      USING ERRCODE = '42501';
  END IF;

  v_target_date := COALESCE(p_assignment_date, v_today_ist);
  IF v_target_date < (v_today_ist - 7) OR v_target_date > (v_today_ist + 1) THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'DATE_OUT_OF_WINDOW',
      'error', 'The selected assignment date is outside the allowed window.'
    );
  END IF;

  IF v_actor_role = 'supervisor' THEN
    SELECT COALESCE(array_agg(cs.client_id), '{}'::uuid[])
    INTO v_supervised_clients
    FROM public.client_supervisors cs
    WHERE cs.supervisor_id = v_actor_id;
  END IF;

  IF p_machine_id IS NOT NULL THEN
    SELECT id, client_id, current_supervisor_id, supervisor_ids
    INTO v_machine
    FROM public.machines
    WHERE id = p_machine_id;

    IF NOT FOUND THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'MACHINE_NOT_FOUND',
        'error', 'Machine not found.'
      );
    END IF;

    IF v_actor_role = 'supervisor' THEN
      IF v_machine.current_supervisor_id IS DISTINCT FROM v_actor_id
         AND NOT (v_machine.supervisor_ids IS NOT NULL AND v_actor_id = ANY(v_machine.supervisor_ids))
         AND NOT (v_machine.client_id IS NOT NULL AND v_machine.client_id = ANY(v_supervised_clients)) THEN
        RAISE EXCEPTION 'Forbidden: this machine is outside your assigned or supervised scope.'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  v_search := NULLIF(
    BTRIM(REGEXP_REPLACE(LOWER(COALESCE(p_search, '')), '\s+', ' ', 'g')),
    ''
  );
  IF v_search IS NOT NULL THEN
    v_tokens := string_to_array(v_search, ' ');
  END IF;

  IF NOT p_skip_operators THEN
    WITH supervised_ops AS MATERIALIZED (
      SELECT u.id
      FROM public.users u
      WHERE v_actor_role = 'supervisor'
        AND u.role = 'operator'
        AND u.status = 'active'
        AND (
          u.supervisor_id = v_actor_id
          OR EXISTS (
            SELECT 1 FROM public.user_supervisors us
            WHERE us.user_id = u.id AND us.supervisor_id = v_actor_id
          )
          OR EXISTS (
            SELECT 1
            FROM public.machines m
            JOIN public.operator_machine_assignments oma ON oma.machine_id = m.id
            WHERE oma.operator_id = u.id
              AND oma.is_active = true
              AND (
                m.current_supervisor_id = v_actor_id
                OR (m.supervisor_ids IS NOT NULL AND v_actor_id = ANY(m.supervisor_ids))
                OR (m.client_id IS NOT NULL AND m.client_id = ANY(v_supervised_clients))
              )
          )
          OR EXISTS (
            SELECT 1
            FROM public.machines m
            WHERE (
              m.current_supervisor_id = v_actor_id
              OR (m.supervisor_ids IS NOT NULL AND v_actor_id = ANY(m.supervisor_ids))
              OR (m.client_id IS NOT NULL AND m.client_id = ANY(v_supervised_clients))
            )
            AND (
              m.current_operator_id = u.id
              OR (m.operator_ids IS NOT NULL AND u.id = ANY(m.operator_ids))
            )
          )
        )
    ),
    matched_ops AS (
      SELECT
        u.id,
        COALESCE(u.full_name, 'Operator') AS full_name,
        u.employee_id,
        u.supervisor_id
      FROM public.users u
      WHERE u.role = 'operator'
        AND u.status = 'active'
        AND (
          v_actor_role <> 'supervisor'
          OR u.id IN (SELECT id FROM supervised_ops)
        )
        AND (
          v_tokens IS NULL
          OR NOT EXISTS (
            SELECT 1
            FROM unnest(v_tokens) tok
            WHERE POSITION(tok IN LOWER(CONCAT_WS(' ', u.full_name, u.employee_id))) = 0
          )
        )
    ),
    counted AS (
      SELECT COUNT(*)::int AS cnt FROM matched_ops
    ),
    paged_ops AS (
      SELECT *
      FROM matched_ops
      ORDER BY full_name ASC, id ASC
      OFFSET v_offset
      LIMIT COALESCE(v_limit, 10000)
    )
    SELECT
      (SELECT cnt FROM counted),
      COALESCE(ARRAY(SELECT id FROM paged_ops ORDER BY full_name ASC, id ASC), '{}'::uuid[]),
      COALESCE(
        (
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', po.id,
              'full_name', po.full_name,
              'employee_id', po.employee_id,
              'role', 'operator',
              'status', 'active',
              'supervisor_id', po.supervisor_id
            )
            ORDER BY po.full_name ASC, po.id ASC
          )
          FROM paged_ops po
        ),
        '[]'::jsonb
      )
    INTO v_total_count, v_op_ids, v_operators;

    v_has_more := (v_limit IS NOT NULL AND (v_offset + v_limit) < COALESCE(v_total_count, 0));
  END IF;

  WITH supervised_ops_scope AS MATERIALIZED (
    SELECT u.id
    FROM public.users u
    WHERE v_actor_role = 'supervisor'
      AND p_skip_operators
      AND u.role = 'operator'
      AND u.status = 'active'
      AND (
        u.supervisor_id = v_actor_id
        OR EXISTS (
          SELECT 1 FROM public.user_supervisors us
          WHERE us.user_id = u.id AND us.supervisor_id = v_actor_id
        )
        OR EXISTS (
          SELECT 1
          FROM public.machines m
          JOIN public.operator_machine_assignments oma ON oma.machine_id = m.id
          WHERE oma.operator_id = u.id
            AND oma.is_active = true
            AND (
              m.current_supervisor_id = v_actor_id
              OR (m.supervisor_ids IS NOT NULL AND v_actor_id = ANY(m.supervisor_ids))
              OR (m.client_id IS NOT NULL AND m.client_id = ANY(v_supervised_clients))
            )
        )
        OR EXISTS (
          SELECT 1
          FROM public.machines m
          WHERE (
            m.current_supervisor_id = v_actor_id
            OR (m.supervisor_ids IS NOT NULL AND v_actor_id = ANY(m.supervisor_ids))
            OR (m.client_id IS NOT NULL AND m.client_id = ANY(v_supervised_clients))
          )
          AND (
            m.current_operator_id = u.id
            OR (m.operator_ids IS NOT NULL AND u.id = ANY(m.operator_ids))
          )
        )
      )
  ),
  csc_norm AS MATERIALIZED (
    SELECT
      csc.client_id,
      csc.name,
      csc.start_time,
      csc.end_time,
      UPPER(BTRIM(REGEXP_REPLACE(csc.code, '^shift\s*', '', 'i'))) AS code_norm
    FROM public.client_shift_codes csc
    WHERE csc.is_active = true
  ),
  oma_scoped AS (
    SELECT
      oma.id,
      oma.operator_id,
      oma.machine_id,
      oma.shift_code,
      oma.shift_start_time,
      oma.shift_end_time,
      UPPER(BTRIM(REGEXP_REPLACE(COALESCE(oma.shift_code, ''), '^shift\s*', '', 'i'))) AS shift_code_norm,
      m.machine_id AS machine_code,
      m.client_id,
      c.company_name AS client_name,
      c.shift_type AS raw_shift_type
    FROM public.operator_machine_assignments oma
    JOIN public.machines m ON m.id = oma.machine_id
    LEFT JOIN public.clients c ON c.id = m.client_id
    WHERE oma.valid_from <= v_target_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date)
      AND (v_target_date < v_today_ist OR oma.is_active = true)
      AND (v_op_ids IS NULL OR oma.operator_id = ANY(v_op_ids))
      AND (
        v_actor_role <> 'supervisor'
        OR m.current_supervisor_id = v_actor_id
        OR (m.supervisor_ids IS NOT NULL AND v_actor_id = ANY(m.supervisor_ids))
        OR (m.client_id IS NOT NULL AND m.client_id = ANY(v_supervised_clients))
      )
  )
  SELECT
    COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', os.id,
            'operatorId', os.operator_id,
            'machineId', os.machine_id,
            'machineCode', COALESCE(os.machine_code, 'Machine'),
            'clientId', os.client_id,
            'clientName', os.client_name,
            'shiftCode', CASE WHEN COALESCE(os.raw_shift_type, 'fixed') = 'variable' OR os.shift_code IS NULL THEN NULL ELSE os.shift_code END,
            'shiftName', CASE
              WHEN COALESCE(os.raw_shift_type, 'fixed') = 'variable' OR os.shift_code IS NULL THEN NULL
              ELSE COALESCE(csc.name, 'Shift ' || os.shift_code)
            END,
            'clientShiftType', CASE WHEN os.raw_shift_type = 'variable' THEN 'variable' ELSE 'fixed' END,
            'shiftStartTime', CASE
              WHEN COALESCE(os.raw_shift_type, 'fixed') = 'variable' OR os.shift_code IS NULL THEN ''
              ELSE SUBSTRING(COALESCE(csc.start_time, os.shift_start_time, '06:00:00'::time)::text FROM 1 FOR 8)
            END,
            'shiftEndTime', CASE
              WHEN COALESCE(os.raw_shift_type, 'fixed') = 'variable' OR os.shift_code IS NULL THEN ''
              ELSE SUBSTRING(COALESCE(csc.end_time, os.shift_end_time, '14:00:00'::time)::text FROM 1 FOR 8)
            END
          )
          ORDER BY os.machine_code ASC, os.shift_start_time ASC NULLS LAST
        )
        FROM oma_scoped os
        LEFT JOIN csc_norm csc
          ON csc.client_id = os.client_id
         AND os.shift_code_norm <> ''
         AND csc.code_norm = os.shift_code_norm
      ),
      '[]'::jsonb
    ),
    COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'operatorId', coa.operator_id,
            'clientId', coa.client_id,
            'clientName', c.company_name,
            'shiftCode', coa.shift_code,
            'source', 'client'
          )
        )
        FROM public.client_operator_assignments coa
        LEFT JOIN public.clients c ON c.id = coa.client_id
        WHERE coa.is_active = true
          AND (coa.valid_to IS NULL OR coa.valid_to >= LEAST(v_target_date, v_today_ist))
          AND (
            (v_op_ids IS NOT NULL AND coa.operator_id = ANY(v_op_ids))
            OR (
              v_op_ids IS NULL
              AND (
                v_actor_role <> 'supervisor'
                OR coa.operator_id IN (SELECT id FROM supervised_ops_scope)
              )
            )
          )
      ),
      '[]'::jsonb
    )
  INTO v_other_assignments, v_client_assignments;

  RETURN jsonb_build_object(
    'success', true,
    'scope', 'candidates',
    'assignment_date', v_target_date,
    'operators', v_operators,
    'total_count', v_total_count,
    'has_more', v_has_more,
    'other_assignments', v_other_assignments,
    'client_assignments', v_client_assignments
  );
END;
$function$;

-- 6. Harden save_machine_roster_on_date_atomic caller active-status check
DO $$
DECLARE
  v_def text;
  v_new_def text;
BEGIN
  SELECT pg_get_functiondef(p.oid)
  INTO v_def
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'save_machine_roster_on_date_atomic';

  IF v_def IS NOT NULL AND POSITION('v_caller_status' IN v_def) = 0 THEN
    v_new_def := REPLACE(
      v_def,
      '  v_caller_role        TEXT;',
      E'  v_caller_role        TEXT;\n  v_caller_status      TEXT;'
    );
    v_new_def := REPLACE(
      v_new_def,
      '  SELECT role INTO v_caller_role FROM public.users WHERE id = v_caller_id;
  IF v_caller_role IS NULL OR v_caller_role NOT IN (''super_admin'', ''admin'', ''manager'', ''supervisor'') THEN',
      '  SELECT role, status INTO v_caller_role, v_caller_status FROM public.users WHERE id = v_caller_id;
  IF v_caller_role IS NULL OR v_caller_status <> ''active'' OR v_caller_role NOT IN (''super_admin'', ''admin'', ''manager'', ''supervisor'') THEN'
    );
    EXECUTE v_new_def;
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.get_machine_assign_drawer_bootstrap(uuid, uuid, date, boolean, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_machine_assign_drawer_bootstrap(uuid, uuid, date, boolean, boolean) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_assignable_machines_slim(uuid, text, integer, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_assignable_machines_slim(uuid, text, integer, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_machine_assign_candidates(uuid, uuid, date, boolean, text, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_machine_assign_candidates(uuid, uuid, date, boolean, text, integer, integer) TO authenticated, service_role;

COMMIT;
