-- =============================================================================
-- Migration 312: Fix running-logs pagination ceiling, site_id UUID vs legacy
--                location matching, and summary KPIs across get_operation_logs,
--                get_operations_summary, and machine_hour_logs_export_view.
-- =============================================================================

BEGIN;

-- 1. Speed up explicit site_id filtering on running logs
CREATE INDEX IF NOT EXISTS idx_machine_hour_logs_site_date
  ON public.machine_hour_logs (site_id, log_date DESC)
  WHERE site_id IS NOT NULL;

-- 2. Expose site_id on machine_hour_logs_export_view (appended at end to preserve
--    existing view column ordinals and data types, keeping security_invoker = true)
CREATE OR REPLACE VIEW public.machine_hour_logs_export_view
WITH (security_invoker = true) AS
SELECT
  mhl.id,
  mhl.machine_id,
  mhl.operator_id,
  mhl.supervisor_id,
  mhl.client_id,
  mhl.log_date,
  mhl.start_meter,
  mhl.end_meter,
  mhl.running_hours,
  mhl.start_time,
  mhl.end_time,
  mhl.overtime_hours,
  mhl.normal_working_hours,
  mhl.is_breakdown,
  mhl.is_standby,
  mhl.standby_reason,
  mhl.shift,
  mhl.shift_code,
  mhl.location,
  mhl.remarks,
  mhl.breakdown_start_time,
  mhl.breakdown_end_time,
  mhl.breakdown_duration,
  mhl.breakdown_hours,
  mhl.breakdown_minutes,
  mhl.maintenance_minutes,
  mhl.machine_condition,
  mhl.conflict_flag,
  mhl.conflict_reason,
  mhl.conflict_status,
  mhl.idempotency_key,
  mhl.created_at,
  m.machine_id AS machine_code,
  m.machine_name,
  m.model AS machine_model,
  m.serial_number AS machine_serial_number,
  m.customer_name AS machine_customer_name,
  m.customer_address AS machine_customer_address,
  m.city AS machine_city,
  c.code AS client_code,
  c.company_name AS client_company_name,
  c.city AS client_city,
  c.district AS client_district,
  c.state AS client_state,
  c.street AS client_street,
  u.full_name AS operator_full_name,
  u.phone AS operator_phone,
  u.email AS operator_email,
  sup.full_name AS supervisor_full_name,
  concat_ws(
    ' '::text,
    mhl.log_date::text,
    mhl.location,
    mhl.remarks,
    mhl.shift,
    mhl.shift_code,
    m.machine_id,
    m.machine_name,
    m.model,
    m.serial_number,
    c.code,
    c.company_name,
    u.full_name
  ) AS search_text,
  mhl.site_id
FROM public.machine_hour_logs mhl
LEFT JOIN public.machines m ON m.id = mhl.machine_id
LEFT JOIN public.clients c ON c.id = mhl.client_id
LEFT JOIN public.users u ON u.id = mhl.operator_id
LEFT JOIN public.users sup ON sup.id = mhl.supervisor_id;

REVOKE ALL ON public.machine_hour_logs_export_view FROM PUBLIC, anon;
GRANT SELECT ON public.machine_hour_logs_export_view TO authenticated, service_role;

