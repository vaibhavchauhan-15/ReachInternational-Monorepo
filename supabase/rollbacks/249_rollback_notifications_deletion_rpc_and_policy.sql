-- ==============================================================================
-- Rollback Migration 249: Notification Deletion RPC and RLS Policy
-- ==============================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.notification_delete(uuid[], uuid);
DROP POLICY IF EXISTS notifications_delete_own ON public.notifications;

NOTIFY pgrst, 'reload schema';

COMMIT;
