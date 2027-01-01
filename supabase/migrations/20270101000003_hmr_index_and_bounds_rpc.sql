-- =============================================================================
-- Migration 321: Harden Machine HMR Chronology, Bounds Resolution & Validation
-- Target: Development (vlmxciuogczumumrwyot)
--
-- Goals:
-- 1. Partial covering index for sub-ms chronological prev/next HMR lookups.
-- 2. Internal chronological helper `_resolve_machine_hmr_bounds` + `_sync_machine_latest_hour_meter`
--    plus single-roundtrip authenticated RPC `get_machine_hmr_bounds`.
-- 3. Upgrade `_get_operator_entry_context_impl` and `get_admin_machine_logsheet_data`
--    to resolve `last_hmr` / `last_log` / `hmr_bounds` strictly by chronological
--    (log_date, start_datetime / shift_code, end_datetime) instead of created_at.
-- 4. Harden `submit_operator_hour_log_atomic`, `admin_edit_shift_hour_log`,
--    `admin_batch_save_machine_logsheet`, `import_machine_hour_logs_bulk`, and
--    `delete_machine_hour_log` with:
--    - Machine-level advisory locks BEFORE bounds validation (zero TOCTOU race)
--    - No regression below previous chronological shift closing HMR
--    - Operator strict continuity match against previous shift closing HMR (±0.05h)
--    - Staff continuity gap remark + automatic review flagging (>0.05h)
--    - Next chronological shift ceiling guard (no overshoot into subsequent opening HMR)
--    - Same Start & End HMR (0.0 running hours) when NOT breakdown/standby:
--      requires non-empty explanatory remark (>= 5 chars) + auto-review flag
--    - Deterministic machine.hour_meter synchronization on submit/edit/delete/review
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Covering Partial Index for Fast Chronological Bounds Queries
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_mhl_active_machine_start_hmr
  ON public.machine_hour_logs (
    machine_id,
    start_datetime DESC NULLS LAST,
    end_datetime DESC NULLS LAST,
    log_date DESC,
    created_at DESC,
    id DESC
  )
  INCLUDE (
    start_meter,
    end_meter,
    shift_code,
    shift,
    operator_id,
    entered_by,
    entry_source,
    is_standby,
    is_breakdown,
    remarks
  )
  WHERE (is_active_slot = true);

-- ---------------------------------------------------------------------------
-- 2. Private Utility Helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._parse_hmr_time_text(p_time text)
RETURNS time
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_clean text := NULLIF(BTRIM(COALESCE(p_time, '')), '');
BEGIN
  IF v_clean IS NULL OR v_clean IN ('-', '—') THEN
    RETURN NULL;
  END IF;
  RETURN v_clean::time;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public._sync_machine_latest_hour_meter(
  p_machine_id uuid,
  p_fallback_meter numeric DEFAULT NULL
)
RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_latest_meter  numeric;
  v_current_meter numeric;
  v_next_meter    numeric;
BEGIN
  IF p_machine_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT m.hour_meter INTO v_current_meter
  FROM public.machines m
  WHERE m.id = p_machine_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT l.end_meter INTO v_latest_meter
  FROM public.machine_hour_logs l
  WHERE l.machine_id = p_machine_id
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

  IF v_latest_meter IS NOT NULL THEN
    v_next_meter := v_latest_meter;
  ELSIF p_fallback_meter IS NOT NULL THEN
    v_next_meter := p_fallback_meter;
  ELSE
    v_next_meter := v_current_meter;
  END IF;

  IF v_next_meter IS DISTINCT FROM v_current_meter THEN
    UPDATE public.machines
    SET hour_meter = v_next_meter,
        updated_at = NOW()
    WHERE id = p_machine_id;
  END IF;

  RETURN COALESCE(v_next_meter, 0);
END;
$$;

