# Database Map — Supabase PostgreSQL Schema

## Schema & Tables Overview

### 1. `users` (User Profiles — mirrors auth.users)
- `id` (uuid, PK, references `auth.users`)
- `full_name` (text, NOT NULL)
- `phone` (text, NOT NULL)
- `email` (text, NOT NULL, case-insensitive unique index `lower(btrim(email))`)
- `role` (text: `super_admin`, `admin`, `manager`, `supervisor`, `hr`, `operator`)
- `status` (text: `active`, `inactive`, `pending`)
- `city` (text, NOT NULL, default '')
- `district` (text, NOT NULL, default '')
- `state` (text, NOT NULL, default '')
- `state_id` (smallint, FK `states.id`)
- `street` (text, nullable — canonical address field)
- `shift_start_time` (time without time zone, nullable)
- `shift_end_time` (time without time zone, nullable)
- `supervisor_id` (uuid, nullable, FK `users.id` — primary designated supervisor)
- `monthly_salary` (numeric(10, 2), mandatory >= 0 for `role = 'operator'`)
- `daily_rate` (numeric(10, 2), default 0)
- `ot_hourly_rate` (numeric(10, 2), default 0)
- `complete_profile` (boolean, NOT NULL, default false)
- `aadhaar_number` (text, nullable, B-tree index)
- `license_number` (text, nullable, B-tree index)
- `created_at` (timestamptz, default now())
- `updated_at` (timestamptz, default now())

### 1b. `user_supervisors` (Relational Supervisor Junction Table)
- `user_id` (uuid, FK `users.id` ON DELETE CASCADE)
- `supervisor_id` (uuid, FK `users.id` ON DELETE CASCADE)
- `created_at` (timestamptz, default now())
- PRIMARY KEY (`user_id`, `supervisor_id`)
- Indexes: `idx_user_supervisors_user_id`, `idx_user_supervisors_supervisor_id`
- RLS: Authenticated users can view their own supervisor mappings; supervisors can view their assigned operators; admins/managers have full access.

### 2. `machines` (Industrial Machine Inventory)
- `id` (uuid, PK)
- `machine_code` (text, unique, NOT NULL)
- `machine_name` (text, NOT NULL)
- `model` (text)
- `customer_name` (text, NOT NULL)
- `customer_mobile` (text, NOT NULL)
- `customer_email` (text) — Added in migration 006 for email notifications
- `customer_address` (text)
- `city` (text, NOT NULL)
- `state` (text, NOT NULL)
- `engineer_id` (uuid, FK `users.id`)
- `last_service_date` (date)
- `next_service_due_date` (date, NOT NULL)
- `service_interval_days` (int, default 90)
- `status` (text: `active`, `inactive`)
- `notes` (text)
- `created_by` (uuid, FK `users.id`)
- `created_at` (timestamptz)
- `updated_at` (timestamptz)

### 3. `service_records` (Maintenance & Service Logs)
- `id` (uuid, PK)
- `machine_id` (uuid, FK `machines.id`)
- `engineer_id` (uuid, FK `users.id`)
- `service_date` (date, NOT NULL)
- `notes` (text)
- `photo_urls` (text[])
- `next_service_due_date` (date)
- `created_at` (timestamptz)

### 4. `notifications` (Notification Logs)
- `id` (uuid, PK)
- `machine_id` (uuid, FK `machines.id`, **nullable since migration 008** — summary emails are not machine-bound)
- `recipient_id` (uuid, FK `users.id`)
- `alert_type` (text: `today`, `tomorrow`, `overdue`, `new_machine`, `machine_updated`, `machine_deleted`, `excel_import`, `system_error`, `reminder_failed`, `daily_summary`, `engineer_summary`, `weekly_report`, `monthly_report`) — `engineer_summary` added in migration 008
- `alert_date` (date)
- `channel` (text: `whatsapp`, `sms`, `email`, `in_app`) — CHECK constraint updated in migration 006
- `status` (text: `pending`, `sent`, `failed`)
- `whatsapp_message_id` (text)
- `email_message_id` (text) — Added in migration 002 for SendGrid/Gmail message IDs
- `payload` (jsonb) — Added in migration 008; stores rendered email `{ subject, html, text }` for summary emails so retries can replay the exact message
- `provider_response` (jsonb) — Added in migration 008; stores SendGrid `{ statusCode, body, headers }` delivery verification
- `retry_count` (int, default 0)
- `error_message` (text)
- `sent_at` (timestamptz)
- `created_at` (timestamptz)
- UNIQUE constraint: `(machine_id, recipient_id, alert_type, alert_date, channel)`
- Partial unique index `idx_notifications_summary_idempotency` on `(recipient_id, alert_type, alert_date, channel) WHERE machine_id IS NULL AND alert_type IN ('daily_summary','engineer_summary','weekly_report','monthly_report')` — prevents duplicate summary emails per recipient per day
- Indexes: `idx_notifications_recipient_id`, `idx_notifications_alert_type` (migration 008)

