# Canonical Press & Touch Tokens Specification — ReachInternational Monorepo

> **RUN 1 DELIVERABLE — CANONICAL PRESS TOKEN SPECIFICATION (READ-ONLY SPEC)**  
> **Date**: 2026-11-27  
> **Monorepo Branch**: `feat/press-feedback-rebuild`  
> **Status**: APPROVED ARCHITECTURE & AUTHORITATIVE SOURCE OF TRUTH  
> **Target Authorities**: Vercel Geist Design System (`DESIGN.md`), Global Engineering Rules (`AGENTS.md`), Web-Mobile Parity Contract (`AI/RULES/WEB-MOBILE-PARITY.md`)

This document establishes the single, binding, conflict-resolved press and touch feedback specification for all web (`apps/web`), native mobile (`apps/mobile`), and shared packages (`packages/*`). Every cell contains strictly one exact value — no ranges, no "or", and zero ambiguity.

---

## 1. Canonical Press Token Table (Exact Values)

| Variant | pressScale | overlayAlpha (Light / Dark) | inMs | outMs | releaseSpring (Mobile / CSS Easing) | hapticKind | androidRipple (Color / Alpha / Borderless) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`buttonPrimary`** | `0.98` | `0.18 / 0.22` | `90` | `110` | `damping: 40, stiffness: 400, mass: 1` (`cubic-bezier(0.16, 1, 0.3, 1)`) | `tap` | `rgba(255, 255, 255, 0.22)` / `false` |
| **`buttonSecondary`** | `0.98` | `0.08 / 0.12` | `90` | `110` | `damping: 40, stiffness: 400, mass: 1` (`cubic-bezier(0.16, 1, 0.3, 1)`) | `tap` | `rgba(23, 23, 23, 0.08)` / `rgba(255, 255, 255, 0.12)` / `false` |
| **`buttonDanger`** | `0.98` | `0.18 / 0.22` | `90` | `110` | `damping: 40, stiffness: 400, mass: 1` (`cubic-bezier(0.16, 1, 0.3, 1)`) | `reject` | `rgba(255, 255, 255, 0.22)` / `false` |
| **`buttonOutline`** | `0.98` | `0.06 / 0.10` | `90` | `110` | `damping: 40, stiffness: 400, mass: 1` (`cubic-bezier(0.16, 1, 0.3, 1)`) | `tap` | `rgba(23, 23, 23, 0.08)` / `rgba(255, 255, 255, 0.12)` / `false` |
| **`buttonGhost`** | `0.98` | `0.08 / 0.12` | `90` | `110` | `damping: 40, stiffness: 400, mass: 1` (`cubic-bezier(0.16, 1, 0.3, 1)`) | `tap` | `rgba(23, 23, 23, 0.08)` / `rgba(255, 255, 255, 0.12)` / `false` |
| **`iconButton`** | `0.94` | `0.10 / 0.14` | `80` | `100` | `damping: 40, stiffness: 400, mass: 1` (`cubic-bezier(0.16, 1, 0.3, 1)`) | `tap` | `rgba(23, 23, 23, 0.10)` / `rgba(255, 255, 255, 0.14)` / `true` (22dp) |
| **`card`** | `0.98` | `0.05 / 0.08` | `90` | `110` | `damping: 40, stiffness: 400, mass: 1` (`cubic-bezier(0.16, 1, 0.3, 1)`) | `select` | `rgba(23, 23, 23, 0.05)` / `rgba(255, 255, 255, 0.08)` / `false` (12dp) |
| **`listRow`** | `1.0` | `0.06 / 0.10` | `80` | `100` | `none (timing-only)` (`cubic-bezier(0.16, 1, 0.3, 1)`) | `select` | `rgba(23, 23, 23, 0.06)` / `rgba(255, 255, 255, 0.10)` / `false` |
| **`dropdownOption`**| `1.0` | `0.08 / 0.12` | `70` | `90` | `none (timing-only)` (`cubic-bezier(0.16, 1, 0.3, 1)`) | `select` | `rgba(23, 23, 23, 0.08)` / `rgba(255, 255, 255, 0.12)` / `false` |
| **`navTab`** | `0.94` | `0.12 / 0.18` | `80` | `100` | `damping: 40, stiffness: 400, mass: 1` (`cubic-bezier(0.16, 1, 0.3, 1)`) | `tap` | `rgba(2, 132, 199, 0.12)` / `rgba(14, 165, 233, 0.18)` / `true` (24dp) |
| **`chip`** | `0.97` | `0.08 / 0.12` | `80` | `100` | `damping: 40, stiffness: 400, mass: 1` (`cubic-bezier(0.16, 1, 0.3, 1)`) | `select` | `rgba(23, 23, 23, 0.08)` / `rgba(255, 255, 255, 0.12)` / `false` (9999dp) |
| **`toggle`** | `1.0` | `0.15 / 0.20` | `80` | `100` | `none (timing-only)` (`cubic-bezier(0.16, 1, 0.3, 1)`) | `toggle` | `rgba(2, 132, 199, 0.15)` / `rgba(14, 165, 233, 0.20)` / `true` (20dp) |
| **`segmentedOption`**| `0.98` | `0.05 / 0.08` | `80` | `100` | `damping: 40, stiffness: 400, mass: 1` (`cubic-bezier(0.16, 1, 0.3, 1)`) | `select` | `transparent` / `false` (sliding pill visual layer) |
| **`menuItem`** | `1.0` | `0.08 / 0.12` | `70` | `90` | `none (timing-only)` (`cubic-bezier(0.16, 1, 0.3, 1)`) | `select` | `rgba(23, 23, 23, 0.08)` / `rgba(255, 255, 255, 0.12)` / `false` |
| **`fab`** | `0.94` | `0.20 / 0.24` | `90` | `110` | `damping: 40, stiffness: 400, mass: 1` (`cubic-bezier(0.16, 1, 0.3, 1)`) | `confirm` | `rgba(255, 255, 255, 0.22)` / `false` (9999dp) |
| **`scrollbarThumb`**| `1.0` | `0.60 / 0.60` | `0` | `150` | `none` (`transition: background-color 150ms ease, opacity 250ms ease`) | `none` | `N/A` (native scroll indicators) |
| **`pressableRow`** | `1.0` | `0.06 / 0.10` | `80` | `100` | `none (timing-only)` (`cubic-bezier(0.16, 1, 0.3, 1)`) | `select` | `rgba(23, 23, 23, 0.06)` / `rgba(255, 255, 255, 0.10)` / `false` |

