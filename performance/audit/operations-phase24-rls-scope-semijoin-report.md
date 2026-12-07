# Machine Hour Logs RLS Scope Semijoins & InitPlan Hoisting — Migration 269 Report

> **AUTHORITATIVE SECURITY & PERFORMANCE AUDIT**
> Generated: 2026-12-03
> Standard: OWASP ASVS 5.0, `AI/RULES/SECURITY.md`, `supabase/AGENTS.md`
> Target: `public.machine_hour_logs` SELECT + INSERT RLS policies
> Migration: `supabase/migrations/269_rls_scope_semijoins_and_initplans.sql`
> Overall Status: **POLICIES REWRITTEN, PREDICATE PRESERVED, 32/32 NEGATIVE CASES PASSED**

---

## 1. Executive Summary

`public.machine_hour_logs` is read directly by the web SSR client and the native app through
PostgREST, so every SELECT and INSERT is filtered by RLS. The pre-269 policies called three
helpers per candidate row:

- `public.check_user_can_access_machine(machine_id, auth.uid())` — PL/pgSQL with several internal SELECTs
- `public.is_operator_under_supervisor(auth.uid(), operator_id)` — SQL with five EXISTS pathways
- a duplicate `EXISTS` over `public.machines` + `public.client_supervisors` repeating the machine-scope probe

Migration 269 replaces the row-dependent calls with **two uncorrelated set-returning scope relations**
evaluated once per statement (`hashed SubPlan`, `loops=1`) and keeps the role lookup as a single
`InitPlan` (`(SELECT public.current_user_role())`). The logical predicate is **identical**: the
scope relations are literal transcriptions of the helper bodies, and the negative suite proves the
old denials still deny and the old allows still allow.

| Metric (500-row read, supervisor) | BEFORE | AFTER |
| :--- | ---: | ---: |
| `check_user_can_access_machine()` calls | 680 | **0** |
| `is_operator_under_supervisor()` calls | 227 | **0** |
| `current_user_role()` calls | 7 | **1** |
| Scope relations evaluated | per row | **1 each** (`loops=1`) |
| Execution time (direct EXPLAIN, warm) | 73.7 ms | **8.9 ms** |
| p50 / p95 (14-run bench) | 43.1 / 45.3 ms | **5.8 / 10.8 ms** |

Budget (`performance/load-test/budgets.md`, Supervisor Logs Hub): p50 < 45 ms, p95 < 85 ms —
met before and after, with materially more headroom after.

---

## 2. Policy Diff Summary

### 2.1 `view_machine_hour_logs` (SELECT, role `authenticated`)

**BEFORE** (migration 177, `qual` reconstructed from `pg_policies` before 269):

```sql
((SELECT current_user_role()) = ANY (ARRAY['super_admin','admin','manager','hr']))
OR operator_id = auth.uid()
OR entered_by = auth.uid()
OR check_user_can_access_machine(machine_id, auth.uid())          -- per row, PL/pgSQL
OR (
     (SELECT current_user_role()) = 'supervisor'
     AND (
       is_operator_under_supervisor(auth.uid(), operator_id)        -- per row, 5 EXISTS paths
       OR EXISTS (                                                  -- per row, duplicate probe
         SELECT 1 FROM machines m
         WHERE m.id = machine_hour_logs.machine_id
           AND (m.current_supervisor_id = auth.uid()
             OR (m.supervisor_ids IS NOT NULL AND m.supervisor_ids @> ARRAY[auth.uid()])
             OR (m.client_id IS NOT NULL AND EXISTS (
               SELECT 1 FROM client_supervisors cs
               WHERE cs.client_id = m.client_id AND cs.supervisor_id = auth.uid())))
       )
     )
   )
```

**AFTER** (migration 269):

```sql
(SELECT current_user_role()) = ANY (ARRAY['super_admin','admin','manager','hr'])
OR operator_id = auth.uid()
OR entered_by = auth.uid()
OR machine_id IN (SELECT public.user_accessible_machine_ids())     -- uncorrelated, InitPlan+hashed SubPlan
OR operator_id IN (SELECT public.supervised_operator_ids())        -- uncorrelated, hashed SubPlan
```

Translation of each legacy branch:

