-- =============================================================================
-- Migration 314: Persist Explicit Overtime Hours on Variable-Shift Enter & Edit
-- Preserves explicit manual Overtime Hours submitted by Super Admin, Admin, or
-- Manager on variable-shift logs in submit_operator_hour_log_atomic and
-- admin_edit_shift_hour_log, and honors them in machine_hour_log_effective
-- while keeping automatic cumulative daily OT when stored_overtime_hours = 0.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.auto_calculate_machine_hour_log_overtime()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_duration_hours NUMERIC;
BEGIN
  IF TG_OP = 'UPDATE' AND current_setting('app.admin_shift_edit', true) = 'on' THEN
    RETURN NEW;
  END IF;

  IF (NEW.start_datetime IS NULL OR NEW.end_datetime IS NULL) AND NEW.start_time IS NOT NULL AND NEW.end_time IS NOT NULL THEN
    NEW.start_datetime := COALESCE(NEW.start_datetime, (COALESCE(NEW.log_date, CURRENT_DATE)::text || ' ' || NEW.start_time::text)::timestamptz);
    IF NEW.end_time < NEW.start_time THEN
      NEW.end_datetime := COALESCE(NEW.end_datetime, ((COALESCE(NEW.log_date, CURRENT_DATE) + interval '1 day')::date::text || ' ' || NEW.end_time::text)::timestamptz);
    ELSE
      NEW.end_datetime := COALESCE(NEW.end_datetime, (COALESCE(NEW.log_date, CURRENT_DATE)::text || ' ' || NEW.end_time::text)::timestamptz);
    END IF;
  END IF;

  IF NEW.start_datetime IS NOT NULL AND NEW.end_datetime IS NOT NULL THEN
    v_duration_hours := ROUND(EXTRACT(EPOCH FROM (NEW.end_datetime - NEW.start_datetime)) / 3600.0, 2);

    IF NOT (TG_OP = 'INSERT' AND current_setting('app.explicit_overtime', true) = 'on') THEN
      IF NEW.overtime_hours IS NULL OR NEW.overtime_hours = 0 THEN
        IF v_duration_hours > 8.0 THEN
          NEW.overtime_hours := ROUND(v_duration_hours - 8.0, 2);
        ELSE
          NEW.overtime_hours := 0.0;
        END IF;
      END IF;
    ELSE
      NEW.overtime_hours := ROUND(GREATEST(0.0, COALESCE(NEW.overtime_hours, 0.0)), 2);
    END IF;

    IF NEW.ot_basis = 'daily' AND COALESCE(NEW.is_standby, false) = false THEN
      IF v_duration_hours > 0 THEN
        NEW.normal_working_hours := GREATEST(0.0, ROUND((v_duration_hours - COALESCE(NEW.overtime_hours, 0.0)), 2));
      ELSE
        NEW.normal_working_hours := 0.0;
      END IF;
    ELSIF v_duration_hours >= 7.95 THEN
      NEW.normal_working_hours := 8.0;
    ELSIF v_duration_hours > 0 THEN
      NEW.normal_working_hours := GREATEST(0.0, ROUND((v_duration_hours - COALESCE(NEW.overtime_hours, 0.0)), 2));
    ELSE
      NEW.normal_working_hours := COALESCE(NULLIF(NEW.normal_working_hours, 0), 8.0);
    END IF;
  ELSE
    NEW.normal_working_hours := COALESCE(NULLIF(NEW.normal_working_hours, 0), 8.0);
  END IF;

  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.submit_operator_hour_log_atomic(p_machine_id uuid, p_operator_id uuid, p_client_id uuid DEFAULT NULL::uuid, p_shift_code text DEFAULT NULL::text, p_log_date date DEFAULT NULL::date, p_end_date date DEFAULT NULL::date, p_start_datetime timestamp with time zone DEFAULT NULL::timestamp with time zone, p_end_datetime timestamp with time zone DEFAULT NULL::timestamp with time zone, p_start_meter numeric DEFAULT 0, p_end_meter numeric DEFAULT 0, p_start_time text DEFAULT NULL::text, p_end_time text DEFAULT NULL::text, p_overtime_hours numeric DEFAULT NULL::numeric, p_normal_working_hours numeric DEFAULT 8, p_is_breakdown boolean DEFAULT false, p_breakdown_start_time text DEFAULT NULL::text, p_breakdown_end_time text DEFAULT NULL::text, p_breakdown_duration text DEFAULT NULL::text, p_breakdown_hours numeric DEFAULT 0, p_shift text DEFAULT NULL::text, p_machine_condition text DEFAULT 'good'::text, p_location text DEFAULT NULL::text, p_remarks text DEFAULT NULL::text, p_idempotency_key text DEFAULT NULL::text, p_entered_by uuid DEFAULT NULL::uuid, p_assignment_id uuid DEFAULT NULL::uuid, p_is_standby boolean DEFAULT false, p_standby_reason text DEFAULT NULL::text, p_standby_minutes integer DEFAULT 0, p_replaces_log_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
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
  v_start_meter            NUMERIC := COALESCE(p_start_meter, 0);
  v_end_meter              NUMERIC := COALESCE(p_end_meter, 0);
  v_duration_hours         NUMERIC;
  v_total_shift_minutes    INTEGER;
  v_has_direct_machine_ass BOOLEAN := false;
  v_operator_allowed       BOOLEAN := false;
  v_shift_norm             TEXT;
BEGIN
  v_today_ist := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_log_date  := COALESCE(p_log_date, v_today_ist);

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
    IF p_end_meter IS NOT NULL AND p_end_meter <> COALESCE(p_start_meter, 0) THEN
      RAISE EXCEPTION 'Standby log error: End meter (%) must equal start meter (%) on standby days.',
        p_end_meter, p_start_meter
        USING ERRCODE = '23514';
    END IF;
    v_start_meter := COALESCE(p_start_meter, 0);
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

  IF v_client_shift_type = 'fixed' AND p_is_standby = false THEN
    SELECT id, start_meter, end_meter, operator_id, normal_working_hours, breakdown_minutes, maintenance_minutes
    INTO v_existing_machine_log
    FROM public.machine_hour_logs
    WHERE machine_id = p_machine_id
      AND log_date = v_log_date
      AND lower(trim(regexp_replace(COALESCE(shift_code, ''), '^shift\s*', '', 'i')))
          = lower(trim(regexp_replace(COALESCE(v_shift_code, ''), '^shift\s*', '', 'i')))
      AND ot_basis = 'stored'
      AND is_standby = false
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
          USING ERRCODE = '23514';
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
  IF p_is_standby = false AND p_is_breakdown = true THEN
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
    CASE WHEN p_is_standby THEN false ELSE COALESCE(p_is_breakdown, false) END,
    CASE WHEN p_is_standby THEN NULL ELSE v_breakdown_start_time END,
    CASE WHEN p_is_standby THEN NULL ELSE v_breakdown_end_time END,
    CASE WHEN p_is_standby THEN NULL ELSE p_breakdown_duration END,
    CASE WHEN p_is_standby THEN 0 ELSE COALESCE(p_breakdown_hours, 0) END,
    COALESCE(v_breakdown_minutes, 0), COALESCE(v_maintenance_minutes, 0),
    v_shift_name, v_shift_code,
    CASE WHEN p_is_standby THEN 'good' ELSE COALESCE(p_machine_condition, 'good') END,
    v_resolved_location, p_remarks,
    v_idempotency_key, v_actor_id, v_entry_source,
    COALESCE(p_is_standby, false),
    CASE WHEN p_is_standby THEN p_standby_reason ELSE NULL END,
    CASE WHEN p_is_standby THEN 0 ELSE COALESCE(p_standby_minutes, 0) END,
    v_ot_basis, p_replaces_log_id
  )
  RETURNING id, overtime_hours, normal_working_hours INTO v_log_id, v_ot_hours, v_normal_hours;

  PERFORM set_config('app.explicit_overtime', 'off', true);

  UPDATE public.machines
  SET
    hour_meter          = GREATEST(COALESCE(hour_meter, 0), v_end_meter),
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
    'condition',          CASE WHEN p_is_standby THEN 'good' ELSE COALESCE(p_machine_condition, 'good') END,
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
$function$;

