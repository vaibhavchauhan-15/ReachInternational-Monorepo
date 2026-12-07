-- Rollback 275: Remove admin_edit_shift_hour_log RPC

BEGIN;

DROP FUNCTION IF EXISTS public.admin_edit_shift_hour_log(
  uuid, uuid, date, date, timestamptz, timestamptz, numeric, numeric,
  text, text, numeric, numeric, text, text, boolean, text, text, text, numeric,
  text, text, text, uuid
);

COMMIT;