---

## 2. One-Sentence Justification per Variant

1. **`buttonPrimary`**: `0.98` scale provides crisp, restrained physical compression without causing layout disruption or subpixel text distortion on high-density displays.
2. **`buttonSecondary`**: Matches the `0.98` primary button geometry to maintain visual depth and alignment rhythm across grouped button pairs.
3. **`buttonDanger`**: Maintains the `0.98` standard button scale while signaling high risk through a distinct high-contrast white overlay and destructive haptic.
4. **`buttonOutline`**: Provides `0.98` compression coupled with subtle background tinting to prevent hairline stroke distortion.
5. **`buttonGhost`**: Harmonizes with `0.98` button geometry while eliminating legacy `0.96` over-compression for a firmer touch response.
6. **`iconButton`**: `0.94` scale provides a proportional, perceptible press depth on compact ~36–40px touch targets without clipping circular bounding boxes.
7. **`card`**: `0.98` scale delivers clear tactile feedback on elevated standalone cards while strictly avoiding text blurring or grid reflow.
8. **`listRow`**: `1.0` scale completely eliminates per-row Reanimated shared values and prevents subpixel text shimmering during fast list scrolling.
9. **`dropdownOption`**: `1.0` scale preserves stationary optical alignment across dense option lists, relying solely on surface tinting.
10. **`navTab`**: `0.94` scale is isolated strictly to the inner icon pill container to prevent the bottom navigation shell from vibrating.
11. **`chip`**: `0.97` micro-compression provides satisfying tactile feedback on small capsule filters without overflowing scroll strips.
12. **`toggle`**: `1.0` scale keeps switch outer bounds locked to prevent thumb displacement errors during rapid toggling.
13. **`segmentedOption`**: `0.98` scale provides immediate physical press confirmation inside the pill before the sliding indicator completes transition.
14. **`menuItem`**: `1.0` scale keeps popover and context menu items stable and readable during mouse navigation and touch selection.
15. **`fab`**: `0.94` scale matches the higher z-index elevation of floating action buttons with a deeper tactile depression.
16. **`scrollbarThumb`**: `1.0` scale is mandatory because native scroll indicators do not support geometric deformation and must remain color-alpha only.
17. **`pressableRow`**: `1.0` scale enforces the zero-allocation rule for virtualized lists, executing 100% of press feedback through native ripple or compositor opacity.

