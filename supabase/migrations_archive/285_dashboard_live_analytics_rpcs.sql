-- =============================================================================
-- Migration 285: Live Dashboard Visual Analytics RPCs (All 6 Canonical Roles)
-- =============================================================================
-- Extends the 6 role dashboard RPCs (`get_super_admin_dashboard`,
-- `get_admin_dashboard`, `get_manager_dashboard`, `get_supervisor_dashboard`,
-- `get_hr_dashboard`, `get_operator_dashboard`) with an `analytics` JSONB
-- payload backed by `machine_day_rollups`, `machine_hour_logs`, `machines`,
-- `clients`, `users`, `audit_logs`, and `profile_change_requests`.
--
-- Backward-compatible: preserves every existing top-level field & signature.
-- Security: private `_dash_*` helpers have EXECUTE revoked from PUBLIC, anon,
-- and authenticated; only SECURITY DEFINER dashboard RPCs invoke them after
-- verifying caller identity, canonical role, and IDOR scope.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Private Helper: 14-Day Global Daily Trend (IST, zero-filled)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._dash_daily_trend(p_days int DEFAULT 14)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  WITH bounds AS (
    SELECT
      ((NOW() AT TIME ZONE 'Asia/Kolkata')::date - GREATEST(p_days - 1, 0)) AS start_date,
      (NOW() AT TIME ZONE 'Asia/Kolkata')::date AS end_date
  ),
  days AS (
    SELECT generate_series(b.start_date, b.end_date, interval '1 day')::date AS d
    FROM bounds b
  ),
  agg AS (
    SELECT
      r.log_date,
      COALESCE(SUM(r.active_log_count), 0)::int AS logs,
      ROUND(COALESCE(SUM(r.running_hours), 0), 1) AS running_hours,
      ROUND(COALESCE(SUM(r.ot_hours), 0), 1) AS overtime_hours,
      COALESCE(SUM(r.breakdown_count), 0)::int AS breakdowns,
      COUNT(DISTINCT r.operator_id) FILTER (WHERE r.active_log_count > 0 AND r.operator_id IS NOT NULL)::int AS active_operators
    FROM public.machine_day_rollups r, bounds b
    WHERE r.log_date BETWEEN b.start_date AND b.end_date
    GROUP BY r.log_date
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'date', to_char(d.d, 'YYYY-MM-DD'),
        'label', to_char(d.d, 'Mon DD'),
        'logs', COALESCE(a.logs, 0),
        'runningHours', COALESCE(a.running_hours, 0),
        'overtimeHours', COALESCE(a.overtime_hours, 0),
        'breakdowns', COALESCE(a.breakdowns, 0),
        'activeOperators', COALESCE(a.active_operators, 0)
      )
      ORDER BY d.d ASC
    ),
    '[]'::jsonb
  )
  FROM days d
  LEFT JOIN agg a ON a.log_date = d.d;
$function$;

