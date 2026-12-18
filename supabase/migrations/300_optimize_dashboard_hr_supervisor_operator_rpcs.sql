-- Migration 300: Single-Pass Dashboard RPCs (HR, Supervisor, Operator)
-- 7. Single-Pass get_hr_dashboard()
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_hr_dashboard()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid;
  v_role text;
  v_m record;
  v_alerts jsonb := '[]'::jsonb;
  v_today date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_today_ts timestamptz := (v_today::timestamp AT TIME ZONE 'Asia/Kolkata');
  v_cur_month date := date_trunc('month', v_today)::date;
  v_payroll_year_start date := (date_trunc('month', v_today)::date - interval '11 months')::date;
  v_w_date date := v_today - 6;
  v_m_date date := v_today - 29;
  v_y_date date := v_today - 364;
  v_min_date date := LEAST(v_payroll_year_start, v_y_date);
  v_min_ts timestamptz := (v_min_date::timestamp AT TIME ZONE 'Asia/Kolkata');
  v_w_ts timestamptz := ((v_today - 6)::timestamp AT TIME ZONE 'Asia/Kolkata');
  v_m_ts timestamptz := ((v_today - 29)::timestamp AT TIME ZONE 'Asia/Kolkata');
  v_y_ts timestamptz := ((v_today - 364)::timestamp AT TIME ZONE 'Asia/Kolkata');
  v_pending_docs_live int := 0;
  v_open_roles_live int := 0;
  v_latest_payroll_month date;
  v_total_active_ops int := 0;
  v_inactive_users int := 0;
  v_profile_complete_pct int := 0;
  v_by_tf jsonb := '{}'::jsonb;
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

  IF EXISTS (
    SELECT 1 FROM public.dashboard_global_metrics g
    WHERE g.refreshed_at > now() - interval '10 minutes'
  ) THEN
    SELECT total_users, active_machines, total_machines, rented_machines, spare_machines,
           breakdown_machines, total_clients, active_assignments, today_logs, today_hours,
           today_breakdowns, today_overtime, audit_actions_today, active_operators,
           pending_profile_changes, open_roles, new_applications
    INTO v_m
    FROM public.dashboard_global_metrics
    LIMIT 1;
  ELSE
    SELECT * INTO v_m FROM public.dashboard_global_metrics_live();
  END IF;

  SELECT COUNT(*)::int INTO v_open_roles_live
  FROM public.job_postings jp
  WHERE jp.deleted_at IS NULL AND jp.status = 'published';

  SELECT COALESCE(
    (SELECT v_cur_month WHERE EXISTS (SELECT 1 FROM public.operator_payrolls op WHERE op.payroll_month = v_cur_month)),
    (SELECT MAX(op.payroll_month) FROM public.operator_payrolls op)
  ) INTO v_latest_payroll_month;

  WITH
  tf_spec(tf, start_date, start_ts) AS (
    VALUES
      ('1d',    v_today,  v_today_ts),
      ('week',  v_w_date, v_w_ts),
      ('month', v_m_date, v_m_ts),
      ('year',  v_y_date, v_y_ts)
  ),
  usr_all AS MATERIALIZED (
    SELECT u.id, u.role::text AS role_key, u.status, COALESCE(u.complete_profile, false) AS complete_profile
    FROM public.users u
  ),
  docs_all AS MATERIALIZED (
    SELECT
      COALESCE(ud.verification_status, 'pending') AS status_key,
      CASE
        WHEN COALESCE(ud.verification_status, 'pending') = 'verified' THEN COALESCE(ud.verified_at, ud.updated_at, ud.created_at)
        WHEN COALESCE(ud.verification_status, 'pending') = 'rejected' THEN COALESCE(ud.updated_at, ud.created_at)
        ELSE NULL
      END AS event_ts
    FROM public.user_documents ud
  ),
  pcr_y AS MATERIALIZED (
    SELECT p.created_at, COALESCE(p.status, 'pending') AS status_key
    FROM public.profile_change_requests p
    WHERE p.created_at >= v_y_ts
  ),
  pay_y AS MATERIALIZED (
    SELECT op.payroll_month, COALESCE(op.status, 'draft') AS status_key, COALESCE(op.ot_hours, 0) AS ot_hours
    FROM public.operator_payrolls op
    WHERE op.payroll_month >= v_payroll_year_start
       OR (v_latest_payroll_month IS NOT NULL AND op.payroll_month = v_latest_payroll_month)
  ),
  apps_y AS MATERIALIZED (
    SELECT ja.created_at, COALESCE(ja.status, 'new') AS stage_key
    FROM public.job_applications ja
    WHERE ja.deleted_at IS NULL AND ja.created_at >= v_y_ts
  ),
  mdr_y AS MATERIALIZED (
    SELECT r.log_date, date_trunc('month', r.log_date)::date AS log_month, r.operator_id,
      COALESCE(r.active_log_count,0)::int AS active_log_count,
      COALESCE(r.running_hours,0)::numeric AS running_hours,
      COALESCE(r.ot_hours,0)::numeric AS ot_hours,
      COALESCE(r.breakdown_count,0)::int AS breakdown_count
    FROM public.machine_day_rollups r
    WHERE r.log_date BETWEEN v_min_date AND v_today
  ),
  mhl_y AS MATERIALIZED (
    SELECT mhl.log_date, COALESCE(mhl.running_hours,0) AS rh,
      (COALESCE(mhl.overtime_hours,0) > 0) AS is_ot,
      mhl.overtime_hours, mhl.is_breakdown, mhl.operator_id,
      CASE WHEN mhl.log_date = v_today
        THEN LEAST(GREATEST(FLOOR(EXTRACT(HOUR FROM COALESCE(mhl.start_time, (mhl.created_at AT TIME ZONE 'Asia/Kolkata')::time)) / 3)::int, 0), 7)
        ELSE NULL
      END AS slot_idx
    FROM public.machine_hour_logs mhl
    WHERE mhl.log_date BETWEEN v_y_date AND v_today
      AND COALESCE(mhl.is_active_slot, true) = true
  ),
  aud_uids_y AS MATERIALIZED (
    SELECT al.created_at, al.user_id
    FROM public.audit_logs al
    WHERE al.created_at >= v_m_ts AND al.user_id IS NOT NULL
  ),
  usr_hdr AS (
    SELECT
      COUNT(*) FILTER (WHERE status = 'active' AND role_key = 'operator')::int AS total_ops,
      COUNT(*) FILTER (WHERE status <> 'active')::int AS inactive_users,
      COALESCE(ROUND((COUNT(*) FILTER (WHERE status = 'active' AND complete_profile)::numeric * 100.0) / GREATEST(COUNT(*) FILTER (WHERE status = 'active'), 1))::int, 0) AS complete_pct
    FROM usr_all
  ),
  slots(slot_idx, label) AS (
    VALUES (0,'12a'),(1,'3a'),(2,'6a'),(3,'9a'),(4,'12p'),(5,'3p'),(6,'6p'),(7,'9p')
  ),
  mdr_day_agg AS (
    SELECT r.log_date, COALESCE(SUM(r.active_log_count),0)::int AS logs, ROUND(COALESCE(SUM(r.running_hours),0),1) AS rh,
      ROUND(COALESCE(SUM(r.ot_hours),0),1) AS ot, COALESCE(SUM(r.breakdown_count),0)::int AS bd,
      COUNT(DISTINCT r.operator_id) FILTER (WHERE r.active_log_count > 0 AND r.operator_id IS NOT NULL)::int AS ops
    FROM mdr_y r WHERE r.log_date BETWEEN v_m_date AND v_today GROUP BY r.log_date
  ),
  mdr_month_agg AS (
    SELECT r.log_month, COALESCE(SUM(r.active_log_count),0)::int AS logs, ROUND(COALESCE(SUM(r.running_hours),0),1) AS rh,
      ROUND(COALESCE(SUM(r.ot_hours),0),1) AS ot, COALESCE(SUM(r.breakdown_count),0)::int AS bd,
      COUNT(DISTINCT r.operator_id) FILTER (WHERE r.active_log_count > 0 AND r.operator_id IS NOT NULL)::int AS ops
    FROM mdr_y r WHERE r.log_date BETWEEN v_payroll_year_start AND v_today GROUP BY r.log_month
  ),
  mhl_1d_agg AS (
    SELECT m.slot_idx,
      COUNT(m.slot_idx)::int AS logs,
      ROUND(COALESCE(SUM(m.rh), 0), 1) AS rh,
      ROUND(COALESCE(SUM(m.overtime_hours), 0), 1) AS ot,
      COUNT(*) FILTER (WHERE m.is_breakdown)::int AS bd,
      COUNT(DISTINCT m.operator_id) FILTER (WHERE m.operator_id IS NOT NULL)::int AS ops
    FROM mhl_y m
    WHERE m.log_date = v_today
    GROUP BY m.slot_idx
  ),
  trend_json_by_tf AS (
    SELECT '1d'::text AS tf,
      (SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'date', to_char(v_today,'YYYY-MM-DD')||'T'||lpad((s.slot_idx*3)::text,2,'0'), 'label', s.label,
        'logs', COALESCE(a.logs, 0), 'runningHours', COALESCE(a.rh, 0),
        'overtimeHours', COALESCE(a.ot, 0), 'breakdowns', COALESCE(a.bd, 0),
        'activeOperators', COALESCE(a.ops, 0)
      ) ORDER BY s.slot_idx ASC), '[]'::jsonb) FROM slots s LEFT JOIN mhl_1d_agg a ON a.slot_idx = s.slot_idx) AS daily_trend
    UNION ALL
    SELECT 'week'::text,
      (SELECT COALESCE(jsonb_agg(jsonb_build_object('date',to_char(d.d,'YYYY-MM-DD'),'label',to_char(d.d,'Mon DD'),'logs',COALESCE(a.logs,0),'runningHours',COALESCE(a.rh,0),'overtimeHours',COALESCE(a.ot,0),'breakdowns',COALESCE(a.bd,0),'activeOperators',COALESCE(a.ops,0)) ORDER BY d.d ASC), '[]'::jsonb)
      FROM generate_series(v_w_date, v_today, interval '1 day') AS d(d) LEFT JOIN mdr_day_agg a ON a.log_date = d.d::date)
    UNION ALL
    SELECT 'month'::text,
      (SELECT COALESCE(jsonb_agg(jsonb_build_object('date',to_char(d.d,'YYYY-MM-DD'),'label',to_char(d.d,'Mon DD'),'logs',COALESCE(a.logs,0),'runningHours',COALESCE(a.rh,0),'overtimeHours',COALESCE(a.ot,0),'breakdowns',COALESCE(a.bd,0),'activeOperators',COALESCE(a.ops,0)) ORDER BY d.d ASC), '[]'::jsonb)
      FROM generate_series(v_m_date, v_today, interval '1 day') AS d(d) LEFT JOIN mdr_day_agg a ON a.log_date = d.d::date)
    UNION ALL
    SELECT 'year'::text,
      (SELECT COALESCE(jsonb_agg(jsonb_build_object('date',to_char(m.m,'YYYY-MM'),'label',to_char(m.m,'Mon ''YY'),'logs',COALESCE(a.logs,0),'runningHours',COALESCE(a.rh,0),'overtimeHours',COALESCE(a.ot,0),'breakdowns',COALESCE(a.bd,0),'activeOperators',COALESCE(a.ops,0)) ORDER BY m.m ASC), '[]'::jsonb)
      FROM generate_series(v_payroll_year_start, v_cur_month, interval '1 month') AS m(m) LEFT JOIN mdr_month_agg a ON a.log_month = m.m::date)
  ),
  mdr_tf_summary AS (
    SELECT t.tf,
      COALESCE(SUM(r.active_log_count),0)::int AS logs,
      COUNT(DISTINCT r.operator_id) FILTER (WHERE r.active_log_count > 0 AND r.operator_id IS NOT NULL)::int AS active_ops
    FROM tf_spec t LEFT JOIN mdr_y r ON r.log_date BETWEEN t.start_date AND v_today GROUP BY t.tf
  ),
  mhl_tf_summary AS (
    SELECT t.tf,
      COUNT(*) FILTER (WHERE m.is_ot)::int AS ot_entries,
      COUNT(*) FILTER (WHERE m.rh > 12)::int AS long_shifts
    FROM tf_spec t LEFT JOIN mhl_y m ON m.log_date BETWEEN t.start_date AND v_today GROUP BY t.tf
  ),
  role_meta(role_key, label, tone, sort_ord) AS (
    VALUES ('operator','Operators','primary',1),('supervisor','Supervisors','info',2),('manager','Managers','success',3),('hr','HR','violet',4),('admin','Admins','warning',5),('super_admin','Super Admin','neutral',6)
  ),
  active_uids_tf AS (
    SELECT DISTINCT tf, uid FROM (
      SELECT t.tf, r.operator_id AS uid FROM tf_spec t JOIN mdr_y r ON t.tf <> 'year' AND r.operator_id IS NOT NULL AND r.active_log_count > 0 AND r.log_date BETWEEN t.start_date AND v_today
      UNION ALL
      SELECT t.tf, a.user_id AS uid FROM tf_spec t JOIN aud_uids_y a ON t.tf <> 'year' AND a.created_at >= t.start_ts
    ) s(tf, uid)
  ),
  role_counts_tf AS (
    SELECT t.tf, u.role_key, COUNT(*)::int AS cnt
    FROM tf_spec t JOIN usr_all u ON u.status = 'active' AND (t.tf = 'year' OR EXISTS (SELECT 1 FROM active_uids_tf au WHERE au.tf = t.tf AND au.uid = u.id))
    GROUP BY t.tf, u.role_key
  ),
  role_json_by_tf AS (
    SELECT t.tf,
      COALESCE(jsonb_agg(jsonb_build_object('key',COALESCE(rm.role_key,rc.role_key),'label',COALESCE(rm.label,initcap(replace(rc.role_key,'_',' '))),'value',rc.cnt,'tone',COALESCE(rm.tone,'neutral')) ORDER BY COALESCE(rm.sort_ord,99), rc.cnt DESC) FILTER (WHERE rc.cnt IS NOT NULL), '[]'::jsonb) AS role_dist,
      COALESCE(SUM(rc.cnt), 0)::int AS users_count
    FROM tf_spec t LEFT JOIN role_counts_tf rc ON rc.tf = t.tf LEFT JOIN role_meta rm ON rm.role_key = rc.role_key
    GROUP BY t.tf
  ),
  pcr_meta(status_key, label, tone, sort_ord) AS (
    VALUES ('pending','Pending','warning',1),('approved','Approved','success',2),('rejected','Rejected','error',3)
  ),
  pcr_counts AS (
    SELECT t.tf, p.status_key, COUNT(*)::int AS cnt
    FROM tf_spec t JOIN pcr_y p ON p.created_at >= t.start_ts GROUP BY t.tf, p.status_key
  ),
  pcr_json_by_tf AS (
    SELECT t.tf,
      COALESCE(jsonb_agg(jsonb_build_object('key',pm.status_key,'label',pm.label,'value',COALESCE(c.cnt,0),'tone',pm.tone) ORDER BY pm.sort_ord),'[]'::jsonb) AS reqs,
      COALESCE(MAX(c.cnt) FILTER (WHERE pm.status_key = 'pending'),0)::int AS pending_reqs,
      COALESCE(SUM(c.cnt),0)::int AS total_reqs
    FROM tf_spec t CROSS JOIN pcr_meta pm LEFT JOIN pcr_counts c ON c.tf = t.tf AND c.status_key = pm.status_key GROUP BY t.tf
  ),
  hist_bins(bin_id, bucket, tone) AS (
    VALUES (1,'0h','neutral'),(2,'0–4h','info'),(3,'4–8h','primary'),(4,'8–12h','success'),(5,'12h+','warning')
  ),
  hist_counts AS (
    SELECT t.tf, CASE WHEN m.rh <= 0 THEN 1 WHEN m.rh <= 4 THEN 2 WHEN m.rh <= 8 THEN 3 WHEN m.rh <= 12 THEN 4 ELSE 5 END AS bin_id, COUNT(*)::int AS cnt
    FROM tf_spec t JOIN mhl_y m ON m.log_date BETWEEN t.start_date AND v_today GROUP BY t.tf, 2
  ),
  hist_totals AS (
    SELECT t.tf, GREATEST(COALESCE(SUM(hc.cnt),0),1)::numeric AS n, COALESCE(SUM(hc.cnt),0)::int AS shift_cnt
    FROM tf_spec t LEFT JOIN hist_counts hc ON hc.tf = t.tf GROUP BY t.tf
  ),
  hist_json_by_tf AS (
    SELECT ht.tf, ht.shift_cnt,
      COALESCE(jsonb_agg(jsonb_build_object('bucket',hb.bucket,'count',COALESCE(hc.cnt,0),'percentage',ROUND((COALESCE(hc.cnt,0)::numeric*100.0)/ht.n,1),'tone',hb.tone) ORDER BY hb.bin_id),'[]'::jsonb) AS hist
    FROM hist_totals ht CROSS JOIN hist_bins hb LEFT JOIN hist_counts hc ON hc.tf = ht.tf AND hc.bin_id = hb.bin_id GROUP BY ht.tf, ht.shift_cnt
  ),
  doc_meta(status_key, label, tone, sort_ord) AS (
    VALUES ('verified','Verified','success',1),('pending','Pending','warning',2),('rejected','Rejected','error',3)
  ),
  doc_counts AS (
    SELECT t.tf, d.status_key, COUNT(*)::int AS cnt
    FROM tf_spec t
    JOIN docs_all d ON (
      d.status_key = 'pending' OR t.tf = 'year' OR (d.status_key IN ('verified','rejected') AND d.event_ts >= t.start_ts)
    )
    GROUP BY t.tf, d.status_key
  ),
  doc_json_by_tf AS (
    SELECT t.tf,
      COALESCE(jsonb_agg(jsonb_build_object('key',dm.status_key,'label',dm.label,'value',COALESCE(c.cnt,0),'tone',dm.tone) ORDER BY dm.sort_ord) FILTER (WHERE COALESCE(c.cnt,0) > 0),'[]'::jsonb) AS docs,
      COALESCE(SUM(c.cnt),0)::int AS docs_total,
      COALESCE(MAX(c.cnt) FILTER (WHERE dm.status_key = 'pending'),0)::int AS pending_docs,
      COALESCE(MAX(c.cnt) FILTER (WHERE dm.status_key = 'rejected'),0)::int AS rejected_docs
    FROM tf_spec t CROSS JOIN doc_meta dm LEFT JOIN doc_counts c ON c.tf = t.tf AND c.status_key = dm.status_key GROUP BY t.tf
  ),
  pay_meta(status_key, label, tone, sort_ord) AS (
    VALUES ('paid','Paid','success',1),('approved','Approved','info',2),('reviewed','Reviewed','primary',3),('draft','Draft','warning',4)
  ),
  pay_counts AS (
    SELECT t.tf, p.status_key, COUNT(*)::int AS cnt, COALESCE(SUM(p.ot_hours),0) AS ot_h
    FROM tf_spec t
    JOIN pay_y p ON (
      (t.tf = 'year' AND p.payroll_month >= v_payroll_year_start)
      OR (t.tf <> 'year' AND v_latest_payroll_month IS NOT NULL AND p.payroll_month = v_latest_payroll_month)
    )
    GROUP BY t.tf, p.status_key
  ),
  pay_json_by_tf AS (
    SELECT t.tf,
      COALESCE(jsonb_agg(jsonb_build_object('key',pm.status_key,'label',pm.label,'value',COALESCE(c.cnt,0),'tone',pm.tone) ORDER BY pm.sort_ord) FILTER (WHERE COALESCE(c.cnt,0) > 0),'[]'::jsonb) AS payroll,
      COALESCE(SUM(c.cnt),0)::int AS payroll_stmts,
      COALESCE(MAX(c.cnt) FILTER (WHERE pm.status_key = 'draft'),0)::int AS draft_payrolls,
      COALESCE(MAX(c.cnt) FILTER (WHERE pm.status_key = 'paid'),0)::int AS paid_payrolls,
      ROUND(COALESCE(SUM(c.ot_h),0),1) AS payroll_ot
    FROM tf_spec t CROSS JOIN pay_meta pm LEFT JOIN pay_counts c ON c.tf = t.tf AND c.status_key = pm.status_key GROUP BY t.tf
  ),
  hiring_meta(stage_key, label, tone, sort_ord) AS (
    VALUES ('new','New','info',1),('screening','Screening','primary',2),('shortlisted','Shortlisted','violet',3),('interview','Interview','warning',4),('offered','Offered','primary',5),('hired','Hired','success',6),('rejected','Rejected','error',7)
  ),
  hiring_counts AS (
    SELECT t.tf, a.stage_key, COUNT(*)::int AS cnt
    FROM tf_spec t JOIN apps_y a ON a.created_at >= t.start_ts GROUP BY t.tf, a.stage_key
  ),
  hiring_json_by_tf AS (
    SELECT t.tf,
      COALESCE(jsonb_agg(jsonb_build_object('key',hm.stage_key,'label',hm.label,'value',COALESCE(c.cnt,0),'tone',hm.tone) ORDER BY hm.sort_ord) FILTER (WHERE COALESCE(c.cnt,0) > 0),'[]'::jsonb) AS hiring,
      COALESCE(SUM(c.cnt),0)::int AS apps_total,
      COALESCE(MAX(c.cnt) FILTER (WHERE hm.stage_key = 'new'),0)::int AS new_apps
    FROM tf_spec t CROSS JOIN hiring_meta hm LEFT JOIN hiring_counts c ON c.tf = t.tf AND c.stage_key = hm.stage_key GROUP BY t.tf
  )
  SELECT
    (SELECT COUNT(*)::int FROM docs_all WHERE status_key = 'pending'),
    uh.total_ops, uh.inactive_users, uh.complete_pct,
    jsonb_object_agg(
      t.tf,
      jsonb_build_object(
        'dailyAttendanceTrend', tr.daily_trend,
        'roleDistribution', rj.role_dist,
        'profileRequestsBreakdown', pj.reqs,
        'shiftDurationHistogram', hi.hist,
        'documentVerification', dj.docs,
        'payrollStatus', py.payroll,
        'hiringPipeline', hr.hiring,
        'summary', jsonb_build_object(
          'logs', ms.logs,
          'activeOperators', ms.active_ops,
          'attendanceRatePct', LEAST(ROUND((ms.active_ops::numeric * 100.0) / GREATEST(uh.total_ops, 1))::int, 100),
          'overtimeEntries', mhs.ot_entries,
          'longShifts', mhs.long_shifts,
          'usersCount', rj.users_count,
          'profileCompletePct', uh.complete_pct,
          'inactiveUsers', uh.inactive_users,
          'pendingRequests', pj.pending_reqs,
          'totalRequests', pj.total_reqs,
          'documentsTotal', dj.docs_total,
          'pendingDocuments', dj.pending_docs,
          'rejectedDocuments', dj.rejected_docs,
          'payrollStatements', py.payroll_stmts,
          'draftPayrolls', py.draft_payrolls,
          'paidPayrolls', py.paid_payrolls,
          'payrollOtHours', py.payroll_ot,
          'openRoles', v_open_roles_live,
          'applicationsTotal', hr.apps_total,
          'newApplications', hr.new_apps,
          'shiftCount', hi.shift_cnt
        )
      )
    )
  INTO v_pending_docs_live, v_total_active_ops, v_inactive_users, v_profile_complete_pct, v_by_tf
  FROM usr_hdr uh
  CROSS JOIN tf_spec t
  JOIN trend_json_by_tf tr ON tr.tf = t.tf
  JOIN mdr_tf_summary ms ON ms.tf = t.tf
  JOIN mhl_tf_summary mhs ON mhs.tf = t.tf
  JOIN role_json_by_tf rj ON rj.tf = t.tf
  JOIN pcr_json_by_tf pj ON pj.tf = t.tf
  JOIN hist_json_by_tf hi ON hi.tf = t.tf
  JOIN doc_json_by_tf dj ON dj.tf = t.tf
  JOIN pay_json_by_tf py ON py.tf = t.tf
  JOIN hiring_json_by_tf hr ON hr.tf = t.tf
  GROUP BY uh.total_ops, uh.inactive_users, uh.complete_pct;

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

  RETURN jsonb_build_object(
    'totalEmployees', v_m.total_users,
    'activeOperators', v_m.active_operators,
    'pendingProfileChanges', v_m.pending_profile_changes,
    'todayLogsCount', v_m.today_logs,
    'openRoles', v_open_roles_live,
    'newApplications', v_m.new_applications,
    'alerts', v_alerts,
    'analytics', (v_by_tf->'month') || jsonb_build_object('byTimeframe', v_by_tf)
  );