---

## 3. Spring Physics & Critically-Damped Justification

### Mathematical Derivation:
In a damped harmonic oscillator governed by $m \ddot{x} + c \dot{x} + k x = 0$, the critical damping coefficient is:
$$c_c = 2 \sqrt{m \cdot k}$$
and the damping ratio is:
$$\zeta = \frac{c}{c_c} = \frac{c}{2 \sqrt{m \cdot k}}$$

### Critique of Legacy Spring:
The legacy spring `motion.spring.press` in `packages/design-tokens/src/motion.ts`:
$$\{ \text{damping}: 18, \text{stiffness}: 300, \text{mass}: 0.6 \}$$
yields:
$$c_c = 2 \sqrt{0.6 \cdot 300} = 2 \sqrt{180} \approx 26.8328$$
$$\zeta = \frac{18}{26.8328} \approx 0.6708$$
Because $\zeta < 1.0$, this system is **underdamped**, resulting in:
$$\text{Overshoot} = \exp\left(-\frac{\pi \zeta}{\sqrt{1 - \zeta^2}}\right) \approx 5.8\%$$
This causes a ~5.8% bounce-back overshoot past equilibrium on touch release, giving cards, buttons, and tabs a rubbery, elastic feel that contradicts the stark, precision aesthetic of the Vercel Geist design system.

### Critically-Damped Spring Specification (Winner):
$$\{ \text{damping}: 40, \text{stiffness}: 400, \text{mass}: 1 \}$$
$$c_c = 2 \sqrt{1 \cdot 400} = 2 \cdot 20 = 40$$
$$\zeta = \frac{40}{40} = 1.0$$
- **Justification**: Damping 40 at stiffness 400 with unit mass 1 achieves a damping ratio of exactly 1.0 ($\zeta = 1.0$), guaranteeing the fastest return to resting scale with zero rebound overshoot or rubbery bounce on touch release.
- **Web Easing Parity**: Web CSS translates this critically-damped curve to `cubic-bezier(0.16, 1, 0.3, 1)` with a 110ms release duration.

---

## 4. Conflict Resolution & Delete-Mark Matrix (Input for Run 2)

