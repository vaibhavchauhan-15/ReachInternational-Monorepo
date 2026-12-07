-- =============================================================================
-- Rollback 274: Revert Client Machine Allocation Model & Matrix Enforcement
-- =============================================================================

BEGIN;

DROP TRIGGER IF EXISTS trg_enforce_operator_client_matrix ON public.machine_hour_logs;
DROP FUNCTION IF EXISTS public.trg_fn_enforce_operator_client_matrix();
DROP FUNCTION IF EXISTS public.get_client_detail_overview(uuid);
DROP FUNCTION IF EXISTS public.set_client_operating_model(uuid, text, text);

DROP INDEX IF EXISTS public.idx_coa_operator_valid_range;
DROP INDEX IF EXISTS public.idx_machines_client_rented_active;
DROP INDEX IF EXISTS public.idx_clients_operating_model;

ALTER TABLE public.clients DROP CONSTRAINT IF EXISTS clients_machine_type_check;
ALTER TABLE public.clients DROP COLUMN IF EXISTS machine_type;

COMMIT;
