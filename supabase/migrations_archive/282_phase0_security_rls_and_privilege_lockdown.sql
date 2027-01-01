-- =============================================================================
-- Migration 282: Phase 0 Security, RLS & SECURITY DEFINER Privilege Lockdown
-- =============================================================================
-- 1. Revokes default EXECUTE privileges for PUBLIC/anon on newly created functions
--    in schema public so future migrations fail-closed by default.
-- 2. Drops dangerous/test unauthenticated SECURITY DEFINER functions
--    (`clean_dev_seed_data`, `test_check_auth_access`).
-- 3. Pins `search_path = public, pg_temp` on all user-defined functions in `public`
--    with mutable search_path.
-- 4. Hardens `can_manage_rfq()`, `is_marketing()`, `normalize_client_to_variable_shifts()`,
--    and `get_operation_logs()` with canonical RBAC, caller scope enforcement, and
--    single-pass count optimization.
-- 5. Revokes `PUBLIC, anon` EXECUTE on all SECURITY DEFINER functions except the
--    5 intentional public read RPCs (`get_active_supervisors_public`,
--    `get_public_jobs`, `get_public_job_by_slug`, `get_public_job_filters`,
--    `get_public_job_slugs`), and restricts trigger/internal/cron SECURITY DEFINER
--    functions strictly to `service_role`.
-- 6. Switches `v_push_delivery_metrics`, `v_push_device_health`, and
--    `machine_hour_log_effective` to `security_invoker = true` and revokes anon access.
-- 7. Closes critical permissive RLS bypasses:
--    - Drops legacy `operators_insert_own_logs` on `public.machine_hour_logs`
--    -Scopes `insert_machine_hour_logs` to `authenticated` with `(SELECT auth.uid())`
--     and IST 7-day date window
--    - Tightens `audit_logs_insert_authenticated` from `WITH CHECK (true)` to
--     `WITH CHECK (user_id = (SELECT auth.uid()))`.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Fail-Closed Default Function Privileges in schema `public`
-- -----------------------------------------------------------------------------
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon;

DO $$
BEGIN
  BEGIN
    EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon';
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
  BEGIN
    EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon';
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
END $$;

-- -----------------------------------------------------------------------------
-- 2. Drop Dangerous / Test Functions Never Valid in Runtime API
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.clean_dev_seed_data();
DROP FUNCTION IF EXISTS public.test_check_auth_access();

-- -----------------------------------------------------------------------------
-- 3. Pin `search_path = public, pg_temp` on All Non-Extension Functions
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS fn_sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prokind = 'f'
      AND p.proconfig IS NULL
      AND NOT EXISTS (
        SELECT 1
        FROM pg_depend d
        WHERE d.classid = 'pg_proc'::regclass
          AND d.objid = p.oid
          AND d.deptype = 'e'
      )
  LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path = public, pg_temp', r.fn_sig);
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 4. Canonicalize Role Helpers (`can_manage_rfq`, `is_marketing`, `is_admin`, `is_supervisor_or_admin`)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_manage_rfq()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.id = (SELECT auth.uid())
      AND u.role IN ('super_admin', 'admin', 'manager')
      AND u.status = 'active'
  );
$function$;

CREATE OR REPLACE FUNCTION public.is_marketing()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.id = (SELECT auth.uid())
      AND u.role IN ('super_admin', 'admin', 'manager')
      AND u.status = 'active'
  );
$function$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT COALESCE(public.current_user_role() IN ('super_admin', 'admin'), false);
$function$;

CREATE OR REPLACE FUNCTION public.is_supervisor_or_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT COALESCE(public.current_user_role() IN ('super_admin', 'admin', 'manager', 'supervisor'), false);
$function$;

