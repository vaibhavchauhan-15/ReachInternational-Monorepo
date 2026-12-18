# Mandatory Testing Standards & Quality Gate Enforcement Rule

> **WORKSPACE CUSTOMIZATION RULE — ENFORCED FOR ALL ANTIGRAVITY AGENTS**  
> *Every AI coding agent and subagent operating in this workspace MUST strictly adhere to the Centralized Testing Standards defined in `rules/testing/` and the Risk-Tiered 5-Stage Post-Change UI/UX, Accessibility & UX Audit Protocol defined in [`.agents/rules/post_change_5_stage_ui_qa.md`](./post_change_5_stage_ui_qa.md).*

---

## 1. Authoritative Testing Standards Location

The single source of truth for all monorepo testing, verification, accessibility, security negative testing, and test reporting is:

**[`rules/testing/`](../../rules/testing/README.md)**

```text
rules/testing/
├── README.md                           ← Testing index, navigation & rule hierarchy
├── 00-testing-policy.md                ← Mandatory global testing policy & quality gates
├── 01-test-selection.md                ← Change-impact analysis & test selection matrix
├── 02-code-quality-types.md            ← TypeScript, lint, formatting & dependency checks
├── 03-unit-component-testing.md        ← Unit, component & business logic tests
├── 04-integration-api-database.md      ← APIs, Server Actions, Supabase, Postgres, RPC, RLS
├── 05-web-e2e-testing.md               ← Marketing and Admin browser E2E tests
├── 06-ui-ux-responsive-visual.md       ← 3-tier viewports, Geist tokens & data tables
├── 07-accessibility-testing.md         ← WCAG 2.2 AA, keyboard, screen readers, ARIA
├── 08-security-testing.md              ← ASVS, negative authorization, RLS & secrets
├── 09-performance-testing.md           ← Web Vitals, bundles, query p95 & Hermes
├── 10-native-mobile-testing.md         ← Expo SDK 58, iOS/Android, SecureStore & Touch
├── 11-marketing-seo-testing.md         ← Public marketing SEO, Sitemap & Robots
├── 12-marketing-ai-crawler-llm.md      ← AI crawler policies & LLM discoverability
├── 13-regression-release-testing.md    ← Level 3 release acceptance battery
└── 14-test-reporting.md                ← Standardized test evidence report format
```

---

## 2. Mandatory Post-Change QA & Regression Protocol

After every code change, feature implementation, bug fix, refactor, or UI modification, perform automated quality assurance before declaring the task complete:

1. **Pre-Change**: Read `AGENTS.md`, relevant module rules, architecture, design, `.agents/rules/post_change_5_stage_ui_qa.md`, and `rules/testing/` standards; identify affected web, native, backend, database, and shared-package modules; reuse established testing infrastructure (`pnpm qa:ui`, `pnpm qa:l1`, `pnpm qa:l2`, `pnpm qa:l3`, `scripts/run-all-tests.mjs`).
2. **Stage 1 — Code-Level & Build Integrity**: Run `pnpm typecheck`, `pnpm lint`, `node scripts/check-typography.mjs`, `node scripts/test-touch-haptics.mjs`, `node scripts/test-parity-rules-and-skills.mjs`, `pnpm qa:secrets`, unit/regression tests (`pnpm test`, `node apps/mobile/test/index.mjs`), and affected builds/exports (`pnpm --filter @reachinternational/web build`, `npx expo export`).
3. **Stage 2 — Browser Automation & Responsive Testing (`apps/web`)**: Verify interactive UI flows (clicks, dropdowns, forms/Zod validation, filters, search, pagination, modals) across Desktop (`>= 1024px`), Tablet (`641-1023px`), and Mobile (`<= 640px`) in Light & Dark themes against Dev (`vlmxciuogczumumrwyot`): use 3 representative viewports (`375×812`, `768×1024`, `1440×900`) on fast UI edits (`pnpm qa:ui`) and all 8 viewports (`320×568`, `375×812`, `430×932`, `768×1024`, `1024×768`, `1366×768`, `1440×900`, `1920×1080`) + cross-browser (`pnpm qa:e2e:all-browsers`) on `pnpm qa:ui:full` / `pnpm qa:l2` / `pnpm qa:l3`.
4. **Stage 3 — Visual Regression & Clean UI Inspection**: Capture and visually inspect Playwright screenshots (`QA_CAPTURE_SCREENSHOTS=1`) across Mobile, Tablet, and Desktop in Light & Dark for Geist tokens (`DESIGN.md`), alignment, typography, overflow, clipping, and missing states; reserve strict pixel-baseline diffing (`pnpm qa:visual`) for stable baseline routes and Level 3 release gates.
5. **Stage 4 — Real Mobile Device / Android Emulator (`apps/mobile`)**: Validate Phone (`<= 640px`) and Tablet (`641–1023px`) layouts (`useDashboardBreakpoints`), run `pnpm qa:maestro` (static YAML validation + live Android phone/tablet Maestro & `adb logcat` check when booted/available; report `BLOCKED / NOT RUN` honestly when absent, never infer iOS from Android).
6. **Stage 5 — Accessibility & UX Audit**: Run `@axe-core/playwright` (`pnpm qa:a11y`), verify full keyboard traversal & focus trapping, `>= 4.5:1` contrast, `>= 44px` touch targets, loading/empty/error/validation states, and Web/Native parity; run Lighthouse CI (`pnpm qa:lighthouse`) when public marketing/auth routes change or at Level 2/3.
7. **Security Testing**: Verify authentication, server-side authorization, 6 canonical + 2 extended role permissions, cross-user isolation, API security headers (`pnpm qa:security`), Supabase RLS (`pnpm qa:pgtap`), static secret hygiene (`pnpm qa:secrets`), and OWASP ZAP (`pnpm qa:zap`). Never weaken security controls to make tests pass.
8. **Quality Gates**: Fix failures at their root cause; do not skip tests, weaken assertions, modify approved baselines to hide regressions, or claim unexecuted tests passed; never run destructive tests against Production (`dhbbgfzbyatzvqafnsqp`).
9. **Final QA Report**: Conclude with the standardized report (`rules/testing/14-test-reporting.md`) explicitly reporting all 5 stages (`PASS` / `FAIL` / `BLOCKED` / `NOT RUN` / `NOT APPLICABLE`), desktop/tablet/mobile Web + Android + iOS verification, security & performance findings, reports (`reports/qa-report-latest.md`, `reports/qa-ui-latest.md`), failed/unexecuted tests with reasons, and remaining risks.

**Completion Rule:** Never declare a task complete until all applicable quality gates have passed or remaining failures and limitations are explicitly reported.

---

## 3. Strict Non-Negotiable Rules

1. **Zero Untested Completions**: Never declare an implementation complete without running the relevant typecheck, lint, and test scripts.
2. **Never Fabricate Test Results**: Never claim a test passed without running it. Report `NOT RUN` with clear justification if an environment constraint prevents execution.
3. **Separate Android from iOS**: Never claim iOS tests passed when only Android tests were run.
4. **Development Database Isolation**: All database and migration tests MUST target the **Development Project** (`vlmxciuogczumumrwyot`). Never run mutating tests against Production (`dhbbgfzbyatzvqafnsqp`) (read-only inspection of production is permitted anytime; writes require explicit user instruction).
5. **Web & Mobile 100% Parity**: Any operational change on Web MUST be accompanied by synchronized tests and validation on Mobile across all 8 parity dimensions.