-- -----------------------------------------------------------------------------
-- 2. Private Helper: Mutually Exclusive Fleet Status Composition
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._dash_fleet_status()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  WITH counts AS (
    SELECT
      CASE
        WHEN m.health_status = 'breakdown' THEN 'breakdown'
        WHEN m.health_status = 'under_maintenance' THEN 'maintenance'
        WHEN m.health_status = 'spare' THEN 'spare'
        WHEN m.status = 'rented' THEN 'rented'
        WHEN m.status = 'inactive' THEN 'inactive'
        ELSE 'available'
      END AS status_key,
      COUNT(*)::int AS cnt
    FROM public.machines m
    GROUP BY 1
  ),
  meta(status_key, label, tone, sort_ord) AS (
    VALUES
      ('rented',      'On Rent',     'success', 1),
      ('available',   'Available',   'info',    2),
      ('spare',       'Spare / Idle','warning', 3),
      ('breakdown',   'Breakdown',   'error',   4),
      ('maintenance', 'Maintenance', 'violet',  5),
      ('inactive',    'Inactive',    'neutral', 6)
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
-- 3. Private Helper: Shift Running-Hours Histogram (Continuous Bins)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._dash_shift_duration_histogram(
  p_days int DEFAULT 30,
  p_operator_id uuid DEFAULT NULL,
  p_supervisor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  WITH bounds AS (
    SELECT
      ((NOW() AT TIME ZONE 'Asia/Kolkata')::date - GREATEST(p_days - 1, 0)) AS start_date,
      (NOW() AT TIME ZONE 'Asia/Kolkata')::date AS end_date
  ),
  sup_ops AS (
    SELECT u.id
    FROM public.users u
    WHERE p_supervisor_id IS NOT NULL
      AND u.role = 'operator'
      AND (
        u.supervisor_id = p_supervisor_id
        OR EXISTS (
          SELECT 1 FROM public.user_supervisors us
          WHERE us.user_id = u.id AND us.supervisor_id = p_supervisor_id
        )
        OR EXISTS (
          SELECT 1 FROM public.client_supervisors cs
          JOIN public.machines m ON m.client_id = cs.client_id
          JOIN public.operator_machine_assignments oma ON oma.machine_id = m.id
          WHERE cs.supervisor_id = p_supervisor_id
            AND oma.operator_id = u.id
            AND oma.is_active = true
        )
      )
  ),
  scoped_logs AS (
    SELECT COALESCE(mhl.running_hours, 0) AS rh
    FROM public.machine_hour_logs mhl, bounds b
    WHERE mhl.log_date BETWEEN b.start_date AND b.end_date
      AND COALESCE(mhl.is_active_slot, true) = true
      AND (p_operator_id IS NULL OR mhl.operator_id = p_operator_id)
      AND (
        p_supervisor_id IS NULL
        OR mhl.operator_id IN (SELECT id FROM sup_ops)
      )
  ),
  binned AS (
    SELECT
      CASE
        WHEN rh <= 0 THEN 1
        WHEN rh <= 4 THEN 2
        WHEN rh <= 8 THEN 3
        WHEN rh <= 12 THEN 4
        ELSE 5
      END AS bin_id,
      COUNT(*)::int AS cnt
    FROM scoped_logs
    GROUP BY 1
  ),
  total AS (
    SELECT GREATEST(COALESCE(SUM(cnt), 0), 1)::numeric AS n FROM binned
  ),
  bins(bin_id, bucket, tone) AS (
    VALUES
      (1, '0h',    'neutral'),
      (2, '0–4h',  'info'),
      (3, '4–8h',  'primary'),
      (4, '8–12h', 'success'),
      (5, '12h+',  'warning')
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'bucket', b.bucket,
        'count', COALESCE(bn.cnt, 0),
        'percentage', ROUND((COALESCE(bn.cnt, 0)::numeric * 100.0) / t.n, 1),
        'tone', b.tone
      )
      ORDER BY b.bin_id
    ),
    '[]'::jsonb
  )
  FROM bins b
  CROSS JOIN total t
  LEFT JOIN binned bn ON bn.bin_id = b.bin_id;
$function$;

-- -----------------------------------------------------------------------------
-- 4. Private Helper: Fleet Hour-Meter Age Histogram
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._dash_meter_age_histogram()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  WITH binned AS (
    SELECT
      CASE
        WHEN COALESCE(m.hour_meter, 0) < 1000 THEN 1
        WHEN m.hour_meter < 3000 THEN 2
        WHEN m.hour_meter < 6000 THEN 3
        WHEN m.hour_meter < 10000 THEN 4
        ELSE 5
      END AS bin_id,
      COUNT(*)::int AS cnt
    FROM public.machines m
    GROUP BY 1
  ),
  total AS (
    SELECT GREATEST(COALESCE(SUM(cnt), 0), 1)::numeric AS n FROM binned
  ),
  bins(bin_id, bucket, tone) AS (
    VALUES
      (1, '<1k',    'success'),
      (2, '1k–3k',  'info'),
      (3, '3k–6k',  'primary'),
      (4, '6k–10k', 'warning'),
      (5, '10k+',   'error')
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'bucket', b.bucket,
        'count', COALESCE(bn.cnt, 0),
        'percentage', ROUND((COALESCE(bn.cnt, 0)::numeric * 100.0) / t.n, 1),
        'tone', b.tone
      )
      ORDER BY b.bin_id
    ),
    '[]'::jsonb
  )
  FROM bins b
  CROSS JOIN total t
  LEFT JOIN binned bn ON bn.bin_id = b.bin_id;
