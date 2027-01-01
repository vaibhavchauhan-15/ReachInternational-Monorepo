-- =============================================================================
-- Migration 283: Phase 2 Performance — RLS InitPlans, Policy Consolidation,
--                Duplicate Trigger Cleanup, Reminder Scanner, FK/Dup Indexes,
--                and Operational Ephemera Purge Cron
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Consolidate Duplicate Triggers on Hot Write Tables
-- -----------------------------------------------------------------------------
-- Keep canonical `trg_notify_as1_assisted_log` (`producer_as1_assisted_log()` via `enqueue_notification`)
DROP TRIGGER IF EXISTS trg_after_insert_assisted_shift ON public.machine_hour_logs;

-- Keep canonical `trg_generate_machine_id` on `public.machines`
DROP TRIGGER IF EXISTS trigger_machines_machine_id ON public.machines;

-- -----------------------------------------------------------------------------
-- 2. Optimize `enqueue_shift_end_reminders()` — Single Pass Over `get_pending_shift_slots()`
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enqueue_shift_end_reminders()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_now      timestamptz := now();
  v_rec      record;
  v_enqueued integer := 0;
  v_nid      uuid;
BEGIN
  FOR v_rec IN (
    SELECT
      s.operator_id,
      s.work_date,
      s.machine_id,
      s.machine_code,
      s.shift_code,
      s.shift_end_at,
      CASE
        WHEN s.shift_end_at >= (v_now - interval '25 minutes')
         AND s.shift_end_at <= (v_now - interval '15 minutes') THEN 's1'
        WHEN s.shift_end_at >= (v_now - interval '100 minutes')
         AND s.shift_end_at <= (v_now - interval '90 minutes') THEN 's2'
        ELSE NULL
      END AS stage
    FROM public.get_pending_shift_slots() s
    WHERE s.shift_end_at >= (v_now - interval '100 minutes')
      AND s.shift_end_at <= (v_now - interval '15 minutes')
      AND (
        s.shift_end_at <= (v_now - interval '90 minutes')
        OR s.shift_end_at >= (v_now - interval '25 minutes')
      )
  ) LOOP
    IF v_rec.stage = 's1' THEN
      v_nid := public.enqueue_notification(
        p_user_id := v_rec.operator_id,
        p_category := 'shift_reminder',
        p_priority := 'high',
        p_title := 'Shift Ended — Log Closing Meter',
        p_body := format('Shift %s on %s ended. Log your closing meter.',
          v_rec.shift_code,
          coalesce(v_rec.machine_code, 'your assigned equipment')
        ),
        p_deep_link := format('/operations?date=%s&machine=%s&shift=%s', v_rec.work_date, v_rec.machine_id, v_rec.shift_code),
        p_dedupe_key := format('remind:sp1:s1:%s:%s:%s:%s', v_rec.operator_id, v_rec.machine_id, v_rec.work_date, v_rec.shift_code),
        p_recheck := jsonb_build_object(
          'kind', 'shift_pending',
          'operator_id', v_rec.operator_id,
          'machine_id', v_rec.machine_id,
          'work_date', v_rec.work_date,
          'shift_code', v_rec.shift_code
        ),
        p_source := 'scanner:sp1:s1'
      );
    ELSIF v_rec.stage = 's2' THEN
      v_nid := public.enqueue_notification(
        p_user_id := v_rec.operator_id,
        p_category := 'shift_reminder',
        p_priority := 'high',
        p_title := 'Shift Log Pending',
        p_body := format('Shift %s on %s ended 90 minutes ago. Please submit your closing meter.',
          v_rec.shift_code,
          coalesce(v_rec.machine_code, 'your assigned equipment')
        ),
        p_deep_link := format('/operations?date=%s&machine=%s&shift=%s', v_rec.work_date, v_rec.machine_id, v_rec.shift_code),
        p_dedupe_key := format('remind:sp1:s2:%s:%s:%s:%s', v_rec.operator_id, v_rec.machine_id, v_rec.work_date, v_rec.shift_code),
        p_recheck := jsonb_build_object(
          'kind', 'shift_pending',
          'operator_id', v_rec.operator_id,
          'machine_id', v_rec.machine_id,
          'work_date', v_rec.work_date,
          'shift_code', v_rec.shift_code
        ),
        p_source := 'scanner:sp1:s2'
      );
    ELSE
      v_nid := NULL;
    END IF;

    IF v_nid IS NOT NULL THEN
      v_enqueued := v_enqueued + 1;
    END IF;
  END LOOP;

  RETURN v_enqueued;
END;
$function$;

REVOKE ALL ON FUNCTION public.enqueue_shift_end_reminders() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_shift_end_reminders() TO service_role;

-- -----------------------------------------------------------------------------
-- 3. RLS InitPlan Hoisting, Semijoin Pushdown & Policy Consolidation
-- -----------------------------------------------------------------------------

-- 3.1 audit_logs
DROP POLICY IF EXISTS "audit_logs_select_hierarchical" ON public.audit_logs;
CREATE POLICY "audit_logs_select_hierarchical" ON public.audit_logs
  FOR SELECT TO authenticated
  USING (
    CASE (SELECT public.current_user_role())
      WHEN 'super_admin'::text THEN true
      WHEN 'admin'::text THEN true
      WHEN 'manager'::text THEN ((category IS DISTINCT FROM 'security'::text) OR (severity IS DISTINCT FROM 'critical'::text))
      WHEN 'hr'::text THEN (category = ANY (ARRAY['auth'::text, 'user'::text, 'profile'::text]))
      WHEN 'supervisor'::text THEN (category = ANY (ARRAY['assignment'::text, 'machine'::text, 'operations'::text, 'auth'::text]))
      ELSE false
    END
  );

