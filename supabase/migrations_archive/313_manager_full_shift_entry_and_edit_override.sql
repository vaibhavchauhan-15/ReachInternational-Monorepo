-- =============================================================================
-- Migration 313: Enable Full Shift Entry & Edit Override for Super Admin, Admin, and Manager
-- =============================================================================
-- Aligns database security, validation triggers, and admin_edit_shift_hour_log RPC with
-- the operational rule that super_admin, admin, and manager users can edit or enter all
-- shift entry fields (Machine, Operator, Date, Shift Slot, Start/End Time, Meters,
-- Overtime, and Breakdown) while strictly preventing machine & operator shift overlaps.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Exempt manager alongside super_admin and admin from operator 7-day lock
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_machine_hour_log_operator_date_window()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_user_role TEXT;
BEGIN
  IF current_setting('app.admin_shift_edit', true) = 'on' THEN
    RETURN NEW;
  END IF;

  v_user_role := public.current_user_role();
  IF v_user_role IN ('super_admin', 'admin', 'manager') THEN
    RETURN NEW;
  END IF;

  IF v_user_role = 'operator'
     OR NEW.entry_source = 'operator'
     OR (
       auth.uid() IS NOT NULL
       AND auth.uid() = NEW.operator_id
       AND (v_user_role IS NULL OR v_user_role NOT IN ('super_admin', 'admin', 'manager', 'supervisor'))
     )
     OR (
       NEW.entered_by IS NOT NULL
       AND (SELECT role FROM public.users WHERE id = NEW.entered_by) = 'operator'
     )
  THEN
    IF NEW.log_date < (CURRENT_DATE - 7) OR NEW.log_date > CURRENT_DATE THEN
      RAISE EXCEPTION 'Operators can only record or update logs within the previous 7 days (date %, allowed: % to %)',
        NEW.log_date, (CURRENT_DATE - 7), CURRENT_DATE
        USING ERRCODE = '23514';
    END IF;

    IF TG_OP = 'UPDATE' AND (OLD.log_date < (CURRENT_DATE - 7) OR OLD.log_date > CURRENT_DATE) THEN
      RAISE EXCEPTION 'This log entry is locked. Logs older than 7 days cannot be edited by operators.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 2. Exclude superseded/deactivated slots (is_active_slot = false) from overlap trigger
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_machine_hour_log_shift_overlap()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_conflicting_log RECORD;
  v_conflicting_op_log RECORD;