-- 3. Update get_operation_logs:
--    - Raise max page limit from 100 -> 1000 so Web & Native Mobile receive full
--      month batches without silently dropping logs or machines.
--    - Resolve client_sites UUIDs properly (matching mhl.site_id OR legacy
--      mhl.site_id IS NULL rows whose location matches the selected site).
--    - Include site_id in returned JSON rows for accurate client-side filtering.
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
  v_site_uuid             uuid := NULL;
  v_site_terms            text[] := ARRAY[]::text[];
  v_site_allow_blank      boolean := false;
  v_resolved_client_id    uuid;
  v_client_site_count     integer := 0;
  v_site_record           record;
  v_client_street         text;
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
  v_effective_limit := GREATEST(1, LEAST(1000, COALESCE(p_limit, "limit", 20)));
  v_effective_site := NULLIF(trim(COALESCE(p_site, site)), '');
  IF v_effective_site IS NOT NULL AND lower(v_effective_site) IN ('all', 'null', 'undefined') THEN
    v_effective_site := NULL;
  END IF;
  v_effective_shift := NULLIF(trim(COALESCE(p_shift, shift)), '');
  v_effective_breakdown := COALESCE(p_breakdown_only, breakdown_only, FALSE);
  v_effective_page := COALESCE(p_page, page);

  -- Resolve site UUID -> site_id + legacy location match terms once per RPC call
  IF v_effective_site IS NOT NULL AND v_effective_site ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_site_uuid := v_effective_site::uuid;
    SELECT cs.client_id, cs.site_name, cs.street, cs.city, cs.address_full, cs.is_default
    INTO v_site_record
    FROM public.client_sites cs
    WHERE cs.id = v_site_uuid;

    IF FOUND THEN
      v_resolved_client_id := COALESCE(v_effective_client_id, v_site_record.client_id);
      SELECT COUNT(*)::integer
      INTO v_client_site_count
      FROM public.client_sites cs2
      WHERE cs2.client_id = v_resolved_client_id
        AND cs2.deleted_at IS NULL;

      v_site_allow_blank := COALESCE(v_client_site_count <= 1 OR v_site_record.is_default, FALSE);

      SELECT COALESCE(array_agg(DISTINCT term), ARRAY[]::text[])
      INTO v_site_terms
      FROM (
        SELECT NULLIF(btrim(v_site_record.street), '') AS term
        UNION ALL
        SELECT NULLIF(btrim(v_site_record.site_name), '') AS term
        UNION ALL
        SELECT NULLIF(btrim(v_site_record.address_full), '') AS term
        UNION ALL
        SELECT CASE
          WHEN NULLIF(btrim(v_site_record.street), '') IS NOT NULL
           AND NULLIF(btrim(v_site_record.city), '') IS NOT NULL
          THEN btrim(v_site_record.street) || ', ' || btrim(v_site_record.city)
          ELSE NULL
        END AS term
        UNION ALL
        SELECT CASE
          WHEN NULLIF(btrim(v_site_record.city), '') IS NOT NULL
           AND (
             v_client_site_count <= 1
             OR NOT EXISTS (
               SELECT 1
               FROM public.client_sites cs3
               WHERE cs3.client_id = v_resolved_client_id
                 AND cs3.deleted_at IS NULL
                 AND cs3.id <> v_site_uuid
                 AND lower(btrim(COALESCE(cs3.city, ''))) = lower(btrim(v_site_record.city))
             )
           )
          THEN btrim(v_site_record.city)
          ELSE NULL
        END AS term
      ) t
      WHERE term IS NOT NULL AND length(term) >= 2;

      IF v_client_site_count <= 1 AND v_resolved_client_id IS NOT NULL THEN
        SELECT NULLIF(btrim(c.street), '') INTO v_client_street
        FROM public.clients c WHERE c.id = v_resolved_client_id;
        IF v_client_street IS NOT NULL AND length(v_client_street) >= 2 AND NOT (v_client_street = ANY(v_site_terms)) THEN
          v_site_terms := array_append(v_site_terms, v_client_street);
        END IF;
      END IF;
    END IF;
  END IF;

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
      AND (
        v_effective_site IS NULL
        OR (
          v_site_uuid IS NOT NULL AND (
            mhl.site_id = v_site_uuid
            OR (
              mhl.site_id IS NULL
              AND (
                (NULLIF(btrim(COALESCE(mhl.location, '')), '') IS NULL AND v_site_allow_blank)
                OR (
                  NULLIF(btrim(COALESCE(mhl.location, '')), '') IS NOT NULL
                  AND COALESCE(array_length(v_site_terms, 1), 0) > 0
                  AND EXISTS (
                    SELECT 1
                    FROM unnest(v_site_terms) AS st
                    WHERE lower(btrim(mhl.location)) = lower(st)
                       OR lower(btrim(mhl.location)) LIKE '%' || lower(st) || '%'
                       OR lower(st) LIKE '%' || lower(btrim(mhl.location)) || '%'
                  )
                )
              )
            )
          )
        )
        OR (
          v_site_uuid IS NULL
          AND mhl.location ILIKE '%' || v_effective_site || '%'
        )
      )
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
      mhl.site_id,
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
            'site_id', h.site_id,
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
      AND (
        v_effective_site IS NULL
        OR (
          v_site_uuid IS NOT NULL AND (
            mhl.site_id = v_site_uuid
            OR (
              mhl.site_id IS NULL
              AND (
                (NULLIF(btrim(COALESCE(mhl.location, '')), '') IS NULL AND v_site_allow_blank)
                OR (
                  NULLIF(btrim(COALESCE(mhl.location, '')), '') IS NOT NULL
                  AND COALESCE(array_length(v_site_terms, 1), 0) > 0
                  AND EXISTS (
                    SELECT 1
                    FROM unnest(v_site_terms) AS st
                    WHERE lower(btrim(mhl.location)) = lower(st)
                       OR lower(btrim(mhl.location)) LIKE '%' || lower(st) || '%'
                       OR lower(st) LIKE '%' || lower(btrim(mhl.location)) || '%'
                  )
                )
              )
            )
          )
        )
        OR (
          v_site_uuid IS NULL
          AND mhl.location ILIKE '%' || v_effective_site || '%'
        )
      )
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

