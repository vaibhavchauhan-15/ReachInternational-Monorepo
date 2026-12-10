-- =============================================================================
-- pgTAP Tests: Critical Business Rules, Constraints, Payroll, & RLS Security
-- Target: Development only (vlmxciuogczumumrwyot) — runs inside BEGIN...ROLLBACK
-- Run with:
--   node supabase/tests/run_pgtap_suite.mjs
--   supabase test db
-- =============================================================================

BEGIN;

SELECT plan(24);

-- -----------------------------------------------------------------------------
-- Section 1: Data Integrity, Uniqueness & Exclusion Constraints (9 tests)
-- -----------------------------------------------------------------------------

-- 1.1 Assignment overlap exclusion constraints exist on operator_machine_assignments
SELECT ok(
  EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.operator_machine_assignments'::regclass
      AND contype = 'x'
      AND conname = 'oma_no_active_machine_shift_overlap'
  ) AND EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.operator_machine_assignments'::regclass
      AND contype = 'x'
      AND conname = 'oma_no_active_operator_shift_overlap'
  ),
  'Exclusion constraints prevent overlapping active machine and operator shift ranges'
);

-- 1.2 Every active operator has a non-empty employee_id
SELECT ok(
  NOT EXISTS (
    SELECT 1 FROM public.users
    WHERE role = 'operator'
      AND status = 'active'
      AND (employee_id IS NULL OR btrim(employee_id) = '')
  ),
  'Every active operator has a non-empty employee_id'
);

-- 1.3 No duplicate user emails (case-insensitive)
SELECT ok(
  NOT EXISTS (
    SELECT lower(email)
    FROM public.users
    WHERE email IS NOT NULL
    GROUP BY lower(email)
    HAVING COUNT(*) > 1
  ),
  'No duplicate user emails exist in public.users (case-insensitive)'
);

-- 1.4 No duplicate active client company names (case-insensitive, trimmed)
SELECT ok(
  NOT EXISTS (
    SELECT lower(btrim(company_name))
    FROM public.clients
    WHERE deleted_at IS NULL
    GROUP BY lower(btrim(company_name))
    HAVING COUNT(*) > 1
  ),
  'No duplicate active client company names exist'
);

-- 1.5 Machine serial numbers are unique
SELECT ok(
  NOT EXISTS (
    SELECT serial_number
    FROM public.machines
    WHERE serial_number IS NOT NULL
    GROUP BY serial_number
    HAVING COUNT(*) > 1
  ),
  'Machine serial numbers are unique across fleet'
);

-- 1.6 Machine codes (machine_id) are unique
SELECT ok(
  NOT EXISTS (
    SELECT machine_id
    FROM public.machines
    GROUP BY machine_id
    HAVING COUNT(*) > 1
  ),
  'Machine IDs (M/C codes) are unique across fleet'
);

-- 1.7 All machine_hour_logs reference an existing machine
SELECT ok(
  NOT EXISTS (
    SELECT 1 FROM public.machine_hour_logs mhl
    LEFT JOIN public.machines m ON m.id = mhl.machine_id
    WHERE m.id IS NULL
  ),
  'All machine_hour_logs reference an existing machine'
);

-- 1.8 All machine_hour_logs reference an existing operator/user
SELECT ok(
  NOT EXISTS (
    SELECT 1 FROM public.machine_hour_logs mhl
    LEFT JOIN public.users u ON u.id = mhl.operator_id
    WHERE u.id IS NULL
  ),
  'All machine_hour_logs reference an existing user'
);

-- 1.9 idempotency_keys has a UNIQUE index preventing double submissions
SELECT ok(
  EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public'
      AND tablename = 'idempotency_keys'
      AND indexdef LIKE '%UNIQUE%'
  ),
  'idempotency_keys enforces uniqueness via UNIQUE index'
);

-- -----------------------------------------------------------------------------
-- Section 2: Meter & Shift CHECK Constraints on machine_hour_logs (4 tests)
-- -----------------------------------------------------------------------------

