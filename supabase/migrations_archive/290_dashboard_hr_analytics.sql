-- =============================================================================
-- Migration 290: HR Role Dashboard Analytics (Documents, Payroll, Hiring, Attendance)
-- =============================================================================
-- Extends `get_hr_dashboard()` with:
--   1. `_dash_hr_documents_by_timeframe(text)` — KYC/user_documents verification status
--   2. `_dash_hr_payroll_status_by_timeframe(text)` — operator_payrolls cycle status
--   3. `_dash_hr_hiring_pipeline_by_timeframe(text)` — job_applications pipeline
--   4. Enriched `summary` fields (`attendanceRatePct`, `overtimeEntries`,
--      `profileCompletePct`, `inactiveUsers`, `documentsTotal`, `pendingDocuments`,
--      `rejectedDocuments`, `payrollStatements`, `draftPayrolls`, `paidPayrolls`,
--      `payrollOtHours`, `openRoles`, `applicationsTotal`, `newApplications`, `longShifts`)
--
-- Security: private `_dash_*` helpers are STABLE SECURITY DEFINER with pinned
-- search_path and EXECUTE revoked from PUBLIC, anon, and authenticated.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Private Helper: User Document Verification Compliance by Timeframe
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._dash_hr_documents_by_timeframe(p_tf text DEFAULT 'month')
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  WITH bounds AS (
    SELECT
      (((NOW() AT TIME ZONE 'Asia/Kolkata')::date - GREATEST(public._dash_tf_days(p_tf) - 1, 0))::timestamp AT TIME ZONE 'Asia/Kolkata') AS start_ts,
      lower(COALESCE(p_tf, 'month')) AS tf
  ),
  counts AS (
    SELECT
      COALESCE(ud.verification_status, 'pending') AS status_key,
      COUNT(*)::int AS cnt
    FROM public.user_documents ud, bounds b
    WHERE (
      COALESCE(ud.verification_status, 'pending') = 'pending'
      OR b.tf = 'year'
      OR (
        COALESCE(ud.verification_status, 'pending') = 'verified'
        AND COALESCE(ud.verified_at, ud.updated_at, ud.created_at) >= b.start_ts
      )
      OR (
        COALESCE(ud.verification_status, 'pending') = 'rejected'
        AND COALESCE(ud.updated_at, ud.created_at) >= b.start_ts
      )
    )
    GROUP BY 1
  ),
  meta(status_key, label, tone, sort_ord) AS (
    VALUES
      ('verified', 'Verified', 'success', 1),
      ('pending',  'Pending',  'warning', 2),
      ('rejected', 'Rejected', 'error',   3)
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'key', m.status_key,
        'label', m.label,
        'value', COALESCE(c.cnt, 0),
        'tone', m.tone
      )
      ORDER BY m.sort_ord
    ) FILTER (WHERE COALESCE(c.cnt, 0) > 0),
    '[]'::jsonb
  )
  FROM meta m
  LEFT JOIN counts c ON c.status_key = m.status_key;
$function$;

-- -----------------------------------------------------------------------------
-- 2. Private Helper: Operator Payroll Cycle Status by Timeframe (Zero PII)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._dash_hr_payroll_status_by_timeframe(p_tf text DEFAULT 'month')
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  WITH params AS (
    SELECT
      lower(COALESCE(p_tf, 'month')) AS tf,
      date_trunc('month', (NOW() AT TIME ZONE 'Asia/Kolkata')::date)::date AS cur_month,
      (date_trunc('month', (NOW() AT TIME ZONE 'Asia/Kolkata')::date)::date - interval '11 months')::date AS year_start
  ),
  target_month AS (
    SELECT COALESCE(
      (SELECT p.cur_month FROM params p WHERE EXISTS (SELECT 1 FROM public.operator_payrolls op WHERE op.payroll_month = p.cur_month)),
      (SELECT MAX(op.payroll_month) FROM public.operator_payrolls op)
    ) AS m
  ),
  scoped_payrolls AS (
    SELECT COALESCE(op.status, 'draft') AS status_key
    FROM public.operator_payrolls op
    CROSS JOIN params p
    CROSS JOIN target_month tm
    WHERE (
      (p.tf = 'year' AND op.payroll_month >= p.year_start)
      OR (p.tf <> 'year' AND tm.m IS NOT NULL AND op.payroll_month = tm.m)
    )
  ),
  counts AS (
    SELECT sp.status_key, COUNT(*)::int AS cnt
    FROM scoped_payrolls sp
    GROUP BY sp.status_key
  ),
  meta(status_key, label, tone, sort_ord) AS (
    VALUES
      ('paid',     'Paid',     'success', 1),
      ('approved', 'Approved', 'info',    2),
      ('reviewed', 'Reviewed', 'primary', 3),
      ('draft',    'Draft',    'warning', 4)
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'key', m.status_key,
        'label', m.label,
        'value', COALESCE(c.cnt, 0),
        'tone', m.tone
      )
      ORDER BY m.sort_ord
    ) FILTER (WHERE COALESCE(c.cnt, 0) > 0),
    '[]'::jsonb
  )
  FROM meta m
  LEFT JOIN counts c ON c.status_key = m.status_key;
