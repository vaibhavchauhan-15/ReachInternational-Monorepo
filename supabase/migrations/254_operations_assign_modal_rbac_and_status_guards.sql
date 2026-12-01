-- Migration: 254_operations_assign_modal_rbac_and_status_guards.sql
-- Purpose:
--   1. Align public.users supervisor RLS (users_select_supervisor_scoped) with
--      public.is_operator_under_supervisor(...) so machine/client/junction/direct
--      pathways stay in 100% parity between Web DAL and Mobile RLS queries.
--   2. Add partial index idx_users_active_role_name on public.users(role, full_name)
--      WHERE status = 'active' for fast candidate dropdown lookups.
--   3. Enforce machine operational status & health guards (decommissioned, inactive,
--      breakdown, under_maintenance, spare) atomically in
--      save_machine_roster_on_date_atomic & assign_operator_machine_on_date_atomic,
--      returning clear error codes & messages, while preserving past-date edits and
--      unassignment/relieving flows.
--   4. Harden activate_machine_for_assignment with supervisor record-level authority
--      and explicit status guards.

-- =====================================================================
-- 1. Partial Index for Active Role + Name Queries
-- =====================================================================
CREATE INDEX IF NOT EXISTS idx_users_active_role_name
  ON public.users (role, full_name)
  WHERE status = 'active';

-- =====================================================================
-- 2. Align Supervisor Scoped Users RLS Policy with Full 5-Pathway RBAC
-- =====================================================================
DROP POLICY IF EXISTS users_select_supervisor_scoped ON public.users;

CREATE POLICY users_select_supervisor_scoped
  ON public.users
  FOR SELECT
  TO authenticated
  USING (
    ((SELECT public.current_user_role()) = 'supervisor'::text)
    AND (role = 'operator'::text)
    AND public.is_operator_under_supervisor((SELECT auth.uid()), id)
  );

-- =====================================================================
-- 3. Harden activate_machine_for_assignment (supports spare/breakdown/maintenance)
-- =====================================================================
CREATE OR REPLACE FUNCTION public.activate_machine_for_assignment(
  p_machine_id uuid,
  p_actor_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor_id uuid;
  v_actor_role text;
  v_machine RECORD;
  v_new_status text;
BEGIN
  IF auth.uid() IS NOT NULL THEN
    v_actor_id := auth.uid();
  ELSE
    v_actor_id := p_actor_id;
  END IF;

  IF v_actor_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'code', 'UNAUTHENTICATED', 'error', 'Authentication required to activate machinery.');
  END IF;

  SELECT role INTO v_actor_role FROM public.users WHERE id = v_actor_id;
  IF v_actor_role IS NULL OR v_actor_role NOT IN ('super_admin', 'admin', 'manager', 'supervisor') THEN
    RETURN jsonb_build_object('success', false, 'code', 'FORBIDDEN', 'error', 'Unauthorized: Only supervisors and administrators can activate machines.');
  END IF;

  SELECT id, machine_id, status, health_status, client_id, current_supervisor_id, supervisor_ids
  INTO v_machine
  FROM public.machines
  WHERE id = p_machine_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'code', 'MACHINE_NOT_FOUND', 'error', 'Machine not found.');
  END IF;

  IF v_actor_role = 'supervisor' THEN
    IF v_machine.current_supervisor_id IS DISTINCT FROM v_actor_id
       AND NOT (v_machine.supervisor_ids IS NOT NULL AND v_machine.supervisor_ids @> ARRAY[v_actor_id])
       AND NOT (v_machine.client_id IS NOT NULL AND EXISTS (
         SELECT 1 FROM public.client_supervisors cs
         WHERE cs.client_id = v_machine.client_id AND cs.supervisor_id = v_actor_id
       )) THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'FORBIDDEN',
        'error', 'Permission denied: You do not have supervisory authority over this equipment.'
      );
    END IF;
  END IF;

  IF v_machine.status IN ('decommissioned', 'scrapped') THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'MACHINE_DECOMMISSIONED',
      'error', 'Cannot activate ' || v_machine.machine_id || ': equipment is permanently decommissioned.'
    );
  END IF;

  IF v_machine.status = 'inactive' AND v_actor_role = 'supervisor' THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'MACHINE_INACTIVE',
      'error', 'Cannot activate ' || v_machine.machine_id || ': Inactive machinery must be reactivated by an administrator or manager.'
    );
  END IF;

  IF v_machine.client_id IS NOT NULL THEN
    v_new_status := 'rented';
  ELSE
    v_new_status := 'active';
  END IF;

  UPDATE public.machines
  SET health_status = 'active',
      status = CASE WHEN status IN ('inactive', 'under_maintenance') THEN v_new_status ELSE status END,
      updated_at = NOW()
  WHERE id = p_machine_id;

  INSERT INTO public.audit_logs (
    user_id,
    action,
    entity_type,
    entity_id,
    metadata,
    details,
    created_at
  )
  VALUES (
    v_actor_id,
    'machine.health_status_changed',
    'machine',
    p_machine_id,
    jsonb_build_object(
      'previous_health_status', v_machine.health_status,
      'new_health_status', 'active',
      'previous_status', v_machine.status,
      'new_status', CASE WHEN v_machine.status IN ('inactive', 'under_maintenance') THEN v_new_status ELSE v_machine.status END,
      'reason', 'activated_for_operator_assignment'
    ),
    jsonb_build_object(
      'machine_id', v_machine.machine_id,
      'activated_by', v_actor_id
    ),
    NOW()
  );

  RETURN jsonb_build_object(
    'success', true,
    'machine_id', p_machine_id,
    'health_status', 'active',
    'status', CASE WHEN v_machine.status IN ('inactive', 'under_maintenance') THEN v_new_status ELSE v_machine.status END
  );
