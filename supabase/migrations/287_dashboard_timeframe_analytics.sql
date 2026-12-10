-- =============================================================================
-- Migration 287: Timeframe-Aware Live Dashboard Analytics (1d / week / month / year)
-- =============================================================================
-- Extends the 6 canonical role dashboard RPCs with `analytics.byTimeframe`
-- containing live 1d (3-hour IST slots), week (7d), month (30d), and year (12m)
-- datasets + summary KPIs, while preserving 100% backward compatibility on all
-- existing top-level fields and RPC signatures.
--
-- Security: all private `_dash_*` helpers are STABLE SECURITY DEFINER with pinned
-- search_path and EXECUTE revoked from PUBLIC, anon, and authenticated.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Timeframe Days Helper
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._dash_tf_days(p_tf text)
RETURNS int
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $function$
  SELECT CASE lower(COALESCE(p_tf, 'month'))
    WHEN '1d' THEN 1
    WHEN 'week' THEN 7
    WHEN 'year' THEN 365
    ELSE 30
  END;
$function$;

-- -----------------------------------------------------------------------------
-- 2. Timeframe Trend Helper (1d = 8x3h IST, week = 7d, month = 30d, year = 12m)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._dash_trend_by_timeframe(
  p_tf text DEFAULT 'month',
  p_operator_id uuid DEFAULT NULL,
  p_supervisor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_tf text := lower(COALESCE(p_tf, 'month'));
  v_today date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_res jsonb;
BEGIN
  IF v_tf = '1d' THEN
    WITH sup_ops AS (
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
    slots(slot_idx, label) AS (
      VALUES
        (0, '12a'), (1, '3a'), (2, '6a'), (3, '9a'),
        (4, '12p'), (5, '3p'), (6, '6p'), (7, '9p')
    ),
    agg AS (
      SELECT
        LEAST(GREATEST(FLOOR(EXTRACT(HOUR FROM COALESCE(mhl.start_time, (mhl.created_at AT TIME ZONE 'Asia/Kolkata')::time)) / 3)::int, 0), 7) AS slot_idx,
        COUNT(*)::int AS logs,
        ROUND(COALESCE(SUM(mhl.running_hours), 0), 1) AS running_hours,
        ROUND(COALESCE(SUM(mhl.overtime_hours), 0), 1) AS overtime_hours,
        COUNT(*) FILTER (WHERE mhl.is_breakdown)::int AS breakdowns,
        COUNT(DISTINCT mhl.operator_id) FILTER (WHERE mhl.operator_id IS NOT NULL)::int AS active_operators
      FROM public.machine_hour_logs mhl
      WHERE mhl.log_date = v_today
        AND COALESCE(mhl.is_active_slot, true) = true
        AND (p_operator_id IS NULL OR mhl.operator_id = p_operator_id)
        AND (p_supervisor_id IS NULL OR mhl.operator_id IN (SELECT id FROM sup_ops))
      GROUP BY 1
    )
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'date', to_char(v_today, 'YYYY-MM-DD') || 'T' || lpad((s.slot_idx * 3)::text, 2, '0'),
          'label', s.label,
          'logs', COALESCE(a.logs, 0),
          'runningHours', COALESCE(a.running_hours, 0),
          'overtimeHours', COALESCE(a.overtime_hours, 0),
          'breakdowns', COALESCE(a.breakdowns, 0),
          'activeOperators', COALESCE(a.active_operators, 0)
        )
        ORDER BY s.slot_idx ASC
      ),
      '[]'::jsonb
    ) INTO v_res
    FROM slots s
    LEFT JOIN agg a ON a.slot_idx = s.slot_idx;
    RETURN v_res;
  ELSIF v_tf = 'year' THEN
    WITH start_m AS (
      SELECT (date_trunc('month', v_today)::date - interval '11 months')::date AS m_start
    ),
    months AS (
      SELECT generate_series(sm.m_start, date_trunc('month', v_today)::date, interval '1 month')::date AS m
      FROM start_m sm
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
    agg AS (
      SELECT
        date_trunc('month', r.log_date)::date AS m,
        COALESCE(SUM(r.active_log_count), 0)::int AS logs,
        ROUND(COALESCE(SUM(r.running_hours), 0), 1) AS running_hours,
        ROUND(COALESCE(SUM(r.ot_hours), 0), 1) AS overtime_hours,
        COALESCE(SUM(r.breakdown_count), 0)::int AS breakdowns,
        COUNT(DISTINCT r.operator_id) FILTER (WHERE r.active_log_count > 0 AND r.operator_id IS NOT NULL)::int AS active_operators
      FROM public.machine_day_rollups r, start_m sm
      WHERE r.log_date BETWEEN sm.m_start AND v_today
        AND (p_operator_id IS NULL OR r.operator_id = p_operator_id)
        AND (p_supervisor_id IS NULL OR r.operator_id IN (SELECT id FROM sup_ops))
      GROUP BY 1
    )
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'date', to_char(m.m, 'YYYY-MM'),
          'label', to_char(m.m, 'Mon ''YY'),
          'logs', COALESCE(a.logs, 0),
          'runningHours', COALESCE(a.running_hours, 0),
          'overtimeHours', COALESCE(a.overtime_hours, 0),
          'breakdowns', COALESCE(a.breakdowns, 0),
          'activeOperators', COALESCE(a.active_operators, 0)
        )
        ORDER BY m.m ASC
      ),
      '[]'::jsonb
    ) INTO v_res
    FROM months m
    LEFT JOIN agg a ON a.m = m.m;
    RETURN v_res;
  ELSE
    WITH bounds AS (
      SELECT
        (v_today - CASE WHEN v_tf = 'week' THEN 6 ELSE 29 END) AS start_date,
        v_today AS end_date
    ),
    days AS (
      SELECT generate_series(b.start_date, b.end_date, interval '1 day')::date AS d
      FROM bounds b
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
        AND (p_operator_id IS NULL OR r.operator_id = p_operator_id)
        AND (p_supervisor_id IS NULL OR r.operator_id IN (SELECT id FROM sup_ops))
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
    ) INTO v_res
    FROM days d
    LEFT JOIN agg a ON a.log_date = d.d;
    RETURN v_res;
  END IF;
