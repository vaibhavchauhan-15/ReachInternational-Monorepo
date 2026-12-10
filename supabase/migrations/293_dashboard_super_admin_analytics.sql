-- =============================================================================
-- Migration 293: Super Admin Role Dashboard Analytics (`approvalsBreakdown`, `auditSeverity`)
-- =============================================================================
-- Extends `get_super_admin_dashboard()` with:
--   1. `_dash_audit_severity_by_timeframe(text)` — audit_logs severity mix
--   2. Reuses `_dash_approvals_breakdown_by_timeframe(text)` for approvals queue
--   3. Enriched `summary` fields (`approvalsTotal`, `pendingApprovals`,
--      `approvalRatePct`, `criticalAuditEvents`, `warningAuditEvents`,
--      `inactiveUsers`, `totalClients`)
--   4. Actionable governance & security alerts (pending approvals, critical audits)
--
-- Security: private `_dash_*` helpers are STABLE SECURITY DEFINER with pinned
-- search_path and EXECUTE revoked from PUBLIC, anon, and authenticated.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Private Helper: Audit Severity Breakdown by Timeframe
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._dash_audit_severity_by_timeframe(p_tf text DEFAULT 'month')
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  WITH bounds AS (
    SELECT
      (((NOW() AT TIME ZONE 'Asia/Kolkata')::date - GREATEST(public._dash_tf_days(p_tf) - 1, 0))::timestamp AT TIME ZONE 'Asia/Kolkata') AS start_ts
  ),
  counts AS (
    SELECT
      CASE
        WHEN lower(COALESCE(al.severity, 'info')) = 'critical' THEN 'critical'
        WHEN lower(COALESCE(al.severity, 'info')) = 'warning' THEN 'warning'
        ELSE 'info'
      END AS sev_key,
      COUNT(*)::int AS cnt
    FROM public.audit_logs al, bounds b
    WHERE al.created_at >= b.start_ts
    GROUP BY 1
  ),
  meta(sev_key, label, tone, sort_ord) AS (
    VALUES
      ('critical', 'Critical', 'error',   1),
      ('warning',  'Warning',  'warning', 2),
      ('info',     'Info',     'info',    3)
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'key', m.sev_key,
        'label', m.label,
        'value', COALESCE(c.cnt, 0),
        'tone', m.tone
      )
      ORDER BY m.sort_ord
    ) FILTER (WHERE COALESCE(c.cnt, 0) > 0),
    '[]'::jsonb
  )
  FROM meta m
  LEFT JOIN counts c ON c.sev_key = m.sev_key;
$function$;

