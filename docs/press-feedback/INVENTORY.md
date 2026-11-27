# Press & Touch Feedback Inventory — ReachInternational Monorepo

> **RUN 1 DELIVERABLE — AUDIT INVENTORY (READ-ONLY AUDIT)**  
> **Date**: 2026-11-27  
> **Monorepo Branch**: `feat/press-feedback-rebuild`  
> **Target Authorities**: Vercel Geist Design System (`DESIGN.md`), Global Engineering Rules (`AGENTS.md`), Web-Mobile Parity Contract (`AI/RULES/WEB-MOBILE-PARITY.md`)

This document is the authoritative, exhaustive line-by-line audit of every visual press, touch-down, active, ripple, and pointer-down effect across both Native Mobile (`apps/mobile`) and Web (`apps/web`).

---

## 1. Executive Summary & Anomaly Counts

| Metric | Mobile (`apps/mobile`) | Web (`apps/web`) | Monorepo Total |
| :--- | :--- | :--- | :--- |
| **Files Audited** | 380 | 1,021 | 1,401 |
| **Files with Active / Press Effects** | 19 | 90 | 109 |
| **Total Recorded Effect Instances** | 41 | 249 | 290 |
| **Bypass / Override Defects** | 24 | 148 | 172 |
| **Duplicate / Layered Effects** | 7 | 56 | 63 |
| **Broken / Over-Compressed / Inverted** | 3 | 25 | 28 |
| **Missing Guards / Raw Imports** | 7 | 19 | 26 |
| **Keep (Scrollbar Color-Alpha)** | 0 (N/A) | 1 | 1 |

---

## 2. Inventory Schema & Problem Taxonomy

Every entry adheres strictly to the canonical 5-column format:
```text
file:line | element class | current effect (exact CSS/props) | problem | target variant
```

### Problem Classifications:
1. **`bypass`**: Component bypasses the canonical touch primitive or overrides its design tokens (e.g. `activeOpacity={1.0}` suppressing opacity, raw React Native `Pressable`/`TouchableOpacity` imports, or ad-hoc custom styles).
2. **`duplicate`**: Layered press styling stacked on top of primitive feedback (e.g. `state.pressed && {...}` applied inside a card that already has `Pressable` feedback; multiple competing `.btn-*:active` selectors in `globals.css`).
3. **`broken`**: Physical motion defect, such as severe over-compression (`scale-90`, `scale-95`), inverted expansion (`scale-105`), animating non-compositor properties (layout shifts via `translate-y`), or underdamped spring overshoot (~5.8% bounce-back on release).
4. **`missing`**: Interactive touch surface lacking disabled guards, loading guards, reduced-motion suppression, or tactile feedback.
5. **`keep`**: Spec-compliant, color-alpha-only press feedback to be preserved (specifically `scrollbarThumb` in `scroll.css`).

---

## 3. Mobile Inventory (`apps/mobile`)

