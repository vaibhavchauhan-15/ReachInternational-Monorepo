# Mandatory 5-Stage Post-Change UI/UX, Accessibility & UX Audit Rule

> **WORKSPACE CUSTOMIZATION RULE — ENFORCED FOR ALL AI AGENTS & SUBAGENTS**  
> *After ANY UI, UX, layout, component, style, form, route, modal, navigation, or client-state change in `apps/web`, `apps/mobile`, or `packages/design-tokens`, every AI agent MUST execute this Risk-Tiered 5-Stage Verification Protocol before declaring the task complete.*

---

## 1. Non-Negotiable Core Principle & Risk-Tiered Model

Code compilation (`typecheck`) and linting alone **never** prove a clean UI. A task affecting UI/UX is incomplete until all 5 stages have been executed using ReachInternational's real monorepo stack—using a **Risk-Tiered Execution Model** that balances thoroughness with zero wasted churn:

| Mode | Trigger Scope | Mandatory Execution Depth |
|---|---|---|
| **Fast UI Edit Loop** (`pnpm qa:ui`) | Localized UI fix, component edit, form/modal tweak, styling adjustment | • **Stage 1**: Full static/type/lint/guard/unit checks + targeted tests<br>• **Stage 2**: Interactive Playwright checks on affected route(s) across **3 representative viewports** (`375×812` Mobile, `768×1024` Tablet, `1440×900` Desktop) × **Light & Dark**<br>• **Stage 3**: Playwright screenshot capture + **visual & geometry inspection** (no brittle pixel-diff churn on dynamic DB tables)<br>• **Stage 4**: Mobile script/typography/haptics/export checks + Maestro YAML validation + **live Android emulator (`adb` + Maestro) check when booted/available**<br>• **Stage 5**: `@axe-core/playwright` + keyboard traversal + `44px` touch ergonomics + loading/empty/error/validation UX & Web↔Mobile parity audit *(skip Lighthouse CI unless public marketing/auth routes changed)* |
| **Feature Completion / Release Gate** (`pnpm qa:ui:full` / `pnpm qa:l2` / `pnpm qa:l3`) | New screen/module, shared layout/shell change, design-token change, navigation/auth/table overhaul, or pre-release | • **All Fast Loop checks PLUS:**<br>• **Stage 2**: All **8 standard viewports** (`320×568`, `375×812`, `430×932`, `768×1024`, `1024×768`, `1366×768`, `1440×900`, `1920×1080`) × Light & Dark + cross-browser (`Chromium`, `Firefox`, `WebKit`)<br>• **Stage 3**: Strict baseline pixel snapshots (`pnpm qa:visual`) on stable baseline routes<br>• **Stage 4**: Full Android **Phone & Tablet** Maestro flows (`pnpm qa:maestro`) when emulator/device attached<br>• **Stage 5**: Full **Lighthouse CI** audit (`pnpm qa:lighthouse`) on public marketing/auth routes |

> [!IMPORTANT]
> Never install or invoke unused generic tools (**Jest**, **Vitest**, **React Testing Library**, **Percy**, **Chromatic**, or **Detox**). Always use ReachInternational's native tooling (`Turbo`, `Node --test`, `ESLint`, `Playwright`, `@axe-core/playwright`, `Lighthouse CI`, `Maestro`, `adb`, `Expo`).

---

## 2. The 5 Mandatory Stages (Optimized for ReachInternational)

### Stage 1 — Code-Level & Build Integrity (Every Edit)
Verify static correctness, workspace boundaries, design-token invariants, and logic tests before opening a browser or emulator:
1. **Types & Linting**:
   - `pnpm typecheck` (`0` errors across all 7 workspace projects; zero `as any` or `@ts-ignore`).
   - `pnpm lint` (or targeted ESLint on changed Web files + `pnpm --filter @reachinternational/mobile lint`).
