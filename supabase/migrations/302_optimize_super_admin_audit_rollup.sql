-- =============================================================================
-- Migration 302: Single-Pass Audit Category & Severity Bucket Rollup for
-- `get_super_admin_dashboard()`
-- =============================================================================
-- Collapses two 4x3,157-row CROSS/JOIN scans (`aud_cats_tf` &
-- `aud_sev_summary_by_tf`) plus two `hdr_stats` scans of `aud_y` into one
-- 20-row `aud_bucket_agg` rollup keyed by `(tf_ord, cat_key)`.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.get_super_admin_dashboard()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid;
  v_role text;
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
  v_total_users int := 0;
  v_active_machines int := 0;
  v_total_clients int := 0;
  v_active_assignments int := 0;
  v_today_logs int := 0;
  v_audit_today int := 0;
  v_critical_today int := 0;
  v_pending_approvals_live int := 0;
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

  SELECT COUNT(*)::int INTO v_active_assignments
  FROM public.operator_machine_assignments oma
  WHERE oma.is_active = true;

  WITH
  tf_spec(tf, max_ord, start_date, start_ts) AS (
    VALUES
      ('1d',    1, v_today,  v_today_ts),
      ('week',  2, v_w_date, v_w_ts),
      ('month', 3, v_m_date, v_m_ts),
      ('year',  4, v_y_date, v_y_ts)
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
  mhl_1d AS MATERIALIZED (
    SELECT
      LEAST(GREATEST(FLOOR(EXTRACT(HOUR FROM COALESCE(mhl.start_time, (mhl.created_at AT TIME ZONE 'Asia/Kolkata')::time)) / 3)::int, 0), 7) AS slot_idx,
      COALESCE(mhl.running_hours, 0) AS rh,
      COALESCE(mhl.overtime_hours, 0) AS ot,
      mhl.is_breakdown,
      mhl.operator_id
    FROM public.machine_hour_logs mhl
    WHERE mhl.log_date = v_today
      AND COALESCE(mhl.is_active_slot, true) = true
  ),
  aud_y AS MATERIALIZED (
    SELECT
      al.created_at,
      (al.created_at AT TIME ZONE 'Asia/Kolkata') AS created_ist,
      CASE
        WHEN al.created_at >= v_today_ts THEN 1
        WHEN al.created_at >= v_w_ts     THEN 2
        WHEN al.created_at >= v_m_ts     THEN 3
        WHEN al.created_at >= v_y_ts     THEN 4
        ELSE 5
      END AS tf_ord,
      CASE
        WHEN lower(COALESCE(al.severity, 'info')) = 'critical' THEN 'critical'
        WHEN lower(COALESCE(al.severity, 'info')) = 'warning' THEN 'warning'
        ELSE 'info'
      END AS sev_key,
      COALESCE(NULLIF(trim(al.category), ''), 'general') AS cat_key,
      al.user_id
    FROM public.audit_logs al
    WHERE al.created_at >= v_min_ts
  ),
  aud_bucket_agg AS MATERIALIZED (
    SELECT
      a.tf_ord,
      a.cat_key,
      COUNT(*)::int AS cnt,
      COUNT(*) FILTER (WHERE a.sev_key = 'critical')::int AS crit_cnt,
      COUNT(*) FILTER (WHERE a.sev_key = 'warning')::int AS warn_cnt
    FROM aud_y a
    WHERE a.tf_ord <= 4
    GROUP BY a.tf_ord, a.cat_key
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
  hdr_stats AS (
    SELECT
      (SELECT COUNT(*) FILTER (WHERE status = 'active')::int FROM usr_all) AS total_users,
      (SELECT COUNT(*) FILTER (WHERE status <> 'active')::int FROM usr_all) AS inactive_users,
      (SELECT COUNT(*) FILTER (WHERE (health_status = 'active' OR status = 'active') AND (status IS NULL OR status <> 'inactive'))::int FROM mac_all) AS active_machines,
      (SELECT COUNT(*)::int FROM cli_all) AS total_clients,
      (SELECT COALESCE(SUM(active_log_count), 0)::int FROM mdr_y WHERE log_date = v_today) AS today_logs,
      (SELECT COALESCE(SUM(cnt), 0)::int FROM aud_bucket_agg WHERE tf_ord = 1) AS audit_today,
      (SELECT COALESCE(SUM(crit_cnt), 0)::int FROM aud_bucket_agg WHERE tf_ord = 1) AS critical_today,
      (SELECT COUNT(*)::int FROM app_y WHERE raw_status = 'pending') AS pending_approvals_live
  ),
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
    WHERE a.tf_ord = 1
    GROUP BY 1
  ),
  aud_day_agg AS (
    SELECT a.created_ist::date AS log_date, COUNT(*)::int AS events
    FROM aud_y a
    WHERE a.tf_ord <= 3
    GROUP BY 1
  ),
  aud_month_agg AS (
    SELECT date_trunc('month', a.created_ist)::date AS log_month, COUNT(*)::int AS events
    FROM aud_y a
    GROUP BY 1
  ),
  mhl_1d_agg AS (
    SELECT
      x.slot_idx,
      COUNT(*)::int AS logs,
      ROUND(COALESCE(SUM(x.rh), 0), 1) AS rh,
      ROUND(COALESCE(SUM(x.ot), 0), 1) AS ot,
      COUNT(*) FILTER (WHERE x.is_breakdown)::int AS bd,
      COUNT(DISTINCT x.operator_id) FILTER (WHERE x.operator_id IS NOT NULL)::int AS ops
    FROM mhl_1d x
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
      FROM slots s LEFT JOIN mhl_1d_agg a ON a.slot_idx = s.slot_idx) AS daily_trend,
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
      SELECT fm.status_key, fm.label, fm.tone, fm.sort_ord, sub.tf, COALESCE(c.cnt, 0)::int AS cnt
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
        t.tf, c.id, c.company_name,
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
  role_meta(role_key, label, tone, sort_ord) AS (
    VALUES
      ('operator',    'Operators',   'primary', 1),
      ('supervisor',  'Supervisors', 'info',    2),
      ('manager',     'Managers',    'success', 3),
      ('hr',          'HR',          'violet',  4),
      ('admin',       'Admins',      'warning', 5),
      ('super_admin', 'Super Admin', 'neutral', 6)
  ),
  uid_last_mdr AS (
    SELECT r.operator_id AS uid, MAX(r.log_date) AS max_date
    FROM mdr_y r
    WHERE r.operator_id IS NOT NULL AND r.active_log_count > 0 AND r.log_date >= v_m_date
    GROUP BY r.operator_id
  ),
  uid_last_aud AS (
    SELECT a.user_id AS uid, MAX(a.created_at) AS max_ts
    FROM aud_y a
    WHERE a.user_id IS NOT NULL AND a.tf_ord <= 3
    GROUP BY a.user_id
  ),
  usr_act AS (
    SELECT u.role_key, lm.max_date, la.max_ts
    FROM usr_all u
    LEFT JOIN uid_last_mdr lm ON lm.uid = u.id
    LEFT JOIN uid_last_aud la ON la.uid = u.id
    WHERE u.status = 'active'
  ),
  role_counts_tf AS (
    SELECT
      t.tf,
      ua.role_key,
      COUNT(*) FILTER (
        WHERE t.tf = 'year' OR ua.max_date >= t.start_date OR ua.max_ts >= t.start_ts
      )::int AS cnt
    FROM tf_spec t
    CROSS JOIN usr_act ua
    GROUP BY t.tf, ua.role_key
    HAVING COUNT(*) FILTER (
      WHERE t.tf = 'year' OR ua.max_date >= t.start_date OR ua.max_ts >= t.start_ts
    ) > 0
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
        t.tf, ab.cat_key, SUM(ab.cnt)::int AS cnt,
        ROW_NUMBER() OVER (PARTITION BY t.tf ORDER BY SUM(ab.cnt) DESC, ab.cat_key ASC) AS rn
      FROM tf_spec t
      JOIN aud_bucket_agg ab ON ab.tf_ord <= t.max_ord
      GROUP BY t.tf, ab.cat_key
    ) c
    WHERE rn <= 5
    GROUP BY tf
  ),
  aud_sev_summary_by_tf AS (
    SELECT
      t.tf,
      COALESCE(SUM(ab.cnt), 0)::int AS audit_events,
      COALESCE(SUM(ab.crit_cnt), 0)::int AS crit_cnt,
      COALESCE(SUM(ab.warn_cnt), 0)::int AS warn_cnt
    FROM tf_spec t
    LEFT JOIN aud_bucket_agg ab ON ab.tf_ord <= t.max_ord
    GROUP BY t.tf
  ),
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
    h.total_users,
    h.active_machines,
    h.total_clients,
    h.today_logs,
    h.audit_today,
    h.critical_today,
    h.pending_approvals_live,
    jsonb_object_agg(
      t.tf,
      jsonb_build_object(
        'dailyTrend', tr.daily_trend,
        'fleetStatus', fl.fleet_status,
        'topClients', COALESCE(tc.top_clients, '[]'::jsonb),
        'roleDistribution', rj.role_dist,
        'auditTrend', tr.audit_trend,
        'auditCategories', COALESCE(ac.cats, '[]'::jsonb),
        'approvalsBreakdown', ap.approvals_breakdown,
        'summary', jsonb_build_object(
          'logs', ms.logs,
          'runningHours', ms.rh,
          'overtimeHours', ms.ot,
          'breakdowns', ms.bd,
          'fleetCount', fl.fleet_count,
          'activeClients', COALESCE(tc.active_clients, 0),
          'totalClients', h.total_clients,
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
  INTO v_total_users, v_active_machines, v_total_clients, v_today_logs,
       v_audit_today, v_critical_today, v_pending_approvals_live, v_by_tf
  FROM hdr_stats h
  CROSS JOIN tf_spec t
  JOIN trend_json_by_tf tr ON tr.tf = t.tf
  JOIN mdr_tf_summary ms ON ms.tf = t.tf
  JOIN fleet_json_by_tf fl ON fl.tf = t.tf
  LEFT JOIN top_clients_by_tf tc ON tc.tf = t.tf
  JOIN role_json_by_tf rj ON rj.tf = t.tf
  LEFT JOIN aud_cats_tf ac ON ac.tf = t.tf
  JOIN aud_sev_summary_by_tf asv ON asv.tf = t.tf
  JOIN app_json_by_tf ap ON ap.tf = t.tf
  GROUP BY h.total_users, h.active_machines, h.total_clients, h.today_logs,
           h.audit_today, h.critical_today, h.pending_approvals_live;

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

  IF v_today_logs = 0 THEN
    v_alerts := v_alerts || jsonb_build_object(
      'id', 'no-logs-today',
      'severity', 'info',
      'title', 'No logs recorded yet today',
      'description', 'Operators have not submitted any machine running logs for today.',
      'actionUrl', '/operations?tab=logs'
    );
  END IF;

  RETURN jsonb_build_object(
    'totalUsers', v_total_users,
    'activeMachines', v_active_machines,
    'totalClients', v_total_clients,
    'activeAssignments', v_active_assignments,
    'todayLogs', v_today_logs,
    'recentAuditActions', v_audit_today,
    'alerts', v_alerts,
    'analytics', jsonb_build_object('byTimeframe', v_by_tf)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_super_admin_dashboard() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_super_admin_dashboard() TO authenticated, service_role;