CREATE OR REPLACE FUNCTION public.admin_edit_shift_hour_log(p_log_id uuid, p_machine_id uuid DEFAULT NULL::uuid, p_log_date date DEFAULT NULL::date, p_end_date date DEFAULT NULL::date, p_start_datetime timestamp with time zone DEFAULT NULL::timestamp with time zone, p_end_datetime timestamp with time zone DEFAULT NULL::timestamp with time zone, p_start_meter numeric DEFAULT NULL::numeric, p_end_meter numeric DEFAULT NULL::numeric, p_start_time text DEFAULT NULL::text, p_end_time text DEFAULT NULL::text, p_overtime_hours numeric DEFAULT NULL::numeric, p_normal_working_hours numeric DEFAULT NULL::numeric, p_shift_code text DEFAULT NULL::text, p_shift text DEFAULT NULL::text, p_is_breakdown boolean DEFAULT NULL::boolean, p_breakdown_start_time text DEFAULT NULL::text, p_breakdown_end_time text DEFAULT NULL::text, p_breakdown_duration text DEFAULT NULL::text, p_breakdown_hours numeric DEFAULT NULL::numeric, p_machine_condition text DEFAULT NULL::text, p_location text DEFAULT NULL::text, p_remarks text DEFAULT NULL::text, p_actor_id uuid DEFAULT NULL::uuid, p_operator_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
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
  v_latest_old_meter        numeric;
  v_latest_new_meter        numeric;
  v_old_has_breakdown       boolean := false;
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

  -- Acquire machine advisory locks in deterministic UUID order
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

  -- Acquire operator advisory locks in deterministic UUID order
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

  v_start_meter := COALESCE(p_start_meter, v_old_log.start_meter, 0);
  v_end_meter   := COALESCE(p_end_meter, v_old_log.end_meter, v_start_meter);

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
    v_remarks              := NULLIF(BTRIM(COALESCE(p_remarks, '')), '');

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
    v_remarks := NULL;
  END IF;

  -- Machine time-window overlap check (strict non-overlapping shifts per machine)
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

  -- Fixed shift slot conflict check per machine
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

  -- Operator time-window overlap check against target operator across other equipment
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

    -- Operator fixed shift slot conflict check (matches uq_machine_hour_logs_operator_date_shift)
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
    maintenance_minutes    = COALESCE(v_maintenance_minutes, 0),
    machine_condition      = v_machine_condition,
    location               = v_resolved_location,
    remarks                = v_remarks,
    is_standby             = false,
    standby_reason         = NULL,
    standby_minutes        = 0
  WHERE id = p_log_id
  RETURNING * INTO v_new_log;

  IF v_old_log.machine_id IS DISTINCT FROM v_target_machine_id THEN
    IF v_old_log.client_id IS NOT NULL THEN
      PERFORM public.recompute_maintenance(v_old_log.machine_id, v_old_log.client_id, date_trunc('month', v_old_log.log_date)::date);
    END IF;

    SELECT l.end_meter
    INTO v_latest_old_meter
    FROM public.machine_hour_logs l
    WHERE l.machine_id = v_old_log.machine_id
      AND COALESCE(l.is_active_slot, true) = true
      AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
      AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = l.id AND r.status = 'rejected')
    ORDER BY l.log_date DESC, l.end_datetime DESC NULLS LAST, l.created_at DESC, l.id DESC
    LIMIT 1;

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
      hour_meter = CASE
        WHEN v_latest_old_meter IS NOT NULL THEN v_latest_old_meter
        WHEN COALESCE(hour_meter, 0) = v_old_log.end_meter THEN COALESCE(v_old_log.start_meter, hour_meter)
        ELSE hour_meter
      END,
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

  SELECT l.end_meter
  INTO v_latest_new_meter
  FROM public.machine_hour_logs l
  WHERE l.machine_id = v_target_machine_id
    AND COALESCE(l.is_active_slot, true) = true
    AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
    AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = l.id AND r.status = 'rejected')
  ORDER BY l.log_date DESC, l.end_datetime DESC NULLS LAST, l.created_at DESC, l.id DESC
  LIMIT 1;

  UPDATE public.machines
  SET
    hour_meter = COALESCE(v_latest_new_meter, GREATEST(COALESCE(hour_meter, 0), v_end_meter)),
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
$function$;