END;
$$;

-- =====================================================================
-- 4. Update assign_operator_machine_on_date_atomic with status guards
-- =====================================================================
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
AS $$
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
  v_new_id             uuid;
  v_existing_id        uuid;
  v_reactivate_id      uuid;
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

  IF v_target_date < (v_today_ist - 7) OR v_target_date > (v_today_ist + 1) THEN
    RETURN jsonb_build_object('success', false, 'code', 'DATE_OUT_OF_WINDOW',
      'error', 'Assignment date must be between 7 days ago and tomorrow (IST).');
  END IF;

  v_target_valid_to := CASE WHEN v_target_date = v_today_ist THEN NULL ELSE v_target_date END;

  PERFORM pg_advisory_xact_lock(hashtext('oma_lock_' || p_machine_id::text));
  IF p_operator_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('oma_lock_' || p_operator_id::text));
  END IF;

  SELECT m.id, m.machine_id, m.client_id, m.site_id, m.status, m.health_status,
         COALESCE(c.shift_type, 'fixed') AS client_shift_type
  INTO v_machine
  FROM public.machines m
  LEFT JOIN public.clients c ON c.id = m.client_id
  WHERE m.id = p_machine_id;

  IF v_machine.id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'code', 'MACHINE_NOT_FOUND', 'error', 'Machine not found.');
  END IF;

  v_client_id := v_machine.client_id;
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

  IF v_new_id IS NULL THEN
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
    'shift_code',       CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE v_shift_code END,
    'shift_start_time', CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE v_shift_start END,
    'shift_end_time',   CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE v_shift_end END,
    'assignment_date',  v_target_date,
    'valid_from',       v_target_date,
    'valid_to',         v_target_valid_to,
    'is_active',        true,
    'assigned_by',      v_actor_id
  );
END;
$$;

