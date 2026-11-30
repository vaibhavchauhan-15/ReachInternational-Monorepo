-- ==============================================================================
-- Rollback Migration 248: Revert Notifications Inbox Expiration & Real Counts
-- Target Database: Reach International Dev (vlmxciuogczumumrwyot)
-- ==============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.trg_sync_notification_route()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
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

  IF NEW.expires_at IS NULL THEN
    NEW.expires_at := NEW.created_at + (COALESCE(NEW.ttl_seconds, 86400) || ' seconds')::interval;
  END IF;

  RETURN NEW;
END;
$$;

COMMIT;
