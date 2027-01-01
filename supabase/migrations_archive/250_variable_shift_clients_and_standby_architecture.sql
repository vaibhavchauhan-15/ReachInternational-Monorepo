-- ==============================================================================
-- Migration 250: Variable-Shift Clients, Machine Standby, Decoupled Reviews,
--               Read-Time Cumulative Overtime & Parity Architecture
-- ==============================================================================
-- 1. Schema Extensions:
--    - clients.shift_type text ('fixed' | 'variable', default 'fixed')
--    - machine_hour_logs.is_standby boolean (default false)
--    - machine_hour_logs.standby_reason text (weather_heavy_rain, client_site_stoppage, client_no_material, client_requested_standby)
--    - machine_hour_logs.standby_minutes integer (default 0)
--    - machine_hour_logs.ot_basis text ('stored' | 'daily', default 'stored')
--    - machine_hour_logs.replaces_log_id uuid (self-reference)
-- 2. Scoped Partial Unique Indexes on machine_hour_logs (WHERE ot_basis = 'stored' AND is_standby = false)
-- 3. Decoupled Review Audit Table: public.machine_log_reviews + RLS + RPC review_machine_log()
-- 4. Invariant Triggers:
--    - trg_check_machine_hour_log_shift_overlap: Standby & replacement exemption
--    - trg_fn_mhl_variable_shift_invariants: Mechanical plausibility & standby exclusivity
--    - trg_fn_auto_flag_machine_hour_log_reviews: Auto-flagging standby, mechanical gaps, high OT
-- 5. Atomic Entry Upgrades:
--    - submit_operator_hour_log_atomic(): Supports actual start/end times, standby, ot_basis = 'daily'
-- 6. Roster & Assignment Upgrades:
--    - assign_operator_machine_on_date_atomic() & save_machine_roster_on_date_atomic(): Skip nominal time overlap on variable clients
--    - sync_operator_shift_ranges(): Skip placeholder range insertion for variable clients
-- 7. View & Reporting Read-Models:
--    - public.machine_hour_log_effective: Cumulative window-function overtime across split shifts
--    - get_operator_entry_context(): Returns client.shift_type, variable presets, and standby context
--    - get_pending_shift_slots(): Suppresses SP1 reminders for variable clients
--    - set_client_shift_type(): Configuration RPC for administrators
-- 8. Reloads PostgREST schema cache via NOTIFY pgrst.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Schema Extensions
-- ------------------------------------------------------------------------------
ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS shift_type text NOT NULL DEFAULT 'fixed'
  CHECK (shift_type IN ('fixed', 'variable'));

ALTER TABLE public.machine_hour_logs
  ADD COLUMN IF NOT EXISTS is_standby boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS standby_reason text
    CHECK (standby_reason IS NULL OR standby_reason IN (
      'weather_heavy_rain',
      'client_site_stoppage',
      'client_no_material',
      'client_requested_standby'
    )),
  ADD COLUMN IF NOT EXISTS standby_minutes integer NOT NULL DEFAULT 0
    CHECK (standby_minutes >= 0),
  ADD COLUMN IF NOT EXISTS ot_basis text NOT NULL DEFAULT 'stored'
    CHECK (ot_basis IN ('stored', 'daily')),
  ADD COLUMN IF NOT EXISTS replaces_log_id uuid REFERENCES public.machine_hour_logs(id);

-- Standby logs have start_datetime = end_datetime, adjust datetime order constraint
ALTER TABLE public.machine_hour_logs
  DROP CONSTRAINT IF EXISTS machine_hour_logs_datetime_order;

ALTER TABLE public.machine_hour_logs
  ADD CONSTRAINT machine_hour_logs_datetime_order
  CHECK (end_datetime > start_datetime OR (is_standby IS TRUE AND end_datetime = start_datetime));

-- Performance indexes for variable logs and overtime evaluation
CREATE INDEX IF NOT EXISTS idx_mhl_operator_log_date_start
  ON public.machine_hour_logs (operator_id, log_date, start_datetime ASC);

CREATE INDEX IF NOT EXISTS idx_mhl_machine_log_date_start
  ON public.machine_hour_logs (machine_id, log_date, start_datetime ASC);

CREATE INDEX IF NOT EXISTS idx_mhl_replaces_log_id
  ON public.machine_hour_logs (replaces_log_id)
  WHERE replaces_log_id IS NOT NULL;

-- ------------------------------------------------------------------------------
-- 2. Recreate Unique Indexes Scoped to Stored Overtime (Fixed Clients Only)
-- ------------------------------------------------------------------------------
DROP INDEX IF EXISTS public.uq_machine_hour_logs_machine_date_shift;
CREATE UNIQUE INDEX uq_machine_hour_logs_machine_date_shift
  ON public.machine_hour_logs (machine_id, log_date, shift_code)
  WHERE shift_code IS NOT NULL AND ot_basis = 'stored' AND is_standby = false;

DROP INDEX IF EXISTS public.uq_machine_hour_logs_operator_date_shift;
CREATE UNIQUE INDEX uq_machine_hour_logs_operator_date_shift
  ON public.machine_hour_logs (operator_id, log_date, shift_code)
  WHERE operator_id IS NOT NULL AND shift_code IS NOT NULL AND ot_basis = 'stored' AND is_standby = false;

DROP INDEX IF EXISTS public.idx_mhl_assignment_log_date_unique;
CREATE UNIQUE INDEX idx_mhl_assignment_log_date_unique
  ON public.machine_hour_logs (assignment_id, log_date)
  WHERE assignment_id IS NOT NULL AND ot_basis = 'stored' AND is_standby = false;

-- Standby uniqueness: Maximum 1 standby record per machine per date
CREATE UNIQUE INDEX IF NOT EXISTS uq_machine_hour_logs_machine_date_standby
  ON public.machine_hour_logs (machine_id, log_date)
  WHERE is_standby = true;

-- ------------------------------------------------------------------------------
-- 3. Decoupled Review Audit Table (Preserves machine_hour_logs Immutability)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.machine_log_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  log_id uuid NOT NULL REFERENCES public.machine_hour_logs(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'flagged' CHECK (status IN ('flagged', 'approved', 'rejected')),
  flagged_reasons text[] NOT NULL DEFAULT '{}',
  reviewed_by uuid REFERENCES public.users(id),
  reviewed_at timestamptz,
  review_notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_machine_log_reviews_log UNIQUE (log_id)
);

CREATE INDEX IF NOT EXISTS idx_machine_log_reviews_status ON public.machine_log_reviews (status);

ALTER TABLE public.machine_log_reviews ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "machine_log_reviews_select" ON public.machine_log_reviews;
CREATE POLICY "machine_log_reviews_select"
  ON public.machine_log_reviews
  FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "machine_log_reviews_manage" ON public.machine_log_reviews;
CREATE POLICY "machine_log_reviews_manage"
  ON public.machine_log_reviews
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.users
      WHERE users.id = auth.uid()
        AND users.role IN ('super_admin', 'admin', 'manager', 'supervisor')
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.users
      WHERE users.id = auth.uid()
        AND users.role IN ('super_admin', 'admin', 'manager', 'supervisor')
    )
  );

-- ------------------------------------------------------------------------------
-- 4. Standard Operator Daily Minutes Helper
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.operator_daily_standard_minutes(p_operator_id uuid DEFAULT NULL)
RETURNS integer
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT 480; -- 8 hours standard daily shift
$$;

GRANT EXECUTE ON FUNCTION public.operator_daily_standard_minutes(uuid) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 5. Upgrade check_machine_hour_log_shift_overlap Trigger Function
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_machine_hour_log_shift_overlap()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_conflicting_log RECORD;
  v_conflicting_op_log RECORD;
BEGIN
  -- A. Concurrency Protection: Serialize concurrent inserts for the same machine and operator
  IF NEW.machine_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('machine_log_' || NEW.machine_id::text));
  END IF;
  IF NEW.operator_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('operator_log_' || NEW.operator_id::text));
  END IF;

  -- B. Auto-populate / normalize datetime fields in Asia/Kolkata timezone
  IF NEW.is_standby = true THEN
    -- Standby logs represent a full day zero-duration state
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
      -- Overnight shift detected (e.g. 10:00 PM to 06:00 AM)
      NEW.end_date := (NEW.log_date + INTERVAL '1 day')::date;
    ELSE
      -- Daytime shift on log_date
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

    -- C2. Future Shift End Guard: Operator cannot enter logs before shift end
    -- 1-minute grace margin accommodates minor client-server clock drift
    IF NEW.end_datetime > (NOW() + INTERVAL '1 minute') THEN
      RAISE EXCEPTION 'Cannot log before shift end. (end_dt=%, now=%)', NEW.end_datetime, NOW()
        USING ERRCODE = '23514';
    END IF;

    -- D. Check for overlapping interval on the exact same machine
    SELECT id, start_datetime, end_datetime, log_date, start_time, end_time
    INTO v_conflicting_log
    FROM public.machine_hour_logs
    WHERE machine_id = NEW.machine_id
      AND id <> COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid)
      AND is_standby = false
      AND (NEW.replaces_log_id IS NULL OR id <> NEW.replaces_log_id)
      AND NOT (id IN (SELECT replaces_log_id FROM public.machine_hour_logs WHERE replaces_log_id IS NOT NULL))
      AND NOT EXISTS (
        SELECT 1 FROM public.machine_log_reviews r
        WHERE r.log_id = machine_hour_logs.id AND r.status = 'rejected'
      )
      AND start_datetime IS NOT NULL
      AND end_datetime IS NOT NULL
      AND tstzrange(start_datetime, end_datetime, '[)') && tstzrange(NEW.start_datetime, NEW.end_datetime, '[)')
    ORDER BY start_datetime ASC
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
        AND (NEW.replaces_log_id IS NULL OR l.id <> NEW.replaces_log_id)
        AND NOT (l.id IN (SELECT replaces_log_id FROM public.machine_hour_logs WHERE replaces_log_id IS NOT NULL))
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

-- ------------------------------------------------------------------------------
-- 6. Invariant & Mechanical Plausibility Trigger Function (BEFORE INSERT)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_fn_mhl_variable_shift_invariants()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_client_shift_type text := 'fixed';
  v_dur_minutes       integer;
  v_act_minutes       integer;
