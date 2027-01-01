-- Migration 280: trigram indexes for shift / shift_code log search
--
-- WHY
--   The canonical log search ORs ILIKE '%term%' over remarks, location, shift,
--   and shift_code. remarks/location already had GIN trigram indexes
--   (idx_mhl_remarks_trgm, idx_mhl_location_trgm), but shift/shift_code did not,
--   so PostgreSQL could not build a BitmapOr and fell back to a full seq scan.
--
-- MEASURED (Dev, 20,000 synthetic rows, EXPLAIN ANALYZE BUFFERS)
--   before: Seq Scan, 19,999 rows removed, 90.4 ms
--   after : BitmapOr over the four trigram indexes, 1.4 ms
--   Both plans are in the task report.
--
-- SAFETY
--   - Indexes only; no table/column/policy change, RLS untouched.
--   - CREATE INDEX IF NOT EXISTS, non-concurrent inside the migration transaction
--     (the table is small on Dev; production rollout is out of scope for this task).

BEGIN;

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS idx_mhl_shift_trgm
  ON public.machine_hour_logs USING gin (shift gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_mhl_shift_code_trgm
  ON public.machine_hour_logs USING gin (shift_code gin_trgm_ops);

DO $verify$
DECLARE
  v_missing text;
BEGIN
  SELECT string_agg(name, ', ') INTO v_missing
  FROM (VALUES ('idx_mhl_shift_trgm'), ('idx_mhl_shift_code_trgm')) AS expected(name)
  WHERE NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public'
      AND tablename = 'machine_hour_logs'
      AND indexname = expected.name
  );

  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'missing trigram indexes: %', v_missing;
  END IF;
END
$verify$;

COMMIT;
