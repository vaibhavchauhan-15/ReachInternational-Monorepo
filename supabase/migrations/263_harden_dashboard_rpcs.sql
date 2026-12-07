-- Migration: 263_harden_dashboard_rpcs.sql
-- Purpose: close the BOLA / IDOR hole on the six native role dashboard RPCs.
--
-- Before this migration every public.get_*_dashboard() function was SECURITY DEFINER,
-- granted to `authenticated` AND `anon`, and trusted the uuid it was handed:
--
--   * get_super_admin_dashboard()        -> platform-wide staff / fleet / audit counts
--   * get_admin_dashboard()              -> fleet-wide operational counts
--   * get_manager_dashboard()            -> fleet-wide machine + log aggregates
--   * get_supervisor_dashboard(uuid)     -> ANY supervisor's team scope (id taken from arg)
--   * get_hr_dashboard()                 -> org-wide headcount + hiring funnel
--   * get_operator_dashboard(uuid)       -> ANY operator's machine, client, meters, shifts
--
-- Because the bodies run as the definer they bypass RLS, so any logged-in user (and any
-- caller holding nothing but the anon key) could read every role's dashboard, and any
-- supervisor or operator could enumerate their peers by passing someone else's uuid.
--
-- What this migration does (one behaviour-preserving wrapper-free rewrite per function):
--
--   1. Resolve the caller from the JWT: v_uid := auth.uid(), v_role := users.role.
--   2. Deny by default with ERRCODE 42501 (insufficient_privilege -> HTTP 403) when the
--      resolved role is not in that function's allow-list.
--   3. For the two uuid-taking functions, enforce ownership: a non-admin caller may only
--      read their own id, or an operator they are recorded as supervising.
--   4. Leave trusted server-side callers untouched. service_role (the web DAL) and a direct
--      DB session with no JWT at all carry no end-user identity; both keep working, which
--      is what keeps `apps/web` byte-for-byte behaviourally identical.
--
-- Allow-lists are derived from packages/permissions/src/matrix.ts, not invented:
--   super_admin/admin/manager/supervisor/hr/operator are CANONICAL_ROLES, and each list
--   below is the set of roles that hold the permission family the numbers expose:
--     super_admin  -> super_admin, admin            (audit.view + user.view, i.e. is_admin())
--     admin        -> super_admin, admin            (same admin tier)
--     manager      -> super_admin, admin, manager   (machine.fleet_view + operator.view)
--     supervisor   -> + supervisor                  (operator.view + operator.log_approve)
--     hr           -> super_admin, admin, hr        (employee.view + hiring.*)
--     operator     -> all six roles hold operator.view; the ownership check below narrows
--                     a non-admin caller to themself or an operator they supervise.
--
-- No JSONB key, no metric, no alert and no signature changes. Idempotent: CREATE OR
-- REPLACE FUNCTION plus re-issued ACLs.

BEGIN;
-- ---------------------------------------------------------------------
-- 1. get_super_admin_dashboard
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
  v_total_users     int;
  v_active_machines int;
  v_total_clients   int;
  v_active_assign   int;
  v_today_logs      int;
  v_audit_actions   int;
  v_alerts          jsonb := '[]'::jsonb;
  v_today           date := CURRENT_DATE;
BEGIN
  -- Authorization gate (deny-by-default). Trusted server-side callers
  -- (service_role, or a direct DB session with no JWT) carry no end-user
  -- identity and are allowed through unchanged.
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
  SELECT count(*) INTO v_total_users
  FROM public.users WHERE status = 'active';

  SELECT count(*) INTO v_active_machines
  FROM public.machines
  WHERE (health_status = 'active' OR status = 'active')
    AND (status IS NULL OR status != 'inactive');

  SELECT count(*) INTO v_total_clients
  FROM public.clients WHERE status = 'active';

  SELECT count(*) INTO v_active_assign
  FROM public.operator_machine_assignments WHERE is_active = true;

  SELECT count(*) INTO v_today_logs
  FROM public.machine_hour_logs WHERE log_date = v_today;

  SELECT count(*) INTO v_audit_actions
  FROM public.audit_logs WHERE created_at >= v_today::timestamptz;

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
    'totalUsers',          v_total_users,
    'activeMachines',      v_active_machines,
    'totalClients',        v_total_clients,
    'activeAssignments',   v_active_assign,
    'todayLogs',           v_today_logs,
    'recentAuditActions',  v_audit_actions,
    'alerts',              v_alerts
  );
