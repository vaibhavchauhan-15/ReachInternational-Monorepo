-- =============================================================================
-- Migration 278: Enforce Strict Single-Client-Per-Operator Rule
-- =============================================================================
-- Domain Rule:
--   An operator can be actively assigned to ONLY ONE rented client at a time
--   across both machine-level assignments (`operator_machine_assignments`) and
--   client-level assignments (`client_operator_assignments`).
--   - Multiple machines ARE allowed when all such machines belong to the SAME client.
--   - Assigning an operator active on Client C1 to a machine rented to Client C2
--     (or client-level on C2) is blocked with `OPERATOR_OTHER_CLIENT_ASSIGNED`
--     and structured conflict details unless `p_unassign_other_clients := true`.
--   - When confirmed (`p_unassign_other_clients := true`), all active conflicts
--     on C1 are cleanly end-dated (`is_active = false`, `end_reason = 'reassigned'`)
--     with ZERO loss of assignment history or hour logs, machine rosters are
--     synced, and `audit_logs` records the handoff before creating the new C2 rows.
--   - Enforced identically at BOTH the RPC layer and database triggers.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Non-Destructive Cleanup of Any Legacy Cross-Client Conflicts
-- -----------------------------------------------------------------------------
-- Close stale backfilled past-date OMA slices that remained flagged is_active = true
-- past their valid_to date (triggers enforce this on future writes).
UPDATE public.operator_machine_assignments oma
SET is_active = false,
    ended_at = COALESCE(oma.ended_at, NOW()),
    end_reason = COALESCE(oma.end_reason, 'migrated'),
    updated_at = NOW()
WHERE oma.is_active = true
  AND oma.valid_to IS NOT NULL
  AND oma.valid_to < (NOW() AT TIME ZONE 'Asia/Kolkata')::date;

-- Close stale active client_operator_assignments when the operator has an
-- active current/open machine assignment on a different rented client
-- (e.g., Deepak Patel legacy COA on Tata Projects while active on M/C-0002).
WITH active_oma_client AS (
  SELECT DISTINCT ON (oma.operator_id)
    oma.operator_id,
    m.client_id AS oma_client_id
  FROM public.operator_machine_assignments oma
  JOIN public.machines m ON m.id = oma.machine_id
  WHERE oma.is_active = true
    AND m.client_id IS NOT NULL
    AND (oma.valid_to IS NULL OR oma.valid_to >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date)
  ORDER BY oma.operator_id, oma.assigned_at DESC, oma.created_at DESC
)
UPDATE public.client_operator_assignments coa
SET is_active = false,
    valid_to = GREATEST(coa.valid_from, (NOW() AT TIME ZONE 'Asia/Kolkata')::date),
    ended_at = COALESCE(coa.ended_at, NOW()),
    notes = TRIM(BOTH ' ' FROM COALESCE(NULLIF(coa.notes, '') || ' | ', '') || 'Auto-closed stale client roster entry (operator active on machine under another client)'),
    updated_at = NOW()
FROM active_oma_client aoc
WHERE coa.operator_id = aoc.operator_id
  AND coa.is_active = true
  AND coa.client_id <> aoc.oma_client_id;

-- If any operator currently holds active open OMA rows on >1 non-null client,
-- preserve historical rows by end-dating all older clients while keeping the
-- latest assigned client active. (No rows or hour logs are ever deleted.)
WITH ranked_clients AS (
  SELECT
    oma.operator_id,
    m.client_id,
    MAX(oma.assigned_at) AS max_assigned_at
  FROM public.operator_machine_assignments oma
  JOIN public.machines m ON m.id = oma.machine_id
  WHERE oma.is_active = true
    AND m.client_id IS NOT NULL
    AND (oma.valid_to IS NULL OR oma.valid_to >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date)
  GROUP BY oma.operator_id, m.client_id
),
keeper AS (
  SELECT DISTINCT ON (operator_id)
    operator_id,
    client_id AS keep_client_id
  FROM ranked_clients
  ORDER BY operator_id, max_assigned_at DESC
)
UPDATE public.operator_machine_assignments oma
SET is_active = false,
    valid_to = GREATEST(oma.valid_from, (NOW() AT TIME ZONE 'Asia/Kolkata')::date),
    ended_at = COALESCE(oma.ended_at, NOW()),
    end_reason = COALESCE(oma.end_reason, 'reassigned'),
    notes = TRIM(BOTH ' ' FROM COALESCE(NULLIF(oma.notes, '') || ' | ', '') || 'Normalized under single-client-per-operator policy'),
    updated_at = NOW()
