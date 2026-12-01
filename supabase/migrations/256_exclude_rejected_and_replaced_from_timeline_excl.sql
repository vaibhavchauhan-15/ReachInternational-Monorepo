-- Migration 256: Track active timeline slots via `is_active_slot` on `machine_hour_logs`
-- so rejected or replaced shift logs do not block valid re-submissions across
-- `machine_hour_logs_machine_timeline_overlap_excl` and unique slot indexes.
--
-- Target: Development Database (vlmxciuogczumumrwyot)

-- 1. Add `is_active_slot` column (default true)
ALTER TABLE public.machine_hour_logs
  ADD COLUMN IF NOT EXISTS is_active_slot boolean NOT NULL DEFAULT true;

-- 2. Backfill existing rejected and superseded (replaced) rows to false
UPDATE public.machine_hour_logs mhl
SET is_active_slot = false
WHERE is_active_slot = true
  AND (
    EXISTS (
      SELECT 1 FROM public.machine_log_reviews r
      WHERE r.log_id = mhl.id AND r.status = 'rejected'
    )
    OR EXISTS (
      SELECT 1 FROM public.machine_hour_logs rep
      WHERE rep.replaces_log_id = mhl.id
    )
  );

-- 3. Update immutability trigger to permit internal system triggers updating ONLY `is_active_slot`
CREATE OR REPLACE FUNCTION public.enforce_machine_hour_logs_immutable()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  -- Allow service_role, postgres, or replica mode during automated test cleanups / administrative maintenance / migrations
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
    -- Allow internal triggers (maintenance recompute & active_slot lifecycle) without exposing mutable columns
    IF pg_trigger_depth() >= 1
       AND (
         NEW.maintenance_minutes IS DISTINCT FROM OLD.maintenance_minutes
         OR NEW.is_active_slot IS DISTINCT FROM OLD.is_active_slot
       )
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

-- 4. Maintain `is_active_slot` on review status change & replacement log insert
CREATE OR REPLACE FUNCTION public.trg_fn_sync_mhl_active_slot_on_review()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_should_be_active boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_should_be_active := NOT EXISTS (
      SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = OLD.log_id
    );
    UPDATE public.machine_hour_logs
    SET is_active_slot = v_should_be_active
    WHERE id = OLD.log_id AND is_active_slot IS DISTINCT FROM v_should_be_active;
    RETURN OLD;
  END IF;

  v_should_be_active := (
    NEW.status <> 'rejected'
    AND NOT EXISTS (
      SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = NEW.log_id
    )
  );

  UPDATE public.machine_hour_logs
  SET is_active_slot = v_should_be_active
  WHERE id = NEW.log_id AND is_active_slot IS DISTINCT FROM v_should_be_active;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_sync_mhl_active_slot_on_review ON public.machine_log_reviews;
CREATE TRIGGER trg_sync_mhl_active_slot_on_review
AFTER INSERT OR UPDATE OR DELETE ON public.machine_log_reviews
FOR EACH ROW
EXECUTE FUNCTION public.trg_fn_sync_mhl_active_slot_on_review();

CREATE OR REPLACE FUNCTION public.trg_fn_sync_mhl_active_slot_on_replace()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.replaces_log_id IS NOT NULL THEN
    UPDATE public.machine_hour_logs
    SET is_active_slot = false
    WHERE id = NEW.replaces_log_id AND is_active_slot = true;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_sync_mhl_active_slot_on_replace ON public.machine_hour_logs;
CREATE TRIGGER trg_sync_mhl_active_slot_on_replace
AFTER INSERT ON public.machine_hour_logs
FOR EACH ROW
WHEN (NEW.replaces_log_id IS NOT NULL)
EXECUTE FUNCTION public.trg_fn_sync_mhl_active_slot_on_replace();

-- 5. Recreate machine_hour_logs exclusion constraint and partial unique indexes scoped to active slots
ALTER TABLE public.machine_hour_logs
  DROP CONSTRAINT IF EXISTS machine_hour_logs_machine_timeline_overlap_excl;

ALTER TABLE public.machine_hour_logs
  ADD CONSTRAINT machine_hour_logs_machine_timeline_overlap_excl
  EXCLUDE USING gist (machine_id WITH =, tstzrange(start_datetime, end_datetime, '[)'::text) WITH &&)
  WHERE (is_active_slot = true AND is_standby = false);

DROP INDEX IF EXISTS public.idx_mhl_assignment_log_date_unique;
CREATE UNIQUE INDEX idx_mhl_assignment_log_date_unique
  ON public.machine_hour_logs USING btree (assignment_id, log_date)
  WHERE ((assignment_id IS NOT NULL) AND (ot_basis = 'stored'::text) AND (is_standby = false) AND (is_active_slot = true));

DROP INDEX IF EXISTS public.uq_machine_hour_logs_machine_date_shift;
CREATE UNIQUE INDEX uq_machine_hour_logs_machine_date_shift
  ON public.machine_hour_logs USING btree (machine_id, log_date, shift_code)
  WHERE ((shift_code IS NOT NULL) AND (ot_basis = 'stored'::text) AND (is_standby = false) AND (is_active_slot = true));

DROP INDEX IF EXISTS public.uq_machine_hour_logs_operator_date_shift;
CREATE UNIQUE INDEX uq_machine_hour_logs_operator_date_shift
  ON public.machine_hour_logs USING btree (operator_id, log_date, shift_code)
  WHERE ((operator_id IS NOT NULL) AND (shift_code IS NOT NULL) AND (ot_basis = 'stored'::text) AND (is_standby = false) AND (is_active_slot = true));

DROP INDEX IF EXISTS public.uq_machine_hour_logs_machine_date_standby;
CREATE UNIQUE INDEX uq_machine_hour_logs_machine_date_standby
  ON public.machine_hour_logs USING btree (machine_id, log_date)
  WHERE ((is_standby = true) AND (is_active_slot = true));

NOTIFY pgrst, 'reload schema';