-- 3.2 account_deletion_requests
DROP POLICY IF EXISTS "account_deletion_requests_insert_auth" ON public.account_deletion_requests;
CREATE POLICY "account_deletion_requests_insert_auth" ON public.account_deletion_requests
  FOR INSERT TO authenticated
  WITH CHECK ((user_id = (SELECT auth.uid())) OR (user_id IS NULL));

DROP POLICY IF EXISTS "account_deletion_requests_select" ON public.account_deletion_requests;
CREATE POLICY "account_deletion_requests_select" ON public.account_deletion_requests
  FOR SELECT TO authenticated
  USING (
    (user_id = (SELECT auth.uid()))
    OR ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'hr'::text]))
  );

DROP POLICY IF EXISTS "account_deletion_requests_update" ON public.account_deletion_requests;
CREATE POLICY "account_deletion_requests_update" ON public.account_deletion_requests
  FOR UPDATE TO authenticated
  USING (
    ((user_id = (SELECT auth.uid())) AND (status = 'pending'::text))
    OR ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'hr'::text]))
  )
  WITH CHECK (
    ((user_id = (SELECT auth.uid())) AND (status = ANY (ARRAY['pending'::text, 'cancelled'::text])))
    OR ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'hr'::text]))
  );

-- 3.3 approval_requests / approval_decisions / approval_events
DROP POLICY IF EXISTS "approval_requests_read" ON public.approval_requests;
CREATE POLICY "approval_requests_read" ON public.approval_requests
  FOR SELECT TO authenticated
  USING (
    ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text]))
    OR (requested_by = (SELECT auth.uid()))
    OR (subject_id = (SELECT auth.uid()))
  );

DROP POLICY IF EXISTS "approval_decisions_read" ON public.approval_decisions;
CREATE POLICY "approval_decisions_read" ON public.approval_decisions
  FOR SELECT TO authenticated
  USING (
    ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text]))
    OR EXISTS (
      SELECT 1
      FROM public.approval_requests r
      WHERE r.id = approval_decisions.request_id
        AND (r.requested_by = (SELECT auth.uid()) OR r.subject_id = (SELECT auth.uid()))
    )
  );

DROP POLICY IF EXISTS "approval_events_read" ON public.approval_events;
CREATE POLICY "approval_events_read" ON public.approval_events
  FOR SELECT TO authenticated
  USING (
    ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text]))
    OR EXISTS (
      SELECT 1
      FROM public.approval_requests r
      WHERE r.id = approval_events.request_id
        AND (r.requested_by = (SELECT auth.uid()) OR r.subject_id = (SELECT auth.uid()))
    )
  );

-- 3.4 business_profile & RFQ tables (`TO authenticated` + InitPlan)
DROP POLICY IF EXISTS "bp_read" ON public.business_profile;
DROP POLICY IF EXISTS "bp_write" ON public.business_profile;
CREATE POLICY "bp_read" ON public.business_profile
  FOR SELECT TO authenticated
  USING ((SELECT public.can_manage_rfq()));
CREATE POLICY "bp_insert" ON public.business_profile
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text]));
CREATE POLICY "bp_update" ON public.business_profile
  FOR UPDATE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text]))
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text]));
CREATE POLICY "bp_delete" ON public.business_profile
  FOR DELETE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text]));

DROP POLICY IF EXISTS "companies_staff" ON public.companies;
CREATE POLICY "companies_staff" ON public.companies
  FOR ALL TO authenticated
  USING ((SELECT public.can_manage_rfq()))
  WITH CHECK ((SELECT public.can_manage_rfq()));

DROP POLICY IF EXISTS "contacts_staff" ON public.contacts;
CREATE POLICY "contacts_staff" ON public.contacts
  FOR ALL TO authenticated
  USING ((SELECT public.can_manage_rfq()))
  WITH CHECK ((SELECT public.can_manage_rfq()));

DROP POLICY IF EXISTS "email_outbox_staff" ON public.email_outbox;
CREATE POLICY "email_outbox_staff" ON public.email_outbox
  FOR ALL TO authenticated
  USING ((SELECT public.can_manage_rfq()))
  WITH CHECK ((SELECT public.can_manage_rfq()));

DROP POLICY IF EXISTS "quotation_items_staff" ON public.quotation_items;
CREATE POLICY "quotation_items_staff" ON public.quotation_items
  FOR ALL TO authenticated
  USING ((SELECT public.can_manage_rfq()))
  WITH CHECK ((SELECT public.can_manage_rfq()));

DROP POLICY IF EXISTS "quotations_staff" ON public.quotations;
CREATE POLICY "quotations_staff" ON public.quotations
  FOR ALL TO authenticated
  USING ((SELECT public.can_manage_rfq()))
  WITH CHECK ((SELECT public.can_manage_rfq()));

DROP POLICY IF EXISTS "quote_request_items_staff" ON public.quote_request_items;
CREATE POLICY "quote_request_items_staff" ON public.quote_request_items
  FOR ALL TO authenticated
  USING ((SELECT public.can_manage_rfq()))
  WITH CHECK ((SELECT public.can_manage_rfq()));