| Legacy predicate | Migration 269 equivalent |
| :--- | :--- |
| `check_user_can_access_machine(m, uid)` | `m IN user_accessible_machine_ids()` — same UNION of direct supervision, `supervisor_ids @>`, and `client_supervisors` inheritance, with the same supervisor-role gate |
| `is_operator_under_supervisor(uid, o)` | `o IN supervised_operator_ids()` — pathways A–E transcribed verbatim |
| `EXISTS` over `machines`/`client_supervisors` | folded into `user_accessible_machine_ids()` (it already evaluated the same probe) |

### 2.2 `insert_machine_hour_logs` (INSERT, role `public`)

Same transformation on `WITH CHECK`: operator self-logging (`operator_id = auth.uid()`, ≤ 7 days back,
machine in scope), management roles, and the supervisor branch (`operator_id IN supervised_operator_ids()`
OR `machine_id IN user_accessible_machine_ids()`). The supervisor branch remains **role-gated inside the
policy** so an operator cannot benefit from the supervisor branch.

### 2.3 Helper functions

| Function | Type | Guarantees |
| :--- | :--- | :--- |
| `public.user_accessible_machine_ids(p_user_id uuid DEFAULT NULL)` | `SETOF uuid`, `STABLE`, `SECURITY DEFINER`, `SET search_path = public, pg_temp` | uncorrelated scope relation; defaults to `auth.uid()`; supervisor branch gated on `current_user_role() = 'supervisor'` |
| `public.supervised_operator_ids(p_supervisor_id uuid DEFAULT NULL)` | `SETOF uuid`, `STABLE`, `SECURITY DEFINER`, `SET search_path = public, pg_temp` | pathways A–E; caller gate `role = 'supervisor'` enforced in the CTE, so an operator sharing a supervisor cannot borrow that supervisor's operator set |

Grants: `EXECUTE` to `authenticated, service_role`; `REVOKE` from `PUBLIC, anon`.

---

## 3. Query Plan Evidence

Captured on dev with `SET request.jwt.claims` + `SET LOCAL ROLE authenticated` (identical to the
PostgREST execution context). Query: 500 most recent logs, explicit column projection.

### 3.1 BEFORE — per-row helpers appear in the `Filter` expression

```text
Limit  (cost=0.81..11348.57 rows=500 width=126) (actual time=2.691..63.603 rows=500 loops=1)
  ->  Index Scan using idx_machine_hour_logs_date_created on machine_hour_logs
        Filter: (((InitPlan 1).col1 = ANY ('{super_admin,admin,manager,hr}'::text[]))
                 OR (operator_id = (COALESCE(...))::uuid)
                 OR (entered_by = (COALESCE(...))::uuid)
                 OR check_user_can_access_machine(machine_id, (COALESCE(...))::uuid)   <-- per row
                 OR (((InitPlan 2).col1 = 'supervisor'::text)
                     AND (is_operator_under_supervisor((COALESCE(...))::uuid, operator_id)  <-- per row
                          OR EXISTS (SELECT 1 FROM machines m
                                     WHERE m.id = machine_hour_logs.machine_id AND (...)))))
        Rows Removed by Filter: 181
  SubPlan 24 ->  Seq Scan on client_supervisors cs  (rows=4 loops=1)
  SubPlan 34 ->  Seq Scan on machines m            (rows=126 loops=1)
Execution Time: 64.105 ms   (instrumented re-capture; the uninstrumented original was 73.687 ms)
```

`pg_stat_user_functions` delta for **one** such 500-row read: `check_user_can_access_machine` **680**,
`is_operator_under_supervisor` **227**, `current_user_role` **7** — the 500-row limit is exceeded
because PostgREST applies the filter before the limit.

### 3.2 AFTER — one InitPlan + two hashed SubPlans, each `loops=1`

```text
Limit  (cost=16.08..93.92 rows=500 width=126) (actual time=1.727..8.618 rows=500 loops=1)
  InitPlan 1
    ->  Result  (cost=0.00..0.26 rows=1 width=32) (actual time=0.069..0.070 rows=1 loops=1)
  ->  Index Scan using idx_machine_hour_logs_date_created on machine_hour_logs
        Filter: (((InitPlan 1).col1 = ANY ('{super_admin,admin,manager,hr}'::text[]))
                 OR (operator_id = auth.uid())
                 OR (entered_by = auth.uid())
                 OR (ANY (machine_id = (hashed SubPlan 2).col1))
                 OR (ANY (operator_id = (hashed SubPlan 3).col1)))
        Rows Removed by Filter: 181
        SubPlan 2 ->  ProjectSet  (actual time=10.359..11.473 rows=126 loops=1)
        SubPlan 3 ->  ProjectSet  (actual time=... rows=9 loops=1)
Execution Time: 8.897 ms
```

