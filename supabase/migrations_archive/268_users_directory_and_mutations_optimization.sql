-- Migration 268: Users Directory Query & Atomic Mutation Optimization
-- 1. Add composite indexes for filtered directory sorting & supervisor lookup.
-- 2. Optimize public.get_users_directory:
--    - Add p_include_meta boolean DEFAULT true so keystroke searches, filter changes, and
--      page > 1 fetches skip the unfiltered summary + supervisors full-table scan.
--    - Raise p_page_size safe cap from 25 -> 200 for fast CSV/JSON export batching.
--    - Use exact indexed phone_normalized match alongside ILIKE for 10-digit phone searches.
--    - Skip unnecessary supervisors list scan when caller is a supervisor.
-- 3. Add atomic SECURITY DEFINER RPCs for fast single-hop mutations & edit hydration:
--    - public.get_user_edit_bootstrap
--    - public.assign_user_supervisor_atomic
--    - public.update_user_admin_atomic

CREATE INDEX IF NOT EXISTS idx_users_role_created_at
  ON public.users USING btree (role, created_at DESC, id);

CREATE INDEX IF NOT EXISTS idx_users_supervisor_created_at
  ON public.users USING btree (supervisor_id, created_at DESC)
  WHERE (supervisor_id IS NOT NULL);

-- Drop prior 10-arg overload so PostgREST resolves cleanly without signature ambiguity
DROP FUNCTION IF EXISTS public.get_users_directory(
  text, text, text, text, uuid, text, text, text, integer, integer
);

