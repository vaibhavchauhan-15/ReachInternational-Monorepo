-- =============================================================================
-- Migration 274: Client Machine Allocation Model (`fixed` | `variable`),
--                2x2 Shift × Machine Matrix Enforcement, and Performance Indexes
-- =============================================================================
-- Scenarios enforced end-to-end (DB -> Backend -> Web & Native UI):
--   1. fixed machine + fixed shift:
--        Operators can log ONLY on supervisor-assigned machine(s) & shift(s).
--   2. variable machine + fixed shift:
--        Operators can select ANY operational rented machine of their assigned
--        client, while fixed shift remains locked to supervisor-assigned shift.
--   3. fixed machine + variable shift:
--        Operators can log ONLY on supervisor-assigned machine(s) and enter any
--        valid shift start & end time.
--   4. variable machine + variable shift:
--        Operators can select ANY operational rented machine of their assigned
--        client and enter any valid shift start & end time.
--
-- Also optimizes read/write paths:
--   - Partial & covering indexes on clients, machines, client_operator_assignments
--   - Consolidated get_client_detail_overview(p_client_id) single-roundtrip RPC
--   - Extended get_clients_directory_summary() with operating model counts
--   - Unified set_client_operating_model(p_client_id, p_shift_type, p_machine_type)
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Schema Extension: public.clients.machine_type ('fixed' | 'variable')
-- ---------------------------------------------------------------------------
ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS machine_type text NOT NULL DEFAULT 'fixed';

ALTER TABLE public.clients DROP CONSTRAINT IF EXISTS clients_machine_type_check;
ALTER TABLE public.clients
  ADD CONSTRAINT clients_machine_type_check CHECK (machine_type IN ('fixed', 'variable'));

COMMENT ON COLUMN public.clients.machine_type IS
  'Controls whether operators can only log supervisor-assigned machines (fixed) or any rented machine of the client (variable).';

-- ---------------------------------------------------------------------------
-- 2. Partial & Covering Indexes for Fast Reads & Writes
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_clients_operating_model
  ON public.clients (status, shift_type, machine_type, company_name)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_machines_client_rented_active
  ON public.machines (client_id, machine_id)
  WHERE status = 'rented' AND COALESCE(health_status, 'active') <> 'under_maintenance';

CREATE INDEX IF NOT EXISTS idx_coa_operator_valid_range
  ON public.client_operator_assignments (operator_id, valid_from, valid_to)
  INCLUDE (client_id, shift_code, shift_start_time, shift_end_time, is_active);