| Legacy Location | Token / Property | Legacy Value | Status | Canonical Replacement (Winner) | Run 2 Migration Action |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `packages/design-tokens/src/motion.ts:14` | `motion.press.button` | `0.96` | ❌ DELETE-MARK | `0.98` | Update token in `packages/design-tokens/src/motion.ts` |
| `packages/design-tokens/src/motion.ts:14` | `motion.press.icon` | `0.88` | ❌ DELETE-MARK | `0.94` | Update token in `packages/design-tokens/src/motion.ts` |
| `packages/design-tokens/src/motion.ts:14` | `motion.press.nav` | `0.92` | ❌ DELETE-MARK | `0.94` | Update token in `packages/design-tokens/src/motion.ts` |
| `packages/design-tokens/src/motion.ts:14` | `motion.press.card` | `0.98` | 🟢 WINNER | `0.98` | Retain token |
| `packages/design-tokens/src/motion.ts:9` | `motion.spring.press` | `{ d: 18, s: 300, m: 0.6 }` | ❌ DELETE-MARK | `{ d: 40, s: 400, m: 1 }` | Replace with critically-damped spring ($\zeta = 1.0$) |
| `apps/mobile/lib/motion/tokens.ts:70` | `PRESS.scale` | `0.97` | ❌ DELETE-MARK | `0.98` | Standardize `PRESS.scale` to `0.98` |
| `apps/mobile/lib/motion/tokens.ts:56` | `SCALE.pressButton` | `0.98` | ❌ DELETE-MARK | Reference `PRESS.scale` | Remove redundant alias |
| `apps/mobile/components/ui/touch/feedback.ts:144`| `iconButton.scale` | `1.0` | ❌ DELETE-MARK | `0.94` | Wire micro-scale for iconButton |
| `apps/mobile/components/ui/touch/feedback.ts:157`| `card.scale` | `1.0` | ❌ DELETE-MARK | `0.98` | Wire standalone card press scale |
| `apps/mobile/components/ui/touch/feedback.ts:235`| `chip.scale` | `1.0` | ❌ DELETE-MARK | `0.97` | Wire chip micro-scale |
| `apps/web/app/globals.css:855` | `.btn-ghost-sm:active` | `scale(0.96)` | ❌ DELETE-MARK | `scale(0.98)` | Standardize to canonical `0.98` |
| `apps/web/app/globals.css:884` | `.btn-success:active` | `scale(0.97)` | ❌ DELETE-MARK | `scale(0.98)` | Standardize to canonical `0.98` |
| `apps/web/app/globals.css:917` | `.btn-success-sm:active`| `scale(0.96)` | ❌ DELETE-MARK | `scale(0.98)` | Standardize to canonical `0.98` |
| `apps/web/app/globals.css:951` | `.btn-danger:active` | `scale(0.97)` | ❌ DELETE-MARK | `scale(0.98)` | Standardize to canonical `0.98` |
| `apps/web/app/globals.css:984` | `.btn-danger-sm:active` | `scale(0.96)` | ❌ DELETE-MARK | `scale(0.98)` | Standardize to canonical `0.98` |
| `apps/web/app/globals.css:1120` | `.motion-press-tight:active`| `scale(0.97)` | ❌ DELETE-MARK | `scale(0.94)` | Standardize icon press to `0.94` |
| `apps/web/app/globals.css:1150` | `.interactive-icon:active`| `scale(0.94) !important` | ❌ DELETE-MARK | Canonical token | Eradicate duplicate `!important` block |
| `apps/web/app/globals.css:1161` | `.icon-arrow:active` | `translateX(4px)` | ❌ DELETE-MARK | Scale only | Eradicate layout-shifting transforms |
| `apps/web/app/globals.css:1172` | `.icon-rotate:active` | `rotate(60deg)` | ❌ DELETE-MARK | Scale only | Eradicate layout-shifting transforms |
| `apps/web/app/globals.css:1183` | `.icon-refresh:active`| `rotate(270deg)` | ❌ DELETE-MARK | Scale only | Eradicate layout-shifting transforms |

---

## 5. Mandatory Press Feedback Contract (Rules of the System)

Every component migration and touch interaction across Web and Native Mobile MUST comply with these 9 non-negotiable invariants:

1. **Strict Layer Budget**: EXACTLY ONE transform (micro-scale) + AT MOST ONE overlay layer (tint / ripple) per element. NEVER stack micro-scale + opacity-fade + ripple on the same element. On Android, the native RenderThread ripple **IS** the overlay layer and replaces any background tint.
2. **Compositor-Only Animations**: Only `transform` and `opacity` animate during press interactions. Animate no layout properties (zero width, height, margin, padding, or translation changes).
3. **Strict Interaction Guards**: Disabled (`disabled`), ARIA-disabled (`aria-disabled="true"`), and loading (`loading={true}` / `busy`) states produce **ZERO** press feedback (zero scale, zero tint, zero ripple, zero haptics).
4. **Reduced-Motion Fallback**: When `prefers-reduced-motion: reduce` is active:
   - Scale transform is forced OFF (`transform: none`, scale `1.0`, duration `0ms`).
   - Overlay layer is allowed at **exact half-alpha** (see Section 6).