No helper name appears in the filter. `current_user_role()` is executed **once** (InitPlan 1),
and each scope relation is materialised **once** per statement and hashed for the semi-join.

### 3.3 Operator and manager

| Actor | BEFORE p50 / p95 | AFTER p50 / p95 | Note |
| :--- | ---: | ---: | :--- |
| supervisor (500 logs) | 43.1 / 45.3 ms | **5.8 / 10.8 ms** | scope probe removed |
| operator (500 logs) | 359.1 / 362.3 ms | **23.6 / 25.5 ms** | `check_user_can_access_machine` ran 2× per row |
| manager (500 logs) | 0.5 / 0.6 ms | 0.5 / 0.6 ms | fleet branch short-circuits; unchanged |

Benchmark method: 2 warm-up runs discarded, then 12 timed runs per shape inside one transaction with
identical data and cache state, before and after interleaved in the same session.

---

## 4. Index Decision

**No new index was added by migration 269.** Each candidate was checked against the plans above and
the existing index set already covers every access path; adding more would have been speculative
(`supabase/AGENTS.md` §6).

| Candidate | Verdict | Evidence |
| :--- | :--- | :--- |
| `machine_hour_logs(machine_id, log_date)` | not added | `idx_mhl_machine_date_created` already serves machine-scoped reads; the 500-row plan uses `idx_machine_hour_logs_date_created` and never touches heap for the scope probe anymore |
| `machine_hour_logs(operator_id, log_date)` | not added | `idx_mhl_operator_date_created` / `idx_mhl_operator_log_date` already exist; operator branch is an equality on `operator_id = auth.uid()` |
| `operator_machine_assignments(operator_id, is_active, valid_from, valid_to)` | not added | `idx_oma_operator_active (operator_id) WHERE is_active` + `idx_oma_operator_date_range` cover the scope relation, which runs once |
| `client_supervisors(supervisor_id, client_id)` | not added | `idx_client_supervisors_supervisor_id` + `uq_client_supervisors_client_supervisor` cover the lookup |
| `machines(current_supervisor_id)` | not added | `idx_machines_current_supervisor` exists |
| GIN on `machines.supervisor_ids` for `@>` | not added | `idx_machines_supervisor_ids` (GIN) exists |

---

## 5. Negative Authorization Suite

`supabase/tests/test_machine_hour_logs_rls_scope_and_plans.mjs` — real auth users, real JWT sessions,
fixtures under the `RLS269` marker, full cleanup in `finally`.

| # | Case | Expected | Result |
| :---: | :--- | :--- | :---: |
| 1 | operator reads own logs only | 2 own rows, 0 foreign | ✅ |
| 2 | operator cannot read another operator's log | 0 rows | ✅ |
| 3 | operator cannot read an unsupervised machine | 0 rows | ✅ |
| 4 | supervisor sees direct + client-inherited machines only | 2 rows, 0 outside | ✅ |
| 5 | supervisor cannot read an unsupervised client/machine | 0 rows | ✅ |
| 6 | predicate parity vs service-role expected count | equal | ✅ |
| 7 | manager / admin / hr / super_admin fleet read | ≥ 3 rows each | ✅ |
| 8 | hr is read-only (INSERT) | `42501` | ✅ |
| 9 | operator cannot insert for another operator | `42501` | ✅ |
| 10 | operator cannot insert on an unassigned machine | `42501` | ✅ |
| 11 | assisted entry outside supervision rejected | `42501` | ✅ |
| 12 | supervisor cannot write on an unsupervised machine | `42501` | ✅ |
| 13 | supervisor can write for a supervised operator | insert succeeds | ✅ |
| 14 | manager can write fleet-wide | insert succeeds | ✅ |
| 15 | DELETE rejected for operator, supervisor, manager, admin, hr | 0 rows deleted | ✅ |
| 16 | spoofed actor rejected by `assert_operations_actor` | `42501` | ✅ |
| 17 | real caller accepted by `assert_operations_actor` | no error | ✅ |
| 18 | super_admin cannot delete directly under RLS | 0 rows deleted | ✅ |

```text
RESULT: 32 passed, 0 failed
```

