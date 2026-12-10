-- =============================================================================
-- Migration 291: Manager Role Dashboard Analytics Enrichment
-- =============================================================================
-- Extends `get_manager_dashboard()` timeframe summaries with:
--   `overtimeHours`, `breakdowns`, `overtimeEntries`, `standbyEntries`,
--   `availableMachines`, `highWearMachines`, `totalClients`
-- while preserving 100% backward compatibility on all existing fields & guards.
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.get_manager_dashboard()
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
  v_meter jsonb;
  v_hist jsonb;
  v_clients jsonb;
  v_logs int;
  v_rh numeric;
  v_ot_h numeric;
  v_bd int;
  v_ot_entries int;
  v_sb_entries int;
  v_fleet_cnt int;
  v_rented_cnt int;
  v_available_cnt int;
  v_spare_cnt int;
  v_bd_cnt int;
  v_high_wear_cnt int;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NOT NULL THEN
    SELECT u.role::text INTO v_role FROM public.users u WHERE u.id = v_uid;
    IF v_role IS NULL OR v_role <> ALL (ARRAY['super_admin', 'admin', 'manager']) THEN
      RAISE EXCEPTION 'get_manager_dashboard: caller role is not permitted to read this dashboard'
        USING ERRCODE = '42501';
    END IF;
  ELSIF COALESCE(auth.role(), '') NOT IN ('', 'service_role') THEN
    RAISE EXCEPTION 'get_manager_dashboard: authenticated identity required'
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

  IF v_m.breakdown_machines > 0 THEN
    v_alerts := v_alerts || jsonb_build_object(
      'id', 'manager-breakdowns',
      'severity', 'critical',
      'title', format('%s machine(s) in breakdown state', v_m.breakdown_machines),
      'description', 'Requires operational inspection and maintenance assignment.',
      'actionUrl', '/machines'
    );
  END IF;

  FOREACH v_tf IN ARRAY ARRAY['1d', 'week', 'month', 'year'] LOOP
    v_days := public._dash_tf_days(v_tf);
    v_trend := public._dash_trend_by_timeframe(v_tf, NULL, NULL);
    v_fleet := public._dash_fleet_status_by_timeframe(v_tf);
    v_meter := public._dash_meter_age_histogram_by_timeframe(v_tf);
    v_hist := public._dash_shift_duration_histogram(v_days, NULL, NULL);
    v_clients := public._dash_top_clients(v_days, 6);

    SELECT
      COALESCE(SUM(r.active_log_count), 0)::int,
      ROUND(COALESCE(SUM(r.running_hours), 0), 1),
      ROUND(COALESCE(SUM(r.ot_hours), 0), 1),
      COALESCE(SUM(r.breakdown_count), 0)::int
    INTO v_logs, v_rh, v_ot_h, v_bd
    FROM public.machine_day_rollups r
    WHERE r.log_date BETWEEN (v_today - (v_days - 1)) AND v_today;

    SELECT
      COUNT(*) FILTER (WHERE COALESCE(mhl.overtime_hours, 0) > 0)::int,
      COUNT(*) FILTER (WHERE COALESCE(mhl.is_standby, false))::int
    INTO v_ot_entries, v_sb_entries
    FROM public.machine_hour_logs mhl
    WHERE mhl.log_date BETWEEN (v_today - (v_days - 1)) AND v_today
      AND COALESCE(mhl.is_active_slot, true) = true;

    SELECT
      COALESCE(SUM((el->>'value')::int), 0),
      COALESCE(SUM((el->>'value')::int) FILTER (WHERE el->>'key' = 'rented'), 0),
      COALESCE(SUM((el->>'value')::int) FILTER (WHERE el->>'key' = 'available'), 0),
      COALESCE(SUM((el->>'value')::int) FILTER (WHERE el->>'key' = 'spare'), 0),
      COALESCE(SUM((el->>'value')::int) FILTER (WHERE el->>'key' = 'breakdown'), 0)
    INTO v_fleet_cnt, v_rented_cnt, v_available_cnt, v_spare_cnt, v_bd_cnt
    FROM jsonb_array_elements(v_fleet) el;

    SELECT COALESCE(SUM((el->>'count')::int) FILTER (WHERE el->>'bucket' IN ('6k–10k', '10k+')), 0)::int
    INTO v_high_wear_cnt
    FROM jsonb_array_elements(v_meter) el;

    v_by_tf := jsonb_set(
      v_by_tf,
      ARRAY[v_tf],
      jsonb_build_object(
        'dailyTrend', v_trend,
        'fleetStatus', v_fleet,
        'meterAgeHistogram', v_meter,
        'shiftDurationHistogram', v_hist,
        'topClients', v_clients,
        'summary', jsonb_build_object(
          'logs', v_logs,
          'runningHours', v_rh,
          'overtimeHours', v_ot_h,
          'breakdowns', v_bd,
          'overtimeEntries', v_ot_entries,
          'standbyEntries', v_sb_entries,
          'fleetCount', v_fleet_cnt,
          'rentedMachines', v_rented_cnt,
          'availableMachines', v_available_cnt,
          'spareMachines', v_spare_cnt,
          'breakdownMachines', v_bd_cnt,
          'highWearMachines', v_high_wear_cnt,
          'rentPct', CASE WHEN v_fleet_cnt > 0 THEN ROUND((v_rented_cnt::numeric * 100.0) / v_fleet_cnt)::int ELSE 0 END,
          'shiftCount', COALESCE((SELECT SUM((el->>'count')::int) FROM jsonb_array_elements(v_hist) el), 0),
          'activeClients', COALESCE((SELECT COUNT(*) FROM jsonb_array_elements(v_clients) el WHERE (el->>'value')::numeric > 0), 0),
          'totalClients', v_m.total_clients
        )
      )
    );
  END LOOP;

  v_analytics := (v_by_tf->'month') || jsonb_build_object('byTimeframe', v_by_tf);

  RETURN jsonb_build_object(
    'machineUtilization', jsonb_build_object(
      'total', v_m.total_machines,
      'active', v_m.active_machines,
      'rented', v_m.rented_machines,
      'spare', v_m.spare_machines,
      'breakdown', v_m.breakdown_machines
    ),
    'operationsToday', jsonb_build_object(
      'totalLogs', v_m.today_logs,
      'totalHours', round(COALESCE(v_m.today_hours, 0), 1)
    ),
    'activeAssignments', v_m.active_assignments,
    'alerts', v_alerts,
    'analytics', v_analytics
  );
END;
$function$;

COMMIT;