BEGIN
  -- Resolve client shift type
  IF NEW.client_id IS NOT NULL THEN
    SELECT shift_type INTO v_client_shift_type FROM public.clients WHERE id = NEW.client_id;
  ELSIF NEW.machine_id IS NOT NULL THEN
    SELECT c.shift_type INTO v_client_shift_type
    FROM public.machines m
    JOIN public.clients c ON c.id = m.client_id
    WHERE m.id = NEW.machine_id;
  END IF;
  v_client_shift_type := COALESCE(v_client_shift_type, 'fixed');

  -- A. Standby Exclusivity and Validation
  IF NEW.is_standby = true THEN
    -- Meter cannot advance during full-day standby
    IF NEW.end_meter <> NEW.start_meter THEN
      RAISE EXCEPTION 'Standby log error: End meter (%) must equal start meter (%) on standby days.',
        NEW.end_meter, NEW.start_meter
        USING ERRCODE = '23514';
    END IF;

    IF NEW.standby_reason IS NULL THEN
      RAISE EXCEPTION 'Standby reason is mandatory for standby shift logs.' USING ERRCODE = '23514';
    END IF;

    -- Mutually exclusive with operational logs on the same machine & date
    IF EXISTS (
      SELECT 1 FROM public.machine_hour_logs
      WHERE machine_id = NEW.machine_id
        AND log_date = NEW.log_date
        AND is_standby = false
        AND (NEW.replaces_log_id IS NULL OR id <> NEW.replaces_log_id)
        AND NOT (id IN (SELECT replaces_log_id FROM public.machine_hour_logs WHERE replaces_log_id IS NOT NULL))
        AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = machine_hour_logs.id AND r.status = 'rejected')
    ) THEN
      RAISE EXCEPTION 'Cannot record standby: Equipment already has recorded operational shift logs on date %. For partial idle during work, enter standby minutes inside the operational shift log.',
        NEW.log_date
        USING ERRCODE = '23514';
    END IF;

    NEW.normal_working_hours := 0;
    NEW.overtime_hours := 0;
    NEW.running_hours := 0;
  ELSE
    -- An operational log cannot be submitted if machine is marked standby for that entire date
    IF EXISTS (
      SELECT 1 FROM public.machine_hour_logs
      WHERE machine_id = NEW.machine_id
        AND log_date = NEW.log_date
        AND is_standby = true
        AND (NEW.replaces_log_id IS NULL OR id <> NEW.replaces_log_id)
        AND NOT (id IN (SELECT replaces_log_id FROM public.machine_hour_logs WHERE replaces_log_id IS NOT NULL))
        AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = machine_hour_logs.id AND r.status = 'rejected')
    ) THEN
      RAISE EXCEPTION 'Cannot record shift log: Equipment is already marked as full-day standby on date %.',
        NEW.log_date
        USING ERRCODE = '23514';
    END IF;

    -- B. Mechanical Plausibility Guard for Operational Shifts
    IF NEW.start_datetime IS NOT NULL AND NEW.end_datetime IS NOT NULL THEN
      v_dur_minutes := ROUND(EXTRACT(EPOCH FROM (NEW.end_datetime - NEW.start_datetime)) / 60.0)::integer;
      v_act_minutes := ROUND((NEW.end_meter - NEW.start_meter) * 60)
                       + COALESCE(NEW.breakdown_minutes, 0)
                       + COALESCE(NEW.standby_minutes, 0);

      IF v_dur_minutes > (24 * 60) THEN
        RAISE EXCEPTION 'Shift duration (% hours) cannot exceed 24 hours in a single log.',
          ROUND(v_dur_minutes / 60.0, 1)
          USING ERRCODE = '23514';
      END IF;

      -- For variable clients: Hard-block if mechanical sum exceeds clock duration by > 30 minutes
      IF v_client_shift_type = 'variable' AND v_act_minutes > (v_dur_minutes + 30) THEN
        RAISE EXCEPTION 'Mechanical mismatch: Recorded running meter (% h), breakdown (% m), and standby (% m) exceed shift duration (% m) by more than 30 minutes.',
          (NEW.end_meter - NEW.start_meter),
          COALESCE(NEW.breakdown_minutes, 0),
          COALESCE(NEW.standby_minutes, 0),
          v_dur_minutes
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_mhl_variable_shift_invariants ON public.machine_hour_logs;
CREATE TRIGGER trg_mhl_variable_shift_invariants
  BEFORE INSERT ON public.machine_hour_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_mhl_variable_shift_invariants();

-- ------------------------------------------------------------------------------
-- 7. Automatic Flagging for Review Trigger Function (AFTER INSERT)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_fn_auto_flag_machine_hour_log_reviews()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_reasons     text[] := '{}';
  v_dur_minutes integer;
  v_act_minutes integer;
BEGIN
  -- 1. Full-day standby entries require supervisor confirmation
  IF NEW.is_standby = true THEN
    v_reasons := array_append(v_reasons, 'standby_entry');
  END IF;

  -- 2. Mechanical Discrepancy soft flag (> 6 min excess)
  IF NEW.is_standby = false AND NEW.start_datetime IS NOT NULL AND NEW.end_datetime IS NOT NULL THEN
    v_dur_minutes := ROUND(EXTRACT(EPOCH FROM (NEW.end_datetime - NEW.start_datetime)) / 60.0)::integer;
    v_act_minutes := ROUND((NEW.end_meter - NEW.start_meter) * 60)
                     + COALESCE(NEW.breakdown_minutes, 0)
                     + COALESCE(NEW.standby_minutes, 0);

    IF v_act_minutes > (v_dur_minutes + 6) THEN
      v_reasons := array_append(v_reasons, 'mechanical_discrepancy');
    END IF;
  END IF;

  -- 3. Excessive Overtime Flag (> 4 hours overtime or > 14 hours duration)
  IF NEW.overtime_hours > 4 OR (NEW.is_standby = false AND v_dur_minutes > (14 * 60)) THEN
    v_reasons := array_append(v_reasons, 'excessive_overtime');
  END IF;

  -- 4. Extended Breakdown (> 4 hours breakdown)
  IF COALESCE(NEW.breakdown_minutes, 0) > 240 THEN
    v_reasons := array_append(v_reasons, 'extended_breakdown');
  END IF;

  -- Insert flagged review record if reasons detected
  IF array_length(v_reasons, 1) > 0 THEN
    INSERT INTO public.machine_log_reviews (log_id, status, flagged_reasons)
    VALUES (NEW.id, 'flagged', v_reasons)
    ON CONFLICT (log_id) DO NOTHING;
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_auto_flag_machine_hour_log_reviews ON public.machine_hour_logs;
CREATE TRIGGER trg_auto_flag_machine_hour_log_reviews
  AFTER INSERT ON public.machine_hour_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_auto_flag_machine_hour_log_reviews();

-- ------------------------------------------------------------------------------
-- 8. Upgrade submit_operator_hour_log_atomic() RPC
-- ------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.submit_operator_hour_log_atomic(uuid, uuid, uuid, text, date, date, timestamp with time zone, timestamp with time zone, numeric, numeric, text, text, numeric, numeric, boolean, text, text, text, numeric, text, text, text, text, text, uuid, uuid);
DROP FUNCTION IF EXISTS public.submit_operator_hour_log_atomic(uuid, uuid, uuid, text, date, date, timestamp with time zone, timestamp with time zone, numeric, numeric, text, text, numeric, numeric, boolean, text, text, text, numeric, text, text, text, text, text, uuid, uuid, boolean, text, integer, uuid);

