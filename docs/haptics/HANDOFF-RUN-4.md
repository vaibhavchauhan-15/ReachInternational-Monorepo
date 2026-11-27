# Handoff Report: Run 4 — Web Call-Site Migration

## 1. Summary of Completed Scope
- **Ad-Hoc `navigator.vibrate` Replacement**:
  - `MobileUserCard.tsx`: Replaced `navigator.vibrate(12)` on long-press selection with canonical `haptics.select()` (15ms).
  - `PullToRefresh.tsx`: Replaced threshold (silent on web), release dragEnd (20ms), and success completion confirm (35ms).
- **Semantic Web Wiring with Micro-Tier Restraint**:
  - `Switch.tsx`: Wired `haptics.toggle(e.target.checked)` (20ms on, 15ms off).
  - `SegmentedToggle.tsx`: Wired `haptics.select()` (15ms).
  - `Toast.tsx`: Wired outcome commit haptics: `confirm` on success (35ms), `reject` on error (50ms), `warning` on warning (30ms), `info` silent (0ms).
- **Permanent CI Ban**:
  - ESLint `no-restricted-syntax` rule active across `apps/web`.
  - Zero raw `navigator.vibrate` calls outside `apps/web/lib/haptics.ts`.

## 2. Invariants for Next Run (Run 5)
- Full regression battery against Run 1 baseline.
- AST inventory re-scan with zero unclassified rows.
- Full physical device disclosure (VERIFIED / NOT VERIFIED / N/A).
