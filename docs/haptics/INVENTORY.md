# Haptic Feedback Inventory — ReachInternational Monorepo

> **RUN 1 DELIVERABLE — AUDIT INVENTORY (READ-ONLY AUDIT)**  
> **Date**: 2026-11-27  
> **Monorepo Branch**: `feat/haptics-rebuild`  
> **Target Authorities**: Vercel Geist Design System (`DESIGN.md`), Global Engineering Rules (`AGENTS.md`), Web-Mobile Parity Contract (`AI/RULES/WEB-MOBILE-PARITY.md`)

This document is the authoritative, exhaustive line-by-line audit of every haptic and vibration trigger across both Native Mobile (`apps/mobile`) and Web (`apps/web`).

---

## 1. Executive Summary & Defect Metrics

| Metric | Mobile (`apps/mobile`) | Web (`apps/web`) | Monorepo Total |
| :--- | :--- | :--- | :--- |
| **Files Audited** | 427 | 1,064 | 1,491 |
| **Files with Haptic / Vibration Triggers** | 115 | 2 | 117 |
| **Total Recorded Firing Sites** | 447 | 4 | 451 |
| **Potential Double-Fire Sites (Pressable + Handler)** | 104 | 0 | 104 |
| **Double-Fire Risk Files (Using Pressable + Haptics)** | 71 | 0 | 71 |
| **Bypass Defects (Raw imports / Ad-hoc vibrate)** | 1 (forgot-password JSDoc) | 4 | 5 |
| **Legacy Alias Firing Sites (`light`, `success`, `warning`, `error`)** | 67 | 0 | 67 |
| **Semantic Drift Sites (`haptics.warning` mapping to `select`)** | 14 | 0 | 14 |
| **Dead Shim Files (`lib/interaction/haptics.ts`)** | 2 | 0 | 2 |

---

## 2. Seed Findings & Anomaly Taxonomy

### 2.1 Anomaly Classifications
1. **`double-fire`**: A component is wrapped in canonical `Pressable` with a non-undefined `defaultHaptic` (or `haptic` prop) that fires on touch-down, while the component's `onPress` handler simultaneously calls an explicit `haptics.*()` function. Depending on timing, this produces either an immediate double-buzz or causes the handler's haptic to be dropped by the rate-limiter.
2. **`bypass`**: Bypasses the centralized semantic haptics API:
   - Web components calling `navigator.vibrate()` directly with arbitrary millisecond constants (12ms, 15ms, 8ms).
   - Direct imports or mentions of `expo-haptics` outside `apps/mobile/lib/haptics/index.ts`.
3. **`wrong-kind`**: Semantic mismatch or incorrect timing:
   - Legacy `warning: () => fire('select')` emitting a subtle selection tick when opening high-stakes destructive dialogs (delete user, delete machine, offline collision).
   - Emitting micro `tap` / `select` haptics on server commit rather than `confirm`.
   - Firing haptics inside `useEffect` on screen entry (violating the "never on screen entry" rule).
4. **`legacy-alias`**: Calling deprecated aliases (`haptics.light()`, `haptics.success()`, `haptics.error()`, `haptics.warning()`) instead of canonical semantic kinds.
5. **`dead`**: Dead shim or re-export file with zero consumers in the entire codebase (`apps/mobile/lib/interaction/haptics.ts` and `apps/mobile/lib/interaction/index.ts`).

---

## 3. Double-Fire Risk Analysis (71 Files with Pressable + Explicit Haptics)

The table below audits all 71 files that import both canonical `Pressable` and `haptics`. Each is classified into **Actual Double-Fire** (primitive fires on press-down AND handler fires a competing press-down haptic) vs **Single-Fire / Two-Stage Outcome** (primitive fires press-down tick, and handler fires outcome `confirm` / `reject` on server commit):

