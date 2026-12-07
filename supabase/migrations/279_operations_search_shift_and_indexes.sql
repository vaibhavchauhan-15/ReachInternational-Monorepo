-- Migration 279: operations search parity — shift fields in the export search projection
--
-- WHY
--   Web log search (lib/data/operations/operations-search.ts) and Native log search
--   (useOperationsData.ts) now share ONE rule set via @reachinternational/utils:
--   remarks, location, shift, shift_code + resolved machine/operator/client ids.
--   The export/print view's computed search_text omitted shift and shift_code, so the
--   same term returned different rows for export vs log search. Include both.
--
-- INDEX RATIONALE (measured on Dev, 20k synthetic rows, see task report)
--   - Existing trigram GIN indexes cover machine_hour_logs.remarks, location,
--     machines.machine_id/model/serial_number, clients.company_name/code,
--     users.full_name. Those are the columns used by the OR clause / entity lookups.
--   - search_text is a view expression over 4 joined tables and cannot be indexed;
--     a broad OR term falls back to a seq scan of machine_hour_logs (measured
--     ~2-4 ms at 20k rows, far below the 150 ms p95 budget). No new index is
--     justified; adding one would not be used by the OR plan.
--
-- SAFETY
--   - Read-only view replacement; security_invoker preserved; anon revoked.
--   - No table, column, policy, or RLS change.

BEGIN;

CREATE OR REPLACE VIEW public.machine_hour_logs_export_view
WITH (security_invoker = true) AS
SELECT
  mhl.id,
  mhl.machine_id,
  mhl.operator_id,
  mhl.supervisor_id,
  mhl.client_id,
  mhl.log_date,
  mhl.start_meter,
  mhl.end_meter,
  mhl.running_hours,
  mhl.start_time,
  mhl.end_time,
  mhl.overtime_hours,
  mhl.normal_working_hours,
  mhl.is_breakdown,
  mhl.is_standby,
  mhl.standby_reason,
  mhl.shift,
  mhl.shift_code,
  mhl.location,
  mhl.remarks,
  mhl.breakdown_start_time,
  mhl.breakdown_end_time,
  mhl.breakdown_duration,
  mhl.breakdown_hours,
  mhl.breakdown_minutes,
  mhl.maintenance_minutes,
  mhl.machine_condition,
  mhl.conflict_flag,
  mhl.conflict_reason,
  mhl.conflict_status,
  mhl.idempotency_key,
  mhl.created_at,
  m.machine_id AS machine_code,
  m.machine_name AS machine_name,
  m.model AS machine_model,
  m.serial_number AS machine_serial_number,
  m.customer_name AS machine_customer_name,
  m.customer_address AS machine_customer_address,
  m.city AS machine_city,
  c.code AS client_code,
  c.company_name AS client_company_name,
  c.city AS client_city,
  c.district AS client_district,
  c.state AS client_state,
  c.street AS client_street,
  u.full_name AS operator_full_name,
  u.phone AS operator_phone,
  u.email AS operator_email,
  sup.full_name AS supervisor_full_name,
  CONCAT_WS(
    ' ',
    mhl.log_date::text,
    mhl.location,
    mhl.remarks,
    mhl.shift,
    mhl.shift_code,
    m.machine_id,
    m.machine_name,
    m.model,
    m.serial_number,
    c.code,
    c.company_name,
    u.full_name
  ) AS search_text
FROM public.machine_hour_logs mhl
LEFT JOIN public.machines m ON m.id = mhl.machine_id
LEFT JOIN public.clients c ON c.id = mhl.client_id
LEFT JOIN public.users u ON u.id = mhl.operator_id
LEFT JOIN public.users sup ON sup.id = mhl.supervisor_id;

REVOKE ALL ON public.machine_hour_logs_export_view FROM anon, PUBLIC;
GRANT SELECT ON public.machine_hour_logs_export_view TO authenticated, service_role;

DO $verify$
DECLARE
  v_reloptions text[];
  v_anon_select boolean;
  v_def text;
BEGIN
  SELECT c.reloptions INTO v_reloptions
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'machine_hour_logs_export_view';

  IF v_reloptions IS NULL OR NOT (v_reloptions @> ARRAY['security_invoker=true']) THEN
    RAISE EXCEPTION 'machine_hour_logs_export_view must have security_invoker=true (got %)', v_reloptions;
  END IF;

  SELECT has_table_privilege('anon', 'public.machine_hour_logs_export_view', 'SELECT')
    INTO v_anon_select;

  IF v_anon_select THEN
    RAISE EXCEPTION 'anon must not hold SELECT on machine_hour_logs_export_view';
  END IF;

  SELECT pg_get_viewdef('public.machine_hour_logs_export_view'::regclass, true) INTO v_def;
  IF v_def NOT LIKE '%shift_code%' THEN
    RAISE EXCEPTION 'search_text must include shift and shift_code';
  END IF;
END
$verify$;

COMMIT;
