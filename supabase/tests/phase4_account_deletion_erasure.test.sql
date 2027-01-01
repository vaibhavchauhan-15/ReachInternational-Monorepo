-- ==============================================================================
-- Phase 4 Account Deletion & Full PII/KYC/Auth Erasure Verification Script
-- Safe to run inside a single rolled-back transaction (BEGIN ... ROLLBACK) on Dev DB.
-- Verifies:
--   1. Unified anonymize_and_deactivate_user_atomic exists & has least-privilege grants
--   2. No 'pending_deletion' CHECK violation, no public.employees or .status mismatch
--   3. Behavioral check: scrubs PII/KYC/auth/push/notif/payroll-bank while
--      preserving anonymized machine_hour_logs & operator_payrolls ledger totals.
-- ==============================================================================

BEGIN;

DO $$
DECLARE
  v_fn_def TEXT;
  v_admin_id UUID := gen_random_uuid();
  v_op_id UUID := gen_random_uuid();
  v_req_id UUID := gen_random_uuid();
  v_approval_id UUID := gen_random_uuid();
  v_doc_type TEXT;
  v_machine_id UUID;
  v_res JSONB;
  v_user_row RECORD;
  v_payroll_row RECORD;
  v_remaining_docs INT;
  v_remaining_push INT;
  v_remaining_notif INT;
  v_remaining_identities INT;
  v_remaining_sessions INT;
  v_auth_banned TIMESTAMPTZ;
  v_auth_pwd TEXT;
  v_auth_email TEXT;
  v_outbox_del INT;
  v_self_blocked BOOLEAN := FALSE;
  v_log_count INT;