| File Path | Pressable Variants Used | Primitive Default Haptic | Handler Haptic Called | Classification | Required Run 2+ Action |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `apps/mobile/app/(app)/approvals.tsx` | `buttonPrimary, card (default), chip, buttonGhost` | Variable by variant | `select, threshold, reject` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/app/(app)/attendance.tsx` | `card, chip, iconButton, outline, fab` | Variable by variant | `success` | Valid Two-Stage (Primitive press + Handler commit) | Retain handler outcome haptic on commit |
| `apps/mobile/app/(app)/clients/index.tsx` | `buttonGhost` | Variable by variant | `success, warning, reject, confirm, select, tap` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/app/(app)/machines.tsx` | `chip` | Variable by variant | `select, confirm, reject` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/app/(app)/notifications.tsx` | `plain` | Variable by variant | `select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/app/(app)/payroll.tsx` | `chip, iconButton, buttonPrimary, buttonSecondary` | Variable by variant | `confirm, reject` | Valid Two-Stage (Primitive press + Handler commit) | Retain handler outcome haptic on commit |
| `apps/mobile/app/(app)/profile/documents.tsx` | `card (default)` | Variable by variant | `select, confirm, reject` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/app/(app)/profile/index.tsx` | `iconButton, ghost, buttonSecondary, buttonGhost, card (default), card` | Variable by variant | `select, confirm, warning, reject` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/app/(app)/settings/about/about-us.tsx` | `card` | Variable by variant | `select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/app/(app)/settings/about/support.tsx` | `card` | Variable by variant | `select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/app/(app)/settings/account/change-email.tsx` | `iconButton` | Variable by variant | `reject, select, confirm` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/app/(app)/settings/account/change-password.tsx` | `iconButton` | Variable by variant | `reject, select, confirm` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/app/(app)/settings/index.tsx` | `card` | Variable by variant | `select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/app/(app)/settings/preferences/font-size.tsx` | `listRow` | Variable by variant | `select, confirm` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/app/(app)/settings/preferences/index.tsx` | `card` | Variable by variant | `confirm` | Valid Two-Stage (Primitive press + Handler commit) | Retain handler outcome haptic on commit |
| `apps/mobile/app/(app)/users.tsx` | `buttonPrimary, card (default), iconButton, buttonSecondary, buttonDanger` | Variable by variant | `tap, reject, confirm, select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/app/(auth)/forgot-password.tsx` | `plain, buttonPrimary, iconButton` | Variable by variant | `select, light, reject, confirm` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/app/(auth)/login.tsx` | `plain, toggle, buttonPrimary` | Variable by variant | `select, light, toggle, reject, confirm` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/app/(auth)/onboarding.tsx` | `iconButton` | Variable by variant | `reject, confirm` | Valid Two-Stage (Primitive press + Handler commit) | Retain handler outcome haptic on commit |
| `apps/mobile/app/(auth)/signup.tsx` | `plain, toggle` | Variable by variant | `select, error, reject, confirm` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/approvals/MobileApprovalCard.tsx` | `card (default), buttonGhost, buttonPrimary` | Variable by variant | `select, confirm, reject` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/assignments/AssignMachineToOperatorModal.tsx` | `ghost, card (default)` | Variable by variant | `reject, confirm, select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/assignments/AssignmentBottomSheet.tsx` | `card (default)` | Variable by variant | `select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/assignments/AssignmentSearchInput.tsx` | `card (default)` | Variable by variant | `select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/assignments/AssignmentSelectableList.tsx` | `card (default)` | Variable by variant | `reject, select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/assignments/AssignmentSelectionSummary.tsx` | `card (default)` | Variable by variant | `confirm, select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/assignments/AssignmentShiftPicker.tsx` | `card (default)` | Variable by variant | `select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/assignments/AssignSupervisorToClientModal.tsx` | `card (default)` | Variable by variant | `confirm, reject, select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/clients/AssignClientSupervisorModal.tsx` | `buttonGhost, card` | Variable by variant | `confirm, reject, select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/clients/ClientActionsModal.tsx` | `buttonGhost, card` | Variable by variant | `select, tap, warning` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/clients/ClientDetailView.tsx` | `buttonGhost, chip` | Variable by variant | `tap, confirm, reject, select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/clients/MobileClientCard.tsx` | `card, buttonOutline` | Variable by variant | `select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/documents/MobileDocumentUploadCard.tsx` | `outline, ghost, iconButton` | Variable by variant | `select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/documents/MobileDocumentViewerModal.tsx` | `plain, buttonPrimary` | Variable by variant | `select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/machines/MachineDetailView.tsx` | `segmentedOption, iconButton, outline, ghost, chip` | Variable by variant | `confirm, select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/machines/MachineFilterPanel.tsx` | `buttonSecondary, plain` | Variable by variant | `select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/machines/MachineModal.tsx` | `iconButton, card, ghost, listRow, primary, outline` | Variable by variant | `select, confirm, reject` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/machines/MobileMachineCard.tsx` | `plain` | Variable by variant | `select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/machines/MultiUserSelectModal.tsx` | `iconButton, listRow, outline` | Variable by variant | `select, confirm` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/navigation/MobileBottomNav.tsx` | `navTab` | Variable by variant | `tap` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/notifications/MobileNotificationBell.tsx` | `plain` | Variable by variant | `select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/offline/OfflineBanner.tsx` | `chip` | Variable by variant | `light, success, warning` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/operations/MobileAssignPersonnelModal.tsx` | `iconButton, card, ghost, listRow, outline, primary` | Variable by variant | `select, tap, confirm, reject` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/operations/MobileConflictResolutionModal.tsx` | `iconButton, card` | Variable by variant | `reject, confirm` | Valid Two-Stage (Primitive press + Handler commit) | Retain handler outcome haptic on commit |
| `apps/mobile/components/operations/MobileOperatorEntryCard.tsx` | `card (default), buttonDanger, buttonSecondary, fab` | Variable by variant | `toggle, select, confirm, reject` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/operations/MobileOperatorHistoryCard.tsx` | `iconButton` | Variable by variant | `tap` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/operations/MobileOperatorHistoryTab.tsx` | `chip, iconButton, outline` | Variable by variant | `success, select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/operations/MobileTodayShiftMonitorTab.tsx` | `ghost, chip, outline, plain` | Variable by variant | `confirm, tap` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/operations/SiteMovementModal.tsx` | `iconButton` | Variable by variant | `reject, confirm` | Valid Two-Stage (Primitive press + Handler commit) | Retain handler outcome haptic on commit |
| `apps/mobile/components/settings/SettingsRadioOption.tsx` | `listRow` | Variable by variant | `select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/settings/SettingsRow.tsx` | `listRow` | Variable by variant | `select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/settings/SettingsValueRow.tsx` | `listRow` | Variable by variant | `select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/ui/CustomDatePicker.tsx` | `iconButton, plain, outline, card (default)` | Variable by variant | `select, confirm` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/ui/DropdownFilterSelector.tsx` | `listRow, outline, card (default)` | Variable by variant | `select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/ui/EmptyState.tsx` | `buttonPrimary, buttonGhost` | Variable by variant | `select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/ui/ErrorState.tsx` | `buttonPrimary, buttonGhost` | Variable by variant | `select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/ui/FilterSidebar.tsx` | `card (default), iconButton, buttonSecondary, buttonPrimary` | Variable by variant | `confirm, select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/ui/FilterToolbar.tsx` | `chip` | Variable by variant | `select, success` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/ui/MobileHeader.tsx` | `plain` | Variable by variant | `select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/ui/overlay/Toast.tsx` | `iconButton` | Variable by variant | `confirm, reject, select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/ui/Pagination.tsx` | `buttonSecondary, chip` | Variable by variant | `select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/ui/PermissionDeniedView.tsx` | `buttonPrimary` | Variable by variant | `select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/ui/SearchInput.tsx` | `plain` | Variable by variant | `select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/ui/ShiftCardSelector.tsx` | `segmentedOption` | Variable by variant | `select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/ui/SlowNetworkBanner.tsx` | `chip, iconButton` | Variable by variant | `select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/ui/TimeInput.tsx` | `iconButton, segmentedOption` | Variable by variant | `select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/ui/TimePickerDialog.tsx` | `plain, buttonSecondary, buttonPrimary` | Variable by variant | `select, reject, confirm` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/users/PasswordResetModal.tsx` | `iconButton, primary` | Variable by variant | `confirm, reject` | Valid Two-Stage (Primitive press + Handler commit) | Retain handler outcome haptic on commit |
| `apps/mobile/components/users/UserDetailView.tsx` | `outline, plain, primary, iconButton, chip, buttonPrimary` | Variable by variant | `select, tap, confirm, reject` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |
| `apps/mobile/components/users/UserEditModal.tsx` | `iconButton` | Variable by variant | `success, error` | Valid Two-Stage (Primitive press + Handler commit) | Retain handler outcome haptic on commit |
| `apps/mobile/components/users/UserTouchCard.tsx` | `card, buttonOutline` | Variable by variant | `select` | Actual Double-Fire Risk | Remove redundant handler press-down haptic; let Pressable own it |

---

## 4. Complete Line-by-Line Inventory of All Haptic Firing Sites

### 4.1 Canonical Primitives & Foundation (`apps/mobile/lib/haptics/`, `components/ui/touch/`)
| File:Line | Trigger UI (Element / Gesture) | Kind Fired | Fired From | Moment | Problem | Target Matrix Row |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `apps/mobile/lib/haptics/index.ts:163` | Legacy alias light | `tap` | Primitive export | Touch-down | legacy-alias | `tap` |
| `apps/mobile/lib/haptics/index.ts:164` | Legacy alias success | `confirm` | Primitive export | Commit | legacy-alias | `confirm` |
| `apps/mobile/lib/haptics/index.ts:165` | Legacy alias warning | `select` | Primitive export | Touch-down / state | wrong-kind | `warning` (Medium impact) |
| `apps/mobile/lib/haptics/index.ts:166` | Legacy alias error | `reject` | Primitive export | Commit | legacy-alias | `reject` |
| `apps/mobile/lib/interaction/haptics.ts:1` | Dead re-export shim | Re-export | File module | N/A | dead | Delete file in Run 2 |
| `apps/mobile/lib/interaction/index.ts:1` | Dead re-export shim | Re-export | File module | N/A | dead | Delete file in Run 2 |
| `apps/mobile/components/ui/touch/Pressable.tsx:229` | Canonical Pressable | `targetHaptic` | Pressable core | Touch-down | primitive-owner | Matrix `defaultHaptic` |
| `apps/mobile/components/ui/touch/Pressable.tsx:238` | Long press row | `longPress` | Pressable core | Duration threshold | primitive-owner | `longPress` |