-- ---------------------------------------------------------------------------
-- 3. Update normalize_client_to_variable_shifts to also normalize client roster
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.normalize_client_to_variable_shifts(p_client_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF p_client_id IS NULL THEN
    RETURN;
  END IF;

  -- Deduplicate active assignments if an operator had multiple shift slots on the same variable machine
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

  -- Clear shift_code on machine assignments first so DELETE on client_shift_codes never ends them
  UPDATE public.operator_machine_assignments oma
  SET shift_code = NULL,
      updated_at = NOW()
  FROM public.machines m
  WHERE oma.machine_id = m.id
    AND m.client_id = p_client_id
    AND oma.shift_code IS NOT NULL;

  -- Clear shift_code on client-level operator assignments as well
  UPDATE public.client_operator_assignments coa
  SET shift_code = NULL,
      updated_at = NOW()
  WHERE coa.client_id = p_client_id
    AND coa.shift_code IS NOT NULL;

  -- Remove any configured fixed shift codes for this variable-shift client
  DELETE FROM public.client_shift_codes
  WHERE client_id = p_client_id;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 4. Unified Operating Model RPC + Backward-Compatible set_client_shift_type
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_client_operating_model(
  p_client_id uuid,
  p_shift_type text DEFAULT NULL,
  p_machine_type text DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller_id uuid;
  v_caller_role text;
  v_client record;
  v_next_shift_type text;
  v_next_machine_type text;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_caller_role FROM public.users WHERE id = v_caller_id;
  IF v_caller_role NOT IN ('super_admin', 'admin', 'manager') THEN
    RAISE EXCEPTION 'Not authorized to configure client operating model' USING ERRCODE = '42501';
  END IF;

  IF p_shift_type IS NULL AND p_machine_type IS NULL THEN
    RAISE EXCEPTION 'At least one operating model parameter (shift_type or machine_type) must be provided.' USING ERRCODE = '23514';
  END IF;

  IF p_shift_type IS NOT NULL AND p_shift_type NOT IN ('fixed', 'variable') THEN
    RAISE EXCEPTION 'Invalid shift type. Must be fixed or variable.' USING ERRCODE = '23514';
  END IF;

  IF p_machine_type IS NOT NULL AND p_machine_type NOT IN ('fixed', 'variable') THEN
    RAISE EXCEPTION 'Invalid machine type. Must be fixed or variable.' USING ERRCODE = '23514';
  END IF;

  SELECT id, company_name, shift_type, machine_type
  INTO v_client
  FROM public.clients
  WHERE id = p_client_id
  FOR UPDATE;

  IF v_client.id IS NULL THEN
    RAISE EXCEPTION 'Client not found' USING ERRCODE = 'P0002';
  END IF;

  v_next_shift_type := COALESCE(p_shift_type, COALESCE(v_client.shift_type, 'fixed'));
  v_next_machine_type := COALESCE(p_machine_type, COALESCE(v_client.machine_type, 'fixed'));

  UPDATE public.clients
  SET shift_type = v_next_shift_type,
      machine_type = v_next_machine_type,
      updated_at = NOW()
  WHERE id = p_client_id;

  IF v_next_shift_type = 'variable' AND COALESCE(v_client.shift_type, 'fixed') IS DISTINCT FROM 'variable' THEN
    PERFORM public.normalize_client_to_variable_shifts(p_client_id);
  END IF;

  INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, metadata, details, created_at)
  VALUES (
    v_caller_id,
    'client.operating_model_updated',
    'client',
    p_client_id::text,
    jsonb_build_object(
      'previous_shift_type', v_client.shift_type,
      'new_shift_type', v_next_shift_type,
      'previous_machine_type', v_client.machine_type,
      'new_machine_type', v_next_machine_type
    ),
    jsonb_build_object(
      'clientId', p_client_id,
      'clientName', v_client.company_name,
      'previousShiftType', v_client.shift_type,
      'newShiftType', v_next_shift_type,
      'previousMachineType', v_client.machine_type,
      'newMachineType', v_next_machine_type
    ),
    NOW()
  );

  RETURN jsonb_build_object(
    'success', true,
    'client_id', p_client_id,
    'shift_type', v_next_shift_type,
    'machine_type', v_next_machine_type
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.set_client_operating_model(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_client_operating_model(uuid, text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.set_client_shift_type(p_client_id uuid, p_shift_type text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  RETURN public.set_client_operating_model(p_client_id, p_shift_type, NULL);
END;
$function$;

-- ---------------------------------------------------------------------------
-- 5. Enhanced Client Directory Summary RPC (single-pass aggregate + modes)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_clients_directory_summary()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_result jsonb;
BEGIN
  SELECT jsonb_build_object(
    'total', COUNT(*)::bigint,
    'active', COUNT(*) FILTER (WHERE status = 'active' AND deleted_at IS NULL)::bigint,
    'inactive', COUNT(*) FILTER (WHERE status = 'inactive' OR deleted_at IS NOT NULL)::bigint,
    'fixed_shift_count', COUNT(*) FILTER (WHERE deleted_at IS NULL AND COALESCE(shift_type, 'fixed') = 'fixed')::bigint,
    'variable_shift_count', COUNT(*) FILTER (WHERE deleted_at IS NULL AND shift_type = 'variable')::bigint,
    'fixed_machine_count', COUNT(*) FILTER (WHERE deleted_at IS NULL AND COALESCE(machine_type, 'fixed') = 'fixed')::bigint,
    'variable_machine_count', COUNT(*) FILTER (WHERE deleted_at IS NULL AND machine_type = 'variable')::bigint,
    'quadrant_counts', jsonb_build_object(
      'fixed_fixed', COUNT(*) FILTER (WHERE deleted_at IS NULL AND COALESCE(machine_type, 'fixed') = 'fixed' AND COALESCE(shift_type, 'fixed') = 'fixed')::bigint,
      'variable_machine_fixed_shift', COUNT(*) FILTER (WHERE deleted_at IS NULL AND machine_type = 'variable' AND COALESCE(shift_type, 'fixed') = 'fixed')::bigint,
      'fixed_machine_variable_shift', COUNT(*) FILTER (WHERE deleted_at IS NULL AND COALESCE(machine_type, 'fixed') = 'fixed' AND shift_type = 'variable')::bigint,
      'variable_variable', COUNT(*) FILTER (WHERE deleted_at IS NULL AND machine_type = 'variable' AND shift_type = 'variable')::bigint
    ),
    'cities', COUNT(DISTINCT NULLIF(btrim(city), ''))::bigint,
    'cities_list', COALESCE(
      (
        SELECT jsonb_agg(city ORDER BY city ASC)
        FROM (
          SELECT DISTINCT btrim(city) AS city
          FROM public.clients
          WHERE deleted_at IS NULL AND city IS NOT NULL AND btrim(city) <> ''
        ) sub
      ),
      '[]'::jsonb
    ),
    'sites_count', (
      SELECT COUNT(*)::bigint FROM public.client_sites WHERE status = 'active' AND deleted_at IS NULL
    )::bigint
  )
  INTO v_result
  FROM public.clients;

  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_clients_directory_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_clients_directory_summary() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Single-Roundtrip Client Detail Overview RPC (eliminates N+1 queries)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_client_detail_overview(p_client_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_role text;
  v_client record;
  v_machine_stats record;
  v_site_count bigint := 0;
  v_log_stats record;
  v_active_oma_count bigint := 0;
  v_client_op_count bigint := 0;
  v_sup_count bigint := 0;
BEGIN
  IF p_client_id IS NULL THEN
    RETURN NULL;
  END IF;

  IF v_uid IS NOT NULL THEN
    SELECT u.role INTO v_role FROM public.users u WHERE u.id = v_uid;
    IF v_role NOT IN ('super_admin', 'admin', 'manager', 'hr', 'sales', 'supervisor', 'operator') THEN
      RAISE EXCEPTION 'Unauthorized to view client overview' USING ERRCODE = '42501';
    END IF;
    IF v_role IN ('supervisor', 'operator') AND NOT public.check_user_can_access_client(p_client_id, v_uid) THEN
      RAISE EXCEPTION 'Forbidden: no access to requested client' USING ERRCODE = '42501';
    END IF;
  END IF;

  SELECT
    c.id,
    c.client_id,
    c.code,
    c.company_name,
    c.contact_person,
    c.phone,
    c.gstin,
    c.pan_number,
    c.street,
    c.city,
    c.district,
    c.state,
    c.pincode,
    c.is_billing_address_different,
    c.billing_address,
    c.billing_city,
    c.billing_district,
    c.billing_state,
    c.billing_pincode,
    c.maintenance_allowance_minutes,
    COALESCE(c.shift_type, 'fixed') AS shift_type,
    COALESCE(c.machine_type, 'fixed') AS machine_type,
    c.status,
    c.deleted_at,
    c.created_at,
    c.updated_at
  INTO v_client
  FROM public.clients c
  WHERE c.id = p_client_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT
    COUNT(*)::bigint AS total_machines,
    COUNT(*) FILTER (WHERE status = 'rented')::bigint AS rented_machines,
    COUNT(*) FILTER (WHERE status IN ('active', 'rented'))::bigint AS active_machines
  INTO v_machine_stats
  FROM public.machines
  WHERE client_id = p_client_id;

  SELECT COUNT(*)::bigint
  INTO v_site_count
  FROM public.client_sites
  WHERE client_id = p_client_id AND deleted_at IS NULL;

  SELECT
    COUNT(*)::bigint AS log_count,
    COALESCE(ROUND(SUM(COALESCE(running_hours, 0))::numeric, 1), 0) AS total_running_hours
  INTO v_log_stats
  FROM public.machine_hour_logs
  WHERE client_id = p_client_id;

  SELECT COUNT(*)::bigint
  INTO v_active_oma_count
  FROM public.operator_machine_assignments oma
  JOIN public.machines m ON m.id = oma.machine_id
  WHERE m.client_id = p_client_id
    AND oma.is_active = true;

  SELECT COUNT(*)::bigint
  INTO v_client_op_count
  FROM public.client_operator_assignments coa
  WHERE coa.client_id = p_client_id
    AND coa.is_active = true;

  SELECT COUNT(*)::bigint
  INTO v_sup_count
  FROM public.client_supervisors cs
  WHERE cs.client_id = p_client_id;

  RETURN jsonb_build_object(
    'client', to_jsonb(v_client),
    'counts', jsonb_build_object(
      'machine_count', COALESCE(v_machine_stats.total_machines, 0),
      'rented_machine_count', COALESCE(v_machine_stats.rented_machines, 0),
      'active_machine_count', COALESCE(v_machine_stats.active_machines, 0),
      'site_count', COALESCE(v_site_count, 0),
      'log_count', COALESCE(v_log_stats.log_count, 0),
      'total_running_hours', COALESCE(v_log_stats.total_running_hours, 0),
      'active_assignment_count', COALESCE(v_active_oma_count, 0),
      'client_operator_count', COALESCE(v_client_op_count, 0),
      'supervisor_count', COALESCE(v_sup_count, 0)
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_client_detail_overview(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_client_detail_overview(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7. Update assign_client_operator_atomic (respect fixed vs variable shift)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assign_client_operator_atomic(
  p_client_id uuid,
  p_operator_id uuid,
  p_shift_code text DEFAULT NULL::text,
  p_shift_start_time time without time zone DEFAULT NULL::time without time zone,
  p_shift_end_time time without time zone DEFAULT NULL::time without time zone,
  p_assigned_by uuid DEFAULT NULL::uuid,
  p_notes text DEFAULT NULL::text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller_id uuid;
  v_caller record;
  v_client record;
  v_operator record;
  v_existing record;
  v_has_existing boolean := false;
  v_record public.client_operator_assignments;
  v_shift_code text;
  v_shift_start time;
  v_shift_end time;
  v_audit_meta jsonb;
BEGIN
  IF auth.uid() IS NOT NULL THEN
    v_caller_id := auth.uid();
  ELSIF (auth.role() = 'service_role' OR current_setting('request.jwt.claim.role', true) = 'service_role') THEN
    v_caller_id := p_assigned_by;
  ELSE
    RETURN jsonb_build_object('success', false, 'code', 'UNAUTHENTICATED', 'error', 'Authentication required.');
  END IF;

  IF v_caller_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'code', 'UNAUTHENTICATED', 'error', 'Caller identity required.');
  END IF;

  SELECT id, role, status INTO v_caller FROM public.users WHERE id = v_caller_id;
  IF NOT FOUND OR v_caller.status <> 'active' THEN
    RETURN jsonb_build_object('success', false, 'code', 'CALLER_INACTIVE', 'error', 'Caller account is not active.');
  END IF;

  IF v_caller.role NOT IN ('super_admin', 'admin', 'manager', 'supervisor') THEN
    RETURN jsonb_build_object('success', false, 'code', 'FORBIDDEN', 'error', 'Only super_admin, admin, manager, or supervisor can assign client operators.');
  END IF;

  SELECT id, company_name, code, deleted_at, COALESCE(shift_type, 'fixed') AS shift_type, COALESCE(machine_type, 'fixed') AS machine_type
  INTO v_client
  FROM public.clients WHERE id = p_client_id;

  IF NOT FOUND OR v_client.deleted_at IS NOT NULL THEN
    RETURN jsonb_build_object('success', false, 'code', 'CLIENT_NOT_FOUND', 'error', 'Client not found or archived.');
  END IF;

  SELECT id, full_name, role, status INTO v_operator
  FROM public.users WHERE id = p_operator_id;

  IF NOT FOUND OR v_operator.role <> 'operator' OR v_operator.status <> 'active' THEN
    RETURN jsonb_build_object('success', false, 'code', 'INVALID_OPERATOR', 'error', 'Selected user is not an active operator.');
  END IF;

  SELECT coa.id, coa.client_id, c.company_name INTO v_existing
  FROM public.client_operator_assignments coa
  JOIN public.clients c ON c.id = coa.client_id
  WHERE coa.operator_id = p_operator_id AND coa.is_active = TRUE
  LIMIT 1;
  v_has_existing := FOUND;

  IF v_has_existing AND v_existing.client_id <> p_client_id THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'OPERATOR_ALREADY_ASSIGNED',
      'error', format('%s is already assigned to %s. Remove that client assignment first.', v_operator.full_name, v_existing.company_name),
      'existing_client_id', v_existing.client_id,
      'existing_client_name', v_existing.company_name
    );
  END IF;

  v_shift_start := p_shift_start_time;
  v_shift_end := p_shift_end_time;

  IF v_client.shift_type = 'variable' THEN
    v_shift_code := NULL;
    v_shift_start := COALESCE(v_shift_start, '08:00:00'::time);
    v_shift_end := COALESCE(v_shift_end, '16:00:00'::time);
  ELSE
    v_shift_code := NULLIF(TRIM(REGEXP_REPLACE(COALESCE(p_shift_code, ''), '^shift\s*', '', 'i')), '');

    IF v_shift_code IS NOT NULL THEN
      SELECT sc.code, COALESCE(v_shift_start, sc.start_time), COALESCE(v_shift_end, sc.end_time)
      INTO v_shift_code, v_shift_start, v_shift_end
      FROM public.client_shift_codes sc
      WHERE sc.client_id = p_client_id
        AND sc.is_active = TRUE
        AND lower(trim(regexp_replace(sc.code, '^shift\s*', '', 'i')))
            = lower(trim(v_shift_code))
      LIMIT 1;

      IF NOT FOUND AND EXISTS (
        SELECT 1 FROM public.client_shift_codes sc
        WHERE sc.client_id = p_client_id AND sc.is_active = TRUE
      ) THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'INVALID_SHIFT_CODE',
          'error', format('Shift %s is not an active shift schedule on %s.', COALESCE(p_shift_code, ''), v_client.company_name)
        );
      END IF;
      v_shift_code := COALESCE(v_shift_code, NULLIF(TRIM(p_shift_code), ''));
    ELSE
      -- Fixed-shift clients assign a concrete fixed shift (default to first active configured shift)
      SELECT sc.code, COALESCE(v_shift_start, sc.start_time), COALESCE(v_shift_end, sc.end_time)
      INTO v_shift_code, v_shift_start, v_shift_end
      FROM public.client_shift_codes sc
      WHERE sc.client_id = p_client_id
        AND sc.is_active = TRUE
      ORDER BY sc.display_order ASC, sc.code ASC
      LIMIT 1;
      v_shift_code := COALESCE(v_shift_code, 'S1');
    END IF;

    v_shift_start := COALESCE(v_shift_start, '06:00:00'::time);
    v_shift_end := COALESCE(v_shift_end, '14:00:00'::time);
  END IF;

  IF v_has_existing THEN
    UPDATE public.client_operator_assignments
    SET shift_code = v_shift_code,
        shift_start_time = v_shift_start,
        shift_end_time = v_shift_end,
        notes = p_notes,
        valid_from = LEAST(valid_from, (NOW() AT TIME ZONE 'Asia/Kolkata')::date),
        is_active = TRUE,
        ended_at = NULL,
        updated_at = NOW()
    WHERE id = v_existing.id
    RETURNING * INTO v_record;
  ELSE
    INSERT INTO public.client_operator_assignments (
      client_id, operator_id, shift_code, shift_start_time, shift_end_time,
      valid_from, is_active, assigned_by, assigned_at, notes
    ) VALUES (
      p_client_id, p_operator_id, v_shift_code, v_shift_start, v_shift_end,
      (NOW() AT TIME ZONE 'Asia/Kolkata')::date, TRUE, v_caller_id, NOW(), p_notes
    )
    RETURNING * INTO v_record;
  END IF;

  v_audit_meta := jsonb_build_object(
    'clientId', p_client_id,
    'clientName', v_client.company_name,
    'clientCode', v_client.code,
    'operatorId', p_operator_id,
    'operatorName', v_operator.full_name,
    'assignmentId', v_record.id,
    'shiftCode', v_record.shift_code,
    'assignedBy', v_caller_id
  );

  INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, metadata, details, created_at)
  VALUES (v_caller_id, 'client.operator_assigned', 'client', p_client_id::text, v_audit_meta, v_audit_meta, NOW());

  RETURN jsonb_build_object(
    'success', TRUE,
    'id', v_record.id,
    'client_id', v_record.client_id,
    'operator_id', v_record.operator_id,
    'operator_name', v_operator.full_name,
    'shift_code', v_record.shift_code,
    'shift_start', v_record.shift_start_time::text,
    'shift_end', v_record.shift_end_time::text
  );
END;
$function$;

-- ---------------------------------------------------------------------------
-- 8. Unified Operator Machine & Client Access Helpers (RLS + RPC parity)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_user_can_access_client(p_client_id uuid, p_user_id uuid DEFAULT NULL::uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_role TEXT;
  v_uid UUID;
  v_today_ist DATE := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  v_uid := COALESCE(auth.uid(), p_user_id);
  IF v_uid IS NULL OR p_client_id IS NULL THEN
    RETURN FALSE;
  END IF;

  SELECT role INTO v_role FROM public.users WHERE id = v_uid;

  IF v_role IN ('super_admin', 'admin', 'manager', 'hr', 'sales') THEN
    RETURN TRUE;
  END IF;

  IF v_role = 'supervisor' THEN
    RETURN EXISTS (
      SELECT 1 FROM public.client_supervisors cs
      WHERE cs.client_id = p_client_id AND cs.supervisor_id = v_uid
    );
  END IF;

  IF v_role = 'operator' THEN
    RETURN (
      EXISTS (
        SELECT 1 FROM public.client_operator_assignments coa
        WHERE coa.client_id = p_client_id
          AND coa.operator_id = v_uid
          AND coa.is_active = true
          AND coa.valid_from <= v_today_ist
          AND (coa.valid_to IS NULL OR coa.valid_to >= v_today_ist)
      )
      OR EXISTS (
        SELECT 1 FROM public.machines m
        JOIN public.operator_machine_assignments oma ON oma.machine_id = m.id
        WHERE m.client_id = p_client_id
          AND oma.operator_id = v_uid
          AND oma.is_active = true
          AND oma.valid_from <= v_today_ist
          AND (oma.valid_to IS NULL OR oma.valid_to >= v_today_ist)
      )
      OR EXISTS (
        SELECT 1 FROM public.machines m
        WHERE m.client_id = p_client_id
          AND (m.current_operator_id = v_uid OR (m.operator_ids IS NOT NULL AND v_uid = ANY(m.operator_ids)))
      )
    );
  END IF;

  RETURN FALSE;
END;
$function$;

CREATE OR REPLACE FUNCTION public.check_user_can_access_client(p_client_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT public.check_user_can_access_client(p_client_id, auth.uid());
$function$;

CREATE OR REPLACE FUNCTION public.check_user_can_access_machine(p_machine_id uuid, p_user_id uuid DEFAULT NULL::uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_role        TEXT;
  v_uid         UUID;
  v_client_id   UUID;
  v_cur_sup     UUID;
  v_sup_ids     UUID[];
  v_cur_op      UUID;
  v_op_ids      UUID[];
  v_m_status    TEXT;
  v_m_health    TEXT;
  v_c_machine_type TEXT := 'fixed';
  v_today_ist   DATE;
BEGIN
  v_uid := COALESCE(p_user_id, auth.uid());
  IF v_uid IS NULL OR p_machine_id IS NULL THEN
    RETURN FALSE;
  END IF;

  SELECT role INTO v_role FROM public.users WHERE id = v_uid;
  IF v_role IS NULL THEN
    RETURN FALSE;
  END IF;

  IF v_role IN ('super_admin', 'admin', 'manager') THEN
    RETURN TRUE;
  END IF;
  IF v_role <> 'supervisor' AND v_role <> 'operator' THEN
    RETURN FALSE;
  END IF;

  SELECT m.client_id, m.current_supervisor_id, m.supervisor_ids, m.current_operator_id, m.operator_ids,
         m.status, COALESCE(m.health_status, 'active'), COALESCE(c.machine_type, 'fixed')
  INTO v_client_id, v_cur_sup, v_sup_ids, v_cur_op, v_op_ids, v_m_status, v_m_health, v_c_machine_type
  FROM public.machines m
  LEFT JOIN public.clients c ON c.id = m.client_id
  WHERE m.id = p_machine_id;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  IF v_role = 'supervisor' THEN
    RETURN (
      v_cur_sup = v_uid
      OR (v_sup_ids IS NOT NULL AND v_uid = ANY(v_sup_ids))
      OR (
        v_client_id IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM public.client_supervisors cs
          WHERE cs.client_id = v_client_id AND cs.supervisor_id = v_uid
        )
      )
    );
  END IF;

  v_today_ist := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;

  -- Direct active/date-valid assignment always grants access
  IF EXISTS (
    SELECT 1
    FROM public.operator_machine_assignments oma
    WHERE oma.machine_id = p_machine_id
      AND oma.operator_id = v_uid
      AND oma.is_active = true
      AND oma.valid_from <= v_today_ist
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_today_ist)
  ) THEN
    RETURN TRUE;
  END IF;

  -- Legacy direct machine fallback
  IF v_cur_op = v_uid OR (v_op_ids IS NOT NULL AND v_uid = ANY(v_op_ids)) THEN
    RETURN TRUE;
  END IF;

  -- Variable Machine client scope: any operational rented machine of assigned client
  IF v_c_machine_type = 'variable'
     AND v_client_id IS NOT NULL
     AND v_m_status = 'rented'
     AND v_m_health <> 'under_maintenance' THEN
    IF EXISTS (
      SELECT 1 FROM public.client_operator_assignments coa
      WHERE coa.client_id = v_client_id
        AND coa.operator_id = v_uid
        AND coa.is_active = true
        AND coa.valid_from <= v_today_ist
        AND (coa.valid_to IS NULL OR coa.valid_to >= v_today_ist)
    ) OR EXISTS (
      SELECT 1 FROM public.operator_machine_assignments oma2
      JOIN public.machines m2 ON m2.id = oma2.machine_id
      WHERE m2.client_id = v_client_id
        AND oma2.operator_id = v_uid
        AND oma2.is_active = true
        AND oma2.valid_from <= v_today_ist
        AND (oma2.valid_to IS NULL OR oma2.valid_to >= v_today_ist)
    ) THEN
      RETURN TRUE;
    END IF;
  END IF;

  RETURN FALSE;
END;
$function$;

CREATE OR REPLACE FUNCTION public.user_accessible_machine_ids(p_user_id uuid DEFAULT NULL::uuid)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH me AS (
    SELECT
      u.id,
      u.role,
      (NOW() AT TIME ZONE 'Asia/Kolkata')::date AS today_ist
    FROM public.users u
    WHERE u.id = COALESCE(p_user_id, auth.uid())
  )
  -- Supervisor scope
  SELECT m.id
  FROM public.machines m
  JOIN me ON TRUE
  WHERE me.role = 'supervisor'
    AND (
      m.current_supervisor_id = me.id
      OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[me.id])
      OR (
        m.client_id IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM public.client_supervisors cs
          WHERE cs.client_id = m.client_id
            AND cs.supervisor_id = me.id
        )
      )
    )
  UNION
  -- Operator direct assignment + variable-machine client scope
  SELECT m.id
  FROM public.machines m
  LEFT JOIN public.clients c ON c.id = m.client_id
  JOIN me ON TRUE
  WHERE me.role = 'operator'
    AND (
      EXISTS (
        SELECT 1
        FROM public.operator_machine_assignments oma
        WHERE oma.machine_id = m.id
          AND oma.operator_id = me.id
          AND oma.is_active = true
          AND oma.valid_from <= me.today_ist
          AND (oma.valid_to IS NULL OR oma.valid_to >= me.today_ist)
      )
      OR m.current_operator_id = me.id
      OR (m.operator_ids IS NOT NULL AND m.operator_ids @> ARRAY[me.id])
      OR (
        COALESCE(c.machine_type, 'fixed') = 'variable'
        AND m.status = 'rented'
        AND COALESCE(m.health_status, 'active') <> 'under_maintenance'
        AND m.client_id IS NOT NULL
        AND (
          EXISTS (
            SELECT 1 FROM public.client_operator_assignments coa
            WHERE coa.client_id = m.client_id
              AND coa.operator_id = me.id
              AND coa.is_active = true
              AND coa.valid_from <= me.today_ist
              AND (coa.valid_to IS NULL OR coa.valid_to >= me.today_ist)
          )
          OR EXISTS (
            SELECT 1 FROM public.operator_machine_assignments oma2
            JOIN public.machines m2 ON m2.id = oma2.machine_id
            WHERE m2.client_id = m.client_id
              AND oma2.operator_id = me.id
              AND oma2.is_active = true
              AND oma2.valid_from <= me.today_ist
              AND (oma2.valid_to IS NULL OR oma2.valid_to >= me.today_ist)
          )
        )
      )
    );
$function$;

CREATE OR REPLACE FUNCTION public.get_operator_assigned_machines(p_machine_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(
   id uuid, machine_id text, machine_name text, model text, serial_number text,
   manufacturer text, year_of_mfg integer, health_status text, status text,
   hour_meter numeric, client_id uuid, client_name text, client_code text,
   worksite_name text, worksite_city text, worksite_state text,
   site_supervisor_id uuid, site_supervisor_name text, shift_codes text
 )
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid UUID := auth.uid();
  v_role TEXT;
  v_today DATE := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: authentication is required to read assigned machinery.'
      USING ERRCODE = '42501';
  END IF;

  SELECT u.role INTO v_role FROM public.users u WHERE u.id = v_uid;

  IF v_role IS DISTINCT FROM 'operator' THEN
    RAISE EXCEPTION 'Unauthorized: the assigned-machine view is restricted to operators.'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH var_clients AS (
    SELECT DISTINCT coa.client_id, coa.shift_code
    FROM public.client_operator_assignments coa
    JOIN public.clients c ON c.id = coa.client_id
    WHERE coa.operator_id = v_uid
      AND coa.is_active = true
      AND coa.valid_from <= v_today
      AND (coa.valid_to IS NULL OR coa.valid_to >= v_today)
      AND COALESCE(c.machine_type, 'fixed') = 'variable'
    UNION
    SELECT DISTINCT m2.client_id, oma2.shift_code
    FROM public.operator_machine_assignments oma2
    JOIN public.machines m2 ON m2.id = oma2.machine_id
    JOIN public.clients c ON c.id = m2.client_id
    WHERE oma2.operator_id = v_uid
      AND oma2.is_active = true
      AND oma2.valid_from <= v_today
      AND (oma2.valid_to IS NULL OR oma2.valid_to >= v_today)
      AND COALESCE(c.machine_type, 'fixed') = 'variable'
  ),
  allowed AS (
    SELECT oma.machine_id, oma.shift_code
    FROM public.operator_machine_assignments oma
    WHERE oma.operator_id = v_uid
      AND oma.is_active = true
      AND oma.valid_from <= v_today
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_today)
    UNION ALL
    SELECT m2.id, NULL::text
    FROM public.machines m2
    WHERE (m2.current_operator_id = v_uid OR v_uid = ANY(m2.operator_ids))
      AND NOT EXISTS (
        SELECT 1
        FROM public.operator_machine_assignments oma2
        WHERE oma2.machine_id = m2.id
          AND oma2.operator_id = v_uid
          AND oma2.is_active = true
          AND oma2.valid_from <= v_today
          AND (oma2.valid_to IS NULL OR oma2.valid_to >= v_today)
      )
    UNION ALL
    SELECT mv.id, vc.shift_code
    FROM public.machines mv
    JOIN var_clients vc ON vc.client_id = mv.client_id
    WHERE mv.status = 'rented'
      AND COALESCE(mv.health_status, 'active') <> 'under_maintenance'
  ),
  targets AS (
    SELECT
      a.machine_id,
      string_agg(DISTINCT a.shift_code, ', ' ORDER BY a.shift_code) FILTER (WHERE a.shift_code IS NOT NULL) AS shift_codes
    FROM allowed a
    WHERE (p_machine_id IS NULL OR a.machine_id = p_machine_id)
    GROUP BY a.machine_id
  )
  SELECT
    m.id,
    m.machine_id,
    m.machine_name,
    m.model,
    m.serial_number,
    m.manufacturer,
    m.year_of_mfg,
    m.health_status,
    m.status,
    m.hour_meter,
    m.client_id,
    c.company_name::text AS client_name,
    c.code::text AS client_code,
    COALESCE(NULLIF(s.site_name, ''), NULLIF(c.company_name::text, '')) AS worksite_name,
    COALESCE(NULLIF(s.city, ''), c.city::text) AS worksite_city,
    COALESCE(st.name, c.state::text) AS worksite_state,
    sup.id AS site_supervisor_id,
    sup.full_name::text AS site_supervisor_name,
    t.shift_codes
  FROM targets t
  JOIN public.machines m ON m.id = t.machine_id
  LEFT JOIN public.clients c ON c.id = m.client_id
  LEFT JOIN public.client_sites s ON s.id = m.site_id
  LEFT JOIN public.states st ON st.id = s.state_id
  LEFT JOIN public.users sup ON sup.id = m.current_supervisor_id
  ORDER BY m.machine_id;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 9. Update _get_operator_entry_context_impl (Strict 2x2 Matrix Enforcement)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._get_operator_entry_context_impl(
  p_operator_id uuid DEFAULT NULL::uuid,
  p_target_date date DEFAULT NULL::date,
  p_machine_id uuid DEFAULT NULL::uuid
)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_today_ist                date;
  v_target_date              date;
  v_operator_id              uuid;
  v_assigned_machine_id      uuid;
  v_assignment_id            uuid;
  v_oma_shift_start          time;
  v_oma_shift_end            time;
  v_oma_shift_code           text;
  v_client_assignment_id     uuid;
  v_coa_shift_code           text;
  v_coa_shift_start          time;
  v_coa_shift_end            time;
  v_assigned_shift_codes     jsonb := '[]'::jsonb;
  v_assigned_shifts          jsonb := '[]'::jsonb;
  v_assigned_machines        jsonb := '[]'::jsonb;
  v_variable_client_ids      uuid[] := '{}'::uuid[];
  v_has_any_oma              boolean := false;

  v_op_id                    uuid;
  v_op_name                  text;
  v_op_role                  text;
  v_op_shift_start           time;
  v_op_shift_end             time;
  v_is_privileged            boolean := false;

  v_site_machines            jsonb := '[]'::jsonb;

  v_active_machine_id        uuid;
  v_m_id                     uuid;
  v_m_code                   text;
  v_m_model                  text;
  v_m_serial                 text;
  v_m_hmr                    numeric;
  v_m_client_id              uuid;
  v_m_site_id                uuid;
  v_m_status                 text;

  v_ass_m_id                 uuid;
  v_ass_m_code               text;
  v_ass_m_model              text;
  v_ass_m_serial             text;
  v_ass_m_hmr                numeric;

  v_c_id                     uuid;
  v_c_name                   text;
  v_c_site                   text;
  v_c_shift_type             text := 'fixed';
  v_c_machine_type           text := 'fixed';

  v_last_hmr                 numeric;
  v_last_log                 jsonb;
  v_shift_codes              jsonb := '[]'::jsonb;
  v_today_logged_shift_codes text[] := '{}'::text[];
  v_today_logs               jsonb := '[]'::jsonb;
  v_has_standby_today        boolean := false;
BEGIN
  v_today_ist := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_target_date := COALESCE(p_target_date, v_today_ist);
  v_operator_id := COALESCE(p_operator_id, auth.uid());

  IF v_operator_id IS NULL THEN
    RETURN jsonb_build_object(
      'target_date', v_target_date,
      'operator', NULL,
      'machine', NULL,
      'assigned_machine', NULL,
      'client', NULL,
      'client_shift_type', 'fixed',
      'client_machine_type', 'fixed',
      'site_machines', '[]'::jsonb,
      'last_hmr', 0,
      'last_log', NULL,
      'shift_codes', '[]'::jsonb,
      'assignment_id', NULL,
      'assigned_shift_code', NULL,
      'assigned_shift_codes', '[]'::jsonb,
      'assigned_shifts', '[]'::jsonb,
      'assigned_machines', '[]'::jsonb,
      'today_logged_shift_codes', '[]'::jsonb,
      'today_logs', '[]'::jsonb,
      'has_standby_today', false
    );
  END IF;

  SELECT u.id, u.full_name, u.role, u.shift_start_time, u.shift_end_time
  INTO v_op_id, v_op_name, v_op_role, v_op_shift_start, v_op_shift_end
  FROM public.users u
  WHERE u.id = v_operator_id;

  IF v_op_id IS NULL THEN
    RETURN jsonb_build_object(
      'target_date', v_target_date,
      'operator', NULL,
      'machine', NULL,
      'assigned_machine', NULL,
      'client', NULL,
      'client_shift_type', 'fixed',
      'client_machine_type', 'fixed',
      'site_machines', '[]'::jsonb,
      'last_hmr', 0,
      'last_log', NULL,
      'shift_codes', '[]'::jsonb,
      'assignment_id', NULL,
      'assigned_shift_code', NULL,
      'assigned_shift_codes', '[]'::jsonb,
      'assigned_shifts', '[]'::jsonb,
      'assigned_machines', '[]'::jsonb,
      'today_logged_shift_codes', '[]'::jsonb,
      'today_logs', '[]'::jsonb,
      'has_standby_today', false
    );
  END IF;

  v_is_privileged := (v_op_role IN ('super_admin', 'admin', 'manager', 'supervisor'));

  -- Direct machine-level assignments on target date
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'assignment_id', oma.id,
      'machine_id', oma.machine_id,
      'machine_code', m.machine_id,
      'client_shift_type', COALESCE(c.shift_type, 'fixed'),
      'client_machine_type', COALESCE(c.machine_type, 'fixed'),
      'shift_code', CASE WHEN COALESCE(c.shift_type, 'fixed') = 'variable' THEN NULL ELSE oma.shift_code END,
      'shift_start', CASE WHEN COALESCE(c.shift_type, 'fixed') = 'variable' THEN NULL ELSE to_char(oma.shift_start_time, 'HH12:MI AM') END,
      'shift_end', CASE WHEN COALESCE(c.shift_type, 'fixed') = 'variable' THEN NULL ELSE to_char(oma.shift_end_time, 'HH12:MI AM') END,
      'raw_shift_start', CASE WHEN COALESCE(c.shift_type, 'fixed') = 'variable' THEN NULL ELSE oma.shift_start_time::text END,
      'raw_shift_end', CASE WHEN COALESCE(c.shift_type, 'fixed') = 'variable' THEN NULL ELSE oma.shift_end_time::text END
    )
    ORDER BY oma.shift_start_time ASC, COALESCE(oma.shift_code, '') ASC
  ), '[]'::jsonb)
  INTO v_assigned_shifts
  FROM public.operator_machine_assignments oma
  JOIN public.machines m ON m.id = oma.machine_id
  LEFT JOIN public.clients c ON c.id = m.client_id
  WHERE oma.operator_id = v_operator_id
    AND (oma.is_active = true OR v_target_date < v_today_ist)
    AND oma.valid_from <= v_target_date
    AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date);

  v_has_any_oma := (jsonb_array_length(v_assigned_shifts) > 0);

  -- Clients where operator holds variable-machine access on target date (or currently active)
  SELECT COALESCE(array_agg(DISTINCT cid) FILTER (WHERE cid IS NOT NULL), '{}'::uuid[])
  INTO v_variable_client_ids
  FROM (
    SELECT m.client_id AS cid
    FROM public.operator_machine_assignments oma
    JOIN public.machines m ON m.id = oma.machine_id
    JOIN public.clients c ON c.id = m.client_id
    WHERE oma.operator_id = v_operator_id
      AND COALESCE(c.machine_type, 'fixed') = 'variable'
      AND (
        (oma.valid_from <= v_target_date AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date) AND (oma.is_active = true OR v_target_date < v_today_ist))
        OR (oma.is_active = true AND oma.valid_from <= v_today_ist AND (oma.valid_to IS NULL OR oma.valid_to >= v_today_ist))
      )
    UNION
    SELECT coa.client_id AS cid
    FROM public.client_operator_assignments coa
    JOIN public.clients c ON c.id = coa.client_id
    WHERE coa.operator_id = v_operator_id
      AND COALESCE(c.machine_type, 'fixed') = 'variable'
      AND (
        (coa.valid_from <= v_target_date AND (coa.valid_to IS NULL OR coa.valid_to >= v_target_date) AND (coa.is_active = true OR v_target_date < v_today_ist))
        OR (coa.is_active = true AND coa.valid_from <= v_today_ist AND (coa.valid_to IS NULL OR coa.valid_to >= v_today_ist))
      )
  ) scoped_var_clients;

  SELECT oma.machine_id
  INTO v_assigned_machine_id
  FROM public.operator_machine_assignments oma
  WHERE oma.operator_id = v_operator_id
    AND (oma.is_active = true OR v_target_date < v_today_ist)
    AND oma.valid_from <= v_target_date
    AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date)
  ORDER BY oma.valid_from DESC, oma.assigned_at DESC
  LIMIT 1;

  IF v_assigned_machine_id IS NULL AND NOT v_has_any_oma THEN
    SELECT m.id INTO v_assigned_machine_id
    FROM public.machines m
    WHERE (m.current_operator_id = v_operator_id OR (m.operator_ids IS NOT NULL AND v_operator_id = ANY(m.operator_ids)))
      AND COALESCE(m.health_status, 'active') <> 'under_maintenance'
    ORDER BY m.updated_at DESC
    LIMIT 1;
  END IF;

  IF v_assigned_machine_id IS NOT NULL THEN
    SELECT m.id, m.machine_id, m.model, m.serial_number, m.hour_meter
    INTO v_ass_m_id, v_ass_m_code, v_ass_m_model, v_ass_m_serial, v_ass_m_hmr
    FROM public.machines m
    WHERE m.id = v_assigned_machine_id;
  END IF;

  -- Build selectable machines:
  --  - Privileged callers see operational rented machines
  --  - Operators see:
  --      * For FIXED machine clients: ONLY directly assigned machines (never unrostered client units)
  --      * For VARIABLE machine clients: ALL operational rented machines of that client
  IF v_is_privileged THEN
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'id', m.id,
        'machine_id', m.machine_id,
        'model', m.model,
        'serial_number', m.serial_number,
        'hour_meter', m.hour_meter,
        'status', m.status,
        'client_id', m.client_id,
        'site_id', m.site_id,
        'client_name', c.company_name,
        'client_shift_type', COALESCE(c.shift_type, 'fixed'),
        'client_machine_type', COALESCE(c.machine_type, 'fixed'),
        'site_name', COALESCE(cs.site_name, c.company_name),
        'site_city', COALESCE(cs.city, c.city, '')
      )
      ORDER BY m.machine_id ASC
    ), '[]'::jsonb)
    INTO v_site_machines
    FROM public.machines m
    JOIN public.clients c ON c.id = m.client_id
    LEFT JOIN public.client_sites cs ON cs.id = m.site_id
    WHERE m.status = 'rented'
      AND m.client_id IS NOT NULL
      AND COALESCE(m.health_status, 'active') <> 'under_maintenance';
  ELSE
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'id', m.id,
        'machine_id', m.machine_id,
        'model', m.model,
        'serial_number', m.serial_number,
        'hour_meter', m.hour_meter,
        'status', m.status,
        'client_id', m.client_id,
        'site_id', m.site_id,
        'client_name', c.company_name,
        'client_shift_type', COALESCE(c.shift_type, 'fixed'),
        'client_machine_type', COALESCE(c.machine_type, 'fixed'),
        'site_name', COALESCE(cs.site_name, c.company_name),
        'site_city', COALESCE(cs.city, c.city, '')
      )
      ORDER BY m.machine_id ASC
    ), '[]'::jsonb)
    INTO v_site_machines
    FROM public.machines m
    LEFT JOIN public.clients c ON c.id = m.client_id
    LEFT JOIN public.client_sites cs ON cs.id = m.site_id
    WHERE COALESCE(m.health_status, 'active') <> 'under_maintenance'
      AND (
        -- Direct supervisor-assigned equipment (required for fixed-machine clients)
        EXISTS (
          SELECT 1 FROM public.operator_machine_assignments oma
          WHERE oma.machine_id = m.id
            AND oma.operator_id = v_operator_id
            AND (oma.is_active = true OR v_target_date < v_today_ist)
            AND oma.valid_from <= v_target_date
            AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date)
        )
        OR (
          NOT v_has_any_oma
          AND (m.current_operator_id = v_operator_id OR (m.operator_ids IS NOT NULL AND v_operator_id = ANY(m.operator_ids)))
        )
        -- Variable-machine client scope: any operational rented machine of that client
        OR (
          m.status = 'rented'
          AND m.client_id IS NOT NULL
          AND m.client_id = ANY(v_variable_client_ids)
        )
      );
  END IF;

  -- Direct assigned_machines summary (distinct OMA machines)
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', m.id,
      'machine_id', m.machine_id,
      'model', m.model,
      'serial_number', m.serial_number,
      'client_id', m.client_id,
      'client_shift_type', COALESCE(c.shift_type, 'fixed'),
      'client_machine_type', COALESCE(c.machine_type, 'fixed')
    )
    ORDER BY m.machine_id ASC
  ), '[]'::jsonb)
  INTO v_assigned_machines
  FROM (
    SELECT DISTINCT oma.machine_id
    FROM public.operator_machine_assignments oma
    WHERE oma.operator_id = v_operator_id
      AND (oma.is_active = true OR v_target_date < v_today_ist)
      AND oma.valid_from <= v_target_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date)
  ) sub
  JOIN public.machines m ON m.id = sub.machine_id
  LEFT JOIN public.clients c ON c.id = m.client_id;

  -- Validate requested p_machine_id strictly against allowed scope
  IF p_machine_id IS NOT NULL THEN
    IF v_is_privileged AND EXISTS (SELECT 1 FROM public.machines WHERE id = p_machine_id) THEN
      v_active_machine_id := p_machine_id;
    ELSIF EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_site_machines) elem
      WHERE (elem->>'id')::uuid = p_machine_id
    ) THEN
      v_active_machine_id := p_machine_id;
    END IF;
  END IF;

  IF v_active_machine_id IS NULL THEN
    IF v_ass_m_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_site_machines) elem
      WHERE (elem->>'id')::uuid = v_ass_m_id
    ) THEN
      v_active_machine_id := v_ass_m_id;
    ELSE
      SELECT (elem->>'id')::uuid
      INTO v_active_machine_id
      FROM jsonb_array_elements(v_site_machines) elem
      LIMIT 1;
    END IF;
  END IF;

  IF v_active_machine_id IS NOT NULL THEN
    SELECT m.id, m.machine_id, m.model, m.serial_number, m.hour_meter, m.client_id, m.site_id, m.status
    INTO v_m_id, v_m_code, v_m_model, v_m_serial, v_m_hmr, v_m_client_id, v_m_site_id, v_m_status
    FROM public.machines m
    WHERE m.id = v_active_machine_id;

    SELECT oma.id, oma.shift_start_time, oma.shift_end_time, oma.shift_code
    INTO v_assignment_id, v_oma_shift_start, v_oma_shift_end, v_oma_shift_code
    FROM public.operator_machine_assignments oma
    WHERE oma.operator_id = v_operator_id
      AND oma.machine_id = v_active_machine_id
      AND (oma.is_active = true OR v_target_date < v_today_ist)
      AND oma.valid_from <= v_target_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date)
    ORDER BY oma.valid_from DESC, oma.assigned_at DESC
    LIMIT 1;

    -- Fetch client-level assignment for this client (used on variable-machine clients & telemetry)
    IF v_m_client_id IS NOT NULL THEN
      SELECT coa.id, coa.shift_start_time, coa.shift_end_time, coa.shift_code
      INTO v_client_assignment_id, v_coa_shift_start, v_coa_shift_end, v_coa_shift_code
      FROM public.client_operator_assignments coa
      WHERE coa.operator_id = v_operator_id
        AND coa.client_id = v_m_client_id
        AND (
          (coa.valid_from <= v_target_date AND (coa.valid_to IS NULL OR coa.valid_to >= v_target_date) AND (coa.is_active = true OR v_target_date < v_today_ist))
          OR (coa.is_active = true AND coa.valid_from <= v_today_ist AND (coa.valid_to IS NULL OR coa.valid_to >= v_today_ist))
        )
      ORDER BY coa.valid_from DESC, coa.assigned_at DESC
      LIMIT 1;

      SELECT c.id, c.company_name,
             COALESCE(c.shift_type, 'fixed'),
             COALESCE(c.machine_type, 'fixed'),
             COALESCE(
               NULLIF(cs.site_name, ''),
               NULLIF(TRIM(CONCAT_WS(', ',
                 NULLIF(c.street, ''),
                 NULLIF(c.city, ''),
                 NULLIF(c.district, ''),
                 NULLIF(c.state, '')
               )), ''),
               'Base Yard'
             )
      INTO v_c_id, v_c_name, v_c_shift_type, v_c_machine_type, v_c_site
      FROM public.clients c
      LEFT JOIN public.client_sites cs ON cs.id = v_m_site_id
      WHERE c.id = v_m_client_id;

      IF v_c_shift_type = 'fixed' THEN
        SELECT COALESCE(
          jsonb_agg(
            jsonb_build_object(
              'id', sc.id,
              'client_id', sc.client_id,
              'code', sc.code,
              'name', sc.name,
              'start_time', to_char(sc.start_time, 'HH12:MI AM'),
              'end_time', to_char(sc.end_time, 'HH12:MI AM'),
              'raw_start_time', sc.start_time::text,
              'raw_end_time', sc.end_time::text,
              'crosses_midnight', sc.crosses_midnight,
              'scheduled_minutes', sc.scheduled_minutes,
              'normal_minutes', sc.normal_minutes,
              'default_ot_minutes', sc.scheduled_minutes - sc.normal_minutes
            ) ORDER BY sc.display_order ASC, sc.code ASC
          ),
          '[]'::jsonb
        )
        INTO v_shift_codes
        FROM public.client_shift_codes sc
        WHERE sc.client_id = v_m_client_id AND sc.is_active = true;
      ELSE
        v_shift_codes := '[]'::jsonb;
      END IF;
    END IF;

    -- Resolve assigned shift code(s) for FIXED SHIFT clients strictly
    IF v_c_shift_type = 'fixed' THEN
      SELECT COALESCE(jsonb_agg(DISTINCT oma.shift_code) FILTER (WHERE oma.shift_code IS NOT NULL), '[]'::jsonb)
      INTO v_assigned_shift_codes
      FROM public.operator_machine_assignments oma
      WHERE oma.operator_id = v_operator_id
        AND oma.machine_id = v_active_machine_id
        AND (oma.is_active = true OR v_target_date < v_today_ist)
        AND oma.valid_from <= v_target_date
        AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date);

      -- On variable-machine clients, when an operator switches to another client machine
      -- without a machine-specific OMA row on that unit, preserve their assigned client fixed shift:
      -- first from client_operator_assignments.shift_code, else from any active OMA shift_code on that client.
      IF (v_assigned_shift_codes IS NULL OR jsonb_array_length(v_assigned_shift_codes) = 0)
         AND v_c_machine_type = 'variable' THEN
        IF NULLIF(TRIM(v_coa_shift_code), '') IS NOT NULL THEN
          v_assigned_shift_codes := jsonb_build_array(NULLIF(TRIM(v_coa_shift_code), ''));
          v_oma_shift_code := COALESCE(v_oma_shift_code, v_coa_shift_code);
          v_oma_shift_start := COALESCE(v_oma_shift_start, v_coa_shift_start);
          v_oma_shift_end := COALESCE(v_oma_shift_end, v_coa_shift_end);
        ELSE
          SELECT COALESCE(jsonb_agg(DISTINCT oma2.shift_code) FILTER (WHERE oma2.shift_code IS NOT NULL), '[]'::jsonb)
          INTO v_assigned_shift_codes
          FROM public.operator_machine_assignments oma2
          JOIN public.machines m2 ON m2.id = oma2.machine_id
          WHERE oma2.operator_id = v_operator_id
            AND m2.client_id = v_m_client_id
            AND (
              (oma2.valid_from <= v_target_date AND (oma2.valid_to IS NULL OR oma2.valid_to >= v_target_date) AND (oma2.is_active = true OR v_target_date < v_today_ist))
              OR (oma2.is_active = true AND oma2.valid_from <= v_today_ist AND (oma2.valid_to IS NULL OR oma2.valid_to >= v_today_ist))
            );

          IF jsonb_array_length(v_assigned_shift_codes) > 0 AND v_oma_shift_code IS NULL THEN
            v_oma_shift_code := v_assigned_shift_codes->>0;
            SELECT oma2.shift_start_time, oma2.shift_end_time
            INTO v_oma_shift_start, v_oma_shift_end
            FROM public.operator_machine_assignments oma2
            JOIN public.machines m2 ON m2.id = oma2.machine_id
            WHERE oma2.operator_id = v_operator_id
              AND m2.client_id = v_m_client_id
              AND oma2.shift_code = v_oma_shift_code
              AND (
                (oma2.valid_from <= v_target_date AND (oma2.valid_to IS NULL OR oma2.valid_to >= v_target_date) AND (oma2.is_active = true OR v_target_date < v_today_ist))
                OR (oma2.is_active = true AND oma2.valid_from <= v_today_ist AND (oma2.valid_to IS NULL OR oma2.valid_to >= v_today_ist))
              )
            ORDER BY oma2.valid_from DESC
            LIMIT 1;
          END IF;
        END IF;
      END IF;
    ELSE
      v_assigned_shift_codes := '[]'::jsonb;
      v_oma_shift_code := NULL;
    END IF;

    SELECT jsonb_build_object(
      'id', mhl.id,
      'log_date', mhl.log_date,
      'start_meter', COALESCE(mhl.start_meter, 0),
      'end_meter', COALESCE(mhl.end_meter, 0),
      'start_time', mhl.start_time,
      'end_time', mhl.end_time,
      'running_hours', COALESCE(mhl.running_hours, GREATEST(0, ROUND((mhl.end_meter - mhl.start_meter) * 10) / 10)),
      'normal_working_hours', COALESCE(mhl.normal_working_hours, 8),
      'overtime_hours', COALESCE(mhl.overtime_hours, 0),
      'shift', CASE WHEN v_c_shift_type = 'variable' THEN NULL ELSE mhl.shift END,
      'shift_code', CASE WHEN v_c_shift_type = 'variable' THEN NULL ELSE mhl.shift_code END,
      'is_breakdown', COALESCE(mhl.is_breakdown, false),
      'breakdown_duration', mhl.breakdown_duration,
      'is_standby', COALESCE(mhl.is_standby, false),
      'standby_reason', mhl.standby_reason,
      'operator_id', mhl.operator_id,
      'operator_name', COALESCE(u.full_name, 'Operator'),
      'entered_by', mhl.entered_by,
      'entered_by_name', COALESCE(u_entered.full_name, u.full_name, 'Operator'),
      'entry_source', COALESCE(mhl.entry_source, 'operator')
    ), mhl.end_meter
    INTO v_last_log, v_last_hmr
    FROM public.machine_hour_logs mhl
    LEFT JOIN public.users u ON u.id = mhl.operator_id
    LEFT JOIN public.users u_entered ON u_entered.id = mhl.entered_by
    WHERE mhl.machine_id = v_active_machine_id
      AND mhl.log_date <= v_target_date
      AND mhl.end_meter IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = mhl.id)
      AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = mhl.id AND r.status = 'rejected')
    ORDER BY mhl.log_date DESC, mhl.created_at DESC
    LIMIT 1;

    IF v_last_hmr IS NULL THEN
      v_last_hmr := COALESCE(v_m_hmr, 0);
    END IF;

    SELECT
      CASE
        WHEN v_c_shift_type = 'variable' THEN '{}'::text[]
        ELSE COALESCE(array_agg(mhl.shift_code) FILTER (WHERE mhl.shift_code IS NOT NULL), '{}'::text[])
      END,
      COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'id', mhl.id,
            'shift_code', CASE WHEN v_c_shift_type = 'variable' THEN NULL ELSE mhl.shift_code END,
            'start_meter', mhl.start_meter,
            'end_meter', mhl.end_meter,
            'running_hours', mhl.running_hours,
            'start_time', mhl.start_time,
            'end_time', mhl.end_time,
            'is_breakdown', mhl.is_breakdown,
            'is_standby', COALESCE(mhl.is_standby, false),
            'standby_reason', mhl.standby_reason
          ) ORDER BY mhl.start_time ASC
        ),
        '[]'::jsonb
      ),
      COALESCE(bool_or(mhl.is_standby), false)
    INTO v_today_logged_shift_codes, v_today_logs, v_has_standby_today
    FROM public.machine_hour_logs mhl
    WHERE mhl.machine_id = v_active_machine_id
      AND mhl.log_date = v_target_date
      AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = mhl.id)
      AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = mhl.id AND r.status = 'rejected');
  END IF;

  IF v_c_shift_type = 'variable' THEN
    v_shift_codes := '[]'::jsonb;
  ELSIF (v_shift_codes IS NULL OR jsonb_array_length(v_shift_codes) = 0) AND v_m_client_id IS NULL THEN
    v_shift_codes := '[
      {"code": "S1", "name": "Shift S1 (Morning)", "start_time": "06:00 AM", "end_time": "02:00 PM", "raw_start_time": "06:00:00", "raw_end_time": "14:00:00", "crosses_midnight": false, "scheduled_minutes": 480, "normal_minutes": 480, "default_ot_minutes": 0},
      {"code": "S2", "name": "Shift S2 (Evening)", "start_time": "02:00 PM", "end_time": "10:00 PM", "raw_start_time": "14:00:00", "raw_end_time": "22:00:00", "crosses_midnight": false, "scheduled_minutes": 480, "normal_minutes": 480, "default_ot_minutes": 0},
      {"code": "S3", "name": "Shift S3 (Night)", "start_time": "10:00 PM", "end_time": "06:00 AM", "raw_start_time": "22:00:00", "raw_end_time": "06:00:00", "crosses_midnight": true, "scheduled_minutes": 480, "normal_minutes": 480, "default_ot_minutes": 0}
    ]'::jsonb;
  END IF;

  IF v_c_shift_type = 'fixed' AND v_oma_shift_start IS NOT NULL AND v_oma_shift_end IS NOT NULL THEN
    v_op_shift_start := v_oma_shift_start;
    v_op_shift_end := v_oma_shift_end;
  END IF;

  RETURN jsonb_build_object(
    'target_date', v_target_date,
    'operator', jsonb_build_object(
      'id', v_op_id,
      'name', v_op_name,
      'role', v_op_role,
      'shift_code', CASE WHEN v_c_shift_type = 'variable' THEN NULL ELSE v_oma_shift_code END,
      'shift_name', CASE
        WHEN v_c_shift_type = 'variable' THEN NULL
        WHEN v_oma_shift_code IS NOT NULL THEN 'Shift ' || v_oma_shift_code
        ELSE 'Standard Shift'
      END,
      'shift_start', CASE WHEN v_c_shift_type = 'variable' THEN NULL ELSE COALESCE(to_char(v_op_shift_start, 'HH12:MI AM'), '06:00 AM') END,
      'shift_end', CASE WHEN v_c_shift_type = 'variable' THEN NULL ELSE COALESCE(to_char(v_op_shift_end, 'HH12:MI AM'), '02:00 PM') END,
      'raw_shift_start', CASE WHEN v_c_shift_type = 'variable' THEN NULL ELSE COALESCE(v_op_shift_start::text, '06:00:00') END,
      'raw_shift_end', CASE WHEN v_c_shift_type = 'variable' THEN NULL ELSE COALESCE(v_op_shift_end::text, '14:00:00') END
    ),
    'machine', CASE WHEN v_m_id IS NOT NULL THEN jsonb_build_object(
      'id', v_m_id,
      'machine_id', v_m_code,
      'model', v_m_model,
      'serial_number', v_m_serial,
      'hour_meter', v_m_hmr,
      'status', v_m_status,
      'client_id', v_m_client_id,
      'site_id', v_m_site_id
    ) ELSE NULL END,
    'assigned_machine', CASE WHEN v_ass_m_id IS NOT NULL THEN jsonb_build_object(
      'id', v_ass_m_id,
      'machine_id', v_ass_m_code,
      'model', v_ass_m_model,
      'serial_number', v_ass_m_serial,
      'hour_meter', v_ass_m_hmr
    ) ELSE NULL END,
    'client', CASE WHEN v_c_id IS NOT NULL THEN jsonb_build_object(
      'id', v_c_id,
      'company_name', v_c_name,
      'site', v_c_site,
      'shift_type', v_c_shift_type,
      'machine_type', v_c_machine_type
    ) ELSE NULL END,
    'client_shift_type', v_c_shift_type,
    'client_machine_type', v_c_machine_type,
    'site_machines', v_site_machines,
    'last_hmr', COALESCE(v_last_hmr, 0),
    'last_log', v_last_log,
    'shift_codes', v_shift_codes,
    'assignment_id', v_assignment_id,
    'client_assignment_id', v_client_assignment_id,
    'client_assignment', CASE WHEN v_client_assignment_id IS NOT NULL THEN jsonb_build_object(
      'id', v_client_assignment_id,
      'client_id', v_m_client_id,
      'shift_code', CASE WHEN v_c_shift_type = 'variable' THEN NULL ELSE v_coa_shift_code END,
      'shift_start', CASE WHEN v_c_shift_type = 'variable' THEN NULL ELSE COALESCE(to_char(v_coa_shift_start, 'HH12:MI AM'), '06:00 AM') END,
      'shift_end', CASE WHEN v_c_shift_type = 'variable' THEN NULL ELSE COALESCE(to_char(v_coa_shift_end, 'HH12:MI AM'), '02:00 PM') END,
      'raw_shift_start', CASE WHEN v_c_shift_type = 'variable' THEN NULL ELSE v_coa_shift_start::text END,
      'raw_shift_end', CASE WHEN v_c_shift_type = 'variable' THEN NULL ELSE v_coa_shift_end::text END
    ) ELSE NULL END,
    'assigned_shift_code', CASE WHEN v_c_shift_type = 'variable' THEN NULL ELSE v_oma_shift_code END,
    'assigned_shift_codes', v_assigned_shift_codes,
    'assigned_shifts', v_assigned_shifts,
    'assigned_machines', v_assigned_machines,
    'today_logged_shift_codes', to_jsonb(v_today_logged_shift_codes),
    'today_logs', v_today_logs,
    'has_standby_today', v_has_standby_today
  );