CREATE OR REPLACE FUNCTION public.submit_operator_hour_log_atomic(
  p_machine_id uuid,
  p_operator_id uuid,
  p_client_id uuid DEFAULT NULL::uuid,
  p_shift_code text DEFAULT NULL::text,
  p_log_date date DEFAULT NULL::date,
  p_end_date date DEFAULT NULL::date,
  p_start_datetime timestamp with time zone DEFAULT NULL::timestamp with time zone,
  p_end_datetime timestamp with time zone DEFAULT NULL::timestamp with time zone,
  p_start_meter numeric DEFAULT 0,
  p_end_meter numeric DEFAULT 0,
  p_start_time text DEFAULT NULL::text,
  p_end_time text DEFAULT NULL::text,
  p_overtime_hours numeric DEFAULT 0,
  p_normal_working_hours numeric DEFAULT 8,
  p_is_breakdown boolean DEFAULT false,
  p_breakdown_start_time text DEFAULT NULL::text,
  p_breakdown_end_time text DEFAULT NULL::text,
  p_breakdown_duration text DEFAULT NULL::text,
  p_breakdown_hours numeric DEFAULT 0,
  p_shift text DEFAULT NULL::text,
  p_machine_condition text DEFAULT 'good'::text,
  p_location text DEFAULT NULL::text,
  p_remarks text DEFAULT NULL::text,
  p_idempotency_key text DEFAULT NULL::text,
  p_entered_by uuid DEFAULT NULL::uuid,
  p_assignment_id uuid DEFAULT NULL::uuid,
  p_is_standby boolean DEFAULT false,
  p_standby_reason text DEFAULT NULL::text,
  p_standby_minutes integer DEFAULT 0,
  p_replaces_log_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_actor_id               UUID;
  v_entry_source           TEXT;
  v_log_id                 UUID;
  v_audit_meta             JSONB;
  v_resolved_client_id     UUID;
  v_client_shift_type      TEXT := 'fixed';
  v_resolved_site_id       UUID;
  v_resolved_location      TEXT := p_location;
  v_idempotency_key        TEXT;
  v_start_time             TIME;
  v_end_time               TIME;
  v_breakdown_start_time   TIME;
  v_breakdown_end_time     TIME;
  v_log_date               DATE;
  v_end_date               DATE;
  v_start_datetime         TIMESTAMPTZ;
  v_end_datetime           TIMESTAMPTZ;
  v_shift_code             TEXT;
  v_shift_name             TEXT;
  v_normal_hours           NUMERIC;
  v_ot_hours               NUMERIC := COALESCE(p_overtime_hours, 0);
  v_ot_basis               TEXT := 'stored';
  v_caller_role            TEXT;
  v_breakdown_minutes      INTEGER;
  v_maintenance_minutes    INTEGER;
  v_assigned_shift_codes   TEXT[];
  v_is_assisted_override   BOOLEAN := false;
  v_existing_machine_log   RECORD;
  v_existing_op_log        RECORD;
  v_resolved_assignment_id UUID;
  v_today_ist              DATE;
  v_start_meter            NUMERIC := COALESCE(p_start_meter, 0);
  v_end_meter              NUMERIC := COALESCE(p_end_meter, 0);
  v_duration_hours         NUMERIC;
BEGIN
  v_today_ist := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_log_date  := COALESCE(p_log_date, v_today_ist);

  -- 1. Determine actor and entry attribution
  v_actor_id := COALESCE(p_entered_by, auth.uid(), p_operator_id);

  IF v_actor_id = p_operator_id THEN
    SELECT role INTO v_caller_role FROM public.users WHERE id = v_actor_id;
    IF v_caller_role != 'operator' AND v_caller_role NOT IN ('super_admin', 'admin', 'manager', 'supervisor') THEN
      RAISE EXCEPTION 'Not authorized to submit shift log' USING ERRCODE = '42501';
    END IF;
    v_entry_source := 'operator';
  ELSE
    SELECT role INTO v_caller_role FROM public.users WHERE id = v_actor_id;
    IF v_caller_role IN ('super_admin', 'admin', 'manager') THEN
      v_entry_source := v_caller_role;
    ELSIF v_caller_role = 'supervisor' THEN
      IF NOT (
        public.is_operator_under_supervisor(v_actor_id, p_operator_id)
        OR EXISTS (
          SELECT 1 FROM public.machines m
          WHERE m.id = p_machine_id
            AND (
              m.current_supervisor_id = v_actor_id
              OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[v_actor_id])
              OR (
                m.client_id IS NOT NULL AND EXISTS (
                  SELECT 1 FROM public.client_supervisors cs
                  WHERE cs.client_id = m.client_id AND cs.supervisor_id = v_actor_id
                )
              )
            )
        )
      ) THEN
        RAISE EXCEPTION 'Not authorized: Supervisors can only fill shift entries for operators or machinery assigned under their supervision.'
          USING ERRCODE = '42501';
      END IF;
      v_entry_source := 'supervisor';
    ELSE
      RAISE EXCEPTION 'Not authorized to enter shift logs on behalf of operators. Only authorized supervisors, managers, and administrators are permitted.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  -- 1b. Equipment Assignment Enforcement for Operator Self-Entry
  IF v_entry_source = 'operator' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.operator_machine_assignments oma
      WHERE oma.machine_id  = p_machine_id
        AND oma.operator_id = p_operator_id
        AND oma.valid_from <= v_log_date
        AND (oma.valid_to IS NULL OR oma.valid_to >= v_log_date)
    ) THEN
      RAISE EXCEPTION 'Operator is not authorized to submit shift logs for this equipment on date %. You must have a valid assignment covering this work date.',
        v_log_date
        USING ERRCODE = '42501';
    END IF;
  END IF;

  -- 2. Client, Site & Shift-Type Resolution
  IF p_client_id IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.client_sites WHERE id = p_client_id) THEN
      v_resolved_site_id := p_client_id;
      SELECT client_id INTO v_resolved_client_id FROM public.client_sites WHERE id = v_resolved_site_id;
    ELSE
      v_resolved_client_id := p_client_id;
    END IF;
  ELSE
    SELECT client_id, site_id INTO v_resolved_client_id, v_resolved_site_id FROM public.machines WHERE id = p_machine_id;
  END IF;

  IF v_resolved_client_id IS NOT NULL THEN
    SELECT COALESCE(shift_type, 'fixed') INTO v_client_shift_type FROM public.clients WHERE id = v_resolved_client_id;
  END IF;

  -- 3. Meter Validation
  IF p_is_standby = true THEN
    IF p_end_meter IS NOT NULL AND p_end_meter <> COALESCE(p_start_meter, 0) THEN
      RAISE EXCEPTION 'Standby log error: End meter (%) must equal start meter (%) on standby days.',
        p_end_meter, p_start_meter
        USING ERRCODE = '23514';
    END IF;
    v_start_meter := COALESCE(p_start_meter, 0);
    v_end_meter   := v_start_meter;
  ELSE
    IF v_start_meter < 0 OR v_end_meter < 0 THEN
      RAISE EXCEPTION 'Hour meter readings cannot be negative (start: %, end: %)', v_start_meter, v_end_meter
        USING ERRCODE = '23514';
    END IF;

    IF v_end_meter < v_start_meter THEN
      RAISE EXCEPTION 'End meter reading (%) cannot be less than start meter reading (%)', v_end_meter, v_start_meter
        USING ERRCODE = '23514';
    END IF;

    IF (v_end_meter - v_start_meter) > 24 THEN
      RAISE EXCEPTION 'Machine running hours (%) cannot exceed 24 hours in a single log', (v_end_meter - v_start_meter)
        USING ERRCODE = '23514';
    END IF;
  END IF;

  -- 4. Machine Operational Status Guard
  IF EXISTS (
    SELECT 1 FROM public.machines
    WHERE id = p_machine_id AND (status = 'inactive' OR health_status = 'under_maintenance')
  ) THEN
    RAISE EXCEPTION 'Cannot record machine log for equipment currently in maintenance or inactive status'
      USING ERRCODE = '23514';
  END IF;

  -- 5. Shift Code Resolution
  v_shift_code := NULLIF(TRIM(COALESCE(p_shift_code, p_shift)), '');
  IF v_shift_code IS NOT NULL THEN
    v_shift_code := regexp_replace(v_shift_code, '^shift\\s*', '', 'i');
  END IF;

  -- 6. Normalization of Dates and Times
  IF p_is_standby = true THEN
    v_end_date := v_log_date;
    v_start_time := '00:00:00'::TIME;
    v_end_time := '00:00:00'::TIME;
    v_start_datetime := ((v_log_date::text || ' 00:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata');
    v_end_datetime := v_start_datetime;
    v_normal_hours := 0;
    v_ot_hours := 0;
    v_ot_basis := 'daily';
  ELSE
    v_end_date   := COALESCE(p_end_date, v_log_date);
    v_start_time := NULLIF(TRIM(p_start_time), '')::TIME;
    v_end_time   := NULLIF(TRIM(p_end_time), '')::TIME;
    v_breakdown_start_time := NULLIF(TRIM(p_breakdown_start_time), '')::TIME;
    v_breakdown_end_time   := NULLIF(TRIM(p_breakdown_end_time), '')::TIME;
    v_start_datetime := p_start_datetime;
    v_end_datetime   := p_end_datetime;

    -- Default nominal times from shift code when omitted
    IF v_start_time IS NULL THEN
      v_start_time := CASE v_shift_code
        WHEN 'A'  THEN '06:00:00'::TIME
        WHEN 'B'  THEN '14:00:00'::TIME
        WHEN 'C'  THEN '22:00:00'::TIME
        WHEN 'S1' THEN '08:00:00'::TIME
        WHEN 'S2' THEN '16:00:00'::TIME
        WHEN 'S3' THEN '00:00:00'::TIME
        ELSE           '08:00:00'::TIME
      END;
    END IF;

    IF v_end_time IS NULL THEN
      v_end_time := CASE v_shift_code
        WHEN 'A'  THEN '14:00:00'::TIME
        WHEN 'B'  THEN '22:00:00'::TIME
        WHEN 'C'  THEN '06:00:00'::TIME
        WHEN 'S1' THEN '16:00:00'::TIME
        WHEN 'S2' THEN '00:00:00'::TIME
        WHEN 'S3' THEN '08:00:00'::TIME
        ELSE           '16:00:00'::TIME
      END;
    END IF;

    IF v_start_datetime IS NULL THEN
      v_start_datetime := ((v_log_date::text || ' ' || v_start_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata');
    END IF;

    IF v_end_datetime IS NULL THEN
      IF v_end_time <= v_start_time AND v_end_date = v_log_date THEN
        v_end_date := (v_log_date + INTERVAL '1 day')::date;
      END IF;
      v_end_datetime := ((v_end_date::text || ' ' || v_end_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata');
    END IF;

    -- Variable client vs Fixed client overtime assignment
    IF v_client_shift_type = 'variable' THEN
      v_ot_basis := 'daily';
      v_duration_hours := ROUND(EXTRACT(EPOCH FROM (v_end_datetime - v_start_datetime)) / 3600.0, 2);
      v_normal_hours := v_duration_hours;
      v_ot_hours := 0; -- Computed dynamically at read time via window function
    ELSE
      v_ot_basis := 'stored';
      v_normal_hours := COALESCE(p_normal_working_hours, 8);
      v_ot_hours := COALESCE(p_overtime_hours, 0);
    END IF;
  END IF;

  -- 7. Operator 7-Day Retrospective Window Guard [today - 6, today]
  IF v_entry_source = 'operator' THEN
    IF v_log_date < (v_today_ist - 6) OR v_log_date > v_today_ist THEN
      RAISE EXCEPTION 'Operators can only record logs within the allowed 7-day retrospective window IST (date %, allowed: % to %)',
        v_log_date, (v_today_ist - 6), v_today_ist
        USING ERRCODE = '23514';
    END IF;
  END IF;

  -- 8. Authoritative Assignment ID Resolution
  IF v_shift_code IS NOT NULL THEN
    SELECT oma.id INTO v_resolved_assignment_id
    FROM public.operator_machine_assignments oma
    WHERE oma.machine_id  = p_machine_id
      AND oma.operator_id = p_operator_id
      AND oma.valid_from <= v_log_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_log_date)
      AND lower(trim(regexp_replace(oma.shift_code, '^shift\\s*', '', 'i'))) = lower(trim(v_shift_code))
    ORDER BY oma.valid_from DESC
    LIMIT 1;
  END IF;

  IF v_resolved_assignment_id IS NULL AND p_assignment_id IS NOT NULL THEN
    SELECT oma.id INTO v_resolved_assignment_id
    FROM public.operator_machine_assignments oma
    WHERE oma.id = p_assignment_id
      AND oma.machine_id  = p_machine_id
      AND oma.operator_id = p_operator_id
      AND oma.valid_from <= v_log_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_log_date);
  END IF;

  IF v_resolved_assignment_id IS NULL THEN
    SELECT oma.id INTO v_resolved_assignment_id
    FROM public.operator_machine_assignments oma
    WHERE oma.machine_id  = p_machine_id
      AND oma.operator_id = p_operator_id
      AND oma.valid_from <= v_log_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_log_date)
    ORDER BY oma.valid_from DESC
    LIMIT 1;
  END IF;

  -- 9. Assigned Shift Code Enforcement
  IF p_operator_id IS NOT NULL AND p_machine_id IS NOT NULL THEN
    SELECT ARRAY_AGG(DISTINCT shift_code)
    INTO v_assigned_shift_codes
    FROM public.operator_machine_assignments
    WHERE machine_id  = p_machine_id
      AND operator_id = p_operator_id
      AND valid_from <= v_log_date
      AND (valid_to IS NULL OR valid_to >= v_log_date)
      AND shift_code IS NOT NULL;

    IF v_assigned_shift_codes IS NOT NULL AND array_length(v_assigned_shift_codes, 1) > 0 THEN
      IF v_shift_code IS NOT NULL THEN
        IF NOT EXISTS (
          SELECT 1 FROM unnest(v_assigned_shift_codes) c
          WHERE lower(trim(regexp_replace(c, '^shift\\s*', '', 'i'))) = lower(trim(v_shift_code))
        ) THEN
          IF v_entry_source = 'operator' THEN
            RAISE EXCEPTION 'Operator is assigned to Shift % on this equipment, but attempted to log for Shift %. Please select your assigned shift slot.',
              array_to_string(v_assigned_shift_codes, ', '), v_shift_code
              USING ERRCODE = '23514';
          ELSE
            v_is_assisted_override := true;
          END IF;
        END IF;
      ELSE
        IF array_length(v_assigned_shift_codes, 1) = 1 THEN
          v_shift_code := v_assigned_shift_codes[1];
        ELSE
          RAISE EXCEPTION 'Operator is assigned to shifts % on this equipment. Please select which assigned shift is being logged.',
            array_to_string(v_assigned_shift_codes, ', ')
            USING ERRCODE = '23514';
        END IF;
      END IF;
    END IF;
  END IF;

  v_shift_name := COALESCE(p_shift, CASE WHEN v_shift_code IS NOT NULL THEN 'Shift ' || v_shift_code ELSE 'Standard Shift' END);

  -- 10. Duplicate Machine Shift Guard (Enforced on Fixed Clients Only)
  IF v_client_shift_type = 'fixed' AND p_is_standby = false THEN
    IF v_resolved_assignment_id IS NOT NULL THEN
      SELECT id, start_meter, end_meter, operator_id, normal_working_hours, breakdown_minutes, maintenance_minutes
      INTO v_existing_machine_log
      FROM public.machine_hour_logs
      WHERE assignment_id = v_resolved_assignment_id
        AND log_date = v_log_date
        AND ot_basis = 'stored'
        AND is_standby = false
        AND (p_replaces_log_id IS NULL OR id <> p_replaces_log_id)
      LIMIT 1;
    ELSIF v_shift_code IS NOT NULL THEN
      SELECT id, start_meter, end_meter, operator_id, normal_working_hours, breakdown_minutes, maintenance_minutes
      INTO v_existing_machine_log
      FROM public.machine_hour_logs
      WHERE machine_id = p_machine_id
        AND log_date = v_log_date
        AND shift_code = v_shift_code
        AND ot_basis = 'stored'
        AND is_standby = false
        AND (p_replaces_log_id IS NULL OR id <> p_replaces_log_id)
      LIMIT 1;
    END IF;

    IF v_existing_machine_log.id IS NOT NULL THEN
      IF v_existing_machine_log.operator_id = p_operator_id
         AND v_existing_machine_log.start_meter = v_start_meter
         AND v_existing_machine_log.end_meter = v_end_meter THEN
        RETURN jsonb_build_object(
          'success',               true,
          'id',                    v_existing_machine_log.id,
          'log_id',                v_existing_machine_log.id,
          'machine_id',            p_machine_id,
          'operator_id',           p_operator_id,
          'site_id',               v_resolved_site_id,
          'log_date',              v_log_date,
          'start_meter',           v_start_meter,
          'end_meter',             v_end_meter,
          'running_hours',         GREATEST(0, v_end_meter - v_start_meter),
          'normal_working_hours',  v_existing_machine_log.normal_working_hours,
          'overtime_hours',        COALESCE(p_overtime_hours, 0),
          'breakdown_minutes',     v_existing_machine_log.breakdown_minutes,
          'maintenance_minutes',   v_existing_machine_log.maintenance_minutes,
          'shift_code',            v_shift_code,
          'entry_source',          v_entry_source,
          'is_assisted_override',  v_is_assisted_override,
          'already_logged',        true
        );
      ELSE
        RAISE EXCEPTION 'A log for Shift % on date % has already been recorded for this equipment (Start: %, End: %). Duplicate entries are not permitted.',
          v_shift_code, v_log_date, v_existing_machine_log.start_meter, v_existing_machine_log.end_meter
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;

  -- 11. Location Resolution
  IF v_resolved_location IS NULL AND v_resolved_site_id IS NOT NULL THEN
    SELECT COALESCE(NULLIF(btrim(site_name), ''), NULLIF(btrim(city), ''))
    INTO v_resolved_location FROM public.client_sites WHERE id = v_resolved_site_id;
  END IF;

  IF v_resolved_location IS NULL AND v_resolved_client_id IS NOT NULL THEN
    SELECT concat_ws(', ', NULLIF(btrim(city), ''), NULLIF(btrim(district), ''), NULLIF(btrim(state), ''))
    INTO v_resolved_location FROM public.clients WHERE id = v_resolved_client_id;
  END IF;

  -- 12. Ensure Idempotency Key
  v_idempotency_key := COALESCE(
    NULLIF(TRIM(p_idempotency_key), ''),
    'ihl_' || replace(gen_random_uuid()::text, '-', '')
  );

  -- 13. Compute Breakdown Minutes
  v_breakdown_minutes := 0;
  IF p_is_breakdown = true THEN
    IF p_breakdown_hours > 0 THEN
      v_breakdown_minutes := ROUND(p_breakdown_hours * 60);
    ELSIF v_breakdown_start_time IS NOT NULL AND v_breakdown_end_time IS NOT NULL THEN
      IF v_breakdown_end_time >= v_breakdown_start_time THEN
        v_breakdown_minutes := ROUND(EXTRACT(EPOCH FROM (v_breakdown_end_time - v_breakdown_start_time)) / 60);
      ELSE
        v_breakdown_minutes := ROUND(EXTRACT(EPOCH FROM ((v_breakdown_end_time + INTERVAL '24 hours') - v_breakdown_start_time)) / 60);
      END IF;
    END IF;
  END IF;

  -- 14. Compute Maintenance Allowance
  v_maintenance_minutes := 0;
  IF v_resolved_client_id IS NOT NULL THEN
    SELECT COALESCE(maintenance_allowance_minutes, 0)
    INTO v_maintenance_minutes FROM public.clients WHERE id = v_resolved_client_id;
  END IF;

  -- 15. Insert into machine_hour_logs
  INSERT INTO public.machine_hour_logs (
    machine_id, operator_id, client_id, site_id,
    assignment_id,
    log_date, end_date, start_datetime, end_datetime,
    start_meter, end_meter, start_time, end_time,
    overtime_hours, normal_working_hours,
    is_breakdown, breakdown_start_time, breakdown_end_time,
    breakdown_duration, breakdown_hours, breakdown_minutes, maintenance_minutes,
    shift, shift_code, machine_condition, location, remarks,
    idempotency_key, entered_by, entry_source,
    is_standby, standby_reason, standby_minutes, ot_basis, replaces_log_id
  ) VALUES (
    p_machine_id, p_operator_id, v_resolved_client_id, v_resolved_site_id,
    v_resolved_assignment_id,
    v_log_date, v_end_date, v_start_datetime, v_end_datetime,
    v_start_meter, v_end_meter, v_start_time, v_end_time,
    v_ot_hours, v_normal_hours,
    COALESCE(p_is_breakdown, false), v_breakdown_start_time, v_breakdown_end_time,
    p_breakdown_duration, COALESCE(p_breakdown_hours, 0),
    COALESCE(v_breakdown_minutes, 0), COALESCE(v_maintenance_minutes, 0),
    v_shift_name, v_shift_code,
    COALESCE(p_machine_condition, 'good'),
    v_resolved_location, p_remarks,
    v_idempotency_key, v_actor_id, v_entry_source,
    COALESCE(p_is_standby, false), p_standby_reason, COALESCE(p_standby_minutes, 0),
    v_ot_basis, p_replaces_log_id
  )
  RETURNING id INTO v_log_id;

  -- 16. Update Machine hour_meter (NON-REGRESSING GREATEST), current_operator_id, health_status
  UPDATE public.machines
  SET
    hour_meter          = GREATEST(COALESCE(hour_meter, 0), v_end_meter),
    current_operator_id = p_operator_id,
    health_status       = CASE
      WHEN COALESCE(p_is_breakdown, false) = true OR p_machine_condition = 'breakdown' THEN 'breakdown'
      ELSE 'active'
    END,
    updated_at = NOW()
  WHERE id = p_machine_id;

  -- 17. Record Structured Audit Log
  v_audit_meta := jsonb_build_object(
    'logId',              v_log_id,
    'assignmentId',       v_resolved_assignment_id,
    'startMeter',         v_start_meter,
    'endMeter',           v_end_meter,
    'runningHours',       (v_end_meter - v_start_meter),
    'normalWorkingHours', v_normal_hours,
    'overtimeHours',      v_ot_hours,
    'startTime',          v_start_time,
    'endTime',            v_end_time,
    'shiftCode',          v_shift_code,
    'isStandby',          COALESCE(p_is_standby, false),
    'standbyReason',      p_standby_reason,
    'otBasis',            v_ot_basis,
    'condition',          p_machine_condition,
    'idempotencyKey',     v_idempotency_key,
    'enteredBy',          v_actor_id,
    'entrySource',        v_entry_source,
    'isAssistedOverride', v_is_assisted_override
  );

  INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, metadata, details, created_at)
  VALUES (
    v_actor_id, 'machine.hour_logged', 'machine', p_machine_id::text,
    v_audit_meta, v_audit_meta, NOW()
  );

  RETURN jsonb_build_object(
    'success',              true,
    'id',                   v_log_id,
    'log_id',               v_log_id,
    'assignment_id',        v_resolved_assignment_id,
    'machine_id',           p_machine_id,
    'operator_id',          p_operator_id,
    'site_id',              v_resolved_site_id,
    'log_date',             v_log_date,
    'start_meter',          v_start_meter,
    'end_meter',            v_end_meter,
    'running_hours',        (v_end_meter - v_start_meter),
    'normal_working_hours', v_normal_hours,
    'overtime_hours',       v_ot_hours,
    'is_standby',           COALESCE(p_is_standby, false),
    'standby_reason',       p_standby_reason,
    'ot_basis',             v_ot_basis,
    'breakdown_minutes',    v_breakdown_minutes,
    'maintenance_minutes',  v_maintenance_minutes,
    'shift_code',           v_shift_code,
    'entry_source',         v_entry_source,
    'is_assisted_override', v_is_assisted_override
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.submit_operator_hour_log_atomic(
  uuid, uuid, uuid, text, date, date, timestamp with time zone, timestamp with time zone, numeric, numeric, text, text, numeric, numeric, boolean, text, text, text, numeric, text, text, text, text, text, uuid, uuid, boolean, text, integer, uuid
) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 9. Flexible Assignment & Roster for Variable Clients
-- ------------------------------------------------------------------------------
-- Update sync_operator_shift_ranges to skip placeholder minute ranges for variable clients
CREATE OR REPLACE FUNCTION public.sync_operator_shift_ranges()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  r int4range;
  ranges int4range[];
  v_today_ist date;
  v_client_shift_type text := 'fixed';
BEGIN
  v_today_ist := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;

  -- Always purge previous ranges for this assignment to prevent self-collision
  DELETE FROM public.operator_shift_ranges WHERE assignment_id = NEW.id;

  -- For variable-shift clients, shift start/end times are placeholders and do not represent actual working clock times.
  -- Skip populating operator_shift_ranges to prevent false overlap exclusions.
  SELECT c.shift_type INTO v_client_shift_type
  FROM public.machines m
  JOIN public.clients c ON c.id = m.client_id
  WHERE m.id = NEW.machine_id;

  IF COALESCE(v_client_shift_type, 'fixed') = 'variable' THEN
    RETURN NEW;
  END IF;

  IF NEW.is_active
     AND NEW.valid_from <= v_today_ist
     AND (NEW.valid_to IS NULL OR NEW.valid_to >= v_today_ist) THEN
    ranges := public.shift_to_ranges(NEW.shift_start_time, NEW.shift_end_time);
    FOREACH r IN ARRAY ranges LOOP
      INSERT INTO public.operator_shift_ranges (assignment_id, operator_id, machine_id, minute_range, is_active)
      VALUES (NEW.id, NEW.operator_id, NEW.machine_id, r, true);
    END LOOP;
  END IF;

  RETURN NEW;
END;
$function$;

-- Update assign_operator_machine_on_date_atomic to skip nominal time overlap on variable clients
CREATE OR REPLACE FUNCTION public.assign_operator_machine_on_date_atomic(
  p_machine_id uuid,
  p_operator_id uuid,
  p_shift_start time without time zone DEFAULT NULL::time without time zone,
  p_shift_end time without time zone DEFAULT NULL::time without time zone,
  p_assigned_by uuid DEFAULT NULL::uuid,
  p_shift_start_time time without time zone DEFAULT NULL::time without time zone,
  p_shift_end_time time without time zone DEFAULT NULL::time without time zone,
  p_notes text DEFAULT NULL::text,
  p_shift_code text DEFAULT NULL::text,
  p_target_date date DEFAULT NULL::date
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor_id           uuid;
  v_caller_role        text;
  v_today_ist          date;
  v_target_date        date;
  v_shift_start        time;
  v_shift_end          time;
  v_shift_code         text;
  v_client_id          uuid;
  v_client_shift_type  text := 'fixed';
  v_site_id            uuid;
  v_new_id             uuid;
  v_existing_id        uuid;
  v_existing_vf        date;
  v_existing_vt        date;
  v_existing_sc        text;
  v_existing_ia        boolean;
  v_overlap_conflict   record;
  v_shift_conflict     record;
  v_audit_meta         jsonb;
BEGIN
  v_actor_id := COALESCE(p_assigned_by, auth.uid());
  SELECT role INTO v_caller_role FROM public.users WHERE id = v_actor_id;

  IF v_caller_role IS NULL OR v_caller_role NOT IN ('super_admin', 'admin', 'manager', 'supervisor') THEN
    RETURN jsonb_build_object('success', false, 'code', 'UNAUTHORIZED',
      'error', 'Only administrators, managers, and supervisors can assign operators.');
  END IF;

  v_today_ist   := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_target_date := COALESCE(p_target_date, v_today_ist);

  IF v_target_date < (v_today_ist - 7) THEN
    RETURN jsonb_build_object('success', false, 'code', 'DATE_OUT_OF_RANGE',
      'error', 'Assignments cannot be scheduled more than 7 days in the past.');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('oma_lock_' || p_machine_id::text));
  IF p_operator_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('oma_lock_' || p_operator_id::text));
  END IF;

  SELECT m.client_id, m.site_id, COALESCE(c.shift_type, 'fixed')
  INTO v_client_id, v_site_id, v_client_shift_type
  FROM public.machines m
  LEFT JOIN public.clients c ON c.id = m.client_id
  WHERE m.id = p_machine_id;

  IF v_caller_role = 'supervisor' THEN
    IF NOT (
      public.is_operator_under_supervisor(v_actor_id, p_operator_id)
      OR EXISTS (
        SELECT 1 FROM public.machines m
        WHERE m.id = p_machine_id
          AND (
            m.current_supervisor_id = v_actor_id
            OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[v_actor_id])
            OR (
              m.client_id IS NOT NULL AND EXISTS (
                SELECT 1 FROM public.client_supervisors cs
                WHERE cs.client_id = m.client_id AND cs.supervisor_id = v_actor_id
              )
            )
          )
      )
    ) THEN
      RETURN jsonb_build_object('success', false, 'code', 'SUPERVISOR_OUT_OF_SCOPE',
        'error', 'Supervisor is not authorized to assign operators to this machine.');
    END IF;
  END IF;

  v_shift_start := COALESCE(p_shift_start_time, p_shift_start);
  v_shift_end   := COALESCE(p_shift_end_time,   p_shift_end);
  v_shift_code  := NULLIF(TRIM(p_shift_code), '');

  IF v_shift_code IS NOT NULL THEN
    v_shift_code := regexp_replace(v_shift_code, '^shift\\s*', '', 'i');
  END IF;

  IF v_shift_code IS NOT NULL AND v_client_id IS NOT NULL THEN
    SELECT sc.start_time, sc.end_time
    INTO v_shift_start, v_shift_end
    FROM public.client_shift_codes sc
    WHERE sc.client_id = v_client_id
      AND sc.is_active = true
      AND lower(trim(sc.code)) = lower(trim(v_shift_code))
    LIMIT 1;
  END IF;

  IF v_shift_start IS NULL THEN
    v_shift_start := CASE v_shift_code
      WHEN 'A'  THEN '06:00:00'::time
      WHEN 'B'  THEN '14:00:00'::time
      WHEN 'C'  THEN '22:00:00'::time
      WHEN 'S1' THEN '08:00:00'::time
      WHEN 'S2' THEN '16:00:00'::time
      WHEN 'S3' THEN '00:00:00'::time
      ELSE           '08:00:00'::time
    END;
  END IF;
  IF v_shift_end IS NULL THEN
    v_shift_end := CASE v_shift_code
      WHEN 'A'  THEN '14:00:00'::time
      WHEN 'B'  THEN '22:00:00'::time
      WHEN 'C'  THEN '06:00:00'::time
      WHEN 'S1' THEN '16:00:00'::time
      WHEN 'S2' THEN '00:00:00'::time
      WHEN 'S3' THEN '08:00:00'::time
      ELSE           '16:00:00'::time
    END;
  END IF;

  -- Overlap validation: Skip for variable clients (since times are placeholders)
  IF v_client_shift_type = 'fixed' THEN
    SELECT oma.id, oma.machine_id, m.machine_id AS machine_code, oma.shift_code,
           oma.shift_start_time, oma.shift_end_time
    INTO v_overlap_conflict
    FROM public.operator_machine_assignments oma
    JOIN public.machines m ON m.id = oma.machine_id
    WHERE oma.operator_id = p_operator_id
      AND oma.is_active = true
      AND oma.valid_from <= v_target_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date)
      AND public.do_shifts_overlap(oma.shift_start_time, oma.shift_end_time, v_shift_start, v_shift_end)
    LIMIT 1;

    IF v_overlap_conflict.id IS NOT NULL THEN
      RETURN jsonb_build_object('success', false, 'code', 'SHIFT_OVERLAP_CONFLICT',
        'error', format('Operator is already assigned to machine %s (Shift %s, %s - %s) on %s.',
          v_overlap_conflict.machine_code,
          COALESCE(v_overlap_conflict.shift_code, 'assigned'),
          to_char(v_overlap_conflict.shift_start_time, 'HH12:MI AM'),
          to_char(v_overlap_conflict.shift_end_time, 'HH12:MI AM'),
          to_char(v_target_date, 'DD Mon YYYY')));
    END IF;

    SELECT oma.id, oma.operator_id, u.full_name AS operator_name, oma.shift_start_time, oma.shift_end_time
    INTO v_shift_conflict
    FROM public.operator_machine_assignments oma
    JOIN public.users u ON u.id = oma.operator_id
    WHERE oma.machine_id  = p_machine_id
      AND oma.is_active   = true
      AND oma.operator_id <> p_operator_id
      AND oma.valid_from <= v_target_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date)
      AND public.do_shifts_overlap(oma.shift_start_time, oma.shift_end_time, v_shift_start, v_shift_end)
    LIMIT 1;

    IF v_shift_conflict.id IS NOT NULL THEN
      RETURN jsonb_build_object('success', false, 'code', 'MACHINE_SHIFT_OCCUPIED',
        'error', format('Machine is already operated by %s during this shift window (%s - %s) on %s.',
          v_shift_conflict.operator_name,
          to_char(v_shift_conflict.shift_start_time, 'HH12:MI AM'),
          to_char(v_shift_conflict.shift_end_time, 'HH12:MI AM'),
          to_char(v_target_date, 'DD Mon YYYY')));
    END IF;
  ELSE
    -- Variable client slot conflict check: same slot cannot be occupied by two operators on same machine
    IF v_shift_code IS NOT NULL THEN
      SELECT oma.id, oma.operator_id, u.full_name AS operator_name
      INTO v_shift_conflict
      FROM public.operator_machine_assignments oma
      JOIN public.users u ON u.id = oma.operator_id
      WHERE oma.machine_id = p_machine_id
        AND oma.is_active = true
        AND oma.operator_id <> p_operator_id
        AND oma.valid_from <= v_target_date
        AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date)
        AND lower(trim(oma.shift_code)) = lower(trim(v_shift_code))
      LIMIT 1;

      IF v_shift_conflict.id IS NOT NULL THEN
        RETURN jsonb_build_object('success', false, 'code', 'MACHINE_SLOT_OCCUPIED',
          'error', format('Slot %s on this equipment is already assigned to %s on %s.',
            v_shift_code, v_shift_conflict.operator_name, to_char(v_target_date, 'DD Mon YYYY')));
      END IF;
    END IF;
  END IF;

  -- Check existing active assignment for this operator + machine + shift
  SELECT oma.id, oma.valid_from, oma.valid_to, oma.shift_code, oma.is_active
  INTO v_existing_id, v_existing_vf, v_existing_vt, v_existing_sc, v_existing_ia
  FROM public.operator_machine_assignments oma
  WHERE oma.machine_id  = p_machine_id
    AND oma.operator_id = p_operator_id
    AND (
      (v_shift_code IS NULL AND oma.shift_code IS NULL)
      OR (v_shift_code IS NOT NULL AND lower(trim(oma.shift_code)) = lower(trim(v_shift_code)))
    )
    AND oma.valid_from <= v_target_date
    AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date)
  ORDER BY oma.valid_from DESC
  LIMIT 1;

  IF v_existing_id IS NOT NULL AND v_existing_ia = true THEN
    UPDATE public.operator_machine_assignments
    SET shift_start_time = v_shift_start,
        shift_end_time   = v_shift_end,
        notes            = COALESCE(p_notes, notes),
        updated_at       = NOW()
    WHERE id = v_existing_id;

    RETURN jsonb_build_object('success', true, 'assignment_id', v_existing_id,
      'machine_id', p_machine_id, 'operator_id', p_operator_id,
      'shift_code', v_shift_code, 'valid_from', v_existing_vf, 'valid_to', v_existing_vt,
      'reused', true);
  END IF;

  INSERT INTO public.operator_machine_assignments (
    machine_id, operator_id, assigned_by, shift_start_time, shift_end_time,
    notes, shift_code, is_active, valid_from, valid_to, assigned_at
  ) VALUES (
    p_machine_id, p_operator_id, v_actor_id, v_shift_start, v_shift_end,
    p_notes, v_shift_code, true, v_target_date, NULL, NOW()
  )
  RETURNING id INTO v_new_id;

  v_audit_meta := jsonb_build_object(
    'assignment_id', v_new_id, 'machine_id', p_machine_id, 'operator_id', p_operator_id,
    'shift_code', v_shift_code, 'shift_start', v_shift_start, 'shift_end', v_shift_end,
    'valid_from', v_target_date, 'assigned_by', v_actor_id
  );

  INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, metadata, created_at)
  VALUES (v_actor_id, 'operator_machine_assignment.created', 'operator_machine_assignment',
          v_new_id::text, v_audit_meta, NOW());

  RETURN jsonb_build_object('success', true, 'assignment_id', v_new_id,
    'machine_id', p_machine_id, 'operator_id', p_operator_id,
    'shift_code', v_shift_code, 'valid_from', v_target_date, 'valid_to', NULL,
    'reused', false);