END;
$function$;

-- 8. Single-Pass get_supervisor_dashboard(p_supervisor_id uuid)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_supervisor_dashboard(p_supervisor_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid;
  v_role text;
  v_sid uuid;
  v_today date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_w_date date := v_today - 6;
  v_m_date date := v_today - 29;
  v_y_date date := v_today - 364;
  v_y_month_start date := (date_trunc('month', v_today)::date - interval '11 months')::date;
  v_min_date date := LEAST(v_y_month_start, v_y_date);
  v_scoped_op_ids uuid[];
  v_scoped_machine_ids uuid[];
  v_assigned_ops int := 0;
  v_assigned_machines int := 0;
  v_submitted int := 0;
  v_pending int := 0;
  v_breakdowns int := 0;
  v_overtime int := 0;
  v_aged_pending int := 0;
  v_alerts jsonb := '[]'::jsonb;
  v_by_tf jsonb := '{}'::jsonb;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NOT NULL THEN
    SELECT u.role::text INTO v_role FROM public.users u WHERE u.id = v_uid;
    IF v_role IS NULL OR v_role <> ALL (ARRAY['super_admin', 'admin', 'manager', 'supervisor']) THEN
      RAISE EXCEPTION 'get_supervisor_dashboard: caller role is not permitted to read this dashboard'
        USING ERRCODE = '42501';
    END IF;
  ELSIF COALESCE(auth.role(), '') NOT IN ('', 'service_role') THEN
    RAISE EXCEPTION 'get_supervisor_dashboard: authenticated identity required'
      USING ERRCODE = '42501';
  END IF;

  v_sid := COALESCE(p_supervisor_id, auth.uid());

  IF v_uid IS NOT NULL AND v_sid IS DISTINCT FROM v_uid AND v_role NOT IN ('super_admin','admin') THEN
    RAISE EXCEPTION 'get_supervisor_dashboard: caller may not read another supervisor''s scope'
      USING ERRCODE = '42501';
  END IF;

  -- Resolve supervisor's scoped operators ONCE into an array (eliminates 25 repeated 3-way scope evaluations).
  SELECT COALESCE(array_agg(u.id), ARRAY[]::uuid[])
  INTO v_scoped_op_ids
  FROM public.users u
  WHERE u.role = 'operator'
    AND u.status = 'active'
    AND (
      u.supervisor_id = v_sid
      OR EXISTS (
        SELECT 1 FROM public.user_supervisors us
        WHERE us.user_id = u.id AND us.supervisor_id = v_sid
      )
      OR EXISTS (
        SELECT 1 FROM public.client_supervisors cs
        JOIN public.machines m ON m.client_id = cs.client_id
        JOIN public.operator_machine_assignments oma ON oma.machine_id = m.id
        WHERE cs.supervisor_id = v_sid
          AND oma.operator_id = u.id
          AND oma.is_active = true
      )
    );

  v_assigned_ops := COALESCE(cardinality(v_scoped_op_ids), 0);

  SELECT COALESCE(array_agg(m.id), ARRAY[]::uuid[])
  INTO v_scoped_machine_ids
  FROM public.machines m
  WHERE m.current_supervisor_id = v_sid
     OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[v_sid])
     OR (
       m.client_id IS NOT NULL
       AND EXISTS (
         SELECT 1 FROM public.client_supervisors cs
         WHERE cs.client_id = m.client_id AND cs.supervisor_id = v_sid
       )
     );

  v_assigned_machines := COALESCE(cardinality(v_scoped_machine_ids), 0);

  -- Today KPI counts (matching pre-optimization exact filter: all mhl rows for scoped active operators today)
  SELECT
    COUNT(DISTINCT mhl.operator_id)::int,
    COUNT(*) FILTER (WHERE mhl.is_breakdown)::int,
    COUNT(*) FILTER (WHERE mhl.overtime_hours > 0)::int
  INTO v_submitted, v_breakdowns, v_overtime
  FROM public.machine_hour_logs mhl
  WHERE mhl.operator_id = ANY(v_scoped_op_ids)
    AND mhl.log_date = v_today;

  v_pending := GREATEST(v_assigned_ops - v_submitted, 0);

  SELECT COUNT(*)::int INTO v_aged_pending
  FROM unnest(v_scoped_op_ids) AS so(id)
  WHERE EXISTS (
    SELECT 1 FROM public.operator_machine_assignments oma
    WHERE oma.operator_id = so.id
      AND oma.is_active = true
      AND oma.valid_from <= (v_today - 2)
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_today)
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.machine_hour_logs mhl
    WHERE mhl.operator_id = so.id
      AND mhl.log_date BETWEEN (v_today - 2) AND v_today
      AND COALESCE(mhl.is_active_slot, true) = true
  );

  IF v_pending > 0 THEN
    v_alerts := v_alerts || jsonb_build_object(
      'id', 'pending-submissions',
      'severity', 'warning',
      'title', format('%s operator(s) have pending logs today', v_pending),
      'description', 'Daily log submissions not yet completed by all assigned operators.',
      'actionUrl', '/operations'
    );
  END IF;

  IF v_breakdowns > 0 THEN
    v_alerts := v_alerts || jsonb_build_object(
      'id', 'supervisor-breakdowns',
      'severity', 'critical',
      'title', format('%s breakdown(s) reported in your fleet today', v_breakdowns),
      'description', 'Check operations log history for reported breakdown causes.',
      'actionUrl', '/operations'
    );
  END IF;

  WITH
  tf_spec(tf, start_date) AS (
    VALUES ('1d', v_today), ('week', v_w_date), ('month', v_m_date), ('year', v_y_date)
  ),
  scoped_ops AS MATERIALIZED (
    SELECT u.id, u.full_name
    FROM public.users u
    WHERE u.id = ANY(v_scoped_op_ids)
  ),
  scoped_machines AS MATERIALIZED (
    SELECT m.id, m.machine_id, m.status, m.health_status
    FROM public.machines m
    WHERE m.id = ANY(v_scoped_machine_ids)
  ),
  -- Note: _dash_trend_by_timeframe & _dash_top_operators & mdr read by operator/machine;
  -- match exact scopes across rollups & hour logs once.
  mdr_y AS MATERIALIZED (
    SELECT
      r.log_date, date_trunc('month', r.log_date)::date AS log_month,
      r.machine_id, r.operator_id,
      COALESCE(r.active_log_count,0)::int AS active_log_count,
      COALESCE(r.running_hours,0)::numeric AS running_hours,
      COALESCE(r.ot_hours,0)::numeric AS ot_hours,
      COALESCE(r.breakdown_count,0)::int AS breakdown_count
    FROM public.machine_day_rollups r
    WHERE r.log_date BETWEEN v_min_date AND v_today
      AND (r.operator_id = ANY(v_scoped_op_ids) OR r.machine_id = ANY(v_scoped_machine_ids))
  ),
  mhl_y AS MATERIALIZED (
    SELECT
      mhl.log_date, mhl.operator_id,
      COALESCE(mhl.running_hours,0) AS rh,
      mhl.overtime_hours,
      mhl.is_breakdown,
      mhl.entry_source,
      mhl.conflict_flag,
      CASE WHEN mhl.log_date = v_today
        THEN LEAST(GREATEST(FLOOR(EXTRACT(HOUR FROM COALESCE(mhl.start_time, (mhl.created_at AT TIME ZONE 'Asia/Kolkata')::time)) / 3)::int, 0), 7)
        ELSE NULL
      END AS slot_idx
    FROM public.machine_hour_logs mhl
    WHERE mhl.log_date BETWEEN v_y_date AND v_today
      AND mhl.operator_id = ANY(v_scoped_op_ids)
      AND COALESCE(mhl.is_active_slot, true) = true
  ),
  slots(slot_idx, label) AS (
    VALUES (0,'12a'),(1,'3a'),(2,'6a'),(3,'9a'),(4,'12p'),(5,'3p'),(6,'6p'),(7,'9p')
  ),
  mdr_day_agg AS (
    SELECT r.log_date, COALESCE(SUM(r.active_log_count),0)::int AS logs, ROUND(COALESCE(SUM(r.running_hours),0),1) AS rh,
      ROUND(COALESCE(SUM(r.ot_hours),0),1) AS ot, COALESCE(SUM(r.breakdown_count),0)::int AS bd,
      COUNT(DISTINCT r.operator_id) FILTER (WHERE r.active_log_count > 0 AND r.operator_id IS NOT NULL)::int AS ops
    FROM mdr_y r WHERE r.operator_id = ANY(v_scoped_op_ids) AND r.log_date BETWEEN v_m_date AND v_today GROUP BY r.log_date
  ),
  mdr_month_agg AS (
    SELECT r.log_month, COALESCE(SUM(r.active_log_count),0)::int AS logs, ROUND(COALESCE(SUM(r.running_hours),0),1) AS rh,
      ROUND(COALESCE(SUM(r.ot_hours),0),1) AS ot, COALESCE(SUM(r.breakdown_count),0)::int AS bd,
      COUNT(DISTINCT r.operator_id) FILTER (WHERE r.active_log_count > 0 AND r.operator_id IS NOT NULL)::int AS ops
    FROM mdr_y r WHERE r.operator_id = ANY(v_scoped_op_ids) AND r.log_date BETWEEN v_y_month_start AND v_today GROUP BY r.log_month
  ),
  mhl_1d_agg AS (
    SELECT m.slot_idx,
      COUNT(m.slot_idx)::int AS logs,
      ROUND(COALESCE(SUM(m.rh), 0), 1) AS rh,
      ROUND(COALESCE(SUM(m.overtime_hours), 0), 1) AS ot,
      COUNT(*) FILTER (WHERE m.is_breakdown)::int AS bd,
      COUNT(DISTINCT m.operator_id) FILTER (WHERE m.operator_id IS NOT NULL)::int AS ops
    FROM mhl_y m
    WHERE m.log_date = v_today
    GROUP BY m.slot_idx
  ),
  trend_json_by_tf AS (
    SELECT '1d'::text AS tf,
      (SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'date', to_char(v_today,'YYYY-MM-DD')||'T'||lpad((s.slot_idx*3)::text,2,'0'), 'label', s.label,
        'logs', COALESCE(a.logs, 0), 'runningHours', COALESCE(a.rh, 0),
        'overtimeHours', COALESCE(a.ot, 0), 'breakdowns', COALESCE(a.bd, 0),
        'activeOperators', COALESCE(a.ops, 0)
      ) ORDER BY s.slot_idx ASC), '[]'::jsonb) FROM slots s LEFT JOIN mhl_1d_agg a ON a.slot_idx = s.slot_idx) AS daily_trend
    UNION ALL
    SELECT 'week'::text,
      (SELECT COALESCE(jsonb_agg(jsonb_build_object('date',to_char(d.d,'YYYY-MM-DD'),'label',to_char(d.d,'Mon DD'),'logs',COALESCE(a.logs,0),'runningHours',COALESCE(a.rh,0),'overtimeHours',COALESCE(a.ot,0),'breakdowns',COALESCE(a.bd,0),'activeOperators',COALESCE(a.ops,0)) ORDER BY d.d ASC),'[]'::jsonb)
      FROM generate_series(v_w_date, v_today, interval '1 day') AS d(d) LEFT JOIN mdr_day_agg a ON a.log_date = d.d::date)
    UNION ALL
    SELECT 'month'::text,
      (SELECT COALESCE(jsonb_agg(jsonb_build_object('date',to_char(d.d,'YYYY-MM-DD'),'label',to_char(d.d,'Mon DD'),'logs',COALESCE(a.logs,0),'runningHours',COALESCE(a.rh,0),'overtimeHours',COALESCE(a.ot,0),'breakdowns',COALESCE(a.bd,0),'activeOperators',COALESCE(a.ops,0)) ORDER BY d.d ASC),'[]'::jsonb)
      FROM generate_series(v_m_date, v_today, interval '1 day') AS d(d) LEFT JOIN mdr_day_agg a ON a.log_date = d.d::date)
    UNION ALL
    SELECT 'year'::text,
      (SELECT COALESCE(jsonb_agg(jsonb_build_object('date',to_char(m.m,'YYYY-MM'),'label',to_char(m.m,'Mon ''YY'),'logs',COALESCE(a.logs,0),'runningHours',COALESCE(a.rh,0),'overtimeHours',COALESCE(a.ot,0),'breakdowns',COALESCE(a.bd,0),'activeOperators',COALESCE(a.ops,0)) ORDER BY m.m ASC),'[]'::jsonb)
      FROM generate_series(v_y_month_start, date_trunc('month', v_today)::date, interval '1 month') AS m(m) LEFT JOIN mdr_month_agg a ON a.log_month = m.m::date)
  ),
  tf_mhl_stats AS (
    SELECT t.tf,
      COUNT(DISTINCT m.operator_id)::int AS submitted,
      COUNT(*) FILTER (WHERE m.is_breakdown)::int AS bd,
      COUNT(*) FILTER (WHERE COALESCE(m.overtime_hours,0) > 0)::int AS ot,
      COUNT(m.operator_id)::int AS logs,
      ROUND(COALESCE(SUM(m.rh),0),1) AS rh,
      COUNT(*) FILTER (WHERE m.entry_source = 'supervisor')::int AS assisted,
      COUNT(*) FILTER (WHERE COALESCE(m.conflict_flag,false))::int AS conflicts
    FROM tf_spec t LEFT JOIN mhl_y m ON m.log_date BETWEEN t.start_date AND v_today
    GROUP BY t.tf
  ),
  hist_bins(bin_id, bucket, tone) AS (
    VALUES (1,'0h','neutral'),(2,'0–4h','info'),(3,'4–8h','primary'),(4,'8–12h','success'),(5,'12h+','warning')
  ),
  hist_counts AS (
    SELECT t.tf, CASE WHEN m.rh <= 0 THEN 1 WHEN m.rh <= 4 THEN 2 WHEN m.rh <= 8 THEN 3 WHEN m.rh <= 12 THEN 4 ELSE 5 END AS bin_id, COUNT(*)::int AS cnt
    FROM tf_spec t JOIN mhl_y m ON m.log_date BETWEEN t.start_date AND v_today GROUP BY t.tf, 2
  ),
  hist_totals AS (
    SELECT t.tf, GREATEST(COALESCE(SUM(hc.cnt),0),1)::numeric AS n, COALESCE(SUM(hc.cnt),0)::int AS shift_cnt
    FROM tf_spec t LEFT JOIN hist_counts hc ON hc.tf = t.tf GROUP BY t.tf
  ),
  hist_json_by_tf AS (
    SELECT ht.tf, ht.shift_cnt,
      COALESCE(jsonb_agg(jsonb_build_object('bucket',hb.bucket,'count',COALESCE(hc.cnt,0),'percentage',ROUND((COALESCE(hc.cnt,0)::numeric*100.0)/ht.n,1),'tone',hb.tone) ORDER BY hb.bin_id),'[]'::jsonb) AS hist
    FROM hist_totals ht CROSS JOIN hist_bins hb LEFT JOIN hist_counts hc ON hc.tf = ht.tf AND hc.bin_id = hb.bin_id GROUP BY ht.tf, ht.shift_cnt
  ),
  m_tf_agg AS (
    SELECT t.tf, r.machine_id, ROUND(COALESCE(SUM(r.running_hours),0),1) AS hours,
      COALESCE(SUM(r.active_log_count),0)::int AS logs, COALESCE(SUM(r.breakdown_count),0)::int AS bd_count
    FROM tf_spec t JOIN mdr_y r ON r.machine_id = ANY(v_scoped_machine_ids) AND r.log_date BETWEEN t.start_date AND v_today
    GROUP BY t.tf, r.machine_id
  ),
  top_machines_by_tf AS (
    SELECT tf,
      COALESCE(jsonb_agg(jsonb_build_object('key',id::text,'label',machine_id,'value',val,'secondaryValue',sec,'tone',CASE WHEN val > 0 THEN 'primary' ELSE 'neutral' END) ORDER BY rn),'[]'::jsonb) AS top_machines,
      COUNT(*) FILTER (WHERE val > 0)::int AS active_machines
    FROM (
      SELECT t.tf, sm.id, sm.machine_id, COALESCE(ma.hours,0) AS val, COALESCE(ma.logs,0) AS sec,
        ROW_NUMBER() OVER (PARTITION BY t.tf ORDER BY COALESCE(ma.hours,0) DESC, sm.machine_id ASC) AS rn
      FROM tf_spec t CROSS JOIN scoped_machines sm LEFT JOIN m_tf_agg ma ON ma.tf = t.tf AND ma.machine_id = sm.id
    ) r WHERE rn <= 6 GROUP BY tf
  ),
  fleet_meta(status_key, label, tone, sort_ord) AS (
    VALUES ('rented','On Rent','success',1),('available','Available','info',2),('spare','Spare / Idle','warning',3),('breakdown','Breakdown','error',4),('maintenance','Maintenance','violet',5),('inactive','Inactive','neutral',6)
  ),
  fleet_json_by_tf AS (
    SELECT x.tf,
      COALESCE(jsonb_agg(jsonb_build_object('key',x.status_key,'label',x.label,'value',x.cnt,'tone',x.tone) ORDER BY x.sort_ord) FILTER (WHERE x.cnt > 0),'[]'::jsonb) AS fleet_status,
      COALESCE(SUM(x.cnt),0)::int AS fleet_cnt
    FROM (
      SELECT fm.status_key, fm.label, fm.tone, fm.sort_ord, sub.tf, COALESCE(c.cnt,0)::int AS cnt
      FROM tf_spec sub CROSS JOIN fleet_meta fm
      LEFT JOIN (
        SELECT t.tf,
          CASE
            WHEN sm.health_status = 'breakdown' OR COALESCE(ma.bd_count,0) > 0 THEN 'breakdown'
            WHEN sm.health_status = 'under_maintenance' THEN 'maintenance'
            WHEN sm.health_status = 'spare' THEN 'spare'
            WHEN sm.status = 'rented' THEN 'rented'
            WHEN sm.status = 'inactive' THEN 'inactive'
            ELSE 'available'
          END AS status_key, COUNT(*)::int AS cnt
        FROM tf_spec t CROSS JOIN scoped_machines sm LEFT JOIN m_tf_agg ma ON ma.tf = t.tf AND ma.machine_id = sm.id
        GROUP BY t.tf, 2
      ) c ON c.tf = sub.tf AND c.status_key = fm.status_key
    ) x GROUP BY x.tf
  ),
  op_tf_agg AS (
    SELECT t.tf, r.operator_id, ROUND(COALESCE(SUM(r.running_hours),0),1) AS hours, COALESCE(SUM(r.active_log_count),0)::int AS logs
    FROM tf_spec t JOIN mdr_y r ON r.operator_id = ANY(v_scoped_op_ids) AND r.log_date BETWEEN t.start_date AND v_today
    GROUP BY t.tf, r.operator_id
  ),
  top_ops_by_tf AS (
    SELECT tf,
      COALESCE(jsonb_agg(jsonb_build_object('key',id::text,'label',op_label,'value',val,'secondaryValue',sec,'tone',CASE WHEN val > 0 THEN 'primary' ELSE 'neutral' END) ORDER BY rn),'[]'::jsonb) AS top_operators,
      COUNT(*) FILTER (WHERE val > 0)::int AS active_ops_cnt
    FROM (
      SELECT t.tf, so.id, COALESCE(NULLIF(trim(so.full_name),''),'Operator') AS op_label,
        COALESCE(oa.hours,0) AS val, COALESCE(oa.logs,0) AS sec,
        ROW_NUMBER() OVER (PARTITION BY t.tf ORDER BY COALESCE(oa.hours,0) DESC, COALESCE(NULLIF(trim(so.full_name),''),'Operator') ASC) AS rn
      FROM tf_spec t CROSS JOIN scoped_ops so LEFT JOIN op_tf_agg oa ON oa.tf = t.tf AND oa.operator_id = so.id
    ) r WHERE rn <= 6 GROUP BY tf
  )
  SELECT jsonb_object_agg(
    t.tf,
    jsonb_build_object(
      'dailyTrend', tr.daily_trend,
      'shiftCompliance', jsonb_build_array(
        jsonb_build_object('key', 'submitted', 'label', 'Submitted', 'value', ms.submitted, 'tone', 'success'),
        jsonb_build_object('key', 'pending',   'label', 'Pending',   'value', GREATEST(v_assigned_ops - ms.submitted, 0), 'tone', 'warning')
      ),
      'shiftDurationHistogram', hi.hist,
      'topMachines', COALESCE(tm.top_machines, '[]'::jsonb),
      'fleetStatus', COALESCE(fl.fleet_status, '[]'::jsonb),
      'topOperators', COALESCE(top_op.top_operators, '[]'::jsonb),
      'summary', jsonb_build_object(
        'submitted', ms.submitted,
        'pending', GREATEST(v_assigned_ops - ms.submitted, 0),
        'totalOperators', v_assigned_ops,
        'breakdowns', ms.bd,
        'overtimeEntries', ms.ot,
        'logs', ms.logs,
        'runningHours', ms.rh,
        'assistedEntries', ms.assisted,
        'conflicts', ms.conflicts,
        'agedPending', v_aged_pending,
        'fleetCount', COALESCE(fl.fleet_cnt, 0),
        'activeOperatorsCount', COALESCE(top_op.active_ops_cnt, 0),
        'shiftCount', hi.shift_cnt,
        'activeMachines', COALESCE(tm.active_machines, 0)
      )
    )
  )
  INTO v_by_tf
  FROM tf_spec t
  JOIN trend_json_by_tf tr ON tr.tf = t.tf
  JOIN tf_mhl_stats ms ON ms.tf = t.tf
  JOIN hist_json_by_tf hi ON hi.tf = t.tf
  LEFT JOIN top_machines_by_tf tm ON tm.tf = t.tf
  LEFT JOIN fleet_json_by_tf fl ON fl.tf = t.tf
  LEFT JOIN top_ops_by_tf top_op ON top_op.tf = t.tf;

  RETURN jsonb_build_object(
    'assignedMachines', v_assigned_machines,
    'assignedOperators', v_assigned_ops,
    'todayLogs', jsonb_build_object(
      'submitted', v_submitted,
      'pending', v_pending
    ),
    'breakdowns', v_breakdowns,
    'overtimeEntries', v_overtime,
    'alerts', v_alerts,
    'analytics', (v_by_tf->'month') || jsonb_build_object(
      'shiftCompliance', (v_by_tf->'1d'->'shiftCompliance'),
      'byTimeframe', v_by_tf
    )
  );