### 4.2 Authentication Screens (`apps/mobile/app/(auth)/*`)
| File:Line | Trigger UI (Element / Gesture) | Kind Fired | Fired From | Moment | Problem | Target Matrix Row |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `apps/mobile/app/(auth)/forgot-password.tsx:50` | Form Submit / Approve CTA | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/app/(auth)/forgot-password.tsx:55` | Form Submit / Approve CTA | `light` | onPress handler | press-down | legacy-alias | double-fire | `tap` |
| `apps/mobile/app/(auth)/forgot-password.tsx:62` | Destructive CTA | `light` | onPress handler | press-down | legacy-alias | double-fire | `tap` |
| `apps/mobile/app/(auth)/forgot-password.tsx:67` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(auth)/forgot-password.tsx:74` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(auth)/forgot-password.tsx:99` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(auth)/forgot-password.tsx:103` | Destructive CTA | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/app/(auth)/forgot-password.tsx:108` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(auth)/forgot-password.tsx:114` | Destructive CTA | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/app/(auth)/forgot-password.tsx:122` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(auth)/forgot-password.tsx:125` | Destructive CTA | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/app/(auth)/forgot-password.tsx:129` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(auth)/login.tsx:145` | Destructive CTA | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/app/(auth)/login.tsx:151` | Destructive CTA | `light` | onPress handler | press-down | legacy-alias | double-fire | `tap` |
| `apps/mobile/app/(auth)/login.tsx:159` | Destructive CTA | `toggle` | onPress handler | press-down | double-fire | `toggle` |
| `apps/mobile/app/(auth)/login.tsx:165` | Form Submit / Approve CTA | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/app/(auth)/login.tsx:170` | Form Submit / Approve CTA | `select` | handler / callback | other | none | `select` |
| `apps/mobile/app/(auth)/login.tsx:177` | Form Submit / Approve CTA | `light` | handler / callback | other | legacy-alias | `tap` |
| `apps/mobile/app/(auth)/login.tsx:197` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(auth)/login.tsx:210` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(auth)/login.tsx:227` | Form Submit / Approve CTA | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/app/(auth)/login.tsx:240` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(auth)/onboarding.tsx:526` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(auth)/onboarding.tsx:532` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(auth)/onboarding.tsx:610` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(auth)/onboarding.tsx:617` | Destructive CTA | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/app/(auth)/onboarding.tsx:627` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(auth)/signup.tsx:95` | Form Submit / Approve CTA | `select` | handler / callback | other | none | `select` |
| `apps/mobile/app/(auth)/signup.tsx:222` | Form Submit / Approve CTA | `select` | handler / callback | other | none | `select` |
| `apps/mobile/app/(auth)/signup.tsx:485` | Button / Pressable | `select` | handler / callback | other | none | `select` |
| `apps/mobile/app/(auth)/signup.tsx:717` | Form Submit / Approve CTA | `error` | handler / callback | other | legacy-alias | `reject` |
| `apps/mobile/app/(auth)/signup.tsx:750` | Form Submit / Approve CTA | `error` | handler / callback | other | legacy-alias | `reject` |
| `apps/mobile/app/(auth)/signup.tsx:764` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(auth)/signup.tsx:810` | Form Submit / Approve CTA | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/app/(auth)/signup.tsx:860` | Form Submit / Approve CTA | `error` | handler / callback | other | legacy-alias | `reject` |

### 4.3 App Screens (`apps/mobile/app/(app)/*`)
| File:Line | Trigger UI (Element / Gesture) | Kind Fired | Fired From | Moment | Problem | Target Matrix Row |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `apps/mobile/app/(app)/approvals.tsx:287` | Filter chip / badge | `select` | handler / callback | other | none | `select` |
| `apps/mobile/app/(app)/approvals.tsx:296` | Filter chip / badge | `threshold` | handler / callback | other | none | `threshold` |
| `apps/mobile/app/(app)/approvals.tsx:325` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/approvals.tsx:380` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/approvals.tsx:411` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/approvals.tsx:461` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/approvals.tsx:738` | Modal / Dialog action | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/app/(app)/approvals.tsx:969` | Button / Pressable | `threshold` | handler / callback | other | none | `threshold` |
| `apps/mobile/app/(app)/attendance.tsx:961` | Search input action | `success` | onPress handler | press-down | legacy-alias | double-fire | `confirm` |
| `apps/mobile/app/(app)/clients/index.tsx:193` | Modal / Dialog action | `success` | handler / callback | other | legacy-alias | `confirm` |
| `apps/mobile/app/(app)/clients/index.tsx:732` | Modal / Dialog action | `warning` | handler / callback | other | wrong-kind | `warning (or confirm/reject)` |
| `apps/mobile/app/(app)/clients/index.tsx:752` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/clients/index.tsx:754` | Destructive CTA | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/app/(app)/clients/index.tsx:759` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/clients/index.tsx:768` | Destructive CTA | `select` | handler / callback | other | none | `select` |
| `apps/mobile/app/(app)/clients/index.tsx:778` | Tab / Segment option | `select` | handler / callback | other | none | `select` |
| `apps/mobile/app/(app)/clients/index.tsx:788` | Tab / Segment option | `select` | handler / callback | other | none | `select` |
| `apps/mobile/app/(app)/clients/index.tsx:802` | Modal / Dialog action | `tap` | handler / callback | other | none | `tap` |
| `apps/mobile/app/(app)/clients/index.tsx:810` | Modal / Dialog action | `select` | handler / callback | other | none | `select` |
| `apps/mobile/app/(app)/clients/index.tsx:921` | Filter chip / badge | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/app/(app)/dashboard.tsx:158` | Pull to refresh | `select` | handler / callback | other | none | `select` |
| `apps/mobile/app/(app)/machines.tsx:549` | Tab / Segment option | `select` | handler / callback | other | none | `select` |
| `apps/mobile/app/(app)/machines.tsx:1071` | Tab / Segment option | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/app/(app)/machines.tsx:1074` | Tab / Segment option | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/notifications.tsx:254` | Button / Pressable | `select` | handler / callback | other | none | `select` |
| `apps/mobile/app/(app)/notifications.tsx:277` | Button / Pressable | `select` | handler / callback | other | none | `select` |
| `apps/mobile/app/(app)/notifications.tsx:305` | Filter chip / badge | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/app/(app)/notifications.tsx:330` | Filter chip / badge | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/app/(app)/payroll.tsx:201` | Tab / Segment option | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/app/(app)/payroll.tsx:206` | Tab / Segment option | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/profile/documents.tsx:114` | Modal / Dialog action | `select` | handler / callback | other | none | `select` |
| `apps/mobile/app/(app)/profile/documents.tsx:117` | Modal / Dialog action | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/app/(app)/profile/documents.tsx:120` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/profile/documents.tsx:130` | Destructive CTA | `select` | handler / callback | other | none | `select` |
| `apps/mobile/app/(app)/profile/documents.tsx:142` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/profile/documents.tsx:155` | Form Submit / Approve CTA | `select` | handler / callback | other | none | `select` |
| `apps/mobile/app/(app)/profile/documents.tsx:163` | Form Submit / Approve CTA | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/app/(app)/profile/documents.tsx:166` | Destructive CTA | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/app/(app)/profile/documents.tsx:174` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/profile/documents.tsx:193` | Pull to refresh | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/app/(app)/profile/documents.tsx:207` | Card selection | `select` | handler / callback | other | none | `select` |
| `apps/mobile/app/(app)/profile/documents.tsx:590` | Destructive CTA | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/app/(app)/profile/documents.tsx:740` | Destructive CTA | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/app/(app)/profile/documents.tsx:794` | Button / Pressable | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/app/(app)/profile/index.tsx:338` | Pull to refresh | `select` | handler / callback | other | none | `select` |
| `apps/mobile/app/(app)/profile/index.tsx:348` | Button / Pressable | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/app/(app)/profile/index.tsx:361` | Button / Pressable | `warning` | handler / callback | other | wrong-kind | `warning (or confirm/reject)` |
| `apps/mobile/app/(app)/profile/index.tsx:379` | Tab / Segment option | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/app/(app)/profile/index.tsx:386` | Tab / Segment option | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/profile/index.tsx:397` | Button / Pressable | `select` | handler / callback | other | none | `select` |
| `apps/mobile/app/(app)/profile/index.tsx:409` | Tab / Segment option | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/profile/index.tsx:412` | Tab / Segment option | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/app/(app)/profile/index.tsx:448` | Tab / Segment option | `warning` | handler / callback | other | wrong-kind | `warning (or confirm/reject)` |
| `apps/mobile/app/(app)/profile/index.tsx:467` | Tab / Segment option | `reject` | mutation callback / async handler | commit | none | `reject` |
| `apps/mobile/app/(app)/profile/index.tsx:470` | Tab / Segment option | `confirm` | mutation callback / async handler | commit | none | `confirm` |
| `apps/mobile/app/(app)/profile/index.tsx:478` | Tab / Segment option | `reject` | mutation callback / async handler | commit | none | `reject` |
| `apps/mobile/app/(app)/profile/index.tsx:521` | Form Submit / Approve CTA | `select` | handler / callback | other | none | `select` |
| `apps/mobile/app/(app)/profile/index.tsx:549` | Tab / Segment option | `select` | handler / callback | other | none | `select` |
| `apps/mobile/app/(app)/profile/index.tsx:1025` | Button / Pressable | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/app/(app)/running-logs.tsx:431` | Modal / Dialog action | `select` | onPress handler | press-down | none | `select` |
| `apps/mobile/app/(app)/settings/about/about-us.tsx:54` | Button / Pressable | `select` | handler / callback | other | none | `select` |
| `apps/mobile/app/(app)/settings/about/about-us.tsx:59` | Button / Pressable | `select` | handler / callback | other | none | `select` |
| `apps/mobile/app/(app)/settings/about/about-us.tsx:64` | Button / Pressable | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/app/(app)/settings/about/support.tsx:43` | Button / Pressable | `select` | handler / callback | other | none | `select` |
| `apps/mobile/app/(app)/settings/about/support.tsx:48` | Button / Pressable | `select` | handler / callback | other | none | `select` |
| `apps/mobile/app/(app)/settings/about/support.tsx:53` | Button / Pressable | `select` | handler / callback | other | none | `select` |
| `apps/mobile/app/(app)/settings/about/support.tsx:58` | Button / Pressable | `select` | handler / callback | other | none | `select` |
| `apps/mobile/app/(app)/settings/about/support.tsx:63` | Button / Pressable | `select` | handler / callback | other | none | `select` |
| `apps/mobile/app/(app)/settings/about/support.tsx:68` | Button / Pressable | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/app/(app)/settings/account/change-email.tsx:66` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/settings/account/change-email.tsx:73` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/settings/account/change-email.tsx:79` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/settings/account/change-email.tsx:85` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/settings/account/change-email.tsx:94` | Destructive CTA | `select` | handler / callback | other | none | `select` |
| `apps/mobile/app/(app)/settings/account/change-email.tsx:103` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/settings/account/change-email.tsx:116` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/settings/account/change-email.tsx:120` | Destructive CTA | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/app/(app)/settings/account/change-email.tsx:130` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/settings/account/change-email.tsx:256` | Toggle switch | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/app/(app)/settings/account/change-password.tsx:107` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/settings/account/change-password.tsx:112` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/settings/account/change-password.tsx:117` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/settings/account/change-password.tsx:122` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/settings/account/change-password.tsx:129` | Destructive CTA | `select` | handler / callback | other | none | `select` |
| `apps/mobile/app/(app)/settings/account/change-password.tsx:139` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/settings/account/change-password.tsx:150` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/settings/account/change-password.tsx:153` | Destructive CTA | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/app/(app)/settings/account/change-password.tsx:163` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/settings/account/change-password.tsx:241` | Toggle switch | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/app/(app)/settings/account/change-password.tsx:276` | Toggle switch | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/app/(app)/settings/account/change-password.tsx:391` | Toggle switch | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/app/(app)/settings/account/forgot-password.tsx:59` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/settings/account/forgot-password.tsx:66` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/settings/account/forgot-password.tsx:75` | Destructive CTA | `select` | handler / callback | other | none | `select` |
| `apps/mobile/app/(app)/settings/account/forgot-password.tsx:85` | Destructive CTA | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/app/(app)/settings/account/forgot-password.tsx:92` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/settings/account/forgot-password.tsx:96` | Destructive CTA | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/app/(app)/settings/account/forgot-password.tsx:102` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/settings/index.tsx:107` | Modal / Dialog action | `select` | handler / callback | other | none | `select` |
| `apps/mobile/app/(app)/settings/notifications.tsx:159` | Toggle switch | `select` | onPress handler | press-down | none | `select` |
| `apps/mobile/app/(app)/settings/notifications.tsx:169` | Destructive CTA | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/app/(app)/settings/notifications.tsx:176` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/settings/notifications.tsx:180` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/settings/notifications.tsx:190` | Form Submit / Approve CTA | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/app/(app)/settings/notifications.tsx:203` | Toggle switch | `select` | onPress handler | press-down | none | `select` |
| `apps/mobile/app/(app)/settings/preferences/font-size.tsx:247` | Form Submit / Approve CTA | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/app/(app)/settings/preferences/font-size.tsx:255` | Form Submit / Approve CTA | `confirm` | onPress handler | press-down | double-fire | `confirm` |
| `apps/mobile/app/(app)/settings/preferences/index.tsx:60` | Toggle switch | `confirm` | onPress handler | press-down | double-fire | `confirm` |
| `apps/mobile/app/(app)/users.tsx:466` | Destructive CTA | `tap` | handler / callback | other | none | `tap` |
| `apps/mobile/app/(app)/users.tsx:533` | Modal / Dialog action | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/users.tsx:537` | Modal / Dialog action | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/app/(app)/users.tsx:543` | Modal / Dialog action | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/users.tsx:659` | Modal / Dialog action | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/app/(app)/users.tsx:682` | Destructive CTA | `reject` | onPress handler | press-down | double-fire | `reject` |
| `apps/mobile/app/(app)/users.tsx:692` | Tab / Segment option | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/users.tsx:705` | Tab / Segment option | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/app/(app)/users.tsx:726` | Tab / Segment option | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/app/(app)/users.tsx:1186` | Card selection | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/app/(app)/users.tsx:1196` | Button / Pressable | `select` | onPress handler | press-down | double-fire | `select` |

### 4.4 Modals, Dialogs, Cards & UI Components (`apps/mobile/components/*`)
| File:Line | Trigger UI (Element / Gesture) | Kind Fired | Fired From | Moment | Problem | Target Matrix Row |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `apps/mobile/app/+not-found.tsx:136` | Card selection | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/approvals/ApproveAllConfirmModal.tsx:36` | Modal / Dialog action | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/components/approvals/MobileApprovalCard.tsx:795` | Form Submit / Approve CTA | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/approvals/MobileApprovalCard.tsx:801` | Destructive CTA | `confirm` | onPress handler | press-down | double-fire | `confirm` |
| `apps/mobile/components/approvals/MobileApprovalCard.tsx:808` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/approvals/MobileApprovalCard.tsx:815` | Destructive CTA | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/approvals/RejectReasonModal.tsx:42` | Modal / Dialog action | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/approvals/RejectReasonModal.tsx:54` | Modal / Dialog action | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/assignments/AssignMachineToOperatorModal.tsx:272` | Modal / Dialog action | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/assignments/AssignMachineToOperatorModal.tsx:292` | Destructive CTA | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/components/assignments/AssignMachineToOperatorModal.tsx:403` | Modal / Dialog action | `confirm` | mutation callback / async handler | commit | none | `confirm` |
| `apps/mobile/components/assignments/AssignMachineToOperatorModal.tsx:422` | Modal / Dialog action | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/assignments/AssignMachineToOperatorModal.tsx:480` | Form Submit / Approve CTA | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/assignments/AssignMachineToOperatorModal.tsx:499` | Form Submit / Approve CTA | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/assignments/AssignMachineToOperatorModal.tsx:543` | Button / Pressable | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/assignments/AssignmentActionBar.tsx:86` | Form Submit / Approve CTA | `select` | onPress handler | press-down | none | `select` |
| `apps/mobile/components/assignments/AssignmentActionBar.tsx:96` | Form Submit / Approve CTA | `confirm` | onPress handler | press-down | none | `confirm` |
| `apps/mobile/components/assignments/AssignmentBottomSheet.tsx:132` | Modal / Dialog action | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/assignments/AssignmentSearchInput.tsx:63` | Button / Pressable | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/assignments/AssignmentSelectableList.tsx:70` | Tab / Segment option | `reject` | onPress handler | press-down | double-fire | `reject` |
| `apps/mobile/components/assignments/AssignmentSelectableList.tsx:73` | Destructive CTA | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/assignments/AssignmentSelectionSummary.tsx:66` | Destructive CTA | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/components/assignments/AssignmentSelectionSummary.tsx:235` | Destructive CTA | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/assignments/AssignmentShiftPicker.tsx:89` | Button / Pressable | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/assignments/AssignReportingSupervisorModal.tsx:131` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/assignments/AssignReportingSupervisorModal.tsx:182` | Destructive CTA | `confirm` | mutation callback / async handler | commit | none | `confirm` |
| `apps/mobile/components/assignments/AssignReportingSupervisorModal.tsx:204` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/assignments/AssignSupervisorToClientModal.tsx:164` | Destructive CTA | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/components/assignments/AssignSupervisorToClientModal.tsx:168` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/assignments/AssignSupervisorToClientModal.tsx:223` | Form Submit / Approve CTA | `confirm` | mutation callback / async handler | commit | none | `confirm` |
| `apps/mobile/components/assignments/AssignSupervisorToClientModal.tsx:238` | Destructive CTA | `reject` | mutation callback / async handler | commit | none | `reject` |
| `apps/mobile/components/assignments/AssignSupervisorToClientModal.tsx:300` | Form Submit / Approve CTA | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/assignments/AssignSupervisorToClientModal.tsx:335` | Form Submit / Approve CTA | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/clients/AssignClientSupervisorModal.tsx:101` | Destructive CTA | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/components/clients/AssignClientSupervisorModal.tsx:105` | Modal / Dialog action | `reject` | effect | screen entry / effect | wrong-kind | `reject` |
| `apps/mobile/components/clients/AssignClientSupervisorModal.tsx:143` | Form Submit / Approve CTA | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/clients/AssignClientSupervisorModal.tsx:155` | Destructive CTA | `confirm` | mutation callback / async handler | commit | none | `confirm` |
| `apps/mobile/components/clients/AssignClientSupervisorModal.tsx:163` | Destructive CTA | `reject` | mutation callback / async handler | commit | none | `reject` |
| `apps/mobile/components/clients/ClientActionsModal.tsx:90` | Card selection | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/clients/ClientActionsModal.tsx:121` | Card selection | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/clients/ClientActionsModal.tsx:153` | Card selection | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/clients/ClientActionsModal.tsx:185` | Card selection | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/clients/ClientActionsModal.tsx:217` | Card selection | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/clients/ClientActionsModal.tsx:248` | Card selection | `tap` | onPress handler | press-down | double-fire | `tap` |
| `apps/mobile/components/clients/ClientActionsModal.tsx:279` | Destructive CTA | `warning` | onPress handler | press-down | wrong-kind | double-fire | `warning (or confirm/reject)` |
| `apps/mobile/components/clients/ClientDetailView.tsx:167` | Modal / Dialog action | `tap` | handler / callback | other | none | `tap` |
| `apps/mobile/components/clients/ClientDetailView.tsx:301` | Destructive CTA | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/components/clients/ClientDetailView.tsx:306` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/clients/ClientDetailView.tsx:327` | Pull to refresh | `tap` | onPress handler | press-down | double-fire | `tap` |
| `apps/mobile/components/clients/ClientDetailView.tsx:339` | Tab / Segment option | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/clients/ClientDetailView.tsx:751` | Tab / Segment option | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/clients/ClientDetailView.tsx:1068` | Destructive CTA | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/clients/MobileClientCard.tsx:105` | Card selection | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/clients/MobileClientCard.tsx:111` | Card selection | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/clients/MobileClientCard.tsx:121` | Button / Pressable | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/clients/MobileClientCard.tsx:131` | Card selection | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/dashboard/shared/KPICard.tsx:175` | Card selection | `tap` | onPress handler | press-down | none | `tap` |
| `apps/mobile/components/documents/MobileDocumentUploadCard.tsx:93` | Modal / Dialog action | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/documents/MobileDocumentUploadCard.tsx:104` | Destructive CTA | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/documents/MobileDocumentUploadCard.tsx:322` | Destructive CTA | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/documents/MobileDocumentUploadCard.tsx:363` | Button / Pressable | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/documents/MobileDocumentUploadCard.tsx:382` | Modal / Dialog action | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/documents/MobileDocumentUploadCard.tsx:412` | Modal / Dialog action | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/documents/MobileDocumentUploadCard.tsx:429` | Modal / Dialog action | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/documents/MobileDocumentViewerModal.tsx:201` | Button / Pressable | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/documents/MobileDocumentViewerModal.tsx:218` | Modal / Dialog action | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/forms/MobileSubmitButton.tsx:40` | Filter chip / badge | `light` | onPress handler | press-down | legacy-alias | `tap` |
| `apps/mobile/components/machines/DeleteMachineDialog.tsx:37` | Destructive CTA | `warning` | handler / callback | other | wrong-kind | `warning (or confirm/reject)` |
| `apps/mobile/components/machines/DeleteMachineDialog.tsx:53` | Destructive CTA | `error` | handler / callback | other | legacy-alias | `reject` |
| `apps/mobile/components/machines/DeleteMachineDialog.tsx:56` | Destructive CTA | `success` | handler / callback | other | legacy-alias | `confirm` |
| `apps/mobile/components/machines/DeleteMachineDialog.tsx:63` | Modal / Dialog action | `error` | handler / callback | other | legacy-alias | `reject` |
| `apps/mobile/components/machines/MachineCategoryModal.tsx:89` | Button / Pressable | `error` | handler / callback | other | legacy-alias | `reject` |
| `apps/mobile/components/machines/MachineCategoryModal.tsx:102` | Button / Pressable | `error` | handler / callback | other | legacy-alias | `reject` |
| `apps/mobile/components/machines/MachineCategoryModal.tsx:110` | Button / Pressable | `success` | handler / callback | other | legacy-alias | `confirm` |
| `apps/mobile/components/machines/MachineCategoryModal.tsx:119` | Destructive CTA | `error` | handler / callback | other | legacy-alias | `reject` |
| `apps/mobile/components/machines/MachineCategoryModal.tsx:127` | Destructive CTA | `warning` | handler / callback | other | wrong-kind | `warning (or confirm/reject)` |
| `apps/mobile/components/machines/MachineCategoryModal.tsx:143` | Destructive CTA | `success` | handler / callback | other | legacy-alias | `confirm` |
| `apps/mobile/components/machines/MachineCategoryModal.tsx:149` | Modal / Dialog action | `error` | handler / callback | other | legacy-alias | `reject` |
| `apps/mobile/components/machines/MachineDetailView.tsx:485` | Search input action | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/components/machines/MachineDetailView.tsx:591` | Button / Pressable | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/machines/MachineDetailView.tsx:1511` | Tab / Segment option | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/machines/MachineExportModal.tsx:260` | Modal / Dialog action | `success` | handler / callback | other | legacy-alias | `confirm` |
| `apps/mobile/components/machines/MachineExportModal.tsx:271` | Modal / Dialog action | `error` | handler / callback | other | legacy-alias | `reject` |
| `apps/mobile/components/machines/MachineExportModal.tsx:284` | Button / Pressable | `success` | handler / callback | other | legacy-alias | `confirm` |
| `apps/mobile/components/machines/MachineExportModal.tsx:286` | Button / Pressable | `error` | handler / callback | other | legacy-alias | `reject` |
| `apps/mobile/components/machines/MachineExportModal.tsx:336` | Modal / Dialog action | `success` | handler / callback | other | legacy-alias | `confirm` |
| `apps/mobile/components/machines/MachineExportModal.tsx:347` | Modal / Dialog action | `error` | handler / callback | other | legacy-alias | `reject` |
| `apps/mobile/components/machines/MachineFilterPanel.tsx:112` | Toggle switch | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/machines/MachineImportModal.tsx:29` | Modal / Dialog action | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/machines/MachineModal.tsx:530` | Destructive CTA | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/machines/MachineModal.tsx:537` | Destructive CTA | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/machines/MachineModal.tsx:555` | Tab / Segment option | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/machines/MachineModal.tsx:568` | Destructive CTA | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/machines/MachineModal.tsx:578` | Destructive CTA | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/machines/MachineModal.tsx:980` | Modal / Dialog action | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/components/machines/MachineModal.tsx:1002` | Tab / Segment option | `reject` | mutation callback / async handler | commit | none | `reject` |
| `apps/mobile/components/machines/MobileMachineCard.tsx:75` | Button / Pressable | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/machines/MultiUserSelectModal.tsx:144` | Filter chip / badge | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/machines/MultiUserSelectModal.tsx:284` | Form Submit / Approve CTA | `confirm` | onPress handler | press-down | double-fire | `confirm` |
| `apps/mobile/components/navigation/MobileBottomNav.tsx:65` | Tab / Segment option | `tap` | onPress handler | press-down | double-fire | `tap` |
| `apps/mobile/components/navigation/MobileCommandPalette.tsx:135` | Toggle switch | `confirm` | onPress handler | press-down | none | `confirm` |
| `apps/mobile/components/navigation/MobileCommandPalette.tsx:143` | Toggle switch | `confirm` | onPress handler | press-down | none | `confirm` |
| `apps/mobile/components/navigation/MobileCommandPalette.tsx:151` | Button / Pressable | `warning` | handler / callback | other | wrong-kind | `warning (or confirm/reject)` |
| `apps/mobile/components/navigation/MobileCommandPalette.tsx:164` | Toggle switch | `select` | onPress handler | press-down | none | `select` |
| `apps/mobile/components/navigation/MobileMenuDrawer.tsx:100` | Modal / Dialog action | `select` | effect | screen entry / effect | wrong-kind | `select` |
| `apps/mobile/components/navigation/MobileMenuDrawer.tsx:118` | Modal / Dialog action | `warning` | handler / callback | other | wrong-kind | `warning (or confirm/reject)` |
| `apps/mobile/components/navigation/MobileMenuDrawer.tsx:138` | Tab / Segment option | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/notifications/MobileNotificationBell.tsx:27` | Button / Pressable | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/notifications/PostNotificationFeedModal.tsx:139` | Button / Pressable | `warning` | onPress handler | press-down | wrong-kind | `warning (or confirm/reject)` |
| `apps/mobile/components/notifications/PostNotificationFeedModal.tsx:195` | Filter chip / badge | `select` | onPress handler | press-down | none | `select` |
| `apps/mobile/components/offline/OfflineBanner.tsx:60` | Modal / Dialog action | `light` | onPress handler | press-down | legacy-alias | double-fire | `tap` |
| `apps/mobile/components/offline/OfflineBanner.tsx:78` | Button / Pressable | `success` | handler / callback | other | legacy-alias | `confirm` |
| `apps/mobile/components/offline/OfflineBanner.tsx:87` | Button / Pressable | `warning` | handler / callback | other | wrong-kind | `warning (or confirm/reject)` |
| `apps/mobile/components/offline/OfflineCollisionModal.tsx:119` | Form Submit / Approve CTA | `success` | handler / callback | other | legacy-alias | `confirm` |
| `apps/mobile/components/offline/OfflineCollisionModal.tsx:126` | Form Submit / Approve CTA | `error` | handler / callback | other | legacy-alias | `reject` |
| `apps/mobile/components/offline/OfflineCollisionModal.tsx:137` | Destructive CTA | `warning` | handler / callback | other | wrong-kind | `warning (or confirm/reject)` |
| `apps/mobile/components/offline/OfflineCollisionModal.tsx:145` | Modal / Dialog action | `success` | handler / callback | other | legacy-alias | `confirm` |
| `apps/mobile/components/offline/OfflineCollisionModal.tsx:150` | Modal / Dialog action | `error` | handler / callback | other | legacy-alias | `reject` |
| `apps/mobile/components/operations/LogsheetImportModal.tsx:38` | Modal / Dialog action | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/operations/MobileAssignPersonnelModal.tsx:608` | Destructive CTA | `select` | effect | screen entry / effect | wrong-kind | `select` |
| `apps/mobile/components/operations/MobileAssignPersonnelModal.tsx:609` | Destructive CTA | `tap` | handler / callback | other | none | `tap` |
| `apps/mobile/components/operations/MobileAssignPersonnelModal.tsx:610` | Destructive CTA | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/components/operations/MobileAssignPersonnelModal.tsx:611` | Destructive CTA | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/operations/MobileAssignPersonnelModal.tsx:612` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/operations/MobileConflictResolutionModal.tsx:102` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/operations/MobileConflictResolutionModal.tsx:108` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/operations/MobileConflictResolutionModal.tsx:129` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/operations/MobileConflictResolutionModal.tsx:135` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/operations/MobileConflictResolutionModal.tsx:140` | Destructive CTA | `confirm` | mutation callback / async handler | commit | none | `confirm` |
| `apps/mobile/components/operations/MobileConflictResolutionModal.tsx:149` | Modal / Dialog action | `reject` | mutation callback / async handler | commit | none | `reject` |
| `apps/mobile/components/operations/MobileOperatorEntryCard.tsx:409` | Toggle switch | `toggle` | onPress handler | press-down | double-fire | `toggle` |
| `apps/mobile/components/operations/MobileOperatorEntryCard.tsx:562` | Toggle switch | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/operations/MobileOperatorEntryCard.tsx:670` | Destructive CTA | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/components/operations/MobileOperatorEntryCard.tsx:679` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/operations/MobileOperatorEntryCard.tsx:695` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/operations/MobileOperatorEntryCard.tsx:706` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/operations/MobileOperatorEntryCard.tsx:717` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/operations/MobileOperatorEntryCard.tsx:725` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/operations/MobileOperatorEntryCard.tsx:733` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/operations/MobileOperatorEntryCard.tsx:745` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/operations/MobileOperatorEntryCard.tsx:756` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/operations/MobileOperatorEntryCard.tsx:765` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/operations/MobileOperatorEntryCard.tsx:773` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/operations/MobileOperatorEntryCard.tsx:812` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/operations/MobileOperatorEntryCard.tsx:842` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/operations/MobileOperatorEntryCard.tsx:926` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/operations/MobileOperatorEntryCard.tsx:972` | Destructive CTA | `confirm` | mutation callback / async handler | commit | none | `confirm` |
| `apps/mobile/components/operations/MobileOperatorEntryCard.tsx:1124` | Destructive CTA | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/components/operations/MobileOperatorEntryCard.tsx:1165` | Destructive CTA | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/components/operations/MobileOperatorEntryCard.tsx:1199` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/operations/MobileOperatorHistoryCard.tsx:156` | Button / Pressable | `tap` | onPress handler | press-down | double-fire | `tap` |
| `apps/mobile/components/operations/MobileOperatorHistoryTab.tsx:344` | Modal / Dialog action | `success` | handler / callback | other | legacy-alias | `confirm` |
| `apps/mobile/components/operations/MobileOperatorHistoryTab.tsx:380` | Search input action | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/operations/MobileOperatorHistoryTab.tsx:462` | Tab / Segment option | `success` | effect | screen entry / effect | legacy-alias | `confirm` |
| `apps/mobile/components/operations/MobileOperatorHistoryTab.tsx:695` | Search input action | `success` | onPress handler | press-down | legacy-alias | double-fire | `confirm` |
| `apps/mobile/components/operations/MobileTodayShiftMonitorTab.tsx:486` | Pull to refresh | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/components/operations/MobileTodayShiftMonitorTab.tsx:497` | Pull to refresh | `tap` | handler / callback | other | none | `tap` |
| `apps/mobile/components/operations/MobileTodayShiftMonitorTab.tsx:552` | Modal / Dialog action | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/components/operations/OperationsExportModal.tsx:536` | Modal / Dialog action | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/operations/OperationsExportModal.tsx:544` | Modal / Dialog action | `success` | handler / callback | other | legacy-alias | `confirm` |
| `apps/mobile/components/operations/OperationsExportModal.tsx:565` | Modal / Dialog action | `success` | handler / callback | other | legacy-alias | `confirm` |
| `apps/mobile/components/operations/OperationsExportModal.tsx:569` | Modal / Dialog action | `error` | handler / callback | other | legacy-alias | `reject` |
| `apps/mobile/components/operations/OperationsExportModal.tsx:581` | Modal / Dialog action | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/operations/OperationsExportModal.tsx:642` | Button / Pressable | `success` | handler / callback | other | legacy-alias | `confirm` |
| `apps/mobile/components/operations/OperationsExportModal.tsx:664` | Modal / Dialog action | `success` | handler / callback | other | legacy-alias | `confirm` |
| `apps/mobile/components/operations/OperationsExportModal.tsx:668` | Modal / Dialog action | `error` | handler / callback | other | legacy-alias | `reject` |
| `apps/mobile/components/operations/SiteMovementModal.tsx:46` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/operations/SiteMovementModal.tsx:63` | Destructive CTA | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/components/operations/SiteMovementModal.tsx:66` | Modal / Dialog action | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/permissions/NotificationPermissionModal.tsx:47` | Modal / Dialog action | `success` | handler / callback | other | legacy-alias | `confirm` |
| `apps/mobile/components/permissions/NotificationPermissionModal.tsx:49` | Modal / Dialog action | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/permissions/NotificationPermissionModal.tsx:64` | Modal / Dialog action | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/profile/ProfileEditForm.tsx:263` | Button / Pressable | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/profile/ProfileEditForm.tsx:288` | Form Submit / Approve CTA | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/profile/ProfileEditForm.tsx:842` | Form Submit / Approve CTA | `select` | onPress handler | press-down | none | `select` |
| `apps/mobile/components/settings/SettingsRadioOption.tsx:33` | Button / Pressable | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/settings/SettingsRow.tsx:46` | Button / Pressable | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/settings/SettingsSwitchRow.tsx:42` | Toggle switch | `select` | onPress handler | press-down | none | `select` |
| `apps/mobile/components/settings/SettingsValueRow.tsx:39` | Button / Pressable | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/ui/ConfirmDialog.tsx:75` | Modal / Dialog action | `warning` | handler / callback | other | wrong-kind | `warning (or confirm/reject)` |
| `apps/mobile/components/ui/ConfirmDialog.tsx:77` | Modal / Dialog action | `light` | handler / callback | other | legacy-alias | `tap` |
| `apps/mobile/components/ui/CustomDatePicker.tsx:276` | Button / Pressable | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/ui/CustomDatePicker.tsx:306` | Destructive CTA | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/ui/CustomDatePicker.tsx:316` | Button / Pressable | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/ui/CustomDatePicker.tsx:421` | Button / Pressable | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/ui/CustomDatePicker.tsx:427` | Button / Pressable | `confirm` | onPress handler | press-down | double-fire | `confirm` |
| `apps/mobile/components/ui/CustomDatePicker.tsx:577` | Button / Pressable | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/ui/CustomDatePicker.tsx:673` | Button / Pressable | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/ui/DropdownFilterSelector.tsx:257` | Search input action | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/ui/DropdownFilterSelector.tsx:288` | Destructive CTA | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/ui/EmptyState.tsx:120` | Button / Pressable | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/ui/ErrorState.tsx:178` | Button / Pressable | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/ui/FilterSidebar.tsx:228` | Button / Pressable | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/components/ui/FilterSidebar.tsx:241` | Button / Pressable | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/ui/FilterToolbar.tsx:84` | Toggle switch | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/ui/FilterToolbar.tsx:89` | Toggle switch | `success` | onPress handler | press-down | legacy-alias | double-fire | `confirm` |
| `apps/mobile/components/ui/MobileHeader.tsx:182` | Button / Pressable | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/ui/MobileHeader.tsx:208` | Button / Pressable | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/ui/MobileHeader.tsx:217` | Button / Pressable | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/ui/overlay/Sheet.tsx:95` | Button / Pressable | `dragEnd` | handler / callback | other | none | `dragEnd` |
| `apps/mobile/components/ui/overlay/Toast.tsx:112` | Destructive CTA | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/components/ui/overlay/Toast.tsx:114` | Destructive CTA | `reject` | effect | screen entry / effect | wrong-kind | `reject` |
| `apps/mobile/components/ui/overlay/Toast.tsx:116` | Destructive CTA | `select` | effect | screen entry / effect | wrong-kind | `select` |
| `apps/mobile/components/ui/Pagination.tsx:56` | Button / Pressable | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/ui/Pagination.tsx:63` | Button / Pressable | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/ui/Pagination.tsx:70` | Button / Pressable | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/ui/PermissionDeniedView.tsx:52` | Button / Pressable | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/ui/SearchableSelect.tsx:252` | Modal / Dialog action | `select` | onPress handler | press-down | none | `select` |
| `apps/mobile/components/ui/SearchableSelect.tsx:274` | Modal / Dialog action | `select` | onPress handler | press-down | none | `select` |
| `apps/mobile/components/ui/SearchInput.tsx:89` | Button / Pressable | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/ui/SharedLinkPreviewCard.tsx:193` | Button / Pressable | `select` | onPress handler | press-down | none | `select` |
| `apps/mobile/components/ui/SharedLinkPreviewCard.tsx:232` | Button / Pressable | `select` | onPress handler | press-down | none | `select` |
| `apps/mobile/components/ui/ShiftCardSelector.tsx:185` | Filter chip / badge | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/ui/SlowNetworkBanner.tsx:73` | Filter chip / badge | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/ui/Switch.tsx:131` | Toggle switch | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/ui/TimeInput.tsx:305` | Modal / Dialog action | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/ui/TimeInput.tsx:313` | Modal / Dialog action | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/ui/TimePickerDialog.tsx:252` | Toggle switch | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/ui/TimePickerDialog.tsx:265` | Toggle switch | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/ui/TimePickerDialog.tsx:271` | Toggle switch | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/ui/TimePickerDialog.tsx:286` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/ui/TimePickerDialog.tsx:318` | Button / Pressable | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/ui/TimePickerDialog.tsx:382` | Button / Pressable | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/ui/TimePickerDialog.tsx:392` | Button / Pressable | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/ui/TimePickerDialog.tsx:406` | Form Submit / Approve CTA | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/components/ui/TimePickerDialog.tsx:435` | Modal / Dialog action | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/ui/TimePickerDialog.tsx:444` | Destructive CTA | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/components/ui/ToggleSwitch.tsx:126` | Button / Pressable | `select` | onPress handler | press-down | none | `select` |
| `apps/mobile/components/users/AssignSupervisorModal.tsx:134` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/users/AssignSupervisorModal.tsx:184` | Destructive CTA | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/components/users/AssignSupervisorModal.tsx:207` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/users/CreateUserModal.tsx:280` | Form Submit / Approve CTA | `success` | mutation callback / async handler | commit | legacy-alias | `confirm` |
| `apps/mobile/components/users/CreateUserModal.tsx:286` | Modal / Dialog action | `error` | mutation callback / async handler | commit | legacy-alias | `reject` |
| `apps/mobile/components/users/DeleteUserConfirmDialog.tsx:91` | Modal / Dialog action | `warning` | handler / callback | other | wrong-kind | `warning (or confirm/reject)` |
| `apps/mobile/components/users/PasswordResetModal.tsx:36` | Destructive CTA | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/components/users/PasswordResetModal.tsx:43` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/users/RejectReasonModal.tsx:37` | Modal / Dialog action | `warning` | handler / callback | other | wrong-kind | `warning (or confirm/reject)` |
| `apps/mobile/components/users/UserDetailModal.tsx:431` | Destructive CTA | `select` | mutation callback / async handler | commit | wrong-kind | `confirm` |
| `apps/mobile/components/users/UserDetailModal.tsx:439` | Destructive CTA | `reject` | mutation callback / async handler | commit | none | `reject` |
| `apps/mobile/components/users/UserDetailModal.tsx:447` | Destructive CTA | `reject` | mutation callback / async handler | commit | none | `reject` |
| `apps/mobile/components/users/UserDetailModal.tsx:461` | Button / Pressable | `confirm` | mutation callback / async handler | commit | none | `confirm` |
| `apps/mobile/components/users/UserDetailModal.tsx:473` | Destructive CTA | `reject` | mutation callback / async handler | commit | none | `reject` |
| `apps/mobile/components/users/UserDetailView.tsx:317` | Tab / Segment option | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/users/UserDetailView.tsx:323` | Tab / Segment option | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/users/UserDetailView.tsx:332` | Toggle switch | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/users/UserDetailView.tsx:490` | Tab / Segment option | `tap` | handler / callback | other | none | `tap` |
| `apps/mobile/components/users/UserDetailView.tsx:522` | Modal / Dialog action | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/components/users/UserDetailView.tsx:558` | Form Submit / Approve CTA | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/users/UserDetailView.tsx:604` | Button / Pressable | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/users/UserDetailView.tsx:624` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/users/UserDetailView.tsx:627` | Destructive CTA | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/components/users/UserDetailView.tsx:636` | Destructive CTA | `reject` | onPress handler | press-down | double-fire | `reject` |
| `apps/mobile/components/users/UserDetailView.tsx:673` | Destructive CTA | `reject` | onPress handler | press-down | double-fire | `reject` |
| `apps/mobile/components/users/UserDetailView.tsx:681` | Destructive CTA | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/components/users/UserDetailView.tsx:694` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/users/UserDetailView.tsx:715` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/users/UserDetailView.tsx:720` | Destructive CTA | `confirm` | handler / callback | other | none | `confirm` |
| `apps/mobile/components/users/UserDetailView.tsx:727` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/components/users/UserDetailView.tsx:1784` | Button / Pressable | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/users/UserDetailView.tsx:2378` | Destructive CTA | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/users/UserDetailView.tsx:2464` | Destructive CTA | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/users/UserEditModal.tsx:268` | Form Submit / Approve CTA | `success` | handler / callback | other | legacy-alias | `confirm` |
| `apps/mobile/components/users/UserEditModal.tsx:296` | Tab / Segment option | `error` | mutation callback / async handler | commit | legacy-alias | `reject` |
| `apps/mobile/components/users/UserExportModal.tsx:333` | Modal / Dialog action | `success` | handler / callback | other | legacy-alias | `confirm` |
| `apps/mobile/components/users/UserExportModal.tsx:337` | Modal / Dialog action | `success` | handler / callback | other | legacy-alias | `confirm` |
| `apps/mobile/components/users/UserExportModal.tsx:356` | Modal / Dialog action | `success` | handler / callback | other | legacy-alias | `confirm` |
| `apps/mobile/components/users/UserExportModal.tsx:359` | Modal / Dialog action | `success` | handler / callback | other | legacy-alias | `confirm` |
| `apps/mobile/components/users/UserExportModal.tsx:364` | Modal / Dialog action | `error` | handler / callback | other | legacy-alias | `reject` |
| `apps/mobile/components/users/UserTouchCard.tsx:150` | Card selection | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/users/UserTouchCard.tsx:431` | Filter chip / badge | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/users/UserTouchCard.tsx:456` | Filter chip / badge | `select` | onPress handler | press-down | double-fire | `select` |
| `apps/mobile/components/whats-new/WhatsNewSheet.tsx:45` | Modal / Dialog action | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/whats-new/WhatsNewSheet.tsx:50` | Modal / Dialog action | `select` | handler / callback | other | none | `select` |
| `apps/mobile/components/work/MeterLogModal.tsx:405` | Form Submit / Approve CTA | `error` | handler / callback | other | legacy-alias | `reject` |
| `apps/mobile/components/work/MeterLogModal.tsx:1199` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/lib/documentCache.ts:304` | Button / Pressable | `select` | handler / callback | other | none | `select` |

### 4.5 Data Hooks & Optimistic Mutation Handlers (`apps/mobile/lib/*`)
| File:Line | Trigger UI (Element / Gesture) | Kind Fired | Fired From | Moment | Problem | Target Matrix Row |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `apps/mobile/lib/hooks/useApprovalsData.ts:680` | Destructive CTA | `confirm` | mutation callback / async handler | commit | none | `confirm` |
| `apps/mobile/lib/hooks/useApprovalsData.ts:682` | Destructive CTA | `reject` | mutation callback / async handler | commit | none | `reject` |
| `apps/mobile/lib/hooks/useApprovalsData.ts:686` | Destructive CTA | `reject` | mutation callback / async handler | commit | none | `reject` |
| `apps/mobile/lib/hooks/useApprovalsData.ts:796` | Destructive CTA | `confirm` | mutation callback / async handler | commit | none | `confirm` |
| `apps/mobile/lib/hooks/useApprovalsData.ts:799` | Destructive CTA | `reject` | mutation callback / async handler | commit | none | `reject` |
| `apps/mobile/lib/hooks/useApprovalsData.ts:908` | Destructive CTA | `confirm` | mutation callback / async handler | commit | none | `confirm` |
| `apps/mobile/lib/hooks/useApprovalsData.ts:911` | Destructive CTA | `reject` | mutation callback / async handler | commit | none | `reject` |
| `apps/mobile/lib/hooks/useApprovalsData.ts:1027` | Destructive CTA | `reject` | mutation callback / async handler | commit | none | `reject` |
| `apps/mobile/lib/hooks/useApprovalsData.ts:1030` | Destructive CTA | `reject` | mutation callback / async handler | commit | none | `reject` |
| `apps/mobile/lib/hooks/useNotificationsData.ts:126` | Button / Pressable | `select` | handler / callback | other | none | `select` |
| `apps/mobile/lib/hooks/useNotificationsData.ts:208` | Button / Pressable | `select` | handler / callback | other | none | `select` |
| `apps/mobile/lib/optimistic/useOptimisticMutation.ts:181` | Button / Pressable | `confirm` | mutation callback / async handler | commit | none | `confirm` |
| `apps/mobile/lib/optimistic/useOptimisticMutation.ts:202` | Destructive CTA | `reject` | handler / callback | other | none | `reject` |
| `apps/mobile/lib/optimistic/usePendingMutation.ts:37` | Form Submit / Approve CTA | `select` | mutation callback / async handler | commit | wrong-kind | `confirm` |
| `apps/mobile/lib/optimistic/usePendingMutation.ts:47` | Form Submit / Approve CTA | `confirm` | mutation callback / async handler | commit | none | `confirm` |
| `apps/mobile/lib/optimistic/usePendingMutation.ts:82` | Destructive CTA | `reject` | mutation callback / async handler | commit | none | `reject` |

### 4.6 Web Ad-Hoc Call Sites (`apps/web/*`)
| File:Line | Trigger UI (Element / Gesture) | Kind Fired | Fired From | Moment | Problem | Target Matrix Row |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `apps/web/app/(app)/users/MobileUserCard.tsx:154` | Long-press card / 3-dot trigger | `navigator.vibrate(12)` | onPress handler / gesture listener | press-down / long-press threshold | bypass | `tap (10ms web vibration)` |
| `apps/web/components/ui/PullToRefresh.tsx:171` | Pull gesture armed / threshold crossing | `navigator.vibrate(15)` | gesture listener (touchMove) | threshold | bypass | `threshold (none / 8ms)` |
| `apps/web/components/ui/PullToRefresh.tsx:225` | Pull release / snap point | `navigator.vibrate(8)` | gesture listener (touchEnd) | dragEnd | bypass | `dragEnd (20ms)` |
| `apps/web/components/ui/PullToRefresh.tsx:347` | Refresh complete / success indicator | `navigator.vibrate(12)` | effect / state update | commit | bypass | `confirm (35ms)` |

---

## 5. Rate Limiter Semantics & Consecutive Gesture Analysis

In `apps/mobile/lib/haptics/rateLimit.ts`:
```typescript
const MIN_INTERVAL_MS = 60;
const DEDUPE_SAME_KIND_MS = 120;
```

### Problem Analysis:
1. **Global Floor Swallows Legitimate Gesture Transitions**:
   - In a pull-to-refresh interaction, the `threshold` tick fires when crossing the 80px pull boundary. If the user immediately releases within < 60ms, the subsequent `dragEnd` or mutation commit is **silently swallowed** because `now - lastFiredAt < 60ms`.
   - In wizard or segmented step navigation, tapping an item that triggers a state change within 50ms results in the second valid haptic being dropped.
2. **Recommendation for Run 2**:
   - The 60ms global floor should be reduced to **35ms** (enough to prevent mechanical motor chatter while allowing distinct consecutive gestures).
   - Outcome haptics (`confirm` / `reject`) MUST bypass the 60ms global floor so that a server response arriving shortly after a tap is never dropped.
   - Same-kind dedupe of 120ms remains sound and should be preserved.

---

## 6. Deprecation & Removal Target Summary

1. **Dead Shims**:
   - Delete `apps/mobile/lib/interaction/haptics.ts`
   - Delete `apps/mobile/lib/interaction/index.ts`
2. **Direct `expo-haptics` Violations**:
   - Normalize JSDoc comment in `apps/mobile/app/(auth)/forgot-password.tsx` to reference centralized `lib/haptics`.
3. **Web Ad-Hoc Vibrations**:
   - Replace raw `navigator.vibrate()` in `apps/web/app/(app)/users/MobileUserCard.tsx` and `apps/web/components/ui/PullToRefresh.tsx` with a shared web haptic utility referencing `HAPTIC-MATRIX.md`.
4. **Legacy Aliases (67 Sites)**:
   - Migrate 7 `haptics.light()` calls $\rightarrow$ `haptics.tap()`
   - Migrate 26 `haptics.success()` calls $\rightarrow$ `haptics.confirm()`
   - Migrate 20 `haptics.error()` calls $\rightarrow$ `haptics.reject()`
   - Migrate 14 `haptics.warning()` calls $\rightarrow$ `haptics.warning()` (promoted with true warning feedback)
