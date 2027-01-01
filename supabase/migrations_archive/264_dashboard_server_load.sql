-- Migration: 264_dashboard_server_load.sql
-- Purpose: cut the CPU and round-trip cost of the six native role dashboard RPCs.
--
-- Measured starting point (DEV, pg_stat_statements): one get_super_admin_dashboard() call
-- issued 6 separate count(*) statements, get_admin_dashboard() 7 (three of them full scans
-- of machine_hour_logs filtered only by log_date), get_hr_dashboard() 6 (two of which
-- re-scanned public.users) and get_supervisor_dashboard() 3 - two of them re-evaluating a
-- 3-branch operator-scope predicate with correlated EXISTS subqueries per candidate row.
--
-- What this migration does:
--
-- 7.1  Supervisor KPI correctness: the old `count(*) FILTER (WHERE mhl.id IS NOT NULL)`
--      over `users LEFT JOIN machine_hour_logs` counted LOG ROWS, not operators, so an
--      operator with three logs could make `submitted` exceed `assignedOperators` and the
--      pending count was then clamped to 0 with GREATEST(), hiding real pending work.
--      Now `submitted` is `count(DISTINCT operator_id)` and pending is exact.
-- 7.2  Statement collapse: every per-role body is now ONE statement. admin's three
--      machine_hour_logs passes became one pass with FILTER aggregates; hr's two users
--      scans became one; supervisor's two scope re-evaluations became one MATERIALIZED CTE.
-- 7.3  Operator roster: today's logs are materialised once per call and the per-assignment
--      LATERAL now probes that CTE instead of re-scanning machine_hour_logs per assignment.
--      The `shift ILIKE '%code%'` legacy predicate is kept verbatim - changing it would
--      change which shift is considered logged.
-- 7.4  Drop one proven-redundant index (exact duplicate column list and order).
-- 7.5  `p_include_alerts boolean DEFAULT true` on get_operator_dashboard(). The native
--      operator dashboard renders no AlertWidget (Feedback 3), so mobile passes false and
--      the server skips building the array; DEFAULT true keeps the web caller unchanged.
-- 7.6  Read model: public.dashboard_global_metrics (materialized view) holds the global
--      counts that four role dashboards share, refreshed by pg_cron every minute, so a
--      dashboard load reads one row instead of re-aggregating six tables. Chosen over
--      per-request caching because it removes the work for EVERY caller (web + mobile)
--      instead of only for the caller that happens to hit a warm cache. A refresh older
--      than 10 minutes (extension absent, job disabled, restore in progress) falls back to
--      the identical live statement, so numbers can never silently freeze.
--
-- Staleness budget: 5 minutes. Worst case here is 60 s (cron) + the caller's own cache.
-- No JSONB key, metric or alert changes.

BEGIN;