-- -----------------------------------------------------------------------------
-- 5. Harden `normalize_client_to_variable_shifts(uuid)` with Caller Role Guard
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.normalize_client_to_variable_shifts(p_client_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_caller_id   uuid;
  v_caller_role text;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND NOT (auth.uid() IS NULL AND session_user IN ('postgres', 'supabase_admin')) THEN
    v_caller_id := auth.uid();
    IF v_caller_id IS NULL THEN
      RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
    END IF;
    v_caller_role := public.current_user_role();
    IF v_caller_role IS NULL OR v_caller_role NOT IN ('super_admin', 'admin', 'manager') THEN
      RAISE EXCEPTION 'Not authorized to normalize client shift configuration' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF p_client_id IS NULL THEN
    RETURN;
  END IF;

  WITH ranked AS (
    SELECT
      oma.id,
      ROW_NUMBER() OVER (
        PARTITION BY oma.machine_id, oma.operator_id
        ORDER BY oma.is_active DESC, oma.valid_from ASC, oma.assigned_at ASC, oma.created_at ASC
      ) AS rn
    FROM public.operator_machine_assignments oma
    JOIN public.machines m ON m.id = oma.machine_id
    WHERE m.client_id = p_client_id
      AND oma.is_active = true
  )
  UPDATE public.operator_machine_assignments oma
  SET is_active = false,
      ended_at = NOW(),
      end_reason = 'shift_changed',
      updated_at = NOW()
  FROM ranked r
  WHERE oma.id = r.id
    AND r.rn > 1;

  UPDATE public.operator_machine_assignments oma
  SET shift_code = NULL,
      updated_at = NOW()
  FROM public.machines m
  WHERE oma.machine_id = m.id
    AND m.client_id = p_client_id
    AND oma.shift_code IS NOT NULL;

  UPDATE public.client_operator_assignments coa
  SET shift_code = NULL,
      updated_at = NOW()
  WHERE coa.client_id = p_client_id
    AND coa.shift_code IS NOT NULL;

  DELETE FROM public.client_shift_codes
  WHERE client_id = p_client_id;
END;
$function$;

-- -----------------------------------------------------------------------------
-- 6. Harden & Single-Pass Optimize `get_operation_logs(...)`
-- -----------------------------------------------------------------------------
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
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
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
  -- 1. Strict Caller Authentication & Role/Scope Resolution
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
  v_effective_search := NULLIF(trim(COALESCE(p_search, search)), '');
  v_effective_cursor := NULLIF(trim(COALESCE(p_cursor, cursor)), '');
  v_effective_limit := GREATEST(1, LEAST(100, COALESCE(p_limit, "limit", 20)));
  v_effective_site := NULLIF(trim(COALESCE(p_site, site)), '');
  v_effective_shift := NULLIF(trim(COALESCE(p_shift, shift)), '');
  v_effective_breakdown := COALESCE(p_breakdown_only, breakdown_only, FALSE);
  v_effective_page := COALESCE(p_page, page);

  -- Enforce caller scope boundaries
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

  -- Single-pass paged query (computes COUNT(*) OVER() when cursor is NULL to avoid 2nd scan)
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
        v_effective_search IS NULL OR
        m.machine_id ILIKE '%' || v_effective_search || '%' OR
        m.model ILIKE '%' || v_effective_search || '%' OR
        c.company_name ILIKE '%' || v_effective_search || '%' OR
        u.full_name ILIKE '%' || v_effective_search || '%'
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
        v_effective_search IS NULL OR
        m.machine_id ILIKE '%' || v_effective_search || '%' OR
        m.model ILIKE '%' || v_effective_search || '%' OR
        c.company_name ILIKE '%' || v_effective_search || '%' OR
        u.full_name ILIKE '%' || v_effective_search || '%'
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

-- -----------------------------------------------------------------------------
-- 7. Revoke `PUBLIC, anon` on SECURITY DEFINER Functions & Lock Down Internal Functions
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  r record;
BEGIN
  -- 7a. Revoke PUBLIC and anon from ALL SECURITY DEFINER functions except the 5 intentional public read RPCs
  FOR r IN
    SELECT
      p.oid::regprocedure AS fn_sig,
      p.proname,
      pg_get_function_result(p.oid) AS ret_type
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prosecdef = true
      AND p.proname NOT IN (
        'get_active_supervisors_public',
        'get_public_jobs',
        'get_public_job_by_slug',
        'get_public_job_filters',
        'get_public_job_slugs'
      )
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', r.fn_sig);

    -- Trigger functions and internal/cron/legacy/service-only functions should NOT be callable via PostgREST by authenticated users
    IF r.ret_type = 'trigger' OR r.proname IN (
      '_cleanup_duplicate_shift_logs',
      '_get_operator_entry_context_impl',
      '_get_today_shift_log_monitor_impl',
      '_get_today_shift_monitor_summary_impl',
      '_machine_day_rollups_apply',
      '_machine_day_rollups_delta',
      '_monitor_legacy',
      '_paginated_legacy',
      'apply_document_replacement_pointer',
      'approval_apply_account_deletion',
      'approval_apply_document_replace',
      'approval_apply_document_verify',
      'approval_apply_handler',
      'approval_apply_profile_change',
      'approval_apply_registration',
      'approval_expire_due',
      'begin_push_send',
      'claim_push_batch',
      'cleanup_push_notifications_retention',
      'close_expired_job_postings',
      'dashboard_global_metrics_live',
      'enqueue_final_lock_warning',
      'enqueue_notification',
      'enqueue_pending_digest',
      'enqueue_shift_end_reminders',
      'enqueue_supervisor_digest',
      'finish_push_batch',
      'get_operations_monitor_realtime_matrix',
      'get_pending_shift_slots',
      'get_today_shift_log_monitor_export',
      'get_today_shift_log_monitor_v1',
      'notification_still_relevant',
      'recompute_maintenance',
      'refresh_machine_assigned_operators',
      'relieve_operator_other_clients_atomic',
      'submit_job_application_atomic',
      'submit_rfq'
    ) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM authenticated', r.fn_sig);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.fn_sig);
    END IF;
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 8. Convert Views to `security_invoker = true` & Revoke Anon Access
-- -----------------------------------------------------------------------------
ALTER VIEW IF EXISTS public.v_push_delivery_metrics SET (security_invoker = true);
REVOKE ALL ON TABLE public.v_push_delivery_metrics FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.v_push_delivery_metrics TO service_role;

ALTER VIEW IF EXISTS public.v_push_device_health SET (security_invoker = true);
REVOKE ALL ON TABLE public.v_push_device_health FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.v_push_device_health TO service_role;

ALTER VIEW IF EXISTS public.machine_hour_log_effective SET (security_invoker = true);
REVOKE ALL ON TABLE public.machine_hour_log_effective FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.machine_hour_log_effective TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 9. Close Critical Permissive RLS Bypasses (`machine_hour_logs`, `audit_logs`)
-- -----------------------------------------------------------------------------
-- 9a. Drop legacy unrestricted `operators_insert_own_logs` that bypassed 7-day & scope rules
DROP POLICY IF EXISTS "operators_insert_own_logs" ON public.machine_hour_logs;

-- 9b. Recreate `insert_machine_hour_logs` scoped strictly `TO authenticated`, InitPlan-hoisted, IST-dated
DROP POLICY IF EXISTS "insert_machine_hour_logs" ON public.machine_hour_logs;
CREATE POLICY "insert_machine_hour_logs" ON public.machine_hour_logs
  FOR INSERT TO authenticated
  WITH CHECK (
    (
      operator_id = (SELECT auth.uid())
      AND log_date >= ((NOW() AT TIME ZONE 'Asia/Kolkata')::date - 7)
      AND log_date <= (NOW() AT TIME ZONE 'Asia/Kolkata')::date
      AND machine_id IN (SELECT public.user_accessible_machine_ids())
    )
    OR (SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text])
    OR (
      (SELECT public.current_user_role()) = 'supervisor'::text
      AND (
        operator_id IN (SELECT public.supervised_operator_ids())
        OR machine_id IN (SELECT public.user_accessible_machine_ids())
      )
    )
  );

-- 9c. Tighten `audit_logs_insert_authenticated` so authenticated users cannot forge another actor's user_id
DROP POLICY IF EXISTS "audit_logs_insert_authenticated" ON public.audit_logs;
CREATE POLICY "audit_logs_insert_authenticated" ON public.audit_logs
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()));

NOTIFY pgrst, 'reload schema';

COMMIT;
