# Canonical Haptic Matrix (Web & Native Mobile)

> **Single Source of Truth generated directly from `packages/design-tokens/src/haptics.ts`.**  
> *Do not manually edit this file. Run `node scripts/generate-haptic-matrix.mjs` to regenerate.*

---

## 1. Architectural Principles & Invariants

1. **One Haptic Per User Gesture**:
   - A user gesture ends in either a physical transition or an outcome.
   - **Silent Press-Down for Outcome Gestures**: Any control leading to an outcome (such as a save, approve, or submit button) has a **SILENT** press-down. The outcome haptic (`confirm` / `reject`) fires on **COMMIT**, never on touch-down.
   - **Press-Down Ticks**: Exclusively reserved for controls with NO later outcome (`select`, `toggle`, `nav`).
2. **Structural Ownership**:
   - **Primitives** (`components/ui/touch/Pressable.tsx`) exclusively own press-down kinds (`tap`, `select`, `toggleOn`, `toggleOff`).
   - **Handlers** exclusively own recognition (`longPress`, `dragStart`, `dragEnd`, `threshold`) and outcome (`confirm`, `reject`, `warning`) kinds.
3. **Three-Tier Moment Vocabulary**:
   - `touch-down`: Fired on immediate pointer contact (primitives only).
   - `recognition`: Fired when a timer elapses (`longPress`) or physical displacement crosses a threshold (`threshold`, `dragStart`, `dragEnd`).
   - `commit`: Fired on server response or local state save confirmation.
4. **Tiered Rate Limiter & Deduplication**:
   - **Outcome Tier** (`confirm`, `reject`, `warning`) completely bypasses the 60ms global floor.
   - **Micro Tier** is rate-limited to 60ms global floor and 120ms same-kind dedupe.
5. **Platform Realities**:
   - **iOS**: Uses `UIFeedbackGenerator` (`UIImpactFeedbackGenerator`, `UISelectionFeedbackGenerator`, `UINotificationFeedbackGenerator`). Most iPads lack a Taptic Engine and evaluate to silent no-op (N/A).
   - **Android**: Calls `HapticFeedbackConstants` via `ReachHapticsModule.kt` (respects system "touch feedback" setting). Includes backwards-compatible API level fallbacks.
   - **Web**: Uses W3C Vibration API on supported mobile browsers (requires prior user activation). Silent on iOS Safari and desktop browsers.

---

## 2. Canonical Matrix Table

| Semantic Kind | Moment | Tier | Owner | Press-Down Silent | iOS Generator & Style | Android Constant (API Level & Fallback) | Web Vibration (ms) |
| :--- | :---: | :---: | :---: | :---: | :--- | :--- | :---: |
| **`tap`** | `touch-down` | `micro` | `primitive` | No (Tick) | `UIImpactFeedbackGenerator` (light) | `VIRTUAL_KEY` (API 5) | 10ms |
| **`select`** | `touch-down` | `micro` | `primitive` | No (Tick) | `UISelectionFeedbackGenerator` (selectionChanged) | `CLOCK_TICK` (API 21 -> fallback `VIRTUAL_KEY`) | 15ms |
| **`toggleOn`** | `touch-down` | `micro` | `primitive` | No (Tick) | `UIImpactFeedbackGenerator` (light) | `TOGGLE_ON` (API 34 -> fallback `CLOCK_TICK`) | 20ms |
| **`toggleOff`** | `touch-down` | `micro` | `primitive` | No (Tick) | `UIImpactFeedbackGenerator` (light) | `TOGGLE_OFF` (API 34 -> fallback `CLOCK_TICK`) | 15ms |
| **`longPress`** | `recognition` | `gesture` | `handler` | Yes (Silent) | `UIImpactFeedbackGenerator` (heavy) | `LONG_PRESS` (API 3) | Silent (0ms) |
| **`dragStart`** | `recognition` | `gesture` | `handler` | Yes (Silent) | `UIImpactFeedbackGenerator` (medium) | `GESTURE_START` (API 30 -> fallback `VIRTUAL_KEY`) | 15ms |
| **`dragEnd`** | `recognition` | `gesture` | `handler` | Yes (Silent) | `UIImpactFeedbackGenerator` (medium) | `GESTURE_END` (API 30 -> fallback `VIRTUAL_KEY`) | 20ms |
| **`threshold`** | `recognition` | `gesture` | `handler` | Yes (Silent) | `UIImpactFeedbackGenerator` (light) | `VIRTUAL_KEY` (API 5) | Silent (0ms) |
| **`confirm`** | `commit` | `outcome` | `handler` | Yes (Silent) | `UINotificationFeedbackGenerator` (success) | `CONFIRM` (API 30 -> fallback `VIRTUAL_KEY`) | 35ms |
| **`reject`** | `commit` | `outcome` | `handler` | Yes (Silent) | `UINotificationFeedbackGenerator` (error) | `REJECT` (API 30 -> fallback `VIRTUAL_KEY`) | 50ms |
| **`warning`** | `commit` | `outcome` | `handler` | Yes (Silent) | `UINotificationFeedbackGenerator` (warning) | `WARNING` (API 34 -> fallback `VIRTUAL_KEY`) | 30ms |
| **`none`** | `touch-down` | `micro` | `primitive` | Yes (Silent) | `None` (none) | `NONE` (API 1) | Silent (0ms) |

---

## 3. Machine-Readable Schema

Directly importable via TypeScript:
```ts
import { CANONICAL_HAPTIC_MATRIX, WEB_HAPTIC_PATTERNS } from '@reachinternational/design-tokens';
```