END;
$function$;


-- ---------------------------------------------------------------------
-- 2. get_admin_dashboard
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
  v_total_machines  int;
  v_active_users    int;
  v_total_clients   int;
  v_active_assign   int;
  v_today_logs      int;
  v_breakdowns      int;
  v_overtime        int;
  v_alerts          jsonb := '[]'::jsonb;
  v_today           date := CURRENT_DATE;
BEGIN
  -- Authorization gate (deny-by-default). Trusted server-side callers
  -- (service_role, or a direct DB session with no JWT) carry no end-user
  -- identity and are allowed through unchanged.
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
  SELECT count(*) INTO v_total_machines
  FROM public.machines;

  SELECT count(*) INTO v_active_users
  FROM public.users WHERE status = 'active';

  SELECT count(*) INTO v_total_clients
  FROM public.clients WHERE status = 'active';

  SELECT count(*) INTO v_active_assign
  FROM public.operator_machine_assignments WHERE is_active = true;

  SELECT count(*) INTO v_today_logs
  FROM public.machine_hour_logs WHERE log_date = v_today;

  SELECT count(*) INTO v_breakdowns
  FROM public.machine_hour_logs
  WHERE log_date = v_today AND is_breakdown = true;

  SELECT count(*) INTO v_overtime
  FROM public.machine_hour_logs
  WHERE log_date = v_today AND overtime_hours > 0;

  IF v_breakdowns > 0 THEN
    v_alerts := v_alerts || jsonb_build_object(
      'id', 'active-breakdowns',
      'severity', 'critical',
      'title', format('%s machine breakdown(s) reported today', v_breakdowns),
      'description', 'Inspect operations logs to view breakdown details and technician notes.',
      'actionUrl', '/operations?tab=logs'
    );
  END IF;

  IF v_overtime > 0 THEN
    v_alerts := v_alerts || jsonb_build_object(
      'id', 'today-overtime',
      'severity', 'info',
      'title', format('%s overtime shift entry(ies) today', v_overtime),
      'description', 'Overtime running hours recorded on site.',
      'actionUrl', '/operations?tab=logs'
    );
  END IF;

  RETURN jsonb_build_object(
    'totalMachines',     v_total_machines,
    'activeUsers',       v_active_users,
    'totalClients',      v_total_clients,
    'activeAssignments', v_active_assign,
    'todayLogs',         v_today_logs,
    'operationalKpis',   jsonb_build_object(
      'breakdowns',       v_breakdowns,
      'overlappingLogs',  0,
      'overtimeEntries',  v_overtime,
      'incompleteEntries', 0
    ),
    'alerts',            v_alerts
  );
END;
$function$;


-- ---------------------------------------------------------------------
-- 3. get_manager_dashboard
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
  v_total      int;
  v_active     int;
  v_rented     int;
  v_spare      int;
  v_breakdown  int;
  v_today_logs int;
  v_today_hrs  numeric;
  v_active_assign int;
  v_alerts     jsonb := '[]'::jsonb;
  v_today      date := CURRENT_DATE;
BEGIN
  -- Authorization gate (deny-by-default). Trusted server-side callers
  -- (service_role, or a direct DB session with no JWT) carry no end-user
  -- identity and are allowed through unchanged.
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
  -- Machine utilization breakdown
  SELECT
    count(*),
    count(*) FILTER (WHERE (health_status = 'active' OR status = 'active') AND (status IS NULL OR status != 'inactive')),
    count(*) FILTER (WHERE status = 'rented'),
    count(*) FILTER (WHERE health_status = 'spare'),
    count(*) FILTER (WHERE health_status = 'breakdown')
  INTO v_total, v_active, v_rented, v_spare, v_breakdown
  FROM public.machines;

  -- Today's operations
  SELECT count(*), COALESCE(sum(running_hours), 0)
  INTO v_today_logs, v_today_hrs
  FROM public.machine_hour_logs WHERE log_date = v_today;

  SELECT count(*) INTO v_active_assign
  FROM public.operator_machine_assignments WHERE is_active = true;

  IF v_breakdown > 0 THEN
    v_alerts := v_alerts || jsonb_build_object(
      'id', 'manager-breakdowns',
      'severity', 'critical',
      'title', format('%s machine(s) in breakdown state', v_breakdown),
      'description', 'Requires operational inspection and maintenance assignment.',
      'actionUrl', '/machines'
    );
  END IF;

  RETURN jsonb_build_object(
    'machineUtilization', jsonb_build_object(
      'total',     v_total,
      'active',    v_active,
      'rented',    v_rented,
      'spare',     v_spare,
      'breakdown', v_breakdown
    ),
    'operationsToday', jsonb_build_object(
      'totalLogs',  v_today_logs,
      'totalHours', round(v_today_hrs, 1)
    ),
    'activeAssignments', v_active_assign,
    'alerts',            v_alerts
  );