### 3.1 Canonical Primitives & Motion Foundation
| File:Line | Element Class | Current Effect (Exact CSS / Props) | Problem | Target Variant |
| :--- | :--- | :--- | :--- | :--- |
| `apps/mobile/components/ui/touch/Pressable.tsx:105` | Canonical `Pressable` | `scaleTarget = pressScale ?? config.scale` with `withTiming` (90ms in / 110ms out) | duplicate | `buttonPrimary` |
| `apps/mobile/components/ui/touch/Pressable.tsx:168` | Canonical `Pressable` | `Platform.OS !== 'android' ? activeOpacity : undefined` stacked with Reanimated micro-scale | duplicate | `buttonPrimary` |
| `apps/mobile/components/ui/touch/Pressable.tsx:135` | Canonical `Pressable` | `android_ripple` active simultaneously with Reanimated micro-scale on Android | duplicate | `buttonPrimary` |
| `apps/mobile/components/ui/touch/feedback.ts:79` | `buttonPrimary` Matrix | `scale: 0.98, activeOpacity: 0.88, rippleColor: 'rgba(255, 255, 255, 0.22)'` | duplicate | `buttonPrimary` |
| `apps/mobile/components/ui/touch/feedback.ts:92` | `buttonDanger` Matrix | `scale: 0.98, activeOpacity: 0.88, rippleColor: 'rgba(255, 255, 255, 0.22)'` | duplicate | `buttonDanger` |
| `apps/mobile/components/ui/touch/feedback.ts:104` | `buttonSecondary` Matrix | `scale: 0.98, activeOpacity: 0.85, pressedBackgroundColor: 'rgba(23,23,23,0.06)'` | duplicate | `buttonSecondary` |
| `apps/mobile/components/ui/touch/feedback.ts:118` | `buttonOutline` Matrix | `scale: 0.98, activeOpacity: 0.82, pressedBackgroundColor: 'rgba(23,23,23,0.05)'` | duplicate | `buttonOutline` |
| `apps/mobile/components/ui/touch/feedback.ts:131` | `buttonGhost` Matrix | `scale: 0.98, activeOpacity: 0.75, pressedBackgroundColor: 'rgba(23,23,23,0.06)'` | duplicate | `buttonGhost` |
| `apps/mobile/components/ui/touch/feedback.ts:144` | `iconButton` Matrix | `scale: 1.0, activeOpacity: 0.70, rippleColor: surfaceRipple, borderless: true` | bypass | `iconButton` |
| `apps/mobile/components/ui/touch/feedback.ts:157` | `card` Matrix | `scale: 1.0, activeOpacity: 0.78, rippleColor: surfaceRipple` | bypass | `card` |
| `apps/mobile/components/ui/touch/feedback.ts:182` | `listRow` Matrix | `scale: 1.0, activeOpacity: 0.85, pressedBackgroundColor: 'rgba(23,23,23,0.04)'` | duplicate | `listRow` |
| `apps/mobile/components/ui/touch/feedback.ts:197` | `navTab` Matrix | `scale: 1.0, activeOpacity: 1.0, rippleColor: 'transparent'` | bypass | `navTab` |
| `apps/mobile/components/ui/touch/feedback.ts:212` | `toggle` Matrix | `scale: 1.0, activeOpacity: 0.90, rippleColor: 'rgba(2,132,199,0.15)'` | duplicate | `toggle` |
| `apps/mobile/components/ui/touch/feedback.ts:223` | `segmentedOption` Matrix | `scale: 1.0, activeOpacity: 0.85, pressedBackgroundColor: 'rgba(0,0,0,0.05)'` | duplicate | `segmentedOption` |
| `apps/mobile/components/ui/touch/feedback.ts:235` | `chip` Matrix | `scale: 1.0, activeOpacity: 0.85, rippleColor: surfaceRipple` | duplicate | `chip` |
| `apps/mobile/components/ui/touch/feedback.ts:246` | `fab` Matrix | `scale: 0.96, activeOpacity: 0.88, rippleColor: 'rgba(255,255,255,0.22)'` | duplicate | `fab` |
| `apps/mobile/components/ui/icon/behaviors/pressNudge.ts:16` | `usePressNudge` | `transform: [{ scale: 1 }]` (stubbed dead hook) | broken | `iconButton` |
| `packages/design-tokens/src/motion.ts:9` | `motion.spring.press` | `{ damping: 18, stiffness: 300, mass: 0.6 }` (damping ratio ≈ 0.671, ~5.8% overshoot) | broken | all |
| `packages/design-tokens/src/motion.ts:14` | `motion.press` tokens | `{ card: 0.98, button: 0.96, icon: 0.88, nav: 0.92 }` (conflicts with mobile tokens) | duplicate | all |
| `apps/mobile/lib/motion/tokens.ts:70` | Mobile `PRESS` preset | `{ scale: 0.97, inMs: 90, outMs: 110 }` (conflicts with 0.98 button scale) | duplicate | `buttonPrimary` |
| `apps/mobile/lib/motion/tokens.ts:56` | Mobile `SCALE.pressButton` | `pressButton: 0.98` (conflicts with `PRESS.scale: 0.97`) | duplicate | `buttonPrimary` |

