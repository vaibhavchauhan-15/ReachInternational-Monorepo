-- =============================================================================
-- Migration 267: Audit & Client Detail KPI RPCs, Ambiguous Overload Cleanup,
--                and Role/RLS Alignment for Sales (clients) & Marketing (equipment)
-- =============================================================================

-- 1. Drop legacy 2-argument get_machines_directory_summary overload so PostgREST
--    unambiguously resolves the hardened 3-arg version (whose 3rd param defaults NULL).
DROP FUNCTION IF EXISTS public.get_machines_directory_summary(uuid, uuid);

-- 2. Fast single-pass SQL aggregate RPC for /audit tab counts
--    Matches mutually-exclusive category buckets in apps/web/lib/queries/audit-logs.ts
--    and respects audit_logs_select_hierarchical RLS via SECURITY INVOKER.
CREATE OR REPLACE FUNCTION public.get_audit_tab_counts()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  WITH classified AS (
    SELECT
      CASE
        WHEN lower(COALESCE(action, '')) LIKE 'document.%'
          OR lower(COALESCE(action, '')) IN ('aadhaar.reveal', 'bank_account.reveal')
          OR lower(COALESCE(category, '')) IN ('document', 'documents')
        THEN 'documents'
        WHEN lower(COALESCE(action, '')) IN ('machine.assigned_to_client', 'machine.removed_from_client')
          OR lower(COALESCE(action, '')) LIKE 'rental.%'
          OR lower(COALESCE(action, '')) LIKE 'client.%'
          OR lower(COALESCE(category, '')) IN ('rental', 'client')
        THEN 'rentals'
        WHEN lower(COALESCE(action, '')) LIKE 'machine.%'
          OR lower(COALESCE(category, '')) = 'machine'
        THEN 'machine'
        WHEN lower(COALESCE(action, '')) LIKE 'assignment.%'
          OR lower(COALESCE(action, '')) LIKE 'operator.%'
          OR lower(COALESCE(category, '')) = 'assignment'
        THEN 'assignments'
        WHEN (
          (lower(COALESCE(action, '')) LIKE 'employee.%' OR lower(COALESCE(action, '')) LIKE 'user.%')
          AND lower(COALESCE(action, '')) <> 'user.signup'
        )
          OR lower(COALESCE(category, '')) = 'employee'
        THEN 'employees'
        WHEN lower(COALESCE(action, '')) LIKE 'auth.%'
          OR lower(COALESCE(action, '')) = 'user.signup'
          OR lower(COALESCE(category, '')) = 'auth'
        THEN 'auth'
        ELSE 'others'
      END AS bucket
    FROM public.audit_logs
  )
  SELECT jsonb_build_object(
    'all',         COUNT(*)::bigint,
    'machine',     COUNT(*) FILTER (WHERE bucket = 'machine')::bigint,
    'assignments', COUNT(*) FILTER (WHERE bucket = 'assignments')::bigint,
    'rentals',     COUNT(*) FILTER (WHERE bucket = 'rentals')::bigint,
    'employees',   COUNT(*) FILTER (WHERE bucket = 'employees')::bigint,
    'auth',        COUNT(*) FILTER (WHERE bucket = 'auth')::bigint,
    'documents',   COUNT(*) FILTER (WHERE bucket = 'documents')::bigint,
    'others',      COUNT(*) FILTER (WHERE bucket = 'others')::bigint
  )
  FROM classified;
$$;

REVOKE ALL ON FUNCTION public.get_audit_tab_counts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_audit_tab_counts() TO authenticated, service_role;

-- 3. Fast SQL aggregate RPC for client detail running-hour KPIs (avoids downloading all logs)
CREATE OR REPLACE FUNCTION public.get_client_detail_kpi_stats(p_client_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'log_count',           COUNT(*)::bigint,
    'total_running_hours', COALESCE(ROUND(SUM(COALESCE(running_hours, 0))::numeric, 1), 0)
  )
  FROM public.machine_hour_logs
  WHERE client_id = p_client_id;
$$;

REVOKE ALL ON FUNCTION public.get_client_detail_kpi_stats(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_client_detail_kpi_stats(uuid) TO authenticated, service_role;

-- 4. Align clients_select_policy to allow sales role (matches @reachinternational/permissions)
DROP POLICY IF EXISTS clients_select_policy ON public.clients;
CREATE POLICY clients_select_policy ON public.clients
  FOR SELECT TO authenticated
  USING (
    ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text]))
    OR (
      deleted_at IS NULL
      AND (
        ((SELECT public.current_user_role()) = ANY (ARRAY['manager'::text, 'hr'::text, 'supervisor'::text, 'sales'::text]))
        OR public.check_user_can_access_client(id, auth.uid())
      )
    )
  );

-- 5. Align Marketing & Equipment catalog RLS policies (super_admin, admin, manager, marketing)
DROP POLICY IF EXISTS equipment_models_select ON public.equipment_models;
CREATE POLICY equipment_models_select ON public.equipment_models
  FOR SELECT TO public
  USING (
    (is_published = true)
    OR (
      auth.role() = 'authenticated'::text
      AND ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'marketing'::text]))
    )
  );

DROP POLICY IF EXISTS equipment_models_write ON public.equipment_models;
CREATE POLICY equipment_models_write ON public.equipment_models
  FOR ALL TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'marketing'::text]))
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'marketing'::text]));

DROP POLICY IF EXISTS equipment_categories_select ON public.equipment_categories;
CREATE POLICY equipment_categories_select ON public.equipment_categories
  FOR SELECT TO public
  USING (
    (is_published = true)
    OR (
      auth.role() = 'authenticated'::text
      AND ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'marketing'::text]))
    )
  );

DROP POLICY IF EXISTS equipment_documents_select ON public.equipment_documents;
CREATE POLICY equipment_documents_select ON public.equipment_documents
  FOR SELECT TO public
  USING (
    (is_published = true)
    OR (
      auth.role() = 'authenticated'::text
      AND ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'marketing'::text]))
    )
  );

DROP POLICY IF EXISTS equipment_enquiries_select ON public.equipment_enquiries;
CREATE POLICY equipment_enquiries_select ON public.equipment_enquiries
  FOR SELECT TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'marketing'::text]));

DROP POLICY IF EXISTS equipment_enquiries_update ON public.equipment_enquiries;
CREATE POLICY equipment_enquiries_update ON public.equipment_enquiries
  FOR UPDATE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'marketing'::text]))
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'marketing'::text]));

DROP POLICY IF EXISTS equipment_specifications_write ON public.equipment_specifications;
CREATE POLICY equipment_specifications_write ON public.equipment_specifications
  FOR ALL TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'marketing'::text]))
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'marketing'::text]));

DROP POLICY IF EXISTS equipment_media_write ON public.equipment_media;
CREATE POLICY equipment_media_write ON public.equipment_media
  FOR ALL TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'marketing'::text]))
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'marketing'::text]));

-- 6. Staff-only atomic wrapper around submit_rfq() so authenticated sales/admin mobile users can record manual RFQs
CREATE OR REPLACE FUNCTION public.submit_manual_rfq(p jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.can_manage_rfq() THEN
    RAISE EXCEPTION 'Unauthorized: sales or admin privileges required to create manual RFQs.'
      USING ERRCODE = '42501';
  END IF;
  RETURN public.submit_rfq(p);
END;
$$;

REVOKE ALL ON FUNCTION public.submit_manual_rfq(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_manual_rfq(jsonb) TO authenticated, service_role;