-- =====================================================================
-- 5. Update save_machine_roster_on_date_atomic with status/health guards
-- =====================================================================
CREATE OR REPLACE FUNCTION public.save_machine_roster_on_date_atomic(
  p_machine_id uuid,
  p_operators jsonb DEFAULT NULL::jsonb,
  p_supervisor_ids uuid[] DEFAULT NULL::uuid[],
  p_activate_machine boolean DEFAULT false,
  p_caller_id uuid DEFAULT NULL::uuid,
  p_assignment_date date DEFAULT NULL::date
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_caller_id          UUID;
  v_caller_role        TEXT;
  v_machine            RECORD;
  v_client_shift_type  TEXT := 'fixed';
  v_today_ist          DATE;
  v_target_date        DATE;
  v_target_valid_to    DATE;
  v_has_assigning_ops  BOOLEAN := false;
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
  v_seen_op_ids        UUID[] := '{}';
  v_normalized_ops     JSONB  := '[]'::jsonb;
  v_idx                INT;
  v_jdx                INT;
  v_op1                JSONB;
  v_op2                JSONB;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('oma_mach_' || p_machine_id::text));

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

  IF v_caller_role = 'supervisor' THEN
    IF p_supervisor_ids IS NOT NULL THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'FORBIDDEN',
        'error', 'Permission denied: Supervisors cannot reassign machine supervisors.'
      );
    END IF;

    IF v_machine.current_supervisor_id IS DISTINCT FROM v_caller_id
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

  IF v_machine.status IN ('decommissioned', 'scrapped') THEN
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

  v_today_ist := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_target_date := COALESCE(p_assignment_date, v_today_ist);

  IF v_target_date < (v_today_ist - 7) OR v_target_date > (v_today_ist + 1) THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'DATE_OUT_OF_WINDOW',
      'error', 'Assignment date must be between 7 days ago and tomorrow (IST).'
    );
  END IF;

  v_target_valid_to := CASE WHEN v_target_date = v_today_ist THEN NULL ELSE v_target_date END;

  v_has_assigning_ops := (
    p_operators IS NOT NULL
    AND jsonb_typeof(p_operators) = 'array'
    AND jsonb_array_length(p_operators) > 0
  );

  -- Enforce operational readiness for current/future assignments before modifying roster
  IF v_has_assigning_ops AND v_target_date >= v_today_ist THEN
    IF v_machine.status = 'inactive' THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'MACHINE_INACTIVE',
        'error', 'Cannot assign operators: Machinery ' || v_machine.machine_id || ' is currently Inactive. Reactivate it from Fleet Management before assigning operators.'
      );
    END IF;

    IF NOT (COALESCE(p_activate_machine, false) AND v_target_date = v_today_ist) THEN
      IF v_machine.health_status = 'breakdown' THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'MACHINE_BREAKDOWN',
          'error', 'Cannot assign operators: Machinery ' || v_machine.machine_id || ' is currently in Breakdown. Mark the machine Active before assigning operators.'
        );
      END IF;

      IF v_machine.health_status = 'under_maintenance' OR v_machine.status = 'under_maintenance' THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'MACHINE_UNDER_MAINTENANCE',
          'error', 'Cannot assign operators: Machinery ' || v_machine.machine_id || ' is currently Under Maintenance. Complete maintenance and mark it Active before assigning operators.'
        );
      END IF;

      IF v_machine.health_status = 'spare' THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'MACHINE_SPARE',
          'error', 'Cannot assign operators: Machinery ' || v_machine.machine_id || ' is currently marked as Spare (idle standby). Switch its status to Active before assigning operators.'
        );
      END IF;
    END IF;
  END IF;

  IF COALESCE(p_activate_machine, false) AND v_target_date = v_today_ist THEN
    IF v_machine.status = 'inactive' THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'MACHINE_INACTIVE',
        'error', 'Cannot auto-activate Inactive machinery during operator assignment.'
      );
    END IF;

    UPDATE public.machines
    SET health_status = 'active',
        status = CASE WHEN client_id IS NOT NULL THEN 'rented' ELSE 'active' END,
        updated_at = NOW()
    WHERE id = p_machine_id;

    INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, metadata, details, created_at)
    VALUES (
      v_caller_id,
      'machine.health_status_changed',
      'machine',
      p_machine_id,
      jsonb_build_object(
        'previous_health_status', v_machine.health_status,
        'new_health_status', 'active',
        'previous_status', v_machine.status,
        'new_status', CASE WHEN v_machine.client_id IS NOT NULL THEN 'rented' ELSE 'active' END,
        'reason', 'activated_for_operator_assignment'
      ),
      jsonb_build_object(
        'machine_id', v_machine.machine_id,
        'activated_by', v_caller_id
      ),
      NOW()
    );

    v_machine.health_status := 'active';
    v_machine.status := CASE WHEN v_machine.client_id IS NOT NULL THEN 'rented' ELSE 'active' END;
  END IF;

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

  IF p_operators IS NOT NULL AND jsonb_typeof(p_operators) = 'array' THEN
    IF jsonb_array_length(p_operators) > 3 THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'MAX_CAPACITY_EXCEEDED',
        'error', 'A machine can have at most 3 assigned operators/shifts for 24h fleet coverage.'
      );
    END IF;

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

      SELECT id, full_name, email, phone, role, status
      INTO v_user_record
      FROM public.users
      WHERE id = v_op_id;

      IF NOT FOUND OR v_user_record.role <> 'operator' OR v_user_record.status <> 'active' THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'INVALID_OPERATOR',
          'error', 'Invalid assignment: Only active users with role "operator" can be assigned to machinery.'
        );
      END IF;

      v_notes := COALESCE(v_op_elem->>'notes', 'Assigned via personnel dialog');

      IF v_client_shift_type = 'variable' THEN
        IF v_op_id = ANY(v_seen_op_ids) THEN
          RETURN jsonb_build_object(
            'success', false,
            'code', 'DUPLICATE_OPERATOR',
            'error', v_user_record.full_name || ' is already listed on this machine.'
          );
        END IF;
        v_seen_op_ids := array_append(v_seen_op_ids, v_op_id);

        v_shift_code      := NULL;
        v_shift_code_norm := NULL;
        v_shift_start     := '08:00:00'::time;
        v_shift_end       := '16:00:00'::time;
      ELSE
        v_shift_code := TRIM(COALESCE(NULLIF(TRIM(v_op_elem->>'shiftCode'), ''), NULLIF(TRIM(v_op_elem->>'shift_code'), ''), 'S1'));
        v_shift_code_norm := UPPER(TRIM(REGEXP_REPLACE(v_shift_code, '^shift\s*', '', 'i')));

        IF v_shift_code_norm = ANY(v_seen_shifts) THEN
          RETURN jsonb_build_object(
            'success', false,
            'code', 'DUPLICATE_SHIFT_CODE',
            'error', 'Shift ' || v_shift_code || ' is assigned multiple times. Each operator assignment on this machine must have a distinct shift.'
          );
        END IF;
        v_seen_shifts := array_append(v_seen_shifts, v_shift_code_norm);

        v_shift_start := NULL;
        v_shift_end   := NULL;

        IF v_machine.client_id IS NOT NULL THEN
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

        v_raw_start := NULLIF(TRIM(COALESCE(v_op_elem->>'shiftStartTime', v_op_elem->>'shift_start_time')), '');
        v_raw_end   := NULLIF(TRIM(COALESCE(v_op_elem->>'shiftEndTime',   v_op_elem->>'shift_end_time')), '');

        IF v_shift_start IS NULL THEN
          IF v_raw_start IS NOT NULL AND v_raw_start ~ '^\d{1,2}:\d{2}(:\d{2})?$' THEN
            v_shift_start := v_raw_start::time;
          ELSE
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

    -- 7. Reconciliation: relieve removed assignments on target date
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
          AND (
            v_client_shift_type = 'variable'
            OR UPPER(TRIM(REGEXP_REPLACE(COALESCE(elem->>'shiftCode', ''), '^shift\s*', '', 'i')))
               = UPPER(TRIM(REGEXP_REPLACE(COALESCE(v_curr.shift_code, ''), '^shift\s*', '', 'i')))
          )
      ) THEN
        SELECT EXISTS (
          SELECT 1 FROM public.machine_hour_logs
          WHERE assignment_id = v_curr.id AND log_date = v_target_date
        ) INTO v_has_log_target;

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

    -- 8. Activate, promote or update target assignments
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

      SELECT id, shift_code, shift_start_time, shift_end_time, valid_to
      INTO v_existing_ass
      FROM public.operator_machine_assignments
      WHERE machine_id = p_machine_id
        AND operator_id = v_op_id
        AND (
          v_client_shift_type = 'variable'
          OR UPPER(TRIM(REGEXP_REPLACE(COALESCE(shift_code, ''), '^shift\s*', '', 'i'))) = v_shift_code_norm
        )
        AND (is_active = true OR v_target_date < v_today_ist)
        AND valid_from <= v_target_date
        AND (valid_to IS NULL OR valid_to >= v_target_date)
      ORDER BY valid_from DESC, created_at ASC
      LIMIT 1;

      IF v_existing_ass.id IS NOT NULL THEN
        IF v_client_shift_type = 'variable' THEN
          UPDATE public.operator_machine_assignments
          SET is_active = false,
              ended_at = NOW(),
              end_reason = 'shift_changed',
              updated_at = NOW()
          WHERE machine_id = p_machine_id
            AND operator_id = v_op_id
            AND id <> v_existing_ass.id
            AND is_active = true
            AND valid_from <= v_target_date
            AND (valid_to IS NULL OR valid_to >= v_target_date);

          IF (v_target_date = v_today_ist AND v_existing_ass.valid_to IS NOT NULL)
             OR v_existing_ass.shift_code IS NOT NULL THEN
            UPDATE public.operator_machine_assignments
            SET valid_to = CASE WHEN v_target_date = v_today_ist THEN NULL ELSE valid_to END,
                shift_code = NULL,
                notes = v_notes,
                updated_at = NOW()
            WHERE id = v_existing_ass.id;
          END IF;
        ELSE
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
        END IF;
      ELSE
        SELECT id INTO v_ended_today_id
        FROM public.operator_machine_assignments
        WHERE machine_id = p_machine_id
          AND operator_id = v_op_id
          AND (
            v_client_shift_type = 'variable'
            OR UPPER(TRIM(REGEXP_REPLACE(COALESCE(shift_code, ''), '^shift\s*', '', 'i'))) = v_shift_code_norm
          )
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
              shift_code = CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE v_shift_code END,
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
            CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE v_shift_code END,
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
              'shiftCode', CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE v_shift_code END,
              'assignmentDate', v_target_date,
              'validFrom', v_target_date,
              'validTo', v_target_valid_to
            ),
            jsonb_build_object(
              'assignmentId', v_new_assignment_id,
              'operatorId', v_op_id,
              'machineId', p_machine_id,
              'shiftCode', CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE v_shift_code END,
              'assignmentDate', v_target_date,
              'validFrom', v_target_date,
              'validTo', v_target_valid_to
            ),
            NOW()
          );
        END IF;
      END IF;
    END LOOP;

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

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', u.id,
      'assignment_id', oma.id,
      'operator_id', oma.operator_id,
      'full_name', u.full_name,
      'employee_id', u.employee_id,
      'phone', u.phone,
      'email', u.email,
      'shift_code', CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE oma.shift_code END,
      'shift_name', CASE WHEN v_client_shift_type = 'variable' OR oma.shift_code IS NULL THEN NULL ELSE 'Shift ' || oma.shift_code END,
      'shift_start_time', CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE oma.shift_start_time::text END,
      'shift_end_time', CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE oma.shift_end_time::text END,
      'shift_time', CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE to_char(oma.shift_start_time, 'HH12:MI AM') || ' - ' || to_char(oma.shift_end_time, 'HH12:MI AM') END,
      'valid_from', oma.valid_from,
      'valid_to', oma.valid_to,
      'role', 'operator',
      'notes', oma.notes
    )
    ORDER BY CASE WHEN v_client_shift_type = 'variable' THEN u.full_name ELSE COALESCE(oma.shift_code, '') END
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
    'client_shift_type', v_client_shift_type,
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
$$;
