-- Migration 299: Single-Pass Dashboard RPCs (Super Admin, Admin, Manager)
-- 4. Single-Pass get_super_admin_dashboard()
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_super_admin_dashboard()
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
  v_w_date date := v_today - 6;
  v_m_date date := v_today - 29;
  v_y_date date := v_today - 364;
  v_y_month_start date := (date_trunc('month', v_today)::date - interval '11 months')::date;
  v_min_date date := LEAST(v_y_month_start, v_y_date);
  v_min_ts timestamptz := (LEAST(v_y_month_start, v_y_date)::timestamp AT TIME ZONE 'Asia/Kolkata');
  v_w_ts timestamptz := ((v_today - 6)::timestamp AT TIME ZONE 'Asia/Kolkata');
  v_m_ts timestamptz := ((v_today - 29)::timestamp AT TIME ZONE 'Asia/Kolkata');
  v_y_ts timestamptz := ((v_today - 364)::timestamp AT TIME ZONE 'Asia/Kolkata');
  v_critical_today int := 0;
  v_pending_approvals_live int := 0;
  v_inactive_users int := 0;
  v_by_tf jsonb := '{}'::jsonb;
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

  WITH
  tf_spec(tf, start_date, start_ts) AS (
    VALUES
      ('1d',    v_today,  v_today_ts),
      ('week',  v_w_date, v_w_ts),
      ('month', v_m_date, v_m_ts),
      ('year',  v_y_date, v_y_ts)
  ),
  usr_all AS MATERIALIZED (
    SELECT u.id, u.role::text AS role_key, u.status
    FROM public.users u
  ),
  mac_all AS MATERIALIZED (
    SELECT m.id, m.status, m.health_status, m.client_id
    FROM public.machines m
  ),
  cli_all AS MATERIALIZED (
    SELECT c.id, c.company_name
    FROM public.clients c
    WHERE c.deleted_at IS NULL AND c.status = 'active'
  ),
  mdr_y AS MATERIALIZED (
    SELECT
      r.log_date,
      date_trunc('month', r.log_date)::date AS log_month,
      r.machine_id,
      r.operator_id,
      r.client_id,
      COALESCE(r.active_log_count, 0)::int AS active_log_count,
      COALESCE(r.running_hours, 0)::numeric AS running_hours,
      COALESCE(r.ot_hours, 0)::numeric AS ot_hours,
      COALESCE(r.breakdown_count, 0)::int AS breakdown_count
    FROM public.machine_day_rollups r
    WHERE r.log_date BETWEEN v_min_date AND v_today
  ),
  mhl_y AS MATERIALIZED (
    SELECT
      mhl.log_date,
      COALESCE(mhl.running_hours, 0) AS rh,
      COALESCE(mhl.overtime_hours, 0) AS ot,
      CASE
        WHEN mhl.log_date = v_today THEN
          LEAST(GREATEST(FLOOR(EXTRACT(HOUR FROM COALESCE(mhl.start_time, (mhl.created_at AT TIME ZONE 'Asia/Kolkata')::time)) / 3)::int, 0), 7)
        ELSE NULL
      END AS slot_idx,
      mhl.is_breakdown,
      mhl.operator_id
    FROM public.machine_hour_logs mhl
    WHERE mhl.log_date BETWEEN v_y_date AND v_today
      AND COALESCE(mhl.is_active_slot, true) = true
  ),
  aud_y AS MATERIALIZED (
    SELECT
      x.created_at,
      x.created_ist,
      x.created_ist::date AS log_date,
      date_trunc('month', x.created_ist)::date AS log_month,
      x.sev_key,
      x.cat_key,
      x.user_id
    FROM (
      SELECT
        al.created_at,
        (al.created_at AT TIME ZONE 'Asia/Kolkata') AS created_ist,
        CASE
          WHEN lower(COALESCE(al.severity, 'info')) = 'critical' THEN 'critical'
          WHEN lower(COALESCE(al.severity, 'info')) = 'warning' THEN 'warning'
          ELSE 'info'
        END AS sev_key,
        COALESCE(NULLIF(trim(al.category), ''), 'general') AS cat_key,
        al.user_id
      FROM public.audit_logs al
      WHERE al.created_at >= v_min_ts
    ) x
  ),
  app_y AS MATERIALIZED (
    SELECT
      CASE
        WHEN ar.status::text = 'pending' THEN 'pending'
        WHEN ar.status::text = 'approved' THEN 'approved'
        WHEN ar.status::text = 'rejected' THEN 'rejected'
        ELSE 'closed'
      END AS status_key,
      ar.status::text AS raw_status,
      COALESCE(ar.decided_at, ar.updated_at, ar.created_at) AS event_ts
    FROM public.approval_requests ar
    WHERE ar.status::text = 'pending'
       OR COALESCE(ar.decided_at, ar.updated_at, ar.created_at) >= v_y_ts
  ),
  -- Header counters from materialized slices
  hdr_stats AS (
    SELECT
      (SELECT COUNT(*)::int FROM app_y WHERE raw_status = 'pending') AS pending_approvals_live,
      (SELECT COUNT(*)::int FROM aud_y WHERE created_at >= v_today_ts AND sev_key = 'critical') AS critical_today,
      (SELECT COUNT(*) FILTER (WHERE status <> 'active')::int FROM usr_all) AS inactive_users
  ),
  -- DailyTrend across 4 timeframes
  slots(slot_idx, label) AS (
    VALUES
      (0, '12a'), (1, '3a'), (2, '6a'), (3, '9a'),
      (4, '12p'), (5, '3p'), (6, '6p'), (7, '9p')
  ),
  mdr_day_agg AS (
    SELECT
      r.log_date,
      COALESCE(SUM(r.active_log_count), 0)::int AS logs,
      ROUND(COALESCE(SUM(r.running_hours), 0), 1) AS rh,
      ROUND(COALESCE(SUM(r.ot_hours), 0), 1) AS ot,
      COALESCE(SUM(r.breakdown_count), 0)::int AS bd,
      COUNT(DISTINCT r.operator_id) FILTER (WHERE r.active_log_count > 0 AND r.operator_id IS NOT NULL)::int AS ops
    FROM mdr_y r
    WHERE r.log_date BETWEEN v_m_date AND v_today
    GROUP BY r.log_date
  ),
  mdr_month_agg AS (
    SELECT
      r.log_month,
      COALESCE(SUM(r.active_log_count), 0)::int AS logs,
      ROUND(COALESCE(SUM(r.running_hours), 0), 1) AS rh,
      ROUND(COALESCE(SUM(r.ot_hours), 0), 1) AS ot,
      COALESCE(SUM(r.breakdown_count), 0)::int AS bd,
      COUNT(DISTINCT r.operator_id) FILTER (WHERE r.active_log_count > 0 AND r.operator_id IS NOT NULL)::int AS ops
    FROM mdr_y r
    WHERE r.log_date BETWEEN v_y_month_start AND v_today
    GROUP BY r.log_month
  ),
  aud_1d AS (
    SELECT
      LEAST(GREATEST(FLOOR(EXTRACT(HOUR FROM a.created_ist) / 3)::int, 0), 7) AS slot_idx,
      COUNT(*)::int AS events
    FROM aud_y a
    WHERE a.log_date = v_today
    GROUP BY 1
  ),
  aud_day_agg AS (
    SELECT a.log_date, COUNT(*)::int AS events
    FROM aud_y a
    WHERE a.log_date BETWEEN v_m_date AND v_today
    GROUP BY a.log_date
  ),
  aud_month_agg AS (
    SELECT a.log_month, COUNT(*)::int AS events
    FROM aud_y a
    WHERE a.created_at >= (v_y_month_start::timestamp AT TIME ZONE 'Asia/Kolkata')
    GROUP BY a.log_month
  ),
  mhl_1d_agg AS (
    SELECT x.slot_idx,
      COUNT(x.slot_idx)::int AS logs,
      ROUND(COALESCE(SUM(x.rh), 0), 1) AS rh,
      ROUND(COALESCE(SUM(x.ot), 0), 1) AS ot,
      COUNT(*) FILTER (WHERE x.is_breakdown)::int AS bd,
      COUNT(DISTINCT x.operator_id) FILTER (WHERE x.operator_id IS NOT NULL)::int AS ops
    FROM mhl_y x
    WHERE x.log_date = v_today
    GROUP BY x.slot_idx
  ),
  trend_json_by_tf AS (
    SELECT '1d'::text AS tf,
      (SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'date', to_char(v_today, 'YYYY-MM-DD') || 'T' || lpad((s.slot_idx * 3)::text, 2, '0'),
        'label', s.label,
        'logs', COALESCE(a.logs, 0),
        'runningHours', COALESCE(a.rh, 0),
        'overtimeHours', COALESCE(a.ot, 0),
        'breakdowns', COALESCE(a.bd, 0),
        'activeOperators', COALESCE(a.ops, 0)
      ) ORDER BY s.slot_idx ASC), '[]'::jsonb)
      FROM slots s
      LEFT JOIN mhl_1d_agg a ON a.slot_idx = s.slot_idx) AS daily_trend,
      (SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'date', to_char(v_today, 'YYYY-MM-DD') || 'T' || lpad((s.slot_idx * 3)::text, 2, '0'),
        'label', s.label,
        'events', COALESCE(a.events, 0)
      ) ORDER BY s.slot_idx ASC), '[]'::jsonb) FROM slots s LEFT JOIN aud_1d a ON a.slot_idx = s.slot_idx) AS audit_trend
    UNION ALL
    SELECT 'week'::text,
      (SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'date', to_char(d.d, 'YYYY-MM-DD'), 'label', to_char(d.d, 'Mon DD'),
        'logs', COALESCE(a.logs, 0), 'runningHours', COALESCE(a.rh, 0),
        'overtimeHours', COALESCE(a.ot, 0), 'breakdowns', COALESCE(a.bd, 0),
        'activeOperators', COALESCE(a.ops, 0)
      ) ORDER BY d.d ASC), '[]'::jsonb)
      FROM generate_series(v_w_date, v_today, interval '1 day') AS d(d)
      LEFT JOIN mdr_day_agg a ON a.log_date = d.d::date),
      (SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'date', to_char(d.d, 'YYYY-MM-DD'), 'label', to_char(d.d, 'Mon DD'),
        'events', COALESCE(a.events, 0)
      ) ORDER BY d.d ASC), '[]'::jsonb)
      FROM generate_series(v_w_date, v_today, interval '1 day') AS d(d)
      LEFT JOIN aud_day_agg a ON a.log_date = d.d::date)
    UNION ALL
    SELECT 'month'::text,
      (SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'date', to_char(d.d, 'YYYY-MM-DD'), 'label', to_char(d.d, 'Mon DD'),
        'logs', COALESCE(a.logs, 0), 'runningHours', COALESCE(a.rh, 0),
        'overtimeHours', COALESCE(a.ot, 0), 'breakdowns', COALESCE(a.bd, 0),
        'activeOperators', COALESCE(a.ops, 0)
      ) ORDER BY d.d ASC), '[]'::jsonb)
      FROM generate_series(v_m_date, v_today, interval '1 day') AS d(d)
      LEFT JOIN mdr_day_agg a ON a.log_date = d.d::date),
      (SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'date', to_char(d.d, 'YYYY-MM-DD'), 'label', to_char(d.d, 'Mon DD'),
        'events', COALESCE(a.events, 0)
      ) ORDER BY d.d ASC), '[]'::jsonb)
      FROM generate_series(v_m_date, v_today, interval '1 day') AS d(d)
      LEFT JOIN aud_day_agg a ON a.log_date = d.d::date)
    UNION ALL
    SELECT 'year'::text,
      (SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'date', to_char(m.m, 'YYYY-MM'), 'label', to_char(m.m, 'Mon ''YY'),
        'logs', COALESCE(a.logs, 0), 'runningHours', COALESCE(a.rh, 0),
        'overtimeHours', COALESCE(a.ot, 0), 'breakdowns', COALESCE(a.bd, 0),
        'activeOperators', COALESCE(a.ops, 0)
      ) ORDER BY m.m ASC), '[]'::jsonb)
      FROM generate_series(v_y_month_start, date_trunc('month', v_today)::date, interval '1 month') AS m(m)
      LEFT JOIN mdr_month_agg a ON a.log_month = m.m::date),
      (SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'date', to_char(m.m, 'YYYY-MM'), 'label', to_char(m.m, 'Mon ''YY'),
        'events', COALESCE(a.events, 0)
      ) ORDER BY m.m ASC), '[]'::jsonb)
      FROM generate_series(v_y_month_start, date_trunc('month', v_today)::date, interval '1 month') AS m(m)
      LEFT JOIN aud_month_agg a ON a.log_month = m.m::date)
  ),
  -- Per-timeframe rollup summary
  mdr_tf_summary AS (
    SELECT
      t.tf,
      COALESCE(SUM(r.active_log_count), 0)::int AS logs,
      ROUND(COALESCE(SUM(r.running_hours), 0), 1) AS rh,
      ROUND(COALESCE(SUM(r.ot_hours), 0), 1) AS ot,
      COALESCE(SUM(r.breakdown_count), 0)::int AS bd
    FROM tf_spec t
    LEFT JOIN mdr_y r ON r.log_date BETWEEN t.start_date AND v_today
    GROUP BY t.tf
  ),
  -- FleetStatus per timeframe
  fleet_meta(status_key, label, tone, sort_ord) AS (
    VALUES
      ('rented',      'On Rent',      'success', 1),
      ('available',   'Available',    'info',    2),
      ('spare',       'Spare / Idle', 'warning', 3),
      ('breakdown',   'Breakdown',    'error',   4),
      ('maintenance', 'Maintenance',  'violet',  5),
      ('inactive',    'Inactive',     'neutral', 6)
  ),
  mac_tf_bd AS (
    SELECT t.tf, r.machine_id, COALESCE(SUM(r.breakdown_count), 0)::int AS bd_count
    FROM tf_spec t
    JOIN mdr_y r ON r.log_date BETWEEN t.start_date AND v_today AND r.active_log_count > 0
    WHERE t.tf <> 'year'
    GROUP BY t.tf, r.machine_id
  ),
  fleet_json_by_tf AS (
    SELECT
      x.tf,
      COALESCE(jsonb_agg(jsonb_build_object(
        'key', x.status_key, 'label', x.label, 'value', x.cnt, 'tone', x.tone
      ) ORDER BY x.sort_ord) FILTER (WHERE x.cnt > 0), '[]'::jsonb) AS fleet_status,
      COALESCE(SUM(x.cnt), 0)::int AS fleet_count
    FROM (
      SELECT
        fm.status_key, fm.label, fm.tone, fm.sort_ord, sub.tf,
        COALESCE(c.cnt, 0)::int AS cnt
      FROM tf_spec sub
      CROSS JOIN fleet_meta fm
      LEFT JOIN (
        SELECT
          t.tf,
          CASE
            WHEN m.health_status = 'breakdown' OR (t.tf <> 'year' AND COALESCE(mb.bd_count, 0) > 0) THEN 'breakdown'
            WHEN m.health_status = 'under_maintenance' THEN 'maintenance'
            WHEN m.health_status = 'spare' THEN 'spare'
            WHEN m.status = 'rented' THEN 'rented'
            WHEN m.status = 'inactive' THEN 'inactive'
            ELSE 'available'
          END AS status_key,
          COUNT(*)::int AS cnt
        FROM tf_spec t
        CROSS JOIN mac_all m
        LEFT JOIN mac_tf_bd mb ON mb.tf = t.tf AND mb.machine_id = m.id
        WHERE t.tf = 'year' OR mb.machine_id IS NOT NULL
        GROUP BY t.tf, 2
      ) c ON c.tf = sub.tf AND c.status_key = fm.status_key
    ) x
    GROUP BY x.tf
  ),
  -- Shift Duration Histogram per timeframe
  hist_bins(bin_id, bucket, tone) AS (
    VALUES
      (1, '0h',    'neutral'),
      (2, '0–4h',  'info'),
      (3, '4–8h',  'primary'),
      (4, '8–12h', 'success'),
      (5, '12h+',  'warning')
  ),
  hist_counts AS (
    SELECT
      t.tf,
      CASE
        WHEN m.rh <= 0 THEN 1
        WHEN m.rh <= 4 THEN 2
        WHEN m.rh <= 8 THEN 3
        WHEN m.rh <= 12 THEN 4
        ELSE 5
      END AS bin_id,
      COUNT(*)::int AS cnt
    FROM tf_spec t
    JOIN mhl_y m ON m.log_date BETWEEN t.start_date AND v_today
    GROUP BY t.tf, 2
  ),
  hist_totals AS (
    SELECT t.tf, GREATEST(COALESCE(SUM(hc.cnt), 0), 1)::numeric AS n, COALESCE(SUM(hc.cnt), 0)::int AS total_cnt
    FROM tf_spec t
    LEFT JOIN hist_counts hc ON hc.tf = t.tf
    GROUP BY t.tf
  ),
  hist_json_by_tf AS (
    SELECT
      ht.tf,
      ht.total_cnt AS shift_count,
      COALESCE(jsonb_agg(jsonb_build_object(
        'bucket', hb.bucket,
        'count', COALESCE(hc.cnt, 0),
        'percentage', ROUND((COALESCE(hc.cnt, 0)::numeric * 100.0) / ht.n, 1),
        'tone', hb.tone
      ) ORDER BY hb.bin_id), '[]'::jsonb) AS hist
    FROM hist_totals ht
    CROSS JOIN hist_bins hb
    LEFT JOIN hist_counts hc ON hc.tf = ht.tf AND hc.bin_id = hb.bin_id
    GROUP BY ht.tf, ht.total_cnt
  ),
  -- Top Clients per timeframe
  client_mac AS (
    SELECT client_id, COUNT(*)::int AS machine_count
    FROM mac_all WHERE client_id IS NOT NULL GROUP BY client_id
  ),
  client_hrs_tf AS (
    SELECT t.tf, r.client_id, ROUND(COALESCE(SUM(r.running_hours), 0), 1) AS hours
    FROM tf_spec t
    JOIN mdr_y r ON r.log_date BETWEEN t.start_date AND v_today AND r.client_id IS NOT NULL
    GROUP BY t.tf, r.client_id
  ),
  top_clients_by_tf AS (
    SELECT
      tf,
      COALESCE(jsonb_agg(jsonb_build_object(
        'key', id::text,
        'label', company_name,
        'value', val,
        'secondaryValue', sec,
        'tone', CASE WHEN val > 0 THEN 'primary' ELSE 'neutral' END
      ) ORDER BY rn), '[]'::jsonb) AS top_clients,
      COUNT(*) FILTER (WHERE val > 0)::int AS active_clients
    FROM (
      SELECT
        t.tf,
        c.id,
        c.company_name,
        COALESCE(ch.hours, 0) AS val,
        COALESCE(cm.machine_count, 0) AS sec,
        ROW_NUMBER() OVER (
          PARTITION BY t.tf
          ORDER BY COALESCE(ch.hours, 0) DESC, COALESCE(cm.machine_count, 0) DESC, c.company_name ASC
        ) AS rn
      FROM tf_spec t
      CROSS JOIN cli_all c
      LEFT JOIN client_hrs_tf ch ON ch.tf = t.tf AND ch.client_id = c.id
      LEFT JOIN client_mac cm ON cm.client_id = c.id
    ) ranked
    WHERE rn <= 6
    GROUP BY tf
  ),
  -- Role Distribution per timeframe
  role_meta(role_key, label, tone, sort_ord) AS (
    VALUES
      ('operator',    'Operators',   'primary', 1),
      ('supervisor',  'Supervisors', 'info',    2),
      ('manager',     'Managers',    'success', 3),
      ('hr',          'HR',          'violet',  4),
      ('admin',       'Admins',      'warning', 5),
      ('super_admin', 'Super Admin', 'neutral', 6)
  ),
  active_uids_tf AS (
    SELECT DISTINCT s.tf, s.uid FROM (
      SELECT t.tf, r.operator_id AS uid
      FROM tf_spec t
      JOIN mdr_y r ON t.tf <> 'year' AND r.operator_id IS NOT NULL AND r.active_log_count > 0 AND r.log_date BETWEEN t.start_date AND v_today
      UNION ALL
      SELECT t.tf, a.user_id AS uid
      FROM tf_spec t
      JOIN aud_y a ON t.tf <> 'year' AND a.user_id IS NOT NULL AND a.created_at >= t.start_ts
    ) s(tf, uid)
  ),
  role_counts_tf AS (
    SELECT
      t.tf,
      u.role_key,
      COUNT(*)::int AS cnt
    FROM tf_spec t
    JOIN usr_all u ON u.status = 'active'
      AND (t.tf = 'year' OR EXISTS (SELECT 1 FROM active_uids_tf au WHERE au.tf = t.tf AND au.uid = u.id))
    GROUP BY t.tf, u.role_key
  ),
  role_json_by_tf AS (
    SELECT
      t.tf,
      COALESCE(jsonb_agg(jsonb_build_object(
        'key', COALESCE(rm.role_key, rc.role_key),
        'label', COALESCE(rm.label, initcap(replace(rc.role_key, '_', ' '))),
        'value', rc.cnt,
        'tone', COALESCE(rm.tone, 'neutral')
      ) ORDER BY COALESCE(rm.sort_ord, 99), rc.cnt DESC) FILTER (WHERE rc.cnt IS NOT NULL), '[]'::jsonb) AS role_dist,
      COALESCE(SUM(rc.cnt), 0)::int AS users_count
    FROM tf_spec t
    LEFT JOIN role_counts_tf rc ON rc.tf = t.tf
    LEFT JOIN role_meta rm ON rm.role_key = rc.role_key
    GROUP BY t.tf
  ),
  -- Audit categories per timeframe (top 5)
  aud_cats_tf AS (
    SELECT
      tf,
      COALESCE(jsonb_agg(jsonb_build_object(
        'key', cat_key,
        'label', initcap(replace(cat_key, '_', ' ')),
        'value', cnt,
        'tone', CASE
          WHEN cat_key IN ('auth', 'security') THEN 'warning'
          WHEN cat_key IN ('machine', 'operations') THEN 'primary'
          WHEN cat_key = 'system' THEN 'violet'
          ELSE 'info'
        END
      ) ORDER BY cnt DESC), '[]'::jsonb) AS cats
    FROM (
      SELECT
        t.tf,
        a.cat_key,
        COUNT(*)::int AS cnt,
        ROW_NUMBER() OVER (PARTITION BY t.tf ORDER BY COUNT(*) DESC, a.cat_key ASC) AS rn
      FROM tf_spec t
      JOIN aud_y a ON a.created_at >= t.start_ts
      GROUP BY t.tf, a.cat_key
    ) c
    WHERE rn <= 5
    GROUP BY tf
  ),
  -- Audit severity + total audit events per timeframe
  sev_meta(sev_key, label, tone, sort_ord) AS (
    VALUES
      ('critical', 'Critical', 'error',   1),
      ('warning',  'Warning',  'warning', 2),
      ('info',     'Info',     'info',    3)
  ),
  aud_sev_counts AS (
    SELECT t.tf, a.sev_key, COUNT(*)::int AS cnt
    FROM tf_spec t
    JOIN aud_y a ON a.created_at >= t.start_ts
    GROUP BY t.tf, a.sev_key
  ),
  aud_sev_json_by_tf AS (
    SELECT
      t.tf,
      COALESCE(jsonb_agg(jsonb_build_object(
        'key', sm.sev_key, 'label', sm.label, 'value', COALESCE(c.cnt, 0), 'tone', sm.tone
      ) ORDER BY sm.sort_ord) FILTER (WHERE COALESCE(c.cnt, 0) > 0), '[]'::jsonb) AS audit_sev,
      COALESCE(SUM(c.cnt), 0)::int AS audit_events,
      COALESCE(MAX(c.cnt) FILTER (WHERE sm.sev_key = 'critical'), 0)::int AS crit_cnt,
      COALESCE(MAX(c.cnt) FILTER (WHERE sm.sev_key = 'warning'), 0)::int AS warn_cnt
    FROM tf_spec t
    CROSS JOIN sev_meta sm
    LEFT JOIN aud_sev_counts c ON c.tf = t.tf AND c.sev_key = sm.sev_key
    GROUP BY t.tf
  ),
  -- Approvals breakdown per timeframe
  app_meta(status_key, label, tone, sort_ord) AS (
    VALUES
      ('pending',  'Pending',            'warning', 1),
      ('approved', 'Approved',           'success', 2),
      ('rejected', 'Rejected',           'error',   3),
      ('closed',   'Cancelled / Expired','neutral', 4)
  ),
  app_counts AS (
    SELECT t.tf, a.status_key, COUNT(*)::int AS cnt
    FROM tf_spec t
    JOIN app_y a ON a.raw_status = 'pending' OR a.event_ts >= t.start_ts
    GROUP BY t.tf, a.status_key
  ),
  app_json_by_tf AS (
    SELECT
      t.tf,
      COALESCE(jsonb_agg(jsonb_build_object(
        'key', am.status_key, 'label', am.label, 'value', COALESCE(c.cnt, 0), 'tone', am.tone
      ) ORDER BY am.sort_ord) FILTER (WHERE COALESCE(c.cnt, 0) > 0), '[]'::jsonb) AS approvals_breakdown,
      COALESCE(SUM(c.cnt), 0)::int AS approvals_total,
      COALESCE(MAX(c.cnt) FILTER (WHERE am.status_key = 'pending'), 0)::int AS pending_cnt,
      COALESCE(MAX(c.cnt) FILTER (WHERE am.status_key = 'approved'), 0)::int AS approved_cnt,
      COALESCE(MAX(c.cnt) FILTER (WHERE am.status_key = 'rejected'), 0)::int AS rejected_cnt
    FROM tf_spec t
    CROSS JOIN app_meta am
    LEFT JOIN app_counts c ON c.tf = t.tf AND c.status_key = am.status_key
    GROUP BY t.tf
  )
  SELECT
    h.pending_approvals_live,
    h.critical_today,
    h.inactive_users,
    jsonb_object_agg(
      t.tf,
      jsonb_build_object(
        'dailyTrend', tr.daily_trend,
        'fleetStatus', fl.fleet_status,
        'shiftDurationHistogram', hi.hist,
        'topClients', COALESCE(tc.top_clients, '[]'::jsonb),
        'roleDistribution', rj.role_dist,
        'auditTrend', tr.audit_trend,
        'auditCategories', COALESCE(ac.cats, '[]'::jsonb),
        'approvalsBreakdown', ap.approvals_breakdown,
        'auditSeverity', asv.audit_sev,
        'summary', jsonb_build_object(
          'logs', ms.logs,
          'runningHours', ms.rh,
          'overtimeHours', ms.ot,
          'breakdowns', ms.bd,
          'fleetCount', fl.fleet_count,
          'shiftCount', hi.shift_count,
          'activeClients', COALESCE(tc.active_clients, 0),
          'totalClients', v_m.total_clients,
          'usersCount', rj.users_count,
          'inactiveUsers', h.inactive_users,
          'auditEvents', asv.audit_events,
          'criticalAuditEvents', asv.crit_cnt,
          'warningAuditEvents', asv.warn_cnt,
          'approvalsTotal', ap.approvals_total,
          'pendingApprovals', ap.pending_cnt,
          'approvalRatePct', CASE
            WHEN (ap.approved_cnt + ap.rejected_cnt) > 0
              THEN ROUND((ap.approved_cnt::numeric * 100.0) / (ap.approved_cnt + ap.rejected_cnt))::int
            ELSE 100
          END
        )
      )
    )
  INTO v_pending_approvals_live, v_critical_today, v_inactive_users, v_by_tf
  FROM hdr_stats h
  CROSS JOIN tf_spec t
  JOIN trend_json_by_tf tr ON tr.tf = t.tf
  JOIN mdr_tf_summary ms ON ms.tf = t.tf
  JOIN fleet_json_by_tf fl ON fl.tf = t.tf
  JOIN hist_json_by_tf hi ON hi.tf = t.tf
  LEFT JOIN top_clients_by_tf tc ON tc.tf = t.tf
  JOIN role_json_by_tf rj ON rj.tf = t.tf
  LEFT JOIN aud_cats_tf ac ON ac.tf = t.tf
  JOIN aud_sev_json_by_tf asv ON asv.tf = t.tf
  JOIN app_json_by_tf ap ON ap.tf = t.tf
  GROUP BY h.pending_approvals_live, h.critical_today, h.inactive_users;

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

  RETURN jsonb_build_object(
    'totalUsers', v_m.total_users,
    'activeMachines', v_m.active_machines,
    'totalClients', v_m.total_clients,
    'activeAssignments', v_m.active_assignments,
    'todayLogs', v_m.today_logs,
    'recentAuditActions', v_m.audit_actions_today,
    'alerts', v_alerts,
    'analytics', (v_by_tf->'month') || jsonb_build_object('byTimeframe', v_by_tf)
  );
