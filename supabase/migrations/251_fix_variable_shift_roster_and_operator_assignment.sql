-- ==============================================================================
-- Migration 251: Fix Variable-Shift Operator Assignment & Roster Saving
-- ==============================================================================
-- 1. Updates save_machine_roster_on_date_atomic():
--    - Inspects client shift_type ('variable' vs 'fixed') from public.clients.
--    - Gracefully sanitizes shiftStartTime / shiftEndTime for variable clients
--      (preventing invalid input syntax for type time: "Flexible" or "Variable").
--    - Bypasses nominal time-interval overlap checks (public.do_shifts_overlap)
--      for variable clients since operational hours vary daily and are recorded
--      dynamically upon shift completion.
--    - Preserves max 3 shifts (24h) fleet-wide operator capacity.
-- 2. Updates assign_operator_machine_on_date_atomic():
--    - Gracefully sanitizes placeholder time strings ('Flexible' / 'Variable').
--    - Unifies error code for out-of-window dates to 'DATE_OUT_OF_WINDOW'.
--    - Bypasses nominal time-overlap check for variable clients.
-- 3. Updates submit_operator_hour_log_atomic():
--    - For variable clients, skips strict shift code equality check against
--      assigned shift codes, allowing operators to log actual hours without
--      rigid slot mismatches.
--    - Auto-populates shift_code to assigned code or 'S1' when omitted.
-- 4. Reloads PostgREST schema cache via NOTIFY pgrst.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Upgrade save_machine_roster_on_date_atomic
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.save_machine_roster_on_date_atomic(
  p_machine_id        UUID,
  p_operators         JSONB    DEFAULT NULL,
  p_supervisor_ids    UUID[]   DEFAULT NULL,
  p_activate_machine  BOOLEAN  DEFAULT FALSE,
  p_caller_id         UUID     DEFAULT NULL,
  p_assignment_date   DATE     DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller_id          UUID;
  v_caller_role        TEXT;
  v_machine            RECORD;
  v_client_shift_type  TEXT := 'fixed';
  v_today_ist          DATE;
  v_target_date        DATE;
  v_target_valid_to    DATE;
  v_op_elem            JSONB;
  v_op_id              UUID;
  v_shift_code         TEXT;
  v_shift_code_norm    TEXT;
  v_raw_start          TEXT;
  v_raw_end            TEXT;
  v_shift_start        TIME;
  v_shift_end          TIME;
  v_notes              TEXT;
  v_csc_record         RECORD;
  v_user_record        RECORD;
  v_has_log_target     BOOLEAN;
  v_close_date         DATE;
  v_keep_range_active  BOOLEAN;
  v_new_assignment_id  UUID;
  v_ended_today_id     UUID;
  v_unique_op_ids      UUID[] := '{}';
  v_final_sups         UUID[];
  v_supervisors_json   JSONB  := '[]'::jsonb;
  v_operators_json     JSONB  := '[]'::jsonb;
  v_op_count_here      INT;
  v_op_count_other     INT;
  v_other_assignment   RECORD;
  v_existing_ass       RECORD;
  v_curr               RECORD;
  v_seen_shifts        TEXT[] := '{}';
  v_normalized_ops     JSONB  := '[]'::jsonb;
  v_idx                INT;
  v_jdx                INT;
  v_op1                JSONB;
  v_op2                JSONB;
BEGIN
  -- 1. Advisory concurrency lock on the machine
  PERFORM pg_advisory_xact_lock(hashtext('oma_mach_' || p_machine_id::text));

  -- 2. Resolve caller & role
  IF auth.uid() IS NOT NULL THEN
    v_caller_id := auth.uid();
  ELSIF (auth.role() = 'service_role' OR current_setting('request.jwt.claim.role', true) = 'service_role') THEN
    v_caller_id := p_caller_id;
  ELSE
    v_caller_id := p_caller_id;
  END IF;

  IF v_caller_id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'UNAUTHENTICATED',
      'error', 'Authentication required to update machine personnel roster.'
    );
  END IF;

  SELECT role INTO v_caller_role FROM public.users WHERE id = v_caller_id;
  IF v_caller_role IS NULL OR v_caller_role NOT IN ('super_admin', 'admin', 'manager', 'supervisor') THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'FORBIDDEN',
      'error', 'Insufficient permissions: Only managers, supervisors, and admins can assign machinery personnel.'
    );
  END IF;

  -- 3. Lock machine record and resolve client shift type
  SELECT id, machine_id, model, serial_number, client_id, current_supervisor_id, supervisor_ids, status, health_status, operator_ids
  INTO v_machine
  FROM public.machines
  WHERE id = p_machine_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'MACHINE_NOT_FOUND',
      'error', 'Target machine not found.'
    );
  END IF;

  IF v_machine.status = 'decommissioned' THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'MACHINE_DECOMMISSIONED',
      'error', 'Cannot assign personnel to decommissioned machinery.'
    );
  END IF;

  IF v_machine.client_id IS NOT NULL THEN
    SELECT COALESCE(shift_type, 'fixed')
    INTO v_client_shift_type
    FROM public.clients
    WHERE id = v_machine.client_id;
  END IF;

  -- Supervisor scope validation
  IF v_caller_role = 'supervisor' THEN
    IF p_supervisor_ids IS NOT NULL THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'FORBIDDEN',
        'error', 'Permission denied: Supervisors cannot reassign machine supervisors.'
      );
    END IF;

    IF v_machine.current_supervisor_id <> v_caller_id
       AND NOT (v_machine.supervisor_ids IS NOT NULL AND v_machine.supervisor_ids @> ARRAY[v_caller_id])
       AND NOT (v_machine.client_id IS NOT NULL AND EXISTS (
         SELECT 1 FROM public.client_supervisors cs
         WHERE cs.client_id = v_machine.client_id AND cs.supervisor_id = v_caller_id
       )) THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'FORBIDDEN',
        'error', 'Permission denied: You do not have supervisory authority over this equipment.'
      );
    END IF;
  END IF;

  v_today_ist := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_target_date := COALESCE(p_assignment_date, v_today_ist);

  -- Canonical assignment window: 7 past days + today + tomorrow (IST) => 9 dates.
  IF v_target_date < (v_today_ist - 7) OR v_target_date > (v_today_ist + 1) THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'DATE_OUT_OF_WINDOW',
      'error', 'Assignment date must be between 7 days ago and tomorrow (IST).'
    );
  END IF;

  -- Today keeps the open-ended carry-forward contract. Any other date is scoped to that single calendar date.
  v_target_valid_to := CASE WHEN v_target_date = v_today_ist THEN NULL ELSE v_target_date END;

  -- 4. Machine status activation if requested
  IF p_activate_machine THEN
    UPDATE public.machines
    SET health_status = 'active',
        status = CASE WHEN client_id IS NOT NULL THEN 'rented' ELSE 'active' END,
        updated_at = NOW()
    WHERE id = p_machine_id;
    v_machine.health_status := 'active';
    v_machine.status := CASE WHEN v_machine.client_id IS NOT NULL THEN 'rented' ELSE 'active' END;
  END IF;

  -- 5. Machine supervisor assignment if provided
  IF p_supervisor_ids IS NOT NULL AND v_caller_role IN ('super_admin', 'admin', 'manager') THEN
    v_final_sups := p_supervisor_ids;
    UPDATE public.machines
    SET supervisor_ids = v_final_sups,
        current_supervisor_id = v_final_sups[1],
        updated_at = NOW()
    WHERE id = p_machine_id;
    v_machine.supervisor_ids := v_final_sups;
    v_machine.current_supervisor_id := v_final_sups[1];
  ELSE
    v_final_sups := v_machine.supervisor_ids;
  END IF;

  -- 6. Validate operators array length (max 3 shifts per machine)
  IF p_operators IS NOT NULL AND jsonb_typeof(p_operators) = 'array' THEN
    IF jsonb_array_length(p_operators) > 3 THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'MAX_CAPACITY_EXCEEDED',
        'error', 'A machine can have at most 3 assigned shifts for 24h fleet coverage.'
      );
    END IF;

    -- Normalize and validate each operator entry
    FOR v_op_elem IN (SELECT * FROM jsonb_array_elements(p_operators))
    LOOP
      v_op_id := COALESCE(
        NULLIF(v_op_elem->>'operatorId', '')::uuid,
        NULLIF(v_op_elem->>'operator_id', '')::uuid,
        NULLIF(v_op_elem->>'id', '')::uuid
      );

      IF v_op_id IS NULL THEN
        CONTINUE;
      END IF;

      -- Verify user is an active operator
      SELECT id, full_name, email, phone, role, status
      INTO v_user_record
      FROM public.users
      WHERE id = v_op_id;

      IF NOT FOUND OR v_user_record.role <> 'operator' OR v_user_record.status <> 'active' THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'INVALID_OPERATOR',
          'error', 'Invalid assignment: Only active users with role "operator" can be assigned to shifts.'
        );
      END IF;

      v_shift_code := TRIM(COALESCE(v_op_elem->>'shiftCode', v_op_elem->>'shift_code', 'S1'));
      v_shift_code_norm := UPPER(TRIM(REGEXP_REPLACE(v_shift_code, '^shift\s*', '', 'i')));
      v_notes := COALESCE(v_op_elem->>'notes', 'Assigned via personnel dialog');

      -- Check duplicate shift codes on this machine
      IF v_shift_code_norm = ANY(v_seen_shifts) THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'DUPLICATE_SHIFT_CODE',
          'error', 'Shift ' || v_shift_code || ' is assigned multiple times. Each operator assignment on this machine must have a distinct shift.'
        );
      END IF;
      v_seen_shifts := array_append(v_seen_shifts, v_shift_code_norm);

      -- Resolve shift timings
      v_shift_start := NULL;
      v_shift_end   := NULL;

      -- For fixed clients, query configured client shift schedule
      IF v_client_shift_type = 'fixed' AND v_machine.client_id IS NOT NULL THEN
        SELECT code, start_time, end_time
        INTO v_csc_record
        FROM public.client_shift_codes
        WHERE client_id = v_machine.client_id
          AND is_active = true
          AND (
            UPPER(TRIM(REGEXP_REPLACE(code, '^shift\s*', '', 'i'))) = v_shift_code_norm
            OR UPPER(TRIM(REGEXP_REPLACE(name, '^shift\s*', '', 'i'))) = v_shift_code_norm
          )
        ORDER BY display_order ASC
        LIMIT 1;

        IF v_csc_record.code IS NOT NULL THEN
          v_shift_code  := v_csc_record.code;
          v_shift_start := v_csc_record.start_time;
          v_shift_end   := v_csc_record.end_time;
        END IF;
      END IF;

      -- Resolve from payload or fallbacks with strict sanitization for "Flexible"/"Variable" strings
      v_raw_start := NULLIF(TRIM(COALESCE(v_op_elem->>'shiftStartTime', v_op_elem->>'shift_start_time')), '');
      v_raw_end   := NULLIF(TRIM(COALESCE(v_op_elem->>'shiftEndTime',   v_op_elem->>'shift_end_time')), '');

      IF v_shift_start IS NULL THEN
        IF v_raw_start IS NOT NULL AND v_raw_start ~ '^\d{1,2}:\d{2}(:\d{2})?$' THEN
          v_shift_start := v_raw_start::time;
        ELSE
          -- Standard nominal slot timings
          IF v_shift_code_norm IN ('S1', 'A') THEN
            v_shift_start := '06:00:00'::time;
          ELSIF v_shift_code_norm IN ('S2', 'B') THEN
            v_shift_start := '14:00:00'::time;
          ELSIF v_shift_code_norm IN ('S3', 'C') THEN
            v_shift_start := '22:00:00'::time;
          ELSE
            v_shift_start := '08:00:00'::time;
          END IF;
        END IF;
      END IF;

      IF v_shift_end IS NULL THEN
        IF v_raw_end IS NOT NULL AND v_raw_end ~ '^\d{1,2}:\d{2}(:\d{2})?$' THEN
          v_shift_end := v_raw_end::time;
        ELSE
          IF v_shift_code_norm IN ('S1', 'A') THEN
            v_shift_end := '14:00:00'::time;
          ELSIF v_shift_code_norm IN ('S2', 'B') THEN
            v_shift_end := '22:00:00'::time;
          ELSIF v_shift_code_norm IN ('S3', 'C') THEN
            v_shift_end := '06:00:00'::time;
          ELSE
            v_shift_end := '16:00:00'::time;
          END IF;
        END IF;
      END IF;

      IF v_shift_start = v_shift_end THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'INVALID_SHIFT_INTERVAL',
          'error', 'Shift start and end times cannot be equal for Shift ' || v_shift_code || '.'
        );
      END IF;

      v_normalized_ops := v_normalized_ops || jsonb_build_object(
        'operatorId', v_op_id,
        'operatorName', v_user_record.full_name,
        'shiftCode', v_shift_code,
        'shiftCodeNorm', v_shift_code_norm,
        'shiftStart', v_shift_start,
        'shiftEnd', v_shift_end,
        'notes', v_notes
      );
    END LOOP;

    -- Validate internal shift overlap on this machine (ONLY for fixed-shift clients)
    IF v_client_shift_type = 'fixed' AND jsonb_array_length(v_normalized_ops) > 1 THEN
      FOR v_idx IN 0 .. (jsonb_array_length(v_normalized_ops) - 2)
      LOOP
        v_op1 := v_normalized_ops->v_idx;
        FOR v_jdx IN (v_idx + 1) .. (jsonb_array_length(v_normalized_ops) - 1)
        LOOP
          v_op2 := v_normalized_ops->v_jdx;
          IF public.do_shifts_overlap(
            (v_op1->>'shiftStart')::time, (v_op1->>'shiftEnd')::time,
            (v_op2->>'shiftStart')::time, (v_op2->>'shiftEnd')::time
          ) THEN
            RETURN jsonb_build_object(
              'success', false,
              'code', 'SHIFT_OVERLAP_CONFLICT',
              'error', 'Shift window overlapping: ' || (v_op1->>'operatorName') || '''s Shift ' || (v_op1->>'shiftCode') || ' (' || to_char((v_op1->>'shiftStart')::time, 'HH12:MI AM') || '–' || to_char((v_op1->>'shiftEnd')::time, 'HH12:MI AM') || ') overlaps with ' || (v_op2->>'operatorName') || '''s Shift ' || (v_op2->>'shiftCode') || ' (' || to_char((v_op2->>'shiftStart')::time, 'HH12:MI AM') || '–' || to_char((v_op2->>'shiftEnd')::time, 'HH12:MI AM') || ').'
            );
          END IF;
        END LOOP;
      END LOOP;
    END IF;

    -- Validate cross-fleet capacity (max 3 shifts per operator) & interval non-overlap ON THE TARGET DATE
    FOR v_op_elem IN (SELECT * FROM jsonb_array_elements(v_normalized_ops))
    LOOP
      v_op_id := (v_op_elem->>'operatorId')::uuid;
      v_shift_start := (v_op_elem->>'shiftStart')::time;
      v_shift_end := (v_op_elem->>'shiftEnd')::time;
      v_shift_code := v_op_elem->>'shiftCode';

      SELECT COUNT(*) INTO v_op_count_here
      FROM jsonb_array_elements(v_normalized_ops) elem
      WHERE (elem->>'operatorId')::uuid = v_op_id;

      SELECT COUNT(*) INTO v_op_count_other
      FROM public.operator_machine_assignments oma
      WHERE oma.operator_id = v_op_id
        AND oma.machine_id <> p_machine_id
        AND (oma.is_active = true OR v_target_date < v_today_ist)
        AND oma.valid_from <= v_target_date
        AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date);

      IF (v_op_count_here + v_op_count_other) > 3 THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'OPERATOR_CAPACITY_EXCEEDED',
          'error', (v_op_elem->>'operatorName') || ' is already assigned to ' || v_op_count_other || ' active shift(s) on other machines on ' || to_char(v_target_date, 'DD Mon YYYY') || '. Maximum 3 shifts (24h) allowed per operator.'
        );
      END IF;

      -- Overlap validation against other equipment is enforced strictly for fixed-shift clients
      IF v_client_shift_type = 'fixed' THEN
        FOR v_other_assignment IN (
          SELECT oma.shift_code, oma.shift_start_time, oma.shift_end_time, m.machine_id AS other_machine_code
          FROM public.operator_machine_assignments oma
          JOIN public.machines m ON m.id = oma.machine_id
          WHERE oma.operator_id = v_op_id
            AND oma.machine_id <> p_machine_id
            AND (oma.is_active = true OR v_target_date < v_today_ist)
            AND oma.valid_from <= v_target_date
            AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date)
        )
        LOOP
          IF public.do_shifts_overlap(
            v_shift_start, v_shift_end,
            v_other_assignment.shift_start_time, v_other_assignment.shift_end_time
          ) THEN
            RETURN jsonb_build_object(
              'success', false,
              'code', 'SHIFT_OVERLAP_CONFLICT',
              'error', format('%s''s Shift %s (%s–%s) collides with an active shift on %s (%s–%s) on %s. Please relieve them from %s for this date before assigning them to this machine.',
                v_op_elem->>'operatorName',
                v_shift_code,
                to_char(v_shift_start, 'HH12:MI AM'),
                to_char(v_shift_end, 'HH12:MI AM'),
                COALESCE(v_other_assignment.other_machine_code, 'another machine'),
                to_char(v_other_assignment.shift_start_time, 'HH12:MI AM'),
                to_char(v_other_assignment.shift_end_time, 'HH12:MI AM'),
                to_char(v_target_date, 'DD Mon YYYY'),
                COALESCE(v_other_assignment.other_machine_code, 'the other unit')
              )
            );
          END IF;
        END LOOP;
      END IF;
    END LOOP;

    -- 7. RECONCILIATION: Relieve assignments that no longer appear for the TARGET DATE
    FOR v_curr IN (
      SELECT id, operator_id, shift_code, shift_start_time, shift_end_time, notes, valid_from, valid_to
      FROM public.operator_machine_assignments
      WHERE machine_id = p_machine_id
        AND (is_active = true OR v_target_date < v_today_ist)
        AND valid_from <= v_target_date
        AND (valid_to IS NULL OR valid_to >= v_target_date)
    )
    LOOP
      IF NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(v_normalized_ops) elem
        WHERE (elem->>'operatorId')::uuid = v_curr.operator_id
          AND UPPER(TRIM(REGEXP_REPLACE(elem->>'shiftCode', '^shift\s*', '', 'i'))) = UPPER(TRIM(REGEXP_REPLACE(v_curr.shift_code, '^shift\s*', '', 'i')))
      ) THEN
        SELECT EXISTS (
          SELECT 1 FROM public.machine_hour_logs
          WHERE assignment_id = v_curr.id AND log_date = v_target_date
        ) INTO v_has_log_target;

        -- Planned future single-day row with no logs: delete cleanly
        IF v_target_date > v_today_ist
           AND v_curr.valid_from >= v_target_date
           AND NOT v_has_log_target THEN
          DELETE FROM public.operator_machine_assignments WHERE id = v_curr.id;

          INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, metadata, details, created_at)
          VALUES (
            v_caller_id,
            'assignment.planned_removed',
            'operator_machine_assignment',
            v_curr.id,
            jsonb_build_object(
              'assignmentId', v_curr.id,
              'operatorId', v_curr.operator_id,
              'machineId', p_machine_id,
              'shiftCode', v_curr.shift_code,
              'assignmentDate', v_target_date,
              'validFrom', v_curr.valid_from,
              'validTo', v_curr.valid_to,
              'endReason', 'removed'
            ),
            jsonb_build_object(
              'assignmentId', v_curr.id,
              'operatorId', v_curr.operator_id,
              'machineId', p_machine_id,
              'shiftCode', v_curr.shift_code,
              'assignmentDate', v_target_date,
              'endReason', 'removed'
            ),
            NOW()
          );
          CONTINUE;
        END IF;

        -- Back-dated single-day row with no log: delete cleanly
        IF v_target_date < v_today_ist
           AND v_curr.valid_from = v_target_date
           AND v_curr.valid_to IS NOT NULL
           AND v_curr.valid_to = v_target_date
           AND NOT v_has_log_target THEN
          DELETE FROM public.operator_machine_assignments WHERE id = v_curr.id;

          INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, metadata, details, created_at)
          VALUES (
            v_caller_id,
            'assignment.backfill_removed',
            'operator_machine_assignment',
            v_curr.id,
            jsonb_build_object(
              'assignmentId', v_curr.id,
              'operatorId', v_curr.operator_id,
              'machineId', p_machine_id,
              'shiftCode', v_curr.shift_code,
              'assignmentDate', v_target_date,
              'validFrom', v_curr.valid_from,
              'validTo', v_curr.valid_to,
              'endReason', 'removed'
            ),
            jsonb_build_object(
              'assignmentId', v_curr.id,
              'operatorId', v_curr.operator_id,
              'machineId', p_machine_id,
              'shiftCode', v_curr.shift_code,
              'assignmentDate', v_target_date,
              'endReason', 'removed'
            ),
            NOW()
          );
          CONTINUE;
        END IF;

        IF v_curr.valid_from < v_target_date AND NOT v_has_log_target THEN
          v_close_date := v_target_date - 1;
        ELSE
          v_close_date := v_target_date;
        END IF;

        v_keep_range_active := (v_target_date <> v_today_ist AND v_close_date >= v_curr.valid_from);

        UPDATE public.operator_machine_assignments
        SET valid_to = v_close_date,
            is_active = CASE WHEN v_keep_range_active THEN true ELSE false END,
            ended_at = CASE WHEN v_keep_range_active THEN NULL ELSE NOW() END,
            ended_by = CASE WHEN v_keep_range_active THEN NULL ELSE v_caller_id END,
            end_reason = CASE WHEN v_keep_range_active THEN end_reason ELSE 'removed' END,
            updated_at = NOW()
        WHERE id = v_curr.id;

        IF (v_curr.valid_to IS NOT NULL AND v_curr.valid_to > v_target_date)
           OR (v_curr.valid_to IS NULL AND v_target_date < v_today_ist) THEN
          INSERT INTO public.operator_machine_assignments (
            machine_id, operator_id,
            shift_start_time, shift_end_time,
            shift_code, is_active,
            assigned_by, assigned_at,
            valid_from, valid_to,
            notes, created_at, updated_at
          )
          VALUES (
            p_machine_id, v_curr.operator_id,
            v_curr.shift_start_time, v_curr.shift_end_time,
            v_curr.shift_code, true,
            v_caller_id, NOW(),
            v_target_date + 1, v_curr.valid_to,
            v_curr.notes, NOW(), NOW()
          );
        END IF;

        INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, metadata, details, created_at)
        VALUES (
          v_caller_id,
          'assignment.range_ended',
          'operator_machine_assignment',
          v_curr.id,
          jsonb_build_object(
            'assignmentId', v_curr.id,
            'operatorId', v_curr.operator_id,
            'machineId', p_machine_id,
            'shiftCode', v_curr.shift_code,
            'assignmentDate', v_target_date,
            'validFrom', v_curr.valid_from,
            'validTo', v_close_date,
            'endReason', 'removed'
          ),
          jsonb_build_object(
            'assignmentId', v_curr.id,
            'operatorId', v_curr.operator_id,
            'machineId', p_machine_id,
            'shiftCode', v_curr.shift_code,
            'assignmentDate', v_target_date,
            'validFrom', v_curr.valid_from,
            'validTo', v_close_date,
            'endReason', 'removed'
          ),
          NOW()
        );
      END IF;
    END LOOP;

    -- 8. RECONCILIATION: Activate, promote or update target assignments
    FOR v_op_elem IN (SELECT * FROM jsonb_array_elements(v_normalized_ops))
    LOOP
      v_op_id := (v_op_elem->>'operatorId')::uuid;
      v_shift_code := v_op_elem->>'shiftCode';
      v_shift_code_norm := v_op_elem->>'shiftCodeNorm';
      v_shift_start := (v_op_elem->>'shiftStart')::time;
      v_shift_end := (v_op_elem->>'shiftEnd')::time;
      v_notes := v_op_elem->>'notes';

      IF NOT (v_op_id = ANY(v_unique_op_ids)) THEN
        v_unique_op_ids := array_append(v_unique_op_ids, v_op_id);
      END IF;

      SELECT id, shift_start_time, shift_end_time, valid_to
      INTO v_existing_ass
      FROM public.operator_machine_assignments
      WHERE machine_id = p_machine_id
        AND operator_id = v_op_id
        AND UPPER(TRIM(REGEXP_REPLACE(shift_code, '^shift\s*', '', 'i'))) = v_shift_code_norm
        AND (is_active = true OR v_target_date < v_today_ist)
        AND valid_from <= v_target_date
        AND (valid_to IS NULL OR valid_to >= v_target_date)
      LIMIT 1;

      IF v_existing_ass.id IS NOT NULL THEN
        IF v_target_date = v_today_ist AND v_existing_ass.valid_to IS NOT NULL THEN
          UPDATE public.operator_machine_assignments
          SET valid_to = NULL,
              shift_start_time = v_shift_start,
              shift_end_time = v_shift_end,
              notes = v_notes,
              updated_at = NOW()
          WHERE id = v_existing_ass.id;
        ELSIF v_existing_ass.shift_start_time <> v_shift_start OR v_existing_ass.shift_end_time <> v_shift_end THEN
          UPDATE public.operator_machine_assignments
          SET shift_start_time = v_shift_start,
              shift_end_time = v_shift_end,
              notes = v_notes,
              updated_at = NOW()
          WHERE id = v_existing_ass.id;
        END IF;
      ELSE
        SELECT id INTO v_ended_today_id
        FROM public.operator_machine_assignments
        WHERE machine_id = p_machine_id
          AND operator_id = v_op_id
          AND UPPER(TRIM(REGEXP_REPLACE(shift_code, '^shift\s*', '', 'i'))) = v_shift_code_norm
          AND is_active = false
          AND valid_from >= v_target_date
          AND valid_from <= v_target_date
        ORDER BY updated_at DESC
        LIMIT 1;

        IF v_ended_today_id IS NOT NULL THEN
          UPDATE public.operator_machine_assignments
          SET is_active = true,
              valid_to = v_target_valid_to,
              ended_at = NULL,
              ended_by = NULL,
              end_reason = NULL,
              shift_start_time = v_shift_start,
              shift_end_time = v_shift_end,
              shift_code = v_shift_code,
              notes = v_notes,
              updated_at = NOW()
          WHERE id = v_ended_today_id;
        ELSE
          INSERT INTO public.operator_machine_assignments (
            machine_id,
            operator_id,
            shift_code,
            shift_start_time,
            shift_end_time,
            is_active,
            assigned_by,
            assigned_at,
            valid_from,
            valid_to,
            notes,
            created_at,
            updated_at
          )
          VALUES (
            p_machine_id,
            v_op_id,
            v_shift_code,
            v_shift_start,
            v_shift_end,
            true,
            v_caller_id,
            NOW(),
            v_target_date,
            v_target_valid_to,
            v_notes,
            NOW(),
            NOW()
          )
          RETURNING id INTO v_new_assignment_id;

          INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, metadata, details, created_at)
          VALUES (
            v_caller_id,
            'assignment.created',
            'operator_machine_assignment',
            v_new_assignment_id,
            jsonb_build_object(
              'assignmentId', v_new_assignment_id,
              'operatorId', v_op_id,
              'machineId', p_machine_id,
              'shiftCode', v_shift_code,
              'assignmentDate', v_target_date,
              'validFrom', v_target_date,
              'validTo', v_target_valid_to
            ),
            jsonb_build_object(
              'assignmentId', v_new_assignment_id,
              'operatorId', v_op_id,
              'machineId', p_machine_id,
              'shiftCode', v_shift_code,
              'assignmentDate', v_target_date,
              'validFrom', v_target_date,
              'validTo', v_target_valid_to
            ),
            NOW()
          );
        END IF;
      END IF;
    END LOOP;

    -- 9. Mirror into the legacy machine array ONLY for today's roster
    IF v_target_date = v_today_ist THEN
      UPDATE public.machines
      SET operator_ids = v_unique_op_ids,
          current_operator_id = v_unique_op_ids[1],
          updated_at = NOW()
      WHERE id = p_machine_id;
    END IF;
  ELSE
    v_unique_op_ids := v_machine.operator_ids;
  END IF;

  -- 10. Assemble and return verified snapshot for TARGET DATE
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', u.id,
      'assignment_id', oma.id,
      'operator_id', oma.operator_id,
      'full_name', u.full_name,
      'employee_id', u.employee_id,
      'phone', u.phone,
      'email', u.email,
      'shift_code', oma.shift_code,
      'shift_name', 'Shift ' || oma.shift_code,
      'shift_start_time', oma.shift_start_time::text,
      'shift_end_time', oma.shift_end_time::text,
      'shift_time', to_char(oma.shift_start_time, 'HH12:MI AM') || ' - ' || to_char(oma.shift_end_time, 'HH12:MI AM'),
      'valid_from', oma.valid_from,
      'valid_to', oma.valid_to,
      'role', 'operator',
      'notes', oma.notes
    )
    ORDER BY oma.shift_code
  ), '[]'::jsonb)
  INTO v_operators_json
  FROM public.operator_machine_assignments oma
  JOIN public.users u ON u.id = oma.operator_id
  WHERE oma.machine_id = p_machine_id
    AND (oma.is_active = true OR v_target_date < v_today_ist)
    AND oma.valid_from <= v_target_date
    AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date);

  IF v_final_sups IS NOT NULL AND array_length(v_final_sups, 1) > 0 THEN
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'id', u.id,
        'full_name', u.full_name,
        'employee_id', u.employee_id,
        'phone', u.phone,
        'email', u.email,
        'role', u.role
      )
    ), '[]'::jsonb)
    INTO v_supervisors_json
    FROM public.users u
    WHERE u.id = ANY(v_final_sups);
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'machine_id', p_machine_id,
    'assignment_date', v_target_date,
    'health_status', v_machine.health_status,
    'status', v_machine.status,
    'operator_ids', v_unique_op_ids,
    'current_operator_id', v_unique_op_ids[1],
    'operators', v_operators_json,
    'supervisor_ids', v_final_sups,
    'current_supervisor_id', v_final_sups[1],
    'supervisors', v_supervisors_json
  );