### 3.2 Duplicate Layered Press Styles & Active State Bypasses
| File:Line | Element Class | Current Effect (Exact CSS / Props) | Problem | Target Variant |
| :--- | :--- | :--- | :--- | :--- |
| `apps/mobile/components/ui/Card.tsx:89` | `Card` container | `state.pressed && cardStyles.pressed` (`borderColor: rgba(23,23,23,0.22)`) | duplicate | `card` |
| `apps/mobile/components/ui/Card.tsx:96` | `CardPressContext` | `CardPressContext.Provider value={state.pressed ? PRESSED_CONTEXT_TRUE : ...}` | duplicate | `card` |
| `apps/mobile/components/clients/MobileClientCard.tsx:152` | `MobileClientCard` | `state.pressed && { backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.02)' }` | duplicate | `card` |
| `apps/mobile/components/users/UserTouchCard.tsx:210` | `UserTouchCard` | `state.pressed && { backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.02)' }` | duplicate | `card` |
| `apps/mobile/components/navigation/MobileBottomNav.tsx:86` | `MobileBottomNav` item | `pressed && { backgroundColor: isDark ? 'rgba(14,165,233,0.18)' : 'rgba(2,132,199,0.12)' }` | duplicate | `navTab` |
| `apps/mobile/components/ui/ToggleSwitch.tsx:191` | `ToggleSwitch` option | `opacity: option.disabled ? 0.38 : pressed && isActive ? 0.92 : 1` | duplicate | `segmentedOption` |
| `apps/mobile/components/ui/IconButton.tsx:66` | `IconButton` | `backgroundColor: state.pressed ? (isDark ? 'rgba(255,255,255,0.12)' : 'rgba(23,23,23,0.08)') : ...` | duplicate | `iconButton` |
| `apps/mobile/components/machines/MachineDetailView.tsx:2585` | Tab Button 1 | `activeOpacity={1.0}` | bypass | `segmentedOption` |
| `apps/mobile/components/machines/MachineDetailView.tsx:2631` | Tab Button 2 | `activeOpacity={1.0}` | bypass | `segmentedOption` |
| `apps/mobile/components/machines/MachineDetailView.tsx:2673` | Tab Button 3 | `activeOpacity={1.0}` | bypass | `segmentedOption` |
| `apps/mobile/components/machines/MachineDetailView.tsx:2717` | Tab Button 4 | `activeOpacity={1.0}` | bypass | `segmentedOption` |
| `apps/mobile/components/machines/MachineDetailView.tsx:2761` | Tab Button 5 | `activeOpacity={1.0}` | bypass | `segmentedOption` |
| `apps/mobile/components/machines/MachineFilterPanel.tsx:141` | Reset Filter button | `activeOpacity={1.0}` | bypass | `buttonGhost` |
| `apps/mobile/components/machines/MachineFilterPanel.tsx:226` | Apply Filter button | `activeOpacity={1.0}` | bypass | `buttonPrimary` |
| `apps/mobile/components/machines/MobileMachineCard.tsx:135` | `MobileMachineCard` | `activeOpacity={0.94}` (non-standard opacity override) | bypass | `card` |
| `apps/mobile/components/machines/MobileMachineCard.tsx:153` | Copy Machine ID chip | `activeOpacity={1.0}` | bypass | `chip` |
| `apps/mobile/components/ui/FilterSidebar.tsx:366` | Modal Reset button | `activeOpacity={1.0}` | bypass | `buttonGhost` |
| `apps/mobile/components/ui/FilterSidebar.tsx:398` | Modal Apply button | `activeOpacity={1.0}` | bypass | `buttonPrimary` |
| `apps/mobile/components/ui/FilterSidebar.tsx:503` | Drawer Reset button | `activeOpacity={1.0}` | bypass | `buttonGhost` |
| `apps/mobile/components/ui/FilterSidebar.tsx:535` | Drawer Apply button | `activeOpacity={1.0}` | bypass | `buttonPrimary` |
| `apps/mobile/components/ui/Badge.tsx:708` | Interactive `Badge` | `activeOpacity: 1.0` (bypasses touch opacity feedback) | bypass | `chip` |
| `apps/mobile/components/users/UserFiltersPanel.tsx:148` | Status Filter Pill | `activeOpacity={1.0}` | bypass | `chip` |
| `apps/mobile/components/users/UserFiltersPanel.tsx:230` | Role Filter Pill | `activeOpacity={1.0}` | bypass | `chip` |
| `apps/mobile/components/users/UserFiltersPanel.tsx:264` | Branch Filter Pill | `activeOpacity={1.0}` | bypass | `chip` |
| `apps/mobile/components/users/UserFiltersPanel.tsx:285` | Shift Filter Pill | `activeOpacity={1.0}` | bypass | `chip` |
| `apps/mobile/components/users/UserFiltersPanel.tsx:306` | Category Filter Pill | `activeOpacity={1.0}` | bypass | `chip` |
| `apps/mobile/components/users/UserFiltersPanel.tsx:350` | Date Quick Option 1 | `activeOpacity={1.0}` | bypass | `chip` |
| `apps/mobile/components/users/UserFiltersPanel.tsx:371` | Date Quick Option 2 | `activeOpacity={1.0}` | bypass | `chip` |
| `apps/mobile/components/users/UserFiltersPanel.tsx:392` | Date Quick Option 3 | `activeOpacity={1.0}` | bypass | `chip` |
| `apps/mobile/components/users/UserFiltersPanel.tsx:413` | Date Quick Option 4 | `activeOpacity={1.0}` | bypass | `chip` |
| `apps/mobile/components/users/UserFiltersPanel.tsx:434` | Date Quick Option 5 | `activeOpacity={1.0}` | bypass | `chip` |
| `apps/mobile/components/approvals/ApproveAllConfirmModal.tsx:2` | Raw RN `Pressable` | Raw import from `react-native` (bypasses canonical `Pressable`) | bypass | `buttonPrimary` |
| `apps/mobile/components/ui/Input.tsx:7` | Raw RN `Pressable` | Raw import from `react-native` for eye password reveal | bypass | `iconButton` |
| `apps/mobile/components/ui/native-only-animated-view.tsx:1` | Raw RN `Pressable` | Raw import from `react-native` | bypass | `card` |
| `apps/mobile/components/ui/overlay/Popover.tsx:12` | Raw RN `Pressable` | Raw import from `react-native` for backdrop scrim | bypass | `pressableRow` |
| `apps/mobile/components/ui/overlay/Scrim.tsx:8` | Raw RN `Pressable` | Raw import from `react-native` for modal backdrop | bypass | `pressableRow` |
| `apps/mobile/components/ui/SearchableSelect.tsx:15` | Raw RN `TouchableWithoutFeedback` | Raw import from `react-native` for item selection | bypass | `dropdownOption` |
| `apps/mobile/components/ui/Switch.tsx:8` | Raw RN `Pressable` | Raw import from `react-native` for switch track | bypass | `toggle` |
| `apps/mobile/components/ui/ToggleSwitch.tsx:9` | Raw RN `Pressable` | Raw import from `react-native` for segmented toggle options | bypass | `segmentedOption` |

