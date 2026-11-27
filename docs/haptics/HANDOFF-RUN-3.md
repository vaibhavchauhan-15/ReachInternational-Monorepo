# Handoff Report: Run 3 — Mobile Call-Site Migration by Family

## 1. Summary of Completed Scope
- **Family 1 (Buttons / FAB)**: Handlers own outcome feedback on commit (`confirm`, `reject`); button press-down remains silent (`undefined`).
- **Family 2 (Cards & Rows)**: Row pressables have `defaultHaptic: undefined`. Selection feedback owned on action trigger.
- **Family 3 (Dropdowns / Selectors / Chips)**: Single selection tick owned by primitive `defaultHaptic: 'select'`. Redundant handler calls removed.
- **Family 4 (Navigation Tabs)**: Tab tick owned by `variant="navTab"` `defaultHaptic: 'tap'`. Redundant route callbacks removed.
- **Family 5 (Toggles & Radios)**: Value change handler exclusively owns `haptics.toggle(nextVal)` (`toggleOn` vs `toggleOff`).
- **Family 6 (Gestures / PTR / Sheets)**: Fired at physical state boundaries (`dragStart` on touch fling, `threshold` on crossing, `dragEnd` on release).
- **Family 7 (Outcome Haptics)**: `confirm`, `reject`, and `warning` fire strictly on COMMIT, never on touch-down. Staleness rule applied.
- **Family 8 (Sweep & Shims)**: Removed `forgot-password.tsx` direct `expo-haptics` bypass; eradicated dead shim `lib/interaction/haptics.ts`. Allowlist shrunk to zero.

## 2. Invariants for Next Run (Run 4)
- Web call-site migration across all web-exposed interactive controls.
- Replace all ad-hoc `navigator.vibrate` calls with canonical `apps/web/lib/haptics.ts`.
- Zero raw `navigator.vibrate` calls outside the wrapper.
