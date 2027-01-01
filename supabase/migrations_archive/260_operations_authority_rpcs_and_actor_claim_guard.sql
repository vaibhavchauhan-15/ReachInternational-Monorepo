-- Migration: 260_operations_authority_rpcs_and_actor_claim_guard.sql
-- Purpose:
-- 1. public.update_user_role(p_target_user_id uuid, p_new_role text) — server-authoritative
--    role mutation mirroring public.toggle_user_status_atomic (same audit mechanism,
--    self-mutation guard, super_admin protection, typed jsonb result, SM_* error codes).
-- 2. public.delete_machine_hour_log(p_log_id uuid) — atomic Super Admin-only deletion:
--    deletes the log, recomputes machines.hour_meter from the latest remaining log, and
--    writes one audit_logs row inside a single transaction.
-- 3. Actor-claim guard on every operations read that takes an actor/operator UUID
--    (public.assert_operations_actor). Honest service_role / server calls that pass no
--    auth.uid() keep working unchanged.
--
-- Business rules preserved: 7-day IST window, effective-dated operator_machine_assignments,
-- read-time status derivation (no synthetic pending rows), RLS as the authority.

BEGIN;

-- =====================================================================
-- 1. Shared actor-claim guard
-- =====================================================================
-- Rules:
--   * No JWT (server / service_role / cron)            -> allowed (nil auth.uid()).
--   * Pending realtime RLS role (no claims)            -> allowed (RLS still applies).
--   * Honest self call (auth.uid() = claimed actor)    -> allowed.
--   * super_admin / admin                              -> allowed (they may view any actor).
--   * Anything else claiming another actor             -> FORBIDDEN.
CREATE OR REPLACE FUNCTION public.assert_operations_actor(p_claimed_actor_id uuid)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_claims text := COALESCE(NULLIF(current_setting('request.jwt.claims', true), ''), '{}');
BEGIN
  IF v_uid IS NULL THEN
    RETURN;
  END IF;

  IF (v_claims::jsonb ->> 'role') IS NULL THEN
    RETURN;
  END IF;

  IF p_claimed_actor_id IS NOT NULL AND v_uid = p_claimed_actor_id THEN
    RETURN;
  END IF;

  IF COALESCE(
       (SELECT u.role IN ('super_admin', 'admin') FROM public.users u WHERE u.id = v_uid),
       false
     ) THEN
    RETURN;
  END IF;

  RAISE EXCEPTION 'FORBIDDEN: actor claim % does not match authenticated caller', p_claimed_actor_id
    USING ERRCODE = '42501';
END;
$$;

