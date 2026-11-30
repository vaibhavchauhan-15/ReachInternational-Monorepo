-- Rollback for Migration 251
-- Reverts save_machine_roster_on_date_atomic and assign_operator_machine_on_date_atomic to Migration 229 & 250 baseline

-- Reload schema cache
NOTIFY pgrst, 'reload schema';