CREATE OR REPLACE VIEW public.machine_hour_log_effective AS
WITH base_logs AS (
  SELECT
    l.id, l.machine_id, l.operator_id, l.supervisor_id, l.client_id, l.site_id, l.assignment_id,
    l.log_date, l.end_date, l.start_time, l.end_time, l.start_datetime, l.end_datetime,
    l.start_meter, l.end_meter, l.running_hours,
    l.is_breakdown, l.breakdown_start_time, l.breakdown_end_time, l.breakdown_duration,
    l.breakdown_hours, l.breakdown_minutes, l.maintenance_minutes,
    l.shift, l.shift_code, l.machine_condition, l.location, l.remarks,
    l.idempotency_key, l.entered_by, l.entry_source, l.created_at,
    l.normal_working_hours AS stored_normal_working_hours,
    l.overtime_hours AS stored_overtime_hours,
    l.is_standby, l.standby_reason, l.standby_minutes, l.ot_basis, l.replaces_log_id,
    r.status AS review_status, r.flagged_reasons AS review_reasons, r.reviewed_by, r.reviewed_at, r.review_notes,
    round(EXTRACT(epoch FROM l.end_datetime - l.start_datetime) / 60.0)::integer AS duration_minutes,
    dense_rank() OVER (PARTITION BY l.machine_id, l.log_date ORDER BY l.start_datetime) AS shift_order_rank
  FROM public.machine_hour_logs l
  LEFT JOIN public.machine_log_reviews r ON r.log_id = l.id
),
cum_durations AS (
  SELECT
    b.*,
    COALESCE(sum(
      CASE
        WHEN b.is_standby = false AND COALESCE(b.review_status, ''::text) <> 'rejected'::text THEN b.duration_minutes
        ELSE 0
      END
    ) OVER (PARTITION BY b.operator_id, b.log_date ORDER BY b.start_datetime ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0::bigint)::integer AS prior_cum_minutes
  FROM base_logs b
)
SELECT
  id, machine_id, operator_id, supervisor_id, client_id, site_id, assignment_id,
  log_date, end_date, start_time, end_time, start_datetime, end_datetime,
  start_meter, end_meter, running_hours,
  is_breakdown, breakdown_start_time, breakdown_end_time, breakdown_duration,
  breakdown_hours, breakdown_minutes, maintenance_minutes,
  machine_condition, location, remarks, idempotency_key, entered_by, entry_source, created_at,
  is_standby, standby_reason, standby_minutes, ot_basis, replaces_log_id,
  review_status, review_reasons, reviewed_by, reviewed_at, review_notes, shift_code,
  CASE
    WHEN is_standby = true THEN 'Standby'::text
    WHEN ot_basis = 'stored'::text THEN COALESCE(shift, 'Shift '::text || shift_code)
    ELSE 'Shift '::text || shift_order_rank::text
  END AS effective_shift_label,
  CASE
    WHEN is_standby = true THEN 'Standby'::text
    WHEN ot_basis = 'stored'::text THEN COALESCE(shift, 'Shift '::text || shift_code)
    ELSE 'Shift '::text || shift_order_rank::text
  END AS shift,
  CASE
    WHEN is_standby = true THEN 0::numeric
    WHEN ot_basis = 'stored'::text THEN stored_normal_working_hours
    WHEN COALESCE(stored_overtime_hours, 0::numeric) > 0::numeric THEN stored_normal_working_hours
    ELSE round(LEAST(duration_minutes, GREATEST(0, public.operator_daily_standard_minutes(operator_id) - prior_cum_minutes))::numeric / 60.0, 2)
  END AS effective_normal_working_hours,
  CASE
    WHEN is_standby = true THEN 0::numeric
    WHEN ot_basis = 'stored'::text THEN stored_normal_working_hours
    WHEN COALESCE(stored_overtime_hours, 0::numeric) > 0::numeric THEN stored_normal_working_hours
    ELSE round(LEAST(duration_minutes, GREATEST(0, public.operator_daily_standard_minutes(operator_id) - prior_cum_minutes))::numeric / 60.0, 2)
  END AS normal_working_hours,
  CASE
    WHEN is_standby = true THEN 0::numeric
    WHEN ot_basis = 'stored'::text THEN stored_overtime_hours
    WHEN COALESCE(stored_overtime_hours, 0::numeric) > 0::numeric THEN stored_overtime_hours
    ELSE round(GREATEST(0, duration_minutes - LEAST(duration_minutes, GREATEST(0, public.operator_daily_standard_minutes(operator_id) - prior_cum_minutes)))::numeric / 60.0, 2)
  END AS effective_overtime_hours,
  CASE
    WHEN is_standby = true THEN 0::numeric
    WHEN ot_basis = 'stored'::text THEN stored_overtime_hours
    WHEN COALESCE(stored_overtime_hours, 0::numeric) > 0::numeric THEN stored_overtime_hours
    ELSE round(GREATEST(0, duration_minutes - LEAST(duration_minutes, GREATEST(0, public.operator_daily_standard_minutes(operator_id) - prior_cum_minutes)))::numeric / 60.0, 2)
  END AS overtime_hours,
  CASE
    WHEN COALESCE(review_status, ''::text) = 'rejected'::text THEN false
    WHEN (EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = c.id)) THEN false
    ELSE true
  END AS is_payable
FROM cum_durations c;

ALTER VIEW public.machine_hour_log_effective SET (security_invoker = true);
REVOKE ALL ON public.machine_hour_log_effective FROM PUBLIC, anon;
GRANT SELECT ON public.machine_hour_log_effective TO authenticated, service_role;