END;
$function$;

-- 5. Single-Pass get_admin_dashboard()
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_admin_dashboard()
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
  v_w_date date := v_today - 6;
  v_m_date date := v_today - 29;
  v_y_date date := v_today - 364;
  v_y_month_start date := (date_trunc('month', v_today)::date - interval '11 months')::date;
  v_min_date date := LEAST(v_y_month_start, v_y_date);
  v_min_ts timestamptz := (LEAST(v_y_month_start, v_y_date)::timestamp AT TIME ZONE 'Asia/Kolkata');
  v_w_ts timestamptz := ((v_today - 6)::timestamp AT TIME ZONE 'Asia/Kolkata');
  v_m_ts timestamptz := ((v_today - 29)::timestamp AT TIME ZONE 'Asia/Kolkata');
  v_y_ts timestamptz := ((v_today - 364)::timestamp AT TIME ZONE 'Asia/Kolkata');
  v_pending_approvals_live int := 0;
  v_by_tf jsonb := '{}'::jsonb;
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

  WITH
  tf_spec(tf, start_date, start_ts) AS (
    VALUES
      ('1d',    v_today,  v_today_ts),
      ('week',  v_w_date, v_w_ts),
      ('month', v_m_date, v_m_ts),
      ('year',  v_y_date, v_y_ts)
  ),
  usr_all AS MATERIALIZED (
    SELECT u.id, u.role::text AS role_key, u.status FROM public.users u
  ),
  mac_all AS MATERIALIZED (
    SELECT m.id, m.status, m.health_status, m.client_id FROM public.machines m
  ),
  cli_all AS MATERIALIZED (
    SELECT c.id, c.company_name FROM public.clients c WHERE c.deleted_at IS NULL AND c.status = 'active'
  ),
  mdr_y AS MATERIALIZED (
    SELECT
      r.log_date,
      date_trunc('month', r.log_date)::date AS log_month,
      r.machine_id, r.operator_id, r.client_id,
      COALESCE(r.active_log_count, 0)::int AS active_log_count,
      COALESCE(r.running_hours, 0)::numeric AS running_hours,
      COALESCE(r.ot_hours, 0)::numeric AS ot_hours,
      COALESCE(r.breakdown_count, 0)::int AS breakdown_count
    FROM public.machine_day_rollups r
    WHERE r.log_date BETWEEN v_min_date AND v_today
  ),
  mhl_y AS MATERIALIZED (
    SELECT
      mhl.log_date,
      COALESCE(mhl.running_hours, 0) AS rh,
      (COALESCE(mhl.overtime_hours, 0) > 0) AS is_ot,
      mhl.overtime_hours,
      mhl.is_breakdown,
      mhl.operator_id,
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
    WHERE al.created_at >= v_m_ts
      AND al.user_id IS NOT NULL
  ),
  app_y AS MATERIALIZED (
    SELECT
      CASE
        WHEN ar.status::text = 'pending' THEN 'pending'
        WHEN ar.status::text = 'approved' THEN 'approved'
        WHEN ar.status::text = 'rejected' THEN 'rejected'
        ELSE 'closed'
      END AS status_key,
      ar.status::text AS raw_status,
      ar.type_key,
      COALESCE(ar.decided_at, ar.updated_at, ar.created_at) AS event_ts
    FROM public.approval_requests ar
    WHERE ar.status::text = 'pending'
       OR COALESCE(ar.decided_at, ar.updated_at, ar.created_at) >= v_y_ts
  ),
  slots(slot_idx, label) AS (
    VALUES (0,'12a'),(1,'3a'),(2,'6a'),(3,'9a'),(4,'12p'),(5,'3p'),(6,'6p'),(7,'9p')
  ),
  mdr_day_agg AS (
    SELECT r.log_date,
      COALESCE(SUM(r.active_log_count), 0)::int AS logs,
      ROUND(COALESCE(SUM(r.running_hours), 0), 1) AS rh,
      ROUND(COALESCE(SUM(r.ot_hours), 0), 1) AS ot,
      COALESCE(SUM(r.breakdown_count), 0)::int AS bd,
      COUNT(DISTINCT r.operator_id) FILTER (WHERE r.active_log_count > 0 AND r.operator_id IS NOT NULL)::int AS ops
    FROM mdr_y r WHERE r.log_date BETWEEN v_m_date AND v_today GROUP BY r.log_date
  ),
  mdr_month_agg AS (
    SELECT r.log_month,
      COALESCE(SUM(r.active_log_count), 0)::int AS logs,
      ROUND(COALESCE(SUM(r.running_hours), 0), 1) AS rh,
      ROUND(COALESCE(SUM(r.ot_hours), 0), 1) AS ot,
      COALESCE(SUM(r.breakdown_count), 0)::int AS bd,
      COUNT(DISTINCT r.operator_id) FILTER (WHERE r.active_log_count > 0 AND r.operator_id IS NOT NULL)::int AS ops
    FROM mdr_y r WHERE r.log_date BETWEEN v_y_month_start AND v_today GROUP BY r.log_month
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
        'date', to_char(v_today, 'YYYY-MM-DD') || 'T' || lpad((s.slot_idx * 3)::text, 2, '0'),
        'label', s.label,
        'logs', COALESCE(a.logs, 0),
        'runningHours', COALESCE(a.rh, 0),
        'overtimeHours', COALESCE(a.ot, 0),
        'breakdowns', COALESCE(a.bd, 0),
        'activeOperators', COALESCE(a.ops, 0)
      ) ORDER BY s.slot_idx ASC), '[]'::jsonb)
      FROM slots s LEFT JOIN mhl_1d_agg a ON a.slot_idx = s.slot_idx) AS daily_trend
    UNION ALL
    SELECT 'week'::text,
      (SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'date', to_char(d.d, 'YYYY-MM-DD'), 'label', to_char(d.d, 'Mon DD'),
        'logs', COALESCE(a.logs, 0), 'runningHours', COALESCE(a.rh, 0),
        'overtimeHours', COALESCE(a.ot, 0), 'breakdowns', COALESCE(a.bd, 0),
        'activeOperators', COALESCE(a.ops, 0)
      ) ORDER BY d.d ASC), '[]'::jsonb)
      FROM generate_series(v_w_date, v_today, interval '1 day') AS d(d)
      LEFT JOIN mdr_day_agg a ON a.log_date = d.d::date)
    UNION ALL
    SELECT 'month'::text,
      (SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'date', to_char(d.d, 'YYYY-MM-DD'), 'label', to_char(d.d, 'Mon DD'),
        'logs', COALESCE(a.logs, 0), 'runningHours', COALESCE(a.rh, 0),
        'overtimeHours', COALESCE(a.ot, 0), 'breakdowns', COALESCE(a.bd, 0),
        'activeOperators', COALESCE(a.ops, 0)
      ) ORDER BY d.d ASC), '[]'::jsonb)
      FROM generate_series(v_m_date, v_today, interval '1 day') AS d(d)
      LEFT JOIN mdr_day_agg a ON a.log_date = d.d::date)
    UNION ALL
    SELECT 'year'::text,
      (SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'date', to_char(m.m, 'YYYY-MM'), 'label', to_char(m.m, 'Mon ''YY'),
        'logs', COALESCE(a.logs, 0), 'runningHours', COALESCE(a.rh, 0),
        'overtimeHours', COALESCE(a.ot, 0), 'breakdowns', COALESCE(a.bd, 0),
        'activeOperators', COALESCE(a.ops, 0)
      ) ORDER BY m.m ASC), '[]'::jsonb)
      FROM generate_series(v_y_month_start, date_trunc('month', v_today)::date, interval '1 month') AS m(m)
      LEFT JOIN mdr_month_agg a ON a.log_month = m.m::date)
  ),
  mdr_tf_summary AS (
    SELECT t.tf,
      COALESCE(SUM(r.active_log_count), 0)::int AS logs,
      COALESCE(SUM(r.breakdown_count), 0)::int AS bd
    FROM tf_spec t LEFT JOIN mdr_y r ON r.log_date BETWEEN t.start_date AND v_today
    GROUP BY t.tf
  ),
  ot_tf AS (
    SELECT t.tf, COUNT(*) FILTER (WHERE m.is_ot)::int AS ot_entries
    FROM tf_spec t LEFT JOIN mhl_y m ON m.log_date BETWEEN t.start_date AND v_today
    GROUP BY t.tf
  ),
  fleet_meta(status_key, label, tone, sort_ord) AS (
    VALUES ('rented','On Rent','success',1),('available','Available','info',2),('spare','Spare / Idle','warning',3),('breakdown','Breakdown','error',4),('maintenance','Maintenance','violet',5),('inactive','Inactive','neutral',6)
  ),
  mac_tf_bd AS (
    SELECT t.tf, r.machine_id, COALESCE(SUM(r.breakdown_count), 0)::int AS bd_count
    FROM tf_spec t JOIN mdr_y r ON r.log_date BETWEEN t.start_date AND v_today AND r.active_log_count > 0
    WHERE t.tf <> 'year'
    GROUP BY t.tf, r.machine_id
  ),
  fleet_json_by_tf AS (
    SELECT x.tf,
      COALESCE(jsonb_agg(jsonb_build_object('key',x.status_key,'label',x.label,'value',x.cnt,'tone',x.tone) ORDER BY x.sort_ord) FILTER (WHERE x.cnt > 0), '[]'::jsonb) AS fleet_status,
      COALESCE(SUM(x.cnt), 0)::int AS fleet_count
    FROM (
      SELECT fm.status_key, fm.label, fm.tone, fm.sort_ord, sub.tf, COALESCE(c.cnt, 0)::int AS cnt
      FROM tf_spec sub CROSS JOIN fleet_meta fm
      LEFT JOIN (
        SELECT t.tf,
          CASE
            WHEN m.health_status = 'breakdown' OR (t.tf <> 'year' AND COALESCE(mb.bd_count, 0) > 0) THEN 'breakdown'
            WHEN m.health_status = 'under_maintenance' THEN 'maintenance'
            WHEN m.health_status = 'spare' THEN 'spare'
            WHEN m.status = 'rented' THEN 'rented'
            WHEN m.status = 'inactive' THEN 'inactive'
            ELSE 'available'
          END AS status_key,
          COUNT(*)::int AS cnt
        FROM tf_spec t CROSS JOIN mac_all m
        LEFT JOIN mac_tf_bd mb ON mb.tf = t.tf AND mb.machine_id = m.id
        WHERE t.tf = 'year' OR mb.machine_id IS NOT NULL
        GROUP BY t.tf, 2
      ) c ON c.tf = sub.tf AND c.status_key = fm.status_key
    ) x GROUP BY x.tf
  ),
  hist_bins(bin_id, bucket, tone) AS (
    VALUES (1,'0h','neutral'),(2,'0–4h','info'),(3,'4–8h','primary'),(4,'8–12h','success'),(5,'12h+','warning')
  ),
  hist_counts AS (
    SELECT t.tf,
      CASE WHEN m.rh <= 0 THEN 1 WHEN m.rh <= 4 THEN 2 WHEN m.rh <= 8 THEN 3 WHEN m.rh <= 12 THEN 4 ELSE 5 END AS bin_id,
      COUNT(*)::int AS cnt
    FROM tf_spec t JOIN mhl_y m ON m.log_date BETWEEN t.start_date AND v_today
    GROUP BY t.tf, 2
  ),
  hist_totals AS (
    SELECT t.tf, GREATEST(COALESCE(SUM(hc.cnt), 0), 1)::numeric AS n, COALESCE(SUM(hc.cnt), 0)::int AS total_cnt
    FROM tf_spec t LEFT JOIN hist_counts hc ON hc.tf = t.tf GROUP BY t.tf
  ),
  hist_json_by_tf AS (
    SELECT ht.tf, ht.total_cnt AS shift_count,
      COALESCE(jsonb_agg(jsonb_build_object(
        'bucket', hb.bucket, 'count', COALESCE(hc.cnt, 0),
        'percentage', ROUND((COALESCE(hc.cnt, 0)::numeric * 100.0) / ht.n, 1),
        'tone', hb.tone
      ) ORDER BY hb.bin_id), '[]'::jsonb) AS hist
    FROM hist_totals ht CROSS JOIN hist_bins hb
    LEFT JOIN hist_counts hc ON hc.tf = ht.tf AND hc.bin_id = hb.bin_id
    GROUP BY ht.tf, ht.total_cnt
  ),
  client_mac AS (
    SELECT client_id, COUNT(*)::int AS machine_count FROM mac_all WHERE client_id IS NOT NULL GROUP BY client_id
  ),
  client_hrs_tf AS (
    SELECT t.tf, r.client_id, ROUND(COALESCE(SUM(r.running_hours), 0), 1) AS hours
    FROM tf_spec t JOIN mdr_y r ON r.log_date BETWEEN t.start_date AND v_today AND r.client_id IS NOT NULL
    GROUP BY t.tf, r.client_id
  ),
  top_clients_by_tf AS (
    SELECT tf,
      COALESCE(jsonb_agg(jsonb_build_object('key',id::text,'label',company_name,'value',val,'secondaryValue',sec,'tone',CASE WHEN val > 0 THEN 'primary' ELSE 'neutral' END) ORDER BY rn), '[]'::jsonb) AS top_clients,
      COUNT(*) FILTER (WHERE val > 0)::int AS active_clients
    FROM (
      SELECT t.tf, c.id, c.company_name, COALESCE(ch.hours, 0) AS val, COALESCE(cm.machine_count, 0) AS sec,
        ROW_NUMBER() OVER (PARTITION BY t.tf ORDER BY COALESCE(ch.hours, 0) DESC, COALESCE(cm.machine_count, 0) DESC, c.company_name ASC) AS rn
      FROM tf_spec t CROSS JOIN cli_all c
      LEFT JOIN client_hrs_tf ch ON ch.tf = t.tf AND ch.client_id = c.id
      LEFT JOIN client_mac cm ON cm.client_id = c.id
    ) r WHERE rn <= 6 GROUP BY tf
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
    FROM tf_spec t
    JOIN usr_all u ON u.status = 'active' AND (t.tf = 'year' OR EXISTS (SELECT 1 FROM active_uids_tf au WHERE au.tf = t.tf AND au.uid = u.id))
    GROUP BY t.tf, u.role_key
  ),
  role_json_by_tf AS (
    SELECT t.tf,
      COALESCE(jsonb_agg(jsonb_build_object('key',COALESCE(rm.role_key,rc.role_key),'label',COALESCE(rm.label,initcap(replace(rc.role_key,'_',' '))),'value',rc.cnt,'tone',COALESCE(rm.tone,'neutral')) ORDER BY COALESCE(rm.sort_ord,99), rc.cnt DESC) FILTER (WHERE rc.cnt IS NOT NULL), '[]'::jsonb) AS role_dist,
      COALESCE(SUM(rc.cnt), 0)::int AS users_count
    FROM tf_spec t LEFT JOIN role_counts_tf rc ON rc.tf = t.tf LEFT JOIN role_meta rm ON rm.role_key = rc.role_key
    GROUP BY t.tf
  ),
  app_meta(status_key, label, tone, sort_ord) AS (
    VALUES ('pending','Pending','warning',1),('approved','Approved','success',2),('rejected','Rejected','error',3),('closed','Cancelled / Expired','neutral',4)
  ),
  app_tf_agg AS (
    SELECT t.tf,
      a.status_key,
      COUNT(*)::int AS cnt,
      COUNT(*) FILTER (WHERE a.type_key IN ('document_verify','document_replace'))::int AS doc_cnt,
      COUNT(*) FILTER (WHERE a.type_key = 'registration')::int AS reg_cnt,
      COUNT(*) FILTER (WHERE a.type_key = 'shift_conflict')::int AS con_cnt
    FROM tf_spec t
    JOIN app_y a ON a.raw_status = 'pending' OR a.event_ts >= t.start_ts
    GROUP BY t.tf, a.status_key
  ),
  app_tf_types AS (
    SELECT tf, COALESCE(SUM(doc_cnt),0)::int AS doc_approvals, COALESCE(SUM(reg_cnt),0)::int AS registration_approvals, COALESCE(SUM(con_cnt),0)::int AS conflict_approvals
    FROM app_tf_agg GROUP BY tf
  ),
  app_json_by_tf AS (
    SELECT t.tf,
      COALESCE(jsonb_agg(jsonb_build_object('key',am.status_key,'label',am.label,'value',COALESCE(c.cnt,0),'tone',am.tone) ORDER BY am.sort_ord) FILTER (WHERE COALESCE(c.cnt,0) > 0), '[]'::jsonb) AS approvals_breakdown,
      COALESCE(SUM(c.cnt), 0)::int AS approvals_total,
      COALESCE(MAX(c.cnt) FILTER (WHERE am.status_key = 'pending'), 0)::int AS pending_cnt
    FROM tf_spec t CROSS JOIN app_meta am LEFT JOIN app_tf_agg c ON c.tf = t.tf AND c.status_key = am.status_key
    GROUP BY t.tf
  )
  SELECT
    (SELECT COUNT(*)::int FROM app_y WHERE raw_status = 'pending'),
    jsonb_object_agg(
      t.tf,
      jsonb_build_object(
        'dailyTrend', tr.daily_trend,
        'fleetStatus', fl.fleet_status,
        'shiftDurationHistogram', hi.hist,
        'topClients', COALESCE(tc.top_clients, '[]'::jsonb),
        'roleDistribution', rj.role_dist,
        'approvalsBreakdown', ap.approvals_breakdown,
        'summary', jsonb_build_object(
          'logs', ms.logs,
          'breakdowns', ms.bd,
          'overtimeEntries', ot.ot_entries,
          'fleetCount', fl.fleet_count,
          'shiftCount', hi.shift_count,
          'activeClients', COALESCE(tc.active_clients, 0),
          'usersCount', rj.users_count,
          'approvalsTotal', ap.approvals_total,
          'pendingApprovals', ap.pending_cnt,
          'docApprovals', COALESCE(att.doc_approvals, 0),
          'registrationApprovals', COALESCE(att.registration_approvals, 0),
          'conflictApprovals', COALESCE(att.conflict_approvals, 0)
        )
      )
    )
  INTO v_pending_approvals_live, v_by_tf
  FROM tf_spec t
  JOIN trend_json_by_tf tr ON tr.tf = t.tf
  JOIN mdr_tf_summary ms ON ms.tf = t.tf
  JOIN ot_tf ot ON ot.tf = t.tf
  JOIN fleet_json_by_tf fl ON fl.tf = t.tf
  JOIN hist_json_by_tf hi ON hi.tf = t.tf
  LEFT JOIN top_clients_by_tf tc ON tc.tf = t.tf
  JOIN role_json_by_tf rj ON rj.tf = t.tf
  JOIN app_json_by_tf ap ON ap.tf = t.tf
  LEFT JOIN app_tf_types att ON att.tf = t.tf;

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
    'analytics', (v_by_tf->'month') || jsonb_build_object('byTimeframe', v_by_tf)
  );