2. **Design System & Mobile Guards**:
   - `node scripts/check-typography.mjs` (`0` raw `fontSize`, `fontWeight`, `fontFamily`, `lineHeight`, or `letterSpacing` inside `apps/mobile` `StyleSheet.create`; strict `<Text variant="...">` / `useTypeStyle()`).
   - `node scripts/test-touch-haptics.mjs` (60ms rate-limit, 120ms burst dedupe, `>= 44px` touch target guards).
   - `node scripts/test-parity-rules-and-skills.mjs` & `pnpm qa:secrets` (`0` leaked secrets or client-boundary violations).
3. **Unit, Component & Bundle Verification**:
   - Run relevant package suites (`@reachinternational/validation`, `@reachinternational/permissions`, `@reachinternational/utils`, `@reachinternational/design-tokens`) and `node apps/mobile/test/index.mjs`.
   - When modifying routes, navigation, layouts, or screens: run `pnpm --filter @reachinternational/web build` (note: if `apps/web/scripts/guard-build.js` blocks while `next dev` actively holds port `3000`, disclose honestly and avoid corrupting `.next`) and `npx expo export --platform android --platform ios` inside `apps/mobile`.
   - Add or update `.mjs`/`.test.ts` assertions whenever UI state hooks, Zod schemas, permissions, or API contracts change.

---

### Stage 2 — Browser Automation Testing (`apps/web`: Desktop, Tablet & Mobile Phones)
Open the live web app against the **Development environment** (`http://localhost:3000` + Dev Supabase `vlmxciuogczumumrwyot`; pass `QA_SKIP_WEBSERVER=1` if `next dev` is already running; never test Dev auth against `.env.production.local` and never mutate Production `dhbbgfzbyatzvqafnsqp`):
1. **Interactive User Flows (Not Just Page Loads)**:
   - Click every changed button, dropdown, select, popover, tab, accordion, drawer, and modal (`Escape`, close button, backdrop).
   - Navigate across affected routes and deep links; verify auth redirects and 6-role RBAC boundaries (`02-auth-and-rbac.spec.ts`).
   - Fill and submit changed forms with **both valid payloads and invalid boundary inputs** (verify inline Zod validation messages, disabled double-submit button during pending state, and toast feedback).
   - Test search inputs (300ms debounce), filter pills, multi-column sorting, and pagination (`EnterpriseTable` on Desktop/Tablet vs. Touch Cards `block sm:hidden` on Mobile).
2. **Responsive Coverage Across All 3 Tiers × Light & Dark**:
   - **Mobile Phones (`<= 640px`)**: `320×568` (small mobile), `375×812` (standard mobile), `430×932` (large mobile).
   - **Tablets (`641–1023px` + `1024×768`)**: `768×1024` (portrait), `1024×768` (landscape).
   - **Desktop (`>= 1024px`)**: `1366×768` (laptop), `1440×900` (baseline desktop), `1920×1080` (full HD).
   - Enforce `document.documentElement.scrollWidth <= window.innerWidth + 1` (zero horizontal page overflow) and `attachErrorMonitors` (`0` `pageerror`, `0` unexpected console errors, `0` HTTP `5xx` responses).
   - Use `QA_ROUTES=/route1,/route2` to scope `04-responsive-and-themes.spec.ts` on fast UI edits, or run full `pnpm qa:responsive` / `pnpm qa:e2e`.
3. **Dev DB Hygiene**: Any ephemeral test users/records created during E2E MUST be deleted inside `try { ... } finally { ... }` and verified via `node supabase/verify_seed.mjs`.

---

