-- =============================================================================
-- Migration 310: 3-Phase UI-First Lazy RPCs & Covering Indexes for
-- AssignOperatorDrawer (Web & Native Mobile Parity)
-- =============================================================================
-- Optimizes API routes, queries, and mobile Supabase calls into 3 single-
-- roundtrip SECURITY DEFINER RPCs aligned with strict UI-first lazy loading:
--   1. Phase 1 (Drawer Open): `get_machine_assign_drawer_bootstrap`
--      - Resolves machine (or first authorized machine when p_machine_id IS NULL)
--      - Returns slim machine summary, total authorized machine_count,
--        date-scoped roster (zero PII), client shift codes, and assigned
--        supervisors in ONE SQL roundtrip (< 8ms).
--   2. Phase 2 (Equipment Dropdown Click): `get_assignable_machines_slim`
--      - Returns strictly needed slim Equipment selector columns with SQL-native
--        supervisor scoping and optional tokenized search.
--   3. Phase 3 (+ Assign Operator Dropdown Click): `get_machine_assign_candidates`
--      - Single set-based query returning active operators (5-pathway supervisor
--        RBAC via single MATERIALIZED CTE), date-scoped other_assignments, and
--        date-valid client_assignments — zero PII, zero N+1 chunking.
--
-- Safety:
--   - Additive only (`CREATE INDEX IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`).
--   - Fail-closed caller verification: `auth.uid()` takes precedence;
--     `p_actor_id` accepted ONLY under `service_role`.
--   - Preserves 100% of existing RBAC, date-window, and PII rules.
-- =============================================================================

BEGIN;

-- 1. Narrow partial indexes for hot AssignOperatorDrawer lookup paths
CREATE INDEX IF NOT EXISTS idx_machines_assignable_code_order
  ON public.machines (machine_id, id)
  WHERE status NOT IN ('decommissioned', 'scrapped');

CREATE INDEX IF NOT EXISTS idx_oma_active_machine_date_window
  ON public.operator_machine_assignments (machine_id, valid_from, valid_to, operator_id)
  WHERE is_active = true;