FROM public.machines m
JOIN keeper k ON TRUE
WHERE oma.machine_id = m.id
  AND oma.operator_id = k.operator_id
  AND oma.is_active = true
  AND m.client_id IS NOT NULL
  AND m.client_id <> k.keep_client_id;

-- -----------------------------------------------------------------------------
-- 2. Read Helper: Inspect Active Cross-Client Assignments for an Operator
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_operator_other_client_conflict(
  p_operator_id uuid,
  p_target_client_id uuid,
  p_target_date date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_today_ist     date;
  v_target_date   date;
  v_op_name       text;
  v_machines      jsonb := '[]'::jsonb;
  v_coa           record;
  v_client_id     uuid;
  v_client_name   text;
  v_has_coa       boolean := false;
BEGIN
  IF p_operator_id IS NULL OR p_target_client_id IS NULL THEN
    RETURN NULL;
  END IF;

  v_today_ist := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_target_date := COALESCE(p_target_date, v_today_ist);

  SELECT full_name INTO v_op_name
  FROM public.users
  WHERE id = p_operator_id;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'assignment_id', oma.id,
        'machine_id', oma.machine_id,
        'machine_code', m.machine_id,
        'machine_name', m.machine_name,
        'client_id', m.client_id,
        'client_name', c.company_name,
        'shift_code', oma.shift_code,
        'valid_from', oma.valid_from,
        'valid_to', oma.valid_to
      )
      ORDER BY oma.assigned_at DESC, m.machine_id ASC
    ),
    '[]'::jsonb
  )
  INTO v_machines
  FROM public.operator_machine_assignments oma
  JOIN public.machines m ON m.id = oma.machine_id
  JOIN public.clients c ON c.id = m.client_id
  WHERE oma.operator_id = p_operator_id
    AND oma.is_active = true
    AND m.client_id IS NOT NULL
    AND m.client_id <> p_target_client_id
    AND (
      -- Currently live/forward assignments (today onwards)
      (oma.valid_to IS NULL OR oma.valid_to >= v_today_ist)
      OR
      -- Or assignments overlapping the requested historical/target date
      (oma.valid_from <= v_target_date AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date))
    );

  SELECT coa.id, coa.client_id, c.company_name AS client_name, coa.shift_code
  INTO v_coa
  FROM public.client_operator_assignments coa
  JOIN public.clients c ON c.id = coa.client_id
  WHERE coa.operator_id = p_operator_id
    AND coa.is_active = true
    AND coa.client_id IS NOT NULL
    AND coa.client_id <> p_target_client_id
    AND (coa.valid_to IS NULL OR coa.valid_to >= LEAST(v_target_date, v_today_ist))
  ORDER BY coa.assigned_at DESC
  LIMIT 1;

  v_has_coa := FOUND;

  IF jsonb_array_length(v_machines) = 0 AND NOT v_has_coa THEN
    RETURN NULL;
  END IF;

  IF jsonb_array_length(v_machines) > 0 THEN
    v_client_id := (v_machines->0->>'client_id')::uuid;
    v_client_name := v_machines->0->>'client_name';
  ELSE
    v_client_id := v_coa.client_id;
    v_client_name := v_coa.client_name;
  END IF;

  RETURN jsonb_build_object(
    'operator_id', p_operator_id,
    'operator_name', COALESCE(v_op_name, 'Operator'),
    'existing_client_id', v_client_id,
    'existing_client_name', COALESCE(v_client_name, 'another client'),
    'conflicting_machines', v_machines,
    'has_client_level_assignment', v_has_coa,
    'client_level_assignment_id', CASE WHEN v_has_coa THEN v_coa.id ELSE NULL END,
    'client_level_shift_code', CASE WHEN v_has_coa THEN v_coa.shift_code ELSE NULL END
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_operator_other_client_conflict(uuid, uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_operator_other_client_conflict(uuid, uuid, date) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 3. Internal Atomic Relief Helper: Safely End-Date Conflicting Client Rows
-- -----------------------------------------------------------------------------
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
      -- Unstarted future planned slice with zero logs: delete clean future slice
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

-- -----------------------------------------------------------------------------
-- 4. Database Trigger Safety Net on OMA, COA, and Machines
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_single_client_per_operator_oma()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_target_client_id   uuid;
  v_target_client_name text;
  v_today_ist          date;
  v_other              record;
  v_other_coa          record;
BEGIN
  IF NOT NEW.is_active THEN
    RETURN NEW;
  END IF;

  SELECT m.client_id, c.company_name
  INTO v_target_client_id, v_target_client_name
  FROM public.machines m
  LEFT JOIN public.clients c ON c.id = m.client_id
  WHERE m.id = NEW.machine_id;

  IF v_target_client_id IS NULL THEN
    RETURN NEW;
  END IF;

  v_today_ist := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;

  PERFORM pg_advisory_xact_lock(hashtext('op_client_' || NEW.operator_id::text));

  -- Check other active machine assignments rented to a DIFFERENT client
  SELECT oma.id, m.machine_id AS machine_code, m.client_id, c.company_name AS client_name
  INTO v_other
  FROM public.operator_machine_assignments oma
  JOIN public.machines m ON m.id = oma.machine_id
  JOIN public.clients c ON c.id = m.client_id
  WHERE oma.operator_id = NEW.operator_id
    AND oma.id <> COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid)
    AND oma.is_active = true
    AND m.client_id IS NOT NULL
    AND m.client_id <> v_target_client_id
    AND (
      ((NEW.valid_to IS NULL OR NEW.valid_to >= v_today_ist) AND (oma.valid_to IS NULL OR oma.valid_to >= v_today_ist))
      OR (oma.valid_from <= COALESCE(NEW.valid_to, '9999-12-31'::date) AND (oma.valid_to IS NULL OR oma.valid_to >= NEW.valid_from))
    )
  LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION 'OPERATOR_OTHER_CLIENT_ASSIGNED: Operator is actively assigned to % (%). An operator can be assigned to only one client at a time (attempted %).',
      v_other.client_name, v_other.machine_code, COALESCE(v_target_client_name, 'another client')
      USING ERRCODE = 'P0003';
  END IF;

  -- Check active client-level assignment belonging to a DIFFERENT client
  SELECT coa.id, coa.client_id, c.company_name AS client_name
  INTO v_other_coa
  FROM public.client_operator_assignments coa
  JOIN public.clients c ON c.id = coa.client_id
  WHERE coa.operator_id = NEW.operator_id
    AND coa.is_active = true
    AND coa.client_id IS NOT NULL
    AND coa.client_id <> v_target_client_id
  LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION 'OPERATOR_OTHER_CLIENT_ASSIGNED: Operator is actively assigned to client %. An operator can be assigned to only one client at a time (attempted %).',
      v_other_coa.client_name, COALESCE(v_target_client_name, 'another client')
      USING ERRCODE = 'P0003';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_enforce_single_client_per_operator_oma ON public.operator_machine_assignments;
CREATE TRIGGER trg_enforce_single_client_per_operator_oma
  BEFORE INSERT OR UPDATE OF operator_id, machine_id, is_active, valid_from, valid_to
  ON public.operator_machine_assignments
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_single_client_per_operator_oma();

-- Update existing client_operator_assignments validation trigger function to also block COA when active OMA exists on another client
CREATE OR REPLACE FUNCTION public.validate_client_operator_assignment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_role         text;
  v_status       text;
  v_today_ist    date;
  v_other_oma    record;
  v_target_name  text;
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

  SELECT c.company_name INTO v_target_name
  FROM public.clients c
  WHERE c.id = NEW.client_id AND c.deleted_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Client % does not exist or is archived', NEW.client_id USING ERRCODE = '23503';
  END IF;

  IF NEW.valid_from > (NOW() AT TIME ZONE 'Asia/Kolkata')::date THEN
    RAISE EXCEPTION 'valid_from cannot be in the future' USING ERRCODE = '23514';
  END IF;

  IF NEW.is_active THEN
    NEW.ended_at := NULL;
    v_today_ist := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;

    PERFORM pg_advisory_xact_lock(hashtext('op_client_' || NEW.operator_id::text));

    SELECT oma.id, m.machine_id AS machine_code, m.client_id, c.company_name AS client_name
    INTO v_other_oma
    FROM public.operator_machine_assignments oma
    JOIN public.machines m ON m.id = oma.machine_id
    JOIN public.clients c ON c.id = m.client_id
    WHERE oma.operator_id = NEW.operator_id
      AND oma.is_active = true
      AND m.client_id IS NOT NULL
      AND m.client_id <> NEW.client_id
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_today_ist)
    LIMIT 1;

    IF FOUND THEN
      RAISE EXCEPTION 'OPERATOR_OTHER_CLIENT_ASSIGNED: Operator is actively assigned to % (%). An operator can be assigned to only one client at a time (attempted %).',
        v_other_oma.client_name, v_other_oma.machine_code, COALESCE(v_target_name, 'another client')
        USING ERRCODE = 'P0003';
    END IF;
  ELSIF NEW.ended_at IS NULL THEN
    NEW.ended_at := NOW();
  END IF;

  NEW.updated_at := NOW();
  RETURN NEW;
