## Task: Production Promotion of Migrations `294` & `295`, `DOC_UPLOAD` Test Alignment & Build Check
- **Status**: Complete & Verified for Production Promotion (`294` + `295` on `dhbbgfzbyatzvqafnsqp`) and Web/Mobile `DOC_UPLOAD` Test Alignment; standalone `pnpm --filter @reachinternational/web build` **BLOCKED** cleanly by `guard-build.js` while user `next dev` (`PID 5004`) runs on port `3000`.
- **Verification Summary**:
  - **Production (`dhbbgfzbyatzvqafnsqp`)**: `295_optimize_get_hr_payroll_summary_rpc` (`20261210165647`) and `294_lockdown_internal_rpc_grants_and_supervisor_rls` (`20261210165700`) recorded in `supabase_migrations.schema_migrations`; all 23 internal RPCs `anon=false, auth=false, sr=true`; `insert_machine_hour_logs` supervisor `AND` verified; `idx_mhl_log_date_operator_payroll` active (`50.090 ms` read-only `EXPLAIN (ANALYZE, BUFFERS)`); `get_advisors(security)` **0 ERRORs**.
  - **Tests & QA**: `node --conditions=react-server apps/web/scripts/test-phase4-web-client.mjs` **7/7 PASS** (`doc_staging` cleaned); `node apps/mobile/test/test-mobile-document-upload-staging.mjs` **15/15 PASS**; `node --check apps/web/scripts/test-phase11-test-checklist.mjs` **PASS**; `pnpm qa:l1` **13/13 PASS** (incl. strict secret scan **0** violations/warnings across 2,292 files); `node supabase/verify_seed.mjs` **PASS**.
  - **BLOCKED**: `pnpm --filter @reachinternational/web build` (`guard-build.js` exited `1`: active user `next dev` PID `5004` on port `3000`; stop with `Ctrl+C` to run standalone build).
- **Mobile Parity**: Synchronized `DOC_UPLOAD` and `signup.tsx` registration contract assertions across Web (`apps/web/scripts/*`) and Mobile (`apps/mobile/test/test-mobile-document-upload-staging.mjs`).

---
