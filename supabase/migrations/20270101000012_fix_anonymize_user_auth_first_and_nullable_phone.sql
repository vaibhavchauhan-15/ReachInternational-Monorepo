-- ==============================================================================
-- Fix account anonymization ordering + nullable phone compatibility for Production
--
-- Ensures:
--   1. public.users.phone allows NULL when anonymize_and_deactivate_user_atomic
--      scrubs personal phone numbers (matching baseline schema).
--   2. auth.users is anonymized BEFORE public.users so email-sync triggers
--      (trigger_on_auth_user_email_updated / trigger_users_require_email) never
--      reject anonymized email updates on Production.
-- ==============================================================================

BEGIN;

ALTER TABLE public.users ALTER COLUMN phone DROP NOT NULL;

CREATE OR REPLACE FUNCTION public.anonymize_and_deactivate_user_atomic(
  p_target_user_id uuid,
  p_actor_id uuid DEFAULT NULL::uuid,
  p_reason text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth', 'pg_temp'
AS $function$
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

  DELETE FROM public.client_supervisors WHERE supervisor_id = p_target_user_id;
  DELETE FROM public.user_supervisors WHERE user_id = p_target_user_id OR supervisor_id = p_target_user_id;
  UPDATE public.users SET supervisor_id = NULL, updated_at = NOW() WHERE supervisor_id = p_target_user_id;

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

  DELETE FROM public.user_documents WHERE user_id = p_target_user_id;
  DELETE FROM public.document_change_requests WHERE user_id = p_target_user_id;
  DELETE FROM public.push_devices WHERE user_id = p_target_user_id;
  DELETE FROM public.notifications WHERE user_id = p_target_user_id;
  DELETE FROM public.user_notification_preferences WHERE user_id = p_target_user_id;
  DELETE FROM public.idempotency_keys WHERE user_id = p_target_user_id;

  UPDATE public.operator_payrolls
  SET bank_account_number = NULL, bank_ifsc_code = NULL, notes = NULL, updated_at = NOW()
  WHERE operator_id = p_target_user_id
    AND (bank_account_number IS NOT NULL OR bank_ifsc_code IS NOT NULL OR notes IS NOT NULL);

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

  UPDATE public.approval_requests
  SET subject_label = 'Deleted User',
      summary = CASE WHEN type_key = 'account_deletion' THEN 'Account deletion processed' ELSE type_key || ' (Deleted User)' END,
      payload = (
        COALESCE(payload, '{}'::jsonb)
          - 'email' - 'full_name' - 'phone' - 'street'
          - 'aadhaar_number' - 'license_number'
          - 'bank_account_number' - 'bank_ifsc_code'
          - 'staging_path' - 'staging_thumb_path'
          - 'storage_path' - 'thumb_path'
          - 'current_data' - 'requested_data' - 'reason'
      ) || jsonb_build_object('redacted', true),
      status = CASE WHEN status = 'pending' AND type_key <> 'account_deletion' THEN 'cancelled' ELSE status END,
      decided_by = CASE WHEN status = 'pending' AND type_key <> 'account_deletion' THEN v_actor_id ELSE decided_by END,
      decided_at = CASE WHEN status = 'pending' AND type_key <> 'account_deletion' THEN NOW() ELSE decided_at END,
      decision_note = CASE WHEN status = 'pending' AND type_key <> 'account_deletion' THEN 'Cancelled upon account deletion' ELSE decision_note END,
      updated_at = NOW()
  WHERE requested_by = p_target_user_id
     OR subject_id = p_target_user_id
     OR public.approval_uuid_or_null(payload->>'user_id') = p_target_user_id;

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

  UPDATE public.audit_logs
  SET actor_name = CASE WHEN user_id = p_target_user_id THEN 'Deleted User' ELSE actor_name END,
      entity_name = CASE WHEN target_user_id = p_target_user_id OR (entity_type IN ('user', 'account_deletion_request', 'profile_change_request', 'user_document') AND entity_id = p_target_user_id::text) THEN 'Deleted User' ELSE entity_name END,
      ip_address = CASE WHEN user_id = p_target_user_id THEN NULL ELSE ip_address END,
      details = CASE WHEN user_id = p_target_user_id OR target_user_id = p_target_user_id OR entity_id = p_target_user_id::text THEN jsonb_build_object('redacted', true, 'note', 'Personal details redacted upon account deletion') ELSE details END,
      before_state = CASE WHEN user_id = p_target_user_id OR target_user_id = p_target_user_id OR entity_id = p_target_user_id::text THEN jsonb_build_object('redacted', true) ELSE before_state END,
      after_state = CASE WHEN user_id = p_target_user_id OR target_user_id = p_target_user_id OR entity_id = p_target_user_id::text THEN jsonb_build_object('redacted', true) ELSE after_state END,
      metadata = CASE
        WHEN metadata IS NOT NULL AND (user_id = p_target_user_id OR target_user_id = p_target_user_id OR entity_id = p_target_user_id::text OR (metadata->>'userId') = p_target_user_id::text OR (metadata->>'target_user_id') = p_target_user_id::text)
        THEN (metadata - 'email' - 'target_email' - 'user_email' - 'phone' - 'target_name' - 'user_name' - 'full_name' - 'aadhaar_number' - 'license_number' - 'bank_account_number' - 'bank_ifsc_code' - 'deleted_emails' - 'rejected_emails' - 'approved_emails' - 'adminNotes' - 'admin_notes' - 'approved_by_email' - 'rejected_by_email') || jsonb_build_object('pii_redacted', true)
        ELSE metadata
      END
  WHERE user_id = p_target_user_id
     OR target_user_id = p_target_user_id
     OR (entity_type IN ('user', 'account_deletion_request', 'profile_change_request', 'user_document') AND entity_id = p_target_user_id::text)
     OR (metadata IS NOT NULL AND ((metadata->>'userId') = p_target_user_id::text OR (metadata->>'target_user_id') = p_target_user_id::text));

  -- Revoke auth sessions/identities and scramble auth.users first so email-sync
  -- triggers on public.users see matching auth.users.email on Production.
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

  UPDATE public.users
  SET status = 'inactive', full_name = 'Deleted User', email = v_anonymized_email, phone = NULL, street = NULL,
      city = 'Redacted', district = 'Redacted', state = 'Redacted', state_id = NULL,
      aadhaar_number = NULL, license_number = NULL, bank_account_number = NULL, bank_ifsc_code = NULL,
      supervisor_id = NULL, shift_start_time = NULL, shift_end_time = NULL, complete_profile = false, updated_at = NOW()
  WHERE id = p_target_user_id;

  RETURN jsonb_build_object(
    'success', true, 'action', 'anonymized', 'user_id', p_target_user_id, 'auth_anonymized', true,
    'preserved_records', v_has_historical_data, 'hour_logs_count', v_hour_logs_count,
    'payrolls_count', v_payrolls_count, 'assignments_count', v_assignments_count,
    'storage_paths', jsonb_build_object('user_files', to_jsonb(v_user_files), 'doc_staging', to_jsonb(v_doc_staging))
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.anonymize_and_deactivate_user_atomic(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.anonymize_and_deactivate_user_atomic(UUID, UUID, TEXT) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