-- ---------------------------------------------------------------------
-- 7.6 Read model: one row of global dashboard counters, refreshed every minute.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.dashboard_global_metrics_live()
RETURNS TABLE (
  total_users int,
  active_machines int,
  total_machines int,
  rented_machines int,
  spare_machines int,
  breakdown_machines int,
  total_clients int,
  active_assignments int,
  today_logs int,
  today_hours numeric,
  today_breakdowns int,
  today_overtime int,
  audit_actions_today int,
  active_operators int,
  pending_profile_changes int,
  open_roles int,
  new_applications int
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
  -- Single statement: one pass over machines, one over machine_hour_logs, one over users.
  -- Every other counter is an index-assisted scalar subquery on a one-row result.
  WITH mh AS (
    SELECT
      (count(*))::int AS c_total,
      (count(*) FILTER (WHERE (health_status = 'active' OR status = 'active')
                          AND (status IS NULL OR status <> 'inactive')))::int AS c_active,
      (count(*) FILTER (WHERE status = 'rented'))::int AS c_rented,
      (count(*) FILTER (WHERE health_status = 'spare'))::int AS c_spare,
      (count(*) FILTER (WHERE health_status = 'breakdown'))::int AS c_breakdown
    FROM public.machines
  ),
  ld AS (
    SELECT
      (count(*))::int AS c_logs,
      COALESCE(sum(running_hours), 0) AS c_hours,
      (count(*) FILTER (WHERE is_breakdown))::int AS c_break,
      (count(*) FILTER (WHERE overtime_hours > 0))::int AS c_ot
    FROM public.machine_hour_logs
    WHERE log_date = CURRENT_DATE
  ),
  us AS (
    SELECT
      (count(*))::int AS c_active,
      (count(*) FILTER (WHERE role = 'operator'))::int AS c_operators
    FROM public.users
    WHERE status = 'active'
  )
  SELECT
    us.c_active,
    mh.c_active, mh.c_total, mh.c_rented, mh.c_spare, mh.c_breakdown,
    (SELECT (count(*))::int FROM public.clients WHERE status = 'active'),
    (SELECT (count(*))::int FROM public.operator_machine_assignments WHERE is_active = true),
    ld.c_logs, ld.c_hours, ld.c_break, ld.c_ot,
    (SELECT (count(*))::int FROM public.audit_logs WHERE created_at >= CURRENT_DATE::timestamptz),
    us.c_operators,
    (SELECT (count(*))::int FROM public.profile_change_requests WHERE status = 'pending'),
    (SELECT (count(*))::int FROM public.job_postings
      WHERE status = 'published' AND deleted_at IS NULL
        AND published_at <= now()
        AND (apply_by IS NULL OR apply_by >= CURRENT_DATE)),
    (SELECT (count(*))::int FROM public.job_applications WHERE status = 'new' AND deleted_at IS NULL)
  FROM mh, ld, us;
$fn$;

REVOKE ALL ON FUNCTION public.dashboard_global_metrics_live() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dashboard_global_metrics_live() TO service_role;

COMMENT ON FUNCTION public.dashboard_global_metrics_live() IS
  'Live single-statement global dashboard counters. Internal: feeds the read model and its staleness fallback.';

DROP MATERIALIZED VIEW IF EXISTS public.dashboard_global_metrics;

CREATE MATERIALIZED VIEW public.dashboard_global_metrics AS
  SELECT g.*, now() AS refreshed_at
  FROM public.dashboard_global_metrics_live() AS g
  WITH DATA;

REVOKE ALL ON public.dashboard_global_metrics FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.dashboard_global_metrics TO service_role;

COMMENT ON MATERIALIZED VIEW public.dashboard_global_metrics IS
  'Read model for the four global role dashboards. Refreshed every minute by pg_cron job dashboard_global_metrics_refresh.';

-- Idempotent scheduling: unschedule the previous incarnation, then schedule again.
DO $cron$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'dashboard_global_metrics_refresh') THEN
      PERFORM cron.unschedule('dashboard_global_metrics_refresh');
    END IF;
    PERFORM cron.schedule(
      'dashboard_global_metrics_refresh',
      '* * * * *',
      'REFRESH MATERIALIZED VIEW public.dashboard_global_metrics'
    );
  END IF;
END
$cron$;

-- ---------------------------------------------------------------------
-- 1. get_super_admin_dashboard(): 6 count statements -> 1 read-model read.
-- ---------------------------------------------------------------------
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
BEGIN
  -- Authorization gate (migration 263, preserved).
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
  -- Global counters come from the pg_cron read model; if it has not been refreshed for
  -- 10 minutes the identical live statement runs instead, so numbers never freeze.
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

  RETURN jsonb_build_object(
    'totalUsers', v_m.total_users,
    'activeMachines', v_m.active_machines,
    'totalClients', v_m.total_clients,
    'activeAssignments', v_m.active_assignments,
    'todayLogs', v_m.today_logs,
    'recentAuditActions', v_m.audit_actions_today,
    'alerts', v_alerts
  );
END;
$function$;