END;
$function$;


-- ---------------------------------------------------------------------
-- 4. get_hr_dashboard
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_hr_dashboard()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_uid uuid;
  v_role text;
  v_total_employees      int;
  v_active_operators     int;
  v_pending_changes      int;
  v_today_logs           int;
  v_open_roles           int;
  v_new_applications     int;
  v_alerts               jsonb := '[]'::jsonb;
  v_today                date := CURRENT_DATE;
begin
  -- Authorization gate (deny-by-default). Trusted server-side callers
  -- (service_role, or a direct DB session with no JWT) carry no end-user
  -- identity and are allowed through unchanged.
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
  select count(*) into v_total_employees
  from public.users where status = 'active';

  select count(*) into v_active_operators
  from public.users where role = 'operator' and status = 'active';

  select count(*) into v_pending_changes
  from public.profile_change_requests where status = 'pending';

  select count(*) into v_today_logs
  from public.machine_hour_logs where log_date = v_today;

  select count(*) into v_open_roles
  from public.job_postings
  where status = 'published' and deleted_at is null
    and published_at <= now()
    and (apply_by is null or apply_by >= v_today);

  select count(*) into v_new_applications
  from public.job_applications
  where status = 'new' and deleted_at is null;

  if v_pending_changes > 0 then
    v_alerts := v_alerts || jsonb_build_object(
      'id', 'pending-profile-requests',
      'severity', 'warning',
      'title', format('%s pending profile change request(s)', v_pending_changes),
      'description', 'Staff requested updates to personal information or documents.',
      'actionUrl', '/users'
    );
  end if;

  return jsonb_build_object(
    'totalEmployees',       v_total_employees,
    'activeOperators',      v_active_operators,
    'pendingProfileChanges', v_pending_changes,
    'todayLogsCount',       v_today_logs,
    'openRoles',            v_open_roles,
    'newApplications',      v_new_applications,
    'alerts',               v_alerts
  );
end;
$function$;


-- ---------------------------------------------------------------------
-- 5. get_supervisor_dashboard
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
  v_sid               uuid;
  v_assigned_machines int;
  v_assigned_ops      int;
  v_submitted         int;
  v_pending           int;
  v_breakdowns        int;
  v_overtime          int;
  v_alerts            jsonb := '[]'::jsonb;
  v_today             date := CURRENT_DATE;
BEGIN
  -- Authorization gate (deny-by-default). Trusted server-side callers
  -- (service_role, or a direct DB session with no JWT) carry no end-user
  -- identity and are allowed through unchanged.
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


  -- Machines supervised by this supervisor (direct machine assignment or inherited via client_supervisors)
  SELECT count(*) INTO v_assigned_machines
  FROM public.machines m
  WHERE m.current_supervisor_id = v_sid
     OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[v_sid])
     OR (
       m.client_id IS NOT NULL
       AND EXISTS (
         SELECT 1 FROM public.client_supervisors cs
         WHERE cs.client_id = m.client_id AND cs.supervisor_id = v_sid
       )
     );

  -- Operators assigned to this supervisor (via users.supervisor_id, user_supervisors junction, or active deployments on supervised client machines)
  SELECT count(*) INTO v_assigned_ops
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
    );

  -- Today's logs from supervised operators
  SELECT
    count(*) FILTER (WHERE mhl.id IS NOT NULL),
    count(*) FILTER (WHERE mhl.is_breakdown = true),
    count(*) FILTER (WHERE mhl.overtime_hours > 0)
  INTO v_submitted, v_breakdowns, v_overtime
  FROM public.users u
  LEFT JOIN public.machine_hour_logs mhl
    ON mhl.operator_id = u.id AND mhl.log_date = v_today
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
    );

  -- Pending = assigned operators minus those who submitted today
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
    'assignedMachines',  v_assigned_machines,
    'assignedOperators', v_assigned_ops,
    'todayLogs', jsonb_build_object(
      'submitted', v_submitted,
      'pending',   v_pending
    ),
    'breakdowns',      v_breakdowns,
    'overtimeEntries', v_overtime,
    'alerts',          v_alerts
  );
