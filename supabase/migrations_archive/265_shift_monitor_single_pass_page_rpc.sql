-- Migration: 265_shift_monitor_single_pass_page_rpc.sql
-- Purpose:
-- 1. public.get_today_shift_monitor_page(...) computes the day roster EXACTLY ONCE per
--    page request: summary + filtered count + page rows all derive from one MATERIALIZED
--    roster CTE. Previously the mobile screen issued summary + monitor + paginated = 3
--    full roster computations per page.
-- 2. public.get_today_shift_log_monitor_paginated(...) becomes a thin wrapper over the page
--    RPC, preserving its exact jsonb contract (summary/rows/total_count/has_more/page/page_size).
-- 3. Scope predicates are EXISTS-based helpers backed by indexes
--    (public.actor_covers_operator / public.actor_covers_client) instead of building
--    array_agg scope arrays for every request.
-- 4. machine_hour_logs gets a covering index for the latest-meter / latest-log lookup.
--    Other requested indexes already exist (trigram GIN on searched columns, unique
--    machine_log_reviews(log_id), (machine_id, log_date DESC, created_at DESC)) and were
--    verified with EXPLAIN, so they are intentionally NOT duplicated here.
--
-- Business rules unchanged: 7-day IST window, effective-dated assignments, read-time
-- status derivation (no synthetic pending rows), RLS as the authority.