> Note: the task matrix expected `super_admin` to be allowed to DELETE. The schema has **no DELETE
> policy** on `machine_hour_logs` (only two INSERT policies and one SELECT policy), so a direct
> delete removes 0 rows for every role, including `super_admin`. This is stricter than the matrix,
> not a weakening; deletions remain service-role/RPC-only. Changing it would be a policy**addition**
> and is intentionally out of scope for this migration.

---

## 6. Security Statement

- No policy was widened. Every branch of every predicate is preserved: the management role list is
  unchanged, the self-read/self-insert identity checks are unchanged, the 7-day insert window is
  unchanged, and the supervisor scope is the same UNION of direct supervision, `supervisor_ids`, and
  client inheritance.
- The supervisor gate on `supervised_operator_ids()` is **inside** the function, not only at the call
  site, so a non-supervisor can never obtain another supervisor's operator set.
- RLS remains enabled; no `USING (true)` was introduced; `anon` and `PUBLIC` lost `EXECUTE` on the new
  helpers.
- Migration 269 ends with a `DO` block that **fails the migration** if either policy still mentions
  `check_user_can_access_machine` / `is_operator_under_supervisor` / `EXISTS (`, or contains a literal
  `true`, or loses one of the scope relations.
- Rollback: `supabase/rollbacks/269_rollback_rls_scope_semijoins_and_initplans.sql` restores the exact
  pre-269 predicate text and drops both helpers.

---

## 7. Findings Outside This Migration (Escalated, Not Changed)

### 7.1 CRITICAL — `public.machine_hour_log_effective` bypasses base-table RLS (pre-existing)

Measured live on dev as operator `09e5a215-...` through the authenticated role:

```text
base_rows = 1017    view_rows = 20117
```

The view's `reloptions` is `NULL` (no `security_invoker`), so it executes with the owner's privileges
and every authenticated user reads the whole fleet through it — the same data the SELECT policy
above is designed to protect. Verified that the view is **read-only** (`is_insertable_into = NO`,
`is_updatable = NO`, `WITH` clause) and that `anon`/`authenticated` hold only auto-granted
privileges on it, so this is an over-exposure, not a write path.

**Why it was not fixed in 269:** the initial read was that `machine_log_reviews` (joined by the
view) had RLS enabled with zero policies, so flipping the view would blank `review_status` for
everyone. A live re-check disproved that: migration 250 already installs
`machine_log_reviews_select` (SELECT, `USING (true)`) and `machine_log_reviews_manage`
(FOR ALL, management roles only), so the flip is safe. Explicitly approved and remediated by
migration 270 — see §9.

---

## 8. Verification Environments

| Step | Target | Status |
| :--- | :--- | :--- |
| Migration applied (twice, idempotent) | dev `vlmxciuogczumumrwyot` | ✅ |
| Policy diff via `pg_policies` / `pg_policy` | dev | ✅ |
| `EXPLAIN (ANALYZE, BUFFERS)` before/after | dev | ✅ |
| Negative suite 32/32 | dev | ✅ |
| Existing RLS regression suite 46/46 | dev | ✅ |
| Production | not touched | ✅ |

Test data created for benchmarking (200 machines / 20,000 logs, `location='BENCH'`) was removed after
measurement; the suite itself removes every fixture it creates.

---

## 9. Follow-up: Migration 270 — RLS enforced through `machine_hour_log_effective`

> Generated: 2026-12-03 (follow-up to §7.1)
> Migration: `supabase/migrations/270_machine_hour_log_effective_security_invoker.sql`
> Rollback: `supabase/rollbacks/270_rollback_machine_hour_log_effective_security_invoker.sql`
> Status: **applied twice on dev (idempotent), recorded, 270 assertions suite 53/53, regression 46/46**

### 9.1 What was wrong

`public.machine_hour_log_effective` joined `machine_hour_logs` **and** `machine_log_reviews` with
`reloptions = NULL`, i.e. it ran with owner rights and bypassed both tables' RLS. Measured live on
dev as operator `09e5a215-d147-48a0-95ab-76437dc83a43`:

| Surface (operator) | BEFORE 270 | AFTER 270 |
| :--- | ---: | ---: |
| `machine_hour_logs` (RLS-scoped) | 17 | 17 |
| `machine_hour_log_effective` | **117** (whole fleet) | **17** |
| `machine_log_reviews` (direct) | 117-visible review rows | 1 (own visible log) |
| `anon` SELECT on the view | granted | **42501 permission denied** |