END;
$function$;

-- 9. Single-Pass get_operator_dashboard(p_operator_id, p_include_alerts)
-- -----------------------------------------------------------------------------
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
  v_w_date date := v_today - 6;
  v_m_date date := v_today - 29;
  v_y_date date := v_today - 364;
  v_y_month_start date := (date_trunc('month', v_today)::date - interval '11 months')::date;
  v_min_date date := LEAST(v_y_month_start, v_y_date);
  v_pending_7d int := 0;
  v_by_tf jsonb := '{}'::jsonb;
  v_analytics jsonb;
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
      'alerts', '[]'::jsonb,
      'analytics', jsonb_build_object(
        'dailyTrend', '[]'::jsonb,
        'shiftDurationHistogram', '[]'::jsonb,
        'shiftMix', '[]'::jsonb,
        'pending7d', 0,
        'todayCoverage', jsonb_build_object('submitted', 0, 'pending', 0, 'total', 0, 'runningHours', 0),
        'byTimeframe', '{}'::jsonb
      )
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
    SELECT m.id INTO v_machine_id
    FROM public.machines m
    WHERE m.current_operator_id = v_oid OR v_oid = ANY(m.operator_ids)
    ORDER BY m.updated_at DESC
    LIMIT 1;
  END IF;

  IF v_machine_id IS NULL THEN
    SELECT coa.client_id, coa.shift_start_time, coa.shift_end_time
    INTO v_client_id, v_shift_start, v_shift_end
    FROM public.client_operator_assignments coa
    JOIN public.clients c ON c.id = coa.client_id
    WHERE coa.operator_id = v_oid AND coa.is_active = true
      AND COALESCE(c.machine_type, 'fixed') = 'variable'
    ORDER BY coa.assigned_at DESC
    LIMIT 1;

    IF v_client_id IS NOT NULL THEN
      SELECT m.id INTO v_machine_id
      FROM public.machines m
      WHERE m.client_id = v_client_id AND m.status = 'rented'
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
      SELECT mhl.client_id INTO v_client_id
      FROM public.machine_hour_logs mhl
      WHERE mhl.machine_id = v_machine_id AND mhl.client_id IS NOT NULL
      ORDER BY mhl.log_date DESC, mhl.created_at DESC
      LIMIT 1;
    END IF;

    IF v_client_id IS NOT NULL THEN
      SELECT c.company_name, COALESCE(c.shift_type, 'fixed'), COALESCE(c.machine_type, 'fixed'),
             COALESCE(NULLIF(TRIM(CONCAT_WS(', ', NULLIF(c.street,''), NULLIF(c.city,''), NULLIF(c.district,''), NULLIF(c.state,''))), ''), c.city, 'Site Location')
      INTO v_client_name, v_client_shift_type, v_client_machine_type, v_client_site
      FROM public.clients c WHERE c.id = v_client_id;
    END IF;

    WITH todays_logs AS MATERIALIZED (
      SELECT mhl.id, mhl.machine_id, mhl.shift_code, mhl.shift, mhl.created_at, mhl.running_hours, mhl.end_meter
      FROM public.machine_hour_logs mhl
      WHERE mhl.operator_id = v_oid AND mhl.log_date = v_today
    )
    SELECT
      COALESCE(jsonb_agg(jsonb_build_object(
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
      ) ORDER BY shift_roster.raw_start ASC), '[]'::jsonb),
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
      LEFT JOIN public.client_shift_codes sc ON sc.client_id = v_client_id AND sc.code = oma.shift_code AND sc.is_active = true
      LEFT JOIN LATERAL (
        SELECT t.id, t.running_hours, t.end_meter
        FROM todays_logs t
        WHERE t.machine_id = v_machine_id
          AND (v_client_shift_type = 'variable' OR t.shift_code = oma.shift_code OR t.shift ILIKE '%' || oma.shift_code || '%')
        ORDER BY t.created_at DESC
        LIMIT 1
      ) today_log ON true
      WHERE oma.operator_id = v_oid AND oma.machine_id = v_machine_id AND oma.is_active = true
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
          'id', 'entry-submitted', 'severity', 'success', 'title', 'All Shifts Submitted Today',
          'description', format('All %s assigned shifts (%sh total running) recorded for today.', v_assigned_count, v_total_running_today),
          'actionUrl', '/operations?tab=history'
        );
      ELSIF v_submitted_count > 0 THEN
        v_alerts := v_alerts || jsonb_build_object(
          'id', 'entry-partial', 'severity', 'warning', 'title', format('%s of %s Shifts Logged', v_submitted_count, v_assigned_count),
          'description', format('Recorded %sh so far. Remember to submit remaining assigned shift(s).', v_total_running_today),
          'actionUrl', '/operations'
        );
      ELSE
        v_alerts := v_alerts || jsonb_build_object(
          'id', 'entry-pending', 'severity', 'warning', 'title', 'Shift Logs Pending',
          'description', format('You have %s assigned shifts pending submission today.', v_assigned_count),
          'actionUrl', '/operations'
        );
      END IF;
    ELSE
      IF v_has_log_today THEN
        v_alerts := v_alerts || jsonb_build_object(
          'id', 'entry-submitted', 'severity', 'success', 'title', 'Today''s Log Submitted',
          'description', 'Daily shift running hours are recorded. Click to view your log.',
          'actionUrl', '/operations?tab=history'
        );
      ELSE
        v_alerts := v_alerts || jsonb_build_object(
          'id', 'entry-pending', 'severity', 'warning', 'title', 'Today''s Log Pending',
          'description', 'Daily running hours have not been submitted for today.',
          'actionUrl', '/operations'
        );
      END IF;
    END IF;
  END IF;

  v_pending_7d := public._dash_operator_7d_pending(v_oid);

  -- Single pass over machine_hour_logs & machine_day_rollups for all 4 timeframes
  WITH
  tf_spec(tf, start_date, days) AS (
    VALUES ('1d', v_today, 1), ('week', v_w_date, 7), ('month', v_m_date, 30), ('year', v_y_date, 365)
  ),
  mhl_op AS MATERIALIZED (
    SELECT
      mhl.log_date,
      COALESCE(mhl.running_hours, 0) AS rh,
      COALESCE(mhl.overtime_hours, 0) AS ot,
      mhl.is_breakdown,
      COALESCE(mhl.is_standby, false) AS is_standby,
      CASE
        WHEN mhl.is_breakdown THEN 'breakdown'
        WHEN COALESCE(mhl.is_standby, false) THEN 'standby'
        WHEN COALESCE(mhl.overtime_hours, 0) > 0 THEN 'overtime'
        ELSE 'normal'
      END AS mix_key,
      CASE WHEN mhl.log_date = v_today
        THEN LEAST(GREATEST(FLOOR(EXTRACT(HOUR FROM COALESCE(mhl.start_time, (mhl.created_at AT TIME ZONE 'Asia/Kolkata')::time)) / 3)::int, 0), 7)
        ELSE NULL
      END AS slot_idx
    FROM public.machine_hour_logs mhl
    WHERE mhl.operator_id = v_oid
      AND mhl.log_date BETWEEN v_y_date AND v_today
      AND COALESCE(mhl.is_active_slot, true) = true
  ),
  mdr_op AS MATERIALIZED (
    SELECT r.log_date, date_trunc('month', r.log_date)::date AS log_month,
      COALESCE(r.active_log_count,0)::int AS active_log_count,
      COALESCE(r.running_hours,0)::numeric AS running_hours,
      COALESCE(r.ot_hours,0)::numeric AS ot_hours,
      COALESCE(r.breakdown_count,0)::int AS breakdown_count
    FROM public.machine_day_rollups r
    WHERE r.operator_id = v_oid
      AND r.log_date BETWEEN v_min_date AND v_today
  ),
  slots(slot_idx, label) AS (
    VALUES (0,'12a'),(1,'3a'),(2,'6a'),(3,'9a'),(4,'12p'),(5,'3p'),(6,'6p'),(7,'9p')
  ),
  mdr_day_agg AS (
    SELECT r.log_date, COALESCE(SUM(r.active_log_count),0)::int AS logs, ROUND(COALESCE(SUM(r.running_hours),0),1) AS rh,
      ROUND(COALESCE(SUM(r.ot_hours),0),1) AS ot, COALESCE(SUM(r.breakdown_count),0)::int AS bd,
      COUNT(DISTINCT v_oid) FILTER (WHERE r.active_log_count > 0)::int AS ops
    FROM mdr_op r WHERE r.log_date BETWEEN v_m_date AND v_today GROUP BY r.log_date
  ),
  mdr_month_agg AS (
    SELECT r.log_month, COALESCE(SUM(r.active_log_count),0)::int AS logs, ROUND(COALESCE(SUM(r.running_hours),0),1) AS rh,
      ROUND(COALESCE(SUM(r.ot_hours),0),1) AS ot, COALESCE(SUM(r.breakdown_count),0)::int AS bd,
      COUNT(DISTINCT v_oid) FILTER (WHERE r.active_log_count > 0)::int AS ops
    FROM mdr_op r WHERE r.log_date BETWEEN v_y_month_start AND v_today GROUP BY r.log_month
  ),
  mhl_1d_agg AS (
    SELECT m.slot_idx,
      COUNT(m.slot_idx)::int AS logs,
      ROUND(COALESCE(SUM(m.rh), 0), 1) AS rh,
      ROUND(COALESCE(SUM(m.ot), 0), 1) AS ot,
      COUNT(*) FILTER (WHERE m.is_breakdown)::int AS bd
    FROM mhl_op m
    WHERE m.log_date = v_today
    GROUP BY m.slot_idx
  ),
  trend_json_by_tf AS (
    SELECT '1d'::text AS tf,
      (SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'date', to_char(v_today,'YYYY-MM-DD')||'T'||lpad((s.slot_idx*3)::text,2,'0'), 'label', s.label,
        'logs', COALESCE(a.logs, 0), 'runningHours', COALESCE(a.rh, 0),
        'overtimeHours', COALESCE(a.ot, 0), 'breakdowns', COALESCE(a.bd, 0),
        'activeOperators', CASE WHEN COALESCE(a.logs, 0) > 0 THEN 1 ELSE 0 END
      ) ORDER BY s.slot_idx ASC),'[]'::jsonb) FROM slots s LEFT JOIN mhl_1d_agg a ON a.slot_idx = s.slot_idx) AS daily_trend
    UNION ALL
    SELECT 'week'::text,
      (SELECT COALESCE(jsonb_agg(jsonb_build_object('date',to_char(d.d,'YYYY-MM-DD'),'label',to_char(d.d,'Mon DD'),'logs',COALESCE(a.logs,0),'runningHours',COALESCE(a.rh,0),'overtimeHours',COALESCE(a.ot,0),'breakdowns',COALESCE(a.bd,0),'activeOperators',COALESCE(a.ops,0)) ORDER BY d.d ASC),'[]'::jsonb)
      FROM generate_series(v_w_date, v_today, interval '1 day') AS d(d) LEFT JOIN mdr_day_agg a ON a.log_date = d.d::date)
    UNION ALL
    SELECT 'month'::text,
      (SELECT COALESCE(jsonb_agg(jsonb_build_object('date',to_char(d.d,'YYYY-MM-DD'),'label',to_char(d.d,'Mon DD'),'logs',COALESCE(a.logs,0),'runningHours',COALESCE(a.rh,0),'overtimeHours',COALESCE(a.ot,0),'breakdowns',COALESCE(a.bd,0),'activeOperators',COALESCE(a.ops,0)) ORDER BY d.d ASC),'[]'::jsonb)
      FROM generate_series(v_m_date, v_today, interval '1 day') AS d(d) LEFT JOIN mdr_day_agg a ON a.log_date = d.d::date)
    UNION ALL
    SELECT 'year'::text,
      (SELECT COALESCE(jsonb_agg(jsonb_build_object('date',to_char(m.m,'YYYY-MM'),'label',to_char(m.m,'Mon ''YY'),'logs',COALESCE(a.logs,0),'runningHours',COALESCE(a.rh,0),'overtimeHours',COALESCE(a.ot,0),'breakdowns',COALESCE(a.bd,0),'activeOperators',COALESCE(a.ops,0)) ORDER BY m.m ASC),'[]'::jsonb)
      FROM generate_series(v_y_month_start, date_trunc('month', v_today)::date, interval '1 month') AS m(m) LEFT JOIN mdr_month_agg a ON a.log_month = m.m::date)
  ),
  mhl_tf_summary AS (
    SELECT t.tf, t.days,
      COUNT(m.log_date)::int AS logs,
      ROUND(COALESCE(SUM(m.rh),0),1) AS rh,
      ROUND(GREATEST(COALESCE(SUM(m.rh),0) - COALESCE(SUM(m.ot),0), 0), 1) AS normal_h,
      ROUND(COALESCE(SUM(m.ot),0),1) AS ot_h,
      COUNT(*) FILTER (WHERE m.is_breakdown)::int AS bd,
      COUNT(*) FILTER (WHERE m.is_standby)::int AS sb,
      COUNT(DISTINCT m.log_date)::int AS days_logged
    FROM tf_spec t LEFT JOIN mhl_op m ON m.log_date BETWEEN t.start_date AND v_today
    GROUP BY t.tf, t.days
  ),
  hist_bins(bin_id, bucket, tone) AS (
    VALUES (1,'0h','neutral'),(2,'0–4h','info'),(3,'4–8h','primary'),(4,'8–12h','success'),(5,'12h+','warning')
  ),
  hist_counts AS (
    SELECT t.tf, CASE WHEN m.rh <= 0 THEN 1 WHEN m.rh <= 4 THEN 2 WHEN m.rh <= 8 THEN 3 WHEN m.rh <= 12 THEN 4 ELSE 5 END AS bin_id, COUNT(*)::int AS cnt
    FROM tf_spec t JOIN mhl_op m ON m.log_date BETWEEN t.start_date AND v_today GROUP BY t.tf, 2
  ),
  hist_totals AS (
    SELECT t.tf, GREATEST(COALESCE(SUM(hc.cnt),0),1)::numeric AS n, COALESCE(SUM(hc.cnt),0)::int AS shift_cnt
    FROM tf_spec t LEFT JOIN hist_counts hc ON hc.tf = t.tf GROUP BY t.tf
  ),
  hist_json_by_tf AS (
    SELECT ht.tf, ht.shift_cnt,
      COALESCE(jsonb_agg(jsonb_build_object('bucket',hb.bucket,'count',COALESCE(hc.cnt,0),'percentage',ROUND((COALESCE(hc.cnt,0)::numeric*100.0)/ht.n,1),'tone',hb.tone) ORDER BY hb.bin_id),'[]'::jsonb) AS hist
    FROM hist_totals ht CROSS JOIN hist_bins hb LEFT JOIN hist_counts hc ON hc.tf = ht.tf AND hc.bin_id = hb.bin_id GROUP BY ht.tf, ht.shift_cnt
  ),
  mix_meta(mix_key, label, tone, sort_ord) AS (
    VALUES ('normal','Normal Shift','success',1),('overtime','Overtime','info',2),('standby','Standby','warning',3),('breakdown','Breakdown','error',4)
  ),
  mix_counts AS (
    SELECT t.tf, m.mix_key, COUNT(*)::int AS cnt
    FROM tf_spec t JOIN mhl_op m ON m.log_date BETWEEN t.start_date AND v_today GROUP BY t.tf, m.mix_key
  ),
  mix_json_by_tf AS (
    SELECT t.tf,
      COALESCE(jsonb_agg(jsonb_build_object('key',mm.mix_key,'label',mm.label,'value',COALESCE(mc.cnt,0),'tone',mm.tone) ORDER BY mm.sort_ord) FILTER (WHERE COALESCE(mc.cnt,0) > 0),'[]'::jsonb) AS shift_mix
    FROM tf_spec t CROSS JOIN mix_meta mm LEFT JOIN mix_counts mc ON mc.tf = t.tf AND mc.mix_key = mm.mix_key GROUP BY t.tf
  )
  SELECT jsonb_object_agg(
    t.tf,
    jsonb_build_object(
      'dailyTrend', tr.daily_trend,
      'shiftDurationHistogram', hi.hist,
      'shiftMix', mx.shift_mix,
      'coverage', jsonb_build_object(
        'submitted', CASE WHEN t.tf = '1d' THEN v_submitted_count ELSE ms.logs END,
        'pending', CASE
          WHEN t.tf = 'week' THEN v_pending_7d
          WHEN t.tf = '1d' THEN GREATEST(v_assigned_count - v_submitted_count, 0)
          ELSE GREATEST(GREATEST(v_assigned_count * ms.days, ms.logs) - ms.logs, 0)
        END,
        'total', CASE
          WHEN t.tf = '1d' THEN v_assigned_count
          WHEN t.tf = 'week' THEN GREATEST(ms.logs + v_pending_7d, v_assigned_count)
          ELSE GREATEST(v_assigned_count * ms.days, ms.logs)
        END,
        'runningHours', CASE WHEN t.tf = '1d' THEN ROUND(COALESCE(v_total_running_today, 0), 1) ELSE ms.rh END
      ),
      'summary', jsonb_build_object(
        'logs', ms.logs,
        'runningHours', CASE WHEN t.tf = '1d' THEN ROUND(COALESCE(v_total_running_today, 0), 1) ELSE ms.rh END,
        'normalHours', ms.normal_h,
        'overtimeHours', ms.ot_h,
        'breakdowns', ms.bd,
        'standbyEntries', ms.sb,
        'daysLogged', ms.days_logged,
        'pending7d', v_pending_7d,
        'shiftCount', hi.shift_cnt
      )
    )
  )
  INTO v_by_tf
  FROM tf_spec t
  JOIN trend_json_by_tf tr ON tr.tf = t.tf
  JOIN mhl_tf_summary ms ON ms.tf = t.tf
  JOIN hist_json_by_tf hi ON hi.tf = t.tf
  JOIN mix_json_by_tf mx ON mx.tf = t.tf;

  v_analytics := jsonb_build_object(
    'dailyTrend', (v_by_tf->'month'->'dailyTrend'),
    'shiftDurationHistogram', (v_by_tf->'month'->'shiftDurationHistogram'),
    'shiftMix', (v_by_tf->'month'->'shiftMix'),
    'pending7d', v_pending_7d,
    'todayCoverage', (v_by_tf->'1d'->'coverage'),
    'byTimeframe', v_by_tf
  );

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
    'alerts', CASE WHEN p_include_alerts THEN v_alerts ELSE '[]'::jsonb END,
    'analytics', v_analytics
  );
END;
$function$;

