# Canonical Haptic Feedback Matrix — ReachInternational Monorepo

> **RUN 1 DELIVERABLE — CANONICAL HAPTIC MATRIX (THE SINGLE SOURCE OF TRUTH)**  
> **Date**: 2026-11-27  
> **Monorepo Branch**: `feat/haptics-rebuild`  
> **Target Authorities**: Vercel Geist Design System (`DESIGN.md`), Global Engineering Rules (`AGENTS.md`), Web-Mobile Parity Contract (`AI/RULES/WEB-MOBILE-PARITY.md`)

This document is **THE SINGLE SOURCE OF TRUTH** for all haptic feedback, vibration patterns, gesture timing, ownership boundaries, and accessibility rules across all applications (`apps/mobile`, `apps/web`) and shared packages. Every cell contains strictly one exact value — no ranges, no "or", and zero ambiguity.

---

## 1. Canonical Semantic Haptic Matrix (Exact Values)

| kind | fires-on (exact gesture) | fires-at | android (HapticFeedbackConstants + SDK fallback) | ios (expo-haptics generator) | web (navigator.vibrate pattern) | intensity tier |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`tap`** | Standard button, icon button, nav tab press | touch-down | `HapticFeedbackConstants.CLOCK_TICK` | `impactAsync(ImpactFeedbackStyle.Light)` | `10ms` | micro |
| **`select`** | Dropdown option, segmented toggle, filter chip, card press | touch-down | `sdk >= 34 ? SEGMENT_TICK : CLOCK_TICK` | `selectionAsync()` | `15ms` | micro |
| **`toggleOn`** | Switch or checkbox transitioned to checked / active state | touch-down / state | `sdk >= 34 ? TOGGLE_ON : CLOCK_TICK` | `selectionAsync()` | `20ms` | state |
| **`toggleOff`** | Switch or checkbox transitioned to unchecked / inactive state | touch-down / state | `sdk >= 34 ? TOGGLE_OFF : CLOCK_TICK` | `selectionAsync()` | `15ms` | state |
| **`longPress`** | Duration threshold reached (context menu / selection mode) | duration threshold | `HapticFeedbackConstants.LONG_PRESS` | `impactAsync(ImpactFeedbackStyle.Medium)` | `none` | state |
| **`dragStart`** | Drag handle picked up, reorder drag initiates | touch-down / drag | `sdk >= 34 ? DRAG_START : CLOCK_TICK` | `impactAsync(ImpactFeedbackStyle.Light)` | `15ms` | state |
| **`dragEnd`** | Reorder item dropped, sheet snap commit, swipe commit | gesture release | `sdk >= 30 ? GESTURE_END : CLOCK_TICK` | `selectionAsync()` | `20ms` | state |
| **`threshold`** | Pull-to-refresh armed boundary crossed, sheet snap crossed | boundary crossed | `sdk >= 34 ? SEGMENT_FREQUENT_TICK : CLOCK_TICK` | `impactAsync(ImpactFeedbackStyle.Light)` | `none` | state |
| **`confirm`** | Server mutation confirmed, shift log saved, roster saved | commit | `sdk >= 30 ? CONFIRM : CONTEXT_CLICK` | `notificationAsync(NotificationFeedbackType.Success)` | `35ms` | outcome |
| **`reject`** | Server error, validation rejection on submit, submission failure | commit | `sdk >= 30 ? REJECT : LONG_PRESS` | `notificationAsync(NotificationFeedbackType.Error)` | `50ms` | outcome |
| **`warning`** | Destructive confirmation modal opened, offline collision alert | state / modal open | `sdk >= 30 ? CONFIRM : CONTEXT_CLICK` | `notificationAsync(NotificationFeedbackType.Warning)` | `30ms` | state |

---

## 2. Ownership Rule & Pressable Variant Matrix

### 2.1 The Single Owner Contract
1. **Exactly One Owner Per Gesture**: Every gesture has strictly one owner.
2. **Primitive Owns Press-Down**: The canonical primitive (`Pressable` on Mobile / web press utility) owns press-down ticks (`tap`, `select`). A component handler MUST NEVER call a press-down haptic if its wrapping primitive already fires it.
3. **Handler Owns Commit & Complex Gestures**: Handlers exclusively own outcome haptics (`confirm`, `reject`) and gesture lifecycle transitions (`toggleOn` / `toggleOff`, `dragStart`, `dragEnd`, `threshold`).
4. **Outcome Haptics Fire on Commit Only**: `confirm` and `reject` must NEVER fire on touch-down. They fire strictly when the server mutation resolves or when client-side validation rejects form submission.

### 2.2 Pressable Variant `defaultHaptic` Specification
The table below resolves all matrix inconsistencies in `apps/mobile/components/ui/touch/feedback.ts` and enforces the single-owner rule across all 18 touch variants:

