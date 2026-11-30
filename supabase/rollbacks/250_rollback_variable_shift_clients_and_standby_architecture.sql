-- ==============================================================================
-- Rollback Migration 250: Variable-Shift Clients & Machine Standby Architecture
-- ==============================================================================

-- 1. Drop View & Helper RPCs
DROP VIEW IF EXISTS public.machine_hour_log_effective CASCADE;
DROP FUNCTION IF EXISTS public.review_machine_log(uuid, text, text);
DROP FUNCTION IF EXISTS public.set_client_shift_type(uuid, text);
DROP FUNCTION IF EXISTS public.operator_daily_standard_minutes(uuid);

-- 2. Drop Review Table & Triggers
DROP TRIGGER IF EXISTS trg_auto_flag_machine_hour_log_reviews ON public.machine_hour_logs;
DROP FUNCTION IF EXISTS public.trg_fn_auto_flag_machine_hour_log_reviews();

DROP TRIGGER IF EXISTS trg_mhl_variable_shift_invariants ON public.machine_hour_logs;
DROP FUNCTION IF EXISTS public.trg_fn_mhl_variable_shift_invariants();

DROP TABLE IF EXISTS public.machine_log_reviews CASCADE;

-- 3. Restore Legacy Unique Indexes on machine_hour_logs
DROP INDEX IF EXISTS public.uq_machine_hour_logs_machine_date_shift;
CREATE UNIQUE INDEX uq_machine_hour_logs_machine_date_shift
  ON public.machine_hour_logs (machine_id, log_date, shift_code)
  WHERE shift_code IS NOT NULL;

DROP INDEX IF EXISTS public.uq_machine_hour_logs_operator_date_shift;
CREATE UNIQUE INDEX uq_machine_hour_logs_operator_date_shift
  ON public.machine_hour_logs (operator_id, log_date, shift_code)
  WHERE operator_id IS NOT NULL AND shift_code IS NOT NULL;

DROP INDEX IF EXISTS public.idx_mhl_assignment_log_date_unique;
CREATE UNIQUE INDEX idx_mhl_assignment_log_date_unique
  ON public.machine_hour_logs (assignment_id, log_date)
  WHERE assignment_id IS NOT NULL;

DROP INDEX IF EXISTS public.uq_machine_hour_logs_machine_date_standby;
DROP INDEX IF EXISTS public.idx_mhl_operator_log_date_start;
DROP INDEX IF EXISTS public.idx_mhl_machine_log_date_start;
DROP INDEX IF EXISTS public.idx_mhl_replaces_log_id;

-- 4. Revert Column Additions & Restore Constraint
ALTER TABLE public.machine_hour_logs
  DROP CONSTRAINT IF EXISTS machine_hour_logs_datetime_order;

ALTER TABLE public.machine_hour_logs
  ADD CONSTRAINT machine_hour_logs_datetime_order
  CHECK (end_datetime > start_datetime);

ALTER TABLE public.machine_hour_logs
  DROP COLUMN IF EXISTS is_standby,
  DROP COLUMN IF EXISTS standby_reason,
  DROP COLUMN IF EXISTS standby_minutes,
  DROP COLUMN IF EXISTS ot_basis,
  DROP COLUMN IF EXISTS replaces_log_id;

ALTER TABLE public.clients
  DROP COLUMN IF EXISTS shift_type;

-- 5. Reload PostgREST Schema Cache
NOTIFY pgrst, 'reload schema';
