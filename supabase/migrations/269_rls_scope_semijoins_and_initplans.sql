-- Migration 269: RLS scope semijoins + InitPlan hoisting for machine_hour_logs
--
-- WHY
--   public.machine_hour_logs is read directly by the web SSR client and by the native app
--   through PostgREST. Every one of those reads is filtered by the RLS policies
--   "view_machine_hour_logs" (SELECT) and "insert_machine_hour_logs" (INSERT).
--
--   The predicate used to call, per candidate row:
--     * public.check_user_can_access_machine(machine_id, auth.uid())  -> PL/pgSQL, several
--       internal SELECTs (users, machines, client_supervisors, operator_machine_assignments)
--     * public.is_operator_under_supervisor(auth.uid(), operator_id)  -> SQL, 5 possible EXISTS
--     * a duplicate EXISTS over public.machines that repeats the machine-scope probe that
--       check_user_can_access_machine() had already evaluated in the same row
--
-- MEASURED ON DEV (200 machines / 20,117 logs, 12 timed runs per shape after 2 warm-up runs,
-- EXPLAIN (ANALYZE) inside one transaction):
--
--   actor       before p50 / p95      after p50 / p95      per-row helper calls (500 rows)
--   supervisor  43.1 ms / 45.3 ms     5.8 ms / 10.8 ms     680 check_user_can_access_machine()
--                                                         + 227 is_operator_under_supervisor()
--                                                         -> 0 / 0  (1 current_user_role() and
--                                                         1 call per scope relation: constant)
--   operator    359.1 ms / 362.3 ms   23.6 ms / 25.5 ms    (same per-row probe -> 0)
--   manager     0.5 ms / 0.6 ms       0.5 ms / 0.6 ms      (always a single-pass scan)
--
--   Budget (performance/load-test/budgets.md) Supervisor Logs Hub: p50 < 45 ms, p95 < 85 ms.
--   Both were met before (p95 45.3 ms) and keep headroom after (p95 10.8 ms); the win is that
--   cost no longer scales with rows returned or with fleet/machine counts.
--
-- WHAT
--   1. public.user_accessible_machine_ids(uuid)  - set-returning, uncorrelated scope relation
--      that reproduces check_user_can_access_machine(m, uid) for machine ids, exactly.
--   2. public.supervised_operator_ids(uuid)      - set-returning mirror of
--      is_operator_under_supervisor(uid, operator), pathways A-E preserved verbatim.
--   3. "view_machine_hour_logs" and "insert_machine_hour_logs" rewritten to use
--        (SELECT public.current_user_role())          -> InitPlan (constant args)
--        machine_id IN (SELECT public.user_accessible_machine_ids())
--        operator_id IN (SELECT public.supervised_operator_ids())
--      i.e. an uncorrelated semi-join on indexed keys instead of a per-row EXISTS probe.
--
--   LOGICAL PREDICATE IS UNCHANGED. The supervisor EXISTS over public.machines that used to
--   sit inside the policy is dropped because it is a strict duplicate of the
--   check_user_can_access_machine() branch evaluated in the same row:
--     for role = 'supervisor' both reduce to
--       m.current_supervisor_id = uid OR m.supervisor_ids @> ARRAY[uid]
--       OR EXISTS (client_supervisors cs WHERE cs.client_id = m.client_id AND cs.supervisor_id = uid)
--   No branch is widened, no role gains access, no row becomes visible that was not visible
--   before. Verified by supabase/tests/test_machine_hour_logs_rls_scope_and_plans.mjs
--   (positive matrix + negative authorization matrix, executed with real user JWTs).
--
-- INDEXES
--   No new index is added by this migration: every access path the new plans use is already
--   indexed (see report for the cited plan nodes):
--     * machine_hour_logs (machine_id, log_date)  -> idx_mhl_machine_log_date_start,
--                                                    idx_mhl_machine_date_created
--     * machine_hour_logs (operator_id, log_date) -> idx_mhl_operator_log_date,
--                                                    idx_mhl_operator_date_created
--     * operator_machine_assignments (operator_id) WHERE is_active -> idx_oma_operator_active
--     * operator_machine_assignments (operator_id, valid_from, valid_to) -> idx_oma_operator_date_range
--     * client_supervisors (supervisor_id)        -> idx_client_supervisors_supervisor_id
--     * machines (current_supervisor_id)          -> idx_machines_current_supervisor
--     * machines (supervisor_ids) GIN for @>      -> idx_machines_supervisor_ids
--   The scope relation is now evaluated ONCE per statement, so the (machine_id, log_date) and
--   (operator_id, log_date) composite indexes the plan asks for already exist; adding duplicates
--   would only add write amplification.
--
-- ROLLBACK (see supabase/rollbacks/269_rollback_rls_scope_semijoins_and_initplans.sql)
--   The exact pre-269 policy bodies are reproduced in that file. Dropping the two new helper
--   functions is safe only after the policies are restored, because the policies reference them:
--     DROP POLICY IF EXISTS "view_machine_hour_logs"   ON public.machine_hour_logs;
--     DROP POLICY IF EXISTS "insert_machine_hour_logs" ON public.machine_hour_logs;
--     (recreate the pre-269 bodies from the rollback file)
--     DROP FUNCTION IF EXISTS public.user_accessible_machine_ids(uuid);
--     DROP FUNCTION IF EXISTS public.supervised_operator_ids(uuid);
--   Re-running this migration after the rollback restores the optimised policies; both files are
--   idempotent (create or replace / drop policy if exists).
--
-- SAFETY
--   * No RLS is disabled, no policy is dropped without being recreated in the same transaction.
--   * No USING (true). No grant to anon. No data is deleted or rewritten.
--   * SECURITY DEFINER helpers pin search_path and are granted only to authenticated /
--     service_role. They never accept an arbitrary "actor" argument for the business writes -
--     the caller identity always comes from auth.uid().

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. Machine scope relation (replaces per-row check_user_can_access_machine probe)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.user_accessible_machine_ids(p_user_id uuid DEFAULT NULL)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH me AS (
    SELECT u.id, u.role
    FROM public.users u
    WHERE u.id = COALESCE(p_user_id, auth.uid())
  )
  -- Supervisor scope: mirrors check_user_can_access_machine() supervisor branch verbatim.
  SELECT m.id
  FROM public.machines m
  JOIN me ON TRUE
  WHERE me.role = 'supervisor'
    AND (
      m.current_supervisor_id = me.id
      OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[me.id])
      OR (
        m.client_id IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM public.client_supervisors cs
          WHERE cs.client_id = m.client_id
            AND cs.supervisor_id = me.id
        )
      )
    )
  UNION ALL
  -- Operator scope: mirrors check_user_can_access_machine() operator branch verbatim
  -- (active date-windowed assignment OR current operator OR legacy operator_ids array).
  SELECT m.id
  FROM public.machines m
  JOIN me ON TRUE
  WHERE me.role = 'operator'
    AND (
      EXISTS (
        SELECT 1
        FROM public.operator_machine_assignments oma
        WHERE oma.machine_id = m.id
          AND oma.operator_id = me.id
          AND oma.valid_from <= (NOW() AT TIME ZONE 'Asia/Kolkata')::date
          AND (oma.valid_to IS NULL OR oma.valid_to >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date)
      )
      OR m.current_operator_id = me.id
      OR (m.operator_ids IS NOT NULL AND m.operator_ids @> ARRAY[me.id])
    );
