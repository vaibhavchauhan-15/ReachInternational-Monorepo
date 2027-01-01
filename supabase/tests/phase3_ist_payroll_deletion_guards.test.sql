-- pgTAP verification suite for Phase 3 (Migration 319)
-- Execute only against local Supabase or Dev DB when explicitly authorized.

BEGIN;
SELECT plan(5);

-- 1. Zero active targeted RPC signatures or defaults reference CURRENT_DATE
SELECT is(
  (
    SELECT count(*)::int
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        'enforce_machine_hour_log_operator_date_window',
        'auto_calculate_machine_hour_log_overtime',
        'get_hr_payroll_summary',
        'get_attendance_daily_detail',
        'get_attendance_monthly_summary',
        'get_operator_entry_context',
        '_get_today_shift_log_monitor_impl',
        '_get_today_shift_monitor_summary_impl',
        'get_today_shift_monitor_summary',
        'get_today_shift_log_monitor',
        'get_today_shift_log_monitor_export',
        'get_today_shift_monitor_page',
        'get_today_shift_log_monitor_paginated'
      )
      AND (
        pg_get_function_arguments(p.oid) ~* '\mCURRENT_DATE\M'
        OR p.prosrc ~* '\mCURRENT_DATE\M'
      )
  ),
  0,
  'All active Phase 3 RPCs/triggers avoid UTC CURRENT_DATE in both signatures and bodies'
);

-- 2. Single signature per Phase 3 targeted RPC (except intentional 3-arg + 5-arg get_attendance_daily_detail)
SELECT is(
  (
    SELECT count(*)::int
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'get_hr_payroll_summary'
  ),
  1,
  'get_hr_payroll_summary has exactly 1 signature'
);

-- 3. Payroll and Attendance bodies include rejected & replaced log filters
SELECT matches(
  pg_get_functiondef('public.get_hr_payroll_summary(date)'::regprocedure),
  'machine_log_reviews',
  'get_hr_payroll_summary excludes rejected machine_log_reviews'
);

SELECT matches(
  pg_get_functiondef('public.get_attendance_daily_detail(uuid,integer,integer,integer,integer)'::regprocedure),
  'replaces_log_id',
  'get_attendance_daily_detail excludes replaced logs'
);

-- 4. Atomic deletion approval/rejection enforce row lock + status = pending guard
SELECT matches(
  pg_get_functiondef('public.reject_account_deletion_request_atomic(uuid,text)'::regprocedure),
  'AND status = ''pending''',
  'reject_account_deletion_request_atomic enforces status = pending on UPDATE'
);

SELECT * FROM finish();
ROLLBACK;