END;
$function$;

-- If a machine's client_id changes while already hosting operators who also have
-- active assignments on another client, safely end-date the stale OMA on this machine
-- so no operator spans two clients simultaneously.
CREATE OR REPLACE FUNCTION public.reconcile_machine_operators_on_client_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_today_ist date;
  v_oma       record;
  v_has_other boolean;
BEGIN
  IF NEW.client_id IS NULL OR NEW.client_id IS NOT DISTINCT FROM OLD.client_id THEN
    RETURN NEW;
  END IF;

  v_today_ist := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;

  FOR v_oma IN (
    SELECT oma.id, oma.operator_id, oma.valid_from, oma.notes
    FROM public.operator_machine_assignments oma
    WHERE oma.machine_id = NEW.id
      AND oma.is_active = true
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_today_ist)
  )
  LOOP
    SELECT EXISTS (
      SELECT 1
      FROM public.operator_machine_assignments oma2
      JOIN public.machines m2 ON m2.id = oma2.machine_id
      WHERE oma2.operator_id = v_oma.operator_id
        AND oma2.is_active = true
        AND oma2.machine_id <> NEW.id
        AND m2.client_id IS NOT NULL
        AND m2.client_id <> NEW.client_id
        AND (oma2.valid_to IS NULL OR oma2.valid_to >= v_today_ist)
      UNION ALL
      SELECT 1
      FROM public.client_operator_assignments coa
      WHERE coa.operator_id = v_oma.operator_id
        AND coa.is_active = true
        AND coa.client_id IS NOT NULL
        AND coa.client_id <> NEW.client_id
    ) INTO v_has_other;

    IF v_has_other THEN
      UPDATE public.operator_machine_assignments
      SET is_active = false,
          valid_to = GREATEST(v_oma.valid_from, v_today_ist),
          ended_at = NOW(),
          end_reason = 'reassigned',
          notes = TRIM(BOTH ' ' FROM COALESCE(NULLIF(v_oma.notes, '') || ' | ', '') || 'Closed when machine client changed while operator remained assigned to another client'),
          updated_at = NOW()
      WHERE id = v_oma.id;
    END IF;
  END LOOP;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_reconcile_machine_operators_on_client_change ON public.machines;
