-- ------------------------------------------------------------------------------
-- Migration 247: Enhance notification_list RPC with total_count
-- Enables in-app inbox tabs to display responsive unread and total counts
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

  -- 1. Compute unread_count in the same round-trip (capped at 100)
  SELECT count(*)::int
  INTO v_unread_count
  FROM (
    SELECT 1 FROM public.notifications
    WHERE user_id = v_user_id
      AND read_at IS NULL
      AND (expires_at IS NULL OR expires_at > now())
    LIMIT 100
  ) sub;

  -- 2. Compute total_count in the same round-trip (capped at 100)
  SELECT count(*)::int
  INTO v_total_count
  FROM (
    SELECT 1 FROM public.notifications
    WHERE user_id = v_user_id
      AND (expires_at IS NULL OR expires_at > now())
    LIMIT 100
  ) sub;

  -- 3. Keyset fetch (v_limit + 1 rows to detect has_more)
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
    EXISTS (SELECT 1 FROM counted WHERE rn > v_limit)
  INTO v_items, v_has_more
  FROM counted c;

  -- Keyset cursor resolution from row at index v_limit
  IF v_has_more THEN
    SELECT c2.created_at, c2.id
    INTO v_last_created_at, v_last_id
    FROM (
      SELECT
        n2.id,
        n2.created_at,
        ROW_NUMBER() OVER (ORDER BY n2.created_at DESC, n2.id DESC) as rn
      FROM public.notifications n2
      WHERE n2.user_id = v_user_id
        AND (n2.expires_at IS NULL OR n2.expires_at > now())
        AND (
          p_filter = 'all'
          OR (p_filter = 'unread' AND n2.read_at IS NULL)
        )
        AND (
          p_cursor_created_at IS NULL
          OR (n2.created_at, n2.id) < (p_cursor_created_at, p_cursor_id)
        )
      LIMIT (v_limit + 1)
    ) c2
    WHERE c2.rn = v_limit;

    IF v_last_created_at IS NOT NULL AND v_last_id IS NOT NULL THEN
      v_next_cursor := jsonb_build_object(
        'created_at', v_last_created_at,
        'id', v_last_id
      );
    END IF;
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

GRANT EXECUTE ON FUNCTION public.notification_list(timestamptz, uuid, integer, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.notification_list(timestamptz, uuid, integer, text, uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