-- 4. Update get_operations_summary to handle client_sites UUID filters accurately
CREATE OR REPLACE FUNCTION public.get_operations_summary(
  p_client_id uuid DEFAULT NULL::uuid,
  p_machine_id uuid DEFAULT NULL::uuid,
  p_operator_id uuid DEFAULT NULL::uuid,
  p_site text DEFAULT NULL::text,
  p_start_date date DEFAULT NULL::date,
  p_end_date date DEFAULT NULL::date
)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_result             jsonb;
  v_site_clean         text;
  v_site_uuid          uuid := NULL;
  v_site_terms         text[] := ARRAY[]::text[];
  v_site_allow_blank   boolean := false;
  v_resolved_client_id uuid;
  v_client_site_count  integer := 0;
  v_site_record        record;
  v_client_street      text;
BEGIN
  v_site_clean := NULLIF(btrim(COALESCE(p_site, '')), '');
  IF v_site_clean IS NOT NULL AND lower(v_site_clean) IN ('all', 'null', 'undefined') THEN
    v_site_clean := NULL;
  END IF;

  IF v_site_clean IS NOT NULL AND v_site_clean ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_site_uuid := v_site_clean::uuid;

    SELECT cs.client_id, cs.site_name, cs.street, cs.city, cs.address_full, cs.is_default
    INTO v_site_record
    FROM public.client_sites cs
    WHERE cs.id = v_site_uuid;

    IF FOUND THEN
      v_resolved_client_id := COALESCE(p_client_id, v_site_record.client_id);
      SELECT COUNT(*)::integer
      INTO v_client_site_count
      FROM public.client_sites cs2
      WHERE cs2.client_id = v_resolved_client_id
        AND cs2.deleted_at IS NULL;

      v_site_allow_blank := COALESCE(v_client_site_count <= 1 OR v_site_record.is_default, FALSE);

      SELECT COALESCE(array_agg(DISTINCT term), ARRAY[]::text[])
      INTO v_site_terms
      FROM (
        SELECT NULLIF(btrim(v_site_record.street), '') AS term
        UNION ALL
        SELECT NULLIF(btrim(v_site_record.site_name), '') AS term
        UNION ALL
        SELECT NULLIF(btrim(v_site_record.address_full), '') AS term
        UNION ALL
        SELECT CASE
          WHEN NULLIF(btrim(v_site_record.street), '') IS NOT NULL
           AND NULLIF(btrim(v_site_record.city), '') IS NOT NULL
          THEN btrim(v_site_record.street) || ', ' || btrim(v_site_record.city)
          ELSE NULL
        END AS term
        UNION ALL
        SELECT CASE
          WHEN NULLIF(btrim(v_site_record.city), '') IS NOT NULL
           AND (
             v_client_site_count <= 1
             OR NOT EXISTS (
               SELECT 1
               FROM public.client_sites cs3
               WHERE cs3.client_id = v_resolved_client_id
                 AND cs3.deleted_at IS NULL
                 AND cs3.id <> v_site_uuid
                 AND lower(btrim(COALESCE(cs3.city, ''))) = lower(btrim(v_site_record.city))
             )
           )
          THEN btrim(v_site_record.city)
          ELSE NULL
        END AS term
      ) t
      WHERE term IS NOT NULL AND length(term) >= 2;

      IF v_client_site_count <= 1 AND v_resolved_client_id IS NOT NULL THEN
        SELECT NULLIF(btrim(c.street), '') INTO v_client_street
        FROM public.clients c WHERE c.id = v_resolved_client_id;
        IF v_client_street IS NOT NULL AND length(v_client_street) >= 2 AND NOT (v_client_street = ANY(v_site_terms)) THEN
          v_site_terms := array_append(v_site_terms, v_client_street);
        END IF;
      END IF;
    END IF;

    SELECT jsonb_build_object(
      'total_logs', COALESCE(COUNT(*), 0)::bigint,
      'total_run_hours', ROUND(COALESCE(SUM(mhl.running_hours), 0)::numeric, 1),
      'total_ot_hours', ROUND(COALESCE(SUM(mhl.overtime_hours), 0)::numeric, 1),
      'total_working_hours', ROUND(COALESCE(SUM(COALESCE(NULLIF(mhl.normal_working_hours, 0), 8.0) + COALESCE(mhl.overtime_hours, 0)), 0)::numeric, 1),
      'total_breakdowns', COALESCE(COUNT(*) FILTER (WHERE mhl.is_breakdown), 0)::bigint,
      'logged_days_count', COUNT(DISTINCT mhl.log_date)
    )
    INTO v_result
    FROM public.machine_hour_logs mhl
    WHERE (p_client_id IS NULL OR mhl.client_id = p_client_id)
      AND (p_machine_id IS NULL OR mhl.machine_id = p_machine_id)
      AND (p_operator_id IS NULL OR mhl.operator_id = p_operator_id)
      AND (p_start_date IS NULL OR mhl.log_date >= p_start_date)
      AND (p_end_date IS NULL OR mhl.log_date <= p_end_date)
      AND (
        mhl.site_id = v_site_uuid
        OR (
          mhl.site_id IS NULL
          AND (
            (NULLIF(btrim(COALESCE(mhl.location, '')), '') IS NULL AND v_site_allow_blank)
            OR (
              NULLIF(btrim(COALESCE(mhl.location, '')), '') IS NOT NULL
              AND COALESCE(array_length(v_site_terms, 1), 0) > 0
              AND EXISTS (
                SELECT 1
                FROM unnest(v_site_terms) AS st
                WHERE lower(btrim(mhl.location)) = lower(st)
                   OR lower(btrim(mhl.location)) LIKE '%' || lower(st) || '%'
                   OR lower(st) LIKE '%' || lower(btrim(mhl.location)) || '%'
              )
            )
          )
        )
      );

    RETURN v_result;
  END IF;

  SELECT jsonb_build_object(
    'total_logs', COALESCE(SUM(r.log_count), 0)::bigint,
    'total_run_hours', ROUND(COALESCE(SUM(r.running_hours), 0)::numeric, 1),
    'total_ot_hours', ROUND(COALESCE(SUM(r.ot_hours), 0)::numeric, 1),
    'total_working_hours', ROUND(COALESCE(SUM(r.working_hours), 0)::numeric, 1),
    'total_breakdowns', COALESCE(SUM(r.breakdown_count), 0)::bigint,
    'logged_days_count', COUNT(DISTINCT r.log_date)
  )
  INTO v_result
  FROM public.machine_day_rollups r
  WHERE (p_client_id IS NULL OR r.client_id = p_client_id)
    AND (p_machine_id IS NULL OR r.machine_id = p_machine_id)
    AND (p_operator_id IS NULL OR r.operator_id = p_operator_id)
    AND (p_start_date IS NULL OR r.log_date >= p_start_date)
    AND (p_end_date IS NULL OR r.log_date <= p_end_date)
    AND (
      v_site_clean IS NULL
      OR r.location ILIKE '%' || v_site_clean || '%'
      OR (
        p_client_id IS NOT NULL
        AND r.location = (SELECT c.street FROM public.clients c WHERE c.id = p_client_id)
      )
    );

  RETURN v_result;
END;
$function$;

COMMIT;
