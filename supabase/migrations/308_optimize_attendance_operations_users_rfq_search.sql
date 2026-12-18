-- =============================================================================
-- Migration 308: Backend Multi-Token Search & Performance Optimization
--
-- WHY
--   1. `get_attendance_monthly_summary`: Eliminated nested correlated LATERAL
--      subqueries scanning `machine_hour_logs` twice per employee, consolidated
--      7 redundant COUNT/SUM scans of `filtered_attendance` into a single pass,
--      and upgraded search from single-phrase ILIKE to multi-token AND matching
--      across full_name, employee_id, formatted/unformatted phone, city, state,
--      and role (without SQL wildcard `%`/`_` false positives).
--   2. `get_operation_logs`: Upgraded search from 4-column single-phrase ILIKE
--      to multi-token AND matching across machine_id, model, serial_number,
--      company_name, full_name, employee_id, phone, location, remarks, shift,
--      and shift_code (matching Web & Mobile local search semantics 1:1).
--   3. `get_users_directory`: Included `email`, `phone`, `phone_normalized`,
--      and `street` in multi-token search clauses alongside `full_name`,
--      `employee_id`, `role`, `city`, `district`, and `state`.
--   4. `get_today_shift_monitor_page`: Preserved explicit CTE row ordering via
--      row_number inside jsonb_agg so page ordering stays deterministic across
--      joined rows.
--   5. Added missing `pg_trgm` GIN indexes on `machines`, `audit_logs(ip_address)`,
--      `quote_requests`, `companies`, `contacts`, and `users(phone_normalized)`.
--
-- SAFETY
--   - Exact same function signatures, parameter defaults, return JSON schemas,
--     and RBAC/actor checks as prior definitions.
--   - Additive `CREATE INDEX IF NOT EXISTS` only; zero destructive DDL/DML.
-- =============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- 1. Missing pg_trgm GIN indexes across search-active columns
CREATE INDEX IF NOT EXISTS idx_machines_machine_name_trgm
  ON public.machines USING gin (machine_name gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_machines_city_trgm
  ON public.machines USING gin (city gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_machines_state_trgm
  ON public.machines USING gin (state gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_audit_logs_ip_address_trgm
  ON public.audit_logs USING gin (ip_address gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_users_phone_normalized_trgm
  ON public.users USING gin (phone_normalized gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_quote_requests_rfq_number_trgm
  ON public.quote_requests USING gin (rfq_number gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_quote_requests_project_city_trgm
  ON public.quote_requests USING gin (project_city gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_companies_name_trgm
  ON public.companies USING gin (name gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_companies_city_trgm
  ON public.companies USING gin (city gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_companies_gstin_trgm
  ON public.companies USING gin (gstin gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_contacts_full_name_trgm
  ON public.contacts USING gin (full_name gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_contacts_phone_trgm
  ON public.contacts USING gin (phone gin_trgm_ops);

-- 2. Deterministic ordering inside get_today_shift_monitor_page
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
  v_search_tokens text[];
  v_shift text;
BEGIN
  PERFORM public.assert_operations_actor(p_actor_id);

  v_target_date := COALESCE(p_log_date, v_today_ist);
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

-- 3. Optimized get_attendance_monthly_summary (single-pass MHL scan + single-pass KPIs + multi-token search)
CREATE OR REPLACE FUNCTION public.get_attendance_monthly_summary(
  p_year integer,
  p_month integer,
  p_role text DEFAULT NULL::text,
  p_search text DEFAULT NULL::text,
  p_status text DEFAULT NULL::text,
  p_page integer DEFAULT 1,
  p_page_size integer DEFAULT 50,
  p_overtime text DEFAULT NULL::text,
  p_state text DEFAULT NULL::text,
  p_sort_by text DEFAULT NULL::text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_month_start date;
  v_month_end date;
  v_today date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_scheduled_days int;
  v_past_scheduled_days int;
  v_d date;
  v_offset int;
  v_clean_search text;
  v_search_tokens text[];
  v_result jsonb;
  v_caller_role text;
BEGIN
  IF auth.role() = 'authenticated' THEN
    SELECT role INTO v_caller_role FROM public.users WHERE id = auth.uid();
    IF v_caller_role = 'operator' THEN
      RAISE EXCEPTION 'Unauthorized: operators cannot access attendance summary roster' USING ERRCODE = '42501';
    ELSIF v_caller_role IS NULL OR v_caller_role NOT IN ('super_admin', 'admin', 'hr', 'manager', 'supervisor') THEN
      RAISE EXCEPTION 'Unauthorized: attendance access denied' USING ERRCODE = '42501';
    END IF;
  END IF;

  v_month_start := make_date(p_year, p_month, 1);
  v_month_end := (v_month_start + interval '1 month' - interval '1 day')::date;
  v_offset := (GREATEST(p_page, 1) - 1) * GREATEST(p_page_size, 1);
  v_clean_search := NULLIF(
    BTRIM(REGEXP_REPLACE(LOWER(COALESCE(p_search, '')), '\s+', ' ', 'g')),
    ''
  );
  IF v_clean_search IS NOT NULL THEN
    v_search_tokens := string_to_array(v_clean_search, ' ');
  END IF;

  v_scheduled_days := 0;
  v_d := v_month_start;
  WHILE v_d <= v_month_end LOOP
    IF EXTRACT(DOW FROM v_d) <> 0 THEN
      v_scheduled_days := v_scheduled_days + 1;
    END IF;
    v_d := v_d + 1;
  END LOOP;

  v_past_scheduled_days := 0;
  IF v_today > v_month_start THEN
    v_d := v_month_start;
    WHILE v_d <= LEAST(v_month_end, (v_today - 1)::date) LOOP
      IF EXTRACT(DOW FROM v_d) <> 0 THEN
        v_past_scheduled_days := v_past_scheduled_days + 1;
      END IF;
      v_d := v_d + 1;
    END LOOP;
  END IF;

  WITH monthly_day_hours AS (
    SELECT
      mhl.operator_id,
      mhl.log_date,
      SUM(COALESCE(NULLIF(mhl.normal_working_hours, 0), 8.0)) AS day_normal_hours,
      SUM(COALESCE(mhl.overtime_hours, 0)) AS day_ot_hours,
      SUM(COALESCE(mhl.breakdown_hours, 0)) AS day_breakdown_hours
    FROM public.machine_hour_logs mhl
    WHERE mhl.operator_id IS NOT NULL
      AND mhl.log_date BETWEEN v_month_start AND v_month_end
    GROUP BY mhl.operator_id, mhl.log_date
  ),
  monthly_operator_stats AS (
    SELECT
      mdh.operator_id,
      COUNT(*) FILTER (WHERE mdh.day_normal_hours >= 4)::int AS present_days,
      COUNT(*) FILTER (WHERE mdh.log_date < v_today AND mdh.day_normal_hours >= 4)::int AS past_present_days,
      COUNT(*) FILTER (WHERE mdh.day_normal_hours > 0 AND mdh.day_normal_hours < 4)::int AS half_day_count,
      COALESCE(SUM(mdh.day_normal_hours) * 60, 0)::int AS total_worked_minutes,
      COALESCE(SUM(mdh.day_ot_hours) * 60, 0)::int AS total_ot_minutes,
      COALESCE(SUM(mdh.day_breakdown_hours) * 60, 0)::int AS total_breakdown_minutes
    FROM monthly_day_hours mdh
    GROUP BY mdh.operator_id
  ),
  employee_attendance AS (
    SELECT
      u.id AS employee_id,
      COALESCE(u.employee_id, 'EMP-' || SUBSTRING(u.id::text, 1, 8)) AS emp_code,
      u.full_name,
      u.phone,
      u.role,
      u.city,
      u.state,
      u.shift_start_time,
      u.shift_end_time,
      u.status AS user_status,
      LEAST(COALESCE(logs.present_days, 0), v_scheduled_days)::int AS present_days,
      COALESCE(logs.half_day_count, 0)::int AS half_days,
      GREATEST(v_past_scheduled_days - COALESCE(logs.past_present_days, 0), 0)::int AS absent_days,
      COALESCE(logs.total_worked_minutes, 0)::int AS worked_minutes,
      COALESCE(logs.total_ot_minutes, 0)::int AS overtime_minutes,
      COALESCE(logs.total_breakdown_minutes, 0)::int AS breakdown_minutes,
      CASE
        WHEN COALESCE(logs.present_days, 0) = 0 AND (v_today > v_month_start OR v_past_scheduled_days > 0) THEN 'ABSENT'
        WHEN COALESCE(logs.half_day_count, 0) > 0 THEN 'HALF_DAY'
        ELSE 'PRESENT'
      END AS attendance_status
    FROM public.users u
    LEFT JOIN monthly_operator_stats logs ON logs.operator_id = u.id
    WHERE u.status = 'active'
      AND (
        (p_role IS NULL AND u.role = 'operator') OR
        (p_role = 'all' AND u.role = 'operator') OR
        (p_role IS NOT NULL AND p_role <> 'all' AND u.role = p_role)
      )
      AND (
        v_search_tokens IS NULL
        OR NOT EXISTS (
          SELECT 1
          FROM unnest(v_search_tokens) AS tok
          WHERE POSITION(
            tok IN LOWER(
              CONCAT_WS(
                ' ',
                u.full_name,
                u.employee_id,
                u.phone,
                u.phone_normalized,
                NULLIF(REGEXP_REPLACE(COALESCE(u.phone, ''), '\D', '', 'g'), ''),
                u.city,
                u.state,
                u.role
              )
            )
          ) = 0
        )
      )
      AND (p_state IS NULL OR p_state = '' OR p_state = 'all' OR u.state = p_state)
  ),
  filtered_attendance AS MATERIALIZED (
    SELECT *
    FROM employee_attendance ea
    WHERE (
      p_status IS NULL OR p_status = '' OR p_status = 'all' OR
      (p_status IN ('present', 'PRESENT') AND ea.present_days > 0 AND ea.half_days = 0) OR
      (p_status IN ('absent', 'ABSENT') AND ea.present_days = 0) OR
      (p_status IN ('half_day', 'HALF_DAY') AND ea.half_days > 0) OR
      (p_status = 'has_absences' AND ea.absent_days > 0) OR
      (p_status = 'perfect' AND ea.absent_days = 0 AND ea.present_days > 0) OR
      ea.attendance_status = p_status
    )
    AND (
      p_overtime IS NULL OR p_overtime = '' OR p_overtime = 'all' OR
      (p_overtime = 'with_ot' AND ea.overtime_minutes > 0) OR
      (p_overtime IN ('without_ot', 'no_ot') AND ea.overtime_minutes = 0)
    )
  ),
  kpi_totals AS (
    SELECT
      COUNT(*)::int AS total_employees,
      COUNT(*) FILTER (WHERE present_days > 0 AND half_days = 0)::int AS present_count,
      COUNT(*) FILTER (WHERE absent_days > 0 AND present_days = 0)::int AS absent_count,
      COUNT(*) FILTER (WHERE half_days > 0)::int AS half_day_count,
      COALESCE(SUM(worked_minutes), 0)::int AS total_worked_minutes,
      COALESCE(SUM(overtime_minutes), 0)::int AS total_ot_minutes
    FROM filtered_attendance
  ),
  page_rows AS (
    SELECT
      fa.employee_id,
      fa.full_name,
      fa.phone,
      fa.role,
      fa.city,
      fa.state,
      fa.shift_start_time,
      fa.shift_end_time,
      v_scheduled_days AS scheduled_days,
      fa.present_days,
      fa.half_days,
      fa.absent_days,
      fa.worked_minutes,
      fa.overtime_minutes,
      fa.breakdown_minutes,
      fa.attendance_status AS status,
      ROW_NUMBER() OVER (
        ORDER BY
          CASE WHEN p_sort_by = 'name_asc' THEN fa.full_name END ASC,
          CASE WHEN p_sort_by = 'name_desc' THEN fa.full_name END DESC,
          CASE WHEN p_sort_by = 'present_desc' THEN fa.present_days END DESC,
          CASE WHEN p_sort_by = 'absent_desc' THEN fa.absent_days END DESC,
          CASE WHEN p_sort_by = 'worked_desc' THEN fa.worked_minutes END DESC,
          CASE WHEN p_sort_by = 'ot_desc' THEN fa.overtime_minutes END DESC,
          fa.full_name ASC
      ) AS rn
    FROM filtered_attendance fa
    ORDER BY rn
    LIMIT GREATEST(p_page_size, 1)
    OFFSET v_offset
  )
  SELECT jsonb_build_object(
    'rows', COALESCE((SELECT jsonb_agg(row_to_json(pr)::jsonb - 'rn' ORDER BY pr.rn) FROM page_rows pr), '[]'::jsonb),
    'total', kt.total_employees,
    'page', p_page,
    'pageSize', p_page_size,
    'scheduledDays', v_scheduled_days,
    'kpis', jsonb_build_object(
      'totalEmployees', kt.total_employees,
      'presentCount', kt.present_count,
      'absentCount', kt.absent_count,
      'halfDayCount', kt.half_day_count,
      'totalWorkedMinutes', kt.total_worked_minutes,
      'totalOtMinutes', kt.total_ot_minutes
    )
  )
  INTO v_result
  FROM kpi_totals kt;

  RETURN v_result;
END;
$function$;

-- 4. Multi-token cross-column search in get_operation_logs
CREATE OR REPLACE FUNCTION public.get_operation_logs(
  view text DEFAULT 'machine'::text,
  machine_id uuid DEFAULT NULL::uuid,
  client_id uuid DEFAULT NULL::uuid,
  operator_id uuid DEFAULT NULL::uuid,
  start_date date DEFAULT NULL::date,
  end_date date DEFAULT NULL::date,
  search text DEFAULT NULL::text,
  cursor text DEFAULT NULL::text,
  "limit" integer DEFAULT 20,
  site text DEFAULT NULL::text,
  shift text DEFAULT NULL::text,
  breakdown_only boolean DEFAULT false,
  page integer DEFAULT NULL::integer,
  p_view text DEFAULT NULL::text,
  p_machine_id uuid DEFAULT NULL::uuid,
  p_client_id uuid DEFAULT NULL::uuid,
  p_operator_id uuid DEFAULT NULL::uuid,
  p_start_date date DEFAULT NULL::date,
  p_end_date date DEFAULT NULL::date,
  p_search text DEFAULT NULL::text,
  p_cursor text DEFAULT NULL::text,
  p_limit integer DEFAULT NULL::integer,
  p_site text DEFAULT NULL::text,
  p_shift text DEFAULT NULL::text,
  p_breakdown_only boolean DEFAULT NULL::boolean,
  p_page integer DEFAULT NULL::integer
)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller_id             uuid;
  v_caller_role           text;
  v_is_service_call       boolean := false;
  v_supervisor_scoped     boolean := false;

  v_effective_view        text;
  v_effective_machine_id  uuid;
  v_effective_client_id   uuid;
  v_effective_operator_id uuid;
  v_effective_start_date  date;
  v_effective_end_date    date;
  v_effective_search      text;
  v_search_tokens         text[];
  v_effective_cursor      text;
  v_effective_limit       integer;
  v_effective_site        text;
  v_effective_shift       text;
  v_effective_breakdown   boolean;
  v_effective_page        integer;

  v_b64                   text;
  v_cursor_json           jsonb;
  v_cursor_date           date;
  v_cursor_created        timestamptz;
  v_cursor_id             uuid;
  v_offset                integer := 0;

  v_total                 bigint := 0;
  v_window_total          bigint := NULL;
  v_next_cursor           text := NULL;
  v_rows                  jsonb := '[]'::jsonb;
  v_rec_count             integer := 0;

  v_last_log_date         date;
  v_last_created_at       timestamptz;
  v_last_id               uuid;
BEGIN
  v_is_service_call := (COALESCE(auth.role(), '') = 'service_role');
  IF NOT v_is_service_call THEN
    v_caller_id := auth.uid();
    IF v_caller_id IS NULL THEN
      RAISE EXCEPTION 'get_operation_logs: authentication required' USING ERRCODE = '42501';
    END IF;

    v_caller_role := public.current_user_role();
    IF v_caller_role IS NULL OR v_caller_role NOT IN ('super_admin', 'admin', 'manager', 'hr', 'supervisor', 'operator') THEN
      RAISE EXCEPTION 'get_operation_logs: forbidden for role %', COALESCE(v_caller_role, 'unknown')
        USING ERRCODE = '42501';
    END IF;
  END IF;

  v_effective_view := lower(trim(COALESCE(p_view, "view", 'machine')));
  v_effective_machine_id := COALESCE(p_machine_id, machine_id);
  v_effective_client_id := COALESCE(p_client_id, client_id);
  v_effective_operator_id := COALESCE(p_operator_id, operator_id);
  v_effective_start_date := COALESCE(p_start_date, start_date);
  v_effective_end_date := COALESCE(p_end_date, end_date);
  v_effective_search := NULLIF(
    BTRIM(REGEXP_REPLACE(LOWER(COALESCE(p_search, search, '')), '\s+', ' ', 'g')),
    ''
  );
  IF v_effective_search IS NOT NULL THEN
    v_search_tokens := string_to_array(v_effective_search, ' ');
  END IF;
  v_effective_cursor := NULLIF(trim(COALESCE(p_cursor, cursor)), '');
  v_effective_limit := GREATEST(1, LEAST(100, COALESCE(p_limit, "limit", 20)));
  v_effective_site := NULLIF(trim(COALESCE(p_site, site)), '');
  v_effective_shift := NULLIF(trim(COALESCE(p_shift, shift)), '');
  v_effective_breakdown := COALESCE(p_breakdown_only, breakdown_only, FALSE);
  v_effective_page := COALESCE(p_page, page);

  IF NOT v_is_service_call THEN
    IF v_caller_role = 'operator' THEN
      IF v_effective_operator_id IS NOT NULL AND v_effective_operator_id <> v_caller_id THEN
        RETURN jsonb_build_object('rows', '[]'::jsonb, 'nextCursor', NULL, 'total', 0);
      END IF;
      v_effective_operator_id := v_caller_id;
    ELSIF v_caller_role = 'supervisor' THEN
      v_supervisor_scoped := true;
    END IF;
  END IF;

  IF v_effective_cursor IS NOT NULL THEN
    BEGIN
      IF v_effective_cursor LIKE '{%' THEN
        v_cursor_json := v_effective_cursor::jsonb;
        v_cursor_date := (v_cursor_json->>'d')::date;
        v_cursor_created := (v_cursor_json->>'c')::timestamptz;
        v_cursor_id := (v_cursor_json->>'id')::uuid;
      ELSIF v_effective_cursor NOT LIKE '%|%' THEN
        BEGIN
          v_b64 := replace(replace(replace(replace(v_effective_cursor, E'\n', ''), E'\r', ''), '-', '+'), '_', '/');
          WHILE length(v_b64) % 4 <> 0 LOOP
            v_b64 := v_b64 || '=';
          END LOOP;
          v_cursor_json := convert_from(decode(v_b64, 'base64'), 'UTF8')::jsonb;
          v_cursor_date := (v_cursor_json->>'d')::date;
          v_cursor_created := (v_cursor_json->>'c')::timestamptz;
          v_cursor_id := (v_cursor_json->>'id')::uuid;
        EXCEPTION WHEN OTHERS THEN
          v_cursor_date := split_part(v_effective_cursor, '|', 1)::date;
          v_cursor_created := split_part(v_effective_cursor, '|', 2)::timestamptz;
          v_cursor_id := split_part(v_effective_cursor, '|', 3)::uuid;
        END;
      ELSE
        v_cursor_date := split_part(v_effective_cursor, '|', 1)::date;
        v_cursor_created := split_part(v_effective_cursor, '|', 2)::timestamptz;
        v_cursor_id := split_part(v_effective_cursor, '|', 3)::uuid;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_cursor_date := NULL;
      v_cursor_created := NULL;
      v_cursor_id := NULL;
    END;
  END IF;

  IF v_effective_page IS NOT NULL AND v_effective_page > 1 AND v_effective_cursor IS NULL THEN
    v_offset := (v_effective_page - 1) * v_effective_limit;
  END IF;

  WITH sup_machines AS (
    SELECT id FROM public.user_accessible_machine_ids(v_caller_id) AS id
    WHERE v_supervisor_scoped
  ),
  sup_operators AS (
    SELECT id FROM public.supervised_operator_ids(v_caller_id) AS id
    WHERE v_supervisor_scoped
  ),
  filtered_base AS (
    SELECT
      mhl.id,
      mhl.log_date,
      mhl.created_at,
      CASE WHEN v_cursor_date IS NULL THEN COUNT(*) OVER () ELSE NULL END AS total_count
    FROM public.machine_hour_logs mhl
    LEFT JOIN public.machines m ON m.id = mhl.machine_id
    LEFT JOIN public.clients c ON c.id = mhl.client_id
    LEFT JOIN public.users u ON u.id = mhl.operator_id
    WHERE (v_effective_machine_id IS NULL OR mhl.machine_id = v_effective_machine_id)
      AND (v_effective_client_id IS NULL OR mhl.client_id = v_effective_client_id)
      AND (v_effective_operator_id IS NULL OR mhl.operator_id = v_effective_operator_id)
      AND (v_effective_start_date IS NULL OR mhl.log_date >= v_effective_start_date)
      AND (v_effective_end_date IS NULL OR mhl.log_date <= v_effective_end_date)
      AND (v_effective_shift IS NULL OR mhl.shift = v_effective_shift OR mhl.shift_code = v_effective_shift)
      AND (v_effective_breakdown IS FALSE OR mhl.is_breakdown = TRUE)
      AND (v_effective_site IS NULL OR mhl.location ILIKE '%' || v_effective_site || '%')
      AND (
        NOT v_supervisor_scoped
        OR mhl.entered_by = v_caller_id
        OR mhl.machine_id IN (SELECT id FROM sup_machines)
        OR mhl.operator_id IN (SELECT id FROM sup_operators)
      )
      AND (
        v_search_tokens IS NULL
        OR NOT EXISTS (
          SELECT 1
          FROM unnest(v_search_tokens) AS tok
          WHERE POSITION(
            tok IN LOWER(
              CONCAT_WS(
                ' ',
                m.machine_id,
                m.model,
                m.serial_number,
                c.company_name,
                c.code,
                u.full_name,
                u.employee_id,
                u.phone,
                NULLIF(REGEXP_REPLACE(COALESCE(u.phone, ''), '\D', '', 'g'), ''),
                mhl.location,
                mhl.remarks,
                mhl.shift,
                mhl.shift_code
              )
            )
          ) = 0
        )
      )
      AND (
        v_cursor_date IS NULL OR
        (mhl.log_date, mhl.created_at, mhl.id) < (v_cursor_date, v_cursor_created, v_cursor_id)
      )
    ORDER BY mhl.log_date DESC, mhl.created_at DESC, mhl.id DESC
    OFFSET v_offset
    LIMIT (v_effective_limit + 1)
  ),
  hydrated_results AS (
    SELECT
      mhl.id,
      mhl.machine_id,
      mhl.client_id,
      mhl.operator_id,
      mhl.log_date,
      mhl.start_time,
      mhl.end_time,
      mhl.start_meter,
      mhl.end_meter,
      mhl.running_hours,
      mhl.normal_working_hours,
      mhl.overtime_hours,
      mhl.is_breakdown,
      mhl.breakdown_start_time,
      mhl.breakdown_end_time,
      mhl.breakdown_duration,
      mhl.breakdown_hours,
      mhl.shift,
      mhl.shift_code,
      mhl.shift_scheduled_minutes,
      mhl.location,
      mhl.remarks,
      mhl.conflict_flag,
      mhl.conflict_reason,
      mhl.conflict_status,
      mhl.created_at,
      COALESCE(mhl.breakdown_minutes, 0) AS breakdown_minutes,
      COALESCE(mhl.maintenance_minutes, 0) AS maintenance_minutes,
      COALESCE(m.machine_id, '') AS machine_code,
      COALESCE(m.model, '') AS machine_model,
      COALESCE(m.serial_number, '') AS machine_serial,
      COALESCE(c.company_name, '') AS client_name,
      COALESCE(u.full_name, '') AS operator_name,
      COALESCE(u.phone, '') AS operator_phone,
      fb.total_count,
      ROW_NUMBER() OVER (ORDER BY mhl.log_date DESC, mhl.created_at DESC, mhl.id DESC) AS page_row_num
    FROM filtered_base fb
    JOIN public.machine_hour_logs mhl ON mhl.id = fb.id
    LEFT JOIN public.machines m ON m.id = mhl.machine_id
    LEFT JOIN public.clients c ON c.id = mhl.client_id
    LEFT JOIN public.users u ON u.id = mhl.operator_id
  )
  SELECT
    (SELECT COUNT(*) FROM hydrated_results),
    (SELECT MAX(total_count) FROM hydrated_results),
    (SELECT log_date FROM hydrated_results WHERE page_row_num = v_effective_limit),
    (SELECT created_at FROM hydrated_results WHERE page_row_num = v_effective_limit),
    (SELECT id FROM hydrated_results WHERE page_row_num = v_effective_limit),
    COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', h.id,
            'machine_id', h.machine_id,
            'client_id', h.client_id,
            'operator_id', h.operator_id,
            'log_date', h.log_date,
            'start_time', h.start_time,
            'end_time', h.end_time,
            'start_meter', h.start_meter,
            'end_meter', h.end_meter,
            'running_hours', h.running_hours,
            'normal_working_hours', h.normal_working_hours,
            'overtime_hours', h.overtime_hours,
            'is_breakdown', h.is_breakdown,
            'breakdown_start_time', h.breakdown_start_time,
            'breakdown_end_time', h.breakdown_end_time,
            'breakdown_duration', h.breakdown_duration,
            'breakdown_hours', h.breakdown_hours,
            'shift', h.shift,
            'shift_code', h.shift_code,
            'shift_scheduled_minutes', h.shift_scheduled_minutes,
            'location', h.location,
            'remarks', h.remarks,
            'conflict_flag', h.conflict_flag,
            'conflict_reason', h.conflict_reason,
            'conflict_status', h.conflict_status,
            'created_at', h.created_at,
            'breakdown_minutes', h.breakdown_minutes,
            'maintenance_minutes', h.maintenance_minutes,
            'machine_code', h.machine_code,
            'machine_model', h.machine_model,
            'machine_serial', h.machine_serial,
            'client_name', h.client_name,
            'operator_name', h.operator_name,
            'operator_phone', h.operator_phone,
            'machine', jsonb_build_object(
              'id', h.machine_id,
              'machine_code', h.machine_code,
              'model', h.machine_model,
              'serial_number', h.machine_serial
            ),
            'client', jsonb_build_object(
              'id', h.client_id,
              'company_name', h.client_name,
              'client_name', h.client_name
            ),
            'operator', jsonb_build_object(
              'id', h.operator_id,
              'full_name', h.operator_name,
              'phone', h.operator_phone
            )
          )
          ORDER BY h.page_row_num
        )
        FROM hydrated_results h
        WHERE h.page_row_num <= v_effective_limit
      ),
      '[]'::jsonb
    )
  INTO
    v_rec_count,
    v_window_total,
    v_last_log_date,
    v_last_created_at,
    v_last_id,
    v_rows;

  IF v_window_total IS NOT NULL THEN
    v_total := v_window_total;
  ELSIF v_cursor_date IS NULL AND v_offset = 0 THEN
    v_total := 0;
  ELSE
    SELECT COUNT(*)
    INTO v_total
    FROM public.machine_hour_logs mhl
    LEFT JOIN public.machines m ON m.id = mhl.machine_id
    LEFT JOIN public.clients c ON c.id = mhl.client_id
    LEFT JOIN public.users u ON u.id = mhl.operator_id
    WHERE (v_effective_machine_id IS NULL OR mhl.machine_id = v_effective_machine_id)
      AND (v_effective_client_id IS NULL OR mhl.client_id = v_effective_client_id)
      AND (v_effective_operator_id IS NULL OR mhl.operator_id = v_effective_operator_id)
      AND (v_effective_start_date IS NULL OR mhl.log_date >= v_effective_start_date)
      AND (v_effective_end_date IS NULL OR mhl.log_date <= v_effective_end_date)
      AND (v_effective_shift IS NULL OR mhl.shift = v_effective_shift OR mhl.shift_code = v_effective_shift)
      AND (v_effective_breakdown IS FALSE OR mhl.is_breakdown = TRUE)
      AND (v_effective_site IS NULL OR mhl.location ILIKE '%' || v_effective_site || '%')
      AND (
        NOT v_supervisor_scoped
        OR mhl.entered_by = v_caller_id
        OR mhl.machine_id IN (SELECT public.user_accessible_machine_ids(v_caller_id))
        OR mhl.operator_id IN (SELECT public.supervised_operator_ids(v_caller_id))
      )
      AND (
        v_search_tokens IS NULL
        OR NOT EXISTS (
          SELECT 1
          FROM unnest(v_search_tokens) AS tok
          WHERE POSITION(
            tok IN LOWER(
              CONCAT_WS(
                ' ',
                m.machine_id,
                m.model,
                m.serial_number,
                c.company_name,
                c.code,
                u.full_name,
                u.employee_id,
                u.phone,
                NULLIF(REGEXP_REPLACE(COALESCE(u.phone, ''), '\D', '', 'g'), ''),
                mhl.location,
                mhl.remarks,
                mhl.shift,
                mhl.shift_code
              )
            )
          ) = 0
        )
      );
  END IF;

  IF v_rec_count > v_effective_limit AND v_last_id IS NOT NULL THEN
    v_next_cursor := rtrim(replace(replace(replace(replace(encode(convert_to(jsonb_build_object(
      'd', v_last_log_date,
      'c', to_char(v_last_created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'id', v_last_id
    )::text, 'UTF8'), 'base64'), E'\n', ''), E'\r', ''), '+', '-'), '/', '_'), '=');
  ELSE
    v_next_cursor := NULL;
  END IF;

  RETURN jsonb_build_object(
    'rows', v_rows,
    'nextCursor', v_next_cursor,
    'total', v_total
  );
END;
$function$;

-- 5. Include email, phone, phone_normalized, and street in get_users_directory multi-token search
CREATE OR REPLACE FUNCTION public.get_users_directory(
  p_search text DEFAULT NULL::text,
  p_role text DEFAULT 'all'::text,
  p_status text DEFAULT 'all'::text,
  p_state text DEFAULT 'all'::text,
  p_supervisor_id uuid DEFAULT NULL::uuid,
  p_kyc text DEFAULT 'all'::text,
  p_date_range text DEFAULT 'all'::text,
  p_sort text DEFAULT 'newest'::text,
  p_page integer DEFAULT 1,
  p_page_size integer DEFAULT 10,
  p_include_meta boolean DEFAULT true
)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_page        integer := greatest(1, coalesce(p_page, 1));
  v_size        integer := least(200, greatest(1, coalesce(p_page_size, 10)));
  v_offset      integer;
  v_actor       uuid := auth.uid();
  v_actor_role  text := nullif(lower(trim(coalesce(public.current_user_role(), ''))), '');
  v_role        text := nullif(lower(trim(coalesce(p_role, 'all'))), 'all');
  v_status      text := nullif(lower(trim(coalesce(p_status, 'all'))), 'all');
  v_state       text := nullif(trim(coalesce(p_state, 'all')), 'all');
  v_kyc         text := nullif(lower(trim(coalesce(p_kyc, 'all'))), 'all');
  v_range       text := nullif(lower(trim(coalesce(p_date_range, 'all'))), 'all');
  v_sort        text := lower(trim(coalesce(p_sort, 'newest')));
  v_search      text;
  v_pred        text := 'true';
  v_scope_pred  text := 'true';
  v_order_cols  text;
  v_order_in    text;
  v_order_out   text;
  v_sql         text;
  v_total       bigint := 0;
  v_rows        jsonb := '[]'::jsonb;
  v_summary     jsonb := NULL;
  v_supervisors jsonb := NULL;
  v_payload     jsonb;
  v_meta        jsonb;
  v_digits      text;
  v_phone       text;
  v_token       text;
  v_tokens      text[];
  v_token_pred  text[];
BEGIN
  IF v_actor IS NULL
     OR v_actor_role IS NULL
     OR v_actor_role NOT IN ('super_admin', 'admin', 'manager', 'hr', 'supervisor') THEN
    RETURN jsonb_build_object(
      'rows', '[]'::jsonb,
      'total', 0,
      'page', v_page,
      'page_size', v_size,
      'summary', jsonb_build_object('total', 0, 'active', 0, 'operators', 0, 'new_registrations', 0),
      'supervisors', '[]'::jsonb
    );
  END IF;

  v_offset := (v_page - 1) * v_size;

  IF v_actor_role = 'supervisor' THEN
    v_scope_pred := format(
      '((u.supervisor_id = %L OR EXISTS (SELECT 1 FROM public.user_supervisors us WHERE us.user_id = u.id AND us.supervisor_id = %L)) AND u.id <> %L)',
      v_actor::text, v_actor::text, v_actor::text
    );
  END IF;
  v_pred := v_pred || ' AND ' || v_scope_pred;

  IF v_role IS NOT NULL THEN
    IF v_role = 'operators' THEN
      v_pred := v_pred || $q$ AND u.role = 'operator'$q$;
    ELSIF v_role = 'managers' THEN
      v_pred := v_pred || $q$ AND u.role IN ('manager', 'admin', 'super_admin')$q$;
    ELSE
      v_pred := v_pred || format(' AND u.role = %L', v_role);
    END IF;
  END IF;

  IF v_status IS NOT NULL THEN
    v_pred := v_pred || format(' AND u.status = %L', v_status);
  END IF;

  IF v_state IS NOT NULL THEN
    v_pred := v_pred || format(' AND u.state = %L', v_state);
  END IF;

  IF p_supervisor_id IS NOT NULL THEN
    v_pred := v_pred || format(
      ' AND (u.supervisor_id = %L OR EXISTS (SELECT 1 FROM public.user_supervisors us WHERE us.user_id = u.id AND us.supervisor_id = %L))',
      p_supervisor_id::text, p_supervisor_id::text
    );
  END IF;

  IF v_kyc IS NOT NULL THEN
    IF v_kyc = 'verified' THEN
      v_pred := v_pred || $q$ AND u.aadhaar_number IS NOT NULL AND btrim(u.aadhaar_number) <> ''$q$;
    ELSIF v_kyc = 'unverified' THEN
      v_pred := v_pred || $q$ AND (u.aadhaar_number IS NULL OR btrim(u.aadhaar_number) = '')$q$;
    ELSIF v_kyc = 'fully_verified' THEN
      v_pred := v_pred || $q$ AND u.aadhaar_number IS NOT NULL AND btrim(u.aadhaar_number) <> '' AND u.license_number IS NOT NULL AND btrim(u.license_number) <> ''$q$;
    ELSIF v_kyc = 'aadhaar_only' THEN
      v_pred := v_pred || $q$ AND u.aadhaar_number IS NOT NULL AND btrim(u.aadhaar_number) <> '' AND (u.license_number IS NULL OR btrim(u.license_number) = '')$q$;
    ELSIF v_kyc = 'license_only' THEN
      v_pred := v_pred || $q$ AND (u.aadhaar_number IS NULL OR btrim(u.aadhaar_number) = '') AND u.license_number IS NOT NULL AND btrim(u.license_number) <> ''$q$;
    ELSIF v_kyc = 'pending_kyc' THEN
      v_pred := v_pred || $q$ AND (u.aadhaar_number IS NULL OR btrim(u.aadhaar_number) = '' OR u.license_number IS NULL OR btrim(u.license_number) = '')$q$;
    END IF;
  END IF;

  IF v_range IS NOT NULL THEN
    IF v_range = 'today' THEN
      v_pred := v_pred || format(' AND u.created_at >= %L', date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata');
    ELSIF v_range IN ('last_7_days', '7days') THEN
      v_pred := v_pred || format(' AND u.created_at >= %L', (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') - interval '7 days') AT TIME ZONE 'Asia/Kolkata');
    ELSIF v_range IN ('last_30_days', '30days') THEN
      v_pred := v_pred || format(' AND u.created_at >= %L', (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') - interval '30 days') AT TIME ZONE 'Asia/Kolkata');
    ELSIF v_range IN ('last_90_days', '90days') THEN
      v_pred := v_pred || format(' AND u.created_at >= %L', (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') - interval '90 days') AT TIME ZONE 'Asia/Kolkata');
    ELSIF v_range = 'this_year' THEN
      v_pred := v_pred || format(' AND u.created_at >= %L', date_trunc('year', (now() AT TIME ZONE 'Asia/Kolkata')) AT TIME ZONE 'Asia/Kolkata');
    END IF;
  END IF;

  v_search := nullif(trim(coalesce(p_search, '')), '');

  IF v_search IS NOT NULL THEN
    IF length(v_search) = 1 THEN
      v_pred := v_pred || format(
        ' AND (u.full_name ILIKE %L OR u.email ILIKE %L OR u.role ILIKE %L OR u.employee_id ILIKE %L OR u.city ILIKE %L)',
        v_search || '%', v_search || '%', v_search || '%', v_search || '%', v_search || '%'
      );
    ELSIF v_search ~ '^[0-9+()[:space:]-]+$' THEN
      v_digits := regexp_replace(v_search, '[^0-9]', '', 'g');
      IF length(v_digits) >= 3 THEN
        v_phone := v_digits;
        IF length(v_digits) = 12 AND left(v_digits, 2) = '91' THEN
          v_phone := substr(v_digits, 3);
        ELSIF length(v_digits) = 11 AND left(v_digits, 1) = '0' THEN
          v_phone := substr(v_digits, 2);
        END IF;
        IF length(v_phone) = 10 THEN
          v_pred := v_pred || format(
            ' AND (u.phone_normalized = %L OR u.phone ILIKE %L OR u.employee_id ILIKE %L',
            v_phone, '%' || v_phone || '%', '%' || v_digits || '%'
          );
        ELSE
          v_pred := v_pred || format(
            ' AND (u.phone_normalized ILIKE %L OR u.phone ILIKE %L OR u.employee_id ILIKE %L',
            '%' || v_phone || '%', '%' || v_phone || '%', '%' || v_digits || '%'
          );
        END IF;
        IF length(v_digits) >= 4 THEN
          v_pred := v_pred || format(' OR u.aadhaar_number ILIKE %L', '%' || v_digits || '%');
        END IF;
        v_pred := v_pred || ')';
      ELSE
        v_pred := v_pred || format(' AND u.employee_id ILIKE %L', '%' || v_digits || '%');
      END IF;
    ELSIF position('@' IN v_search) > 0 AND position(' ' IN v_search) = 0 THEN
      v_pred := v_pred || format(
        ' AND u.email ILIKE %L',
        '%' || replace(replace(replace(v_search, '\', '\\'), '%', '\%'), '_', '\_') || '%'
      );
    ELSE
      v_tokens := regexp_split_to_array(v_search, '[[:space:]]+');
      v_token_pred := NULL;
      FOREACH v_token IN ARRAY v_tokens LOOP
        v_token := replace(replace(replace(v_token, '\', '\\'), '%', '\%'), '_', '\_');
        IF v_token = '' THEN
          CONTINUE;
        END IF;
        v_token_pred := array_append(
          coalesce(v_token_pred, ARRAY[]::text[]),
          format(
            '(u.full_name ILIKE %L OR u.employee_id ILIKE %L OR u.email ILIKE %L OR u.phone ILIKE %L OR coalesce(u.phone_normalized, '''') ILIKE %L OR u.role ILIKE %L OR u.city ILIKE %L OR u.district ILIKE %L OR u.state ILIKE %L OR u.street ILIKE %L)',
            '%' || v_token || '%', '%' || v_token || '%', '%' || v_token || '%',
            '%' || v_token || '%', '%' || v_token || '%', '%' || v_token || '%',
            '%' || v_token || '%', '%' || v_token || '%', '%' || v_token || '%',
            '%' || v_token || '%'
          )
        );
      END LOOP;
      IF v_token_pred IS NULL THEN
        v_pred := v_pred || ' AND false';
      ELSIF array_length(v_token_pred, 1) = 1 THEN
        v_pred := v_pred || ' AND ' || v_token_pred[1];
      ELSE
        v_pred := v_pred || ' AND (' || array_to_string(v_token_pred, ' AND ') || ')';
      END IF;
    END IF;
  END IF;

  v_order_cols := CASE v_sort
    WHEN 'oldest'    THEN 'created_at ASC, id ASC'
    WHEN 'name_asc'  THEN 'full_name ASC, id ASC'
    WHEN 'name_desc' THEN 'full_name DESC, id ASC'
    WHEN 'role'      THEN 'role ASC, id ASC'
    WHEN 'role_asc'  THEN 'role ASC, id ASC'
    ELSE 'created_at DESC, id ASC'
  END;
  v_order_in  := 'u.' || replace(v_order_cols, ', ', ', u.');
  v_order_out := 'r.' || replace(v_order_cols, ', ', ', r.');

  v_sql := format($q$
    SELECT jsonb_build_object(
      'rows', coalesce(
        (SELECT jsonb_agg(to_jsonb(r) ORDER BY %5$s) FROM (
          SELECT
            u.id,
            u.employee_id,
            u.full_name,
            u.email,
            u.phone,
            u.role,
            u.status,
            u.city,
            u.district,
            u.state,
            u.state_id,
            u.street,
            u.shift_start_time,
            u.shift_end_time,
            u.machine_category,
            u.supervisor_id,
            u.complete_profile,
            u.created_at,
            u.updated_at,
            (u.aadhaar_number IS NOT NULL AND btrim(u.aadhaar_number) <> '') AS has_aadhaar,
            (u.license_number IS NOT NULL AND btrim(u.license_number) <> '') AS has_license,
            sup.full_name AS supervisor_name
          FROM public.users u
          LEFT JOIN public.users sup ON sup.id = u.supervisor_id
          WHERE %1$s
          ORDER BY %2$s
          LIMIT %3$s OFFSET %4$s
        ) r),
        '[]'::jsonb
      ),
      'total', (SELECT count(*) FROM public.users u WHERE %1$s)
    )
  $q$, v_pred, v_order_in, v_size, v_offset, v_order_out);

  EXECUTE v_sql INTO v_payload;
  v_rows := coalesce(v_payload->'rows', '[]'::jsonb);
  v_total := coalesce((v_payload->>'total')::bigint, 0);

  IF v_page = 1 AND coalesce(p_include_meta, true) THEN
    IF v_actor_role = 'supervisor' THEN
      v_sql := format($q$
        SELECT jsonb_build_object(
          'summary', (
            SELECT jsonb_build_object(
              'total', count(*),
              'active', count(*) FILTER (WHERE u.status = 'active'),
              'operators', count(*) FILTER (WHERE u.role = 'operator'),
              'new_registrations', count(*) FILTER (WHERE u.status = 'pending')
            )
            FROM public.users u
            WHERE %1$s
          ),
          'supervisors', '[]'::jsonb
        )
      $q$, v_scope_pred);
    ELSE
      v_sql := format($q$
        SELECT jsonb_build_object(
          'summary', (
            SELECT jsonb_build_object(
              'total', count(*),
              'active', count(*) FILTER (WHERE u.status = 'active'),
              'operators', count(*) FILTER (WHERE u.role = 'operator'),
              'new_registrations', count(*) FILTER (WHERE u.status = 'pending')
            )
            FROM public.users u
            WHERE %1$s
          ),
          'supervisors', (
            SELECT coalesce(
              jsonb_agg(jsonb_build_object('id', s.id, 'full_name', s.full_name, 'email', s.email) ORDER BY s.full_name),
              '[]'::jsonb
            )
            FROM public.users s
            WHERE s.role IN ('supervisor', 'admin', 'super_admin', 'manager')
              AND s.status = 'active'
          )
        )
      $q$, v_scope_pred);
    END IF;
    EXECUTE v_sql INTO v_meta;
    v_summary := v_meta->'summary';
    v_supervisors := coalesce(v_meta->'supervisors', '[]'::jsonb);
  END IF;

  RETURN jsonb_build_object(
    'rows', v_rows,
    'total', v_total,
    'page', v_page,
    'page_size', v_size,
    'summary', v_summary,
    'supervisors', v_supervisors
  );
END;
$function$;

NOTIFY pgrst, 'reload schema';

COMMIT;
