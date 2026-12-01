-- Migration 259: Client-level operator assignments (parallel with machine-level assignments)
-- Target: Development Database (vlmxciuogczumumrwyot)
--
-- Business rules implemented here:
--   * An operator may hold at most ONE active client assignment at a time (DB-enforced).
--   * A client-assigned operator may enter a shift on ANY rented machine of that client.
--   * Existing machine-level operator_machine_assignments keep working unchanged (parallel mode).
--   * Machine-level assignment can therefore be retired later without changing operator entry.

-- ---------------------------------------------------------------------------
-- 1. Client operator assignments table
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.client_operator_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  operator_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  shift_code TEXT NULL,
  shift_start_time TIME NOT NULL DEFAULT '06:00:00'::time,
  shift_end_time TIME NOT NULL DEFAULT '14:00:00'::time,
  valid_from DATE NOT NULL DEFAULT ((NOW() AT TIME ZONE 'Asia/Kolkata')::date),
  valid_to DATE NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  assigned_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ NULL,
  notes TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT client_operator_assignments_shift_window CHECK (shift_start_time <> shift_end_time),
  CONSTRAINT client_operator_assignments_date_window CHECK (valid_to IS NULL OR valid_to >= valid_from)
);

-- One operator can only be actively assigned to a single client at a time
CREATE UNIQUE INDEX IF NOT EXISTS uq_client_operator_assignments_one_active_client
  ON public.client_operator_assignments (operator_id)
  WHERE is_active = TRUE;

CREATE INDEX IF NOT EXISTS idx_client_operator_assignments_client_id
  ON public.client_operator_assignments (client_id);

CREATE INDEX IF NOT EXISTS idx_client_operator_assignments_operator_id
  ON public.client_operator_assignments (operator_id);

CREATE INDEX IF NOT EXISTS idx_client_operator_assignments_active_client
  ON public.client_operator_assignments (client_id, operator_id)
  WHERE is_active = TRUE;

DROP TRIGGER IF EXISTS trg_client_operator_assignments_updated_at ON public.client_operator_assignments;
CREATE TRIGGER trg_client_operator_assignments_updated_at
  BEFORE UPDATE ON public.client_operator_assignments
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

-- Validation: only active operators, only live clients, no future start dates
CREATE OR REPLACE FUNCTION public.validate_client_operator_assignment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_role text;
  v_status text;
BEGIN
  SELECT role, status INTO v_role, v_status FROM public.users WHERE id = NEW.operator_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Operator % does not exist', NEW.operator_id USING ERRCODE = '23503';
  END IF;

  IF v_role <> 'operator' THEN
    RAISE EXCEPTION 'User % is not an operator (role: %)', NEW.operator_id, v_role USING ERRCODE = '23514';
  END IF;

  IF v_status <> 'active' THEN
    RAISE EXCEPTION 'Operator % is not active (status: %)', NEW.operator_id, v_status USING ERRCODE = '23514';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.clients c
    WHERE c.id = NEW.client_id AND c.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Client % does not exist or is archived', NEW.client_id USING ERRCODE = '23503';
  END IF;

  IF NEW.valid_from > (NOW() AT TIME ZONE 'Asia/Kolkata')::date THEN
    RAISE EXCEPTION 'valid_from cannot be in the future' USING ERRCODE = '23514';
  END IF;

  IF NEW.is_active THEN
    NEW.ended_at := NULL;
  ELSIF NEW.ended_at IS NULL THEN
    NEW.ended_at := NOW();
  END IF;

  NEW.updated_at := NOW();
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_validate_client_operator_assignment ON public.client_operator_assignments;
CREATE TRIGGER trg_validate_client_operator_assignment
  BEFORE INSERT OR UPDATE ON public.client_operator_assignments
  FOR EACH ROW EXECUTE FUNCTION public.validate_client_operator_assignment();

