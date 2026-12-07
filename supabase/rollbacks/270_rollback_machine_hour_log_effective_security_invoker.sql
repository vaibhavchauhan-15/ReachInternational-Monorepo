-- Rollback for migration 270
-- Restores the pre-270 definer-rights view and the original reviews select policy.

BEGIN;

DROP POLICY IF EXISTS "machine_log_reviews_select" ON public.machine_log_reviews;
CREATE POLICY "machine_log_reviews_select"
  ON public.machine_log_reviews
  FOR SELECT
  TO authenticated
  USING (true);

ALTER VIEW public.machine_hour_log_effective RESET (security_invoker);

-- Restore the read grant the view had for anon (it remains non-writable).
GRANT SELECT ON public.machine_hour_log_effective TO anon;

COMMIT;
