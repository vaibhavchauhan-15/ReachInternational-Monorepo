-- Migration: 261_operations_read_rpc_actor_guard.sql
-- Purpose: enforce actor-claim scoping BEFORE any heavy CTE runs.
--
-- Every operations read RPC that accepts an actor / operator UUID is wrapped by a thin
-- SECURITY DEFINER guard whose FIRST statement verifies the caller, so a spoofed call is
-- rejected before the roster CTE, LATERAL probes or jsonb aggregation are planned or
-- executed. Honest service_role / server calls (no auth.uid()) keep working unchanged.
-- RLS remains the authority for row visibility.

BEGIN;

-- ---------------------------------------------------------------------
-- 1. get_today_shift_log_monitor
-- ---------------------------------------------------------------------
ALTER FUNCTION public.get_today_shift_log_monitor(uuid, date, text, uuid, text, text)
  RENAME TO _get_today_shift_log_monitor_impl;

CREATE FUNCTION public.get_today_shift_log_monitor(
  p_actor_id uuid,
  p_log_date date DEFAULT CURRENT_DATE,
  p_search text DEFAULT NULL::text,
  p_client_id uuid DEFAULT NULL::uuid,
  p_shift_code text DEFAULT NULL::text,
  p_sort text DEFAULT 'default'::text
)
RETURNS TABLE(
  operator_id uuid, operator_name text, operator_phone text, operator_employee_id text,
  machine_id uuid, machine_code text, machine_serial_number text, machine_model text,
  client_id uuid, client_code text, client_name text, client_city text,
  client_shift_type text, site_name text, current_meter numeric, shift_code text,
  shift_name text, shift_start time without time zone, shift_end time without time zone,
  status text, log_id uuid, entered_by uuid, entered_by_name text, entry_source text,
  log_date date, start_meter numeric, end_meter numeric, running_hours numeric,
  remarks text, machine_status text, machine_health_status text
)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  PERFORM public.assert_operations_actor(p_actor_id);

  RETURN QUERY
  SELECT *
  FROM public._get_today_shift_log_monitor_impl(
    p_actor_id, p_log_date, p_search, p_client_id, p_shift_code, p_sort
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_today_shift_log_monitor(uuid, date, text, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_today_shift_log_monitor(uuid, date, text, uuid, text, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public._get_today_shift_log_monitor_impl(uuid, date, text, uuid, text, text) FROM PUBLIC, anon, authenticated;

COMMENT ON FUNCTION public.get_today_shift_log_monitor(uuid, date, text, uuid, text, text) IS
  'Actor-guarded day roster. Implementation: public._get_today_shift_log_monitor_impl.';

COMMENT ON FUNCTION public._get_today_shift_log_monitor_impl(uuid, date, text, uuid, text, text) IS
  'Internal implementation of the day roster. Never grant EXECUTE to client roles.';

-- ---------------------------------------------------------------------
-- 2. get_today_shift_monitor_summary
-- ---------------------------------------------------------------------
ALTER FUNCTION public.get_today_shift_monitor_summary(uuid, date, uuid)
  RENAME TO _get_today_shift_monitor_summary_impl;

CREATE FUNCTION public.get_today_shift_monitor_summary(
  p_actor_id uuid,
  p_log_date date DEFAULT CURRENT_DATE,
  p_client_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  PERFORM public.assert_operations_actor(p_actor_id);

  RETURN public._get_today_shift_monitor_summary_impl(p_actor_id, p_log_date, p_client_id);
END;
$$;

REVOKE ALL ON FUNCTION public.get_today_shift_monitor_summary(uuid, date, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_today_shift_monitor_summary(uuid, date, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public._get_today_shift_monitor_summary_impl(uuid, date, uuid) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. get_operator_entry_context — assisted-entry scope guard
-- ---------------------------------------------------------------------
CREATE FUNCTION public.assert_operations_entry_actor(p_operator_id uuid)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_claims text := COALESCE(NULLIF(current_setting('request.jwt.claims', true), ''), '{}');
  v_role text;
BEGIN
  IF v_uid IS NULL OR (v_claims::jsonb ->> 'role') IS NULL THEN
    RETURN;
  END IF;

  IF p_operator_id IS NULL OR v_uid = p_operator_id THEN
    RETURN;
  END IF;

  v_role := public.current_user_role();
  IF v_role IN ('super_admin', 'admin', 'manager') THEN
    RETURN;
  END IF;

  IF v_role = 'supervisor' AND public.is_operator_under_supervisor(v_uid, p_operator_id) THEN
    RETURN;
  END IF;

  RAISE EXCEPTION 'FORBIDDEN: caller may not read entry context for operator %', p_operator_id
    USING ERRCODE = '42501';
END;
$$;

REVOKE ALL ON FUNCTION public.assert_operations_entry_actor(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assert_operations_entry_actor(uuid) TO authenticated, service_role;

ALTER FUNCTION public.get_operator_entry_context(uuid, date, uuid)
  RENAME TO _get_operator_entry_context_impl;

CREATE FUNCTION public.get_operator_entry_context(
  p_operator_id uuid,
  p_target_date date DEFAULT CURRENT_DATE,
  p_machine_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  PERFORM public.assert_operations_entry_actor(p_operator_id);
  RETURN public._get_operator_entry_context_impl(p_operator_id, p_target_date, p_machine_id);
END;
$$;

REVOKE ALL ON FUNCTION public.get_operator_entry_context(uuid, date, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_operator_entry_context(uuid, date, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public._get_operator_entry_context_impl(uuid, date, uuid) FROM PUBLIC, anon, authenticated;

COMMIT;
