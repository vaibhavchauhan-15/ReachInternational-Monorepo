-- =============================================================================
-- Harden Batch Monthly Logsheet Save & Bulk Import with Chronological HMR Checks
-- =============================================================================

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
          maintenance_minutes     = CASE WHEN v_is_breakdown THEN COALESCE(v_maint_allowance, 0) ELSE 0 END,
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
