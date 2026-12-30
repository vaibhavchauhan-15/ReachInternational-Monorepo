-- =============================================================================
-- Migration 315: Optimize Shift Entry Fleet Context & Client Shift Queries
-- =============================================================================
-- Eliminates multi-roundtrip Server Action waterfalls in Web & Mobile shift
-- entry/edit modals by providing:
--   1. Covering partial index on `public.client_shift_codes` for Index-Only Scans
--      across active client shifts.
--   2. `get_shift_entry_fleet_context(p_actor_id)`: Single-roundtrip SECURITY
--      DEFINER RPC returning scoped assignable/rented machines plus a deduplicated
--      map of each client's operating model (`shift_type`, `machine_type`) and
--      active `client_shift_codes` ordered by `display_order, code`.
--   3. `get_client_shift_config(p_client_id, p_actor_id)`: Single-client lookup
--      with strict supervisor/operator scoping enforcement for fast cache misses.
--
-- Security:
--   - Fail-closed `auth.uid()` verification (`service_role` may pass `p_actor_id`).
--   - Active user status required; `PUBLIC` and `anon` execute revoked.
--   - Supervisor and operator tenant/assignment isolation strictly preserved.
-- =============================================================================

BEGIN;

-- 1. Covering partial index enabling Index-Only Scans for active shift lookups
CREATE INDEX IF NOT EXISTS idx_client_shift_codes_active_covering
  ON public.client_shift_codes (client_id, display_order, code)
  INCLUDE (id, name, start_time, end_time, crosses_midnight, scheduled_minutes, normal_minutes)
  WHERE is_active = true;

