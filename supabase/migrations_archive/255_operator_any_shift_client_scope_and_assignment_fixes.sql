-- Migration 255: Client-Scoped Rented Machine List, Operator Any-Shift Entry on Client Machines,
-- Fix Trigger Assignment Matching, Monitor Unassigned->Entered Status, and Variable/Fixed Assignment Overlap
--
-- Target: Development Database (vlmxciuogczumumrwyot)

-- ---------------------------------------------------------------------------
-- 1. Fix trg_fn_enforce_operator_assignment_exists:
--    Never attach a fixed-client Shift A assignment_id to a Shift B log!
--    Variable-client logs link by (machine_id, operator_id, date);
--    Fixed-client logs ONLY link by exact normalized shift_code match (else NULL).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_fn_enforce_operator_assignment_exists()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_client_shift_type text := 'fixed';
  v_matched_ass_id    uuid;
  v_shift_code_norm   text;
  v_today_ist         date;
BEGIN
  v_today_ist := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;

  SELECT COALESCE(c.shift_type, 'fixed')
  INTO v_client_shift_type
  FROM public.machines m
  LEFT JOIN public.clients c ON c.id = m.client_id
  WHERE m.id = NEW.machine_id;

  v_client_shift_type := COALESCE(v_client_shift_type, 'fixed');

  IF v_client_shift_type = 'variable' THEN
    SELECT oma.id INTO v_matched_ass_id
    FROM public.operator_machine_assignments oma
    WHERE oma.machine_id = NEW.machine_id
      AND oma.operator_id = NEW.operator_id
      AND (oma.is_active = true OR NEW.log_date < v_today_ist)
      AND oma.valid_from <= NEW.log_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= NEW.log_date)
    ORDER BY oma.valid_from DESC
    LIMIT 1;

    NEW.assignment_id := v_matched_ass_id;
  ELSE
    v_shift_code_norm := lower(trim(regexp_replace(COALESCE(NEW.shift_code, ''), '^shift\s*', '', 'i')));
    IF v_shift_code_norm <> '' THEN
      SELECT oma.id INTO v_matched_ass_id
      FROM public.operator_machine_assignments oma
      WHERE oma.machine_id = NEW.machine_id
        AND oma.operator_id = NEW.operator_id
        AND (oma.is_active = true OR NEW.log_date < v_today_ist)
        AND oma.valid_from <= NEW.log_date
        AND (oma.valid_to IS NULL OR oma.valid_to >= NEW.log_date)
        AND lower(trim(regexp_replace(COALESCE(oma.shift_code, ''), '^shift\s*', '', 'i'))) = v_shift_code_norm
      ORDER BY oma.valid_from DESC
      LIMIT 1;

      NEW.assignment_id := v_matched_ass_id;
    ELSE
      NEW.assignment_id := NULL;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 2. Update get_operator_entry_context:
--    - Strictly scope site_machines to m.status = 'rented' AND m.client_id IN operator's assigned client scope.
--      Never leak machines across clients when unassigned/idle.
--    - Validate p_machine_id against operator's client scope / direct assignment.
--    - Resolve assignment_id & assigned_shift_code specifically for v_active_machine_id
--      so switching to another machine never inherits primary machine's assignment_id/shift_code.
--    - Exclude rejected/replaced logs from today_logged_shift_codes / today_logs / last_log.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_operator_entry_context(
  p_operator_id uuid DEFAULT NULL::uuid,
  p_target_date date DEFAULT NULL::date,
  p_machine_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_today_ist                date;
  v_target_date              date;
  v_operator_id              uuid;
  v_assigned_machine_id      uuid;
  v_assignment_id            uuid;
  v_oma_shift_start          time;
  v_oma_shift_end            time;
  v_oma_shift_code           text;
  v_assigned_shift_codes     jsonb := '[]'::jsonb;
  v_assigned_shifts          jsonb := '[]'::jsonb;
  v_assigned_machines        jsonb := '[]'::jsonb;
  v_allowed_client_ids       uuid[] := '{}'::uuid[];

  v_op_id                    uuid;
  v_op_name                  text;
  v_op_role                  text;
  v_op_shift_start           time;
  v_op_shift_end             time;
  v_is_privileged            boolean := false;

  v_site_machines            jsonb := '[]'::jsonb;

  v_active_machine_id        uuid;
  v_m_id                     uuid;
  v_m_code                   text;
  v_m_model                  text;
  v_m_serial                 text;
  v_m_hmr                    numeric;
  v_m_client_id              uuid;
  v_m_site_id                uuid;
  v_m_status                 text;

  v_ass_m_id                 uuid;
  v_ass_m_code               text;
  v_ass_m_model              text;
  v_ass_m_serial             text;
  v_ass_m_hmr                numeric;

  v_c_id                     uuid;
  v_c_name                   text;
  v_c_site                   text;
  v_c_shift_type             text := 'fixed';

  v_last_hmr                 numeric;
  v_last_log                 jsonb;
  v_shift_codes              jsonb := '[]'::jsonb;
  v_today_logged_shift_codes text[] := '{}'::text[];
  v_today_logs               jsonb := '[]'::jsonb;
  v_has_standby_today        boolean := false;
BEGIN
  v_today_ist := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_target_date := COALESCE(p_target_date, v_today_ist);
  v_operator_id := COALESCE(p_operator_id, auth.uid());

  IF v_operator_id IS NULL THEN
    RETURN jsonb_build_object(
      'target_date', v_target_date,
      'operator', NULL,
      'machine', NULL,
      'assigned_machine', NULL,
      'client', NULL,
      'client_shift_type', 'fixed',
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
      'assigned_machine', NULL,
      'client', NULL,
      'client_shift_type', 'fixed',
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
      'today_logs', '[]'::jsonb,
      'has_standby_today', false
    );
  END IF;

  v_is_privileged := (v_op_role IN ('super_admin', 'admin', 'manager', 'supervisor'));

  -- 1. Collect assigned shifts on target date (active or historical date)
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'assignment_id', oma.id,
      'machine_id', oma.machine_id,
      'machine_code', m.machine_id,
      'client_shift_type', COALESCE(c.shift_type, 'fixed'),
      'shift_code', CASE WHEN COALESCE(c.shift_type, 'fixed') = 'variable' THEN NULL ELSE oma.shift_code END,
      'shift_start', CASE WHEN COALESCE(c.shift_type, 'fixed') = 'variable' THEN NULL ELSE to_char(oma.shift_start_time, 'HH12:MI AM') END,
      'shift_end', CASE WHEN COALESCE(c.shift_type, 'fixed') = 'variable' THEN NULL ELSE to_char(oma.shift_end_time, 'HH12:MI AM') END,
      'raw_shift_start', CASE WHEN COALESCE(c.shift_type, 'fixed') = 'variable' THEN NULL ELSE oma.shift_start_time::text END,
      'raw_shift_end', CASE WHEN COALESCE(c.shift_type, 'fixed') = 'variable' THEN NULL ELSE oma.shift_end_time::text END
    )
    ORDER BY oma.shift_start_time ASC, COALESCE(oma.shift_code, '') ASC
  ), '[]'::jsonb)
  INTO v_assigned_shifts
  FROM public.operator_machine_assignments oma
  JOIN public.machines m ON m.id = oma.machine_id
  LEFT JOIN public.clients c ON c.id = m.client_id
  WHERE oma.operator_id = v_operator_id
    AND (oma.is_active = true OR v_target_date < v_today_ist)
    AND oma.valid_from <= v_target_date
    AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date);

  -- 2. Resolve allowed client scope strictly from operator's assignments / machine links
  SELECT COALESCE(array_agg(DISTINCT cid) FILTER (WHERE cid IS NOT NULL), '{}'::uuid[])
  INTO v_allowed_client_ids
  FROM (
    SELECT m.client_id AS cid
    FROM public.operator_machine_assignments oma
    JOIN public.machines m ON m.id = oma.machine_id
    WHERE oma.operator_id = v_operator_id
      AND (oma.is_active = true OR v_target_date < v_today_ist)
      AND oma.valid_from <= v_target_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date)
      AND m.client_id IS NOT NULL
    UNION
    SELECT m.client_id AS cid
    FROM public.operator_machine_assignments oma
    JOIN public.machines m ON m.id = oma.machine_id
    WHERE oma.operator_id = v_operator_id
      AND oma.is_active = true
      AND oma.valid_from <= v_today_ist
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_today_ist)
      AND m.client_id IS NOT NULL
    UNION
    SELECT m.client_id AS cid
    FROM public.machines m
    WHERE (m.current_operator_id = v_operator_id OR v_operator_id = ANY(m.operator_ids))
      AND m.client_id IS NOT NULL
  ) scoped_clients;

  -- 3. Resolve primary assigned machine on target date (active or historical)
  SELECT oma.machine_id
  INTO v_assigned_machine_id
  FROM public.operator_machine_assignments oma
  WHERE oma.operator_id = v_operator_id
    AND (oma.is_active = true OR v_target_date < v_today_ist)
    AND oma.valid_from <= v_target_date
    AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date)
  ORDER BY oma.valid_from DESC, oma.assigned_at DESC
  LIMIT 1;

  IF v_assigned_machine_id IS NULL THEN
    SELECT m.id
    INTO v_assigned_machine_id
    FROM public.machines m
    WHERE (m.current_operator_id = v_operator_id OR v_operator_id = ANY(m.operator_ids))
      AND m.status = 'rented'
      AND m.client_id IS NOT NULL
    LIMIT 1;
  END IF;

  IF v_assigned_machine_id IS NOT NULL THEN
    SELECT m.id, m.machine_id, m.model, m.serial_number, m.hour_meter
    INTO v_ass_m_id, v_ass_m_code, v_ass_m_model, v_ass_m_serial, v_ass_m_hmr
    FROM public.machines m
    WHERE m.id = v_assigned_machine_id;
  END IF;

  -- 4. Collect strictly client-scoped RENTED machinery (never cross-client or unrented yard leak)
  IF v_is_privileged AND cardinality(v_allowed_client_ids) = 0 THEN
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
        'client_name', c.company_name,
        'client_shift_type', COALESCE(c.shift_type, 'fixed'),
        'site_name', COALESCE(cs.site_name, c.company_name),
        'site_city', COALESCE(cs.city, c.city, '')
      )
      ORDER BY m.machine_id ASC
    ), '[]'::jsonb)
    INTO v_site_machines
    FROM public.machines m
    JOIN public.clients c ON c.id = m.client_id
    LEFT JOIN public.client_sites cs ON cs.id = m.site_id
    WHERE m.status = 'rented'
      AND m.client_id IS NOT NULL;
  ELSE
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
        'client_name', c.company_name,
        'client_shift_type', COALESCE(c.shift_type, 'fixed'),
        'site_name', COALESCE(cs.site_name, c.company_name),
        'site_city', COALESCE(cs.city, c.city, '')
      )
      ORDER BY m.machine_id ASC
    ), '[]'::jsonb)
    INTO v_site_machines
    FROM public.machines m
    JOIN public.clients c ON c.id = m.client_id
    LEFT JOIN public.client_sites cs ON cs.id = m.site_id
    WHERE m.status = 'rented'
      AND m.client_id IS NOT NULL
      AND m.client_id = ANY(v_allowed_client_ids);
  END IF;

  -- 5. Resolve active machine strictly within permitted scope
  IF p_machine_id IS NOT NULL THEN
    IF v_is_privileged AND EXISTS (SELECT 1 FROM public.machines WHERE id = p_machine_id) THEN
      v_active_machine_id := p_machine_id;
    ELSIF EXISTS (
      SELECT 1 FROM public.machines m
      WHERE m.id = p_machine_id
        AND m.status = 'rented'
        AND m.client_id IS NOT NULL
        AND m.client_id = ANY(v_allowed_client_ids)
    ) THEN
      v_active_machine_id := p_machine_id;
    ELSIF EXISTS (
      SELECT 1 FROM public.operator_machine_assignments oma
      WHERE oma.machine_id = p_machine_id
        AND oma.operator_id = v_operator_id
        AND (oma.is_active = true OR v_target_date < v_today_ist)
        AND oma.valid_from <= v_target_date
        AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date)
    ) THEN
      v_active_machine_id := p_machine_id;
    END IF;
  END IF;

  IF v_active_machine_id IS NULL THEN
    IF v_ass_m_id IS NOT NULL THEN
      v_active_machine_id := v_ass_m_id;
    ELSE
      SELECT (elem->>'id')::uuid
      INTO v_active_machine_id
      FROM jsonb_array_elements(v_site_machines) elem
      LIMIT 1;
    END IF;
  END IF;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', m.id,
      'machine_id', m.machine_id,
      'model', m.model,
      'serial_number', m.serial_number,
      'client_shift_type', COALESCE(c.shift_type, 'fixed')
    )
  ), '[]'::jsonb)
  INTO v_assigned_machines
  FROM (
    SELECT DISTINCT oma.machine_id
    FROM public.operator_machine_assignments oma
    WHERE oma.operator_id = v_operator_id
      AND (oma.is_active = true OR v_target_date < v_today_ist)
      AND oma.valid_from <= v_target_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date)
  ) sub
  JOIN public.machines m ON m.id = sub.machine_id
  LEFT JOIN public.clients c ON c.id = m.client_id;

  -- 6. Load active machine & client details + assignment metadata SCOPED to v_active_machine_id
  IF v_active_machine_id IS NOT NULL THEN
    SELECT m.id, m.machine_id, m.model, m.serial_number, m.hour_meter, m.client_id, m.site_id, m.status
    INTO v_m_id, v_m_code, v_m_model, v_m_serial, v_m_hmr, v_m_client_id, v_m_site_id, v_m_status
    FROM public.machines m
    WHERE m.id = v_active_machine_id;

    SELECT oma.id, oma.shift_start_time, oma.shift_end_time, oma.shift_code
    INTO v_assignment_id, v_oma_shift_start, v_oma_shift_end, v_oma_shift_code
    FROM public.operator_machine_assignments oma
    WHERE oma.operator_id = v_operator_id
      AND oma.machine_id = v_active_machine_id
      AND (oma.is_active = true OR v_target_date < v_today_ist)
      AND oma.valid_from <= v_target_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date)
    ORDER BY oma.valid_from DESC, oma.assigned_at DESC
    LIMIT 1;

    IF v_m_client_id IS NOT NULL THEN
      SELECT c.id, c.company_name, COALESCE(c.shift_type, 'fixed'),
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
      INTO v_c_id, v_c_name, v_c_shift_type, v_c_site
      FROM public.clients c
      LEFT JOIN public.client_sites cs ON cs.id = v_m_site_id
      WHERE c.id = v_m_client_id;

      IF v_c_shift_type = 'fixed' THEN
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
      ELSE
        v_shift_codes := '[]'::jsonb;
      END IF;
    END IF;

    IF v_c_shift_type = 'fixed' THEN
      SELECT COALESCE(jsonb_agg(DISTINCT oma.shift_code) FILTER (WHERE oma.shift_code IS NOT NULL), '[]'::jsonb)
      INTO v_assigned_shift_codes
      FROM public.operator_machine_assignments oma
      WHERE oma.operator_id = v_operator_id
        AND oma.machine_id = v_active_machine_id
        AND (oma.is_active = true OR v_target_date < v_today_ist)
        AND oma.valid_from <= v_target_date
        AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date);
    ELSE
      v_assigned_shift_codes := '[]'::jsonb;
      v_oma_shift_code := NULL;
    END IF;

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
      'shift', CASE WHEN v_c_shift_type = 'variable' THEN NULL ELSE mhl.shift END,
      'shift_code', CASE WHEN v_c_shift_type = 'variable' THEN NULL ELSE mhl.shift_code END,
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
    WHERE mhl.machine_id = v_active_machine_id
      AND mhl.log_date <= v_target_date
      AND mhl.end_meter IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = mhl.id)
      AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = mhl.id AND r.status = 'rejected')
    ORDER BY mhl.log_date DESC, mhl.created_at DESC
    LIMIT 1;

    IF v_last_hmr IS NULL THEN
      v_last_hmr := COALESCE(v_m_hmr, 0);
    END IF;

    SELECT
      CASE
        WHEN v_c_shift_type = 'variable' THEN '{}'::text[]
        ELSE COALESCE(array_agg(mhl.shift_code) FILTER (WHERE mhl.shift_code IS NOT NULL), '{}'::text[])
      END,
      COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'id', mhl.id,
            'shift_code', CASE WHEN v_c_shift_type = 'variable' THEN NULL ELSE mhl.shift_code END,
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
    WHERE mhl.machine_id = v_active_machine_id
      AND mhl.log_date = v_target_date
      AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = mhl.id)
      AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = mhl.id AND r.status = 'rejected');
  END IF;

  IF v_c_shift_type = 'variable' THEN
    v_shift_codes := '[]'::jsonb;
  ELSIF (v_shift_codes IS NULL OR jsonb_array_length(v_shift_codes) = 0) AND v_m_client_id IS NULL THEN
    v_shift_codes := '[
      {"code": "S1", "name": "Shift S1 (Morning)", "start_time": "06:00 AM", "end_time": "02:00 PM", "raw_start_time": "06:00:00", "raw_end_time": "14:00:00", "crosses_midnight": false, "scheduled_minutes": 480, "normal_minutes": 480, "default_ot_minutes": 0},
      {"code": "S2", "name": "Shift S2 (Evening)", "start_time": "02:00 PM", "end_time": "10:00 PM", "raw_start_time": "14:00:00", "raw_end_time": "22:00:00", "crosses_midnight": false, "scheduled_minutes": 480, "normal_minutes": 480, "default_ot_minutes": 0},
      {"code": "S3", "name": "Shift S3 (Night)", "start_time": "10:00 PM", "end_time": "06:00 AM", "raw_start_time": "22:00:00", "raw_end_time": "06:00:00", "crosses_midnight": true, "scheduled_minutes": 480, "normal_minutes": 480, "default_ot_minutes": 0}
    ]'::jsonb;
  END IF;

  IF v_c_shift_type = 'fixed' AND v_oma_shift_start IS NOT NULL AND v_oma_shift_end IS NOT NULL THEN
    v_op_shift_start := v_oma_shift_start;
    v_op_shift_end := v_oma_shift_end;
  END IF;

  RETURN jsonb_build_object(
    'target_date', v_target_date,
    'operator', jsonb_build_object(
      'id', v_op_id,
      'name', v_op_name,
      'role', v_op_role,
      'shift_code', CASE WHEN v_c_shift_type = 'variable' THEN NULL ELSE v_oma_shift_code END,
      'shift_name', CASE
        WHEN v_c_shift_type = 'variable' THEN NULL
        WHEN v_oma_shift_code IS NOT NULL THEN 'Shift ' || v_oma_shift_code
        ELSE 'Standard Shift'
      END,
      'shift_start', CASE WHEN v_c_shift_type = 'variable' THEN NULL ELSE COALESCE(to_char(v_op_shift_start, 'HH12:MI AM'), '06:00 AM') END,
      'shift_end', CASE WHEN v_c_shift_type = 'variable' THEN NULL ELSE COALESCE(to_char(v_op_shift_end, 'HH12:MI AM'), '02:00 PM') END,
      'raw_shift_start', CASE WHEN v_c_shift_type = 'variable' THEN NULL ELSE COALESCE(v_op_shift_start::text, '06:00:00') END,
      'raw_shift_end', CASE WHEN v_c_shift_type = 'variable' THEN NULL ELSE COALESCE(v_op_shift_end::text, '14:00:00') END
    ),
    'machine', CASE WHEN v_m_id IS NOT NULL THEN jsonb_build_object(
      'id', v_m_id,
      'machine_id', v_m_code,
      'model', v_m_model,
      'serial_number', v_m_serial,
      'hour_meter', v_m_hmr,
      'status', v_m_status,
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
      'site', v_c_site,
      'shift_type', v_c_shift_type
    ) ELSE NULL END,
    'client_shift_type', v_c_shift_type,
    'site_machines', v_site_machines,
    'last_hmr', COALESCE(v_last_hmr, 0),
    'last_log', v_last_log,
    'shift_codes', v_shift_codes,
    'assignment_id', v_assignment_id,
    'assigned_shift_code', CASE WHEN v_c_shift_type = 'variable' THEN NULL ELSE v_oma_shift_code END,
    'assigned_shift_codes', v_assigned_shift_codes,
    'assigned_shifts', v_assigned_shifts,
    'assigned_machines', v_assigned_machines,
    'today_logged_shift_codes', to_jsonb(v_today_logged_shift_codes),
    'today_logs', v_today_logs,
    'has_standby_today', v_has_standby_today
  );
