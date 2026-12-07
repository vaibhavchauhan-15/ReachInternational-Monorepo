-- =============================================================================
-- Rollback 278: Revert Single-Client-Per-Operator Triggers & RPC Overloads
-- =============================================================================
-- NOTE: Does not un-close historical rows resolved during migration 278.
-- Restores trigger and RPC signatures from Migration 274/275 era.
-- =============================================================================

BEGIN;

DROP TRIGGER IF EXISTS trg_enforce_single_client_per_operator_oma ON public.operator_machine_assignments;
DROP FUNCTION IF EXISTS public.enforce_single_client_per_operator_oma();

DROP TRIGGER IF EXISTS trg_reconcile_machine_operators_on_client_change ON public.machines;
DROP FUNCTION IF EXISTS public.reconcile_machine_operators_on_client_change();

DROP FUNCTION IF EXISTS public.relieve_operator_other_clients_atomic(uuid, uuid, text, date, uuid);
DROP FUNCTION IF EXISTS public.get_operator_other_client_conflict(uuid, uuid, date);

DROP FUNCTION IF EXISTS public.assign_client_operator_atomic(uuid, uuid, text, time, time, uuid, text, boolean);
DROP FUNCTION IF EXISTS public.assign_operator_machine_on_date_atomic(uuid, uuid, time, time, uuid, time, time, text, text, date, boolean);
DROP FUNCTION IF EXISTS public.save_machine_roster_on_date_atomic(uuid, jsonb, uuid[], boolean, uuid, date, boolean);

COMMIT;