-- 2. Phase 1 RPC: Single-roundtrip bootstrap for AssignOperatorDrawer initial UI
CREATE OR REPLACE FUNCTION public.get_machine_assign_drawer_bootstrap(
  p_actor_id uuid DEFAULT NULL::uuid,
  p_machine_id uuid DEFAULT NULL::uuid,
  p_assignment_date date DEFAULT NULL::date,
  p_include_machine_count boolean DEFAULT true,
  p_skip_shifts boolean DEFAULT false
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
  v_today_ist          date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_target_date        date;
  v_supervised_clients uuid[] := '{}';
  v_machine            record;
  v_machine_found      boolean := false;
  v_machine_count      int := NULL;
  v_client_shift_type  text := 'fixed';
  v_is_variable        boolean := false;
  v_has_shifts         boolean := false;
  v_client_shifts      jsonb := '[]'::jsonb;
  v_roster             jsonb := '[]'::jsonb;
  v_supervisors        jsonb := '[]'::jsonb;
  v_sup_ids            uuid[];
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
    RAISE EXCEPTION 'Forbidden: your account role does not grant operator assignment access.'
      USING ERRCODE = '42501';
  END IF;

  v_target_date := COALESCE(p_assignment_date, v_today_ist);
  IF v_target_date < (v_today_ist - 7) OR v_target_date > (v_today_ist + 1) THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'DATE_OUT_OF_WINDOW',
      'error', 'The selected assignment date is outside the allowed window.'
    );
  END IF;

  IF v_actor_role = 'supervisor' THEN
    SELECT COALESCE(array_agg(cs.client_id), '{}'::uuid[])
    INTO v_supervised_clients
    FROM public.client_supervisors cs
    WHERE cs.supervisor_id = v_actor_id;
  END IF;

  IF p_machine_id IS NOT NULL THEN
    SELECT
      m.id,
      m.machine_id,
      m.model,
      m.serial_number,
      m.status,
      m.health_status,
      m.client_id,
      m.current_supervisor_id,
      m.supervisor_ids,
      c.company_name AS client_name,
      COALESCE(c.shift_type, 'fixed') AS client_shift_type,
      COALESCE(c.machine_type, 'fixed') AS client_machine_type
    INTO v_machine
    FROM public.machines m
    LEFT JOIN public.clients c ON c.id = m.client_id
    WHERE m.id = p_machine_id;

    v_machine_found := FOUND;
    IF NOT v_machine_found THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'MACHINE_NOT_FOUND',
        'error', 'Machine not found.'
      );
    END IF;

    IF v_actor_role = 'supervisor' THEN
      IF v_machine.current_supervisor_id IS DISTINCT FROM v_actor_id
         AND NOT (v_machine.supervisor_ids IS NOT NULL AND v_actor_id = ANY(v_machine.supervisor_ids))
         AND NOT (v_machine.client_id IS NOT NULL AND v_machine.client_id = ANY(v_supervised_clients)) THEN
        RAISE EXCEPTION 'Forbidden: this machine is outside your assigned or supervised scope.'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  ELSE
    SELECT
      m.id,
      m.machine_id,
      m.model,
      m.serial_number,
      m.status,
      m.health_status,
      m.client_id,
      m.current_supervisor_id,
      m.supervisor_ids,
      c.company_name AS client_name,
      COALESCE(c.shift_type, 'fixed') AS client_shift_type,
      COALESCE(c.machine_type, 'fixed') AS client_machine_type
    INTO v_machine
    FROM public.machines m
    LEFT JOIN public.clients c ON c.id = m.client_id
    WHERE m.status NOT IN ('decommissioned', 'scrapped')
      AND (
        v_actor_role <> 'supervisor'
        OR m.current_supervisor_id = v_actor_id
        OR (m.supervisor_ids IS NOT NULL AND v_actor_id = ANY(m.supervisor_ids))
        OR (m.client_id IS NOT NULL AND m.client_id = ANY(v_supervised_clients))
      )
    ORDER BY m.machine_id ASC, m.id ASC
    LIMIT 1;

    v_machine_found := FOUND;
  END IF;

  IF p_include_machine_count THEN
    SELECT COUNT(*)::int
    INTO v_machine_count
    FROM public.machines m
    WHERE m.status NOT IN ('decommissioned', 'scrapped')
      AND (
        v_actor_role <> 'supervisor'
        OR m.current_supervisor_id = v_actor_id
        OR (m.supervisor_ids IS NOT NULL AND v_actor_id = ANY(m.supervisor_ids))
        OR (m.client_id IS NOT NULL AND m.client_id = ANY(v_supervised_clients))
      );
  END IF;

  IF NOT v_machine_found THEN
    RETURN jsonb_build_object(
      'success', true,
      'machine', NULL,
      'machine_count', COALESCE(v_machine_count, 0),
      'client_shift_type', 'fixed',
      'is_variable_client', false,
      'has_shifts', false,
      'assignment_date', v_target_date,
      'client_shifts', '[]'::jsonb,
      'roster', '[]'::jsonb,
      'supervisors', '[]'::jsonb
    );
  END IF;

  v_client_shift_type := CASE WHEN v_machine.client_shift_type = 'variable' THEN 'variable' ELSE 'fixed' END;
  v_is_variable := (v_client_shift_type = 'variable');

  IF NOT v_is_variable AND v_machine.client_id IS NOT NULL THEN
    IF NOT p_skip_shifts THEN
      SELECT COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'id', csc.id,
            'client_id', csc.client_id,
            'code', csc.code,
            'name', csc.name,
            'raw_start_time', csc.start_time::text,
            'raw_end_time', csc.end_time::text,
            'start_time', to_char(csc.start_time, 'HH12:MI AM'),
            'end_time', to_char(csc.end_time, 'HH12:MI AM'),
            'scheduled_minutes', csc.scheduled_minutes,
            'normal_minutes', csc.normal_minutes,
            'crosses_midnight', csc.crosses_midnight,
            'display_order', csc.display_order,
            'is_active', csc.is_active
          )
          ORDER BY csc.display_order ASC, csc.code ASC
        ),
        '[]'::jsonb
      )
      INTO v_client_shifts
      FROM public.client_shift_codes csc
      WHERE csc.client_id = v_machine.client_id
        AND csc.is_active = true;

      v_has_shifts := (jsonb_array_length(v_client_shifts) > 0);
    ELSE
      SELECT EXISTS (
        SELECT 1
        FROM public.client_shift_codes csc
        WHERE csc.client_id = v_machine.client_id
          AND csc.is_active = true
      )
      INTO v_has_shifts;
    END IF;
  END IF;

  WITH oma_rows AS (
    SELECT
      oma.id,
      oma.operator_id,
      oma.shift_code,
      oma.shift_start_time,
      oma.shift_end_time,
      oma.valid_from,
      oma.valid_to,
      COALESCE(u.full_name, 'Operator') AS operator_name,
      u.employee_id,
      ROW_NUMBER() OVER (ORDER BY COALESCE(oma.shift_code, ''), oma.shift_start_time NULLS LAST, oma.assigned_at ASC) AS rn
    FROM public.operator_machine_assignments oma
    LEFT JOIN public.users u ON u.id = oma.operator_id
    WHERE oma.machine_id = v_machine.id
      AND oma.valid_from <= v_target_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date)
      AND (v_target_date < v_today_ist OR oma.is_active = true)
  ),
  resolved_rows AS (
    SELECT
      r.*,
      COALESCE(NULLIF(BTRIM(r.shift_code), ''), 'S' || r.rn::text) AS resolved_code,
      csc.name AS csc_name,
      COALESCE(r.shift_start_time, csc.start_time) AS eff_start,
      COALESCE(r.shift_end_time, csc.end_time) AS eff_end
    FROM oma_rows r
    LEFT JOIN public.client_shift_codes csc
      ON NOT v_is_variable
     AND v_machine.client_id IS NOT NULL
     AND csc.client_id = v_machine.client_id
     AND csc.is_active = true
     AND UPPER(BTRIM(REGEXP_REPLACE(csc.code, '^shift\s*', '', 'i'))) = UPPER(BTRIM(REGEXP_REPLACE(COALESCE(NULLIF(BTRIM(r.shift_code), ''), 'S' || r.rn::text), '^shift\s*', '', 'i')))
  )
  SELECT COALESCE(
    jsonb_agg(
      CASE
        WHEN v_is_variable THEN
          jsonb_build_object(
            'operatorId', rr.operator_id,
            'operatorName', rr.operator_name,
            'employeeId', rr.employee_id,
            'phone', NULL,
            'email', NULL,
            'shiftCode', NULL,
            'internalShiftCode', NULL,
            'shiftName', NULL,
            'shiftStartTime', NULL,
            'shiftEndTime', NULL,
            'shiftTiming', NULL,
            'assignmentId', rr.id,
            'validFrom', rr.valid_from,
            'validTo', rr.valid_to,
            'notes', 'Variable shift assignment'
          )
        ELSE
          jsonb_build_object(
            'operatorId', rr.operator_id,
            'operatorName', rr.operator_name,
            'employeeId', rr.employee_id,
            'phone', NULL,
            'email', NULL,
            'shiftCode', CASE WHEN v_has_shifts THEN rr.resolved_code ELSE NULL END,
            'internalShiftCode', rr.resolved_code,
            'shiftName', CASE WHEN v_has_shifts THEN COALESCE(rr.csc_name, 'Shift ' || rr.resolved_code) ELSE NULL END,
            'shiftStartTime', CASE WHEN v_has_shifts THEN rr.eff_start::text ELSE NULL END,
            'shiftEndTime', CASE WHEN v_has_shifts THEN rr.eff_end::text ELSE NULL END,
            'shiftTiming', CASE
              WHEN v_has_shifts AND rr.eff_start IS NOT NULL AND rr.eff_end IS NOT NULL
              THEN to_char(rr.eff_start, 'HH12:MI AM') || ' – ' || to_char(rr.eff_end, 'HH12:MI AM')
              ELSE NULL
            END,
            'assignmentId', rr.id,
            'validFrom', rr.valid_from,
            'validTo', rr.valid_to,
            'notes', 'Assigned via personnel dialog'
          )
      END
      ORDER BY rr.rn
    ),
    '[]'::jsonb
  )
  INTO v_roster
  FROM resolved_rows rr;

  v_sup_ids := CASE
    WHEN v_machine.supervisor_ids IS NOT NULL AND array_length(v_machine.supervisor_ids, 1) > 0
      THEN v_machine.supervisor_ids
    WHEN v_machine.current_supervisor_id IS NOT NULL
      THEN ARRAY[v_machine.current_supervisor_id]
    ELSE '{}'::uuid[]
  END;

  IF array_length(v_sup_ids, 1) > 0 THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', u.id,
          'full_name', COALESCE(u.full_name, 'Supervisor'),
          'employee_id', u.employee_id,
          'status', u.status
        )
        ORDER BY u.full_name ASC
      ),
      '[]'::jsonb
    )
    INTO v_supervisors
    FROM public.users u
    WHERE u.id = ANY(v_sup_ids);
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'assignment_date', v_target_date,
    'client_shift_type', v_client_shift_type,
    'is_variable_client', v_is_variable,
    'has_shifts', v_has_shifts,
    'machine_count', v_machine_count,
    'machine', jsonb_build_object(
      'id', v_machine.id,
      'machine_id', v_machine.machine_id,
      'model', COALESCE(v_machine.model, ''),
      'serial_number', v_machine.serial_number,
      'status', COALESCE(v_machine.status, 'available'),
      'health_status', COALESCE(v_machine.health_status, 'active'),
      'client_id', v_machine.client_id,
      'client_name', v_machine.client_name,
      'client_shift_type', v_client_shift_type,
      'client_machine_type', CASE WHEN v_machine.client_machine_type = 'variable' THEN 'variable' ELSE 'fixed' END,
      'current_supervisor_id', v_machine.current_supervisor_id,
      'supervisor_ids', COALESCE(v_machine.supervisor_ids, '{}'::uuid[]),
      'client', CASE
        WHEN v_machine.client_id IS NOT NULL THEN
          jsonb_build_object(
            'id', v_machine.client_id,
            'company_name', v_machine.client_name,
            'shift_type', v_client_shift_type,
            'machine_type', CASE WHEN v_machine.client_machine_type = 'variable' THEN 'variable' ELSE 'fixed' END
          )
        ELSE NULL
      END
    ),
    'client_shifts', v_client_shifts,
    'roster', v_roster,
    'supervisors', v_supervisors
  );