CREATE OR REPLACE FUNCTION public._append_machine_log_review_flags(
  p_log_id uuid,
  p_new_reasons text[]
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_clean_reasons text[];
BEGIN
  IF p_log_id IS NULL OR p_new_reasons IS NULL OR array_length(p_new_reasons, 1) IS NULL THEN
    RETURN;
  END IF;

  SELECT ARRAY_AGG(DISTINCT r)
  INTO v_clean_reasons
  FROM unnest(p_new_reasons) AS r
  WHERE NULLIF(BTRIM(r), '') IS NOT NULL;

  IF v_clean_reasons IS NULL OR array_length(v_clean_reasons, 1) IS NULL THEN
    RETURN;
  END IF;

  INSERT INTO public.machine_log_reviews (log_id, status, flagged_reasons)
  VALUES (p_log_id, 'flagged', v_clean_reasons)
  ON CONFLICT (log_id) DO UPDATE
  SET flagged_reasons = (
        SELECT COALESCE(ARRAY_AGG(DISTINCT x ORDER BY x), ARRAY[]::text[])
        FROM unnest(COALESCE(public.machine_log_reviews.flagged_reasons, '{}'::text[]) || v_clean_reasons) AS t(x)
      ),
      status = CASE
        WHEN public.machine_log_reviews.status IN ('approved', 'rejected')
          THEN public.machine_log_reviews.status
        ELSE 'flagged'
      END,
      updated_at = NOW();
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Canonical Chronological Neighbor & Bounds Resolver
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._resolve_machine_hmr_bounds(
  p_machine_id uuid,
  p_target_date date DEFAULT NULL,
  p_target_start_datetime timestamp with time zone DEFAULT NULL,
  p_exclude_log_id uuid DEFAULT NULL,
  p_shift_code text DEFAULT NULL,
  p_start_time text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_today_ist           date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_target_date         date;
  v_machine             RECORD;
  v_client_shift_type   text := 'fixed';
  v_resolved_start_time time;
  v_norm_shift_code     text;
  v_effective_start_dt  timestamptz;
  v_has_explicit_anchor boolean := false;
  v_prev_log            RECORD;
  v_next_log            RECORD;
  v_latest_log          RECORD;
  v_day_logs            jsonb := '[]'::jsonb;
  v_has_standby_on_date boolean := false;
  v_prev_end_meter      numeric;
  v_next_start_meter    numeric;
  v_recommended_start   numeric;
  v_max_end_meter       numeric;
  v_has_future_only     boolean := false;
  v_has_legacy_inversion boolean := false;
BEGIN
  IF p_machine_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'machine_id is required');
  END IF;

  SELECT m.id, m.machine_id, m.hour_meter, m.client_id, m.status, m.health_status,
         COALESCE(c.shift_type, 'fixed') AS shift_type
  INTO v_machine
  FROM public.machines m
  LEFT JOIN public.clients c ON c.id = m.client_id
  WHERE m.id = p_machine_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Machine not found');
  END IF;

  v_client_shift_type := COALESCE(v_machine.shift_type, 'fixed');
  v_target_date := COALESCE(
    p_target_date,
    CASE WHEN p_target_start_datetime IS NOT NULL THEN (p_target_start_datetime AT TIME ZONE 'Asia/Kolkata')::date ELSE NULL END,
    v_today_ist
  );

  v_norm_shift_code := NULLIF(UPPER(BTRIM(REGEXP_REPLACE(COALESCE(p_shift_code, ''), '^shift\s*', '', 'i'))), '');
  v_resolved_start_time := public._parse_hmr_time_text(p_start_time);

  IF p_target_start_datetime IS NOT NULL THEN
    v_effective_start_dt := p_target_start_datetime;
    v_has_explicit_anchor := true;
  ELSIF v_resolved_start_time IS NOT NULL THEN
    v_effective_start_dt := ((v_target_date::text || ' ' || v_resolved_start_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata');
    v_has_explicit_anchor := true;
  ELSIF v_norm_shift_code IS NOT NULL AND v_client_shift_type = 'fixed' THEN
    IF v_machine.client_id IS NOT NULL THEN
      SELECT sc.start_time
      INTO v_resolved_start_time
      FROM public.client_shift_codes sc
      WHERE sc.client_id = v_machine.client_id
        AND sc.is_active = true
        AND UPPER(BTRIM(REGEXP_REPLACE(COALESCE(sc.code, ''), '^shift\s*', '', 'i'))) = v_norm_shift_code
      ORDER BY sc.display_order ASC, sc.code ASC
      LIMIT 1;
    END IF;

    IF v_resolved_start_time IS NULL THEN
      v_resolved_start_time := CASE v_norm_shift_code
        WHEN 'A'  THEN '06:00:00'::time
        WHEN 'B'  THEN '14:00:00'::time
        WHEN 'C'  THEN '22:00:00'::time
        WHEN 'S1' THEN '08:00:00'::time
        WHEN 'S2' THEN '16:00:00'::time
        WHEN 'S3' THEN '00:00:00'::time
        WHEN 'C2' THEN '20:00:00'::time
        ELSE '08:00:00'::time
      END;
    END IF;

    v_effective_start_dt := ((v_target_date::text || ' ' || v_resolved_start_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata');
    v_has_explicit_anchor := true;
  ELSE
    -- Without an explicit shift or start time, anchor at end of target date (all logs on/before target_date precede it)
    v_effective_start_dt := (((v_target_date + 1)::text || ' 00:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata');
    v_has_explicit_anchor := false;
  END IF;

  -- Preceding active log chronologically strictly before effective_start_dt
  SELECT
    l.id,
    l.log_date,
    l.end_date,
    l.start_time,
    l.end_time,
    l.start_datetime,
    l.end_datetime,
    l.start_meter,
    l.end_meter,
    COALESCE(l.running_hours, GREATEST(0, ROUND((l.end_meter - l.start_meter) * 100.0) / 100.0)) AS running_hours,
    COALESCE(l.normal_working_hours, 8) AS normal_working_hours,
    COALESCE(l.overtime_hours, 0) AS overtime_hours,
    CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE l.shift END AS shift,
    CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE l.shift_code END AS shift_code,
    COALESCE(l.is_breakdown, false) AS is_breakdown,
    l.breakdown_duration,
    COALESCE(l.is_standby, false) AS is_standby,
    l.standby_reason,
    l.operator_id,
    COALESCE(u.full_name, 'Operator') AS operator_name,
    l.entered_by,
    COALESCE(ue.full_name, u.full_name, 'Operator') AS entered_by_name,
    COALESCE(l.entry_source, 'operator') AS entry_source
  INTO v_prev_log
  FROM public.machine_hour_logs l
  LEFT JOIN public.users u ON u.id = l.operator_id
  LEFT JOIN public.users ue ON ue.id = l.entered_by
  WHERE l.machine_id = p_machine_id
    AND COALESCE(l.is_active_slot, true) = true
    AND l.end_meter IS NOT NULL
    AND (p_exclude_log_id IS NULL OR l.id <> p_exclude_log_id)
    AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
    AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = l.id AND r.status = 'rejected')
    AND COALESCE(
          l.start_datetime,
          (l.log_date::text || ' ' || COALESCE(l.start_time, '00:00:00')::text)::timestamp AT TIME ZONE 'Asia/Kolkata'
        ) < v_effective_start_dt
  ORDER BY
    COALESCE(l.start_datetime, (l.log_date::text || ' ' || COALESCE(l.start_time, '00:00:00')::text)::timestamp AT TIME ZONE 'Asia/Kolkata') DESC,
    COALESCE(l.end_datetime, (l.log_date::text || ' ' || COALESCE(l.end_time, '00:00:00')::text)::timestamp AT TIME ZONE 'Asia/Kolkata') DESC,
    l.log_date DESC,
    l.created_at DESC,
    l.id DESC
  LIMIT 1;

  -- Succeeding active log chronologically strictly after effective_start_dt
  SELECT
    l.id,
    l.log_date,
    l.end_date,
    l.start_time,
    l.end_time,
    l.start_datetime,
    l.end_datetime,
    l.start_meter,
    l.end_meter,
    CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE l.shift END AS shift,
    CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE l.shift_code END AS shift_code,
    COALESCE(l.is_breakdown, false) AS is_breakdown,
    COALESCE(l.is_standby, false) AS is_standby,
    l.operator_id,
    COALESCE(u.full_name, 'Operator') AS operator_name
  INTO v_next_log
  FROM public.machine_hour_logs l
  LEFT JOIN public.users u ON u.id = l.operator_id
  WHERE l.machine_id = p_machine_id
    AND COALESCE(l.is_active_slot, true) = true
    AND l.start_meter IS NOT NULL
    AND (p_exclude_log_id IS NULL OR l.id <> p_exclude_log_id)
    AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
    AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = l.id AND r.status = 'rejected')
    AND (
      CASE
        WHEN v_has_explicit_anchor THEN
          COALESCE(
            l.start_datetime,
            (l.log_date::text || ' ' || COALESCE(l.start_time, '00:00:00')::text)::timestamp AT TIME ZONE 'Asia/Kolkata'
          ) > v_effective_start_dt
        ELSE
          l.log_date > v_target_date
      END
    )
  ORDER BY
    COALESCE(l.start_datetime, (l.log_date::text || ' ' || COALESCE(l.start_time, '00:00:00')::text)::timestamp AT TIME ZONE 'Asia/Kolkata') ASC,
    COALESCE(l.end_datetime, (l.log_date::text || ' ' || COALESCE(l.end_time, '00:00:00')::text)::timestamp AT TIME ZONE 'Asia/Kolkata') ASC,
    l.log_date ASC,
    l.created_at ASC,
    l.id ASC
  LIMIT 1;

  -- Overall chronologically latest log on machine
  SELECT
    l.id,
    l.log_date,
    l.end_time,
    l.start_meter,
    l.end_meter,
    CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE l.shift_code END AS shift_code,
    COALESCE(u.full_name, 'Operator') AS operator_name
  INTO v_latest_log
  FROM public.machine_hour_logs l
  LEFT JOIN public.users u ON u.id = l.operator_id
  WHERE l.machine_id = p_machine_id
    AND COALESCE(l.is_active_slot, true) = true
    AND l.end_meter IS NOT NULL
    AND (p_exclude_log_id IS NULL OR l.id <> p_exclude_log_id)
    AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
    AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = l.id AND r.status = 'rejected')
  ORDER BY
    l.log_date DESC,
    COALESCE(l.end_datetime, (l.log_date::text || ' ' || COALESCE(l.end_time, '00:00:00')::text)::timestamp AT TIME ZONE 'Asia/Kolkata') DESC,
    COALESCE(l.start_datetime, (l.log_date::text || ' ' || COALESCE(l.start_time, '00:00:00')::text)::timestamp AT TIME ZONE 'Asia/Kolkata') DESC,
    l.created_at DESC,
    l.id DESC
  LIMIT 1;

  -- Target date logs ordered strictly chronologically
  SELECT
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', l.id,
          'log_date', l.log_date,
          'shift_code', CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE l.shift_code END,
          'shift', CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE l.shift END,
          'start_meter', l.start_meter,
          'end_meter', l.end_meter,
          'running_hours', l.running_hours,
          'start_time', l.start_time,
          'end_time', l.end_time,
          'start_datetime', l.start_datetime,
          'end_datetime', l.end_datetime,
          'is_breakdown', COALESCE(l.is_breakdown, false),
          'breakdown_duration', l.breakdown_duration,
          'is_standby', COALESCE(l.is_standby, false),
          'standby_reason', l.standby_reason,
          'operator_id', l.operator_id,
          'operator_name', COALESCE(u.full_name, 'Operator'),
          'entered_by_name', COALESCE(ue.full_name, u.full_name, 'Operator'),
          'entry_source', COALESCE(l.entry_source, 'operator')
        )
        ORDER BY
          COALESCE(l.start_datetime, (l.log_date::text || ' ' || COALESCE(l.start_time, '00:00:00')::text)::timestamp AT TIME ZONE 'Asia/Kolkata') ASC,
          l.created_at ASC,
          l.id ASC
      ),
      '[]'::jsonb
    ),
    COALESCE(bool_or(COALESCE(l.is_standby, false) AND (p_exclude_log_id IS NULL OR l.id <> p_exclude_log_id)), false)
  INTO v_day_logs, v_has_standby_on_date
  FROM public.machine_hour_logs l
  LEFT JOIN public.users u ON u.id = l.operator_id
  LEFT JOIN public.users ue ON ue.id = l.entered_by
  WHERE l.machine_id = p_machine_id
    AND l.log_date = v_target_date
    AND COALESCE(l.is_active_slot, true) = true
    AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
    AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = l.id AND r.status = 'rejected');

  v_prev_end_meter := v_prev_log.end_meter;
  v_next_start_meter := v_next_log.start_meter;

  IF v_prev_end_meter IS NOT NULL AND v_next_start_meter IS NOT NULL AND v_next_start_meter < v_prev_end_meter THEN
    v_has_legacy_inversion := true;
    v_max_end_meter := NULL;
  ELSE
    v_max_end_meter := v_next_start_meter;
  END IF;

  IF v_prev_end_meter IS NOT NULL THEN
    v_recommended_start := v_prev_end_meter;
  ELSIF v_next_start_meter IS NOT NULL THEN
    -- Future logs exist while zero preceding logs exist: do not suggest future machines.hour_meter
    v_has_future_only := true;
    v_recommended_start := NULL;
  ELSE
    v_recommended_start := COALESCE(v_machine.hour_meter, 0);
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'machine_id', v_machine.id,
    'machine_code', v_machine.machine_id,
    'machine_hour_meter', COALESCE(v_machine.hour_meter, 0),
    'client_id', v_machine.client_id,
    'client_shift_type', v_client_shift_type,
    'target_date', v_target_date,
    'effective_start_datetime', v_effective_start_dt,
    'has_future_logs_only', v_has_future_only,
    'has_legacy_chain_inversion', v_has_legacy_inversion,
    'has_standby_on_date', v_has_standby_on_date,
    'recommended_start_meter', v_recommended_start,
    'min_start_meter', v_prev_end_meter,
    'max_end_meter', v_max_end_meter,
    'prev_log', CASE WHEN v_prev_log.id IS NOT NULL THEN jsonb_build_object(
      'id', v_prev_log.id,
      'log_date', v_prev_log.log_date,
      'end_date', v_prev_log.end_date,
      'start_time', v_prev_log.start_time,
      'end_time', v_prev_log.end_time,
      'start_datetime', v_prev_log.start_datetime,
      'end_datetime', v_prev_log.end_datetime,
      'start_meter', v_prev_log.start_meter,
      'end_meter', v_prev_log.end_meter,
      'running_hours', v_prev_log.running_hours,
      'normal_working_hours', v_prev_log.normal_working_hours,
      'overtime_hours', v_prev_log.overtime_hours,
      'shift', v_prev_log.shift,
      'shift_code', v_prev_log.shift_code,
      'is_breakdown', v_prev_log.is_breakdown,
      'breakdown_duration', v_prev_log.breakdown_duration,
      'is_standby', v_prev_log.is_standby,
      'standby_reason', v_prev_log.standby_reason,
      'operator_id', v_prev_log.operator_id,
      'operator_name', v_prev_log.operator_name,
      'entered_by', v_prev_log.entered_by,
      'entered_by_name', v_prev_log.entered_by_name,
      'entry_source', v_prev_log.entry_source
    ) ELSE NULL END,
    'next_log', CASE WHEN v_next_log.id IS NOT NULL THEN jsonb_build_object(
      'id', v_next_log.id,
      'log_date', v_next_log.log_date,
      'end_date', v_next_log.end_date,
      'start_time', v_next_log.start_time,
      'end_time', v_next_log.end_time,
      'start_datetime', v_next_log.start_datetime,
      'end_datetime', v_next_log.end_datetime,
      'start_meter', v_next_log.start_meter,
      'end_meter', v_next_log.end_meter,
      'shift', v_next_log.shift,
      'shift_code', v_next_log.shift_code,
      'is_breakdown', v_next_log.is_breakdown,
      'is_standby', v_next_log.is_standby,
      'operator_id', v_next_log.operator_id,
      'operator_name', v_next_log.operator_name
    ) ELSE NULL END,
    'latest_log', CASE WHEN v_latest_log.id IS NOT NULL THEN jsonb_build_object(
      'id', v_latest_log.id,
      'log_date', v_latest_log.log_date,
      'end_time', v_latest_log.end_time,
      'start_meter', v_latest_log.start_meter,
      'end_meter', v_latest_log.end_meter,
      'shift_code', v_latest_log.shift_code,
      'operator_name', v_latest_log.operator_name
    ) ELSE NULL END,
    'day_logs', v_day_logs
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Authenticated Single-Roundtrip RPC `get_machine_hmr_bounds`
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_machine_hmr_bounds(
  p_machine_id uuid,
  p_target_date date DEFAULT NULL,
  p_target_start_datetime timestamp with time zone DEFAULT NULL,
  p_exclude_log_id uuid DEFAULT NULL,
  p_shift_code text DEFAULT NULL,
  p_start_time text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid         uuid := auth.uid();
  v_caller_role text;
  v_caller_stat text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND session_user IS DISTINCT FROM 'postgres' THEN
    IF v_uid IS NULL THEN
      RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
    END IF;

    SELECT lower(trim(regexp_replace(COALESCE(u.role, ''), '[\s-]+', '_', 'g'))),
           lower(trim(COALESCE(u.status, 'active')))
    INTO v_caller_role, v_caller_stat
    FROM public.users u
    WHERE u.id = v_uid;

    IF v_caller_role IS NULL OR v_caller_stat <> 'active'
       OR v_caller_role NOT IN ('super_admin', 'admin', 'manager', 'supervisor', 'operator') THEN
      RAISE EXCEPTION 'Unauthorized: role cannot read machine HMR bounds.' USING ERRCODE = '42501';
    END IF;

    IF NOT public.check_user_can_access_machine(p_machine_id, v_uid) THEN
      RAISE EXCEPTION 'Forbidden: you do not have access to this equipment.'
        USING ERRCODE = '42501', DETAIL = 'FORBIDDEN_MACHINE_SCOPE';
    END IF;
  END IF;

  RETURN public._resolve_machine_hmr_bounds(
    p_machine_id,
    p_target_date,
    p_target_start_datetime,
    p_exclude_log_id,
    p_shift_code,
    p_start_time
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Update `trg_fn_auto_flag_machine_hour_log_reviews` + Active Slot Review Hook
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_fn_auto_flag_machine_hour_log_reviews()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_reasons     text[] := '{}';
  v_dur_minutes integer := 0;
  v_act_minutes integer := 0;
BEGIN
  IF NEW.is_standby = true THEN
    v_reasons := array_append(v_reasons, 'standby_entry');
  END IF;

  IF COALESCE(NEW.is_standby, false) = false
     AND COALESCE(NEW.is_breakdown, false) = false
     AND NEW.end_meter IS NOT NULL
     AND NEW.start_meter IS NOT NULL
     AND NEW.end_meter = NEW.start_meter THEN
    v_reasons := array_append(v_reasons, 'zero_running_hours_non_breakdown');
  END IF;

  IF COALESCE(NEW.is_standby, false) = false AND NEW.start_datetime IS NOT NULL AND NEW.end_datetime IS NOT NULL THEN
    v_dur_minutes := ROUND(EXTRACT(EPOCH FROM (NEW.end_datetime - NEW.start_datetime)) / 60.0)::integer;
    v_act_minutes := ROUND((NEW.end_meter - NEW.start_meter) * 60)
                     + COALESCE(NEW.breakdown_minutes, 0)
                     + COALESCE(NEW.standby_minutes, 0);

    IF v_act_minutes > (v_dur_minutes + 6) THEN
      v_reasons := array_append(v_reasons, 'mechanical_discrepancy');
    END IF;
  END IF;

  IF NEW.overtime_hours > 4 OR (COALESCE(NEW.is_standby, false) = false AND v_dur_minutes > (14 * 60)) THEN
    v_reasons := array_append(v_reasons, 'excessive_overtime');
  END IF;

  IF COALESCE(NEW.breakdown_minutes, 0) > 240 THEN
    v_reasons := array_append(v_reasons, 'extended_breakdown');
  END IF;

  IF array_length(v_reasons, 1) > 0 THEN
    PERFORM public._append_machine_log_review_flags(NEW.id, v_reasons);
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_fn_sync_mhl_active_slot_on_review()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_should_be_active boolean;
  v_log_id           uuid;
  v_machine_id       uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_log_id := OLD.log_id;
    v_should_be_active := NOT EXISTS (
      SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = v_log_id
    );
  ELSE
    v_log_id := NEW.log_id;
    v_should_be_active := (
      NEW.status <> 'rejected'
      AND NOT EXISTS (
        SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = v_log_id
      )
    );
  END IF;

  UPDATE public.machine_hour_logs
  SET is_active_slot = v_should_be_active
  WHERE id = v_log_id AND is_active_slot IS DISTINCT FROM v_should_be_active
  RETURNING machine_id INTO v_machine_id;

  IF v_machine_id IS NOT NULL THEN
    PERFORM public._sync_machine_latest_hour_meter(v_machine_id);
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Upgrade `_get_operator_entry_context_impl` with Chronological Bounds
-- ---------------------------------------------------------------------------

GRANT EXECUTE ON FUNCTION public._parse_hmr_time_text(text) TO service_role;
GRANT EXECUTE ON FUNCTION public._sync_machine_latest_hour_meter(uuid, numeric) TO service_role;
GRANT EXECUTE ON FUNCTION public._append_machine_log_review_flags(uuid, text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public._resolve_machine_hmr_bounds(uuid, date, timestamp with time zone, uuid, text, text) TO service_role;

REVOKE EXECUTE ON FUNCTION public.get_machine_hmr_bounds(uuid, date, timestamp with time zone, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_machine_hmr_bounds(uuid, date, timestamp with time zone, uuid, text, text) TO authenticated, service_role;