DROP POLICY IF EXISTS "quote_requests_staff" ON public.quote_requests;
CREATE POLICY "quote_requests_staff" ON public.quote_requests
  FOR ALL TO authenticated
  USING ((SELECT public.can_manage_rfq()))
  WITH CHECK ((SELECT public.can_manage_rfq()));

DROP POLICY IF EXISTS "rfq_attachments_staff" ON public.rfq_attachments;
CREATE POLICY "rfq_attachments_staff" ON public.rfq_attachments
  FOR ALL TO authenticated
  USING ((SELECT public.can_manage_rfq()))
  WITH CHECK ((SELECT public.can_manage_rfq()));

DROP POLICY IF EXISTS "events_insert" ON public.rfq_events;
DROP POLICY IF EXISTS "events_read" ON public.rfq_events;
CREATE POLICY "events_insert" ON public.rfq_events
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.can_manage_rfq()));
CREATE POLICY "events_read" ON public.rfq_events
  FOR SELECT TO authenticated
  USING ((SELECT public.can_manage_rfq()));

DROP POLICY IF EXISTS "transitions_read" ON public.rfq_status_transitions;
CREATE POLICY "transitions_read" ON public.rfq_status_transitions
  FOR SELECT TO authenticated
  USING ((SELECT public.can_manage_rfq()));

-- 3.5 Location Hierarchy (`states`, `districts`, `cities`, `towns`, `villages`)
DROP POLICY IF EXISTS "states_read" ON public.states;
DROP POLICY IF EXISTS "states_admin_policy" ON public.states;
CREATE POLICY "states_insert_admin" ON public.states
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text]));
CREATE POLICY "states_update_admin" ON public.states
  FOR UPDATE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text]))
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text]));
CREATE POLICY "states_delete_admin" ON public.states
  FOR DELETE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text]));

DROP POLICY IF EXISTS "districts_admin_policy" ON public.districts;
CREATE POLICY "districts_insert_admin" ON public.districts
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text]));
CREATE POLICY "districts_update_admin" ON public.districts
  FOR UPDATE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text]))
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text]));
CREATE POLICY "districts_delete_admin" ON public.districts
  FOR DELETE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text]));

DROP POLICY IF EXISTS "cities_admin_policy" ON public.cities;
CREATE POLICY "cities_insert_admin" ON public.cities
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text]));
CREATE POLICY "cities_update_admin" ON public.cities
  FOR UPDATE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text]))
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text]));
CREATE POLICY "cities_delete_admin" ON public.cities
  FOR DELETE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text]));

DROP POLICY IF EXISTS "towns_admin_policy" ON public.towns;
CREATE POLICY "towns_insert_admin" ON public.towns
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text]));
CREATE POLICY "towns_update_admin" ON public.towns
  FOR UPDATE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text]))
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text]));
CREATE POLICY "towns_delete_admin" ON public.towns
  FOR DELETE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text]));

DROP POLICY IF EXISTS "villages_admin_policy" ON public.villages;
CREATE POLICY "villages_insert_admin" ON public.villages
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text]));
CREATE POLICY "villages_update_admin" ON public.villages
  FOR UPDATE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text]))
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text]));
CREATE POLICY "villages_delete_admin" ON public.villages
  FOR DELETE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text]));

-- 3.6 Clients, Sites, Shifts, Supervisors & Client Operators
DROP POLICY IF EXISTS "clients_select_policy" ON public.clients;
DROP POLICY IF EXISTS "clients_insert_policy" ON public.clients;
DROP POLICY IF EXISTS "clients_update_policy" ON public.clients;
DROP POLICY IF EXISTS "clients_delete_policy" ON public.clients;

CREATE POLICY "clients_select_policy" ON public.clients
  FOR SELECT TO authenticated
  USING (
    ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text]))
    OR (
      deleted_at IS NULL
      AND (
        ((SELECT public.current_user_role()) = ANY (ARRAY['manager'::text, 'hr'::text, 'supervisor'::text]))
        OR public.check_user_can_access_client(id, (SELECT auth.uid()))
      )
    )
  );
CREATE POLICY "clients_insert_policy" ON public.clients
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]));
CREATE POLICY "clients_update_policy" ON public.clients
  FOR UPDATE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]))
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]));
CREATE POLICY "clients_delete_policy" ON public.clients
  FOR DELETE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]));

DROP POLICY IF EXISTS "client_sites_insert_policy" ON public.client_sites;
CREATE POLICY "client_sites_insert_policy" ON public.client_sites
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]));

DROP POLICY IF EXISTS "client_sites_update_policy" ON public.client_sites;
CREATE POLICY "client_sites_update_policy" ON public.client_sites
  FOR UPDATE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]))
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]));

DROP POLICY IF EXISTS "client_shift_codes_manage" ON public.client_shift_codes;
CREATE POLICY "client_shift_codes_insert" ON public.client_shift_codes
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]));
CREATE POLICY "client_shift_codes_update" ON public.client_shift_codes
  FOR UPDATE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]))
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]));
CREATE POLICY "client_shift_codes_delete" ON public.client_shift_codes
  FOR DELETE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]));

DROP POLICY IF EXISTS "client_supervisors_select_policy" ON public.client_supervisors;
DROP POLICY IF EXISTS "client_supervisors_manage_policy" ON public.client_supervisors;
CREATE POLICY "client_supervisors_select_policy" ON public.client_supervisors
  FOR SELECT TO authenticated
  USING (
    ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'hr'::text]))
    OR (supervisor_id = (SELECT auth.uid()))
  );
