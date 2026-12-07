-- =============================================================================
-- Rollback Migration 281: Drop refresh_machine_assigned_operators helper
-- =============================================================================
BEGIN;

DROP FUNCTION IF EXISTS public.refresh_machine_assigned_operators(uuid);

DELETE FROM supabase_migrations.schema_migrations
WHERE version = '281';

COMMIT;