END;
$function$;

-- ---------------------------------------------------------------------------
-- 3. Update submit_operator_hour_log_atomic:
--    - Enforce strict operator authorization within client scope & rented machinery (or direct assignment).
--    - Allow operator to enter ANY open non-overlapping shift on client-scoped rented machinery (or any extra shift on fixed machines).
--    - Strictly resolve assignment_id ONLY when shift_code matches on fixed clients (NULL on unrostered shift/machine).
--    - Add DB-level breakdown duration > total shift duration validation and clearer cross-machine conflict error.
-- ---------------------------------------------------------------------------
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
  v_machine_client_id      UUID;
  v_machine_site_id        UUID;
  v_machine_status         TEXT;
  v_machine_health_status  TEXT;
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
  v_total_shift_minutes    INTEGER;
  v_operator_allowed       BOOLEAN := false;
BEGIN
  v_today_ist := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_log_date  := COALESCE(p_log_date, v_today_ist);

  v_actor_id := COALESCE(p_entered_by, auth.uid(), p_operator_id);

  IF v_actor_id = p_operator_id THEN
    SELECT role INTO v_caller_role FROM public.users WHERE id = v_actor_id;
    IF v_caller_role != 'operator' AND v_caller_role NOT IN ('super_admin', 'admin', 'manager', 'supervisor') THEN
      RAISE EXCEPTION 'Not authorized to submit shift log' USING ERRCODE = '42501';
    END IF;
    v_entry_source := CASE WHEN v_caller_role = 'operator' THEN 'operator' ELSE v_caller_role END;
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

  SELECT client_id, site_id, status, health_status
  INTO v_machine_client_id, v_machine_site_id, v_machine_status, v_machine_health_status
  FROM public.machines
  WHERE id = p_machine_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target machine not found' USING ERRCODE = '23503';
  END IF;

  IF v_machine_status IN ('inactive', 'decommissioned', 'scrapped', 'under_maintenance')
     OR v_machine_health_status = 'under_maintenance' THEN
    RAISE EXCEPTION 'Cannot record machine log for equipment currently in maintenance or inactive status'
      USING ERRCODE = '23514';
  END IF;

  IF p_client_id IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.client_sites WHERE id = p_client_id) THEN
      v_resolved_site_id := p_client_id;
      SELECT client_id INTO v_resolved_client_id FROM public.client_sites WHERE id = v_resolved_site_id;
    ELSE
      v_resolved_client_id := p_client_id;
      v_resolved_site_id := v_machine_site_id;
    END IF;

    IF v_machine_client_id IS NOT NULL AND v_resolved_client_id IS DISTINCT FROM v_machine_client_id THEN
      RAISE EXCEPTION 'Client ID does not match machine deployment' USING ERRCODE = '23503';
    END IF;
  ELSE
    v_resolved_client_id := v_machine_client_id;
    v_resolved_site_id := v_machine_site_id;
  END IF;

  -- Operator client-scope & rented equipment authorization check
  IF v_entry_source = 'operator' THEN
    IF v_log_date < (v_today_ist - 7) OR v_log_date > v_today_ist THEN
      RAISE EXCEPTION 'Operators can only record logs within the allowed 7-day retrospective window IST (date %, allowed: % to %)',
        v_log_date, (v_today_ist - 7), v_today_ist
        USING ERRCODE = '23514';
    END IF;

    v_operator_allowed := (
      -- Direct active / date-valid assignment to this machine
      EXISTS (
        SELECT 1 FROM public.operator_machine_assignments oma
        WHERE oma.machine_id = p_machine_id
          AND oma.operator_id = p_operator_id
          AND (oma.is_active = true OR v_log_date < v_today_ist)
          AND oma.valid_from <= v_log_date
          AND (oma.valid_to IS NULL OR oma.valid_to >= v_log_date)
      )
      -- Or current operator mirror on machine
      OR EXISTS (
        SELECT 1 FROM public.machines m
        WHERE m.id = p_machine_id
          AND (m.current_operator_id = p_operator_id OR p_operator_id = ANY(m.operator_ids))
      )
      -- Or target machine is RENTED to the operator's assigned client scope
      OR (
        v_machine_status = 'rented'
        AND v_machine_client_id IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM public.operator_machine_assignments oma2
          JOIN public.machines m2 ON m2.id = oma2.machine_id
          WHERE oma2.operator_id = p_operator_id
            AND m2.client_id = v_machine_client_id
            AND (
              (oma2.valid_from <= v_log_date AND (oma2.valid_to IS NULL OR oma2.valid_to >= v_log_date) AND (oma2.is_active = true OR v_log_date < v_today_ist))
              OR (oma2.is_active = true AND oma2.valid_from <= v_today_ist AND (oma2.valid_to IS NULL OR oma2.valid_to >= v_today_ist))
            )
        )
      )
    );

    IF NOT v_operator_allowed THEN
      RAISE EXCEPTION 'Not authorized to submit shift logs for this equipment. Operators can only log shifts for rented machinery within their assigned client scope.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF v_resolved_client_id IS NOT NULL THEN
    SELECT COALESCE(shift_type, 'fixed') INTO v_client_shift_type FROM public.clients WHERE id = v_resolved_client_id;
  END IF;

  IF p_is_standby = true THEN
    IF v_log_date > v_today_ist THEN
      RAISE EXCEPTION 'Cannot submit standby log for future dates' USING ERRCODE = '23514';
    END IF;
    IF NULLIF(TRIM(p_standby_reason), '') IS NULL THEN
      RAISE EXCEPTION 'Standby log error: A standby reason is required when marking equipment on standby.'
        USING ERRCODE = '23514';
    END IF;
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

  IF v_client_shift_type = 'variable' THEN
    v_shift_code := NULL;
    v_shift_name := NULL;
  ELSE
    v_shift_code := NULLIF(TRIM(COALESCE(p_shift_code, p_shift)), '');
    IF v_shift_code IS NOT NULL THEN
      v_shift_code := regexp_replace(v_shift_code, '^shift\s*', '', 'i');
    END IF;
  END IF;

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

    IF v_start_time IS NULL THEN
      v_start_time := CASE UPPER(COALESCE(v_shift_code, ''))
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
      v_end_time := CASE UPPER(COALESCE(v_shift_code, ''))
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

    IF v_client_shift_type = 'variable' THEN
      v_ot_basis := 'daily';
      v_duration_hours := ROUND(EXTRACT(EPOCH FROM (v_end_datetime - v_start_datetime)) / 3600.0, 2);
      v_normal_hours := v_duration_hours;
      v_ot_hours := 0;
    ELSE
      v_ot_basis := 'stored';
      v_normal_hours := COALESCE(p_normal_working_hours, 8);
      v_ot_hours := COALESCE(p_overtime_hours, 0);
    END IF;
  END IF;

  -- Resolve assignment_id strictly matching shift_code on fixed clients (NULL on unrostered/alternate shift)
  v_resolved_assignment_id := NULL;
  IF v_client_shift_type = 'variable' THEN
    SELECT oma.id INTO v_resolved_assignment_id
    FROM public.operator_machine_assignments oma
    WHERE oma.machine_id  = p_machine_id
      AND oma.operator_id = p_operator_id
      AND (oma.is_active = true OR v_log_date < v_today_ist)
      AND oma.valid_from <= v_log_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_log_date)
    ORDER BY oma.valid_from DESC
    LIMIT 1;

    IF v_resolved_assignment_id IS NULL THEN
      v_is_assisted_override := true;
    END IF;
  ELSE
    IF p_operator_id IS NOT NULL AND p_machine_id IS NOT NULL THEN
      SELECT ARRAY_AGG(DISTINCT shift_code)
      INTO v_assigned_shift_codes
      FROM public.operator_machine_assignments
      WHERE machine_id  = p_machine_id
        AND operator_id = p_operator_id
        AND (is_active = true OR v_log_date < v_today_ist)
        AND valid_from <= v_log_date
        AND (valid_to IS NULL OR valid_to >= v_log_date)
        AND shift_code IS NOT NULL;
    END IF;

    IF v_shift_code IS NULL THEN
      IF v_assigned_shift_codes IS NOT NULL AND array_length(v_assigned_shift_codes, 1) = 1 THEN
        v_shift_code := v_assigned_shift_codes[1];
      ELSIF v_resolved_client_id IS NOT NULL THEN
        SELECT sc.code INTO v_shift_code
        FROM public.client_shift_codes sc
        WHERE sc.client_id = v_resolved_client_id AND sc.is_active = true
        ORDER BY sc.display_order ASC, sc.code ASC
        LIMIT 1;
      END IF;
      v_shift_code := COALESCE(v_shift_code, 'S1');
    END IF;

    SELECT oma.id INTO v_resolved_assignment_id
    FROM public.operator_machine_assignments oma
    WHERE oma.machine_id  = p_machine_id
      AND oma.operator_id = p_operator_id
      AND (oma.is_active = true OR v_log_date < v_today_ist)
      AND oma.valid_from <= v_log_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_log_date)
      AND lower(trim(regexp_replace(COALESCE(oma.shift_code, ''), '^shift\s*', '', 'i')))
          = lower(trim(regexp_replace(v_shift_code, '^shift\s*', '', 'i')))
    ORDER BY oma.valid_from DESC
    LIMIT 1;

    IF v_resolved_assignment_id IS NULL THEN
      v_is_assisted_override := true;
    END IF;

    v_shift_name := COALESCE(p_shift, 'Shift ' || v_shift_code);
  END IF;

  -- Duplicate & cross-machine conflict checks (Fixed clients)
  IF v_client_shift_type = 'fixed' AND p_is_standby = false THEN
    SELECT id, start_meter, end_meter, operator_id, normal_working_hours, breakdown_minutes, maintenance_minutes
    INTO v_existing_machine_log
    FROM public.machine_hour_logs
    WHERE machine_id = p_machine_id
      AND log_date = v_log_date
      AND lower(trim(regexp_replace(COALESCE(shift_code, ''), '^shift\s*', '', 'i')))
          = lower(trim(regexp_replace(COALESCE(v_shift_code, ''), '^shift\s*', '', 'i')))
      AND ot_basis = 'stored'
      AND is_standby = false
      AND (p_replaces_log_id IS NULL OR id <> p_replaces_log_id)
      AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = machine_hour_logs.id)
      AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = machine_hour_logs.id AND r.status = 'rejected')
    LIMIT 1;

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

    -- Same operator cannot log the exact same fixed shift on two different machines on the same date
    IF p_operator_id IS NOT NULL AND v_shift_code IS NOT NULL THEN
      SELECT l.id, m.machine_id AS other_code
      INTO v_existing_op_log
      FROM public.machine_hour_logs l
      JOIN public.machines m ON m.id = l.machine_id
      WHERE l.operator_id = p_operator_id
        AND l.log_date = v_log_date
        AND l.machine_id <> p_machine_id
        AND lower(trim(regexp_replace(COALESCE(l.shift_code, ''), '^shift\s*', '', 'i')))
            = lower(trim(regexp_replace(v_shift_code, '^shift\s*', '', 'i')))
        AND l.ot_basis = 'stored'
        AND l.is_standby = false
        AND (p_replaces_log_id IS NULL OR l.id <> p_replaces_log_id)
        AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
        AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = l.id AND r.status = 'rejected')
      LIMIT 1;

      IF v_existing_op_log.id IS NOT NULL THEN
        RAISE EXCEPTION 'Operator has already submitted a log for Shift % on machine % on %. An operator cannot operate two machines during the same shift.',
          v_shift_code, COALESCE(v_existing_op_log.other_code, 'another machine'), v_log_date
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;

  IF v_resolved_location IS NULL AND v_resolved_site_id IS NOT NULL THEN
    SELECT COALESCE(NULLIF(btrim(site_name), ''), NULLIF(btrim(city), ''))
    INTO v_resolved_location FROM public.client_sites WHERE id = v_resolved_site_id;
  END IF;

  IF v_resolved_location IS NULL AND v_resolved_client_id IS NOT NULL THEN
    SELECT concat_ws(', ', NULLIF(btrim(city), ''), NULLIF(btrim(district), ''), NULLIF(btrim(state), ''))
    INTO v_resolved_location FROM public.clients WHERE id = v_resolved_client_id;
  END IF;

  v_idempotency_key := COALESCE(
    NULLIF(TRIM(p_idempotency_key), ''),
    'ihl_' || replace(gen_random_uuid()::text, '-', '')
  );

  v_breakdown_minutes := 0;
  IF p_is_standby = false AND p_is_breakdown = true THEN
    IF p_breakdown_hours > 0 THEN
      v_breakdown_minutes := ROUND(p_breakdown_hours * 60);
    ELSIF v_breakdown_start_time IS NOT NULL AND v_breakdown_end_time IS NOT NULL THEN
      IF v_breakdown_end_time >= v_breakdown_start_time THEN
        v_breakdown_minutes := ROUND(EXTRACT(EPOCH FROM (v_breakdown_end_time - v_breakdown_start_time)) / 60);
      ELSE
        v_breakdown_minutes := ROUND(EXTRACT(EPOCH FROM ((v_breakdown_end_time + INTERVAL '24 hours') - v_breakdown_start_time)) / 60);
      END IF;
    END IF;

    IF v_breakdown_minutes > 0 AND v_start_datetime IS NOT NULL AND v_end_datetime IS NOT NULL THEN
      v_total_shift_minutes := ROUND(EXTRACT(EPOCH FROM (v_end_datetime - v_start_datetime)) / 60.0)::integer
        + CASE WHEN v_client_shift_type = 'fixed' THEN ROUND(COALESCE(v_ot_hours, 0) * 60)::integer ELSE 0 END;
      IF v_total_shift_minutes > 0 AND v_breakdown_minutes > v_total_shift_minutes THEN
        RAISE EXCEPTION 'Breakdown duration (% hours) cannot exceed total shift duration (% hours).',
          ROUND(v_breakdown_minutes / 60.0, 2),
          ROUND(v_total_shift_minutes / 60.0, 2)
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;

  v_maintenance_minutes := 0;
  IF v_resolved_client_id IS NOT NULL THEN
    SELECT COALESCE(maintenance_allowance_minutes, 0)
    INTO v_maintenance_minutes FROM public.clients WHERE id = v_resolved_client_id;
  END IF;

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
    CASE WHEN p_is_standby THEN false ELSE COALESCE(p_is_breakdown, false) END,
    CASE WHEN p_is_standby THEN NULL ELSE v_breakdown_start_time END,
    CASE WHEN p_is_standby THEN NULL ELSE v_breakdown_end_time END,
    CASE WHEN p_is_standby THEN NULL ELSE p_breakdown_duration END,
    CASE WHEN p_is_standby THEN 0 ELSE COALESCE(p_breakdown_hours, 0) END,
    COALESCE(v_breakdown_minutes, 0), COALESCE(v_maintenance_minutes, 0),
    v_shift_name, v_shift_code,
    CASE WHEN p_is_standby THEN 'good' ELSE COALESCE(p_machine_condition, 'good') END,
    v_resolved_location, p_remarks,
    v_idempotency_key, v_actor_id, v_entry_source,
    COALESCE(p_is_standby, false),
    CASE WHEN p_is_standby THEN p_standby_reason ELSE NULL END,
    CASE WHEN p_is_standby THEN 0 ELSE COALESCE(p_standby_minutes, 0) END,
    v_ot_basis, p_replaces_log_id
  )
  RETURNING id INTO v_log_id;

  UPDATE public.machines
  SET
    hour_meter          = GREATEST(COALESCE(hour_meter, 0), v_end_meter),
    current_operator_id = p_operator_id,
    health_status       = CASE
      WHEN COALESCE(p_is_standby, false) = true THEN health_status
      WHEN COALESCE(p_is_breakdown, false) = true OR p_machine_condition = 'breakdown' THEN 'breakdown'
      ELSE 'active'
    END,
    updated_at = NOW()
  WHERE id = p_machine_id;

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
    'condition',          CASE WHEN p_is_standby THEN 'good' ELSE COALESCE(p_machine_condition, 'good') END,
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

