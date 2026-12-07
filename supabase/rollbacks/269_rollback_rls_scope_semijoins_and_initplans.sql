-- Rollback for Migration 269: RLS scope semijoins + InitPlan hoisting for machine_hour_logs
--
-- Restores the EXACT pre-269 policy bodies (deparsed from pg_policy at rollback-authoring time)
-- and drops the two set-returning scope helpers added by 269.
--
-- Order matters: policies are restored first, then the helpers are dropped, because the
-- post-269 policies reference the helpers.
--
-- This rollback is atomic. It is safe to run only while 269 is the highest applied migration
-- that touched public.machine_hour_logs policies.

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. Restore "view_machine_hour_logs" (SELECT) to its pre-269 body
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "view_machine_hour_logs" ON public.machine_hour_logs;
CREATE POLICY "view_machine_hour_logs" ON public.machine_hour_logs
  FOR SELECT TO authenticated
  USING (
    ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text, 'hr'::text]))
    OR operator_id = auth.uid()
    OR entered_by = auth.uid()
    OR public.check_user_can_access_machine(machine_hour_logs.machine_id, auth.uid())
    OR (
      (SELECT public.current_user_role()) = 'supervisor'::text
      AND (
        public.is_operator_under_supervisor(auth.uid(), operator_id)
        OR EXISTS (
          SELECT 1
          FROM public.machines m
          WHERE m.id = machine_hour_logs.machine_id
            AND (
              m.current_supervisor_id = auth.uid()
              OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[auth.uid()])
              OR (
                m.client_id IS NOT NULL
                AND EXISTS (
                  SELECT 1
                  FROM public.client_supervisors cs
                  WHERE cs.client_id = m.client_id
                    AND cs.supervisor_id = auth.uid()
                )
              )
            )
        )
      )
    )
  );

-- ------------------------------------------------------------------------------
-- 2. Restore "insert_machine_hour_logs" (INSERT) to its pre-269 body
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "insert_machine_hour_logs" ON public.machine_hour_logs;
CREATE POLICY "insert_machine_hour_logs" ON public.machine_hour_logs
  FOR INSERT
  WITH CHECK (
    (
      operator_id = auth.uid()
      AND log_date >= (CURRENT_DATE - 7)
      AND log_date <= CURRENT_DATE
      AND public.check_user_can_access_machine(machine_id, auth.uid())
    )
    OR ((SELECT public.current_user_role()) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'manager'::text]))
    OR (
      (SELECT public.current_user_role()) = 'supervisor'::text
      AND (
        public.is_operator_under_supervisor(auth.uid(), operator_id)
        OR EXISTS (
          SELECT 1
          FROM public.machines m
          WHERE m.id = machine_hour_logs.machine_id
            AND (
              m.current_supervisor_id = auth.uid()
              OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[auth.uid()])
              OR (
                m.client_id IS NOT NULL
                AND EXISTS (
                  SELECT 1
                  FROM public.client_supervisors cs
                  WHERE cs.client_id = m.client_id
                    AND cs.supervisor_id = auth.uid()
                )
              )
            )
        )
      )
    )
  );

-- ------------------------------------------------------------------------------
-- 3. Drop the 269 scope helpers (only valid after step 1-2 restored the policies)
-- ------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.user_accessible_machine_ids(uuid);
DROP FUNCTION IF EXISTS public.supervised_operator_ids(uuid);

COMMIT;