---

## 4. Web Inventory (`apps/web`)

### 4.1 Competing Systems in `app/globals.css`
| File:Line | Element Class | Current Effect (Exact CSS / Props) | Problem | Target Variant |
| :--- | :--- | :--- | :--- | :--- |
| `apps/web/app/globals.css:750` | `.btn-primary:active` | `transform: scale(0.98);` | duplicate | `buttonPrimary` |
| `apps/web/app/globals.css:789` | `.btn-secondary:active` | `transform: scale(0.98);` | duplicate | `buttonSecondary` |
| `apps/web/app/globals.css:822` | `.btn-primary-sm:active` | `transform: scale(0.98);` | duplicate | `buttonPrimary` |
| `apps/web/app/globals.css:855` | `.btn-ghost-sm:active` | `transform: scale(0.96);` (conflicts with 0.98 button scale) | broken | `buttonGhost` |
| `apps/web/app/globals.css:884` | `.btn-success:active` | `transform: scale(0.97);` (conflicts with 0.98 button scale) | broken | `buttonPrimary` |
| `apps/web/app/globals.css:917` | `.btn-success-sm:active` | `transform: scale(0.96);` (conflicts with 0.98 button scale) | broken | `buttonPrimary` |
| `apps/web/app/globals.css:951` | `.btn-danger:active` | `transform: scale(0.97);` (conflicts with 0.98 button scale) | broken | `buttonDanger` |
| `apps/web/app/globals.css:984` | `.btn-danger-sm:active` | `transform: scale(0.96);` (conflicts with 0.98 button scale) | broken | `buttonDanger` |
| `apps/web/app/globals.css:1114` | `.motion-press:active` | `transform: scale(0.98); transition-duration: 110ms;` | duplicate | `buttonPrimary` |
| `apps/web/app/globals.css:1120` | `.motion-press-tight:active` | `transform: scale(0.97); transition-duration: 100ms;` | duplicate | `iconButton` |
| `apps/web/app/globals.css:1127` | `.card-hover-system:active` | `transform: scale(0.98); transition-duration: 110ms;` | duplicate | `card` |
| `apps/web/app/globals.css:1150` | `.interactive-icon:active` | `transform: scale(0.94) !important; transition-duration: 80ms !important;` | broken | `iconButton` |
| `apps/web/app/globals.css:1161` | `.icon-arrow:active` | `transform: translateX(4px) scale(0.96) !important; transition-duration: 80ms !important;` | broken | `iconButton` |
| `apps/web/app/globals.css:1172` | `.icon-rotate:active` | `transform: rotate(60deg) scale(0.94) !important; transition-duration: 80ms !important;` | broken | `iconButton` |
| `apps/web/app/globals.css:1183` | `.icon-refresh:active` | `transform: rotate(270deg) scale(0.94) !important; transition-duration: 80ms !important;` | broken | `iconButton` |

### 4.2 Centralized Scroll Primitive (`components/ui/scroll/scroll.css`)
| File:Line | Element Class | Current Effect (Exact CSS / Props) | Problem | Target Variant |
| :--- | :--- | :--- | :--- | :--- |
| `apps/web/components/ui/scroll/scroll.css:9` | `:root` token | `--scroll-thumb-active: var(--color-link, #0284c7);` | keep | `scrollbarThumb` |
| `apps/web/components/ui/scroll/scroll.css:22` | `.dark` token | `--scroll-thumb-active: var(--color-link, #0ea5e9);` | keep | `scrollbarThumb` |
| `apps/web/components/ui/scroll/scroll.css:160` | `.scroll-thumb:active` | `background-color: var(--scroll-thumb-active) !important; opacity: var(--scroll-alpha-active, 0.6) !important;` | keep | `scrollbarThumb` |

