# Global Testing Policy & Quality Gate Protocol

> **MANDATORY GLOBAL TESTING POLICY — ENFORCED FOR ALL AGENTS AND MODULES**  
> *This policy establishes the non-negotiable verification gates, testing lifecycle, and core quality invariants that every AI coding agent must enforce across all repositories, applications, and packages.*

---

## 1. Purpose

The purpose of ReachInternational's Global Testing Policy is to ensure that **no code change is merged, committed, or reported as complete based purely on visual inspection or partial compilation**. Every modification to software in this monorepo must withstand a rigorous multi-tier quality gate prior to completion.

A feature, bug fix, or refactor is complete ONLY when:
$$\text{Correctness} + \text{Types} + \text{Lint} + \text{Security} + \text{Responsiveness} + \text{Performance} + \text{Parity} = \text{VERIFIED}$$

---

## 2. Applicable Applications & Packages

This policy applies universally to:
- `apps/web`: Next.js 16.4 App Router (Marketing, Auth, and Operational Admin routes)
- `apps/mobile`: React Native 0.88 / Expo SDK 58 (Android and iOS applications)
- `packages/design-tokens`: Shared design tokens, typography, and Geist system
- `packages/permissions`: Canonical RBAC matrix and route permission gates
- `packages/types`: Shared TypeScript interfaces and Supabase database schemas
- `packages/validation`: Zod schemas for all inbound mutation payloads
- `packages/utils`: Shared formatting, salary, shift overlap, and error utilities
- `supabase`: PostgreSQL schemas, migrations, RPCs, and Row Level Security policies

---

## 3. Testing Targets

Every code modification must verify the following core targets:

1. **Syntactic & Static Integrity**: Strict TypeScript compilation and zero lint warnings.
2. **Runtime Contract Adherence**: Zod schema validation against both valid and invalid boundary payloads.
3. **Authorization & Data Isolation**: Deny-by-default access, multi-role scoping, and RLS enforcement.
4. **Visual & Ergonomic Parity**: 100% adherence to `DESIGN.md` tokens across both Web and Native Mobile.
5. **Operational State Resilience**: Proper behavior across loading, empty, error, and offline states.
6. **Cross-Platform Synchronization**: Zero behavioral or aesthetic drift between Web and Mobile implementations.

---

## 4. Required Testing Approach

Testing in ReachInternational follows a mandatory four-stage lifecycle:

```text
[ STAGE 1: DISCOVERY & PRE-TESTING ]
  ├── Read rules/testing/README.md and relevant testing rules
  ├── Analyze git status, affected files, and dependency graph
  └── Classify execution level (Level 1, Level 2, or Level 3)

[ STAGE 2: IMPLEMENTATION & INVARIANT PRESERVATION ]
  ├── Write code adhering to domain rules and design tokens
  ├── Preserve existing validations, constraints, and RLS policies
  └── Maintain 100% Web & Mobile parity for cross-platform features

[ STAGE 3: MULTI-TIER TEST EXECUTION ]
  ├── Mandatory: Static type checking (pnpm typecheck)
  ├── Mandatory: Targeted unit and module tests
  ├── Conditional: Integration, database, and responsive audits
  └── Conditional: Build verification for affected applications

[ STAGE 4: REPORTING & EVIDENCE GENERATION ]
  ├── Compile executed commands, terminal outputs, and statuses
  └── Output standardized test report adhering to 14-test-reporting.md
```

### The Three Testing Execution Levels

| Execution Level | Trigger Condition | Mandatory Verification Scope |
|---|---|---|
| **Level 1 — Every Code Change** (`pnpm qa:l1`) | Any edit to `.ts`, `.tsx`, `.mjs`, `.sql` | • `pnpm qa:secrets`<br>• `pnpm typecheck` (7 workspaces)<br>• Relevant ESLint & typography/touch guards<br>• Targeted unit/module tests & parity checks |
| **Fast UI Edit Loop** (`pnpm qa:ui`) | Any UI/UX, layout, style, form, or route edit | • **Stage 1**: Level 1 code/lint/typography/haptic/unit checks<br>• **Stage 2**: Interactive Playwright (`375×812`, `768×1024`, `1440×900` × Light/Dark)<br>• **Stage 3**: Screenshot capture + visual/geometry audit (`QA_CAPTURE_SCREENSHOTS=1`)<br>• **Stage 4**: Mobile Phone/Tablet breakpoints + `pnpm qa:maestro` (live Android when attached)<br>• **Stage 5**: `@axe-core/playwright`, keyboard/focus-trap, `44px` touch & UX parity audit *(defer Lighthouse CI unless public route changed)* |
| **Level 2 — Feature Completion** (`pnpm qa:l2` / `pnpm qa:ui:full`) | New screen, action, API, UI change, or migration | • All Level 1 & Fast UI Loop checks<br>• Full `pnpm test` + `pnpm qa:pgtap` (Dev DB RLS & constraints)<br>• Playwright Chromium E2E, 6-role RBAC, 8-viewport Light/Dark, `@axe-core/playwright`, Security Headers (`pnpm qa:e2e`)<br>• Mobile suite (`index.mjs` / `run-tests.mjs`) + Maestro (`pnpm qa:maestro`) + Lighthouse CI (when public routes change) |
| **Level 3 — Release Acceptance** (`pnpm qa:l3`) | Production deploy, schema refactor, package bump | • All Level 2 checks<br>• Cross-browser Playwright (`pnpm qa:e2e:all-browsers`) & Visual regression (`pnpm qa:visual`)<br>• Lighthouse CI (`pnpm qa:lighthouse`) & OWASP ZAP (`pnpm qa:zap`)<br>• Production Web build (`pnpm --filter @reachinternational/web build`) & `pnpm audit --audit-level=high` |