-- ---------------------------------------------------------------------
-- 2. get_admin_dashboard(): 7 statements -> 1. The three machine_hour_logs
--    passes (logs / breakdowns / overtime) are now one pass with FILTER.
-- ---------------------------------------------------------------------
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
BEGIN
  -- Authorization gate (migration 263, preserved).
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
  -- Global counters come from the pg_cron read model; if it has not been refreshed for
  -- 10 minutes the identical live statement runs instead, so numbers never freeze.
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
    'alerts', v_alerts
  );
END;
$function$;

-- ---------------------------------------------------------------------
-- 3. get_manager_dashboard(): 3 statements -> 1 read-model read.
-- ---------------------------------------------------------------------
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
BEGIN
  -- Authorization gate (migration 263, preserved).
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
  -- Global counters come from the pg_cron read model; if it has not been refreshed for
  -- 10 minutes the identical live statement runs instead, so numbers never freeze.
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
    'alerts', v_alerts
  );
END;
$function$;

-- ---------------------------------------------------------------------
-- 4. get_hr_dashboard(): 6 statements (two of them full public.users
--    scans) -> 1 read-model read.
-- ---------------------------------------------------------------------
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
BEGIN
  -- Authorization gate (migration 263, preserved).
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
  -- Global counters come from the pg_cron read model; if it has not been refreshed for
  -- 10 minutes the identical live statement runs instead, so numbers never freeze.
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

  RETURN jsonb_build_object(
    'totalEmployees', v_m.total_users,
    'activeOperators', v_m.active_operators,
    'pendingProfileChanges', v_m.pending_profile_changes,
    'todayLogsCount', v_m.today_logs,
    'openRoles', v_m.open_roles,
    'newApplications', v_m.new_applications,
    'alerts', v_alerts
  );
END;
$function$;

-- ---------------------------------------------------------------------
-- 5. get_supervisor_dashboard(): 7.1 correctness + 7.2 single statement.
--    The old submitted count counted LOG ROWS over a users LEFT JOIN
--    fan-out; it now counts DISTINCT operators who logged, so pending is
--    exact instead of GREATEST(assigned - rows, 0).
-- ---------------------------------------------------------------------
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
  v_assigned_machines int;
  v_assigned_ops int;
  v_submitted int;
  v_pending int;
  v_breakdowns int;
  v_overtime int;
  v_alerts jsonb := '[]'::jsonb;
  v_today date := CURRENT_DATE;
BEGIN
  -- Authorization gate (migration 263, preserved).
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

  -- IDOR guard: a non-admin caller may only read their own supervised scope.
  IF v_uid IS NOT NULL AND v_sid IS DISTINCT FROM v_uid AND v_role NOT IN ('super_admin','admin') THEN
    RAISE EXCEPTION 'get_supervisor_dashboard: caller may not read another supervisor''s scope'
      USING ERRCODE = '42501';
  END IF;

  -- One scope definition, materialised once, reused by all four counters.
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

  -- Pending = operators in scope who have not logged today (exact, never clamped).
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

  RETURN jsonb_build_object(
    'assignedMachines', v_assigned_machines,
    'assignedOperators', v_assigned_ops,
    'todayLogs', jsonb_build_object(
      'submitted', v_submitted,
      'pending', v_pending
    ),
    'breakdowns', v_breakdowns,
    'overtimeEntries', v_overtime,
    'alerts', v_alerts
  );
END;
$function$;

-- ---------------------------------------------------------------------
-- 6. get_operator_dashboard(): 7.3 single log scan + 7.5 alert opt-out.
--    p_include_alerts defaults to true so the web caller is unchanged;
--    the native operator card renders no AlertWidget (Feedback 3) and
--    passes false, so the server skips building the array entirely.
--    NOTE: adding a parameter creates a new overload, so the old
--    one-argument signature is dropped below to keep the call unambiguous.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_operator_dashboard(
  p_operator_id uuid DEFAULT NULL::uuid,
  p_include_alerts boolean DEFAULT true
)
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
  v_shift_start time;
  v_shift_end time;
  v_assigned_shifts jsonb := '[]'::jsonb;
  v_assigned_count int := 0;
  v_submitted_count int := 0;
  v_total_running_today numeric := 0;
  v_last_hmr numeric;
  v_has_log_today boolean := false;
  v_alerts jsonb := '[]'::jsonb;
  v_today date := CURRENT_DATE;
