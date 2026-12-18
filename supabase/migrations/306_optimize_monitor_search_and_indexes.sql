-- =============================================================================
-- Migration 306: Optimize Shift Monitor Search + Missing Audit/Site Trigram Indexes
--
-- WHY
--   1. `get_today_shift_monitor_page` ran 10 separate `COALESCE(...) ILIKE '%' || v_search || '%'`
--      predicates per row inside `filtered`, AND failed multi-word cross-column queries
--      (e.g. searching "Vikram JCB" returned 0 rows because operator name and machine
--      code live in different columns).
--      Switching to tokenized `POSITION(tok IN LOWER(CONCAT_WS(' ', ...))) > 0`
--      with ALL-token AND semantics gives fast literal C substring matching AND
--      100% parity with `@reachinternational/utils` `searchIndexedItems` on Web & Native.
--      All 305 status exclusivity semantics and `client_machine_type` projection
--      are preserved verbatim.
--   2. `public.audit_logs` (3,200+ rows on Dev, growing continuously) and
--      `public.client_sites` had zero `pg_trgm` GIN indexes despite running
--      multi-column `ILIKE '%...%'` queries on every search.
--
-- SAFETY
--   - Backwards-compatible `CREATE OR REPLACE FUNCTION` keeping identical signature
--     and JSON output shape (`summary`, `rows`, `total_count`, `has_more`, `page`, `page_size`).
--   - `CREATE INDEX IF NOT EXISTS` only; zero table/column/policy/RLS changes.
-- =============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- 1. Missing GIN trigram indexes on audit_logs & client_sites
CREATE INDEX IF NOT EXISTS idx_audit_logs_action_trgm
  ON public.audit_logs USING gin (action gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_audit_logs_entity_type_trgm
  ON public.audit_logs USING gin (entity_type gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_audit_logs_entity_id_trgm
  ON public.audit_logs USING gin (entity_id gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_name_trgm
  ON public.audit_logs USING gin (actor_name gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_audit_logs_entity_name_trgm
  ON public.audit_logs USING gin (entity_name gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_client_sites_site_name_trgm
  ON public.client_sites USING gin (site_name gin_trgm_ops);

-- 2. Upgrade get_today_shift_monitor_page with tokenized multi-word literal matching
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
  v_search_tokens text[];
  v_shift text;
BEGIN
  PERFORM public.assert_operations_actor(p_actor_id);

  v_target_date := COALESCE(p_log_date, v_today_ist);
  v_page := GREATEST(1, COALESCE(p_page, 1));
  v_page_size := GREATEST(1, LEAST(100, COALESCE(p_page_size, 12)));
  v_offset := (v_page - 1) * v_page_size;
  v_status := LOWER(COALESCE(NULLIF(BTRIM(COALESCE(p_status, '')), ''), 'all'));
  v_search := NULLIF(
    BTRIM(REGEXP_REPLACE(LOWER(COALESCE(p_search, '')), '\s+', ' ', 'g')),
    ''
  );
  IF v_search IS NOT NULL THEN
    v_search_tokens := string_to_array(v_search, ' ');
  END IF;
  v_shift := NULLIF(UPPER(TRIM(REGEXP_REPLACE(COALESCE(p_shift_code, ''), '^shift\s*', '', 'i'))), '');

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
        'pending', COUNT(*) FILTER (
          WHERE d.status = 'pending'
            AND COALESCE(d.machine_health_status, '') NOT IN ('breakdown', 'under_maintenance')
            AND COALESCE(d.machine_status, '') <> 'under_maintenance'
        ),
        'unassigned', COUNT(*) FILTER (
          WHERE d.status = 'unassigned'
            AND COALESCE(d.machine_health_status, '') NOT IN ('breakdown', 'under_maintenance')
            AND COALESCE(d.machine_status, '') <> 'under_maintenance'
        ),
        'breakdown', COUNT(*) FILTER (WHERE d.machine_health_status = 'breakdown'),
        'maintenance', COUNT(*) FILTER (
          WHERE COALESCE(d.machine_health_status, '') <> 'breakdown'
            AND (
              d.machine_health_status = 'under_maintenance'
              OR d.machine_status = 'under_maintenance'
            )
        )
      ) AS s
      FROM day d
    ),
    filtered AS MATERIALIZED (
      SELECT d.*, (COUNT(*) OVER ())::int AS total_count
      FROM day d
      WHERE (
        v_search_tokens IS NULL
        OR NOT EXISTS (
          SELECT 1
          FROM unnest(v_search_tokens) AS tok
          WHERE POSITION(
            tok IN LOWER(
              CONCAT_WS(
                ' ',
                d.operator_name,
                d.operator_phone,
                NULLIF(REGEXP_REPLACE(COALESCE(d.operator_phone, ''), '\D', '', 'g'), ''),
                d.operator_employee_id,
                d.machine_code,
                d.machine_serial_number,
                d.machine_model,
                d.client_name,
                d.client_code,
                d.client_city,
                d.site_name
              )
            )
          ) = 0
        )
      )
      AND (
        v_shift IS NULL
        OR (v_shift = 'VARIABLE' AND d.client_shift_type = 'variable' AND d.shift_code IS NULL)
        OR UPPER(TRIM(REGEXP_REPLACE(COALESCE(d.shift_code, ''), '^shift\s*', '', 'i'))) = v_shift
      )
      AND (
        v_status = 'all'
        OR (v_status = 'entered' AND d.status = 'entered')
        OR (v_status = 'breakdown' AND d.machine_health_status = 'breakdown')
        OR (
          v_status = 'maintenance'
          AND COALESCE(d.machine_health_status, '') <> 'breakdown'
          AND (
            d.machine_health_status = 'under_maintenance'
            OR d.machine_status = 'under_maintenance'
          )
        )
        OR (
          v_status = 'pending'
          AND d.status = 'pending'
          AND COALESCE(d.machine_health_status, '') NOT IN ('breakdown', 'under_maintenance')
          AND COALESCE(d.machine_status, '') <> 'under_maintenance'
        )
        OR (
          v_status = 'unassigned'
          AND d.status = 'unassigned'
          AND COALESCE(d.machine_health_status, '') NOT IN ('breakdown', 'under_maintenance')
          AND COALESCE(d.machine_status, '') <> 'under_maintenance'
        )
      )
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
      'rows', COALESCE(
        (
          SELECT jsonb_agg(
            (to_jsonb(p) - 'total_count')
            || jsonb_build_object('client_machine_type', COALESCE(c.machine_type, 'fixed'))
          )
          FROM paged p
          LEFT JOIN public.clients c ON c.id = p.client_id
        ),
        '[]'::jsonb
      ),
      'total_count', COALESCE((SELECT total_count FROM filtered LIMIT 1), 0),
      'has_more', (v_offset + v_page_size) < COALESCE((SELECT total_count FROM filtered LIMIT 1), 0),
      'page', v_page,
      'page_size', v_page_size
    )
  );
END;
$function$;

NOTIFY pgrst, 'reload schema';

COMMIT;