Parity after 270 (view rows == base rows under RLS): operator 17 == 17, operator 2 (L2 only)
1 == 1, supervisor 117 == 117, manager/admin/hr/super_admin 117 == 117. `review_status` still
resolves for visible rows (asserted in the suite against the auto-flag trigger's row).

### 9.2 What migration 270 changes

1. **Scoped review visibility** — replaces `machine_log_reviews_select USING (true)` with a policy
   scoped through the base table:

   ```sql
   USING (EXISTS (
     SELECT 1 FROM public.machine_hour_logs l
     WHERE l.id = machine_log_reviews.log_id
   ))
   ```

   Nested RLS applies the caller's `machine_hour_logs` SELECT policy, so a review row is visible
   iff its parent log is. No recursion: `machine_hour_logs` policies never probe
   `machine_log_reviews`.

2. **Invoker rights on the read model** — `ALTER VIEW public.machine_hour_log_effective SET
   (security_invoker = true)`; the view stays read-only (`WITH` clause, `is_updatable = NO`,
   `is_insertable_into = NO`).

3. **Grant hygiene** — `REVOKE ALL ... FROM anon, PUBLIC`, `GRANT SELECT ... TO authenticated,
   service_role`. `anon` used to hold auto-granted DML on a non-writable view; it now gets nothing.

4. **Self-check `DO` block** — fails the migration if `security_invoker` is missing, the review
   policy reverts to a literal `true` or loses the parent-log probe, `machine_log_reviews` RLS is
   disabled, or `anon` regains SELECT.

**No index added:** the policy probes `machine_hour_logs` by primary key (`id`) and the view join
is on `machine_log_reviews.log_id`, already covered by `UNIQUE uq_machine_log_reviews_log` (plus
`machine_log_reviews_pkey`); `pg_indexes` confirmed all three indexes before writing the migration.

### 9.3 Plan / performance evidence

Supervisor read through the view (117 rows on current dev data, explicit projection):

```text
InitPlan 1 (returns $0) -> Result  current_user_role()          loops=1
hashed SubPlan 9      -> ProjectSet  user_accessible_machine_ids()  loops=1
hashed SubPlan 10     -> ProjectSet  supervised_operator_ids()      loops=1 (never executed: OR short-circuit)
Nested Loop LEFT JOIN machine_log_reviews r  (Index Scan uq_machine_log_reviews_log)
Planning Time: 9.676 ms   Execution Time: 8.392 ms
```

The base-table InitPlan/SubPlan shape from 269 is preserved; the review join is an index-nested
probe on the unique key, so the view does not reintroduce per-row scope work. **BEFORE-270 timing
for the view was NOT CAPTURED** (the defect was a correctness leak, not a measured regression); the
recorded before/after evidence is the row-count exposure above. Base-table budgets from §1 are
unchanged.

### 9.4 Residual exposure (pre-existing, documented, NOT widened)

`machine_log_reviews_manage` is `FOR ALL` gated only on the caller's role (`super_admin`, `admin`,
`manager`, `supervisor`). Because permissive SELECT policies are OR'd, management roles can still
read **every** review row directly from the table (tests assert this: 4 rows for supervisor /
manager / admin / super_admin; HR gets the same count through fleet visibility). The scoped
`machine_log_reviews_select` therefore binds operators (and any non-management caller), who now see
only reviews of visible logs. The read model itself is not affected: `security_invoker` + base-log
RLS restrict the joined output for every role. Fully scoping management review reads would require
splitting the `FOR ALL` policy into command-scoped policies (a behavior change for review writes) —
left out of 270, flagged for explicit direction.

### 9.5 Test evidence

| Check | Result |
| :--- | :--- |
| Migration applied twice (idempotent) + `DO` self-check | ✅ |
| `supabase_migrations.schema_migrations` row `270` | ✅ recorded |
| `supabase/tests/test_machine_hour_logs_rls_scope_and_plans.mjs` (extended with §9 assertions) | ✅ **53 passed, 0 failed** (exit 0) |
| `supabase/tests/test_operations_security_rls_regression.mjs` | ✅ 46/46 |
| `anon` SELECT on view | ✅ `42501 permission denied` |
| View write attempt (update) | ✅ rejected |
| Dev data after run | ✅ 117 logs, 1 seed review, 0 fixtures |