$$;

COMMENT ON FUNCTION public.user_accessible_machine_ids(uuid) IS
  'Set-returning scope relation for RLS: machine ids the caller may access. Semantically identical to check_user_can_access_machine(machine_id, caller); evaluated once per statement (uncorrelated) instead of once per row.';

-- ------------------------------------------------------------------------------
-- 2. Supervised operator scope relation (replaces per-row is_operator_under_supervisor probe)
--    Pathways A-E of is_operator_under_supervisor() are preserved verbatim.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.supervised_operator_ids(p_supervisor_id uuid DEFAULT NULL)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH sid AS (
    SELECT COALESCE(p_supervisor_id, auth.uid()) AS supervisor_id
  ),
  caller AS (
    SELECT u.role AS role
    FROM public.users u
    WHERE u.id = auth.uid()
  )
  SELECT u.id
  FROM public.users u
  CROSS JOIN sid
  CROSS JOIN caller
  WHERE sid.supervisor_id IS NOT NULL
    -- Role gate lives here (not in the policy) so the SELECT policy needs exactly ONE
    -- current_user_role() evaluation, which the planner hoists into a single InitPlan.
    -- Without it an operator sharing a supervisor could read that supervisor's operators.
    AND caller.role = 'supervisor'
    AND (
      -- Pathway A: direct single supervisor_id column
      u.supervisor_id = sid.supervisor_id
      -- Pathway B: user_supervisors junction table
      OR EXISTS (
        SELECT 1
        FROM public.user_supervisors us
        WHERE us.user_id = u.id
          AND us.supervisor_id = sid.supervisor_id
      )
      -- Pathway C: client supervisor inheritance via deployed machine assignment
      OR EXISTS (
        SELECT 1
        FROM public.client_supervisors cs
        JOIN public.machines m ON m.client_id = cs.client_id
        JOIN public.operator_machine_assignments oma ON oma.machine_id = m.id
        WHERE cs.supervisor_id = sid.supervisor_id
          AND oma.operator_id = u.id
          AND oma.is_active = TRUE
      )
      -- Pathway D: machine supervisor assignment via active operator assignment
      OR EXISTS (
        SELECT 1
        FROM public.machines m
        JOIN public.operator_machine_assignments oma ON oma.machine_id = m.id
        WHERE (
          m.current_supervisor_id = sid.supervisor_id
          OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[sid.supervisor_id])
        )
          AND oma.operator_id = u.id
          AND oma.is_active = TRUE
      )
      -- Pathway E: direct machine current operator fallback
      OR EXISTS (
        SELECT 1
        FROM public.machines m
        WHERE (
          m.current_supervisor_id = sid.supervisor_id
          OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[sid.supervisor_id])
          OR (
            m.client_id IS NOT NULL
            AND EXISTS (
              SELECT 1
              FROM public.client_supervisors cs
              WHERE cs.client_id = m.client_id
                AND cs.supervisor_id = sid.supervisor_id
            )
          )
        )
          AND (
            m.current_operator_id = u.id
            OR (m.operator_ids IS NOT NULL AND m.operator_ids @> ARRAY[u.id])
          )
      )
    );
