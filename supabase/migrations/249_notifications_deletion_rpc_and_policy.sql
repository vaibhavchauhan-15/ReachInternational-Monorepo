-- ==============================================================================
-- Migration 249: Notification Deletion RPC and RLS Policy
-- Target Database: Reach International Dev (vlmxciuogczumumrwyot)
-- Description:
-- 1. Adds RLS DELETE policy on public.notifications allowing authenticated users
--    to delete their own notifications.
-- 2. Adds hardened public.notification_delete RPC supporting single or batch deletion
--    with ownership enforcement.
-- ==============================================================================

BEGIN;

-- 1. RLS DELETE policy for notifications
DROP POLICY IF EXISTS notifications_delete_own ON public.notifications;

CREATE POLICY notifications_delete_own
  ON public.notifications
  FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

-- 2. Hardened public.notification_delete RPC
CREATE OR REPLACE FUNCTION public.notification_delete(
  p_notification_ids uuid[],
  p_user_id uuid DEFAULT NULL::uuid
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid;
  v_deleted int := 0;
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

  IF p_notification_ids IS NULL OR array_length(p_notification_ids, 1) IS NULL THEN
    RETURN 0;
  END IF;

  IF array_length(p_notification_ids, 1) > 100 THEN
    RAISE EXCEPTION 'Cannot delete more than 100 notifications in a single batch.'
      USING ERRCODE = '22023';
  END IF;

  WITH del AS (
    DELETE FROM public.notifications
     WHERE id = ANY(p_notification_ids)
       AND user_id = v_user_id
    RETURNING id
  )
  SELECT count(*)::int INTO v_deleted FROM del;

  RETURN v_deleted;
END;
$$;

GRANT EXECUTE ON FUNCTION public.notification_delete(uuid[], uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.notification_delete(uuid[], uuid) TO service_role;

COMMIT;
