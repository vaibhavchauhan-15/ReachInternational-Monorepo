-- =============================================================================
-- Migration 289: Supervisor Role Dashboard Analytics (`fleetStatus`, `topOperators`, `agedPending`)
-- =============================================================================
-- Extends `get_supervisor_dashboard(uuid)` with:
--   1. `_dash_supervisor_fleet_status_by_timeframe(uuid, text)`
--   2. `_dash_supervisor_top_operators_by_timeframe(uuid, text, int)`
--   3. `_dash_supervisor_aged_pending(uuid)`
--   4. Enriched `summary` fields (`runningHours`, `assistedEntries`, `conflicts`,
--      `agedPending`, `fleetCount`, `activeOperatorsCount`)
--
-- Security: private `_dash_*` helpers are STABLE SECURITY DEFINER with pinned
-- search_path and EXECUTE revoked from PUBLIC, anon, and authenticated.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Private Helper: Supervised Fleet Health & Status by Timeframe
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._dash_supervisor_fleet_status_by_timeframe(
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
    SELECT m.id, m.status, m.health_status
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
  period_bd AS (
    SELECT
      r.machine_id,
      COALESCE(SUM(r.breakdown_count), 0)::int AS bd_count
    FROM public.machine_day_rollups r, bounds b
    WHERE r.log_date BETWEEN b.start_date AND b.end_date
      AND r.machine_id IN (SELECT id FROM scoped_machines)
    GROUP BY r.machine_id
  ),
  counts AS (
    SELECT
      CASE
        WHEN sm.health_status = 'breakdown' OR COALESCE(pb.bd_count, 0) > 0 THEN 'breakdown'
        WHEN sm.health_status = 'under_maintenance' THEN 'maintenance'
        WHEN sm.health_status = 'spare' THEN 'spare'
        WHEN sm.status = 'rented' THEN 'rented'
        WHEN sm.status = 'inactive' THEN 'inactive'
        ELSE 'available'
      END AS status_key,
      COUNT(*)::int AS cnt
    FROM scoped_machines sm
    LEFT JOIN period_bd pb ON pb.machine_id = sm.id
    GROUP BY 1
  ),
  meta(status_key, label, tone, sort_ord) AS (
    VALUES
      ('rented',      'On Rent',      'success', 1),
      ('available',   'Available',    'info',    2),
      ('spare',       'Spare / Idle', 'warning', 3),
      ('breakdown',   'Breakdown',    'error',   4),
      ('maintenance', 'Maintenance',  'violet',  5),
      ('inactive',    'Inactive',     'neutral', 6)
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
-- 2. Private Helper: Top Team Operators by Running Hours
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._dash_supervisor_top_operators_by_timeframe(
  p_supervisor_id uuid,
  p_tf text DEFAULT 'month',
  p_limit int DEFAULT 6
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
  scoped_ops AS (
    SELECT u.id, u.full_name
    FROM public.users u
    WHERE u.role = 'operator'
      AND u.status = 'active'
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
  op_hours AS (
    SELECT
      so.id::text AS key,
      COALESCE(NULLIF(trim(so.full_name), ''), 'Operator') AS label,
      ROUND(COALESCE(SUM(r.running_hours), 0), 1) AS value,
      COALESCE(SUM(r.active_log_count), 0)::int AS secondary_value
    FROM scoped_ops so
    CROSS JOIN bounds b
    LEFT JOIN public.machine_day_rollups r
      ON r.operator_id = so.id
     AND r.log_date BETWEEN b.start_date AND b.end_date
    GROUP BY so.id, so.full_name
    ORDER BY value DESC, label ASC
    LIMIT GREATEST(p_limit, 1)
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'key', oh.key,
        'label', oh.label,
        'value', oh.value,
        'secondaryValue', oh.secondary_value,
        'tone', CASE WHEN oh.value > 0 THEN 'primary' ELSE 'neutral' END
      )
    ),
    '[]'::jsonb
  )
  FROM op_hours oh;
$function$;

-- -----------------------------------------------------------------------------
-- 3. Private Helper: Aged Pending Operators (>= 3 Days Without Logs, SUP1)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._dash_supervisor_aged_pending(p_supervisor_id uuid)
RETURNS int
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  WITH today_ist AS (
    SELECT (NOW() AT TIME ZONE 'Asia/Kolkata')::date AS d
  ),
  scoped_ops AS (
    SELECT u.id
    FROM public.users u
    WHERE u.role = 'operator'
      AND u.status = 'active'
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
  )
  SELECT COUNT(*)::int
  FROM scoped_ops so
  CROSS JOIN today_ist t
  WHERE EXISTS (
    SELECT 1
    FROM public.operator_machine_assignments oma
    WHERE oma.operator_id = so.id
      AND oma.is_active = true
      AND oma.valid_from <= (t.d - 2)
      AND (oma.valid_to IS NULL OR oma.valid_to >= t.d)
  )
  AND NOT EXISTS (
    SELECT 1
    FROM public.machine_hour_logs mhl
    WHERE mhl.operator_id = so.id
      AND mhl.log_date BETWEEN (t.d - 2) AND t.d
      AND COALESCE(mhl.is_active_slot, true) = true
  );
$function$;

REVOKE ALL ON FUNCTION public._dash_supervisor_fleet_status_by_timeframe(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._dash_supervisor_top_operators_by_timeframe(uuid, text, int) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._dash_supervisor_aged_pending(uuid) FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 4. Update `get_supervisor_dashboard(p_supervisor_id uuid)`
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
  v_aged_pending int := 0;
  v_alerts jsonb := '[]'::jsonb;
  v_today date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_analytics jsonb;
  v_by_tf jsonb := '{}'::jsonb;
  v_tf text;
  v_days int;
  v_trend jsonb;
  v_hist jsonb;
  v_top_machines jsonb;
  v_fleet_status jsonb;
  v_top_operators jsonb;
  v_tf_submitted int;
  v_tf_pending int;
  v_tf_bd int;
  v_tf_ot int;
  v_tf_logs int;
  v_tf_rh numeric;
  v_tf_assisted int;
  v_tf_conflicts int;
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
  v_aged_pending := public._dash_supervisor_aged_pending(v_sid);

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
    v_fleet_status := public._dash_supervisor_fleet_status_by_timeframe(v_sid, v_tf);
    v_top_operators := public._dash_supervisor_top_operators_by_timeframe(v_sid, v_tf, 6);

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
      SELECT
        mhl.operator_id,
        mhl.is_breakdown,
        mhl.overtime_hours,
        mhl.running_hours,
        mhl.entry_source,
        mhl.conflict_flag
      FROM public.machine_hour_logs mhl
      JOIN scoped_ops so ON so.id = mhl.operator_id
      WHERE mhl.log_date BETWEEN (v_today - (v_days - 1)) AND v_today
        AND COALESCE(mhl.is_active_slot, true) = true
    )
    SELECT
      COUNT(DISTINCT operator_id)::int,
      COUNT(*) FILTER (WHERE is_breakdown)::int,
      COUNT(*) FILTER (WHERE COALESCE(overtime_hours, 0) > 0)::int,
      COUNT(*)::int,
      ROUND(COALESCE(SUM(running_hours), 0), 1),
      COUNT(*) FILTER (WHERE entry_source = 'supervisor')::int,
      COUNT(*) FILTER (WHERE COALESCE(conflict_flag, false))::int
    INTO v_tf_submitted, v_tf_bd, v_tf_ot, v_tf_logs, v_tf_rh, v_tf_assisted, v_tf_conflicts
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
        'fleetStatus', v_fleet_status,
        'topOperators', v_top_operators,
        'summary', jsonb_build_object(
          'submitted', v_tf_submitted,
          'pending', v_tf_pending,
          'totalOperators', v_assigned_ops,
          'breakdowns', v_tf_bd,
          'overtimeEntries', v_tf_ot,
          'logs', v_tf_logs,
          'runningHours', v_tf_rh,
          'assistedEntries', v_tf_assisted,
          'conflicts', v_tf_conflicts,
          'agedPending', v_aged_pending,
          'fleetCount', COALESCE((SELECT SUM((el->>'value')::int) FROM jsonb_array_elements(v_fleet_status) el), 0),
          'activeOperatorsCount', COALESCE((SELECT COUNT(*) FROM jsonb_array_elements(v_top_operators) el WHERE (el->>'value')::numeric > 0), 0),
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

COMMIT;
