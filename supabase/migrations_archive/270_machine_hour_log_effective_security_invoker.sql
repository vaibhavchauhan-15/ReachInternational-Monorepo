-- Migration 270: enforce caller RLS through public.machine_hour_log_effective
--
-- WHY
--   public.machine_hour_logs RLS is bypassed by the read model public.machine_hour_log_effective.
--   The view was created WITHOUT security_invoker (reloptions NULL), so it executes with the
--   privileges of its owner (postgres) and bypasses base-table RLS for every authenticated caller.
--
--   Measured on dev (before this migration), as authenticated operator
--   09e5a215-d147-48a0-95ab-76437dc83a43:
--     select count(*) from public.machine_hour_logs            -> 17
--     select count(*) from public.machine_hour_log_effective   -> 117   (whole fleet)
--   117 = the full table, i.e. every authenticated user could read every log through the view.
--
--   The earlier concern that flipping security_invoker would blank review_status was WRONG:
--   public.machine_log_reviews already has RLS enabled with
--     * machine_log_reviews_manage (ALL, authenticated, management roles), and
--     * machine_log_reviews_select (SELECT, authenticated, USING (true))
--   (migration 250). The view is not referenced by any app code; it is a legacy read model.
--   Even so, USING (true) lets any authenticated caller read review metadata for logs they cannot
--   see, so this migration also scopes that select policy to logs visible under machine_hour_logs RLS.
--
-- WHAT
--   1. Replace machine_log_reviews_select with a scoped predicate: a review is readable only when
--      the caller can read its parent log under public.machine_hour_logs RLS.
--   2. ALTER VIEW public.machine_hour_log_effective SET (security_invoker = true), so the view
--      applies caller RLS instead of owner rights.
--   3. Least-privilege grants on the view: revoked from anon/PUBLIC, SELECT to authenticated and
--      service_role. The view remains read-only (WITH; is_insertable_into = NO, is_updatable = NO).
--
-- NO INDEX ADDED: the scoped policy probes machine_hour_logs by primary key (id) and the view
-- joins on machine_log_reviews.log_id, already covered by UNIQUE uq_machine_log_reviews_log.
--
-- ROLLBACK: supabase/rollbacks/270_rollback_machine_hour_log_effective_security_invoker.sql
--
-- SAFETY: no policy is widened. The reviews select policy is narrowed; the view moves from
-- definer rights (RLS bypass) to invoker rights (RLS enforced).

BEGIN;

-- 1. Scope review visibility to logs the caller can actually see.
DROP POLICY IF EXISTS "machine_log_reviews_select" ON public.machine_log_reviews;
CREATE POLICY "machine_log_reviews_select"
  ON public.machine_log_reviews
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.machine_hour_logs l
      WHERE l.id = machine_log_reviews.log_id
    )
  );

-- 2. Enforce caller RLS through the read model.
ALTER VIEW public.machine_hour_log_effective SET (security_invoker = true);

-- 3. Least-privilege grants on the view (read-only over the base tables).
REVOKE ALL ON public.machine_hour_log_effective FROM anon, PUBLIC;
GRANT SELECT ON public.machine_hour_log_effective TO authenticated, service_role;

-- Self-check: fail the migration if the exposure can return.
DO $verify$
DECLARE
  v_reloptions text[];
  v_select_qual text;
  v_anon_select boolean;
BEGIN
  SELECT c.reloptions INTO v_reloptions
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'machine_hour_log_effective';

  IF v_reloptions IS NULL OR NOT (v_reloptions @> ARRAY['security_invoker=true']) THEN
    RAISE EXCEPTION 'machine_hour_log_effective must have security_invoker=true (got %)', v_reloptions;
  END IF;

  SELECT p.qual INTO v_select_qual
  FROM pg_policies p
  WHERE p.schemaname = 'public' AND p.tablename = 'machine_log_reviews'
    AND p.policyname = 'machine_log_reviews_select';

  IF v_select_qual IS NULL
     OR position('machine_hour_logs' in v_select_qual) = 0
     OR lower(btrim(v_select_qual)) = 'true' THEN
    RAISE EXCEPTION 'machine_log_reviews_select is not scoped to visible logs (got %)', v_select_qual;
  END IF;

  SELECT has_table_privilege('anon', 'public.machine_hour_log_effective', 'SELECT')
    INTO v_anon_select;
  IF v_anon_select THEN
    RAISE EXCEPTION 'anon must not hold SELECT on machine_hour_log_effective';
  END IF;

  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.machine_log_reviews'::regclass) THEN
    RAISE EXCEPTION 'RLS must stay enabled on machine_log_reviews';
  END IF;
END
$verify$;

COMMIT;
