-- ============================================================================
-- Migration 317: Scope Logsheet Editor Operator Dropdown to Client / Rented Machines
-- ============================================================================
-- Updates `get_admin_machine_logsheet_data` so it returns `client_operators`
-- containing ONLY active operators actively assigned to:
--   1. That client (`public.client_operator_assignments`), OR
--   2. Any rented machine belonging to that client
--      (`public.operator_machine_assignments` on `machines.client_id` with `status = 'rented'`,
--       plus `machines.current_operator_id` / `machines.operator_ids` fallback).
-- When the machine has no client (`client_id IS NULL`), falls back strictly to active
-- assignments on that machine (`p_machine_id`).
-- ============================================================================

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
                -- 1. Assigned directly to the client
                EXISTS (
                  SELECT 1
                  FROM public.client_operator_assignments coa
                  WHERE coa.client_id = v_machine.client_id
                    AND coa.operator_id = u.id
                    AND coa.is_active = true
                    AND (coa.valid_to IS NULL OR coa.valid_to >= v_today_ist)
                )
                -- 2. Assigned to any rented machine of that client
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
                -- 3. Machine-level active operator cache on client's rented machines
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
$function$;

REVOKE ALL ON FUNCTION public.get_admin_machine_logsheet_data(uuid, date, date, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_machine_logsheet_data(uuid, date, date, uuid) TO authenticated, service_role;
