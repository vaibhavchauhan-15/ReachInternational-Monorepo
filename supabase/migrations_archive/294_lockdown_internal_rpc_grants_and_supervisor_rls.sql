-- =============================================================================
-- Migration 294: Lockdown Internal RPC Grants & Supervisor Insert RLS Scope
-- =============================================================================
-- 1. Re-revoke PUBLIC, anon, and authenticated EXECUTE on the 23 internal /
--    service-role SECURITY DEFINER functions accidentally granted EXECUTE to
--    `authenticated` by the earlier ELSE branch in Migration 282.
-- 2. Tighten public.machine_hour_logs INSERT RLS policy `insert_machine_hour_logs`
--    for supervisors from OR to AND so supervisors can only insert logs when
--    BOTH operator_id IS supervised AND machine_id IS accessible.
-- =============================================================================

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS fn_sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        '_get_operator_entry_context_impl',
        '_get_today_shift_log_monitor_impl',
        '_get_today_shift_monitor_summary_impl',
        '_machine_day_rollups_apply',
        '_machine_day_rollups_delta',
        'approval_apply_account_deletion',
        'approval_apply_document_replace',
        'approval_apply_document_verify',
        'approval_apply_handler',
        'approval_apply_profile_change',
        'approval_apply_registration',
        'approval_expire_due',
        'begin_push_send',
        'cleanup_push_notifications_retention',
        'close_expired_job_postings',
        'dashboard_global_metrics_live',
        'enqueue_notification',
        'get_pending_shift_slots',
        'get_today_shift_log_monitor_export',
        'notification_still_relevant',
        'relieve_operator_other_clients_atomic',
        'submit_job_application_atomic',
        'submit_rfq'
      )
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', r.fn_sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.fn_sig);
  END LOOP;
END $$;

DROP POLICY IF EXISTS "insert_machine_hour_logs" ON public.machine_hour_logs;
CREATE POLICY "insert_machine_hour_logs" ON public.machine_hour_logs
  FOR INSERT TO authenticated
  WITH CHECK (
    (
      (operator_id = (SELECT auth.uid()))
      AND (log_date >= (((now() AT TIME ZONE 'Asia/Kolkata')::date) - 7))
      AND (log_date <= ((now() AT TIME ZONE 'Asia/Kolkata')::date))
      AND (machine_id IN (SELECT public.user_accessible_machine_ids()))
    )
    OR ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]))
    OR (
      ((SELECT public.current_user_role()) = 'supervisor'::text)
      AND (operator_id IN (SELECT public.supervised_operator_ids()))
      AND (machine_id IN (SELECT public.user_accessible_machine_ids()))
    )
  );