END;
$function$;

-- -----------------------------------------------------------------------------
-- 3. Timeframe Fleet Status Composition
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._dash_fleet_status_by_timeframe(p_tf text DEFAULT 'month')
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  WITH bounds AS (
    SELECT
      ((NOW() AT TIME ZONE 'Asia/Kolkata')::date - GREATEST(public._dash_tf_days(p_tf) - 1, 0)) AS start_date,
      (NOW() AT TIME ZONE 'Asia/Kolkata')::date AS end_date,
      lower(COALESCE(p_tf, 'month')) AS tf
  ),
  active_machines AS (
    SELECT
      r.machine_id,
      COALESCE(SUM(r.breakdown_count), 0)::int AS bd_count
    FROM public.machine_day_rollups r, bounds b
    WHERE b.tf <> 'year'
      AND r.log_date BETWEEN b.start_date AND b.end_date
      AND r.active_log_count > 0
    GROUP BY r.machine_id
  ),
  scoped_machines AS (
    SELECT
      m.id,
      m.status,
      m.health_status,
      COALESCE(am.bd_count, 0) AS period_bd
    FROM public.machines m
    CROSS JOIN bounds b
    LEFT JOIN active_machines am ON am.machine_id = m.id
    WHERE b.tf = 'year' OR am.machine_id IS NOT NULL
  ),
  counts AS (
    SELECT
      CASE
        WHEN sm.health_status = 'breakdown' OR sm.period_bd > 0 THEN 'breakdown'
        WHEN sm.health_status = 'under_maintenance' THEN 'maintenance'
        WHEN sm.health_status = 'spare' THEN 'spare'
        WHEN sm.status = 'rented' THEN 'rented'
        WHEN sm.status = 'inactive' THEN 'inactive'
        ELSE 'available'
      END AS status_key,
      COUNT(*)::int AS cnt
    FROM scoped_machines sm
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
-- 4. Timeframe Meter Age Histogram
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._dash_meter_age_histogram_by_timeframe(p_tf text DEFAULT 'month')
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  WITH bounds AS (
    SELECT
      ((NOW() AT TIME ZONE 'Asia/Kolkata')::date - GREATEST(public._dash_tf_days(p_tf) - 1, 0)) AS start_date,
      (NOW() AT TIME ZONE 'Asia/Kolkata')::date AS end_date,
      lower(COALESCE(p_tf, 'month')) AS tf
  ),
  active_machines AS (
    SELECT DISTINCT r.machine_id
    FROM public.machine_day_rollups r, bounds b
    WHERE b.tf <> 'year'
      AND r.log_date BETWEEN b.start_date AND b.end_date
      AND r.active_log_count > 0
  ),
  binned AS (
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
    CROSS JOIN bounds b
    WHERE b.tf = 'year' OR m.id IN (SELECT machine_id FROM active_machines)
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
-- 5. Timeframe Role Distribution
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._dash_role_distribution_by_timeframe(p_tf text DEFAULT 'month')
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  WITH bounds AS (
    SELECT
      ((NOW() AT TIME ZONE 'Asia/Kolkata')::date - GREATEST(public._dash_tf_days(p_tf) - 1, 0)) AS start_date,
      (NOW() AT TIME ZONE 'Asia/Kolkata')::date AS end_date,
      lower(COALESCE(p_tf, 'month')) AS tf
  ),
  active_uids AS (
    SELECT DISTINCT r.operator_id AS uid
    FROM public.machine_day_rollups r, bounds b
    WHERE b.tf <> 'year'
      AND r.operator_id IS NOT NULL
      AND r.active_log_count > 0
      AND r.log_date BETWEEN b.start_date AND b.end_date
    UNION
    SELECT DISTINCT al.user_id AS uid
    FROM public.audit_logs al, bounds b
    WHERE b.tf <> 'year'
      AND al.user_id IS NOT NULL
      AND al.created_at >= (b.start_date::timestamp AT TIME ZONE 'Asia/Kolkata')
  ),
  counts AS (
    SELECT u.role::text AS role_key, COUNT(*)::int AS cnt
    FROM public.users u
    CROSS JOIN bounds b
    WHERE u.status = 'active'
      AND (b.tf = 'year' OR u.id IN (SELECT uid FROM active_uids))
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
-- 6. Timeframe Audit Trend & Categories
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._dash_audit_trend_by_timeframe(p_tf text DEFAULT 'month')
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_tf text := lower(COALESCE(p_tf, 'month'));
  v_today date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_res jsonb;
BEGIN
  IF v_tf = '1d' THEN
    WITH slots(slot_idx, label) AS (
      VALUES
        (0, '12a'), (1, '3a'), (2, '6a'), (3, '9a'),
        (4, '12p'), (5, '3p'), (6, '6p'), (7, '9p')
    ),
    agg AS (
      SELECT
        LEAST(GREATEST(FLOOR(EXTRACT(HOUR FROM (al.created_at AT TIME ZONE 'Asia/Kolkata')) / 3)::int, 0), 7) AS slot_idx,
        COUNT(*)::int AS events
      FROM public.audit_logs al
      WHERE (al.created_at AT TIME ZONE 'Asia/Kolkata')::date = v_today
      GROUP BY 1
    )
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'date', to_char(v_today, 'YYYY-MM-DD') || 'T' || lpad((s.slot_idx * 3)::text, 2, '0'),
          'label', s.label,
          'events', COALESCE(a.events, 0)
        )
        ORDER BY s.slot_idx ASC
      ),
      '[]'::jsonb
    ) INTO v_res
    FROM slots s
    LEFT JOIN agg a ON a.slot_idx = s.slot_idx;
    RETURN v_res;
  ELSIF v_tf = 'year' THEN
    WITH start_m AS (
      SELECT (date_trunc('month', v_today)::date - interval '11 months')::date AS m_start
    ),
    months AS (
      SELECT generate_series(sm.m_start, date_trunc('month', v_today)::date, interval '1 month')::date AS m
      FROM start_m sm
    ),
    agg AS (
      SELECT
        date_trunc('month', (al.created_at AT TIME ZONE 'Asia/Kolkata'))::date AS m,
        COUNT(*)::int AS events
      FROM public.audit_logs al, start_m sm
      WHERE al.created_at >= (sm.m_start::timestamp AT TIME ZONE 'Asia/Kolkata')
      GROUP BY 1
    )
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'date', to_char(m.m, 'YYYY-MM'),
          'label', to_char(m.m, 'Mon ''YY'),
          'events', COALESCE(a.events, 0)
        )
        ORDER BY m.m ASC
      ),
      '[]'::jsonb
    ) INTO v_res
    FROM months m
    LEFT JOIN agg a ON a.m = m.m;
    RETURN v_res;
  ELSE
    RETURN public._dash_audit_trend(CASE WHEN v_tf = 'week' THEN 7 ELSE 30 END);
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public._dash_audit_categories_by_timeframe(p_tf text DEFAULT 'month')
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT public._dash_audit_categories(public._dash_tf_days(p_tf));
$function$;