CREATE POLICY "client_supervisors_insert_policy" ON public.client_supervisors
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]));
CREATE POLICY "client_supervisors_update_policy" ON public.client_supervisors
  FOR UPDATE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]))
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]));
CREATE POLICY "client_supervisors_delete_policy" ON public.client_supervisors
  FOR DELETE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]));

DROP POLICY IF EXISTS "client_operator_assignments_select_policy" ON public.client_operator_assignments;
DROP POLICY IF EXISTS "client_operator_assignments_manage_policy" ON public.client_operator_assignments;
CREATE POLICY "client_operator_assignments_select_policy" ON public.client_operator_assignments
  FOR SELECT TO authenticated
  USING (
    ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'hr'::text]))
    OR (operator_id = (SELECT auth.uid()))
    OR (
      (SELECT public.current_user_role()) = 'supervisor'::text
      AND public.check_user_can_access_client(client_operator_assignments.client_id, (SELECT auth.uid()))
    )
  );
CREATE POLICY "client_operator_assignments_insert_policy" ON public.client_operator_assignments
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'supervisor'::text]));
CREATE POLICY "client_operator_assignments_update_policy" ON public.client_operator_assignments
  FOR UPDATE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'supervisor'::text]))
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'supervisor'::text]));
CREATE POLICY "client_operator_assignments_delete_policy" ON public.client_operator_assignments
  FOR DELETE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'supervisor'::text]));

-- 3.7 Equipment Catalog & Job Departments (Disjoint `anon` vs `authenticated` SELECT + split write policies)
DROP POLICY IF EXISTS "equipment_categories_select" ON public.equipment_categories;
DROP POLICY IF EXISTS "equipment_categories_select_anon" ON public.equipment_categories;
DROP POLICY IF EXISTS "equipment_categories_select_auth" ON public.equipment_categories;
CREATE POLICY "equipment_categories_select_anon" ON public.equipment_categories
  FOR SELECT TO anon
  USING (is_published = true);
CREATE POLICY "equipment_categories_select_auth" ON public.equipment_categories
  FOR SELECT TO authenticated
  USING (
    (is_published = true)
    OR ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]))
  );

DROP POLICY IF EXISTS "equipment_documents_select" ON public.equipment_documents;
DROP POLICY IF EXISTS "equipment_documents_select_anon" ON public.equipment_documents;
DROP POLICY IF EXISTS "equipment_documents_select_auth" ON public.equipment_documents;
CREATE POLICY "equipment_documents_select_anon" ON public.equipment_documents
  FOR SELECT TO anon
  USING (is_published = true);
CREATE POLICY "equipment_documents_select_auth" ON public.equipment_documents
  FOR SELECT TO authenticated
  USING (
    (is_published = true)
    OR ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]))
  );

DROP POLICY IF EXISTS "equipment_models_select" ON public.equipment_models;
DROP POLICY IF EXISTS "equipment_models_select_anon" ON public.equipment_models;
DROP POLICY IF EXISTS "equipment_models_select_auth" ON public.equipment_models;
DROP POLICY IF EXISTS "equipment_models_write" ON public.equipment_models;
CREATE POLICY "equipment_models_select_anon" ON public.equipment_models
  FOR SELECT TO anon
  USING (is_published = true);
CREATE POLICY "equipment_models_select_auth" ON public.equipment_models
  FOR SELECT TO authenticated
  USING (
    (is_published = true)
    OR ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]))
  );
CREATE POLICY "equipment_models_insert" ON public.equipment_models
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]));
CREATE POLICY "equipment_models_update" ON public.equipment_models
  FOR UPDATE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]))
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]));
CREATE POLICY "equipment_models_delete" ON public.equipment_models
  FOR DELETE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]));

DROP POLICY IF EXISTS "equipment_media_write" ON public.equipment_media;
CREATE POLICY "equipment_media_insert" ON public.equipment_media
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]));
CREATE POLICY "equipment_media_update" ON public.equipment_media
  FOR UPDATE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]))
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]));
CREATE POLICY "equipment_media_delete" ON public.equipment_media
  FOR DELETE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]));

DROP POLICY IF EXISTS "equipment_specifications_write" ON public.equipment_specifications;
CREATE POLICY "equipment_specifications_insert" ON public.equipment_specifications
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]));
CREATE POLICY "equipment_specifications_update" ON public.equipment_specifications
  FOR UPDATE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]))
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]));
CREATE POLICY "equipment_specifications_delete" ON public.equipment_specifications
  FOR DELETE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]));

DROP POLICY IF EXISTS "job_departments_write" ON public.job_departments;
CREATE POLICY "job_departments_insert" ON public.job_departments
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'hr'::text]));
CREATE POLICY "job_departments_update" ON public.job_departments
  FOR UPDATE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'hr'::text]))
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'hr'::text]));
CREATE POLICY "job_departments_delete" ON public.job_departments
  FOR DELETE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'hr'::text]));

-- 3.8 idempotency_keys, notifications, user_notification_preferences, profile_change_requests, user_documents
DROP POLICY IF EXISTS "Users can insert own idempotency keys" ON public.idempotency_keys;
DROP POLICY IF EXISTS "Users can read own idempotency keys" ON public.idempotency_keys;
DROP POLICY IF EXISTS "Users can update own idempotency keys" ON public.idempotency_keys;
CREATE POLICY "Users can insert own idempotency keys" ON public.idempotency_keys
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY "Users can read own idempotency keys" ON public.idempotency_keys
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
CREATE POLICY "Users can update own idempotency keys" ON public.idempotency_keys
  FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "notifications_select_own" ON public.notifications;