$function$;

-- -----------------------------------------------------------------------------
-- 3. Private Helper: Hiring Pipeline & Applications by Timeframe
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._dash_hr_hiring_pipeline_by_timeframe(p_tf text DEFAULT 'month')
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  WITH bounds AS (
    SELECT
      ((NOW() AT TIME ZONE 'Asia/Kolkata')::date - GREATEST(public._dash_tf_days(p_tf) - 1, 0)) AS start_date
  ),
  counts AS (
    SELECT COALESCE(ja.status, 'new') AS stage_key, COUNT(*)::int AS cnt
    FROM public.job_applications ja, bounds b
    WHERE ja.deleted_at IS NULL
      AND (ja.created_at AT TIME ZONE 'Asia/Kolkata')::date >= b.start_date
    GROUP BY 1
  ),
  meta(stage_key, label, tone, sort_ord) AS (
    VALUES
      ('new',         'New',         'info',    1),
      ('screening',   'Screening',   'primary', 2),
      ('shortlisted', 'Shortlisted', 'violet',  3),
      ('interview',   'Interview',   'warning', 4),
      ('offered',     'Offered',     'primary', 5),
      ('hired',       'Hired',       'success', 6),
      ('rejected',    'Rejected',    'error',   7)
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'key', m.stage_key,
        'label', m.label,
        'value', COALESCE(c.cnt, 0),
        'tone', m.tone
      )
      ORDER BY m.sort_ord
    ) FILTER (WHERE COALESCE(c.cnt, 0) > 0),
    '[]'::jsonb
  )
  FROM meta m
  LEFT JOIN counts c ON c.stage_key = m.stage_key;
$function$;