-- -----------------------------------------------------------------------------
-- 7. Timeframe HR Profile Change Requests Breakdown
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._dash_profile_requests_by_timeframe(p_tf text DEFAULT 'month')
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  WITH bounds AS (
    SELECT ((NOW() AT TIME ZONE 'Asia/Kolkata')::date - GREATEST(public._dash_tf_days(p_tf) - 1, 0)) AS start_date
  ),
  counts AS (
    SELECT COALESCE(p.status, 'pending') AS status_key, COUNT(*)::int AS cnt
    FROM public.profile_change_requests p, bounds b
    WHERE (p.created_at AT TIME ZONE 'Asia/Kolkata')::date >= b.start_date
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

-- -----------------------------------------------------------------------------
-- 8. Timeframe Supervised Top Machines
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._dash_top_machines_by_timeframe(
  p_supervisor_id uuid,
  p_tf text DEFAULT 'month'
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  WITH bounds AS (
    SELECT
      ((NOW() AT TIME ZONE 'Asia/Kolkata')::date - GREATEST(public._dash_tf_days(p_tf) - 1, 0)) AS start_date,
      (NOW() AT TIME ZONE 'Asia/Kolkata')::date AS end_date
  ),
  scoped_machines AS (
    SELECT m.id, m.machine_id
    FROM public.machines m
    WHERE m.current_supervisor_id = p_supervisor_id
       OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[p_supervisor_id])
       OR (
         m.client_id IS NOT NULL
         AND EXISTS (
           SELECT 1 FROM public.client_supervisors cs
           WHERE cs.client_id = m.client_id AND cs.supervisor_id = p_supervisor_id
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
    CROSS JOIN bounds b
    LEFT JOIN public.machine_day_rollups r
      ON r.machine_id = sm.id
     AND r.log_date BETWEEN b.start_date AND b.end_date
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
  )
  FROM m_hours mh;
$function$;

-- Lock down all new private helpers
REVOKE ALL ON FUNCTION public._dash_tf_days(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._dash_trend_by_timeframe(text, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._dash_fleet_status_by_timeframe(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._dash_meter_age_histogram_by_timeframe(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._dash_role_distribution_by_timeframe(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._dash_audit_trend_by_timeframe(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._dash_audit_categories_by_timeframe(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._dash_profile_requests_by_timeframe(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._dash_top_machines_by_timeframe(uuid, text) FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 9. Update `get_super_admin_dashboard()` with `analytics.byTimeframe`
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
  v_days int;
  v_today date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_logs int;
  v_rh numeric;
  v_ot numeric;
  v_bd int;
  v_audit_events int;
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

  FOREACH v_tf IN ARRAY ARRAY['1d', 'week', 'month', 'year'] LOOP
    v_days := public._dash_tf_days(v_tf);
    v_trend := public._dash_trend_by_timeframe(v_tf, NULL, NULL);
    v_fleet := public._dash_fleet_status_by_timeframe(v_tf);
    v_hist := public._dash_shift_duration_histogram(v_days, NULL, NULL);
    v_clients := public._dash_top_clients(v_days, 6);
    v_roles := public._dash_role_distribution_by_timeframe(v_tf);
    v_audit_trend := public._dash_audit_trend_by_timeframe(v_tf);
    v_audit_cats := public._dash_audit_categories_by_timeframe(v_tf);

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
        'summary', jsonb_build_object(
          'logs', v_logs,
          'runningHours', v_rh,
          'overtimeHours', v_ot,
          'breakdowns', v_bd,
          'fleetCount', COALESCE((SELECT SUM((el->>'value')::int) FROM jsonb_array_elements(v_fleet) el), 0),
          'shiftCount', COALESCE((SELECT SUM((el->>'count')::int) FROM jsonb_array_elements(v_hist) el), 0),
          'activeClients', COALESCE((SELECT COUNT(*) FROM jsonb_array_elements(v_clients) el WHERE (el->>'value')::numeric > 0), 0),
          'usersCount', COALESCE((SELECT SUM((el->>'value')::int) FROM jsonb_array_elements(v_roles) el), 0),
          'auditEvents', v_audit_events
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

-- -----------------------------------------------------------------------------
-- 10. Update `get_admin_dashboard()` with `analytics.byTimeframe`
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
  v_logs int;
  v_bd int;
  v_ot_entries int;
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

  FOREACH v_tf IN ARRAY ARRAY['1d', 'week', 'month', 'year'] LOOP
    v_days := public._dash_tf_days(v_tf);
    v_trend := public._dash_trend_by_timeframe(v_tf, NULL, NULL);
    v_fleet := public._dash_fleet_status_by_timeframe(v_tf);
    v_hist := public._dash_shift_duration_histogram(v_days, NULL, NULL);
    v_clients := public._dash_top_clients(v_days, 6);
    v_roles := public._dash_role_distribution_by_timeframe(v_tf);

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

    v_by_tf := jsonb_set(
      v_by_tf,
      ARRAY[v_tf],
      jsonb_build_object(
        'dailyTrend', v_trend,
        'fleetStatus', v_fleet,
        'shiftDurationHistogram', v_hist,
        'topClients', v_clients,
        'roleDistribution', v_roles,
        'summary', jsonb_build_object(
          'logs', v_logs,
          'breakdowns', v_bd,
          'overtimeEntries', v_ot_entries,
          'fleetCount', COALESCE((SELECT SUM((el->>'value')::int) FROM jsonb_array_elements(v_fleet) el), 0),
          'shiftCount', COALESCE((SELECT SUM((el->>'count')::int) FROM jsonb_array_elements(v_hist) el), 0),
          'activeClients', COALESCE((SELECT COUNT(*) FROM jsonb_array_elements(v_clients) el WHERE (el->>'value')::numeric > 0), 0),
          'usersCount', COALESCE((SELECT SUM((el->>'value')::int) FROM jsonb_array_elements(v_roles) el), 0)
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

-- -----------------------------------------------------------------------------
-- 11. Update `get_manager_dashboard()` with `analytics.byTimeframe`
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
  v_fleet_cnt int;
  v_rented_cnt int;
  v_spare_cnt int;
  v_bd_cnt int;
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
      ROUND(COALESCE(SUM(r.running_hours), 0), 1)
    INTO v_logs, v_rh
    FROM public.machine_day_rollups r
    WHERE r.log_date BETWEEN (v_today - (v_days - 1)) AND v_today;

    SELECT
      COALESCE(SUM((el->>'value')::int), 0),
      COALESCE(SUM((el->>'value')::int) FILTER (WHERE el->>'key' = 'rented'), 0),
      COALESCE(SUM((el->>'value')::int) FILTER (WHERE el->>'key' = 'spare'), 0),
      COALESCE(SUM((el->>'value')::int) FILTER (WHERE el->>'key' = 'breakdown'), 0)
    INTO v_fleet_cnt, v_rented_cnt, v_spare_cnt, v_bd_cnt
    FROM jsonb_array_elements(v_fleet) el;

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
          'fleetCount', v_fleet_cnt,
          'rentedMachines', v_rented_cnt,
          'spareMachines', v_spare_cnt,
          'breakdownMachines', v_bd_cnt,
          'rentPct', CASE WHEN v_fleet_cnt > 0 THEN ROUND((v_rented_cnt::numeric * 100.0) / v_fleet_cnt)::int ELSE 0 END,
          'shiftCount', COALESCE((SELECT SUM((el->>'count')::int) FROM jsonb_array_elements(v_hist) el), 0),
          'activeClients', COALESCE((SELECT COUNT(*) FROM jsonb_array_elements(v_clients) el WHERE (el->>'value')::numeric > 0), 0)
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

-- -----------------------------------------------------------------------------
-- 12. Update `get_supervisor_dashboard(p_supervisor_id uuid)` with `byTimeframe`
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
  v_analytics jsonb;
  v_by_tf jsonb := '{}'::jsonb;
  v_tf text;
  v_days int;
  v_trend jsonb;
  v_hist jsonb;
  v_top_machines jsonb;
  v_tf_submitted int;
  v_tf_pending int;
  v_tf_bd int;
  v_tf_ot int;
  v_tf_logs int;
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

  FOREACH v_tf IN ARRAY ARRAY['1d', 'week', 'month', 'year'] LOOP
    v_days := public._dash_tf_days(v_tf);
    v_trend := public._dash_trend_by_timeframe(v_tf, NULL, v_sid);
    v_hist := public._dash_shift_duration_histogram(v_days, NULL, v_sid);
    v_top_machines := public._dash_top_machines_by_timeframe(v_sid, v_tf);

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
    tf_logs AS (
      SELECT mhl.operator_id, mhl.is_breakdown, mhl.overtime_hours
      FROM public.machine_hour_logs mhl
      JOIN scoped_ops so ON so.id = mhl.operator_id
      WHERE mhl.log_date BETWEEN (v_today - (v_days - 1)) AND v_today
        AND COALESCE(mhl.is_active_slot, true) = true
    )
    SELECT
      COUNT(DISTINCT operator_id)::int,
      COUNT(*) FILTER (WHERE is_breakdown)::int,
      COUNT(*) FILTER (WHERE COALESCE(overtime_hours, 0) > 0)::int,
      COUNT(*)::int
    INTO v_tf_submitted, v_tf_bd, v_tf_ot, v_tf_logs
    FROM tf_logs;

    v_tf_pending := GREATEST(v_assigned_ops - v_tf_submitted, 0);

    v_by_tf := jsonb_set(
      v_by_tf,
      ARRAY[v_tf],
      jsonb_build_object(
        'dailyTrend', v_trend,
        'shiftCompliance', jsonb_build_array(
          jsonb_build_object('key', 'submitted', 'label', 'Submitted', 'value', v_tf_submitted, 'tone', 'success'),
          jsonb_build_object('key', 'pending',   'label', 'Pending',   'value', v_tf_pending,   'tone', 'warning')
        ),
        'shiftDurationHistogram', v_hist,
        'topMachines', v_top_machines,
        'summary', jsonb_build_object(
          'submitted', v_tf_submitted,
          'pending', v_tf_pending,
          'totalOperators', v_assigned_ops,
          'breakdowns', v_tf_bd,
          'overtimeEntries', v_tf_ot,
          'logs', v_tf_logs,
          'shiftCount', COALESCE((SELECT SUM((el->>'count')::int) FROM jsonb_array_elements(v_hist) el), 0),
          'activeMachines', COALESCE((SELECT COUNT(*) FROM jsonb_array_elements(v_top_machines) el WHERE (el->>'value')::numeric > 0), 0)
        )
      )
    );
  END LOOP;

  v_analytics := (v_by_tf->'month')
    || jsonb_build_object(
      'shiftCompliance', (v_by_tf->'1d'->'shiftCompliance'),
      'byTimeframe', v_by_tf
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
-- 13. Update `get_hr_dashboard()` with `analytics.byTimeframe`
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
  v_trend jsonb;
  v_roles jsonb;
  v_reqs jsonb;
  v_hist jsonb;
  v_logs int;
  v_active_ops int;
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

  FOREACH v_tf IN ARRAY ARRAY['1d', 'week', 'month', 'year'] LOOP
    v_days := public._dash_tf_days(v_tf);
    v_trend := public._dash_trend_by_timeframe(v_tf, NULL, NULL);
    v_roles := public._dash_role_distribution_by_timeframe(v_tf);
    v_reqs := public._dash_profile_requests_by_timeframe(v_tf);
    v_hist := public._dash_shift_duration_histogram(v_days, NULL, NULL);

    SELECT
      COALESCE(SUM(r.active_log_count), 0)::int,
      COUNT(DISTINCT r.operator_id) FILTER (WHERE r.active_log_count > 0 AND r.operator_id IS NOT NULL)::int
    INTO v_logs, v_active_ops
    FROM public.machine_day_rollups r
    WHERE r.log_date BETWEEN (v_today - (v_days - 1)) AND v_today;

    v_by_tf := jsonb_set(
      v_by_tf,
      ARRAY[v_tf],
      jsonb_build_object(
        'dailyAttendanceTrend', v_trend,
        'roleDistribution', v_roles,
        'profileRequestsBreakdown', v_reqs,
        'shiftDurationHistogram', v_hist,
        'summary', jsonb_build_object(
          'logs', v_logs,
          'activeOperators', v_active_ops,
          'usersCount', COALESCE((SELECT SUM((el->>'value')::int) FROM jsonb_array_elements(v_roles) el), 0),
          'pendingRequests', COALESCE((SELECT (el->>'value')::int FROM jsonb_array_elements(v_reqs) el WHERE el->>'key' = 'pending' LIMIT 1), 0),
          'totalRequests', COALESCE((SELECT SUM((el->>'value')::int) FROM jsonb_array_elements(v_reqs) el), 0),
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
    'openRoles', v_m.open_roles,
    'newApplications', v_m.new_applications,
    'alerts', v_alerts,
    'analytics', v_analytics
  );
END;
$function$;

-- -----------------------------------------------------------------------------
-- 14. Update `get_operator_dashboard(...)` with `analytics.byTimeframe`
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
  v_analytics jsonb;
  v_by_tf jsonb := '{}'::jsonb;
  v_tf text;
  v_days int;
  v_trend jsonb;
  v_hist jsonb;
  v_tf_logs int;
  v_tf_rh numeric;
  v_cov_sub int;
  v_cov_tot int;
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

  FOREACH v_tf IN ARRAY ARRAY['1d', 'week', 'month', 'year'] LOOP
    v_days := public._dash_tf_days(v_tf);
    v_trend := public._dash_trend_by_timeframe(v_tf, v_oid, NULL);
    v_hist := public._dash_shift_duration_histogram(v_days, v_oid, NULL);

    SELECT
      COALESCE(SUM(r.active_log_count), 0)::int,
      ROUND(COALESCE(SUM(r.running_hours), 0), 1)
    INTO v_tf_logs, v_tf_rh
    FROM public.machine_day_rollups r
    WHERE r.operator_id = v_oid
      AND r.log_date BETWEEN (v_today - (v_days - 1)) AND v_today;

    IF v_tf = '1d' THEN
      v_cov_sub := v_submitted_count;
      v_cov_tot := v_assigned_count;
    ELSE
      v_cov_sub := v_tf_logs;
      v_cov_tot := GREATEST(v_assigned_count * v_days, v_tf_logs);
    END IF;

    v_by_tf := jsonb_set(
      v_by_tf,
      ARRAY[v_tf],
      jsonb_build_object(
        'dailyTrend', v_trend,
        'shiftDurationHistogram', v_hist,
        'coverage', jsonb_build_object(
          'submitted', v_cov_sub,
          'pending', GREATEST(v_cov_tot - v_cov_sub, 0),
          'total', v_cov_tot,
          'runningHours', CASE WHEN v_tf = '1d' THEN ROUND(COALESCE(v_total_running_today, 0), 1) ELSE v_tf_rh END
        ),
        'summary', jsonb_build_object(
          'logs', v_tf_logs,
          'runningHours', CASE WHEN v_tf = '1d' THEN ROUND(COALESCE(v_total_running_today, 0), 1) ELSE v_tf_rh END,
          'shiftCount', COALESCE((SELECT SUM((el->>'count')::int) FROM jsonb_array_elements(v_hist) el), 0)
        )
      )
    );
  END LOOP;

  v_analytics := jsonb_build_object(
    'dailyTrend', (v_by_tf->'month'->'dailyTrend'),
    'shiftDurationHistogram', (v_by_tf->'month'->'shiftDurationHistogram'),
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

COMMIT;