-- ---------------------------------------------------------------------------
-- 4. Fix get_today_shift_log_monitor & get_today_shift_monitor_summary:
--    - Unassigned machine with an entered log properly flips to status = 'entered' & shows log operator_id!
--    - Fixed-client roster slots match only logs of the matching shift_code (never cross-shift mismatch).
--    - Include client_supervisors in extra logs scope.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_today_shift_log_monitor(
  p_actor_id uuid,
  p_log_date date DEFAULT CURRENT_DATE,
  p_search text DEFAULT NULL::text,
  p_client_id uuid DEFAULT NULL::uuid,
  p_shift_code text DEFAULT NULL::text,
  p_sort text DEFAULT 'default'::text
)
RETURNS TABLE(
  operator_id uuid,
  operator_name text,
  operator_phone text,
  operator_employee_id text,
  machine_id uuid,
  machine_code text,
  machine_serial_number text,
  machine_model text,
  client_id uuid,
  client_code text,
  client_name text,
  client_city text,
  client_shift_type text,
  site_name text,
  current_meter numeric,
  shift_code text,
  shift_name text,
  shift_start time without time zone,
  shift_end time without time zone,
  status text,
  log_id uuid,
  entered_by uuid,
  entered_by_name text,
  entry_source text,
  log_date date,
  start_meter numeric,
  end_meter numeric,
  running_hours numeric,
  remarks text,
  machine_status text,
  machine_health_status text
)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH params AS MATERIALIZED (
    SELECT
      (NOW() AT TIME ZONE 'Asia/Kolkata')::date AS today_ist,
      COALESCE(p_log_date, (NOW() AT TIME ZONE 'Asia/Kolkata')::date) AS target_date,
      COALESCE(
        (SELECT u.role::text FROM public.users u WHERE u.id = p_actor_id)
          IN ('super_admin', 'admin', 'manager'),
        false
      ) AS privileged,
      COALESCE((
        SELECT array_agg(DISTINCT t.operator_id)
        FROM (
          SELECT us.user_id AS operator_id
          FROM public.user_supervisors us
          WHERE us.supervisor_id = p_actor_id
          UNION
          SELECT u2.id
          FROM public.users u2
          WHERE u2.supervisor_id = p_actor_id
        ) t
      ), ARRAY[]::uuid[]) AS scope_operators,
      COALESCE((
        SELECT array_agg(DISTINCT cs.client_id)
        FROM public.client_supervisors cs
        WHERE cs.supervisor_id = p_actor_id
      ), ARRAY[]::uuid[]) AS scope_clients,
      NULLIF(BTRIM(COALESCE(p_search, '')), '') AS search_term,
      CASE
        WHEN NULLIF(BTRIM(COALESCE(p_shift_code, '')), '') IS NULL THEN NULL
        WHEN LOWER(BTRIM(p_shift_code)) = 'all' THEN NULL
        ELSE UPPER(TRIM(REGEXP_REPLACE(BTRIM(p_shift_code), '^shift\s*', '', 'i')))
      END AS shift_term
  ),
  logs AS MATERIALIZED (
    SELECT
      l.id,
      l.assignment_id,
      l.machine_id,
      l.operator_id,
      l.shift_code,
      l.entered_by,
      l.entry_source,
      l.log_date,
      l.start_meter,
      l.end_meter,
      l.running_hours,
      l.remarks,
      l.site_id,
      l.client_id,
      l.created_at,
      l.start_time,
      l.end_time,
      lu.full_name AS log_operator_name,
      lu.phone AS log_operator_phone,
      lu.employee_id AS log_operator_employee_id,
      eu.full_name AS entered_by_name
    FROM public.machine_hour_logs l
    CROSS JOIN params p
    LEFT JOIN public.users lu ON lu.id = l.operator_id
    LEFT JOIN public.users eu ON eu.id = l.entered_by
    WHERE l.log_date = p.target_date
      AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
      AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = l.id AND r.status = 'rejected')
  ),
  machines_slim AS MATERIALIZED (
    SELECT
      m.id,
      m.machine_id,
      m.serial_number,
      m.model,
      m.client_id,
      COALESCE(cl.shift_type, 'fixed') AS client_shift_type,
      m.site_id,
      m.city,
      m.hour_meter,
      m.status,
      m.health_status,
      m.current_supervisor_id,
      m.supervisor_ids
    FROM public.machines m
    LEFT JOIN public.clients cl ON cl.id = m.client_id
  ),
  assignments_on_date AS MATERIALIZED (
    SELECT
      oma.id AS assignment_id,
      oma.operator_id,
      oma.machine_id,
      oma.shift_code AS oma_shift_code,
      oma.shift_start_time,
      oma.shift_end_time
    FROM public.operator_machine_assignments oma
    CROSS JOIN params p
    WHERE oma.valid_from <= p.target_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= p.target_date)
      AND (oma.valid_to IS NULL OR oma.valid_from <= oma.valid_to)
      AND (
        oma.is_active = true
        OR p.target_date < p.today_ist
        OR EXISTS (SELECT 1 FROM logs lg WHERE lg.assignment_id = oma.id)
      )
      AND NOT (
        p.target_date >= p.today_ist
        AND oma.valid_from = oma.valid_to
        AND oma.is_active = false
        AND NOT EXISTS (SELECT 1 FROM logs lg WHERE lg.assignment_id = oma.id)
      )
  ),
  roster AS MATERIALIZED (
    SELECT
      a.assignment_id,
      a.operator_id,
      a.machine_id,
      CASE WHEN m.client_shift_type = 'variable' THEN NULL::time ELSE a.shift_start_time END AS shift_start_time,
      CASE WHEN m.client_shift_type = 'variable' THEN NULL::time ELSE a.shift_end_time END AS shift_end_time,
      CASE WHEN m.client_shift_type = 'variable' THEN NULL::text ELSE a.oma_shift_code END AS oma_shift_code,
      m.machine_id AS machine_code,
      m.serial_number,
      m.model,
      m.client_id,
      m.client_shift_type,
      m.site_id,
      m.city AS machine_city,
      m.hour_meter AS current_meter,
      m.status AS machine_status,
      m.health_status AS machine_health_status
    FROM assignments_on_date a
    JOIN machines_slim m ON m.id = a.machine_id
    CROSS JOIN params p
    WHERE (
      p.privileged
      OR a.operator_id = ANY (p.scope_operators)
      OR m.current_supervisor_id = p_actor_id
      OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[p_actor_id])
      OR m.client_id = ANY (p.scope_clients)
    )
    UNION ALL
    SELECT
      NULL::uuid,
      NULL::uuid,
      m.id,
      NULL::time,
      NULL::time,
      CASE WHEN m.client_shift_type = 'variable' THEN NULL::text ELSE 'S1'::text END,
      m.machine_id,
      m.serial_number,
      m.model,
      m.client_id,
      m.client_shift_type,
      m.site_id,
      m.city,
      m.hour_meter,
      m.status,
      m.health_status
    FROM machines_slim m
    CROSS JOIN params p
    WHERE (
        m.status IN ('active', 'rented', 'available', 'under_maintenance')
        OR m.health_status IN ('under_maintenance', 'breakdown')
      )
      AND NOT EXISTS (
        SELECT 1 FROM assignments_on_date a WHERE a.machine_id = m.id
      )
      AND (
        p.privileged
        OR m.current_supervisor_id = p_actor_id
        OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[p_actor_id])
        OR m.client_id = ANY (p.scope_clients)
      )
  ),
  base AS MATERIALIZED (
    SELECT
      COALESCE(ml.operator_id, ml.log_operator_id) AS operator_id,
      COALESCE(u.full_name, ml.log_operator_name, 'Unassigned') AS operator_name,
      COALESCE(u.phone, ml.log_operator_phone) AS operator_phone,
      COALESCE(u.employee_id, ml.log_operator_employee_id) AS operator_employee_id,
      ml.machine_id,
      ml.machine_code,
      ml.serial_number AS machine_serial_number,
      ml.model AS machine_model,
      ml.client_id,
      COALESCE(cl.client_id, cl.code) AS client_code,
      COALESCE(cl.company_name, 'Direct Client') AS client_name,
      COALESCE(cs.city, cl.city, ml.machine_city) AS client_city,
      COALESCE(cl.shift_type, ml.client_shift_type, 'fixed')::text AS client_shift_type,
      COALESCE(cs.site_name, cs.city, cl.city, ml.machine_city) AS site_name,
      COALESCE(ml.end_meter, ml.current_meter) AS current_meter,
      CASE
        WHEN COALESCE(cl.shift_type, ml.client_shift_type, 'fixed') = 'variable' THEN NULL::text
        ELSE COALESCE(ml.log_shift_code, ml.oma_shift_code, 'S1')
      END AS shift_code,
      CASE
        WHEN COALESCE(cl.shift_type, ml.client_shift_type, 'fixed') = 'variable' THEN NULL::text
        ELSE COALESCE('Shift ' || ml.log_shift_code, 'Shift ' || ml.oma_shift_code, 'Shift S1')
      END AS shift_name,
      CASE
        WHEN COALESCE(cl.shift_type, ml.client_shift_type, 'fixed') = 'variable' THEN
          CASE WHEN ml.log_id IS NOT NULL THEN ml.log_start_time ELSE NULL::time END
        ELSE COALESCE(ml.shift_start_time, ml.log_start_time, '06:00:00'::time)
      END AS shift_start,
      CASE
        WHEN COALESCE(cl.shift_type, ml.client_shift_type, 'fixed') = 'variable' THEN
          CASE WHEN ml.log_id IS NOT NULL THEN ml.log_end_time ELSE NULL::time END
        ELSE COALESCE(ml.shift_end_time, ml.log_end_time, '14:00:00'::time)
      END AS shift_end,
      CASE
        WHEN ml.log_id IS NOT NULL THEN 'entered'
        WHEN COALESCE(ml.operator_id, ml.log_operator_id) IS NULL THEN 'unassigned'
        ELSE 'pending'
      END AS status,
      ml.log_id,
      ml.entered_by,
      ml.entered_by_name,
      ml.log_entry_source AS entry_source,
      COALESCE(ml.log_date, td.target_date) AS log_date,
      ml.start_meter,
      ml.end_meter,
      ml.running_hours,
      ml.remarks,
      ml.machine_status,
      ml.machine_health_status
    FROM (
      SELECT
        r.operator_id,
        r.machine_id,
        r.oma_shift_code,
        r.assignment_id,
        r.shift_start_time,
        r.shift_end_time,
        r.machine_code,
        r.serial_number,
        r.model,
        r.client_id,
        r.client_shift_type,
        r.site_id,
        r.machine_city,
        r.current_meter,
        r.machine_status,
        r.machine_health_status,
        l.id AS log_id,
        l.entered_by,
        l.entry_source AS log_entry_source,
        l.log_date,
        l.start_meter,
        l.end_meter,
        l.running_hours,
        l.remarks,
        l.operator_id AS log_operator_id,
        l.site_id AS log_site_id,
        l.shift_code AS log_shift_code,
        l.start_time AS log_start_time,
        l.end_time AS log_end_time,
        l.log_operator_name,
        l.log_operator_phone,
        l.log_operator_employee_id,
        l.entered_by_name,
        ROW_NUMBER() OVER (
          PARTITION BY r.machine_id, COALESCE(r.operator_id, '00000000-0000-0000-0000-000000000000'::uuid), COALESCE(r.oma_shift_code, '')
          ORDER BY
            CASE
              WHEN l.assignment_id = r.assignment_id THEN 0
              WHEN r.oma_shift_code IS NOT NULL AND UPPER(TRIM(REGEXP_REPLACE(COALESCE(l.shift_code, ''), '^shift\s*', '', 'i'))) = UPPER(TRIM(REGEXP_REPLACE(r.oma_shift_code, '^shift\s*', '', 'i'))) THEN 1
              ELSE 2
            END,
            l.created_at DESC
        ) AS rn
      FROM roster r
      LEFT JOIN logs l
        ON l.machine_id = r.machine_id
        AND (
          l.assignment_id = r.assignment_id
          OR (
            r.operator_id IS NOT NULL
            AND l.assignment_id IS NULL
            AND l.operator_id = r.operator_id
            AND (
              r.oma_shift_code IS NULL
              OR UPPER(TRIM(REGEXP_REPLACE(COALESCE(l.shift_code, ''), '^shift\s*', '', 'i'))) = UPPER(TRIM(REGEXP_REPLACE(r.oma_shift_code, '^shift\s*', '', 'i')))
            )
          )
          OR r.operator_id IS NULL
        )
      WHERE (p_client_id IS NULL OR r.client_id = p_client_id)
    ) ml
    CROSS JOIN (SELECT target_date FROM params) td
    LEFT JOIN public.users u ON u.id = COALESCE(ml.operator_id, ml.log_operator_id)
    LEFT JOIN public.clients cl ON cl.id = ml.client_id
    LEFT JOIN public.client_sites cs ON cs.id = COALESCE(ml.log_site_id, ml.site_id)
    WHERE ml.rn = 1
  ),
  extra AS (
    SELECT DISTINCT ON (
      l.machine_id,
      CASE
        WHEN COALESCE(cl.shift_type, m.client_shift_type, 'fixed') = 'variable' THEN l.id::text
        ELSE COALESCE(l.shift_code, 'S1')
      END
    )
      l.operator_id,
      COALESCE(l.log_operator_name, 'Unassigned') AS operator_name,
      l.log_operator_phone AS operator_phone,
      l.log_operator_employee_id AS operator_employee_id,
      l.machine_id,
      COALESCE(m.machine_id, 'M/C') AS machine_code,
      m.serial_number AS machine_serial_number,
      m.model AS machine_model,
      COALESCE(l.client_id, m.client_id) AS client_id,
      COALESCE(cl.client_id, cl.code) AS client_code,
      COALESCE(cl.company_name, 'Direct Client') AS client_name,
      COALESCE(cs.city, cl.city, m.city) AS client_city,
      COALESCE(cl.shift_type, m.client_shift_type, 'fixed')::text AS client_shift_type,
      COALESCE(cs.site_name, cs.city, cl.city, m.city) AS site_name,
      m.hour_meter AS current_meter,
      CASE
        WHEN COALESCE(cl.shift_type, m.client_shift_type, 'fixed') = 'variable' THEN NULL::text
        ELSE COALESCE(l.shift_code, 'S1')
      END AS shift_code,
      CASE
        WHEN COALESCE(cl.shift_type, m.client_shift_type, 'fixed') = 'variable' THEN NULL::text
        ELSE COALESCE('Shift ' || l.shift_code, 'Shift S1')
      END AS shift_name,
      CASE
        WHEN COALESCE(cl.shift_type, m.client_shift_type, 'fixed') = 'variable' THEN l.start_time
        ELSE COALESCE(l.start_time, '06:00:00'::time)
      END AS shift_start,
      CASE
        WHEN COALESCE(cl.shift_type, m.client_shift_type, 'fixed') = 'variable' THEN l.end_time
        ELSE COALESCE(l.end_time, '14:00:00'::time)
      END AS shift_end,
      'entered'::text AS status,
      l.id AS log_id,
      l.entered_by,
      l.entered_by_name,
      l.entry_source,
      l.log_date,
      l.start_meter,
      l.end_meter,
      l.running_hours,
      l.remarks,
      m.status AS machine_status,
      m.health_status AS machine_health_status
    FROM logs l
    JOIN machines_slim m ON m.id = l.machine_id
    CROSS JOIN params p
    LEFT JOIN public.clients cl ON cl.id = COALESCE(l.client_id, m.client_id)
    LEFT JOIN public.client_sites cs ON cs.id = COALESCE(l.site_id, m.site_id)
    WHERE (p_client_id IS NULL OR l.client_id = p_client_id OR m.client_id = p_client_id)
      AND NOT EXISTS (
        SELECT 1 FROM base b WHERE b.log_id = l.id
      )
      AND (
        COALESCE(cl.shift_type, m.client_shift_type, 'fixed') = 'variable'
        OR NOT EXISTS (
          SELECT 1 FROM base b
          WHERE b.machine_id = l.machine_id
            AND b.shift_code = l.shift_code
            AND b.log_id IS NOT NULL
        )
      )
      AND (
        p.privileged
        OR l.operator_id = ANY (p.scope_operators)
        OR m.current_supervisor_id = p_actor_id
        OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[p_actor_id])
        OR m.client_id = ANY (p.scope_clients)
      )
    ORDER BY
      l.machine_id,
      CASE
        WHEN COALESCE(cl.shift_type, m.client_shift_type, 'fixed') = 'variable' THEN l.id::text
        ELSE COALESCE(l.shift_code, 'S1')
      END,
      l.created_at DESC
  ),
  roster_union AS (
    SELECT * FROM base
    UNION ALL
    SELECT * FROM extra
  )
  SELECT
    ru.operator_id,
    ru.operator_name::text,
    ru.operator_phone::text,
    ru.operator_employee_id::text,
    ru.machine_id,
    ru.machine_code::text,
    ru.machine_serial_number::text,
    ru.machine_model::text,
    ru.client_id,
    ru.client_code::text,
    ru.client_name::text,
    ru.client_city::text,
    ru.client_shift_type::text,
    ru.site_name::text,
    ru.current_meter,
    ru.shift_code::text,
    ru.shift_name::text,
    ru.shift_start,
    ru.shift_end,
    ru.status::text,
    ru.log_id,
    ru.entered_by,
    ru.entered_by_name::text,
    ru.entry_source::text,
    ru.log_date,
    ru.start_meter,
    ru.end_meter,
    ru.running_hours,
    ru.remarks::text,
    ru.machine_status::text,
    ru.machine_health_status::text
  FROM roster_union ru
  CROSS JOIN params p
  WHERE (
      p.search_term IS NULL
      OR ru.operator_name ILIKE '%' || p.search_term || '%'
      OR COALESCE(ru.operator_phone, '') ILIKE '%' || p.search_term || '%'
      OR COALESCE(ru.operator_employee_id, '') ILIKE '%' || p.search_term || '%'
      OR ru.machine_code ILIKE '%' || p.search_term || '%'
      OR COALESCE(ru.machine_serial_number, '') ILIKE '%' || p.search_term || '%'
      OR COALESCE(ru.machine_model, '') ILIKE '%' || p.search_term || '%'
      OR COALESCE(ru.client_name, '') ILIKE '%' || p.search_term || '%'
      OR COALESCE(ru.client_code, '') ILIKE '%' || p.search_term || '%'
      OR COALESCE(ru.client_city, '') ILIKE '%' || p.search_term || '%'
      OR COALESCE(ru.site_name, '') ILIKE '%' || p.search_term || '%'
    )
    AND (p_client_id IS NULL OR ru.client_id = p_client_id)
    AND (
      p.shift_term IS NULL
      OR (p.shift_term = 'VARIABLE' AND ru.client_shift_type = 'variable' AND ru.shift_code IS NULL)
      OR UPPER(TRIM(REGEXP_REPLACE(COALESCE(ru.shift_code::text, ''), '^shift\s*', '', 'i'))) = p.shift_term
    )
  ORDER BY
    CASE WHEN p_sort = 'time_desc' THEN NULL ELSE ru.shift_start END ASC NULLS LAST,
    CASE WHEN p_sort = 'time_desc' THEN ru.shift_start ELSE NULL END DESC NULLS LAST,
    ru.machine_code ASC,
    ru.shift_code ASC NULLS LAST;