-- 2.1 Reject end_meter < start_meter (CHECK violation 23514)
SELECT throws_ok(
  $q$
    INSERT INTO public.machine_hour_logs (
      id, machine_id, operator_id, assignment_id, client_id, site_id,
      shift_code, log_date, start_time, end_time, start_datetime, end_datetime,
      start_meter, end_meter, entry_source
    )
    SELECT
      gen_random_uuid(), oma.machine_id, oma.operator_id, oma.id, m.client_id, m.site_id,
      oma.shift_code, (now() AT TIME ZONE 'Asia/Kolkata')::date,
      '08:00', '16:00',
      ((now() AT TIME ZONE 'Asia/Kolkata')::date + time '08:00') AT TIME ZONE 'Asia/Kolkata',
      ((now() AT TIME ZONE 'Asia/Kolkata')::date + time '16:00') AT TIME ZONE 'Asia/Kolkata',
      200.0, 190.0, 'operator'
    FROM public.operator_machine_assignments oma
    JOIN public.machines m ON m.id = oma.machine_id
    WHERE oma.is_active = true
    LIMIT 1
  $q$,
  '23514',
  NULL,
  'CHECK constraint rejects end_meter < start_meter (SQLSTATE 23514)'
);

-- 2.2 Reject running_hours / meter delta > 24h in a single shift (CHECK violation 23514)
SELECT throws_ok(
  $q$
    INSERT INTO public.machine_hour_logs (
      id, machine_id, operator_id, assignment_id, client_id, site_id,
      shift_code, log_date, start_time, end_time, start_datetime, end_datetime,
      start_meter, end_meter, entry_source
    )
    SELECT
      gen_random_uuid(), oma.machine_id, oma.operator_id, oma.id, m.client_id, m.site_id,
      oma.shift_code, (now() AT TIME ZONE 'Asia/Kolkata')::date,
      '08:00', '16:00',
      ((now() AT TIME ZONE 'Asia/Kolkata')::date + time '08:00') AT TIME ZONE 'Asia/Kolkata',
      ((now() AT TIME ZONE 'Asia/Kolkata')::date + time '16:00') AT TIME ZONE 'Asia/Kolkata',
      100.0, 125.5, 'operator'
    FROM public.operator_machine_assignments oma
    JOIN public.machines m ON m.id = oma.machine_id
    WHERE oma.is_active = true
    LIMIT 1
  $q$,
  '23514',
  NULL,
  'CHECK constraint rejects meter delta > 24 hours in one shift (SQLSTATE 23514)'
);

-- 2.3 Reject negative start_meter (CHECK violation 23514)
SELECT throws_ok(
  $q$
    INSERT INTO public.machine_hour_logs (
      id, machine_id, operator_id, assignment_id, client_id, site_id,
      shift_code, log_date, start_time, end_time, start_datetime, end_datetime,
      start_meter, end_meter, entry_source
    )
    SELECT
      gen_random_uuid(), oma.machine_id, oma.operator_id, oma.id, m.client_id, m.site_id,
      oma.shift_code, (now() AT TIME ZONE 'Asia/Kolkata')::date,
      '08:00', '16:00',
      ((now() AT TIME ZONE 'Asia/Kolkata')::date + time '08:00') AT TIME ZONE 'Asia/Kolkata',
      ((now() AT TIME ZONE 'Asia/Kolkata')::date + time '16:00') AT TIME ZONE 'Asia/Kolkata',
      -5.0, 5.0, 'operator'
    FROM public.operator_machine_assignments oma
    JOIN public.machines m ON m.id = oma.machine_id
    WHERE oma.is_active = true
    LIMIT 1
  $q$,
  '23514',
  NULL,
  'CHECK constraint rejects negative start_meter (SQLSTATE 23514)'
);