REVOKE ALL ON FUNCTION public.assert_operations_actor(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assert_operations_actor(uuid) TO authenticated, service_role;

COMMENT ON FUNCTION public.assert_operations_actor(uuid) IS
  'Rejects an operations RPC call where the JWT subject claims a different actor id than the signed-in caller. Runs before any heavy CTE.';

-- =====================================================================
-- 2. Server-authoritative role mutation
-- =====================================================================
CREATE OR REPLACE FUNCTION public.update_user_role(p_target_user_id uuid, p_new_role text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public', 'pg_temp'
AS $$
DECLARE
  v_caller_id uuid;
  v_caller_role text;
  v_caller_name text;
  v_caller_email text;
  v_target RECORD;
  v_new_role text;
BEGIN
  -- 1. Authentication
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required.', 'code', 'UNAUTHENTICATED');
  END IF;

  -- 2. Caller role: Super Admin / Admin only
  v_caller_role := public.current_user_role();
  IF v_caller_role NOT IN ('super_admin', 'admin') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Permission denied. Only Super Admins and Admins can change roles.', 'code', 'FORBIDDEN');
  END IF;

  -- 3. Self role change guard
  IF p_target_user_id = v_caller_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'You cannot change your own role.', 'code', 'SELF_MUTATION');
  END IF;

  -- 4. Input validation against the canonical role set
  v_new_role := LOWER(BTRIM(COALESCE(p_new_role, '')));
  IF v_new_role NOT IN ('super_admin', 'admin', 'manager', 'supervisor', 'hr', 'operator') THEN
    RETURN jsonb_build_object('success', false, 'error', format('Invalid role: %s', COALESCE(p_new_role, '')), 'code', 'INVALID_ROLE');
  END IF;

  -- 5. Target
  SELECT id, full_name, email, role FROM public.users WHERE id = p_target_user_id INTO v_target;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'User not found.', 'code', 'USER_NOT_FOUND');
  END IF;

  -- 6. Only Super Admin may assign or modify a Super Admin target
  IF v_caller_role <> 'super_admin' AND (v_target.role = 'super_admin' OR v_new_role = 'super_admin') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only Super Admins can assign or modify Super Admin roles.', 'code', 'SUPER_ADMIN_PROTECTED');
  END IF;

  -- 7. Idempotent no-op
  IF v_target.role = v_new_role THEN
    RETURN jsonb_build_object(
      'success', true,
      'already_set', true,
      'role', v_new_role,
      'message', format('User %s already has the %s role.', v_target.full_name, v_new_role)
    );
  END IF;

  SELECT full_name, email INTO v_caller_name, v_caller_email FROM public.users WHERE id = v_caller_id;

  UPDATE public.users
  SET role = v_new_role,
      updated_at = NOW()
  WHERE id = p_target_user_id;

  INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, details, metadata, created_at)
  VALUES (
    v_caller_id,
    'user.role_updated',
    'user',
    p_target_user_id::text,
    to_jsonb(format('User %s role changed from %s to %s by %s', v_target.full_name, v_target.role, v_new_role, v_caller_name)),
    jsonb_build_object(
      'target_user_id', p_target_user_id,
      'target_user_name', v_target.full_name,
      'target_user_email', v_target.email,
      'old_role', v_target.role,
      'new_role', v_new_role,
      'performed_by_id', v_caller_id,
      'performed_by_name', v_caller_name,
      'performed_by_email', v_caller_email,
      'performed_by_role', v_caller_role
    ),
    NOW()
  );

  RETURN jsonb_build_object(
    'success', true,
    'role', v_new_role,
    'previous_role', v_target.role,
    'message', format('User %s role updated to %s.', v_target.full_name, v_new_role)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_user_role(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_user_role(uuid, text) TO authenticated, service_role;

COMMENT ON FUNCTION public.update_user_role(uuid, text) IS
  'Atomic, audited role mutation. Super Admin/Admin only; only Super Admin may touch a Super Admin target; self-mutation blocked.';

-- =====================================================================
-- 3. Atomic hour-log deletion (Super Admin only) with meter recompute + audit
-- =====================================================================
CREATE OR REPLACE FUNCTION public.delete_machine_hour_log(p_log_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public', 'pg_temp'
AS $$
DECLARE
  v_caller_id uuid;
  v_caller_role text;
  v_caller_name text;
  v_caller_email text;
  v_log RECORD;
  v_previous_meter numeric;
  v_new_meter numeric;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required.', 'code', 'UNAUTHENTICATED');
  END IF;

  v_caller_role := public.current_user_role();
  IF v_caller_role IS DISTINCT FROM 'super_admin' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Permission denied. Only Super Admin is authorized to delete running hour logs.', 'code', 'FORBIDDEN');
  END IF;

  SELECT l.id, l.machine_id, l.operator_id, l.client_id, l.log_date, l.shift_code,
         l.start_meter, l.end_meter, l.running_hours, l.entered_by
  INTO v_log
  FROM public.machine_hour_logs l
  WHERE l.id = p_log_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Log not found.', 'code', 'LOG_NOT_FOUND');
  END IF;

  SELECT full_name, email INTO v_caller_name, v_caller_email FROM public.users WHERE id = v_caller_id;

  DELETE FROM public.machine_hour_logs WHERE id = p_log_id;

  IF v_log.machine_id IS NOT NULL THEN
    SELECT m.hour_meter INTO v_previous_meter FROM public.machines m WHERE m.id = v_log.machine_id FOR UPDATE;

    SELECT l.end_meter
    INTO v_new_meter
    FROM public.machine_hour_logs l
    WHERE l.machine_id = v_log.machine_id
    ORDER BY l.log_date DESC, l.created_at DESC
    LIMIT 1;

    IF v_new_meter IS NOT NULL THEN
      UPDATE public.machines
      SET hour_meter = v_new_meter,
          updated_at = NOW()
      WHERE id = v_log.machine_id;
    END IF;
  END IF;

  INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, details, metadata, created_at)
  VALUES (
    v_caller_id,
    'machine_log.deleted',
    'machine_hour_log',
    p_log_id::text,
    to_jsonb(format('Running hour log for %s on %s deleted by %s', v_log.machine_id, v_log.log_date, v_caller_name)),
    jsonb_build_object(
      'log_id', p_log_id,
      'machine_id', v_log.machine_id,
      'operator_id', v_log.operator_id,
      'client_id', v_log.client_id,
      'log_date', v_log.log_date,
      'shift_code', v_log.shift_code,
      'start_meter', v_log.start_meter,
      'end_meter', v_log.end_meter,
      'running_hours', v_log.running_hours,
      'original_entered_by', v_log.entered_by,
      'previous_machine_hour_meter', v_previous_meter,
      'new_machine_hour_meter', COALESCE(v_new_meter, v_previous_meter),
      'performed_by_id', v_caller_id,
      'performed_by_name', v_caller_name,
      'performed_by_email', v_caller_email,
      'performed_by_role', v_caller_role
    ),
    NOW()
  );

  RETURN jsonb_build_object(
    'success', true,
    'log_id', p_log_id,
    'machine_id', v_log.machine_id,
    'hour_meter', COALESCE(v_new_meter, v_previous_meter),
    'message', 'Running hour log deleted.'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.delete_machine_hour_log(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_machine_hour_log(uuid) TO authenticated, service_role;

COMMENT ON FUNCTION public.delete_machine_hour_log(uuid) IS
  'Atomic Super Admin-only deletion of a running hour log: delete + machines.hour_meter recompute + audit in one transaction.';

COMMIT;