DROP POLICY IF EXISTS "notifications_delete_own" ON public.notifications;
DROP POLICY IF EXISTS "notifications_insert_authorized" ON public.notifications;
CREATE POLICY "notifications_select_own" ON public.notifications
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
CREATE POLICY "notifications_delete_own" ON public.notifications
  FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()));
CREATE POLICY "notifications_insert_authorized" ON public.notifications
  FOR INSERT TO authenticated
  WITH CHECK (
    (user_id = (SELECT auth.uid()))
    OR ((SELECT public.current_user_role()) = ANY (ARRAY['supervisor'::text, 'manager'::text, 'admin'::text, 'super_admin'::text]))
  );

DROP POLICY IF EXISTS "own_prefs" ON public.user_notification_preferences;
CREATE POLICY "own_prefs" ON public.user_notification_preferences
  FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "profile_change_requests_insert_self" ON public.profile_change_requests;
DROP POLICY IF EXISTS "profile_change_requests_select" ON public.profile_change_requests;
DROP POLICY IF EXISTS "profile_change_requests_update_authorized" ON public.profile_change_requests;
CREATE POLICY "profile_change_requests_insert_self" ON public.profile_change_requests
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY "profile_change_requests_select" ON public.profile_change_requests
  FOR SELECT TO authenticated
  USING (
    (user_id = (SELECT auth.uid()))
    OR ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'hr'::text]))
  );
CREATE POLICY "profile_change_requests_update_authorized" ON public.profile_change_requests
  FOR UPDATE TO authenticated
  USING (
    ((user_id = (SELECT auth.uid())) AND (status = 'pending'::text))
    OR ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'hr'::text]))
  )
  WITH CHECK (
    ((user_id = (SELECT auth.uid())) AND (status = ANY (ARRAY['pending'::text, 'cancelled'::text])))
    OR ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'hr'::text]))
  );

DROP POLICY IF EXISTS "Admins and HR can read all documents" ON public.user_documents;

DROP POLICY IF EXISTS "user_supervisors_manage" ON public.user_supervisors;
DROP POLICY IF EXISTS "user_supervisors_insert" ON public.user_supervisors;
DROP POLICY IF EXISTS "user_supervisors_update" ON public.user_supervisors;
DROP POLICY IF EXISTS "user_supervisors_delete" ON public.user_supervisors;
CREATE POLICY "user_supervisors_insert" ON public.user_supervisors
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'hr'::text]));
CREATE POLICY "user_supervisors_update" ON public.user_supervisors
  FOR UPDATE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'hr'::text]))
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'hr'::text]));
CREATE POLICY "user_supervisors_delete" ON public.user_supervisors
  FOR DELETE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'hr'::text]));

-- 3.9 Core High-Traffic Operational Tables (`machine_hour_logs`, `machine_log_reviews`, `machines`, `operator_machine_assignments`, `operator_payrolls`, `operator_shift_ranges`, `users`)
DROP POLICY IF EXISTS "view_machine_hour_logs" ON public.machine_hour_logs;
CREATE POLICY "view_machine_hour_logs" ON public.machine_hour_logs
  FOR SELECT TO authenticated
  USING (
    ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'hr'::text]))
    OR (operator_id = (SELECT auth.uid()))
    OR (entered_by = (SELECT auth.uid()))
    OR (machine_id IN (SELECT public.user_accessible_machine_ids()))
    OR (operator_id IN (SELECT public.supervised_operator_ids()))
  );

DROP POLICY IF EXISTS "machine_log_reviews_manage" ON public.machine_log_reviews;
CREATE POLICY "machine_log_reviews_insert" ON public.machine_log_reviews
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'supervisor'::text]));
CREATE POLICY "machine_log_reviews_update" ON public.machine_log_reviews
  FOR UPDATE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'supervisor'::text]))
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'supervisor'::text]));
CREATE POLICY "machine_log_reviews_delete" ON public.machine_log_reviews
  FOR DELETE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'supervisor'::text]));

-- Semijoin pushdown on `machines` using `user_accessible_machine_ids()` (eliminates per-row `client_supervisors` probes)
DROP POLICY IF EXISTS "machines_select_authorized" ON public.machines;
DROP POLICY IF EXISTS "machines_update_authorized" ON public.machines;
CREATE POLICY "machines_select_authorized" ON public.machines
  FOR SELECT TO authenticated
  USING (
    ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]))
    OR (id IN (SELECT public.user_accessible_machine_ids()))
  );
CREATE POLICY "machines_update_authorized" ON public.machines
  FOR UPDATE TO authenticated
  USING (
    ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]))
    OR (id IN (SELECT public.user_accessible_machine_ids()))
  )
  WITH CHECK (
    ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]))
    OR (id IN (SELECT public.user_accessible_machine_ids()))
  );

-- Semijoin pushdown + split write policies on `operator_machine_assignments`
DROP POLICY IF EXISTS "oma_select_policy" ON public.operator_machine_assignments;
DROP POLICY IF EXISTS "oma_manage_policy" ON public.operator_machine_assignments;
CREATE POLICY "oma_select_policy" ON public.operator_machine_assignments
  FOR SELECT TO authenticated
  USING (
    ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'hr'::text]))
    OR (operator_id = (SELECT auth.uid()))
    OR (machine_id IN (SELECT public.user_accessible_machine_ids()))
  );