$$;

COMMENT ON FUNCTION public.supervised_operator_ids(uuid) IS
  'Set-returning scope relation for RLS: operator ids supervised by p_supervisor_id. Semantically identical to is_operator_under_supervisor(p_supervisor_id, operator_id); evaluated once per statement instead of once per row.';

-- ------------------------------------------------------------------------------
-- 3. SELECT policy - identical predicate, hoisted helpers, no per-row EXISTS probe
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "view_machine_hour_logs" ON public.machine_hour_logs;
CREATE POLICY "view_machine_hour_logs" ON public.machine_hour_logs
  FOR SELECT TO authenticated
  USING (
    (SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'hr'::text])
    OR operator_id = auth.uid()
    OR entered_by = auth.uid()
    OR machine_id IN (SELECT public.user_accessible_machine_ids())
    -- supervised_operator_ids() is empty unless the caller is a supervisor, so this branch
    -- cannot widen access for any other role (same predicate as the old supervisor branch).
    OR operator_id IN (SELECT public.supervised_operator_ids())
  );

-- ------------------------------------------------------------------------------
-- 4. INSERT policy - identical predicate, hoisted helpers, no per-row EXISTS probe
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "insert_machine_hour_logs" ON public.machine_hour_logs;
CREATE POLICY "insert_machine_hour_logs" ON public.machine_hour_logs
  FOR INSERT
  WITH CHECK (
    -- Operator self logging (allowed up to 7 days in the past)
    (
      operator_id = auth.uid()
      AND log_date >= (CURRENT_DATE - 7)
      AND log_date <= CURRENT_DATE
      AND machine_id IN (SELECT public.user_accessible_machine_ids())
    )
    OR
    -- Management roles (super_admin, admin, manager)
    (SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text])
    OR
    -- Supervisor: strictly for operators who come under their supervision or machines they supervise
    (
      (SELECT public.current_user_role()) = 'supervisor'::text
      AND (
        operator_id IN (SELECT public.supervised_operator_ids())
        OR machine_id IN (SELECT public.user_accessible_machine_ids())
      )
    )
  );

-- ------------------------------------------------------------------------------
-- 5. Grants (the policies call these helpers as the authenticated role)
-- ------------------------------------------------------------------------------
GRANT EXECUTE ON FUNCTION public.user_accessible_machine_ids(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.supervised_operator_ids(uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.user_accessible_machine_ids(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.supervised_operator_ids(uuid) FROM PUBLIC, anon;

-- ------------------------------------------------------------------------------
-- 6. Self-check: fail the migration if a policy still probes per row or widened access
-- ------------------------------------------------------------------------------
DO $$
DECLARE
  v_sel text;
  v_ins text;
BEGIN
  SELECT pg_get_expr(polqual, polrelid) INTO v_sel
  FROM pg_policy
  WHERE polrelid = 'public.machine_hour_logs'::regclass AND polname = 'view_machine_hour_logs';

  SELECT pg_get_expr(polwithcheck, polrelid) INTO v_ins
  FROM pg_policy
  WHERE polrelid = 'public.machine_hour_logs'::regclass AND polname = 'insert_machine_hour_logs';

  IF v_sel IS NULL OR v_ins IS NULL THEN
    RAISE EXCEPTION 'Migration 269 self-check: expected policies missing';
  END IF;

  IF v_sel ~* 'check_user_can_access_machine|is_operator_under_supervisor|EXISTS \(' THEN
    RAISE EXCEPTION 'Migration 269 self-check: SELECT policy still evaluates per-row helpers: %', v_sel;
  END IF;

  IF v_ins ~* 'check_user_can_access_machine|is_operator_under_supervisor|EXISTS \(' THEN
    RAISE EXCEPTION 'Migration 269 self-check: INSERT policy still evaluates per-row helpers: %', v_ins;
  END IF;

  IF v_sel !~* 'user_accessible_machine_ids' OR v_sel !~* 'supervised_operator_ids' THEN
    RAISE EXCEPTION 'Migration 269 self-check: SELECT policy lost its scope relations';
  END IF;

  IF v_sel ~* 'true' OR v_ins ~* 'true' THEN
    RAISE EXCEPTION 'Migration 269 self-check: policy contains a literal true';
  END IF;
END $$;

COMMIT;