REVOKE ALL ON FUNCTION public._dash_hr_documents_by_timeframe(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._dash_hr_payroll_status_by_timeframe(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._dash_hr_hiring_pipeline_by_timeframe(text) FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 4. Update `get_hr_dashboard()`
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_hr_dashboard()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_uid uuid;
  v_role text;
  v_m record;
  v_alerts jsonb := '[]'::jsonb;
  v_analytics jsonb;
  v_by_tf jsonb := '{}'::jsonb;
  v_tf text;
  v_days int;
  v_today date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_cur_month date := date_trunc('month', (NOW() AT TIME ZONE 'Asia/Kolkata')::date)::date;
  v_latest_payroll_month date;
  v_trend jsonb;
  v_roles jsonb;
  v_reqs jsonb;
  v_hist jsonb;
  v_docs jsonb;
  v_payroll jsonb;
  v_hiring jsonb;
  v_logs int;
  v_active_ops int;
  v_total_active_ops int;
  v_profile_complete_pct int;
  v_inactive_users int;
  v_ot_entries int;
  v_long_shifts int;
  v_pending_docs_live int;
  v_payroll_ot numeric;
  v_open_roles_live int;
  v_new_apps_tf int;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NOT NULL THEN
    SELECT u.role::text INTO v_role FROM public.users u WHERE u.id = v_uid;
    IF v_role IS NULL OR v_role <> ALL (ARRAY['super_admin', 'admin', 'hr']) THEN
      RAISE EXCEPTION 'get_hr_dashboard: caller role is not permitted to read this dashboard'
        USING ERRCODE = '42501';
    END IF;
  ELSIF COALESCE(auth.role(), '') NOT IN ('', 'service_role') THEN
    RAISE EXCEPTION 'get_hr_dashboard: authenticated identity required'
      USING ERRCODE = '42501';
  END IF;

  v_m := NULL;
  IF EXISTS (
    SELECT 1 FROM public.dashboard_global_metrics g
    WHERE g.refreshed_at > now() - interval '10 minutes'
  ) THEN
    SELECT * INTO v_m FROM public.dashboard_global_metrics LIMIT 1;
  ELSE
    SELECT * INTO v_m FROM public.dashboard_global_metrics_live();
  END IF;

  SELECT COUNT(*)::int INTO v_pending_docs_live
  FROM public.user_documents ud
  WHERE COALESCE(ud.verification_status, 'pending') = 'pending';

  IF v_pending_docs_live > 0 THEN
    v_alerts := v_alerts || jsonb_build_object(
      'id', 'pending-doc-verifications',
      'severity', 'warning',
      'title', format('%s employee document(s) pending verification', v_pending_docs_live),
      'description', 'Review uploaded Aadhaar, driving license, and bank KYC documents.',
      'actionUrl', '/users'
    );
  END IF;

  IF v_m.pending_profile_changes > 0 THEN
    v_alerts := v_alerts || jsonb_build_object(
      'id', 'pending-profile-requests',
      'severity', 'warning',
      'title', format('%s pending profile change request(s)', v_m.pending_profile_changes),
      'description', 'Staff requested updates to personal information or documents.',
      'actionUrl', '/users'
    );
  END IF;

  SELECT
    COUNT(*) FILTER (WHERE u.status = 'active' AND u.role = 'operator')::int,
    COUNT(*) FILTER (WHERE u.status <> 'active')::int,
    COALESCE(
      ROUND(
        (COUNT(*) FILTER (WHERE u.status = 'active' AND COALESCE(u.complete_profile, false))::numeric * 100.0)
        / GREATEST(COUNT(*) FILTER (WHERE u.status = 'active'), 1)
      )::int,
      0
    )
  INTO v_total_active_ops, v_inactive_users, v_profile_complete_pct
  FROM public.users u;

  SELECT COALESCE(
    (SELECT v_cur_month WHERE EXISTS (SELECT 1 FROM public.operator_payrolls op WHERE op.payroll_month = v_cur_month)),
    (SELECT MAX(op.payroll_month) FROM public.operator_payrolls op)
  ) INTO v_latest_payroll_month;

  SELECT COUNT(*)::int INTO v_open_roles_live
  FROM public.job_postings jp
  WHERE jp.deleted_at IS NULL AND jp.status = 'published';

  FOREACH v_tf IN ARRAY ARRAY['1d', 'week', 'month', 'year'] LOOP
    v_days := public._dash_tf_days(v_tf);
    v_trend := public._dash_trend_by_timeframe(v_tf, NULL, NULL);
    v_roles := public._dash_role_distribution_by_timeframe(v_tf);
    v_reqs := public._dash_profile_requests_by_timeframe(v_tf);
    v_hist := public._dash_shift_duration_histogram(v_days, NULL, NULL);
    v_docs := public._dash_hr_documents_by_timeframe(v_tf);
    v_payroll := public._dash_hr_payroll_status_by_timeframe(v_tf);
    v_hiring := public._dash_hr_hiring_pipeline_by_timeframe(v_tf);

    SELECT
      COALESCE(SUM(r.active_log_count), 0)::int,
      COUNT(DISTINCT r.operator_id) FILTER (WHERE r.active_log_count > 0 AND r.operator_id IS NOT NULL)::int
    INTO v_logs, v_active_ops
    FROM public.machine_day_rollups r
    WHERE r.log_date BETWEEN (v_today - (v_days - 1)) AND v_today;

    SELECT
      COUNT(*) FILTER (WHERE COALESCE(mhl.overtime_hours, 0) > 0)::int,
      COUNT(*) FILTER (WHERE COALESCE(mhl.running_hours, 0) > 12)::int
    INTO v_ot_entries, v_long_shifts
    FROM public.machine_hour_logs mhl
    WHERE mhl.log_date BETWEEN (v_today - (v_days - 1)) AND v_today
      AND COALESCE(mhl.is_active_slot, true) = true;

    SELECT ROUND(COALESCE(SUM(op.ot_hours), 0), 1)
    INTO v_payroll_ot
    FROM public.operator_payrolls op
    WHERE (
      (v_tf = 'year' AND op.payroll_month >= (v_cur_month - interval '11 months')::date)
      OR (v_tf <> 'year' AND v_latest_payroll_month IS NOT NULL AND op.payroll_month = v_latest_payroll_month)
    );

    SELECT COUNT(*) FILTER (WHERE COALESCE(ja.status, 'new') = 'new')::int
    INTO v_new_apps_tf
    FROM public.job_applications ja
    WHERE ja.deleted_at IS NULL
      AND (ja.created_at AT TIME ZONE 'Asia/Kolkata')::date >= (v_today - (v_days - 1));

    v_by_tf := jsonb_set(
      v_by_tf,
      ARRAY[v_tf],
      jsonb_build_object(
        'dailyAttendanceTrend', v_trend,
        'roleDistribution', v_roles,
        'profileRequestsBreakdown', v_reqs,
        'shiftDurationHistogram', v_hist,
        'documentVerification', v_docs,
        'payrollStatus', v_payroll,
        'hiringPipeline', v_hiring,
        'summary', jsonb_build_object(
          'logs', v_logs,
          'activeOperators', v_active_ops,
          'attendanceRatePct', LEAST(ROUND((v_active_ops::numeric * 100.0) / GREATEST(v_total_active_ops, 1))::int, 100),
          'overtimeEntries', v_ot_entries,
          'longShifts', v_long_shifts,
          'usersCount', COALESCE((SELECT SUM((el->>'value')::int) FROM jsonb_array_elements(v_roles) el), 0),
          'profileCompletePct', v_profile_complete_pct,
          'inactiveUsers', v_inactive_users,
          'pendingRequests', COALESCE((SELECT (el->>'value')::int FROM jsonb_array_elements(v_reqs) el WHERE el->>'key' = 'pending' LIMIT 1), 0),
          'totalRequests', COALESCE((SELECT SUM((el->>'value')::int) FROM jsonb_array_elements(v_reqs) el), 0),
          'documentsTotal', COALESCE((SELECT SUM((el->>'value')::int) FROM jsonb_array_elements(v_docs) el), 0),
          'pendingDocuments', COALESCE((SELECT (el->>'value')::int FROM jsonb_array_elements(v_docs) el WHERE el->>'key' = 'pending' LIMIT 1), 0),
          'rejectedDocuments', COALESCE((SELECT (el->>'value')::int FROM jsonb_array_elements(v_docs) el WHERE el->>'key' = 'rejected' LIMIT 1), 0),
          'payrollStatements', COALESCE((SELECT SUM((el->>'value')::int) FROM jsonb_array_elements(v_payroll) el), 0),
          'draftPayrolls', COALESCE((SELECT (el->>'value')::int FROM jsonb_array_elements(v_payroll) el WHERE el->>'key' = 'draft' LIMIT 1), 0),
          'paidPayrolls', COALESCE((SELECT (el->>'value')::int FROM jsonb_array_elements(v_payroll) el WHERE el->>'key' = 'paid' LIMIT 1), 0),
          'payrollOtHours', v_payroll_ot,
          'openRoles', v_open_roles_live,
          'applicationsTotal', COALESCE((SELECT SUM((el->>'value')::int) FROM jsonb_array_elements(v_hiring) el), 0),
          'newApplications', v_new_apps_tf,
          'shiftCount', COALESCE((SELECT SUM((el->>'count')::int) FROM jsonb_array_elements(v_hist) el), 0)
        )
      )
    );
  END LOOP;

  v_analytics := (v_by_tf->'month') || jsonb_build_object('byTimeframe', v_by_tf);

  RETURN jsonb_build_object(
    'totalEmployees', v_m.total_users,
    'activeOperators', v_m.active_operators,
    'pendingProfileChanges', v_m.pending_profile_changes,
    'todayLogsCount', v_m.today_logs,
    'openRoles', v_open_roles_live,
    'newApplications', v_m.new_applications,
    'alerts', v_alerts,
    'analytics', v_analytics
  );
END;
$function$;

COMMIT;
