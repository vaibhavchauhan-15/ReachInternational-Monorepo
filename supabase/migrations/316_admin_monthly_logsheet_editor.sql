-- ============================================================================
-- Migration 316: Admin Monthly Machine Logsheet Editor (Read + Atomic Batch Save)
-- ============================================================================
-- Supports the desktop-only Operations -> Monthly Logsheet tab exclusively for
-- active `admin` and `super_admin` users:
--   1. Suppresses bulk notification noise in `producer_as1_assisted_log` when
--      `reach.suppress_log_notifications = '1'` (matching `producer_bd1_breakdown`).
--   2. Allows atomic slot staging (`app.admin_batch_logsheet_stage = 'on'`) inside
--      `check_machine_hour_log_shift_overlap` when deactivating existing logs
--      (`is_active_slot = false`) prior to validating re-activated/updated rows.
--   3. Adds `get_admin_machine_logsheet_data(p_machine_id, p_start_date, p_end_date, p_actor_id)`
--      returning machine metadata, client shift config, active shift codes,
--      overlapping operator assignments, previous closing HMR, and active logs.
--   4. Adds `admin_batch_save_machine_logsheet(p_payload)` for single-transaction,
--      swap-safe batch UPDATE + INSERT reconciliation, machines.hour_meter
--      recalculation, maintenance allowance recomputation, and consolidated audit.
-- ============================================================================

-- 1. Suppress assisted-log notification spam during bulk backfills / batch saves
CREATE OR REPLACE FUNCTION public.producer_as1_assisted_log()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_machine_code text;
BEGIN
  IF COALESCE(current_setting('reach.suppress_log_notifications', true), '') = '1' THEN
    RETURN NEW;
  END IF;

  BEGIN
    SELECT coalesce(machine_id, machine_name) INTO v_machine_code FROM public.machines WHERE id = NEW.machine_id;

    PERFORM public.enqueue_notification(
      p_user_id := NEW.operator_id,
      p_category := 'assignment',
      p_priority := 'normal',
      p_title := 'Shift Logged on Your Behalf',
      p_body := format('A supervisor recorded your shift on equipment %s (%s hrs).', coalesce(v_machine_code, 'Equipment'), coalesce(NEW.running_hours, 0)),
      p_deep_link := format('/operations?date=%s', NEW.log_date),
      p_dedupe_key := format('assisted:%s', NEW.id),
      p_source := 'producer:as1'
    );
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'producer_as1_assisted_log error on log %: %', NEW.id, SQLERRM;
  END;

  RETURN NEW;
END;
$function$;

-- 2. Allow staging deactivation inside admin_batch_save_machine_logsheet while
--    preserving strict overlap / future-end enforcement on every active row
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

  -- Staging pass inside admin_batch_save_machine_logsheet temporarily marks rows inactive
  -- before turning the GUC off and validating every updated/inserted active row cleanly.
  IF TG_OP = 'UPDATE'
     AND COALESCE(NEW.is_active_slot, true) = false
     AND current_setting('app.admin_batch_logsheet_stage', true) = 'on' THEN
    RETURN NEW;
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

