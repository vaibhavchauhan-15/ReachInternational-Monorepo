-- =============================================================================
-- Migration 276: machine-day rollups + rollup-backed operations summaries
-- =============================================================================
-- WHY
--   get_operations_summary recomputed COUNT/SUM over machine_hour_logs on every
--   call (linear in the filtered log volume), and the shift-monitor summary ran
--   the full 31-column roster implementation just to count six status buckets.
--   Both are read-only KPI paths that only need per-machine-per-day aggregates.
--
-- WHAT
--   1. public.machine_day_rollups: one row per (machine, day, operator, client,
--      location) holding log_count, running/OT/working hours and breakdown count.
--      Maintained synchronously by statement-level AFTER INSERT/UPDATE/DELETE
--      triggers on machine_hour_logs (set-based, no row loops).
--   2. Backfill inside this migration, idempotent (upsert, not additive).
--   3. get_operations_summary reads the rollup instead of the raw log table.
--   4. _get_today_shift_monitor_summary_impl counts the shift-monitor roster
--      using rollup presence instead of materialising the full roster detail.
--
-- STALENESS: zero for ordinary DML - triggers are statement-level and run in the
-- same transaction as the mutation. The rollup is NOT maintained by TRUNCATE or
-- by sessions running with session_replication_role = 'replica'; those need the
-- backfill statement from this migration re-run (see COMMENT on the table).
-- ROLLBACK: (1) DROP TRIGGER trg_mhl_rollup_ins/upd/del ON machine_hour_logs;
-- (2) restore get_operations_summary and _get_today_shift_monitor_summary_impl
-- from migrations 272/271 (the 272 bodies are the previous definitions);
-- (3) DROP FUNCTION _machine_hour_logs_rollup_ins/upd/del, _machine_day_rollups_delta,
-- _machine_day_rollups_apply; (4) DROP TABLE public.machine_day_rollups; No data in
-- machine_hour_logs is touched, so rollback is lossless for the base table.
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.machine_day_rollups (
  machine_id uuid NOT NULL REFERENCES public.machines(id) ON DELETE CASCADE,
  log_date date NOT NULL,
  operator_id uuid,
  client_id uuid,
  location text,
  log_count integer NOT NULL DEFAULT 0,
  active_log_count integer NOT NULL DEFAULT 0,
  running_hours numeric NOT NULL DEFAULT 0,
  ot_hours numeric NOT NULL DEFAULT 0,
  working_hours numeric NOT NULL DEFAULT 0,
  breakdown_count integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_machine_day_rollups_key
  ON public.machine_day_rollups (machine_id, log_date, operator_id, client_id, location) NULLS NOT DISTINCT;
CREATE INDEX IF NOT EXISTS idx_machine_day_rollups_date
  ON public.machine_day_rollups (log_date, machine_id, operator_id);
CREATE INDEX IF NOT EXISTS idx_machine_day_rollups_operator_date
  ON public.machine_day_rollups (operator_id, log_date);

ALTER TABLE public.machine_day_rollups ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.machine_day_rollups FROM PUBLIC, anon, authenticated;

COMMENT ON TABLE public.machine_day_rollups IS
  'Per machine/day/operator/client/location aggregate of machine_hour_logs. Maintained synchronously by statement triggers on machine_hour_logs (AFTER INSERT/UPDATE/DELETE). Read by get_operations_summary and _get_today_shift_monitor_summary_impl. Zero staleness for DML; rebuild after TRUNCATE or session_replication_role=replica writes with the INSERT ... GROUP BY ... ON CONFLICT statement in migration 276.';
COMMENT ON COLUMN public.machine_day_rollups.log_count IS 'Number of machine_hour_logs rows represented by this rollup row (all rows, including replaced ones, matching get_operations_summary).';
COMMENT ON COLUMN public.machine_day_rollups.active_log_count IS 'Rows with is_active_slot = true; used by the shift-monitor summary so replaced rows never mark a roster row as entered.';

-- -----------------------------------------------------------------------------
-- Merge helper: applies an aggregated delta (jsonb array) additively and prunes
-- groups that no longer have any log rows.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._machine_day_rollups_apply(p_delta jsonb)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
  INSERT INTO public.machine_day_rollups AS r (
    machine_id, log_date, operator_id, client_id, location,
    log_count, active_log_count, running_hours, ot_hours, working_hours, breakdown_count, updated_at
  )
  SELECT
    (e->>'machine_id')::uuid,
    (e->>'log_date')::date,
    NULLIF(e->>'operator_id', '')::uuid,
    NULLIF(e->>'client_id', '')::uuid,
    NULLIF(e->>'location', ''),
    sum((e->>'log_count')::integer),
    sum((e->>'active_log_count')::integer),
    sum((e->>'running_hours')::numeric),
    sum((e->>'ot_hours')::numeric),
    sum((e->>'working_hours')::numeric),
    sum((e->>'breakdown_count')::integer),
    now()
  FROM jsonb_array_elements(p_delta) AS e
  GROUP BY 1, 2, 3, 4, 5
  ON CONFLICT (machine_id, log_date, operator_id, client_id, location) DO UPDATE
  SET log_count = r.log_count + EXCLUDED.log_count,
      active_log_count = r.active_log_count + EXCLUDED.active_log_count,
      running_hours = r.running_hours + EXCLUDED.running_hours,
      ot_hours = r.ot_hours + EXCLUDED.ot_hours,
      working_hours = r.working_hours + EXCLUDED.working_hours,
      breakdown_count = r.breakdown_count + EXCLUDED.breakdown_count,
      updated_at = now();
  DELETE FROM public.machine_day_rollups WHERE log_count <= 0;
$fn$;

REVOKE ALL ON FUNCTION public._machine_day_rollups_apply(jsonb) FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Delta builders. One trigger function per event because PostgreSQL forbids
-- transition tables on a trigger with more than one event.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._machine_day_rollups_delta(p_rows jsonb, p_sign integer)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
  SELECT COALESCE(jsonb_agg(to_jsonb(d)), '[]'::jsonb)
  FROM (
    SELECT
      (e->>'machine_id')::uuid AS machine_id,
      (e->>'log_date')::date AS log_date,
      e->>'operator_id' AS operator_id,
      e->>'client_id' AS client_id,
      e->>'location' AS location,
      p_sign * count(*)::integer AS log_count,
      p_sign * count(*) FILTER (WHERE (e->>'is_active_slot')::boolean)::integer AS active_log_count,
      p_sign * COALESCE(sum((e->>'running_hours')::numeric), 0) AS running_hours,
      p_sign * COALESCE(sum((e->>'overtime_hours')::numeric), 0) AS ot_hours,
      p_sign * COALESCE(sum(COALESCE(NULLIF((e->>'normal_working_hours')::numeric, 0), 8.0) + COALESCE((e->>'overtime_hours')::numeric, 0)), 0) AS working_hours,
      p_sign * count(*) FILTER (WHERE (e->>'is_breakdown')::boolean)::integer AS breakdown_count
    FROM jsonb_array_elements(p_rows) AS e
    GROUP BY 1, 2, 3, 4, 5
  ) d;
$fn$;

REVOKE ALL ON FUNCTION public._machine_day_rollups_delta(jsonb, integer) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._machine_hour_logs_rollup_ins()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
DECLARE v_rows jsonb;
BEGIN
  SELECT jsonb_agg(to_jsonb(n)) INTO v_rows FROM new_rows n;
  IF v_rows IS NOT NULL THEN
    PERFORM public._machine_day_rollups_apply(public._machine_day_rollups_delta(v_rows, 1));
  END IF;
  RETURN NULL;
END
$fn$;

CREATE OR REPLACE FUNCTION public._machine_hour_logs_rollup_upd()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
DECLARE v_old jsonb; v_new jsonb; v_delta jsonb;
BEGIN
  SELECT jsonb_agg(to_jsonb(o)) INTO v_old FROM old_rows o;
  SELECT jsonb_agg(to_jsonb(n)) INTO v_new FROM new_rows n;
  v_delta := COALESCE(public._machine_day_rollups_delta(v_old, -1), '[]'::jsonb)
          || COALESCE(public._machine_day_rollups_delta(v_new, 1), '[]'::jsonb);
  IF jsonb_array_length(v_delta) > 0 THEN
    PERFORM public._machine_day_rollups_apply(v_delta);
  END IF;
  RETURN NULL;
END
$fn$;

CREATE OR REPLACE FUNCTION public._machine_hour_logs_rollup_del()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
DECLARE v_old jsonb;
BEGIN
  SELECT jsonb_agg(to_jsonb(o)) INTO v_old FROM old_rows o;
  IF v_old IS NOT NULL THEN
    PERFORM public._machine_day_rollups_apply(public._machine_day_rollups_delta(v_old, -1));
  END IF;
  RETURN NULL;
END
$fn$;

DROP TRIGGER IF EXISTS trg_mhl_rollup_ins ON public.machine_hour_logs;
CREATE TRIGGER trg_mhl_rollup_ins AFTER INSERT ON public.machine_hour_logs
  REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public._machine_hour_logs_rollup_ins();

DROP TRIGGER IF EXISTS trg_mhl_rollup_upd ON public.machine_hour_logs;
CREATE TRIGGER trg_mhl_rollup_upd AFTER UPDATE ON public.machine_hour_logs
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public._machine_hour_logs_rollup_upd();

DROP TRIGGER IF EXISTS trg_mhl_rollup_del ON public.machine_hour_logs;
CREATE TRIGGER trg_mhl_rollup_del AFTER DELETE ON public.machine_hour_logs
  REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION public._machine_hour_logs_rollup_del();

-- -----------------------------------------------------------------------------
-- Backfill (idempotent: overwrites each group, never adds twice).
-- -----------------------------------------------------------------------------
INSERT INTO public.machine_day_rollups AS r (
  machine_id, log_date, operator_id, client_id, location,
  log_count, active_log_count, running_hours, ot_hours, working_hours, breakdown_count, updated_at
)
SELECT machine_id, log_date, operator_id, client_id, location,
       count(*)::integer,
       count(*) FILTER (WHERE is_active_slot)::integer,
       COALESCE(sum(running_hours), 0),
       COALESCE(sum(overtime_hours), 0),
       COALESCE(sum(COALESCE(NULLIF(normal_working_hours, 0), 8.0) + COALESCE(overtime_hours, 0)), 0),
       count(*) FILTER (WHERE is_breakdown)::integer,
       now()
FROM public.machine_hour_logs
GROUP BY machine_id, log_date, operator_id, client_id, location
ON CONFLICT (machine_id, log_date, operator_id, client_id, location) DO UPDATE
SET log_count = EXCLUDED.log_count,
    active_log_count = EXCLUDED.active_log_count,
    running_hours = EXCLUDED.running_hours,
    ot_hours = EXCLUDED.ot_hours,
    working_hours = EXCLUDED.working_hours,
    breakdown_count = EXCLUDED.breakdown_count,
    updated_at = now();

DELETE FROM public.machine_day_rollups WHERE log_count <= 0;

-- -----------------------------------------------------------------------------
-- get_operations_summary: identical signature and JSON shape, now aggregated
-- from the rollup instead of scanning machine_hour_logs.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_operations_summary(p_client_id uuid DEFAULT NULL::uuid, p_machine_id uuid DEFAULT NULL::uuid, p_operator_id uuid DEFAULT NULL::uuid, p_site text DEFAULT NULL::text, p_start_date date DEFAULT NULL::date, p_end_date date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_result JSONB;
  v_query TEXT;
  v_where TEXT := 'WHERE 1=1';
  v_site_clean TEXT;
BEGIN
  IF p_client_id IS NOT NULL THEN
    v_where := v_where || ' AND r.client_id = ' || quote_literal(p_client_id);
  END IF;

  IF p_machine_id IS NOT NULL THEN
    v_where := v_where || ' AND r.machine_id = ' || quote_literal(p_machine_id);
  END IF;

  IF p_operator_id IS NOT NULL THEN
    v_where := v_where || ' AND r.operator_id = ' || quote_literal(p_operator_id);
  END IF;

  IF p_start_date IS NOT NULL THEN
    v_where := v_where || ' AND r.log_date >= ' || quote_literal(p_start_date);
  END IF;

  IF p_end_date IS NOT NULL THEN
    v_where := v_where || ' AND r.log_date <= ' || quote_literal(p_end_date);
  END IF;

  IF p_site IS NOT NULL AND p_site <> '' AND p_site <> 'all' THEN
    v_site_clean := btrim(p_site);
    IF p_client_id IS NOT NULL THEN
      v_where := v_where || ' AND (r.location = ' || quote_literal(v_site_clean) ||
                            ' OR r.location = (SELECT street FROM public.clients WHERE id = ' || quote_literal(p_client_id) || '))';
    ELSE
      v_where := v_where || ' AND r.location = ' || quote_literal(v_site_clean);
    END IF;
  END IF;

  v_query := 'SELECT jsonb_build_object(
    ''total_logs'', COALESCE(SUM(r.log_count), 0)::bigint,
    ''total_run_hours'', ROUND(COALESCE(SUM(r.running_hours), 0)::numeric, 1),
    ''total_ot_hours'', ROUND(COALESCE(SUM(r.ot_hours), 0)::numeric, 1),
    ''total_working_hours'', ROUND(COALESCE(SUM(r.working_hours), 0)::numeric, 1),
    ''total_breakdowns'', COALESCE(SUM(r.breakdown_count), 0)::bigint,
    ''logged_days_count'', COUNT(DISTINCT r.log_date)
  ) FROM public.machine_day_rollups r ' || v_where;

  EXECUTE v_query INTO v_result;
  RETURN v_result;
END;
$function$;

COMMENT ON FUNCTION public.get_operations_summary(uuid, uuid, uuid, text, date, date) IS
  'Operations KPI aggregate. Reads public.machine_day_rollups (maintained by triggers on machine_hour_logs) instead of scanning raw logs; no actor guard by design (caller passes explicit filters).';

-- -----------------------------------------------------------------------------
-- Shift-monitor summary: same 6 keys, computed from the roster skeleton plus
-- rollup presence. The rollup grain is machine/day/operator, so a log marks its
-- operator's roster row(s) for that machine and day as entered; shift-level and
-- assignment-level tie-breaks remain in the detail RPC (272).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._get_today_shift_monitor_summary_impl(p_actor_id uuid, p_log_date date DEFAULT CURRENT_DATE, p_client_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH params AS MATERIALIZED (
    SELECT
      (NOW() AT TIME ZONE 'Asia/Kolkata')::date AS today_ist,
      COALESCE(p_log_date, (NOW() AT TIME ZONE 'Asia/Kolkata')::date) AS target_date,
      COALESCE(
        (SELECT u.role::text FROM public.users u WHERE u.id = p_actor_id)
          IN ('super_admin', 'admin', 'manager'),
        false
      ) AS privileged
  ),
  scope_machines AS MATERIALIZED (
    SELECT m.id
    FROM public.machines m
    CROSS JOIN params p
    WHERE p.privileged
      OR m.current_supervisor_id = p_actor_id
      OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[p_actor_id])
      OR EXISTS (
        SELECT 1 FROM public.client_supervisors cs
        WHERE cs.client_id = m.client_id AND cs.supervisor_id = p_actor_id
      )
  ),
  scope_operators AS MATERIALIZED (
    SELECT u.id AS operator_id
    FROM public.users u
    CROSS JOIN params p
    WHERE p.privileged
      OR EXISTS (SELECT 1 FROM public.user_supervisors us WHERE us.supervisor_id = p_actor_id AND us.user_id = u.id)
      OR u.supervisor_id = p_actor_id
      OR EXISTS (
        SELECT 1
        FROM public.client_operator_assignments coa
        JOIN public.client_supervisors cs ON cs.client_id = coa.client_id
        WHERE coa.operator_id = u.id AND coa.is_active AND cs.supervisor_id = p_actor_id
      )
      OR EXISTS (
        SELECT 1
        FROM public.operator_machine_assignments oma
        JOIN public.machines m ON m.id = oma.machine_id
        WHERE oma.operator_id = u.id
          AND oma.is_active
          AND (m.current_supervisor_id = p_actor_id OR m.supervisor_ids @> ARRAY[p_actor_id])
      )
  ),
  assignments_on_date AS MATERIALIZED (
    SELECT
      oma.id AS assignment_id,
      oma.operator_id,
      oma.machine_id,
      oma.shift_code AS oma_shift_code,
      oma.shift_start_time,
      oma.shift_end_time
    FROM public.operator_machine_assignments oma
    CROSS JOIN params p
    WHERE oma.valid_from <= p.target_date
      AND (oma.valid_to IS NULL OR oma.valid_to >= p.target_date)
      AND (oma.valid_to IS NULL OR oma.valid_from <= oma.valid_to)
      AND (
        oma.is_active = true
        OR p.target_date < p.today_ist
        OR EXISTS (
          SELECT 1 FROM public.machine_hour_logs lg
          WHERE lg.assignment_id = oma.id
            AND lg.log_date = p.target_date
            AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = lg.id)
            AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = lg.id AND r.status = 'rejected')
        )
      )
      AND NOT (
        p.target_date >= p.today_ist
        AND oma.valid_from = oma.valid_to
        AND oma.is_active = false
        AND NOT EXISTS (
          SELECT 1 FROM public.machine_hour_logs lg
          WHERE lg.assignment_id = oma.id
            AND lg.log_date = p.target_date
            AND NOT EXISTS (SELECT 1 FROM public.machine_hour_logs rep WHERE rep.replaces_log_id = lg.id)
            AND NOT EXISTS (SELECT 1 FROM public.machine_log_reviews r WHERE r.log_id = lg.id AND r.status = 'rejected')
        )
      )
  ),
  machines_slim AS MATERIALIZED (
    SELECT
      m.id,
      m.client_id,
      COALESCE(cl.shift_type, 'fixed') AS client_shift_type,
      m.status,
      m.health_status,
      m.current_supervisor_id,
      m.supervisor_ids
    FROM public.machines m
    LEFT JOIN public.clients cl ON cl.id = m.client_id
    WHERE (p_client_id IS NULL OR m.client_id = p_client_id)
  ),
  roster AS MATERIALIZED (
    SELECT a.operator_id, a.machine_id, m.status AS machine_status, m.health_status AS machine_health_status
    FROM assignments_on_date a
    JOIN machines_slim m ON m.id = a.machine_id
    CROSS JOIN params p
    WHERE (
      p.privileged
      OR a.operator_id IN (SELECT operator_id FROM scope_operators)
      OR m.current_supervisor_id = p_actor_id
      OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[p_actor_id])
      OR EXISTS (
        SELECT 1 FROM public.client_supervisors cs
        WHERE cs.client_id = m.client_id AND cs.supervisor_id = p_actor_id
      )
    )
    UNION ALL
    SELECT NULL::uuid, m.id, m.status, m.health_status
    FROM machines_slim m
    CROSS JOIN params p
    WHERE (
        m.status IN ('active', 'rented', 'available', 'under_maintenance')
        OR m.health_status IN ('under_maintenance', 'breakdown')
      )
      AND NOT EXISTS (
        SELECT 1 FROM assignments_on_date a WHERE a.machine_id = m.id
      )
      AND (
        p.privileged
        OR m.current_supervisor_id = p_actor_id
        OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[p_actor_id])
        OR EXISTS (
          SELECT 1 FROM public.client_supervisors cs
          WHERE cs.client_id = m.client_id AND cs.supervisor_id = p_actor_id
        )
      )
  ),
  day_keys AS MATERIALIZED (
    SELECT r.machine_id, r.operator_id
    FROM public.machine_day_rollups r
    CROSS JOIN params p
    WHERE r.log_date = p.target_date
      AND r.active_log_count > 0
    GROUP BY r.machine_id, r.operator_id
  ),
  day_machine_keys AS MATERIALIZED (
    SELECT r.machine_id
    FROM public.machine_day_rollups r
    CROSS JOIN params p
    WHERE r.log_date = p.target_date
      AND r.active_log_count > 0
    GROUP BY r.machine_id
  ),
  scored AS MATERIALIZED (
    SELECT
      r.operator_id,
      r.machine_status,
      r.machine_health_status,
      (dk.machine_id IS NOT NULL OR dm.machine_id IS NOT NULL) AS has_log
    FROM roster r
    LEFT JOIN day_keys dk
      ON r.operator_id IS NOT NULL
     AND dk.machine_id = r.machine_id
     AND dk.operator_id = r.operator_id
    LEFT JOIN day_machine_keys dm
      ON r.operator_id IS NULL AND dm.machine_id = r.machine_id
  )
  SELECT COALESCE(
    jsonb_build_object(
      'total', COUNT(*),
      'entered', COUNT(*) FILTER (WHERE has_log),
      'pending', COUNT(*) FILTER (WHERE NOT has_log AND operator_id IS NOT NULL),
      'unassigned', COUNT(*) FILTER (WHERE NOT has_log AND operator_id IS NULL),
      'breakdown', COUNT(*) FILTER (WHERE machine_health_status = 'breakdown'),
      'maintenance', COUNT(*) FILTER (
        WHERE machine_health_status = 'under_maintenance'
           OR machine_status = 'under_maintenance'
      )
    ),
    '{"total": 0, "entered": 0, "pending": 0, "unassigned": 0, "breakdown": 0, "maintenance": 0}'::jsonb
  )
  FROM scored;
$function$;

COMMENT ON FUNCTION public._get_today_shift_monitor_summary_impl(uuid, date, uuid) IS
  'Shift-monitor KPI counts from the roster skeleton plus machine_day_rollups presence (active logs only). Same six keys and actor scoping as 271; shift-level log selection lives in the detail RPC.';

REVOKE ALL ON FUNCTION public._get_today_shift_monitor_summary_impl(uuid, date, uuid) FROM PUBLIC, anon, authenticated;

COMMIT;
