-- ==============================================================================
-- Sync trg_fn_enforce_operator_client_matrix with submit_operator_hour_log_atomic
--
-- Ensures variable-machine operators whose assignment is currently active today
-- (valid_from <= today_ist) can record retrospective logs within the 7-day
-- window without conflicting with the BEFORE INSERT/UPDATE matrix trigger,
-- and guards NULL operator_ids arrays cleanly with COALESCE(..., false).
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.trg_fn_enforce_operator_client_matrix()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_caller_role text;
  v_today_ist date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_client_id uuid;
  v_machine_status text;
  v_machine_health text;
  v_machine_cur_op uuid;
  v_machine_op_ids uuid[];
  v_shift_type text := 'fixed';
  v_machine_type text := 'fixed';
  v_has_direct_ass boolean := false;
  v_allowed_var boolean := false;
  v_allowed_shifts text[];
  v_coa_shift text;
  v_shift_norm text;
BEGIN
  IF TG_OP = 'UPDATE' AND current_setting('app.admin_shift_edit', true) = 'on' THEN
    RETURN NEW;
  END IF;

  IF v_uid IS NOT NULL THEN
    SELECT u.role INTO v_caller_role FROM public.users u WHERE u.id = v_uid;
    IF v_caller_role = 'operator' AND NEW.entry_source IS DISTINCT FROM 'operator' THEN
      RAISE EXCEPTION 'FORBIDDEN: Operators cannot impersonate assisted entry sources.'
        USING ERRCODE = '42501', DETAIL = 'FORBIDDEN_ACTOR_CLAIM';
    END IF;
    IF v_caller_role IN ('super_admin', 'admin', 'manager', 'supervisor') THEN
      RETURN NEW;
    END IF;
  ELSE
    IF COALESCE(NEW.entry_source, 'operator') <> 'operator' THEN
      RETURN NEW;
    END IF;
  END IF;

  IF COALESCE(NEW.entry_source, 'operator') = 'operator' OR v_caller_role = 'operator' THEN
    SELECT m.client_id, m.status, COALESCE(m.health_status, 'active'), m.current_operator_id, m.operator_ids,
           COALESCE(c.shift_type, 'fixed'), COALESCE(c.machine_type, 'fixed')
    INTO v_client_id, v_machine_status, v_machine_health, v_machine_cur_op, v_machine_op_ids, v_shift_type, v_machine_type
    FROM public.machines m
    LEFT JOIN public.clients c ON c.id = m.client_id
    WHERE m.id = NEW.machine_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Target machine not found' USING ERRCODE = '23503';
    END IF;

    v_has_direct_ass := COALESCE((
      EXISTS (
        SELECT 1 FROM public.operator_machine_assignments oma
        WHERE oma.machine_id = NEW.machine_id
          AND oma.operator_id = NEW.operator_id
          AND (oma.is_active = true OR NEW.log_date < v_today_ist)
          AND oma.valid_from <= NEW.log_date
          AND (oma.valid_to IS NULL OR oma.valid_to >= NEW.log_date)
      )
      OR (
        NOT EXISTS (
          SELECT 1 FROM public.operator_machine_assignments oma_any
          WHERE oma_any.operator_id = NEW.operator_id
            AND (oma_any.is_active = true OR NEW.log_date < v_today_ist)
            AND oma_any.valid_from <= NEW.log_date
            AND (oma_any.valid_to IS NULL OR oma_any.valid_to >= NEW.log_date)
        )
        AND (
          (v_machine_cur_op IS NOT NULL AND v_machine_cur_op = NEW.operator_id)
          OR (v_machine_op_ids IS NOT NULL AND NEW.operator_id = ANY(v_machine_op_ids))
        )
      )
    ), false);

    IF v_machine_type = 'fixed' OR v_client_id IS NULL THEN
      IF NOT COALESCE(v_has_direct_ass, false) THEN
        RAISE EXCEPTION 'Not authorized: Fixed-machine clients only allow shift logs for your supervisor-assigned equipment.'
          USING ERRCODE = '42501', DETAIL = 'FORBIDDEN_FIXED_MACHINE_SCOPE';
      END IF;
    ELSE
      v_allowed_var := COALESCE((
        COALESCE(v_has_direct_ass, false)
        OR (
          v_machine_status = 'rented'
          AND v_machine_health <> 'under_maintenance'
          AND (
            EXISTS (
              SELECT 1 FROM public.operator_machine_assignments oma2
              JOIN public.machines m2 ON m2.id = oma2.machine_id
              WHERE oma2.operator_id = NEW.operator_id
                AND m2.client_id = v_client_id
                AND (
                  (oma2.valid_from <= NEW.log_date AND (oma2.valid_to IS NULL OR oma2.valid_to >= NEW.log_date) AND (oma2.is_active = true OR NEW.log_date < v_today_ist))
                  OR (oma2.is_active = true AND oma2.valid_from <= v_today_ist AND (oma2.valid_to IS NULL OR oma2.valid_to >= v_today_ist))
                )
            )
            OR EXISTS (
              SELECT 1 FROM public.client_operator_assignments coa
              WHERE coa.operator_id = NEW.operator_id
                AND coa.client_id = v_client_id
                AND (
                  (coa.valid_from <= NEW.log_date AND (coa.valid_to IS NULL OR coa.valid_to >= NEW.log_date) AND (coa.is_active = true OR NEW.log_date < v_today_ist))
                  OR (coa.is_active = true AND coa.valid_from <= v_today_ist AND (coa.valid_to IS NULL OR coa.valid_to >= v_today_ist))
                )
            )
          )
        )
      ), false);

      IF NOT COALESCE(v_allowed_var, false) THEN
        RAISE EXCEPTION 'Not authorized to submit shift logs for this equipment. Operators can only log shifts for rented machinery within their assigned client scope.'
          USING ERRCODE = '42501', DETAIL = 'FORBIDDEN_VARIABLE_MACHINE_SCOPE';
      END IF;
    END IF;

    IF v_shift_type = 'fixed' AND COALESCE(NEW.is_standby, false) = false THEN
      SELECT ARRAY_AGG(DISTINCT oma.shift_code) FILTER (WHERE oma.shift_code IS NOT NULL)
      INTO v_allowed_shifts
      FROM public.operator_machine_assignments oma
      WHERE oma.machine_id = NEW.machine_id
        AND oma.operator_id = NEW.operator_id
        AND (oma.is_active = true OR NEW.log_date < v_today_ist)
        AND oma.valid_from <= NEW.log_date
        AND (oma.valid_to IS NULL OR oma.valid_to >= NEW.log_date);

      IF (v_allowed_shifts IS NULL OR array_length(v_allowed_shifts, 1) IS NULL) AND v_machine_type = 'variable' AND v_client_id IS NOT NULL THEN
        SELECT coa.shift_code INTO v_coa_shift
        FROM public.client_operator_assignments coa
        WHERE coa.operator_id = NEW.operator_id
          AND coa.client_id = v_client_id
          AND (
            (coa.valid_from <= NEW.log_date AND (coa.valid_to IS NULL OR coa.valid_to >= NEW.log_date) AND (coa.is_active = true OR NEW.log_date < v_today_ist))
            OR (coa.is_active = true AND coa.valid_from <= v_today_ist AND (coa.valid_to IS NULL OR coa.valid_to >= v_today_ist))
          )
          AND NULLIF(TRIM(coa.shift_code), '') IS NOT NULL
        ORDER BY coa.valid_from DESC
        LIMIT 1;

        IF v_coa_shift IS NOT NULL THEN
          v_allowed_shifts := ARRAY[TRIM(v_coa_shift)];
        ELSE
          SELECT ARRAY_AGG(DISTINCT oma2.shift_code) FILTER (WHERE oma2.shift_code IS NOT NULL)
          INTO v_allowed_shifts
          FROM public.operator_machine_assignments oma2
          JOIN public.machines m2 ON m2.id = oma2.machine_id
          WHERE oma2.operator_id = NEW.operator_id
            AND m2.client_id = v_client_id
            AND (
              (oma2.valid_from <= NEW.log_date AND (oma2.valid_to IS NULL OR oma2.valid_to >= NEW.log_date) AND (oma2.is_active = true OR NEW.log_date < v_today_ist))
              OR (oma2.is_active = true AND oma2.valid_from <= v_today_ist AND (oma2.valid_to IS NULL OR oma2.valid_to >= v_today_ist))
            );
        END IF;
      END IF;

      IF v_allowed_shifts IS NULL OR array_length(v_allowed_shifts, 1) IS NULL THEN
        IF v_uid IS NULL
           AND (
             v_client_id IS NULL
             OR NOT EXISTS (
               SELECT 1 FROM public.client_shift_codes sc
               WHERE sc.client_id = v_client_id AND sc.is_active = true
             )
           ) THEN
          NULL;
        ELSE
          RAISE EXCEPTION 'Not authorized: No fixed shift is assigned to you for this equipment on %.', NEW.log_date
            USING ERRCODE = '23514', DETAIL = 'FORBIDDEN_FIXED_SHIFT_OVERRIDE';
        END IF;
      ELSE
        v_shift_norm := lower(trim(regexp_replace(COALESCE(NEW.shift_code, ''), '^shift\s*', '', 'i')));
        IF v_shift_norm = '' OR NOT EXISTS (
          SELECT 1 FROM unnest(v_allowed_shifts) sc
          WHERE lower(trim(regexp_replace(sc, '^shift\s*', '', 'i'))) = v_shift_norm
        ) THEN
          RAISE EXCEPTION 'Not authorized: You are assigned to Shift % on this fixed-shift client and cannot change shift (attempted: %).',
            array_to_string(v_allowed_shifts, ', '),
            COALESCE(NEW.shift_code, 'None')
            USING ERRCODE = '23514', DETAIL = 'FORBIDDEN_FIXED_SHIFT_OVERRIDE';
        END IF;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.trg_fn_enforce_operator_client_matrix() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.trg_fn_enforce_operator_client_matrix() TO service_role;