### 5. `import_batches` & `import_errors`
- Tracks Excel import jobs and per-row errors.

### 6. `audit_logs`
- Insert-only, immutable action tracking.
- Records `user_id`, `action`, `entity_type`, `entity_id`, `metadata` (jsonb), `created_at`.

### 7. `system_settings`
- `whatsapp_phone_number_id`, `whatsapp_access_token_ref`
- `gmail_sender_email`, `gmail_app_password_ref`, `email_from_name`
- `daily_run_time` (default `08:00`)
- `default_service_interval_days` (default 90)

### 8. `user_document_types` (Config — Document Type Registry)
- `code` (text, PK) — e.g. `'aadhaar'`, `'driving_license'` (strictly Aadhaar and Driving Licence only; profile photo removed)
- `label` (text, NOT NULL) — human-readable display name
- `visibility` (text, NOT NULL, CHECK `'private'` | `'public'`) — determines storage bucket routing
- `allowed_mime_types` (text[], NOT NULL) — per-type accepted MIME types
- `max_size_bytes` (bigint, NOT NULL) — per-type file size limit
- `created_at` (timestamptz)
- RLS: SELECT for `authenticated`; no write policies (service_role only)
- Adding a new document type = one `INSERT` row, no migration needed

### 9. `user_documents` (User File Uploads)
- `id` (uuid, PK)
- `user_id` (uuid, FK `users.id`, ON DELETE CASCADE)
- `document_type_code` (text, FK `user_document_types.code`)
- `storage_path` (text, NOT NULL) — path within the bucket, e.g. `{user_id}/aadhaar.pdf`
- `mime_type` (text, NOT NULL)
- `file_size_bytes` (bigint, NOT NULL)
- `created_at` (timestamptz)
- `updated_at` (timestamptz)
- UNIQUE constraint: `(user_id, document_type_code)` — one file per user per type
- Indexes: `idx_user_documents_user_id`, `idx_user_documents_type_code`
- RLS: Users read/write own documents; `super_admin`, `admin`, `hr` can read all

## Storage Buckets

### `user_files` (Private — Signed URL Access Only)
- **Public**: false
- **Purpose**: User KYC and identity documents (Aadhaar, Driving Licence photos/PDFs)
- **Access**: Owner CRUD via `storage.foldername(name)[1] = auth.uid()::text OR storage.foldername(name)[2] = auth.uid()::text`; admin/HR read
- **Path pattern**: `documents/{user_id}/{type_code}.{ext}` (inside folder `documents`)

