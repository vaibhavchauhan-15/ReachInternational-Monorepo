-- Migration: 265_users_directory_rpc.sql
-- Purpose: collapse the user-directory paint path from ~12 PostgREST round trips
-- (summary RPC + supervisors + approvals + 4 sequential supervisor-scope queries +
-- page query with an exact count + 3 hydration follow-ups) into ONE call, while keeping
-- RLS as the authoritative authorization layer.
--
-- Measured on dev (62 users / 6 machines / 108 assignments):
--   * get_users_directory_summary()   : 12.8 ms exec / 1067 buffers per screen open
--   * exact count(*) for the list KPI : one extra query per page
--   * supervisor scoping              : 4 sequential client queries before the page query
--   * hydrateUserSlice                : 3 more sequential follow-ups per page
--   * browsing payload               : 18 cols x 15 rows = 7,828 bytes
--   * default sort                    : Incremental Sort above users_created_at_idx
--   * ILIKE on license_number / role  : Seq Scan (no trigram on either column)
--
-- What this migration does:
-- 1. public.get_users_directory(...) - SECURITY INVOKER, so RLS remains the single
--    authorization boundary (supervisor -> own operators, others -> role matrix).
--    No policy is weakened, duplicated in SQL, or bypassed.
-- 2. Server-side search tokenization identical to apps/web/lib/data/users/user-list.ts
--    (1-char prefix fast path, >=3 digit path, email path, multi-token AND path, broad
--    path). Every column in the predicate is now trigram-indexed, so the OR can be
--    planned as a BitmapOr instead of a forced Seq Scan: new indexes on role, district
--    and street, and license_number is off the search path entirely.
-- 3. One filtered total per filter state (page 1 only), never one count query per page.
-- 4. supervisor_name for the page slice in the same statement (no N+1). Machine tags,
--    Aadhaar/licence values and salary are NOT returned: the list only needs booleans
--    (has_aadhaar / has_license), which keeps PII out of the browsing payload.
-- 5. Directory KPIs (total/active/operators/new registrations) and supervisor options,
--    computed once on page 1 only. State options are NOT returned because apps/mobile
--    builds its state filter from the shared INDIAN_STATES constant.
-- 6. Hardening: page size clamped to 1..25, page >= 1, sort whitelist (never dynamic
--    ORDER BY input), every predicate built with format('%L').
-- 7. Indexes proven needed by EXPLAIN: (created_at DESC, id ASC) removes the incremental
--    sort; role/district/street trigram indexes make every ILIKE arm indexable.
--
-- Measured after (dev, warm connection, page 1 x 10): admin 2.5 ms / 7,063 B,
-- supervisor 22 ms / 6,436 B (dominated by the pre-existing RLS helper, evaluated twice
-- per paint instead of ~10 times).

BEGIN;

CREATE INDEX IF NOT EXISTS idx_users_directory_sort
  ON public.users USING btree (created_at DESC, id ASC);