CREATE OR REPLACE FUNCTION public.get_users_directory(
  p_search text DEFAULT NULL::text,
  p_role text DEFAULT 'all'::text,
  p_status text DEFAULT 'all'::text,
  p_state text DEFAULT 'all'::text,
  p_supervisor_id uuid DEFAULT NULL::uuid,
  p_kyc text DEFAULT 'all'::text,
  p_date_range text DEFAULT 'all'::text,
  p_sort text DEFAULT 'newest'::text,
  p_page integer DEFAULT 1,
  p_page_size integer DEFAULT 10,
  p_include_meta boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_page        integer := greatest(1, coalesce(p_page, 1));
  v_size        integer := least(200, greatest(1, coalesce(p_page_size, 10)));
  v_offset      integer;
  v_actor       uuid := auth.uid();
  v_actor_role  text := nullif(lower(trim(coalesce(public.current_user_role(), ''))), '');
  v_role        text := nullif(lower(trim(coalesce(p_role, 'all'))), 'all');
  v_status      text := nullif(lower(trim(coalesce(p_status, 'all'))), 'all');
  v_state       text := nullif(trim(coalesce(p_state, 'all')), 'all');
  v_kyc         text := nullif(lower(trim(coalesce(p_kyc, 'all'))), 'all');
  v_range       text := nullif(lower(trim(coalesce(p_date_range, 'all'))), 'all');
  v_sort        text := lower(trim(coalesce(p_sort, 'newest')));
  v_search      text;
  v_pred        text := 'true';
  v_scope_pred  text := 'true';
  v_order_cols  text;
  v_order_in    text;
  v_order_out   text;
  v_sql         text;
  v_total       bigint := 0;
  v_rows        jsonb := '[]'::jsonb;
  v_summary     jsonb := NULL;
  v_supervisors jsonb := NULL;
  v_payload     jsonb;
  v_meta        jsonb;
  v_digits      text;
  v_phone       text;
  v_token       text;
  v_tokens      text[];
  v_token_pred  text[];
BEGIN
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

  IF v_actor_role = 'supervisor' THEN
    v_scope_pred := format(
      '((u.supervisor_id = %L OR EXISTS (SELECT 1 FROM public.user_supervisors us WHERE us.user_id = u.id AND us.supervisor_id = %L)) AND u.id <> %L)',
      v_actor::text, v_actor::text, v_actor::text
    );
  END IF;
  v_pred := v_pred || ' AND ' || v_scope_pred;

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
      v_pred := v_pred || $q$ AND u.aadhaar_number IS NOT NULL AND btrim(u.aadhaar_number) <> '' AND u.license_number IS NOT NULL AND btrim(u.license_number) <> ''$q$;
    ELSIF v_kyc = 'aadhaar_only' THEN
      v_pred := v_pred || $q$ AND u.aadhaar_number IS NOT NULL AND btrim(u.aadhaar_number) <> '' AND (u.license_number IS NULL OR btrim(u.license_number) = '')$q$;
    ELSIF v_kyc = 'license_only' THEN
      v_pred := v_pred || $q$ AND (u.aadhaar_number IS NULL OR btrim(u.aadhaar_number) = '') AND u.license_number IS NOT NULL AND btrim(u.license_number) <> ''$q$;
    ELSIF v_kyc = 'pending_kyc' THEN
      v_pred := v_pred || $q$ AND (u.aadhaar_number IS NULL OR btrim(u.aadhaar_number) = '' OR u.license_number IS NULL OR btrim(u.license_number) = '')$q$;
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
        IF length(v_phone) = 10 THEN
          v_pred := v_pred || format(
            ' AND (u.phone_normalized = %L OR u.phone ILIKE %L OR u.employee_id ILIKE %L',
            v_phone, '%' || v_phone || '%', '%' || v_digits || '%'
          );
        ELSE
          v_pred := v_pred || format(
            ' AND (u.phone ILIKE %L OR u.employee_id ILIKE %L',
            '%' || v_phone || '%', '%' || v_digits || '%'
          );
        END IF;
        IF length(v_digits) >= 4 THEN
          v_pred := v_pred || format(' OR u.aadhaar_number ILIKE %L', '%' || v_digits || '%');
        END IF;
        v_pred := v_pred || ')';
      ELSE
        v_pred := v_pred || format(' AND u.employee_id ILIKE %L', '%' || v_digits || '%');
      END IF;
    ELSIF position('@' IN v_search) > 0 THEN
      v_pred := v_pred || format(
        ' AND u.email ILIKE %L',
        '%' || replace(replace(replace(v_search, '\', '\\'), '%', '\%'), '_', '\_') || '%'
      );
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
  $q$, v_pred, v_order_in, v_size, v_offset, v_order_out);

  EXECUTE v_sql INTO v_payload;
  v_rows := coalesce(v_payload->'rows', '[]'::jsonb);
  v_total := coalesce((v_payload->>'total')::bigint, 0);

  IF v_page = 1 AND coalesce(p_include_meta, true) THEN
    IF v_actor_role = 'supervisor' THEN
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
          'supervisors', '[]'::jsonb
        )
      $q$, v_scope_pred);
    ELSE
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
    END IF;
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

GRANT EXECUTE ON FUNCTION public.get_users_directory(
  text, text, text, text, uuid, text, text, text, integer, integer, boolean
) TO authenticated;

-- ---------------------------------------------------------------------------
-- Fast single-hop bootstrap snapshot for UserEditModal opened from directory
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_user_edit_bootstrap(p_target_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller_id   uuid := auth.uid();
  v_caller_role text;
  v_target      RECORD;
  v_can_salary  boolean := false;
BEGIN
  IF v_caller_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required.');
  END IF;

  v_caller_role := lower(trim(coalesce(public.current_user_role(), '')));
  IF v_caller_role NOT IN ('super_admin', 'admin', 'manager', 'hr') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Permission denied.');
  END IF;

  SELECT u.*, sup.full_name AS supervisor_name
  INTO v_target
  FROM public.users u
  LEFT JOIN public.users sup ON sup.id = u.supervisor_id
  WHERE u.id = p_target_user_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'User not found.');
  END IF;

  IF v_caller_role <> 'super_admin' AND v_target.role = 'super_admin' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only Super Admins can edit Super Admin accounts.');
  END IF;

  v_can_salary := v_caller_role IN ('super_admin', 'admin', 'hr');

  RETURN jsonb_build_object(
    'success', true,
    'user', jsonb_build_object(
      'id', v_target.id,
      'employee_id', v_target.employee_id,
      'full_name', v_target.full_name,
      'email', v_target.email,
      'phone', v_target.phone,
      'role', v_target.role,
      'status', v_target.status,
      'street', v_target.street,
      'city', v_target.city,
      'district', v_target.district,
      'state', v_target.state,
      'state_id', v_target.state_id,
      'supervisor_id', v_target.supervisor_id,
      'supervisor_name', v_target.supervisor_name,
      'machine_category', v_target.machine_category,
      'monthly_salary', CASE WHEN v_can_salary THEN v_target.monthly_salary ELSE NULL END,
      'shift_start_time', v_target.shift_start_time,
      'shift_end_time', v_target.shift_end_time,
      'aadhaar_number', v_target.aadhaar_number,
      'license_number', v_target.license_number,
      'complete_profile', v_target.complete_profile
    )
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.get_user_edit_bootstrap(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- Atomic supervisor assignment (1 round trip for Web + Mobile, incl. manager)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assign_user_supervisor_atomic(
  p_target_user_id uuid,
  p_supervisor_ids uuid[] DEFAULT NULL::uuid[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller_id    uuid := auth.uid();
  v_caller_role  text;
  v_caller_name  text;
  v_caller_email text;
  v_target       RECORD;
  v_clean_ids    uuid[] := ARRAY[]::uuid[];
  v_valid_count  int := 0;
  v_primary_id   uuid := NULL;
  v_primary_name text := NULL;
BEGIN
  IF v_caller_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required.', 'code', 'UNAUTHENTICATED');
  END IF;

  v_caller_role := lower(trim(coalesce(public.current_user_role(), '')));
  IF v_caller_role NOT IN ('super_admin', 'admin', 'manager', 'hr') THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Permission denied. Only Super Admin, Admin, Manager, or HR can assign supervisors.',
      'code', 'FORBIDDEN'
    );
  END IF;

  IF p_target_user_id = v_caller_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'You cannot change your own supervisor assignment.', 'code', 'SELF_MUTATION');
  END IF;

  SELECT id, full_name, email, role, status, supervisor_id, employee_id
  INTO v_target
  FROM public.users
  WHERE id = p_target_user_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'User not found.', 'code', 'USER_NOT_FOUND');
  END IF;

  IF v_target.role <> 'operator' THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Only Operator accounts can be assigned a reporting supervisor.',
      'code', 'ROLE_NOT_SUPERVISED'
    );
  END IF;

  SELECT coalesce(array_agg(sid ORDER BY first_ord), ARRAY[]::uuid[])
  INTO v_clean_ids
  FROM (
    SELECT x AS sid, min(ord) AS first_ord
    FROM unnest(coalesce(p_supervisor_ids, ARRAY[]::uuid[])) WITH ORDINALITY AS t(x, ord)
    WHERE x IS NOT NULL AND x <> p_target_user_id
    GROUP BY x
  ) deduped;

  IF coalesce(array_length(v_clean_ids, 1), 0) > 0 THEN
    SELECT count(*)
    INTO v_valid_count
    FROM public.users
    WHERE id = ANY(v_clean_ids)
      AND status = 'active'
      AND role IN ('supervisor', 'manager', 'admin', 'super_admin');

    IF v_valid_count <> array_length(v_clean_ids, 1) THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'One or more selected supervisors are inactive or ineligible.',
        'code', 'INVALID_SUPERVISOR'
      );
    END IF;

    v_primary_id := v_clean_ids[1];
    SELECT full_name INTO v_primary_name FROM public.users WHERE id = v_primary_id;
  END IF;

  SELECT full_name, email INTO v_caller_name, v_caller_email
  FROM public.users
  WHERE id = v_caller_id;

  UPDATE public.users
  SET supervisor_id = v_primary_id,
      updated_at = NOW()
  WHERE id = p_target_user_id;

  DELETE FROM public.user_supervisors
  WHERE user_id = p_target_user_id;

  IF coalesce(array_length(v_clean_ids, 1), 0) > 0 THEN
    INSERT INTO public.user_supervisors (user_id, supervisor_id)
    SELECT p_target_user_id, sid
    FROM unnest(v_clean_ids) AS sid
    ON CONFLICT (user_id, supervisor_id) DO NOTHING;
  END IF;

  INSERT INTO public.audit_logs (
    user_id,
    action,
    entity_type,
    entity_id,
    details,
    metadata,
    created_at
  ) VALUES (
    v_caller_id,
    CASE WHEN v_primary_id IS NULL THEN 'user.supervisor_unassigned' ELSE 'user.supervisor_assigned' END,
    'user',
    p_target_user_id::text,
    to_jsonb(
      CASE
        WHEN v_primary_id IS NULL THEN format('Supervisor removed from %s by %s', v_target.full_name, coalesce(v_caller_name, 'Admin'))
        ELSE format('Supervisor %s assigned to %s by %s', coalesce(v_primary_name, v_primary_id::text), v_target.full_name, coalesce(v_caller_name, 'Admin'))
      END
    ),
    jsonb_build_object(
      'target_user_id', p_target_user_id,
      'target_user_name', v_target.full_name,
      'target_employee_id', v_target.employee_id,
      'previous_supervisor_id', v_target.supervisor_id,
      'supervisor_id', v_primary_id,
      'supervisor_name', v_primary_name,
      'supervisor_ids', to_jsonb(v_clean_ids),
      'performed_by_id', v_caller_id,
      'performed_by_name', v_caller_name,
      'performed_by_email', v_caller_email,
      'performed_by_role', v_caller_role
    ),
    NOW()
  );

  RETURN jsonb_build_object(
    'success', true,
    'supervisor_id', v_primary_id,
    'supervisor_name', v_primary_name,
    'supervisor_ids', to_jsonb(v_clean_ids),
    'message', CASE
      WHEN v_primary_id IS NULL THEN format('Supervisor assignment cleared for %s.', v_target.full_name)
      ELSE format('%s assigned as supervisor to %s.', coalesce(v_primary_name, 'Supervisor'), v_target.full_name)
    END
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.assign_user_supervisor_atomic(uuid, uuid[]) TO authenticated;

-- ---------------------------------------------------------------------------
-- Atomic admin user profile edit (works cleanly for super_admin/admin/manager/hr)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_user_admin_atomic(
  p_target_user_id uuid,
  p_full_name text,
  p_phone text,
  p_role text DEFAULT NULL::text,
  p_status text DEFAULT NULL::text,
  p_street text DEFAULT NULL::text,
  p_city text DEFAULT NULL::text,
  p_district text DEFAULT NULL::text,
  p_state text DEFAULT NULL::text,
  p_state_id smallint DEFAULT NULL::smallint,
  p_supervisor_id uuid DEFAULT NULL::uuid,
  p_clear_supervisor boolean DEFAULT false,
  p_machine_category text DEFAULT NULL::text,
  p_monthly_salary numeric DEFAULT NULL::numeric,
  p_clear_salary boolean DEFAULT false,
  p_shift_start_time time without time zone DEFAULT NULL::time without time zone,
  p_shift_end_time time without time zone DEFAULT NULL::time without time zone,
  p_aadhaar_number text DEFAULT NULL::text,
  p_clear_aadhaar boolean DEFAULT false,
  p_license_number text DEFAULT NULL::text,
  p_clear_license boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller_id              uuid := auth.uid();
  v_caller_role            text;
  v_caller_name            text;
  v_caller_email           text;
  v_target                 RECORD;
  v_full_name              text;
  v_phone                  text;
  v_phone_norm             text;
  v_final_role             text;
  v_final_status           text;
  v_street                 text;
  v_city                   text;
  v_district               text;
  v_state                  text;
  v_aadhaar                text;
  v_aadhaar_digits         text;
  v_license                text;
  v_final_salary           numeric;
  v_final_machine_category text;
  v_final_supervisor_id    uuid;
  v_supervisor_name        text := NULL;
  v_complete_profile       boolean := false;
BEGIN
  IF v_caller_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required.', 'code', 'UNAUTHENTICATED');
  END IF;

  v_caller_role := lower(trim(coalesce(public.current_user_role(), '')));
  IF v_caller_role NOT IN ('super_admin', 'admin', 'manager', 'hr') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Permission denied. Insufficient privileges to edit user profiles.', 'code', 'FORBIDDEN');
  END IF;

  SELECT * INTO v_target FROM public.users WHERE id = p_target_user_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'User not found.', 'code', 'USER_NOT_FOUND');
  END IF;

  IF v_caller_role <> 'super_admin' AND v_target.role = 'super_admin' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only Super Admins can edit Super Admin accounts.', 'code', 'SUPER_ADMIN_PROTECTED');
  END IF;

  IF v_caller_role IN ('manager', 'hr') AND v_target.role IN ('admin', 'super_admin') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Permission denied. Managers and HR cannot modify Administrator accounts.', 'code', 'FORBIDDEN');
  END IF;

  v_final_role := COALESCE(NULLIF(lower(btrim(p_role)), ''), v_target.role);
  IF v_final_role NOT IN ('super_admin', 'admin', 'manager', 'supervisor', 'hr', 'operator') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid role specified.', 'code', 'INVALID_ROLE');
  END IF;

  IF v_final_role IS DISTINCT FROM v_target.role THEN
    IF v_caller_role NOT IN ('super_admin', 'admin') THEN
      RETURN jsonb_build_object('success', false, 'error', 'Only Super Admins and Admins can change user roles.', 'code', 'FORBIDDEN');
    END IF;
    IF p_target_user_id = v_caller_id THEN
      RETURN jsonb_build_object('success', false, 'error', 'You cannot change your own role.', 'code', 'SELF_MUTATION');
    END IF;
    IF v_caller_role <> 'super_admin' AND v_final_role = 'super_admin' THEN
      RETURN jsonb_build_object('success', false, 'error', 'Only Super Admins can promote an account to Super Admin.', 'code', 'SUPER_ADMIN_PROTECTED');
    END IF;
  END IF;

  v_final_status := COALESCE(NULLIF(lower(btrim(p_status)), ''), v_target.status);
  IF v_final_status NOT IN ('active', 'inactive', 'pending') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid status specified.', 'code', 'INVALID_STATUS');
  END IF;

  IF v_final_status IS DISTINCT FROM v_target.status THEN
    IF v_caller_role NOT IN ('super_admin', 'admin', 'hr') THEN
      RETURN jsonb_build_object('success', false, 'error', 'Permission denied. Only Super Admin, Admin, or HR can change account status.', 'code', 'FORBIDDEN');
    END IF;
    IF p_target_user_id = v_caller_id THEN
      RETURN jsonb_build_object('success', false, 'error', 'You cannot change your own account status.', 'code', 'SELF_MUTATION');
    END IF;
  END IF;

  v_full_name := NULLIF(btrim(coalesce(p_full_name, '')), '');
  IF v_full_name IS NULL OR length(v_full_name) < 2 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Full name must be at least 2 characters.', 'code', 'VALIDATION_ERROR');
  END IF;

  v_phone := coalesce(NULLIF(btrim(p_phone), ''), '');
  v_phone_norm := public.extract_normalized_phone(v_phone);
  IF v_phone_norm IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Please enter a valid 10-digit mobile phone number.', 'code', 'VALIDATION_ERROR');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.users
    WHERE id <> p_target_user_id AND phone_normalized = v_phone_norm
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Another user already exists with this phone number.', 'code', 'DUPLICATE_PHONE');
  END IF;

  IF coalesce(p_clear_aadhaar, false) THEN
    v_aadhaar := NULL;
  ELSIF NULLIF(btrim(coalesce(p_aadhaar_number, '')), '') IS NOT NULL THEN
    v_aadhaar := btrim(p_aadhaar_number);
  ELSE
    v_aadhaar := v_target.aadhaar_number;
  END IF;

  IF v_aadhaar IS NOT NULL THEN
    v_aadhaar_digits := regexp_replace(v_aadhaar, '\s+', '', 'g');
    IF v_aadhaar_digits !~ '^\d{12}$' THEN
      RETURN jsonb_build_object('success', false, 'error', 'Aadhaar number must contain exactly 12 digits.', 'code', 'VALIDATION_ERROR');
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.users
      WHERE id <> p_target_user_id
        AND aadhaar_number IS NOT NULL
        AND regexp_replace(aadhaar_number, '\s+', '', 'g') = v_aadhaar_digits
    ) THEN
      RETURN jsonb_build_object('success', false, 'error', 'Another user already exists with this Aadhaar number.', 'code', 'DUPLICATE_AADHAAR');
    END IF;
  END IF;

  IF coalesce(p_clear_license, false) THEN
    v_license := NULL;
  ELSIF NULLIF(upper(btrim(coalesce(p_license_number, ''))), '') IS NOT NULL THEN
    v_license := upper(btrim(p_license_number));
  ELSE
    v_license := v_target.license_number;
  END IF;

  IF v_license IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.users
      WHERE id <> p_target_user_id
        AND license_number IS NOT NULL
        AND upper(btrim(license_number)) = upper(btrim(v_license))
    ) THEN
      RETURN jsonb_build_object('success', false, 'error', 'Another user already exists with this driving licence number.', 'code', 'DUPLICATE_LICENSE');
    END IF;
  END IF;

  IF v_caller_role IN ('super_admin', 'admin', 'hr') THEN
    IF coalesce(p_clear_salary, false) THEN
      v_final_salary := NULL;
    ELSIF p_monthly_salary IS NOT NULL AND p_monthly_salary >= 0 THEN
      v_final_salary := p_monthly_salary;
    ELSE
      v_final_salary := v_target.monthly_salary;
    END IF;
  ELSE
    v_final_salary := v_target.monthly_salary;
  END IF;

  v_street := coalesce(NULLIF(btrim(p_street), ''), v_target.street);
  v_city := coalesce(NULLIF(btrim(p_city), ''), v_target.city);
  v_district := coalesce(NULLIF(btrim(p_district), ''), v_target.district);
  v_state := coalesce(NULLIF(btrim(p_state), ''), v_target.state);

  IF v_final_role <> 'operator' THEN
    v_final_machine_category := NULL;
    v_final_supervisor_id := NULL;
  ELSE
    v_final_machine_category := coalesce(NULLIF(btrim(p_machine_category), ''), v_target.machine_category);
    IF coalesce(p_clear_supervisor, false) THEN
      v_final_supervisor_id := NULL;
    ELSIF p_supervisor_id IS NOT NULL THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.users
        WHERE id = p_supervisor_id
          AND status = 'active'
          AND role IN ('supervisor', 'manager', 'admin', 'super_admin')
          AND id <> p_target_user_id
      ) THEN
        RETURN jsonb_build_object('success', false, 'error', 'Selected supervisor is invalid or inactive.', 'code', 'INVALID_SUPERVISOR');
      END IF;
      v_final_supervisor_id := p_supervisor_id;
    ELSE
      v_final_supervisor_id := v_target.supervisor_id;
    END IF;
  END IF;

  v_complete_profile := (
    btrim(v_full_name) <> ''
    AND btrim(v_phone) <> ''
    AND btrim(v_city) <> ''
    AND btrim(v_district) <> ''
    AND btrim(v_state) <> ''
    AND v_street IS NOT NULL
    AND v_aadhaar IS NOT NULL
    AND (v_final_role <> 'operator' OR v_final_machine_category IS NOT NULL)
  );

  SELECT full_name, email INTO v_caller_name, v_caller_email
  FROM public.users WHERE id = v_caller_id;

  UPDATE public.users
  SET full_name = v_full_name,
      phone = v_phone,
      role = v_final_role,
      status = v_final_status,
      street = v_street,
      city = v_city,
      district = v_district,
      state = v_state,
      state_id = coalesce(p_state_id, v_target.state_id),
      supervisor_id = v_final_supervisor_id,
      machine_category = v_final_machine_category,
      monthly_salary = v_final_salary,
      shift_start_time = coalesce(p_shift_start_time, v_target.shift_start_time),
      shift_end_time = coalesce(p_shift_end_time, v_target.shift_end_time),
      aadhaar_number = v_aadhaar,
      license_number = v_license,
      complete_profile = v_complete_profile,
      updated_at = NOW()
  WHERE id = p_target_user_id;

  IF v_final_role <> 'operator' OR coalesce(p_clear_supervisor, false) THEN
    DELETE FROM public.user_supervisors WHERE user_id = p_target_user_id;
  ELSIF p_supervisor_id IS NOT NULL AND p_supervisor_id IS DISTINCT FROM v_target.supervisor_id THEN
    DELETE FROM public.user_supervisors WHERE user_id = p_target_user_id;
    INSERT INTO public.user_supervisors (user_id, supervisor_id)
    VALUES (p_target_user_id, p_supervisor_id)
    ON CONFLICT (user_id, supervisor_id) DO NOTHING;
  END IF;

  IF v_target.status <> 'inactive' AND v_final_status = 'inactive' THEN
    UPDATE public.operator_machine_assignments
    SET is_active = false,
        ended_at = NOW(),
        ended_by = v_caller_id,
        end_reason = 'removed',
        updated_at = NOW()
    WHERE operator_id = p_target_user_id AND is_active = true;

    UPDATE public.machines
    SET operator_ids = array_remove(operator_ids, p_target_user_id),
        current_operator_id = CASE WHEN current_operator_id = p_target_user_id THEN NULL ELSE current_operator_id END,
        updated_at = NOW()
    WHERE p_target_user_id = ANY(operator_ids) OR current_operator_id = p_target_user_id;

    UPDATE public.machines
    SET supervisor_ids = array_remove(supervisor_ids, p_target_user_id),
        current_supervisor_id = CASE WHEN current_supervisor_id = p_target_user_id THEN NULL ELSE current_supervisor_id END,
        updated_at = NOW()
    WHERE p_target_user_id = ANY(supervisor_ids) OR current_supervisor_id = p_target_user_id;
  END IF;

  IF v_final_supervisor_id IS NOT NULL THEN
    SELECT full_name INTO v_supervisor_name FROM public.users WHERE id = v_final_supervisor_id;
  END IF;

  INSERT INTO public.audit_logs (
    user_id,
    action,
    entity_type,
    entity_id,
    details,
    metadata,
    created_at
  ) VALUES (
    v_caller_id,
    'user.updated',
    'user',
    p_target_user_id::text,
    to_jsonb(format('User %s (%s) updated by %s', v_full_name, v_final_role, coalesce(v_caller_name, 'Admin'))),
    jsonb_build_object(
      'target_user_id', p_target_user_id,
      'target_user_name', v_full_name,
      'target_user_email', v_target.email,
      'old_role', v_target.role,
      'new_role', v_final_role,
      'old_status', v_target.status,
      'new_status', v_final_status,
      'supervisor_id', v_final_supervisor_id,
      'performed_by_id', v_caller_id,
      'performed_by_name', v_caller_name,
      'performed_by_email', v_caller_email,
      'performed_by_role', v_caller_role
    ),
    NOW()
  );

  RETURN jsonb_build_object(
    'success', true,
    'message', format('User %s updated successfully.', v_full_name),
    'user', jsonb_build_object(
      'id', p_target_user_id,
      'employee_id', v_target.employee_id,
      'full_name', v_full_name,
      'email', v_target.email,
      'phone', v_phone,
      'role', v_final_role,
      'status', v_final_status,
      'street', v_street,
      'city', v_city,
      'district', v_district,
      'state', v_state,
      'state_id', coalesce(p_state_id, v_target.state_id),
      'supervisor_id', v_final_supervisor_id,
      'supervisor_name', v_supervisor_name,
      'machine_category', v_final_machine_category,
      'monthly_salary', CASE WHEN v_caller_role IN ('super_admin', 'admin', 'hr') THEN v_final_salary ELSE NULL END,
      'shift_start_time', coalesce(p_shift_start_time, v_target.shift_start_time),
      'shift_end_time', coalesce(p_shift_end_time, v_target.shift_end_time),
      'complete_profile', v_complete_profile,
      'has_aadhaar', (v_aadhaar IS NOT NULL),
      'has_license', (v_license IS NOT NULL)
    )
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.update_user_admin_atomic(
  uuid, text, text, text, text, text, text, text, text, smallint, uuid, boolean, text, numeric, boolean, time without time zone, time without time zone, text, boolean, text, boolean
) TO authenticated;