$function$;

-- -----------------------------------------------------------------------------
-- 5. Private Helper: Top Active Clients by 30-Day Running Hours
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._dash_top_clients(p_days int DEFAULT 30, p_limit int DEFAULT 6)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  WITH bounds AS (
    SELECT
      ((NOW() AT TIME ZONE 'Asia/Kolkata')::date - GREATEST(p_days - 1, 0)) AS start_date,
      (NOW() AT TIME ZONE 'Asia/Kolkata')::date AS end_date
  ),
  client_hours AS (
    SELECT
      r.client_id,
      ROUND(COALESCE(SUM(r.running_hours), 0), 1) AS hours
    FROM public.machine_day_rollups r, bounds b
    WHERE r.client_id IS NOT NULL
      AND r.log_date BETWEEN b.start_date AND b.end_date
    GROUP BY r.client_id
  ),
  client_machines AS (
    SELECT m.client_id, COUNT(*)::int AS machine_count
    FROM public.machines m
    WHERE m.client_id IS NOT NULL
    GROUP BY m.client_id
  ),
  ranked AS (
    SELECT
      c.id::text AS key,
      c.company_name AS label,
      COALESCE(ch.hours, 0) AS value,
      COALESCE(cm.machine_count, 0) AS secondary_value
    FROM public.clients c
    LEFT JOIN client_hours ch ON ch.client_id = c.id
    LEFT JOIN client_machines cm ON cm.client_id = c.id
    WHERE c.deleted_at IS NULL
      AND c.status = 'active'
    ORDER BY COALESCE(ch.hours, 0) DESC, COALESCE(cm.machine_count, 0) DESC, c.company_name ASC
    LIMIT GREATEST(p_limit, 1)
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'key', r.key,
        'label', r.label,
        'value', r.value,
        'secondaryValue', r.secondary_value,
        'tone', CASE WHEN r.value > 0 THEN 'primary' ELSE 'neutral' END
      )
    ),
    '[]'::jsonb
  )
  FROM ranked r;
$function$;

-- -----------------------------------------------------------------------------
-- 6. Private Helper: Active Workforce Role Distribution
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._dash_role_distribution()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  WITH counts AS (
    SELECT u.role::text AS role_key, COUNT(*)::int AS cnt
    FROM public.users u
    WHERE u.status = 'active'
    GROUP BY u.role::text
  ),
  meta(role_key, label, tone, sort_ord) AS (
    VALUES
      ('operator',    'Operators',   'primary', 1),
      ('supervisor',  'Supervisors', 'info',    2),
      ('manager',     'Managers',    'success', 3),
      ('hr',          'HR',          'violet',  4),
      ('admin',       'Admins',      'warning', 5),
      ('super_admin', 'Super Admin', 'neutral', 6)
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'key', COALESCE(m.role_key, c.role_key),
        'label', COALESCE(m.label, initcap(replace(c.role_key, '_', ' '))),
        'value', c.cnt,
        'tone', COALESCE(m.tone, 'neutral')
      )
      ORDER BY COALESCE(m.sort_ord, 99), c.cnt DESC
    ),
    '[]'::jsonb
  )
  FROM counts c
  LEFT JOIN meta m ON m.role_key = c.role_key;
