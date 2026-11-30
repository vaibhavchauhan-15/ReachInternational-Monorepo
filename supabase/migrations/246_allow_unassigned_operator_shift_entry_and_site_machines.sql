-- Migration 246: Allow unassigned operator shift entries and site-scoped machine selection
--
-- Purpose:
--   1. Field Reality: Daily operational shifts change dynamically and supervisors may not always
--      be able to pre-assign an operator in operator_machine_assignments in advance.
--   2. Allow operators to select any machine rented at their worksite, date, HMR meters, and shift.
--   3. By default, pre-select the assigned machine and assigned shift (if assigned).
--   4. Allow unassigned shift entries: do not block operator submissions if no formal assignment row exists.
--   5. Maintain 100% strict conflict prevention:
--      - Prevent duplicate logs on the same machine on the same date for the same shift.
--      - Prevent cross-machine duplicate logs for the same operator on the same date for the same shift.
--      - Prevent overlapping shift time windows.
--      - Prevent hour meter regressions and >24h running time.
--   6. Upgrade public.get_operator_entry_context to:
--      - Accept optional p_machine_id uuid DEFAULT NULL.
--      - Automatically resolve operator's worksite (from current assignment, recent assignment, or direct assignment).
--      - Return site_machines: all machines rented at that worksite.
--      - Return active machine context (meters, client details, shift codes, today's logged shifts).
--      - Return assigned_machine for default comparison.

BEGIN;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Upgrade public.get_operator_entry_context
-- ─────────────────────────────────────────────────────────────────────────────
DROP FUNCTION IF EXISTS public.get_operator_entry_context(uuid);
DROP FUNCTION IF EXISTS public.get_operator_entry_context(uuid, date);
DROP FUNCTION IF EXISTS public.get_operator_entry_context(uuid, date, uuid);

CREATE OR REPLACE FUNCTION public.get_operator_entry_context(
  p_operator_id uuid DEFAULT NULL::uuid,
  p_target_date date DEFAULT NULL::date,
  p_machine_id  uuid DEFAULT NULL::uuid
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

  -- Worksite resolution
  v_site_id               uuid;
  v_client_id             uuid;
  v_site_machines         jsonb := '[]'::jsonb;

  -- Active (selected) machine
  v_active_machine_id     uuid;
  v_m_id                  uuid;
  v_m_code                text;
  v_m_model               text;
  v_m_serial              text;
  v_m_hmr                 numeric;
  v_m_client_id           uuid;
  v_m_site_id             uuid;

  -- Assigned machine details (for reference)
  v_ass_m_id              uuid;
  v_ass_m_code            text;
  v_ass_m_model           text;
  v_ass_m_serial          text;
  v_ass_m_hmr             numeric;

  v_c_id                  uuid;
  v_c_name                text;
  v_c_site                text;

  v_last_hmr              numeric;
  v_last_log              jsonb;
  v_shift_codes           jsonb := '[]'::jsonb;
  v_today_logged_shift_codes text[] := '{}'::text[];
  v_today_logs            jsonb := '[]'::jsonb;
BEGIN
  v_target_date := COALESCE(p_target_date, (NOW() AT TIME ZONE 'Asia/Kolkata')::date);
  v_operator_id := COALESCE(p_operator_id, auth.uid());

  IF v_operator_id IS NULL THEN
    RETURN jsonb_build_object(
      'target_date', v_target_date,
      'operator', NULL,
      'machine', NULL,
      'assigned_machine', NULL,
      'client', NULL,
      'site_machines', '[]'::jsonb,
      'last_hmr', 0,
      'last_log', NULL,
      'shift_codes', '[]'::jsonb,
      'assignment_id', NULL,
      'assigned_shift_code', NULL,
      'assigned_shift_codes', '[]'::jsonb,
      'assigned_shifts', '[]'::jsonb,
      'assigned_machines', '[]'::jsonb,
      'today_logged_shift_codes', '[]'::jsonb,
      'today_logs', '[]'::jsonb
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
      'assigned_machine', NULL,
      'client', NULL,
      'site_machines', '[]'::jsonb,
      'last_hmr', 0,
      'last_log', NULL,
      'shift_codes', '[]'::jsonb,
      'assignment_id', NULL,
      'assigned_shift_code', NULL,
      'assigned_shift_codes', '[]'::jsonb,
      'assigned_shifts', '[]'::jsonb,
      'assigned_machines', '[]'::jsonb,
      'today_logged_shift_codes', '[]'::jsonb,
      'today_logs', '[]'::jsonb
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

  -- 2. Resolve primary assigned machine for TARGET DATE
  SELECT oma.id, oma.machine_id, oma.shift_start_time, oma.shift_end_time, oma.shift_code
  INTO v_assignment_id, v_assigned_machine_id, v_oma_shift_start, v_oma_shift_end, v_oma_shift_code
  FROM public.operator_machine_assignments oma
  WHERE oma.operator_id = v_operator_id
    AND oma.valid_from <= v_target_date
    AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date)
  ORDER BY oma.valid_from DESC
  LIMIT 1;

  -- If an assigned machine exists on target date, fetch its summary
  IF v_assigned_machine_id IS NOT NULL THEN
    SELECT m.id, m.machine_id, m.model, m.serial_number, m.hour_meter, m.client_id, m.site_id
    INTO v_ass_m_id, v_ass_m_code, v_ass_m_model, v_ass_m_serial, v_ass_m_hmr, v_client_id, v_site_id
    FROM public.machines m
    WHERE m.id = v_assigned_machine_id;
  END IF;

  -- 3. Resolve operator worksite if not resolved from current target date assignment
  IF v_site_id IS NULL AND v_client_id IS NULL THEN
    -- Priority 2: from operator's most recent assignment
    SELECT m.site_id, m.client_id, m.id
    INTO v_site_id, v_client_id, v_assigned_machine_id
    FROM public.operator_machine_assignments oma
    JOIN public.machines m ON m.id = oma.machine_id
    WHERE oma.operator_id = v_operator_id
    ORDER BY oma.valid_from DESC, oma.created_at DESC
    LIMIT 1;
  END IF;

  IF v_site_id IS NULL AND v_client_id IS NULL THEN
    -- Priority 3: from direct machine assignment
    SELECT m.site_id, m.client_id, m.id
    INTO v_site_id, v_client_id, v_assigned_machine_id
    FROM public.machines m
    WHERE (m.current_operator_id = v_operator_id OR v_operator_id = ANY(m.operator_ids))
    LIMIT 1;
  END IF;

  -- 4. Collect all machines rented at this operator's worksite
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', m.id,
      'machine_id', m.machine_id,
      'model', m.model,
      'serial_number', m.serial_number,
      'hour_meter', m.hour_meter,
      'status', m.status,
      'client_id', m.client_id,
      'site_id', m.site_id,
      'client_name', COALESCE(c.company_name, 'Internal Yard'),
      'site_name', COALESCE(cs.site_name, c.company_name, 'Base Yard'),
      'site_city', COALESCE(cs.city, c.city, '')
    )
    ORDER BY m.machine_id ASC
  ), '[]'::jsonb)
  INTO v_site_machines
  FROM public.machines m
  LEFT JOIN public.clients c ON c.id = m.client_id
  LEFT JOIN public.client_sites cs ON cs.id = m.site_id
  WHERE (
    (v_site_id IS NOT NULL AND m.site_id = v_site_id)
    OR (v_site_id IS NULL AND v_client_id IS NOT NULL AND m.client_id = v_client_id)
    OR (v_site_id IS NULL AND v_client_id IS NULL AND m.status = 'rented')
  )
  AND (m.status = 'rented' OR m.id = v_ass_m_id);

  -- 5. Determine active machine
  IF p_machine_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.machines WHERE id = p_machine_id) THEN
    v_active_machine_id := p_machine_id;
  ELSIF v_ass_m_id IS NOT NULL THEN
    v_active_machine_id := v_ass_m_id;
  ELSIF v_assigned_machine_id IS NOT NULL THEN
    v_active_machine_id := v_assigned_machine_id;
  ELSE
    -- Select first machine from site machines if available
    SELECT (elem->>'id')::uuid
    INTO v_active_machine_id
    FROM jsonb_array_elements(v_site_machines) elem
    LIMIT 1;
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

  -- 6. Load Active Machine Details
  IF v_active_machine_id IS NOT NULL THEN
    SELECT m.id, m.machine_id, m.model, m.serial_number, m.hour_meter, m.client_id, m.site_id
    INTO v_m_id, v_m_code, v_m_model, v_m_serial, v_m_hmr, v_m_client_id, v_m_site_id
    FROM public.machines m
    WHERE m.id = v_active_machine_id;

    IF v_m_client_id IS NULL THEN
      SELECT mhl.client_id
      INTO v_m_client_id
      FROM public.machine_hour_logs mhl
      WHERE mhl.machine_id = v_active_machine_id AND mhl.client_id IS NOT NULL
      ORDER BY mhl.log_date DESC, mhl.created_at DESC
      LIMIT 1;
    END IF;

    IF v_m_client_id IS NOT NULL THEN
      SELECT c.id, c.company_name,
             COALESCE(
               NULLIF(cs.site_name, ''),
               NULLIF(TRIM(CONCAT_WS(', ',
                 NULLIF(c.street, ''),
                 NULLIF(c.city, ''),
                 NULLIF(c.district, ''),
                 NULLIF(c.state, '')
               )), ''),
               'Base Yard'
             )
      INTO v_c_id, v_c_name, v_c_site
      FROM public.clients c
      LEFT JOIN public.client_sites cs ON cs.id = v_m_site_id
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

    -- Collect all assigned shift codes on this active machine for the target date
    SELECT COALESCE(jsonb_agg(DISTINCT oma.shift_code) FILTER (WHERE oma.shift_code IS NOT NULL), '[]'::jsonb)
    INTO v_assigned_shift_codes
    FROM public.operator_machine_assignments oma
    WHERE oma.operator_id = v_operator_id
      AND oma.machine_id = v_active_machine_id
      AND oma.valid_from <= v_target_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date);

    -- Previous log on or before target date for this active machine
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
    WHERE mhl.machine_id = v_active_machine_id
      AND mhl.log_date <= v_target_date
      AND mhl.end_meter IS NOT NULL
    ORDER BY mhl.log_date DESC, mhl.created_at DESC
    LIMIT 1;

    IF v_last_hmr IS NULL THEN
      v_last_hmr := COALESCE(v_m_hmr, 0);
    END IF;

    -- Logs recorded on target date for this active machine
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
            'is_breakdown', mhl.is_breakdown
          ) ORDER BY mhl.start_time ASC
        ),
        '[]'::jsonb
      )
      INTO v_today_logged_shift_codes, v_today_logs
      FROM public.machine_hour_logs mhl
      WHERE mhl.machine_id = v_active_machine_id
        AND mhl.log_date = v_target_date;
  END IF;

  -- Default fallback shift codes if none defined
  IF v_shift_codes IS NULL OR jsonb_array_length(v_shift_codes) = 0 THEN
    v_shift_codes := '[
      {"code": "S1", "name": "Shift S1 (Morning)", "start_time": "06:00 AM", "end_time": "02:00 PM", "raw_start_time": "06:00:00", "raw_end_time": "14:00:00", "crosses_midnight": false, "scheduled_minutes": 480, "normal_minutes": 480, "default_ot_minutes": 0},
      {"code": "S2", "name": "Shift S2 (Evening)", "start_time": "02:00 PM", "end_time": "10:00 PM", "raw_start_time": "14:00:00", "raw_end_time": "22:00:00", "crosses_midnight": false, "scheduled_minutes": 480, "normal_minutes": 480, "default_ot_minutes": 0},
      {"code": "S3", "name": "Shift S3 (Night)", "start_time": "10:00 PM", "end_time": "06:00 AM", "raw_start_time": "22:00:00", "raw_end_time": "06:00:00", "crosses_midnight": true, "scheduled_minutes": 480, "normal_minutes": 480, "default_ot_minutes": 0}
    ]'::jsonb;
  END IF;

  -- Override operator shift timings from assignment
  IF v_oma_shift_start IS NOT NULL THEN
    v_op_shift_start := v_oma_shift_start;
  END IF;
  IF v_oma_shift_end IS NOT NULL THEN
    v_op_shift_end := v_oma_shift_end;
  END IF;

  RETURN jsonb_build_object(
    'target_date', v_target_date,
    'operator', jsonb_build_object(
      'id', v_op_id,
      'name', v_op_name,
      'role', v_op_role,
      'shift_code', v_oma_shift_code,
      'shift_name', CASE WHEN v_oma_shift_code IS NOT NULL THEN 'Shift ' || v_oma_shift_code ELSE 'Standard Shift' END,
      'shift_start', COALESCE(to_char(v_op_shift_start, 'HH12:MI AM'), '06:00 AM'),
      'shift_end', COALESCE(to_char(v_op_shift_end, 'HH12:MI AM'), '02:00 PM'),
      'raw_shift_start', COALESCE(v_op_shift_start::text, '06:00:00'),
      'raw_shift_end', COALESCE(v_op_shift_end::text, '14:00:00')
    ),
    'machine', CASE WHEN v_m_id IS NOT NULL THEN jsonb_build_object(
      'id', v_m_id,
      'machine_id', v_m_code,
      'model', v_m_model,
      'serial_number', v_m_serial,
      'hour_meter', v_m_hmr,
      'client_id', v_m_client_id,
      'site_id', v_m_site_id
    ) ELSE NULL END,
    'assigned_machine', CASE WHEN v_ass_m_id IS NOT NULL THEN jsonb_build_object(
      'id', v_ass_m_id,
      'machine_id', v_ass_m_code,
      'model', v_ass_m_model,
      'serial_number', v_ass_m_serial,
      'hour_meter', v_ass_m_hmr
    ) ELSE NULL END,
    'client', CASE WHEN v_c_id IS NOT NULL THEN jsonb_build_object(
      'id', v_c_id,
      'company_name', v_c_name,
      'site', v_c_site
    ) ELSE NULL END,
    'site_machines', v_site_machines,
    'last_hmr', COALESCE(v_last_hmr, 0),
    'last_log', v_last_log,
    'shift_codes', v_shift_codes,
    'assignment_id', v_assignment_id,
    'assigned_shift_code', v_oma_shift_code,
    'assigned_shift_codes', v_assigned_shift_codes,
    'assigned_shifts', v_assigned_shifts,
    'assigned_machines', v_assigned_machines,
    'today_logged_shift_codes', to_jsonb(v_today_logged_shift_codes),
    'today_logs', v_today_logs
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.get_operator_entry_context(uuid, date, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_operator_entry_context(uuid, date, uuid) FROM PUBLIC, anon;


-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Upgrade public.submit_operator_hour_log_atomic (Allow Unassigned Shift Entry)
-- ─────────────────────────────────────────────────────────────────────────────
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
  p_assignment_id uuid DEFAULT NULL::uuid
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
  v_caller_role            TEXT;
  v_breakdown_minutes      INTEGER;
  v_maintenance_minutes    INTEGER;
  v_assigned_shift_codes   TEXT[];
  v_is_assisted_override   BOOLEAN := false;
  v_existing_machine_log   RECORD;
  v_existing_op_log        RECORD;
  v_resolved_assignment_id UUID;
  v_today_ist              DATE;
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

  -- 2. Meter Range & Maximum Running Hours Guard
  IF p_start_meter < 0 OR p_end_meter < 0 THEN
    RAISE EXCEPTION 'Hour meter readings cannot be negative (start: %, end: %)', p_start_meter, p_end_meter
      USING ERRCODE = '23514';
  END IF;

  IF p_end_meter < p_start_meter THEN
    RAISE EXCEPTION 'End meter reading (%) cannot be less than start meter reading (%)', p_end_meter, p_start_meter
      USING ERRCODE = '23514';
  END IF;

  IF (p_end_meter - p_start_meter) > 24 THEN
    RAISE EXCEPTION 'Machine running hours (%) cannot exceed 24 hours in a single log', (p_end_meter - p_start_meter)
      USING ERRCODE = '23514';
  END IF;

  -- 3. Machine Operational Status Guard
  IF EXISTS (
    SELECT 1 FROM public.machines
    WHERE id = p_machine_id AND (status = 'inactive' OR health_status = 'under_maintenance')
  ) THEN
    RAISE EXCEPTION 'Cannot record machine log for equipment currently in maintenance or inactive status'
      USING ERRCODE = '23514';
  END IF;

  -- 4. Shift Code and Name Resolution
  v_shift_code := NULLIF(TRIM(COALESCE(p_shift_code, p_shift)), '');
  IF v_shift_code IS NOT NULL THEN
    v_shift_code := regexp_replace(v_shift_code, '^shift\\s*', '', 'i');
  END IF;

  -- 5. Normalization of Dates and Times
  v_end_date   := COALESCE(p_end_date, v_log_date);
  v_start_time := NULLIF(TRIM(p_start_time), '')::TIME;
  v_end_time   := NULLIF(TRIM(p_end_time), '')::TIME;
  v_breakdown_start_time := NULLIF(TRIM(p_breakdown_start_time), '')::TIME;
  v_breakdown_end_time   := NULLIF(TRIM(p_breakdown_end_time), '')::TIME;
  v_start_datetime := p_start_datetime;
  v_end_datetime   := p_end_datetime;

  -- Default times from shift code when omitted
  IF v_start_time IS NULL THEN
    v_start_time := CASE v_shift_code
      WHEN 'A'  THEN '06:00:00'::TIME
      WHEN 'B'  THEN '14:00:00'::TIME
      WHEN 'C'  THEN '22:00:00'::TIME
      WHEN 'S1' THEN '08:00:00'::TIME
      ELSE           '08:00:00'::TIME
    END;
  END IF;

  IF v_end_time IS NULL THEN
    v_end_time := CASE v_shift_code
      WHEN 'A'  THEN '14:00:00'::TIME
      WHEN 'B'  THEN '22:00:00'::TIME
      WHEN 'C'  THEN '06:00:00'::TIME
      WHEN 'S1' THEN '16:00:00'::TIME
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

  -- 6. Operator 7-Day Window Guard
  IF v_entry_source = 'operator' THEN
    IF v_log_date < (v_today_ist - 7) OR v_log_date > v_today_ist THEN
      RAISE EXCEPTION 'Operators can only record logs within the previous 7 days IST (date %, allowed: % to %)',
        v_log_date, (v_today_ist - 7), v_today_ist
        USING ERRCODE = '23514';
    END IF;
  END IF;

  -- 7. Authoritative resolution of assignment_id strictly matching shift_code (if an assignment exists)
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

  -- Priority B: Check if client passed p_assignment_id is valid for this machine, operator, and shift
  IF v_resolved_assignment_id IS NULL AND p_assignment_id IS NOT NULL THEN
    SELECT oma.id INTO v_resolved_assignment_id
    FROM public.operator_machine_assignments oma
    WHERE oma.id = p_assignment_id
      AND oma.machine_id  = p_machine_id
      AND oma.operator_id = p_operator_id
      AND oma.valid_from <= v_log_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_log_date);
  END IF;

  -- Priority C: Fall back to any active assignment on that machine & date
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

  -- 7b. Check if this is an unassigned shift entry (or shift override)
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
          -- Operator worked a shift different from pre-assignment: allowed as dynamic operational shift change
          v_is_assisted_override := true;
        END IF;
      END IF;
    ELSE
      -- Operator worked without prior formal assignment row: allowed as unassigned field entry
      v_is_assisted_override := true;
    END IF;
  END IF;

  v_shift_name := COALESCE(p_shift, CASE WHEN v_shift_code IS NOT NULL THEN 'Shift ' || v_shift_code ELSE 'Standard Shift' END);

  -- 8. Duplicate Machine Shift Guard (STRICT: Prevents shift conflict on the equipment)
  IF v_resolved_assignment_id IS NOT NULL THEN
    SELECT id, start_meter, end_meter, operator_id, normal_working_hours, breakdown_minutes, maintenance_minutes
    INTO v_existing_machine_log
    FROM public.machine_hour_logs
    WHERE assignment_id = v_resolved_assignment_id
      AND log_date = v_log_date
    LIMIT 1;
  ELSIF v_shift_code IS NOT NULL THEN
    SELECT id, start_meter, end_meter, operator_id, normal_working_hours, breakdown_minutes, maintenance_minutes
    INTO v_existing_machine_log
    FROM public.machine_hour_logs
    WHERE machine_id = p_machine_id
      AND log_date = v_log_date
      AND shift_code = v_shift_code
    LIMIT 1;
  END IF;

  IF v_existing_machine_log.id IS NOT NULL THEN
    IF v_existing_machine_log.operator_id = p_operator_id
       AND v_existing_machine_log.start_meter = p_start_meter
       AND v_existing_machine_log.end_meter = p_end_meter THEN
      RETURN jsonb_build_object(
        'success',               true,
        'id',                    v_existing_machine_log.id,
        'log_id',                v_existing_machine_log.id,
        'machine_id',            p_machine_id,
        'operator_id',           p_operator_id,
        'site_id',               v_resolved_site_id,
        'log_date',              v_log_date,
        'start_meter',           p_start_meter,
        'end_meter',             p_end_meter,
        'running_hours',         GREATEST(0, p_end_meter - p_start_meter),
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
        USING ERRCODE = '23505';
    END IF;
  END IF;

  -- 9. Cross-Machine Multi-Logging Guard (STRICT: Prevents an operator from logging 2 machines at once)
  IF p_operator_id IS NOT NULL AND v_shift_code IS NOT NULL THEN
    SELECT mhl.id, mhl.machine_id, m.machine_id AS m_code
    INTO v_existing_op_log
    FROM public.machine_hour_logs mhl
    LEFT JOIN public.machines m ON m.id = mhl.machine_id
    WHERE mhl.operator_id = p_operator_id
      AND mhl.log_date    = v_log_date
      AND mhl.shift_code  = v_shift_code
      AND mhl.machine_id  <> p_machine_id
    LIMIT 1;

    IF v_existing_op_log.id IS NOT NULL THEN
      RAISE EXCEPTION 'Operator has already submitted a log for Shift % on machine % on date %. An operator cannot operate two machines during the same shift.',
        v_shift_code, COALESCE(v_existing_op_log.m_code, 'another machine'), v_log_date
        USING ERRCODE = '23505';
    END IF;
  END IF;

  -- 10. Client and Site ID Resolution
  SELECT client_id, site_id INTO v_resolved_client_id, v_resolved_site_id
  FROM public.machines
  WHERE id = p_machine_id;

  IF v_resolved_client_id IS NULL AND p_client_id IS NOT NULL THEN
    v_resolved_client_id := p_client_id;
  END IF;

  -- Resolve site location string
  IF v_resolved_site_id IS NOT NULL AND v_resolved_location IS NULL THEN
    SELECT COALESCE(NULLIF(site_name, ''), NULLIF(city, '')) INTO v_resolved_location
    FROM public.client_sites WHERE id = v_resolved_site_id;
  END IF;

  -- 11. Idempotency Key Handling
  v_idempotency_key := NULLIF(TRIM(p_idempotency_key), '');

  IF v_idempotency_key IS NOT NULL THEN
    SELECT id INTO v_log_id
    FROM public.machine_hour_logs
    WHERE idempotency_key = v_idempotency_key;

    IF v_log_id IS NOT NULL THEN
      RETURN jsonb_build_object(
        'success',          true,
        'id',               v_log_id,
        'log_id',           v_log_id,
        'machine_id',       p_machine_id,
        'operator_id',      p_operator_id,
        'site_id',          v_resolved_site_id,
        'log_date',         v_log_date,
        'start_meter',      p_start_meter,
        'end_meter',        p_end_meter,
        'running_hours',    GREATEST(0, p_end_meter - p_start_meter),
        'shift_code',       v_shift_code,
        'idempotency_hit',  true
      );
    END IF;
  END IF;

  -- 12. Breakdown Calculations
  IF p_is_breakdown THEN
    v_breakdown_minutes := COALESCE(
      ROUND(p_breakdown_hours * 60)::INTEGER,
      CASE
        WHEN v_breakdown_start_time IS NOT NULL AND v_breakdown_end_time IS NOT NULL THEN
          CASE
            WHEN v_breakdown_end_time >= v_breakdown_start_time THEN
              EXTRACT(EPOCH FROM (v_breakdown_end_time - v_breakdown_start_time))::INTEGER / 60
            ELSE
              (EXTRACT(EPOCH FROM (v_breakdown_end_time - v_breakdown_start_time))::INTEGER / 60) + 1440
          END
        ELSE 0
      END
    );
  ELSE
    v_breakdown_minutes := 0;
  END IF;

  v_maintenance_minutes := 0;
  v_normal_hours := COALESCE(p_normal_working_hours, 8);

  -- 13. Insert the Hour Log
  INSERT INTO public.machine_hour_logs (
    machine_id,
    operator_id,
    client_id,
    site_id,
    assignment_id,
    log_date,
    end_date,
    start_datetime,
    end_datetime,
    start_meter,
    end_meter,
    normal_working_hours,
    overtime_hours,
    breakdown_minutes,
    maintenance_minutes,
    is_breakdown,
    breakdown_start_time,
    breakdown_end_time,
    breakdown_duration,
    breakdown_hours,
    shift,
    shift_code,
    start_time,
    end_time,
    machine_condition,
    location,
    remarks,
    idempotency_key,
    entered_by,
    entry_source,
    created_at
  )
  VALUES (
    p_machine_id,
    p_operator_id,
    v_resolved_client_id,
    v_resolved_site_id,
    v_resolved_assignment_id,
    v_log_date,
    v_end_date,
    v_start_datetime,
    v_end_datetime,
    p_start_meter,
    p_end_meter,
    v_normal_hours,
    COALESCE(p_overtime_hours, 0),
    v_breakdown_minutes,
    v_maintenance_minutes,
    COALESCE(p_is_breakdown, false),
    v_breakdown_start_time,
    v_breakdown_end_time,
    p_breakdown_duration,
    p_breakdown_hours,
    v_shift_name,
    v_shift_code,
    v_start_time,
    v_end_time,
    COALESCE(p_machine_condition, 'good'),
    v_resolved_location,
    p_remarks,
    v_idempotency_key,
    v_actor_id,
    v_entry_source,
    NOW()
  )
  RETURNING id INTO v_log_id;

  -- 14. Non-Regressive Update on machines.hour_meter
  UPDATE public.machines
  SET hour_meter = GREATEST(COALESCE(hour_meter, 0), p_end_meter),
      updated_at = NOW()
  WHERE id = p_machine_id;

  -- 15. Audit Log Entry
  v_audit_meta := jsonb_build_object(
    'log_id',               v_log_id,
    'machine_id',           p_machine_id,
    'operator_id',          p_operator_id,
    'site_id',              v_resolved_site_id,
    'log_date',             v_log_date,
    'start_meter',          p_start_meter,
    'end_meter',            p_end_meter,
    'running_hours',        GREATEST(0, p_end_meter - p_start_meter),
    'shift_code',           v_shift_code,
    'entry_source',         v_entry_source,
    'is_assisted_override', v_is_assisted_override,
    'assignment_id',        v_resolved_assignment_id
  );

  INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, metadata, details, created_at)
  VALUES (
    v_actor_id, 'machine.hour_logged', 'machine', p_machine_id::text,
    v_audit_meta, v_audit_meta, NOW()
  );

  -- 16. Return clean result payload
  RETURN jsonb_build_object(
    'success',               true,
    'id',                    v_log_id,
    'log_id',                v_log_id,
    'machine_id',            p_machine_id,
    'operator_id',           p_operator_id,
    'site_id',               v_resolved_site_id,
    'log_date',              v_log_date,
    'start_meter',           p_start_meter,
    'end_meter',             p_end_meter,
    'running_hours',         GREATEST(0, p_end_meter - p_start_meter),
    'normal_working_hours',  v_normal_hours,
    'overtime_hours',        COALESCE(p_overtime_hours, 0),
    'breakdown_minutes',     v_breakdown_minutes,
    'maintenance_minutes',   v_maintenance_minutes,
    'shift_code',            v_shift_code,
    'entry_source',          v_entry_source,
    'is_assisted_override',  v_is_assisted_override,
    'assignment_id',         v_resolved_assignment_id
  );
END;
$function$;


-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Upgrade Trigger trg_fn_enforce_operator_assignment_exists
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.trg_fn_enforce_operator_assignment_exists()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller_role TEXT;
  v_matched_ass_id UUID;
  v_shift_code_norm TEXT;
BEGIN
  -- Determine caller role
  v_caller_role := public.current_user_role();

  -- Auto-resolve or correct assignment_id if an active assignment exists for this equipment & work date
  v_shift_code_norm := lower(trim(regexp_replace(COALESCE(NEW.shift_code, ''), '^shift\\s*', '', 'i')));

  IF v_shift_code_norm <> '' THEN
    SELECT oma.id INTO v_matched_ass_id
    FROM public.operator_machine_assignments oma
    WHERE oma.machine_id = NEW.machine_id
      AND oma.operator_id = NEW.operator_id
      AND oma.valid_from <= NEW.log_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= NEW.log_date)
      AND lower(trim(regexp_replace(oma.shift_code, '^shift\\s*', '', 'i'))) = v_shift_code_norm
    ORDER BY oma.valid_from DESC
    LIMIT 1;

    IF v_matched_ass_id IS NOT NULL THEN
      NEW.assignment_id := v_matched_ass_id;
    ELSIF NEW.assignment_id IS NULL THEN
      SELECT oma.id INTO NEW.assignment_id
      FROM public.operator_machine_assignments oma
      WHERE oma.machine_id = NEW.machine_id
        AND oma.operator_id = NEW.operator_id
        AND oma.valid_from <= NEW.log_date
        AND (oma.valid_to IS NULL OR oma.valid_to >= NEW.log_date)
      ORDER BY oma.valid_from DESC
      LIMIT 1;
    END IF;
  ELSIF NEW.assignment_id IS NULL THEN
    SELECT oma.id INTO NEW.assignment_id
    FROM public.operator_machine_assignments oma
    WHERE oma.machine_id = NEW.machine_id
      AND oma.operator_id = NEW.operator_id
      AND oma.valid_from <= NEW.log_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= NEW.log_date)
    ORDER BY oma.valid_from DESC
    LIMIT 1;
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_enforce_operator_assignment_exists ON public.machine_hour_logs;
CREATE TRIGGER trg_enforce_operator_assignment_exists
  BEFORE INSERT OR UPDATE ON public.machine_hour_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_enforce_operator_assignment_exists();

COMMIT;
