-- ==============================================================================
-- Rollback Migration 257: Restore get_operator_entry_context to Migration 255
-- ==============================================================================

BEGIN;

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

NOTIFY pgrst, 'reload schema';

COMMIT;