-- ---------------------------------------------------------------------------
-- 2. Backfill client-level assignments from existing active machine assignments
--    (parallel mode bridge; one client per operator - the most recent assignment wins)
-- ---------------------------------------------------------------------------
DO $backfill$
DECLARE
  v_today date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  IF EXISTS (SELECT 1 FROM public.client_operator_assignments WHERE is_active = TRUE) THEN
    RETURN;
  END IF;

  INSERT INTO public.client_operator_assignments (
    client_id, operator_id, shift_code, shift_start_time, shift_end_time,
    valid_from, is_active, assigned_by, assigned_at, notes
  )
  SELECT DISTINCT ON (oma.operator_id)
    m.client_id,
    oma.operator_id,
    NULLIF(TRIM(oma.shift_code), ''),
    COALESCE(oma.shift_start_time, '06:00:00'::time),
    COALESCE(oma.shift_end_time, '14:00:00'::time),
    v_today,
    TRUE,
    oma.assigned_by,
    oma.assigned_at,
    'Backfilled from machine-level assignment'
  FROM public.operator_machine_assignments oma
  JOIN public.machines m ON m.id = oma.machine_id
  JOIN public.users u ON u.id = oma.operator_id
  JOIN public.clients c ON c.id = m.client_id
  WHERE oma.is_active = TRUE
    AND oma.valid_from <= v_today
    AND (oma.valid_to IS NULL OR oma.valid_to >= v_today)
    AND m.client_id IS NOT NULL
    AND c.deleted_at IS NULL
    AND u.role = 'operator'
    AND u.status = 'active'
  ORDER BY oma.operator_id, oma.assigned_at DESC NULLS LAST, oma.valid_from DESC
  ON CONFLICT DO NOTHING;
END;
$backfill$;

-- ---------------------------------------------------------------------------
-- 3. RLS policies (mirror client_supervisors)
-- ---------------------------------------------------------------------------
ALTER TABLE public.client_operator_assignments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "client_operator_assignments_select_policy" ON public.client_operator_assignments;
CREATE POLICY "client_operator_assignments_select_policy" ON public.client_operator_assignments
  FOR SELECT TO authenticated
  USING (
    ((SELECT current_user_role()) = ANY (ARRAY['super_admin', 'admin', 'manager', 'hr']))
    OR operator_id = auth.uid()
    OR (
      (SELECT current_user_role()) = 'supervisor'
      AND (SELECT public.check_user_can_access_client(auth.uid(), client_id))
    )
  );

