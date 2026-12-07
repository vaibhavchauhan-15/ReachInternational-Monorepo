-- =============================================================================
-- Migration 281: Sync OMA Triggers & Explicitly Refresh Machine Operator Arrays
-- =============================================================================
-- Fixes two parity/integrity gaps discovered during E2E testing on Dev DB:
--   1. Explicitly refreshes `machines.operator_ids` & `machines.current_operator_id`
--      inside both `relieve_operator_other_clients_atomic` and
--      `assign_operator_machine_on_date_atomic` via a shared helper
--      `refresh_machine_assigned_operators(uuid)`.
--   2. Re-enables user triggers on `public.operator_machine_assignments` on Dev
--      (`trg_sync_machine_assigned_operators`, `trg_sync_oma_valid_range`,
--       `trg_cap_open_assignment_range`, `trg_enforce_max_operators_per_machine`,
--       `trg_enforce_max_shifts_per_operator`, `trg_sync_operator_shift_ranges`,
--       `trg_notify_sa1_assignment`, `trg_set_updated_at_assignments`) so Dev
--      matches Production (`tgenabled = 'O'`) identically.
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.refresh_machine_assigned_operators(
  p_machine_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_today_ist date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_op_ids    uuid[];
BEGIN
  IF p_machine_id IS NULL THEN
    RETURN;
  END IF;

  SELECT COALESCE(array_agg(operator_id ORDER BY min_assigned_at ASC), '{}')
  INTO v_op_ids
  FROM (
    SELECT oma.operator_id, MIN(oma.assigned_at) AS min_assigned_at
    FROM public.operator_machine_assignments oma
    WHERE oma.machine_id = p_machine_id
      AND oma.is_active = true
      AND oma.valid_from <= v_today_ist
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_today_ist)
    GROUP BY oma.operator_id
  ) sub;

  UPDATE public.machines
  SET operator_ids = v_op_ids,
      current_operator_id = CASE WHEN cardinality(v_op_ids) > 0 THEN v_op_ids[1] ELSE NULL END,
      updated_at = NOW()
  WHERE id = p_machine_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.refresh_machine_assigned_operators(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_machine_assigned_operators(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.relieve_operator_other_clients_atomic(
  p_operator_id uuid,
  p_target_client_id uuid,
  p_target_client_name text,
  p_target_date date,
  p_actor_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_today_ist         date;
  v_target_date       date;
  v_oma               record;
  v_coa               record;
  v_has_log           boolean;
  v_close_date        date;
  v_relieved_machines jsonb := '[]'::jsonb;
  v_relieved_clients  jsonb := '[]'::jsonb;
  v_prev_machine_ids  uuid[] := '{}';
  v_machine_id        uuid;
BEGIN
  IF p_operator_id IS NULL OR p_target_client_id IS NULL THEN
    RETURN jsonb_build_object('relieved_machines', '[]'::jsonb, 'relieved_clients', '[]'::jsonb);
  END IF;

  v_today_ist := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_target_date := COALESCE(p_target_date, v_today_ist);

  PERFORM pg_advisory_xact_lock(hashtext('oma_lock_' || p_operator_id::text));
  PERFORM pg_advisory_xact_lock(hashtext('op_client_' || p_operator_id::text));

  FOR v_oma IN (
    SELECT oma.id, oma.machine_id, m.machine_id AS machine_code,
           m.client_id AS prev_client_id, c.company_name AS prev_client_name,
           oma.shift_code, oma.valid_from, oma.valid_to, oma.notes
    FROM public.operator_machine_assignments oma
    JOIN public.machines m ON m.id = oma.machine_id
    JOIN public.clients c ON c.id = m.client_id
    WHERE oma.operator_id = p_operator_id
      AND oma.is_active = true
      AND m.client_id IS NOT NULL
      AND m.client_id <> p_target_client_id
      AND (
        (oma.valid_to IS NULL OR oma.valid_to >= v_today_ist)
        OR (oma.valid_from <= v_target_date AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date))
      )
    FOR UPDATE OF oma
  )
  LOOP
    SELECT EXISTS (
      SELECT 1 FROM public.machine_hour_logs
      WHERE assignment_id = v_oma.id
        AND log_date >= v_target_date
    ) INTO v_has_log;

    IF v_oma.valid_from > v_target_date AND NOT v_has_log THEN
      DELETE FROM public.operator_machine_assignments WHERE id = v_oma.id;
    ELSE
      IF v_oma.valid_from < v_target_date AND NOT v_has_log THEN
        v_close_date := v_target_date - 1;
      ELSE
        v_close_date := GREATEST(v_oma.valid_from, v_target_date);
      END IF;

      UPDATE public.operator_machine_assignments
      SET valid_to = GREATEST(v_oma.valid_from, v_close_date),
          is_active = false,
          ended_at = NOW(),
          ended_by = p_actor_id,
          end_reason = 'reassigned',
          notes = TRIM(BOTH ' ' FROM COALESCE(NULLIF(v_oma.notes, '') || ' | ', '') || format('Auto-unassigned on reassignment to %s', COALESCE(p_target_client_name, 'new client'))),
          updated_at = NOW()
      WHERE id = v_oma.id;
    END IF;

    v_prev_machine_ids := array_append(v_prev_machine_ids, v_oma.machine_id);
    v_relieved_machines := v_relieved_machines || jsonb_build_object(
      'assignment_id', v_oma.id,
      'machine_id', v_oma.machine_id,
      'machine_code', v_oma.machine_code,
      'client_id', v_oma.prev_client_id,
      'client_name', v_oma.prev_client_name,
      'shift_code', v_oma.shift_code
    );

    INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, metadata, details, created_at)
    VALUES (
      p_actor_id,
      'assignment.client_reassigned_unassigned',
      'operator_machine_assignment',
      v_oma.id,
      jsonb_build_object(
        'assignmentId', v_oma.id,
        'operatorId', p_operator_id,
        'machineId', v_oma.machine_id,
        'machineCode', v_oma.machine_code,
        'previousClientId', v_oma.prev_client_id,
        'previousClientName', v_oma.prev_client_name,
        'newClientId', p_target_client_id,
        'newClientName', p_target_client_name,
        'reason', 'client_reassigned',
        'endReason', 'reassigned'
      ),
      jsonb_build_object(
        'operatorId', p_operator_id,
        'machineCode', v_oma.machine_code,
        'previousClientName', v_oma.prev_client_name,
        'newClientName', p_target_client_name,
        'reason', 'client_reassigned'
      ),
      NOW()
    );
  END LOOP;

  -- Authoritatively synchronize machines.operator_ids & current_operator_id on all relieved machines
  FOR v_machine_id IN
    SELECT DISTINCT m_id FROM unnest(v_prev_machine_ids) AS t(m_id) WHERE m_id IS NOT NULL
  LOOP
    PERFORM public.refresh_machine_assigned_operators(v_machine_id);
  END LOOP;

  FOR v_coa IN (
    SELECT coa.id, coa.client_id, c.company_name AS prev_client_name,
           coa.shift_code, coa.valid_from, coa.notes
    FROM public.client_operator_assignments coa
    JOIN public.clients c ON c.id = coa.client_id
    WHERE coa.operator_id = p_operator_id
      AND coa.is_active = true
      AND coa.client_id IS NOT NULL
      AND coa.client_id <> p_target_client_id
    FOR UPDATE OF coa
  )
  LOOP
    UPDATE public.client_operator_assignments
    SET is_active = false,
        valid_to = GREATEST(v_coa.valid_from, LEAST(v_target_date, v_today_ist)),
        ended_at = NOW(),
        notes = TRIM(BOTH ' ' FROM COALESCE(NULLIF(v_coa.notes, '') || ' | ', '') || format('Auto-unassigned on reassignment to %s', COALESCE(p_target_client_name, 'new client'))),
        updated_at = NOW()
    WHERE id = v_coa.id;

    v_relieved_clients := v_relieved_clients || jsonb_build_object(
      'assignment_id', v_coa.id,
      'client_id', v_coa.client_id,
      'client_name', v_coa.prev_client_name,
      'shift_code', v_coa.shift_code
    );

    INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, metadata, details, created_at)
    VALUES (
      p_actor_id,
      'client.operator_unassigned_reassigned',
      'client',
      v_coa.client_id::text,
      jsonb_build_object(
        'assignmentId', v_coa.id,
        'operatorId', p_operator_id,
        'previousClientId', v_coa.client_id,
        'previousClientName', v_coa.prev_client_name,
        'newClientId', p_target_client_id,
        'newClientName', p_target_client_name,
        'reason', 'client_reassigned'
      ),
      jsonb_build_object(
        'operatorId', p_operator_id,
        'previousClientName', v_coa.prev_client_name,
        'newClientName', p_target_client_name,
        'reason', 'client_reassigned'
      ),
      NOW()
    );
  END LOOP;

  RETURN jsonb_build_object(
    'relieved_machines', v_relieved_machines,
    'relieved_clients', v_relieved_clients
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.relieve_operator_other_clients_atomic(uuid, uuid, text, date, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.relieve_operator_other_clients_atomic(uuid, uuid, text, date, uuid) TO service_role;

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
  p_assignment_date date DEFAULT NULL::date,
  p_unassign_other_clients boolean DEFAULT false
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
  v_client_name        text;
  v_client_shift_type  text := 'fixed';
  v_new_id             uuid;
  v_existing_id        uuid;
  v_reactivate_id      uuid;
  v_overlap_conflict   record;
  v_shift_conflict     record;
  v_client_conflict    jsonb;
  v_relief             jsonb := '{}'::jsonb;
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

  IF v_target_date < (v_today_ist - 7) OR v_target_date > (v_today_ist + 1) THEN
    RETURN jsonb_build_object('success', false, 'code', 'DATE_OUT_OF_WINDOW',
      'error', 'Assignment date must be between 7 days ago and tomorrow (IST).');
  END IF;

  v_target_valid_to := CASE WHEN v_target_date = v_today_ist THEN NULL ELSE v_target_date END;

  PERFORM pg_advisory_xact_lock(hashtext('oma_lock_' || p_machine_id::text));
  IF p_operator_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('oma_lock_' || p_operator_id::text));
    PERFORM pg_advisory_xact_lock(hashtext('op_client_' || p_operator_id::text));
  END IF;

  SELECT m.id, m.machine_id, m.client_id, m.site_id, m.status, m.health_status,
         c.company_name AS client_name,
         COALESCE(c.shift_type, 'fixed') AS client_shift_type
  INTO v_machine
  FROM public.machines m
  LEFT JOIN public.clients c ON c.id = m.client_id
  WHERE m.id = p_machine_id;

  IF v_machine.id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'code', 'MACHINE_NOT_FOUND', 'error', 'Machine not found.');
  END IF;

  v_client_id := v_machine.client_id;
  v_client_name := v_machine.client_name;
  v_client_shift_type := v_machine.client_shift_type;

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

  IF v_machine.status IN ('decommissioned', 'scrapped') THEN
    RETURN jsonb_build_object('success', false, 'code', 'MACHINE_DECOMMISSIONED',
      'error', 'Cannot assign operators: Machinery ' || v_machine.machine_id || ' is decommissioned.');
  END IF;

  IF v_target_date >= v_today_ist THEN
    IF v_machine.status = 'inactive' THEN
      RETURN jsonb_build_object('success', false, 'code', 'MACHINE_INACTIVE',
        'error', 'Cannot assign operators: Machinery ' || v_machine.machine_id || ' is currently Inactive. Reactivate it before assigning an operator.');
    END IF;
    IF v_machine.health_status = 'breakdown' THEN
      RETURN jsonb_build_object('success', false, 'code', 'MACHINE_BREAKDOWN',
        'error', 'Cannot assign operators: Machinery ' || v_machine.machine_id || ' is currently in Breakdown. Mark it Active before assigning an operator.');
    END IF;
    IF v_machine.health_status = 'under_maintenance' OR v_machine.status = 'under_maintenance' THEN
      RETURN jsonb_build_object('success', false, 'code', 'MACHINE_UNDER_MAINTENANCE',
        'error', 'Cannot assign operators: Machinery ' || v_machine.machine_id || ' is currently Under Maintenance. Complete maintenance and mark it Active first.');
    END IF;
    IF v_machine.health_status = 'spare' THEN
      RETURN jsonb_build_object('success', false, 'code', 'MACHINE_SPARE',
        'error', 'Cannot assign operators: Machinery ' || v_machine.machine_id || ' is currently marked as Spare (standby). Switch its status to Active before assigning an operator.');
    END IF;
  END IF;

  SELECT id, full_name, role, status
  INTO v_operator
  FROM public.users
  WHERE id = p_operator_id;

  IF v_operator.id IS NULL OR v_operator.role <> 'operator' OR v_operator.status <> 'active' THEN
    RETURN jsonb_build_object('success', false, 'code', 'INVALID_OPERATOR',
      'error', 'Invalid operator: user must exist, have role "operator", and status "active".');
  END IF;

  IF v_client_id IS NOT NULL THEN
    v_client_conflict := public.get_operator_other_client_conflict(p_operator_id, v_client_id, v_target_date);
    IF v_client_conflict IS NOT NULL THEN
      IF NOT COALESCE(p_unassign_other_clients, false) THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'OPERATOR_OTHER_CLIENT_ASSIGNED',
          'error', format('%s is currently assigned to %s. An operator can only be assigned to one client at a time. Proceed to unassign them from %s first.',
            v_operator.full_name,
            v_client_conflict->>'existing_client_name',
            v_client_conflict->>'existing_client_name'),
          'operator_id', p_operator_id,
          'operator_name', v_operator.full_name,
          'existing_client_id', v_client_conflict->>'existing_client_id',
          'existing_client_name', v_client_conflict->>'existing_client_name',
          'conflicting_machines', COALESCE(v_client_conflict->'conflicting_machines', '[]'::jsonb),
          'has_client_level_assignment', COALESCE((v_client_conflict->>'has_client_level_assignment')::boolean, false),
          'conflicts', jsonb_build_array(v_client_conflict)
        );
      END IF;

      v_relief := public.relieve_operator_other_clients_atomic(
        p_operator_id,
        v_client_id,
        v_client_name,
        v_target_date,
        v_actor_id
      );
    END IF;
  END IF;

  IF v_client_shift_type = 'variable' THEN
    v_shift_code  := NULL;
    v_shift_start := COALESCE(p_shift_start_time, p_shift_start, '08:00:00'::time);
    v_shift_end   := COALESCE(p_shift_end_time,   p_shift_end,   '16:00:00'::time);
    IF v_shift_start = v_shift_end THEN
      v_shift_start := '08:00:00'::time;
      v_shift_end   := '16:00:00'::time;
    END IF;

    SELECT id INTO v_existing_id
    FROM public.operator_machine_assignments
    WHERE machine_id = p_machine_id
      AND operator_id = p_operator_id
      AND (is_active = true OR v_target_date < v_today_ist)
      AND valid_from <= v_target_date
      AND (valid_to IS NULL OR valid_to >= v_target_date)
    ORDER BY valid_from DESC
    LIMIT 1;

    IF v_existing_id IS NOT NULL THEN
      UPDATE public.operator_machine_assignments
      SET shift_code = NULL,
          notes = COALESCE(p_notes, notes),
          valid_to = CASE WHEN v_target_date = v_today_ist THEN NULL ELSE valid_to END,
          updated_at = NOW()
      WHERE id = v_existing_id
      RETURNING id INTO v_new_id;
    END IF;
  ELSE
    v_shift_start := COALESCE(p_shift_start_time, p_shift_start);
    v_shift_end   := COALESCE(p_shift_end_time,   p_shift_end);
    v_shift_code  := NULLIF(TRIM(p_shift_code), '');

    IF v_shift_code IS NOT NULL THEN
      v_shift_code := regexp_replace(v_shift_code, '^shift\s*', '', 'i');
    ELSE
      v_shift_code := 'S1';
    END IF;

    IF v_client_id IS NOT NULL THEN
      SELECT sc.code, sc.start_time, sc.end_time
      INTO v_shift_code, v_shift_start, v_shift_end
      FROM public.client_shift_codes sc
      WHERE sc.client_id = v_client_id
        AND sc.is_active = true
        AND lower(trim(sc.code)) = lower(trim(v_shift_code))
      LIMIT 1;

      IF v_shift_code IS NULL THEN
        v_shift_code := UPPER(TRIM(regexp_replace(COALESCE(NULLIF(TRIM(p_shift_code), ''), 'S1'), '^shift\s*', '', 'i')));
      END IF;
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

    SELECT oma.id, oma.machine_id, m.machine_id AS machine_code, oma.shift_code,
           oma.shift_start_time, oma.shift_end_time
    INTO v_overlap_conflict
    FROM public.operator_machine_assignments oma
    JOIN public.machines m ON m.id = oma.machine_id
    LEFT JOIN public.clients oc ON oc.id = m.client_id
    WHERE oma.operator_id = p_operator_id
      AND (oma.is_active = true OR v_target_date < v_today_ist)
      AND oma.valid_from <= v_target_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date)
      AND COALESCE(oc.shift_type, 'fixed') <> 'variable'
      AND oma.shift_code IS NOT NULL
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
      AND (oma.is_active = true OR v_target_date < v_today_ist)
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

  IF v_new_id IS NULL THEN
    SELECT id INTO v_reactivate_id
    FROM public.operator_machine_assignments
    WHERE machine_id = p_machine_id
      AND operator_id = p_operator_id
      AND is_active = false
      AND valid_from = v_target_date
      AND (
        v_client_shift_type = 'variable'
        OR lower(trim(regexp_replace(COALESCE(shift_code, ''), '^shift\s*', '', 'i')))
           = lower(trim(regexp_replace(COALESCE(v_shift_code, ''), '^shift\s*', '', 'i')))
      )
    ORDER BY updated_at DESC
    LIMIT 1;

    IF v_reactivate_id IS NOT NULL THEN
      UPDATE public.operator_machine_assignments
      SET is_active        = true,
          valid_from       = v_target_date,
          valid_to         = v_target_valid_to,
          shift_start_time = v_shift_start,
          shift_end_time   = v_shift_end,
          shift_code       = CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE COALESCE(v_shift_code, shift_code) END,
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
          CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE COALESCE(v_shift_code, 'S1') END,
          true,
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
  END IF;

  PERFORM public.refresh_machine_assigned_operators(p_machine_id);

  v_audit_meta := jsonb_build_object(
    'assignmentId',   v_new_id,
    'machineId',      p_machine_id,
    'machineCode',    v_machine.machine_id,
    'operatorId',     p_operator_id,
    'operatorName',   v_operator.full_name,
    'shiftCode',      CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE v_shift_code END,
    'shiftStartTime', CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE v_shift_start END,
    'shiftEndTime',   CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE v_shift_end END,
    'assignmentDate', v_target_date,
    'validFrom',      v_target_date,
    'validTo',        v_target_valid_to,
    'assignedBy',     v_actor_id,
    'assignedAt',     NOW(),
    'relievedOtherClients', COALESCE(v_relief, '{}'::jsonb)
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
    'shift_code',       CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE v_shift_code END,
    'shift_start_time', CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE v_shift_start END,
    'shift_end_time',   CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE v_shift_end END,
    'assignment_date',  v_target_date,
    'valid_from',       v_target_date,
    'valid_to',         v_target_valid_to,
    'is_active',        true,
    'assigned_by',      v_actor_id,
    'relieved_other_clients', COALESCE(v_relief, '{}'::jsonb)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.assign_operator_machine_on_date_atomic(uuid, uuid, time, time, uuid, time, time, text, text, date, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assign_operator_machine_on_date_atomic(uuid, uuid, time, time, uuid, time, time, text, text, date, boolean) TO authenticated, service_role;

-- Re-enable user triggers on operator_machine_assignments (parity with Production)
ALTER TABLE public.operator_machine_assignments ENABLE TRIGGER USER;

-- Clean any drifted machines.operator_ids rows
DO $$
DECLARE
  v_m_id uuid;
BEGIN
  FOR v_m_id IN SELECT id FROM public.machines LOOP
    PERFORM public.refresh_machine_assigned_operators(v_m_id);
  END LOOP;
END;
$$;

INSERT INTO supabase_migrations.schema_migrations (version)
VALUES ('281')
ON CONFLICT (version) DO NOTHING;

COMMIT;
