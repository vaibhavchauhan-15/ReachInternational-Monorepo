-- =============================================================================
-- Harden submit_operator_hour_log_atomic, admin_edit_shift_hour_log, delete_machine_hour_log
-- =============================================================================

-- 8. Harden `submit_operator_hour_log_atomic`
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_operator_hour_log_atomic(
  p_machine_id uuid,
  p_operator_id uuid,
  p_client_id uuid DEFAULT NULL,
  p_shift_code text DEFAULT NULL,
  p_log_date date DEFAULT NULL,
  p_end_date date DEFAULT NULL,
  p_start_datetime timestamp with time zone DEFAULT NULL,
  p_end_datetime timestamp with time zone DEFAULT NULL,
  p_start_meter numeric DEFAULT 0,
  p_end_meter numeric DEFAULT 0,
  p_start_time text DEFAULT NULL,
  p_end_time text DEFAULT NULL,
  p_overtime_hours numeric DEFAULT NULL,
  p_normal_working_hours numeric DEFAULT 8,
  p_is_breakdown boolean DEFAULT false,
  p_breakdown_start_time text DEFAULT NULL,
  p_breakdown_end_time text DEFAULT NULL,
  p_breakdown_duration text DEFAULT NULL,
  p_breakdown_hours numeric DEFAULT 0,
  p_shift text DEFAULT NULL,
  p_machine_condition text DEFAULT 'good',
  p_location text DEFAULT NULL,
  p_remarks text DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL,
  p_entered_by uuid DEFAULT NULL,
  p_assignment_id uuid DEFAULT NULL,
  p_is_standby boolean DEFAULT false,
  p_standby_reason text DEFAULT NULL,
  p_standby_minutes integer DEFAULT 0,
  p_replaces_log_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'pg_temp'
AS $$
DECLARE
  v_actor_id               UUID;
  v_entry_source           TEXT;
  v_log_id                 UUID;
  v_audit_meta             JSONB;
  v_resolved_client_id     UUID;
  v_machine_client_id      UUID;
  v_machine_site_id        UUID;
  v_machine_status         TEXT;
  v_machine_health_status  TEXT;
  v_machine_cur_op_id      UUID;
  v_machine_op_ids         UUID[];
  v_client_shift_type      TEXT := 'fixed';
  v_client_machine_type    TEXT := 'fixed';
  v_resolved_site_id       UUID;
  v_resolved_location      TEXT := p_location;
  v_idempotency_key        TEXT;
  v_start_time             TIME;
  v_end_time               TIME;
  v_breakdown_start_time   TIME;
  v_breakdown_end_time     TIME;
  v_log_date               DATE;
  v_end_date               DATE;
  v_start_datetime         TIMESTAMPTZ;
  v_end_datetime           TIMESTAMPTZ;
  v_shift_code             TEXT;
  v_shift_name             TEXT;
  v_shift_start_cfg        TIME;
  v_shift_end_cfg          TIME;
  v_normal_hours           NUMERIC;
  v_ot_hours               NUMERIC := COALESCE(p_overtime_hours, 0);
  v_ot_basis               TEXT := 'stored';
  v_caller_role            TEXT;
  v_breakdown_minutes      INTEGER;
  v_maintenance_minutes    INTEGER;
  v_assigned_shift_codes   TEXT[];
  v_coa_shift_code         TEXT;
  v_is_assisted_override   BOOLEAN := false;
  v_existing_machine_log   RECORD;
  v_existing_op_log        RECORD;
  v_resolved_assignment_id UUID;
  v_today_ist              DATE;
  v_start_meter            NUMERIC := ROUND(COALESCE(p_start_meter, 0), 2);
  v_end_meter              NUMERIC := ROUND(COALESCE(p_end_meter, 0), 2);
  v_duration_hours         NUMERIC;
  v_total_shift_minutes    INTEGER;
  v_has_direct_machine_ass BOOLEAN := false;
  v_operator_allowed       BOOLEAN := false;
  v_shift_norm             TEXT;
  v_bounds                 JSONB;
  v_prev_end_meter         NUMERIC;
  v_next_start_meter       NUMERIC;
  v_prev_label             TEXT;
  v_next_label             TEXT;
  v_clean_remarks          TEXT := NULLIF(BTRIM(COALESCE(p_remarks, '')), '');
  v_extra_review_flags     TEXT[] := '{}'::text[];
  v_latest_machine_hmr     NUMERIC;
BEGIN
  v_today_ist := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_log_date  := COALESCE(p_log_date, v_today_ist);

  -- Acquire transaction-scoped advisory locks in canonical (machine, operator) order
  -- BEFORE reading chronological neighbor bounds or checking duplicates (zero TOCTOU race).
  IF p_machine_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('machine_log_' || p_machine_id::text));
  END IF;
  IF p_operator_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('operator_log_' || p_operator_id::text));
  END IF;

  IF auth.uid() IS NOT NULL AND p_entered_by IS NOT NULL AND p_entered_by IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'FORBIDDEN: entered_by claim does not match authenticated caller'
      USING ERRCODE = '42501', DETAIL = 'FORBIDDEN_ACTOR_CLAIM';
  END IF;

  v_actor_id := COALESCE(auth.uid(), p_entered_by, p_operator_id);

  IF v_actor_id = p_operator_id THEN
    SELECT role INTO v_caller_role FROM public.users WHERE id = v_actor_id;
    IF v_caller_role != 'operator' AND v_caller_role NOT IN ('super_admin', 'admin', 'manager', 'supervisor') THEN
      RAISE EXCEPTION 'Not authorized to submit shift log' USING ERRCODE = '42501';
    END IF;
    v_entry_source := CASE WHEN v_caller_role = 'operator' THEN 'operator' ELSE v_caller_role END;
  ELSE
    SELECT role INTO v_caller_role FROM public.users WHERE id = v_actor_id;
    IF v_caller_role IN ('super_admin', 'admin', 'manager') THEN
      v_entry_source := v_caller_role;
    ELSIF v_caller_role = 'supervisor' THEN
      IF NOT (
        public.is_operator_under_supervisor(v_actor_id, p_operator_id)
        OR EXISTS (
          SELECT 1 FROM public.machines m
          WHERE m.id = p_machine_id
            AND (
              m.current_supervisor_id = v_actor_id
              OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[v_actor_id])
              OR (
                m.client_id IS NOT NULL AND EXISTS (
                  SELECT 1 FROM public.client_supervisors cs
                  WHERE cs.client_id = m.client_id AND cs.supervisor_id = v_actor_id
                )
              )
            )
        )
      ) THEN
        RAISE EXCEPTION 'Not authorized: Supervisors can only fill shift entries for operators or machinery assigned under their supervision.'
          USING ERRCODE = '42501', DETAIL = 'FORBIDDEN_SUPERVISOR_SCOPE';
      END IF;
      v_entry_source := 'supervisor';
    ELSE
      RAISE EXCEPTION 'Not authorized to enter shift logs on behalf of operators. Only authorized supervisors, managers, and administrators are permitted.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  SELECT client_id, site_id, status, health_status, current_operator_id, operator_ids
  INTO v_machine_client_id, v_machine_site_id, v_machine_status, v_machine_health_status, v_machine_cur_op_id, v_machine_op_ids
  FROM public.machines
  WHERE id = p_machine_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target machine not found' USING ERRCODE = '23503';
  END IF;

  IF v_machine_status IN ('inactive', 'decommissioned', 'scrapped', 'under_maintenance')
     OR v_machine_health_status = 'under_maintenance' THEN
    RAISE EXCEPTION 'Cannot record machine log for equipment currently in maintenance or inactive status'
      USING ERRCODE = '23514';
  END IF;

  IF p_client_id IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.client_sites WHERE id = p_client_id) THEN
      v_resolved_site_id := p_client_id;
      SELECT client_id INTO v_resolved_client_id FROM public.client_sites WHERE id = v_resolved_site_id;
    ELSE
      v_resolved_client_id := p_client_id;
      v_resolved_site_id := v_machine_site_id;
    END IF;

    IF v_machine_client_id IS NOT NULL AND v_resolved_client_id IS DISTINCT FROM v_machine_client_id THEN
      RAISE EXCEPTION 'Client ID does not match machine deployment' USING ERRCODE = '23503';
    END IF;
  ELSE
    v_resolved_client_id := v_machine_client_id;
    v_resolved_site_id := v_machine_site_id;
  END IF;

  IF v_resolved_client_id IS NOT NULL THEN
    SELECT COALESCE(shift_type, 'fixed'), COALESCE(machine_type, 'fixed')
    INTO v_client_shift_type, v_client_machine_type
    FROM public.clients
    WHERE id = v_resolved_client_id;
  END IF;

  IF v_entry_source = 'operator' THEN
    IF v_log_date < (v_today_ist - 7) OR v_log_date > v_today_ist THEN
      RAISE EXCEPTION 'Operators can only record logs within the allowed 7-day retrospective window IST (date %, allowed: % to %)',
        v_log_date, (v_today_ist - 7), v_today_ist
        USING ERRCODE = '23514';
    END IF;

    v_has_direct_machine_ass := COALESCE((
      EXISTS (
        SELECT 1 FROM public.operator_machine_assignments oma
        WHERE oma.machine_id = p_machine_id
          AND oma.operator_id = p_operator_id
          AND (oma.is_active = true OR v_log_date < v_today_ist)
          AND oma.valid_from <= v_log_date
          AND (oma.valid_to IS NULL OR oma.valid_to >= v_log_date)
      )
      OR (
        NOT EXISTS (
          SELECT 1 FROM public.operator_machine_assignments oma_any
          WHERE oma_any.operator_id = p_operator_id
            AND (oma_any.is_active = true OR v_log_date < v_today_ist)
            AND oma_any.valid_from <= v_log_date
            AND (oma_any.valid_to IS NULL OR oma_any.valid_to >= v_log_date)
        )
        AND (
          (v_machine_cur_op_id IS NOT NULL AND v_machine_cur_op_id = p_operator_id)
          OR (v_machine_op_ids IS NOT NULL AND p_operator_id = ANY(v_machine_op_ids))
        )
      )
    ), false);

    IF v_client_machine_type = 'fixed' OR v_machine_client_id IS NULL THEN
      v_operator_allowed := COALESCE(v_has_direct_machine_ass, false);
      IF NOT COALESCE(v_operator_allowed, false) THEN
        RAISE EXCEPTION 'Not authorized: Fixed-machine clients only allow shift logs for your supervisor-assigned equipment.'
          USING ERRCODE = '42501', DETAIL = 'FORBIDDEN_FIXED_MACHINE_SCOPE';
      END IF;
    ELSE
      v_operator_allowed := COALESCE((
        COALESCE(v_has_direct_machine_ass, false)
        OR (
          v_machine_status = 'rented'
          AND v_machine_client_id IS NOT NULL
          AND (
            EXISTS (
              SELECT 1
              FROM public.operator_machine_assignments oma2
              JOIN public.machines m2 ON m2.id = oma2.machine_id
              WHERE oma2.operator_id = p_operator_id
                AND m2.client_id = v_machine_client_id
                AND (
                  (oma2.valid_from <= v_log_date AND (oma2.valid_to IS NULL OR oma2.valid_to >= v_log_date) AND (oma2.is_active = true OR v_log_date < v_today_ist))
                  OR (oma2.is_active = true AND oma2.valid_from <= v_today_ist AND (oma2.valid_to IS NULL OR oma2.valid_to >= v_today_ist))
                )
            )
            OR EXISTS (
              SELECT 1
              FROM public.client_operator_assignments coa
              WHERE coa.operator_id = p_operator_id
                AND coa.client_id = v_machine_client_id
                AND (
                  (coa.valid_from <= v_log_date AND (coa.valid_to IS NULL OR coa.valid_to >= v_log_date) AND (coa.is_active = true OR v_log_date < v_today_ist))
                  OR (coa.is_active = true AND coa.valid_from <= v_today_ist AND (coa.valid_to IS NULL OR coa.valid_to >= v_today_ist))
                )
            )
          )
        )
      ), false);

      IF NOT COALESCE(v_operator_allowed, false) THEN
        RAISE EXCEPTION 'Not authorized to submit shift logs for this equipment. Operators can only log shifts for rented machinery within their assigned client scope.'
          USING ERRCODE = '42501', DETAIL = 'FORBIDDEN_VARIABLE_MACHINE_SCOPE';
      END IF;
    END IF;
  END IF;

  IF p_is_standby = true THEN
    IF v_log_date > v_today_ist THEN
      RAISE EXCEPTION 'Cannot submit standby log for future dates' USING ERRCODE = '23514';
    END IF;
    IF NULLIF(TRIM(p_standby_reason), '') IS NULL THEN
      RAISE EXCEPTION 'Standby log error: A standby reason is required when marking equipment on standby.'
        USING ERRCODE = '23514';
    END IF;
    IF p_end_meter IS NOT NULL AND ROUND(p_end_meter, 2) <> ROUND(COALESCE(p_start_meter, 0), 2) THEN
      RAISE EXCEPTION 'Standby log error: End meter (%) must equal start meter (%) on standby days.',
        p_end_meter, p_start_meter
        USING ERRCODE = '23514';
    END IF;
    v_start_meter := ROUND(COALESCE(p_start_meter, 0), 2);
    v_end_meter   := v_start_meter;
  ELSE
    IF v_start_meter < 0 OR v_end_meter < 0 THEN
      RAISE EXCEPTION 'Hour meter readings cannot be negative (start: %, end: %)', v_start_meter, v_end_meter
        USING ERRCODE = '23514';
    END IF;

    IF v_end_meter < v_start_meter THEN
      RAISE EXCEPTION 'End meter reading (%) cannot be less than start meter reading (%)', v_end_meter, v_start_meter
        USING ERRCODE = '23514';
    END IF;

    IF (v_end_meter - v_start_meter) > 24 THEN
      RAISE EXCEPTION 'Machine running hours (%) cannot exceed 24 hours in a single log', (v_end_meter - v_start_meter)
        USING ERRCODE = '23514';
    END IF;

    -- Same Start & End HMR without Breakdown/Standby requires explanatory remark
    IF v_end_meter = v_start_meter AND COALESCE(p_is_breakdown, false) = false THEN
      IF v_clean_remarks IS NULL THEN
        RAISE EXCEPTION 'Same Start & End HMR (0.0 running hours) without Breakdown requires Standby mode or an explanatory remark.'
          USING ERRCODE = '23514', DETAIL = 'ZERO_HMR_REMARKS_REQUIRED';
      END IF;
      IF LENGTH(v_clean_remarks) < 5 THEN
        RAISE EXCEPTION 'Please provide a brief remark (minimum 5 characters) explaining why Start & End HMR are identical without Breakdown.'
          USING ERRCODE = '23514', DETAIL = 'ZERO_HMR_REMARKS_TOO_SHORT';
      END IF;
    END IF;
  END IF;

  IF v_client_shift_type = 'variable' THEN
    v_shift_code := NULL;
    v_shift_name := NULL;
  ELSE
    v_shift_code := NULLIF(TRIM(COALESCE(p_shift_code, p_shift)), '');
    IF v_shift_code IS NOT NULL THEN
      v_shift_code := regexp_replace(v_shift_code, '^shift\s*', '', 'i');
    END IF;
  END IF;

  v_resolved_assignment_id := NULL;
  IF v_client_shift_type = 'variable' THEN
    SELECT oma.id INTO v_resolved_assignment_id
    FROM public.operator_machine_assignments oma
    WHERE oma.machine_id  = p_machine_id
      AND oma.operator_id = p_operator_id
      AND (oma.is_active = true OR v_log_date < v_today_ist)
      AND oma.valid_from <= v_log_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_log_date)
    ORDER BY oma.valid_from DESC
    LIMIT 1;

    IF v_resolved_assignment_id IS NULL THEN
      v_is_assisted_override := true;
    END IF;
  ELSE
    IF p_operator_id IS NOT NULL AND p_machine_id IS NOT NULL THEN
      SELECT ARRAY_AGG(DISTINCT oma.shift_code) FILTER (WHERE oma.shift_code IS NOT NULL)
      INTO v_assigned_shift_codes
      FROM public.operator_machine_assignments oma
      WHERE oma.machine_id  = p_machine_id
        AND oma.operator_id = p_operator_id
        AND (oma.is_active = true OR v_log_date < v_today_ist)
        AND oma.valid_from <= v_log_date
        AND (oma.valid_to IS NULL OR oma.valid_to >= v_log_date);

      IF (v_assigned_shift_codes IS NULL OR array_length(v_assigned_shift_codes, 1) IS NULL)
         AND v_client_machine_type = 'variable'
         AND v_resolved_client_id IS NOT NULL THEN
        SELECT coa.shift_code INTO v_coa_shift_code
        FROM public.client_operator_assignments coa
        WHERE coa.operator_id = p_operator_id
          AND coa.client_id = v_resolved_client_id
          AND (
            (coa.valid_from <= v_log_date AND (coa.valid_to IS NULL OR coa.valid_to >= v_log_date) AND (coa.is_active = true OR v_log_date < v_today_ist))
            OR (coa.is_active = true AND coa.valid_from <= v_today_ist AND (coa.valid_to IS NULL OR coa.valid_to >= v_today_ist))
          )
          AND NULLIF(TRIM(coa.shift_code), '') IS NOT NULL
        ORDER BY coa.valid_from DESC
        LIMIT 1;

        IF v_coa_shift_code IS NOT NULL THEN
          v_assigned_shift_codes := ARRAY[TRIM(v_coa_shift_code)];
        ELSE
          SELECT ARRAY_AGG(DISTINCT oma2.shift_code) FILTER (WHERE oma2.shift_code IS NOT NULL)
          INTO v_assigned_shift_codes
          FROM public.operator_machine_assignments oma2
          JOIN public.machines m2 ON m2.id = oma2.machine_id
          WHERE oma2.operator_id = p_operator_id
            AND m2.client_id = v_resolved_client_id
            AND (
              (oma2.valid_from <= v_log_date AND (oma2.valid_to IS NULL OR oma2.valid_to >= v_log_date) AND (oma2.is_active = true OR v_log_date < v_today_ist))
              OR (oma2.is_active = true AND oma2.valid_from <= v_today_ist AND (oma2.valid_to IS NULL OR oma2.valid_to >= v_today_ist))
            );
        END IF;
      END IF;
    END IF;

    IF v_entry_source = 'operator' AND COALESCE(p_is_standby, false) = false THEN
      IF v_assigned_shift_codes IS NULL OR array_length(v_assigned_shift_codes, 1) IS NULL THEN
        RAISE EXCEPTION 'Not authorized: No fixed shift is assigned to you for this equipment on %.', v_log_date
          USING ERRCODE = '23514', DETAIL = 'FORBIDDEN_FIXED_SHIFT_OVERRIDE';
      END IF;

      IF v_shift_code IS NULL AND array_length(v_assigned_shift_codes, 1) = 1 THEN
        v_shift_code := v_assigned_shift_codes[1];
      END IF;

      v_shift_norm := lower(trim(regexp_replace(COALESCE(v_shift_code, ''), '^shift\s*', '', 'i')));
      IF v_shift_norm = '' OR NOT EXISTS (
        SELECT 1 FROM unnest(v_assigned_shift_codes) sc
        WHERE lower(trim(regexp_replace(sc, '^shift\s*', '', 'i'))) = v_shift_norm
      ) THEN
        RAISE EXCEPTION 'Not authorized: You are assigned to Shift % on this fixed-shift client and cannot change shift (attempted: %).',
          array_to_string(v_assigned_shift_codes, ', '),
          COALESCE(v_shift_code, 'None')
          USING ERRCODE = '23514', DETAIL = 'FORBIDDEN_FIXED_SHIFT_OVERRIDE';
      END IF;
    ELSIF v_shift_code IS NULL THEN
      IF v_assigned_shift_codes IS NOT NULL AND array_length(v_assigned_shift_codes, 1) = 1 THEN
        v_shift_code := v_assigned_shift_codes[1];
      ELSIF v_resolved_client_id IS NOT NULL THEN
        SELECT sc.code INTO v_shift_code
        FROM public.client_shift_codes sc
        WHERE sc.client_id = v_resolved_client_id AND sc.is_active = true
        ORDER BY sc.display_order ASC, sc.code ASC
        LIMIT 1;
      END IF;
      v_shift_code := COALESCE(v_shift_code, 'S1');
    END IF;

    SELECT oma.id INTO v_resolved_assignment_id
    FROM public.operator_machine_assignments oma
    WHERE oma.machine_id  = p_machine_id
      AND oma.operator_id = p_operator_id
      AND (oma.is_active = true OR v_log_date < v_today_ist)
      AND oma.valid_from <= v_log_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_log_date)
      AND lower(trim(regexp_replace(COALESCE(oma.shift_code, ''), '^shift\s*', '', 'i')))
          = lower(trim(regexp_replace(COALESCE(v_shift_code, ''), '^shift\s*', '', 'i')))
    ORDER BY oma.valid_from DESC
    LIMIT 1;

    IF v_resolved_assignment_id IS NULL THEN
      v_is_assisted_override := true;
    END IF;

    IF COALESCE(p_is_standby, false) = false THEN
      v_shift_name := COALESCE(p_shift, 'Shift ' || v_shift_code);
    ELSE
      v_shift_code := NULL;
      v_shift_name := NULL;
    END IF;
  END IF;

  IF p_is_standby = true THEN
    v_end_date := v_log_date;
    v_start_time := '00:00:00'::TIME;
    v_end_time := '00:00:00'::TIME;
    v_start_datetime := ((v_log_date::text || ' 00:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata');
    v_end_datetime := v_start_datetime;
    v_normal_hours := 0;
    v_ot_hours := 0;
    v_ot_basis := 'daily';
  ELSE
    v_end_date   := COALESCE(p_end_date, v_log_date);
    v_start_time := NULLIF(TRIM(p_start_time), '')::TIME;
    v_end_time   := NULLIF(TRIM(p_end_time), '')::TIME;
    v_breakdown_start_time := NULLIF(TRIM(p_breakdown_start_time), '')::TIME;
    v_breakdown_end_time   := NULLIF(TRIM(p_breakdown_end_time), '')::TIME;
    v_start_datetime := p_start_datetime;
    v_end_datetime   := p_end_datetime;

    IF v_client_shift_type = 'fixed' AND v_resolved_client_id IS NOT NULL AND v_shift_code IS NOT NULL THEN
      SELECT sc.start_time, sc.end_time
      INTO v_shift_start_cfg, v_shift_end_cfg
      FROM public.client_shift_codes sc
      WHERE sc.client_id = v_resolved_client_id
        AND sc.is_active = true
        AND lower(trim(regexp_replace(sc.code, '^shift\s*', '', 'i')))
            = lower(trim(regexp_replace(v_shift_code, '^shift\s*', '', 'i')))
      LIMIT 1;

      IF FOUND AND v_entry_source = 'operator' THEN
        v_start_time := v_shift_start_cfg;
        v_end_time   := v_shift_end_cfg;
        v_start_datetime := NULL;
        v_end_datetime   := NULL;
        v_end_date := v_log_date;
      END IF;
    END IF;

    IF v_start_time IS NULL THEN
      v_start_time := CASE UPPER(COALESCE(v_shift_code, ''))
        WHEN 'A'  THEN '06:00:00'::TIME
        WHEN 'B'  THEN '14:00:00'::TIME
        WHEN 'C'  THEN '22:00:00'::TIME
        WHEN 'S1' THEN '08:00:00'::TIME
        WHEN 'S2' THEN '16:00:00'::TIME
        WHEN 'S3' THEN '00:00:00'::TIME
        ELSE           '08:00:00'::TIME
      END;
    END IF;

    IF v_end_time IS NULL THEN
      v_end_time := CASE UPPER(COALESCE(v_shift_code, ''))
        WHEN 'A'  THEN '14:00:00'::TIME
        WHEN 'B'  THEN '22:00:00'::TIME
        WHEN 'C'  THEN '06:00:00'::TIME
        WHEN 'S1' THEN '16:00:00'::TIME
        WHEN 'S2' THEN '00:00:00'::TIME
        WHEN 'S3' THEN '08:00:00'::TIME
        ELSE           '16:00:00'::TIME
      END;
    END IF;

    IF v_start_datetime IS NULL THEN
      v_start_datetime := ((v_log_date::text || ' ' || v_start_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata');
    END IF;

    IF v_end_datetime IS NULL THEN
      IF v_end_time <= v_start_time AND v_end_date = v_log_date THEN
        v_end_date := (v_log_date + INTERVAL '1 day')::date;
      END IF;
      v_end_datetime := ((v_end_date::text || ' ' || v_end_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata');
    END IF;

    IF v_client_shift_type = 'variable' THEN
      v_ot_basis := 'daily';
      v_duration_hours := ROUND(EXTRACT(EPOCH FROM (v_end_datetime - v_start_datetime)) / 3600.0, 2);
      v_ot_hours := ROUND(GREATEST(0, COALESCE(p_overtime_hours, 0)), 2);
      v_normal_hours := GREATEST(0, ROUND(v_duration_hours - v_ot_hours, 2));
    ELSE
      v_ot_basis := 'stored';
      v_normal_hours := COALESCE(p_normal_working_hours, 8);
      v_ot_hours := COALESCE(p_overtime_hours, 0);
    END IF;
  END IF;

  -- Check fixed-shift slot idempotency/duplicate BEFORE continuity so identical retries
  -- still return already_logged=true cleanly.
  IF v_client_shift_type = 'fixed' AND COALESCE(p_is_standby, false) = false THEN
    SELECT id, start_meter, end_meter, operator_id, normal_working_hours, breakdown_minutes, maintenance_minutes
    INTO v_existing_machine_log
    FROM public.machine_hour_logs
    WHERE machine_id = p_machine_id
      AND log_date = v_log_date
      AND lower(trim(regexp_replace(COALESCE(shift_code, ''), '^shift\s*', '', 'i')))
          = lower(trim(regexp_replace(COALESCE(v_shift_code, ''), '^shift\s*', '', 'i')))
      AND ot_basis = 'stored'
      AND is_standby = false
      AND COALESCE(is_active_slot, true) = true
      AND (p_replaces_log_id IS NULL OR id <> p_replaces_log_id)
      AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = machine_hour_logs.id)
      AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = machine_hour_logs.id AND r.status = 'rejected')
    LIMIT 1;

    IF v_existing_machine_log.id IS NOT NULL THEN
      IF v_existing_machine_log.operator_id = p_operator_id
         AND v_existing_machine_log.start_meter = v_start_meter
         AND v_existing_machine_log.end_meter = v_end_meter THEN
        RETURN jsonb_build_object(
          'success',               true,
          'id',                    v_existing_machine_log.id,
          'log_id',                v_existing_machine_log.id,
          'machine_id',            p_machine_id,
          'operator_id',           p_operator_id,
          'site_id',               v_resolved_site_id,
          'log_date',              v_log_date,
          'start_meter',           v_start_meter,
          'end_meter',             v_end_meter,
          'running_hours',         GREATEST(0, v_end_meter - v_start_meter),
          'normal_working_hours',  v_existing_machine_log.normal_working_hours,
          'overtime_hours',        COALESCE(p_overtime_hours, 0),
          'breakdown_minutes',     v_existing_machine_log.breakdown_minutes,
          'maintenance_minutes',   v_existing_machine_log.maintenance_minutes,
          'shift_code',            v_shift_code,
          'entry_source',          v_entry_source,
          'is_assisted_override',  v_is_assisted_override,
          'already_logged',        true
        );
      ELSE
        RAISE EXCEPTION 'A log for Shift % on date % has already been recorded for this equipment (Start: %, End: %). Duplicate entries are not permitted.',
          v_shift_code, v_log_date, v_existing_machine_log.start_meter, v_existing_machine_log.end_meter
          USING ERRCODE = '23514', DETAIL = 'DUPLICATE_MACHINE_SHIFT_LOG';
      END IF;
    END IF;

    IF p_operator_id IS NOT NULL AND v_shift_code IS NOT NULL THEN
      SELECT l.id, m.machine_id AS other_code
      INTO v_existing_op_log
      FROM public.machine_hour_logs l
      JOIN public.machines m ON m.id = l.machine_id
      WHERE l.operator_id = p_operator_id
        AND l.log_date = v_log_date
        AND l.machine_id <> p_machine_id
        AND lower(trim(regexp_replace(COALESCE(l.shift_code, ''), '^shift\s*', '', 'i')))
            = lower(trim(regexp_replace(v_shift_code, '^shift\s*', '', 'i')))
        AND l.ot_basis = 'stored'
        AND l.is_standby = false
        AND COALESCE(l.is_active_slot, true) = true
        AND (p_replaces_log_id IS NULL OR l.id <> p_replaces_log_id)
        AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
        AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = l.id AND r.status = 'rejected')
      LIMIT 1;

      IF v_existing_op_log.id IS NOT NULL THEN
        RAISE EXCEPTION 'Operator has already submitted a log for Shift % on machine % on %. An operator cannot operate two machines during the same shift.',
          v_shift_code, COALESCE(v_existing_op_log.other_code, 'another machine'), v_log_date
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;

  -- Chronological HMR Continuity & Bounds Hardening (Under Advisory Lock)
  v_bounds := public._resolve_machine_hmr_bounds(
    p_machine_id,
    v_log_date,
    v_start_datetime,
    p_replaces_log_id,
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

    IF v_entry_source = 'operator' AND ABS(v_start_meter - v_prev_end_meter) > 0.05 THEN
      RAISE EXCEPTION 'Opening HMR (%) must match previous % closing HMR (% on %). Contact a supervisor or admin if a meter adjustment is needed.',
        v_start_meter,
        v_prev_label,
        v_prev_end_meter,
        v_bounds->'prev_log'->>'log_date'
        USING ERRCODE = '23514', DETAIL = 'HMR_CONTINUITY_MISMATCH';
    ELSIF v_entry_source <> 'operator' AND (v_start_meter - v_prev_end_meter) > 0.05 THEN
      IF v_clean_remarks IS NULL THEN
        RAISE EXCEPTION 'Opening HMR (%) is +% hrs above previous % closing HMR (% on %). Enter a remark explaining the meter jump.',
          v_start_meter,
          ROUND(v_start_meter - v_prev_end_meter, 2),
          v_prev_label,
          v_prev_end_meter,
          v_bounds->'prev_log'->>'log_date'
          USING ERRCODE = '23514', DETAIL = 'HMR_GAP_REMARKS_REQUIRED';
      END IF;
      v_extra_review_flags := array_append(v_extra_review_flags, 'hmr_continuity_gap');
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
      RAISE EXCEPTION 'Closing HMR (%) exceeds subsequent % opening HMR (% on %). Correct the reading or edit the later shift first.',
        v_end_meter,
        v_next_label,
        v_next_start_meter,
        v_bounds->'next_log'->>'log_date'
        USING ERRCODE = '23514', DETAIL = 'HMR_NEXT_SHIFT_OVERLAP';
    END IF;

    IF (v_next_start_meter - v_end_meter) > 0.05 THEN
      v_extra_review_flags := array_append(v_extra_review_flags, 'hmr_continuity_gap');
    END IF;
  END IF;

  IF v_resolved_location IS NULL AND v_resolved_site_id IS NOT NULL THEN
    SELECT COALESCE(NULLIF(btrim(site_name), ''), NULLIF(btrim(city), ''))
    INTO v_resolved_location FROM public.client_sites WHERE id = v_resolved_site_id;
  END IF;

  IF v_resolved_location IS NULL AND v_resolved_client_id IS NOT NULL THEN
    SELECT concat_ws(', ', NULLIF(btrim(city), ''), NULLIF(btrim(district), ''), NULLIF(btrim(state), ''))
    INTO v_resolved_location FROM public.clients WHERE id = v_resolved_client_id;
  END IF;

  v_idempotency_key := COALESCE(
    NULLIF(TRIM(p_idempotency_key), ''),
    'ihl_' || replace(gen_random_uuid()::text, '-', '')
  );

  v_breakdown_minutes := 0;
  IF COALESCE(p_is_standby, false) = false AND COALESCE(p_is_breakdown, false) = true THEN
    IF p_breakdown_hours > 0 THEN
      v_breakdown_minutes := ROUND(p_breakdown_hours * 60);
    ELSIF v_breakdown_start_time IS NOT NULL AND v_breakdown_end_time IS NOT NULL THEN
      IF v_breakdown_end_time >= v_breakdown_start_time THEN
        v_breakdown_minutes := ROUND(EXTRACT(EPOCH FROM (v_breakdown_end_time - v_breakdown_start_time)) / 60);
      ELSE
        v_breakdown_minutes := ROUND(EXTRACT(EPOCH FROM ((v_breakdown_end_time + INTERVAL '24 hours') - v_breakdown_start_time)) / 60);
      END IF;
    END IF;

    IF v_breakdown_minutes > 0 AND v_start_datetime IS NOT NULL AND v_end_datetime IS NOT NULL THEN
      v_total_shift_minutes := ROUND(EXTRACT(EPOCH FROM (v_end_datetime - v_start_datetime)) / 60.0)::integer
        + CASE WHEN v_client_shift_type = 'fixed' THEN ROUND(COALESCE(v_ot_hours, 0) * 60)::integer ELSE 0 END;
      IF v_total_shift_minutes > 0 AND v_breakdown_minutes > v_total_shift_minutes THEN
        RAISE EXCEPTION 'Breakdown duration (% hours) cannot exceed total shift duration (% hours).',
          ROUND(v_breakdown_minutes / 60.0, 2),
          ROUND(v_total_shift_minutes / 60.0, 2)
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;

  v_maintenance_minutes := 0;
  IF v_resolved_client_id IS NOT NULL THEN
    SELECT COALESCE(maintenance_allowance_minutes, 0)
    INTO v_maintenance_minutes FROM public.clients WHERE id = v_resolved_client_id;
  END IF;

  IF p_overtime_hours IS NOT NULL AND v_caller_role IN ('super_admin', 'admin', 'manager') THEN
    PERFORM set_config('app.explicit_overtime', 'on', true);
  ELSE
    PERFORM set_config('app.explicit_overtime', 'off', true);
  END IF;

  INSERT INTO public.machine_hour_logs (
    machine_id, operator_id, client_id, site_id,
    assignment_id,
    log_date, end_date, start_datetime, end_datetime,
    start_meter, end_meter, start_time, end_time,
    overtime_hours, normal_working_hours,
    is_breakdown, breakdown_start_time, breakdown_end_time,
    breakdown_duration, breakdown_hours, breakdown_minutes, maintenance_minutes,
    shift, shift_code, machine_condition, location, remarks,
    idempotency_key, entered_by, entry_source,
    is_standby, standby_reason, standby_minutes, ot_basis, replaces_log_id
  ) VALUES (
    p_machine_id, p_operator_id, v_resolved_client_id, v_resolved_site_id,
    v_resolved_assignment_id,
    v_log_date, v_end_date, v_start_datetime, v_end_datetime,
    v_start_meter, v_end_meter, v_start_time, v_end_time,
    v_ot_hours, v_normal_hours,
    CASE WHEN COALESCE(p_is_standby, false) THEN false ELSE COALESCE(p_is_breakdown, false) END,
    CASE WHEN COALESCE(p_is_standby, false) THEN NULL ELSE v_breakdown_start_time END,
    CASE WHEN COALESCE(p_is_standby, false) THEN NULL ELSE v_breakdown_end_time END,
    CASE WHEN COALESCE(p_is_standby, false) THEN NULL ELSE p_breakdown_duration END,
    CASE WHEN COALESCE(p_is_standby, false) THEN 0 ELSE COALESCE(p_breakdown_hours, 0) END,
    COALESCE(v_breakdown_minutes, 0), COALESCE(v_maintenance_minutes, 0),
    v_shift_name, v_shift_code,
    CASE WHEN COALESCE(p_is_standby, false) THEN 'good' ELSE COALESCE(p_machine_condition, 'good') END,
    v_resolved_location, v_clean_remarks,
    v_idempotency_key, v_actor_id, v_entry_source,
    COALESCE(p_is_standby, false),
    CASE WHEN COALESCE(p_is_standby, false) THEN p_standby_reason ELSE NULL END,
    CASE WHEN COALESCE(p_is_standby, false) THEN 0 ELSE COALESCE(p_standby_minutes, 0) END,
    v_ot_basis, p_replaces_log_id
  )
  RETURNING id, overtime_hours, normal_working_hours INTO v_log_id, v_ot_hours, v_normal_hours;

  PERFORM set_config('app.explicit_overtime', 'off', true);

  IF array_length(v_extra_review_flags, 1) > 0 THEN
    PERFORM public._append_machine_log_review_flags(v_log_id, v_extra_review_flags);
  END IF;

  v_latest_machine_hmr := public._sync_machine_latest_hour_meter(p_machine_id, v_end_meter);

  UPDATE public.machines
  SET
    current_operator_id = CASE
      WHEN v_resolved_assignment_id IS NOT NULL THEN p_operator_id
      ELSE current_operator_id
    END,
    health_status       = CASE
      WHEN COALESCE(p_is_standby, false) = true THEN health_status
      WHEN COALESCE(p_is_breakdown, false) = true OR p_machine_condition = 'breakdown' THEN 'breakdown'
      ELSE 'active'
    END,
    updated_at = NOW()
  WHERE id = p_machine_id;

  v_audit_meta := jsonb_build_object(
    'logId',              v_log_id,
    'assignmentId',       v_resolved_assignment_id,
    'startMeter',         v_start_meter,
    'endMeter',           v_end_meter,
    'runningHours',       (v_end_meter - v_start_meter),
    'normalWorkingHours', v_normal_hours,
    'overtimeHours',      v_ot_hours,
    'startTime',          v_start_time,
    'endTime',            v_end_time,
    'shiftCode',          v_shift_code,
    'isStandby',          COALESCE(p_is_standby, false),
    'standbyReason',      p_standby_reason,
    'otBasis',            v_ot_basis,
    'clientShiftType',    v_client_shift_type,
    'clientMachineType',  v_client_machine_type,
    'condition',          CASE WHEN COALESCE(p_is_standby, false) THEN 'good' ELSE COALESCE(p_machine_condition, 'good') END,
    'idempotencyKey',     v_idempotency_key,
    'enteredBy',          v_actor_id,
    'entrySource',        v_entry_source,
    'isAssistedOverride', v_is_assisted_override
  );

  INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, metadata, details, created_at)
  VALUES (
    v_actor_id, 'machine.hour_logged', 'machine', p_machine_id::text,
    v_audit_meta, v_audit_meta, NOW()
  );

  RETURN jsonb_build_object(
    'success',              true,
    'id',                   v_log_id,
    'log_id',               v_log_id,
    'assignment_id',        v_resolved_assignment_id,
    'machine_id',           p_machine_id,
    'operator_id',          p_operator_id,
    'site_id',              v_resolved_site_id,
    'log_date',             v_log_date,
    'start_meter',          v_start_meter,
    'end_meter',            v_end_meter,
    'machine_hour_meter',   v_latest_machine_hmr,
    'running_hours',        (v_end_meter - v_start_meter),
    'normal_working_hours', v_normal_hours,
    'overtime_hours',       v_ot_hours,
    'is_standby',           COALESCE(p_is_standby, false),
    'standby_reason',       p_standby_reason,
    'ot_basis',             v_ot_basis,
    'client_shift_type',    v_client_shift_type,
    'client_machine_type',  v_client_machine_type,
    'breakdown_minutes',    v_breakdown_minutes,
    'maintenance_minutes',  v_maintenance_minutes,
    'shift_code',           v_shift_code,
    'entry_source',         v_entry_source,
    'is_assisted_override', v_is_assisted_override
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 9. Harden `admin_edit_shift_hour_log`
-- ---------------------------------------------------------------------------