BEGIN
  -- Authorization gate (migration 263, preserved).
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

  -- IDOR guard: a non-admin caller may only read their own summary, unless
  -- they are recorded as that operator's supervisor.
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
      'alerts', '[]'::jsonb
    );
  END IF;

  -- One index probe, reused by the entry status and both alert branches below.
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

  IF v_machine_id IS NOT NULL THEN
    SELECT m.machine_id, m.model, m.serial_number, m.client_id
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
      INTO v_client_name, v_client_site
      FROM public.clients c WHERE c.id = v_client_id;
    END IF;

    -- 7.3: today's logs are read ONCE into a materialised CTE; each assignment then
    -- probes that CTE instead of re-scanning machine_hour_logs. The legacy
    -- `shift ILIKE '%code%'` fallback is kept verbatim - it decides which log counts
    -- as this shift's entry, so changing it would change the KPI.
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
        COALESCE(sc.name, 'Shift ' || oma.shift_code) AS shift_name,
        to_char(COALESCE(oma.shift_start_time, sc.start_time), 'HH12:MI AM') AS formatted_start,
        to_char(COALESCE(oma.shift_end_time, sc.end_time), 'HH12:MI AM') AS formatted_end,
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
            t.shift_code = oma.shift_code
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
        'site', COALESCE(v_client_site, '')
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
    'alerts', CASE WHEN p_include_alerts THEN v_alerts ELSE '[]'::jsonb END
  );
END;
$function$;

-- ---------------------------------------------------------------------
-- 7.4 Drop one proven-redundant index.
--
-- idx_machine_hour_logs_operator_logdate is btree (operator_id, log_date): the same
-- columns, the same order and the same operator class as idx_mhl_operator_log_date.
-- DEV evidence at the time of writing: the duplicate had 5 idx_scan / 168 kB and the
-- survivor 563 idx_scan / 208 kB, so every plan that used the duplicate can use the
-- survivor unchanged. No migration references the dropped name except its own CREATE
-- in 088, and nothing declares it UNIQUE or backs a constraint with it.
--
-- Deliberately NOT dropped, and reported instead:
--   * idx_mhl_remarks_trgm / idx_mhl_location_trgm / users_*_trgm - 0 scans in this
--     window but they serve ILIKE search from the UI, not the dashboards.
--   * uq_machine_hour_logs_* and idx_mhl_assignment_log_date_unique - they back
--     UNIQUE constraints; dropping them would remove an invariant, not save a scan.
--   * idx_mhl_operator_date_created - 0-scan-ish but it uniquely serves
--     ORDER BY log_date DESC, created_at DESC for the Last HMR lookup.
-- ---------------------------------------------------------------------
DROP INDEX IF EXISTS public.idx_machine_hour_logs_operator_logdate;

-- ---------------------------------------------------------------------
-- ACLs.
-- ---------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.get_super_admin_dashboard() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_admin_dashboard() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_manager_dashboard() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_supervisor_dashboard(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_hr_dashboard() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_operator_dashboard(uuid, boolean) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.get_super_admin_dashboard() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_admin_dashboard() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_manager_dashboard() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_supervisor_dashboard(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_hr_dashboard() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_operator_dashboard(uuid, boolean) TO authenticated, service_role;

-- The one-argument overload must go, otherwise `rpc('get_operator_dashboard')` is
-- ambiguous between (uuid) and (uuid, boolean DEFAULT true).
DROP FUNCTION IF EXISTS public.get_operator_dashboard(uuid);

COMMENT ON FUNCTION public.get_operator_dashboard(uuid, boolean) IS
  'Role-guarded operator dashboard. p_include_alerts=false skips alert construction for callers that render no alert widget.';

COMMIT;
