-- Migration 277: Allow service_role / postgres / replica DELETE cleanup on approval_events
--
-- Mirrors public.enforce_machine_hour_logs_immutable() so automated test suites
-- and administrative Dev DB cleanups can remove ephemeral test users (whose
-- registration/document triggers file approval_requests -> approval_events rows)
-- inside try/finally blocks, while keeping approval_events strictly immutable:
--   * UPDATE remains forbidden for ALL roles (including service_role / postgres).
--   * DELETE remains forbidden (42501) for anon and authenticated callers.
--   * DELETE is permitted only for service_role, postgres, or replica mode.

CREATE OR REPLACE FUNCTION public.trg_block_approval_events_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF TG_OP = 'DELETE'
     AND (
       auth.role() = 'service_role'
       OR current_user = 'postgres'
       OR current_setting('session_replication_role', true) = 'replica'
     ) THEN
    RETURN OLD;
  END IF;

  RAISE EXCEPTION 'approval_events is an immutable append-only ledger. UPDATE and DELETE operations are strictly forbidden.'
    USING ERRCODE = '42501';
END;
$function$;