END;
$function$;

-- 6. Single-Pass get_manager_dashboard()
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_manager_dashboard()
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
  v_w_date date := v_today - 6;
  v_m_date date := v_today - 29;
  v_y_date date := v_today - 364;
  v_y_month_start date := (date_trunc('month', v_today)::date - interval '11 months')::date;
  v_min_date date := LEAST(v_y_month_start, v_y_date);
  v_by_tf jsonb := '{}'::jsonb;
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

  IF v_m.breakdown_machines > 0 THEN
    v_alerts := v_alerts || jsonb_build_object(
      'id', 'manager-breakdowns',
      'severity', 'critical',
      'title', format('%s machine(s) in breakdown state', v_m.breakdown_machines),
      'description', 'Requires operational inspection and maintenance assignment.',
      'actionUrl', '/machines'
    );
  END IF;

  WITH
  tf_spec(tf, start_date) AS (
    VALUES ('1d', v_today), ('week', v_w_date), ('month', v_m_date), ('year', v_y_date)
  ),
  mac_all AS MATERIALIZED (
    SELECT m.id, m.status, m.health_status, m.client_id, COALESCE(m.hour_meter, 0) AS hm
    FROM public.machines m
  ),
  cli_all AS MATERIALIZED (
    SELECT c.id, c.company_name FROM public.clients c WHERE c.deleted_at IS NULL AND c.status = 'active'
  ),
  mdr_y AS MATERIALIZED (
    SELECT
      r.log_date, date_trunc('month', r.log_date)::date AS log_month,
      r.machine_id, r.operator_id, r.client_id,
      COALESCE(r.active_log_count, 0)::int AS active_log_count,
      COALESCE(r.running_hours, 0)::numeric AS running_hours,
      COALESCE(r.ot_hours, 0)::numeric AS ot_hours,
      COALESCE(r.breakdown_count, 0)::int AS breakdown_count
    FROM public.machine_day_rollups r
    WHERE r.log_date BETWEEN v_min_date AND v_today
  ),
  mhl_y AS MATERIALIZED (
    SELECT
      mhl.log_date,
      COALESCE(mhl.running_hours, 0) AS rh,
      (COALESCE(mhl.overtime_hours, 0) > 0) AS is_ot,
      COALESCE(mhl.is_standby, false) AS is_sb,
      mhl.overtime_hours, mhl.is_breakdown, mhl.operator_id,
      CASE WHEN mhl.log_date = v_today
        THEN LEAST(GREATEST(FLOOR(EXTRACT(HOUR FROM COALESCE(mhl.start_time, (mhl.created_at AT TIME ZONE 'Asia/Kolkata')::time)) / 3)::int, 0), 7)
        ELSE NULL
      END AS slot_idx
    FROM public.machine_hour_logs mhl
    WHERE mhl.log_date BETWEEN v_y_date AND v_today
      AND COALESCE(mhl.is_active_slot, true) = true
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
    FROM mdr_y r WHERE r.log_date BETWEEN v_y_month_start AND v_today GROUP BY r.log_month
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
      FROM generate_series(v_y_month_start, date_trunc('month', v_today)::date, interval '1 month') AS m(m) LEFT JOIN mdr_month_agg a ON a.log_month = m.m::date)
  ),
  mdr_tf_summary AS (
    SELECT t.tf, COALESCE(SUM(r.active_log_count),0)::int AS logs, ROUND(COALESCE(SUM(r.running_hours),0),1) AS rh,
      ROUND(COALESCE(SUM(r.ot_hours),0),1) AS ot, COALESCE(SUM(r.breakdown_count),0)::int AS bd
    FROM tf_spec t LEFT JOIN mdr_y r ON r.log_date BETWEEN t.start_date AND v_today GROUP BY t.tf
  ),
  mhl_tf_summary AS (
    SELECT t.tf, COUNT(*) FILTER (WHERE m.is_ot)::int AS ot_entries, COUNT(*) FILTER (WHERE m.is_sb)::int AS sb_entries
    FROM tf_spec t LEFT JOIN mhl_y m ON m.log_date BETWEEN t.start_date AND v_today GROUP BY t.tf
  ),
  mac_tf_bd AS (
    SELECT t.tf, r.machine_id, COALESCE(SUM(r.breakdown_count),0)::int AS bd_count
    FROM tf_spec t JOIN mdr_y r ON r.log_date BETWEEN t.start_date AND v_today AND r.active_log_count > 0
    WHERE t.tf <> 'year' GROUP BY t.tf, r.machine_id
  ),
  fleet_meta(status_key, label, tone, sort_ord) AS (
    VALUES ('rented','On Rent','success',1),('available','Available','info',2),('spare','Spare / Idle','warning',3),('breakdown','Breakdown','error',4),('maintenance','Maintenance','violet',5),('inactive','Inactive','neutral',6)
  ),
  fleet_json_by_tf AS (
    SELECT x.tf,
      COALESCE(jsonb_agg(jsonb_build_object('key',x.status_key,'label',x.label,'value',x.cnt,'tone',x.tone) ORDER BY x.sort_ord) FILTER (WHERE x.cnt > 0), '[]'::jsonb) AS fleet_status,
      COALESCE(SUM(x.cnt),0)::int AS fleet_cnt,
      COALESCE(SUM(x.cnt) FILTER (WHERE x.status_key = 'rented'),0)::int AS rented_cnt,
      COALESCE(SUM(x.cnt) FILTER (WHERE x.status_key = 'available'),0)::int AS available_cnt,
      COALESCE(SUM(x.cnt) FILTER (WHERE x.status_key = 'spare'),0)::int AS spare_cnt,
      COALESCE(SUM(x.cnt) FILTER (WHERE x.status_key = 'breakdown'),0)::int AS bd_cnt
    FROM (
      SELECT fm.status_key, fm.label, fm.tone, fm.sort_ord, sub.tf, COALESCE(c.cnt,0)::int AS cnt
      FROM tf_spec sub CROSS JOIN fleet_meta fm
      LEFT JOIN (
        SELECT t.tf,
          CASE
            WHEN m.health_status = 'breakdown' OR (t.tf <> 'year' AND COALESCE(mb.bd_count,0) > 0) THEN 'breakdown'
            WHEN m.health_status = 'under_maintenance' THEN 'maintenance'
            WHEN m.health_status = 'spare' THEN 'spare'
            WHEN m.status = 'rented' THEN 'rented'
            WHEN m.status = 'inactive' THEN 'inactive'
            ELSE 'available'
          END AS status_key, COUNT(*)::int AS cnt
        FROM tf_spec t CROSS JOIN mac_all m
        LEFT JOIN mac_tf_bd mb ON mb.tf = t.tf AND mb.machine_id = m.id
        WHERE t.tf = 'year' OR mb.machine_id IS NOT NULL
        GROUP BY t.tf, 2
      ) c ON c.tf = sub.tf AND c.status_key = fm.status_key
    ) x GROUP BY x.tf
  ),
  meter_bins(bin_id, bucket, tone) AS (
    VALUES (1,'<1k','success'),(2,'1k–3k','info'),(3,'3k–6k','primary'),(4,'6k–10k','warning'),(5,'10k+','error')
  ),
  meter_counts AS (
    SELECT t.tf,
      CASE WHEN m.hm < 1000 THEN 1 WHEN m.hm < 3000 THEN 2 WHEN m.hm < 6000 THEN 3 WHEN m.hm < 10000 THEN 4 ELSE 5 END AS bin_id,
      COUNT(*)::int AS cnt
    FROM tf_spec t JOIN mac_all m ON (t.tf = 'year' OR EXISTS (SELECT 1 FROM mac_tf_bd mb WHERE mb.tf = t.tf AND mb.machine_id = m.id))
    GROUP BY t.tf, 2
  ),
  meter_totals AS (
    SELECT t.tf, GREATEST(COALESCE(SUM(mc.cnt),0),1)::numeric AS n, COALESCE(SUM(mc.cnt) FILTER (WHERE mc.bin_id IN (4,5)),0)::int AS high_wear
    FROM tf_spec t LEFT JOIN meter_counts mc ON mc.tf = t.tf GROUP BY t.tf
  ),
  meter_json_by_tf AS (
    SELECT mt.tf, mt.high_wear,
      COALESCE(jsonb_agg(jsonb_build_object('bucket',mb.bucket,'count',COALESCE(mc.cnt,0),'percentage',ROUND((COALESCE(mc.cnt,0)::numeric*100.0)/mt.n,1),'tone',mb.tone) ORDER BY mb.bin_id),'[]'::jsonb) AS meter_hist
    FROM meter_totals mt CROSS JOIN meter_bins mb LEFT JOIN meter_counts mc ON mc.tf = mt.tf AND mc.bin_id = mb.bin_id
    GROUP BY mt.tf, mt.high_wear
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
    FROM hist_totals ht CROSS JOIN hist_bins hb LEFT JOIN hist_counts hc ON hc.tf = ht.tf AND hc.bin_id = hb.bin_id
    GROUP BY ht.tf, ht.shift_cnt
  ),
  client_mac AS (SELECT client_id, COUNT(*)::int AS machine_count FROM mac_all WHERE client_id IS NOT NULL GROUP BY client_id),
  client_hrs_tf AS (
    SELECT t.tf, r.client_id, ROUND(COALESCE(SUM(r.running_hours),0),1) AS hours
    FROM tf_spec t JOIN mdr_y r ON r.log_date BETWEEN t.start_date AND v_today AND r.client_id IS NOT NULL GROUP BY t.tf, r.client_id
  ),
  top_clients_by_tf AS (
    SELECT tf,
      COALESCE(jsonb_agg(jsonb_build_object('key',id::text,'label',company_name,'value',val,'secondaryValue',sec,'tone',CASE WHEN val > 0 THEN 'primary' ELSE 'neutral' END) ORDER BY rn),'[]'::jsonb) AS top_clients,
      COUNT(*) FILTER (WHERE val > 0)::int AS active_clients
    FROM (
      SELECT t.tf, c.id, c.company_name, COALESCE(ch.hours,0) AS val, COALESCE(cm.machine_count,0) AS sec,
        ROW_NUMBER() OVER (PARTITION BY t.tf ORDER BY COALESCE(ch.hours,0) DESC, COALESCE(cm.machine_count,0) DESC, c.company_name ASC) AS rn
      FROM tf_spec t CROSS JOIN cli_all c
      LEFT JOIN client_hrs_tf ch ON ch.tf = t.tf AND ch.client_id = c.id
      LEFT JOIN client_mac cm ON cm.client_id = c.id
    ) r WHERE rn <= 6 GROUP BY tf
  )
  SELECT jsonb_object_agg(
    t.tf,
    jsonb_build_object(
      'dailyTrend', tr.daily_trend,
      'fleetStatus', fl.fleet_status,
      'meterAgeHistogram', mh.meter_hist,
      'shiftDurationHistogram', hi.hist,
      'topClients', COALESCE(tc.top_clients, '[]'::jsonb),
      'summary', jsonb_build_object(
        'logs', ms.logs,
        'runningHours', ms.rh,
        'overtimeHours', ms.ot,
        'breakdowns', ms.bd,
        'overtimeEntries', mhs.ot_entries,
        'standbyEntries', mhs.sb_entries,
        'fleetCount', fl.fleet_cnt,
        'rentedMachines', fl.rented_cnt,
        'availableMachines', fl.available_cnt,
        'spareMachines', fl.spare_cnt,
        'breakdownMachines', fl.bd_cnt,
        'highWearMachines', mh.high_wear,
        'rentPct', CASE WHEN fl.fleet_cnt > 0 THEN ROUND((fl.rented_cnt::numeric * 100.0) / fl.fleet_cnt)::int ELSE 0 END,
        'shiftCount', hi.shift_cnt,
        'activeClients', COALESCE(tc.active_clients, 0),
        'totalClients', v_m.total_clients
      )
    )
  )
  INTO v_by_tf
  FROM tf_spec t
  JOIN trend_json_by_tf tr ON tr.tf = t.tf
  JOIN mdr_tf_summary ms ON ms.tf = t.tf
  JOIN mhl_tf_summary mhs ON mhs.tf = t.tf
  JOIN fleet_json_by_tf fl ON fl.tf = t.tf
  JOIN meter_json_by_tf mh ON mh.tf = t.tf
  JOIN hist_json_by_tf hi ON hi.tf = t.tf
  LEFT JOIN top_clients_by_tf tc ON tc.tf = t.tf;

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
    'analytics', (v_by_tf->'month') || jsonb_build_object('byTimeframe', v_by_tf)
  );
END;
$function$;