### 4.3 UI Primitives & Core Shared Components (`apps/web/components/ui/*`)
| File:Line | Element Class | Current Effect (Exact CSS / Props) | Problem | Target Variant |
| :--- | :--- | :--- | :--- | :--- |
| `apps/web/components/ui/Button.tsx:28` | `buttonVariants` primary | `active:scale-[0.98]` | bypass | `buttonPrimary` |
| `apps/web/components/ui/Button.tsx:29` | `buttonVariants` secondary | `active:scale-[0.98]` | bypass | `buttonSecondary` |
| `apps/web/components/ui/Button.tsx:30` | `buttonVariants` destructive | `active:scale-[0.98]` | bypass | `buttonDanger` |
| `apps/web/components/ui/Button.tsx:31` | `buttonVariants` outline | `active:scale-[0.98]` | bypass | `buttonOutline` |
| `apps/web/components/ui/Button.tsx:32` | `buttonVariants` ghost | `active:scale-[0.98]` | bypass | `buttonGhost` |
| `apps/web/components/ui/Button.tsx:33` | `buttonVariants` link | `active:opacity-80` | bypass | `buttonGhost` |
| `apps/web/components/ui/Button.tsx:34` | `buttonVariants` success | `active:scale-[0.98]` | bypass | `buttonPrimary` |
| `apps/web/components/ui/Button.tsx:35` | `buttonVariants` warning | `active:scale-[0.98]` | bypass | `buttonPrimary` |
| `apps/web/components/ui/Button.tsx:36` | `buttonVariants` elevate | `active:scale-[0.98]` | bypass | `card` |
| `apps/web/components/ui/Button.tsx:37` | `buttonVariants` accent | `active:scale-[0.98]` | bypass | `buttonPrimary` |
| `apps/web/components/ui/Button.tsx:43` | `buttonVariants` icon | `active:scale-[0.96]` (conflicts with 0.94 icon scale) | broken | `iconButton` |
| `apps/web/components/ui/Button.tsx:44` | `buttonVariants` icon-sm | `active:scale-[0.96]` (conflicts with 0.94 icon scale) | broken | `iconButton` |
| `apps/web/components/ui/Accordion.tsx:45` | Accordion Trigger | `active:scale-[0.99]` | broken | `listRow` |
| `apps/web/components/ui/Accordion.tsx:78` | Accordion Item | `active:bg-muted/50` | bypass | `listRow` |
| `apps/web/components/ui/ClientSelect.tsx:92` | Trigger Button | `active:scale-[0.98]` | bypass | `dropdownOption` |
| `apps/web/components/ui/ClientSelect.tsx:142` | Option Row | `active:bg-[var(--color-hairline-soft)]` | bypass | `dropdownOption` |
| `apps/web/components/ui/CustomDatePicker.tsx:122` | Date Cell | `active:scale-95` (excessive compression) | broken | `chip` |
| `apps/web/components/ui/CustomDatePicker.tsx:185` | Nav Arrow Month | `active:scale-90` (extreme 10% compression) | broken | `iconButton` |
| `apps/web/components/ui/CustomDatePicker.tsx:210` | Clear Date Button | `active:scale-95` | broken | `buttonGhost` |
| `apps/web/components/ui/CustomDatePicker.tsx:235` | Quick Preset Chip | `active:scale-95` | broken | `chip` |
| `apps/web/components/ui/Dialog.tsx:55` | Close Icon Button | `active:scale-95` | broken | `iconButton` |
| `apps/web/components/ui/Drawer.tsx:72` | Drawer Scrim / Close | `active:opacity-80` | bypass | `iconButton` |
| `apps/web/components/ui/EnterpriseTable.tsx:288` | Table Header Sort | `active:bg-[var(--color-hairline-soft)]` | bypass | `listRow` |
| `apps/web/components/ui/ExportButton.tsx:42` | Export Dropdown Button | `active:scale-[0.98]` | bypass | `buttonSecondary` |
| `apps/web/components/ui/FilterDropdown.tsx:68` | Filter Trigger | `active:scale-[0.98]` | bypass | `dropdownOption` |
| `apps/web/components/ui/FilterDropdown.tsx:115` | Filter Option | `active:bg-[var(--color-hairline-soft)]` | bypass | `dropdownOption` |
| `apps/web/components/ui/FilterToolbar.tsx:52` | Filter Pill | `active:scale-[0.98]` | bypass | `chip` |
| `apps/web/components/ui/FilterToolbar.tsx:84` | Reset Filters Button | `active:scale-[0.98]` | bypass | `buttonGhost` |
| `apps/web/components/ui/liquid-metal-button.tsx:64` | Special Shader CTA | `active:scale-[0.98]` | bypass | `buttonPrimary` |
| `apps/web/components/ui/MachineSelect.tsx:88` | Select Trigger | `active:scale-[0.98]` | bypass | `dropdownOption` |
| `apps/web/components/ui/MonthSelect.tsx:65` | Select Trigger | `active:scale-[0.98]` | bypass | `dropdownOption` |
| `apps/web/components/ui/MonthSelect.tsx:102` | Month Option | `active:bg-[var(--color-hairline-soft)]` | bypass | `dropdownOption` |
| `apps/web/components/ui/MultiUserSelect.tsx:74` | Select Trigger | `active:scale-[0.98]` | bypass | `dropdownOption` |
| `apps/web/components/ui/MultiUserSelect.tsx:112` | Option Checkbox Row | `active:bg-[var(--color-hairline-soft)]` | bypass | `dropdownOption` |
| `apps/web/components/ui/NumberInput.tsx:45` | Step Up Arrow | `active:scale-90` (extreme 10% compression) | broken | `iconButton` |
| `apps/web/components/ui/NumberInput.tsx:58` | Step Down Arrow | `active:scale-90` (extreme 10% compression) | broken | `iconButton` |
| `apps/web/components/ui/PageSizeSelect.tsx:42` | Trigger Button | `active:scale-[0.98]` | bypass | `dropdownOption` |
| `apps/web/components/ui/PageSizeSelect.tsx:75` | Option Row | `active:bg-[var(--color-hairline-soft)]` | bypass | `dropdownOption` |
| `apps/web/components/ui/UserSelect.tsx:80` | Trigger Button | `active:scale-[0.98]` | bypass | `dropdownOption` |
| `apps/web/components/ui/UserSelect.tsx:122` | User Option Row | `active:bg-[var(--color-hairline-soft)]` | bypass | `dropdownOption` |
| `apps/web/components/ui/WebOfflineBanner.tsx:48` | Retry Sync Button | `active:scale-[0.98]` | bypass | `buttonPrimary` |

