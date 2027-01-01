-- ==============================================================================
-- Migration 248: Fix Notifications Inbox Expiration & Real Counts
-- Target Database: Reach International Dev (vlmxciuogczumumrwyot)
-- Description:
-- 1. Updates trg_sync_notification_route() to stop defaulting NEW.expires_at to 24h
--    (which erroneously caused all inbox notifications older than 24h to disappear).
-- 2. Resets erroneous 24h expires_at timestamps on public.notifications to NULL.
-- 3. Hardens notification_unread_count to return the exact un-capped unread count.
-- 4. Hardens notification_list to return exact un-capped unread_count and total_count,
--    fetch all inbox items via keyset pagination without 24h expiration, and optimizes
--    cursor resolution in a single pass.
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. Update trg_sync_notification_route Trigger Function
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_sync_notification_route()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  -- If route_key is provided but deep_link is missing, generate canonical deep_link
  IF NEW.route_key IS NOT NULL AND NEW.deep_link IS NULL THEN
    IF NEW.route_key = 'operations' AND NEW.route_params ? 'date' THEN
      NEW.deep_link := '/operations?date=' || (NEW.route_params->>'date');
    ELSIF NEW.route_key = 'machines' AND NEW.route_params ? 'id' THEN
      NEW.deep_link := '/machines?id=' || (NEW.route_params->>'id');
    ELSIF NEW.route_key = 'users' AND NEW.route_params ? 'id' THEN
      NEW.deep_link := '/users/' || (NEW.route_params->>'id');
    ELSIF NEW.route_key = 'rfq' THEN
      NEW.deep_link := '/admin/sales/rfq';
    ELSE
      NEW.deep_link := '/' || NEW.route_key;
    END IF;
  -- If deep_link is provided but route_key is missing, infer route_key and route_params
  ELSIF NEW.deep_link IS NOT NULL AND NEW.route_key IS NULL THEN
    IF NEW.deep_link ~ '^/operations' THEN
      NEW.route_key := 'operations';
      IF NEW.deep_link ~ 'date=([0-9-]+)' THEN
        NEW.route_params := jsonb_build_object('date', substring(NEW.deep_link from 'date=([0-9-]+)'));
      END IF;
    ELSIF NEW.deep_link ~ '^/machines' THEN
      NEW.route_key := 'machines';
      IF NEW.deep_link ~ 'id=([0-9a-fA-F-]+)' THEN
        NEW.route_params := jsonb_build_object('id', substring(NEW.deep_link from 'id=([0-9a-fA-F-]+)'));
      END IF;
    ELSIF NEW.deep_link ~ '^/users' THEN
      NEW.route_key := 'users';
      IF NEW.deep_link ~ 'id=([0-9a-fA-F-]+)' THEN
        NEW.route_params := jsonb_build_object('id', substring(NEW.deep_link from 'id=([0-9a-fA-F-]+)'));
      END IF;
    ELSIF NEW.deep_link ~ '^/approvals' THEN
      NEW.route_key := 'approvals';
    ELSIF NEW.deep_link ~ '^/payroll' THEN
      NEW.route_key := 'payroll';
    ELSIF NEW.deep_link ~ '^/attendance' THEN
      NEW.route_key := 'attendance';
    ELSIF NEW.deep_link ~ '^/admin/sales/rfq' THEN
      NEW.route_key := 'rfq';
    ELSE
      NEW.route_key := 'dashboard';
    END IF;
  END IF;

  -- Note: Do NOT default NEW.expires_at to 24h. In-app inbox notifications
  -- must remain accessible until dismissed, marked read, or pruned by retention policy.
  RETURN NEW;
END;
$$;

-- ------------------------------------------------------------------------------
-- 2. Clear Erroneous 24h Expiration Timestamps on Existing Notifications
-- ------------------------------------------------------------------------------
UPDATE public.notifications
   SET expires_at = NULL
 WHERE expires_at IS NOT NULL;

-- ------------------------------------------------------------------------------
-- 3. Hardened & Exact notification_unread_count RPC
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notification_unread_count(
  p_user_id uuid DEFAULT NULL::uuid
)
RETURNS integer
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_user_id uuid;
  v_count int := 0;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    IF current_setting('role', true) IN ('service_role', 'postgres')
       OR current_user = 'postgres' THEN
      v_user_id := p_user_id;
      IF v_user_id IS NULL THEN
        RETURN 0;
      END IF;
    ELSE
      RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
    END IF;
  END IF;

  SELECT count(*)::int
  INTO v_count
  FROM public.notifications
  WHERE user_id = v_user_id
    AND read_at IS NULL
    AND (expires_at IS NULL OR expires_at > now());

  RETURN v_count;