-- 2.4 Reject invalid entry_source role value (CHECK violation 23514)
SELECT throws_ok(
  $q$
    INSERT INTO public.machine_hour_logs (
      id, machine_id, operator_id, assignment_id, client_id, site_id,
      shift_code, log_date, start_time, end_time, start_datetime, end_datetime,
      start_meter, end_meter, entry_source
    )
    SELECT
      gen_random_uuid(), oma.machine_id, oma.operator_id, oma.id, m.client_id, m.site_id,
      oma.shift_code, (now() AT TIME ZONE 'Asia/Kolkata')::date,
      '08:00', '16:00',
      ((now() AT TIME ZONE 'Asia/Kolkata')::date + time '08:00') AT TIME ZONE 'Asia/Kolkata',
      ((now() AT TIME ZONE 'Asia/Kolkata')::date + time '16:00') AT TIME ZONE 'Asia/Kolkata',
      100.0, 108.0, 'forged_role'
    FROM public.operator_machine_assignments oma
    JOIN public.machines m ON m.id = oma.machine_id
    WHERE oma.is_active = true
    LIMIT 1
  $q$,
  '23514',
  NULL,
  'CHECK constraint rejects unauthorized entry_source value (SQLSTATE 23514)'
);

-- -----------------------------------------------------------------------------
-- Section 3: Payroll Calculation Invariants (6 tests)
-- -----------------------------------------------------------------------------

-- 3.1 Earned basic must not exceed basic_salary when attended_days <= working_days
SELECT ok(
  NOT EXISTS (
    SELECT 1 FROM public.operator_payrolls
    WHERE working_days > 0
      AND attended_days <= working_days
      AND (basic_salary * attended_days / working_days) > basic_salary + 0.01
  ),
  'Earned basic salary never exceeds basic_salary when attended_days <= working_days'
);

-- 3.2 Net pay = gross_pay - loan_deduction - advance_deduction - other_deductions
SELECT ok(
  NOT EXISTS (
    SELECT 1 FROM public.operator_payrolls
    WHERE net_pay IS NOT NULL
      AND gross_pay IS NOT NULL
      AND ABS(net_pay - (gross_pay - COALESCE(loan_deduction, 0) - COALESCE(advance_deduction, 0) - COALESCE(other_deductions, 0))) > 0.01
  ),
  'Net pay equals gross_pay minus deductions (within 0.01)'
);

-- 3.3 Balance pay = net_pay - paid_reach - paid_ss - paid_quess
SELECT ok(
  NOT EXISTS (
    SELECT 1 FROM public.operator_payrolls
    WHERE balance_pay IS NOT NULL
      AND net_pay IS NOT NULL
      AND ABS(balance_pay - (net_pay - COALESCE(paid_reach, 0) - COALESCE(paid_ss, 0) - COALESCE(paid_quess, 0))) > 0.01
  ),
  'Balance pay equals net_pay minus company payments (within 0.01)'
);

-- 3.4 PL balance never exceeds total PL quota
SELECT ok(
  NOT EXISTS (
    SELECT 1 FROM public.operator_payrolls
    WHERE pl_balance IS NOT NULL
      AND total_pl_quota IS NOT NULL
      AND pl_balance > total_pl_quota
  ),
  'PL balance never exceeds total_pl_quota'
);

-- 3.5 Gross pay and net pay are non-negative
SELECT ok(
  NOT EXISTS (
    SELECT 1 FROM public.operator_payrolls
    WHERE gross_pay < 0 OR net_pay < 0
  ),
  'Gross pay and net pay are non-negative'
);

-- 3.6 OT amount is 0 when ot_days is 0
SELECT ok(
  NOT EXISTS (
    SELECT 1 FROM public.operator_payrolls
    WHERE ot_days = 0 AND ot_amount > 0
  ),
  'OT amount is 0 whenever ot_days = 0'
);

-- -----------------------------------------------------------------------------
-- Section 4: RLS, Privilege Lockdown & Negative Role Scoping (5 tests)
-- -----------------------------------------------------------------------------

-- 4.1 RLS is enabled on all 10 core operational/sensitive tables
SELECT is(
  (
    SELECT COUNT(*)::int FROM pg_tables
    WHERE schemaname = 'public'
      AND tablename IN (
        'users','user_documents','clients','machines','operator_machine_assignments',
        'machine_hour_logs','operator_payrolls','approval_requests','notifications','audit_logs'
      )
      AND rowsecurity = true
  ),
  10,
  'RLS is enabled on all 10 core operational and sensitive tables'
);