### Stage 3 — Visual Regression & Clean UI Inspection (Light & Dark)
1. **Fast Mode (Every UI Edit)**: Run Playwright with `QA_CAPTURE_SCREENSHOTS=1` (`apps/web/e2e/07-visual-regression.spec.ts` or `pnpm qa:ui`) to capture screenshots into `reports/ui-qa-screenshots/` across **Mobile (`320×568`, `375×812`), Tablet (`768×1024`), and Desktop (`1440×900`)** in **both Light and Dark modes**, alongside automated DOM geometry checks:
   - Zero horizontal overflow (`scrollWidth <= innerWidth`).
   - Zero broken images (`img.complete && img.naturalWidth > 0` for visible images).
   - Zero clipped/off-screen critical controls or empty body text.
   - **Visual Inspection Checklist** against `DESIGN.md` (Vercel Geist System):
     - Light tokens: `#fafafa` canvas, `#ffffff` elevated cards, `#ebebeb` 1px hairline border, `#171717` ink.
     - Dark tokens: `#0a0a0a` canvas, `#171717` elevated cards, `#262626` 1px hairline border, `#fafafa` ink.
     - Accent & Semantics: Reach Sky Blue `#0284c7` / `#0ea5e9`, Success `#10b981`, Warning `#f5a623`, Error `#ee0000`.
     - Bimodal Radius & Borders: `6px` app controls/cards, `64px` category/status pills, `100px` marketing CTAs; crisp `1px` hairlines without heavy colored glows or un-tokenized colors.
     - Typography & Spacing: Geist Sans / Geist Mono hierarchy, balanced alignment/spacing, no unintended text wrap, overlap, or truncation.
2. **Release Mode (`pnpm qa:visual` / `QA_RUN_VISUAL=1`)**: Runs strict pixel snapshot diffing against approved baselines on stable routes (`/login`, `/settings`).
   - **NEVER** pass `--update-snapshots` or raise `maxDiffPixelRatio` just to hide a failing visual regression; fix the layout/styling defect unless the baseline change is an intentional, verified UI update.

---

### Stage 4 — Real Mobile Device / Android Emulator Testing (`apps/mobile`: Mobile Phones & Tablets)
1. **Dual Form-Factor Responsiveness (Phone + Tablet)**:
   - Every mobile UI screen/component MUST adapt cleanly on **Mobile Phones (`<= 640px`)** and **Tablets (`641–1023px`)** (plus Desktop Web export `>= 1024px`) via `useDashboardBreakpoints()` (`apps/mobile/lib/hooks/useDashboardBreakpoints.ts`) or `useWindowDimensions()`.
   - Zero hardcoded partial widths (`25%`/`33%`/`50%`), zero `ScrollView` with `.map()` for unbounded lists (use `FlatList`), and 100% behavioral/visual parity with `apps/web`.
2. **Maestro Static Validation + Live Android Execution (`pnpm qa:maestro`)**:
   - `scripts/qa-maestro.mjs` always validates `apps/mobile/.maestro/config.yaml` and all `.yaml` flows (`appId: com.reachinternational.app`, zero hardcoded credentials).
   - When `maestro` CLI and a booted Android emulator/device (`adb devices`) are available, run live flows across **phone and tablet Android profiles** when available (`adb shell wm size` / `density` check) and verify:
     - **Touch Interactions & Targets**: `>= 44×44px` `Pressable` hit areas, tactile soft haptics (`Haptics.selectionAsync()` muted cleanly when disabled in Settings).
     - **Keyboard Behavior**: `KeyboardAvoidingView` / `KeyboardAwareScrollView` keeps focused inputs and submit CTAs visible above the software keyboard (`hideKeyboard` / submit flow).
     - **Scrolling & Safe Areas**: Single vertical scroll container, `SafeAreaView` / `useSafeAreaInsets()`, zero notch or navigation-bar clipping.
     - **Navigation, Modals & Bottom Sheets**: Expo Router transitions, back button behavior, `ConfirmDialog`, and `BottomSheet` in Light & Dark modes.
     - **Offline Resilience**: `OfflineBanner.tsx` and persistent `AsyncStorage` sync queue recovery.
     - **Crash Check**: Inspect `adb logcat` for uncaught React Native fatal/red-screen JS errors.
   - Add or update `.maestro/*.yaml` flows whenever critical native mobile screens or workflows are added/redesigned.
3. **Strict Honesty Rule**:
   - If `maestro` CLI or a booted Android emulator/device is unavailable on the host, report `Android Live Device: BLOCKED / NOT RUN (<exact reason>)`—never fabricate a pass.
   - Never claim iOS simulator/device verification passed from an Android or Node script run (`iOS: NOT RUN` unless run on macOS/iOS).