CREATE POLICY "oma_insert_policy" ON public.operator_machine_assignments
  FOR INSERT TO authenticated
  WITH CHECK (
    ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]))
    OR (
      (SELECT public.current_user_role()) = 'supervisor'::text
      AND (machine_id IN (SELECT public.user_accessible_machine_ids()))
    )
  );
CREATE POLICY "oma_update_policy" ON public.operator_machine_assignments
  FOR UPDATE TO authenticated
  USING (
    ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]))
    OR (
      (SELECT public.current_user_role()) = 'supervisor'::text
      AND (machine_id IN (SELECT public.user_accessible_machine_ids()))
    )
  )
  WITH CHECK (
    ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]))
    OR (
      (SELECT public.current_user_role()) = 'supervisor'::text
      AND (machine_id IN (SELECT public.user_accessible_machine_ids()))
    )
  );
CREATE POLICY "oma_delete_policy" ON public.operator_machine_assignments
  FOR DELETE TO authenticated
  USING (
    ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]))
    OR (
      (SELECT public.current_user_role()) = 'supervisor'::text
      AND (machine_id IN (SELECT public.user_accessible_machine_ids()))
    )
  );

-- `operator_payrolls`
DROP POLICY IF EXISTS "operator_payrolls_self_select" ON public.operator_payrolls;
DROP POLICY IF EXISTS "operator_payrolls_management_all" ON public.operator_payrolls;
CREATE POLICY "operator_payrolls_select" ON public.operator_payrolls
  FOR SELECT TO authenticated
  USING (
    (operator_id = (SELECT auth.uid()))
    OR ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'hr'::text]))
  );
CREATE POLICY "operator_payrolls_insert" ON public.operator_payrolls
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'hr'::text]));
CREATE POLICY "operator_payrolls_update" ON public.operator_payrolls
  FOR UPDATE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'hr'::text]))
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'hr'::text]));
CREATE POLICY "operator_payrolls_delete" ON public.operator_payrolls
  FOR DELETE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'hr'::text]));

-- `operator_shift_ranges`
DROP POLICY IF EXISTS "osr_select_policy" ON public.operator_shift_ranges;
DROP POLICY IF EXISTS "osr_manage_policy" ON public.operator_shift_ranges;
CREATE POLICY "osr_select_policy" ON public.operator_shift_ranges
  FOR SELECT TO authenticated
  USING (
    ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'supervisor'::text]))
    OR (operator_id = (SELECT auth.uid()))
  );
CREATE POLICY "osr_insert_policy" ON public.operator_shift_ranges
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'supervisor'::text]));
CREATE POLICY "osr_update_policy" ON public.operator_shift_ranges
  FOR UPDATE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'supervisor'::text]))
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'supervisor'::text]));
CREATE POLICY "osr_delete_policy" ON public.operator_shift_ranges
  FOR DELETE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'supervisor'::text]));

-- `users` — single unified SELECT policy with semijoin `supervised_operator_ids()` (eliminates 4.28M per-row `user_supervisors` scans!)
DROP POLICY IF EXISTS "users_select_management" ON public.users;
DROP POLICY IF EXISTS "users_select_self" ON public.users;
DROP POLICY IF EXISTS "users_select_supervisor_scoped" ON public.users;
DROP POLICY IF EXISTS "users_select_authorized" ON public.users;
CREATE POLICY "users_select_authorized" ON public.users
  FOR SELECT TO authenticated
  USING (
    (id = (SELECT auth.uid()))
    OR ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'hr'::text]))
    OR (
      (SELECT public.current_user_role()) = 'supervisor'::text
      AND role = 'operator'::text
      AND id IN (SELECT public.supervised_operator_ids())
    )
  );

DROP POLICY IF EXISTS "users_update_self" ON public.users;
DROP POLICY IF EXISTS "users_update_admin" ON public.users;
DROP POLICY IF EXISTS "users_insert_admin" ON public.users;
DROP POLICY IF EXISTS "users_delete_admin" ON public.users;
CREATE POLICY "users_update_admin" ON public.users
  FOR UPDATE TO authenticated
  USING (
    ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text]))
    OR (id = (SELECT auth.uid()))
  )
  WITH CHECK (
    ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text]))
    OR (id = (SELECT auth.uid()))
  );
CREATE POLICY "users_insert_admin" ON public.users
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text]));
CREATE POLICY "users_delete_admin" ON public.users
  FOR DELETE TO authenticated
  USING ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text]));

-- 3.10 Explicit Fail-Closed Policies on Internal RLS-Enabled Tables (`rls_enabled_no_policy` -> 0)
DROP POLICY IF EXISTS "machine_day_rollups_deny_direct" ON public.machine_day_rollups;
CREATE POLICY "machine_day_rollups_deny_direct" ON public.machine_day_rollups
  FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS "push_devices_deny_direct" ON public.push_devices;
CREATE POLICY "push_devices_deny_direct" ON public.push_devices
  FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS "push_tickets_deny_direct" ON public.push_tickets;
CREATE POLICY "push_tickets_deny_direct" ON public.push_tickets
  FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS "rate_limit_hits_deny_direct" ON public.rate_limit_hits;
CREATE POLICY "rate_limit_hits_deny_direct" ON public.rate_limit_hits
  FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS "rfq_counters_deny_direct" ON public.rfq_counters;