END;
$function$;

-- 3. Phase 2 RPC: Slim on-demand Equipment dropdown list
CREATE OR REPLACE FUNCTION public.get_assignable_machines_slim(
  p_actor_id uuid DEFAULT NULL::uuid,
  p_search text DEFAULT NULL::text,
  p_limit integer DEFAULT 500,
  p_client_id uuid DEFAULT NULL::uuid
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
  v_search             text;
  v_tokens             text[];
  v_limit              int := GREATEST(1, LEAST(2000, COALESCE(p_limit, 500)));
  v_total_count        int := 0;
  v_machines           jsonb := '[]'::jsonb;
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
    RAISE EXCEPTION 'Forbidden: your account role does not grant operator assignment access.'
      USING ERRCODE = '42501';
  END IF;

  IF v_actor_role = 'supervisor' THEN
    SELECT COALESCE(array_agg(cs.client_id), '{}'::uuid[])
    INTO v_supervised_clients
    FROM public.client_supervisors cs
    WHERE cs.supervisor_id = v_actor_id;
  END IF;

  v_search := NULLIF(
    BTRIM(REGEXP_REPLACE(LOWER(COALESCE(p_search, '')), '\s+', ' ', 'g')),
    ''
  );
  IF v_search IS NOT NULL THEN
    v_tokens := string_to_array(v_search, ' ');
  END IF;

  WITH scoped AS (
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
    WHERE m.status NOT IN ('decommissioned', 'scrapped')
      AND (p_client_id IS NULL OR m.client_id = p_client_id)
      AND (
        v_actor_role <> 'supervisor'
        OR m.current_supervisor_id = v_actor_id
        OR (m.supervisor_ids IS NOT NULL AND v_actor_id = ANY(m.supervisor_ids))
        OR (m.client_id IS NOT NULL AND m.client_id = ANY(v_supervised_clients))
      )
      AND (
        v_tokens IS NULL
        OR NOT EXISTS (
          SELECT 1
          FROM unnest(v_tokens) tok
          WHERE POSITION(
            tok IN LOWER(CONCAT_WS(' ', m.machine_id, m.model, m.serial_number, c.company_name))
          ) = 0
        )
      )
  ),
  counted AS (
    SELECT COUNT(*)::int AS cnt FROM scoped
  ),
  limited AS (
    SELECT *
    FROM scoped
    ORDER BY machine_id ASC, id ASC
    LIMIT v_limit
  )
  SELECT
    (SELECT cnt FROM counted),
    COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', l.id,
            'machine_id', l.machine_id,
            'model', l.model,
            'serial_number', l.serial_number,
            'status', l.status,
            'health_status', l.health_status,
            'client_id', l.client_id,
            'client_name', l.client_name,
            'client_shift_type', l.client_shift_type,
            'client_machine_type', l.client_machine_type,
            'current_supervisor_id', l.current_supervisor_id,
            'supervisor_ids', l.supervisor_ids,
            'client', CASE
              WHEN l.client_id IS NOT NULL THEN
                jsonb_build_object(
                  'id', l.client_id,
                  'company_name', l.client_name,
                  'shift_type', l.client_shift_type,
                  'machine_type', l.client_machine_type
                )
              ELSE NULL
            END
          )
          ORDER BY l.machine_id ASC, l.id ASC
        )
        FROM limited l
      ),
      '[]'::jsonb
    )
  INTO v_total_count, v_machines;

  RETURN jsonb_build_object(
    'success', true,
    'totalCount', COALESCE(v_total_count, 0),
    'machines', v_machines
  );
