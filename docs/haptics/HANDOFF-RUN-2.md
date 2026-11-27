# Handoff Report: Run 2 — Canonical Engines, Shared Tiered Limiter & Guards

## 1. Summary of Completed Scope
- **Shared Tiered Limiter**: Implemented pure `HapticRateLimiter` in `packages/utils/src/haptics-limiter.ts`:
  - **Outcome Tier** (`confirm`, `reject`, `warning`) completely bypasses the 60ms global floor.
  - **Micro Tier** (`tap`, `select`, `toggle*`) subject to 60ms global floor and 120ms burst dedupe.
  - Exposes `isOutcomeStale(initiatedAt, now)` staleness guard (>2500ms).
- **Mobile Engine**: `apps/mobile/lib/haptics/*` delegates to `sharedHapticLimiter` from `@reachinternational/utils`, invokes `ReachHapticsModule.kt` for Android `HapticFeedbackConstants`, and falls back to `expo-haptics`.
- **Web Engine**: `apps/web/lib/haptics.ts` delegates to `sharedHapticLimiter` and `WEB_HAPTIC_PATTERNS` from `@reachinternational/design-tokens`.
- **Ownership Opt-in**: Primitives keep button/row press-down haptics silent (`undefined`) until Run 3 call sites migrate.
- **Baseline Allowlist for Guards**: Pre-existing call sites (`forgot-password.tsx`, `MobileUserCard.tsx`, `PullToRefresh.tsx`) tracked in a shrinking allowlist, turning into hard error enforcement at the end of Runs 3 & 4.

## 2. Invariants for Next Run (Run 3)
- Call-site cleanup occurs family-by-family.
- Delete redundant handler call and adopt primitive in the exact same commit.
- Never leave a gesture with zero or two haptics.