EXCEPTION
  WHEN SQLSTATE '23P01' THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'SHIFT_OVERLAP_CONFLICT',
      'error', 'Shift window overlapping error: The selected shift timings overlap with an existing active assignment for this operator on this date.'
    );
  WHEN OTHERS THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', SQLSTATE,
      'error', SQLERRM
    );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.save_machine_roster_on_date_atomic(UUID, JSONB, UUID[], BOOLEAN, UUID, DATE) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 2. Upgrade assign_operator_machine_on_date_atomic
-- ------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.assign_operator_machine_on_date_atomic(uuid, uuid, time without time zone, time without time zone, uuid, time without time zone, time without time zone, text, text, date);
CREATE OR REPLACE FUNCTION public.assign_operator_machine_on_date_atomic(
  p_machine_id uuid,
  p_operator_id uuid,
  p_shift_start time without time zone DEFAULT NULL::time without time zone,
  p_shift_end time without time zone DEFAULT NULL::time without time zone,
  p_assigned_by uuid DEFAULT NULL::uuid,
  p_shift_start_time time without time zone DEFAULT NULL::time without time zone,
  p_shift_end_time time without time zone DEFAULT NULL::time without time zone,
  p_notes text DEFAULT NULL::text,
  p_shift_code text DEFAULT NULL::text,
  p_assignment_date date DEFAULT NULL::date
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor_id           uuid;
  v_caller_role        text;
  v_today_ist          date;
  v_target_date        date;
  v_target_valid_to    date;
  v_shift_start        time;
  v_shift_end          time;
  v_shift_code         text;
  v_client_id          uuid;
  v_client_shift_type  text := 'fixed';
  v_site_id            uuid;
  v_new_id             uuid;
  v_existing_id        uuid;
  v_reactivate_id      uuid;
  v_existing_vf        date;
  v_existing_vt        date;
  v_existing_sc        text;
  v_existing_ia        boolean;
  v_overlap_conflict   record;
  v_shift_conflict     record;
  v_machine            record;
  v_operator           record;
  v_audit_meta         jsonb;
BEGIN
  v_actor_id := COALESCE(p_assigned_by, auth.uid());
  SELECT role INTO v_caller_role FROM public.users WHERE id = v_actor_id;

  IF v_caller_role IS NULL OR v_caller_role NOT IN ('super_admin', 'admin', 'manager', 'supervisor') THEN
    RETURN jsonb_build_object('success', false, 'code', 'UNAUTHORIZED',
      'error', 'Only administrators, managers, and supervisors can assign operators.');
  END IF;

  v_today_ist   := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_target_date := COALESCE(p_assignment_date, v_today_ist);

  -- Canonical assignment window: 7 past days + today + tomorrow
  IF v_target_date < (v_today_ist - 7) OR v_target_date > (v_today_ist + 1) THEN
    RETURN jsonb_build_object('success', false, 'code', 'DATE_OUT_OF_WINDOW',
      'error', 'Assignment date must be between 7 days ago and tomorrow (IST).');
  END IF;

  v_target_valid_to := CASE WHEN v_target_date = v_today_ist THEN NULL ELSE v_target_date END;

  PERFORM pg_advisory_xact_lock(hashtext('oma_lock_' || p_machine_id::text));
  IF p_operator_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('oma_lock_' || p_operator_id::text));
  END IF;

  SELECT m.id, m.machine_id, m.client_id, m.site_id, COALESCE(c.shift_type, 'fixed') AS client_shift_type
  INTO v_machine
  FROM public.machines m
  LEFT JOIN public.clients c ON c.id = m.client_id
  WHERE m.id = p_machine_id;

  IF v_machine.id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'code', 'MACHINE_NOT_FOUND', 'error', 'Machine not found.');
  END IF;

  v_client_id := v_machine.client_id;
  v_client_shift_type := v_machine.client_shift_type;

  SELECT id, full_name, role, status
  INTO v_operator
  FROM public.users
  WHERE id = p_operator_id;

  IF v_operator.id IS NULL OR v_operator.role <> 'operator' OR v_operator.status <> 'active' THEN
    RETURN jsonb_build_object('success', false, 'code', 'INVALID_OPERATOR',
      'error', 'Invalid operator: user must exist, have role "operator", and status "active".');
  END IF;

  IF v_caller_role = 'supervisor' THEN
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
      RETURN jsonb_build_object('success', false, 'code', 'SUPERVISOR_OUT_OF_SCOPE',
        'error', 'Supervisor is not authorized to assign operators to this machine.');
    END IF;
  END IF;

  v_shift_start := COALESCE(p_shift_start_time, p_shift_start);
  v_shift_end   := COALESCE(p_shift_end_time,   p_shift_end);
  v_shift_code  := NULLIF(TRIM(p_shift_code), '');

  IF v_shift_code IS NOT NULL THEN
    v_shift_code := regexp_replace(v_shift_code, '^shift\\s*', '', 'i');
  END IF;

  IF v_shift_code IS NOT NULL AND v_client_id IS NOT NULL AND v_client_shift_type = 'fixed' THEN
    SELECT sc.start_time, sc.end_time
    INTO v_shift_start, v_shift_end
    FROM public.client_shift_codes sc
    WHERE sc.client_id = v_client_id
      AND sc.is_active = true
      AND lower(trim(sc.code)) = lower(trim(v_shift_code))
    LIMIT 1;
  END IF;

  IF v_shift_start IS NULL THEN
    v_shift_start := CASE v_shift_code
      WHEN 'A'  THEN '06:00:00'::time
      WHEN 'B'  THEN '14:00:00'::time
      WHEN 'C'  THEN '22:00:00'::time
      WHEN 'S1' THEN '08:00:00'::time
      WHEN 'S2' THEN '16:00:00'::time
      WHEN 'S3' THEN '00:00:00'::time
      ELSE           '08:00:00'::time
    END;
  END IF;
  IF v_shift_end IS NULL THEN
    v_shift_end := CASE v_shift_code
      WHEN 'A'  THEN '14:00:00'::time
      WHEN 'B'  THEN '22:00:00'::time
      WHEN 'C'  THEN '06:00:00'::time
      WHEN 'S1' THEN '16:00:00'::time
      WHEN 'S2' THEN '00:00:00'::time
      WHEN 'S3' THEN '08:00:00'::time
      ELSE           '16:00:00'::time
    END;
  END IF;

  -- Overlap validation: Enforced strictly for fixed-shift clients
  IF v_client_shift_type = 'fixed' THEN
    SELECT oma.id, oma.machine_id, m.machine_id AS machine_code, oma.shift_code,
           oma.shift_start_time, oma.shift_end_time
    INTO v_overlap_conflict
    FROM public.operator_machine_assignments oma
    JOIN public.machines m ON m.id = oma.machine_id
    WHERE oma.operator_id = p_operator_id
      AND oma.is_active = true
      AND oma.valid_from <= v_target_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date)
      AND public.do_shifts_overlap(oma.shift_start_time, oma.shift_end_time, v_shift_start, v_shift_end)
    LIMIT 1;

    IF v_overlap_conflict.id IS NOT NULL THEN
      RETURN jsonb_build_object('success', false, 'code', 'SHIFT_OVERLAP_CONFLICT',
        'error', format('Operator is already assigned to machine %s (Shift %s, %s - %s) on %s.',
          v_overlap_conflict.machine_code,
          COALESCE(v_overlap_conflict.shift_code, 'assigned'),
          to_char(v_overlap_conflict.shift_start_time, 'HH12:MI AM'),
          to_char(v_overlap_conflict.shift_end_time, 'HH12:MI AM'),
          to_char(v_target_date, 'DD Mon YYYY')));
    END IF;

    SELECT oma.id, oma.operator_id, u.full_name AS operator_name, oma.shift_start_time, oma.shift_end_time
    INTO v_shift_conflict
    FROM public.operator_machine_assignments oma
    JOIN public.users u ON u.id = oma.operator_id
    WHERE oma.machine_id  = p_machine_id
      AND oma.is_active   = true
      AND oma.operator_id <> p_operator_id
      AND oma.valid_from <= v_target_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date)
      AND (
        (v_shift_code IS NOT NULL AND lower(TRIM(oma.shift_code)) = lower(TRIM(v_shift_code)))
        OR public.do_shifts_overlap(oma.shift_start_time, oma.shift_end_time, v_shift_start, v_shift_end)
      )
    LIMIT 1;

    IF v_shift_conflict.id IS NOT NULL THEN
      RETURN jsonb_build_object('success', false, 'code', 'MACHINE_SHIFT_OCCUPIED',
        'error', format('Machine is already operated by %s during this shift window (%s - %s) on %s.',
          v_shift_conflict.operator_name,
          to_char(v_shift_conflict.shift_start_time, 'HH12:MI AM'),
          to_char(v_shift_conflict.shift_end_time, 'HH12:MI AM'),
          to_char(v_target_date, 'DD Mon YYYY')));
    END IF;
  END IF;

  -- Insert or reactivate assignment
  SELECT id INTO v_reactivate_id
  FROM public.operator_machine_assignments
  WHERE machine_id = p_machine_id
    AND operator_id = p_operator_id
    AND is_active = false
    AND valid_from = v_target_date
  ORDER BY updated_at DESC
  LIMIT 1;

  IF v_reactivate_id IS NOT NULL THEN
    UPDATE public.operator_machine_assignments
    SET is_active        = true,
        valid_from       = v_target_date,
        valid_to         = v_target_valid_to,
        shift_start_time = v_shift_start,
        shift_end_time   = v_shift_end,
        shift_code       = COALESCE(v_shift_code, shift_code),
        notes            = COALESCE(p_notes, notes),
        ended_at         = NULL,
        ended_by         = NULL,
        end_reason       = NULL,
        updated_at       = NOW()
    WHERE id = v_reactivate_id
    RETURNING id INTO v_new_id;
  ELSE
    BEGIN
      INSERT INTO public.operator_machine_assignments (
        machine_id, operator_id,
        shift_start_time, shift_end_time,
        shift_code, is_active,
        assigned_by, assigned_at,
        valid_from, valid_to,
        notes, created_at, updated_at
      )
      VALUES (
        p_machine_id, p_operator_id,
        v_shift_start, v_shift_end,
        COALESCE(v_shift_code, 'S1'), true,
        v_actor_id, NOW(),
        v_target_date, v_target_valid_to,
        p_notes, NOW(), NOW()
      )
      RETURNING id INTO v_new_id;
    EXCEPTION
      WHEN exclusion_violation THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'MACHINE_SHIFT_OCCUPIED',
          'error', 'Machine is already operated during this shift window on this date.'
        );
    END;
  END IF;

  v_audit_meta := jsonb_build_object(
    'assignmentId',   v_new_id,
    'machineId',      p_machine_id,
    'machineCode',    v_machine.machine_id,
    'operatorId',     p_operator_id,
    'operatorName',   v_operator.full_name,
    'shiftCode',      v_shift_code,
    'shiftStartTime', v_shift_start,
    'shiftEndTime',   v_shift_end,
    'assignmentDate', v_target_date,
    'validFrom',      v_target_date,
    'validTo',        v_target_valid_to,
    'assignedBy',     v_actor_id,
    'assignedAt',     NOW()
  );

  INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, metadata, details, created_at)
  VALUES (
    v_actor_id,
    'machine.operator_assigned',
    'operator_machine_assignment',
    v_new_id,
    v_audit_meta, v_audit_meta,
    NOW()
  );

  RETURN jsonb_build_object(
    'success',          true,
    'assignment_id',    v_new_id,
    'machine_id',       p_machine_id,
    'operator_id',      p_operator_id,
    'shift_code',       v_shift_code,
    'shift_start_time', v_shift_start,
    'shift_end_time',   v_shift_end,
    'assignment_date',  v_target_date,
    'valid_from',       v_target_date,
    'valid_to',         v_target_valid_to,
    'is_active',        true,
    'assigned_by',      v_actor_id
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.assign_operator_machine_on_date_atomic(uuid, uuid, time, time, uuid, time, time, text, text, date) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 3. Upgrade submit_operator_hour_log_atomic (Relax Shift Code Guard for Variable Clients)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_operator_hour_log_atomic(
  p_machine_id uuid,
  p_operator_id uuid,
  p_client_id uuid DEFAULT NULL::uuid,
  p_shift_code text DEFAULT NULL::text,
  p_log_date date DEFAULT NULL::date,
  p_end_date date DEFAULT NULL::date,
  p_start_datetime timestamp with time zone DEFAULT NULL::timestamp with time zone,
  p_end_datetime timestamp with time zone DEFAULT NULL::timestamp with time zone,
  p_start_meter numeric DEFAULT 0,
  p_end_meter numeric DEFAULT 0,
  p_start_time text DEFAULT NULL::text,
  p_end_time text DEFAULT NULL::text,
  p_shift text DEFAULT NULL::text,
  p_overtime_hours numeric DEFAULT 0,
  p_normal_working_hours numeric DEFAULT 8,
  p_is_breakdown boolean DEFAULT false,
  p_breakdown_start_time text DEFAULT NULL::text,
  p_breakdown_end_time text DEFAULT NULL::text,
  p_breakdown_reason text DEFAULT NULL::text,
  p_standby_reason text DEFAULT NULL::text,
  p_standby_minutes integer DEFAULT 0,
  p_is_standby boolean DEFAULT false,
  p_remarks text DEFAULT NULL::text,
  p_assignment_id uuid DEFAULT NULL::uuid,
  p_entry_source text DEFAULT 'operator'::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_today_ist                DATE;
  v_log_date                 DATE;
  v_end_date                 DATE;
  v_start_time               TIME;
  v_end_time                 TIME;
  v_breakdown_start_time     TIME;
  v_breakdown_end_time       TIME;
  v_start_datetime           TIMESTAMPTZ;
  v_end_datetime             TIMESTAMPTZ;
  v_breakdown_start_datetime TIMESTAMPTZ;
  v_breakdown_end_datetime   TIMESTAMPTZ;
  v_normal_hours             NUMERIC;
  v_ot_hours                 NUMERIC;
  v_ot_basis                 TEXT := 'stored';
  v_duration_hours           NUMERIC;
  v_breakdown_minutes        INTEGER := 0;
  v_resolved_assignment_id   UUID;
  v_assigned_shift_codes     TEXT[];
  v_shift_code               TEXT;
  v_shift_name               TEXT;
  v_is_assisted_override     BOOLEAN := false;
  v_new_log_id               UUID;
  v_caller_id                UUID;
  v_caller_role              TEXT;
  v_entry_source             TEXT;
  v_existing_machine_log     RECORD;
  v_client_id                UUID;
  v_client_shift_type        TEXT := 'fixed';
BEGIN
  -- 1. Advisory concurrency locks
  PERFORM pg_advisory_xact_lock(hashtext('mhl_mach_' || p_machine_id::text));
  IF p_operator_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('mhl_oper_' || p_operator_id::text));
  END IF;

  -- 2. Resolve caller & role
  v_caller_id := auth.uid();
  IF v_caller_id IS NOT NULL THEN
    SELECT role INTO v_caller_role FROM public.users WHERE id = v_caller_id;
  END IF;

  v_entry_source := COALESCE(p_entry_source, CASE
    WHEN v_caller_role IN ('super_admin', 'admin', 'manager') THEN 'manager_assisted'
    WHEN v_caller_role = 'supervisor' THEN 'supervisor_assisted'
    ELSE 'operator'
  END);

  -- 3. Resolve Current IST Date
  v_today_ist := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_log_date := COALESCE(p_log_date, v_today_ist);

  -- 4. Machine and Client Validation
  SELECT m.client_id, COALESCE(c.shift_type, 'fixed')
  INTO v_client_id, v_client_shift_type
  FROM public.machines m
  LEFT JOIN public.clients c ON c.id = m.client_id
  WHERE m.id = p_machine_id;

  v_client_id := COALESCE(p_client_id, v_client_id);
  IF v_client_id IS NOT NULL THEN
    SELECT COALESCE(shift_type, 'fixed') INTO v_client_shift_type
    FROM public.clients WHERE id = v_client_id;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.machines
    WHERE id = p_machine_id
      AND status IN ('maintenance', 'inactive', 'decommissioned')
  ) THEN
    RAISE EXCEPTION 'Cannot record machine log for equipment currently in maintenance or inactive status'
      USING ERRCODE = '23514';
  END IF;

  -- 5. Shift Code Resolution
  v_shift_code := NULLIF(TRIM(COALESCE(p_shift_code, p_shift)), '');
  IF v_shift_code IS NOT NULL THEN
    v_shift_code := regexp_replace(v_shift_code, '^shift\\s*', '', 'i');
  END IF;

  -- 6. Normalization of Dates and Times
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

    IF v_start_time IS NULL THEN
      v_start_time := CASE v_shift_code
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
      v_end_time := CASE v_shift_code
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
      v_normal_hours := v_duration_hours;
      v_ot_hours := 0; -- Computed dynamically at read time via window function
    ELSE
      v_ot_basis := 'stored';
      v_normal_hours := COALESCE(p_normal_working_hours, 8);
      v_ot_hours := COALESCE(p_overtime_hours, 0);
    END IF;
  END IF;

  -- 7. Operator 7-Day Retrospective Window Guard [today - 6, today]
  IF v_entry_source = 'operator' THEN
    IF v_log_date < (v_today_ist - 6) OR v_log_date > v_today_ist THEN
      RAISE EXCEPTION 'Operators can only record logs within the allowed 7-day retrospective window IST (date %, allowed: % to %)',
        v_log_date, (v_today_ist - 6), v_today_ist
        USING ERRCODE = '23514';
    END IF;
  END IF;

  -- 8. Authoritative Assignment ID Resolution
  IF v_shift_code IS NOT NULL THEN
    SELECT oma.id INTO v_resolved_assignment_id
    FROM public.operator_machine_assignments oma
    WHERE oma.machine_id  = p_machine_id
      AND oma.operator_id = p_operator_id
      AND oma.is_active = true
      AND oma.valid_from <= v_log_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_log_date)
      AND lower(trim(regexp_replace(oma.shift_code, '^shift\\s*', '', 'i'))) = lower(trim(v_shift_code))
    ORDER BY oma.valid_from DESC
    LIMIT 1;
  END IF;

  IF v_resolved_assignment_id IS NULL AND p_assignment_id IS NOT NULL THEN
    SELECT oma.id INTO v_resolved_assignment_id
    FROM public.operator_machine_assignments oma
    WHERE oma.id = p_assignment_id
      AND oma.machine_id  = p_machine_id
      AND oma.operator_id = p_operator_id
      AND oma.valid_from <= v_log_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_log_date);
  END IF;

  IF v_resolved_assignment_id IS NULL THEN
    SELECT oma.id INTO v_resolved_assignment_id
    FROM public.operator_machine_assignments oma
    WHERE oma.machine_id  = p_machine_id
      AND oma.operator_id = p_operator_id
      AND oma.is_active = true
      AND oma.valid_from <= v_log_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_log_date)
    ORDER BY oma.valid_from DESC
    LIMIT 1;
  END IF;

  -- 9. Assigned Shift Code Enforcement (Strict on Fixed Clients ONLY)
  IF p_operator_id IS NOT NULL AND p_machine_id IS NOT NULL THEN
    SELECT ARRAY_AGG(DISTINCT shift_code)
    INTO v_assigned_shift_codes
    FROM public.operator_machine_assignments
    WHERE machine_id  = p_machine_id
      AND operator_id = p_operator_id
      AND is_active = true
      AND valid_from <= v_log_date
      AND (valid_to IS NULL OR valid_to >= v_log_date)
      AND shift_code IS NOT NULL;

    IF v_client_shift_type = 'fixed' THEN
      IF v_assigned_shift_codes IS NOT NULL AND array_length(v_assigned_shift_codes, 1) > 0 THEN
        IF v_shift_code IS NOT NULL THEN
          IF NOT EXISTS (
            SELECT 1 FROM unnest(v_assigned_shift_codes) c
            WHERE lower(trim(regexp_replace(c, '^shift\\s*', '', 'i'))) = lower(trim(v_shift_code))
          ) THEN
            IF v_entry_source = 'operator' THEN
              RAISE EXCEPTION 'Operator is assigned to Shift % on this equipment, but attempted to log for Shift %. Please select your assigned shift slot.',
                array_to_string(v_assigned_shift_codes, ', '), v_shift_code
                USING ERRCODE = '23514';
            ELSE
              v_is_assisted_override := true;
            END IF;
          END IF;
        ELSE
          IF array_length(v_assigned_shift_codes, 1) = 1 THEN
            v_shift_code := v_assigned_shift_codes[1];
          ELSE
            RAISE EXCEPTION 'Operator is assigned to shifts % on this equipment. Please select which assigned shift is being logged.',
              array_to_string(v_assigned_shift_codes, ', ')
              USING ERRCODE = '23514';
          END IF;
        END IF;
      END IF;
    ELSE
      -- Variable Client: Default to assigned shift code or 'S1' without rigid mismatch exceptions
      IF v_shift_code IS NULL THEN
        IF v_assigned_shift_codes IS NOT NULL AND array_length(v_assigned_shift_codes, 1) > 0 THEN
          v_shift_code := v_assigned_shift_codes[1];
        ELSE
          v_shift_code := 'S1';
        END IF;
      END IF;
    END IF;
  END IF;

  v_shift_code := COALESCE(v_shift_code, 'S1');
  v_shift_name := COALESCE(p_shift, CASE WHEN v_client_shift_type = 'variable' THEN 'Variable Shift' ELSE 'Shift ' || v_shift_code END);

  -- 10. Duplicate Machine Shift Guard (Enforced on Fixed Clients Only)
  IF v_client_shift_type = 'fixed' AND p_is_standby = false THEN
    IF v_resolved_assignment_id IS NOT NULL THEN
      SELECT id, start_meter, end_meter, operator_id, normal_working_hours, breakdown_minutes, maintenance_minutes
      INTO v_existing_machine_log
      FROM public.machine_hour_logs
      WHERE assignment_id = v_resolved_assignment_id
        AND log_date = v_log_date
        AND ot_basis = 'stored'
        AND is_standby = false
      LIMIT 1;

      IF v_existing_machine_log.id IS NOT NULL THEN
        RAISE EXCEPTION 'This shift has already been recorded on this machine for this date. Duplicate entry prevented.'
          USING ERRCODE = '23505';
      END IF;
    END IF;

    SELECT id, start_meter, end_meter, operator_id, normal_working_hours, breakdown_minutes, maintenance_minutes
    INTO v_existing_machine_log
    FROM public.machine_hour_logs
    WHERE machine_id = p_machine_id
      AND log_date = v_log_date
      AND lower(trim(shift_code)) = lower(trim(v_shift_code))
      AND ot_basis = 'stored'
      AND is_standby = false
    LIMIT 1;

    IF v_existing_machine_log.id IS NOT NULL THEN
      RAISE EXCEPTION 'Shift % has already been recorded on machine % for date %. Duplicate entry prevented.',
        v_shift_code, p_machine_id, v_log_date
        USING ERRCODE = '23505';
    END IF;
  END IF;

  -- 11. Calculate Breakdown Minutes
  IF p_is_breakdown AND v_breakdown_start_time IS NOT NULL AND v_breakdown_end_time IS NOT NULL THEN
    v_breakdown_start_datetime := ((v_log_date::text || ' ' || v_breakdown_start_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata');
    IF v_breakdown_end_time <= v_breakdown_start_time THEN
      v_breakdown_end_datetime := (((v_log_date + INTERVAL '1 day')::date::text || ' ' || v_breakdown_end_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata');
    ELSE
      v_breakdown_end_datetime := ((v_log_date::text || ' ' || v_breakdown_end_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata');
    END IF;
    v_breakdown_minutes := GREATEST(0, ROUND(EXTRACT(EPOCH FROM (v_breakdown_end_datetime - v_breakdown_start_datetime)) / 60.0)::INTEGER);
  ELSE
    v_breakdown_minutes := 0;
  END IF;

  -- 12. Insert Machine Hour Log
  INSERT INTO public.machine_hour_logs (
    machine_id,
    operator_id,
    client_id,
    assignment_id,
    shift_code,
    shift,
    log_date,
    end_date,
    start_time,
    end_time,
    start_datetime,
    end_datetime,
    start_meter,
    end_meter,
    running_hours,
    normal_working_hours,
    overtime_hours,
    ot_basis,
    is_breakdown,
    breakdown_start_time,
    breakdown_end_time,
    breakdown_minutes,
    breakdown_reason,
    is_standby,
    standby_reason,
    standby_minutes,
    remarks,
    entry_source,
    is_assisted_entry,
    verified_by_supervisor,
    created_at,
    updated_at
  )
  VALUES (
    p_machine_id,
    p_operator_id,
    v_client_id,
    v_resolved_assignment_id,
    v_shift_code,
    v_shift_name,
    v_log_date,
    v_end_date,
    v_start_time,
    v_end_time,
    v_start_datetime,
    v_end_datetime,
    COALESCE(p_start_meter, 0),
    COALESCE(p_end_meter, 0),
    CASE WHEN p_is_standby THEN 0 ELSE GREATEST(0, ROUND(COALESCE(p_end_meter, 0) - COALESCE(p_start_meter, 0), 2)) END,
    v_normal_hours,
    v_ot_hours,
    v_ot_basis,
    p_is_breakdown,
    v_breakdown_start_time,
    v_breakdown_end_time,
    v_breakdown_minutes,
    p_breakdown_reason,
    COALESCE(p_is_standby, false),
    p_standby_reason,
    COALESCE(p_standby_minutes, 0),
    p_remarks,
    v_entry_source,
    (v_entry_source IN ('supervisor_assisted', 'manager_assisted')),
    (v_entry_source IN ('supervisor_assisted', 'manager_assisted')),
    NOW(),
    NOW()
  )
  RETURNING id INTO v_new_log_id;

  -- 13. Audit Log
  INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, metadata, details, created_at)
  VALUES (
    COALESCE(v_caller_id, p_operator_id),
    'machine_hour_log.created',
    'machine_hour_log',
    v_new_log_id,
    jsonb_build_object(
      'log_id', v_new_log_id,
      'machine_id', p_machine_id,
      'operator_id', p_operator_id,
      'shift_code', v_shift_code,
      'log_date', v_log_date,
      'is_standby', p_is_standby,
      'ot_basis', v_ot_basis,
      'entry_source', v_entry_source
    ),
    jsonb_build_object(
      'start_meter', p_start_meter,
      'end_meter', p_end_meter,
      'start_time', v_start_time,
      'end_time', v_end_time
    ),
    NOW()
  );

  RETURN jsonb_build_object(
    'success', true,
    'id', v_new_log_id,
    'log_id', v_new_log_id,
    'machine_id', p_machine_id,
    'operator_id', p_operator_id,
    'log_date', v_log_date,
    'shift_code', v_shift_code,
    'is_standby', p_is_standby,
    'ot_basis', v_ot_basis,
    'running_hours', CASE WHEN p_is_standby THEN 0 ELSE GREATEST(0, ROUND(COALESCE(p_end_meter, 0) - COALESCE(p_start_meter, 0), 2)) END
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.submit_operator_hour_log_atomic(uuid, uuid, uuid, text, date, date, timestamp with time zone, timestamp with time zone, numeric, numeric, text, text, text, numeric, numeric, boolean, text, text, text, text, integer, boolean, text, uuid, text) TO authenticated, service_role;

-- Reload schema cache
NOTIFY pgrst, 'reload schema';