| Variant | `defaultHaptic` | Fires At | Who Owns Haptic | Handler Rule |
| :--- | :--- | :--- | :--- | :--- |
| **`buttonPrimary`** | `tap` | touch-down | Primitive (`Pressable`) | Handler must NOT fire `tap` or `select`; fires `confirm` / `reject` on commit |
| **`buttonSecondary`** | `tap` | touch-down | Primitive (`Pressable`) | Handler must NOT fire `tap` or `select`; fires `confirm` / `reject` on commit |
| **`buttonDanger`** | `tap` | touch-down | Primitive (`Pressable`) | **FIX INCONSISTENCY**: Changed from `reject` to `tap`. Reject belongs on commit! |
| **`buttonOutline`** | `tap` | touch-down | Primitive (`Pressable`) | Handler must NOT fire `tap` or `select` |
| **`buttonGhost`** | `tap` | touch-down | Primitive (`Pressable`) | Handler must NOT fire `tap` or `select` |
| **`iconButton`** | `tap` | touch-down | Primitive (`Pressable`) | Handler must NOT fire `tap` or `select` |
| **`card`** | `select` | touch-down | Primitive (`Pressable`) | Handler must NOT fire `select` |
| **`cardSelect`** | `select` | touch-down | Primitive (`Pressable`) | Handler must NOT fire `select` |
| **`listRow`** | `select` | touch-down | Primitive (`Pressable`) | Handler must NOT fire `select` |
| **`pressableRow`** | `select` | touch-down | Primitive (`Pressable`) | Handler must NOT fire `select` |
| **`dropdownOption`**| `select` | touch-down | Primitive (`Pressable`) | Handler must NOT fire `select` |
| **`selectorOption`**| `select` | touch-down | Primitive (`Pressable`) | Handler must NOT fire `select` |
| **`navTab`** | `tap` | touch-down | Primitive (`Pressable`) | Tab handler must NOT fire `tap` or `select` |
| **`chip`** | `select` | touch-down | Primitive (`Pressable`) | Chip handler must NOT fire `select` |
| **`toggle`** | `undefined` | state change | **Handler** (`haptics.toggle(on)`) | **FIX INCONSISTENCY**: Removed `toggleOn` from primitive; handler calls `toggle(on)` |
| **`segmentedOption`**| `select` | touch-down | Primitive (`Pressable`) | Handler must NOT fire `select` |
| **`menuItem`** | `select` | touch-down | Primitive (`Pressable`) | Handler must NOT fire `select` |
| **`fab`** | `tap` | touch-down | Primitive (`Pressable`) | **FIX INCONSISTENCY**: Changed from `confirm` to `tap`. Outcome haptics fire on commit |
| **`longPressRow`** | `longPress` | threshold | Primitive (`handleLongPress`) | Handler owns context menu presentation |
| **`scrollbarThumb`**| `undefined` | N/A | None (silent) | Silent |
| **`plain`** | `undefined` | N/A | None / Explicit prop | Allows explicit `haptic` prop override |

---

## 3. Web Platform Column Rules (Android Chrome vs iOS Safari)

1. **Android Chrome Supported**:
   - The Web platform executes tactile feedback strictly through the W3C Vibration API (`navigator.vibrate`) on compatible mobile Android browsers (Chrome, Samsung Internet, Firefox Mobile).
   - All durations are short, clean single pulses:
     - Micro tier: `10ms` (`tap`), `15ms` (`select`).
     - State tier: `15ms` (`toggleOff`, `dragStart`), `20ms` (`toggleOn`, `dragEnd`), `30ms` (`warning`).
     - Outcome tier: `35ms` (`confirm`), `50ms` (`reject`).
   - **Zero Multi-Pulse Patterns**: Multi-pulse vibration patterns (e.g. `[100, 50, 100]`) are **STRICTLY PROHIBITED** for routine app interaction to prevent vibration fatigue.
   - **No Alarm Vibe for LongPress / Threshold**: On Android Chrome, prolonged or repeated vibrations read as notifications or ringtones. Therefore, `longPress` and `threshold` on Web are assigned strictly `none` (silent).
2. **iOS Safari Platform Limitation (N/A, Not a Bug)**:
   - WebKit on iOS does not support the W3C Vibration API (`navigator.vibrate` is undefined).
   - Under the Web-Mobile Parity Contract, both platforms share the same semantic matrix row; on iOS Safari, the call silently no-ops. This is a platform limitation, not an architectural defect.

---

## 4. Accessibility Rules & Silence Invariants

Haptic feedback MUST adhere strictly to these 3 non-negotiable accessibility standards:

1. **Screen Reader Active $\rightarrow$ 100% Silent**:
   - When TalkBack (Android) or VoiceOver (iOS) is running, **ALL haptic feedback is silenced immediately**.
   - Preserves existing implementation in `apps/mobile/lib/haptics/index.ts` (`AccessibilityInfo.isScreenReaderEnabled`).
   - *Rationale*: Haptic vibrations physically distort text-to-speech audio output and cause audio-tactile interference for vision-impaired users.
2. **In-App Haptics Toggle Off $\rightarrow$ 100% Silent**:
   - When the user disables haptics in Settings (`isHapticsEnabled() === false`), **ALL haptic feedback is silenced across the application**.
3. **Reduced Haptics Path $\rightarrow$ Outcome Only**:
   - When the device or user enables reduced haptics / sensory reduction:
     - Micro tier (`tap`, `select`) and State tier (`toggleOn`, `toggleOff`, `dragStart`, `dragEnd`, `threshold`, `longPress`, `warning`) are **SILENCED**.
     - Outcome tier (`confirm`, `reject`) remains **ACTIVE** to preserve critical operational confirmation signals for field staff.

---

## 5. Legacy Aliases Migration & Deprecation Table

| Legacy Alias | Current Mapping | Problem | Canonical Target | Run 2 Migration Rule |
| :--- | :--- | :--- | :--- | :--- |
| **`haptics.light()`** | `fire('tap')` | Non-semantic name | `haptics.tap()` | Replace all 7 call sites with `haptics.tap()` |
| **`haptics.success()`** | `fire('confirm')` | Non-semantic name | `haptics.confirm()` | Replace all 26 call sites with `haptics.confirm()` |
| **`haptics.error()`** | `fire('reject')` | Non-semantic name | `haptics.reject()` | Replace all 20 call sites with `haptics.reject()` |
| **`haptics.warning()`** | `fire('select')` | **Semantic drift**: Warning must not be a selection micro-tick! | `haptics.warning()` | Promote `warning` to canonical kind with Medium impact / Warning notification |
| **`haptics.none()`** | No-op | Legacy no-op | Remove / `undefined` | Safe to retain as no-op |