BEGIN;
-- ---------------------------------------------------------------------
-- 1. EXISTS-based scope helpers (index-backed, no per-request array_agg)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.actor_covers_operator(p_actor_id uuid, p_operator_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT p_operator_id IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.user_supervisors us WHERE us.supervisor_id = p_actor_id AND us.user_id = p_operator_id)
    OR EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_operator_id AND u.supervisor_id = p_actor_id)
    OR EXISTS (
      SELECT 1
      FROM public.client_operator_assignments coa
      JOIN public.client_supervisors cs ON cs.client_id = coa.client_id
      WHERE coa.operator_id = p_operator_id AND coa.is_active AND cs.supervisor_id = p_actor_id
    )
    OR EXISTS (
      SELECT 1
      FROM public.operator_machine_assignments oma
      JOIN public.machines m ON m.id = oma.machine_id
      WHERE oma.operator_id = p_operator_id
        AND oma.is_active
        AND (m.current_supervisor_id = p_actor_id OR m.supervisor_ids @> ARRAY[p_actor_id])
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.actor_covers_client(p_actor_id uuid, p_client_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT p_client_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.client_supervisors cs
    WHERE cs.supervisor_id = p_actor_id AND cs.client_id = p_client_id
  );
$$;

REVOKE ALL ON FUNCTION public.actor_covers_operator(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.actor_covers_client(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.actor_covers_operator(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.actor_covers_client(uuid, uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------
-- 2. Latest-log / latest-meter lookup index
-- ---------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_mhl_latest_by_machine
  ON public.machine_hour_logs (machine_id, log_date DESC, created_at DESC, id DESC)
  INCLUDE (start_meter, end_meter, shift_code, operator_id, site_id);

-- ---------------------------------------------------------------------
-- 3. Single-pass page RPC
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_today_shift_monitor_page(
  p_actor_id uuid,
  p_log_date date DEFAULT CURRENT_DATE,
  p_search text DEFAULT NULL::text,
  p_status text DEFAULT 'all'::text,
  p_client_id uuid DEFAULT NULL::uuid,
  p_shift_code text DEFAULT NULL::text,
  p_sort text DEFAULT 'default'::text,
  p_page integer DEFAULT 1,
  p_page_size integer DEFAULT 12
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
#variable_conflict use_column
DECLARE
  v_today_ist date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_target_date date;
  v_page int;
  v_page_size int;
  v_offset int;
  v_status text;
  v_search text;
  v_shift text;
BEGIN
  -- Authorization first: reject a spoofed actor before any CTE is planned.
  PERFORM public.assert_operations_actor(p_actor_id);

  v_target_date := COALESCE(p_log_date, v_today_ist);
  v_page := GREATEST(1, COALESCE(p_page, 1));
  v_page_size := GREATEST(1, LEAST(100, COALESCE(p_page_size, 12)));
  v_offset := (v_page - 1) * v_page_size;
  v_status := COALESCE(NULLIF(BTRIM(COALESCE(p_status, '')), ''), 'all');
  v_search := NULLIF(BTRIM(COALESCE(p_search, '')), '');
  v_shift := NULLIF(UPPER(TRIM(REGEXP_REPLACE(COALESCE(p_shift_code, ''), '^shift\s*', '', 'i'))), '');

  -- Exactly ONE roster computation per page request. Search / shift / status filters are
  -- applied to the materialized roster, so summary counts stay day-wide (unchanged
  -- behaviour) while the page itself is filtered.
  RETURN (
    WITH day AS MATERIALIZED (
      SELECT *
      FROM public._get_today_shift_log_monitor_impl(
        p_actor_id, v_target_date, NULL, p_client_id, NULL, 'default'
      )
    ),
    summary AS (
      SELECT jsonb_build_object(
        'total', COUNT(*),
        'entered', COUNT(*) FILTER (WHERE d.status = 'entered'),
        'pending', COUNT(*) FILTER (WHERE d.status = 'pending'),
        'unassigned', COUNT(*) FILTER (WHERE d.status = 'unassigned')
      ) AS s
      FROM day d
    ),
    filtered AS MATERIALIZED (
      SELECT d.*
      FROM day d
      WHERE (
        v_search IS NULL
        OR d.operator_name ILIKE '%' || v_search || '%'
        OR COALESCE(d.operator_phone, '') ILIKE '%' || v_search || '%'
        OR COALESCE(d.operator_employee_id, '') ILIKE '%' || v_search || '%'
        OR d.machine_code ILIKE '%' || v_search || '%'
        OR COALESCE(d.machine_serial_number, '') ILIKE '%' || v_search || '%'
        OR COALESCE(d.machine_model, '') ILIKE '%' || v_search || '%'
        OR COALESCE(d.client_name, '') ILIKE '%' || v_search || '%'
        OR COALESCE(d.client_code, '') ILIKE '%' || v_search || '%'
        OR COALESCE(d.client_city, '') ILIKE '%' || v_search || '%'
        OR COALESCE(d.site_name, '') ILIKE '%' || v_search || '%'
      )
      AND (
        v_shift IS NULL
        OR (v_shift = 'VARIABLE' AND d.client_shift_type = 'variable' AND d.shift_code IS NULL)
        OR UPPER(TRIM(REGEXP_REPLACE(COALESCE(d.shift_code, ''), '^shift\s*', '', 'i'))) = v_shift
      )
      AND (v_status = 'all' OR d.status = v_status)
    ),
    counted AS (
      SELECT COUNT(*)::int AS total FROM filtered
    ),
    paged AS (
      SELECT f.*
      FROM filtered f
      ORDER BY
        CASE WHEN p_sort = 'time_desc' THEN f.shift_start ELSE NULL END DESC NULLS LAST,
        CASE WHEN p_sort = 'time_asc' THEN f.shift_start ELSE NULL END ASC NULLS LAST,
        CASE WHEN p_sort = 'machine_asc' THEN f.machine_code ELSE NULL END ASC,
        CASE WHEN p_sort = 'machine_desc' THEN f.machine_code ELSE NULL END DESC,
        CASE
          WHEN p_sort = 'default' AND f.log_id IS NOT NULL THEN 3
          WHEN p_sort = 'default' AND f.machine_health_status IN ('breakdown', 'under_maintenance') THEN 0
          WHEN p_sort = 'default' AND f.operator_id IS NULL THEN 1
          WHEN p_sort = 'default' THEN 2
          ELSE 0
        END,
        f.shift_start ASC NULLS LAST,
        f.machine_code,
        f.shift_code NULLS LAST
      OFFSET v_offset
      LIMIT v_page_size
    )
    SELECT jsonb_build_object(
      'summary', COALESCE((SELECT s FROM summary), '{"total": 0, "entered": 0, "pending": 0, "unassigned": 0}'::jsonb),
      'rows', COALESCE((SELECT jsonb_agg(to_jsonb(p)) FROM paged p), '[]'::jsonb),
      'total_count', (SELECT total FROM counted),
      'has_more', (v_offset + v_page_size) < (SELECT total FROM counted),
      'page', v_page,
      'page_size', v_page_size
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_today_shift_log_monitor_paginated(
  p_actor_id uuid,
  p_log_date date DEFAULT CURRENT_DATE,
  p_search text DEFAULT NULL::text,
  p_status text DEFAULT 'all'::text,
  p_client_id uuid DEFAULT NULL::uuid,
  p_shift_code text DEFAULT NULL::text,
  p_sort text DEFAULT 'default'::text,
  p_page integer DEFAULT 1,
  p_page_size integer DEFAULT 12
)
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT public.get_today_shift_monitor_page(
    p_actor_id, p_log_date, p_search, p_status, p_client_id, p_shift_code, p_sort, p_page, p_page_size
  );
$$;
REVOKE ALL ON FUNCTION public.get_today_shift_monitor_page(uuid, date, text, text, uuid, text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_today_shift_monitor_page(uuid, date, text, text, uuid, text, text, integer, integer) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_today_shift_log_monitor_paginated(uuid, date, text, text, uuid, text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_today_shift_log_monitor_paginated(uuid, date, text, text, uuid, text, text, integer, integer) TO authenticated, service_role;

COMMIT;