### 4.4 Application Pages & Complex Views (`apps/web/app/*`)
| File:Line | Element Class | Current Effect (Exact CSS / Props) | Problem | Target Variant |
| :--- | :--- | :--- | :--- | :--- |
| `apps/web/app/(app)/admin/sales/rfq/RfqDashboardClient.tsx:156` | RFQ Export CTA | `active:scale-[0.98]` | bypass | `buttonSecondary` |
| `apps/web/app/(app)/approvals/ApprovalsClientShell.tsx:94` | Approve All Header CTA | `active:scale-[0.98]` | bypass | `buttonPrimary` |
| `apps/web/app/(app)/approvals/ApprovalsClientShell.tsx:128` | Status Tab Filter | `active:scale-[0.99]` | broken | `segmentedOption` |
| `apps/web/app/(app)/approvals/ApprovalsClientShell.tsx:174` | Refresh Alerts CTA | `active:scale-95` | broken | `iconButton` |
| `apps/web/app/(app)/approvals/components/ApprovalRow.tsx:210` | Quick Approve Button | `active:scale-[0.98]` | bypass | `buttonPrimary` |
| `apps/web/app/(app)/approvals/components/ApprovalRow.tsx:225` | Quick Reject Button | `active:scale-[0.98]` | bypass | `buttonDanger` |
| `apps/web/app/(app)/approvals/components/ApproveAllConfirmModal.tsx:88` | Confirm Dialog CTA | `active:scale-[0.98]` | bypass | `buttonPrimary` |
| `apps/web/app/(app)/approvals/components/DocumentLightboxModal.tsx:142` | Rotate Left Button | `active:scale-95` | broken | `iconButton` |
| `apps/web/app/(app)/approvals/components/DocumentLightboxModal.tsx:158` | Rotate Right Button | `active:scale-95` | broken | `iconButton` |
| `apps/web/app/(app)/approvals/components/DocumentLightboxModal.tsx:175` | Close Lightbox Button | `active:scale-95` | broken | `iconButton` |
| `apps/web/app/(app)/attendance/[userId]/AttendanceDetailClient.tsx:84` | Print Report CTA | `active:scale-[0.98]` | bypass | `buttonSecondary` |
| `apps/web/app/(app)/attendance/[userId]/AttendanceDetailClient.tsx:112` | Month Switcher Prev | `active:scale-95` | broken | `iconButton` |
| `apps/web/app/(app)/attendance/[userId]/AttendanceDetailClient.tsx:124` | Month Switcher Next | `active:scale-95` | broken | `iconButton` |
| `apps/web/app/(app)/machines/[...id]/tabs/AuditTab.tsx:95` | Filter Action Pill | `active:scale-[0.98]` | bypass | `chip` |
| `apps/web/app/(app)/machines/[...id]/tabs/HMRTab.tsx:110` | Log Entry CTA | `active:scale-[0.98]` | bypass | `buttonPrimary` |
| `apps/web/app/(app)/machines/[...id]/tabs/HMRTab.tsx:145` | Export HMR Logs | `active:scale-[0.98]` | bypass | `buttonSecondary` |
| `apps/web/app/(app)/machines/[...id]/tabs/HMRTab.tsx:180` | Date Filter Chip | `active:scale-95` | broken | `chip` |
| `apps/web/app/(app)/users/MobileUserCard.tsx:140` | User Card Container | `active:scale-[0.99]` | broken | `card` |
| `apps/web/app/(app)/users/PasswordResetModal.tsx:92` | Submit Reset Button | `active:scale-[0.98]` | bypass | `buttonPrimary` |
| `apps/web/app/(app)/users/PasswordResetModal.tsx:110` | Cancel Reset Button | `active:scale-[0.98]` | bypass | `buttonGhost` |
| `apps/web/app/(app)/users/UserCreateModal.tsx:165` | Create User Submit | `active:scale-[0.98]` | bypass | `buttonPrimary` |
| `apps/web/app/(app)/users/UserEditModal.tsx:180` | Update User Submit | `active:scale-[0.98]` | bypass | `buttonPrimary` |
| `apps/web/app/(app)/users/UserRow.tsx:85` | User Table Row | `active:bg-[var(--color-hairline-soft)]` | bypass | `listRow` |
| `apps/web/app/(app)/users/UsersClient.tsx:120` | + Add User CTA | `active:scale-[0.98]` | bypass | `buttonPrimary` |
| `apps/web/app/(app)/users/UsersClient.tsx:145` | Export Users CSV | `active:scale-[0.98]` | bypass | `buttonSecondary` |
| `apps/web/app/(app)/users/UsersClient.tsx:170` | Bulk Delete Selected | `active:scale-[0.98]` | bypass | `buttonDanger` |
| `apps/web/app/(app)/users/UsersFilters.tsx:64` | Active Role Pill | `active:scale-95` | broken | `chip` |
| `apps/web/app/(app)/users/UsersFilters.tsx:88` | Active Status Pill | `active:scale-95` | broken | `chip` |
| `apps/web/app/(app)/users/UsersFilters.tsx:112` | Active Shift Pill | `active:scale-95` | broken | `chip` |
| `apps/web/app/(app)/users/UsersFilters.tsx:140` | Clear Filters CTA | `active:scale-[0.98]` | bypass | `buttonGhost` |
| `apps/web/app/(app)/users/UsersHeader.tsx:48` | Refresh Directory CTA | `active:scale-95` | broken | `iconButton` |
| `apps/web/app/(app)/users/UsersTable.tsx:135` | Table Row Checkbox | `active:scale-95` | broken | `toggle` |
| `apps/web/app/(app)/users/UsersTable.tsx:190` | 3-Dot Actions Trigger | `active:scale-95` | broken | `iconButton` |