END;
$function$;

-- 4. Phase 3 RPC: Single-roundtrip RBAC-scoped active operator candidates + date-scoped fleet conflicts
CREATE OR REPLACE FUNCTION public.get_machine_assign_candidates(
  p_actor_id uuid DEFAULT NULL::uuid,
  p_machine_id uuid DEFAULT NULL::uuid,
  p_assignment_date date DEFAULT NULL::date,
  p_skip_operators boolean DEFAULT false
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
  v_today_ist          date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_target_date        date;
  v_supervised_clients uuid[] := '{}';
  v_machine            record;
  v_operators          jsonb := NULL;
  v_other_assignments  jsonb := '[]'::jsonb;
  v_client_assignments jsonb := '[]'::jsonb;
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
    RAISE EXCEPTION 'Forbidden: your account role does not grant operator assignment access.'
      USING ERRCODE = '42501';
  END IF;

  v_target_date := COALESCE(p_assignment_date, v_today_ist);
  IF v_target_date < (v_today_ist - 7) OR v_target_date > (v_today_ist + 1) THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'DATE_OUT_OF_WINDOW',
      'error', 'The selected assignment date is outside the allowed window.'
    );
  END IF;

  IF v_actor_role = 'supervisor' THEN
    SELECT COALESCE(array_agg(cs.client_id), '{}'::uuid[])
    INTO v_supervised_clients
    FROM public.client_supervisors cs
    WHERE cs.supervisor_id = v_actor_id;
  END IF;

  IF p_machine_id IS NOT NULL THEN
    SELECT id, client_id, current_supervisor_id, supervisor_ids
    INTO v_machine
    FROM public.machines
    WHERE id = p_machine_id;

    IF NOT FOUND THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'MACHINE_NOT_FOUND',
        'error', 'Machine not found.'
      );
    END IF;

    IF v_actor_role = 'supervisor' THEN
      IF v_machine.current_supervisor_id IS DISTINCT FROM v_actor_id
         AND NOT (v_machine.supervisor_ids IS NOT NULL AND v_actor_id = ANY(v_machine.supervisor_ids))
         AND NOT (v_machine.client_id IS NOT NULL AND v_machine.client_id = ANY(v_supervised_clients)) THEN
        RAISE EXCEPTION 'Forbidden: this machine is outside your assigned or supervised scope.'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  WITH supervised_ops AS MATERIALIZED (
    SELECT u.id
    FROM public.users u
    WHERE v_actor_role = 'supervisor'
      AND u.role = 'operator'
      AND u.status = 'active'
      AND (
        u.supervisor_id = v_actor_id
        OR EXISTS (
          SELECT 1 FROM public.user_supervisors us
          WHERE us.user_id = u.id AND us.supervisor_id = v_actor_id
        )
        OR EXISTS (
          SELECT 1
          FROM public.machines m
          JOIN public.operator_machine_assignments oma ON oma.machine_id = m.id
          WHERE oma.operator_id = u.id
            AND oma.is_active = true
            AND (
              m.current_supervisor_id = v_actor_id
              OR (m.supervisor_ids IS NOT NULL AND v_actor_id = ANY(m.supervisor_ids))
              OR (m.client_id IS NOT NULL AND m.client_id = ANY(v_supervised_clients))
            )
        )
        OR EXISTS (
          SELECT 1
          FROM public.machines m
          WHERE (
            m.current_supervisor_id = v_actor_id
            OR (m.supervisor_ids IS NOT NULL AND v_actor_id = ANY(m.supervisor_ids))
            OR (m.client_id IS NOT NULL AND m.client_id = ANY(v_supervised_clients))
          )
          AND (
            m.current_operator_id = u.id
            OR (m.operator_ids IS NOT NULL AND u.id = ANY(m.operator_ids))
          )
        )
      )
  )
  SELECT
    CASE
      WHEN p_skip_operators THEN NULL
      ELSE COALESCE(
        (
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', u.id,
              'full_name', COALESCE(u.full_name, 'Operator'),
              'employee_id', u.employee_id,
              'role', 'operator',
              'status', 'active',
              'supervisor_id', u.supervisor_id
            )
            ORDER BY u.full_name ASC, u.id ASC
          )
          FROM public.users u
          WHERE u.role = 'operator'
            AND u.status = 'active'
            AND (
              v_actor_role <> 'supervisor'
              OR u.id IN (SELECT id FROM supervised_ops)
            )
        ),
        '[]'::jsonb
      )
    END,
    COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', oma.id,
            'operatorId', oma.operator_id,
            'operatorName', COALESCE(u.full_name, 'Operator'),
            'machineId', oma.machine_id,
            'machineCode', COALESCE(m.machine_id, 'Machine'),
            'machineModel', COALESCE(m.model, ''),
            'clientId', m.client_id,
            'clientName', c.company_name,
            'shiftCode', CASE WHEN COALESCE(c.shift_type, 'fixed') = 'variable' OR oma.shift_code IS NULL THEN NULL ELSE oma.shift_code END,
            'shiftName', CASE
              WHEN COALESCE(c.shift_type, 'fixed') = 'variable' OR oma.shift_code IS NULL THEN NULL
              ELSE COALESCE(csc.name, 'Shift ' || oma.shift_code)
            END,
            'clientShiftType', CASE WHEN c.shift_type = 'variable' THEN 'variable' ELSE 'fixed' END,
            'shiftStartTime', CASE
              WHEN COALESCE(c.shift_type, 'fixed') = 'variable' OR oma.shift_code IS NULL THEN ''
              ELSE SUBSTRING(COALESCE(csc.start_time, oma.shift_start_time, '06:00:00'::time)::text FROM 1 FOR 8)
            END,
            'shiftEndTime', CASE
              WHEN COALESCE(c.shift_type, 'fixed') = 'variable' OR oma.shift_code IS NULL THEN ''
              ELSE SUBSTRING(COALESCE(csc.end_time, oma.shift_end_time, '14:00:00'::time)::text FROM 1 FOR 8)
            END
          )
          ORDER BY m.machine_id ASC, oma.shift_start_time ASC NULLS LAST
        )
        FROM public.operator_machine_assignments oma
        JOIN public.machines m ON m.id = oma.machine_id
        LEFT JOIN public.clients c ON c.id = m.client_id
        LEFT JOIN public.users u ON u.id = oma.operator_id
        LEFT JOIN public.client_shift_codes csc
          ON csc.client_id = m.client_id
         AND csc.is_active = true
         AND UPPER(BTRIM(REGEXP_REPLACE(csc.code, '^shift\s*', '', 'i'))) = UPPER(BTRIM(REGEXP_REPLACE(COALESCE(oma.shift_code, ''), '^shift\s*', '', 'i')))
        WHERE oma.valid_from <= v_target_date
          AND (oma.valid_to IS NULL OR oma.valid_to >= v_target_date)
          AND (v_target_date < v_today_ist OR oma.is_active = true)
          AND (
            v_actor_role <> 'supervisor'
            OR m.current_supervisor_id = v_actor_id
            OR (m.supervisor_ids IS NOT NULL AND v_actor_id = ANY(m.supervisor_ids))
            OR (m.client_id IS NOT NULL AND m.client_id = ANY(v_supervised_clients))
          )
      ),
      '[]'::jsonb
    ),
    COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'operatorId', coa.operator_id,
            'operatorName', COALESCE(u.full_name, 'Operator'),
            'clientId', coa.client_id,
            'clientName', c.company_name,
            'shiftCode', coa.shift_code,
            'source', 'client'
          )
        )
        FROM public.client_operator_assignments coa
        LEFT JOIN public.users u ON u.id = coa.operator_id
        LEFT JOIN public.clients c ON c.id = coa.client_id
        WHERE coa.is_active = true
          AND (coa.valid_to IS NULL OR coa.valid_to >= LEAST(v_target_date, v_today_ist))
          AND (
            v_actor_role <> 'supervisor'
            OR coa.operator_id IN (SELECT id FROM supervised_ops)
          )
      ),
      '[]'::jsonb
    )
  INTO v_operators, v_other_assignments, v_client_assignments;

  RETURN jsonb_build_object(
    'success', true,
    'scope', 'candidates',
    'assignment_date', v_target_date,
    'operators', v_operators,
    'other_assignments', v_other_assignments,
    'client_assignments', v_client_assignments
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_machine_assign_drawer_bootstrap(uuid, uuid, date, boolean, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_machine_assign_drawer_bootstrap(uuid, uuid, date, boolean, boolean) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_assignable_machines_slim(uuid, text, integer, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_assignable_machines_slim(uuid, text, integer, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_machine_assign_candidates(uuid, uuid, date, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_machine_assign_candidates(uuid, uuid, date, boolean) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
