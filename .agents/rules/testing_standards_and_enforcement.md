# Mandatory Testing Standards & Quality Gate Enforcement Rule

> **WORKSPACE CUSTOMIZATION RULE — ENFORCED FOR ALL ANTIGRAVITY AGENTS**  
> *Every AI coding agent and subagent operating in this workspace MUST strictly adhere to the Centralized Testing Standards defined in `rules/testing/`.*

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

1. **Pre-Change**: Read `AGENTS.md`, relevant module rules, architecture, design, and `rules/testing/` standards; identify affected web, native, backend, database, and shared-package modules; reuse established testing infrastructure (`pnpm qa:l1`, `pnpm qa:l2`, `pnpm qa:l3`, `scripts/run-all-tests.mjs`).
2. **Functional & Regression Testing**: Run relevant unit, integration, and end-to-end tests (`pnpm test`, `pnpm qa:e2e`); verify affected features, dependent workflows, forms, APIs, CRUD, error handling, and edge cases.
3. **UI/UX & Responsive Testing**: Test Desktop (`>= 1024px`), Tablet (`641-1023px`), and Mobile (`<= 640px`) across all 8 mandatory viewports (`320x568`, `375x812`, `430x932`, `768x1024`, `1024x768`, `1366x768`, `1440x900`, `1920x1080`) in Light & Dark themes (`pnpm qa:responsive`); verify zero overflow, loading/empty/error/success states, and visual regression (`pnpm qa:visual`).
4. **Security Testing**: Verify authentication, server-side authorization, 6 canonical + 2 extended role permissions, cross-user isolation, API security headers (`pnpm qa:security`), Supabase RLS (`pnpm qa:pgtap`), static secret hygiene (`pnpm qa:secrets`), and OWASP ZAP (`pnpm qa:zap`). Never weaken security controls to make tests pass.
5. **Performance Testing**: Check rendering performance, API latency, database queries, bundle sizes, and Core Web Vitals (`pnpm qa:lighthouse`, `performance/load-test/`).
6. **Accessibility & Compatibility**: Run automated WCAG 2.2 AA accessibility checks (`pnpm qa:a11y`), verify keyboard navigation, contrast, labels, supported browsers (`pnpm qa:e2e:all-browsers`), and native mobile flows (`pnpm qa:maestro`).
7. **Web & Native Parity**: Verify both `apps/web` and `apps/mobile` implementations preserve shared permissions, validation, terminology, design tokens, and business logic.
8. **Quality Gates**: Fix failures at their root cause; do not skip tests, weaken assertions, modify approved baselines to hide regressions, or claim unexecuted tests passed; never run destructive tests against Production (`dhbbgfzbyatzvqafnsqp`).
9. **Final QA Report**: Conclude with the standardized report (`rules/testing/14-test-reporting.md`) detailing changes implemented, tests executed and pass/fail results, desktop/tablet/mobile verification, security & performance findings, reports (`reports/qa-report-latest.md`), failed/unexecuted tests with reasons, and remaining risks.

**Completion Rule:** Never declare a task complete until all applicable quality gates have passed or remaining failures and limitations are explicitly reported.

---

## 3. Strict Non-Negotiable Rules

1. **Zero Untested Completions**: Never declare an implementation complete without running the relevant typecheck, lint, and test scripts.
2. **Never Fabricate Test Results**: Never claim a test passed without running it. Report `NOT RUN` with clear justification if an environment constraint prevents execution.
3. **Separate Android from iOS**: Never claim iOS tests passed when only Android tests were run.
4. **Development Database Isolation**: All database and migration tests MUST target the **Development Project** (`vlmxciuogczumumrwyot`). Never run mutating tests against Production (`dhbbgfzbyatzvqafnsqp`) (read-only inspection of production is permitted anytime; writes require explicit user instruction).
5. **Web & Mobile 100% Parity**: Any operational change on Web MUST be accompanied by synchronized tests and validation on Mobile across all 8 parity dimensions.