---

### Stage 5 — Accessibility & UX Audit (`axe-core`, Lighthouse & Usability)
1. **Automated WCAG 2.2 AA & Keyboard Audit (`pnpm qa:a11y`)**:
   - Run `apps/web/e2e/05-accessibility-axe.spec.ts` (`@axe-core/playwright` across `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`) in **both Light & Dark modes** across **Mobile (`375×812`), Tablet (`768×1024`), and Desktop (`1440×900`)** on changed routes (`QA_ROUTES=...` or full suite).
   - Zero `critical` or `serious` axe violations permitted.
   - Verify keyboard navigation: `Tab` / `Shift+Tab` / `Enter` / `Space` reachability, visible `focus-visible:` rings, logical tab sequence, modal focus trapping, `Escape` dismissal, and focus return to trigger.
2. **UX, Contrast, Touch & State Audit Checklist**:
   - **Contrast & Semantics**: `>= 4.5:1` body text contrast, `>= 3:1` UI border/control contrast, solid high-contrast status badges (never unreadable faint washes), `aria-label` on every icon-only button, and color never used as the sole indicator.
   - **Touch Target Sizes**: Minimum `44×44px` hit areas on Native Mobile (`apps/mobile`) and Web mobile/touch controls (`>= 40px` base web button height with `>= 44px` touch padding on mobile-critical actions).
   - **Form Validation & Double-Submit Safety**: `<label htmlFor>` associations, `aria-invalid="true"`, `aria-describedby`, `role="alert"` / `aria-live="assertive"`, inline field errors, disabled loading lock preventing duplicate submits, optimistic rollback + toast feedback, and zero raw SQL/stack traces leaked to UI.
   - **Loading, Empty & Error States**: Height-matched loading skeletons (`CLS <= 0.1`), actionable `EmptyState`, sanitized `ErrorState` / `RouteErrorFallback` with retry, and **single-scroll containers** (zero nested double scrollbars).
   - **Cross-Screen & Web↔Mobile Consistency**: Exact parity in terminology, status labels, icons, validation messages, and `DESIGN.md` tokens across Web and Native Mobile.
3. **Lighthouse CI (`pnpm qa:lighthouse`)**:
   - **When to run**: Whenever public marketing/auth routes (`/`, `/about`, `/equipment`, `/contact`, `/login`, `/services`, `/careers`, `/request-a-quote`) change, or during Level 2/3 feature completion and release gates (`apps/web/lighthouserc.cjs`: Accessibility `>= 0.90`, Best Practices `>= 0.90`, SEO `>= 0.90`, `CLS <= 0.1`, `LCP <= 2500ms`, `TBT <= 200ms`).
   - **When to skip**: Internal authenticated operational route micro-edits in the fast loop (report `NOT APPLICABLE / Deferred to qa:l3` honestly).

---

## 3. Mandatory Commands & Standardized Reporting

```bash
# Fast 5-Stage Post-Change UI/UX QA Loop (after every UI edit)
pnpm qa:ui
pnpm qa:ui -- --routes=/login,/operations --mode=fast

# Full 5-Stage Release / Feature-Completion Gate
pnpm qa:ui:full
pnpm qa:l2
pnpm qa:l3
```

Every task involving UI/UX changes MUST report all 5 stages explicitly in the **Final QA Report** (`rules/testing/14-test-reporting.md`) using only `PASS | FAIL | BLOCKED | NOT RUN | NOT APPLICABLE`, with separate lines for:
- **Web (`apps/web`)**: Desktop (`1366`/`1440`/`1920`), Tablet (`768`/`1024`), Mobile (`320`/`375`/`430`) × Light & Dark
- **Android (`apps/mobile`)**: Mobile Phone (`<= 640px`), Tablet (`641–1023px`), Static/Bundle vs. Live Emulator (`adb` + Maestro)
- **iOS (`apps/mobile`)**: Static/Export vs. Simulator/Device (never inferred from Android)