END;
$function$;

-- ---------------------------------------------------------------------------
-- 10. Update submit_operator_hour_log_atomic (Strict 2x2 Matrix Enforcement)
-- ---------------------------------------------------------------------------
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
  p_overtime_hours numeric DEFAULT 0,
  p_normal_working_hours numeric DEFAULT 8,
  p_is_breakdown boolean DEFAULT false,
  p_breakdown_start_time text DEFAULT NULL::text,
  p_breakdown_end_time text DEFAULT NULL::text,
  p_breakdown_duration text DEFAULT NULL::text,
  p_breakdown_hours numeric DEFAULT 0,
  p_shift text DEFAULT NULL::text,
  p_machine_condition text DEFAULT 'good'::text,
  p_location text DEFAULT NULL::text,
  p_remarks text DEFAULT NULL::text,
  p_idempotency_key text DEFAULT NULL::text,
  p_entered_by uuid DEFAULT NULL::uuid,
  p_assignment_id uuid DEFAULT NULL::uuid,
  p_is_standby boolean DEFAULT false,
  p_standby_reason text DEFAULT NULL::text,
  p_standby_minutes integer DEFAULT 0,
  p_replaces_log_id uuid DEFAULT NULL::uuid
)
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

  -- Actor-claim integrity: a signed-in caller cannot impersonate another actor.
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

  -- Operator machine allocation & client scope authorization check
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
      -- Variable machine client: direct assignment OR any rented operational machine of assigned client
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

  -- Fixed-shift assignment lookup & strict operator shift validation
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

      -- On variable-machine + fixed-shift clients, check client-level shift or same-client OMA shift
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

    -- Lock shift schedule window to configured client_shift_codes on fixed-shift operator entry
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
      v_normal_hours := v_duration_hours;
      v_ot_hours := 0;
    ELSE
      v_ot_basis := 'stored';
      v_normal_hours := COALESCE(p_normal_working_hours, 8);
      v_ot_hours := COALESCE(p_overtime_hours, 0);
    END IF;
  END IF;

  -- Duplicate & cross-machine conflict checks (Fixed-shift clients)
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

    -- Same operator cannot log the exact same fixed shift on two different machines on the same date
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
  RETURNING id INTO v_log_id;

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