END;
$function$;

-- ------------------------------------------------------------------------------
-- 10. Unified Effective View with Read-Time Cumulative Overtime
-- ------------------------------------------------------------------------------
DROP VIEW IF EXISTS public.machine_hour_log_effective CASCADE;

CREATE OR REPLACE VIEW public.machine_hour_log_effective AS
WITH base_logs AS (
  SELECT
    l.id,
    l.machine_id,
    l.operator_id,
    l.supervisor_id,
    l.client_id,
    l.site_id,
    l.assignment_id,
    l.log_date,
    l.end_date,
    l.start_time,
    l.end_time,
    l.start_datetime,
    l.end_datetime,
    l.start_meter,
    l.end_meter,
    l.running_hours,
    l.is_breakdown,
    l.breakdown_start_time,
    l.breakdown_end_time,
    l.breakdown_duration,
    l.breakdown_hours,
    l.breakdown_minutes,
    l.maintenance_minutes,
    l.shift,
    l.shift_code,
    l.machine_condition,
    l.location,
    l.remarks,
    l.idempotency_key,
    l.entered_by,
    l.entry_source,
    l.created_at,
    l.normal_working_hours AS stored_normal_working_hours,
    l.overtime_hours AS stored_overtime_hours,
    l.is_standby,
    l.standby_reason,
    l.standby_minutes,
    l.ot_basis,
    l.replaces_log_id,
    r.status AS review_status,
    r.flagged_reasons AS review_reasons,
    r.reviewed_by,
    r.reviewed_at,
    r.review_notes,
    ROUND(EXTRACT(EPOCH FROM (l.end_datetime - l.start_datetime)) / 60.0)::integer AS duration_minutes,
    DENSE_RANK() OVER (
      PARTITION BY l.machine_id, l.log_date
      ORDER BY l.start_datetime ASC
    ) AS shift_order_rank
  FROM public.machine_hour_logs l
  LEFT JOIN public.machine_log_reviews r ON r.log_id = l.id
),
cum_durations AS (
  SELECT
    b.*,
    COALESCE(
      SUM(CASE WHEN b.is_standby = false AND COALESCE(b.review_status, '') <> 'rejected' THEN b.duration_minutes ELSE 0 END) OVER (
        PARTITION BY b.operator_id, b.log_date
        ORDER BY b.start_datetime ASC
        ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
      ),
      0
    )::integer AS prior_cum_minutes
  FROM base_logs b
)
SELECT
  c.id,
  c.machine_id,
  c.operator_id,
  c.supervisor_id,
  c.client_id,
  c.site_id,
  c.assignment_id,
  c.log_date,
  c.end_date,
  c.start_time,
  c.end_time,
  c.start_datetime,
  c.end_datetime,
  c.start_meter,
  c.end_meter,
  c.running_hours,
  c.is_breakdown,
  c.breakdown_start_time,
  c.breakdown_end_time,
  c.breakdown_duration,
  c.breakdown_hours,
  c.breakdown_minutes,
  c.maintenance_minutes,
  c.machine_condition,
  c.location,
  c.remarks,
  c.idempotency_key,
  c.entered_by,
  c.entry_source,
  c.created_at,
  c.is_standby,
  c.standby_reason,
  c.standby_minutes,
  c.ot_basis,
  c.replaces_log_id,
  c.review_status,
  c.review_reasons,
  c.reviewed_by,
  c.reviewed_at,
  c.review_notes,
  c.shift_code,
  -- Effective shift human-readable label: "Shift 1", "Shift 2" or legacy shift
  CASE
    WHEN c.is_standby = true THEN 'Standby'
    WHEN c.ot_basis = 'stored' THEN COALESCE(c.shift, 'Shift ' || c.shift_code)
    ELSE 'Shift ' || c.shift_order_rank::text
  END AS effective_shift_label,
  -- For backward compatibility with existing code reading `shift`
  CASE
    WHEN c.is_standby = true THEN 'Standby'
    WHEN c.ot_basis = 'stored' THEN COALESCE(c.shift, 'Shift ' || c.shift_code)
    ELSE 'Shift ' || c.shift_order_rank::text
  END AS shift,
  -- Calculated Effective Normal Working Hours
  CASE
    WHEN c.is_standby = true THEN 0::numeric
    WHEN c.ot_basis = 'stored' THEN c.stored_normal_working_hours
    ELSE
      ROUND(
        LEAST(
          c.duration_minutes,
          GREATEST(0, public.operator_daily_standard_minutes(c.operator_id) - c.prior_cum_minutes)
        )::numeric / 60.0,
        2
      )
  END AS effective_normal_working_hours,
  -- Backward-compatible normal_working_hours
  CASE
    WHEN c.is_standby = true THEN 0::numeric
    WHEN c.ot_basis = 'stored' THEN c.stored_normal_working_hours
    ELSE
      ROUND(
        LEAST(
          c.duration_minutes,
          GREATEST(0, public.operator_daily_standard_minutes(c.operator_id) - c.prior_cum_minutes)
        )::numeric / 60.0,
        2
      )
  END AS normal_working_hours,
  -- Calculated Effective Overtime Hours
  CASE
    WHEN c.is_standby = true THEN 0::numeric
    WHEN c.ot_basis = 'stored' THEN c.stored_overtime_hours
    ELSE
      ROUND(
        GREATEST(
          0,
          c.duration_minutes - LEAST(
            c.duration_minutes,
            GREATEST(0, public.operator_daily_standard_minutes(c.operator_id) - c.prior_cum_minutes)
          )
        )::numeric / 60.0,
        2
      )
  END AS effective_overtime_hours,
  -- Backward-compatible overtime_hours
  CASE
    WHEN c.is_standby = true THEN 0::numeric
    WHEN c.ot_basis = 'stored' THEN c.stored_overtime_hours
    ELSE
      ROUND(
        GREATEST(
          0,
          c.duration_minutes - LEAST(
            c.duration_minutes,
            GREATEST(0, public.operator_daily_standard_minutes(c.operator_id) - c.prior_cum_minutes)
          )
        )::numeric / 60.0,
        2
      )
  END AS overtime_hours,
  -- Payable determination (excluded if rejected or replaced)
  CASE
    WHEN COALESCE(c.review_status, '') = 'rejected' THEN false
    WHEN EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = c.id) THEN false
    ELSE true
  END AS is_payable