5. **Event Isolation (Innermost Wins)**: In nested pressables (e.g. an icon button inside a card or row), the innermost touched element consumes the press gesture; outer containers MUST NOT trigger visual press feedback.
6. **Web Parity is Visual Only**: Haptic feedback executes strictly on native mobile devices (`Platform.OS !== 'web'`). On Web, haptics are strictly N/A.
7. **Touch Target Ergonomics**: Minimum hit area is strictly $\ge 44 \times 44\text{dp}$ on Native Mobile and $\ge 44 \times 44\text{px}$ on Web.
8. **Scrollbar Thumb Compliance**: `scrollbarThumb` feedback is **COLOR-ALPHA ONLY** (`--scroll-thumb-active`, opacity `0.6`). No scaling, no border deformation, and no ripple. Native mobile indicators are not pressable (mobile column is N/A).
9. **Long-List Zero-Allocation Memory Budget**: In virtualized lists (`FlatList`, `FlashList`, data tables), press feedback MUST NOT allocate per-row Reanimated shared values or listeners. Components must use stationary `1.0` scale with native ripple or CSS active pseudoclasses to avoid frame drops.

---

## 6. Reduced-Motion Half-Alpha Exact Values

When `prefers-reduced-motion` is detected, transform scale defaults to `1.0` (duration `0ms`), while the overlay layer activates at exact half alpha:

| Variant | Normal Light Alpha | Reduced Light Alpha | Normal Dark Alpha | Reduced Dark Alpha |
| :--- | :--- | :--- | :--- | :--- |
| **`buttonPrimary`** | `0.18` | `0.09` | `0.22` | `0.11` |
| **`buttonSecondary`**| `0.08` | `0.04` | `0.12` | `0.06` |
| **`buttonDanger`** | `0.18` | `0.09` | `0.22` | `0.11` |
| **`buttonOutline`** | `0.06` | `0.03` | `0.10` | `0.05` |
| **`buttonGhost`** | `0.08` | `0.04` | `0.12` | `0.06` |
| **`iconButton`** | `0.10` | `0.05` | `0.14` | `0.07` |
| **`card`** | `0.05` | `0.025` | `0.08` | `0.04` |
| **`listRow`** | `0.06` | `0.03` | `0.10` | `0.05` |
| **`dropdownOption`**| `0.08` | `0.04` | `0.12` | `0.06` |
| **`navTab`** | `0.12` | `0.06` | `0.18` | `0.09` |
| **`chip`** | `0.08` | `0.04` | `0.12` | `0.06` |
| **`toggle`** | `0.15` | `0.075` | `0.20` | `0.10` |
| **`segmentedOption`**| `0.05` | `0.025` | `0.08` | `0.04` |
| **`menuItem`** | `0.08` | `0.04` | `0.12` | `0.06` |
| **`fab`** | `0.20` | `0.10` | `0.24` | `0.12` |
| **`scrollbarThumb`**| `0.60` | `0.30` | `0.60` | `0.30` |
| **`pressableRow`** | `0.06` | `0.03` | `0.10` | `0.05` |

---

## 7. Long-List Zero-Allocation Memory Budget & Architecture

In high-density views such as `OperationsLogsTable.tsx`, `MobileOperatorHistoryTab.tsx`, `EnterpriseTable.tsx`, and `users.tsx`:
- Rendering 100+ list rows with independent Reanimated `useSharedValue(0)` instances consumes significant JS-to-UI thread bridge memory and causes GC stutter.
- Under this specification, all `listRow` and `pressableRow` variants are assigned `pressScale: 1.0`.
- Native Android uses the hardware RenderThread ripple with zero Reanimated shared values.
- iOS and Web leverage static background tint overlays (`0.06 / 0.10`) triggered via native compositor CSS `:active` or lightweight zero-re-render styles.
- **Budget Result**: Zero new per-row Reanimated shared values allocated, guaranteeing 60fps/120fps smooth scrolling.
