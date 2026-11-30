# Feature Specification: Variable-Shift Clients & Machine Standby Architecture

**Status:** APPROVED / IN IMPLEMENTATION  
**Target Migration:** `250_variable_shift_clients_and_standby_architecture.sql`  
**Dev Database:** `vlmxciuogczumumrwyot` (Reach International Dev)  
**Scope:** Multi-tier support for variable-shift clients, machine standby (idle days), read-time cumulative overtime, decoupled review flow, and cross-platform UI/UX parity (Web & Native Mobile).

---

## 1. Problem Statement & Business Context

### 1.1 The Operational Challenge
In heavy equipment rental operations:
1. **Fixed-Shift Clients**: Follow standard static shift timings (e.g., Shift A: 08:00–16:00, Shift B: 16:00–00:00). Operators tap their assigned shift pill, timings are prefilled/locked, and standard hours/overtime follow predetermined rules.
2. **Variable-Shift Clients**: Work is weather-dependent, tidal, excavation/pour-dependent, or client-driven on short notice (e.g., today 09:00–18:00, tomorrow 10:00–23:00, next day split 06:00–11:00 and 15:00–20:00). Shift hours are NOT decided a day ahead, and clients do not have portal access to pre-configure daily shift schedules.
3. **Standby / Idle Days**: On heavy rain, site stoppages, or lack of material, machines sit idle. Operators are present on site (payable under contract or minimum guarantee), but running hours are 0. Today, pending assignments show as missing logs, triggering unneeded reminders or marking operators as absent.

---

## 2. Phase 0 Audit Findings (Q1 – Q10)

### Q1: Triggers on `machine_hour_logs`
Inspection of `pg_trigger` on `machine_hour_logs` revealed 6 active triggers:
- `trg_enforce_machine_hour_logs_immutable`: `BEFORE UPDATE OR DELETE` — unconditionally raises an exception on updates or deletes.
- `trg_check_machine_hour_log_shift_overlap`: `BEFORE INSERT OR UPDATE` — enforces time range checks using `tstzrange`.
- `trg_enforce_machine_hour_log_operator_date_window`: `BEFORE INSERT OR UPDATE` — enforces the retrospective 7-day entry window: `[today_IST - 6, today_IST]`.
- `trg_enforce_operator_assignment_exists`: `BEFORE INSERT OR UPDATE` — validates operator assignment to machine.
- `trg_auto_calculate_machine_hour_log_overtime`: `BEFORE INSERT OR UPDATE` — automatically computes stored overtime on fixed clients.
- `trg_auto_set_machine_hour_log_shift_code`: `BEFORE INSERT OR UPDATE` — sets shift code if omitted.

### Q2: Time-Overlap Guard
`trg_check_machine_hour_log_shift_overlap` uses continuous PostgreSQL `tstzrange(start_datetime, end_datetime, '[)')`. It prevents physical machine collisions regardless of shift codes.
*Adaptation required:* Full-day standby entries have `start_datetime = end_datetime` (point in time), which must be exempted from `end_datetime <= start_datetime` errors and collision checks. Replaced logs (`replaces_log_id IS NOT NULL`) must also be skipped by overlap checks.

### Q3: Unique Indexes
Three partial unique indexes exist:
- `uq_machine_hour_logs_machine_date_shift`: `UNIQUE (machine_id, log_date, shift_code)`
- `uq_machine_hour_logs_operator_date_shift`: `UNIQUE (operator_id, log_date, shift_code)`
- `idx_mhl_assignment_log_date_unique`: `UNIQUE (assignment_id, log_date)`
*Adaptation required:* For variable clients, multiple logs can exist under the same nominal shift code (e.g. split shifts or re-entries) or assignment. These indexes must be restricted to `WHERE ot_basis = 'stored'` so fixed clients remain protected while variable clients rely on continuous `tstzrange` non-overlap.

### Q4: Shift Code & Slot Preservation
- Operators are assigned to nominal slots (`S1`, `S2`, `S3`).
- Variable clients retain the operator's assigned `shift_code` on insert.
- Human-facing display labels ("Shift 1", "Shift 2") are dynamically computed at read time using `DENSE_RANK() OVER (PARTITION BY machine_id, log_date ORDER BY start_datetime ASC)` in the base CTE of query views.