DROP POLICY IF EXISTS "client_operator_assignments_manage_policy" ON public.client_operator_assignments;
CREATE POLICY "client_operator_assignments_manage_policy" ON public.client_operator_assignments
  FOR ALL TO authenticated
  USING (
    (SELECT current_user_role()) = ANY (ARRAY['super_admin', 'admin', 'manager', 'supervisor'])
  )
  WITH CHECK (
    (SELECT current_user_role()) = ANY (ARRAY['super_admin', 'admin', 'manager', 'supervisor'])
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.client_operator_assignments TO authenticated;
GRANT ALL ON public.client_operator_assignments TO service_role;
REVOKE ALL ON public.client_operator_assignments FROM anon;

-- ---------------------------------------------------------------------------
-- 4. Atomic assign RPC (one client at a time)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assign_client_operator_atomic(
  p_client_id uuid,
  p_operator_id uuid,
  p_shift_code text DEFAULT NULL,
  p_shift_start_time time DEFAULT NULL,
  p_shift_end_time time DEFAULT NULL,
  p_assigned_by uuid DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_caller_id uuid;
  v_caller record;
  v_client record;
  v_operator record;
  v_existing record;
  v_has_existing boolean := false;
  v_record public.client_operator_assignments;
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

  SELECT id, company_name, code, deleted_at INTO v_client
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
  IF v_shift_start IS NULL OR v_shift_end IS NULL THEN
    IF NULLIF(TRIM(p_shift_code), '') IS NOT NULL THEN
      SELECT sc.start_time, sc.end_time INTO v_shift_start, v_shift_end
      FROM public.client_shift_codes sc
      WHERE sc.client_id = p_client_id
        AND sc.is_active = TRUE
        AND lower(trim(regexp_replace(sc.code, '^shift\s*', '', 'i')))
            = lower(trim(regexp_replace(p_shift_code, '^shift\s*', '', 'i')))
      LIMIT 1;
    END IF;
    v_shift_start := COALESCE(v_shift_start, '06:00:00'::time);
    v_shift_end := COALESCE(v_shift_end, '14:00:00'::time);
  END IF;

  IF v_has_existing THEN
    UPDATE public.client_operator_assignments
    SET shift_code = NULLIF(TRIM(p_shift_code), ''),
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
      p_client_id, p_operator_id, NULLIF(TRIM(p_shift_code), ''), v_shift_start, v_shift_end,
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
  VALUES (v_caller_id, 'client.operator_assigned', 'client', p_client_id, v_audit_meta, v_audit_meta, NOW());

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
-- 5. Atomic remove RPC
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.remove_client_operator_atomic(
  p_assignment_id uuid,
  p_removed_by uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_caller_id uuid;
  v_caller record;
  v_assignment record;
  v_client record;
  v_operator record;
  v_today date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_audit_meta jsonb;
BEGIN
  IF auth.uid() IS NOT NULL THEN
    v_caller_id := auth.uid();
  ELSIF (auth.role() = 'service_role' OR current_setting('request.jwt.claim.role', true) = 'service_role') THEN
    v_caller_id := p_removed_by;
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
    RETURN jsonb_build_object('success', false, 'code', 'FORBIDDEN', 'error', 'Only super_admin, admin, manager, or supervisor can remove client operators.');
  END IF;

  SELECT coa.id, coa.client_id, coa.operator_id, coa.is_active INTO v_assignment
  FROM public.client_operator_assignments coa
  WHERE coa.id = p_assignment_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'code', 'NOT_FOUND', 'error', 'Client operator assignment not found.');
  END IF;

  IF v_assignment.is_active = FALSE THEN
    RETURN jsonb_build_object('success', TRUE, 'id', v_assignment.id, 'already_inactive', TRUE);
  END IF;

  SELECT id, company_name, code INTO v_client FROM public.clients WHERE id = v_assignment.client_id;
  SELECT id, full_name INTO v_operator FROM public.users WHERE id = v_assignment.operator_id;

  UPDATE public.client_operator_assignments
  SET is_active = FALSE,
      ended_at = NOW(),
      valid_to = LEAST(COALESCE(valid_to, v_today), v_today),
      updated_at = NOW()
  WHERE id = p_assignment_id;

  v_audit_meta := jsonb_build_object(
    'clientId', v_assignment.client_id,
    'clientName', COALESCE(v_client.company_name, 'Unknown'),
    'operatorId', v_assignment.operator_id,
    'operatorName', COALESCE(v_operator.full_name, 'Unknown'),
    'assignmentId', v_assignment.id,
    'removedBy', v_caller_id
  );

  INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, metadata, details, created_at)
  VALUES (v_caller_id, 'client.operator_removed', 'client', v_assignment.client_id, v_audit_meta, v_audit_meta, NOW());

  RETURN jsonb_build_object(
    'success', TRUE,
    'id', v_assignment.id,
    'client_id', v_assignment.client_id,
    'operator_id', v_assignment.operator_id
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.assign_client_operator_atomic(uuid, uuid, text, time, time, uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.remove_client_operator_atomic(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_client_operator_atomic(uuid, uuid, text, time, time, uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.remove_client_operator_atomic(uuid, uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Authoritative RPCs (full replacement of migration 258 versions)
--    Client-level assignments are UNIONed into the operator's client scope and
--    accepted as a valid authorization source for shift submission.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.submit_operator_hour_log_atomic(p_machine_id uuid, p_operator_id uuid, p_client_id uuid DEFAULT NULL::uuid, p_shift_code text DEFAULT NULL::text, p_log_date date DEFAULT NULL::date, p_end_date date DEFAULT NULL::date, p_start_datetime timestamp with time zone DEFAULT NULL::timestamp with time zone, p_end_datetime timestamp with time zone DEFAULT NULL::timestamp with time zone, p_start_meter numeric DEFAULT 0, p_end_meter numeric DEFAULT 0, p_start_time text DEFAULT NULL::text, p_end_time text DEFAULT NULL::text, p_overtime_hours numeric DEFAULT 0, p_normal_working_hours numeric DEFAULT 8, p_is_breakdown boolean DEFAULT false, p_breakdown_start_time text DEFAULT NULL::text, p_breakdown_end_time text DEFAULT NULL::text, p_breakdown_duration text DEFAULT NULL::text, p_breakdown_hours numeric DEFAULT 0, p_shift text DEFAULT NULL::text, p_machine_condition text DEFAULT 'good'::text, p_location text DEFAULT NULL::text, p_remarks text DEFAULT NULL::text, p_idempotency_key text DEFAULT NULL::text, p_entered_by uuid DEFAULT NULL::uuid, p_assignment_id uuid DEFAULT NULL::uuid, p_is_standby boolean DEFAULT false, p_standby_reason text DEFAULT NULL::text, p_standby_minutes integer DEFAULT 0, p_replaces_log_id uuid DEFAULT NULL::uuid)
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
  v_client_shift_type      TEXT := 'fixed';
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
  v_normal_hours           NUMERIC;
  v_ot_hours               NUMERIC := COALESCE(p_overtime_hours, 0);
  v_ot_basis               TEXT := 'stored';
  v_caller_role            TEXT;
  v_breakdown_minutes      INTEGER;
  v_maintenance_minutes    INTEGER;
  v_assigned_shift_codes   TEXT[];
  v_is_assisted_override   BOOLEAN := false;
  v_existing_machine_log   RECORD;
  v_existing_op_log        RECORD;
  v_resolved_assignment_id UUID;
  v_today_ist              DATE;
  v_start_meter            NUMERIC := COALESCE(p_start_meter, 0);
  v_end_meter              NUMERIC := COALESCE(p_end_meter, 0);
  v_duration_hours         NUMERIC;
  v_total_shift_minutes    INTEGER;
  v_operator_allowed       BOOLEAN := false;
BEGIN
  v_today_ist := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_log_date  := COALESCE(p_log_date, v_today_ist);

  v_actor_id := COALESCE(p_entered_by, auth.uid(), p_operator_id);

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
          USING ERRCODE = '42501';
      END IF;
      v_entry_source := 'supervisor';
    ELSE
      RAISE EXCEPTION 'Not authorized to enter shift logs on behalf of operators. Only authorized supervisors, managers, and administrators are permitted.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  SELECT client_id, site_id, status, health_status
  INTO v_machine_client_id, v_machine_site_id, v_machine_status, v_machine_health_status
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

  -- Operator client-scope & rented equipment authorization check
  IF v_entry_source = 'operator' THEN
    IF v_log_date < (v_today_ist - 7) OR v_log_date > v_today_ist THEN
      RAISE EXCEPTION 'Operators can only record logs within the allowed 7-day retrospective window IST (date %, allowed: % to %)',
        v_log_date, (v_today_ist - 7), v_today_ist
        USING ERRCODE = '23514';
    END IF;

    v_operator_allowed := (
      -- Direct active / date-valid assignment to this machine
      EXISTS (
        SELECT 1 FROM public.operator_machine_assignments oma
        WHERE oma.machine_id = p_machine_id
          AND oma.operator_id = p_operator_id
          AND (oma.is_active = true OR v_log_date < v_today_ist)
          AND oma.valid_from <= v_log_date
          AND (oma.valid_to IS NULL OR oma.valid_to >= v_log_date)
      )
      -- Or target machine is RENTED to the operator's assigned client scope
      OR (
        v_machine_status = 'rented'
        AND v_machine_client_id IS NOT NULL
        AND EXISTS (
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
      )
      -- Or operator holds a client-level assignment covering this client on the log date
      OR (
        v_machine_status = 'rented'
        AND v_machine_client_id IS NOT NULL
        AND EXISTS (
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
    );

    IF NOT v_operator_allowed THEN
      RAISE EXCEPTION 'Not authorized to submit shift logs for this equipment. Operators can only log shifts for rented machinery within their assigned client scope.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF v_resolved_client_id IS NOT NULL THEN
    SELECT COALESCE(shift_type, 'fixed') INTO v_client_shift_type FROM public.clients WHERE id = v_resolved_client_id;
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

  -- Resolve assignment_id strictly matching shift_code on fixed clients (NULL on unrostered/alternate shift)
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
      SELECT ARRAY_AGG(DISTINCT shift_code)
      INTO v_assigned_shift_codes
      FROM public.operator_machine_assignments
      WHERE machine_id  = p_machine_id
        AND operator_id = p_operator_id
        AND (is_active = true OR v_log_date < v_today_ist)
        AND valid_from <= v_log_date
        AND (valid_to IS NULL OR valid_to >= v_log_date)
        AND shift_code IS NOT NULL;
    END IF;

    IF v_shift_code IS NULL THEN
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
          = lower(trim(regexp_replace(v_shift_code, '^shift\s*', '', 'i')))
    ORDER BY oma.valid_from DESC
    LIMIT 1;

    IF v_resolved_assignment_id IS NULL THEN
      v_is_assisted_override := true;
    END IF;

    v_shift_name := COALESCE(p_shift, 'Shift ' || v_shift_code);
  END IF;

  -- Duplicate & cross-machine conflict checks (Fixed clients)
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
    'breakdown_minutes',    v_breakdown_minutes,
    'maintenance_minutes',  v_maintenance_minutes,
    'shift_code',           v_shift_code,
    'entry_source',         v_entry_source,
    'is_assisted_override', v_is_assisted_override
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.get_operator_entry_context(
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
  v_assigned_shift_codes     jsonb := '[]'::jsonb;
  v_assigned_shifts          jsonb := '[]'::jsonb;
  v_assigned_machines        jsonb := '[]'::jsonb;
  v_allowed_client_ids       uuid[] := '{}'::uuid[];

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

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'assignment_id', oma.id,
      'machine_id', oma.machine_id,
      'machine_code', m.machine_id,
      'client_shift_type', COALESCE(c.shift_type, 'fixed'),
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

  SELECT COALESCE(array_agg(DISTINCT cid) FILTER (WHERE cid IS NOT NULL), '{}'::uuid[])
  INTO v_allowed_client_ids
  FROM (
    SELECT m.client_id AS cid
    FROM public.operator_machine_assignments oma
    JOIN public.machines m ON m.id = oma.machine_id
    WHERE oma.operator_id = v_operator_id
      AND (oma.is_active = true OR v_target_date < v_today_ist)
      AND oma.valid_from <= v_target_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date)
      AND m.client_id IS NOT NULL
    UNION
    SELECT m.client_id AS cid
    FROM public.operator_machine_assignments oma
    JOIN public.machines m ON m.id = oma.machine_id
    WHERE oma.operator_id = v_operator_id
      AND oma.is_active = true
      AND oma.valid_from <= v_today_ist
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_today_ist)
      AND m.client_id IS NOT NULL
    UNION
    SELECT coa.client_id AS cid
    FROM public.client_operator_assignments coa
    WHERE coa.operator_id = v_operator_id
      AND (coa.is_active = true OR v_target_date < v_today_ist)
      AND coa.valid_from <= v_target_date
      AND (coa.valid_to IS NULL OR coa.valid_to >= v_target_date)
      AND coa.client_id IS NOT NULL
    UNION
    SELECT coa.client_id AS cid
    FROM public.client_operator_assignments coa
    WHERE coa.operator_id = v_operator_id
      AND coa.is_active = true
      AND coa.valid_from <= v_today_ist
      AND (coa.valid_to IS NULL OR coa.valid_to >= v_today_ist)
      AND coa.client_id IS NOT NULL
  ) scoped_clients;

  SELECT oma.machine_id
  INTO v_assigned_machine_id
  FROM public.operator_machine_assignments oma
  WHERE oma.operator_id = v_operator_id
    AND (oma.is_active = true OR v_target_date < v_today_ist)
    AND oma.valid_from <= v_target_date
    AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date)
  ORDER BY oma.valid_from DESC, oma.assigned_at DESC
  LIMIT 1;

  IF v_assigned_machine_id IS NOT NULL THEN
    SELECT m.id, m.machine_id, m.model, m.serial_number, m.hour_meter
    INTO v_ass_m_id, v_ass_m_code, v_ass_m_model, v_ass_m_serial, v_ass_m_hmr
    FROM public.machines m
    WHERE m.id = v_assigned_machine_id;
  END IF;

  -- Collect strictly client-scoped, operational RENTED machinery
  IF v_is_privileged AND cardinality(v_allowed_client_ids) = 0 THEN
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
      AND COALESCE(m.health_status, 'active') <> 'under_maintenance'
      AND m.client_id = ANY(v_allowed_client_ids);
  END IF;

  IF p_machine_id IS NOT NULL THEN
    IF v_is_privileged AND EXISTS (SELECT 1 FROM public.machines WHERE id = p_machine_id) THEN
      v_active_machine_id := p_machine_id;
    ELSIF EXISTS (
      SELECT 1 FROM public.machines m
      WHERE m.id = p_machine_id
        AND m.status = 'rented'
        AND m.client_id IS NOT NULL
        AND COALESCE(m.health_status, 'active') <> 'under_maintenance'
        AND m.client_id = ANY(v_allowed_client_ids)
    ) THEN
      v_active_machine_id := p_machine_id;
    ELSIF EXISTS (
      SELECT 1 FROM public.operator_machine_assignments oma
      WHERE oma.machine_id = p_machine_id
        AND oma.operator_id = v_operator_id
        AND (oma.is_active = true OR v_target_date < v_today_ist)
        AND oma.valid_from <= v_target_date
        AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date)
    ) THEN
      v_active_machine_id := p_machine_id;
    END IF;
  END IF;

  IF v_active_machine_id IS NULL THEN
    IF v_ass_m_id IS NOT NULL THEN
      v_active_machine_id := v_ass_m_id;
    ELSE
      SELECT (elem->>'id')::uuid
      INTO v_active_machine_id
      FROM jsonb_array_elements(v_site_machines) elem
      LIMIT 1;
    END IF;
  END IF;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', m.id,
      'machine_id', m.machine_id,
      'model', m.model,
      'serial_number', m.serial_number,
      'client_shift_type', COALESCE(c.shift_type, 'fixed')
    )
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

    -- Parallel client-level assignment: the operator is rostered to the CLIENT and may
    -- operate any rented machine of that client, so fall back to the client roster when
    -- there is no machine-specific assignment for the selected machine.
    IF v_assignment_id IS NULL AND v_m_client_id IS NOT NULL THEN
      SELECT coa.id, coa.shift_start_time, coa.shift_end_time, coa.shift_code
      INTO v_client_assignment_id, v_oma_shift_start, v_oma_shift_end, v_oma_shift_code
      FROM public.client_operator_assignments coa
      WHERE coa.operator_id = v_operator_id
        AND coa.client_id = v_m_client_id
        AND (coa.is_active = true OR v_target_date < v_today_ist)
        AND coa.valid_from <= v_target_date
        AND (coa.valid_to IS NULL OR coa.valid_to >= v_target_date)
      ORDER BY coa.valid_from DESC, coa.assigned_at DESC
      LIMIT 1;
    END IF;

    IF v_m_client_id IS NOT NULL THEN
      SELECT c.id, c.company_name, COALESCE(c.shift_type, 'fixed'),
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
      INTO v_c_id, v_c_name, v_c_shift_type, v_c_site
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

    IF v_c_shift_type = 'fixed' THEN
      SELECT COALESCE(jsonb_agg(DISTINCT oma.shift_code) FILTER (WHERE oma.shift_code IS NOT NULL), '[]'::jsonb)
      INTO v_assigned_shift_codes
      FROM public.operator_machine_assignments oma
      WHERE oma.operator_id = v_operator_id
        AND oma.machine_id = v_active_machine_id
        AND (oma.is_active = true OR v_target_date < v_today_ist)
        AND oma.valid_from <= v_target_date
        AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date);

      -- Client-level assignment grants every active client shift on every rented machine
      IF (v_assigned_shift_codes IS NULL OR jsonb_array_length(v_assigned_shift_codes) = 0)
         AND v_client_assignment_id IS NOT NULL THEN
        SELECT COALESCE(jsonb_agg(sc.code ORDER BY sc.display_order ASC, sc.code ASC), '[]'::jsonb)
        INTO v_assigned_shift_codes
        FROM public.client_shift_codes sc
        WHERE sc.client_id = v_m_client_id
          AND sc.is_active = true;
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
      'shift_type', v_c_shift_type
    ) ELSE NULL END,
    'client_shift_type', v_c_shift_type,
    'site_machines', v_site_machines,
    'last_hmr', COALESCE(v_last_hmr, 0),
    'last_log', v_last_log,
    'shift_codes', v_shift_codes,
    'assignment_id', v_assignment_id,
    'client_assignment_id', v_client_assignment_id,
    'client_assignment', CASE WHEN v_client_assignment_id IS NOT NULL THEN jsonb_build_object(
      'id', v_client_assignment_id,
      'client_id', v_m_client_id,
      'shift_code', CASE WHEN v_c_shift_type = 'variable' THEN NULL ELSE v_oma_shift_code END,
      'shift_start', CASE WHEN v_c_shift_type = 'variable' THEN NULL ELSE COALESCE(to_char(v_oma_shift_start, 'HH12:MI AM'), '06:00 AM') END,
      'shift_end', CASE WHEN v_c_shift_type = 'variable' THEN NULL ELSE COALESCE(to_char(v_oma_shift_end, 'HH12:MI AM'), '02:00 PM') END,
      'raw_shift_start', CASE WHEN v_c_shift_type = 'variable' THEN NULL ELSE v_oma_shift_start::text END,
      'raw_shift_end', CASE WHEN v_c_shift_type = 'variable' THEN NULL ELSE v_oma_shift_end::text END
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

NOTIFY pgrst, 'reload schema';