-- 3. Read RPC: fetch everything needed for the admin machine monthly logsheet editor
CREATE OR REPLACE FUNCTION public.get_admin_machine_logsheet_data(
  p_machine_id uuid,
  p_start_date date,
  p_end_date date,
  p_actor_id uuid DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid          uuid := auth.uid();
  v_actor_id     uuid;
  v_caller_role  text;
  v_caller_stat  text;
  v_machine      RECORD;
  v_client       RECORD;
  v_prev_log     RECORD;
  v_today_ist    date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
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

  SELECT
    lower(trim(regexp_replace(COALESCE(u.role, ''), '[\s-]+', '_', 'g'))),
    lower(trim(COALESCE(u.status, 'active')))
  INTO v_caller_role, v_caller_stat
  FROM public.users u
  WHERE u.id = v_actor_id;

  IF v_caller_role IS NULL OR v_caller_stat <> 'active' OR v_caller_role NOT IN ('super_admin', 'admin') THEN
    RAISE EXCEPTION 'Forbidden: Only Super Admin or Admin users can access the monthly machine logsheet editor.'
      USING ERRCODE = '42501', DETAIL = 'FORBIDDEN_ADMIN_ONLY';
  END IF;

  IF p_machine_id IS NULL OR p_start_date IS NULL OR p_end_date IS NULL THEN
    RAISE EXCEPTION 'Machine ID, start date, and end date are required.' USING ERRCODE = '22023';
  END IF;

  IF p_start_date > p_end_date THEN
    RAISE EXCEPTION 'Start date (%) must be on or before end date (%).', p_start_date, p_end_date
      USING ERRCODE = '22023';
  END IF;

  IF (p_end_date - p_start_date) > 62 THEN
    RAISE EXCEPTION 'Date range cannot exceed 62 days in a single logsheet view.' USING ERRCODE = '22023';
  END IF;

  SELECT m.id, m.machine_id, m.machine_name, m.model, m.serial_number,
         m.hour_meter, m.status, m.health_status, m.client_id, m.site_id,
         m.city, m.state
  INTO v_machine
  FROM public.machines m
  WHERE m.id = p_machine_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Machine not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_machine.client_id IS NOT NULL THEN
    SELECT c.id, c.code, c.company_name, COALESCE(c.shift_type, 'fixed') AS shift_type,
           COALESCE(c.machine_type, 'fixed') AS machine_type,
           c.city, c.state, COALESCE(c.maintenance_allowance_minutes, 0) AS maintenance_allowance_minutes
    INTO v_client
    FROM public.clients c
    WHERE c.id = v_machine.client_id;
  END IF;

  SELECT l.id, l.log_date, l.end_meter, l.shift_code
  INTO v_prev_log
  FROM public.machine_hour_logs l
  WHERE l.machine_id = p_machine_id
    AND l.log_date < p_start_date
    AND COALESCE(l.is_active_slot, true) = true
    AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
    AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = l.id AND r.status = 'rejected')
  ORDER BY l.log_date DESC, l.end_datetime DESC NULLS LAST, l.created_at DESC, l.id DESC
  LIMIT 1;

  RETURN jsonb_build_object(
    'today_ist', v_today_ist,
    'machine', jsonb_build_object(
      'id', v_machine.id,
      'machine_id', v_machine.machine_id,
      'machine_name', v_machine.machine_name,
      'model', v_machine.model,
      'serial_number', v_machine.serial_number,
      'hour_meter', COALESCE(v_machine.hour_meter, 0),
      'status', v_machine.status,
      'health_status', v_machine.health_status,
      'client_id', v_machine.client_id,
      'site_id', v_machine.site_id,
      'city', v_machine.city,
      'state', v_machine.state
    ),
    'client', CASE
      WHEN v_client.id IS NOT NULL THEN jsonb_build_object(
        'id', v_client.id,
        'code', v_client.code,
        'company_name', v_client.company_name,
        'shift_type', v_client.shift_type,
        'machine_type', v_client.machine_type,
        'city', v_client.city,
        'state', v_client.state,
        'maintenance_allowance_minutes', v_client.maintenance_allowance_minutes
      )
      ELSE NULL
    END,
    'previous_closing', CASE
      WHEN v_prev_log.id IS NOT NULL THEN jsonb_build_object(
        'log_id', v_prev_log.id,
        'log_date', v_prev_log.log_date,
        'end_meter', v_prev_log.end_meter,
        'shift_code', v_prev_log.shift_code
      )
      ELSE NULL
    END,
    'shift_codes', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', sc.id,
        'code', sc.code,
        'name', sc.name,
        'start_time', to_char(sc.start_time, 'HH24:MI'),
        'end_time', to_char(sc.end_time, 'HH24:MI'),
        'crosses_midnight', sc.crosses_midnight,
        'scheduled_minutes', sc.scheduled_minutes,
        'normal_minutes', sc.normal_minutes,
        'display_order', sc.display_order
      ) ORDER BY sc.display_order ASC, sc.code ASC)
      FROM public.client_shift_codes sc
      WHERE sc.client_id = v_machine.client_id
        AND sc.is_active = true
    ), '[]'::jsonb),
    'assignments', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', oma.id,
        'operator_id', oma.operator_id,
        'operator_name', COALESCE(NULLIF(BTRIM(u.full_name), ''), u.email),
        'operator_employee_id', u.employee_id,
        'operator_status', u.status,
        'shift_code', oma.shift_code,
        'shift_start_time', CASE WHEN oma.shift_start_time IS NOT NULL THEN to_char(oma.shift_start_time, 'HH24:MI') ELSE NULL END,
        'shift_end_time', CASE WHEN oma.shift_end_time IS NOT NULL THEN to_char(oma.shift_end_time, 'HH24:MI') ELSE NULL END,
        'crosses_midnight', COALESCE(oma.crosses_midnight, false),
        'valid_from', oma.valid_from,
        'valid_to', oma.valid_to,
        'is_active', oma.is_active
      ) ORDER BY oma.valid_from ASC, oma.shift_code ASC NULLS LAST, oma.created_at ASC)
      FROM public.operator_machine_assignments oma
      JOIN public.users u ON u.id = oma.operator_id
      WHERE oma.machine_id = p_machine_id
        AND oma.valid_from <= p_end_date
        AND (oma.valid_to IS NULL OR oma.valid_to >= p_start_date)
    ), '[]'::jsonb),
    'logs', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', l.id,
        'machine_id', l.machine_id,
        'operator_id', l.operator_id,
        'operator_name', COALESCE(NULLIF(BTRIM(op.full_name), ''), op.email),
        'operator_employee_id', op.employee_id,
        'operator_status', op.status,
        'client_id', l.client_id,
        'site_id', l.site_id,
        'assignment_id', l.assignment_id,
        'log_date', l.log_date,
        'end_date', l.end_date,
        'start_time', CASE WHEN l.start_time IS NOT NULL THEN to_char(l.start_time, 'HH24:MI') ELSE NULL END,
        'end_time', CASE WHEN l.end_time IS NOT NULL THEN to_char(l.end_time, 'HH24:MI') ELSE NULL END,
        'start_meter', l.start_meter,
        'end_meter', l.end_meter,
        'running_hours', GREATEST(0, COALESCE(l.running_hours, l.end_meter - l.start_meter)),
        'normal_working_hours', COALESCE(l.normal_working_hours, 0),
        'overtime_hours', COALESCE(l.overtime_hours, 0),
        'ot_basis', COALESCE(l.ot_basis, 'stored'),
        'shift', l.shift,
        'shift_code', l.shift_code,
        'is_breakdown', COALESCE(l.is_breakdown, false),
        'breakdown_start_time', CASE WHEN l.breakdown_start_time IS NOT NULL THEN to_char(l.breakdown_start_time, 'HH24:MI') ELSE NULL END,
        'breakdown_end_time', CASE WHEN l.breakdown_end_time IS NOT NULL THEN to_char(l.breakdown_end_time, 'HH24:MI') ELSE NULL END,
        'breakdown_duration', l.breakdown_duration,
        'breakdown_hours', COALESCE(l.breakdown_hours, 0),
        'breakdown_minutes', COALESCE(l.breakdown_minutes, 0),
        'machine_condition', COALESCE(l.machine_condition, 'good'),
        'is_standby', COALESCE(l.is_standby, false),
        'standby_reason', l.standby_reason,
        'standby_minutes', COALESCE(l.standby_minutes, 0),
        'location', l.location,
        'remarks', l.remarks,
        'entered_by', l.entered_by,
        'entered_by_name', COALESCE(NULLIF(BTRIM(eb.full_name), ''), eb.email),
        'entry_source', l.entry_source,
        'conflict_flag', COALESCE(l.conflict_flag, false),
        'conflict_status', l.conflict_status,
        'created_at', l.created_at
      ) ORDER BY l.log_date ASC, l.start_datetime ASC NULLS LAST, l.shift_code ASC NULLS LAST, l.created_at ASC, l.id ASC)
      FROM public.machine_hour_logs l
      LEFT JOIN public.users op ON op.id = l.operator_id
      LEFT JOIN public.users eb ON eb.id = l.entered_by
      WHERE l.machine_id = p_machine_id
        AND l.log_date BETWEEN p_start_date AND p_end_date
        AND COALESCE(l.is_active_slot, true) = true
        AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
        AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = l.id AND r.status = 'rejected')
    ), '[]'::jsonb)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_admin_machine_logsheet_data(uuid, date, date, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_machine_logsheet_data(uuid, date, date, uuid) TO authenticated, service_role;

-- 4. Write RPC: Atomic, swap-safe batch SAVE (UPDATE existing + INSERT missing slots)
CREATE OR REPLACE FUNCTION public.admin_batch_save_machine_logsheet(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_uid                   uuid := auth.uid();
  v_actor_id              uuid;
  v_caller_role           text;
  v_caller_name           text;
  v_caller_email          text;
  v_caller_status         text;
  v_today_ist             date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_machine_id            uuid;
  v_machine               RECORD;
  v_client_id             uuid;
  v_site_id               uuid;
  v_client_shift_type     text := 'fixed';
  v_maint_allowance       integer := 0;
  v_default_location      text;
  v_batch_id              text;
  v_rows                  jsonb;
  v_row_count             integer;
  v_op_ids                uuid[] := '{}';
  v_op_id                 uuid;
  v_update_ids            uuid[] := '{}';
  v_seen_update_ids       uuid[] := '{}';
  v_affected_months       date[] := '{}';
  v_idx                   integer := 0;
  r                       RECORD;
  v_existing              public.machine_hour_logs%ROWTYPE;
  v_log_id                uuid;
  v_target_op_id          uuid;
  v_op_rec                RECORD;
  v_log_date              date;
  v_end_date              date;
  v_start_time            time;
  v_end_time              time;
  v_start_dt              timestamptz;
  v_end_dt                timestamptz;
  v_start_meter           numeric;
  v_end_meter             numeric;
  v_shift_code            text;
  v_shift_name            text;
  v_shift_sched_mins      integer;
  v_ot_basis              text;
  v_ot_hours              numeric;
  v_normal_hours          numeric;
  v_duration_hours        numeric;
  v_dur_minutes           integer;
  v_total_shift_minutes   integer;
  v_is_breakdown          boolean;
  v_bkd_start             time;
  v_bkd_end               time;
  v_bkd_dur               text;
  v_bkd_hours             numeric;
  v_bkd_minutes           integer;
  v_condition             text;
  v_remarks               text;
  v_is_standby            boolean;
  v_standby_reason        text;
  v_act_minutes           integer;
  v_updated_ids           uuid[] := '{}';
  v_inserted_ids          uuid[] := '{}';
  v_new_id                uuid;
  v_latest_meter          numeric;
  v_month_start           date;
BEGIN
  -- A. Strict admin / super_admin identity check
  IF v_uid IS NOT NULL THEN
    IF NULLIF(BTRIM(COALESCE(p_payload->>'actor_id', '')), '')::uuid IS NOT NULL
       AND (p_payload->>'actor_id')::uuid IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'FORBIDDEN: actor claim does not match authenticated user.'
        USING ERRCODE = '42501', DETAIL = 'FORBIDDEN_ACTOR_CLAIM';
    END IF;
    v_actor_id := v_uid;
  ELSIF auth.role() = 'service_role' OR session_user = 'postgres' THEN
    v_actor_id := NULLIF(BTRIM(COALESCE(p_payload->>'actor_id', '')), '')::uuid;
    IF v_actor_id IS NULL THEN
      RAISE EXCEPTION 'Authentication required: actor_id must be provided for service execution.'
        USING ERRCODE = '42501';
    END IF;
  ELSE
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT
    lower(trim(regexp_replace(COALESCE(u.role, ''), '[\s-]+', '_', 'g'))),
    COALESCE(NULLIF(BTRIM(u.full_name), ''), u.email),
    u.email,
    lower(trim(COALESCE(u.status, 'active')))
  INTO v_caller_role, v_caller_name, v_caller_email, v_caller_status
  FROM public.users u
  WHERE u.id = v_actor_id;

  IF v_caller_role IS NULL OR v_caller_status <> 'active' OR v_caller_role NOT IN ('super_admin', 'admin') THEN
    RAISE EXCEPTION 'Forbidden: Only active Super Admin or Admin users can save monthly logsheet batches.'
      USING ERRCODE = '42501', DETAIL = 'FORBIDDEN_ADMIN_ONLY';
  END IF;

  -- B. Validate envelope
  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'Invalid logsheet batch payload.' USING ERRCODE = '22023';
  END IF;

  v_machine_id := NULLIF(BTRIM(COALESCE(p_payload->>'machine_id', '')), '')::uuid;
  IF v_machine_id IS NULL THEN
    RAISE EXCEPTION 'A valid machine_id is required.' USING ERRCODE = '22023';
  END IF;

  v_rows := p_payload->'rows';
  IF v_rows IS NULL OR jsonb_typeof(v_rows) <> 'array' THEN
    RAISE EXCEPTION 'Payload must contain a rows array.' USING ERRCODE = '22023';
  END IF;

  v_row_count := jsonb_array_length(v_rows);
  IF v_row_count < 1 OR v_row_count > 300 THEN
    RAISE EXCEPTION 'Batch save must contain between 1 and 300 modified rows (received %).', v_row_count
      USING ERRCODE = '22023';
  END IF;

  v_batch_id := LEFT(
    COALESCE(NULLIF(BTRIM(p_payload->>'batch_id'), ''), encode(gen_random_bytes(8), 'hex')),
    64
  );

  -- C. Deterministic advisory locks: machine first, then sorted unique operator IDs
  PERFORM pg_advisory_xact_lock(hashtext('machine_log_' || v_machine_id::text));

  FOR r IN SELECT elem FROM jsonb_array_elements(v_rows) AS t(elem) LOOP
    v_log_id := NULLIF(BTRIM(COALESCE(r.elem->>'log_id', '')), '')::uuid;
    IF v_log_id IS NOT NULL THEN
      IF v_log_id = ANY(v_seen_update_ids) THEN
        RAISE EXCEPTION 'Duplicate log_id % in batch payload.', v_log_id USING ERRCODE = '22023';
      END IF;
      v_seen_update_ids := array_append(v_seen_update_ids, v_log_id);
      v_update_ids := array_append(v_update_ids, v_log_id);
    END IF;

    v_target_op_id := NULLIF(BTRIM(COALESCE(r.elem->>'operator_id', '')), '')::uuid;
    IF v_target_op_id IS NOT NULL THEN
      v_op_ids := array_append(v_op_ids, v_target_op_id);
    END IF;
  END LOOP;

  IF array_length(v_update_ids, 1) > 0 THEN
    FOR v_op_id IN
      SELECT DISTINCT l.operator_id
      FROM public.machine_hour_logs l
      WHERE l.id = ANY(v_update_ids) AND l.operator_id IS NOT NULL
    LOOP
      v_op_ids := array_append(v_op_ids, v_op_id);
    END LOOP;
  END IF;

  FOR v_op_id IN
    SELECT DISTINCT x FROM unnest(v_op_ids) AS t(x) ORDER BY x ASC
  LOOP
    PERFORM pg_advisory_xact_lock(hashtext('operator_log_' || v_op_id::text));
  END LOOP;

  -- D. Lock target machine & resolve client/site context
  SELECT m.id, m.machine_id, m.client_id, m.site_id, m.status, m.health_status, m.hour_meter
  INTO v_machine
  FROM public.machines m
  WHERE m.id = v_machine_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Selected machine not found.' USING ERRCODE = '23503';
  END IF;

  IF LOWER(COALESCE(v_machine.status, '')) IN ('decommissioned', 'scrapped') THEN
    RAISE EXCEPTION 'Cannot save logsheet entries for decommissioned or scrapped machine %.',
      COALESCE(v_machine.machine_id, v_machine_id::text)
      USING ERRCODE = '23514';
  END IF;

  v_client_id := v_machine.client_id;
  v_site_id   := NULL;
  IF v_machine.site_id IS NOT NULL AND v_client_id IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.client_sites cs
      WHERE cs.id = v_machine.site_id AND cs.client_id = v_client_id
    ) THEN
      v_site_id := v_machine.site_id;
    END IF;
  END IF;
  IF v_site_id IS NULL AND v_client_id IS NOT NULL THEN
    SELECT cs.id INTO v_site_id
    FROM public.client_sites cs
    WHERE cs.client_id = v_client_id
    ORDER BY COALESCE(cs.is_default, false) DESC, cs.created_at ASC
    LIMIT 1;
  END IF;

  IF v_client_id IS NOT NULL THEN
    SELECT COALESCE(c.shift_type, 'fixed'), COALESCE(c.maintenance_allowance_minutes, 0)
    INTO v_client_shift_type, v_maint_allowance
    FROM public.clients c
    WHERE c.id = v_client_id;
  END IF;
  v_client_shift_type := COALESCE(v_client_shift_type, 'fixed');

  IF v_site_id IS NOT NULL THEN
    SELECT COALESCE(NULLIF(btrim(cs.site_name), ''), NULLIF(btrim(cs.city), ''))
    INTO v_default_location
    FROM public.client_sites cs
    WHERE cs.id = v_site_id;
  END IF;
  IF v_default_location IS NULL AND v_client_id IS NOT NULL THEN
    SELECT NULLIF(BTRIM(concat_ws(', ', NULLIF(btrim(c.city), ''), NULLIF(btrim(c.district), ''), NULLIF(btrim(c.state), ''))), '')
    INTO v_default_location
    FROM public.clients c
    WHERE c.id = v_client_id;
  END IF;

  -- E. Preflight Lock + Validate every row before modifying anything
  v_idx := 0;
  FOR r IN SELECT elem FROM jsonb_array_elements(v_rows) AS t(elem) LOOP
    v_idx := v_idx + 1;
    v_log_id := NULLIF(BTRIM(COALESCE(r.elem->>'log_id', '')), '')::uuid;

    IF v_log_id IS NOT NULL THEN
      SELECT *
      INTO v_existing
      FROM public.machine_hour_logs l
      WHERE l.id = v_log_id
      FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Row %: Log entry % no longer exists.', v_idx, v_log_id
          USING ERRCODE = 'P0002', DETAIL = 'LOG_NOT_FOUND';
      END IF;

      IF v_existing.machine_id IS DISTINCT FROM v_machine_id THEN
        RAISE EXCEPTION 'Row %: Log entry does not belong to the selected machine.', v_idx
          USING ERRCODE = '23514', DETAIL = 'MACHINE_MISMATCH';
      END IF;

      IF COALESCE(v_existing.is_active_slot, true) = false
         OR EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = v_existing.id) THEN
        RAISE EXCEPTION 'Row %: Shift log % is inactive or already superseded.', v_idx, v_log_id
          USING ERRCODE = '23514', DETAIL = 'LOG_ALREADY_REPLACED';
      END IF;
    END IF;

    v_target_op_id := NULLIF(BTRIM(COALESCE(r.elem->>'operator_id', '')), '')::uuid;
    IF v_target_op_id IS NULL THEN
      RAISE EXCEPTION 'Row % (%): Operator is required before saving.',
        v_idx, COALESCE(r.elem->>'log_date', '?')
        USING ERRCODE = '22023';
    END IF;

    SELECT u.id, COALESCE(NULLIF(BTRIM(u.full_name), ''), u.email) AS full_name, lower(trim(COALESCE(u.status, 'active'))) AS status
    INTO v_op_rec
    FROM public.users u
    WHERE u.id = v_target_op_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Row %: Selected operator does not exist.', v_idx USING ERRCODE = '23503';
    END IF;

    IF (v_log_id IS NULL OR v_existing.operator_id IS DISTINCT FROM v_target_op_id)
       AND v_op_rec.status IN ('inactive', 'deactivated', 'suspended', 'terminated') THEN
      RAISE EXCEPTION 'Row %: Cannot assign shift log to inactive operator %.',
        v_idx, COALESCE(v_op_rec.full_name, v_target_op_id::text)
        USING ERRCODE = '23514';
    END IF;

    BEGIN
      v_log_date    := (r.elem->>'log_date')::date;
      v_start_meter := (r.elem->>'start_meter')::numeric;
      v_end_meter   := (r.elem->>'end_meter')::numeric;
      v_ot_hours    := ROUND(GREATEST(0, COALESCE((r.elem->>'overtime_hours')::numeric, 0)), 2);
      v_is_standby  := COALESCE((r.elem->>'is_standby')::boolean, false);
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Row %: Invalid date, meter reading, or overtime hours format.', v_idx
        USING ERRCODE = '22023';
    END;

    IF v_log_date IS NULL OR v_log_date > v_today_ist THEN
      RAISE EXCEPTION 'Row % (%): Log date is missing or in the future.',
        v_idx, COALESCE(r.elem->>'log_date', '?')
        USING ERRCODE = '22023';
    END IF;

    IF v_start_meter IS NULL OR v_end_meter IS NULL OR v_start_meter < 0 OR v_end_meter < 0 THEN
      RAISE EXCEPTION 'Row % (%): Hour meter readings must be non-negative numbers.',
        v_idx, v_log_date
        USING ERRCODE = '23514';
    END IF;

    IF v_end_meter < v_start_meter THEN
      RAISE EXCEPTION 'Row % (%): Closed HMR (%) cannot be less than Start HMR (%).',
        v_idx, v_log_date, v_end_meter, v_start_meter
        USING ERRCODE = '23514';
    END IF;

    IF (v_end_meter - v_start_meter) > 24 THEN
      RAISE EXCEPTION 'Row % (%): Running hours (%) cannot exceed 24 hours in a single shift.',
        v_idx, v_log_date, (v_end_meter - v_start_meter)
        USING ERRCODE = '23514';
    END IF;

    IF v_ot_hours > 24 THEN
      RAISE EXCEPTION 'Row % (%): Overtime hours (%) cannot exceed 24 hours.',
        v_idx, v_log_date, v_ot_hours
        USING ERRCODE = '23514';
    END IF;

    IF v_is_standby THEN
      IF v_end_meter <> v_start_meter THEN
        RAISE EXCEPTION 'Row % (%): Standby rows must have Closed HMR equal to Start HMR.',
          v_idx, v_log_date
          USING ERRCODE = '23514';
      END IF;
    ELSE
      BEGIN
        v_start_time := NULLIF(BTRIM(COALESCE(r.elem->>'start_time', '')), '')::time;
        v_end_time   := NULLIF(BTRIM(COALESCE(r.elem->>'end_time', '')), '')::time;
      EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'Row % (%): Invalid shift start/end time format.', v_idx, v_log_date
          USING ERRCODE = '22023';
      END;

      IF v_start_time IS NULL OR v_end_time IS NULL THEN
        RAISE EXCEPTION 'Row % (%): Shift In Time and Out Time are required.', v_idx, v_log_date
          USING ERRCODE = '22023';
      END IF;

      IF v_end_time <= v_start_time THEN
        v_end_date := (v_log_date + INTERVAL '1 day')::date;
      ELSE
        v_end_date := v_log_date;
      END IF;

      v_start_dt := ((v_log_date::text || ' ' || v_start_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata');
      v_end_dt   := ((v_end_date::text || ' ' || v_end_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata');

      IF v_end_dt <= v_start_dt THEN
        RAISE EXCEPTION 'Row % (%): Shift end time must be after start time.', v_idx, v_log_date
          USING ERRCODE = '23514';
      END IF;

      IF v_end_dt > (NOW() + INTERVAL '1 minute') THEN
        RAISE EXCEPTION 'Row % (%): Cannot save shift before shift end time (%).',
          v_idx, v_log_date, to_char(v_end_dt AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH12:MI AM')
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END LOOP;

  -- F. Staging + trigger controls
  PERFORM set_config('app.admin_shift_edit', 'on', true);
  PERFORM set_config('app.explicit_overtime', 'on', true);
  PERFORM set_config('reach.suppress_log_notifications', '1', true);

  IF array_length(v_update_ids, 1) > 0 THEN
    PERFORM set_config('app.admin_batch_logsheet_stage', 'on', true);
    UPDATE public.machine_hour_logs
    SET is_active_slot = false
    WHERE id = ANY(v_update_ids)
      AND machine_id = v_machine_id;
    PERFORM set_config('app.admin_batch_logsheet_stage', 'off', true);
  END IF;

  -- G. Pass 2A: Apply all UPDATE rows first (preserves swap & standby->working ordering)
  --    Then Pass 2B: Apply all INSERT rows. Any failure rolls back the full transaction.
  FOR r IN
    SELECT
      elem,
      ord,
      (NULLIF(BTRIM(COALESCE(elem->>'log_id', '')), '') IS NULL) AS is_insert
    FROM jsonb_array_elements(v_rows) WITH ORDINALITY AS t(elem, ord)
    ORDER BY (NULLIF(BTRIM(COALESCE(elem->>'log_id', '')), '') IS NULL) ASC, ord ASC
  LOOP
    v_log_id       := NULLIF(BTRIM(COALESCE(r.elem->>'log_id', '')), '')::uuid;
    v_target_op_id := NULLIF(BTRIM(COALESCE(r.elem->>'operator_id', '')), '')::uuid;
    v_log_date     := (r.elem->>'log_date')::date;
    v_start_meter  := (r.elem->>'start_meter')::numeric;
    v_end_meter    := (r.elem->>'end_meter')::numeric;
    v_ot_hours     := ROUND(GREATEST(0, COALESCE((r.elem->>'overtime_hours')::numeric, 0)), 2);
    v_is_standby   := COALESCE((r.elem->>'is_standby')::boolean, false);
    v_remarks      := NULLIF(LEFT(BTRIM(COALESCE(r.elem->>'remarks', '')), 500), '');

    IF v_log_id IS NOT NULL THEN
      SELECT * INTO v_existing FROM public.machine_hour_logs WHERE id = v_log_id;
    END IF;

    IF v_is_standby THEN
      v_start_time       := '00:00:00'::time;
      v_end_time         := '00:00:00'::time;
      v_end_date         := v_log_date;
      v_start_dt         := ((v_log_date::text || ' 00:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata');
      v_end_dt           := v_start_dt;
      v_ot_hours         := 0;
      v_normal_hours     := 0;
      v_is_breakdown     := false;
      v_bkd_start        := NULL;
      v_bkd_end          := NULL;
      v_bkd_dur          := NULL;
      v_bkd_hours        := 0;
      v_bkd_minutes      := 0;
      v_condition        := COALESCE(NULLIF(BTRIM(COALESCE(r.elem->>'machine_condition', '')), ''), 'good');
      IF v_condition NOT IN ('good', 'fair', 'needs_attention', 'breakdown') THEN
        v_condition := 'good';
      END IF;
      v_standby_reason   := COALESCE(NULLIF(BTRIM(COALESCE(r.elem->>'standby_reason', '')), ''), v_existing.standby_reason, 'client_requested_standby');
      IF v_client_shift_type = 'variable' THEN
        v_shift_code       := NULL;
        v_shift_name       := NULL;
        v_ot_basis         := 'daily';
        v_shift_sched_mins := 480;
      ELSE
        v_shift_code       := NULLIF(UPPER(TRIM(regexp_replace(COALESCE(r.elem->>'shift_code', ''), '^shift\s*', '', 'i'))), '');
        v_shift_name       := CASE WHEN v_shift_code IS NOT NULL THEN 'Shift ' || v_shift_code ELSE NULL END;
        v_ot_basis         := 'stored';
        v_shift_sched_mins := 480;
      END IF;
    ELSE
      v_standby_reason := NULL;
      v_start_time     := (r.elem->>'start_time')::time;
      v_end_time       := (r.elem->>'end_time')::time;
      IF v_end_time <= v_start_time THEN
        v_end_date := (v_log_date + INTERVAL '1 day')::date;
      ELSE
        v_end_date := v_log_date;
      END IF;
      v_start_dt       := ((v_log_date::text || ' ' || v_start_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata');
      v_end_dt         := ((v_end_date::text || ' ' || v_end_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata');
      v_dur_minutes    := ROUND(EXTRACT(EPOCH FROM (v_end_dt - v_start_dt)) / 60.0)::integer;
      v_duration_hours := ROUND(v_dur_minutes / 60.0, 2);

      IF v_client_shift_type = 'variable' THEN
        v_shift_code       := NULL;
        v_shift_name       := NULL;
        v_ot_basis         := 'daily';
        v_shift_sched_mins := GREATEST(60, v_dur_minutes);
        v_normal_hours     := GREATEST(0.0, ROUND(v_duration_hours - v_ot_hours, 2));
      ELSE
        v_shift_code := NULLIF(UPPER(TRIM(regexp_replace(COALESCE(r.elem->>'shift_code', ''), '^shift\s*', '', 'i'))), '');
        IF v_shift_code IS NULL AND v_client_id IS NOT NULL THEN
          SELECT sc.code, sc.name, sc.scheduled_minutes
          INTO v_shift_code, v_shift_name, v_shift_sched_mins
          FROM public.client_shift_codes sc
          WHERE sc.client_id = v_client_id AND sc.is_active = true
          ORDER BY (sc.start_time = v_start_time) DESC, sc.display_order ASC, sc.code ASC
          LIMIT 1;
        ELSIF v_client_id IS NOT NULL THEN
          SELECT sc.name, sc.scheduled_minutes
          INTO v_shift_name, v_shift_sched_mins
          FROM public.client_shift_codes sc
          WHERE sc.client_id = v_client_id
            AND sc.is_active = true
            AND UPPER(sc.code) = v_shift_code
          LIMIT 1;
        END IF;
        v_shift_code       := COALESCE(v_shift_code, 'S1');
        v_shift_name       := COALESCE(NULLIF(BTRIM(v_shift_name), ''), 'Shift ' || v_shift_code);
        v_shift_sched_mins := COALESCE(NULLIF(v_shift_sched_mins, 0), v_dur_minutes, 480);
        v_ot_basis         := 'stored';
        v_normal_hours     := CASE
          WHEN v_duration_hours >= 7.95 THEN 8.0
          ELSE GREATEST(0.0, ROUND(v_duration_hours - v_ot_hours, 2))
        END;
      END IF;

      v_is_breakdown := COALESCE((r.elem->>'is_breakdown')::boolean, false);
      IF v_is_breakdown THEN
        v_bkd_start := NULLIF(BTRIM(COALESCE(r.elem->>'breakdown_start_time', '')), '')::time;
        v_bkd_end   := NULLIF(BTRIM(COALESCE(r.elem->>'breakdown_end_time', '')), '')::time;
        v_bkd_hours := GREATEST(0, COALESCE((r.elem->>'breakdown_hours')::numeric, 0));
        v_bkd_dur   := NULLIF(LEFT(BTRIM(COALESCE(r.elem->>'breakdown_duration', '')), 100), '');
        v_condition := COALESCE(NULLIF(BTRIM(COALESCE(r.elem->>'machine_condition', '')), ''), 'breakdown');
        IF v_condition NOT IN ('good', 'fair', 'needs_attention', 'breakdown') THEN
          v_condition := 'breakdown';
        END IF;

        IF v_bkd_start IS NOT NULL AND v_bkd_end IS NOT NULL THEN
          IF v_bkd_end >= v_bkd_start THEN
            v_bkd_minutes := ROUND(EXTRACT(EPOCH FROM (v_bkd_end - v_bkd_start)) / 60.0)::integer;
          ELSE
            v_bkd_minutes := ROUND(EXTRACT(EPOCH FROM ((v_bkd_end + INTERVAL '24 hours') - v_bkd_start)) / 60.0)::integer;
          END IF;
          v_bkd_hours := ROUND(v_bkd_minutes / 60.0, 2);
        ELSIF v_bkd_hours > 0 THEN
          v_bkd_minutes := ROUND(v_bkd_hours * 60.0)::integer;
        ELSE
          v_bkd_minutes := 0;
        END IF;

        v_total_shift_minutes := v_dur_minutes + CASE WHEN v_client_shift_type = 'fixed' THEN ROUND(v_ot_hours * 60.0)::integer ELSE 0 END;
        IF v_total_shift_minutes > 0 AND v_bkd_minutes > v_total_shift_minutes THEN
          RAISE EXCEPTION 'Row % (%): Breakdown duration (% hrs) cannot exceed total shift duration (% hrs).',
            r.ord, v_log_date, ROUND(v_bkd_minutes / 60.0, 2), ROUND(v_total_shift_minutes / 60.0, 2)
            USING ERRCODE = '23514';
        END IF;

        v_act_minutes := ROUND((v_end_meter - v_start_meter) * 60.0)::integer + v_bkd_minutes;
      ELSE
        v_bkd_start   := NULL;
        v_bkd_end     := NULL;
        v_bkd_dur     := NULL;
        v_bkd_hours   := 0;
        v_bkd_minutes := 0;
        v_condition   := COALESCE(NULLIF(BTRIM(COALESCE(r.elem->>'machine_condition', '')), ''), 'good');
        IF v_condition NOT IN ('good', 'fair', 'needs_attention') THEN
          v_condition := 'good';
        END IF;
        v_act_minutes := ROUND((v_end_meter - v_start_meter) * 60.0)::integer;
      END IF;

      IF v_client_shift_type = 'variable' AND v_act_minutes > (v_dur_minutes + 30) THEN
        RAISE EXCEPTION 'Row % (%): Running meter (% hrs) + breakdown (% min) exceed shift duration (% min) by more than 30 minutes.',
          r.ord, v_log_date, (v_end_meter - v_start_meter), v_bkd_minutes, v_dur_minutes
          USING ERRCODE = '23514';
      END IF;
    END IF;

    BEGIN
      IF v_log_id IS NOT NULL THEN
        UPDATE public.machine_hour_logs
        SET
          is_active_slot          = true,
          operator_id             = v_target_op_id,
          client_id               = COALESCE(v_existing.client_id, v_client_id),
          site_id                 = CASE WHEN v_existing.client_id IS NOT NULL THEN v_existing.site_id ELSE v_site_id END,
          log_date                = v_log_date,
          end_date                = v_end_date,
          start_time              = v_start_time,
          end_time                = v_end_time,
          start_datetime          = v_start_dt,
          end_datetime            = v_end_dt,
          start_meter             = v_start_meter,
          end_meter               = v_end_meter,
          overtime_hours          = v_ot_hours,
          normal_working_hours    = v_normal_hours,
          ot_basis                = v_ot_basis,
          shift                   = v_shift_name,
          shift_code              = v_shift_code,
          shift_scheduled_minutes = v_shift_sched_mins,
          is_breakdown            = v_is_breakdown,
          breakdown_start_time    = v_bkd_start,
          breakdown_end_time      = v_bkd_end,
          breakdown_duration      = v_bkd_dur,
          breakdown_hours         = v_bkd_hours,
          breakdown_minutes       = COALESCE(v_bkd_minutes, 0),
          maintenance_minutes     = CASE WHEN v_is_breakdown THEN COALESCE(v_maint_allowance, 0) ELSE 0 END,
          machine_condition       = v_condition,
          is_standby              = v_is_standby,
          standby_reason          = v_standby_reason,
          standby_minutes         = CASE WHEN v_is_standby THEN 480 ELSE 0 END,
          location                = COALESCE(v_existing.location, v_default_location),
          remarks                 = v_remarks
        WHERE id = v_log_id;

        v_updated_ids := array_append(v_updated_ids, v_log_id);
        IF (v_is_breakdown OR v_existing.is_breakdown) AND COALESCE(v_existing.client_id, v_client_id) IS NOT NULL THEN
          v_affected_months := array_append(v_affected_months, date_trunc('month', v_log_date)::date);
          IF v_existing.log_date IS DISTINCT FROM v_log_date THEN
            v_affected_months := array_append(v_affected_months, date_trunc('month', v_existing.log_date)::date);
          END IF;
        END IF;
      ELSE
        INSERT INTO public.machine_hour_logs (
          machine_id, operator_id, client_id, site_id,
          log_date, end_date, start_time, end_time, start_datetime, end_datetime,
          start_meter, end_meter,
          shift, shift_code, shift_scheduled_minutes, normal_working_hours, overtime_hours, ot_basis,
          is_breakdown, breakdown_start_time, breakdown_end_time, breakdown_duration, breakdown_hours, breakdown_minutes,
          machine_condition, is_standby, standby_reason, standby_minutes,
          location, remarks, entered_by, entry_source, idempotency_key
        ) VALUES (
          v_machine_id, v_target_op_id, v_client_id, v_site_id,
          v_log_date, v_end_date, v_start_time, v_end_time, v_start_dt, v_end_dt,
          v_start_meter, v_end_meter,
          v_shift_name, v_shift_code, v_shift_sched_mins, v_normal_hours, v_ot_hours, v_ot_basis,
          v_is_breakdown, v_bkd_start, v_bkd_end, v_bkd_dur, v_bkd_hours, COALESCE(v_bkd_minutes, 0),
          v_condition, v_is_standby, v_standby_reason, CASE WHEN v_is_standby THEN 480 ELSE 0 END,
          v_default_location, v_remarks, v_actor_id, v_caller_role,
          format('lse_%s_%s_%s', v_batch_id, r.ord, replace(gen_random_uuid()::text, '-', ''))
        )
        RETURNING id INTO v_new_id;

        v_inserted_ids := array_append(v_inserted_ids, v_new_id);
        IF v_is_breakdown AND v_client_id IS NOT NULL THEN
          v_affected_months := array_append(v_affected_months, date_trunc('month', v_log_date)::date);
        END IF;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Row % (% Shift %): %',
        r.ord,
        v_log_date,
        COALESCE(v_shift_code, 'Variable'),
        SQLERRM
        USING ERRCODE = COALESCE(NULLIF(SQLSTATE, ''), '23514');
    END;
  END LOOP;

  -- H. Reconcile machine's latest hour meter accurately (corrects prior inflated spikes)
  SELECT l.end_meter
  INTO v_latest_meter
  FROM public.machine_hour_logs l
  WHERE l.machine_id = v_machine_id
    AND COALESCE(l.is_active_slot, true) = true
    AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
    AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews rev WHERE rev.log_id = l.id AND rev.status = 'rejected')
  ORDER BY l.log_date DESC, l.end_datetime DESC NULLS LAST, l.created_at DESC, l.id DESC
  LIMIT 1;

  IF v_latest_meter IS NOT NULL THEN
    UPDATE public.machines
    SET hour_meter = v_latest_meter,
        updated_at = NOW()
    WHERE id = v_machine_id;
  END IF;

  -- I. Recompute monthly maintenance allowances for touched breakdown months
  IF v_client_id IS NOT NULL AND array_length(v_affected_months, 1) > 0 THEN
    FOR v_month_start IN SELECT DISTINCT m FROM unnest(v_affected_months) AS t(m) LOOP
      PERFORM public.recompute_maintenance(v_machine_id, v_client_id, v_month_start);
    END LOOP;
  END IF;

  -- J. Consolidated structured audit log
  INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, details, metadata, created_at)
  VALUES (
    v_actor_id,
    'machine.logsheet_batch_saved',
    'machine',
    v_machine_id::text,
    to_jsonb(
      format(
        'User %s (%s) saved monthly logsheet batch for %s (%s updated, %s inserted, HMR -> %s)',
        COALESCE(v_caller_name, v_caller_email, v_actor_id::text),
        v_caller_role,
        COALESCE(v_machine.machine_id, v_machine_id::text),
        COALESCE(array_length(v_updated_ids, 1), 0),
        COALESCE(array_length(v_inserted_ids, 1), 0),
        COALESCE(v_latest_meter, v_machine.hour_meter, 0)
      )
    ),
    jsonb_build_object(
      'batchId', v_batch_id,
      'machineId', v_machine_id,
      'machineCode', v_machine.machine_id,
      'clientId', v_client_id,
      'performedById', v_actor_id,
      'performedByName', v_caller_name,
      'performedByRole', v_caller_role,
      'updatedCount', COALESCE(array_length(v_updated_ids, 1), 0),
      'insertedCount', COALESCE(array_length(v_inserted_ids, 1), 0),
      'updatedLogIds', to_jsonb(v_updated_ids),
      'insertedLogIds', to_jsonb(v_inserted_ids),
      'previousMachineHourMeter', v_machine.hour_meter,
      'newMachineHourMeter', COALESCE(v_latest_meter, v_machine.hour_meter)
    ),
    NOW()
  );

  RETURN jsonb_build_object(
    'success', true,
    'batch_id', v_batch_id,
    'machine_id', v_machine_id,
    'machine_code', v_machine.machine_id,
    'machine_hour_meter', COALESCE(v_latest_meter, v_machine.hour_meter, 0),
    'updated_count', COALESCE(array_length(v_updated_ids, 1), 0),
    'inserted_count', COALESCE(array_length(v_inserted_ids, 1), 0),
    'updated_ids', to_jsonb(v_updated_ids),
    'inserted_ids', to_jsonb(v_inserted_ids)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_batch_save_machine_logsheet(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_batch_save_machine_logsheet(jsonb) TO authenticated, service_role;
