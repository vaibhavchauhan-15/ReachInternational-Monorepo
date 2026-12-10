-- =============================================================================
-- Migration 288: Operator Role Dashboard Analytics (`shiftMix`, `pending7d`)
-- =============================================================================
-- Extends `get_operator_dashboard(uuid, boolean)` with:
--   1. `_dash_operator_7d_pending(uuid)` — 7-day rolling IST pending shift count
--   2. `_dash_operator_shift_mix_by_timeframe(uuid, text)` — mutually exclusive
--      shift outcome breakdown (`normal`, `overtime`, `standby`, `breakdown`)
--   3. Enriched `summary` & `week` coverage fields (`normalHours`, `overtimeHours`,
--      `breakdowns`, `standbyEntries`, `daysLogged`, `pending7d`)
--
-- Security: private `_dash_*` helpers are STABLE SECURITY DEFINER with pinned
-- search_path and EXECUTE revoked from PUBLIC, anon, and authenticated.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Private Helper: 7-Day Rolling Window Pending Shifts (IST)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._dash_operator_7d_pending(p_operator_id uuid)
RETURNS int
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  WITH days AS (
    SELECT generate_series(
      (NOW() AT TIME ZONE 'Asia/Kolkata')::date - 6,
      (NOW() AT TIME ZONE 'Asia/Kolkata')::date,
      interval '1 day'
    )::date AS d
  ),
  expected_slots AS (
    SELECT
      d.d AS log_date,
      oma.machine_id,
      oma.shift_code
    FROM days d
    JOIN public.operator_machine_assignments oma
      ON oma.operator_id = p_operator_id
     AND oma.is_active = true
     AND oma.valid_from <= d.d
     AND (oma.valid_to IS NULL OR oma.valid_to >= d.d)
  )
  SELECT COUNT(*)::int
  FROM expected_slots es
  WHERE NOT EXISTS (
    SELECT 1
    FROM public.machine_hour_logs mhl
    WHERE mhl.operator_id = p_operator_id
      AND mhl.log_date = es.log_date
      AND mhl.machine_id = es.machine_id
      AND COALESCE(mhl.is_active_slot, true) = true
      AND (
        es.shift_code IS NULL
        OR mhl.shift_code = es.shift_code
        OR mhl.shift ILIKE '%' || es.shift_code || '%'
      )
  );
$function$;

-- -----------------------------------------------------------------------------
-- 2. Private Helper: Operator Shift Mix Composition by Timeframe
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._dash_operator_shift_mix_by_timeframe(
  p_operator_id uuid,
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
  counts AS (
    SELECT
      CASE
        WHEN mhl.is_breakdown THEN 'breakdown'
        WHEN COALESCE(mhl.is_standby, false) THEN 'standby'
        WHEN COALESCE(mhl.overtime_hours, 0) > 0 THEN 'overtime'
        ELSE 'normal'
      END AS mix_key,
      COUNT(*)::int AS cnt
    FROM public.machine_hour_logs mhl, bounds b
    WHERE mhl.operator_id = p_operator_id
      AND mhl.log_date BETWEEN b.start_date AND b.end_date
      AND COALESCE(mhl.is_active_slot, true) = true
    GROUP BY 1
  ),
  meta(mix_key, label, tone, sort_ord) AS (
    VALUES
      ('normal',    'Normal Shift', 'success', 1),
      ('overtime',  'Overtime',     'info',    2),
      ('standby',   'Standby',      'warning', 3),
      ('breakdown', 'Breakdown',    'error',   4)
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'key', m.mix_key,
        'label', m.label,
        'value', COALESCE(c.cnt, 0),
        'tone', m.tone
      )
      ORDER BY m.sort_ord
    ) FILTER (WHERE COALESCE(c.cnt, 0) > 0),
    '[]'::jsonb
  )
  FROM meta m
  LEFT JOIN counts c ON c.mix_key = m.mix_key;
$function$;

REVOKE ALL ON FUNCTION public._dash_operator_7d_pending(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._dash_operator_shift_mix_by_timeframe(uuid, text) FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 3. Update `get_operator_dashboard(uuid, boolean)`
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
  v_shift_mix jsonb;
  v_pending_7d int := 0;
  v_tf_logs int;
  v_tf_rh numeric;
  v_tf_normal_h numeric;
  v_tf_ot_h numeric;
  v_tf_bd int;
  v_tf_sb int;
  v_tf_days_logged int;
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

  v_pending_7d := public._dash_operator_7d_pending(v_oid);

  FOREACH v_tf IN ARRAY ARRAY['1d', 'week', 'month', 'year'] LOOP
    v_days := public._dash_tf_days(v_tf);
    v_trend := public._dash_trend_by_timeframe(v_tf, v_oid, NULL);
    v_hist := public._dash_shift_duration_histogram(v_days, v_oid, NULL);
    v_shift_mix := public._dash_operator_shift_mix_by_timeframe(v_oid, v_tf);

    SELECT
      COUNT(*)::int,
      ROUND(COALESCE(SUM(mhl.running_hours), 0), 1),
      ROUND(GREATEST(COALESCE(SUM(mhl.running_hours), 0) - COALESCE(SUM(mhl.overtime_hours), 0), 0), 1),
      ROUND(COALESCE(SUM(mhl.overtime_hours), 0), 1),
      COUNT(*) FILTER (WHERE mhl.is_breakdown)::int,
      COUNT(*) FILTER (WHERE COALESCE(mhl.is_standby, false))::int,
      COUNT(DISTINCT mhl.log_date)::int
    INTO v_tf_logs, v_tf_rh, v_tf_normal_h, v_tf_ot_h, v_tf_bd, v_tf_sb, v_tf_days_logged
    FROM public.machine_hour_logs mhl
    WHERE mhl.operator_id = v_oid
      AND mhl.log_date BETWEEN (v_today - (v_days - 1)) AND v_today
      AND COALESCE(mhl.is_active_slot, true) = true;

    IF v_tf = '1d' THEN
      v_cov_sub := v_submitted_count;
      v_cov_tot := v_assigned_count;
    ELSIF v_tf = 'week' THEN
      v_cov_sub := v_tf_logs;
      v_cov_tot := GREATEST(v_tf_logs + v_pending_7d, v_assigned_count);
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
        'shiftMix', v_shift_mix,
        'coverage', jsonb_build_object(
          'submitted', v_cov_sub,
          'pending', CASE WHEN v_tf = 'week' THEN v_pending_7d ELSE GREATEST(v_cov_tot - v_cov_sub, 0) END,
          'total', v_cov_tot,
          'runningHours', CASE WHEN v_tf = '1d' THEN ROUND(COALESCE(v_total_running_today, 0), 1) ELSE v_tf_rh END
        ),
        'summary', jsonb_build_object(
          'logs', v_tf_logs,
          'runningHours', CASE WHEN v_tf = '1d' THEN ROUND(COALESCE(v_total_running_today, 0), 1) ELSE v_tf_rh END,
          'normalHours', v_tf_normal_h,
          'overtimeHours', v_tf_ot_h,
          'breakdowns', v_tf_bd,
          'standbyEntries', v_tf_sb,
          'daysLogged', v_tf_days_logged,
          'pending7d', v_pending_7d,
          'shiftCount', COALESCE((SELECT SUM((el->>'count')::int) FROM jsonb_array_elements(v_hist) el), 0)
        )
      )
    );
  END LOOP;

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

COMMIT;