-- 2. Single-roundtrip fleet + client shift config RPC for shift entry & edit modals
CREATE OR REPLACE FUNCTION public.get_shift_entry_fleet_context(
  p_actor_id uuid DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
DECLARE
  v_actor_id           uuid;
  v_actor_role         text;
  v_actor_status       text;
  v_supervised_clients uuid[] := '{}';
  v_machines           jsonb := '[]'::jsonb;
  v_client_shifts      jsonb := '{}'::jsonb;
BEGIN
  IF auth.uid() IS NOT NULL THEN
    v_actor_id := auth.uid();
  ELSIF auth.role() = 'service_role'
     OR current_setting('request.jwt.claim.role', true) = 'service_role' THEN
    v_actor_id := p_actor_id;
  ELSE
    v_actor_id := NULL;
  END IF;

  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT u.role::text, u.status::text
  INTO v_actor_role, v_actor_status
  FROM public.users u
  WHERE u.id = v_actor_id;

  IF v_actor_role IS NULL
     OR v_actor_status <> 'active'
     OR v_actor_role NOT IN ('super_admin', 'admin', 'manager', 'supervisor') THEN
    RAISE EXCEPTION 'Forbidden: your account role does not grant shift entry fleet access.'
      USING ERRCODE = '42501';
  END IF;

  IF v_actor_role = 'supervisor' THEN
    SELECT COALESCE(array_agg(cs.client_id), '{}'::uuid[])
    INTO v_supervised_clients
    FROM public.client_supervisors cs
    WHERE cs.supervisor_id = v_actor_id;
  END IF;

  WITH scoped_machines AS (
    SELECT
      m.id,
      m.machine_id,
      COALESCE(m.model, '') AS model,
      m.serial_number,
      COALESCE(m.status, 'available') AS status,
      COALESCE(m.health_status, 'active') AS health_status,
      m.client_id,
      m.current_supervisor_id,
      COALESCE(m.supervisor_ids, '{}'::uuid[]) AS supervisor_ids,
      c.company_name AS client_name,
      CASE WHEN c.shift_type = 'variable' THEN 'variable' ELSE 'fixed' END AS client_shift_type,
      CASE WHEN c.machine_type = 'variable' THEN 'variable' ELSE 'fixed' END AS client_machine_type
    FROM public.machines m
    LEFT JOIN public.clients c ON c.id = m.client_id
    WHERE COALESCE(m.status, 'available') NOT IN ('decommissioned', 'scrapped')
      AND (
        v_actor_role <> 'supervisor'
        OR m.current_supervisor_id = v_actor_id
        OR (m.supervisor_ids IS NOT NULL AND v_actor_id = ANY(m.supervisor_ids))
        OR (m.client_id IS NOT NULL AND m.client_id = ANY(v_supervised_clients))
      )
  ),
  scoped_clients AS (
    SELECT
      c.id,
      c.company_name,
      CASE WHEN c.shift_type = 'variable' THEN 'variable' ELSE 'fixed' END AS shift_type,
      CASE WHEN c.machine_type = 'variable' THEN 'variable' ELSE 'fixed' END AS machine_type,
      c.street,
      c.city,
      c.district,
      c.state,
      c.pincode
    FROM public.clients c
    WHERE (
      (c.deleted_at IS NULL AND COALESCE(c.status, 'active') = 'active' AND (
        v_actor_role <> 'supervisor' OR c.id = ANY(v_supervised_clients)
      ))
      OR EXISTS (SELECT 1 FROM scoped_machines sm WHERE sm.client_id = c.id)
    )
  ),
  client_shift_lists AS (
    SELECT
      sc.id AS client_id,
      COALESCE(
        CASE
          WHEN sc.shift_type = 'variable' THEN '[]'::jsonb
          ELSE (
            SELECT jsonb_agg(
              jsonb_build_object(
                'id', csc.id,
                'client_id', csc.client_id,
                'code', csc.code,
                'name', COALESCE(NULLIF(BTRIM(csc.name), ''), 'Shift ' || csc.code),
                'start_time', csc.start_time::text,
                'end_time', csc.end_time::text,
                'crosses_midnight', COALESCE(csc.crosses_midnight, false),
                'scheduled_minutes', csc.scheduled_minutes,
                'normal_minutes', csc.normal_minutes,
                'default_ot_minutes', GREATEST(
                  0,
                  COALESCE(csc.scheduled_minutes, 480) - COALESCE(csc.normal_minutes, 480)
                ),
                'display_order', COALESCE(csc.display_order, 0),
                'is_active', COALESCE(csc.is_active, true)
              )
              ORDER BY COALESCE(csc.display_order, 0) ASC, csc.code ASC
            )
            FROM public.client_shift_codes csc
            WHERE csc.client_id = sc.id
              AND csc.is_active = true
          )
        END,
        '[]'::jsonb
      ) AS shifts
    FROM scoped_clients sc
  )
  SELECT
    COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', sm.id,
            'machine_id', sm.machine_id,
            'model', sm.model,
            'serial_number', sm.serial_number,
            'status', sm.status,
            'health_status', sm.health_status,
            'client_id', sm.client_id,
            'client_name', sm.client_name,
            'client_shift_type', sm.client_shift_type,
            'client_machine_type', sm.client_machine_type,
            'current_supervisor_id', sm.current_supervisor_id,
            'supervisor_ids', sm.supervisor_ids,
            'client', CASE
              WHEN sm.client_id IS NOT NULL THEN
                jsonb_build_object(
                  'id', sm.client_id,
                  'company_name', sm.client_name,
                  'shift_type', sm.client_shift_type,
                  'machine_type', sm.client_machine_type
                )
              ELSE NULL
            END
          )
          ORDER BY sm.machine_id ASC, sm.id ASC
        )
        FROM scoped_machines sm
      ),
      '[]'::jsonb
    ),
    COALESCE(
      (
        SELECT jsonb_object_agg(
          sc.id::text,
          jsonb_build_object(
            'clientId', sc.id,
            'companyName', sc.company_name,
            'shiftType', sc.shift_type,
            'machineType', sc.machine_type,
            'street', sc.street,
            'city', sc.city,
            'district', sc.district,
            'state', sc.state,
            'pincode', sc.pincode,
            'shifts', COALESCE(csl.shifts, '[]'::jsonb)
          )
          ORDER BY sc.company_name ASC
        )
        FROM scoped_clients sc
        JOIN client_shift_lists csl ON csl.client_id = sc.id
      ),
      '{}'::jsonb
    )
  INTO v_machines, v_client_shifts;

  RETURN jsonb_build_object(
    'success', true,
    'machines', COALESCE(v_machines, '[]'::jsonb),
    'clientShifts', COALESCE(v_client_shifts, '{}'::jsonb)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_shift_entry_fleet_context(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_shift_entry_fleet_context(uuid) TO authenticated, service_role;

-- 3. Single-client shift config RPC with strict role/scope isolation
CREATE OR REPLACE FUNCTION public.get_client_shift_config(
  p_client_id uuid,
  p_actor_id uuid DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
DECLARE
  v_actor_id     uuid;
  v_actor_role   text;
  v_actor_status text;
  v_allowed      boolean := false;
  v_today_ist    date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_client       record;
  v_shifts       jsonb := '[]'::jsonb;
BEGIN
  IF p_client_id IS NULL THEN
    RAISE EXCEPTION 'Invalid client ID' USING ERRCODE = '22023';
  END IF;

  IF auth.uid() IS NOT NULL THEN
    v_actor_id := auth.uid();
  ELSIF auth.role() = 'service_role'
     OR current_setting('request.jwt.claim.role', true) = 'service_role' THEN
    v_actor_id := p_actor_id;
  ELSE
    v_actor_id := NULL;
  END IF;

  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT u.role::text, u.status::text
  INTO v_actor_role, v_actor_status
  FROM public.users u
  WHERE u.id = v_actor_id;

  IF v_actor_role IS NULL
     OR v_actor_status <> 'active'
     OR v_actor_role NOT IN ('super_admin', 'admin', 'manager', 'supervisor', 'operator') THEN
    RAISE EXCEPTION 'Forbidden: your account role does not grant client shift config access.'
      USING ERRCODE = '42501';
  END IF;

  IF v_actor_role IN ('super_admin', 'admin', 'manager') THEN
    v_allowed := true;
  ELSIF v_actor_role = 'supervisor' THEN
    SELECT EXISTS (
      SELECT 1 FROM public.client_supervisors cs
      WHERE cs.client_id = p_client_id AND cs.supervisor_id = v_actor_id
    ) OR EXISTS (
      SELECT 1 FROM public.machines m
      WHERE m.client_id = p_client_id
        AND COALESCE(m.status, 'available') NOT IN ('decommissioned', 'scrapped')
        AND (
          m.current_supervisor_id = v_actor_id
          OR (m.supervisor_ids IS NOT NULL AND v_actor_id = ANY(m.supervisor_ids))
        )
    ) INTO v_allowed;
  ELSIF v_actor_role = 'operator' THEN
    SELECT EXISTS (
      SELECT 1 FROM public.client_operator_assignments coa
      WHERE coa.client_id = p_client_id
        AND coa.operator_id = v_actor_id
        AND coa.is_active = true
    ) OR EXISTS (
      SELECT 1
      FROM public.operator_machine_assignments oma
      JOIN public.machines m ON m.id = oma.machine_id
      WHERE oma.operator_id = v_actor_id
        AND m.client_id = p_client_id
        AND (oma.is_active = true OR oma.valid_to IS NULL OR oma.valid_to >= (v_today_ist - 7))
    ) OR EXISTS (
      SELECT 1 FROM public.machines m
      WHERE m.client_id = p_client_id
        AND COALESCE(m.status, 'available') NOT IN ('decommissioned', 'scrapped')
        AND (
          m.current_operator_id = v_actor_id
          OR (m.operator_ids IS NOT NULL AND v_actor_id = ANY(m.operator_ids))
        )
    ) INTO v_allowed;
  END IF;

  IF NOT COALESCE(v_allowed, false) THEN
    RAISE EXCEPTION 'Forbidden: you do not have access to shift settings for this client.'
      USING ERRCODE = '42501';
  END IF;

  SELECT
    c.id,
    c.company_name,
    CASE WHEN c.shift_type = 'variable' THEN 'variable' ELSE 'fixed' END AS shift_type,
    CASE WHEN c.machine_type = 'variable' THEN 'variable' ELSE 'fixed' END AS machine_type
  INTO v_client
  FROM public.clients c
  WHERE c.id = p_client_id;

  IF v_client.id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Client not found'
    );
  END IF;

  IF v_client.shift_type <> 'variable' THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', csc.id,
          'client_id', csc.client_id,
          'code', csc.code,
          'name', COALESCE(NULLIF(BTRIM(csc.name), ''), 'Shift ' || csc.code),
          'start_time', csc.start_time::text,
          'end_time', csc.end_time::text,
          'crosses_midnight', COALESCE(csc.crosses_midnight, false),
          'scheduled_minutes', csc.scheduled_minutes,
          'normal_minutes', csc.normal_minutes,
          'default_ot_minutes', GREATEST(
            0,
            COALESCE(csc.scheduled_minutes, 480) - COALESCE(csc.normal_minutes, 480)
          ),
          'display_order', COALESCE(csc.display_order, 0),
          'is_active', COALESCE(csc.is_active, true)
        )
        ORDER BY COALESCE(csc.display_order, 0) ASC, csc.code ASC
      ),
      '[]'::jsonb
    )
    INTO v_shifts
    FROM public.client_shift_codes csc
    WHERE csc.client_id = v_client.id
      AND csc.is_active = true;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'clientId', v_client.id,
    'companyName', v_client.company_name,
    'shiftType', v_client.shift_type,
    'machineType', v_client.machine_type,
    'shifts', COALESCE(v_shifts, '[]'::jsonb)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_client_shift_config(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_client_shift_config(uuid, uuid) TO authenticated, service_role;

COMMIT;