$function$;

CREATE OR REPLACE FUNCTION public.get_today_shift_monitor_summary(
  p_actor_id uuid,
  p_log_date date DEFAULT CURRENT_DATE,
  p_client_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH rows_data AS (
    SELECT status
    FROM public.get_today_shift_log_monitor(
      p_actor_id,
      COALESCE(p_log_date, (NOW() AT TIME ZONE 'Asia/Kolkata')::date),
      NULL,
      p_client_id,
      NULL,
      'default'
    )
  )
  SELECT COALESCE(
    jsonb_build_object(
      'total', COUNT(*),
      'entered', COUNT(*) FILTER (WHERE status = 'entered'),
      'pending', COUNT(*) FILTER (WHERE status = 'pending'),
      'unassigned', COUNT(*) FILTER (WHERE status = 'unassigned')
    ),
    '{"total": 0, "entered": 0, "pending": 0, "unassigned": 0}'::jsonb
  )
  FROM rows_data;
$function$;

-- ---------------------------------------------------------------------------
-- 5. Fix Variable vs Fixed cross-assignment overlap check in assignment RPCs:
--    When assigning a FIXED-client shift, ignore placeholder 08:00-16:00 timings
--    from VARIABLE-client assignments (only compare against fixed assignments!).
-- ---------------------------------------------------------------------------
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
  p_assignment_date date DEFAULT NULL::date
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
  v_target_valid_to    date;
  v_shift_start        time;
  v_shift_end          time;
  v_shift_code         text;
  v_client_id          uuid;
  v_client_shift_type  text := 'fixed';
  v_new_id             uuid;
  v_existing_id        uuid;
  v_reactivate_id      uuid;
  v_overlap_conflict   record;
  v_shift_conflict     record;
  v_machine            record;
  v_operator           record;
  v_audit_meta         jsonb;
BEGIN
  v_actor_id := COALESCE(p_assigned_by, auth.uid());
  SELECT role INTO v_caller_role FROM public.users WHERE id = v_actor_id;

  IF v_caller_role IS NULL OR v_caller_role NOT IN ('super_admin', 'admin', 'manager', 'supervisor') THEN
    RETURN jsonb_build_object('success', false, 'code', 'UNAUTHORIZED',
      'error', 'Only administrators, managers, and supervisors can assign operators.');
  END IF;

  v_today_ist   := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_target_date := COALESCE(p_assignment_date, v_today_ist);

  IF v_target_date < (v_today_ist - 7) OR v_target_date > (v_today_ist + 1) THEN
    RETURN jsonb_build_object('success', false, 'code', 'DATE_OUT_OF_WINDOW',
      'error', 'Assignment date must be between 7 days ago and tomorrow (IST).');
  END IF;

  v_target_valid_to := CASE WHEN v_target_date = v_today_ist THEN NULL ELSE v_target_date END;

  PERFORM pg_advisory_xact_lock(hashtext('oma_lock_' || p_machine_id::text));
  IF p_operator_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('oma_lock_' || p_operator_id::text));
  END IF;

  SELECT m.id, m.machine_id, m.client_id, m.site_id, m.status, m.health_status,
         COALESCE(c.shift_type, 'fixed') AS client_shift_type
  INTO v_machine
  FROM public.machines m
  LEFT JOIN public.clients c ON c.id = m.client_id
  WHERE m.id = p_machine_id;

  IF v_machine.id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'code', 'MACHINE_NOT_FOUND', 'error', 'Machine not found.');
  END IF;

  v_client_id := v_machine.client_id;
  v_client_shift_type := v_machine.client_shift_type;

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

  IF v_machine.status IN ('decommissioned', 'scrapped') THEN
    RETURN jsonb_build_object('success', false, 'code', 'MACHINE_DECOMMISSIONED',
      'error', 'Cannot assign operators: Machinery ' || v_machine.machine_id || ' is decommissioned.');
  END IF;

  IF v_target_date >= v_today_ist THEN
    IF v_machine.status = 'inactive' THEN
      RETURN jsonb_build_object('success', false, 'code', 'MACHINE_INACTIVE',
        'error', 'Cannot assign operators: Machinery ' || v_machine.machine_id || ' is currently Inactive. Reactivate it before assigning an operator.');
    END IF;
    IF v_machine.health_status = 'breakdown' THEN
      RETURN jsonb_build_object('success', false, 'code', 'MACHINE_BREAKDOWN',
        'error', 'Cannot assign operators: Machinery ' || v_machine.machine_id || ' is currently in Breakdown. Mark it Active before assigning an operator.');
    END IF;
    IF v_machine.health_status = 'under_maintenance' OR v_machine.status = 'under_maintenance' THEN
      RETURN jsonb_build_object('success', false, 'code', 'MACHINE_UNDER_MAINTENANCE',
        'error', 'Cannot assign operators: Machinery ' || v_machine.machine_id || ' is currently Under Maintenance. Complete maintenance and mark it Active first.');
    END IF;
    IF v_machine.health_status = 'spare' THEN
      RETURN jsonb_build_object('success', false, 'code', 'MACHINE_SPARE',
        'error', 'Cannot assign operators: Machinery ' || v_machine.machine_id || ' is currently marked as Spare (standby). Switch its status to Active before assigning an operator.');
    END IF;
  END IF;

  SELECT id, full_name, role, status
  INTO v_operator
  FROM public.users
  WHERE id = p_operator_id;

  IF v_operator.id IS NULL OR v_operator.role <> 'operator' OR v_operator.status <> 'active' THEN
    RETURN jsonb_build_object('success', false, 'code', 'INVALID_OPERATOR',
      'error', 'Invalid operator: user must exist, have role "operator", and status "active".');
  END IF;

  IF v_client_shift_type = 'variable' THEN
    v_shift_code  := NULL;
    v_shift_start := COALESCE(p_shift_start_time, p_shift_start, '08:00:00'::time);
    v_shift_end   := COALESCE(p_shift_end_time,   p_shift_end,   '16:00:00'::time);
    IF v_shift_start = v_shift_end THEN
      v_shift_start := '08:00:00'::time;
      v_shift_end   := '16:00:00'::time;
    END IF;

    SELECT id INTO v_existing_id
    FROM public.operator_machine_assignments
    WHERE machine_id = p_machine_id
      AND operator_id = p_operator_id
      AND (is_active = true OR v_target_date < v_today_ist)
      AND valid_from <= v_target_date
      AND (valid_to IS NULL OR valid_to >= v_target_date)
    ORDER BY valid_from DESC
    LIMIT 1;

    IF v_existing_id IS NOT NULL THEN
      UPDATE public.operator_machine_assignments
      SET shift_code = NULL,
          notes = COALESCE(p_notes, notes),
          valid_to = CASE WHEN v_target_date = v_today_ist THEN NULL ELSE valid_to END,
          updated_at = NOW()
      WHERE id = v_existing_id
      RETURNING id INTO v_new_id;
    END IF;
  ELSE
    v_shift_start := COALESCE(p_shift_start_time, p_shift_start);
    v_shift_end   := COALESCE(p_shift_end_time,   p_shift_end);
    v_shift_code  := NULLIF(TRIM(p_shift_code), '');

    IF v_shift_code IS NOT NULL THEN
      v_shift_code := regexp_replace(v_shift_code, '^shift\s*', '', 'i');
    ELSE
      v_shift_code := 'S1';
    END IF;

    IF v_client_id IS NOT NULL THEN
      SELECT sc.code, sc.start_time, sc.end_time
      INTO v_shift_code, v_shift_start, v_shift_end
      FROM public.client_shift_codes sc
      WHERE sc.client_id = v_client_id
        AND sc.is_active = true
        AND lower(trim(sc.code)) = lower(trim(v_shift_code))
      LIMIT 1;

      IF v_shift_code IS NULL THEN
        v_shift_code := UPPER(TRIM(regexp_replace(COALESCE(NULLIF(TRIM(p_shift_code), ''), 'S1'), '^shift\s*', '', 'i')));
      END IF;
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

    -- Skip variable-client placeholder assignments when checking fixed shift time overlaps
    SELECT oma.id, oma.machine_id, m.machine_id AS machine_code, oma.shift_code,
           oma.shift_start_time, oma.shift_end_time
    INTO v_overlap_conflict
    FROM public.operator_machine_assignments oma
    JOIN public.machines m ON m.id = oma.machine_id
    LEFT JOIN public.clients oc ON oc.id = m.client_id
    WHERE oma.operator_id = p_operator_id
      AND (oma.is_active = true OR v_target_date < v_today_ist)
      AND oma.valid_from <= v_target_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date)
      AND COALESCE(oc.shift_type, 'fixed') <> 'variable'
      AND oma.shift_code IS NOT NULL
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
      AND (oma.is_active = true OR v_target_date < v_today_ist)
      AND oma.operator_id <> p_operator_id
      AND oma.valid_from <= v_target_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date)
      AND (
        (v_shift_code IS NOT NULL AND lower(TRIM(oma.shift_code)) = lower(TRIM(v_shift_code)))
        OR public.do_shifts_overlap(oma.shift_start_time, oma.shift_end_time, v_shift_start, v_shift_end)
      )
    LIMIT 1;

    IF v_shift_conflict.id IS NOT NULL THEN
      RETURN jsonb_build_object('success', false, 'code', 'MACHINE_SHIFT_OCCUPIED',
        'error', format('Machine is already operated by %s during this shift window (%s - %s) on %s.',
          v_shift_conflict.operator_name,
          to_char(v_shift_conflict.shift_start_time, 'HH12:MI AM'),
          to_char(v_shift_conflict.shift_end_time, 'HH12:MI AM'),
          to_char(v_target_date, 'DD Mon YYYY')));
    END IF;
  END IF;

  IF v_new_id IS NULL THEN
    SELECT id INTO v_reactivate_id
    FROM public.operator_machine_assignments
    WHERE machine_id = p_machine_id
      AND operator_id = p_operator_id
      AND is_active = false
      AND valid_from = v_target_date
      AND (
        v_client_shift_type = 'variable'
        OR lower(trim(regexp_replace(COALESCE(shift_code, ''), '^shift\s*', '', 'i')))
           = lower(trim(regexp_replace(COALESCE(v_shift_code, ''), '^shift\s*', '', 'i')))
      )
    ORDER BY updated_at DESC
    LIMIT 1;

    IF v_reactivate_id IS NOT NULL THEN
      UPDATE public.operator_machine_assignments
      SET is_active        = true,
          valid_from       = v_target_date,
          valid_to         = v_target_valid_to,
          shift_start_time = v_shift_start,
          shift_end_time   = v_shift_end,
          shift_code       = CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE COALESCE(v_shift_code, shift_code) END,
          notes            = COALESCE(p_notes, notes),
          ended_at         = NULL,
          ended_by         = NULL,
          end_reason       = NULL,
          updated_at       = NOW()
      WHERE id = v_reactivate_id
      RETURNING id INTO v_new_id;
    ELSE
      BEGIN
        INSERT INTO public.operator_machine_assignments (
          machine_id, operator_id,
          shift_start_time, shift_end_time,
          shift_code, is_active,
          assigned_by, assigned_at,
          valid_from, valid_to,
          notes, created_at, updated_at
        )
        VALUES (
          p_machine_id, p_operator_id,
          v_shift_start, v_shift_end,
          CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE COALESCE(v_shift_code, 'S1') END,
          true,
          v_actor_id, NOW(),
          v_target_date, v_target_valid_to,
          p_notes, NOW(), NOW()
        )
        RETURNING id INTO v_new_id;
      EXCEPTION
        WHEN exclusion_violation THEN
          RETURN jsonb_build_object(
            'success', false,
            'code', 'MACHINE_SHIFT_OCCUPIED',
            'error', 'Machine is already operated during this shift window on this date.'
          );
      END;
    END IF;
  END IF;

  v_audit_meta := jsonb_build_object(
    'assignmentId',   v_new_id,
    'machineId',      p_machine_id,
    'machineCode',    v_machine.machine_id,
    'operatorId',     p_operator_id,
    'operatorName',   v_operator.full_name,
    'shiftCode',      CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE v_shift_code END,
    'shiftStartTime', CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE v_shift_start END,
    'shiftEndTime',   CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE v_shift_end END,
    'assignmentDate', v_target_date,
    'validFrom',      v_target_date,
    'validTo',        v_target_valid_to,
    'assignedBy',     v_actor_id,
    'assignedAt',     NOW()
  );

  INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, metadata, details, created_at)
  VALUES (
    v_actor_id,
    'machine.operator_assigned',
    'operator_machine_assignment',
    v_new_id,
    v_audit_meta, v_audit_meta,
    NOW()
  );

  RETURN jsonb_build_object(
    'success',          true,
    'assignment_id',    v_new_id,
    'machine_id',       p_machine_id,
    'operator_id',      p_operator_id,
    'shift_code',       CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE v_shift_code END,
    'shift_start_time', CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE v_shift_start END,
    'shift_end_time',   CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE v_shift_end END,
    'assignment_date',  v_target_date,
    'valid_from',       v_target_date,
    'valid_to',         v_target_valid_to,
    'is_active',        true,
    'assigned_by',      v_actor_id
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.save_machine_roster_on_date_atomic(
  p_machine_id uuid,
  p_operators jsonb DEFAULT NULL::jsonb,
  p_supervisor_ids uuid[] DEFAULT NULL::uuid[],
  p_activate_machine boolean DEFAULT false,
  p_caller_id uuid DEFAULT NULL::uuid,
  p_assignment_date date DEFAULT NULL::date
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller_id          UUID;
  v_caller_role        TEXT;
  v_machine            RECORD;
  v_client_shift_type  TEXT := 'fixed';
  v_today_ist          DATE;
  v_target_date        DATE;
  v_target_valid_to    DATE;
  v_has_assigning_ops  BOOLEAN := false;
  v_op_elem            JSONB;
  v_op_id              UUID;
  v_shift_code         TEXT;
  v_shift_code_norm    TEXT;
  v_raw_start          TEXT;
  v_raw_end            TEXT;
  v_shift_start        TIME;
  v_shift_end          TIME;
  v_notes              TEXT;
  v_csc_record         RECORD;
  v_user_record        RECORD;
  v_has_log_target     BOOLEAN;
  v_close_date         DATE;
  v_keep_range_active  BOOLEAN;
  v_new_assignment_id  UUID;
  v_ended_today_id     UUID;
  v_unique_op_ids      UUID[] := '{}';
  v_final_sups         UUID[];
  v_supervisors_json   JSONB  := '[]'::jsonb;
  v_operators_json     JSONB  := '[]'::jsonb;
  v_op_count_here      INT;
  v_op_count_other     INT;
  v_other_assignment   RECORD;
  v_existing_ass       RECORD;
  v_curr               RECORD;
  v_seen_shifts        TEXT[] := '{}';
  v_seen_op_ids        UUID[] := '{}';
  v_normalized_ops     JSONB  := '[]'::jsonb;
  v_idx                INT;
  v_jdx                INT;
  v_op1                JSONB;
  v_op2                JSONB;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('oma_mach_' || p_machine_id::text));

  IF auth.uid() IS NOT NULL THEN
    v_caller_id := auth.uid();
  ELSIF (auth.role() = 'service_role' OR current_setting('request.jwt.claim.role', true) = 'service_role') THEN
    v_caller_id := p_caller_id;
  ELSE
    v_caller_id := p_caller_id;
  END IF;

  IF v_caller_id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'UNAUTHENTICATED',
      'error', 'Authentication required to update machine personnel roster.'
    );
  END IF;

  SELECT role INTO v_caller_role FROM public.users WHERE id = v_caller_id;
  IF v_caller_role IS NULL OR v_caller_role NOT IN ('super_admin', 'admin', 'manager', 'supervisor') THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'FORBIDDEN',
      'error', 'Insufficient permissions: Only managers, supervisors, and admins can assign machinery personnel.'
    );
  END IF;

  SELECT id, machine_id, model, serial_number, client_id, current_supervisor_id, supervisor_ids, status, health_status, operator_ids
  INTO v_machine
  FROM public.machines
  WHERE id = p_machine_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'MACHINE_NOT_FOUND',
      'error', 'Target machine not found.'
    );
  END IF;

  IF v_caller_role = 'supervisor' THEN
    IF p_supervisor_ids IS NOT NULL THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'FORBIDDEN',
        'error', 'Permission denied: Supervisors cannot reassign machine supervisors.'
      );
    END IF;

    IF v_machine.current_supervisor_id IS DISTINCT FROM v_caller_id
       AND NOT (v_machine.supervisor_ids IS NOT NULL AND v_machine.supervisor_ids @> ARRAY[v_caller_id])
       AND NOT (v_machine.client_id IS NOT NULL AND EXISTS (
         SELECT 1 FROM public.client_supervisors cs
         WHERE cs.client_id = v_machine.client_id AND cs.supervisor_id = v_caller_id
       )) THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'FORBIDDEN',
        'error', 'Permission denied: You do not have supervisory authority over this equipment.'
      );
    END IF;
  END IF;

  IF v_machine.status IN ('decommissioned', 'scrapped') THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'MACHINE_DECOMMISSIONED',
      'error', 'Cannot assign personnel to decommissioned machinery.'
    );
  END IF;

  IF v_machine.client_id IS NOT NULL THEN
    SELECT COALESCE(shift_type, 'fixed')
    INTO v_client_shift_type
    FROM public.clients
    WHERE id = v_machine.client_id;
  END IF;

  v_today_ist := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_target_date := COALESCE(p_assignment_date, v_today_ist);

  IF v_target_date < (v_today_ist - 7) OR v_target_date > (v_today_ist + 1) THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'DATE_OUT_OF_WINDOW',
      'error', 'Assignment date must be between 7 days ago and tomorrow (IST).'
    );
  END IF;

  v_target_valid_to := CASE WHEN v_target_date = v_today_ist THEN NULL ELSE v_target_date END;

  v_has_assigning_ops := (
    p_operators IS NOT NULL
    AND jsonb_typeof(p_operators) = 'array'
    AND jsonb_array_length(p_operators) > 0
  );

  IF v_has_assigning_ops AND v_target_date >= v_today_ist THEN
    IF v_machine.status = 'inactive' THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'MACHINE_INACTIVE',
        'error', 'Cannot assign operators: Machinery ' || v_machine.machine_id || ' is currently Inactive. Reactivate it from Fleet Management before assigning operators.'
      );
    END IF;

    IF NOT (COALESCE(p_activate_machine, false) AND v_target_date = v_today_ist) THEN
      IF v_machine.health_status = 'breakdown' THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'MACHINE_BREAKDOWN',
          'error', 'Cannot assign operators: Machinery ' || v_machine.machine_id || ' is currently in Breakdown. Mark the machine Active before assigning operators.'
        );
      END IF;

      IF v_machine.health_status = 'under_maintenance' OR v_machine.status = 'under_maintenance' THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'MACHINE_UNDER_MAINTENANCE',
          'error', 'Cannot assign operators: Machinery ' || v_machine.machine_id || ' is currently Under Maintenance. Complete maintenance and mark it Active before assigning operators.'
        );
      END IF;

      IF v_machine.health_status = 'spare' THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'MACHINE_SPARE',
          'error', 'Cannot assign operators: Machinery ' || v_machine.machine_id || ' is currently marked as Spare (idle standby). Switch its status to Active before assigning operators.'
        );
      END IF;
    END IF;
  END IF;

  IF COALESCE(p_activate_machine, false) AND v_target_date = v_today_ist THEN
    IF v_machine.status = 'inactive' THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'MACHINE_INACTIVE',
        'error', 'Cannot auto-activate Inactive machinery during operator assignment.'
      );
    END IF;

    UPDATE public.machines
    SET health_status = 'active',
        status = CASE WHEN client_id IS NOT NULL THEN 'rented' ELSE 'active' END,
        updated_at = NOW()
    WHERE id = p_machine_id;

    INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, metadata, details, created_at)
    VALUES (
      v_caller_id,
      'machine.health_status_changed',
      'machine',
      p_machine_id,
      jsonb_build_object(
        'previous_health_status', v_machine.health_status,
        'new_health_status', 'active',
        'previous_status', v_machine.status,
        'new_status', CASE WHEN v_machine.client_id IS NOT NULL THEN 'rented' ELSE 'active' END,
        'reason', 'activated_for_operator_assignment'
      ),
      jsonb_build_object(
        'machine_id', v_machine.machine_id,
        'activated_by', v_caller_id
      ),
      NOW()
    );

    v_machine.health_status := 'active';
    v_machine.status := CASE WHEN v_machine.client_id IS NOT NULL THEN 'rented' ELSE 'active' END;
  END IF;

  IF p_supervisor_ids IS NOT NULL AND v_caller_role IN ('super_admin', 'admin', 'manager') THEN
    v_final_sups := p_supervisor_ids;
    UPDATE public.machines
    SET supervisor_ids = v_final_sups,
        current_supervisor_id = v_final_sups[1],
        updated_at = NOW()
    WHERE id = p_machine_id;
    v_machine.supervisor_ids := v_final_sups;
    v_machine.current_supervisor_id := v_final_sups[1];
  ELSE
    v_final_sups := v_machine.supervisor_ids;
  END IF;

  IF p_operators IS NOT NULL AND jsonb_typeof(p_operators) = 'array' THEN
    IF jsonb_array_length(p_operators) > 3 THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'MAX_CAPACITY_EXCEEDED',
        'error', 'A machine can have at most 3 assigned operators/shifts for 24h fleet coverage.'
      );
    END IF;

    FOR v_op_elem IN (SELECT * FROM jsonb_array_elements(p_operators))
    LOOP
      v_op_id := COALESCE(
        NULLIF(v_op_elem->>'operatorId', '')::uuid,
        NULLIF(v_op_elem->>'operator_id', '')::uuid,
        NULLIF(v_op_elem->>'id', '')::uuid
      );

      IF v_op_id IS NULL THEN
        CONTINUE;
      END IF;

      SELECT id, full_name, email, phone, role, status
      INTO v_user_record
      FROM public.users
      WHERE id = v_op_id;

      IF NOT FOUND OR v_user_record.role <> 'operator' OR v_user_record.status <> 'active' THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'INVALID_OPERATOR',
          'error', 'Invalid assignment: Only active users with role "operator" can be assigned to machinery.'
        );
      END IF;

      v_notes := COALESCE(v_op_elem->>'notes', 'Assigned via personnel dialog');

      IF v_client_shift_type = 'variable' THEN
        IF v_op_id = ANY(v_seen_op_ids) THEN
          RETURN jsonb_build_object(
            'success', false,
            'code', 'DUPLICATE_OPERATOR',
            'error', v_user_record.full_name || ' is already listed on this machine.'
          );
        END IF;
        v_seen_op_ids := array_append(v_seen_op_ids, v_op_id);

        v_shift_code      := NULL;
        v_shift_code_norm := NULL;
        v_shift_start     := '08:00:00'::time;
        v_shift_end       := '16:00:00'::time;
      ELSE
        v_shift_code := TRIM(COALESCE(NULLIF(TRIM(v_op_elem->>'shiftCode'), ''), NULLIF(TRIM(v_op_elem->>'shift_code'), ''), 'S1'));
        v_shift_code_norm := UPPER(TRIM(REGEXP_REPLACE(v_shift_code, '^shift\s*', '', 'i')));

        IF v_shift_code_norm = ANY(v_seen_shifts) THEN
          RETURN jsonb_build_object(
            'success', false,
            'code', 'DUPLICATE_SHIFT_CODE',
            'error', 'Shift ' || v_shift_code || ' is assigned multiple times. Each operator assignment on this machine must have a distinct shift.'
          );
        END IF;
        v_seen_shifts := array_append(v_seen_shifts, v_shift_code_norm);

        v_shift_start := NULL;
        v_shift_end   := NULL;

        IF v_machine.client_id IS NOT NULL THEN
          SELECT code, start_time, end_time
          INTO v_csc_record
          FROM public.client_shift_codes
          WHERE client_id = v_machine.client_id
            AND is_active = true
            AND (
              UPPER(TRIM(REGEXP_REPLACE(code, '^shift\s*', '', 'i'))) = v_shift_code_norm
              OR UPPER(TRIM(REGEXP_REPLACE(name, '^shift\s*', '', 'i'))) = v_shift_code_norm
            )
          ORDER BY display_order ASC
          LIMIT 1;

          IF v_csc_record.code IS NOT NULL THEN
            v_shift_code  := v_csc_record.code;
            v_shift_start := v_csc_record.start_time;
            v_shift_end   := v_csc_record.end_time;
          END IF;
        END IF;

        v_raw_start := NULLIF(TRIM(COALESCE(v_op_elem->>'shiftStartTime', v_op_elem->>'shift_start_time')), '');
        v_raw_end   := NULLIF(TRIM(COALESCE(v_op_elem->>'shiftEndTime',   v_op_elem->>'shift_end_time')), '');

        IF v_shift_start IS NULL THEN
          IF v_raw_start IS NOT NULL AND v_raw_start ~ '^\d{1,2}:\d{2}(:\d{2})?$' THEN
            v_shift_start := v_raw_start::time;
          ELSE
            IF v_shift_code_norm IN ('S1', 'A') THEN
              v_shift_start := '06:00:00'::time;
            ELSIF v_shift_code_norm IN ('S2', 'B') THEN
              v_shift_start := '14:00:00'::time;
            ELSIF v_shift_code_norm IN ('S3', 'C') THEN
              v_shift_start := '22:00:00'::time;
            ELSE
              v_shift_start := '08:00:00'::time;
            END IF;
          END IF;
        END IF;

        IF v_shift_end IS NULL THEN
          IF v_raw_end IS NOT NULL AND v_raw_end ~ '^\d{1,2}:\d{2}(:\d{2})?$' THEN
            v_shift_end := v_raw_end::time;
          ELSE
            IF v_shift_code_norm IN ('S1', 'A') THEN
              v_shift_end := '14:00:00'::time;
            ELSIF v_shift_code_norm IN ('S2', 'B') THEN
              v_shift_end := '22:00:00'::time;
            ELSIF v_shift_code_norm IN ('S3', 'C') THEN
              v_shift_end := '06:00:00'::time;
            ELSE
              v_shift_end := '16:00:00'::time;
            END IF;
          END IF;
        END IF;

        IF v_shift_start = v_shift_end THEN
          RETURN jsonb_build_object(
            'success', false,
            'code', 'INVALID_SHIFT_INTERVAL',
            'error', 'Shift start and end times cannot be equal for Shift ' || v_shift_code || '.'
          );
        END IF;
      END IF;

      v_normalized_ops := v_normalized_ops || jsonb_build_object(
        'operatorId', v_op_id,
        'operatorName', v_user_record.full_name,
        'shiftCode', v_shift_code,
        'shiftCodeNorm', v_shift_code_norm,
        'shiftStart', v_shift_start,
        'shiftEnd', v_shift_end,
        'notes', v_notes
      );
    END LOOP;

    IF v_client_shift_type = 'fixed' AND jsonb_array_length(v_normalized_ops) > 1 THEN
      FOR v_idx IN 0 .. (jsonb_array_length(v_normalized_ops) - 2)
      LOOP
        v_op1 := v_normalized_ops->v_idx;
        FOR v_jdx IN (v_idx + 1) .. (jsonb_array_length(v_normalized_ops) - 1)
        LOOP
          v_op2 := v_normalized_ops->v_jdx;
          IF public.do_shifts_overlap(
            (v_op1->>'shiftStart')::time, (v_op1->>'shiftEnd')::time,
            (v_op2->>'shiftStart')::time, (v_op2->>'shiftEnd')::time
          ) THEN
            RETURN jsonb_build_object(
              'success', false,
              'code', 'SHIFT_OVERLAP_CONFLICT',
              'error', 'Shift window overlapping: ' || (v_op1->>'operatorName') || '''s Shift ' || (v_op1->>'shiftCode') || ' (' || to_char((v_op1->>'shiftStart')::time, 'HH12:MI AM') || '–' || to_char((v_op1->>'shiftEnd')::time, 'HH12:MI AM') || ') overlaps with ' || (v_op2->>'operatorName') || '''s Shift ' || (v_op2->>'shiftCode') || ' (' || to_char((v_op2->>'shiftStart')::time, 'HH12:MI AM') || '–' || to_char((v_op2->>'shiftEnd')::time, 'HH12:MI AM') || ').'
            );
          END IF;
        END LOOP;
      END LOOP;
    END IF;

    FOR v_op_elem IN (SELECT * FROM jsonb_array_elements(v_normalized_ops))
    LOOP
      v_op_id := (v_op_elem->>'operatorId')::uuid;
      v_shift_start := (v_op_elem->>'shiftStart')::time;
      v_shift_end := (v_op_elem->>'shiftEnd')::time;
      v_shift_code := v_op_elem->>'shiftCode';

      SELECT COUNT(*) INTO v_op_count_here
      FROM jsonb_array_elements(v_normalized_ops) elem
      WHERE (elem->>'operatorId')::uuid = v_op_id;

      SELECT COUNT(*) INTO v_op_count_other
      FROM public.operator_machine_assignments oma
      WHERE oma.operator_id = v_op_id
        AND oma.machine_id <> p_machine_id
        AND (oma.is_active = true OR v_target_date < v_today_ist)
        AND oma.valid_from <= v_target_date
        AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date);

      IF (v_op_count_here + v_op_count_other) > 3 THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'OPERATOR_CAPACITY_EXCEEDED',
          'error', (v_op_elem->>'operatorName') || ' is already assigned to ' || v_op_count_other || ' active shift(s) on other machines on ' || to_char(v_target_date, 'DD Mon YYYY') || '. Maximum 3 shifts (24h) allowed per operator.'
        );
      END IF;

      IF v_client_shift_type = 'fixed' THEN
        FOR v_other_assignment IN (
          SELECT oma.shift_code, oma.shift_start_time, oma.shift_end_time, m.machine_id AS other_machine_code
          FROM public.operator_machine_assignments oma
          JOIN public.machines m ON m.id = oma.machine_id
          LEFT JOIN public.clients oc ON oc.id = m.client_id
          WHERE oma.operator_id = v_op_id
            AND oma.machine_id <> p_machine_id
            AND (oma.is_active = true OR v_target_date < v_today_ist)
            AND oma.valid_from <= v_target_date
            AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date)
            AND COALESCE(oc.shift_type, 'fixed') <> 'variable'
            AND oma.shift_code IS NOT NULL
        )
        LOOP
          IF public.do_shifts_overlap(
            v_shift_start, v_shift_end,
            v_other_assignment.shift_start_time, v_other_assignment.shift_end_time
          ) THEN
            RETURN jsonb_build_object(
              'success', false,
              'code', 'SHIFT_OVERLAP_CONFLICT',
              'error', format('%s''s Shift %s (%s–%s) collides with an active shift on %s (%s–%s) on %s. Please relieve them from %s for this date before assigning them to this machine.',
                v_op_elem->>'operatorName',
                v_shift_code,
                to_char(v_shift_start, 'HH12:MI AM'),
                to_char(v_shift_end, 'HH12:MI AM'),
                COALESCE(v_other_assignment.other_machine_code, 'another machine'),
                to_char(v_other_assignment.shift_start_time, 'HH12:MI AM'),
                to_char(v_other_assignment.shift_end_time, 'HH12:MI AM'),
                to_char(v_target_date, 'DD Mon YYYY'),
                COALESCE(v_other_assignment.other_machine_code, 'the other unit')
              )
            );
          END IF;
        END LOOP;
      END IF;
    END LOOP;

    -- 7. Reconciliation: relieve removed assignments on target date
    FOR v_curr IN (
      SELECT id, operator_id, shift_code, shift_start_time, shift_end_time, notes, valid_from, valid_to
      FROM public.operator_machine_assignments
      WHERE machine_id = p_machine_id
        AND (is_active = true OR v_target_date < v_today_ist)
        AND valid_from <= v_target_date
        AND (valid_to IS NULL OR valid_to >= v_target_date)
    )
    LOOP
      IF NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(v_normalized_ops) elem
        WHERE (elem->>'operatorId')::uuid = v_curr.operator_id
          AND (
            v_client_shift_type = 'variable'
            OR UPPER(TRIM(REGEXP_REPLACE(COALESCE(elem->>'shiftCode', ''), '^shift\s*', '', 'i')))
               = UPPER(TRIM(REGEXP_REPLACE(COALESCE(v_curr.shift_code, ''), '^shift\s*', '', 'i')))
          )
      ) THEN
        SELECT EXISTS (
          SELECT 1 FROM public.machine_hour_logs
          WHERE assignment_id = v_curr.id AND log_date = v_target_date
        ) INTO v_has_log_target;

        IF v_target_date > v_today_ist
           AND v_curr.valid_from >= v_target_date
           AND NOT v_has_log_target THEN
          DELETE FROM public.operator_machine_assignments WHERE id = v_curr.id;

          INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, metadata, details, created_at)
          VALUES (
            v_caller_id,
            'assignment.planned_removed',
            'operator_machine_assignment',
            v_curr.id,
            jsonb_build_object(
              'assignmentId', v_curr.id,
              'operatorId', v_curr.operator_id,
              'machineId', p_machine_id,
              'shiftCode', v_curr.shift_code,
              'assignmentDate', v_target_date,
              'validFrom', v_curr.valid_from,
              'validTo', v_curr.valid_to,
              'endReason', 'removed'
            ),
            jsonb_build_object(
              'assignmentId', v_curr.id,
              'operatorId', v_curr.operator_id,
              'machineId', p_machine_id,
              'shiftCode', v_curr.shift_code,
              'assignmentDate', v_target_date,
              'endReason', 'removed'
            ),
            NOW()
          );
          CONTINUE;
        END IF;

        IF v_target_date < v_today_ist
           AND v_curr.valid_from = v_target_date
           AND v_curr.valid_to IS NOT NULL
           AND v_curr.valid_to = v_target_date
           AND NOT v_has_log_target THEN
          DELETE FROM public.operator_machine_assignments WHERE id = v_curr.id;

          INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, metadata, details, created_at)
          VALUES (
            v_caller_id,
            'assignment.backfill_removed',
            'operator_machine_assignment',
            v_curr.id,
            jsonb_build_object(
              'assignmentId', v_curr.id,
              'operatorId', v_curr.operator_id,
              'machineId', p_machine_id,
              'shiftCode', v_curr.shift_code,
              'assignmentDate', v_target_date,
              'validFrom', v_curr.valid_from,
              'validTo', v_curr.valid_to,
              'endReason', 'removed'
            ),
            jsonb_build_object(
              'assignmentId', v_curr.id,
              'operatorId', v_curr.operator_id,
              'machineId', p_machine_id,
              'shiftCode', v_curr.shift_code,
              'assignmentDate', v_target_date,
              'endReason', 'removed'
            ),
            NOW()
          );
          CONTINUE;
        END IF;

        IF v_curr.valid_from < v_target_date AND NOT v_has_log_target THEN
          v_close_date := v_target_date - 1;
        ELSE
          v_close_date := v_target_date;
        END IF;

        v_keep_range_active := (v_target_date <> v_today_ist AND v_close_date >= v_curr.valid_from);

        UPDATE public.operator_machine_assignments
        SET valid_to = v_close_date,
            is_active = CASE WHEN v_keep_range_active THEN true ELSE false END,
            ended_at = CASE WHEN v_keep_range_active THEN NULL ELSE NOW() END,
            ended_by = CASE WHEN v_keep_range_active THEN NULL ELSE v_caller_id END,
            end_reason = CASE WHEN v_keep_range_active THEN end_reason ELSE 'removed' END,
            updated_at = NOW()
        WHERE id = v_curr.id;

        IF (v_curr.valid_to IS NOT NULL AND v_curr.valid_to > v_target_date)
           OR (v_curr.valid_to IS NULL AND v_target_date < v_today_ist) THEN
          INSERT INTO public.operator_machine_assignments (
            machine_id, operator_id,
            shift_start_time, shift_end_time,
            shift_code, is_active,
            assigned_by, assigned_at,
            valid_from, valid_to,
            notes, created_at, updated_at
          )
          VALUES (
            p_machine_id, v_curr.operator_id,
            v_curr.shift_start_time, v_curr.shift_end_time,
            v_curr.shift_code, true,
            v_caller_id, NOW(),
            v_target_date + 1, v_curr.valid_to,
            v_curr.notes, NOW(), NOW()
          );
        END IF;

        INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, metadata, details, created_at)
        VALUES (
          v_caller_id,
          'assignment.range_ended',
          'operator_machine_assignment',
          v_curr.id,
          jsonb_build_object(
            'assignmentId', v_curr.id,
            'operatorId', v_curr.operator_id,
            'machineId', p_machine_id,
            'shiftCode', v_curr.shift_code,
            'assignmentDate', v_target_date,
            'validFrom', v_curr.valid_from,
            'validTo', v_close_date,
            'endReason', 'removed'
          ),
          jsonb_build_object(
            'assignmentId', v_curr.id,
            'operatorId', v_curr.operator_id,
            'machineId', p_machine_id,
            'shiftCode', v_curr.shift_code,
            'assignmentDate', v_target_date,
            'validFrom', v_curr.valid_from,
            'validTo', v_close_date,
            'endReason', 'removed'
          ),
          NOW()
        );
      END IF;
    END LOOP;

    -- 8. Activate, promote or update target assignments
    FOR v_op_elem IN (SELECT * FROM jsonb_array_elements(v_normalized_ops))
    LOOP
      v_op_id := (v_op_elem->>'operatorId')::uuid;
      v_shift_code := v_op_elem->>'shiftCode';
      v_shift_code_norm := v_op_elem->>'shiftCodeNorm';
      v_shift_start := (v_op_elem->>'shiftStart')::time;
      v_shift_end := (v_op_elem->>'shiftEnd')::time;
      v_notes := v_op_elem->>'notes';

      IF NOT (v_op_id = ANY(v_unique_op_ids)) THEN
        v_unique_op_ids := array_append(v_unique_op_ids, v_op_id);
      END IF;

      SELECT id, shift_code, shift_start_time, shift_end_time, valid_to
      INTO v_existing_ass
      FROM public.operator_machine_assignments
      WHERE machine_id = p_machine_id
        AND operator_id = v_op_id
        AND (
          v_client_shift_type = 'variable'
          OR UPPER(TRIM(REGEXP_REPLACE(COALESCE(shift_code, ''), '^shift\s*', '', 'i'))) = v_shift_code_norm
        )
        AND (is_active = true OR v_target_date < v_today_ist)
        AND valid_from <= v_target_date
        AND (valid_to IS NULL OR valid_to >= v_target_date)
      ORDER BY valid_from DESC, created_at ASC
      LIMIT 1;

      IF v_existing_ass.id IS NOT NULL THEN
        IF v_client_shift_type = 'variable' THEN
          UPDATE public.operator_machine_assignments
          SET is_active = false,
              ended_at = NOW(),
              end_reason = 'shift_changed',
              updated_at = NOW()
          WHERE machine_id = p_machine_id
            AND operator_id = v_op_id
            AND id <> v_existing_ass.id
            AND is_active = true
            AND valid_from <= v_target_date
            AND (valid_to IS NULL OR valid_to >= v_target_date);

          IF (v_target_date = v_today_ist AND v_existing_ass.valid_to IS NOT NULL)
             OR v_existing_ass.shift_code IS NOT NULL THEN
            UPDATE public.operator_machine_assignments
            SET valid_to = CASE WHEN v_target_date = v_today_ist THEN NULL ELSE valid_to END,
                shift_code = NULL,
                notes = v_notes,
                updated_at = NOW()
            WHERE id = v_existing_ass.id;
          END IF;
        ELSE
          IF v_target_date = v_today_ist AND v_existing_ass.valid_to IS NOT NULL THEN
            UPDATE public.operator_machine_assignments
            SET valid_to = NULL,
                shift_start_time = v_shift_start,
                shift_end_time = v_shift_end,
                notes = v_notes,
                updated_at = NOW()
            WHERE id = v_existing_ass.id;
          ELSIF v_existing_ass.shift_start_time <> v_shift_start OR v_existing_ass.shift_end_time <> v_shift_end THEN
            UPDATE public.operator_machine_assignments
            SET shift_start_time = v_shift_start,
                shift_end_time = v_shift_end,
                notes = v_notes,
                updated_at = NOW()
            WHERE id = v_existing_ass.id;
          END IF;
        END IF;
      ELSE
        SELECT id INTO v_ended_today_id
        FROM public.operator_machine_assignments
        WHERE machine_id = p_machine_id
          AND operator_id = v_op_id
          AND (
            v_client_shift_type = 'variable'
            OR UPPER(TRIM(REGEXP_REPLACE(COALESCE(shift_code, ''), '^shift\s*', '', 'i'))) = v_shift_code_norm
          )
          AND is_active = false
          AND valid_from >= v_target_date
          AND valid_from <= v_target_date
        ORDER BY updated_at DESC
        LIMIT 1;

        IF v_ended_today_id IS NOT NULL THEN
          UPDATE public.operator_machine_assignments
          SET is_active = true,
              valid_to = v_target_valid_to,
              ended_at = NULL,
              ended_by = NULL,
              end_reason = NULL,
              shift_start_time = v_shift_start,
              shift_end_time = v_shift_end,
              shift_code = CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE v_shift_code END,
              notes = v_notes,
              updated_at = NOW()
          WHERE id = v_ended_today_id;
        ELSE
          INSERT INTO public.operator_machine_assignments (
            machine_id,
            operator_id,
            shift_code,
            shift_start_time,
            shift_end_time,
            is_active,
            assigned_by,
            assigned_at,
            valid_from,
            valid_to,
            notes,
            created_at,
            updated_at
          )
          VALUES (
            p_machine_id,
            v_op_id,
            CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE v_shift_code END,
            v_shift_start,
            v_shift_end,
            true,
            v_caller_id,
            NOW(),
            v_target_date,
            v_target_valid_to,
            v_notes,
            NOW(),
            NOW()
          )
          RETURNING id INTO v_new_assignment_id;

          INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, metadata, details, created_at)
          VALUES (
            v_caller_id,
            'assignment.created',
            'operator_machine_assignment',
            v_new_assignment_id,
            jsonb_build_object(
              'assignmentId', v_new_assignment_id,
              'operatorId', v_op_id,
              'machineId', p_machine_id,
              'shiftCode', CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE v_shift_code END,
              'assignmentDate', v_target_date,
              'validFrom', v_target_date,
              'validTo', v_target_valid_to
            ),
            jsonb_build_object(
              'assignmentId', v_new_assignment_id,
              'operatorId', v_op_id,
              'machineId', p_machine_id,
              'shiftCode', CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE v_shift_code END,
              'assignmentDate', v_target_date,
              'validFrom', v_target_date,
              'validTo', v_target_valid_to
            ),
            NOW()
          );
        END IF;
      END IF;
    END LOOP;

    IF v_target_date = v_today_ist THEN
      UPDATE public.machines
      SET operator_ids = v_unique_op_ids,
          current_operator_id = v_unique_op_ids[1],
          updated_at = NOW()
      WHERE id = p_machine_id;
    END IF;
  ELSE
    v_unique_op_ids := v_machine.operator_ids;
  END IF;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', u.id,
      'assignment_id', oma.id,
      'operator_id', oma.operator_id,
      'full_name', u.full_name,
      'employee_id', u.employee_id,
      'phone', u.phone,
      'email', u.email,
      'shift_code', CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE oma.shift_code END,
      'shift_name', CASE WHEN v_client_shift_type = 'variable' OR oma.shift_code IS NULL THEN NULL ELSE 'Shift ' || oma.shift_code END,
      'shift_start_time', CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE oma.shift_start_time::text END,
      'shift_end_time', CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE oma.shift_end_time::text END,
      'shift_time', CASE WHEN v_client_shift_type = 'variable' THEN NULL ELSE to_char(oma.shift_start_time, 'HH12:MI AM') || ' - ' || to_char(oma.shift_end_time, 'HH12:MI AM') END,
      'valid_from', oma.valid_from,
      'valid_to', oma.valid_to,
      'role', 'operator',
      'notes', oma.notes
    )
    ORDER BY CASE WHEN v_client_shift_type = 'variable' THEN u.full_name ELSE COALESCE(oma.shift_code, '') END
  ), '[]'::jsonb)
  INTO v_operators_json
  FROM public.operator_machine_assignments oma
  JOIN public.users u ON u.id = oma.operator_id
  WHERE oma.machine_id = p_machine_id
    AND (oma.is_active = true OR v_target_date < v_today_ist)
    AND oma.valid_from <= v_target_date
    AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date);

  IF v_final_sups IS NOT NULL AND array_length(v_final_sups, 1) > 0 THEN
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'id', u.id,
        'full_name', u.full_name,
        'employee_id', u.employee_id,
        'phone', u.phone,
        'email', u.email,
        'role', u.role
      )
    ), '[]'::jsonb)
    INTO v_supervisors_json
    FROM public.users u
    WHERE u.id = ANY(v_final_sups);
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'machine_id', p_machine_id,
    'assignment_date', v_target_date,
    'client_shift_type', v_client_shift_type,
    'health_status', v_machine.health_status,
    'status', v_machine.status,
    'operator_ids', v_unique_op_ids,
    'current_operator_id', v_unique_op_ids[1],
    'operators', v_operators_json,
    'supervisor_ids', v_final_sups,
    'current_supervisor_id', v_final_sups[1],
    'supervisors', v_supervisors_json
  );

EXCEPTION
  WHEN SQLSTATE '23P01' THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'SHIFT_OVERLAP_CONFLICT',
      'error', 'Shift window overlapping error: The selected shift timings overlap with an existing active assignment for this operator on this date.'
    );
  WHEN OTHERS THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', SQLSTATE,
      'error', SQLERRM
    );
END;
$function$;

NOTIFY pgrst, 'reload schema';