REVOKE ALL ON FUNCTION public._dash_audit_severity_by_timeframe(text) FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 2. Update `get_super_admin_dashboard()`
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_super_admin_dashboard()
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
  v_trend jsonb;
  v_fleet jsonb;
  v_hist jsonb;
  v_clients jsonb;
  v_roles jsonb;
  v_audit_trend jsonb;
  v_audit_cats jsonb;
  v_approvals jsonb;
  v_audit_sev jsonb;
  v_days int;
  v_today date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_logs int;
  v_rh numeric;
  v_ot numeric;
  v_bd int;
  v_audit_events int;
  v_critical_today int;
  v_pending_approvals_live int;
  v_inactive_users int;
  v_approved_cnt int;
  v_rejected_cnt int;
  v_approval_rate int;
  v_crit_cnt int;
  v_warn_cnt int;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NOT NULL THEN
    SELECT u.role::text INTO v_role FROM public.users u WHERE u.id = v_uid;
    IF v_role IS NULL OR v_role <> ALL (ARRAY['super_admin', 'admin']) THEN
      RAISE EXCEPTION 'get_super_admin_dashboard: caller role is not permitted to read this dashboard'
        USING ERRCODE = '42501';
    END IF;
  ELSIF COALESCE(auth.role(), '') NOT IN ('', 'service_role') THEN
    RAISE EXCEPTION 'get_super_admin_dashboard: authenticated identity required'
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

  SELECT COUNT(*)::int INTO v_pending_approvals_live
  FROM public.approval_requests ar
  WHERE ar.status::text = 'pending';

  SELECT COUNT(*)::int INTO v_critical_today
  FROM public.audit_logs al
  WHERE lower(COALESCE(al.severity, 'info')) = 'critical'
    AND al.created_at >= (v_today::timestamp AT TIME ZONE 'Asia/Kolkata');

  SELECT COUNT(*) FILTER (WHERE u.status <> 'active')::int INTO v_inactive_users
  FROM public.users u;

  IF v_critical_today > 0 THEN
    v_alerts := v_alerts || jsonb_build_object(
      'id', 'super-admin-critical-audit',
      'severity', 'critical',
      'title', format('%s critical security/audit event(s) today', v_critical_today),
      'description', 'Inspect the immutable audit trail for high-severity mutations.',
      'actionUrl', '/audit'
    );
  END IF;

  IF v_pending_approvals_live > 0 THEN
    v_alerts := v_alerts || jsonb_build_object(
      'id', 'super-admin-pending-approvals',
      'severity', 'warning',
      'title', format('%s approval request(s) awaiting review', v_pending_approvals_live),
      'description', 'Review pending cross-role registrations, document verifications, and exceptions.',
      'actionUrl', '/approvals'
    );
  END IF;

  IF v_m.today_logs = 0 THEN
    v_alerts := v_alerts || jsonb_build_object(
      'id', 'no-logs-today',
      'severity', 'info',
      'title', 'No logs recorded yet today',
      'description', 'Operators have not submitted any machine running logs for today.',
      'actionUrl', '/operations?tab=logs'
    );
  END IF;

  FOREACH v_tf IN ARRAY ARRAY['1d', 'week', 'month', 'year'] LOOP
    v_days := public._dash_tf_days(v_tf);
    v_trend := public._dash_trend_by_timeframe(v_tf, NULL, NULL);
    v_fleet := public._dash_fleet_status_by_timeframe(v_tf);
    v_hist := public._dash_shift_duration_histogram(v_days, NULL, NULL);
    v_clients := public._dash_top_clients(v_days, 6);
    v_roles := public._dash_role_distribution_by_timeframe(v_tf);
    v_audit_trend := public._dash_audit_trend_by_timeframe(v_tf);
    v_audit_cats := public._dash_audit_categories_by_timeframe(v_tf);
    v_approvals := public._dash_approvals_breakdown_by_timeframe(v_tf);
    v_audit_sev := public._dash_audit_severity_by_timeframe(v_tf);

    SELECT
      COALESCE(SUM(r.active_log_count), 0)::int,
      ROUND(COALESCE(SUM(r.running_hours), 0), 1),
      ROUND(COALESCE(SUM(r.ot_hours), 0), 1),
      COALESCE(SUM(r.breakdown_count), 0)::int
    INTO v_logs, v_rh, v_ot, v_bd
    FROM public.machine_day_rollups r
    WHERE r.log_date BETWEEN (v_today - (v_days - 1)) AND v_today;

    SELECT COUNT(*)::int INTO v_audit_events
    FROM public.audit_logs al
    WHERE al.created_at >= ((v_today - (v_days - 1))::timestamp AT TIME ZONE 'Asia/Kolkata');

    SELECT
      COALESCE((SELECT (el->>'value')::int FROM jsonb_array_elements(v_approvals) el WHERE el->>'key' = 'approved' LIMIT 1), 0),
      COALESCE((SELECT (el->>'value')::int FROM jsonb_array_elements(v_approvals) el WHERE el->>'key' = 'rejected' LIMIT 1), 0)
    INTO v_approved_cnt, v_rejected_cnt;

    v_approval_rate := CASE
      WHEN (v_approved_cnt + v_rejected_cnt) > 0
        THEN ROUND((v_approved_cnt::numeric * 100.0) / (v_approved_cnt + v_rejected_cnt))::int
      ELSE 100
    END;

    SELECT
      COALESCE((SELECT (el->>'value')::int FROM jsonb_array_elements(v_audit_sev) el WHERE el->>'key' = 'critical' LIMIT 1), 0),
      COALESCE((SELECT (el->>'value')::int FROM jsonb_array_elements(v_audit_sev) el WHERE el->>'key' = 'warning' LIMIT 1), 0)
    INTO v_crit_cnt, v_warn_cnt;

    v_by_tf := jsonb_set(
      v_by_tf,
      ARRAY[v_tf],
      jsonb_build_object(
        'dailyTrend', v_trend,
        'fleetStatus', v_fleet,
        'shiftDurationHistogram', v_hist,
        'topClients', v_clients,
        'roleDistribution', v_roles,
        'auditTrend', v_audit_trend,
        'auditCategories', v_audit_cats,
        'approvalsBreakdown', v_approvals,
        'auditSeverity', v_audit_sev,
        'summary', jsonb_build_object(
          'logs', v_logs,
          'runningHours', v_rh,
          'overtimeHours', v_ot,
          'breakdowns', v_bd,
          'fleetCount', COALESCE((SELECT SUM((el->>'value')::int) FROM jsonb_array_elements(v_fleet) el), 0),
          'shiftCount', COALESCE((SELECT SUM((el->>'count')::int) FROM jsonb_array_elements(v_hist) el), 0),
          'activeClients', COALESCE((SELECT COUNT(*) FROM jsonb_array_elements(v_clients) el WHERE (el->>'value')::numeric > 0), 0),
          'totalClients', v_m.total_clients,
          'usersCount', COALESCE((SELECT SUM((el->>'value')::int) FROM jsonb_array_elements(v_roles) el), 0),
          'inactiveUsers', v_inactive_users,
          'auditEvents', v_audit_events,
          'criticalAuditEvents', v_crit_cnt,
          'warningAuditEvents', v_warn_cnt,
          'approvalsTotal', COALESCE((SELECT SUM((el->>'value')::int) FROM jsonb_array_elements(v_approvals) el), 0),
          'pendingApprovals', COALESCE((SELECT (el->>'value')::int FROM jsonb_array_elements(v_approvals) el WHERE el->>'key' = 'pending' LIMIT 1), 0),
          'approvalRatePct', v_approval_rate
        )
      )
    );
  END LOOP;

  v_analytics := (v_by_tf->'month') || jsonb_build_object('byTimeframe', v_by_tf);

  RETURN jsonb_build_object(
    'totalUsers', v_m.total_users,
    'activeMachines', v_m.active_machines,
    'totalClients', v_m.total_clients,
    'activeAssignments', v_m.active_assignments,
    'todayLogs', v_m.today_logs,
    'recentAuditActions', v_m.audit_actions_today,
    'alerts', v_alerts,
    'analytics', v_analytics
  );
END;
$function$;

COMMIT;