---

## 5. Recommended Tools & Infrastructure

- **Package & Task Runner**: Turborepo 2.11+ with pnpm 11+
- **Automated QA Pipeline**: `scripts/qa-pipeline.mjs` (`pnpm qa:l1`, `pnpm qa:l2`, `pnpm qa:l3`)
- **Web E2E, Visual & Accessibility**: `@playwright/test` + `@axe-core/playwright` (`apps/web/e2e/`)
- **Native Mobile E2E & Invariants**: Maestro (`apps/mobile/.maestro/`, `pnpm qa:maestro`) + `node apps/mobile/test/run-tests.mjs`
- **Database & RLS**: pgTAP (`supabase/tests/critical_business_rules.test.sql`, `pnpm qa:pgtap`) + `verify_seed.mjs`
- **Performance & Load**: Lighthouse CI (`apps/web/lighthouserc.cjs`, `pnpm qa:lighthouse`) + k6/Node benchmarks (`performance/load-test/`)
- **Security**: OWASP ZAP (`pnpm qa:zap`), `pnpm qa:secrets`, `pnpm audit --audit-level=high`
- **Unit & Logic Testing**: Node.js Native Test Runner (`node --test --experimental-strip-types`)

---

## 6. Actual Project Commands

```bash
# 1. Automated Risk-Based QA Pipeline & 5-Stage UI QA
pnpm qa:ui                    # Fast 5-stage UI/UX loop for any UI/layout/form edit
pnpm qa:ui:full               # Full 5-stage UI/UX release gate (all 8 viewports, visual baselines, LHCI)
pnpm qa:l1
pnpm qa:l2
pnpm qa:l3

# 2. Monorepo static & unit verification
pnpm qa:secrets
pnpm typecheck
pnpm lint
pnpm test

# 3. Web Playwright E2E, Responsive (8 viewports × Light/Dark), Axe A11y & Security
pnpm qa:e2e
pnpm qa:e2e:all-browsers
pnpm qa:responsive
pnpm qa:a11y
pnpm qa:security
pnpm qa:visual

# 4. Native Mobile & Ergonomics
node apps/mobile/test/run-tests.mjs
node scripts/check-typography.mjs
node scripts/test-touch-haptics.mjs
pnpm qa:maestro

# 5. Database pgTAP, RLS & Seed Integrity (Dev DB vlmxciuogczumumrwyot)
pnpm qa:pgtap
node supabase/verify_seed.mjs

# 6. Performance, Security Scan & Production Build
pnpm qa:lighthouse
pnpm qa:zap
pnpm --filter @reachinternational/web build
```

---

## 7. Success Criteria

A task passes the Global Testing Policy only when:
1. **Zero Errors**: All executed test commands exit with code `0`.
2. **Zero Invariant Violations**: No TypeScript type assertions (`as any`), `@ts-ignore`, or disabled lints were added.
3. **Zero Security Regressions**: No RLS policies were bypassed or disabled; all mutations enforce RBAC.
4. **Parity Maintained**: Any change in `apps/web` has an identical implementation in `apps/mobile`.
5. **Clean Diff**: `git diff` contains no leftover `console.log` statements or commented-out code.
6. **Zero Test Flooding & Clean Post-Test Dev DB**: No test users (`auth.users`/`public.users`), test clients, test machines, assignments, or synthetic logs remain in the Development DB (`vlmxciuogczumumrwyot`) after test and verification completion. Every script/verification creating fixtures cleans up in `try { ... } finally { ... }` and checks `deleteUser` errors.

---

## 8. Failure Handling Protocol

When any test command fails, AI agents MUST follow this non-negotiable loop:

```text
FAIL → READ COMPLETE ERROR → IDENTIFY ROOT CAUSE → APPLY FIX → RE-RUN SUITE → VERIFY PASS
```

- **NEVER** ignore an error to declare a task complete.
- **NEVER** hide or suppress error messages.
- **NEVER** delete or disable an existing test to make a suite pass.
- **NEVER** alter business requirements merely to accommodate failing tests.
- **NEVER** leave ephemeral test users, clients, machines, shifts, or logs behind in the Development DB after a passed, failed, or aborted test/verification run (wrap creation in `try { ... } finally { ... }` and never swallow errors from `deleteUser()`).

---

## 9. Evidence & Reporting Requirements

Every task completion message MUST include an explicit Test Execution Report following [`14-test-reporting.md`](./14-test-reporting.md). Claims such as "tested and verified" without concrete command outputs are rejected.