FROM cum_durations c;

GRANT SELECT ON public.machine_hour_log_effective TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 11. Supervisor/Manager Review RPC: review_machine_log()
-- ------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.review_machine_log(uuid, text, text);

CREATE OR REPLACE FUNCTION public.review_machine_log(
  p_log_id uuid,
  p_status text,
  p_notes text DEFAULT NULL,
  p_reviewer_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id uuid;
  v_caller_role text;
  v_log record;
BEGIN
  v_caller_id := COALESCE(p_reviewer_id, auth.uid());
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_caller_role FROM public.users WHERE id = v_caller_id;
  IF v_caller_role NOT IN ('super_admin', 'admin', 'manager', 'supervisor') THEN
    RAISE EXCEPTION 'Not authorized to review shift logs' USING ERRCODE = '42501';
  END IF;

  IF p_status NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'Invalid review status. Must be approved or rejected.' USING ERRCODE = '23514';
  END IF;

  SELECT id, machine_id, operator_id, log_date INTO v_log
  FROM public.machine_hour_logs WHERE id = p_log_id;

  IF v_log.id IS NULL THEN
    RAISE EXCEPTION 'Shift log not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_caller_role = 'supervisor' THEN
    IF NOT (
      public.is_operator_under_supervisor(v_caller_id, v_log.operator_id)
      OR EXISTS (
        SELECT 1 FROM public.machines m
        WHERE m.id = v_log.machine_id
          AND (
            m.current_supervisor_id = v_caller_id
            OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[v_caller_id])
            OR (
              m.client_id IS NOT NULL AND EXISTS (
                SELECT 1 FROM public.client_supervisors cs
                WHERE cs.client_id = m.client_id AND cs.supervisor_id = v_caller_id
              )
            )
          )
      )
    ) THEN
      RAISE EXCEPTION 'Not authorized: Supervisor can only review logs for supervised operators or machinery'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  INSERT INTO public.machine_log_reviews (
    log_id, status, reviewed_by, reviewed_at, review_notes
  ) VALUES (
    p_log_id, p_status, v_caller_id, now(), p_notes
  )
  ON CONFLICT (log_id) DO UPDATE SET
    status = EXCLUDED.status,
    reviewed_by = EXCLUDED.reviewed_by,
    reviewed_at = EXCLUDED.reviewed_at,
    review_notes = EXCLUDED.review_notes,
    updated_at = now();

  INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, metadata, created_at)
  VALUES (
    v_caller_id, 'machine_log.reviewed', 'machine_hour_log', p_log_id::text,
    jsonb_build_object('status', p_status, 'notes', p_notes), now()
  );

  RETURN jsonb_build_object(
    'success', true,
    'log_id', p_log_id,
    'status', p_status,
    'reviewed_by', v_caller_id,
    'reviewed_at', now()
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.review_machine_log(uuid, text, text, uuid) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 12. Client Shift Type Configuration RPC: set_client_shift_type()
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_client_shift_type(
  p_client_id uuid,
  p_shift_type text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id uuid;
  v_caller_role text;
  v_client record;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT role INTO v_caller_role FROM public.users WHERE id = v_caller_id;
  IF v_caller_role NOT IN ('super_admin', 'admin', 'manager') THEN
    RAISE EXCEPTION 'Not authorized to configure client shift types' USING ERRCODE = '42501';
  END IF;

  IF p_shift_type NOT IN ('fixed', 'variable') THEN
    RAISE EXCEPTION 'Invalid shift type. Must be fixed or variable.' USING ERRCODE = '23514';
  END IF;

  SELECT id, company_name, shift_type INTO v_client
  FROM public.clients WHERE id = p_client_id;

  IF v_client.id IS NULL THEN
    RAISE EXCEPTION 'Client not found' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.clients
  SET shift_type = p_shift_type, updated_at = now()
  WHERE id = p_client_id;

  -- If variable, ensure standard nominal shift slots S1, S2, S3 exist if no client_shift_codes exist
  IF p_shift_type = 'variable' THEN
    IF NOT EXISTS (SELECT 1 FROM public.client_shift_codes WHERE client_id = p_client_id) THEN
      INSERT INTO public.client_shift_codes (client_id, code, name, start_time, end_time, crosses_midnight, scheduled_minutes, normal_minutes, display_order, is_active)
      VALUES
        (p_client_id, 'S1', 'Shift S1', '08:00:00'::time, '16:00:00'::time, false, 480, 480, 1, true),
        (p_client_id, 'S2', 'Shift S2', '16:00:00'::time, '00:00:00'::time, false, 480, 480, 2, true),
        (p_client_id, 'S3', 'Shift S3', '00:00:00'::time, '08:00:00'::time, false, 480, 480, 3, true);
    END IF;
  END IF;

  INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, metadata, created_at)
  VALUES (
    v_caller_id, 'client.shift_type_updated', 'client', p_client_id::text,
    jsonb_build_object('previous_shift_type', v_client.shift_type, 'new_shift_type', p_shift_type), now()
  );

  RETURN jsonb_build_object(
    'success', true,
    'client_id', p_client_id,
    'shift_type', p_shift_type
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.set_client_shift_type(uuid, text) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 13. Upgrade get_operator_entry_context() to Return shift_type & Standby Context
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_operator_entry_context(
  p_operator_id uuid DEFAULT NULL::uuid,
  p_target_date date DEFAULT NULL::date
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_target_date           date;
  v_operator_id           uuid;
  v_assigned_machine_id   uuid;
  v_assignment_id         uuid;
  v_oma_shift_start       time;
  v_oma_shift_end         time;
  v_oma_shift_code        text;
  v_assigned_shift_codes  jsonb := '[]'::jsonb;
  v_assigned_shifts       jsonb := '[]'::jsonb;
  v_assigned_machines     jsonb := '[]'::jsonb;

  v_op_id                 uuid;
  v_op_name               text;
  v_op_role               text;
  v_op_shift_start        time;
  v_op_shift_end          time;

  v_m_id                  uuid;
  v_m_code                text;
  v_m_model               text;
  v_m_serial              text;
  v_m_hmr                 numeric;
  v_m_client_id           uuid;

  v_c_id                  uuid;
  v_c_name                text;
  v_c_site                text;
  v_c_shift_type          text := 'fixed';

  v_last_hmr              numeric;
  v_last_log              jsonb;
  v_shift_codes           jsonb := '[]'::jsonb;
  v_today_logged_shift_codes text[] := '{}'::text[];
  v_today_logs            jsonb := '[]'::jsonb;
  v_has_standby_today     boolean := false;
BEGIN
  v_target_date := COALESCE(p_target_date, (NOW() AT TIME ZONE 'Asia/Kolkata')::date);
  v_operator_id := COALESCE(p_operator_id, auth.uid());

  IF v_operator_id IS NULL THEN
    RETURN jsonb_build_object(
      'target_date', v_target_date,
      'operator', NULL,
      'machine', NULL,
      'client', NULL,
      'last_hmr', 0,
      'last_log', NULL,
      'shift_codes', '[]'::jsonb,
      'assignment_id', NULL,
      'assigned_shift_code', NULL,
      'assigned_shift_codes', '[]'::jsonb,
      'assigned_shifts', '[]'::jsonb,
      'assigned_machines', '[]'::jsonb,
      'today_logged_shift_codes', '[]'::jsonb,
      'today_logs', '[]'::jsonb,
      'has_standby_today', false
    );
  END IF;

  SELECT u.id, u.full_name, u.role, u.shift_start_time, u.shift_end_time
  INTO v_op_id, v_op_name, v_op_role, v_op_shift_start, v_op_shift_end
  FROM public.users u
  WHERE u.id = v_operator_id;

  IF v_op_id IS NULL THEN
    RETURN jsonb_build_object(
      'target_date', v_target_date,
      'operator', NULL,
      'machine', NULL,
      'client', NULL,
      'last_hmr', 0,
      'last_log', NULL,
      'shift_codes', '[]'::jsonb,
      'assignment_id', NULL,
      'assigned_shift_code', NULL,
      'assigned_shift_codes', '[]'::jsonb,
      'assigned_shifts', '[]'::jsonb,
      'assigned_machines', '[]'::jsonb,
      'today_logged_shift_codes', '[]'::jsonb,
      'today_logs', '[]'::jsonb,
      'has_standby_today', false
    );
  END IF;

  -- 1. Collect all assigned shifts and machines for TARGET DATE via valid_from / valid_to
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'assignment_id', oma.id,
      'machine_id', oma.machine_id,
      'machine_code', m.machine_id,
      'shift_code', oma.shift_code,
      'shift_start', to_char(oma.shift_start_time, 'HH12:MI AM'),
      'shift_end', to_char(oma.shift_end_time, 'HH12:MI AM'),
      'raw_shift_start', oma.shift_start_time::text,
      'raw_shift_end', oma.shift_end_time::text
    )
    ORDER BY oma.shift_start_time ASC, oma.shift_code ASC
  ), '[]'::jsonb)
  INTO v_assigned_shifts
  FROM public.operator_machine_assignments oma
  JOIN public.machines m ON m.id = oma.machine_id
  WHERE oma.operator_id = v_operator_id
    AND oma.valid_from <= v_target_date
    AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date);

  -- 2. Resolve primary assignment for TARGET DATE
  SELECT oma.id, oma.machine_id, oma.shift_start_time, oma.shift_end_time, oma.shift_code
  INTO v_assignment_id, v_assigned_machine_id, v_oma_shift_start, v_oma_shift_end, v_oma_shift_code
  FROM public.operator_machine_assignments oma
  WHERE oma.operator_id = v_operator_id
    AND oma.valid_from <= v_target_date
    AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date)
  ORDER BY oma.valid_from DESC
  LIMIT 1;

  IF v_assigned_machine_id IS NULL THEN
    RETURN jsonb_build_object(
      'target_date', v_target_date,
      'operator', jsonb_build_object(
        'id', v_op_id,
        'name', v_op_name,
        'role', v_op_role,
        'shift_code', NULL,
        'shift_name', 'No Assignment',
        'shift_start', COALESCE(to_char(v_op_shift_start, 'HH12:MI AM'), '06:00 AM'),
        'shift_end', COALESCE(to_char(v_op_shift_end, 'HH12:MI AM'), '02:00 PM'),
        'raw_shift_start', COALESCE(v_op_shift_start::text, '06:00:00'),
        'raw_shift_end', COALESCE(v_op_shift_end::text, '14:00:00')
      ),
      'machine', NULL,
      'client', NULL,
      'last_hmr', 0,
      'last_log', NULL,
      'shift_codes', '[]'::jsonb,
      'assignment_id', NULL,
      'assigned_shift_code', NULL,
      'assigned_shift_codes', '[]'::jsonb,
      'assigned_shifts', '[]'::jsonb,
      'assigned_machines', '[]'::jsonb,
      'today_logged_shift_codes', '[]'::jsonb,
      'today_logs', '[]'::jsonb,
      'has_standby_today', false
    );
  END IF;

  -- Distinct assigned machines for target date
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', m.id,
      'machine_id', m.machine_id,
      'model', m.model,
      'serial_number', m.serial_number
    )
  ), '[]'::jsonb)
  INTO v_assigned_machines
  FROM (
    SELECT DISTINCT oma.machine_id
    FROM public.operator_machine_assignments oma
    WHERE oma.operator_id = v_operator_id
      AND oma.valid_from <= v_target_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date)
  ) sub
  JOIN public.machines m ON m.id = sub.machine_id;

  IF v_oma_shift_start IS NOT NULL THEN
    v_op_shift_start := v_oma_shift_start;
  END IF;
  IF v_oma_shift_end IS NOT NULL THEN
    v_op_shift_end := v_oma_shift_end;
  END IF;

  SELECT COALESCE(jsonb_agg(DISTINCT oma.shift_code) FILTER (WHERE oma.shift_code IS NOT NULL), '[]'::jsonb)
  INTO v_assigned_shift_codes
  FROM public.operator_machine_assignments oma
  WHERE oma.operator_id = v_operator_id
    AND oma.machine_id = v_assigned_machine_id
    AND oma.valid_from <= v_target_date
    AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date);

  -- Fetch machine details
  SELECT m.id, m.machine_id, m.model, m.serial_number, m.hour_meter, m.client_id
  INTO v_m_id, v_m_code, v_m_model, v_m_serial, v_m_hmr, v_m_client_id
  FROM public.machines m
  WHERE m.id = v_assigned_machine_id;

  IF v_m_client_id IS NULL THEN
    SELECT mhl.client_id
    INTO v_m_client_id
    FROM public.machine_hour_logs mhl
    WHERE mhl.machine_id = v_assigned_machine_id AND mhl.client_id IS NOT NULL
    ORDER BY mhl.log_date DESC, mhl.created_at DESC
    LIMIT 1;
  END IF;

  IF v_m_client_id IS NOT NULL THEN
    SELECT c.id, c.company_name, COALESCE(c.shift_type, 'fixed'),
           COALESCE(
             NULLIF(TRIM(CONCAT_WS(', ',
               NULLIF(c.street, ''),
               NULLIF(c.city, ''),
               NULLIF(c.district, ''),
               NULLIF(c.state, '')
             )), ''),
             'Base Yard'
           )
    INTO v_c_id, v_c_name, v_c_shift_type, v_c_site
    FROM public.clients c
    WHERE c.id = v_m_client_id;

    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', sc.id,
          'client_id', sc.client_id,
          'code', sc.code,
          'name', sc.name,
          'start_time', to_char(sc.start_time, 'HH12:MI AM'),
          'end_time', to_char(sc.end_time, 'HH12:MI AM'),
          'raw_start_time', sc.start_time::text,
          'raw_end_time', sc.end_time::text,
          'crosses_midnight', sc.crosses_midnight,
          'scheduled_minutes', sc.scheduled_minutes,
          'normal_minutes', sc.normal_minutes,
          'default_ot_minutes', sc.scheduled_minutes - sc.normal_minutes
        ) ORDER BY sc.display_order ASC, sc.code ASC
      ),
      '[]'::jsonb
    )
    INTO v_shift_codes
    FROM public.client_shift_codes sc
    WHERE sc.client_id = v_m_client_id AND sc.is_active = true;
  END IF;

  IF (v_oma_shift_code IS NULL OR TRIM(v_oma_shift_code) = '') AND v_m_client_id IS NOT NULL AND v_op_shift_start IS NOT NULL THEN
    SELECT sc.code
    INTO v_oma_shift_code
    FROM public.client_shift_codes sc
    WHERE sc.client_id = v_m_client_id AND sc.is_active = true
    ORDER BY (sc.start_time = v_op_shift_start) DESC,
             ABS(EXTRACT(EPOCH FROM (sc.start_time - v_op_shift_start))) ASC,
             sc.display_order ASC
    LIMIT 1;
  END IF;

  -- Previous log on or before target date
  SELECT jsonb_build_object(
    'id', mhl.id,
    'log_date', mhl.log_date,
    'start_meter', COALESCE(mhl.start_meter, 0),
    'end_meter', COALESCE(mhl.end_meter, 0),
    'start_time', mhl.start_time,
    'end_time', mhl.end_time,
    'running_hours', COALESCE(mhl.running_hours, GREATEST(0, ROUND((mhl.end_meter - mhl.start_meter) * 10) / 10)),
    'normal_working_hours', COALESCE(mhl.normal_working_hours, 8),
    'overtime_hours', COALESCE(mhl.overtime_hours, 0),
    'shift', mhl.shift,
    'shift_code', mhl.shift_code,
    'is_breakdown', COALESCE(mhl.is_breakdown, false),
    'breakdown_duration', mhl.breakdown_duration,
    'is_standby', COALESCE(mhl.is_standby, false),
    'standby_reason', mhl.standby_reason,
    'operator_id', mhl.operator_id,
    'operator_name', COALESCE(u.full_name, 'Operator'),
    'entered_by', mhl.entered_by,
    'entered_by_name', COALESCE(u_entered.full_name, u.full_name, 'Operator'),
    'entry_source', COALESCE(mhl.entry_source, 'operator')
  ), mhl.end_meter
  INTO v_last_log, v_last_hmr
  FROM public.machine_hour_logs mhl
  LEFT JOIN public.users u ON u.id = mhl.operator_id
  LEFT JOIN public.users u_entered ON u_entered.id = mhl.entered_by
  WHERE mhl.machine_id = v_assigned_machine_id
    AND mhl.log_date <= v_target_date
    AND mhl.end_meter IS NOT NULL
  ORDER BY mhl.log_date DESC, mhl.created_at DESC
  LIMIT 1;

  IF v_last_hmr IS NULL THEN
    v_last_hmr := COALESCE(v_m_hmr, 0);
  END IF;

  -- Logs recorded on target date
  SELECT
    COALESCE(array_agg(mhl.shift_code) FILTER (WHERE mhl.shift_code IS NOT NULL), '{}'::text[]),
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', mhl.id,
          'shift_code', mhl.shift_code,
          'start_meter', mhl.start_meter,
          'end_meter', mhl.end_meter,
          'running_hours', mhl.running_hours,
          'start_time', mhl.start_time,
          'end_time', mhl.end_time,
          'is_breakdown', mhl.is_breakdown,
          'is_standby', COALESCE(mhl.is_standby, false),
          'standby_reason', mhl.standby_reason
        ) ORDER BY mhl.start_time ASC
      ),
      '[]'::jsonb
    ),
    COALESCE(bool_or(mhl.is_standby), false)
  INTO v_today_logged_shift_codes, v_today_logs, v_has_standby_today
  FROM public.machine_hour_logs mhl
  WHERE mhl.machine_id = v_assigned_machine_id
    AND mhl.log_date = v_target_date;

  IF v_shift_codes IS NULL OR jsonb_array_length(v_shift_codes) = 0 THEN
    v_shift_codes := '[
      {"code": "S1", "name": "Shift S1 (Morning)", "start_time": "08:00 AM", "end_time": "04:00 PM", "raw_start_time": "08:00:00", "raw_end_time": "16:00:00", "crosses_midnight": false, "scheduled_minutes": 480, "normal_minutes": 480, "default_ot_minutes": 0},
      {"code": "S2", "name": "Shift S2 (Evening)", "start_time": "04:00 PM", "end_time": "12:00 AM", "raw_start_time": "16:00:00", "raw_end_time": "00:00:00", "crosses_midnight": false, "scheduled_minutes": 480, "normal_minutes": 480, "default_ot_minutes": 0},
      {"code": "S3", "name": "Shift S3 (Night)", "start_time": "12:00 AM", "end_time": "08:00 AM", "raw_start_time": "00:00:00", "raw_end_time": "08:00:00", "crosses_midnight": false, "scheduled_minutes": 480, "normal_minutes": 480, "default_ot_minutes": 0}
    ]'::jsonb;
  END IF;

  RETURN jsonb_build_object(
    'target_date', v_target_date,
    'operator', jsonb_build_object(
      'id', v_op_id,
      'name', v_op_name,
      'role', v_op_role,
      'shift_code', v_oma_shift_code,
      'shift_name', CASE WHEN v_oma_shift_code IS NOT NULL THEN 'Shift ' || v_oma_shift_code ELSE 'Standard Shift' END,
      'shift_start', COALESCE(to_char(v_op_shift_start, 'HH12:MI AM'), '08:00 AM'),
      'shift_end', COALESCE(to_char(v_op_shift_end, 'HH12:MI AM'), '04:00 PM'),
      'raw_shift_start', COALESCE(v_op_shift_start::text, '08:00:00'),
      'raw_shift_end', COALESCE(v_op_shift_end::text, '16:00:00')
    ),
    'machine', CASE WHEN v_m_id IS NOT NULL THEN jsonb_build_object(
      'id', v_m_id,
      'machine_id', v_m_code,
      'model', v_m_model,
      'serial_number', v_m_serial,
      'hour_meter', v_m_hmr
    ) ELSE NULL END,
    'client', CASE WHEN v_c_id IS NOT NULL THEN jsonb_build_object(
      'id', v_c_id,
      'company_name', v_c_name,
      'site', v_c_site,
      'shift_type', v_c_shift_type
    ) ELSE NULL END,
    'last_hmr', COALESCE(v_last_hmr, 0),
    'last_log', v_last_log,
    'shift_codes', v_shift_codes,
    'assignment_id', v_assignment_id,
    'assigned_shift_code', v_oma_shift_code,
    'assigned_shift_codes', v_assigned_shift_codes,
    'assigned_shifts', v_assigned_shifts,
    'assigned_machines', v_assigned_machines,
    'today_logged_shift_codes', to_jsonb(v_today_logged_shift_codes),
    'today_logs', v_today_logs,
    'has_standby_today', v_has_standby_today
  );