BEGIN
  -- A. Concurrency Protection: Serialize concurrent inserts/updates for the same machine and operator
  IF NEW.machine_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('machine_log_' || NEW.machine_id::text));
  END IF;
  IF NEW.operator_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('operator_log_' || NEW.operator_id::text));
  END IF;

  -- B. Auto-populate / normalize datetime fields in Asia/Kolkata timezone
  IF NEW.is_standby = true THEN
    NEW.start_time := '00:00:00'::time;
    NEW.end_time := '00:00:00'::time;
    NEW.end_date := NEW.log_date;
    NEW.start_datetime := ((NEW.log_date::text || ' 00:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata');
    NEW.end_datetime := NEW.start_datetime;
    NEW.normal_working_hours := 0;
    NEW.overtime_hours := 0;
    NEW.running_hours := 0;
    RETURN NEW;
  END IF;

  IF NEW.start_datetime IS NOT NULL AND NEW.start_time IS NULL THEN
    NEW.start_time := (NEW.start_datetime AT TIME ZONE 'Asia/Kolkata')::time;
    NEW.log_date := (NEW.start_datetime AT TIME ZONE 'Asia/Kolkata')::date;
  END IF;

  IF NEW.end_datetime IS NOT NULL AND NEW.end_time IS NULL THEN
    NEW.end_time := (NEW.end_datetime AT TIME ZONE 'Asia/Kolkata')::time;
    NEW.end_date := (NEW.end_datetime AT TIME ZONE 'Asia/Kolkata')::date;
  END IF;

  -- Derive start_datetime from log_date + start_time
  IF NEW.log_date IS NOT NULL AND NEW.start_time IS NOT NULL THEN
    NEW.start_datetime := ((NEW.log_date::text || ' ' || NEW.start_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata');
  END IF;

  -- Derive end_date & end_datetime from start_time / end_time / log_date
  IF NEW.log_date IS NOT NULL AND NEW.end_time IS NOT NULL THEN
    IF NEW.start_time IS NOT NULL AND NEW.end_time <= NEW.start_time THEN
      NEW.end_date := (NEW.log_date + INTERVAL '1 day')::date;
    ELSE
      NEW.end_date := NEW.log_date;
    END IF;
    NEW.end_datetime := ((NEW.end_date::text || ' ' || NEW.end_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata');
  END IF;

  -- Ensure end_date is populated
  IF NEW.end_date IS NULL THEN
    IF NEW.end_datetime IS NOT NULL THEN
      NEW.end_date := (NEW.end_datetime AT TIME ZONE 'Asia/Kolkata')::date;
    ELSE
      NEW.end_date := NEW.log_date;
    END IF;
  END IF;

  -- C. Validate that end_datetime is strictly greater than start_datetime
  IF NEW.start_datetime IS NOT NULL AND NEW.end_datetime IS NOT NULL THEN
    IF NEW.end_datetime <= NEW.start_datetime THEN
      RAISE EXCEPTION 'Shift end timestamp (%) must be strictly after start timestamp (%)',
        to_char(NEW.end_datetime AT TIME ZONE 'Asia/Kolkata', 'DD-Mon-YYYY HH12:MI AM'),
        to_char(NEW.start_datetime AT TIME ZONE 'Asia/Kolkata', 'DD-Mon-YYYY HH12:MI AM')
        USING ERRCODE = '23514';
    END IF;

    -- C2. Future Shift End Guard: Cannot log before shift end
    IF NEW.end_datetime > (NOW() + INTERVAL '1 minute') THEN
      RAISE EXCEPTION 'Cannot log before shift end. (end_dt=%, now=%)', NEW.end_datetime, NOW()
        USING ERRCODE = '23514';
    END IF;

    -- D. Check for overlapping interval on the exact same machine
    SELECT l.id, l.start_datetime, l.end_datetime, l.log_date, l.start_time, l.end_time
    INTO v_conflicting_log
    FROM public.machine_hour_logs l
    WHERE l.machine_id = NEW.machine_id
      AND l.id <> COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid)
      AND l.is_standby = false
      AND COALESCE(l.is_active_slot, true) = true
      AND (NEW.replaces_log_id IS NULL OR l.id <> NEW.replaces_log_id)
      AND NOT (l.id IN (SELECT rep.replaces_log_id FROM public.machine_hour_logs rep WHERE rep.replaces_log_id IS NOT NULL))
      AND NOT EXISTS (
        SELECT 1 FROM public.machine_log_reviews r
        WHERE r.log_id = l.id AND r.status = 'rejected'
      )
      AND l.start_datetime IS NOT NULL
      AND l.end_datetime IS NOT NULL
      AND tstzrange(l.start_datetime, l.end_datetime, '[)') && tstzrange(NEW.start_datetime, NEW.end_datetime, '[)')
    ORDER BY l.start_datetime ASC
    LIMIT 1;

    IF v_conflicting_log.id IS NOT NULL THEN
      RAISE EXCEPTION 'Shift time overlap detected: The requested shift (% to %) on Machine overlaps with an existing log (% to %). A new log must start at or after the previous log''s end time.',
        to_char(NEW.start_datetime AT TIME ZONE 'Asia/Kolkata', 'DD-Mon-YYYY HH12:MI AM'),
        to_char(NEW.end_datetime AT TIME ZONE 'Asia/Kolkata', 'DD-Mon-YYYY HH12:MI AM'),
        to_char(v_conflicting_log.start_datetime AT TIME ZONE 'Asia/Kolkata', 'DD-Mon-YYYY HH12:MI AM'),
        to_char(v_conflicting_log.end_datetime AT TIME ZONE 'Asia/Kolkata', 'DD-Mon-YYYY HH12:MI AM')
        USING ERRCODE = '23514';
    END IF;

    -- E. Check for overlapping interval for the same operator across ANY equipment
    IF NEW.operator_id IS NOT NULL THEN
      SELECT l.id, l.machine_id, m.machine_id AS machine_code, l.start_datetime, l.end_datetime
      INTO v_conflicting_op_log
      FROM public.machine_hour_logs l
      LEFT JOIN public.machines m ON m.id = l.machine_id
      WHERE l.operator_id = NEW.operator_id
        AND l.id <> COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid)
        AND l.machine_id <> NEW.machine_id
        AND l.is_standby = false
        AND COALESCE(l.is_active_slot, true) = true
        AND (NEW.replaces_log_id IS NULL OR l.id <> NEW.replaces_log_id)
        AND NOT (l.id IN (SELECT rep.replaces_log_id FROM public.machine_hour_logs rep WHERE rep.replaces_log_id IS NOT NULL))
        AND NOT EXISTS (
          SELECT 1 FROM public.machine_log_reviews r
          WHERE r.log_id = l.id AND r.status = 'rejected'
        )
        AND l.start_datetime IS NOT NULL
        AND l.end_datetime IS NOT NULL
        AND tstzrange(l.start_datetime, l.end_datetime, '[)') && tstzrange(NEW.start_datetime, NEW.end_datetime, '[)')
      ORDER BY l.start_datetime ASC
      LIMIT 1;

      IF v_conflicting_op_log.id IS NOT NULL THEN
        RAISE EXCEPTION 'Operator shift overlap: Operator is already logged on equipment % during overlapping hours (% to %). An operator cannot operate multiple machines concurrently.',
          COALESCE(v_conflicting_op_log.machine_code, 'other equipment'),
          to_char(v_conflicting_op_log.start_datetime AT TIME ZONE 'Asia/Kolkata', 'DD-Mon-YYYY HH12:MI AM'),
          to_char(v_conflicting_op_log.end_datetime AT TIME ZONE 'Asia/Kolkata', 'DD-Mon-YYYY HH12:MI AM')
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 3. Preserve explicit overtime & normal hours set inside admin_edit_shift_hour_log
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.auto_calculate_machine_hour_log_overtime()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_duration_hours NUMERIC;
BEGIN
  -- When admin_edit_shift_hour_log updates an entry, honor the values it resolved
  IF TG_OP = 'UPDATE' AND current_setting('app.admin_shift_edit', true) = 'on' THEN
    RETURN NEW;
  END IF;

  IF (NEW.start_datetime IS NULL OR NEW.end_datetime IS NULL) AND NEW.start_time IS NOT NULL AND NEW.end_time IS NOT NULL THEN
    NEW.start_datetime := COALESCE(NEW.start_datetime, (COALESCE(NEW.log_date, CURRENT_DATE)::text || ' ' || NEW.start_time::text)::timestamptz);
    IF NEW.end_time < NEW.start_time THEN
      NEW.end_datetime := COALESCE(NEW.end_datetime, ((COALESCE(NEW.log_date, CURRENT_DATE) + interval '1 day')::date::text || ' ' || NEW.end_time::text)::timestamptz);
    ELSE
      NEW.end_datetime := COALESCE(NEW.end_datetime, (COALESCE(NEW.log_date, CURRENT_DATE)::text || ' ' || NEW.end_time::text)::timestamptz);
    END IF;
  END IF;

  IF NEW.start_datetime IS NOT NULL AND NEW.end_datetime IS NOT NULL THEN
    v_duration_hours := ROUND(EXTRACT(EPOCH FROM (NEW.end_datetime - NEW.start_datetime)) / 3600.0, 2);

    IF NEW.overtime_hours IS NULL OR NEW.overtime_hours = 0 THEN
      IF v_duration_hours > 8.0 THEN
        NEW.overtime_hours := ROUND(v_duration_hours - 8.0, 2);
      ELSE
        NEW.overtime_hours := 0.0;
      END IF;
    END IF;

    IF v_duration_hours >= 7.95 THEN
      NEW.normal_working_hours := 8.0;
    ELSIF v_duration_hours > 0 THEN
      NEW.normal_working_hours := GREATEST(0.0, ROUND((v_duration_hours - COALESCE(NEW.overtime_hours, 0.0)), 2));
    ELSE
      NEW.normal_working_hours := COALESCE(NULLIF(NEW.normal_working_hours, 0), 8.0);
    END IF;
  ELSE
    NEW.normal_working_hours := COALESCE(NULLIF(NEW.normal_working_hours, 0), 8.0);
  END IF;

  RETURN NEW;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 4. Update admin_edit_shift_hour_log:
--    - Allow super_admin, admin, and manager
--    - Add p_operator_id uuid DEFAULT NULL::uuid
--    - Lock & check operator overlaps + fixed shift slot conflicts cleanly
--    - Avoid duplicate PGRST203 overload by dropping exact 23-arg signature
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.admin_edit_shift_hour_log(
  uuid, uuid, date, date, timestamptz, timestamptz, numeric, numeric,
  text, text, numeric, numeric, text, text, boolean, text, text, text,
  numeric, text, text, text, uuid
);

CREATE OR REPLACE FUNCTION public.admin_edit_shift_hour_log(
  p_log_id               uuid,
  p_machine_id           uuid DEFAULT NULL::uuid,
  p_log_date             date DEFAULT NULL::date,
  p_end_date             date DEFAULT NULL::date,
  p_start_datetime       timestamptz DEFAULT NULL::timestamptz,
  p_end_datetime         timestamptz DEFAULT NULL::timestamptz,
  p_start_meter          numeric DEFAULT NULL::numeric,
  p_end_meter            numeric DEFAULT NULL::numeric,
  p_start_time           text DEFAULT NULL::text,
  p_end_time             text DEFAULT NULL::text,
  p_overtime_hours       numeric DEFAULT NULL::numeric,
  p_normal_working_hours numeric DEFAULT NULL::numeric,
  p_shift_code           text DEFAULT NULL::text,
  p_shift                text DEFAULT NULL::text,
  p_is_breakdown         boolean DEFAULT NULL::boolean,
  p_breakdown_start_time text DEFAULT NULL::text,
  p_breakdown_end_time   text DEFAULT NULL::text,
  p_breakdown_duration   text DEFAULT NULL::text,
  p_breakdown_hours      numeric DEFAULT NULL::numeric,
  p_machine_condition    text DEFAULT NULL::text,
  p_location             text DEFAULT NULL::text,
  p_remarks              text DEFAULT NULL::text,
  p_actor_id             uuid DEFAULT NULL::uuid,
  p_operator_id          uuid DEFAULT NULL::uuid
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_uid                     uuid := auth.uid();
  v_actor_id                uuid;
  v_caller_role             text;
  v_caller_name             text;
  v_caller_email            text;
  v_old_log                 public.machine_hour_logs%ROWTYPE;
  v_new_log                 public.machine_hour_logs%ROWTYPE;
  v_target_machine_id       uuid;
  v_target_operator_id      uuid;
  v_old_operator_name       text;
  v_target_operator         RECORD;
  v_target_operator_name    text;
  v_old_machine_code        text;
  v_old_machine_meter       numeric;
  v_old_machine_health      text;
  v_target_machine          RECORD;
  v_resolved_client_id      uuid;
  v_resolved_site_id        uuid;
  v_client_shift_type       text := 'fixed';
  v_resolved_location       text;
  v_log_date                date;
  v_end_date                date;
  v_start_time              time;
  v_end_time                time;
  v_start_datetime          timestamptz;
  v_end_datetime            timestamptz;
  v_start_meter             numeric;
  v_end_meter               numeric;
  v_shift_code              text;
  v_shift_name              text;
  v_ot_basis                text := 'stored';
  v_normal_hours            numeric;
  v_ot_hours                numeric;
  v_duration_hours          numeric;
  v_total_shift_minutes     integer;
  v_is_breakdown            boolean;
  v_breakdown_start_time    time;
  v_breakdown_end_time      time;
  v_breakdown_duration      text;
  v_breakdown_hours         numeric;
  v_breakdown_minutes       integer;
  v_machine_condition       text;
  v_remarks                 text;
  v_maintenance_minutes     integer := 0;
  v_conflicting_log         RECORD;
  v_conflicting_slot        RECORD;
  v_conflicting_op_log      RECORD;
  v_conflicting_op_slot     RECORD;
  v_latest_old_meter        numeric;
  v_latest_new_meter        numeric;
  v_old_has_breakdown       boolean := false;
BEGIN
  IF v_uid IS NOT NULL THEN
    IF p_actor_id IS NOT NULL AND p_actor_id IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'FORBIDDEN: actor claim does not match authenticated user.'
        USING ERRCODE = '42501', DETAIL = 'FORBIDDEN_ACTOR_CLAIM';
    END IF;
    v_actor_id := v_uid;
  ELSIF auth.role() = 'service_role' OR session_user = 'postgres' THEN
    IF p_actor_id IS NULL THEN
      RAISE EXCEPTION 'Authentication required: actor_id must be provided for service execution.'
        USING ERRCODE = '42501';
    END IF;
    v_actor_id := p_actor_id;
  ELSE
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT u.role, u.full_name, u.email
  INTO v_caller_role, v_caller_name, v_caller_email
  FROM public.users u
  WHERE u.id = v_actor_id;

  v_caller_role := lower(trim(regexp_replace(COALESCE(v_caller_role, ''), '[\s-]+', '_', 'g')));
  IF v_caller_role NOT IN ('super_admin', 'admin', 'manager') THEN
    RAISE EXCEPTION 'Forbidden: Only Super Admin, Admin, or Manager users are permitted to edit entered shift logs.'
      USING ERRCODE = '42501', DETAIL = 'FORBIDDEN_ADMIN_ONLY';
  END IF;

  SELECT *
  INTO v_old_log
  FROM public.machine_hour_logs
  WHERE id = p_log_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Shift log entry not found.'
      USING ERRCODE = 'P0002', DETAIL = 'LOG_NOT_FOUND';
  END IF;

  IF EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = v_old_log.id) THEN
    RAISE EXCEPTION 'This shift log entry has already been superseded.'
      USING ERRCODE = '23514', DETAIL = 'LOG_ALREADY_REPLACED';
  END IF;

  v_target_machine_id  := COALESCE(p_machine_id, v_old_log.machine_id);
  v_target_operator_id := COALESCE(p_operator_id, v_old_log.operator_id);

  -- Acquire machine advisory locks in deterministic UUID order
  IF v_old_log.machine_id IS NOT NULL AND v_target_machine_id IS NOT NULL AND v_old_log.machine_id <> v_target_machine_id THEN
    IF v_old_log.machine_id::text < v_target_machine_id::text THEN
      PERFORM pg_advisory_xact_lock(hashtext('machine_log_' || v_old_log.machine_id::text));
      PERFORM pg_advisory_xact_lock(hashtext('machine_log_' || v_target_machine_id::text));
    ELSE
      PERFORM pg_advisory_xact_lock(hashtext('machine_log_' || v_target_machine_id::text));
      PERFORM pg_advisory_xact_lock(hashtext('machine_log_' || v_old_log.machine_id::text));
    END IF;
  ELSIF v_target_machine_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('machine_log_' || v_target_machine_id::text));
  END IF;

  -- Acquire operator advisory locks in deterministic UUID order
  IF v_old_log.operator_id IS NOT NULL AND v_target_operator_id IS NOT NULL AND v_old_log.operator_id <> v_target_operator_id THEN
    IF v_old_log.operator_id::text < v_target_operator_id::text THEN
      PERFORM pg_advisory_xact_lock(hashtext('operator_log_' || v_old_log.operator_id::text));
      PERFORM pg_advisory_xact_lock(hashtext('operator_log_' || v_target_operator_id::text));
    ELSE
      PERFORM pg_advisory_xact_lock(hashtext('operator_log_' || v_target_operator_id::text));
      PERFORM pg_advisory_xact_lock(hashtext('operator_log_' || v_old_log.operator_id::text));
    END IF;
  ELSIF v_target_operator_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('operator_log_' || v_target_operator_id::text));
  ELSIF v_old_log.operator_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('operator_log_' || v_old_log.operator_id::text));
  END IF;

  IF v_old_log.operator_id IS NOT NULL THEN
    SELECT COALESCE(NULLIF(BTRIM(u.full_name), ''), u.email)
    INTO v_old_operator_name
    FROM public.users u
    WHERE u.id = v_old_log.operator_id;
  END IF;

  IF v_target_operator_id IS NOT NULL THEN
    SELECT u.id, COALESCE(NULLIF(BTRIM(u.full_name), ''), u.email) AS full_name, u.status
    INTO v_target_operator
    FROM public.users u
    WHERE u.id = v_target_operator_id
    FOR SHARE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Target operator not found.' USING ERRCODE = '23503';
    END IF;

    IF p_operator_id IS NOT NULL
       AND LOWER(COALESCE(v_target_operator.status, 'active')) IN ('inactive', 'deactivated', 'suspended', 'terminated') THEN
      RAISE EXCEPTION 'Cannot assign shift log to inactive operator %.',
        COALESCE(v_target_operator.full_name, v_target_operator_id::text)
        USING ERRCODE = '23514';
    END IF;

    v_target_operator_name := v_target_operator.full_name;
  END IF;

  IF v_old_log.machine_id IS NOT NULL THEN
    SELECT m.machine_id, m.hour_meter, m.health_status
    INTO v_old_machine_code, v_old_machine_meter, v_old_machine_health
    FROM public.machines m
    WHERE m.id = v_old_log.machine_id
    FOR UPDATE;
  END IF;

  SELECT m.id, m.machine_id, m.client_id, m.site_id, m.status, m.health_status, m.hour_meter
  INTO v_target_machine
  FROM public.machines m
  WHERE m.id = v_target_machine_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target machine not found.' USING ERRCODE = '23503';
  END IF;

  IF v_target_machine.status IN ('inactive', 'decommissioned', 'scrapped', 'under_maintenance')
     OR COALESCE(v_target_machine.health_status, 'active') = 'under_maintenance' THEN
    RAISE EXCEPTION 'Cannot assign shift log to machine % because it is inactive or under maintenance.',
      COALESCE(v_target_machine.machine_id, v_target_machine_id::text)
      USING ERRCODE = '23514';
  END IF;

  v_resolved_client_id := v_target_machine.client_id;
  v_resolved_site_id   := v_target_machine.site_id;

  IF v_resolved_client_id IS NOT NULL THEN
    SELECT COALESCE(shift_type, 'fixed')
    INTO v_client_shift_type
    FROM public.clients
    WHERE id = v_resolved_client_id;
  END IF;
  v_client_shift_type := COALESCE(v_client_shift_type, 'fixed');

  v_resolved_location := NULLIF(BTRIM(COALESCE(p_location, '')), '');
  IF (v_resolved_location IS NULL OR v_target_machine_id IS DISTINCT FROM v_old_log.machine_id) THEN
    IF v_resolved_site_id IS NOT NULL THEN
      SELECT COALESCE(NULLIF(btrim(site_name), ''), NULLIF(btrim(city), ''))
      INTO v_resolved_location
      FROM public.client_sites
      WHERE id = v_resolved_site_id;
    END IF;
    IF v_resolved_location IS NULL AND v_resolved_client_id IS NOT NULL THEN
      SELECT concat_ws(', ', NULLIF(btrim(city), ''), NULLIF(btrim(district), ''), NULLIF(btrim(state), ''))
      INTO v_resolved_location
      FROM public.clients
      WHERE id = v_resolved_client_id;
    END IF;
    v_resolved_location := COALESCE(NULLIF(BTRIM(v_resolved_location), ''), NULLIF(BTRIM(COALESCE(p_location, '')), ''), v_old_log.location);
  END IF;

  v_start_meter := COALESCE(p_start_meter, v_old_log.start_meter, 0);
  v_end_meter   := COALESCE(p_end_meter, v_old_log.end_meter, v_start_meter);

  IF v_start_meter < 0 OR v_end_meter < 0 THEN
    RAISE EXCEPTION 'Hour meter readings cannot be negative (start: %, end: %).', v_start_meter, v_end_meter
      USING ERRCODE = '23514';
  END IF;

  IF v_end_meter < v_start_meter THEN
    RAISE EXCEPTION 'End meter reading (%) cannot be less than start meter reading (%).', v_end_meter, v_start_meter
      USING ERRCODE = '23514';
  END IF;

  IF (v_end_meter - v_start_meter) > 24 THEN
    RAISE EXCEPTION 'Machine running hours (%) cannot exceed 24 hours in a single log.', (v_end_meter - v_start_meter)
      USING ERRCODE = '23514';
  END IF;

  v_log_date   := COALESCE(p_log_date, v_old_log.log_date);
  v_start_time := COALESCE(NULLIF(BTRIM(COALESCE(p_start_time, '')), '')::time, v_old_log.start_time, '08:00:00'::time);
  v_end_time   := COALESCE(NULLIF(BTRIM(COALESCE(p_end_time, '')), '')::time, v_old_log.end_time, '16:00:00'::time);

  IF p_start_datetime IS NOT NULL AND p_start_time IS NULL AND p_log_date IS NULL THEN
    v_start_datetime := p_start_datetime;
    v_log_date       := (v_start_datetime AT TIME ZONE 'Asia/Kolkata')::date;
    v_start_time     := (v_start_datetime AT TIME ZONE 'Asia/Kolkata')::time;
  ELSE
    v_start_datetime := ((v_log_date::text || ' ' || v_start_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata');
  END IF;

  IF p_end_datetime IS NOT NULL AND p_end_time IS NULL THEN
    v_end_datetime := p_end_datetime;
    v_end_date     := (v_end_datetime AT TIME ZONE 'Asia/Kolkata')::date;
    v_end_time     := (v_end_datetime AT TIME ZONE 'Asia/Kolkata')::time;
  ELSE
    IF v_end_time <= v_start_time THEN
      v_end_date := COALESCE(NULLIF(p_end_date, v_log_date), (v_log_date + INTERVAL '1 day')::date);
    ELSE
      v_end_date := COALESCE(p_end_date, v_log_date);
    END IF;
    IF v_end_date < v_log_date THEN
      v_end_date := (v_log_date + INTERVAL '1 day')::date;
    END IF;
    v_end_datetime := ((v_end_date::text || ' ' || v_end_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata');
  END IF;

  IF v_end_datetime <= v_start_datetime THEN
    RAISE EXCEPTION 'Shift end timestamp (%) must be strictly after start timestamp (%).',
      to_char(v_end_datetime AT TIME ZONE 'Asia/Kolkata', 'DD-Mon-YYYY HH12:MI AM'),
      to_char(v_start_datetime AT TIME ZONE 'Asia/Kolkata', 'DD-Mon-YYYY HH12:MI AM')
      USING ERRCODE = '23514';
  END IF;

  IF v_end_datetime > (NOW() + INTERVAL '1 minute') THEN
    RAISE EXCEPTION 'Cannot record or move shift before shift end (end_dt=%).',
      to_char(v_end_datetime AT TIME ZONE 'Asia/Kolkata', 'DD-Mon-YYYY HH12:MI AM')
      USING ERRCODE = '23514';
  END IF;

  v_duration_hours := ROUND(EXTRACT(EPOCH FROM (v_end_datetime - v_start_datetime)) / 3600.0, 2);

  IF v_client_shift_type = 'variable' THEN
    v_shift_code   := NULL;
    v_shift_name   := NULL;
    v_ot_basis     := 'daily';
    v_normal_hours := v_duration_hours;
    v_ot_hours     := 0;
  ELSE
    v_shift_code := NULLIF(TRIM(COALESCE(p_shift_code, v_old_log.shift_code, p_shift, '')), '');
    IF v_shift_code IS NOT NULL THEN
      v_shift_code := UPPER(regexp_replace(v_shift_code, '^shift\s*', '', 'i'));
    END IF;
    IF v_shift_code IS NULL AND v_resolved_client_id IS NOT NULL THEN
      SELECT sc.code
      INTO v_shift_code
      FROM public.client_shift_codes sc
      WHERE sc.client_id = v_resolved_client_id AND sc.is_active = true
      ORDER BY sc.display_order ASC, sc.code ASC
      LIMIT 1;
    END IF;
    v_shift_code   := COALESCE(v_shift_code, 'S1');
    v_shift_name   := COALESCE(NULLIF(TRIM(COALESCE(p_shift, '')), ''), 'Shift ' || v_shift_code);
    v_ot_basis     := 'stored';
    v_ot_hours     := COALESCE(p_overtime_hours, v_old_log.overtime_hours, 0);
    v_normal_hours := COALESCE(p_normal_working_hours, LEAST(v_duration_hours, 8.0), 8.0);
  END IF;

  v_is_breakdown := COALESCE(p_is_breakdown, v_old_log.is_breakdown, false);
  IF v_is_breakdown = true THEN
    v_breakdown_start_time := COALESCE(NULLIF(BTRIM(COALESCE(p_breakdown_start_time, '')), '')::time, v_old_log.breakdown_start_time);
    v_breakdown_end_time   := COALESCE(NULLIF(BTRIM(COALESCE(p_breakdown_end_time, '')), '')::time, v_old_log.breakdown_end_time);
    v_breakdown_hours      := COALESCE(p_breakdown_hours, v_old_log.breakdown_hours, 0);
    v_breakdown_duration   := COALESCE(NULLIF(BTRIM(COALESCE(p_breakdown_duration, '')), ''), v_old_log.breakdown_duration);
    v_machine_condition    := COALESCE(NULLIF(BTRIM(COALESCE(p_machine_condition, '')), ''), 'breakdown');
    v_remarks              := NULLIF(BTRIM(COALESCE(p_remarks, '')), '');

    IF v_breakdown_hours > 0 THEN
      v_breakdown_minutes := ROUND(v_breakdown_hours * 60);
    ELSIF v_breakdown_start_time IS NOT NULL AND v_breakdown_end_time IS NOT NULL THEN
      IF v_breakdown_end_time >= v_breakdown_start_time THEN
        v_breakdown_minutes := ROUND(EXTRACT(EPOCH FROM (v_breakdown_end_time - v_breakdown_start_time)) / 60);
      ELSE
        v_breakdown_minutes := ROUND(EXTRACT(EPOCH FROM ((v_breakdown_end_time + INTERVAL '24 hours') - v_breakdown_start_time)) / 60);
      END IF;
    ELSE
      v_breakdown_minutes := 0;
    END IF;

    v_total_shift_minutes := ROUND(EXTRACT(EPOCH FROM (v_end_datetime - v_start_datetime)) / 60.0)::integer
      + CASE WHEN v_client_shift_type = 'fixed' THEN ROUND(COALESCE(v_ot_hours, 0) * 60)::integer ELSE 0 END;

    IF v_total_shift_minutes > 0 AND v_breakdown_minutes > v_total_shift_minutes THEN
      RAISE EXCEPTION 'Breakdown duration (% hours) cannot exceed total shift duration (% hours).',
        ROUND(v_breakdown_minutes / 60.0, 2),
        ROUND(v_total_shift_minutes / 60.0, 2)
        USING ERRCODE = '23514';
    END IF;
  ELSE
    v_breakdown_start_time := NULL;
    v_breakdown_end_time   := NULL;
    v_breakdown_duration   := NULL;
    v_breakdown_hours      := 0;
    v_breakdown_minutes    := 0;
    v_machine_condition    := COALESCE(NULLIF(BTRIM(COALESCE(p_machine_condition, '')), ''), 'good');
    IF v_machine_condition = 'breakdown' THEN
      v_machine_condition := 'good';
    END IF;
    v_remarks := NULL;
  END IF;

  -- Machine time-window overlap check (strict non-overlapping shifts per machine)
  SELECT l.id, l.shift_code, l.start_datetime, l.end_datetime, u.full_name AS operator_name
  INTO v_conflicting_log
  FROM public.machine_hour_logs l
  LEFT JOIN public.users u ON u.id = l.operator_id
  WHERE l.machine_id = v_target_machine_id
    AND l.id <> p_log_id
    AND l.is_standby = false
    AND COALESCE(l.is_active_slot, true) = true
    AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
    AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = l.id AND r.status = 'rejected')
    AND l.start_datetime IS NOT NULL
    AND l.end_datetime IS NOT NULL
    AND tstzrange(l.start_datetime, l.end_datetime, '[)') && tstzrange(v_start_datetime, v_end_datetime, '[)')
  ORDER BY l.start_datetime ASC
  LIMIT 1;

  IF v_conflicting_log.id IS NOT NULL THEN
    RAISE EXCEPTION 'Shift overlap on machine %: Requested shift (% to %) overlaps with an existing % entry (% to %)%. Choose another machine or adjust shift timings.',
      v_target_machine.machine_id,
      to_char(v_start_datetime AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH12:MI AM'),
      to_char(v_end_datetime AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH12:MI AM'),
      COALESCE('Shift ' || NULLIF(v_conflicting_log.shift_code, ''), 'shift'),
      to_char(v_conflicting_log.start_datetime AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH12:MI AM'),
      to_char(v_conflicting_log.end_datetime AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH12:MI AM'),
      CASE WHEN v_conflicting_log.operator_name IS NOT NULL THEN ' by ' || v_conflicting_log.operator_name ELSE '' END
      USING ERRCODE = '23514', DETAIL = 'MACHINE_SHIFT_OVERLAP';
  END IF;

  -- Fixed shift slot conflict check per machine
  IF v_client_shift_type = 'fixed' AND v_shift_code IS NOT NULL THEN
    SELECT l.id, l.start_meter, l.end_meter, l.shift_code
    INTO v_conflicting_slot
    FROM public.machine_hour_logs l
    WHERE l.machine_id = v_target_machine_id
      AND l.id <> p_log_id
      AND l.log_date = v_log_date
      AND lower(trim(regexp_replace(COALESCE(l.shift_code, ''), '^shift\s*', '', 'i')))
          = lower(trim(regexp_replace(v_shift_code, '^shift\s*', '', 'i')))
      AND l.ot_basis = 'stored'
      AND l.is_standby = false
      AND COALESCE(l.is_active_slot, true) = true
      AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
      AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = l.id AND r.status = 'rejected')
    LIMIT 1;

    IF v_conflicting_slot.id IS NOT NULL THEN
      RAISE EXCEPTION 'Shift overlap on machine %: Shift % on % is already logged (Start: %, End: %). Choose another machine or shift slot.',
        v_target_machine.machine_id,
        v_shift_code,
        to_char(v_log_date, 'DD Mon YYYY'),
        v_conflicting_slot.start_meter,
        v_conflicting_slot.end_meter
        USING ERRCODE = '23514', DETAIL = 'MACHINE_SHIFT_SLOT_CONFLICT';
    END IF;
  END IF;

  -- Operator time-window overlap check against target operator across other equipment
  IF v_target_operator_id IS NOT NULL THEN
    SELECT l.id, m.machine_id AS machine_code, l.start_datetime, l.end_datetime
    INTO v_conflicting_op_log
    FROM public.machine_hour_logs l
    LEFT JOIN public.machines m ON m.id = l.machine_id
    WHERE l.operator_id = v_target_operator_id
      AND l.id <> p_log_id
      AND l.machine_id IS DISTINCT FROM v_target_machine_id
      AND l.is_standby = false
      AND COALESCE(l.is_active_slot, true) = true
      AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
      AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = l.id AND r.status = 'rejected')
      AND l.start_datetime IS NOT NULL
      AND l.end_datetime IS NOT NULL
      AND tstzrange(l.start_datetime, l.end_datetime, '[)') && tstzrange(v_start_datetime, v_end_datetime, '[)')
    ORDER BY l.start_datetime ASC
    LIMIT 1;

    IF v_conflicting_op_log.id IS NOT NULL THEN
      RAISE EXCEPTION 'Operator shift overlap: Operator is already logged on equipment % during overlapping hours (% to %).',
        COALESCE(v_conflicting_op_log.machine_code, 'other equipment'),
        to_char(v_conflicting_op_log.start_datetime AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH12:MI AM'),
        to_char(v_conflicting_op_log.end_datetime AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH12:MI AM')
        USING ERRCODE = '23514', DETAIL = 'OPERATOR_SHIFT_OVERLAP';
    END IF;

    -- Operator fixed shift slot conflict check (matches uq_machine_hour_logs_operator_date_shift)
    IF v_client_shift_type = 'fixed' AND v_shift_code IS NOT NULL THEN
      SELECT l.id, m.machine_id AS machine_code
      INTO v_conflicting_op_slot
      FROM public.machine_hour_logs l
      LEFT JOIN public.machines m ON m.id = l.machine_id
      WHERE l.operator_id = v_target_operator_id
        AND l.id <> p_log_id
        AND l.log_date = v_log_date
        AND lower(trim(regexp_replace(COALESCE(l.shift_code, ''), '^shift\s*', '', 'i')))
            = lower(trim(regexp_replace(v_shift_code, '^shift\s*', '', 'i')))
        AND l.ot_basis = 'stored'
        AND l.is_standby = false
        AND COALESCE(l.is_active_slot, true) = true
        AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
        AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = l.id AND r.status = 'rejected')
      LIMIT 1;

      IF v_conflicting_op_slot.id IS NOT NULL THEN
        RAISE EXCEPTION 'Operator shift conflict: Operator % already has Shift % logged on % on equipment %. Choose another operator or shift slot.',
          COALESCE(v_target_operator_name, v_target_operator_id::text),
          v_shift_code,
          to_char(v_log_date, 'DD Mon YYYY'),
          COALESCE(v_conflicting_op_slot.machine_code, 'other equipment')
          USING ERRCODE = '23514', DETAIL = 'OPERATOR_SHIFT_SLOT_CONFLICT';
      END IF;
    END IF;
  END IF;

  IF v_resolved_client_id IS NOT NULL THEN
    SELECT COALESCE(maintenance_allowance_minutes, 0)
    INTO v_maintenance_minutes
    FROM public.clients
    WHERE id = v_resolved_client_id;
  END IF;

  PERFORM set_config('app.admin_shift_edit', 'on', true);

  UPDATE public.machine_hour_logs
  SET
    machine_id             = v_target_machine_id,
    operator_id            = v_target_operator_id,
    client_id              = v_resolved_client_id,
    site_id                = v_resolved_site_id,
    log_date               = v_log_date,
    end_date               = v_end_date,
    start_time             = v_start_time,
    end_time               = v_end_time,
    start_datetime         = v_start_datetime,
    end_datetime           = v_end_datetime,
    start_meter            = v_start_meter,
    end_meter              = v_end_meter,
    overtime_hours         = v_ot_hours,
    normal_working_hours   = v_normal_hours,
    ot_basis               = v_ot_basis,
    shift                  = v_shift_name,
    shift_code             = v_shift_code,
    is_breakdown           = v_is_breakdown,
    breakdown_start_time   = v_breakdown_start_time,
    breakdown_end_time     = v_breakdown_end_time,
    breakdown_duration     = v_breakdown_duration,
    breakdown_hours        = v_breakdown_hours,
    breakdown_minutes      = COALESCE(v_breakdown_minutes, 0),
    maintenance_minutes    = COALESCE(v_maintenance_minutes, 0),
    machine_condition      = v_machine_condition,
    location               = v_resolved_location,
    remarks                = v_remarks,
    is_standby             = false,
    standby_reason         = NULL,
    standby_minutes        = 0
  WHERE id = p_log_id
  RETURNING * INTO v_new_log;

  IF v_old_log.machine_id IS DISTINCT FROM v_target_machine_id THEN
    IF v_old_log.client_id IS NOT NULL THEN
      PERFORM public.recompute_maintenance(v_old_log.machine_id, v_old_log.client_id, date_trunc('month', v_old_log.log_date)::date);
    END IF;

    SELECT l.end_meter
    INTO v_latest_old_meter
    FROM public.machine_hour_logs l
    WHERE l.machine_id = v_old_log.machine_id
      AND COALESCE(l.is_active_slot, true) = true
      AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
      AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = l.id AND r.status = 'rejected')
    ORDER BY l.log_date DESC, l.end_datetime DESC NULLS LAST, l.created_at DESC, l.id DESC
    LIMIT 1;

    SELECT EXISTS (
      SELECT 1
      FROM public.machine_hour_logs l
      WHERE l.machine_id = v_old_log.machine_id
        AND COALESCE(l.is_active_slot, true) = true
        AND l.is_breakdown = true
        AND l.log_date >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date
        AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
        AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = l.id AND r.status = 'rejected')
    ) INTO v_old_has_breakdown;

    UPDATE public.machines
    SET
      hour_meter = CASE
        WHEN v_latest_old_meter IS NOT NULL THEN v_latest_old_meter
        WHEN COALESCE(hour_meter, 0) = v_old_log.end_meter THEN COALESCE(v_old_log.start_meter, hour_meter)
        ELSE hour_meter
      END,
      health_status = CASE
        WHEN COALESCE(health_status, 'active') = 'under_maintenance' THEN health_status
        WHEN v_old_log.is_breakdown = true AND NOT v_old_has_breakdown AND COALESCE(health_status, '') = 'breakdown' THEN 'active'
        ELSE health_status
      END,
      updated_at = NOW()
    WHERE id = v_old_log.machine_id;
  ELSE
    IF v_old_log.log_date IS DISTINCT FROM v_log_date AND v_old_log.client_id IS NOT NULL THEN
      PERFORM public.recompute_maintenance(v_old_log.machine_id, v_old_log.client_id, date_trunc('month', v_old_log.log_date)::date);
    END IF;
  END IF;

  IF v_resolved_client_id IS NOT NULL AND (v_is_breakdown OR v_old_log.is_breakdown) THEN
    PERFORM public.recompute_maintenance(v_target_machine_id, v_resolved_client_id, date_trunc('month', v_log_date)::date);
  END IF;

  SELECT l.end_meter
  INTO v_latest_new_meter
  FROM public.machine_hour_logs l
  WHERE l.machine_id = v_target_machine_id
    AND COALESCE(l.is_active_slot, true) = true
    AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
    AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = l.id AND r.status = 'rejected')
  ORDER BY l.log_date DESC, l.end_datetime DESC NULLS LAST, l.created_at DESC, l.id DESC
  LIMIT 1;

  UPDATE public.machines
  SET
    hour_meter = COALESCE(v_latest_new_meter, GREATEST(COALESCE(hour_meter, 0), v_end_meter)),
    health_status = CASE
      WHEN COALESCE(health_status, 'active') = 'under_maintenance' THEN health_status
      WHEN v_is_breakdown = true OR v_machine_condition = 'breakdown' THEN 'breakdown'
      WHEN COALESCE(health_status, 'active') = 'breakdown' THEN 'active'
      ELSE COALESCE(health_status, 'active')
    END,
    updated_at = NOW()
  WHERE id = v_target_machine_id;

  INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, details, metadata, created_at)
  VALUES (
    v_actor_id,
    'machine.hour_log_edited',
    'machine_hour_log',
    p_log_id::text,
    to_jsonb(
      format(
        'User %s (%s) edited shift log %s (Machine: %s -> %s, Operator: %s -> %s, Date: %s, HMR: %s -> %s)',
        COALESCE(v_caller_name, v_caller_email, v_actor_id::text),
        v_caller_role,
        p_log_id::text,
        COALESCE(v_old_machine_code, v_old_log.machine_id::text),
        v_target_machine.machine_id,
        COALESCE(v_old_operator_name, v_old_log.operator_id::text, 'none'),
        COALESCE(v_target_operator_name, v_target_operator_id::text, 'none'),
        v_log_date::text,
        v_start_meter::text,
        v_end_meter::text
      )
    ),
    jsonb_build_object(
      'logId', p_log_id,
      'performedById', v_actor_id,
      'performedByName', v_caller_name,
      'performedByRole', v_caller_role,
      'machineChanged', (v_old_log.machine_id IS DISTINCT FROM v_target_machine_id),
      'operatorChanged', (v_old_log.operator_id IS DISTINCT FROM v_target_operator_id),
      'before', jsonb_build_object(
        'machineId', v_old_log.machine_id,
        'machineCode', v_old_machine_code,
        'operatorId', v_old_log.operator_id,
        'operatorName', v_old_operator_name,
        'clientId', v_old_log.client_id,
        'logDate', v_old_log.log_date,
        'startTime', v_old_log.start_time,
        'endTime', v_old_log.end_time,
        'startMeter', v_old_log.start_meter,
        'endMeter', v_old_log.end_meter,
        'overtimeHours', v_old_log.overtime_hours,
        'shiftCode', v_old_log.shift_code,
        'isBreakdown', v_old_log.is_breakdown,
        'remarks', v_old_log.remarks
      ),
      'after', jsonb_build_object(
        'machineId', v_target_machine_id,
        'machineCode', v_target_machine.machine_id,
        'operatorId', v_target_operator_id,
        'operatorName', v_target_operator_name,
        'clientId', v_resolved_client_id,
        'logDate', v_log_date,
        'startTime', v_start_time,
        'endTime', v_end_time,
        'startMeter', v_start_meter,
        'endMeter', v_end_meter,
        'overtimeHours', v_ot_hours,
        'shiftCode', v_shift_code,
        'isBreakdown', v_is_breakdown,
        'remarks', v_remarks
      )
    ),
    NOW()
  );

  RETURN jsonb_build_object(
    'success', true,
    'id', v_new_log.id,
    'log_id', v_new_log.id,
    'machine_id', v_new_log.machine_id,
    'machine_code', v_target_machine.machine_id,
    'operator_id', v_new_log.operator_id,
    'previous_operator_id', v_old_log.operator_id,
    'operator_changed', (v_old_log.operator_id IS DISTINCT FROM v_target_operator_id),
    'client_id', v_new_log.client_id,
    'site_id', v_new_log.site_id,
    'log_date', v_new_log.log_date,
    'end_date', v_new_log.end_date,
    'start_time', v_new_log.start_time,
    'end_time', v_new_log.end_time,
    'start_meter', v_new_log.start_meter,
    'end_meter', v_new_log.end_meter,
    'running_hours', GREATEST(0, v_new_log.end_meter - v_new_log.start_meter),
    'overtime_hours', v_new_log.overtime_hours,
    'normal_working_hours', v_new_log.normal_working_hours,
    'shift_code', v_new_log.shift_code,
    'client_shift_type', v_client_shift_type,
    'is_breakdown', v_new_log.is_breakdown,
    'breakdown_start_time', v_new_log.breakdown_start_time,
    'breakdown_end_time', v_new_log.breakdown_end_time,
    'breakdown_duration', v_new_log.breakdown_duration,
    'breakdown_hours', v_new_log.breakdown_hours,
    'remarks', v_new_log.remarks,
    'location', v_new_log.location,
    'machine_changed', (v_old_log.machine_id IS DISTINCT FROM v_target_machine_id),
    'previous_machine_id', v_old_log.machine_id
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_edit_shift_hour_log(
  uuid, uuid, date, date, timestamptz, timestamptz, numeric, numeric,
  text, text, numeric, numeric, text, text, boolean, text, text, text,
  numeric, text, text, text, uuid, uuid
) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.admin_edit_shift_hour_log(
  uuid, uuid, date, date, timestamptz, timestamptz, numeric, numeric,
  text, text, numeric, numeric, text, text, boolean, text, text, text,
  numeric, text, text, text, uuid, uuid
) TO authenticated, service_role;