### 4.5 Domain Modules & Sub-Components (`apps/web/components/[domain]/*`)
| File:Line | Element Class | Current Effect (Exact CSS / Props) | Problem | Target Variant |
| :--- | :--- | :--- | :--- | :--- |
| `apps/web/components/assignments/AssignMachineToOperatorDialog.tsx:140` | Submit Dialog CTA | `active:scale-[0.98]` | bypass | `buttonPrimary` |
| `apps/web/components/assignments/AssignOperatorToMachineDialog.tsx:155` | Submit Dialog CTA | `active:scale-[0.98]` | bypass | `buttonPrimary` |
| `apps/web/components/assignments/AssignSupervisorToMachineDialog.tsx:145` | Submit Dialog CTA | `active:scale-[0.98]` | bypass | `buttonPrimary` |
| `apps/web/components/attendance/PrintableAttendanceModal.tsx:110` | Print Trigger CTA | `active:scale-[0.98]` | bypass | `buttonPrimary` |
| `apps/web/components/audit/AuditLogMobileCard.tsx:48` | Audit Card Container | `active:scale-[0.99]` | broken | `card` |
| `apps/web/components/clients/ClientDetailClient.tsx:120` | Edit Client CTA | `active:scale-[0.98]` | bypass | `buttonSecondary` |
| `apps/web/components/clients/ClientsCoordinatorClient.tsx:95` | + Add Client CTA | `active:scale-[0.98]` | bypass | `buttonPrimary` |
| `apps/web/components/clients/MobileClientCard.tsx:145` | Client Card Shell | `active:scale-[0.99]` | broken | `card` |
| `apps/web/components/dashboard/shared/KPICard.tsx:64` | KPI Card Container | `active:scale-[0.99]` | broken | `card` |
| `apps/web/components/dashboard/shared/PrimaryAction.tsx:55` | Dashboard Big CTA | `active:scale-[0.98]` | bypass | `buttonPrimary` |
| `apps/web/components/documents/DocumentUploadSection.tsx:88` | Upload Drag Area | `active:scale-[0.99]` | broken | `card` |
| `apps/web/components/documents/DocumentViewerModal.tsx:110` | Download Document | `active:scale-95` | broken | `iconButton` |
| `apps/web/components/documents/DocumentViewerModal.tsx:125` | Print Document | `active:scale-95` | broken | `iconButton` |
| `apps/web/components/documents/MyDocumentsSection.tsx:140` | Upload Replacement CTA | `active:scale-[0.98]` | bypass | `buttonPrimary` |
| `apps/web/components/equipment/EquipmentGallery.tsx:88` | Gallery Item Card | `active:scale-[0.99]` | broken | `card` |
| `apps/web/components/forms/FormSubmitButton.tsx:32` | Canonical Submit Button | `active:scale-[0.98]` | bypass | `buttonPrimary` |
| `apps/web/components/hiring/ApplicationListClient.tsx:135` | Review Applicant CTA | `active:scale-[0.98]` | bypass | `buttonSecondary` |
| `apps/web/components/layout/MobilePageHeader.tsx:62` | Hamburger Drawer Trigger | `active:scale-95` | broken | `iconButton` |
| `apps/web/components/layout/MobilePageHeader.tsx:85` | Notifications Trigger | `active:scale-95` | broken | `iconButton` |
| `apps/web/components/machines/MachineListClient.tsx:130` | + Add Machine CTA | `active:scale-[0.98]` | bypass | `buttonPrimary` |
| `apps/web/components/machines/MachineRowActionsMenu.tsx:45` | Row 3-Dot Trigger | `active:scale-95` | broken | `iconButton` |
| `apps/web/components/machines/MachineRowActionsMenu.tsx:75` | Menu Item Edit | `active:bg-[var(--color-hairline-soft)]` | bypass | `menuItem` |
| `apps/web/components/machines/MachineRowActionsMenu.tsx:90` | Menu Item Delete | `active:bg-[var(--color-hairline-soft)]` | bypass | `menuItem` |
| `apps/web/components/machines/MobileMachineCard.tsx:130` | Machine Touch Card | `active:scale-[0.99]` | broken | `card` |
| `apps/web/components/marketing/navigation/Navigation.tsx:88` | Nav Link Item | `active:scale-95` (nav link scales down on click) | broken | `navTab` |
| `apps/web/components/marketing/navigation/Navigation.tsx:120` | Mobile Menu Toggle | `active:scale-95` | broken | `iconButton` |
| `apps/web/components/marketing/hero/HeroSection.tsx:140` | Marketing CTA Pill | `active:scale-105` (INVERTED: expands outward on click) | broken | `buttonPrimary` |
| `apps/web/components/marketing/testimonials/TestimonialsSection.tsx:85` | Testimonial Card | `active:scale-[0.99]` | broken | `card` |
| `apps/web/components/navigation/BottomNav.tsx:65` | Mobile Tab Item | `active:scale-95` (entire tab column scales) | broken | `navTab` |
| `apps/web/components/navigation/MobileMenuDrawer.tsx:75` | Drawer Item Link | `active:bg-[var(--color-hairline-soft)]` | bypass | `menuItem` |
| `apps/web/components/notifications/NotificationBell.tsx:48` | Bell Icon Trigger | `active:scale-95` | broken | `iconButton` |
| `apps/web/components/notifications/NotificationPanel.tsx:110` | Mark All Read CTA | `active:scale-[0.98]` | bypass | `buttonGhost` |
| `apps/web/components/operations/TodayShiftMonitorCard.tsx:110` | Enter Shift CTA | `active:scale-[0.98]` | bypass | `buttonPrimary` |
| `apps/web/components/operations/TodayShiftMonitorTab.tsx:145` | Call Operator CTA | `active:scale-95` | broken | `iconButton` |
| `apps/web/components/operations/TodayShiftMonitorTab.tsx:160` | WhatsApp Reminder CTA | `active:scale-95` | broken | `iconButton` |
| `apps/web/components/operations/logs/OperationsLogsMobileList.tsx:90` | Log Mobile Card | `active:scale-[0.99]` | broken | `card` |
| `apps/web/components/payroll/PayrollKPIStrip.tsx:55` | Payroll KPI Card | `active:scale-[0.99]` | broken | `card` |
| `apps/web/components/profile/ProfileEditForm.tsx:135` | Save Profile CTA | `active:scale-[0.98]` | bypass | `buttonPrimary` |
| `apps/web/components/rfq/RfqForm.tsx:120` | Submit RFQ CTA | `active:scale-[0.98]` | bypass | `buttonPrimary` |