END;
$function$;

-- ------------------------------------------------------------------------------
-- 14. Update get_pending_shift_slots() to Suppress Reminders for Variable Clients
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_pending_shift_slots(p_operator_id uuid DEFAULT NULL)
RETURNS TABLE (
  operator_id    uuid,
  work_date      date,
  machine_id     uuid,
  machine_code   text,
  shift_code     text,
  shift_end_at   timestamptz,
  deadline_at    timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH days AS (
    SELECT ((now() AT TIME ZONE 'Asia/Kolkata')::date - n) AS work_date
    FROM generate_series(0, 6) AS n
  ), slots AS (
    SELECT
      a.operator_id,
      d.work_date,
      a.machine_id,
      a.shift_code,
      (((d.work_date + a.shift_end_time)
        + CASE WHEN COALESCE(a.crosses_midnight, false) THEN interval '1 day' ELSE interval '0' END)
       AT TIME ZONE 'Asia/Kolkata') AS shift_end_at
    FROM days d
    JOIN public.operator_machine_assignments a
      ON d.work_date >= a.valid_from
     AND (a.valid_to IS NULL OR d.work_date <= a.valid_to)
    WHERE a.shift_code IS NOT NULL
      AND (p_operator_id IS NULL OR a.operator_id = p_operator_id)
  )
  SELECT
    s.operator_id,
    s.work_date,
    s.machine_id,
    m.machine_id AS machine_code,
    s.shift_code,
    s.shift_end_at,
    public.shift_entry_deadline(s.work_date) AS deadline_at
  FROM slots s
  JOIN public.users u
    ON u.id = s.operator_id
   AND u.status = 'active'
  JOIN public.machines m
    ON m.id = s.machine_id
   AND m.status <> 'inactive'
   AND m.health_status <> 'under_maintenance'
  LEFT JOIN public.clients c
    ON c.id = m.client_id
  WHERE s.shift_end_at <= now()
    -- Suppress fixed-shift end reminders for variable-shift clients (Decision D-11)
    AND COALESCE(c.shift_type, 'fixed') = 'fixed'
    AND NOT EXISTS (
      SELECT 1 FROM public.machine_hour_logs l
      WHERE l.operator_id = s.operator_id
        AND l.machine_id = s.machine_id
        AND l.log_date = s.work_date
        AND (
          lower(trim(l.shift_code)) = lower(trim(s.shift_code))
          OR l.is_standby = true
        )
    );
$$;

-- ------------------------------------------------------------------------------
-- 15. Reload PostgREST Schema Cache
-- ------------------------------------------------------------------------------
NOTIFY pgrst, 'reload schema';