## Stored Procedures (RPCs)
- `088_dashboard_read_model_rpcs.sql`: High-speed, role-specific dashboard read model RPCs (<5ms, `STABLE`, `SECURITY DEFINER`):
  - `get_super_admin_dashboard()`: Platform-wide counts (users, active machines, clients, assignments, today's logs, audit activity).
  - `get_admin_dashboard()`: Fleet counts + operational KPIs (breakdowns, overlapping logs, overtime, incomplete entries) + alerts.
  - `get_manager_dashboard()`: Fleet utilization breakdown (active, rented, spare, breakdown) + today's operating hours + alerts.
  - `get_supervisor_dashboard(p_supervisor_id UUID)`: Team-scoped counts (assigned machines, assigned operators, submitted vs pending logs, breakdowns) + alerts.
  - `get_hr_dashboard()`: Employee roster count, active operators, attendance log proxy, pending profile change requests + alerts.
  - `get_operator_dashboard(p_operator_id UUID)`: Assigned machine, client worksite, today's entry status, last HMR reading, shift + alerts.
- `084_operator_entry_context_rpc.sql`: `get_operator_entry_context(p_operator_id UUID)` returns assigned machine, client, and last HMR.

### RLS Scope Relations (`machine_hour_logs`, migration 269)
Both are `SETOF uuid`, `STABLE`, `SECURITY DEFINER`, `SET search_path = public, pg_temp`, execute granted to `authenticated, service_role` and revoked from `PUBLIC, anon`. They replace per-row helper calls in the `view_machine_hour_logs` (SELECT) and `insert_machine_hour_logs` (INSERT) policies, which now read `(SELECT public.current_user_role()) = ANY (...)`, `machine_id IN (SELECT public.user_accessible_machine_ids())` and `operator_id IN (SELECT public.supervised_operator_ids())` — uncorrelated, so the planner evaluates each once per statement (`hashed SubPlan`, `loops=1`).
- `public.user_accessible_machine_ids(p_user_id uuid DEFAULT NULL)`: union of direct `current_supervisor_id`, `supervisor_ids @>` and `client_supervisors` inheritance (supervisor branch), plus active `operator_machine_assignments` in the IST validity window, `current_operator_id` and `operator_ids @>` (operator branch). Defaults to `auth.uid()`.
- `public.supervised_operator_ids(p_supervisor_id uuid DEFAULT NULL)`: pathways A–E of the legacy `is_operator_under_supervisor()`; the `role = 'supervisor'` gate lives inside the function so a non-supervisor can never inherit another supervisor's operator set.

`public.machine_hour_logs` has **no DELETE policy** — direct deletes affect 0 rows for every role, including `super_admin`; deletion stays service-role/RPC-only.

### Approvals Engine RPCs (`approval_*`)
All are `SECURITY DEFINER` with `SET search_path = 'public', 'pg_temp'`. Execute is revoked from `anon`/`PUBLIC` everywhere; the client contract (`approval_list`, `approval_counts`, `approval_get`, `approval_submit`, `approval_cancel`, `approval_approve_all`, `approval_decide`) is granted to `authenticated` + `service_role` only, and the internal domain handlers plus `approval_expire_due()` are service-role only.
- `approval_list(p_status, p_type_key, p_cursor_created_at, p_cursor_id, p_limit)` -> `{ items, next_cursor, has_more, pending_total }`. Keyset cursor `(created_at, id)`, no `OFFSET`, top-level rows only (`parent_id IS NULL`), each row carries `bound_request_ids` for its group.
- `approval_counts()` -> `{ total, by_type }` over top-level pending rows only, so badges match the queue.
- `approval_decide(p_request_id, p_decision, p_note, p_expected_version, p_actor_id, p_idempotency_key)` -> new state. One transaction: `auth.uid()`, approver-pool check against `approval_types.approver_roles`, self-approval block, `FOR UPDATE` row lock + status re-check, dual-control votes, then decision/event/audit/outbox and an atomic cascade to `parent_id` children. Errors: `42501` unauthorised, `P0002` unknown id, `P0003` version conflict, `P0004` already decided.
- `approval_approve_all(...)` bulk path, top-level rows only, cascades children, skips the actor's own requests unless the type allows self-approve, returns `skipped_ids`.
- `approval_apply_registration/document_verify/document_replace/profile_change/account_deletion`, `approval_apply_handler`, `approval_expire_due()` internal only.
- `approval_uuid_or_null(text)` IMMUTABLE helper: a malformed `payload` uuid value can no longer abort a queue read or a decision with `22P02`.

## Migrations Log
- `001_initial_schema.sql`: Core tables, indexes, RLS policies.
- `002_update_notifications_channel.sql`: Updated notification channel to allow `whatsapp` and `sms`.
- `002_user_email_and_gmail_notifications.sql`: Added required `email` to users; Gmail/email notification tracking schema.
- `003_performance_indexes.sql`: Composite indexes for machine queries, service dates, and user filtering.
- `004_dashboard_rpc.sql`: High-speed SQL function for analytics dashboard metrics (legacy).
- `005_fix_dashboard_rpc_user_context.sql`: Fixed security context in RPC function for RLS compliance.
- `006_email_notifications.sql`: Added `customer_email` to machines; updated notifications channel CHECK to include `'email'` and `'in_app'`.
- `008_daily_summary_notifications.sql`: Made `machine_id` nullable; added `engineer_summary` alert type; added `payload` + `provider_response` jsonb; partial unique idempotency index for summary emails; recipient/alert-type indexes.
- `036_enforce_machine_serial_number_unique_and_not_empty.sql`: Case-insensitive trimmed unique index on `machines(lower(trim(serial_number)))` and check constraint.
- `037_add_client_id_to_machines.sql`: Added `client_id UUID REFERENCES public.clients(id) ON DELETE SET NULL` and index `idx_machines_client_id` on `public.machines`.
- `084_operator_entry_context_rpc.sql`: High-speed RPC for operator fast-entry form context.
- `085_prune_roles_to_six_canonical.sql`: Pruned database roles to 6 canonical roles (`super_admin`, `admin`, `manager`, `supervisor`, `hr`, `operator`).
- `086_operator_rbac_and_deletion_restriction.sql`: Machine hour log deletion restricted to `super_admin`; operator select and 7-day update RLS.
- `087_enforce_7day_operator_log_window.sql`: Database trigger enforcing 7-day date window for operator hour logs.
- `088_dashboard_read_model_rpcs.sql`: Dedicated read model RPCs for all 6 canonical roles with indexed counts and real-time operational alerts.
- `089_operator_machine_directory_kpi_scoping.sql`: Machine directory KPI summary scoping for operators including active assignments.
- `090_supervisor_dashboard_action_url.sql`: Point supervisor dashboard breakdown alert actionUrl to `/operations?tab=logs`.
- `091_dashboard_action_urls.sql`: Canonical dashboard RPC action URLs hardening across all roles.
- `092_fix_active_machines_dashboard_kpis.sql`: Fix active machinery query in `get_super_admin_dashboard()` and `get_manager_dashboard()` to check `health_status = 'active'` (or `status = 'active'`) excluding inactive machines.
- `096_operator_payrolls_table.sql`: Normalized operator payrolls table with `UNIQUE (operator_id, payroll_month)`, relational HR payroll summary RPC, single/bulk rate update RPCs.
- `097_attendance_rpcs.sql`: Zero-table derived attendance RPCs from `machine_hour_logs`.
- `098_schema_correctness_fixes.sql`: Schema correctness & constraint hardening:
  - Removed auto-generated `idempotency_key` DEFAULT on `machine_hour_logs` (defeats idempotency on raw inserts).
  - Added `CHECK (end_meter >= start_meter)` on `machine_hour_logs`.
  - Added currency precision `numeric(10,2)` on `users.daily_rate`, `users.ot_hourly_rate` and `numeric(10,2)`/`numeric(12,2)` on all `operator_payrolls` monetary columns.
  - Added `UNIQUE (phone)` on `users`.
  - Extended `updated_at` triggers (via existing `update_updated_at()`) to 8 secondary tables: `operator_payrolls`, `operator_machine_assignments`, `profile_change_requests`, `states`, `districts`, `cities`, `towns`, `villages`.
- `099_user_document_upload_system.sql`: Scalable user document upload system:
  - `user_document_types` config/reference table with seed rows (aadhaar, driving_license).
  - `user_documents` table with FK to types, UNIQUE(user_id, document_type_code), indexes, RLS.
  - Storage bucket: `user_files` (private, signed URL, 2MB limit, jpeg/png/pdf).
  - Storage path convention: `documents/{user_id}/{type_code}.{ext}`.
- `151_client_sites_schema.sql`: Client Sites Normalization Phase A:
  - Created `public.norm_text(text)` deterministic normalization function.
  - Created `public.client_sites` table with auto-assigned `site_code` (`CLI-XXXX-SNN`), generated `address_key`, immutable site code trigger, unique constraints, and RLS policies.
  - Created `public.find_similar_sites` fuzzy search RPC with `pg_trgm`.
  - Added `site_id` column and composite FK `(site_id, client_id)` to `machines` and `machine_hour_logs`.
- `152_client_sites_backfill.sql`: Client Sites Normalization Phase B:
  - Idempotently created 5 initial sites from existing clients.
  - Backfilled `machines.site_id` for rented machines.
  - Temporarily bypassed `trg_enforce_machine_hour_logs_immutable` to backfill `machine_hour_logs.site_id` for all 36 logs.
- `153_update_rpcs_for_site_id.sql`: Client Sites Normalization Phase C:
  - Updated `submit_operator_hour_log_atomic` RPC to automatically resolve and insert `site_id` from machines.
  - Updated `get_clients_directory_summary` RPC to return `sites_count` from `client_sites`.
- `235_rebuild_approvals_engine_grouping_and_pagination.sql`: Approvals engine rebuild:
  - `approval_requests.parent_id` (FK `approval_requests.id` ON DELETE CASCADE) links a registration to its document-verification requests so one applicant = one queue item.
  - `trg_auto_create_document_verification_approval` links new document requests to the pending registration.
  - Partial keyset indexes `idx_approval_queue_toplevel`, `idx_approval_queue_toplevel_type`, `idx_approval_queue_all_toplevel` (all `WHERE parent_id IS NULL`).
  - Rebuilt `approval_list` / `approval_counts` / `approval_decide` with keyset pagination, grouped counts and atomic group decisions.
- `236_approvals_rbac_null_role_guard_and_execute_hardening.sql`: Closed three privilege escalations (NULL-role RBAC bypass, `approval_get` `OR v_role IS NULL`, forged `p_actor_id` bulk approve), replaced the always-true `current_user = 'postgres'` check with the session role GUC, cascaded `approve_all`/`cancel`/`expire_due` to child rows, and revoked `anon`/`PUBLIC` execute across all `approval_*` functions.
- `237_approval_payload_uuid_cast_safety.sql`: Replaced every `(payload->>'key')::uuid` cast with `approval_uuid_or_null()` so one malformed payload row can no longer make the queue unreadable or a request undecidable.
- `238_approvals_supervisor_metadata.sql`: `approval_list` additionally resolves `supervisor_name` / `supervisor_id` (users.supervisor_id -> payload metadata -> `user_supervisors` junction) and returns them per row.
- `239_approval_counts_service_role_identity.sql`: `approval_counts()` resolves a service-role identity before its deny-by-default guard, so the service-role data-access layer sees counts again (regression introduced by 236). Numbered 239 to leave 238 to the supervisor-metadata migration; the two touch disjoint functions.
- `272_shift_monitor_scope_paging_export.sql`: Shift-monitor performance rewrite. `_get_today_shift_log_monitor_impl` now precomputes `scope_machines` / `scope_operators` / `scoped_assignments`, materialises `day_logs` **with the actor scope already applied** (supervisor day scan 2,050 rows instead of the 20,500-row fleet CTE), and picks the per-roster-key log with a short-circuiting lateral over `idx_mhl_assignment_id` / `idx_mhl_latest_by_machine`, retaining the 266 assignment > shift > recency priority and the `extra` visibility anti-join. `get_today_shift_monitor_page` keeps `assert_operations_actor` first, the `LEAST(100)` page clamp and the 6-metric summary, and returns `total_count` via `COUNT(*) OVER ()` in the same scan as `rows`; `get_today_shift_log_monitor` is capped at 5,000 rows and the unbounded path is the new service-role-only `get_today_shift_log_monitor_export`. Client-facing grants unchanged; the impl and export are revoked from `authenticated`. Measured on Dev at 20,500 logs: supervisor non-paginated 736.96/826.89 → 220.04/221.82 ms p50/p95, manager 257.14/258.36 → 208.14/211.20, operator 1198.33/1210.97 → 23.44/25.88; the 120 ms budget is not met for supervisor/manager.
- `269_rls_scope_semijoins_and_initplans.sql`: Replaced the per-row `check_user_can_access_machine()`, `is_operator_under_supervisor()` and `EXISTS` scope probes in the `machine_hour_logs` SELECT/INSERT policies with uncorrelated `user_accessible_machine_ids()` / `supervised_operator_ids()` semi-joins and a single `current_user_role()` InitPlan. Predicate preserved branch-for-branch. Supervisor 500-row read 43.1 → 5.8 ms p50 (p95 45.3 → 10.8); per-row helper calls 680/227 → 0/0. **No new index** — existing `idx_mhl_*`, `idx_oma_operator_active`, `idx_client_supervisors_supervisor_id`, `idx_machines_current_supervisor` and GIN `idx_machines_supervisor_ids` cover the plans. Migration ends with a `DO` self-check that fails if a policy regresses to per-row helpers or a literal `true`.

## Schema Constraints & Triggers Summary

### `updated_at` Auto-Update Triggers (12 tables total)
All use `public.update_updated_at()` (`BEFORE UPDATE`, sets `NEW.updated_at = NOW()`):
- `users` (migration 001), `machines` (migration 002), `clients` (migration 003)
- `operator_payrolls`, `operator_machine_assignments`, `profile_change_requests`, `states`, `districts`, `cities`, `towns`, `villages` (migration 098)
- `user_documents` (migration 099)

### Key Constraints
- `machine_hour_logs.idempotency_key`: TEXT UNIQUE, no DEFAULT (RPC generates fallback via COALESCE)
- `machine_hour_logs.running_hours`: GENERATED ALWAYS AS (end_meter - start_meter) STORED
- `machine_hour_logs.chk_end_meter_gte_start`: CHECK (end_meter >= start_meter)
- `operator_payrolls.uq_operator_payrolls_operator_month`: UNIQUE (operator_id, payroll_month)
- `users.users_phone_unique`: UNIQUE (phone)
- `users.daily_rate`, `users.ot_hourly_rate`: numeric(10,2)
- `operator_payrolls` monetary columns: numeric(10,2) for rates, numeric(12,2) for pay totals


- `270_machine_hour_log_effective_security_invoker.sql`: Closed the `public.machine_hour_log_effective` RLS bypass — the view now runs with `security_invoker = true` (previously owner rights, exposing the whole fleet: operator 117 rows vs 17 base rows on dev). Replaced `machine_log_reviews_select USING (true)` with `EXISTS (SELECT 1 FROM public.machine_hour_logs l WHERE l.id = machine_log_reviews.log_id)` so reviews are visible iff the parent log is (nested RLS, no recursion), revoked `anon`/`PUBLIC` on the view, granted SELECT to `authenticated`/`service_role`, and added a `DO` self-check. No index added (`uq_machine_log_reviews_log` + base PK cover the probes). View remains non-writable. Applied twice to Dev and recorded; rollback in `supabase/rollbacks/270_*`. Residual: `machine_log_reviews_manage` is FOR ALL on role only, so management roles still read every review row directly (operators are restricted by the scoped select) — flagged for explicit direction.
- `274_client_machine_type_and_matrix_enforcement.sql` (+ rollback in `supabase/rollbacks/274_*`): Added `clients.machine_type text NOT NULL DEFAULT 'fixed' CHECK (machine_type IN ('fixed', 'variable'))`, partial/covering indexes (`idx_clients_operating_model`, `idx_machines_client_rented_active`, `idx_coa_operator_valid_range`), `set_client_operating_model`, `get_client_detail_overview`, mode/quadrant KPI counts in `get_clients_directory_summary`, updated `assign_client_operator_atomic`, variable-machine scope in machine access/RLS helpers, 2×2 matrix enforcement in `_get_operator_entry_context_impl` & `submit_operator_hour_log_atomic` (with `COALESCE(..., false)` boolean guards), and `BEFORE INSERT` trigger `trg_enforce_operator_client_matrix` (`trg_fn_enforce_operator_client_matrix`, preserving `app.admin_shift_edit` update bypass). Applied and verified on Dev DB (`vlmxciuogczumumrwyot`); Production (`dhbbgfzbyatzvqafnsqp`) untouched.
- `276_machine_day_rollups_and_summary_rollups.sql`: Added `public.machine_day_rollups` (grain machine/day/operator/client/location; `log_count`, `active_log_count`, `running_hours`, `ot_hours`, `working_hours`, `breakdown_count`, `updated_at`) maintained synchronously by three statement-level `AFTER INSERT/UPDATE/DELETE` triggers on `machine_hour_logs` (`trg_mhl_rollup_ins/upd/del` + `_machine_day_rollups_delta`/`_machine_day_rollups_apply`, set-based, grouped delta upserts, no row loops). Unique key `uq_machine_day_rollups_key ... NULLS NOT DISTINCT`; indexes `idx_machine_day_rollups_date (log_date, machine_id, operator_id)` and `idx_machine_day_rollups_operator_date (operator_id, log_date)`. RLS enabled with no policies and `REVOKE ALL` from `PUBLIC`/`anon`/`authenticated` (internal table, read only through `SECURITY DEFINER` RPCs). Idempotent in-migration backfill (`INSERT ... GROUP BY ... ON CONFLICT DO UPDATE` absolute overwrite) then prune of empty groups. `get_operations_summary` keeps its signature and JSON keys (`total_logs`, `total_run_hours`, `total_ot_hours`, `total_working_hours`, `total_breakdowns`, `logged_days_count`) but aggregates the rollup instead of scanning `machine_hour_logs`; `_get_today_shift_monitor_summary_impl` keeps the shift-monitor scope/roster CTEs and 272's return shape but counts `active_log_count > 0` rollup presence instead of materialising the 31-column roster detail. No new `machine_hour_logs` index: the DO-4 candidates already exist (`idx_mhl_machine_date_created`, `idx_mhl_operator_date_created`, `idx_mhl_client_date_created`, partial `idx_machine_hour_logs_breakdown`). Measured on Dev: `get_operations_summary` 20k logs 13.30 / 200k logs 1262.55 p95 before -> 14.51 / 2.19 p95 after; `get_today_shift_monitor_summary` 422.57 / 422.80 -> 13.72 / 13.31. Test: `supabase/tests/test_machine_day_rollups.mjs` (11 assertions). Zero staleness for ordinary DML; rebuild after `TRUNCATE` or `session_replication_role = 'replica'` writes with the backfill statement in the migration.
- `298_optimize_dashboard_indexes_matview_and_helpers.sql`, `299_optimize_dashboard_global_role_rpcs.sql`, `300_optimize_dashboard_hr_supervisor_operator_rpcs.sql`: Dashboard end-to-end performance optimization (Dev `vlmxciuogczumumrwyot` applied; Prod `dhbbgfzbyatzvqafnsqp` pending explicit approval). Added 6 covering/partial indexes (`idx_audit_logs_dash_cover`, `idx_user_documents_dash_status`, `idx_profile_change_requests_dash_created`, `idx_approval_requests_dash_cover`, `idx_job_applications_dash_active`, `idx_job_postings_dash_published`); aligned `dashboard_global_metrics_live()` to IST `CURRENT_DATE` and added `singleton_id` unique index for lock-free `REFRESH MATERIALIZED VIEW CONCURRENTLY` cron; made `_dash_audit_trend_by_timeframe`, `_dash_profile_requests_by_timeframe`, and `_dash_hr_hiring_pipeline_by_timeframe` SARGABLE; rewrote all 6 `get_*_dashboard` RPCs as single-pass `AS MATERIALIZED` CTEs (pre-resolving supervisor `uuid[]` scope once and preserving exact DTO keys with `diffs=0` vs baseline).
- `301_optimize_dashboard_ui_only_payloads_and_queries.sql`, `302_optimize_super_admin_audit_rollup.sql`: UI-only dashboard RPC payload trimming & single-pass audit rollup (Dev `vlmxciuogczumumrwyot` applied; Prod `dhbbgfzbyatzvqafnsqp` pending explicit approval). Removed duplicated top-level `'month'` mirrors and unused fields (`-27.6%` to `-35.9%` JSONB payload size across all 6 roles), replaced `365d` histogram scans with `v_today` scans where applicable, collapsed audit category/severity joins into 1-pass `aud_bucket_agg`, and eliminated extra matview/scalar double scans inside global role RPCs.
- `306_optimize_monitor_search_and_indexes.sql`, `307_optimize_all_search_and_monitor_parity.sql`, `308_optimize_attendance_operations_users_rfq_search.sql`: Full-stack search optimization (Dev `vlmxciuogczumumrwyot` applied; Prod `dhbbgfzbyatzvqafnsqp` untouched). Added `pg_trgm` GIN indexes across `audit_logs`, `client_sites`, `equipment_models`, `equipment_enquiries`, `machines.{machine_name,city,state}`, `users.phone_normalized`, `quote_requests.{rfq_number,project_city}`, `companies.{name,city,gstin}`, and `contacts.{full_name,phone}`; upgraded `get_today_shift_monitor_page` (deterministic `ORDER BY p.rn`, tokenized multi-column + digit-normalized phone matching), `_get_today_shift_log_monitor_impl`, `get_attendance_monthly_summary` (single-pass CTEs replacing correlated lateral scans + multi-token phone search), `get_operation_logs` (12-column multi-token `CONCAT_WS`), and `get_users_directory` (`email`/`phone`/`phone_normalized`/`street` multi-token matching).