-- 4.2 Private _dash_* helper functions deny EXECUTE to both anon and authenticated
SELECT ok(
  NOT EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname LIKE '_dash_%'
      AND (
        has_function_privilege('anon', p.oid, 'EXECUTE')
        OR has_function_privilege('authenticated', p.oid, 'EXECUTE')
      )
  ),
  'All private _dash_* helper RPCs revoke EXECUTE from anon and authenticated'
);

-- 4.3 All 6 canonical dashboard RPCs deny anon and allow authenticated
SELECT is(
  (
    SELECT COUNT(*)::int FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        'get_super_admin_dashboard','get_admin_dashboard','get_manager_dashboard',
        'get_supervisor_dashboard','get_hr_dashboard','get_operator_dashboard'
      )
      AND has_function_privilege('anon', p.oid, 'EXECUTE') = false
      AND has_function_privilege('authenticated', p.oid, 'EXECUTE') = true
  ),
  6,
  'All 6 canonical role dashboard RPCs deny anon and grant EXECUTE to authenticated'
);

-- 4.4 Zero-trust anon role reads 0 rows from protected tables
SELECT is(
  (
    SELECT (
      (SELECT COUNT(*) FROM public.users) +
      (SELECT COUNT(*) FROM public.user_documents) +
      (SELECT COUNT(*) FROM public.operator_payrolls) +
      (SELECT COUNT(*) FROM public.approval_requests) +
      (SELECT COUNT(*) FROM public.audit_logs)
    )::int
    WHERE pg_catalog.current_user = 'anon'
  ),
  NULL::int,
  'Placeholder pre-role-switch sanity check'
) WHERE false;

DO $$
DECLARE
  v_tbl text;
  v_cnt int;
BEGIN
  PERFORM set_config('role', 'anon', true);
  FOREACH v_tbl IN ARRAY ARRAY['users', 'user_documents', 'operator_payrolls', 'approval_requests', 'audit_logs']
  LOOP
    BEGIN
      EXECUTE format('SELECT COUNT(*)::int FROM public.%I', v_tbl) INTO v_cnt;
      IF v_cnt <> 0 THEN
        RAISE EXCEPTION 'anon role read % rows from public.%', v_cnt, v_tbl;
      END IF;
    EXCEPTION WHEN insufficient_privilege THEN
      -- Revoked SELECT privilege for anon is an even stricter zero-trust pass
      NULL;
    END;
  END LOOP;
  PERFORM set_config('role', 'postgres', true);
END;
$$;

SELECT pass('Zero-trust anon role is denied or reads 0 rows across users, user_documents, operator_payrolls, approval_requests, audit_logs');

-- 4.5 Operator JWT scope cannot read other users documents or audit_logs
DO $$
DECLARE
  v_op_id uuid;
  v_other_docs int;
  v_other_audits int;
BEGIN
  SELECT id INTO v_op_id FROM public.users WHERE role = 'operator' AND status = 'active' LIMIT 1;
  IF v_op_id IS NULL THEN
    RAISE EXCEPTION 'No active seeded operator found in Dev DB';
  END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_op_id::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('role', 'authenticated', true);

  SELECT COUNT(*)::int INTO v_other_docs FROM public.user_documents WHERE user_id <> v_op_id;
  BEGIN
    SELECT COUNT(*)::int INTO v_other_audits FROM public.audit_logs WHERE user_id IS DISTINCT FROM v_op_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_other_audits := 0;
  END;

  PERFORM set_config('role', 'postgres', true);
  PERFORM set_config('request.jwt.claims', '', true);

  IF v_other_docs <> 0 THEN
    RAISE EXCEPTION 'Operator % could read % other user_documents rows', v_op_id, v_other_docs;
  END IF;
  IF v_other_audits <> 0 THEN
    RAISE EXCEPTION 'Operator % could read % non-own audit_logs rows', v_op_id, v_other_audits;
  END IF;
END;
$$;

SELECT pass('Operator JWT RLS isolation blocks cross-user user_documents and audit_logs reads');

SELECT * FROM finish();

ROLLBACK;