$function$;

-- -----------------------------------------------------------------------------
-- 7. Private Helper: 14-Day Audit Log Trend & Top Categories
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._dash_audit_trend(p_days int DEFAULT 14)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  WITH bounds AS (
    SELECT
      ((NOW() AT TIME ZONE 'Asia/Kolkata')::date - GREATEST(p_days - 1, 0)) AS start_date,
      (NOW() AT TIME ZONE 'Asia/Kolkata')::date AS end_date
  ),
  days AS (
    SELECT generate_series(b.start_date, b.end_date, interval '1 day')::date AS d
    FROM bounds b
  ),
  agg AS (
    SELECT
      (al.created_at AT TIME ZONE 'Asia/Kolkata')::date AS d,
      COUNT(*)::int AS events
    FROM public.audit_logs al, bounds b
    WHERE al.created_at >= (b.start_date::timestamp AT TIME ZONE 'Asia/Kolkata')
    GROUP BY 1
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'date', to_char(d.d, 'YYYY-MM-DD'),
        'label', to_char(d.d, 'Mon DD'),
        'events', COALESCE(a.events, 0)
      )
      ORDER BY d.d ASC
    ),
    '[]'::jsonb
  )
  FROM days d
  LEFT JOIN agg a ON a.d = d.d;
$function$;

CREATE OR REPLACE FUNCTION public._dash_audit_categories(p_days int DEFAULT 14)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  WITH bounds AS (
    SELECT ((NOW() AT TIME ZONE 'Asia/Kolkata')::date - GREATEST(p_days - 1, 0)) AS start_date
  ),
  cats AS (
    SELECT
      COALESCE(NULLIF(trim(al.category), ''), 'general') AS cat_key,
      COUNT(*)::int AS cnt
    FROM public.audit_logs al, bounds b
    WHERE al.created_at >= (b.start_date::timestamp AT TIME ZONE 'Asia/Kolkata')
    GROUP BY 1
    ORDER BY cnt DESC
    LIMIT 5
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'key', c.cat_key,
        'label', initcap(replace(c.cat_key, '_', ' ')),
        'value', c.cnt,
        'tone', CASE
          WHEN c.cat_key IN ('auth', 'security') THEN 'warning'
          WHEN c.cat_key IN ('machine', 'operations') THEN 'primary'
          WHEN c.cat_key = 'system' THEN 'violet'
          ELSE 'info'
        END
      )
      ORDER BY c.cnt DESC
    ),
    '[]'::jsonb
  )
  FROM cats c;
$function$;

-- -----------------------------------------------------------------------------
-- 8. Private Helper: HR Profile Change Request Status Breakdown
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._dash_profile_requests_breakdown()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  WITH counts AS (
    SELECT COALESCE(p.status, 'pending') AS status_key, COUNT(*)::int AS cnt
    FROM public.profile_change_requests p
    GROUP BY 1
  ),
  meta(status_key, label, tone, sort_ord) AS (
    VALUES
      ('pending',  'Pending',  'warning', 1),
      ('approved', 'Approved', 'success', 2),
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
    ),
    '[]'::jsonb
  )
  FROM meta m
  LEFT JOIN counts c ON c.status_key = m.status_key;
$function$;