END;
$$;

-- ------------------------------------------------------------------------------
-- 4. Hardened, Optimized Keyset Pagination notification_list RPC
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notification_list(
  p_cursor_created_at timestamptz DEFAULT NULL,
  p_cursor_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 20,
  p_filter text DEFAULT 'all',
  p_user_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid;
  v_limit int;
  v_unread_count int := 0;
  v_total_count int := 0;
  v_items jsonb := '[]'::jsonb;
  v_next_cursor jsonb := NULL;
  v_has_more boolean := false;
  v_last_created_at timestamptz;
  v_last_id uuid;
BEGIN
  -- Strict caller resolution: authenticated users ALWAYS evaluate to auth.uid()
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    IF current_setting('role', true) IN ('service_role', 'postgres')
       OR current_user = 'postgres' THEN
      v_user_id := p_user_id;
      IF v_user_id IS NULL THEN
        SELECT id INTO v_user_id FROM public.users WHERE status = 'active' ORDER BY created_at LIMIT 1;
      END IF;
    ELSE
      RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
    END IF;
  END IF;

  v_limit := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 50);

  -- 1. Compute exact unread_count (no LIMIT 100 cap)
  SELECT count(*)::int
  INTO v_unread_count
  FROM public.notifications
  WHERE user_id = v_user_id
    AND read_at IS NULL
    AND (expires_at IS NULL OR expires_at > now());

  -- 2. Compute exact total_count (no LIMIT 100 cap)
  SELECT count(*)::int
  INTO v_total_count
  FROM public.notifications
  WHERE user_id = v_user_id
    AND (expires_at IS NULL OR expires_at > now());

  -- 3. Keyset fetch (v_limit + 1 rows to detect has_more and cursor in a single pass)
  WITH filtered AS (
    SELECT
      n.id,
      n.title,
      COALESCE(n.body, n.message) AS body,
      n.category,
      n.priority,
      n.severity,
      (n.read_at IS NOT NULL) AS is_read,
      n.read_at,
      n.created_at,
      n.route_key,
      n.route_params,
      n.deep_link,
      n.metadata
    FROM public.notifications n
    WHERE n.user_id = v_user_id
      AND (n.expires_at IS NULL OR n.expires_at > now())
      AND (
        p_filter = 'all'
        OR (p_filter = 'unread' AND n.read_at IS NULL)
      )
      AND (
        p_cursor_created_at IS NULL
        OR (n.created_at, n.id) < (p_cursor_created_at, p_cursor_id)
      )
    ORDER BY n.created_at DESC, n.id DESC
    LIMIT (v_limit + 1)
  ),
  counted AS (
    SELECT f.*, ROW_NUMBER() OVER () as rn
    FROM filtered f
  )
  SELECT
    COALESCE(jsonb_agg(
      jsonb_build_object(
        'id', c.id,
        'title', c.title,
        'body', c.body,
        'category', c.category,
        'priority', c.priority,
        'severity', c.severity,
        'is_read', c.is_read,
        'read_at', c.read_at,
        'created_at', c.created_at,
        'route_key', c.route_key,
        'route_params', c.route_params,
        'deep_link', c.deep_link,
        'metadata', c.metadata
      )
    ) FILTER (WHERE c.rn <= v_limit), '[]'::jsonb),
    EXISTS (SELECT 1 FROM counted WHERE rn > v_limit),
    MAX(c.created_at) FILTER (WHERE c.rn = v_limit),
    (MAX(c.id::text) FILTER (WHERE c.rn = v_limit))::uuid
  INTO v_items, v_has_more, v_last_created_at, v_last_id
  FROM counted c;

  IF v_has_more AND v_last_created_at IS NOT NULL AND v_last_id IS NOT NULL THEN
    v_next_cursor := jsonb_build_object(
      'created_at', v_last_created_at,
      'id', v_last_id
    );
  END IF;

  RETURN jsonb_build_object(
    'items', v_items,
    'next_cursor', v_next_cursor,
    'has_more', v_has_more,
    'unread_count', v_unread_count,
    'total_count', v_total_count
  );
END;
$$;

COMMIT;