CREATE TRIGGER trg_reconcile_machine_operators_on_client_change
  AFTER UPDATE OF client_id
  ON public.machines
  FOR EACH ROW
  EXECUTE FUNCTION public.reconcile_machine_operators_on_client_change();

-- -----------------------------------------------------------------------------
-- 5. Update `assign_client_operator_atomic` (with optional unassign_other_clients)
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.assign_client_operator_atomic(uuid, uuid, text, time, time, uuid, text);

CREATE OR REPLACE FUNCTION public.assign_client_operator_atomic(
  p_client_id uuid,
  p_operator_id uuid,
  p_shift_code text DEFAULT NULL::text,
  p_shift_start_time time without time zone DEFAULT NULL::time without time zone,
  p_shift_end_time time without time zone DEFAULT NULL::time without time zone,
  p_assigned_by uuid DEFAULT NULL::uuid,
  p_notes text DEFAULT NULL::text,
  p_unassign_other_clients boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller_id    uuid;
  v_caller       record;
  v_client       record;
  v_operator     record;
  v_existing     record;
  v_has_existing boolean := false;
  v_conflict     jsonb;
  v_relief       jsonb := '{}'::jsonb;
  v_record       public.client_operator_assignments;
  v_shift_code   text;
  v_shift_start  time;
  v_shift_end    time;
  v_today_ist    date;
  v_audit_meta   jsonb;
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

  v_today_ist := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;

  -- Check cross-client conflict across both COA and OMA
  v_conflict := public.get_operator_other_client_conflict(p_operator_id, p_client_id, v_today_ist);
  IF v_conflict IS NOT NULL THEN
    IF NOT COALESCE(p_unassign_other_clients, false) THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'OPERATOR_OTHER_CLIENT_ASSIGNED',
        'error', format('%s is currently assigned to %s. An operator can only be assigned to one client at a time. Proceed to unassign them from %s first.',
          v_operator.full_name,
          v_conflict->>'existing_client_name',
          v_conflict->>'existing_client_name'),
        'operator_id', p_operator_id,
        'operator_name', v_operator.full_name,
        'existing_client_id', v_conflict->>'existing_client_id',
        'existing_client_name', v_conflict->>'existing_client_name',
        'conflicting_machines', COALESCE(v_conflict->'conflicting_machines', '[]'::jsonb),
        'has_client_level_assignment', COALESCE((v_conflict->>'has_client_level_assignment')::boolean, false),
        'conflicts', jsonb_build_array(v_conflict)
      );
    END IF;

    v_relief := public.relieve_operator_other_clients_atomic(
      p_operator_id,
      p_client_id,
      v_client.company_name,
      v_today_ist,
      v_caller_id
    );
  END IF;

  -- Check if already active on THIS same client
  SELECT coa.id, coa.client_id INTO v_existing
  FROM public.client_operator_assignments coa
  WHERE coa.operator_id = p_operator_id
    AND coa.client_id = p_client_id
    AND coa.is_active = TRUE
  LIMIT 1;
  v_has_existing := FOUND;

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
        valid_from = LEAST(valid_from, v_today_ist),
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
      v_today_ist, TRUE, v_caller_id, NOW(), p_notes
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
    'assignedBy', v_caller_id,
    'relievedOtherClients', COALESCE(v_relief, '{}'::jsonb)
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
    'shift_end', v_record.shift_end_time::text,
    'relieved_other_clients', COALESCE(v_relief, '{}'::jsonb)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.assign_client_operator_atomic(uuid, uuid, text, time, time, uuid, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_client_operator_atomic(uuid, uuid, text, time, time, uuid, text, boolean) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 6. Update `assign_operator_machine_on_date_atomic` (with optional unassign_other_clients)
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.assign_operator_machine_on_date_atomic(uuid, uuid, time, time, uuid, time, time, text, text, date);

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

  -- Enforce strict one-client-at-a-time rule BEFORE shift overlap checks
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

REVOKE ALL ON FUNCTION public.assign_operator_machine_on_date_atomic(uuid, uuid, time, time, uuid, time, time, text, text, date, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_operator_machine_on_date_atomic(uuid, uuid, time, time, uuid, time, time, text, text, date, boolean) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 7. Update `save_machine_roster_on_date_atomic` (with optional unassign_other_clients)
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.save_machine_roster_on_date_atomic(uuid, jsonb, uuid[], boolean, uuid, date);

CREATE OR REPLACE FUNCTION public.save_machine_roster_on_date_atomic(
  p_machine_id uuid,
  p_operators jsonb DEFAULT NULL::jsonb,
  p_supervisor_ids uuid[] DEFAULT NULL::uuid[],
  p_activate_machine boolean DEFAULT false,
  p_caller_id uuid DEFAULT NULL::uuid,
  p_assignment_date date DEFAULT NULL::date,
  p_unassign_other_clients boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller_id          UUID;
  v_caller_role        TEXT;
  v_machine            RECORD;
  v_client_name        TEXT;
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
  v_checked_client_ops UUID[] := '{}';
  v_client_conflict    JSONB;
  v_client_conflicts   JSONB := '[]'::jsonb;
  v_first_conflict     JSONB;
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
    SELECT COALESCE(shift_type, 'fixed'), company_name
    INTO v_client_shift_type, v_client_name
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

    -- Single-client-per-operator enforcement BEFORE capacity and cross-machine overlap checks
    IF v_machine.client_id IS NOT NULL AND jsonb_array_length(v_normalized_ops) > 0 THEN
      FOR v_op_elem IN (SELECT * FROM jsonb_array_elements(v_normalized_ops))
      LOOP
        v_op_id := (v_op_elem->>'operatorId')::uuid;
        IF v_op_id = ANY(v_checked_client_ops) THEN
          CONTINUE;
        END IF;
        v_checked_client_ops := array_append(v_checked_client_ops, v_op_id);

        v_client_conflict := public.get_operator_other_client_conflict(v_op_id, v_machine.client_id, v_target_date);
        IF v_client_conflict IS NOT NULL THEN
          IF NOT COALESCE(p_unassign_other_clients, false) THEN
            v_client_conflicts := v_client_conflicts || v_client_conflict;
          ELSE
            PERFORM public.relieve_operator_other_clients_atomic(
              v_op_id,
              v_machine.client_id,
              v_client_name,
              v_target_date,
              v_caller_id
            );
          END IF;
        END IF;
      END LOOP;

      IF jsonb_array_length(v_client_conflicts) > 0 THEN
        v_first_conflict := v_client_conflicts->0;
        RETURN jsonb_build_object(
          'success', false,
          'code', 'OPERATOR_OTHER_CLIENT_ASSIGNED',
          'error', format('%s is currently assigned to %s. Each operator can only be assigned to one client at a time. Proceed to unassign from older client(s) first.',
            v_first_conflict->>'operator_name',
            v_first_conflict->>'existing_client_name'),
          'operator_id', v_first_conflict->>'operator_id',
          'operator_name', v_first_conflict->>'operator_name',
          'existing_client_id', v_first_conflict->>'existing_client_id',
          'existing_client_name', v_first_conflict->>'existing_client_name',
          'conflicting_machines', COALESCE(v_first_conflict->'conflicting_machines', '[]'::jsonb),
          'has_client_level_assignment', COALESCE((v_first_conflict->>'has_client_level_assignment')::boolean, false),
          'conflicts', v_client_conflicts
        );
      END IF;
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
          LEFT JOIN public.clients oc ON oc.id = m.client_id
          WHERE oma.operator_id = v_op_id
            AND oma.machine_id <> p_machine_id
            AND (oma.is_active = true OR v_target_date < v_today_ist)
            AND oma.valid_from <= v_target_date
            AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date)
            AND COALESCE(oc.shift_type, 'fixed') <> 'variable'
            AND oma.shift_code IS NOT NULL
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
$function$;

REVOKE ALL ON FUNCTION public.save_machine_roster_on_date_atomic(uuid, jsonb, uuid[], boolean, uuid, date, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_machine_roster_on_date_atomic(uuid, jsonb, uuid[], boolean, uuid, date, boolean) TO authenticated, service_role;

INSERT INTO supabase_migrations.schema_migrations (version, name)
VALUES ('278', '278_one_client_per_operator_enforcement')
ON CONFLICT (version) DO UPDATE SET name = EXCLUDED.name;

COMMIT;