-- Lock down private helpers so they are never callable directly over REST/RPC
REVOKE ALL ON FUNCTION public._dash_daily_trend(int) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._dash_fleet_status() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._dash_shift_duration_histogram(int, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._dash_meter_age_histogram() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._dash_top_clients(int, int) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._dash_role_distribution() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._dash_audit_trend(int) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._dash_audit_categories(int) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._dash_profile_requests_breakdown() FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 9. Update `get_super_admin_dashboard()`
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

  IF v_m.today_logs = 0 THEN
    v_alerts := v_alerts || jsonb_build_object(
      'id', 'no-logs-today',
      'severity', 'info',
      'title', 'No logs recorded yet today',
      'description', 'Operators have not submitted any machine running logs for today.',
      'actionUrl', '/operations?tab=logs'
    );
  END IF;

  v_analytics := jsonb_build_object(
    'dailyTrend', public._dash_daily_trend(14),
    'fleetStatus', public._dash_fleet_status(),
    'shiftDurationHistogram', public._dash_shift_duration_histogram(30, NULL, NULL),
    'topClients', public._dash_top_clients(30, 6),
    'roleDistribution', public._dash_role_distribution(),
    'auditTrend', public._dash_audit_trend(14),
    'auditCategories', public._dash_audit_categories(14)
  );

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

-- -----------------------------------------------------------------------------
-- 10. Update `get_admin_dashboard()`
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

  v_analytics := jsonb_build_object(
    'dailyTrend', public._dash_daily_trend(14),
    'fleetStatus', public._dash_fleet_status(),
    'shiftDurationHistogram', public._dash_shift_duration_histogram(30, NULL, NULL),
    'topClients', public._dash_top_clients(30, 6),
    'roleDistribution', public._dash_role_distribution()
  );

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

-- -----------------------------------------------------------------------------
-- 11. Update `get_manager_dashboard()`
-- -----------------------------------------------------------------------------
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

  v_analytics := jsonb_build_object(
    'dailyTrend', public._dash_daily_trend(14),
    'fleetStatus', public._dash_fleet_status(),
    'meterAgeHistogram', public._dash_meter_age_histogram(),
    'shiftDurationHistogram', public._dash_shift_duration_histogram(30, NULL, NULL),
    'topClients', public._dash_top_clients(30, 6)
  );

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

-- -----------------------------------------------------------------------------
-- 12. Update `get_supervisor_dashboard(p_supervisor_id uuid)`
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_supervisor_dashboard(p_supervisor_id uuid DEFAULT NULL::uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_uid uuid;
  v_role text;
  v_sid uuid;
  v_assigned_machines int;
  v_assigned_ops int;
  v_submitted int;
  v_pending int;
  v_breakdowns int;
  v_overtime int;
  v_alerts jsonb := '[]'::jsonb;
  v_today date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_daily_trend jsonb;
  v_top_machines jsonb;
  v_analytics jsonb;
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

  WITH scoped AS MATERIALIZED (
    SELECT u.id
    FROM public.users u
    WHERE u.role = 'operator' AND u.status = 'active'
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
      )
  ),
  today_logs AS MATERIALIZED (
    SELECT mhl.operator_id, mhl.is_breakdown, mhl.overtime_hours
    FROM public.machine_hour_logs mhl
    JOIN scoped s ON s.id = mhl.operator_id
    WHERE mhl.log_date = v_today
  )
  SELECT
    (SELECT (count(*))::int FROM scoped),
    (SELECT (count(DISTINCT operator_id))::int FROM today_logs),
    (SELECT (count(*))::int FROM today_logs WHERE is_breakdown),
    (SELECT (count(*))::int FROM today_logs WHERE overtime_hours > 0),
    (SELECT (count(*))::int FROM public.machines m
      WHERE m.current_supervisor_id = v_sid
         OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[v_sid])
         OR (
           m.client_id IS NOT NULL
           AND EXISTS (
             SELECT 1 FROM public.client_supervisors cs
             WHERE cs.client_id = m.client_id AND cs.supervisor_id = v_sid
           )
         ))
  INTO v_assigned_ops, v_submitted, v_breakdowns, v_overtime, v_assigned_machines;

  v_pending := GREATEST(v_assigned_ops - v_submitted, 0);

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

  -- Scoped 14-day daily trend (IST)
  WITH scoped_ops AS (
    SELECT u.id
    FROM public.users u
    WHERE u.role = 'operator' AND u.status = 'active'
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
      )
  ),
  days AS (
    SELECT generate_series(v_today - 13, v_today, interval '1 day')::date AS d
  ),
  agg AS (
    SELECT
      r.log_date,
      COALESCE(SUM(r.active_log_count), 0)::int AS logs,
      ROUND(COALESCE(SUM(r.running_hours), 0), 1) AS running_hours,
      ROUND(COALESCE(SUM(r.ot_hours), 0), 1) AS overtime_hours,
      COALESCE(SUM(r.breakdown_count), 0)::int AS breakdowns
    FROM public.machine_day_rollups r
    JOIN scoped_ops so ON so.id = r.operator_id
    WHERE r.log_date BETWEEN v_today - 13 AND v_today
    GROUP BY r.log_date
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'date', to_char(d.d, 'YYYY-MM-DD'),
        'label', to_char(d.d, 'Mon DD'),
        'logs', COALESCE(a.logs, 0),
        'runningHours', COALESCE(a.running_hours, 0),
        'overtimeHours', COALESCE(a.overtime_hours, 0),
        'breakdowns', COALESCE(a.breakdowns, 0)
      )
      ORDER BY d.d ASC
    ),
    '[]'::jsonb
  ) INTO v_daily_trend
  FROM days d
  LEFT JOIN agg a ON a.log_date = d.d;

  -- Scoped Top Machines by 14d Running Hours
  WITH scoped_machines AS (
    SELECT m.id, m.machine_id, m.model
    FROM public.machines m
    WHERE m.current_supervisor_id = v_sid
       OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[v_sid])
       OR (
         m.client_id IS NOT NULL
         AND EXISTS (
           SELECT 1 FROM public.client_supervisors cs
           WHERE cs.client_id = m.client_id AND cs.supervisor_id = v_sid
         )
       )
  ),
  m_hours AS (
    SELECT
      sm.id::text AS key,
      sm.machine_id AS label,
      ROUND(COALESCE(SUM(r.running_hours), 0), 1) AS value,
      COALESCE(SUM(r.active_log_count), 0)::int AS secondary_value
    FROM scoped_machines sm
    LEFT JOIN public.machine_day_rollups r
      ON r.machine_id = sm.id AND r.log_date BETWEEN v_today - 13 AND v_today
    GROUP BY sm.id, sm.machine_id
    ORDER BY value DESC, sm.machine_id ASC
    LIMIT 6
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'key', mh.key,
        'label', mh.label,
        'value', mh.value,
        'secondaryValue', mh.secondary_value,
        'tone', CASE WHEN mh.value > 0 THEN 'primary' ELSE 'neutral' END
      )
    ),
    '[]'::jsonb
  ) INTO v_top_machines
  FROM m_hours mh;

  v_analytics := jsonb_build_object(
    'dailyTrend', v_daily_trend,
    'shiftCompliance', jsonb_build_array(
      jsonb_build_object('key', 'submitted', 'label', 'Submitted', 'value', v_submitted, 'tone', 'success'),
      jsonb_build_object('key', 'pending',   'label', 'Pending',   'value', v_pending,   'tone', 'warning')
    ),
    'shiftDurationHistogram', public._dash_shift_duration_histogram(30, NULL, v_sid),
    'topMachines', v_top_machines
  );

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
    'analytics', v_analytics
  );
