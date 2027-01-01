-- ==============================================================================
-- Migration 320: Phase 4 — Unified Account Deletion & Complete PII/KYC/Auth Erasure
--
-- Fixes verified Phase 4 gaps across Web, Mobile, and Database:
--   1. Replaces broken `'pending_deletion'` status mutation in
--      `approval_apply_account_deletion` (which violated `users_status_check`).
--   2. Centralizes all account deletion and deactivation flows into one atomic,
--      idempotent procedure `public.anonymize_and_deactivate_user_atomic`:
--        - Protects `super_admin` and blocks self-deletion
--        - Captures `user_files` & `doc_staging` paths before row deletion so
--          callers & `'deletion.execute'` outbox workers purge storage objects
--        - Detaches active assignments (`end_reason = 'removed'`) & machines
--        - Deletes `user_documents`, `document_change_requests`, `push_devices`,
--          `notifications`, `user_notification_preferences`, `idempotency_keys`
--        - Nulls bank credentials & notes in `operator_payrolls` while keeping
--          statutory attendance/hour logs and financial ledger totals intact
--        - Scrubs PII in `profile_change_requests`, `account_deletion_requests`,
--          `approval_requests`, `approval_outbox`, `audit_logs`, & `public.users`
--        - Purges `auth.refresh_tokens`, `auth.sessions`, `auth.mfa_factors`,
--          `auth.identities`, and scrambles + permanently bans `auth.users`
--   3. Routes `approve_account_deletion_request_atomic`,
--      `approval_apply_account_deletion`, `deactivate_user_atomic`,
--      `delete_or_deactivate_user_atomic`, `bulk_delete_or_deactivate_users_atomic`,
--      and `approval_decide` (`account_deletion` approve/reject) through the unified
--      erasure path without referencing removed tables or violating CHECK rules.
-- ==============================================================================

BEGIN;

ALTER TABLE public.users ALTER COLUMN phone DROP NOT NULL;

