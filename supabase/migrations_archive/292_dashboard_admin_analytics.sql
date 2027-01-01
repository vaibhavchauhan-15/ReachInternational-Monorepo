-- =============================================================================
-- Migration 292: Admin Role Dashboard Analytics (`approvalsBreakdown`)
-- =============================================================================
-- Extends `get_admin_dashboard()` with:
--   1. `_dash_approvals_breakdown_by_timeframe(text)` — approval_requests status
--      breakdown (`pending`, `approved`, `rejected`, `closed`)
--   2. Enriched `summary` fields (`approvalsTotal`, `pendingApprovals`,
--      `docApprovals`, `registrationApprovals`, `conflictApprovals`)
--   3. Warning alert when live pending approvals > 0 linking to `/approvals`
--
-- Security: private `_dash_*` helpers are STABLE SECURITY DEFINER with pinned
-- search_path and EXECUTE revoked from PUBLIC, anon, and authenticated.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Private Helper: Approvals Queue & Decisions Breakdown by Timeframe
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._dash_approvals_breakdown_by_timeframe(p_tf text DEFAULT 'month')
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
  scoped AS (
    SELECT
      CASE
        WHEN ar.status::text = 'pending' THEN 'pending'
        WHEN ar.status::text = 'approved' THEN 'approved'
        WHEN ar.status::text = 'rejected' THEN 'rejected'
        ELSE 'closed'
      END AS status_key
    FROM public.approval_requests ar, bounds b
    WHERE ar.status::text = 'pending'
       OR COALESCE(ar.decided_at, ar.updated_at, ar.created_at) >= b.start_ts
  ),
  counts AS (
    SELECT s.status_key, COUNT(*)::int AS cnt
    FROM scoped s
    GROUP BY s.status_key
  ),
  meta(status_key, label, tone, sort_ord) AS (
    VALUES
      ('pending',  'Pending',            'warning', 1),
      ('approved', 'Approved',           'success', 2),
      ('rejected', 'Rejected',           'error',   3),
      ('closed',   'Cancelled / Expired','neutral', 4)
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

REVOKE ALL ON FUNCTION public._dash_approvals_breakdown_by_timeframe(text) FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 2. Update `get_admin_dashboard()`
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_admin_dashboard()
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
  v_trend jsonb;
  v_fleet jsonb;
  v_hist jsonb;
  v_clients jsonb;
  v_roles jsonb;
  v_approvals jsonb;
  v_logs int;
  v_bd int;
  v_ot_entries int;
  v_pending_approvals_live int;
  v_doc_approvals int;
  v_reg_approvals int;
  v_conflict_approvals int;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NOT NULL THEN
    SELECT u.role::text INTO v_role FROM public.users u WHERE u.id = v_uid;
    IF v_role IS NULL OR v_role <> ALL (ARRAY['super_admin', 'admin']) THEN
      RAISE EXCEPTION 'get_admin_dashboard: caller role is not permitted to read this dashboard'
        USING ERRCODE = '42501';
    END IF;
  ELSIF COALESCE(auth.role(), '') NOT IN ('', 'service_role') THEN
    RAISE EXCEPTION 'get_admin_dashboard: authenticated identity required'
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

  IF v_pending_approvals_live > 0 THEN
    v_alerts := v_alerts || jsonb_build_object(
      'id', 'admin-pending-approvals',
      'severity', 'warning',
      'title', format('%s approval request(s) awaiting decision', v_pending_approvals_live),
      'description', 'Review pending registrations, document verifications, and shift conflict requests.',
      'actionUrl', '/approvals'
    );
  END IF;

  IF v_m.today_breakdowns > 0 THEN
    v_alerts := v_alerts || jsonb_build_object(
      'id', 'active-breakdowns',
      'severity', 'critical',
      'title', format('%s machine breakdown(s) reported today', v_m.today_breakdowns),
      'description', 'Inspect operations logs to view breakdown details and technician notes.',
      'actionUrl', '/operations?tab=logs'
    );
  END IF;

  IF v_m.today_overtime > 0 THEN
    v_alerts := v_alerts || jsonb_build_object(
      'id', 'today-overtime',
      'severity', 'info',
      'title', format('%s overtime shift entry(ies) today', v_m.today_overtime),
      'description', 'Overtime running hours recorded on site.',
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
    v_approvals := public._dash_approvals_breakdown_by_timeframe(v_tf);

    SELECT
      COALESCE(SUM(r.active_log_count), 0)::int,
      COALESCE(SUM(r.breakdown_count), 0)::int
    INTO v_logs, v_bd
    FROM public.machine_day_rollups r
    WHERE r.log_date BETWEEN (v_today - (v_days - 1)) AND v_today;

    SELECT COUNT(*)::int INTO v_ot_entries
    FROM public.machine_hour_logs mhl
    WHERE mhl.log_date BETWEEN (v_today - (v_days - 1)) AND v_today
      AND COALESCE(mhl.is_active_slot, true) = true
      AND COALESCE(mhl.overtime_hours, 0) > 0;

    SELECT
      COUNT(*) FILTER (WHERE ar.type_key IN ('document_verify', 'document_replace'))::int,
      COUNT(*) FILTER (WHERE ar.type_key = 'registration')::int,
      COUNT(*) FILTER (WHERE ar.type_key = 'shift_conflict')::int
    INTO v_doc_approvals, v_reg_approvals, v_conflict_approvals
    FROM public.approval_requests ar
    WHERE ar.status::text = 'pending'
       OR COALESCE(ar.decided_at, ar.updated_at, ar.created_at) >= ((v_today - (v_days - 1))::timestamp AT TIME ZONE 'Asia/Kolkata');

    v_by_tf := jsonb_set(
      v_by_tf,
      ARRAY[v_tf],
      jsonb_build_object(
        'dailyTrend', v_trend,
        'fleetStatus', v_fleet,
        'shiftDurationHistogram', v_hist,
        'topClients', v_clients,
        'roleDistribution', v_roles,
        'approvalsBreakdown', v_approvals,
        'summary', jsonb_build_object(
          'logs', v_logs,
          'breakdowns', v_bd,
          'overtimeEntries', v_ot_entries,
          'fleetCount', COALESCE((SELECT SUM((el->>'value')::int) FROM jsonb_array_elements(v_fleet) el), 0),
          'shiftCount', COALESCE((SELECT SUM((el->>'count')::int) FROM jsonb_array_elements(v_hist) el), 0),
          'activeClients', COALESCE((SELECT COUNT(*) FROM jsonb_array_elements(v_clients) el WHERE (el->>'value')::numeric > 0), 0),
          'usersCount', COALESCE((SELECT SUM((el->>'value')::int) FROM jsonb_array_elements(v_roles) el), 0),
          'approvalsTotal', COALESCE((SELECT SUM((el->>'value')::int) FROM jsonb_array_elements(v_approvals) el), 0),
          'pendingApprovals', COALESCE((SELECT (el->>'value')::int FROM jsonb_array_elements(v_approvals) el WHERE el->>'key' = 'pending' LIMIT 1), 0),
          'docApprovals', v_doc_approvals,
          'registrationApprovals', v_reg_approvals,
          'conflictApprovals', v_conflict_approvals
        )
      )
    );
  END LOOP;

  v_analytics := (v_by_tf->'month') || jsonb_build_object('byTimeframe', v_by_tf);

  RETURN jsonb_build_object(
    'totalMachines', v_m.total_machines,
    'activeUsers', v_m.total_users,
    'totalClients', v_m.total_clients,
    'activeAssignments', v_m.active_assignments,
    'todayLogs', v_m.today_logs,
    'operationalKpis', jsonb_build_object(
      'breakdowns', v_m.today_breakdowns,
      'overlappingLogs', 0,
      'overtimeEntries', v_m.today_overtime,
      'incompleteEntries', 0
    ),
    'alerts', v_alerts,
    'analytics', v_analytics
  );
END;
$function$;

COMMIT;