BEGIN
  IF to_regprocedure('public.anonymize_and_deactivate_user_atomic(uuid, uuid, text)') IS NULL THEN
    RAISE EXCEPTION 'FAIL: public.anonymize_and_deactivate_user_atomic(uuid, uuid, text) is missing';
  END IF;

  SELECT pg_get_functiondef('public.approval_apply_account_deletion(uuid)'::regprocedure) INTO v_fn_def;
  IF v_fn_def ILIKE '%pending_deletion%' THEN
    RAISE EXCEPTION 'FAIL: approval_apply_account_deletion still references invalid status pending_deletion';
  END IF;

  SELECT pg_get_functiondef('public.deactivate_user_atomic(uuid)'::regprocedure) INTO v_fn_def;
  IF v_fn_def ILIKE '%public.employees%' OR v_fn_def ~* 'operator_machine_assignments.*status\s*=' THEN
    RAISE EXCEPTION 'FAIL: deactivate_user_atomic references invalid schema';
  END IF;

  IF has_function_privilege('anon', 'public.anonymize_and_deactivate_user_atomic(uuid, uuid, text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.anonymize_and_deactivate_user_atomic(uuid, uuid, text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: anonymize_and_deactivate_user_atomic must not be directly executable by anon or authenticated';
  END IF;

  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, raw_user_meta_data, created_at, updated_at)
  VALUES
    (v_admin_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p4admin+' || v_admin_id || '@test.local', 'crypt_secret', '{"full_name":"Phase4 Test Admin","city":"Pune","district":"Pune","state":"Maharashtra","role":"admin"}', NOW(), NOW()),
    (v_op_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p4op+' || v_op_id || '@test.local', 'crypt_secret', '{"full_name":"Sensitive Operator","city":"Mumbai","district":"Mumbai","state":"Maharashtra","role":"operator"}', NOW(), NOW());

  INSERT INTO auth.identities (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
  VALUES (gen_random_uuid(), v_op_id, jsonb_build_object('sub', v_op_id::text), 'email', v_op_id::text, NOW(), NOW(), NOW());

  INSERT INTO auth.sessions (id, user_id, created_at, updated_at)
  VALUES (gen_random_uuid(), v_op_id, NOW(), NOW());

  UPDATE public.users SET status = 'active', role = 'admin', complete_profile = true WHERE id = v_admin_id;
  UPDATE public.users
  SET status = 'active', role = 'operator', phone = '9000022222',
      aadhaar_number = '998877665544', license_number = 'MH1420200012345',
      bank_account_number = '334455667788', bank_ifsc_code = 'SBIN0001234', complete_profile = true
  WHERE id = v_op_id;

  SELECT code INTO v_doc_type FROM public.user_document_types LIMIT 1;
  IF v_doc_type IS NOT NULL THEN
    INSERT INTO public.user_documents (user_id, document_type_code, storage_path, thumb_path, mime_type, file_size_bytes, status, verification_status)
    VALUES (v_op_id, v_doc_type, 'documents/' || v_op_id || '/aadhaar/test.jpg', 'documents/' || v_op_id || '/aadhaar/test_thumb.jpg', 'image/jpeg', 1024, 'verified', 'verified');

    INSERT INTO public.document_change_requests (user_id, document_type_code, staging_path, status)
    VALUES (v_op_id, v_doc_type, 'replace/' || v_op_id || '/aadhaar/staged.jpg', 'pending');
  END IF;

  INSERT INTO public.push_devices (user_id, platform, provider, token, is_active, fail_count)
  VALUES (v_op_id, 'android', 'expo', 'ExponentPushToken[p4test_' || v_op_id || ']', true, 0);

  INSERT INTO public.notifications (user_id, title, message, category, severity, priority, source)
  VALUES (v_op_id, 'Test Shift Reminder', 'Private alert', 'shifts', 'info', 'normal', 'test');

  INSERT INTO public.operator_payrolls (
    operator_id, payroll_month, daily_rate, ot_hourly_rate, work_days,
    normal_hours, ot_hours, regular_pay, ot_pay, total_pay, status,
    bank_account_number, bank_ifsc_code, notes
  ) VALUES (
    v_op_id, '2026-11-01', 800, 150, 20,
    160, 10, 16000, 1500, 17500, 'approved',
    '334455667788', 'SBIN0001234', 'Sensitive bank note'
  );

  SELECT id INTO v_machine_id FROM public.machines LIMIT 1;
  IF v_machine_id IS NOT NULL THEN
    INSERT INTO public.operator_machine_assignments (machine_id, operator_id, shift_start_time, shift_end_time, is_active, assigned_by, valid_from)
    VALUES (v_machine_id, v_op_id, '09:00', '17:00', true, v_admin_id, (NOW() AT TIME ZONE 'Asia/Kolkata')::date - 5);

    INSERT INTO public.machine_hour_logs (machine_id, operator_id, entered_by, log_date, shift, shift_code, start_time, end_time, start_meter, end_meter, overtime_hours)
    VALUES (v_machine_id, v_op_id, v_op_id, (NOW() AT TIME ZONE 'Asia/Kolkata')::date - 1, 'Day', 'day', '09:00', '17:00', 100.0, 108.0, 0.0);
  END IF;

  INSERT INTO public.account_deletion_requests (id, user_id, email, full_name, phone, role, reason, source, status)
  VALUES (v_req_id, v_op_id, 'p4op+' || v_op_id || '@test.local', 'Sensitive Operator', '9000022222', 'operator', 'Privacy request', 'mobile', 'pending');

  INSERT INTO public.approval_requests (id, type_key, subject_type, subject_id, subject_label, requested_by, status, summary, payload, version)
  VALUES (v_approval_id, 'account_deletion', 'user', v_op_id, 'Sensitive Operator', v_op_id, 'pending', 'Delete Sensitive Operator', jsonb_build_object('user_id', v_op_id, 'email', 'p4op+' || v_op_id || '@test.local'), 1);

  -- Confirm self-deletion is blocked even inside unified anonymization RPC
  BEGIN
    PERFORM public.anonymize_and_deactivate_user_atomic(v_admin_id, v_admin_id, 'Self delete');
  EXCEPTION WHEN OTHERS THEN
    v_self_blocked := TRUE;
  END;
  IF NOT v_self_blocked THEN
    RAISE EXCEPTION 'FAIL: Self deletion must be blocked';
  END IF;

  -- Invoke approval_decide as admin through the unified approval engine (proves no 'pending_deletion' error!)
  v_res := public.approval_decide(v_approval_id, 'approve', 'Approved in Phase 4 behavioral test', 1, v_admin_id, NULL);
  IF COALESCE((v_res->>'success')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'FAIL: approval_decide(account_deletion) failed: %', v_res;
  END IF;

  -- Check public.users anonymization
  SELECT * INTO v_user_row FROM public.users WHERE id = v_op_id;
  IF v_user_row.status <> 'inactive'
     OR v_user_row.full_name <> 'Deleted User'
     OR v_user_row.email <> ('deleted+' || v_op_id || '@anonymized.local')
     OR v_user_row.phone IS NOT NULL
     OR v_user_row.aadhaar_number IS NOT NULL
     OR v_user_row.license_number IS NOT NULL
     OR v_user_row.bank_account_number IS NOT NULL
     OR v_user_row.bank_ifsc_code IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL: public.users PII/KYC fields not fully anonymized: %', row_to_json(v_user_row);
  END IF;

  -- Check statutory payroll totals preserved + banking scrubbed
  SELECT * INTO v_payroll_row FROM public.operator_payrolls WHERE operator_id = v_op_id AND payroll_month = '2026-11-01';
  IF v_payroll_row.total_pay <> 17500 OR v_payroll_row.bank_account_number IS NOT NULL OR v_payroll_row.bank_ifsc_code IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL: operator_payrolls banking not scrubbed or total_pay altered';
  END IF;

  IF v_machine_id IS NOT NULL THEN
    SELECT COUNT(*) INTO v_log_count FROM public.machine_hour_logs WHERE operator_id = v_op_id;
    IF v_log_count <> 1 THEN
      RAISE EXCEPTION 'FAIL: machine_hour_logs count altered (expected 1, got %)', v_log_count;
    END IF;
  END IF;

  -- Check deletion of KYC/push/notifications, auth session/identity revocation, and deletion.execute outbox queueing
  SELECT COUNT(*) INTO v_remaining_docs FROM public.user_documents WHERE user_id = v_op_id;
  SELECT COUNT(*) INTO v_remaining_push FROM public.push_devices WHERE user_id = v_op_id;
  SELECT COUNT(*) INTO v_remaining_notif FROM public.notifications WHERE user_id = v_op_id;
  SELECT COUNT(*) INTO v_remaining_identities FROM auth.identities WHERE user_id = v_op_id;
  SELECT COUNT(*) INTO v_remaining_sessions FROM auth.sessions WHERE user_id = v_op_id;
  SELECT COUNT(*) INTO v_outbox_del FROM public.approval_outbox WHERE topic = 'deletion.execute' AND request_id = v_approval_id;
  SELECT banned_until, encrypted_password, email INTO v_auth_banned, v_auth_pwd, v_auth_email FROM auth.users WHERE id = v_op_id;

  IF v_remaining_docs > 0 OR v_remaining_push > 0 OR v_remaining_notif > 0
     OR v_remaining_identities > 0 OR v_remaining_sessions > 0 OR v_outbox_del <> 1 THEN
    RAISE EXCEPTION 'FAIL: Leftover/missing records (docs=%, push=%, notif=%, ids=%, sess=%, outbox=%)',
      v_remaining_docs, v_remaining_push, v_remaining_notif, v_remaining_identities, v_remaining_sessions, v_outbox_del;
  END IF;

  IF v_auth_banned IS NULL OR v_auth_banned <= NOW() OR v_auth_pwd IS NOT NULL
     OR v_auth_email <> ('deleted+' || v_op_id || '@anonymized.local') THEN
    RAISE EXCEPTION 'FAIL: auth.users not banned/scrambled/password-wiped';
  END IF;

  RAISE NOTICE 'PASS: Phase 4 unified account deletion behavioral checks succeeded cleanly.';
END $$;

ROLLBACK;