CREATE OR REPLACE FUNCTION public.anonymize_and_deactivate_user_atomic(
  p_target_user_id UUID,
  p_actor_id UUID DEFAULT NULL,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_actor_id UUID;
  v_actor_role TEXT;
  v_target_user RECORD;
  v_orig_email TEXT;
  v_anonymized_email TEXT;
  v_user_files TEXT[] := ARRAY[]::TEXT[];
  v_doc_staging TEXT[] := ARRAY[]::TEXT[];
  v_hour_logs_count INT := 0;
  v_payrolls_count INT := 0;
  v_assignments_count INT := 0;
  v_has_historical_data BOOLEAN := FALSE;
  v_effective_reason TEXT;
BEGIN
  v_actor_id := COALESCE(auth.uid(), p_actor_id);

  IF v_actor_id IS NOT NULL THEN
    SELECT role INTO v_actor_role FROM public.users WHERE id = v_actor_id;
  END IF;

  -- Reject self-deletion even inside unified path
  IF v_actor_id IS NOT NULL AND v_actor_id = p_target_user_id THEN
    RAISE EXCEPTION 'You cannot delete your own account.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_target_user
  FROM public.users
  WHERE id = p_target_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Target user not found.'
    );
  END IF;

  IF v_target_user.role = 'super_admin' THEN
    RAISE EXCEPTION 'Super Administrator accounts cannot be deleted.' USING ERRCODE = '42501';
  END IF;

  IF v_actor_role IN ('manager', 'hr') AND v_target_user.role IN ('super_admin', 'admin') THEN
    RAISE EXCEPTION 'Permission denied. Only Super Admins and Admins can delete management accounts.'
      USING ERRCODE = '42501';
  END IF;

  v_orig_email := v_target_user.email;
  v_anonymized_email := 'deleted+' || p_target_user_id::text || '@anonymized.local';
  v_effective_reason := COALESCE(NULLIF(TRIM(p_reason), ''), 'Account de-provisioned and personal data scrubbed.');

  -- Collect storage paths across DB tables & pending approval payloads BEFORE deleting rows
  SELECT COALESCE(ARRAY_AGG(DISTINCT p), ARRAY[]::TEXT[])
  INTO v_user_files
  FROM (
    SELECT storage_path AS p FROM public.user_documents WHERE user_id = p_target_user_id
    UNION ALL
    SELECT thumb_path AS p FROM public.user_documents WHERE user_id = p_target_user_id
    UNION ALL
    SELECT payload->>'storage_path' AS p
    FROM public.approval_requests
    WHERE requested_by = p_target_user_id OR subject_id = p_target_user_id
    UNION ALL
    SELECT payload->>'thumb_path' AS p
    FROM public.approval_requests
    WHERE requested_by = p_target_user_id OR subject_id = p_target_user_id
  ) uf
  WHERE p IS NOT NULL AND btrim(p) <> '';

  SELECT COALESCE(ARRAY_AGG(DISTINCT p), ARRAY[]::TEXT[])
  INTO v_doc_staging
  FROM (
    SELECT staging_path AS p FROM public.document_change_requests WHERE user_id = p_target_user_id
    UNION ALL
    SELECT staging_thumb_path AS p FROM public.document_change_requests WHERE user_id = p_target_user_id
    UNION ALL
    SELECT payload->>'staging_path' AS p
    FROM public.approval_requests
    WHERE requested_by = p_target_user_id OR subject_id = p_target_user_id
    UNION ALL
    SELECT payload->>'staging_thumb_path' AS p
    FROM public.approval_requests
    WHERE requested_by = p_target_user_id OR subject_id = p_target_user_id
  ) ds
  WHERE p IS NOT NULL AND btrim(p) <> '';

  -- Operational retention metrics
  SELECT COUNT(*) INTO v_hour_logs_count
  FROM public.machine_hour_logs
  WHERE operator_id = p_target_user_id
     OR entered_by = p_target_user_id
     OR supervisor_id = p_target_user_id;

  SELECT COUNT(*) INTO v_payrolls_count
  FROM public.operator_payrolls
  WHERE operator_id = p_target_user_id
     OR approved_by = p_target_user_id;

  SELECT COUNT(*) INTO v_assignments_count
  FROM public.operator_machine_assignments
  WHERE operator_id = p_target_user_id
     OR assigned_by = p_target_user_id
     OR ended_by = p_target_user_id;

  v_has_historical_data := (v_hour_logs_count > 0 OR v_payrolls_count > 0 OR v_assignments_count > 0);

  -- Detach active operational assignments & machine pointers using valid end_reason ('removed')
  UPDATE public.operator_machine_assignments
  SET is_active = false,
      ended_at = NOW(),
      ended_by = COALESCE(v_actor_id, ended_by),
      end_reason = COALESCE(NULLIF(end_reason, ''), 'removed'),
      notes = NULL,
      updated_at = NOW()
  WHERE operator_id = p_target_user_id
    AND is_active = true;

  UPDATE public.client_operator_assignments
  SET is_active = false,
      ended_at = NOW(),
      notes = NULL,
      updated_at = NOW()
  WHERE operator_id = p_target_user_id
    AND is_active = true;

  DELETE FROM public.client_supervisors
  WHERE supervisor_id = p_target_user_id;

  DELETE FROM public.user_supervisors
  WHERE user_id = p_target_user_id OR supervisor_id = p_target_user_id;

  UPDATE public.users
  SET supervisor_id = NULL,
      updated_at = NOW()
  WHERE supervisor_id = p_target_user_id;

  UPDATE public.machines
  SET current_operator_id = CASE WHEN current_operator_id = p_target_user_id THEN NULL ELSE current_operator_id END,
      operator_ids = array_remove(operator_ids, p_target_user_id),
      current_supervisor_id = CASE WHEN current_supervisor_id = p_target_user_id THEN NULL ELSE current_supervisor_id END,
      supervisor_ids = array_remove(supervisor_ids, p_target_user_id),
      engineer_id = CASE WHEN engineer_id = p_target_user_id THEN NULL ELSE engineer_id END,
      updated_at = NOW()
  WHERE current_operator_id = p_target_user_id
     OR p_target_user_id = ANY(operator_ids)
     OR current_supervisor_id = p_target_user_id
     OR p_target_user_id = ANY(supervisor_ids)
     OR engineer_id = p_target_user_id;

  -- Delete KYC documents, push tokens, notifications, preferences, and idempotency keys
  DELETE FROM public.user_documents WHERE user_id = p_target_user_id;
  DELETE FROM public.document_change_requests WHERE user_id = p_target_user_id;
  DELETE FROM public.push_devices WHERE user_id = p_target_user_id;
  DELETE FROM public.notifications WHERE user_id = p_target_user_id;
  DELETE FROM public.user_notification_preferences WHERE user_id = p_target_user_id;
  DELETE FROM public.idempotency_keys WHERE user_id = p_target_user_id;

  -- Scrub banking PII from preserved statutory payroll records
  UPDATE public.operator_payrolls
  SET bank_account_number = NULL,
      bank_ifsc_code = NULL,
      notes = NULL,
      updated_at = NOW()
  WHERE operator_id = p_target_user_id
    AND (bank_account_number IS NOT NULL OR bank_ifsc_code IS NOT NULL OR notes IS NOT NULL);

  -- Scrub PII in profile_change_requests
  UPDATE public.profile_change_requests
  SET current_data = '{}'::jsonb,
      requested_data = CASE
        WHEN requested_data->>'type' = 'account_deletion' THEN jsonb_build_object('type', 'account_deletion', 'redacted', true)
        ELSE jsonb_build_object('redacted', true)
      END,
      status = CASE
        WHEN status = 'pending' AND requested_data->>'type' = 'account_deletion' THEN 'approved'
        WHEN status = 'pending' THEN 'cancelled'
        ELSE status
      END,
      reviewed_by = CASE WHEN status = 'pending' THEN COALESCE(reviewed_by, v_actor_id) ELSE reviewed_by END,
      reviewed_at = CASE WHEN status = 'pending' THEN COALESCE(reviewed_at, NOW()) ELSE reviewed_at END,
      rejection_reason = CASE WHEN rejection_reason IS NOT NULL THEN 'Redacted upon account deletion' ELSE NULL END,
      updated_at = NOW()
  WHERE user_id = p_target_user_id;

  -- Scrub PII in account_deletion_requests
  UPDATE public.account_deletion_requests
  SET email = v_anonymized_email,
      full_name = 'Deleted User',
      phone = NULL,
      reason = 'Redacted upon account deletion',
      admin_notes = v_effective_reason,
      status = CASE WHEN status = 'pending' THEN 'approved' ELSE status END,
      reviewed_by = COALESCE(reviewed_by, v_actor_id),
      reviewed_at = COALESCE(reviewed_at, NOW()),
      updated_at = NOW()
  WHERE user_id = p_target_user_id
     OR (v_orig_email IS NOT NULL AND v_orig_email <> v_anonymized_email AND LOWER(email) = LOWER(v_orig_email));

  -- Scrub PII in approval_requests and cancel non-deletion pending approvals
  UPDATE public.approval_requests
  SET subject_label = 'Deleted User',
      summary = CASE
        WHEN type_key = 'account_deletion' THEN 'Account deletion processed'
        ELSE type_key || ' (Deleted User)'
      END,
      payload = (
        COALESCE(payload, '{}'::jsonb)
          - 'email' - 'full_name' - 'phone' - 'street'
          - 'aadhaar_number' - 'license_number'
          - 'bank_account_number' - 'bank_ifsc_code'
          - 'staging_path' - 'staging_thumb_path'
          - 'storage_path' - 'thumb_path'
          - 'current_data' - 'requested_data' - 'reason'
      ) || jsonb_build_object('redacted', true),
      status = CASE
        WHEN status = 'pending' AND type_key <> 'account_deletion' THEN 'cancelled'
        ELSE status
      END,
      decided_by = CASE
        WHEN status = 'pending' AND type_key <> 'account_deletion' THEN v_actor_id
        ELSE decided_by
      END,
      decided_at = CASE
        WHEN status = 'pending' AND type_key <> 'account_deletion' THEN NOW()
        ELSE decided_at
      END,
      decision_note = CASE
        WHEN status = 'pending' AND type_key <> 'account_deletion' THEN 'Cancelled upon account deletion'
        ELSE decision_note
      END,
      updated_at = NOW()
  WHERE requested_by = p_target_user_id
     OR subject_id = p_target_user_id
     OR public.approval_uuid_or_null(payload->>'user_id') = p_target_user_id;

  -- Scrub PII in historical approval_outbox rows (preserving deletion.execute storage_paths)
  UPDATE public.approval_outbox
  SET payload = jsonb_set(
        payload,
        '{payload}',
        (COALESCE(payload->'payload', '{}'::jsonb)
          - 'email' - 'full_name' - 'phone' - 'street'
          - 'aadhaar_number' - 'license_number'
          - 'bank_account_number' - 'bank_ifsc_code'
          - 'staging_path' - 'staging_thumb_path'
          - 'storage_path' - 'thumb_path'
          - 'current_data' - 'requested_data' - 'reason') || jsonb_build_object('redacted', true),
        true
      )
  WHERE topic IN ('approval.submitted', 'approval.decided')
    AND payload ? 'payload'
    AND (
      public.approval_uuid_or_null(payload->>'requested_by') = p_target_user_id
      OR public.approval_uuid_or_null(payload->>'subject_id') = p_target_user_id
      OR public.approval_uuid_or_null(payload->'payload'->>'user_id') = p_target_user_id
    );

  -- Scrub PII in audit_logs for this user
  UPDATE public.audit_logs
  SET actor_name = CASE WHEN user_id = p_target_user_id THEN 'Deleted User' ELSE actor_name END,
      entity_name = CASE
        WHEN target_user_id = p_target_user_id
          OR (entity_type IN ('user', 'account_deletion_request', 'profile_change_request', 'user_document') AND entity_id = p_target_user_id::text)
        THEN 'Deleted User'
        ELSE entity_name
      END,
      ip_address = CASE WHEN user_id = p_target_user_id THEN NULL ELSE ip_address END,
      details = CASE
        WHEN user_id = p_target_user_id OR target_user_id = p_target_user_id OR entity_id = p_target_user_id::text
        THEN jsonb_build_object('redacted', true, 'note', 'Personal details redacted upon account deletion')
        ELSE details
      END,
      before_state = CASE
        WHEN user_id = p_target_user_id OR target_user_id = p_target_user_id OR entity_id = p_target_user_id::text
        THEN jsonb_build_object('redacted', true)
        ELSE before_state
      END,
      after_state = CASE
        WHEN user_id = p_target_user_id OR target_user_id = p_target_user_id OR entity_id = p_target_user_id::text
        THEN jsonb_build_object('redacted', true)
        ELSE after_state
      END,
      metadata = CASE
        WHEN metadata IS NOT NULL AND (
          user_id = p_target_user_id
          OR target_user_id = p_target_user_id
          OR entity_id = p_target_user_id::text
          OR (metadata->>'userId') = p_target_user_id::text
          OR (metadata->>'target_user_id') = p_target_user_id::text
        )
        THEN (
          metadata
            - 'email' - 'target_email' - 'user_email' - 'phone'
            - 'target_name' - 'user_name' - 'full_name'
            - 'aadhaar_number' - 'license_number'
            - 'bank_account_number' - 'bank_ifsc_code'
            - 'deleted_emails' - 'rejected_emails' - 'approved_emails'
            - 'adminNotes' - 'admin_notes'
            - 'approved_by_email' - 'rejected_by_email'
        ) || jsonb_build_object('pii_redacted', true)
        ELSE metadata
      END
  WHERE user_id = p_target_user_id
     OR target_user_id = p_target_user_id
     OR (entity_type IN ('user', 'account_deletion_request', 'profile_change_request', 'user_document') AND entity_id = p_target_user_id::text)
     OR (metadata IS NOT NULL AND ((metadata->>'userId') = p_target_user_id::text OR (metadata->>'target_user_id') = p_target_user_id::text));

  -- Revoke all auth tokens/sessions/identities/MFA and permanently lock & scramble auth.users
  -- first so auth->public sync/email triggers match the anonymized identity cleanly.
  DELETE FROM auth.refresh_tokens
  WHERE user_id = p_target_user_id::text
     OR session_id IN (SELECT id FROM auth.sessions WHERE user_id = p_target_user_id);

  DELETE FROM auth.sessions WHERE user_id = p_target_user_id;
  DELETE FROM auth.mfa_factors WHERE user_id = p_target_user_id;
  DELETE FROM auth.identities WHERE user_id = p_target_user_id;

  UPDATE auth.users
  SET email = v_anonymized_email,
      phone = NULL,
      encrypted_password = NULL,
      raw_user_meta_data = '{}'::jsonb,
      raw_app_meta_data = COALESCE(raw_app_meta_data, '{}'::jsonb) || '{"account_deleted": true}'::jsonb,
      banned_until = '2999-12-31 23:59:59+00'::timestamptz,
      email_confirmed_at = NULL,
      phone_confirmed_at = NULL,
      email_change = '',
      phone_change = '',
      confirmation_token = '',
      recovery_token = '',
      updated_at = NOW()
  WHERE id = p_target_user_id;

  -- Anonymize public.users row (preserving id, role, employee_id, pay rates, machine_category)
  UPDATE public.users
  SET status = 'inactive',
      full_name = 'Deleted User',
      email = v_anonymized_email,
      phone = NULL,
      street = NULL,
      city = 'Redacted',
      district = 'Redacted',
      state = 'Redacted',
      state_id = NULL,
      aadhaar_number = NULL,
      license_number = NULL,
      bank_account_number = NULL,
      bank_ifsc_code = NULL,
      supervisor_id = NULL,
      shift_start_time = NULL,
      shift_end_time = NULL,
      complete_profile = false,
      updated_at = NOW()
  WHERE id = p_target_user_id;

  RETURN jsonb_build_object(
    'success', true,
    'action', 'anonymized',
    'user_id', p_target_user_id,
    'auth_anonymized', true,
    'preserved_records', v_has_historical_data,
    'hour_logs_count', v_hour_logs_count,
    'payrolls_count', v_payrolls_count,
    'assignments_count', v_assignments_count,
    'storage_paths', jsonb_build_object(
      'user_files', to_jsonb(v_user_files),
      'doc_staging', to_jsonb(v_doc_staging)
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.anonymize_and_deactivate_user_atomic(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.anonymize_and_deactivate_user_atomic(UUID, UUID, TEXT) TO service_role;

-- ------------------------------------------------------------------------------
-- 2. Unified approval_apply_account_deletion (replaces broken 'pending_deletion')
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.approval_apply_account_deletion(p_request_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $function$
DECLARE
  v_req RECORD;
  v_user_id UUID;
  v_email TEXT;
  v_actor_id UUID;
  v_anon_res JSONB;
BEGIN
  SELECT id, subject_id, requested_by, payload, decided_by, decision_note
  INTO v_req
  FROM public.approval_requests
  WHERE id = p_request_id;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  v_actor_id := COALESCE(auth.uid(), v_req.decided_by);
  v_email := NULLIF(TRIM(v_req.payload->>'email'), '');

  v_user_id := COALESCE(
    public.approval_uuid_or_null(v_req.payload->>'user_id'),
    v_req.subject_id,
    v_req.requested_by
  );

  IF v_user_id IS NULL AND v_email IS NOT NULL THEN
    SELECT id INTO v_user_id
    FROM public.users
    WHERE LOWER(email) = LOWER(v_email)
    LIMIT 1;
  END IF;

  IF v_user_id IS NOT NULL THEN
    v_anon_res := public.anonymize_and_deactivate_user_atomic(
      v_user_id,
      v_actor_id,
      COALESCE(v_req.decision_note, 'Approved by administrator. Account anonymized and de-provisioned.')
    );

    -- Enqueue storage purge side-effect with pre-deletion object paths
    INSERT INTO public.approval_outbox (topic, request_id, payload)
    VALUES (
      'deletion.execute',
      p_request_id,
      jsonb_build_object(
        'user_id', v_user_id,
        'storage_paths', COALESCE(v_anon_res->'storage_paths', jsonb_build_object('user_files', '[]'::jsonb, 'doc_staging', '[]'::jsonb))
      )
    );
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.approval_apply_account_deletion(uuid) FROM anon, PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.approval_apply_account_deletion(uuid) TO service_role;

-- ------------------------------------------------------------------------------
-- 3. Sync account_deletion_requests / profile_change_requests inside approval_decide
--    and block self-deletion even for super_admin on account_deletion.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.approval_decide(
  p_request_id uuid,
  p_decision text,
  p_note text DEFAULT NULL::text,
  p_expected_version integer DEFAULT NULL::integer,
  p_actor_id uuid DEFAULT NULL::uuid,
  p_idempotency_key text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public', 'pg_temp'
AS $function$
DECLARE
  v_req RECORD;
  v_type RECORD;
  v_caller_id UUID;
  v_caller_role TEXT;
  v_new_status public.approval_status;
  v_new_version INT;
  v_votes_approved INT;
  v_votes_rejected INT;
  v_target_user_id UUID;
  v_child_rec RECORD;
  v_bound_ids UUID[] := ARRAY[]::uuid[];
  v_outbox_payload JSONB;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    IF COALESCE(current_setting('role', true), 'none') IN ('postgres', 'service_role', 'none') THEN
      v_caller_id := p_actor_id;
    END IF;
    IF v_caller_id IS NULL THEN
      RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
    END IF;
  END IF;

  SELECT role INTO v_caller_role FROM public.users WHERE id = v_caller_id;
  IF v_caller_role IS NULL THEN
    v_caller_role := public.current_user_role();
  END IF;

  IF p_decision NOT IN ('approve', 'reject') THEN
    RAISE EXCEPTION 'Invalid decision: % (must be approve or reject)', p_decision
      USING ERRCODE = '22023';
  END IF;

  IF p_idempotency_key IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.approval_events
      WHERE meta->>'idempotency_key' = p_idempotency_key
    ) THEN
      SELECT status, version INTO v_new_status, v_new_version
      FROM public.approval_requests WHERE id = p_request_id;

      RETURN jsonb_build_object(
        'success', true,
        'request_id', p_request_id,
        'status', v_new_status,
        'decision', p_decision,
        'version', v_new_version,
        'idempotent', true
      );
    END IF;
  END IF;

  SELECT * INTO v_req
  FROM public.approval_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF v_req.id IS NULL THEN
    RAISE EXCEPTION 'Approval request % not found', p_request_id
      USING ERRCODE = 'P0002';
  END IF;

  IF v_req.status <> 'pending' THEN
    RAISE EXCEPTION 'Request is already in terminal state % (expected pending)', v_req.status
      USING ERRCODE = 'P0004';
  END IF;

  IF p_expected_version IS NOT NULL AND v_req.version <> p_expected_version THEN
    RAISE EXCEPTION 'Concurrency conflict: expected version %, current version %',
      p_expected_version, v_req.version
      USING ERRCODE = 'P0003';
  END IF;

  SELECT * INTO v_type
  FROM public.approval_types
  WHERE key = v_req.type_key;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Approval type % not found', v_req.type_key USING ERRCODE = '22023';
  END IF;

  IF v_caller_role IS NULL
     OR (
       v_caller_role NOT IN ('super_admin', 'postgres')
       AND NOT (v_caller_role = ANY(v_type.approver_roles))
     ) THEN
    RAISE EXCEPTION 'Role % is not authorized to decide % requests', COALESCE(v_caller_role, 'unknown'), v_req.type_key
      USING ERRCODE = '42501';
  END IF;

  -- Block self-approval (including account_deletion even for super_admin)
  IF (
       v_req.requested_by = v_caller_id
       OR public.approval_uuid_or_null(v_req.payload->>'user_id') = v_caller_id
       OR (v_req.type_key = 'account_deletion' AND v_req.subject_id = v_caller_id)
     )
     AND (
       v_req.type_key = 'account_deletion'
       OR (NOT v_type.allow_self_approve AND v_caller_role NOT IN ('super_admin', 'postgres'))
     ) THEN
    RAISE EXCEPTION 'Self-approval is prohibited for % requests', v_req.type_key
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.approval_decisions (
    request_id, approver_id, approver_role, decision, note, created_at
  ) VALUES (
    p_request_id, v_caller_id, v_caller_role, p_decision, p_note, now()
  )
  ON CONFLICT (request_id, approver_id) DO UPDATE SET
    approver_role = EXCLUDED.approver_role,
    decision = EXCLUDED.decision,
    note = EXCLUDED.note,
    created_at = now();

  SELECT
    count(*) FILTER (WHERE decision = 'approve'),
    count(*) FILTER (WHERE decision = 'reject')
  INTO v_votes_approved, v_votes_rejected
  FROM public.approval_decisions
  WHERE request_id = p_request_id;

  v_new_version := v_req.version + 1;
  v_new_status := NULL;

  IF v_votes_approved >= v_type.required_approvals THEN
    v_new_status := 'approved';
  ELSIF v_votes_rejected > 0 AND (v_type.required_approvals = 1 OR v_votes_rejected >= v_type.required_approvals) THEN
    v_new_status := 'rejected';
  END IF;

  v_bound_ids := ARRAY[p_request_id];

  IF v_new_status IS NOT NULL THEN
    UPDATE public.approval_requests
    SET
      status = v_new_status,
      decided_by = v_caller_id,
      decided_at = now(),
      decision_note = p_note,
      version = v_new_version,
      updated_at = now()
    WHERE id = p_request_id;

    FOR v_child_rec IN
      SELECT id, type_key, subject_id, payload FROM public.approval_requests
      WHERE parent_id = p_request_id AND status = 'pending'
      FOR UPDATE
    LOOP
      v_bound_ids := v_bound_ids || v_child_rec.id;

      UPDATE public.approval_requests
      SET
        status = v_new_status,
        decided_by = v_caller_id,
        decided_at = now(),
        decision_note = COALESCE(p_note, 'Decided with group request'),
        version = version + 1,
        updated_at = now()
      WHERE id = v_child_rec.id;

      INSERT INTO public.approval_decisions (
        request_id, approver_id, approver_role, decision, note, created_at
      ) VALUES (
        v_child_rec.id, v_caller_id, v_caller_role, p_decision, p_note, now()
      ) ON CONFLICT (request_id, approver_id) DO NOTHING;

      INSERT INTO public.approval_events (
        request_id, actor_id, actor_role, action, from_status, to_status, note, meta
      ) VALUES (
        v_child_rec.id, v_caller_id, v_caller_role, p_decision, 'pending', v_new_status, p_note,
        jsonb_build_object('parent_request_id', p_request_id, 'idempotency_key', p_idempotency_key)
      );

      IF v_child_rec.type_key = 'document_replace' THEN
        IF v_new_status = 'approved' THEN
          PERFORM public.approval_apply_document_replace(v_child_rec.id);
        ELSE
          UPDATE public.document_change_requests
          SET status = 'rejected', rejection_reason = p_note, reviewed_at = now(), reviewed_by = v_caller_id
          WHERE id = COALESCE(public.approval_uuid_or_null(v_child_rec.payload->>'request_id'), v_child_rec.subject_id);
        END IF;
      ELSIF v_child_rec.type_key = 'document_verify' THEN
        IF v_new_status = 'approved' THEN
          PERFORM public.approval_apply_document_verify(v_child_rec.id);
        ELSE
          UPDATE public.user_documents
          SET verification_status = 'rejected', status = 'rejected', verified_by = v_caller_id, verified_at = now(), rejection_reason = p_note, updated_at = now()
          WHERE id = public.approval_uuid_or_null(v_child_rec.payload->>'document_id') AND verification_status = 'pending';
        END IF;
      END IF;
    END LOOP;

    IF v_req.type_key = 'registration' THEN
      v_target_user_id := COALESCE(
        public.approval_uuid_or_null(v_req.payload->>'user_id'),
        v_req.subject_id,
        v_req.requested_by
      );

      IF v_new_status = 'approved' THEN
        UPDATE public.users SET status = 'active', updated_at = now() WHERE id = v_target_user_id;

        UPDATE public.user_documents
        SET verification_status = 'verified', status = 'verified', verified_by = v_caller_id, verified_at = now(), updated_at = now()
        WHERE user_id = v_target_user_id AND verification_status = 'pending';
      ELSE
        UPDATE public.users SET status = 'inactive', updated_at = now() WHERE id = v_target_user_id;

        UPDATE public.user_documents
        SET verification_status = 'rejected', status = 'rejected', verified_by = v_caller_id, verified_at = now(), rejection_reason = p_note, updated_at = now()
        WHERE user_id = v_target_user_id AND verification_status = 'pending';
      END IF;

    ELSIF v_req.type_key = 'document_verify' THEN
      IF v_new_status = 'approved' THEN
        PERFORM public.approval_apply_document_verify(p_request_id);
      ELSE
        v_target_user_id := COALESCE(
          public.approval_uuid_or_null(v_req.payload->>'user_id'),
          (SELECT user_id FROM public.user_documents WHERE id = public.approval_uuid_or_null(v_req.payload->>'document_id')),
          v_req.requested_by
        );
        UPDATE public.user_documents
        SET verification_status = 'rejected', status = 'rejected', verified_by = v_caller_id, verified_at = now(), rejection_reason = p_note, updated_at = now()
        WHERE (id = public.approval_uuid_or_null(v_req.payload->>'document_id') OR user_id = v_target_user_id) AND verification_status = 'pending';
      END IF;

    ELSIF v_req.type_key = 'document_replace' THEN
      IF v_new_status = 'approved' THEN
        PERFORM public.approval_apply_document_replace(p_request_id);
      ELSE
        UPDATE public.document_change_requests
        SET status = 'rejected', rejection_reason = p_note, reviewed_at = now(), reviewed_by = v_caller_id
        WHERE id = COALESCE(public.approval_uuid_or_null(v_req.payload->>'request_id'), v_req.subject_id);
      END IF;

    ELSIF v_req.type_key = 'profile_change' THEN
      IF v_new_status = 'approved' THEN
        PERFORM public.approval_apply_profile_change(p_request_id);
      END IF;

    ELSIF v_req.type_key = 'account_deletion' THEN
      v_target_user_id := COALESCE(
        public.approval_uuid_or_null(v_req.payload->>'user_id'),
        v_req.subject_id,
        v_req.requested_by
      );

      IF v_new_status = 'approved' THEN
        PERFORM public.approval_apply_account_deletion(p_request_id);
      ELSE
        UPDATE public.account_deletion_requests
        SET status = 'rejected',
            admin_notes = COALESCE(NULLIF(TRIM(p_note), ''), 'Request declined by administrator.'),
            reviewed_by = v_caller_id,
            reviewed_at = now(),
            updated_at = now()
        WHERE (user_id = v_target_user_id OR id = v_req.subject_id)
          AND status = 'pending';

        UPDATE public.profile_change_requests
        SET status = 'rejected',
            rejection_reason = COALESCE(NULLIF(TRIM(p_note), ''), 'Request declined by administrator.'),
            reviewed_by = v_caller_id,
            reviewed_at = now(),
            updated_at = now()
        WHERE (user_id = v_target_user_id OR id = v_req.subject_id)
          AND status = 'pending'
          AND requested_data->>'type' = 'account_deletion';
      END IF;
    END IF;

    v_outbox_payload := CASE
      WHEN v_req.type_key = 'account_deletion' AND v_new_status = 'approved' THEN
        (COALESCE(v_req.payload, '{}'::jsonb)
          - 'email' - 'full_name' - 'phone' - 'street'
          - 'aadhaar_number' - 'license_number'
          - 'bank_account_number' - 'bank_ifsc_code' - 'reason') || jsonb_build_object('redacted', true)
      ELSE v_req.payload
    END;

    INSERT INTO public.approval_outbox (topic, request_id, payload)
    VALUES (
      'approval.decided',
      p_request_id,
      jsonb_build_object(
        'type_key', v_req.type_key,
        'decision', p_decision,
        'status', v_new_status,
        'decided_by', v_caller_id,
        'subject_id', v_req.subject_id,
        'requested_by', v_req.requested_by,
        'payload', v_outbox_payload
      )
    );

    INSERT INTO public.approval_events (
      request_id, actor_id, actor_role, action, from_status, to_status, note, meta
    ) VALUES (
      p_request_id,
      v_caller_id,
      v_caller_role,
      p_decision,
      v_req.status,
      v_new_status,
      p_note,
      jsonb_build_object('idempotency_key', p_idempotency_key)
    );
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'request_id', p_request_id,
    'status', COALESCE(v_new_status, v_req.status),
    'decision', p_decision,
    'version', v_new_version,
    'decided', (v_new_status IS NOT NULL),
    'bound_request_ids', v_bound_ids
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.approval_decide(uuid, text, text, integer, uuid, text) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.approval_decide(uuid, text, text, integer, uuid, text) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 4. Upgrade approve_account_deletion_request_atomic to invoke full erasure
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.approve_account_deletion_request_atomic(
  p_request_id UUID,
  p_admin_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_caller_id UUID;
  v_caller_role TEXT;
  v_del_req RECORD;
  v_target_user_id UUID;
  v_target_user RECORD;
  v_final_notes TEXT;
  v_direct_updated INTEGER := 0;
  v_fallback_updated INTEGER := 0;
  v_anon_res JSONB := '{}'::jsonb;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required. Please sign in.');
  END IF;

  v_caller_role := public.current_user_role();
  IF v_caller_role NOT IN ('super_admin', 'admin', 'manager', 'hr') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Permission denied. Only Super Admin, Admin, Manager, and HR can authorize account deletions.');
  END IF;

  SELECT * INTO v_del_req
  FROM public.account_deletion_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    SELECT id, user_id, requester_role AS role, status,
           (requested_data->>'email') AS email,
           (requested_data->>'full_name') AS full_name,
           (requested_data->>'phone') AS phone,
           (requested_data->>'reason') AS reason
    INTO v_del_req
    FROM public.profile_change_requests
    WHERE id = p_request_id
    FOR UPDATE;
  END IF;

  IF v_del_req.id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Account deletion request not found.');
  END IF;

  IF v_del_req.status <> 'pending' THEN
    RETURN jsonb_build_object('success', false, 'error', format('Request is already %s.', v_del_req.status));
  END IF;

  v_target_user_id := v_del_req.user_id;
  IF v_target_user_id IS NULL AND v_del_req.email IS NOT NULL THEN
    SELECT id INTO v_target_user_id FROM public.users WHERE LOWER(email) = LOWER(v_del_req.email) LIMIT 1;
  END IF;

  IF v_target_user_id IS NOT NULL THEN
    SELECT * INTO v_target_user FROM public.users WHERE id = v_target_user_id;

    IF v_target_user.role = 'super_admin' THEN
      RETURN jsonb_build_object('success', false, 'error', 'Super Administrator accounts cannot be deleted.');
    END IF;

    IF v_target_user_id = v_caller_id THEN
      RETURN jsonb_build_object('success', false, 'error', 'You cannot approve your own account deletion request.');
    END IF;

    IF v_caller_role IN ('manager', 'hr') AND v_target_user.role IN ('super_admin', 'admin') THEN
      RETURN jsonb_build_object('success', false, 'error', 'Permission denied. Only Super Admins and Admins can authorize deletions for management accounts.');
    END IF;
  END IF;

  v_final_notes := COALESCE(NULLIF(TRIM(p_admin_notes), ''), 'Approved by administrator. Account anonymized and de-provisioned.');

  UPDATE public.account_deletion_requests
  SET status = 'approved',
      admin_notes = v_final_notes,
      reviewed_by = v_caller_id,
      reviewed_at = NOW(),
      updated_at = NOW(),
      email = CASE WHEN v_target_user_id IS NULL THEN 'deleted+' || p_request_id::text || '@anonymized.local' ELSE email END,
      full_name = CASE WHEN v_target_user_id IS NULL THEN 'Deleted User' ELSE full_name END,
      phone = CASE WHEN v_target_user_id IS NULL THEN NULL ELSE phone END,
      reason = CASE WHEN v_target_user_id IS NULL THEN 'Redacted upon account deletion' ELSE reason END
  WHERE id = p_request_id
    AND status = 'pending';
  GET DIAGNOSTICS v_direct_updated = ROW_COUNT;

  UPDATE public.profile_change_requests
  SET status = 'approved',
      reviewed_by = v_caller_id,
      reviewed_at = NOW(),
      updated_at = NOW()
  WHERE id = p_request_id
    AND status = 'pending';
  GET DIAGNOSTICS v_fallback_updated = ROW_COUNT;

  IF (v_direct_updated + v_fallback_updated) = 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Request is no longer pending.');
  END IF;

  IF v_target_user_id IS NOT NULL THEN
    v_anon_res := public.anonymize_and_deactivate_user_atomic(v_target_user_id, v_caller_id, v_final_notes);

    INSERT INTO public.approval_outbox (topic, request_id, payload)
    VALUES (
      'deletion.execute',
      NULL,
      jsonb_build_object(
        'user_id', v_target_user_id,
        'storage_paths', COALESCE(v_anon_res->'storage_paths', jsonb_build_object('user_files', '[]'::jsonb, 'doc_staging', '[]'::jsonb))
      )
    );
  END IF;

  INSERT INTO public.audit_logs (
    user_id,
    target_user_id,
    action,
    entity_type,
    entity_id,
    details,
    metadata,
    created_at
  ) VALUES (
    v_caller_id,
    v_target_user_id,
    'user.account_deleted',
    'account_deletion_request',
    p_request_id::text,
    jsonb_build_object('summary', 'Account deletion request approved and PII scrubbed.'),
    jsonb_build_object(
      'request_id', p_request_id,
      'target_user_id', v_target_user_id,
      'approved_by_id', v_caller_id,
      'approved_by_role', v_caller_role,
      'pii_redacted', true
    ),
    NOW()
  );

  RETURN jsonb_build_object(
    'success', true,
    'message', 'Account deletion request approved and personal data scrubbed.',
    'user_id', v_target_user_id,
    'auth_anonymized', COALESCE((v_anon_res->>'auth_anonymized')::boolean, false),
    'storage_paths', COALESCE(v_anon_res->'storage_paths', jsonb_build_object('user_files', '[]'::jsonb, 'doc_staging', '[]'::jsonb))
  );
END;
$$;

REVOKE ALL ON FUNCTION public.approve_account_deletion_request_atomic(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_account_deletion_request_atomic(UUID, TEXT) TO authenticated;

-- ------------------------------------------------------------------------------
-- 5. Upgrade deactivate_user_atomic, delete_or_deactivate_user_atomic,
--    and bulk_delete_or_deactivate_users_atomic to use unified anonymization
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.deactivate_user_atomic(
  p_target_user_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_caller_id UUID;
  v_caller_role TEXT;
  v_target_user RECORD;
  v_anon_res JSONB;
  v_has_historical_data BOOLEAN := FALSE;
  v_hour_logs_count INT := 0;
  v_payrolls_count INT := 0;
  v_result_message TEXT;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required. Please sign in.';
  END IF;

  SELECT role INTO v_caller_role FROM public.users WHERE id = v_caller_id;
  IF v_caller_role NOT IN ('super_admin', 'admin') THEN
    RAISE EXCEPTION 'Unauthorized: Only Super Admins and Admins can delete or deactivate users.';
  END IF;

  SELECT * INTO v_target_user FROM public.users WHERE id = p_target_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target user not found.';
  END IF;

  IF v_caller_id = p_target_user_id THEN
    RAISE EXCEPTION 'You cannot delete your own account.';
  END IF;

  IF v_caller_role = 'admin' AND v_target_user.role = 'super_admin' THEN
    RAISE EXCEPTION 'Only Super Admins can delete or deactivate Super Admin accounts.';
  END IF;

  v_anon_res := public.anonymize_and_deactivate_user_atomic(
    p_target_user_id,
    v_caller_id,
    'Deactivated and anonymized by administrator.'
  );

  v_has_historical_data := COALESCE((v_anon_res->>'preserved_records')::boolean, false);
  v_hour_logs_count := COALESCE((v_anon_res->>'hour_logs_count')::int, 0);
  v_payrolls_count := COALESCE((v_anon_res->>'payrolls_count')::int, 0);

  INSERT INTO public.approval_outbox (topic, request_id, payload)
  VALUES (
    'deletion.execute',
    NULL,
    jsonb_build_object(
      'user_id', p_target_user_id,
      'storage_paths', COALESCE(v_anon_res->'storage_paths', jsonb_build_object('user_files', '[]'::jsonb, 'doc_staging', '[]'::jsonb))
    )
  );

  IF v_has_historical_data THEN
    v_result_message := 'Account anonymized and deactivated. ' || v_hour_logs_count || ' anonymized shift log(s) and statutory financial records were retained for compliance.';
  ELSE
    v_result_message := 'Account anonymized and deactivated.';
  END IF;

  INSERT INTO public.audit_logs (
    action,
    entity_type,
    entity_id,
    user_id,
    target_user_id,
    details,
    metadata,
    created_at
  ) VALUES (
    'user.deactivated_for_retention',
    'user',
    p_target_user_id::text,
    v_caller_id,
    p_target_user_id,
    to_jsonb(v_result_message),
    jsonb_build_object(
      'reason', 'Anonymized and deactivated to scrub PII/KYC while preserving anonymized statutory telemetry',
      'hour_logs_count', v_hour_logs_count,
      'payrolls_count', v_payrolls_count,
      'performed_by_id', v_caller_id,
      'performed_by_role', v_caller_role,
      'pii_redacted', true
    ),
    NOW()
  );

  RETURN jsonb_build_object(
    'success', TRUE,
    'action', 'anonymized',
    'user_id', p_target_user_id,
    'auth_anonymized', COALESCE((v_anon_res->>'auth_anonymized')::boolean, false),
    'preserved_records', v_has_historical_data,
    'hour_logs_count', v_hour_logs_count,
    'payrolls_count', v_payrolls_count,
    'storage_paths', COALESCE(v_anon_res->'storage_paths', jsonb_build_object('user_files', '[]'::jsonb, 'doc_staging', '[]'::jsonb)),
    'message', v_result_message
  );
END;
$$;

REVOKE ALL ON FUNCTION public.deactivate_user_atomic(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.deactivate_user_atomic(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.delete_or_deactivate_user_atomic(
  p_target_user_id UUID,
  p_force_permanent BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
BEGIN
  RETURN public.deactivate_user_atomic(p_target_user_id);
END;
$$;

REVOKE ALL ON FUNCTION public.delete_or_deactivate_user_atomic(UUID, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_or_deactivate_user_atomic(UUID, BOOLEAN) TO authenticated;

CREATE OR REPLACE FUNCTION public.bulk_delete_or_deactivate_users_atomic(
  p_user_ids UUID[]
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_caller_id UUID;
  v_caller_role TEXT;
  v_target_id UUID;
  v_res JSONB;
  v_success_count INT := 0;
  v_failed_count INT := 0;
  v_errors JSONB := '[]'::JSONB;
  v_processed_users JSONB := '[]'::JSONB;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required. Please sign in.';
  END IF;

  SELECT role INTO v_caller_role FROM public.users WHERE id = v_caller_id;
  IF v_caller_role NOT IN ('super_admin', 'admin') THEN
    RAISE EXCEPTION 'Unauthorized: Only Super Admins and Admins can delete or deactivate users.';
  END IF;

  FOREACH v_target_id IN ARRAY p_user_ids
  LOOP
    BEGIN
      v_res := public.deactivate_user_atomic(v_target_id);
      IF (v_res->>'success')::BOOLEAN THEN
        v_success_count := v_success_count + 1;
        v_processed_users := v_processed_users || jsonb_build_array(
          jsonb_build_object(
            'user_id', v_target_id,
            'storage_paths', COALESCE(v_res->'storage_paths', jsonb_build_object('user_files', '[]'::jsonb, 'doc_staging', '[]'::jsonb))
          )
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_failed_count := v_failed_count + 1;
      v_errors := v_errors || jsonb_build_object(
        'user_id', v_target_id,
        'error', SQLERRM
      );
    END;
  END LOOP;

  RETURN jsonb_build_object(
    'success', (v_success_count > 0),
    'total_requested', COALESCE(array_length(p_user_ids, 1), 0),
    'success_count', v_success_count,
    'failed_count', v_failed_count,
    'errors', v_errors,
    'processed_users', v_processed_users,
    'message', 'Processed ' || v_success_count || ' account(s) safely anonymized and deactivated.'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.bulk_delete_or_deactivate_users_atomic(UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bulk_delete_or_deactivate_users_atomic(UUID[]) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