CREATE POLICY "rfq_counters_deny_direct" ON public.rfq_counters
  FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

-- -----------------------------------------------------------------------------
-- 4. Drop Duplicate & Prefix-Redundant Non-Unique Indexes
-- -----------------------------------------------------------------------------
-- Exact duplicate slug/version indexes (already backed by UNIQUE constraints)
DROP INDEX IF EXISTS public.idx_equipment_categories_slug;
DROP INDEX IF EXISTS public.idx_equipment_brands_slug;
DROP INDEX IF EXISTS public.idx_equipment_models_slug;
DROP INDEX IF EXISTS public.idx_quotations_request;

-- Strict prefix-redundant B-Tree indexes on `public.machine_hour_logs`
-- (covered identically by `idx_mhl_latest_by_machine`, `idx_mhl_operator_log_date_start`,
--  `idx_mhl_logdate_machine_shift`, and `idx_mhl_client_location_date`)
DROP INDEX IF EXISTS public.idx_mhl_machine_date_created;
DROP INDEX IF EXISTS public.idx_mhl_operator_log_date;
DROP INDEX IF EXISTS public.idx_mhl_log_date;
DROP INDEX IF EXISTS public.idx_mhl_client_location;

-- -----------------------------------------------------------------------------
-- 5. Add Covering B-Tree Indexes for Unindexed Foreign Keys
-- -----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_account_deletion_requests_reviewed_by ON public.account_deletion_requests (reviewed_by);
CREATE INDEX IF NOT EXISTS idx_approval_events_actor_id ON public.approval_events (actor_id);
CREATE INDEX IF NOT EXISTS idx_approval_outbox_request_id ON public.approval_outbox (request_id);
CREATE INDEX IF NOT EXISTS idx_approval_requests_decided_by ON public.approval_requests (decided_by);
CREATE INDEX IF NOT EXISTS idx_approval_requests_parent_id ON public.approval_requests (parent_id);
CREATE INDEX IF NOT EXISTS idx_approval_requests_supersedes_id ON public.approval_requests (supersedes_id);
CREATE INDEX IF NOT EXISTS idx_approval_requests_type_key ON public.approval_requests (type_key);
CREATE INDEX IF NOT EXISTS idx_business_profile_state_code ON public.business_profile (state_code);
CREATE INDEX IF NOT EXISTS idx_client_operator_assignments_assigned_by ON public.client_operator_assignments (assigned_by);
CREATE INDEX IF NOT EXISTS idx_client_sites_state_id ON public.client_sites (state_id);
CREATE INDEX IF NOT EXISTS idx_client_supervisors_assigned_by ON public.client_supervisors (assigned_by);
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'clients'
      AND column_name = 'supervisor_id'
  ) THEN
    CREATE INDEX IF NOT EXISTS idx_clients_supervisor_id ON public.clients (supervisor_id);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_companies_merged_into_id ON public.companies (merged_into_id);