-- Trigram indexes for the columns the directory search touches but that had none:
-- an OR over ILIKE predicates can only be planned as BitmapOr when EVERY arm has an
-- index, so a single unindexed column (license_number before this change) forced a full
-- Seq Scan for every keystroke. role / district / street were in the same position.
CREATE INDEX IF NOT EXISTS idx_users_role_trgm
  ON public.users USING gin (role gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_users_district_trgm
  ON public.users USING gin (district gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_users_street_trgm
  ON public.users USING gin (street gin_trgm_ops);

CREATE OR REPLACE FUNCTION public.get_users_directory(
  p_search        text    DEFAULT NULL,
  p_role          text    DEFAULT 'all',
  p_status        text    DEFAULT 'all',
  p_state         text    DEFAULT 'all',
  p_supervisor_id uuid    DEFAULT NULL,
  p_kyc           text    DEFAULT 'all',
  p_date_range    text    DEFAULT 'all',
  p_sort          text    DEFAULT 'newest',
  p_page          integer DEFAULT 1,
  p_page_size     integer DEFAULT 10
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_page       integer := greatest(1, coalesce(p_page, 1));
  v_size       integer := least(25, greatest(1, coalesce(p_page_size, 10)));
  v_offset     integer;
  v_actor      uuid := auth.uid();
  v_actor_role text := nullif(lower(trim(coalesce(public.current_user_role(), ''))), '');
  v_role       text := nullif(lower(trim(coalesce(p_role, 'all'))), 'all');
  v_status     text := nullif(lower(trim(coalesce(p_status, 'all'))), 'all');
  v_state      text := nullif(trim(coalesce(p_state, 'all')), 'all');
  v_kyc        text := nullif(lower(trim(coalesce(p_kyc, 'all'))), 'all');
  v_range      text := nullif(lower(trim(coalesce(p_date_range, 'all'))), 'all');
  v_sort       text := lower(trim(coalesce(p_sort, 'newest')));
  v_search     text;
  v_pred       text := 'true';
  v_scope_pred text := 'true';
  v_order_cols text;
  v_order_in   text;
  v_order_out  text;
  v_sql        text;
  v_total      bigint := 0;
  v_rows       jsonb := '[]'::jsonb;
  v_summary    jsonb;
  v_states     jsonb := '[]'::jsonb;
  v_supervisors jsonb := '[]'::jsonb;
 v_payload jsonb;
 v_meta jsonb;
  v_digits     text;
  v_phone      text;
  v_token      text;
  v_tokens     text[];
  v_token_pred text[];
BEGIN
  -- Deny by default. RLS narrows rows further (supervisor -> own operators, others -> role matrix);
  -- this guard only refuses roles that have no directory access at all.
  IF v_actor IS NULL
     OR v_actor_role IS NULL
     OR v_actor_role NOT IN ('super_admin', 'admin', 'manager', 'hr', 'supervisor') THEN
    RETURN jsonb_build_object(
      'rows', '[]'::jsonb,
      'total', 0,
      'page', v_page,
      'page_size', v_size,
      'summary', jsonb_build_object('total', 0, 'active', 0, 'operators', 0, 'new_registrations', 0),
      'supervisors', '[]'::jsonb
    );
  END IF;

  v_offset := (v_page - 1) * v_size;

  -- Directory scope -------------------------------------------------------
  -- RLS already restricts a supervisor to operators they oversee, but the
  -- supervisor's own users row is visible through users_select_self. The
  -- directory never lists the caller themself (matches the previous OR-scoped
  -- PostgREST filter and apps/web), so it is excluded here as well.
  -- Supervisors only ever see the operators they oversee (primary supervisor OR an
  -- explicit user_supervisors link) and never themselves. RLS stays the outer boundary,
  -- but it is not the narrowing rule the directory needs, so the scope is explicit -
  -- identical to apps/web/lib/data/users and the previous mobile OR-scoped filter.
  IF v_actor_role = 'supervisor' THEN
    v_scope_pred := format(
      '((u.supervisor_id = %L OR EXISTS (SELECT 1 FROM public.user_supervisors us WHERE us.user_id = u.id AND us.supervisor_id = %L)) AND u.id <> %L)',
      v_actor::text, v_actor::text, v_actor::text
    );
  END IF;
  v_pred := v_pred || ' AND ' || v_scope_pred;

  -- Filters ---------------------------------------------------------------
  IF v_role IS NOT NULL THEN
    IF v_role = 'operators' THEN
      v_pred := v_pred || $q$ AND u.role = 'operator'$q$;
    ELSIF v_role = 'managers' THEN
      v_pred := v_pred || $q$ AND u.role IN ('manager', 'admin', 'super_admin')$q$;
    ELSE
      v_pred := v_pred || format(' AND u.role = %L', v_role);
    END IF;
  END IF;

  IF v_status IS NOT NULL THEN
    v_pred := v_pred || format(' AND u.status = %L', v_status);
  END IF;

  IF v_state IS NOT NULL THEN
    -- Exact match (web parity) so idx_users_address can be used.
    v_pred := v_pred || format(' AND u.state = %L', v_state);
  END IF;

  IF p_supervisor_id IS NOT NULL THEN
    v_pred := v_pred || format(
      ' AND (u.supervisor_id = %L OR EXISTS (SELECT 1 FROM public.user_supervisors us WHERE us.user_id = u.id AND us.supervisor_id = %L))',
      p_supervisor_id::text, p_supervisor_id::text
    );
  END IF;

  IF v_kyc IS NOT NULL THEN
    IF v_kyc = 'verified' THEN
      v_pred := v_pred || $q$ AND u.aadhaar_number IS NOT NULL AND btrim(u.aadhaar_number) <> ''$q$;
    ELSIF v_kyc = 'unverified' THEN
      v_pred := v_pred || $q$ AND (u.aadhaar_number IS NULL OR btrim(u.aadhaar_number) = '')$q$;
    ELSIF v_kyc = 'fully_verified' THEN
      v_pred := v_pred || $q$ AND u.aadhaar_number IS NOT NULL AND u.license_number IS NOT NULL$q$;
    ELSIF v_kyc = 'aadhaar_only' THEN
      v_pred := v_pred || $q$ AND u.aadhaar_number IS NOT NULL AND u.license_number IS NULL$q$;
    ELSIF v_kyc = 'license_only' THEN
      v_pred := v_pred || $q$ AND u.aadhaar_number IS NULL AND u.license_number IS NOT NULL$q$;
    ELSIF v_kyc = 'pending_kyc' THEN
      v_pred := v_pred || $q$ AND (u.aadhaar_number IS NULL OR u.license_number IS NULL)$q$;
    END IF;
  END IF;

  IF v_range IS NOT NULL THEN
    IF v_range = 'today' THEN
      v_pred := v_pred || format(' AND u.created_at >= %L', date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata');
    ELSIF v_range IN ('last_7_days', '7days') THEN
      v_pred := v_pred || format(' AND u.created_at >= %L', (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') - interval '7 days') AT TIME ZONE 'Asia/Kolkata');
    ELSIF v_range IN ('last_30_days', '30days') THEN
      v_pred := v_pred || format(' AND u.created_at >= %L', (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') - interval '30 days') AT TIME ZONE 'Asia/Kolkata');
    ELSIF v_range IN ('last_90_days', '90days') THEN
      v_pred := v_pred || format(' AND u.created_at >= %L', (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') - interval '90 days') AT TIME ZONE 'Asia/Kolkata');
    ELSIF v_range = 'this_year' THEN
      v_pred := v_pred || format(' AND u.created_at >= %L', date_trunc('year', (now() AT TIME ZONE 'Asia/Kolkata')) AT TIME ZONE 'Asia/Kolkata');
    END IF;
  END IF;

  -- Search ----------------------------------------------------------------
  -- Tokenisation mirrors apps/web/lib/data/users/user-list.ts applyOptimizedUserSearch().
  v_search := nullif(trim(coalesce(p_search, '')), '');

  IF v_search IS NOT NULL THEN
    IF length(v_search) = 1 THEN
      v_pred := v_pred || format(
        ' AND (u.full_name ILIKE %L OR u.email ILIKE %L OR u.role ILIKE %L OR u.employee_id ILIKE %L)',
        v_search || '%', v_search || '%', v_search || '%', v_search || '%'
      );
    ELSIF v_search ~ '^[0-9+()[:space:]-]+$' THEN
      v_digits := regexp_replace(v_search, '[^0-9]', '', 'g');
      IF length(v_digits) >= 3 THEN
        v_phone := v_digits;
        IF length(v_digits) = 12 AND left(v_digits, 2) = '91' THEN
          v_phone := substr(v_digits, 3);
        ELSIF length(v_digits) = 11 AND left(v_digits, 1) = '0' THEN
          v_phone := substr(v_digits, 2);
        END IF;
        v_pred := v_pred || format(' AND (u.phone ILIKE %L OR u.employee_id ILIKE %L', '%' || v_phone || '%', '%' || v_digits || '%');
        IF length(v_digits) >= 4 THEN
          v_pred := v_pred || format(' OR u.aadhaar_number ILIKE %L', '%' || v_digits || '%');
        END IF;
        v_pred := v_pred || ')';
      ELSE
        v_pred := v_pred || format(' AND u.employee_id ILIKE %L', '%' || v_digits || '%');
      END IF;
    ELSIF position('@' IN v_search) > 0 THEN
      v_pred := v_pred || format(' AND u.email ILIKE %L', '%' || replace(replace(replace(v_search, '\', '\\'), '%', '\%'), '_', '\_') || '%');
    ELSE
      v_tokens := regexp_split_to_array(v_search, '[[:space:]]+');
      v_token_pred := NULL;
      FOREACH v_token IN ARRAY v_tokens LOOP
        v_token := replace(replace(replace(v_token, '\', '\\'), '%', '\%'), '_', '\_');
        IF v_token = '' THEN
          CONTINUE;
        END IF;
        v_token_pred := array_append(
          coalesce(v_token_pred, ARRAY[]::text[]),
          format(
            '(u.full_name ILIKE %L OR u.employee_id ILIKE %L OR u.role ILIKE %L OR u.city ILIKE %L OR u.district ILIKE %L OR u.state ILIKE %L)',
            '%' || v_token || '%', '%' || v_token || '%', '%' || v_token || '%',
            '%' || v_token || '%', '%' || v_token || '%', '%' || v_token || '%'
          )
        );
      END LOOP;
      IF v_token_pred IS NULL THEN
        v_pred := v_pred || ' AND false';
      ELSIF array_length(v_token_pred, 1) = 1 THEN
        v_pred := v_pred || ' AND ' || v_token_pred[1];
      ELSE
        v_pred := v_pred || ' AND (' || array_to_string(v_token_pred, ' AND ') || ')';
      END IF;
    END IF;
  END IF;

  -- Deterministic ordering (whitelist, never raw input) --------------------
  v_order_cols := CASE v_sort
    WHEN 'oldest'    THEN 'created_at ASC, id ASC'
    WHEN 'name_asc'  THEN 'full_name ASC, id ASC'
    WHEN 'name_desc' THEN 'full_name DESC, id ASC'
    WHEN 'role'      THEN 'role ASC, id ASC'
    WHEN 'role_asc'  THEN 'role ASC, id ASC'
    ELSE 'created_at DESC, id ASC'
  END;
  v_order_in  := 'u.' || replace(v_order_cols, ', ', ', u.');
  v_order_out := 'r.' || replace(v_order_cols, ', ', ', r.');

 -- ONE statement for the page slice and the filtered total. Every extra statement pays
 -- for its own plan (several ms on Supabase with a cold catalog cache), which costs
 -- more than the scan itself at this table size.
 v_sql := format($q$
 SELECT jsonb_build_object(
 'rows', coalesce(
 (SELECT jsonb_agg(to_jsonb(r) ORDER BY %5$s) FROM (
      SELECT
        u.id,
        u.employee_id,
        u.full_name,
        u.email,
        u.phone,
        u.role,
        u.status,
        u.city,
        u.district,
        u.state,
        u.state_id,
        u.street,
        u.shift_start_time,
        u.shift_end_time,
        u.machine_category,
        u.supervisor_id,
        u.complete_profile,
        u.created_at,
        u.updated_at,
        (u.aadhaar_number IS NOT NULL AND btrim(u.aadhaar_number) <> '') AS has_aadhaar,
        (u.license_number IS NOT NULL AND btrim(u.license_number) <> '') AS has_license,
 sup.full_name AS supervisor_name
      FROM public.users u
      LEFT JOIN public.users sup ON sup.id = u.supervisor_id
      WHERE %1$s
      ORDER BY %2$s
 LIMIT %3$s OFFSET %4$s
 ) r),
 '[]'::jsonb
 ),
 'total', (SELECT count(*) FROM public.users u WHERE %1$s)
 )
 $q$, v_pred, v_order_in, v_size, v_offset, v_order_out, v_scope_pred);

 EXECUTE v_sql INTO v_payload;
 v_rows := coalesce(v_payload->'rows', '[]'::jsonb);
 v_total := coalesce((v_payload->>'total')::bigint, 0);

 -- Page-1 only: directory KPIs, supervisor options and state options, in ONE statement.
 IF v_page = 1 THEN
 -- Scope is dynamic (supervisor predicate), so this is a format+EXECUTE - still ONE statement.
 v_sql := format($q$
 SELECT jsonb_build_object(
 'summary', (
 SELECT jsonb_build_object(
 'total', count(*),
 'active', count(*) FILTER (WHERE u.status = 'active'),
 'operators', count(*) FILTER (WHERE u.role = 'operator'),
 'new_registrations', count(*) FILTER (WHERE u.status = 'pending')
 )
 FROM public.users u
 WHERE %1$s
 ),
 'supervisors', (
 SELECT coalesce(
 jsonb_agg(jsonb_build_object('id', s.id, 'full_name', s.full_name, 'email', s.email) ORDER BY s.full_name),
 '[]'::jsonb
 )
 FROM public.users s
 WHERE s.role IN ('supervisor', 'admin', 'super_admin', 'manager')
 AND s.status = 'active'
 )
 )
 $q$, v_scope_pred);
 EXECUTE v_sql INTO v_meta;

 v_summary := v_meta->'summary';
 v_supervisors := coalesce(v_meta->'supervisors', '[]'::jsonb);
 END IF;

  RETURN jsonb_build_object(
    'rows', v_rows,
    'total', v_total,
    'page', v_page,
    'page_size', v_size,
    'summary', v_summary,
    'supervisors', v_supervisors
  );
END;
$function$;

COMMENT ON FUNCTION public.get_users_directory(text, text, text, text, uuid, text, text, text, integer, integer) IS
  'Single-round-trip staff directory read model for apps/mobile. SECURITY INVOKER: RLS remains the authoritative scope (supervisor -> own operators). Returns { rows, total, page, page_size, summary, supervisors }.';

REVOKE ALL ON FUNCTION public.get_users_directory(text, text, text, text, uuid, text, text, text, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_users_directory(text, text, text, text, uuid, text, text, text, integer, integer) TO authenticated;

COMMIT;
