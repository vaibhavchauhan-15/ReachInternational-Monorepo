-- =============================================================================
-- Upgrade _get_operator_entry_context_impl & get_admin_machine_logsheet_data
-- =============================================================================

CREATE OR REPLACE FUNCTION public._get_operator_entry_context_impl(
  p_operator_id uuid DEFAULT NULL,
  p_target_date date DEFAULT NULL,
  p_machine_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_today_ist                date;
  v_target_date              date;
  v_operator_id              uuid;
  v_assignment_id            uuid;
  v_oma_shift_start          time;
  v_oma_shift_end            time;
  v_oma_shift_code           text;
  v_client_assignment_id     uuid;
  v_coa_shift_code           text;
  v_coa_shift_start          time;
  v_coa_shift_end            time;
  v_assigned_shift_codes     jsonb := '[]'::jsonb;
  v_assigned_shifts          jsonb := '[]'::jsonb;
  v_assigned_machines        jsonb := '[]'::jsonb;
  v_variable_client_ids      uuid[] := '{}'::uuid[];
  v_has_any_oma              boolean := false;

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
  v_c_machine_type           text := 'fixed';

  v_last_hmr                 numeric;
  v_last_log                 jsonb;
  v_hmr_bounds               jsonb;
  v_default_shift_code       text;
  v_default_shift_start      text;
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
      'client_machine_type', 'fixed',
      'site_machines', '[]'::jsonb,
      'last_hmr', 0,
      'last_log', NULL,
      'hmr_bounds', NULL,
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
      'client_machine_type', 'fixed',
      'site_machines', '[]'::jsonb,
      'last_hmr', 0,
      'last_log', NULL,
      'hmr_bounds', NULL,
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

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'assignment_id', oma.id,
      'machine_id', oma.machine_id,
      'machine_code', m.machine_id,
      'client_shift_type', COALESCE(c.shift_type, 'fixed'),
      'client_machine_type', COALESCE(c.machine_type, 'fixed'),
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

  v_has_any_oma := (jsonb_array_length(v_assigned_shifts) > 0);

  SELECT COALESCE(array_agg(DISTINCT cid) FILTER (WHERE cid IS NOT NULL), '{}'::uuid[])
  INTO v_variable_client_ids
  FROM (
    SELECT m.client_id AS cid
    FROM public.operator_machine_assignments oma
    JOIN public.machines m ON m.id = oma.machine_id
    JOIN public.clients c ON c.id = m.client_id
    WHERE oma.operator_id = v_operator_id
      AND COALESCE(c.machine_type, 'fixed') = 'variable'
      AND (
        (oma.valid_from <= v_target_date AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date) AND (oma.is_active = true OR v_target_date < v_today_ist))
        OR (oma.is_active = true AND oma.valid_from <= v_today_ist AND (oma.valid_to IS NULL OR oma.valid_to >= v_today_ist))
      )
    UNION
    SELECT coa.client_id AS cid
    FROM public.client_operator_assignments coa
    JOIN public.clients c ON c.id = coa.client_id
    WHERE coa.operator_id = v_operator_id
      AND COALESCE(c.machine_type, 'fixed') = 'variable'
      AND (
        (coa.valid_from <= v_target_date AND (coa.valid_to IS NULL OR coa.valid_to >= v_target_date) AND (coa.is_active = true OR v_target_date < v_today_ist))
        OR (coa.is_active = true AND coa.valid_from <= v_today_ist AND (coa.valid_to IS NULL OR coa.valid_to >= v_today_ist))
      )
  ) scoped_var_clients;

  SELECT oma.machine_id
  INTO v_ass_m_id
  FROM public.operator_machine_assignments oma
  WHERE oma.operator_id = v_operator_id
    AND (oma.is_active = true OR v_target_date < v_today_ist)
    AND oma.valid_from <= v_target_date
    AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date)
  ORDER BY oma.valid_from DESC, oma.assigned_at DESC
  LIMIT 1;

  IF v_ass_m_id IS NULL THEN
    SELECT m.id INTO v_ass_m_id
    FROM public.machines m
    WHERE COALESCE(m.health_status, 'active') <> 'under_maintenance'
      AND NOT v_has_any_oma
      AND (m.current_operator_id = v_operator_id OR (m.operator_ids IS NOT NULL AND v_operator_id = ANY(m.operator_ids)))
    ORDER BY m.updated_at DESC
    LIMIT 1;
  END IF;

  IF v_ass_m_id IS NOT NULL THEN
    SELECT m.id, m.machine_id, m.model, m.serial_number, m.hour_meter
    INTO v_ass_m_id, v_ass_m_code, v_ass_m_model, v_ass_m_serial, v_ass_m_hmr
    FROM public.machines m
    WHERE m.id = v_ass_m_id;
  END IF;

  IF v_is_privileged THEN
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'id', m.id,
        'machine_id', m.machine_id,
        'model', m.model,
        'serial_number', m.serial_number,
        'hour_meter', m.hour_meter,
        'status', m.status,
        'health_status', COALESCE(m.health_status, 'active'),
        'client_id', m.client_id,
        'site_id', m.site_id,
        'client_shift_type', COALESCE(c.shift_type, 'fixed'),
        'client_machine_type', COALESCE(c.machine_type, 'fixed')
      ) ORDER BY m.machine_id ASC
    ), '[]'::jsonb)
    INTO v_site_machines
    FROM public.machines m
    LEFT JOIN public.clients c ON c.id = m.client_id
    WHERE COALESCE(m.health_status, 'active') <> 'under_maintenance';
  ELSE
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'id', m.id,
        'machine_id', m.machine_id,
        'model', m.model,
        'serial_number', m.serial_number,
        'hour_meter', m.hour_meter,
        'status', m.status,
        'health_status', COALESCE(m.health_status, 'active'),
        'client_id', m.client_id,
        'site_id', m.site_id,
        'client_shift_type', COALESCE(c.shift_type, 'fixed'),
        'client_machine_type', COALESCE(c.machine_type, 'fixed')
      ) ORDER BY m.machine_id ASC
    ), '[]'::jsonb)
    INTO v_site_machines
    FROM public.machines m
    LEFT JOIN public.clients c ON c.id = m.client_id
    WHERE COALESCE(m.health_status, 'active') <> 'under_maintenance'
      AND (
        EXISTS (
          SELECT 1 FROM public.operator_machine_assignments oma
          WHERE oma.machine_id = m.id
            AND oma.operator_id = v_operator_id
            AND (oma.is_active = true OR v_target_date < v_today_ist)
            AND oma.valid_from <= v_target_date
            AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date)
        )
        OR (
          NOT v_has_any_oma
          AND (m.current_operator_id = v_operator_id OR (m.operator_ids IS NOT NULL AND v_operator_id = ANY(m.operator_ids)))
        )
        OR (
          m.status = 'rented'
          AND m.client_id IS NOT NULL
          AND m.client_id = ANY(v_variable_client_ids)
        )
      );
  END IF;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', m.id,
      'machine_id', m.machine_id,
      'model', m.model,
      'serial_number', m.serial_number,
      'client_id', m.client_id,
      'client_shift_type', COALESCE(c.shift_type, 'fixed'),
      'client_machine_type', COALESCE(c.machine_type, 'fixed')
    )
    ORDER BY m.machine_id ASC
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

  IF p_machine_id IS NOT NULL THEN
    IF v_is_privileged AND EXISTS (SELECT 1 FROM public.machines WHERE id = p_machine_id) THEN
      v_active_machine_id := p_machine_id;
    ELSIF EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_site_machines) elem
      WHERE (elem->>'id')::uuid = p_machine_id
    ) THEN
      v_active_machine_id := p_machine_id;
    END IF;
  END IF;

  IF v_active_machine_id IS NULL THEN
    IF v_ass_m_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_site_machines) elem
      WHERE (elem->>'id')::uuid = v_ass_m_id
    ) THEN
      v_active_machine_id := v_ass_m_id;
    ELSE
      SELECT (elem->>'id')::uuid
      INTO v_active_machine_id
      FROM jsonb_array_elements(v_site_machines) elem
      LIMIT 1;
    END IF;
  END IF;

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
      SELECT coa.id, coa.shift_start_time, coa.shift_end_time, coa.shift_code
      INTO v_client_assignment_id, v_coa_shift_start, v_coa_shift_end, v_coa_shift_code
      FROM public.client_operator_assignments coa
      WHERE coa.operator_id = v_operator_id
        AND coa.client_id = v_m_client_id
        AND (
          (coa.valid_from <= v_target_date AND (coa.valid_to IS NULL OR coa.valid_to >= v_target_date) AND (coa.is_active = true OR v_target_date < v_today_ist))
          OR (coa.is_active = true AND coa.valid_from <= v_today_ist AND (coa.valid_to IS NULL OR coa.valid_to >= v_today_ist))
        )
      ORDER BY coa.valid_from DESC, coa.assigned_at DESC
      LIMIT 1;

      SELECT c.id, c.company_name,
             COALESCE(c.shift_type, 'fixed'),
             COALESCE(c.machine_type, 'fixed'),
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
      INTO v_c_id, v_c_name, v_c_shift_type, v_c_machine_type, v_c_site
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

      IF (v_assigned_shift_codes IS NULL OR jsonb_array_length(v_assigned_shift_codes) = 0)
         AND v_c_machine_type = 'variable' THEN
        IF NULLIF(TRIM(v_coa_shift_code), '') IS NOT NULL THEN
          v_assigned_shift_codes := jsonb_build_array(NULLIF(TRIM(v_coa_shift_code), ''));
          v_oma_shift_code := COALESCE(v_oma_shift_code, v_coa_shift_code);
          v_oma_shift_start := COALESCE(v_oma_shift_start, v_coa_shift_start);
          v_oma_shift_end := COALESCE(v_oma_shift_end, v_coa_shift_end);
        ELSE
          SELECT COALESCE(jsonb_agg(DISTINCT oma2.shift_code) FILTER (WHERE oma2.shift_code IS NOT NULL), '[]'::jsonb)
          INTO v_assigned_shift_codes
          FROM public.operator_machine_assignments oma2
          JOIN public.machines m2 ON m2.id = oma2.machine_id
          WHERE oma2.operator_id = v_operator_id
            AND m2.client_id = v_m_client_id
            AND (
              (oma2.valid_from <= v_target_date AND (oma2.valid_to IS NULL OR oma2.valid_to >= v_target_date) AND (oma2.is_active = true OR v_target_date < v_today_ist))
              OR (oma2.is_active = true AND oma2.valid_from <= v_today_ist AND (oma2.valid_to IS NULL OR oma2.valid_to >= v_today_ist))
            );

          IF jsonb_array_length(v_assigned_shift_codes) > 0 AND v_oma_shift_code IS NULL THEN
            v_oma_shift_code := v_assigned_shift_codes->>0;
            SELECT oma2.shift_start_time, oma2.shift_end_time
            INTO v_oma_shift_start, v_oma_shift_end
            FROM public.operator_machine_assignments oma2
            JOIN public.machines m2 ON m2.id = oma2.machine_id
            WHERE oma2.operator_id = v_operator_id
              AND m2.client_id = v_m_client_id
              AND oma2.shift_code = v_oma_shift_code
              AND (
                (oma2.valid_from <= v_target_date AND (oma2.valid_to IS NULL OR oma2.valid_to >= v_target_date) AND (oma2.is_active = true OR v_target_date < v_today_ist))
                OR (oma2.is_active = true AND oma2.valid_from <= v_today_ist AND (oma2.valid_to IS NULL OR oma2.valid_to >= v_today_ist))
              )
            ORDER BY oma2.valid_from DESC
            LIMIT 1;
          END IF;
        END IF;
      END IF;
    ELSE
      v_assigned_shift_codes := '[]'::jsonb;
      v_oma_shift_code := NULL;
    END IF;

    -- Fetch target-date active logged shift codes + chronologically ordered day_logs
    SELECT
      CASE
        WHEN v_c_shift_type = 'variable' THEN '{}'::text[]
        ELSE COALESCE(array_agg(mhl.shift_code) FILTER (WHERE mhl.shift_code IS NOT NULL), '{}'::text[])
      END
    INTO v_today_logged_shift_codes
    FROM public.machine_hour_logs mhl
    WHERE mhl.machine_id = v_active_machine_id
      AND mhl.log_date = v_target_date
      AND COALESCE(mhl.is_active_slot, true) = true
      AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = mhl.id)
      AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = mhl.id AND r.status = 'rejected');

    -- Pick default shift to anchor chronological bounds accurately (matching client resolveDefaultOperatorShift)
    IF v_c_shift_type = 'fixed' THEN
      SELECT sc_code INTO v_default_shift_code
      FROM (
        SELECT elem #>> '{}' AS sc_code, ord
        FROM jsonb_array_elements(COALESCE(v_assigned_shift_codes, '[]'::jsonb)) WITH ORDINALITY AS t(elem, ord)
      ) assigned
      WHERE NOT EXISTS (
        SELECT 1 FROM unnest(COALESCE(v_today_logged_shift_codes, '{}'::text[])) logged
        WHERE UPPER(BTRIM(REGEXP_REPLACE(logged, '^shift\s*', '', 'i')))
            = UPPER(BTRIM(REGEXP_REPLACE(assigned.sc_code, '^shift\s*', '', 'i')))
      )
      ORDER BY assigned.ord ASC
      LIMIT 1;

      IF v_default_shift_code IS NULL AND jsonb_array_length(COALESCE(v_shift_codes, '[]'::jsonb)) > 0 THEN
        SELECT elem->>'code' INTO v_default_shift_code
        FROM jsonb_array_elements(v_shift_codes) WITH ORDINALITY AS t(elem, ord)
        WHERE NOT EXISTS (
          SELECT 1 FROM unnest(COALESCE(v_today_logged_shift_codes, '{}'::text[])) logged
          WHERE UPPER(BTRIM(REGEXP_REPLACE(logged, '^shift\s*', '', 'i')))
              = UPPER(BTRIM(REGEXP_REPLACE(COALESCE(elem->>'code', ''), '^shift\s*', '', 'i')))
        )
        ORDER BY ord ASC
        LIMIT 1;
      END IF;

      v_default_shift_code := COALESCE(v_default_shift_code, v_oma_shift_code);
      IF v_default_shift_code IS NOT NULL AND jsonb_array_length(COALESCE(v_shift_codes, '[]'::jsonb)) > 0 THEN
        SELECT elem->>'raw_start_time' INTO v_default_shift_start
        FROM jsonb_array_elements(v_shift_codes) AS elem
        WHERE UPPER(BTRIM(REGEXP_REPLACE(COALESCE(elem->>'code', ''), '^shift\s*', '', 'i')))
            = UPPER(BTRIM(REGEXP_REPLACE(v_default_shift_code, '^shift\s*', '', 'i')))
        LIMIT 1;
      END IF;
    ELSE
      v_default_shift_code := NULL;
      v_default_shift_start := NULL;
    END IF;

    v_hmr_bounds := public._resolve_machine_hmr_bounds(
      v_active_machine_id,
      v_target_date,
      NULL,
      NULL,
      v_default_shift_code,
      v_default_shift_start
    );

    v_last_log := v_hmr_bounds->'prev_log';
    v_last_hmr := COALESCE(
      (v_hmr_bounds->>'recommended_start_meter')::numeric,
      (v_hmr_bounds->>'min_start_meter')::numeric,
      COALESCE(v_m_hmr, 0)
    );
    v_today_logs := COALESCE(v_hmr_bounds->'day_logs', '[]'::jsonb);
    v_has_standby_today := COALESCE((v_hmr_bounds->>'has_standby_on_date')::boolean, false);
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
      'shift_type', v_c_shift_type,
      'machine_type', v_c_machine_type
    ) ELSE NULL END,
    'client_shift_type', v_c_shift_type,
    'client_machine_type', v_c_machine_type,
    'site_machines', v_site_machines,
    'last_hmr', COALESCE(v_last_hmr, 0),
    'last_log', v_last_log,
    'hmr_bounds', v_hmr_bounds,
    'shift_codes', v_shift_codes,
    'assignment_id', v_assignment_id,
    'client_assignment_id', v_client_assignment_id,
    'client_assignment', CASE WHEN v_client_assignment_id IS NOT NULL THEN jsonb_build_object(
      'id', v_client_assignment_id,
      'client_id', v_m_client_id,
      'shift_code', CASE WHEN v_c_shift_type = 'variable' THEN NULL ELSE v_coa_shift_code END,
      'shift_start', CASE WHEN v_c_shift_type = 'variable' THEN NULL ELSE COALESCE(to_char(v_coa_shift_start, 'HH12:MI AM'), '06:00 AM') END,
      'shift_end', CASE WHEN v_c_shift_type = 'variable' THEN NULL ELSE COALESCE(to_char(v_coa_shift_end, 'HH12:MI AM'), '02:00 PM') END,
      'raw_shift_start', CASE WHEN v_c_shift_type = 'variable' THEN NULL ELSE v_coa_shift_start::text END,
      'raw_shift_end', CASE WHEN v_c_shift_type = 'variable' THEN NULL ELSE v_coa_shift_end::text END
    ) ELSE NULL END,
    'assigned_shift_code', CASE WHEN v_c_shift_type = 'variable' THEN NULL ELSE v_oma_shift_code END,
    'assigned_shift_codes', v_assigned_shift_codes,
    'assigned_shifts', v_assigned_shifts,
    'assigned_machines', v_assigned_machines,
    'today_logged_shift_codes', to_jsonb(v_today_logged_shift_codes),
    'today_logs', v_today_logs,
    'has_standby_today', v_has_standby_today
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Update `get_admin_machine_logsheet_data` chronological `previous_closing`
-- ---------------------------------------------------------------------------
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
AS $$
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
    AND l.end_meter IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = l.id)
    AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = l.id AND r.status = 'rejected')
  ORDER BY
    l.log_date DESC,
    COALESCE(l.end_datetime, (l.log_date::text || ' ' || COALESCE(l.end_time, '00:00:00')::text)::timestamp AT TIME ZONE 'Asia/Kolkata') DESC,
    COALESCE(l.start_datetime, (l.log_date::text || ' ' || COALESCE(l.start_time, '00:00:00')::text)::timestamp AT TIME ZONE 'Asia/Kolkata') DESC,
    l.created_at DESC,
    l.id DESC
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
    'client_operators', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', op.id,
          'full_name', op.full_name,
          'employee_id', op.employee_id,
          'role', op.role,
          'status', op.status
        )
        ORDER BY op.full_name ASC, op.employee_id ASC NULLS LAST
      )
      FROM (
        SELECT DISTINCT
          u.id,
          COALESCE(NULLIF(BTRIM(u.full_name), ''), u.email) AS full_name,
          u.employee_id,
          u.role,
          u.status
        FROM public.users u
        WHERE u.role = 'operator'
          AND lower(trim(COALESCE(u.status, 'active'))) = 'active'
          AND (
            (
              v_machine.client_id IS NOT NULL
              AND (
                EXISTS (
                  SELECT 1
                  FROM public.client_operator_assignments coa
                  WHERE coa.client_id = v_machine.client_id
                    AND coa.operator_id = u.id
                    AND coa.is_active = true
                    AND (coa.valid_to IS NULL OR coa.valid_to >= v_today_ist)
                )
                OR EXISTS (
                  SELECT 1
                  FROM public.operator_machine_assignments oma
                  JOIN public.machines cm ON cm.id = oma.machine_id
                  WHERE cm.client_id = v_machine.client_id
                    AND lower(trim(COALESCE(cm.status, ''))) = 'rented'
                    AND oma.operator_id = u.id
                    AND oma.is_active = true
                    AND (oma.valid_to IS NULL OR oma.valid_to >= v_today_ist)
                )
                OR EXISTS (
                  SELECT 1
                  FROM public.machines cm
                  WHERE cm.client_id = v_machine.client_id
                    AND lower(trim(COALESCE(cm.status, ''))) = 'rented'
                    AND (
                      cm.current_operator_id = u.id
                      OR u.id = ANY(COALESCE(cm.operator_ids, '{}'))
                    )
                )
              )
            )
            OR (
              v_machine.client_id IS NULL
              AND (
                EXISTS (
                  SELECT 1
                  FROM public.operator_machine_assignments oma
                  WHERE oma.machine_id = p_machine_id
                    AND oma.operator_id = u.id
                    AND oma.is_active = true
                    AND (oma.valid_to IS NULL OR oma.valid_to >= v_today_ist)
                )
                OR EXISTS (
                  SELECT 1
                  FROM public.machines cm
                  WHERE cm.id = p_machine_id
                    AND (
                      cm.current_operator_id = u.id
                      OR u.id = ANY(COALESCE(cm.operator_ids, '{}'))
                    )
                )
              )
            )
          )
      ) op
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
$$;

-- ---------------------------------------------------------------------------

REVOKE EXECUTE ON FUNCTION public._get_operator_entry_context_impl(uuid, date, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._get_operator_entry_context_impl(uuid, date, uuid) TO service_role;