CREATE INDEX IF NOT EXISTS idx_companies_state_code ON public.companies (state_code);
CREATE INDEX IF NOT EXISTS idx_document_change_requests_doc_type_code ON public.document_change_requests (document_type_code);
CREATE INDEX IF NOT EXISTS idx_document_change_requests_reviewed_by ON public.document_change_requests (reviewed_by);
CREATE INDEX IF NOT EXISTS idx_document_change_requests_user_id ON public.document_change_requests (user_id);
CREATE INDEX IF NOT EXISTS idx_email_outbox_request_id ON public.email_outbox (request_id);
CREATE INDEX IF NOT EXISTS idx_equipment_models_created_by ON public.equipment_models (created_by);
CREATE INDEX IF NOT EXISTS idx_equipment_models_updated_by ON public.equipment_models (updated_by);
CREATE INDEX IF NOT EXISTS idx_equipment_specifications_spec_def_id ON public.equipment_specifications (spec_definition_id);
CREATE INDEX IF NOT EXISTS idx_job_applications_assigned_to ON public.job_applications (assigned_to);
CREATE INDEX IF NOT EXISTS idx_job_applications_job_id ON public.job_applications (job_id);
CREATE INDEX IF NOT EXISTS idx_job_postings_created_by ON public.job_postings (created_by);
CREATE INDEX IF NOT EXISTS idx_job_postings_department_id ON public.job_postings (department_id);
CREATE INDEX IF NOT EXISTS idx_job_postings_state_id ON public.job_postings (state_id);
CREATE INDEX IF NOT EXISTS idx_job_postings_updated_by ON public.job_postings (updated_by);
CREATE INDEX IF NOT EXISTS idx_mhl_conflict_resolved_by ON public.machine_hour_logs (conflict_resolved_by);
CREATE INDEX IF NOT EXISTS idx_mhl_entered_by ON public.machine_hour_logs (entered_by);
CREATE INDEX IF NOT EXISTS idx_mhl_replaces_log_id_full ON public.machine_hour_logs (replaces_log_id);
CREATE INDEX IF NOT EXISTS idx_mhl_site_client_fk ON public.machine_hour_logs (site_id, client_id);
CREATE INDEX IF NOT EXISTS idx_machine_log_reviews_reviewed_by ON public.machine_log_reviews (reviewed_by);
CREATE INDEX IF NOT EXISTS idx_machines_created_by ON public.machines (created_by);
CREATE INDEX IF NOT EXISTS idx_machines_engineer_id ON public.machines (engineer_id);
CREATE INDEX IF NOT EXISTS idx_machines_site_client_fk ON public.machines (site_id, client_id);
CREATE INDEX IF NOT EXISTS idx_oma_assigned_by ON public.operator_machine_assignments (assigned_by);
CREATE INDEX IF NOT EXISTS idx_oma_ended_by ON public.operator_machine_assignments (ended_by);
CREATE INDEX IF NOT EXISTS idx_operator_payrolls_approved_by ON public.operator_payrolls (approved_by);
CREATE INDEX IF NOT EXISTS idx_operator_shift_ranges_machine_id ON public.operator_shift_ranges (machine_id);
CREATE INDEX IF NOT EXISTS idx_operator_shift_ranges_operator_id ON public.operator_shift_ranges (operator_id);
CREATE INDEX IF NOT EXISTS idx_profile_change_requests_reviewed_by ON public.profile_change_requests (reviewed_by);
CREATE INDEX IF NOT EXISTS idx_push_devices_user_id ON public.push_devices (user_id);
CREATE INDEX IF NOT EXISTS idx_push_tickets_device_id ON public.push_tickets (device_id);
CREATE INDEX IF NOT EXISTS idx_quotation_items_equipment_id ON public.quotation_items (equipment_id);
CREATE INDEX IF NOT EXISTS idx_quotation_items_request_item_id ON public.quotation_items (request_item_id);
CREATE INDEX IF NOT EXISTS idx_quotations_created_by ON public.quotations (created_by);
CREATE INDEX IF NOT EXISTS idx_quotations_place_of_supply_state ON public.quotations (place_of_supply_state);
CREATE INDEX IF NOT EXISTS idx_quote_request_items_brand_id ON public.quote_request_items (brand_id);
CREATE INDEX IF NOT EXISTS idx_quote_request_items_category_id ON public.quote_request_items (category_id);
CREATE INDEX IF NOT EXISTS idx_quote_request_items_equipment_id ON public.quote_request_items (equipment_id);
CREATE INDEX IF NOT EXISTS idx_quote_requests_assigned_to ON public.quote_requests (assigned_to);
CREATE INDEX IF NOT EXISTS idx_quote_requests_created_by ON public.quote_requests (created_by);
CREATE INDEX IF NOT EXISTS idx_quote_requests_project_state_code ON public.quote_requests (project_state_code);
CREATE INDEX IF NOT EXISTS idx_rfq_attachments_uploaded_by ON public.rfq_attachments (uploaded_by);
CREATE INDEX IF NOT EXISTS idx_rfq_events_actor_id ON public.rfq_events (actor_id);
CREATE INDEX IF NOT EXISTS idx_user_documents_verified_by ON public.user_documents (verified_by);
CREATE INDEX IF NOT EXISTS idx_users_supervisor_id ON public.users (supervisor_id);

-- Drop the old partial `idx_mhl_replaces_log_id` now superseded by `idx_mhl_replaces_log_id_full`
DROP INDEX IF EXISTS public.idx_mhl_replaces_log_id;

-- -----------------------------------------------------------------------------
-- 6. Automated Ephemera Purge Function + Scheduled Cron Job
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.purge_expired_operational_ephemera()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_idemp_deleted   bigint := 0;
  v_outbox_deleted  bigint := 0;
  v_rl_deleted      bigint := 0;
  v_cron_deleted    bigint := 0;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND NOT (auth.uid() IS NULL AND session_user IN ('postgres', 'supabase_admin')) THEN
    RAISE EXCEPTION 'Forbidden' USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.idempotency_keys WHERE expires_at < now();
  GET DIAGNOSTICS v_idemp_deleted = ROW_COUNT;

  DELETE FROM public.approval_outbox
  WHERE processed_at IS NOT NULL
    AND processed_at < (now() - interval '7 days');
  GET DIAGNOSTICS v_outbox_deleted = ROW_COUNT;

  DELETE FROM public.rate_limit_hits
  WHERE at < (now() - interval '2 days');
  GET DIAGNOSTICS v_rl_deleted = ROW_COUNT;

  BEGIN
    DELETE FROM cron.job_run_details
    WHERE end_time IS NOT NULL
      AND end_time < (now() - interval '7 days');
    GET DIAGNOSTICS v_cron_deleted = ROW_COUNT;
  EXCEPTION WHEN OTHERS THEN
    v_cron_deleted := 0;
  END;

  RETURN jsonb_build_object(
    'expired_idempotency_keys_deleted', v_idemp_deleted,
    'processed_approval_outbox_deleted', v_outbox_deleted,
    'stale_rate_limit_hits_deleted', v_rl_deleted,
    'old_cron_run_details_deleted', v_cron_deleted
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.purge_expired_operational_ephemera() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_expired_operational_ephemera() TO service_role;

-- Schedule daily cleanup at 21:15 UTC (02:45 IST) and execute immediate purge
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'cron') THEN
    PERFORM cron.unschedule('daily_operational_ephemera_purge')
    WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'daily_operational_ephemera_purge');

    PERFORM cron.schedule(
      'daily_operational_ephemera_purge',
      '15 21 * * *',
      'SELECT public.purge_expired_operational_ephemera();'
    );
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron scheduling skipped: %', SQLERRM;
END $$;

SELECT public.purge_expired_operational_ephemera();

NOTIFY pgrst, 'reload schema';

COMMIT;