### Q5: Mechanical Plausibility Audit
Audit of 117 logs over the last 90 days revealed only 1 minor anomaly.
- Mechanical time: $M = (\text{end\_meter} - \text{start\_meter}) \times 60 + \text{breakdown\_minutes} + \text{standby\_minutes}$.
- Duration: $D = \text{EXTRACT(EPOCH FROM (end\_datetime - start\_datetime))} / 60$.
- Decision: If $M > D + 30\text{ min}$ on a variable client, hard-block with error code `23514` (`ERR_MECHANICAL_MISMATCH`). If $M > D + 6\text{ min}$, insert a soft-flag into `machine_log_reviews`.

### Q6: Overnight Shifts & Calendar Anchoring
- Shifts spanning midnight (e.g., 20:00 to 04:00) have `end_time <= start_time`.
- Invariant: `log_date` is ALWAYS the shift start date in IST. `end_datetime` is set to `log_date + 1 day`.
- The 7-day retrospective window strictly checks `log_date` against `(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date`.

### Q7: Immutability & Decoupled Reviews
Because `trg_enforce_machine_hour_logs_immutable` prohibits any `UPDATE` on `machine_hour_logs`, supervisor review flags and approval/rejection outcomes MUST live in a separate table:
`public.machine_log_reviews (id, log_id REFERENCES machine_hour_logs(id) ON DELETE CASCADE, status CHECK ('flagged', 'approved', 'rejected'), flagged_reasons text[], reviewed_by, reviewed_at, review_notes)`.

### Q8: Overtime Basis (`ot_basis`)
- Fixed clients: `ot_basis = 'stored'`. Uses existing stored columns (`normal_working_hours`, `overtime_hours`).
- Variable clients: `ot_basis = 'daily'`. Stored columns hold `duration_hours` and `0`. Overtime is computed dynamically at read time in `machine_hour_log_effective` using a window function partitioned by `(operator_id, log_date)` ordered by `start_datetime ASC`.

### Q9: Standby Architecture
- **Full-day standby**: Logged when machine is idle all day due to weather or client stoppage. `is_standby = true`, `start_meter == end_meter`, `duration = 0`, `standby_reason` required (`weather_heavy_rain`, `client_site_stoppage`, `client_no_material`, `client_requested_standby`). Automatically flagged for supervisor review.
- **Partial-day standby**: Logged within a normal working shift via `standby_minutes integer DEFAULT 0`.
- Standby days are marked as `present` in attendance, but excluded from machine running billing unless specified by contract.

### Q10: Assignment & Roster Flexibility
- For variable clients, shift presets are nominal templates (`S1`: 08:00–16:00, `S2`: 16:00–00:00, `S3`: 00:00–08:00).
- `assign_operator_machine_atomic`, `save_machine_roster_atomic`, and `trg_sync_operator_shift_ranges` skip nominal time overlap checks when `clients.shift_type = 'variable'`.

---

## 3. Architecture Decisions Summary (D-1 to D-11)

| Decision | Summary |
|---|---|
| **D-1** | `clients.shift_type` column (`'fixed'` default, `'variable'`). |
| **D-2** | Decoupled `machine_log_reviews` table for audit flags and supervisor actions. |
| **D-3** | `machine_hour_logs.ot_basis` (`'stored'` vs `'daily'`). |
| **D-4** | `machine_hour_log_effective` view provides unified read-model with read-time overtime calculation. |
| **D-5** | `shift_code` preserved on insert; "Shift 1/2/3" display label derived via `DENSE_RANK()`. |
| **D-6** | Full-day standby logged as zero-duration log with `is_standby = true` and `standby_reason`. |
| **D-7** | Partial idle captured as `standby_minutes` within regular shift log. |
| **D-8** | Mechanical plausibility guard: soft flag on $>6\text{m}$, hard error on $>30\text{m}$ for variable shifts. |
| **D-9** | Replaced logs (`replaces_log_id`) and rejected logs excluded from calculations in views. |
| **D-10** | `log_date` strictly anchors to shift start; overnight shifts cross to next calendar day. |
| **D-11** | Variable shifts suppressed from fixed shift-end reminders; digest notifications preferred. |