END;
$function$;


-- ---------------------------------------------------------------------
-- 6. get_operator_dashboard
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_operator_dashboard(p_operator_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid;
  v_role text;
  v_oid                   uuid;
  v_op_name               text;
  v_machine_id            uuid;
  v_machine_code          text;
  v_machine_model         text;
  v_machine_serial        text;
  v_client_id             uuid;
  v_client_name           text;
  v_client_site           text;
  v_shift_start           time;
  v_shift_end             time;
  v_assigned_shifts       jsonb := '[]'::jsonb;
  v_assigned_count        int := 0;
  v_submitted_count       int := 0;
  v_total_running_today   numeric := 0;
  v_last_hmr              numeric;
  v_alerts                jsonb := '[]'::jsonb;
  v_today                 date := CURRENT_DATE;
BEGIN
  -- Authorization gate (deny-by-default). Trusted server-side callers
  -- (service_role, or a direct DB session with no JWT) carry no end-user
  -- identity and are allowed through unchanged.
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
      COUNT(*)::int,
      COUNT(*) FILTER (WHERE shift_roster.today_log_id IS NOT NULL)::int,
      COALESCE(SUM(shift_roster.today_running_hours), 0)::numeric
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
        SELECT mhl.id, mhl.running_hours, mhl.end_meter
        FROM public.machine_hour_logs mhl
        WHERE mhl.operator_id = v_oid
          AND mhl.machine_id = v_machine_id
          AND mhl.log_date = v_today
          AND (
            mhl.shift_code = oma.shift_code
            OR mhl.shift ILIKE '%' || oma.shift_code || '%'
          )
        ORDER BY mhl.created_at DESC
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
    IF EXISTS(SELECT 1 FROM public.machine_hour_logs WHERE operator_id = v_oid AND log_date = v_today) THEN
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
        WHEN v_assigned_count = 0 AND EXISTS(SELECT 1 FROM public.machine_hour_logs WHERE operator_id = v_oid AND log_date = v_today) THEN 'submitted'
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
    'alerts', v_alerts
  );
END;
$function$;


-- ---------------------------------------------------------------------
-- ACLs: re-issued so a drifted grant cannot leave a hole behind.
-- anon keeps NO execute; the RPCs are reachable only with a real identity or a server key.
-- ---------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.get_super_admin_dashboard() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_admin_dashboard() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_manager_dashboard() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_supervisor_dashboard(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_hr_dashboard() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_operator_dashboard(uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.get_super_admin_dashboard() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_admin_dashboard() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_manager_dashboard() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_supervisor_dashboard(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_hr_dashboard() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_operator_dashboard(uuid) TO authenticated, service_role;

COMMENT ON FUNCTION public.get_super_admin_dashboard() IS
  'Role-guarded super admin dashboard (super_admin, admin). Adapted for service_role server calls.';
COMMENT ON FUNCTION public.get_admin_dashboard() IS
  'Role-guarded admin dashboard (super_admin, admin).';
COMMENT ON FUNCTION public.get_manager_dashboard() IS
  'Role-guarded manager dashboard (super_admin, admin, manager).';
COMMENT ON FUNCTION public.get_supervisor_dashboard(uuid) IS
  'Role-guarded supervisor dashboard (super_admin, admin, manager, supervisor). Self-or-admin only.';
COMMENT ON FUNCTION public.get_hr_dashboard() IS
  'Role-guarded HR dashboard (super_admin, admin, hr).';
COMMENT ON FUNCTION public.get_operator_dashboard(uuid) IS
  'Role-guarded operator dashboard. Non-admin callers are restricted to self or their own supervisees.';

COMMIT;