-- ---------------------------------------------------------------------------
-- 11. Defense-in-Depth Table Trigger for Direct machine_hour_logs Inserts
-- ---------------------------------------------------------------------------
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
    -- Privileged supervisor/manager/admin callers bypass operator locks (RLS enforces their scope)
    IF v_caller_role IN ('super_admin', 'admin', 'manager', 'supervisor') THEN
      RETURN NEW;
    END IF;
  ELSE
    -- Service-role backfill / seed writes with non-operator source bypass operator locks
    IF COALESCE(NEW.entry_source, 'operator') <> 'operator' THEN
      RETURN NEW;
    END IF;
  END IF;

  -- Apply strict 2x2 enforcement for operator self-entries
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

DROP TRIGGER IF EXISTS trg_enforce_operator_client_matrix ON public.machine_hour_logs;
CREATE TRIGGER trg_enforce_operator_client_matrix
  BEFORE INSERT ON public.machine_hour_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_enforce_operator_client_matrix();

-- ---------------------------------------------------------------------------
-- 12. Update get_operator_dashboard (include client_machine_type + coa fallback)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_operator_dashboard(p_operator_id uuid DEFAULT NULL::uuid, p_include_alerts boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid;
  v_role text;
  v_oid uuid;
  v_op_name text;
  v_machine_id uuid;
  v_machine_code text;
  v_machine_model text;
  v_machine_serial text;
  v_client_id uuid;
  v_client_name text;
  v_client_site text;
  v_client_shift_type text := 'fixed';
  v_client_machine_type text := 'fixed';
  v_shift_start time;
  v_shift_end time;
  v_assigned_shifts jsonb := '[]'::jsonb;
  v_assigned_count int := 0;
  v_submitted_count int := 0;
  v_total_running_today numeric := 0;
  v_last_hmr numeric;
  v_has_log_today boolean := false;
  v_alerts jsonb := '[]'::jsonb;
  v_today date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NOT NULL THEN
    SELECT u.role::text INTO v_role FROM public.users u WHERE u.id = v_uid;
    IF v_role IS NULL OR v_role <> ALL (ARRAY['super_admin', 'admin', 'manager', 'supervisor', 'hr', 'operator']) THEN
      RAISE EXCEPTION 'get_operator_dashboard: caller role is not permitted to read this dashboard'
        USING ERRCODE = '42501';
    END IF;
  ELSIF COALESCE(auth.role(), '') NOT IN ('', 'service_role') THEN
    RAISE EXCEPTION 'get_operator_dashboard: authenticated identity required'
      USING ERRCODE = '42501';
  END IF;

  v_oid := COALESCE(p_operator_id, auth.uid());

  IF v_uid IS NOT NULL AND v_oid IS DISTINCT FROM v_uid AND v_role NOT IN ('super_admin','admin') THEN
    IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = v_oid AND u.supervisor_id = v_uid)
       AND NOT EXISTS (SELECT 1 FROM public.user_supervisors us WHERE us.user_id = v_oid AND us.supervisor_id = v_uid) THEN
      RAISE EXCEPTION 'get_operator_dashboard: caller may not read another operator''s dashboard'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  SELECT u.full_name, u.shift_start_time, u.shift_end_time
  INTO v_op_name, v_shift_start, v_shift_end
  FROM public.users u WHERE u.id = v_oid;

  IF v_op_name IS NULL THEN
    RETURN jsonb_build_object(
      'operator', NULL, 'machine', NULL, 'client', NULL,
      'today', jsonb_build_object('entryStatus', 'pending', 'lastHmr', NULL, 'submittedCount', 0, 'totalAssignedCount', 0, 'totalRunningHoursToday', 0),
      'shift', jsonb_build_object('start', '', 'end', ''),
      'assigned_shifts', '[]'::jsonb,
      'alerts', '[]'::jsonb
    );
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.machine_hour_logs mhl
    WHERE mhl.operator_id = v_oid AND mhl.log_date = v_today
  ) INTO v_has_log_today;

  SELECT oma.machine_id, oma.shift_start_time, oma.shift_end_time
  INTO v_machine_id, v_shift_start, v_shift_end
  FROM public.operator_machine_assignments oma
  WHERE oma.operator_id = v_oid AND oma.is_active = true
  ORDER BY oma.assigned_at DESC
  LIMIT 1;

  IF v_machine_id IS NULL THEN
    SELECT m.id
    INTO v_machine_id
    FROM public.machines m
    WHERE m.current_operator_id = v_oid
       OR v_oid = ANY(m.operator_ids)
    ORDER BY m.updated_at DESC
    LIMIT 1;
  END IF;

  -- Fallback for variable-machine operators assigned at client level
  IF v_machine_id IS NULL THEN
    SELECT coa.client_id, coa.shift_start_time, coa.shift_end_time
    INTO v_client_id, v_shift_start, v_shift_end
    FROM public.client_operator_assignments coa
    JOIN public.clients c ON c.id = coa.client_id
    WHERE coa.operator_id = v_oid
      AND coa.is_active = true
      AND COALESCE(c.machine_type, 'fixed') = 'variable'
    ORDER BY coa.assigned_at DESC
    LIMIT 1;

    IF v_client_id IS NOT NULL THEN
      SELECT m.id INTO v_machine_id
      FROM public.machines m
      WHERE m.client_id = v_client_id
        AND m.status = 'rented'
        AND COALESCE(m.health_status, 'active') <> 'under_maintenance'
      ORDER BY m.machine_id ASC
      LIMIT 1;
    END IF;
  END IF;

  IF v_machine_id IS NOT NULL THEN
    SELECT m.machine_id, m.model, m.serial_number, COALESCE(m.client_id, v_client_id)
    INTO v_machine_code, v_machine_model, v_machine_serial, v_client_id
    FROM public.machines m WHERE m.id = v_machine_id;

    IF v_client_id IS NULL THEN
      SELECT mhl.client_id
      INTO v_client_id
      FROM public.machine_hour_logs mhl
      WHERE mhl.machine_id = v_machine_id AND mhl.client_id IS NOT NULL
      ORDER BY mhl.log_date DESC, mhl.created_at DESC
      LIMIT 1;
    END IF;

    IF v_client_id IS NOT NULL THEN
      SELECT c.company_name,
             COALESCE(c.shift_type, 'fixed'),
             COALESCE(c.machine_type, 'fixed'),
             COALESCE(
               NULLIF(TRIM(CONCAT_WS(', ',
                 NULLIF(c.street, ''),
                 NULLIF(c.city, ''),
                 NULLIF(c.district, ''),
                 NULLIF(c.state, '')
               )), ''),
               c.city,
               'Site Location'
             )
      INTO v_client_name, v_client_shift_type, v_client_machine_type, v_client_site
      FROM public.clients c WHERE c.id = v_client_id;
    END IF;

    WITH todays_logs AS MATERIALIZED (
      SELECT mhl.id, mhl.machine_id, mhl.shift_code, mhl.shift, mhl.created_at,
             mhl.running_hours, mhl.end_meter
      FROM public.machine_hour_logs mhl
      WHERE mhl.operator_id = v_oid
        AND mhl.log_date = v_today
    )
    SELECT
      COALESCE(jsonb_agg(
        jsonb_build_object(
          'code', shift_roster.shift_code,
          'name', shift_roster.shift_name,
          'start_time', shift_roster.formatted_start,
          'end_time', shift_roster.formatted_end,
          'raw_start_time', shift_roster.raw_start::text,
          'raw_end_time', shift_roster.raw_end::text,
          'crosses_midnight', shift_roster.crosses_midnight,
          'is_logged_today', shift_roster.today_log_id IS NOT NULL,
          'running_hours_today', COALESCE(shift_roster.today_running_hours, 0),
          'end_meter_today', shift_roster.today_end_meter
        ) ORDER BY shift_roster.raw_start ASC
      ), '[]'::jsonb),
      (count(*))::int,
      (count(*) FILTER (WHERE shift_roster.today_log_id IS NOT NULL))::int,
      COALESCE(sum(shift_roster.today_running_hours), 0)::numeric
    INTO v_assigned_shifts, v_assigned_count, v_submitted_count, v_total_running_today
    FROM (
      SELECT
        oma.shift_code,
        CASE WHEN v_client_shift_type = 'variable' THEN 'Variable Hours' ELSE COALESCE(sc.name, 'Shift ' || oma.shift_code) END AS shift_name,
        CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE to_char(COALESCE(oma.shift_start_time, sc.start_time), 'HH12:MI AM') END AS formatted_start,
        CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE to_char(COALESCE(oma.shift_end_time, sc.end_time), 'HH12:MI AM') END AS formatted_end,
        COALESCE(oma.shift_start_time, sc.start_time) AS raw_start,
        COALESCE(oma.shift_end_time, sc.end_time) AS raw_end,
        COALESCE(oma.crosses_midnight, sc.crosses_midnight, false) AS crosses_midnight,
        today_log.id AS today_log_id,
        today_log.running_hours AS today_running_hours,
        today_log.end_meter AS today_end_meter
      FROM public.operator_machine_assignments oma
      LEFT JOIN public.client_shift_codes sc
        ON sc.client_id = v_client_id AND sc.code = oma.shift_code AND sc.is_active = true
      LEFT JOIN LATERAL (
        SELECT t.id, t.running_hours, t.end_meter
        FROM todays_logs t
        WHERE t.machine_id = v_machine_id
          AND (
            v_client_shift_type = 'variable'
            OR t.shift_code = oma.shift_code
            OR t.shift ILIKE '%' || oma.shift_code || '%'
          )
        ORDER BY t.created_at DESC
        LIMIT 1
      ) today_log ON true
      WHERE oma.operator_id = v_oid
        AND oma.machine_id = v_machine_id
        AND oma.is_active = true
    ) shift_roster;
  END IF;

  SELECT end_meter INTO v_last_hmr
  FROM public.machine_hour_logs
  WHERE operator_id = v_oid
  ORDER BY log_date DESC, created_at DESC
  LIMIT 1;

  IF v_last_hmr IS NULL AND v_machine_id IS NOT NULL THEN
    SELECT hour_meter INTO v_last_hmr FROM public.machines WHERE id = v_machine_id;
  END IF;

  IF p_include_alerts THEN
    IF v_assigned_count > 0 THEN
      IF v_submitted_count = v_assigned_count THEN
        v_alerts := v_alerts || jsonb_build_object(
          'id', 'entry-submitted',
          'severity', 'success',
          'title', 'All Shifts Submitted Today',
          'description', format('All %s assigned shifts (%sh total running) recorded for today.', v_assigned_count, v_total_running_today),
          'actionUrl', '/operations?tab=history'
        );
      ELSIF v_submitted_count > 0 THEN
        v_alerts := v_alerts || jsonb_build_object(
          'id', 'entry-partial',
          'severity', 'warning',
          'title', format('%s of %s Shifts Logged', v_submitted_count, v_assigned_count),
          'description', format('Recorded %sh so far. Remember to submit remaining assigned shift(s).', v_total_running_today),
          'actionUrl', '/operations'
        );
      ELSE
        v_alerts := v_alerts || jsonb_build_object(
          'id', 'entry-pending',
          'severity', 'warning',
          'title', 'Shift Logs Pending',
          'description', format('You have %s assigned shifts pending submission today.', v_assigned_count),
          'actionUrl', '/operations'
        );
      END IF;
    ELSE
      IF v_has_log_today THEN
        v_alerts := v_alerts || jsonb_build_object(
          'id', 'entry-submitted',
          'severity', 'success',
          'title', 'Today''s Log Submitted',
          'description', 'Daily shift running hours are recorded. Click to view your log.',
          'actionUrl', '/operations?tab=history'
        );
      ELSE
        v_alerts := v_alerts || jsonb_build_object(
          'id', 'entry-pending',
          'severity', 'warning',
          'title', 'Today''s Log Pending',
          'description', 'Daily running hours have not been submitted for today.',
          'actionUrl', '/operations'
        );
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'operator', jsonb_build_object('id', v_oid, 'name', v_op_name),
    'machine', CASE WHEN v_machine_id IS NOT NULL THEN
      jsonb_build_object(
        'id', v_machine_id,
        'name', COALESCE(v_machine_code, ''),
        'model', COALESCE(v_machine_model, ''),
        'serialNumber', COALESCE(v_machine_serial, '')
      )
    ELSE NULL END,
    'client', CASE WHEN v_client_id IS NOT NULL THEN
      jsonb_build_object(
        'id', v_client_id,
        'name', COALESCE(v_client_name, ''),
        'site', COALESCE(v_client_site, ''),
        'shift_type', v_client_shift_type,
        'machine_type', v_client_machine_type
      )
    ELSE NULL END,
    'today', jsonb_build_object(
      'entryStatus', CASE
        WHEN v_assigned_count > 0 AND v_submitted_count = v_assigned_count THEN 'submitted'
        WHEN v_submitted_count > 0 THEN 'partial'
        WHEN v_assigned_count = 0 AND v_has_log_today THEN 'submitted'
        ELSE 'pending'
      END,
      'lastHmr', v_last_hmr,
      'submittedCount', v_submitted_count,
      'totalAssignedCount', v_assigned_count,
      'totalRunningHoursToday', v_total_running_today
    ),
    'shift', jsonb_build_object(
      'start', COALESCE(v_shift_start::text, ''),
      'end', COALESCE(v_shift_end::text, '')
    ),
    'assigned_shifts', v_assigned_shifts,
    'alerts', CASE WHEN p_include_alerts THEN v_alerts ELSE '[]'::jsonb END
  );
