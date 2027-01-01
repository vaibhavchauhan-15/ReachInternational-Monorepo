-- =============================================================================
-- Fix maintenance_minutes reset before recompute_maintenance on UPDATE
-- (prevents chk_mhl_maintenance_bounds violation when breakdown_minutes < client allowance)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.admin_edit_shift_hour_log(
  p_log_id uuid,
  p_machine_id uuid DEFAULT NULL,
  p_log_date date DEFAULT NULL,
  p_end_date date DEFAULT NULL,
  p_start_datetime timestamp with time zone DEFAULT NULL,
  p_end_datetime timestamp with time zone DEFAULT NULL,
  p_start_meter numeric DEFAULT NULL,
  p_end_meter numeric DEFAULT NULL,
  p_start_time text DEFAULT NULL,
  p_end_time text DEFAULT NULL,
  p_overtime_hours numeric DEFAULT NULL,
  p_normal_working_hours numeric DEFAULT NULL,
  p_shift_code text DEFAULT NULL,
  p_shift text DEFAULT NULL,
  p_is_breakdown boolean DEFAULT NULL,
  p_breakdown_start_time text DEFAULT NULL,
  p_breakdown_end_time text DEFAULT NULL,
  p_breakdown_duration text DEFAULT NULL,
  p_breakdown_hours numeric DEFAULT NULL,
  p_machine_condition text DEFAULT NULL,
  p_location text DEFAULT NULL,
  p_remarks text DEFAULT NULL,
  p_actor_id uuid DEFAULT NULL,
  p_operator_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'pg_temp'
AS $$
DECLARE
  v_uid                     uuid := auth.uid();
  v_actor_id                uuid;
  v_caller_role             text;
  v_caller_name             text;
  v_caller_email            text;
  v_old_log                 public.machine_hour_logs%ROWTYPE;
  v_new_log                 public.machine_hour_logs%ROWTYPE;
  v_target_machine_id       uuid;
  v_target_operator_id      uuid;
  v_old_operator_name       text;
  v_target_operator         RECORD;
  v_target_operator_name    text;
  v_old_machine_code        text;
  v_old_machine_meter       numeric;
  v_old_machine_health      text;
  v_target_machine          RECORD;
  v_resolved_client_id      uuid;
  v_resolved_site_id        uuid;
  v_client_shift_type       text := 'fixed';
  v_resolved_location       text;
  v_log_date                date;
  v_end_date                date;
  v_start_time              time;
  v_end_time                time;
  v_start_datetime          timestamptz;
  v_end_datetime            timestamptz;
  v_start_meter             numeric;
  v_end_meter               numeric;
  v_shift_code              text;
  v_shift_name              text;
  v_ot_basis                text := 'stored';
  v_normal_hours            numeric;
  v_ot_hours                numeric;
  v_duration_hours          numeric;
  v_total_shift_minutes     integer;
  v_is_breakdown            boolean;
  v_breakdown_start_time    time;
  v_breakdown_end_time      time;
  v_breakdown_duration      text;
  v_breakdown_hours         numeric;
  v_breakdown_minutes       integer;
  v_machine_condition       text;
  v_remarks                 text;
  v_maintenance_minutes     integer := 0;
  v_conflicting_log         RECORD;
  v_conflicting_slot        RECORD;
  v_conflicting_op_log      RECORD;
  v_conflicting_op_slot     RECORD;
  v_old_has_breakdown       boolean := false;
  v_bounds                  jsonb;
  v_prev_end_meter          numeric;
  v_next_start_meter        numeric;
  v_prev_label              text;
  v_next_label              text;
  v_review_flags            text[] := '{}'::text[];
  v_latest_new_meter        numeric;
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

  SELECT u.role, u.full_name, u.email
  INTO v_caller_role, v_caller_name, v_caller_email
  FROM public.users u
  WHERE u.id = v_actor_id;

  v_caller_role := lower(trim(regexp_replace(COALESCE(v_caller_role, ''), '[\s-]+', '_', 'g')));
  IF v_caller_role NOT IN ('super_admin', 'admin', 'manager') THEN
    RAISE EXCEPTION 'Forbidden: Only Super Admin, Admin, or Manager users are permitted to edit entered shift logs.'
      USING ERRCODE = '42501', DETAIL = 'FORBIDDEN_ADMIN_ONLY';
  END IF;

  SELECT *
  INTO v_old_log
  FROM public.machine_hour_logs
  WHERE id = p_log_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Shift log entry not found.'
      USING ERRCODE = 'P0002', DETAIL = 'LOG_NOT_FOUND';
  END IF;

  IF EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = v_old_log.id) THEN
    RAISE EXCEPTION 'This shift log entry has already been superseded.'
      USING ERRCODE = '23514', DETAIL = 'LOG_ALREADY_REPLACED';
  END IF;

  v_target_machine_id  := COALESCE(p_machine_id, v_old_log.machine_id);
  v_target_operator_id := COALESCE(p_operator_id, v_old_log.operator_id);

  IF v_old_log.machine_id IS NOT NULL AND v_target_machine_id IS NOT NULL AND v_old_log.machine_id <> v_target_machine_id THEN
    IF v_old_log.machine_id::text < v_target_machine_id::text THEN
      PERFORM pg_advisory_xact_lock(hashtext('machine_log_' || v_old_log.machine_id::text));
      PERFORM pg_advisory_xact_lock(hashtext('machine_log_' || v_target_machine_id::text));
    ELSE
      PERFORM pg_advisory_xact_lock(hashtext('machine_log_' || v_target_machine_id::text));
      PERFORM pg_advisory_xact_lock(hashtext('machine_log_' || v_old_log.machine_id::text));
    END IF;
  ELSIF v_target_machine_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('machine_log_' || v_target_machine_id::text));
  END IF;

  IF v_old_log.operator_id IS NOT NULL AND v_target_operator_id IS NOT NULL AND v_old_log.operator_id <> v_target_operator_id THEN
    IF v_old_log.operator_id::text < v_target_operator_id::text THEN
      PERFORM pg_advisory_xact_lock(hashtext('operator_log_' || v_old_log.operator_id::text));
      PERFORM pg_advisory_xact_lock(hashtext('operator_log_' || v_target_operator_id::text));
    ELSE
      PERFORM pg_advisory_xact_lock(hashtext('operator_log_' || v_target_operator_id::text));
      PERFORM pg_advisory_xact_lock(hashtext('operator_log_' || v_old_log.operator_id::text));
    END IF;
  ELSIF v_target_operator_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('operator_log_' || v_target_operator_id::text));
  ELSIF v_old_log.operator_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('operator_log_' || v_old_log.operator_id::text));
  END IF;

  IF v_old_log.operator_id IS NOT NULL THEN
    SELECT COALESCE(NULLIF(BTRIM(u.full_name), ''), u.email)
    INTO v_old_operator_name
    FROM public.users u
    WHERE u.id = v_old_log.operator_id;
  END IF;

  IF v_target_operator_id IS NOT NULL THEN
    SELECT u.id, COALESCE(NULLIF(BTRIM(u.full_name), ''), u.email) AS full_name, u.status
    INTO v_target_operator
    FROM public.users u
    WHERE u.id = v_target_operator_id
    FOR SHARE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Target operator not found.' USING ERRCODE = '23503';
    END IF;

    IF p_operator_id IS NOT NULL
       AND LOWER(COALESCE(v_target_operator.status, 'active')) IN ('inactive', 'deactivated', 'suspended', 'terminated') THEN
      RAISE EXCEPTION 'Cannot assign shift log to inactive operator %.',
        COALESCE(v_target_operator.full_name, v_target_operator_id::text)
        USING ERRCODE = '23514';
    END IF;

    v_target_operator_name := v_target_operator.full_name;
  END IF;

  IF v_old_log.machine_id IS NOT NULL THEN
    SELECT m.machine_id, m.hour_meter, m.health_status
    INTO v_old_machine_code, v_old_machine_meter, v_old_machine_health
    FROM public.machines m
    WHERE m.id = v_old_log.machine_id
    FOR UPDATE;
  END IF;

  SELECT m.id, m.machine_id, m.client_id, m.site_id, m.status, m.health_status, m.hour_meter
  INTO v_target_machine
  FROM public.machines m
  WHERE m.id = v_target_machine_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target machine not found.' USING ERRCODE = '23503';
  END IF;

  IF v_target_machine.status IN ('inactive', 'decommissioned', 'scrapped', 'under_maintenance')
     OR COALESCE(v_target_machine.health_status, 'active') = 'under_maintenance' THEN
    RAISE EXCEPTION 'Cannot assign shift log to machine % because it is inactive or under maintenance.',
      COALESCE(v_target_machine.machine_id, v_target_machine_id::text)
      USING ERRCODE = '23514';
  END IF;

  v_resolved_client_id := v_target_machine.client_id;
  v_resolved_site_id   := v_target_machine.site_id;

  IF v_resolved_client_id IS NOT NULL THEN
    SELECT COALESCE(shift_type, 'fixed')
    INTO v_client_shift_type
    FROM public.clients
    WHERE id = v_resolved_client_id;
  END IF;
  v_client_shift_type := COALESCE(v_client_shift_type, 'fixed');

  v_resolved_location := NULLIF(BTRIM(COALESCE(p_location, '')), '');
  IF (v_resolved_location IS NULL OR v_target_machine_id IS DISTINCT FROM v_old_log.machine_id) THEN
    IF v_resolved_site_id IS NOT NULL THEN
      SELECT COALESCE(NULLIF(btrim(site_name), ''), NULLIF(btrim(city), ''))
      INTO v_resolved_location
      FROM public.client_sites
      WHERE id = v_resolved_site_id;
    END IF;
    IF v_resolved_location IS NULL AND v_resolved_client_id IS NOT NULL THEN
      SELECT concat_ws(', ', NULLIF(btrim(city), ''), NULLIF(btrim(district), ''), NULLIF(btrim(state), ''))
      INTO v_resolved_location
      FROM public.clients
      WHERE id = v_resolved_client_id;
    END IF;
    v_resolved_location := COALESCE(NULLIF(BTRIM(v_resolved_location), ''), NULLIF(BTRIM(COALESCE(p_location, '')), ''), v_old_log.location);
  END IF;

  v_start_meter := ROUND(COALESCE(p_start_meter, v_old_log.start_meter, 0), 2);
  v_end_meter   := ROUND(COALESCE(p_end_meter, v_old_log.end_meter, v_start_meter), 2);

  IF v_start_meter < 0 OR v_end_meter < 0 THEN
    RAISE EXCEPTION 'Hour meter readings cannot be negative (start: %, end: %).', v_start_meter, v_end_meter
      USING ERRCODE = '23514';
  END IF;

  IF v_end_meter < v_start_meter THEN
    RAISE EXCEPTION 'End meter reading (%) cannot be less than start meter reading (%).', v_end_meter, v_start_meter
      USING ERRCODE = '23514';
  END IF;

  IF (v_end_meter - v_start_meter) > 24 THEN
    RAISE EXCEPTION 'Machine running hours (%) cannot exceed 24 hours in a single log.', (v_end_meter - v_start_meter)
      USING ERRCODE = '23514';
  END IF;

  v_log_date   := COALESCE(p_log_date, v_old_log.log_date);
  v_start_time := COALESCE(NULLIF(BTRIM(COALESCE(p_start_time, '')), '')::time, v_old_log.start_time, '08:00:00'::time);
  v_end_time   := COALESCE(NULLIF(BTRIM(COALESCE(p_end_time, '')), '')::time, v_old_log.end_time, '16:00:00'::time);

  IF p_start_datetime IS NOT NULL AND p_start_time IS NULL AND p_log_date IS NULL THEN
    v_start_datetime := p_start_datetime;
    v_log_date       := (v_start_datetime AT TIME ZONE 'Asia/Kolkata')::date;
    v_start_time     := (v_start_datetime AT TIME ZONE 'Asia/Kolkata')::time;
  ELSE
    v_start_datetime := ((v_log_date::text || ' ' || v_start_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata');
  END IF;

  IF p_end_datetime IS NOT NULL AND p_end_time IS NULL THEN
    v_end_datetime := p_end_datetime;
    v_end_date     := (v_end_datetime AT TIME ZONE 'Asia/Kolkata')::date;
    v_end_time     := (v_end_datetime AT TIME ZONE 'Asia/Kolkata')::time;
  ELSE
    IF v_end_time <= v_start_time THEN
      v_end_date := COALESCE(NULLIF(p_end_date, v_log_date), (v_log_date + INTERVAL '1 day')::date);
    ELSE
      v_end_date := COALESCE(p_end_date, v_log_date);
    END IF;
    IF v_end_date < v_log_date THEN
      v_end_date := (v_log_date + INTERVAL '1 day')::date;
    END IF;
    v_end_datetime := ((v_end_date::text || ' ' || v_end_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata');
  END IF;

  IF v_end_datetime <= v_start_datetime THEN
    RAISE EXCEPTION 'Shift end timestamp (%) must be strictly after start timestamp (%).',
      to_char(v_end_datetime AT TIME ZONE 'Asia/Kolkata', 'DD-Mon-YYYY HH12:MI AM'),
      to_char(v_start_datetime AT TIME ZONE 'Asia/Kolkata', 'DD-Mon-YYYY HH12:MI AM')
      USING ERRCODE = '23514';
  END IF;

  IF v_end_datetime > (NOW() + INTERVAL '1 minute') THEN
    RAISE EXCEPTION 'Cannot record or move shift before shift end (end_dt=%).',
      to_char(v_end_datetime AT TIME ZONE 'Asia/Kolkata', 'DD-Mon-YYYY HH12:MI AM')
      USING ERRCODE = '23514';
  END IF;

  v_duration_hours := ROUND(EXTRACT(EPOCH FROM (v_end_datetime - v_start_datetime)) / 3600.0, 2);

  IF v_client_shift_type = 'variable' THEN
    v_shift_code   := NULL;
    v_shift_name   := NULL;
    v_ot_basis     := 'daily';
    v_ot_hours     := ROUND(GREATEST(0, COALESCE(p_overtime_hours, v_old_log.overtime_hours, 0)), 2);
    v_normal_hours := COALESCE(p_normal_working_hours, GREATEST(0.0, ROUND(v_duration_hours - v_ot_hours, 2)), 0);
  ELSE
    v_shift_code := NULLIF(TRIM(COALESCE(p_shift_code, v_old_log.shift_code, p_shift, '')), '');
    IF v_shift_code IS NOT NULL THEN
      v_shift_code := UPPER(regexp_replace(v_shift_code, '^shift\s*', '', 'i'));
    END IF;
    IF v_shift_code IS NULL AND v_resolved_client_id IS NOT NULL THEN
      SELECT sc.code
      INTO v_shift_code
      FROM public.client_shift_codes sc
      WHERE sc.client_id = v_resolved_client_id AND sc.is_active = true
      ORDER BY sc.display_order ASC, sc.code ASC
      LIMIT 1;
    END IF;
    v_shift_code   := COALESCE(v_shift_code, 'S1');
    v_shift_name   := COALESCE(NULLIF(TRIM(COALESCE(p_shift, '')), ''), 'Shift ' || v_shift_code);
    v_ot_basis     := 'stored';
    v_ot_hours     := COALESCE(p_overtime_hours, v_old_log.overtime_hours, 0);
    v_normal_hours := COALESCE(p_normal_working_hours, LEAST(v_duration_hours, 8.0), 8.0);
  END IF;

  v_is_breakdown := COALESCE(p_is_breakdown, v_old_log.is_breakdown, false);
  IF v_is_breakdown = true THEN
    v_breakdown_start_time := COALESCE(NULLIF(BTRIM(COALESCE(p_breakdown_start_time, '')), '')::time, v_old_log.breakdown_start_time);
    v_breakdown_end_time   := COALESCE(NULLIF(BTRIM(COALESCE(p_breakdown_end_time, '')), '')::time, v_old_log.breakdown_end_time);
    v_breakdown_hours      := COALESCE(p_breakdown_hours, v_old_log.breakdown_hours, 0);
    v_breakdown_duration   := COALESCE(NULLIF(BTRIM(COALESCE(p_breakdown_duration, '')), ''), v_old_log.breakdown_duration);
    v_machine_condition    := COALESCE(NULLIF(BTRIM(COALESCE(p_machine_condition, '')), ''), 'breakdown');
    v_remarks              := CASE WHEN p_remarks IS NULL THEN v_old_log.remarks ELSE NULLIF(BTRIM(p_remarks), '') END;

    IF v_breakdown_hours > 0 THEN
      v_breakdown_minutes := ROUND(v_breakdown_hours * 60);
    ELSIF v_breakdown_start_time IS NOT NULL AND v_breakdown_end_time IS NOT NULL THEN
      IF v_breakdown_end_time >= v_breakdown_start_time THEN
        v_breakdown_minutes := ROUND(EXTRACT(EPOCH FROM (v_breakdown_end_time - v_breakdown_start_time)) / 60);
      ELSE
        v_breakdown_minutes := ROUND(EXTRACT(EPOCH FROM ((v_breakdown_end_time + INTERVAL '24 hours') - v_breakdown_start_time)) / 60);
      END IF;
    ELSE
      v_breakdown_minutes := 0;
    END IF;

    v_total_shift_minutes := ROUND(EXTRACT(EPOCH FROM (v_end_datetime - v_start_datetime)) / 60.0)::integer
      + CASE WHEN v_client_shift_type = 'fixed' THEN ROUND(COALESCE(v_ot_hours, 0) * 60)::integer ELSE 0 END;

    IF v_total_shift_minutes > 0 AND v_breakdown_minutes > v_total_shift_minutes THEN
      RAISE EXCEPTION 'Breakdown duration (% hours) cannot exceed total shift duration (% hours).',
        ROUND(v_breakdown_minutes / 60.0, 2),
        ROUND(v_total_shift_minutes / 60.0, 2)
        USING ERRCODE = '23514';
    END IF;
  ELSE
    v_breakdown_start_time := NULL;
    v_breakdown_end_time   := NULL;
    v_breakdown_duration   := NULL;
    v_breakdown_hours      := 0;
    v_breakdown_minutes    := 0;
    v_machine_condition    := COALESCE(NULLIF(BTRIM(COALESCE(p_machine_condition, '')), ''), 'good');
    IF v_machine_condition = 'breakdown' THEN
      v_machine_condition := 'good';
    END IF;
    -- Preserve non-breakdown remarks (p_remarks IS NULL leaves unchanged; explicit empty string clears)
    v_remarks := NULLIF(
      BTRIM(regexp_replace(
        CASE WHEN p_remarks IS NULL THEN COALESCE(v_old_log.remarks, '') ELSE p_remarks END,
        '^\[Breakdown Duration:[^\]]*\]\s*', '', 'i'
      )),
      ''
    );

    -- Zero running hours on non-breakdown operational edit requires remarks
    IF v_end_meter = v_start_meter THEN
      IF v_remarks IS NULL THEN
        RAISE EXCEPTION 'Same Start & End HMR (0.0 running hours) without Breakdown requires an explanatory remark.'
          USING ERRCODE = '23514', DETAIL = 'ZERO_HMR_REMARKS_REQUIRED';
      END IF;
      IF LENGTH(v_remarks) < 5 THEN
        RAISE EXCEPTION 'Please provide a brief remark (minimum 5 characters) explaining why Start & End HMR are identical without Breakdown.'
          USING ERRCODE = '23514', DETAIL = 'ZERO_HMR_REMARKS_TOO_SHORT';
      END IF;
      v_review_flags := array_append(v_review_flags, 'zero_running_hours_non_breakdown');
    END IF;
  END IF;

  -- Chronological neighbor HMR validation (excluding p_log_id)
  v_bounds := public._resolve_machine_hmr_bounds(
    v_target_machine_id,
    v_log_date,
    v_start_datetime,
    p_log_id,
    v_shift_code,
    v_start_time::text
  );

  v_prev_end_meter   := (v_bounds->'prev_log'->>'end_meter')::numeric;
  v_next_start_meter := (v_bounds->>'max_end_meter')::numeric;

  IF v_prev_end_meter IS NOT NULL THEN
    v_prev_label := COALESCE(
      NULLIF(BTRIM(v_bounds->'prev_log'->>'shift'), ''),
      CASE WHEN NULLIF(BTRIM(v_bounds->'prev_log'->>'shift_code'), '') IS NOT NULL
           THEN 'Shift ' || (v_bounds->'prev_log'->>'shift_code')
           ELSE 'previous shift' END
    );

    IF v_start_meter < (v_prev_end_meter - 0.001) THEN
      RAISE EXCEPTION 'Opening HMR (%) cannot be less than previous % closing HMR (% on %).',
        v_start_meter,
        v_prev_label,
        v_prev_end_meter,
        v_bounds->'prev_log'->>'log_date'
        USING ERRCODE = '23514', DETAIL = 'HMR_CONTINUITY_REGRESSION';
    END IF;

    IF (v_start_meter - v_prev_end_meter) > 0.05 THEN
      IF v_remarks IS NULL THEN
        RAISE EXCEPTION 'Opening HMR (%) is +% hrs above previous % closing HMR (% on %). Enter a remark explaining the meter jump.',
          v_start_meter,
          ROUND(v_start_meter - v_prev_end_meter, 2),
          v_prev_label,
          v_prev_end_meter,
          v_bounds->'prev_log'->>'log_date'
          USING ERRCODE = '23514', DETAIL = 'HMR_GAP_REMARKS_REQUIRED';
      END IF;
      v_review_flags := array_append(v_review_flags, 'hmr_continuity_gap');
    END IF;
  END IF;

  IF v_next_start_meter IS NOT NULL THEN
    v_next_label := COALESCE(
      NULLIF(BTRIM(v_bounds->'next_log'->>'shift'), ''),
      CASE WHEN NULLIF(BTRIM(v_bounds->'next_log'->>'shift_code'), '') IS NOT NULL
           THEN 'Shift ' || (v_bounds->'next_log'->>'shift_code')
           ELSE 'subsequent shift' END
    );

    IF v_end_meter > (v_next_start_meter + 0.001) THEN
      RAISE EXCEPTION 'Closing HMR (%) exceeds subsequent % opening HMR (% on %). Edit the later shift first or keep closing HMR <= %.',
        v_end_meter,
        v_next_label,
        v_next_start_meter,
        v_bounds->'next_log'->>'log_date',
        v_next_start_meter
        USING ERRCODE = '23514', DETAIL = 'HMR_NEXT_SHIFT_OVERLAP';
    END IF;

    IF (v_next_start_meter - v_end_meter) > 0.05 THEN
      v_review_flags := array_append(v_review_flags, 'hmr_continuity_gap');
    END IF;
  END IF;

  SELECT l.id, l.shift_code, l.start_datetime, l.end_datetime, u.full_name AS operator_name
  INTO v_conflicting_log
  FROM public.machine_hour_logs l
  LEFT JOIN public.users u ON u.id = l.operator_id
  WHERE l.machine_id = v_target_machine_id
    AND l.id <> p_log_id
    AND l.is_standby = false
    AND COALESCE(l.is_active_slot, true) = true
    AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
    AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = l.id AND r.status = 'rejected')
    AND l.start_datetime IS NOT NULL
    AND l.end_datetime IS NOT NULL
    AND tstzrange(l.start_datetime, l.end_datetime, '[)') && tstzrange(v_start_datetime, v_end_datetime, '[)')
  ORDER BY l.start_datetime ASC
  LIMIT 1;

  IF v_conflicting_log.id IS NOT NULL THEN
    RAISE EXCEPTION 'Shift overlap on machine %: Requested shift (% to %) overlaps with an existing % entry (% to %)%. Choose another machine or adjust shift timings.',
      v_target_machine.machine_id,
      to_char(v_start_datetime AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH12:MI AM'),
      to_char(v_end_datetime AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH12:MI AM'),
      COALESCE('Shift ' || NULLIF(v_conflicting_log.shift_code, ''), 'shift'),
      to_char(v_conflicting_log.start_datetime AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH12:MI AM'),
      to_char(v_conflicting_log.end_datetime AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH12:MI AM'),
      CASE WHEN v_conflicting_log.operator_name IS NOT NULL THEN ' by ' || v_conflicting_log.operator_name ELSE '' END
      USING ERRCODE = '23514', DETAIL = 'MACHINE_SHIFT_OVERLAP';
  END IF;

  IF v_client_shift_type = 'fixed' AND v_shift_code IS NOT NULL THEN
    SELECT l.id, l.start_meter, l.end_meter, l.shift_code
    INTO v_conflicting_slot
    FROM public.machine_hour_logs l
    WHERE l.machine_id = v_target_machine_id
      AND l.id <> p_log_id
      AND l.log_date = v_log_date
      AND lower(trim(regexp_replace(COALESCE(l.shift_code, ''), '^shift\s*', '', 'i')))
          = lower(trim(regexp_replace(v_shift_code, '^shift\s*', '', 'i')))
      AND l.ot_basis = 'stored'
      AND l.is_standby = false
      AND COALESCE(l.is_active_slot, true) = true
      AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
      AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = l.id AND r.status = 'rejected')
    LIMIT 1;

    IF v_conflicting_slot.id IS NOT NULL THEN
      RAISE EXCEPTION 'Shift overlap on machine %: Shift % on % is already logged (Start: %, End: %). Choose another machine or shift slot.',
        v_target_machine.machine_id,
        v_shift_code,
        to_char(v_log_date, 'DD Mon YYYY'),
        v_conflicting_slot.start_meter,
        v_conflicting_slot.end_meter
        USING ERRCODE = '23514', DETAIL = 'MACHINE_SHIFT_SLOT_CONFLICT';
    END IF;
  END IF;

  IF v_target_operator_id IS NOT NULL THEN
    SELECT l.id, m.machine_id AS machine_code, l.start_datetime, l.end_datetime
    INTO v_conflicting_op_log
    FROM public.machine_hour_logs l
    LEFT JOIN public.machines m ON m.id = l.machine_id
    WHERE l.operator_id = v_target_operator_id
      AND l.id <> p_log_id
      AND l.machine_id IS DISTINCT FROM v_target_machine_id
      AND l.is_standby = false
      AND COALESCE(l.is_active_slot, true) = true
      AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
      AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = l.id AND r.status = 'rejected')
      AND l.start_datetime IS NOT NULL
      AND l.end_datetime IS NOT NULL
      AND tstzrange(l.start_datetime, l.end_datetime, '[)') && tstzrange(v_start_datetime, v_end_datetime, '[)')
    ORDER BY l.start_datetime ASC
    LIMIT 1;

    IF v_conflicting_op_log.id IS NOT NULL THEN
      RAISE EXCEPTION 'Operator shift overlap: Operator is already logged on equipment % during overlapping hours (% to %).',
        COALESCE(v_conflicting_op_log.machine_code, 'other equipment'),
        to_char(v_conflicting_op_log.start_datetime AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH12:MI AM'),
        to_char(v_conflicting_op_log.end_datetime AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH12:MI AM')
        USING ERRCODE = '23514', DETAIL = 'OPERATOR_SHIFT_OVERLAP';
    END IF;

    IF v_client_shift_type = 'fixed' AND v_shift_code IS NOT NULL THEN
      SELECT l.id, m.machine_id AS machine_code
      INTO v_conflicting_op_slot
      FROM public.machine_hour_logs l
      LEFT JOIN public.machines m ON m.id = l.machine_id
      WHERE l.operator_id = v_target_operator_id
        AND l.id <> p_log_id
        AND l.log_date = v_log_date
        AND lower(trim(regexp_replace(COALESCE(l.shift_code, ''), '^shift\s*', '', 'i')))
            = lower(trim(regexp_replace(v_shift_code, '^shift\s*', '', 'i')))
        AND l.ot_basis = 'stored'
        AND l.is_standby = false
        AND COALESCE(l.is_active_slot, true) = true
        AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
        AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = l.id AND r.status = 'rejected')
      LIMIT 1;

      IF v_conflicting_op_slot.id IS NOT NULL THEN
        RAISE EXCEPTION 'Operator shift conflict: Operator % already has Shift % logged on % on equipment %. Choose another operator or shift slot.',
          COALESCE(v_target_operator_name, v_target_operator_id::text),
          v_shift_code,
          to_char(v_log_date, 'DD Mon YYYY'),
          COALESCE(v_conflicting_op_slot.machine_code, 'other equipment')
          USING ERRCODE = '23514', DETAIL = 'OPERATOR_SHIFT_SLOT_CONFLICT';
      END IF;
    END IF;
  END IF;

  IF v_resolved_client_id IS NOT NULL THEN
    SELECT COALESCE(maintenance_allowance_minutes, 0)
    INTO v_maintenance_minutes
    FROM public.clients
    WHERE id = v_resolved_client_id;
  END IF;

  PERFORM set_config('app.admin_shift_edit', 'on', true);

  UPDATE public.machine_hour_logs
  SET
    machine_id             = v_target_machine_id,
    operator_id            = v_target_operator_id,
    client_id              = v_resolved_client_id,
    site_id                = v_resolved_site_id,
    log_date               = v_log_date,
    end_date               = v_end_date,
    start_time             = v_start_time,
    end_time               = v_end_time,
    start_datetime         = v_start_datetime,
    end_datetime           = v_end_datetime,
    start_meter            = v_start_meter,
    end_meter              = v_end_meter,
    overtime_hours         = v_ot_hours,
    normal_working_hours   = v_normal_hours,
    ot_basis               = v_ot_basis,
    shift                  = v_shift_name,
    shift_code             = v_shift_code,
    is_breakdown           = v_is_breakdown,
    breakdown_start_time   = v_breakdown_start_time,
    breakdown_end_time     = v_breakdown_end_time,
    breakdown_duration     = v_breakdown_duration,
    breakdown_hours        = v_breakdown_hours,
    breakdown_minutes      = COALESCE(v_breakdown_minutes, 0),
    maintenance_minutes    = 0,
    machine_condition      = v_machine_condition,
    location               = v_resolved_location,
    remarks                = v_remarks,
    is_standby             = false,
    standby_reason         = NULL,
    standby_minutes        = 0
  WHERE id = p_log_id
  RETURNING * INTO v_new_log;

  UPDATE public.machine_log_reviews
  SET flagged_reasons = COALESCE((
        SELECT ARRAY_AGG(x)
        FROM unnest(COALESCE(flagged_reasons, '{}'::text[])) AS x
        WHERE x NOT IN ('zero_running_hours_non_breakdown', 'hmr_continuity_gap')
      ), '{}'::text[]),
      updated_at = NOW()
  WHERE log_id = p_log_id AND status = 'flagged';

  IF array_length(v_review_flags, 1) > 0 THEN
    PERFORM public._append_machine_log_review_flags(p_log_id, v_review_flags);
  END IF;

  IF v_old_log.machine_id IS DISTINCT FROM v_target_machine_id THEN
    IF v_old_log.client_id IS NOT NULL THEN
      PERFORM public.recompute_maintenance(v_old_log.machine_id, v_old_log.client_id, date_trunc('month', v_old_log.log_date)::date);
    END IF;

    PERFORM public._sync_machine_latest_hour_meter(
      v_old_log.machine_id,
      CASE WHEN COALESCE(v_old_machine_meter, 0) = v_old_log.end_meter THEN COALESCE(v_old_log.start_meter, v_old_machine_meter) ELSE v_old_machine_meter END
    );

    SELECT EXISTS (
      SELECT 1
      FROM public.machine_hour_logs l
      WHERE l.machine_id = v_old_log.machine_id
        AND COALESCE(l.is_active_slot, true) = true
        AND l.is_breakdown = true
        AND l.log_date >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date
        AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
        AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = l.id AND r.status = 'rejected')
    ) INTO v_old_has_breakdown;

    UPDATE public.machines
    SET
      health_status = CASE
        WHEN COALESCE(health_status, 'active') = 'under_maintenance' THEN health_status
        WHEN v_old_log.is_breakdown = true AND NOT v_old_has_breakdown AND COALESCE(health_status, '') = 'breakdown' THEN 'active'
        ELSE health_status
      END,
      updated_at = NOW()
    WHERE id = v_old_log.machine_id;
  ELSE
    IF v_old_log.log_date IS DISTINCT FROM v_log_date AND v_old_log.client_id IS NOT NULL THEN
      PERFORM public.recompute_maintenance(v_old_log.machine_id, v_old_log.client_id, date_trunc('month', v_old_log.log_date)::date);
    END IF;
  END IF;

  IF v_resolved_client_id IS NOT NULL AND (v_is_breakdown OR v_old_log.is_breakdown) THEN
    PERFORM public.recompute_maintenance(v_target_machine_id, v_resolved_client_id, date_trunc('month', v_log_date)::date);
  END IF;

  v_latest_new_meter := public._sync_machine_latest_hour_meter(v_target_machine_id, v_end_meter);

  UPDATE public.machines
  SET
    health_status = CASE
      WHEN COALESCE(health_status, 'active') = 'under_maintenance' THEN health_status
      WHEN v_is_breakdown = true OR v_machine_condition = 'breakdown' THEN 'breakdown'
      WHEN COALESCE(health_status, 'active') = 'breakdown' THEN 'active'
      ELSE COALESCE(health_status, 'active')
    END,
    updated_at = NOW()
  WHERE id = v_target_machine_id;

  INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, details, metadata, created_at)
  VALUES (
    v_actor_id,
    'machine.hour_log_edited',
    'machine_hour_log',
    p_log_id::text,
    to_jsonb(
      format(
        'User %s (%s) edited shift log %s (Machine: %s -> %s, Operator: %s -> %s, Date: %s, HMR: %s -> %s)',
        COALESCE(v_caller_name, v_caller_email, v_actor_id::text),
        v_caller_role,
        p_log_id::text,
        COALESCE(v_old_machine_code, v_old_log.machine_id::text),
        v_target_machine.machine_id,
        COALESCE(v_old_operator_name, v_old_log.operator_id::text, 'none'),
        COALESCE(v_target_operator_name, v_target_operator_id::text, 'none'),
        v_log_date::text,
        v_start_meter::text,
        v_end_meter::text
      )
    ),
    jsonb_build_object(
      'logId', p_log_id,
      'performedById', v_actor_id,
      'performedByName', v_caller_name,
      'performedByRole', v_caller_role,
      'machineChanged', (v_old_log.machine_id IS DISTINCT FROM v_target_machine_id),
      'operatorChanged', (v_old_log.operator_id IS DISTINCT FROM v_target_operator_id),
      'before', jsonb_build_object(
        'machineId', v_old_log.machine_id,
        'machineCode', v_old_machine_code,
        'operatorId', v_old_log.operator_id,
        'operatorName', v_old_operator_name,
        'clientId', v_old_log.client_id,
        'logDate', v_old_log.log_date,
        'startTime', v_old_log.start_time,
        'endTime', v_old_log.end_time,
        'startMeter', v_old_log.start_meter,
        'endMeter', v_old_log.end_meter,
        'overtimeHours', v_old_log.overtime_hours,
        'shiftCode', v_old_log.shift_code,
        'isBreakdown', v_old_log.is_breakdown,
        'remarks', v_old_log.remarks
      ),
      'after', jsonb_build_object(
        'machineId', v_target_machine_id,
        'machineCode', v_target_machine.machine_id,
        'operatorId', v_target_operator_id,
        'operatorName', v_target_operator_name,
        'clientId', v_resolved_client_id,
        'logDate', v_log_date,
        'startTime', v_start_time,
        'endTime', v_end_time,
        'startMeter', v_start_meter,
        'endMeter', v_end_meter,
        'overtimeHours', v_ot_hours,
        'shiftCode', v_shift_code,
        'isBreakdown', v_is_breakdown,
        'remarks', v_remarks
      )
    ),
    NOW()
  );

  RETURN jsonb_build_object(
    'success', true,
    'id', v_new_log.id,
    'log_id', v_new_log.id,
    'machine_id', v_new_log.machine_id,
    'machine_code', v_target_machine.machine_id,
    'machine_hour_meter', v_latest_new_meter,
    'operator_id', v_new_log.operator_id,
    'previous_operator_id', v_old_log.operator_id,
    'operator_changed', (v_old_log.operator_id IS DISTINCT FROM v_target_operator_id),
    'client_id', v_new_log.client_id,
    'site_id', v_new_log.site_id,
    'log_date', v_new_log.log_date,
    'end_date', v_new_log.end_date,
    'start_time', v_new_log.start_time,
    'end_time', v_new_log.end_time,
    'start_meter', v_new_log.start_meter,
    'end_meter', v_new_log.end_meter,
    'running_hours', GREATEST(0, v_new_log.end_meter - v_new_log.start_meter),
    'overtime_hours', v_new_log.overtime_hours,
    'normal_working_hours', v_new_log.normal_working_hours,
    'shift_code', v_new_log.shift_code,
    'client_shift_type', v_client_shift_type,
    'is_breakdown', v_new_log.is_breakdown,
    'breakdown_start_time', v_new_log.breakdown_start_time,
    'breakdown_end_time', v_new_log.breakdown_end_time,
    'breakdown_duration', v_new_log.breakdown_duration,
    'breakdown_hours', v_new_log.breakdown_hours,
    'remarks', v_new_log.remarks,
    'location', v_new_log.location,
    'machine_changed', (v_old_log.machine_id IS DISTINCT FROM v_target_machine_id),
    'previous_machine_id', v_old_log.machine_id
  );
END;
$$;

-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_batch_save_machine_logsheet(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $$
DECLARE
  v_uid                   uuid := auth.uid();
  v_actor_id              uuid;
  v_caller_role           text;
  v_caller_name           text;
  v_caller_email          text;
  v_caller_status         text;
  v_today_ist             date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_machine_id            uuid;
  v_machine               RECORD;
  v_client_id             uuid;
  v_site_id               uuid;
  v_client_shift_type     text := 'fixed';
  v_maint_allowance       integer := 0;
  v_default_location      text;
  v_batch_id              text;
  v_rows                  jsonb;
  v_row_count             integer;
  v_op_ids                uuid[] := '{}';
  v_op_id                 uuid;
  v_update_ids            uuid[] := '{}';
  v_seen_update_ids       uuid[] := '{}';
  v_touched_ids           uuid[] := '{}';
  v_affected_months       date[] := '{}';
  v_idx                   integer := 0;
  r                       RECORD;
  v_existing              public.machine_hour_logs%ROWTYPE;
  v_log_id                uuid;
  v_target_op_id          uuid;
  v_op_rec                RECORD;
  v_log_date              date;
  v_end_date              date;
  v_start_time            time;
  v_end_time              time;
  v_start_dt              timestamptz;
  v_end_dt                timestamptz;
  v_start_meter           numeric;
  v_end_meter             numeric;
  v_shift_code            text;
  v_shift_name            text;
  v_shift_sched_mins      integer;
  v_ot_basis              text;
  v_ot_hours              numeric;
  v_normal_hours          numeric;
  v_duration_hours        numeric;
  v_dur_minutes           integer;
  v_total_shift_minutes   integer;
  v_is_breakdown          boolean;
  v_bkd_start             time;
  v_bkd_end               time;
  v_bkd_dur               text;
  v_bkd_hours             numeric;
  v_bkd_minutes           integer;
  v_condition             text;
  v_remarks               text;
  v_is_standby            boolean;
  v_standby_reason        text;
  v_act_minutes           integer;
  v_updated_ids           uuid[] := '{}';
  v_inserted_ids          uuid[] := '{}';
  v_new_id                uuid;
  v_latest_meter          numeric;
  v_month_start           date;
  c_row                   RECORD;
  v_row_flags             text[];
BEGIN
  IF v_uid IS NOT NULL THEN
    IF NULLIF(BTRIM(COALESCE(p_payload->>'actor_id', '')), '')::uuid IS NOT NULL
       AND (p_payload->>'actor_id')::uuid IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'FORBIDDEN: actor claim does not match authenticated user.'
        USING ERRCODE = '42501', DETAIL = 'FORBIDDEN_ACTOR_CLAIM';
    END IF;
    v_actor_id := v_uid;
  ELSIF auth.role() = 'service_role' OR session_user = 'postgres' THEN
    v_actor_id := NULLIF(BTRIM(COALESCE(p_payload->>'actor_id', '')), '')::uuid;
    IF v_actor_id IS NULL THEN
      RAISE EXCEPTION 'Authentication required: actor_id must be provided for service execution.'
        USING ERRCODE = '42501';
    END IF;
  ELSE
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT
    lower(trim(regexp_replace(COALESCE(u.role, ''), '[\s-]+', '_', 'g'))),
    COALESCE(NULLIF(BTRIM(u.full_name), ''), u.email),
    u.email,
    lower(trim(COALESCE(u.status, 'active')))
  INTO v_caller_role, v_caller_name, v_caller_email, v_caller_status
  FROM public.users u
  WHERE u.id = v_actor_id;

  IF v_caller_role IS NULL OR v_caller_status <> 'active' OR v_caller_role NOT IN ('super_admin', 'admin') THEN
    RAISE EXCEPTION 'Forbidden: Only active Super Admin or Admin users can save monthly logsheet batches.'
      USING ERRCODE = '42501', DETAIL = 'FORBIDDEN_ADMIN_ONLY';
  END IF;

  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'Invalid logsheet batch payload.' USING ERRCODE = '22023';
  END IF;

  v_machine_id := NULLIF(BTRIM(COALESCE(p_payload->>'machine_id', '')), '')::uuid;
  IF v_machine_id IS NULL THEN
    RAISE EXCEPTION 'A valid machine_id is required.' USING ERRCODE = '22023';
  END IF;

  v_rows := p_payload->'rows';
  IF v_rows IS NULL OR jsonb_typeof(v_rows) <> 'array' THEN
    RAISE EXCEPTION 'Payload must contain a rows array.' USING ERRCODE = '22023';
  END IF;

  v_row_count := jsonb_array_length(v_rows);
  IF v_row_count < 1 OR v_row_count > 300 THEN
    RAISE EXCEPTION 'Batch save must contain between 1 and 300 modified rows (received %).', v_row_count
      USING ERRCODE = '22023';
  END IF;

  v_batch_id := LEFT(
    COALESCE(NULLIF(BTRIM(p_payload->>'batch_id'), ''), encode(gen_random_bytes(8), 'hex')),
    64
  );

  PERFORM pg_advisory_xact_lock(hashtext('machine_log_' || v_machine_id::text));

  FOR r IN SELECT elem FROM jsonb_array_elements(v_rows) AS t(elem) LOOP
    v_log_id := NULLIF(BTRIM(COALESCE(r.elem->>'log_id', '')), '')::uuid;
    IF v_log_id IS NOT NULL THEN
      IF v_log_id = ANY(v_seen_update_ids) THEN
        RAISE EXCEPTION 'Duplicate log_id % in batch payload.', v_log_id USING ERRCODE = '22023';
      END IF;
      v_seen_update_ids := array_append(v_seen_update_ids, v_log_id);
      v_update_ids := array_append(v_update_ids, v_log_id);
    END IF;

    v_target_op_id := NULLIF(BTRIM(COALESCE(r.elem->>'operator_id', '')), '')::uuid;
    IF v_target_op_id IS NOT NULL THEN
      v_op_ids := array_append(v_op_ids, v_target_op_id);
    END IF;
  END LOOP;

  IF array_length(v_update_ids, 1) > 0 THEN
    FOR v_op_id IN
      SELECT DISTINCT l.operator_id
      FROM public.machine_hour_logs l
      WHERE l.id = ANY(v_update_ids) AND l.operator_id IS NOT NULL
    LOOP
      v_op_ids := array_append(v_op_ids, v_op_id);
    END LOOP;
  END IF;

  FOR v_op_id IN
    SELECT DISTINCT x FROM unnest(v_op_ids) AS t(x) ORDER BY x ASC
  LOOP
    PERFORM pg_advisory_xact_lock(hashtext('operator_log_' || v_op_id::text));
  END LOOP;

  SELECT m.id, m.machine_id, m.client_id, m.site_id, m.status, m.health_status, m.hour_meter
  INTO v_machine
  FROM public.machines m
  WHERE m.id = v_machine_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Selected machine not found.' USING ERRCODE = '23503';
  END IF;

  IF LOWER(COALESCE(v_machine.status, '')) IN ('decommissioned', 'scrapped') THEN
    RAISE EXCEPTION 'Cannot save logsheet entries for decommissioned or scrapped machine %.',
      COALESCE(v_machine.machine_id, v_machine_id::text)
      USING ERRCODE = '23514';
  END IF;

  v_client_id := v_machine.client_id;
  v_site_id   := NULL;
  IF v_machine.site_id IS NOT NULL AND v_client_id IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.client_sites cs
      WHERE cs.id = v_machine.site_id AND cs.client_id = v_client_id
    ) THEN
      v_site_id := v_machine.site_id;
    END IF;
  END IF;
  IF v_site_id IS NULL AND v_client_id IS NOT NULL THEN
    SELECT cs.id INTO v_site_id
    FROM public.client_sites cs
    WHERE cs.client_id = v_client_id
    ORDER BY COALESCE(cs.is_default, false) DESC, cs.created_at ASC
    LIMIT 1;
  END IF;

  IF v_client_id IS NOT NULL THEN
    SELECT COALESCE(c.shift_type, 'fixed'), COALESCE(c.maintenance_allowance_minutes, 0)
    INTO v_client_shift_type, v_maint_allowance
    FROM public.clients c
    WHERE c.id = v_client_id;
  END IF;
  v_client_shift_type := COALESCE(v_client_shift_type, 'fixed');

  IF v_site_id IS NOT NULL THEN
    SELECT COALESCE(NULLIF(btrim(cs.site_name), ''), NULLIF(btrim(cs.city), ''))
    INTO v_default_location
    FROM public.client_sites cs
    WHERE cs.id = v_site_id;
  END IF;
  IF v_default_location IS NULL AND v_client_id IS NOT NULL THEN
    SELECT NULLIF(BTRIM(concat_ws(', ', NULLIF(btrim(c.city), ''), NULLIF(btrim(c.district), ''), NULLIF(btrim(c.state), ''))), '')
    INTO v_default_location
    FROM public.clients c
    WHERE c.id = v_client_id;
  END IF;

  v_idx := 0;
  FOR r IN SELECT elem FROM jsonb_array_elements(v_rows) AS t(elem) LOOP
    v_idx := v_idx + 1;
    v_log_id := NULLIF(BTRIM(COALESCE(r.elem->>'log_id', '')), '')::uuid;

    IF v_log_id IS NOT NULL THEN
      SELECT *
      INTO v_existing
      FROM public.machine_hour_logs l
      WHERE l.id = v_log_id
      FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Row %: Log entry % no longer exists.', v_idx, v_log_id
          USING ERRCODE = 'P0002', DETAIL = 'LOG_NOT_FOUND';
      END IF;

      IF v_existing.machine_id IS DISTINCT FROM v_machine_id THEN
        RAISE EXCEPTION 'Row %: Log entry does not belong to the selected machine.', v_idx
          USING ERRCODE = '23514', DETAIL = 'MACHINE_MISMATCH';
      END IF;

      IF COALESCE(v_existing.is_active_slot, true) = false
         OR EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = v_existing.id) THEN
        RAISE EXCEPTION 'Row %: Shift log % is inactive or already superseded.', v_idx, v_log_id
          USING ERRCODE = '23514', DETAIL = 'LOG_ALREADY_REPLACED';
      END IF;
    END IF;

    v_target_op_id := NULLIF(BTRIM(COALESCE(r.elem->>'operator_id', '')), '')::uuid;
    IF v_target_op_id IS NULL THEN
      RAISE EXCEPTION 'Row % (%): Operator is required before saving.',
        v_idx, COALESCE(r.elem->>'log_date', '?')
        USING ERRCODE = '22023';
    END IF;

    SELECT u.id, COALESCE(NULLIF(BTRIM(u.full_name), ''), u.email) AS full_name, lower(trim(COALESCE(u.status, 'active'))) AS status
    INTO v_op_rec
    FROM public.users u
    WHERE u.id = v_target_op_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Row %: Selected operator does not exist.', v_idx USING ERRCODE = '23503';
    END IF;

    IF (v_log_id IS NULL OR v_existing.operator_id IS DISTINCT FROM v_target_op_id)
       AND v_op_rec.status IN ('inactive', 'deactivated', 'suspended', 'terminated') THEN
      RAISE EXCEPTION 'Row %: Cannot assign shift log to inactive operator %.',
        v_idx, COALESCE(v_op_rec.full_name, v_target_op_id::text)
        USING ERRCODE = '23514';
    END IF;

    BEGIN
      v_log_date     := (r.elem->>'log_date')::date;
      v_start_meter  := ROUND((r.elem->>'start_meter')::numeric, 2);
      v_end_meter    := ROUND((r.elem->>'end_meter')::numeric, 2);
      v_ot_hours     := ROUND(GREATEST(0, COALESCE((r.elem->>'overtime_hours')::numeric, 0)), 2);
      v_is_standby   := COALESCE((r.elem->>'is_standby')::boolean, false);
      v_is_breakdown := COALESCE((r.elem->>'is_breakdown')::boolean, false);
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Row %: Invalid date, meter reading, or overtime hours format.', v_idx
        USING ERRCODE = '22023';
    END;

    v_remarks := NULLIF(LEFT(BTRIM(COALESCE(r.elem->>'remarks', '')), 500), '');

    IF v_log_date IS NULL OR v_log_date > v_today_ist THEN
      RAISE EXCEPTION 'Row % (%): Log date is missing or in the future.',
        v_idx, COALESCE(r.elem->>'log_date', '?')
        USING ERRCODE = '22023';
    END IF;

    IF v_start_meter IS NULL OR v_end_meter IS NULL OR v_start_meter < 0 OR v_end_meter < 0 THEN
      RAISE EXCEPTION 'Row % (%): Hour meter readings must be non-negative numbers.',
        v_idx, v_log_date
        USING ERRCODE = '23514';
    END IF;

    IF v_end_meter < v_start_meter THEN
      RAISE EXCEPTION 'Row % (%): Closed HMR (%) cannot be less than Start HMR (%).',
        v_idx, v_log_date, v_end_meter, v_start_meter
        USING ERRCODE = '23514';
    END IF;

    IF (v_end_meter - v_start_meter) > 24 THEN
      RAISE EXCEPTION 'Row % (%): Running hours (%) cannot exceed 24 hours in a single shift.',
        v_idx, v_log_date, (v_end_meter - v_start_meter)
        USING ERRCODE = '23514';
    END IF;

    IF NOT v_is_standby AND NOT v_is_breakdown AND v_end_meter = v_start_meter THEN
      IF v_remarks IS NULL THEN
        RAISE EXCEPTION 'Row % (%): Same Start & End HMR (0.0 running hours) without Breakdown requires Standby mode or an explanatory remark.',
          v_idx, v_log_date
          USING ERRCODE = '23514', DETAIL = 'ZERO_HMR_REMARKS_REQUIRED';
      END IF;
      IF LENGTH(v_remarks) < 5 THEN
        RAISE EXCEPTION 'Row % (%): Please provide a brief remark (minimum 5 characters) explaining why Start & End HMR are identical without Breakdown.',
          v_idx, v_log_date
          USING ERRCODE = '23514', DETAIL = 'ZERO_HMR_REMARKS_TOO_SHORT';
      END IF;
    END IF;

    IF v_ot_hours > 24 THEN
      RAISE EXCEPTION 'Row % (%): Overtime hours (%) cannot exceed 24 hours.',
        v_idx, v_log_date, v_ot_hours
        USING ERRCODE = '23514';
    END IF;

    IF v_is_standby THEN
      IF v_end_meter <> v_start_meter THEN
        RAISE EXCEPTION 'Row % (%): Standby rows must have Closed HMR equal to Start HMR.',
          v_idx, v_log_date
          USING ERRCODE = '23514';
      END IF;
    ELSE
      BEGIN
        v_start_time := NULLIF(BTRIM(COALESCE(r.elem->>'start_time', '')), '')::time;
        v_end_time   := NULLIF(BTRIM(COALESCE(r.elem->>'end_time', '')), '')::time;
      EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'Row % (%): Invalid shift start/end time format.', v_idx, v_log_date
          USING ERRCODE = '22023';
      END;

      IF v_start_time IS NULL OR v_end_time IS NULL THEN
        RAISE EXCEPTION 'Row % (%): Shift In Time and Out Time are required.', v_idx, v_log_date
          USING ERRCODE = '22023';
      END IF;

      IF v_end_time <= v_start_time THEN
        v_end_date := (v_log_date + INTERVAL '1 day')::date;
      ELSE
        v_end_date := v_log_date;
      END IF;

      v_start_dt := ((v_log_date::text || ' ' || v_start_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata');
      v_end_dt   := ((v_end_date::text || ' ' || v_end_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata');

      IF v_end_dt <= v_start_dt THEN
        RAISE EXCEPTION 'Row % (%): Shift end time must be after start time.', v_idx, v_log_date
          USING ERRCODE = '23514';
      END IF;

      IF v_end_dt > (NOW() + INTERVAL '1 minute') THEN
        RAISE EXCEPTION 'Row % (%): Cannot save shift before shift end time (%).',
          v_idx, v_log_date, to_char(v_end_dt AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH12:MI AM')
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END LOOP;

  PERFORM set_config('app.admin_shift_edit', 'on', true);
  PERFORM set_config('app.explicit_overtime', 'on', true);
  PERFORM set_config('reach.suppress_log_notifications', '1', true);

  IF array_length(v_update_ids, 1) > 0 THEN
    PERFORM set_config('app.admin_batch_logsheet_stage', 'on', true);
    UPDATE public.machine_hour_logs
    SET is_active_slot = false
    WHERE id = ANY(v_update_ids)
      AND machine_id = v_machine_id;
    PERFORM set_config('app.admin_batch_logsheet_stage', 'off', true);
  END IF;

  FOR r IN
    SELECT
      elem,
      ord,
      (NULLIF(BTRIM(COALESCE(elem->>'log_id', '')), '') IS NULL) AS is_insert
    FROM jsonb_array_elements(v_rows) WITH ORDINALITY AS t(elem, ord)
    ORDER BY (NULLIF(BTRIM(COALESCE(elem->>'log_id', '')), '') IS NULL) ASC, ord ASC
  LOOP
    v_log_id       := NULLIF(BTRIM(COALESCE(r.elem->>'log_id', '')), '')::uuid;
    v_target_op_id := NULLIF(BTRIM(COALESCE(r.elem->>'operator_id', '')), '')::uuid;
    v_log_date     := (r.elem->>'log_date')::date;
    v_start_meter  := ROUND((r.elem->>'start_meter')::numeric, 2);
    v_end_meter    := ROUND((r.elem->>'end_meter')::numeric, 2);
    v_ot_hours     := ROUND(GREATEST(0, COALESCE((r.elem->>'overtime_hours')::numeric, 0)), 2);
    v_is_standby   := COALESCE((r.elem->>'is_standby')::boolean, false);
    v_remarks      := NULLIF(LEFT(BTRIM(COALESCE(r.elem->>'remarks', '')), 500), '');

    IF v_log_id IS NOT NULL THEN
      SELECT * INTO v_existing FROM public.machine_hour_logs WHERE id = v_log_id;
    END IF;

    IF v_is_standby THEN
      v_start_time       := '00:00:00'::time;
      v_end_time         := '00:00:00'::time;
      v_end_date         := v_log_date;
      v_start_dt         := ((v_log_date::text || ' 00:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata');
      v_end_dt           := v_start_dt;
      v_ot_hours         := 0;
      v_normal_hours     := 0;
      v_is_breakdown     := false;
      v_bkd_start        := NULL;
      v_bkd_end          := NULL;
      v_bkd_dur          := NULL;
      v_bkd_hours        := 0;
      v_bkd_minutes      := 0;
      v_condition        := COALESCE(NULLIF(BTRIM(COALESCE(r.elem->>'machine_condition', '')), ''), 'good');
      IF v_condition NOT IN ('good', 'fair', 'needs_attention', 'breakdown') THEN
        v_condition := 'good';
      END IF;
      v_standby_reason   := COALESCE(NULLIF(BTRIM(COALESCE(r.elem->>'standby_reason', '')), ''), v_existing.standby_reason, 'client_requested_standby');
      IF v_client_shift_type = 'variable' THEN
        v_shift_code       := NULL;
        v_shift_name       := NULL;
        v_ot_basis         := 'daily';
        v_shift_sched_mins := 480;
      ELSE
        v_shift_code       := NULLIF(UPPER(TRIM(regexp_replace(COALESCE(r.elem->>'shift_code', ''), '^shift\s*', '', 'i'))), '');
        v_shift_name       := CASE WHEN v_shift_code IS NOT NULL THEN 'Shift ' || v_shift_code ELSE NULL END;
        v_ot_basis         := 'stored';
        v_shift_sched_mins := 480;
      END IF;
    ELSE
      v_standby_reason := NULL;
      v_start_time     := (r.elem->>'start_time')::time;
      v_end_time       := (r.elem->>'end_time')::time;
      IF v_end_time <= v_start_time THEN
        v_end_date := (v_log_date + INTERVAL '1 day')::date;
      ELSE
        v_end_date := v_log_date;
      END IF;
      v_start_dt       := ((v_log_date::text || ' ' || v_start_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata');
      v_end_dt         := ((v_end_date::text || ' ' || v_end_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata');
      v_dur_minutes    := ROUND(EXTRACT(EPOCH FROM (v_end_dt - v_start_dt)) / 60.0)::integer;
      v_duration_hours := ROUND(v_dur_minutes / 60.0, 2);

      IF v_client_shift_type = 'variable' THEN
        v_shift_code       := NULL;
        v_shift_name       := NULL;
        v_ot_basis         := 'daily';
        v_shift_sched_mins := GREATEST(60, v_dur_minutes);
        v_normal_hours     := GREATEST(0.0, ROUND(v_duration_hours - v_ot_hours, 2));
      ELSE
        v_shift_code := NULLIF(UPPER(TRIM(regexp_replace(COALESCE(r.elem->>'shift_code', ''), '^shift\s*', '', 'i'))), '');
        IF v_shift_code IS NULL AND v_client_id IS NOT NULL THEN
          SELECT sc.code, sc.name, sc.scheduled_minutes
          INTO v_shift_code, v_shift_name, v_shift_sched_mins
          FROM public.client_shift_codes sc
          WHERE sc.client_id = v_client_id AND sc.is_active = true
          ORDER BY (sc.start_time = v_start_time) DESC, sc.display_order ASC, sc.code ASC
          LIMIT 1;
        ELSIF v_client_id IS NOT NULL THEN
          SELECT sc.name, sc.scheduled_minutes
          INTO v_shift_name, v_shift_sched_mins
          FROM public.client_shift_codes sc
          WHERE sc.client_id = v_client_id
            AND sc.is_active = true
            AND UPPER(sc.code) = v_shift_code
          LIMIT 1;
        END IF;
        v_shift_code       := COALESCE(v_shift_code, 'S1');
        v_shift_name       := COALESCE(NULLIF(BTRIM(v_shift_name), ''), 'Shift ' || v_shift_code);
        v_shift_sched_mins := COALESCE(NULLIF(v_shift_sched_mins, 0), v_dur_minutes, 480);
        v_ot_basis         := 'stored';
        v_normal_hours     := CASE
          WHEN v_duration_hours >= 7.95 THEN 8.0
          ELSE GREATEST(0.0, ROUND(v_duration_hours - v_ot_hours, 2))
        END;
      END IF;

      v_is_breakdown := COALESCE((r.elem->>'is_breakdown')::boolean, false);
      IF v_is_breakdown THEN
        v_bkd_start := NULLIF(BTRIM(COALESCE(r.elem->>'breakdown_start_time', '')), '')::time;
        v_bkd_end   := NULLIF(BTRIM(COALESCE(r.elem->>'breakdown_end_time', '')), '')::time;
        v_bkd_hours := GREATEST(0, COALESCE((r.elem->>'breakdown_hours')::numeric, 0));
        v_bkd_dur   := NULLIF(LEFT(BTRIM(COALESCE(r.elem->>'breakdown_duration', '')), 100), '');
        v_condition := COALESCE(NULLIF(BTRIM(COALESCE(r.elem->>'machine_condition', '')), ''), 'breakdown');
        IF v_condition NOT IN ('good', 'fair', 'needs_attention', 'breakdown') THEN
          v_condition := 'breakdown';
        END IF;

        IF v_bkd_start IS NOT NULL AND v_bkd_end IS NOT NULL THEN
          IF v_bkd_end >= v_bkd_start THEN
            v_bkd_minutes := ROUND(EXTRACT(EPOCH FROM (v_bkd_end - v_bkd_start)) / 60.0)::integer;
          ELSE
            v_bkd_minutes := ROUND(EXTRACT(EPOCH FROM ((v_bkd_end + INTERVAL '24 hours') - v_bkd_start)) / 60.0)::integer;
          END IF;
          v_bkd_hours := ROUND(v_bkd_minutes / 60.0, 2);
        ELSIF v_bkd_hours > 0 THEN
          v_bkd_minutes := ROUND(v_bkd_hours * 60.0)::integer;
        ELSE
          v_bkd_minutes := 0;
        END IF;

        v_total_shift_minutes := v_dur_minutes + CASE WHEN v_client_shift_type = 'fixed' THEN ROUND(v_ot_hours * 60.0)::integer ELSE 0 END;
        IF v_total_shift_minutes > 0 AND v_bkd_minutes > v_total_shift_minutes THEN
          RAISE EXCEPTION 'Row % (%): Breakdown duration (% hrs) cannot exceed total shift duration (% hrs).',
            r.ord, v_log_date, ROUND(v_bkd_minutes / 60.0, 2), ROUND(v_total_shift_minutes / 60.0, 2)
            USING ERRCODE = '23514';
        END IF;

        v_act_minutes := ROUND((v_end_meter - v_start_meter) * 60.0)::integer + v_bkd_minutes;
      ELSE
        v_bkd_start   := NULL;
        v_bkd_end     := NULL;
        v_bkd_dur     := NULL;
        v_bkd_hours   := 0;
        v_bkd_minutes := 0;
        v_condition   := COALESCE(NULLIF(BTRIM(COALESCE(r.elem->>'machine_condition', '')), ''), 'good');
        IF v_condition NOT IN ('good', 'fair', 'needs_attention') THEN
          v_condition := 'good';
        END IF;
        v_act_minutes := ROUND((v_end_meter - v_start_meter) * 60.0)::integer;
      END IF;

      IF v_client_shift_type = 'variable' AND v_act_minutes > (v_dur_minutes + 30) THEN
        RAISE EXCEPTION 'Row % (%): Running meter (% hrs) + breakdown (% min) exceed shift duration (% min) by more than 30 minutes.',
          r.ord, v_log_date, (v_end_meter - v_start_meter), v_bkd_minutes, v_dur_minutes
          USING ERRCODE = '23514';
      END IF;
    END IF;

    BEGIN
      IF v_log_id IS NOT NULL THEN
        UPDATE public.machine_hour_logs
        SET
          is_active_slot          = true,
          operator_id             = v_target_op_id,
          client_id               = COALESCE(v_existing.client_id, v_client_id),
          site_id                 = CASE WHEN v_existing.client_id IS NOT NULL THEN v_existing.site_id ELSE v_site_id END,
          log_date                = v_log_date,
          end_date                = v_end_date,
          start_time              = v_start_time,
          end_time                = v_end_time,
          start_datetime          = v_start_dt,
          end_datetime            = v_end_dt,
          start_meter             = v_start_meter,
          end_meter               = v_end_meter,
          overtime_hours          = v_ot_hours,
          normal_working_hours    = v_normal_hours,
          ot_basis                = v_ot_basis,
          shift                   = v_shift_name,
          shift_code              = v_shift_code,
          shift_scheduled_minutes = v_shift_sched_mins,
          is_breakdown            = v_is_breakdown,
          breakdown_start_time    = v_bkd_start,
          breakdown_end_time      = v_bkd_end,
          breakdown_duration      = v_bkd_dur,
          breakdown_hours         = v_bkd_hours,
          breakdown_minutes       = COALESCE(v_bkd_minutes, 0),
          maintenance_minutes     = 0,
          machine_condition       = v_condition,
          is_standby              = v_is_standby,
          standby_reason          = v_standby_reason,
          standby_minutes         = CASE WHEN v_is_standby THEN 480 ELSE 0 END,
          location                = COALESCE(v_existing.location, v_default_location),
          remarks                 = v_remarks
        WHERE id = v_log_id;

        UPDATE public.machine_log_reviews
        SET flagged_reasons = COALESCE((
              SELECT ARRAY_AGG(x)
              FROM unnest(COALESCE(flagged_reasons, '{}'::text[])) AS x
              WHERE x NOT IN ('zero_running_hours_non_breakdown', 'hmr_continuity_gap', 'standby_entry')
            ), '{}'::text[]),
            updated_at = NOW()
        WHERE log_id = v_log_id AND status = 'flagged';

        v_row_flags := '{}'::text[];
        IF v_is_standby THEN
          v_row_flags := array_append(v_row_flags, 'standby_entry');
        ELSIF NOT v_is_breakdown AND v_end_meter = v_start_meter THEN
          v_row_flags := array_append(v_row_flags, 'zero_running_hours_non_breakdown');
        END IF;
        IF array_length(v_row_flags, 1) > 0 THEN
          PERFORM public._append_machine_log_review_flags(v_log_id, v_row_flags);
        END IF;

        v_updated_ids := array_append(v_updated_ids, v_log_id);
        IF (v_is_breakdown OR v_existing.is_breakdown) AND COALESCE(v_existing.client_id, v_client_id) IS NOT NULL THEN
          v_affected_months := array_append(v_affected_months, date_trunc('month', v_log_date)::date);
          IF v_existing.log_date IS DISTINCT FROM v_log_date THEN
            v_affected_months := array_append(v_affected_months, date_trunc('month', v_existing.log_date)::date);
          END IF;
        END IF;
      ELSE
        INSERT INTO public.machine_hour_logs (
          machine_id, operator_id, client_id, site_id,
          log_date, end_date, start_time, end_time, start_datetime, end_datetime,
          start_meter, end_meter,
          shift, shift_code, shift_scheduled_minutes, normal_working_hours, overtime_hours, ot_basis,
          is_breakdown, breakdown_start_time, breakdown_end_time, breakdown_duration, breakdown_hours, breakdown_minutes,
          machine_condition, is_standby, standby_reason, standby_minutes,
          location, remarks, entered_by, entry_source, idempotency_key
        ) VALUES (
          v_machine_id, v_target_op_id, v_client_id, v_site_id,
          v_log_date, v_end_date, v_start_time, v_end_time, v_start_dt, v_end_dt,
          v_start_meter, v_end_meter,
          v_shift_name, v_shift_code, v_shift_sched_mins, v_normal_hours, v_ot_hours, v_ot_basis,
          v_is_breakdown, v_bkd_start, v_bkd_end, v_bkd_dur, v_bkd_hours, COALESCE(v_bkd_minutes, 0),
          v_condition, v_is_standby, v_standby_reason, CASE WHEN v_is_standby THEN 480 ELSE 0 END,
          v_default_location, v_remarks, v_actor_id, v_caller_role,
          format('lse_%s_%s_%s', v_batch_id, r.ord, replace(gen_random_uuid()::text, '-', ''))
        )
        RETURNING id INTO v_new_id;

        v_inserted_ids := array_append(v_inserted_ids, v_new_id);
        IF v_is_breakdown AND v_client_id IS NOT NULL THEN
          v_affected_months := array_append(v_affected_months, date_trunc('month', v_log_date)::date);
        END IF;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Row % (% Shift %): %',
        r.ord,
        v_log_date,
        COALESCE(v_shift_code, 'Variable'),
        SQLERRM
        USING ERRCODE = COALESCE(NULLIF(SQLSTATE, ''), '23514');
    END;
  END LOOP;

  -- Chronological continuity verification across all touched rows and immediate neighbors
  v_touched_ids := v_updated_ids || v_inserted_ids;
  IF array_length(v_touched_ids, 1) > 0 THEN
    FOR c_row IN
      WITH ordered AS (
        SELECT
          l.id,
          l.log_date,
          l.shift_code,
          l.start_meter,
          l.end_meter,
          NULLIF(BTRIM(COALESCE(l.remarks, '')), '') AS clean_remarks,
          (l.id = ANY(v_touched_ids)) AS is_touched,
          LAG(l.id) OVER w AS prev_id,
          LAG(l.log_date) OVER w AS prev_log_date,
          LAG(l.shift_code) OVER w AS prev_shift_code,
          LAG(l.end_meter) OVER w AS prev_end_meter,
          LEAD(l.id) OVER w AS next_id,
          LEAD(l.log_date) OVER w AS next_log_date,
          LEAD(l.shift_code) OVER w AS next_shift_code,
          LEAD(l.start_meter) OVER w AS next_start_meter,
          LEAD(l.id = ANY(v_touched_ids)) OVER w AS next_is_touched
        FROM public.machine_hour_logs l
        WHERE l.machine_id = v_machine_id
          AND COALESCE(l.is_active_slot, true) = true
          AND l.start_meter IS NOT NULL
          AND l.end_meter IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
          AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews rev WHERE rev.log_id = l.id AND rev.status = 'rejected')
        WINDOW w AS (
          ORDER BY
            COALESCE(l.start_datetime, (l.log_date::text || ' ' || COALESCE(l.start_time, '00:00:00')::text)::timestamp AT TIME ZONE 'Asia/Kolkata') ASC,
            COALESCE(l.end_datetime, (l.log_date::text || ' ' || COALESCE(l.end_time, '00:00:00')::text)::timestamp AT TIME ZONE 'Asia/Kolkata') ASC,
            l.log_date ASC,
            l.created_at ASC,
            l.id ASC
        )
      )
      SELECT *
      FROM ordered
      WHERE is_touched
      ORDER BY log_date ASC
    LOOP
      IF c_row.prev_end_meter IS NOT NULL THEN
        IF c_row.start_meter < (c_row.prev_end_meter - 0.001) THEN
          RAISE EXCEPTION 'Log % (%): Opening HMR (%) cannot be less than previous shift closing HMR (% on %).',
            COALESCE('Shift ' || c_row.shift_code, 'Shift'),
            c_row.log_date,
            c_row.start_meter,
            c_row.prev_end_meter,
            c_row.prev_log_date
            USING ERRCODE = '23514', DETAIL = 'HMR_CONTINUITY_REGRESSION';
        END IF;

        IF (c_row.start_meter - c_row.prev_end_meter) > 0.05 THEN
          IF c_row.clean_remarks IS NULL THEN
            RAISE EXCEPTION 'Log % (%): Opening HMR (%) is +% hrs above previous closing HMR (% on %). Enter a remark explaining the meter jump.',
              COALESCE('Shift ' || c_row.shift_code, 'Shift'),
              c_row.log_date,
              c_row.start_meter,
              ROUND(c_row.start_meter - c_row.prev_end_meter, 2),
              c_row.prev_end_meter,
              c_row.prev_log_date
              USING ERRCODE = '23514', DETAIL = 'HMR_GAP_REMARKS_REQUIRED';
          END IF;
          PERFORM public._append_machine_log_review_flags(c_row.id, ARRAY['hmr_continuity_gap']);
        END IF;
      END IF;

      IF c_row.next_start_meter IS NOT NULL AND NOT COALESCE(c_row.next_is_touched, false) THEN
        IF NOT (c_row.prev_end_meter IS NOT NULL AND c_row.next_start_meter < c_row.prev_end_meter) THEN
          IF c_row.end_meter > (c_row.next_start_meter + 0.001) THEN
            RAISE EXCEPTION 'Log % (%): Closing HMR (%) exceeds subsequent shift opening HMR (% on %).',
              COALESCE('Shift ' || c_row.shift_code, 'Shift'),
              c_row.log_date,
              c_row.end_meter,
              c_row.next_start_meter,
              c_row.next_log_date
              USING ERRCODE = '23514', DETAIL = 'HMR_NEXT_SHIFT_OVERLAP';
          END IF;
          IF (c_row.next_start_meter - c_row.end_meter) > 0.05 THEN
            PERFORM public._append_machine_log_review_flags(c_row.id, ARRAY['hmr_continuity_gap']);
          END IF;
        END IF;
      END IF;
    END LOOP;
  END IF;

  v_latest_meter := public._sync_machine_latest_hour_meter(v_machine_id);

  IF v_client_id IS NOT NULL AND array_length(v_affected_months, 1) > 0 THEN
    FOR v_month_start IN SELECT DISTINCT m FROM unnest(v_affected_months) AS t(m) LOOP
      PERFORM public.recompute_maintenance(v_machine_id, v_client_id, v_month_start);
    END LOOP;
  END IF;

  INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, details, metadata, created_at)
  VALUES (
    v_actor_id,
    'machine.logsheet_batch_saved',
    'machine',
    v_machine_id::text,
    to_jsonb(
      format(
        'User %s (%s) saved monthly logsheet batch for %s (%s updated, %s inserted, HMR -> %s)',
        COALESCE(v_caller_name, v_caller_email, v_actor_id::text),
        v_caller_role,
        COALESCE(v_machine.machine_id, v_machine_id::text),
        COALESCE(array_length(v_updated_ids, 1), 0),
        COALESCE(array_length(v_inserted_ids, 1), 0),
        COALESCE(v_latest_meter, v_machine.hour_meter, 0)
      )
    ),
    jsonb_build_object(
      'batchId', v_batch_id,
      'machineId', v_machine_id,
      'machineCode', v_machine.machine_id,
      'clientId', v_client_id,
      'performedById', v_actor_id,
      'performedByName', v_caller_name,
      'performedByRole', v_caller_role,
      'updatedCount', COALESCE(array_length(v_updated_ids, 1), 0),
      'insertedCount', COALESCE(array_length(v_inserted_ids, 1), 0),
      'updatedLogIds', to_jsonb(v_updated_ids),
      'insertedLogIds', to_jsonb(v_inserted_ids),
      'previousMachineHourMeter', v_machine.hour_meter,
      'newMachineHourMeter', COALESCE(v_latest_meter, v_machine.hour_meter)
    ),
    NOW()
  );

  RETURN jsonb_build_object(
    'success', true,
    'batch_id', v_batch_id,
    'machine_id', v_machine_id,
    'machine_code', v_machine.machine_id,
    'machine_hour_meter', COALESCE(v_latest_meter, v_machine.hour_meter, 0),
    'updated_count', COALESCE(array_length(v_updated_ids, 1), 0),
    'inserted_count', COALESCE(array_length(v_inserted_ids, 1), 0),
    'updated_ids', to_jsonb(v_updated_ids),
    'inserted_ids', to_jsonb(v_inserted_ids)
  );
END;
$$;