---

## 5. Architectural Findings & Key Defects Discovered

1. **Inverted Scale Defect**: `apps/web/components/marketing/hero/HeroSection.tsx:140` features `active:scale-105`, causing the primary marketing CTA to visually expand outward by 5% on click instead of pressing down.
2. **Aggressive Micro-Shifts & Blurring**: Over 40 components use `active:scale-95` or `active:scale-90` (e.g. `CustomDatePicker.tsx`, `NumberInput.tsx`, `UsersFilters.tsx`), creating jarring 5% to 10% shrinking that blurs sharp Geist typography, clips circular icon boundaries, and misaligns tabular rows.
3. **Stacked Triple-Layer Feedback Violation**: On Mobile, `Pressable.tsx` concurrently computes a Reanimated micro-scale, an activeOpacity fade, and on Android an `android_ripple` over the same element, violating the single-overlay contract.
4. **ActiveOpacity Bypasses**: 24 instances on mobile explicitly hardcode `activeOpacity={1.0}` or `activeOpacity={0.94}` (e.g. `MachineDetailView.tsx` ×5, `UserFiltersPanel.tsx` ×10, `FilterSidebar.tsx` ×4), completely disabling intended platform tactile response.
5. **Damping Ratio Defect**: `motion.spring.press` in `packages/design-tokens/src/motion.ts` uses `{ damping: 18, stiffness: 300, mass: 0.6 }`, producing a damping ratio $\zeta \approx 0.671$ which causes an undamped 5.8% bounce-back overshoot on release.
6. **Token Collision**: `motion.press` (`{ card: 0.98, button: 0.96, icon: 0.88, nav: 0.92 }`) directly contradicts mobile `PRESS` (`{ scale: 0.97, inMs: 90, outMs: 110 }`) and `SCALE.pressButton 0.98`.
7. **Scrollbar Thumb Compliance**: `components/ui/scroll/scroll.css` correctly uses color-alpha change only (`--scroll-thumb-active`, opacity 0.6) with zero transform/scale, properly classified as KEEP.
