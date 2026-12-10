-- ============================================================================
-- 284_drop_legacy_service_dashboard_rpcs.sql
-- ----------------------------------------------------------------------------
-- Removes the orphaned legacy "service-machine" dashboard RPCs.
--
-- Why:
--   * These functions were never defined in tracked migrations (only referenced
--     by name in 082 for grant hardening) and exist only on Production.
--   * They query columns/roles that no longer exist in the schema:
--     public.machines.machine_code, public.machines.next_service_due_date,
--     public.service_records (table), and the retired 'engineer' role.
--   * Their only application caller, apps/web/lib/queries/dashboard.ts
--     (@deprecated, zero importers), invoked them with (p_user_id, p_role)
--     while they take no arguments, so every call failed and fell back to
--     queries against the same non-existent columns.
--   * Live dashboards use role-specific read models
--     (get_super_admin_dashboard, get_admin_dashboard, get_manager_dashboard,
--     get_hr_dashboard, get_supervisor_dashboard, get_operator_dashboard).
--
-- Safety: idempotent (IF EXISTS); no cron jobs reference these functions;
-- the only inter-function dependency is get_dashboard_payload -> the others,
-- so get_dashboard_payload is dropped first. No data is touched.
-- ============================================================================

DROP FUNCTION IF EXISTS public.get_dashboard_payload();
DROP FUNCTION IF EXISTS public.get_dashboard_kpis();
DROP FUNCTION IF EXISTS public.get_dashboard_charts();
DROP FUNCTION IF EXISTS public.get_dashboard_due_lists();
DROP FUNCTION IF EXISTS public.get_recent_activity_slim();

-- Defensive: drop any argument-bearing overloads that may exist in drifted envs.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        'get_dashboard_payload',
        'get_dashboard_kpis',
        'get_dashboard_charts',
        'get_dashboard_due_lists',
        'get_recent_activity_slim'
      )
  LOOP
    EXECUTE format('DROP FUNCTION IF EXISTS %s', r.sig);
  END LOOP;
END
$$;
