-- ==============================================================================
-- Rollback Migration 256: Revert is_active_slot & Sync Triggers
-- ==============================================================================

BEGIN;

DROP TRIGGER IF EXISTS trg_sync_mhl_active_slot_on_review ON public.machine_log_reviews;
DROP FUNCTION IF EXISTS public.trg_fn_sync_mhl_active_slot_on_review();

DROP TRIGGER IF EXISTS trg_sync_mhl_active_slot_on_replace ON public.machine_hour_logs;
DROP FUNCTION IF EXISTS public.trg_fn_sync_mhl_active_slot_on_replace();

CREATE OR REPLACE FUNCTION public.enforce_machine_hour_logs_immutable()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF auth.role() = 'service_role' OR current_user = 'postgres' OR current_setting('session_replication_role', true) = 'replica' THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    ELSIF TG_OP = 'UPDATE' THEN
      RETURN NEW;
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Shift logs are strictly immutable and cannot be deleted by any role.'
      USING ERRCODE = '23514';
  ELSIF TG_OP = 'UPDATE' THEN
    IF pg_trigger_depth() >= 1
       AND NEW.maintenance_minutes IS DISTINCT FROM OLD.maintenance_minutes
       AND NEW.id                     IS NOT DISTINCT FROM OLD.id
       AND NEW.machine_id             IS NOT DISTINCT FROM OLD.machine_id
       AND NEW.operator_id            IS NOT DISTINCT FROM OLD.operator_id
       AND NEW.client_id              IS NOT DISTINCT FROM OLD.client_id
       AND NEW.site_id                IS NOT DISTINCT FROM OLD.site_id
       AND NEW.log_date               IS NOT DISTINCT FROM OLD.log_date
       AND NEW.start_time             IS NOT DISTINCT FROM OLD.start_time
       AND NEW.end_time               IS NOT DISTINCT FROM OLD.end_time
       AND NEW.start_meter            IS NOT DISTINCT FROM OLD.start_meter
       AND NEW.end_meter              IS NOT DISTINCT FROM OLD.end_meter
       AND NEW.shift                  IS NOT DISTINCT FROM OLD.shift
       AND NEW.shift_code             IS NOT DISTINCT FROM OLD.shift_code
       AND NEW.idempotency_key        IS NOT DISTINCT FROM OLD.idempotency_key THEN
      RETURN NEW;
    END IF;

    RAISE EXCEPTION 'Shift logs are strictly immutable and cannot be updated once recorded.'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$function$;

ALTER TABLE public.machine_hour_logs
  DROP CONSTRAINT IF EXISTS machine_hour_logs_machine_timeline_overlap_excl;

ALTER TABLE public.machine_hour_logs
  ADD CONSTRAINT machine_hour_logs_machine_timeline_overlap_excl
  EXCLUDE USING gist (machine_id WITH =, tstzrange(start_datetime, end_datetime, '[)'::text) WITH &&);

DROP INDEX IF EXISTS public.idx_mhl_assignment_log_date_unique;
CREATE UNIQUE INDEX idx_mhl_assignment_log_date_unique
  ON public.machine_hour_logs USING btree (assignment_id, log_date)
  WHERE ((assignment_id IS NOT NULL) AND (ot_basis = 'stored'::text) AND (is_standby = false));

DROP INDEX IF EXISTS public.uq_machine_hour_logs_machine_date_shift;
CREATE UNIQUE INDEX uq_machine_hour_logs_machine_date_shift
  ON public.machine_hour_logs USING btree (machine_id, log_date, shift_code)
  WHERE ((shift_code IS NOT NULL) AND (ot_basis = 'stored'::text) AND (is_standby = false));

DROP INDEX IF EXISTS public.uq_machine_hour_logs_operator_date_shift;
CREATE UNIQUE INDEX uq_machine_hour_logs_operator_date_shift
  ON public.machine_hour_logs USING btree (operator_id, log_date, shift_code)
  WHERE ((operator_id IS NOT NULL) AND (shift_code IS NOT NULL) AND (ot_basis = 'stored'::text) AND (is_standby = false));

DROP INDEX IF EXISTS public.uq_machine_hour_logs_machine_date_standby;
CREATE UNIQUE INDEX uq_machine_hour_logs_machine_date_standby
  ON public.machine_hour_logs USING btree (machine_id, log_date)
  WHERE (is_standby = true);

ALTER TABLE public.machine_hour_logs
  DROP COLUMN IF EXISTS is_active_slot;

NOTIFY pgrst, 'reload schema';

COMMIT;