END;
$function$;

-- ---------------------------------------------------------------------------
-- 13. Attach client_machine_type to get_today_shift_monitor_page rows (0 extra scan)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_today_shift_monitor_page(
  p_actor_id uuid,
  p_log_date date DEFAULT CURRENT_DATE,
  p_search text DEFAULT NULL::text,
  p_status text DEFAULT 'all'::text,
  p_client_id uuid DEFAULT NULL::uuid,
  p_shift_code text DEFAULT NULL::text,
  p_sort text DEFAULT 'default'::text,
  p_page integer DEFAULT 1,
  p_page_size integer DEFAULT 12
)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
DECLARE
  v_today_ist date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_target_date date;
  v_page int;
  v_page_size int;
  v_offset int;
  v_status text;
  v_search text;
  v_shift text;
BEGIN
  PERFORM public.assert_operations_actor(p_actor_id);

  v_target_date := COALESCE(p_log_date, v_today_ist);
  v_page := GREATEST(1, COALESCE(p_page, 1));
  v_page_size := GREATEST(1, LEAST(100, COALESCE(p_page_size, 12)));
  v_offset := (v_page - 1) * v_page_size;
  v_status := LOWER(COALESCE(NULLIF(BTRIM(COALESCE(p_status, '')), ''), 'all'));
  v_search := NULLIF(BTRIM(COALESCE(p_search, '')), '');
  v_shift := NULLIF(UPPER(TRIM(REGEXP_REPLACE(COALESCE(p_shift_code, ''), '^shift\s*', '', 'i'))), '');

  RETURN (
    WITH day AS MATERIALIZED (
      SELECT *
      FROM public._get_today_shift_log_monitor_impl(
        p_actor_id, v_target_date, NULL, p_client_id, NULL, 'default'
      )
    ),
    summary AS (
      SELECT jsonb_build_object(
        'total', COUNT(*),
        'entered', COUNT(*) FILTER (WHERE d.status = 'entered'),
        'pending', COUNT(*) FILTER (WHERE d.status = 'pending'),
        'unassigned', COUNT(*) FILTER (WHERE d.status = 'unassigned'),
        'breakdown', COUNT(*) FILTER (WHERE d.machine_health_status = 'breakdown'),
        'maintenance', COUNT(*) FILTER (
          WHERE d.machine_health_status = 'under_maintenance'
             OR d.machine_status = 'under_maintenance'
        )
      ) AS s
      FROM day d
    ),
    filtered AS MATERIALIZED (
      SELECT d.*, (COUNT(*) OVER ())::int AS total_count
      FROM day d
      WHERE (
        v_search IS NULL
        OR d.operator_name ILIKE '%' || v_search || '%'
        OR COALESCE(d.operator_phone, '') ILIKE '%' || v_search || '%'
        OR COALESCE(d.operator_employee_id, '') ILIKE '%' || v_search || '%'
        OR d.machine_code ILIKE '%' || v_search || '%'
        OR COALESCE(d.machine_serial_number, '') ILIKE '%' || v_search || '%'
        OR COALESCE(d.machine_model, '') ILIKE '%' || v_search || '%'
        OR COALESCE(d.client_name, '') ILIKE '%' || v_search || '%'
        OR COALESCE(d.client_code, '') ILIKE '%' || v_search || '%'
        OR COALESCE(d.client_city, '') ILIKE '%' || v_search || '%'
        OR COALESCE(d.site_name, '') ILIKE '%' || v_search || '%'
      )
      AND (
        v_shift IS NULL
        OR (v_shift = 'VARIABLE' AND d.client_shift_type = 'variable' AND d.shift_code IS NULL)
        OR UPPER(TRIM(REGEXP_REPLACE(COALESCE(d.shift_code, ''), '^shift\s*', '', 'i'))) = v_shift
      )
      AND (
        v_status = 'all'
        OR (v_status = 'breakdown' AND d.machine_health_status = 'breakdown')
        OR (
          v_status = 'maintenance'
          AND (
            d.machine_health_status = 'under_maintenance'
            OR d.machine_status = 'under_maintenance'
          )
        )
        OR (v_status IN ('entered', 'pending', 'unassigned') AND d.status = v_status)
      )
    ),
    paged AS (
      SELECT f.*
      FROM filtered f
      ORDER BY
        CASE WHEN p_sort = 'time_desc' THEN f.shift_start ELSE NULL END DESC NULLS LAST,
        CASE WHEN p_sort = 'time_asc' THEN f.shift_start ELSE NULL END ASC NULLS LAST,
        CASE WHEN p_sort = 'machine_asc' THEN f.machine_code ELSE NULL END ASC,
        CASE WHEN p_sort = 'machine_desc' THEN f.machine_code ELSE NULL END DESC,
        CASE
          WHEN p_sort = 'default' AND f.log_id IS NOT NULL THEN 3
          WHEN p_sort = 'default' AND f.machine_health_status IN ('breakdown', 'under_maintenance') THEN 0
          WHEN p_sort = 'default' AND f.operator_id IS NULL THEN 1
          WHEN p_sort = 'default' THEN 2
          ELSE 0
        END,
        f.shift_start ASC NULLS LAST,
        f.machine_code,
        f.shift_code NULLS LAST
      OFFSET v_offset
      LIMIT v_page_size
    )
    SELECT jsonb_build_object(
      'summary', COALESCE(
        (SELECT s FROM summary),
        '{"total": 0, "entered": 0, "pending": 0, "unassigned": 0, "breakdown": 0, "maintenance": 0}'::jsonb
      ),
      'rows', COALESCE(
        (
          SELECT jsonb_agg(
            (to_jsonb(p) - 'total_count')
            || jsonb_build_object('client_machine_type', COALESCE(c.machine_type, 'fixed'))
          )
          FROM paged p
          LEFT JOIN public.clients c ON c.id = p.client_id
        ),
        '[]'::jsonb
      ),
      'total_count', COALESCE((SELECT total_count FROM filtered LIMIT 1), 0),
      'has_more', (v_offset + v_page_size) < COALESCE((SELECT total_count FROM filtered LIMIT 1), 0),
      'page', v_page,
      'page_size', v_page_size
    )
  );
END;
$function$;

COMMIT;
