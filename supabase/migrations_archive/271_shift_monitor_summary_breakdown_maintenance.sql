-- =============================================================================
-- Migration 271: Today Shift Monitor 6-Metric Summary & Breakdown/Maintenance Filter
-- =============================================================================
-- Aligns public.get_today_shift_monitor_page and public._get_today_shift_monitor_summary_impl
-- with the canonical 6-metric operations summary contract:
--   total | entered | pending | unassigned | breakdown | maintenance
-- and extends get_today_shift_monitor_page(p_status) to filter 'breakdown' and
-- 'maintenance' rows server-side without adding a new RPC.
-- =============================================================================

CREATE OR REPLACE FUNCTION public._get_today_shift_monitor_summary_impl(
  p_actor_id uuid,
  p_log_date date DEFAULT CURRENT_DATE,
  p_client_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH rows_data AS (
    SELECT status, machine_status, machine_health_status
    FROM public._get_today_shift_log_monitor_impl(
      p_actor_id,
      COALESCE(p_log_date, (NOW() AT TIME ZONE 'Asia/Kolkata')::date),
      NULL,
      p_client_id,
      NULL,
      'default'
    )
  )
  SELECT COALESCE(
    jsonb_build_object(
      'total', COUNT(*),
      'entered', COUNT(*) FILTER (WHERE status = 'entered'),
      'pending', COUNT(*) FILTER (WHERE status = 'pending'),
      'unassigned', COUNT(*) FILTER (WHERE status = 'unassigned'),
      'breakdown', COUNT(*) FILTER (WHERE machine_health_status = 'breakdown'),
      'maintenance', COUNT(*) FILTER (
        WHERE machine_health_status = 'under_maintenance'
           OR machine_status = 'under_maintenance'
      )
    ),
    '{"total": 0, "entered": 0, "pending": 0, "unassigned": 0, "breakdown": 0, "maintenance": 0}'::jsonb
  )
  FROM rows_data;
$function$;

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
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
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
  v_status := LOWER(COALESCE(NULLIF(BTRIM(COALESCE(p_status, '')), ''), 'all'));
  v_search := NULLIF(BTRIM(COALESCE(p_search, '')), '');
  v_shift := NULLIF(UPPER(TRIM(REGEXP_REPLACE(COALESCE(p_shift_code, ''), '^shift\s*', '', 'i'))), '');

  -- Exactly ONE roster computation per page request. Search / shift / status filters are
  -- applied to the materialized roster, so summary counts stay day-wide (scoped to date + client)
  -- while the page rows themselves are filtered.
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
        'unassigned', COUNT(*) FILTER (WHERE d.status = 'unassigned'),
        'breakdown', COUNT(*) FILTER (WHERE d.machine_health_status = 'breakdown'),
        'maintenance', COUNT(*) FILTER (
          WHERE d.machine_health_status = 'under_maintenance'
             OR d.machine_status = 'under_maintenance'
        )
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
      AND (
        v_status = 'all'
        OR (v_status = 'breakdown' AND d.machine_health_status = 'breakdown')
        OR (
          v_status = 'maintenance'
          AND (
            d.machine_health_status = 'under_maintenance'
            OR d.machine_status = 'under_maintenance'
          )
        )
        OR (v_status IN ('entered', 'pending', 'unassigned') AND d.status = v_status)
      )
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
      'summary', COALESCE(
        (SELECT s FROM summary),
        '{"total": 0, "entered": 0, "pending": 0, "unassigned": 0, "breakdown": 0, "maintenance": 0}'::jsonb
      ),
      'rows', COALESCE((SELECT jsonb_agg(to_jsonb(p)) FROM paged p), '[]'::jsonb),
      'total_count', (SELECT total FROM counted),
      'has_more', (v_offset + v_page_size) < (SELECT total FROM counted),
      'page', v_page,
      'page_size', v_page_size
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public._get_today_shift_monitor_summary_impl(uuid, date, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_today_shift_monitor_summary(uuid, date, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_today_shift_monitor_summary(uuid, date, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_today_shift_monitor_page(uuid, date, text, text, uuid, text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_today_shift_monitor_page(uuid, date, text, text, uuid, text, text, integer, integer) TO authenticated, service_role;

COMMENT ON FUNCTION public._get_today_shift_monitor_summary_impl(uuid, date, uuid) IS
  'Internal 6-metric shift monitor summary implementation (total, entered, pending, unassigned, breakdown, maintenance). Never grant EXECUTE to client roles.';