END;
$function$;

-- -----------------------------------------------------------------------------
-- 13. Update `get_hr_dashboard()`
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

  IF v_m.pending_profile_changes > 0 THEN
    v_alerts := v_alerts || jsonb_build_object(
      'id', 'pending-profile-requests',
      'severity', 'warning',
      'title', format('%s pending profile change request(s)', v_m.pending_profile_changes),
      'description', 'Staff requested updates to personal information or documents.',
      'actionUrl', '/users'
    );
  END IF;

  v_analytics := jsonb_build_object(
    'dailyAttendanceTrend', public._dash_daily_trend(14),
    'roleDistribution', public._dash_role_distribution(),
    'profileRequestsBreakdown', public._dash_profile_requests_breakdown(),
    'shiftDurationHistogram', public._dash_shift_duration_histogram(30, NULL, NULL)
  );

  RETURN jsonb_build_object(
    'totalEmployees', v_m.total_users,
    'activeOperators', v_m.active_operators,
    'pendingProfileChanges', v_m.pending_profile_changes,
    'todayLogsCount', v_m.today_logs,
    'openRoles', v_m.open_roles,
    'newApplications', v_m.new_applications,
    'alerts', v_alerts,
    'analytics', v_analytics
  );
END;
$function$;

-- -----------------------------------------------------------------------------
-- 14. Update `get_operator_dashboard(p_operator_id uuid, p_include_alerts boolean)`
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_operator_dashboard(
  p_operator_id uuid DEFAULT NULL::uuid,
  p_include_alerts boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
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
  v_op_daily_trend jsonb;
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
        'todayCoverage', jsonb_build_object('submitted', 0, 'pending', 0, 'total', 0, 'runningHours', 0)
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
    SELECT m.id
    INTO v_machine_id
    FROM public.machines m
    WHERE m.current_operator_id = v_oid
       OR v_oid = ANY(m.operator_ids)
    ORDER BY m.updated_at DESC
    LIMIT 1;
  END IF;

  IF v_machine_id IS NULL THEN
    SELECT coa.client_id, coa.shift_start_time, coa.shift_end_time
    INTO v_client_id, v_shift_start, v_shift_end
    FROM public.client_operator_assignments coa
    JOIN public.clients c ON c.id = coa.client_id
    WHERE coa.operator_id = v_oid
      AND coa.is_active = true
      AND COALESCE(c.machine_type, 'fixed') = 'variable'
    ORDER BY coa.assigned_at DESC
    LIMIT 1;

    IF v_client_id IS NOT NULL THEN
      SELECT m.id INTO v_machine_id
      FROM public.machines m
      WHERE m.client_id = v_client_id
        AND m.status = 'rented'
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
      SELECT mhl.client_id
      INTO v_client_id
      FROM public.machine_hour_logs mhl
      WHERE mhl.machine_id = v_machine_id AND mhl.client_id IS NOT NULL
      ORDER BY mhl.log_date DESC, mhl.created_at DESC
      LIMIT 1;
    END IF;

    IF v_client_id IS NOT NULL THEN
      SELECT c.company_name,
             COALESCE(c.shift_type, 'fixed'),
             COALESCE(c.machine_type, 'fixed'),
             COALESCE(
               NULLIF(TRIM(CONCAT_WS(', ',
                 NULLIF(c.street, ''),
                 NULLIF(c.city, ''),
                 NULLIF(c.district, ''),
                 NULLIF(c.state, '')
               )), ''),
               c.city,
               'Site Location'
             )
      INTO v_client_name, v_client_shift_type, v_client_machine_type, v_client_site
      FROM public.clients c WHERE c.id = v_client_id;
    END IF;

    WITH todays_logs AS MATERIALIZED (
      SELECT mhl.id, mhl.machine_id, mhl.shift_code, mhl.shift, mhl.created_at,
             mhl.running_hours, mhl.end_meter
      FROM public.machine_hour_logs mhl
      WHERE mhl.operator_id = v_oid
        AND mhl.log_date = v_today
    )
    SELECT
      COALESCE(jsonb_agg(
        jsonb_build_object(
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
        ) ORDER BY shift_roster.raw_start ASC
      ), '[]'::jsonb),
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
      LEFT JOIN public.client_shift_codes sc
        ON sc.client_id = v_client_id AND sc.code = oma.shift_code AND sc.is_active = true
      LEFT JOIN LATERAL (
        SELECT t.id, t.running_hours, t.end_meter
        FROM todays_logs t
        WHERE t.machine_id = v_machine_id
          AND (
            v_client_shift_type = 'variable'
            OR t.shift_code = oma.shift_code
            OR t.shift ILIKE '%' || oma.shift_code || '%'
          )
        ORDER BY t.created_at DESC
        LIMIT 1
      ) today_log ON true
      WHERE oma.operator_id = v_oid
        AND oma.machine_id = v_machine_id
        AND oma.is_active = true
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
          'id', 'entry-submitted',
          'severity', 'success',
          'title', 'All Shifts Submitted Today',
          'description', format('All %s assigned shifts (%sh total running) recorded for today.', v_assigned_count, v_total_running_today),
          'actionUrl', '/operations?tab=history'
        );
      ELSIF v_submitted_count > 0 THEN
        v_alerts := v_alerts || jsonb_build_object(
          'id', 'entry-partial',
          'severity', 'warning',
          'title', format('%s of %s Shifts Logged', v_submitted_count, v_assigned_count),
          'description', format('Recorded %sh so far. Remember to submit remaining assigned shift(s).', v_total_running_today),
          'actionUrl', '/operations'
        );
      ELSE
        v_alerts := v_alerts || jsonb_build_object(
          'id', 'entry-pending',
          'severity', 'warning',
          'title', 'Shift Logs Pending',
          'description', format('You have %s assigned shifts pending submission today.', v_assigned_count),
          'actionUrl', '/operations'
        );
      END IF;
    ELSE
      IF v_has_log_today THEN
        v_alerts := v_alerts || jsonb_build_object(
          'id', 'entry-submitted',
          'severity', 'success',
          'title', 'Today''s Log Submitted',
          'description', 'Daily shift running hours are recorded. Click to view your log.',
          'actionUrl', '/operations?tab=history'
        );
      ELSE
        v_alerts := v_alerts || jsonb_build_object(
          'id', 'entry-pending',
          'severity', 'warning',
          'title', 'Today''s Log Pending',
          'description', 'Daily running hours have not been submitted for today.',
          'actionUrl', '/operations'
        );
      END IF;
    END IF;
  END IF;

  -- Operator personal 14-day trend (IST)
  WITH days AS (
    SELECT generate_series(v_today - 13, v_today, interval '1 day')::date AS d
  ),
  agg AS (
    SELECT
      r.log_date,
      COALESCE(SUM(r.active_log_count), 0)::int AS logs,
      ROUND(COALESCE(SUM(r.running_hours), 0), 1) AS running_hours,
      ROUND(COALESCE(SUM(r.ot_hours), 0), 1) AS overtime_hours,
      COALESCE(SUM(r.breakdown_count), 0)::int AS breakdowns
    FROM public.machine_day_rollups r
    WHERE r.operator_id = v_oid
      AND r.log_date BETWEEN v_today - 13 AND v_today
    GROUP BY r.log_date
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'date', to_char(d.d, 'YYYY-MM-DD'),
        'label', to_char(d.d, 'Mon DD'),
        'logs', COALESCE(a.logs, 0),
        'runningHours', COALESCE(a.running_hours, 0),
        'overtimeHours', COALESCE(a.overtime_hours, 0),
        'breakdowns', COALESCE(a.breakdowns, 0)
      )
      ORDER BY d.d ASC
    ),
    '[]'::jsonb
  ) INTO v_op_daily_trend
  FROM days d
  LEFT JOIN agg a ON a.log_date = d.d;

  v_analytics := jsonb_build_object(
    'dailyTrend', v_op_daily_trend,
    'shiftDurationHistogram', public._dash_shift_duration_histogram(30, v_oid, NULL),
    'todayCoverage', jsonb_build_object(
      'submitted', v_submitted_count,
      'pending', GREATEST(v_assigned_count - v_submitted_count, 0),
      'total', v_assigned_count,
      'runningHours', ROUND(COALESCE(v_total_running_today, 0), 1)
    )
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

COMMIT;
