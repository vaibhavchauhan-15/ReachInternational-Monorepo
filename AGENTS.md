<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# STRICT AI AGENT DEVELOPMENT RULES — GLOBAL

> **GOLDEN RULE: UNDERSTAND FIRST. PLAN SECOND. IMPLEMENT THIRD. VERIFY LAST.**
>
> **No code change is complete until the affected module and final build have been verified.**

---

## Rule Hierarchy

This project uses a **two-level rule system**. Module-specific rules extend — but never override — these global rules.

```
AGENTS.md                          ← YOU ARE HERE (global engineering rules)
│
├── rules/testing/                 ← Centralized Monorepo Testing Standards (00-14)
│   ├── README.md                  ← Testing index, navigation & rule hierarchy
│   ├── 00-testing-policy.md       ← Mandatory global testing policy & quality gates
│   ├── 01-test-selection.md       ← Change-impact analysis & test selection matrix
│   ├── 02-code-quality-types.md   ← TypeScript, lint, formatting & dependency checks
│   ├── 03-unit-component-testing.md ← Unit, component & business logic tests
│   ├── 04-integration-api-database.md ← APIs, Server Actions, Supabase, Postgres, RPC, RLS
│   ├── 05-web-e2e-testing.md      ← Web E2E, user journeys, auth & data tables
│   ├── 06-ui-ux-responsive-visual.md ← 3-tier viewports, Geist tokens & data tables
│   ├── 07-accessibility-testing.md ← WCAG 2.2 AA, keyboard, screen readers, ARIA
│   ├── 08-security-testing.md     ← ASVS, negative authorization, RLS & secrets
│   ├── 09-performance-testing.md  ← Web Vitals, bundles, query p95 & Hermes
│   ├── 10-native-mobile-testing.md ← Expo SDK 58, iOS/Android, SecureStore & Touch
│   ├── 11-marketing-seo-testing.md ← Public marketing SEO, Sitemap & Robots
│   ├── 12-marketing-ai-crawler-llm.md ← AI crawler policies & LLM discoverability
│   ├── 13-regression-release-testing.md ← Level 3 release acceptance battery
│   └── 14-test-reporting.md       ← Standardized test evidence report format
│
├── security/                      ← Monorepo-wide baseline security policies
│   ├── README.md                  ← Security architecture & navigation
│   ├── SECURITY-RULES.md          ← Mandatory non-negotiable security requirements
│   ├── ATTACK-SURFACE.md          ← Entry points, trust boundaries, & verification
│   ├── THREAT-MODEL.md            ← STRIDE threat matrix, severity, & mitigations
│   ├── SECRETS.md                 ← Secret storage, client/server boundaries, rotation
│   ├── SECURITY-CHECKLIST.md      ← Pre-implementation & pre-release checklists
│   ├── AUTHENTICATION-AUTHORIZATION.md ← 6 canonical roles, DAL, Server Actions, RLS
│   ├── DATA-PRIVACY.md            ← Sensitive data inventory, PII masking, retention
│   ├── DEPENDENCY-SECURITY.md     ← pnpm audit, lockfile locking, supply chain
│   ├── INCIDENT-RESPONSE.md       ← Containment, token revocation, & post-mortem
│   └── SECURITY-TESTING.md        ← Test standards, negative tests, test accounts
├── apps/web/
│   ├── AGENTS.md                  ← Next.js / Web-specific rules
│   └── security/                  ← Web-scoped security policies (Next.js 16 App Router)
├── apps/mobile/
│   ├── AGENTS.md                  ← React Native / Expo-specific rules
│   └── security/                  ← Mobile-scoped security policies (Expo SDK 58)
├── packages/design-tokens/AGENTS.md ← Shared design tokens & Geist theme rules
├── packages/permissions/AGENTS.md   ← Canonical RBAC & permission matrices
├── packages/types/AGENTS.md         ← Shared TypeScript data models & schemas
├── packages/validation/AGENTS.md    ← Zod schemas & shared validation
├── packages/utils/AGENTS.md         ← Common cross-platform utilities
└── supabase/AGENTS.md             ← Database / RLS / RPC / migration rules
```

**When working in a module**, read BOTH this file AND the module's `AGENTS.md`.
**When working on testing-affected code**, also read the relevant documents in `rules/testing/`.
**When working on security-affected code**, also read the relevant documents in `security/` and `apps/*/security/`.
**When a module rule conflicts with a global rule**, the STRICTER rule wins.

---

## 0. PRIMARY PRINCIPLE & WORKFLOW PHASES

**DO NOT MODIFY CODE BEFORE UNDERSTANDING THE EXISTING SYSTEM.**

Follow [`.agents/rules/agent_workflow_rules.md`](.agents/rules/agent_workflow_rules.md) in strict phase order for **every task** (for trivial changes such as a typo, rename, or one-line fix: inspect the affected code, verify security/parity invariants, make the change, verify it, and report):

1. **Understand the request** — Identify goal, constraints, and acceptance criteria; ask if an ambiguity would change design, else state assumptions and continue.
2. **Analyze the codebase** — Map structure/stack/conventions, open and read all related callers, dependencies, data models, APIs, config, and tests (never guess), and find reusable patterns.
3. **Refine the task** — Rewrite as a grounded technical spec (objective, in/out of scope, affected files, functional & non-functional requirements, edge cases, acceptance criteria) without adding features or changing intent.
4. **Choose the approach** — Compare 2–3 options when a real trade-off exists across correctness, simplicity, maintainability, performance, scalability, security, responsiveness, and accessibility; pick the simplest option that fits and explain why.
5. **Plan** — Split into small testable phases (files, changes, risks, verification per phase); present the spec and plan, then **WAIT for approval** if touching architecture, database schema, public APIs, auth, dependencies, or deleting code/data.
6. **Implement phase by phase** — Complete one phase at a time; run tests, lint, type checks, and build (where available) after each phase; fix failures without disabling/weakening tests; if the plan proves wrong, stop, update it, and explain.
7. **Final report** — Report what changed & why, what was verified & how, and what was not verified / known limitations / follow-ups.

**Coding standards**: Follow existing style/architecture; keep changes focused (no unrelated refactoring); handle errors, loading states, and empty states; validate inputs; never hardcode secrets; never present placeholder or incomplete code as finished.

Every task MUST satisfy the full repository lifecycle — no step may be skipped unless explicitly marked **NOT APPLICABLE** with a reason:

```
REQUEST → CONTEXT → CODEBASE ANALYSIS → EXISTING-RULE ANALYSIS → IMPACT ANALYSIS
→ SPEC & APPROACH → PLAN → IMPLEMENTATION (PHASE BY PHASE) → SELF-REVIEW
→ MODULE DEBUG → TEST → BUILD → FINAL VERIFICATION → MEMORY UPDATE → REPORT
```

---

## 1. AI PERSISTENT MEMORY PROTOCOL

You are the dedicated AI software engineer for this repository.
Your job is **NOT** to rediscover the project every conversation.
Treat the repository as a long-term software project with persistent memory in the `AI/` directory.

### STEP 1 — READ PROJECT MEMORY & ALL RULES FIRST (MANDATORY EVERY SESSION)

Before planning, editing, analyzing, or executing anything, every AI agent MUST read:

1. `AI/PROJECT_MEMORY.md`
2. `AI/STATE.md`
3. `AI/CURRENT_TASK.md`
4. `AI/CHANGELOG_AI.md`
5. **Authoritative Rules (`AI/RULES/`)**:
   - `AI/RULES/ARCHITECTURE.md`
   - `AI/RULES/DESIGN-SYSTEM.md`
   - `AI/RULES/UI-UX.md`
   - `AI/RULES/GLOBAL-RESPONSIVE-DESIGN.md`
   - `AI/RULES/PERFORMANCE.md`
   - `AI/RULES/SECURITY.md`
   - `AI/RULES/AUTHENTICATION-AUTHORIZATION.md`
   - `AI/RULES/DATA-PROTECTION-PRIVACY.md`
   - `AI/RULES/VALIDATION-ERROR-RESILIENCE.md`
   - `AI/RULES/TESTING-QA.md`
   - `AI/RULES/SEO-METADATA-DISCOVERABILITY.md`
   - `AI/RULES/OBSERVABILITY-MONITORING-LOGGING.md`
   - `AI/RULES/DEPLOYMENT-DEVOPS-RELEASE.md`
   - `AI/RULES/MULTI-AGENT-ENGINEERING-TEAM.md`
   - `AI/RULES/WEB-MOBILE-PARITY.md`
6. **Cross-Platform UI & Agent Rules (`.agents/rules/`)**:
   - `.agents/rules/agent_workflow_rules.md` (Mandatory 7-phase Agent Workflow Rules, approval triggers & coding standards for every task)
   - `.agents/rules/mandatory_rules_reading_and_enforcement.md`
   - `.agents/rules/multi_agent_engineering_team.md`
   - `.agents/rules/responsive_cross_platform_design.md`
   - `.agents/rules/global_responsive_design.md`
   - `.agents/rules/web_mobile_ui_consistency.md`
   - `.agents/rules/web_mobile_parity.md`
   - `.agents/rules/native_backend_architecture.md`
   - `.agents/rules/post_change_5_stage_ui_qa.md` (Mandatory 5-Stage Post-Change UI/UX, Accessibility & UX Audit)
   - `.agents/rules/instabox_server_management.md` (InstaBox server management, approvals, snapshots, security, and monitoring)
7. **Cross-Platform & Native Agent Skills (`.agents/skills/`)**:
   - `.agents/skills/web-mobile-parity/SKILL.md` (100% Web & Mobile parity workflow across all 8 dimensions)
   - `.agents/skills/native-backend-architecture/SKILL.md` (Native mobile backend, TanStack Query, SecureStore, touch ergonomics)
8. **Authoritative Security Baseline (`security/`)**:
   - `security/README.md`
   - `security/SECURITY-RULES.md`
   - `security/ATTACK-SURFACE.md`
   - `security/THREAT-MODEL.md`
   - `security/SECRETS.md`
   - `security/SECURITY-CHECKLIST.md`
   - `security/AUTHENTICATION-AUTHORIZATION.md`
   - `security/DATA-PRIVACY.md`
   - `security/DEPENDENCY-SECURITY.md`
   - `security/INCIDENT-RESPONSE.md`
   - `security/SECURITY-TESTING.md`
9. **Authoritative Centralized Testing Standards (`rules/testing/`)**:
   - `rules/testing/README.md` (Testing index, navigation, & rule hierarchy)
   - `rules/testing/00-testing-policy.md` (Mandatory global testing policy & quality gates)
   - `rules/testing/01-test-selection.md` (Change-impact analysis & test selection matrix)
   - `rules/testing/02-code-quality-types.md` (TypeScript strictness, linting, imports, dead code)
   - `rules/testing/03-unit-component-testing.md` (Unit tests, Zod schemas, calculations, components)
   - `rules/testing/04-integration-api-database.md` (Server Actions, DAL, Supabase, Postgres, RLS)
   - `rules/testing/05-web-e2e-testing.md` (Playwright web E2E, journeys, auth, data tables)
   - `rules/testing/06-ui-ux-responsive-visual.md` (3-tier viewports, Geist tokens, responsive tables)
   - `rules/testing/07-accessibility-testing.md` (WCAG 2.2 AA, axe-core, keyboard, contrast, ARIA)
   - `rules/testing/08-security-testing.md` (ASVS, negative authorization, RLS & secrets)
   - `rules/testing/09-performance-testing.md` (Web Vitals, bundles, query p95 & Hermes)
   - `rules/testing/10-native-mobile-testing.md` (Expo SDK 58, iOS/Android, SecureStore & Touch)
   - `rules/testing/11-marketing-seo-testing.md` (Public marketing SEO, Sitemap & Robots)
   - `rules/testing/12-marketing-ai-crawler-llm.md` (AI crawler policies & LLM discoverability)
   - `rules/testing/13-regression-release-testing.md` (Level 3 release acceptance battery)
   - `rules/testing/14-test-reporting.md` (Standardized test evidence report format)
10. **Module-specific `AGENTS.md` & Scoped Security Policies**:
   - Web: `apps/web/AGENTS.md` and `apps/web/security/SECURITY-RULES.md`
   - Mobile: `apps/mobile/AGENTS.md` and `apps/mobile/security/SECURITY-RULES.md`
   - Database: `supabase/AGENTS.md`

Never scan the entire repository unless these files explicitly instruct you to.

---

## 2. BEFORE DOING ANYTHING

For every user request:

### MUST:

1. Identify exactly what the user is asking.
2. Identify the affected module(s).
3. Identify whether the task affects:
   - Web (`apps/web`)
   - React Native / Mobile (`apps/mobile`)
   - Backend / Server Actions / API
   - Database / Supabase
   - Authentication
   - RBAC / permissions
   - UI / UX
   - Shared packages (`packages/*`)
   - Routing
   - Reports / exports
   - Performance
   - Analytics
   - Tests
   - Deployment
4. Search the existing codebase for related implementations.
5. Search for existing business rules and validations.
6. Search for existing components/functions/hooks/services before creating new ones.
7. Inspect related database tables, RPCs, triggers, indexes, RLS policies, and migrations when applicable.
8. Inspect both Web and Mobile implementations when the feature exists on both platforms.

### NEVER:

- Assume the architecture.
- Assume a file does not exist.
- Create a duplicate component/function when an existing implementation can be reused.
- Replace an existing architecture without proving why it is necessary.
- Start coding immediately after reading only one file.
- Invent business rules.
- Remove existing validation because it makes implementation easier.

---

## 3. EXISTING CODEBASE ANALYSIS GATE

Before implementation, the agent MUST answer internally:

### Architecture

- Where does this feature currently live?
- What is the current data flow?
- What layer owns the business logic?
- What layer owns validation?
- What layer owns authorization?
- What is shared between Web and Mobile?

### Existing Implementation — Find:

- Existing pages/screens
- Existing components
- Existing hooks
- Existing services
- Existing API/server actions
- Existing RPCs
- Existing database tables
- Existing types
- Existing validators
- Existing tests
- Existing utilities

### Existing Rules — Search for:

- RBAC rules
- RLS policies
- Database constraints
- PostgreSQL triggers
- RPC validation
- Frontend validation
- Backend validation
- Business calculations
- Routing rules
- Environment rules
- Naming conventions
- UI/design-system rules

**Existing rules have priority over creating new rules.**

If an existing rule conflicts with the requested change, **STOP and report the conflict** before implementation.

---

## 4. CHANGE IMPACT ANALYSIS

Before coding, determine:

### Directly affected files

Which files definitely need modification?

### Indirectly affected files

Which files may break because of the change?

### Database impact

Does this require: Schema change? Migration? RPC change? Trigger change? RLS change? Index? Constraint? Seed data? View/read model?

### Cross-platform impact

If Web and Mobile both implement this feature: **the agent MUST inspect both implementations.** Do not implement Web and assume Mobile is unaffected.

### Regression impact

Check whether the change can affect:
- Authentication, RBAC, existing CRUD
- Reports, exports, dashboard
- Assignments, attendance, payroll
- Existing APIs, existing mobile flows

---

## 5. IMPLEMENTATION PLAN GATE

Before modifying code, refine the request into a grounded technical spec, compare 2–3 options when a real trade-off exists (judging correctness, simplicity, maintainability, performance, scalability, security, responsiveness, and accessibility; preferring the simplest sufficient option), and produce a phased implementation plan split into small testable phases containing:

1. Objective & scope (including what is out of scope)
2. Existing implementation discovered & affected files/modules/components
3. Functional & non-functional requirements, edge cases & acceptance criteria
4. Chosen approach & rationale (when trade-offs exist)
5. Phased breakdown (for each phase: files, changes, risks, and how to verify it)
6. Database, business-rule, Web, Mobile, and validation/security changes (if any)
7. Tests & build/verification commands required

Complete one phase at a time; run tests, lint, type checks, and build where available after each phase; fix failures before moving on without disabling or weakening tests. If the plan proves wrong, stop, update it, and explain the change.

### Priority order: **REUSE → EXTEND → REFACTOR → CREATE**

Do not create a new abstraction when an existing one can safely handle the requirement.
Do not rewrite an entire module to solve a localized problem.

---

## 6. USER APPROVAL RULE

- If the task is clear, low-risk, and outside the approval triggers below, proceed after analysis, spec refinement, and plan.
- **Present the spec and plan, then WAIT for explicit user approval** if the task touches **architecture, database schema, public APIs, auth, or dependencies**, involves **deleting code or data**, or involves **security/RBAC changes, production data, migrations with destructive operations, or major refactoring**.
- *(Note on Development DB sync: Once a database schema change is approved and its migration is created/updated in `supabase/migrations/`, pushing it to the Development DB `vlmxciuogczumumrwyot` remains automatic per Section 7 and `supabase/AGENTS.md`.)*

Never perform destructive production operations automatically.

---

## 7. IMPLEMENTATION RULES

### Architecture

- Follow existing project architecture, naming conventions, folder structure.
- Reuse existing utilities, components, types, validation, data-access patterns.

### Business Logic Enforcement

Business-critical logic MUST NOT exist only in the UI. Enforce at the appropriate authoritative layer:

**Database → Backend → Frontend**

- Frontend validation improves UX.
- Backend validation protects the API.
- Database constraints/RPCs protect data integrity.

Never rely only on frontend validation for critical business rules.

### UI/UX & Responsive
- **PRIMARY AUTHORITIES**: Root `DESIGN.md` and `ARCHITECTURE.md` are the binding, single sources of truth for visual design, tokens, and architecture.
- **100% WEB & NATIVE DESIGN PARITY**: Every page, component, and module across Web and Native Mobile MUST follow the **100% EXACT SAME color tokens, typography, font families, visual hierarchy, layout structure, status indicators, badges, icons, terminology, and interaction flows**.
- **DESIGN TOKENS**: All styles MUST adhere to `DESIGN.md` (Vercel Geist System tokens: `#171717` ink, `#fafafa` canvas, `#ffffff` elevated, `#ebebeb` 1px hairline border, Reach sky blue `#0284c7` / `#0ea5e9`, Geist Sans/Mono fonts) and `AI/RULES/DESIGN-SYSTEM.md`.
- **3-TIER VIEWPORT RESPONSIVENESS**: Mobile (≤640px touch cards), Tablet (641–1023px 2-col grids), Desktop (≥1024px high-density tables) — see `AI/RULES/GLOBAL-RESPONSIVE-DESIGN.md`.

### Native Backend & Architecture Rules (`apps/mobile`)
- **Native Architecture**: Native app backend and data architecture MUST be tailored specifically for native mobile:
  1. **TanStack Query (`@tanstack/react-query`)**: Powers all server state caching, stale times (30s default), background refetching, and mutation invalidation.
  2. **Hardware-Backed SecureStore (`expo-secure-store`)**: All auth tokens and refresh tokens MUST be stored in hardware keystores (iOS Keychain / Android Keystore). Never store tokens in unencrypted AsyncStorage.
  3. **Offline-First Queue**: Offline mutations MUST be queued persistently in AsyncStorage with NetInfo connectivity monitoring and ambient status banner (`OfflineBanner.tsx`).
  4. **Touch & Motion Primitives**: Minimum 44px touch targets (`minHeight: 44`), bottom sheets instead of desktop popovers, scrollable horizontal filter strips, Reanimated spring physics, and tactile haptic feedback (`Haptics.selectionAsync()`).
  5. **Type Safety**: Strictly use `<Text variant="...">` with zero raw typography properties in `StyleSheet.create`.

### Web Backend & Architecture Rules (`apps/web`)
- **Web Architecture**: Web app backend and data architecture MUST follow Next.js 16.2 App Router standards:
  1. **React Server Components (RSC)**: Fetch data server-side by default; client components (`'use client'`) are strictly leaf nodes.
  2. **Data Access Layer (DAL)**: All reads go through `lib/dal.ts` and `lib/queries/*` using per-request Supabase SSR clients. No `SELECT *`.
  3. **Server Actions (`app/actions/*`)**: All mutations go through Server Actions with Zod validation, role authorization, audit logging, and cache revalidation (`revalidateTag`).
  4. **SSR Auth**: Supabase Auth managed securely via HTTP-only cookies (`@supabase/ssr`).

### Web-to-Mobile Synchronization
**MANDATORY ZERO-DRIFT RULE**: Whenever ANY change is added or modified in `apps/web`, every AI agent MUST apply and synchronize the same change in `apps/mobile` with mobile-compatible adaptations (touch cards, bottom sheets, scrollable filter strips, min 44px touch targets) in the same session. Web and Mobile MUST NEVER drift out of sync.

### Supabase Environment Isolation & Production Database Access Policy
- **Organization**: `ljzofzlvjtfiqoffaaua`
- **Development Project (Default Target)**: `vlmxciuogczumumrwyot` (`Reach International Dev`)
- **Production Project (Protected)**: `dhbbgfzbyatzvqafnsqp` (`Reach International Production`)
- **AUTOMATIC DEV DB MIGRATION PUSH (WITHOUT ASKING)**: Whenever ANY migration is created or updated in `supabase/migrations/`, every AI agent MUST automatically push and apply it to the Development database (`vlmxciuogczumumrwyot`) immediately **WITHOUT ASKING THE USER**. Development database schema and RPCs must always reflect the latest migration files.
- **ZERO UNAPPROVED PRODUCTION MODIFICATIONS (STRICT PERMISSION ONLY)**: AI agents can ONLY perform WRITE operations (e.g., `INSERT`, `UPDATE`, `DELETE`, `ALTER`, `DROP`, `CREATE`, applying migrations, deploying edge functions, DDL/DML mutations) in the Production DB (`dhbbgfzbyatzvqafnsqp`) via Supabase CLI or MCP **WHEN THE USER EXPLICITLY INSTRUCTS TO MAKE CHANGES OR MODIFY SOMETHING IN THE PRODUCTION DB**. Without explicit user instruction, write operations to production are strictly forbidden.
- **READ-ONLY ANYTIME IN PRODUCTION**: AI agents can ALWAYS execute READ-ONLY operations (e.g., `SELECT` queries, inspecting schemas, tables, columns, constraints, RPC definitions, triggers, RLS policies, migrations, and querying logs via Supabase CLI or MCP) in the Production DB (`dhbbgfzbyatzvqafnsqp`) at ANY TIME without restriction.
- **Development Default for Writes & Testing**: For normal feature development, testing, schema experimentation, and seeding, all write operations and migrations MUST default to the Development project (`vlmxciuogczumumrwyot`).
- **Zero Test User/Fixture Flooding & Mandatory Post-Test Cleanup (Dev DB)**: NEVER flood the Development DB (`vlmxciuogczumumrwyot`) with redundant or accumulating test users, clients, machines, shifts, assignments, or logs. Prefer reusing canonical seeded Dev accounts (`EMP-0001`..`EMP-0338`) for read-only and non-destructive checks; when isolation requires creating ephemeral test users or fixtures, provision the strict minimum under a deterministic prefix, ALWAYS clean up inside `try { ... } finally { ... }` (including self-healing pre-sweeps), delete FK blockers (`approval_decisions`, `approval_events`, `approval_outbox`, `approval_requests`, `push_tickets`, `push_devices`, `notifications`, `user_notification_preferences`, `user_documents` + Storage objects, `machine_log_reviews`, `machine_hour_logs`, `machine_day_rollups`, `operator_machine_assignments`, `client_shift_codes`, `client_sites`, `audit_logs`, `public.users`) before calling `auth.admin.deleteUser(uid)` with explicit error assertions, and verify **zero leaked test users/fixtures** remain immediately after every test or manual verification completes (`node supabase/verify_seed.mjs`).
- When using Supabase MCP tools (`execute_sql`, `apply_migration`, etc.), agents MUST explicitly verify the target `project_id`: default to `"vlmxciuogczumumrwyot"` for development writes, and target `"dhbbgfzbyatzvqafnsqp"` for read-only inspection or when explicitly directed by the user for production modifications.

---

## 8. DATABASE RULES

See also: `supabase/AGENTS.md` for detailed database-specific rules.

### MUST inspect first:
Existing table, foreign keys, indexes, constraints, RLS policies, triggers, RPCs/functions, existing migrations, existing views/read models.

### MUST:
- Create a migration for schema changes.
- Keep migrations sequential and reproducible.
- Avoid duplicate migrations.
- Avoid destructive changes unless explicitly required.
- Add indexes only when justified by actual query patterns.
- Preserve RLS and authorization boundaries.
- Keep business-critical invariants database-enforced.

### NEVER:
- Modify production database when a migration should be used.
- Disable RLS to make a feature work.
- Put service-role credentials in client code.
- Duplicate database business logic unnecessarily.

---

## 9. WEB + MOBILE 100% PARITY CONTRACT & MANDATORY POLICY

> **ONE MONOREPO = ONE PRODUCT = ONE SOURCE OF TRUTH = CONSISTENT WEB & NATIVE EXPERIENCE.**
> 
> **ABSOLUTE RULE**: Any change that affects shared product functionality, business logic, UI/UX, user workflows, API integration, data handling, validation, permissions, or application behavior in one platform MUST be evaluated and implemented consistently in the other platform.
> The web and native applications must remain functionally equivalent, visually consistent, and behaviorally aligned. No AI agent is exempt from this rule.

### The 10 Core Parity Principles:
1. **Mandatory Cross-Platform Consistency**: Equivalent functionality, visual consistency, and behavioral alignment across Web and Mobile.
2. **Mandatory Codebase Audit**: Before modifying ANY code, inspect both Web (`apps/web`) and Native (`apps/mobile`) implementations, models, schemas, and logs. Never assume.
3. **Cross-Platform Change Classification**:
   - **UI/UX**: Equivalent screens, dialogs, forms, tables/cards, filters, and design tokens.
   - **Backend / Business Logic**: Both clients consume updated contracts; zero outdated rules or APIs left behind.
   - **Data and State**: Both platforms correctly read, write, validate, display, and synchronize data.
4. **No Platform Left Behind**: Strictly prohibit implementing on one platform while ignoring the other, fixing bugs in only one client, or using divergent business logic.
5. **Exceptions Only When Justified**: Platform-specific adaptations (e.g. native device APIs, responsive table vs card reflow) are permitted, but **never justify platform-specific business behavior**.
6. **Strict 8-Step Workflow**: UNDERSTAND → AUDIT → EVALUATE → IMPACT ANALYSIS → PLAN → IMPLEMENT → VERIFY → REPORT.
7. **Shared Code & Architecture**: Maximize reuse from `@reachinternational/*` (types, permissions, validation, design-tokens, utils).
8. **Testing Requirements**: Run web checks, native checks, backend tests, type checking, and workflow tests before declaring completion. Disclose unexecuted tests; never claim false passes.
9. **Non-Negotiable Completion Gate**: A task is NOT complete until both platforms are audited, updated, tested, and verified against identical business rules.
10. **Final Directive**: One monorepo = One product = One source of truth. Parity is a mandatory engineering requirement.

### The 8 Dimensions of 100% Parity:

Web and Native Mobile are two views of **ONE SINGLE SYSTEM**. They must achieve **100% PARITY across all 8 dimensions**:

1. **UI/UX**: Identical components, empty states (`EmptyState`), confirmation dialogs (`ConfirmationDialog` / `ConfirmDialog`), segmented sliding toggles, badges, and status pills.
2. **Behavior**: Identical loading skeleton loaders, toast feedback, error retry flows, and real-time form validation.
3. **Responsiveness**: 3-tier viewport protocol (Mobile ≤640px touch cards, Tablet 641–1023px 2-col grids, Desktop ≥1024px high-density tables).
4. **Design**: Vercel Geist design system (1px hairline borders `#ebebeb` light / `#262626` dark, bimodal radius 6px app / 64px pill / 100px CTA, whisper shadows).
5. **Layout**: Identical visual hierarchy, card metadata order, and primary action placement.
6. **Color**: 100% exact hex color tokens (Reach Sky Blue `#0284c7` / `#0ea5e9`, Success `#10b981`, Warning `#f5a623`, Error `#ee0000`, Info `#3b82f6`).
7. **Theme**: 100% synchronized Light (`#fafafa` canvas / `#ffffff` cards / `#171717` ink) and Dark (`#0a0a0a` canvas / `#171717` cards / `#fafafa` ink) modes.
8. **Typography**: Geist Sans and Geist Mono across both platforms. Zero raw typography properties in mobile `StyleSheet.create`; always use `<Text variant="...">`.

### Execution Protocol When Editing Features:
1. Inspect Web implementation (`apps/web`).
2. Inspect Mobile implementation (`apps/mobile`).
3. Standardize tokens from `@reachinternational/design-tokens`.
4. Apply platform-appropriate architecture: Next.js 16.2 App Router (RSC, DAL, Server Actions) on Web; Expo SDK 58 (TanStack Query, hardware-backed SecureStore, offline queue, touch cards, min 44px touch targets, haptics) on Mobile.
5. Mobile touch adaptations (touch cards, bottom sheets, scrollable horizontal filter strips) are responsive ergonomics, NEVER visual, color, or behavioral drift.

---

## 10. SECURITY ENFORCEMENT & MANDATORY AI WORKFLOW RULE

> **CRITICAL REQUIREMENT**: AI agents MUST consult and enforce the repository security baseline ([`security/SECURITY-RULES.md`](security/SECURITY-RULES.md)) and application-scoped security rules for EVERY task they perform.

Every task involving code modification MUST follow this mandatory security workflow:

### Phase A: Before Changes (Discovery & Threat Assessment)
1. **Read Security Baseline**: Consult [`security/README.md`](security/README.md), [`security/SECURITY-RULES.md`](security/SECURITY-RULES.md), and the target application's security policy:
   - Web: [`apps/web/security/SECURITY-RULES.md`](apps/web/security/SECURITY-RULES.md)
   - Mobile: [`apps/mobile/security/SECURITY-RULES.md`](apps/mobile/security/SECURITY-RULES.md)
2. **Inspect Trust Boundaries & Attack Surface**: Review [`security/ATTACK-SURFACE.md`](security/ATTACK-SURFACE.md) and [`security/THREAT-MODEL.md`](security/THREAT-MODEL.md) for affected entry points.
3. **Verify Applicable Checklist Items**: Identify specific controls required from [`security/SECURITY-CHECKLIST.md`](security/SECURITY-CHECKLIST.md).
4. **Determine Scope & Roles**: Map required permissions against canonical 6 roles (`super_admin`, `admin`, `manager`, `supervisor`, `hr`, `operator`) in `@reachinternational/permissions`.

### Phase B: During Changes (Security Invariants)
1. **Deny-by-Default & Least Privilege**: Deny access unless authenticated and authorized.
2. **Trusted Boundary Enforcement**: Enforce authorization server-side (`lib/dal.ts`, Server Actions) and database-side (RLS). UI guards are usability aids, never security boundaries.
3. **BOLA / IDOR Protection**: Verify record ownership or active assignment before mutating data.
4. **Canonical Zod Validation**: Validate all inbound payloads using `@reachinternational/validation`.
5. **Explicit Column Projections**: Never use `SELECT *`. Select only explicit required columns.
6. **Zero Secret Exposure**: Never expose `SUPABASE_SECRET_KEY`, database credentials, or API tokens to client components or mobile binaries.
7. **Synchronize Security Documentation**: If changes modify entry points, roles, permissions, data flows, or security boundaries, update the corresponding documents in `security/` and `apps/*/security/` in the same commit.

### Phase C: After Changes (Verification & Reporting)
1. **Run Verification Commands**: Execute static type checking (`pnpm typecheck`), targeted test suites (`pnpm --filter @reachinternational/permissions test`, `node apps/mobile/run-tests.mjs`), and typography/touch guards.
2. **Validate Negative Scenarios**: Verify that unauthorized roles and invalid payloads are safely rejected.
3. **Diff Hygiene Audit**: Inspect `git diff` to ensure zero exposed secrets, no debug `console.log` statements with user data, and no commented-out security checks.
4. **Report Execution & Status**: Report executed checks, skipped checks, and any unresolved risks. Never claim tests passed unless they completed successfully.

---

## 11. CODE QUALITY RULE

### MUST CHECK:

Type safety, null/undefined handling, loading states, error states, empty states, race conditions, duplicate requests/submissions, permission boundaries, mobile viewport behavior, accessibility/touch targets, performance, query efficiency, N+1 queries, unnecessary re-renders, dead code, duplicate logic.

### NEVER:

- Leave debug `console.log()` statements.
- Leave commented-out obsolete code.
- Add unnecessary dependencies or abstraction.
- Silence TypeScript errors with `any` or unsafe casts without justification.
- Disable lint/type checks to make a build pass.

---

## 12. AFTER IMPLEMENTATION: SELF-REVIEW

Before running tests, inspect every changed file. Ask:

- **Correctness**: Does the implementation satisfy the requested behavior?
- **Regression**: Could existing behavior break?
- **Architecture**: Did I violate an existing architectural pattern?
- **Security**: Can an unauthorized user bypass this?
- **Data integrity**: Can invalid/duplicate/overlapping data enter the database?
- **Performance**: Did I introduce unnecessary queries or renders?
- **Cross-platform**: Does the corresponding Mobile/Web implementation remain consistent?
- **Maintainability**: Did I create unnecessary duplication?

If a problem is found: **FIX IT BEFORE TESTING.**

---

## 13. MODULE DEBUGGING GATE

After implementation, test the **entire affected module**, not just the changed function.

For each affected workflow check:
- Happy path
- Invalid input / empty input / duplicate input / boundary values
- Unauthorized access
- Existing data / missing data
- Error response / network failure
- Refresh/reload behavior

---

## 14. TESTING GATE & MANDATORY TESTING STANDARDS ENFORCEMENT

> **AUTHORITATIVE TESTING DIRECTORY**: [`rules/testing/`](rules/testing/README.md)
> *Every AI coding agent and subagent MUST consult and enforce the centralized testing rules in `rules/testing/` for EVERY development task before declaring completion.*

### Mandatory 8-Step Agent Testing Workflow:
Every AI agent and subagent MUST:
1. **Read `rules/testing/README.md`** before starting any coding task.
2. **Read the applicable detailed testing rules** for the affected technical domain (`00` through `14`).
3. **Inspect affected files and dependencies** to determine the direct and downstream blast radius.
4. **Prepare a change-impact testing plan** selecting the right-sized execution level (`01-test-selection.md`).
5. **Run relevant tests after implementation** using official project commands.
6. **Fix newly introduced failures** before running further tests (`FAIL → DIAGNOSE → FIX → RE-VERIFY`).
7. **Run regression checks according to risk** (Level 1, Level 2, or Level 3 acceptance).
8. **Provide actual test results in the final report** adhering to the standardized schema in [`14-test-reporting.md`](rules/testing/14-test-reporting.md).

### Task Scope Enforcement:
Apply this testing requirement to:
- New features
- Bug fixes
- Refactoring
- UI/UX and styling changes
- API and Server Action changes
- Database schemas, RLS, and migration changes
- Security and permission modifications
- Dependency updates and package configuration
- Native mobile application changes

*Documentation-only changes should use appropriate documentation validation (e.g. `verify-security-links.mjs`) rather than unnecessary application builds.*

### Three Mandatory Test Execution Levels + 5-Stage UI/UX QA Protocol:
- **Level 1 (`pnpm qa:l1` — Every Code Change)**: Secret & client-boundary scan (`pnpm qa:secrets`), monorepo typecheck (`pnpm typecheck`), targeted lint (`pnpm lint`), mobile typography/touch guards, parity/rules validation, targeted package unit tests, and diff hygiene checks.
- **Fast UI Edit Loop (`pnpm qa:ui` — Every UI/UX, Layout, Style, Form, or Route Change)**: Enforces the **Risk-Tiered 5-Stage UI/UX QA Protocol** (`.agents/rules/post_change_5_stage_ui_qa.md`): (1) Code-level checks & guards; (2) Interactive Playwright flows across Mobile (`375×812`), Tablet (`768×1024`), and Desktop (`1440×900`) × Light/Dark; (3) Screenshot capture & visual/geometry inspection (`QA_CAPTURE_SCREENSHOTS=1`); (4) Mobile Phone/Tablet responsiveness, `pnpm qa:maestro` static validation + live Android emulator/device check when attached; (5) `@axe-core/playwright` (`pnpm qa:a11y`), keyboard traversal/focus-trap, `44px` touch targets, and UX states/parity audit (deferring Lighthouse CI unless public marketing/auth routes changed).
- **Level 2 (`pnpm qa:l2` / `pnpm qa:ui:full` — Feature Completion)**: All Level 1 + full `pnpm test`, live Dev DB pgTAP + RLS verification (`pnpm qa:pgtap`), Playwright Chromium E2E, 6-role RBAC, full 8-viewport Light/Dark responsive sweep, `@axe-core/playwright` WCAG 2.2 AA audit, security headers/API verification (`pnpm qa:e2e`), and Maestro validation/run (`pnpm qa:maestro`).
- **Level 3 (`pnpm qa:l3` — Before Production Release)**: All Level 2 + cross-browser Playwright (`pnpm qa:e2e:all-browsers`: Chromium, Firefox, WebKit), pixel visual regression (`pnpm qa:visual`), Lighthouse CI (`pnpm qa:lighthouse`), OWASP ZAP baseline (`pnpm qa:zap`), `pnpm audit --audit-level=high`, production Web build (`pnpm --filter @reachinternational/web build`), and optional load benchmarks (`performance/load-test/`).

### Mandatory Post-Change QA & Regression Protocol
After every code change, feature implementation, bug fix, refactor, or UI modification, every AI agent MUST execute automated quality assurance before declaring the task complete:

1. **Pre-Change**: Read `AGENTS.md`, relevant module rules, architecture, design, `.agents/rules/post_change_5_stage_ui_qa.md`, and testing standards; identify affected web, native, backend, database, and shared-package modules; inspect existing tests and reuse the established testing infrastructure (`scripts/run-all-tests.mjs`, `scripts/qa-pipeline.mjs`, `scripts/qa-ui-5stage.mjs`).
2. **Stage 1 — Code-Level & Functional Regression**: Run `pnpm typecheck`, `pnpm lint`, typography/haptic guards, relevant unit/integration tests; verify affected features and dependent workflows (Auth, 6 canonical + 2 extended roles, Operations, Running Logs, Machines, Attendance, Payroll, Approvals, Notifications, Documents, Offline Mobile); validate forms, APIs, CRUD, error handling, and edge cases.
3. **Stage 2 & 3 — Interactive Browser, Responsive & Visual Audit**: Test Web interactively in Playwright across Desktop (`>= 1024px`: `1366×768`, `1440×900`, `1920×1080`), Tablet (`641-1023px` + `1024×768`: `768×1024`, `1024×768`), and Mobile (`<= 640px`: `320×568`, `375×812`, `430×932`); verify clicks, dropdowns, forms, filters, search, pagination, layout, spacing, typography, charts, tables, modals, zero horizontal overflow, Light/Dark themes, loading/empty/error/success states, visual screenshot inspection (`QA_CAPTURE_SCREENSHOTS=1`), and release visual baselines (`pnpm qa:visual`).
4. **Stage 4 — Real Mobile Device / Android Emulator**: Verify `apps/mobile` Phone (`<= 640px`) and Tablet (`641-1023px`) responsiveness (`useDashboardBreakpoints`), run `pnpm qa:maestro` (static YAML validation + live Android phone/tablet Maestro & `adb logcat` crash check when emulator/device connected; report `BLOCKED / NOT RUN` honestly when absent, and never infer iOS from Android).
5. **Stage 5 — Accessibility, UX & Performance Audit**: Run automated WCAG 2.2 AA accessibility checks (`pnpm qa:a11y`), verify keyboard navigation, focus trapping/return, `>= 44px` touch targets, labels, contrast, form validation, Web Vitals/Lighthouse (`pnpm qa:lighthouse` for public marketing/auth changes or Level 2/3), and bundle/query efficiency (`performance/load-test/`).
6. **Security Testing**: Verify authentication, server-side authorization, role permissions, cross-user data isolation, API security headers, Supabase RLS (`pnpm qa:pgtap`, `pnpm qa:security`), static secret hygiene (`pnpm qa:secrets`), and OWASP ZAP (`pnpm qa:zap`). Never weaken security controls to make tests pass.
7. **Web & Native Parity**: Verify both `apps/web` and `apps/mobile` implementations preserve shared permissions, validation, terminology, design tokens, and business logic while respecting platform-specific interaction patterns.
8. **Quality Gates**: Run existing project checks and relevant automated test suites (`pnpm qa:ui` / `pnpm qa:l1` / `pnpm qa:l2` / `pnpm qa:l3`); fix failures at their root cause; do not skip tests, weaken assertions, modify approved baselines to hide regressions, or claim unexecuted tests passed; never run destructive tests against production (`dhbbgfzbyatzvqafnsqp`).
9. **Final QA Report**: Provide changes implemented, all 5 UI/UX stages (`PASS` / `FAIL` / `BLOCKED` / `NOT RUN` / `NOT APPLICABLE`), desktop/tablet/mobile Web + Android + iOS + Light/Dark verification, security and performance findings, screenshots or test reports (`reports/qa-report-latest.md`, `reports/qa-ui-latest.md`), failed or unexecuted tests with reasons (`BLOCKED` / `NOT RUN`), and remaining risks/recommended fixes.

**Completion Rule:** Never declare a task complete until all applicable quality gates have passed or remaining failures and limitations are explicitly reported.

### NEVER claim "Tested successfully" unless the relevant test/build actually completed successfully.
If a test cannot be run, explicitly state: **NOT RUN — reason** (or **NOT APPLICABLE** with technical justification). Fabricating results or claiming an untested platform passed is strictly prohibited.

### Mandatory Test User & Fixture Hygiene (Zero Flooding):
- **Do NOT flood the Dev DB** (`vlmxciuogczumumrwyot`) with repeated or accumulating test users, clients, machines, assignments, or benchmark logs across runs or retries.
- **ALWAYS remove created test users & fixtures after test/verification completion**: Wrap ephemeral creation in `try { ... } finally { ... }`, clear FK blockers before calling `auth.admin.deleteUser(uid)` without swallowing `{ error }`, and verify zero test users/clients/machines/shifts remain when testing or AI verification ends (see `rules/testing/00-testing-policy.md`, `rules/testing/04-integration-api-database.md`, and `AI/RULES/TESTING-QA.md`).

---

## 15. BUILD VERIFICATION

Before completion:

- **Web**: Run official typecheck/lint/test/build commands.
- **Mobile**: Run official Expo/React Native typecheck/test/build validation.
- **Database**: Verify migration/schema/RLS/RPC changes where applicable.
- **Production Safety**: Ensure development changes are not accidentally connected to production data.

---

## 16. FAILURE RULE

If any verification fails: **DO NOT declare the task complete.**

Follow: **FAIL → READ ERROR → IDENTIFY ROOT CAUSE → FIX → RE-RUN TEST → RE-VERIFY**

Do not: ignore the error, hide the error, remove the test, disable the check, or change the expected behavior merely to make a test pass — unless the requirement itself has changed.

---

## 17. FINAL VERIFICATION GATE

A task is complete ONLY when:

- [ ] Existing code was analyzed
- [ ] Existing rules were analyzed
- [ ] Impact was analyzed
- [ ] Implementation plan was created
- [ ] Code was implemented
- [ ] Changed code was self-reviewed
- [ ] Affected module was debugged
- [ ] Relevant tests passed
- [ ] Typecheck passed
- [ ] Lint passed
- [ ] Web build passed (if affected)
- [ ] Mobile validation/build passed (if affected)
- [ ] Database verification passed (if affected)
- [ ] RBAC/security verified (if affected)
- [ ] No known regression remains
- [ ] No unnecessary code remains

Only then may the agent mark the task: **IMPLEMENTATION COMPLETE**

---

## 18. MEMORY UPDATE (MANDATORY POST-IMPLEMENTATION)

After implementation, automatically update:

- `AI/STATE.md`
- `AI/CHANGELOG_AI.md`
- `AI/CURRENT_TASK.md`
- `README.md` (when adding/modifying features, modules, roles, or database schemas)
- Relevant feature file in `AI/FEATURES/*.md` if functionality changed.

Record: Date, task completed, files changed, new/deleted components, API/DB changes, known issues.

### Context Optimization

- Never reread the whole repository in future conversations.
- Use the `AI/` memory files first; only read additional source files if required.
- If code differs from memory, update the memory file. Trust source code as ground truth.

---

## 19. FINAL RESPONSE FORMAT

Every completed task must cover Phase 7 of [`.agents/rules/agent_workflow_rules.md`](.agents/rules/agent_workflow_rules.md) (**what changed and why**, **what was verified and how**, and **what was not verified, known limitations, and follow-ups**) using the structured report format below:

| Section | Content |
|---------|---------|
| **Changed** | What was changed and why |
| **Files** | Files created/modified |
| **Rules** | Existing rules reused/affected |
| **Database** | Schema/RPC/RLS/migration changes |
| **Validation** | What was verified and how (tests/typecheck/lint/build results) |
| **Debugging** | Issues found and fixed |
| **Remaining** | What was not verified, known limitations, and follow-ups |
| **Status** | `PASS` — Fully verified, `PARTIAL` — Implementation complete / verification incomplete, or `BLOCKED` — Cannot safely continue |

Never report `PASS` when verification is incomplete.

---

## 20. ABSOLUTE PROHIBITIONS

AI agents MUST NOT:

1. Code before inspecting existing implementation.
2. Ignore existing business rules.
3. Duplicate existing functionality unnecessarily.
4. Rewrite modules without justification.
5. Bypass RBAC/RLS.
6. Put critical business logic only in frontend code.
7. Modify production data casually.
8. Skip migrations for schema changes.
9. Claim tests passed without running them.
10. Hide or suppress errors to achieve a successful build.
11. Remove existing validations without understanding their purpose.
12. Break Web/Mobile behavioral parity.
13. Introduce dependencies without justification.
14. Use mock/fake data to hide implementation problems.
15. Mark incomplete work as complete.
16. Assume a change is isolated without checking dependencies.
17. Delete existing code before confirming it is unused.
18. Change unrelated modules during a focused task.
19. Make architectural decisions based only on the current file.
20. Optimize prematurely without identifying an actual bottleneck.
21. Flood the Development DB with testing users, clients, machines, assignments, or logs, or leave ephemeral test users or fixtures behind after test or verification completion (always remove in `try { ... } finally { ... }` with error checks and verify clean Dev DB state).

---

## 21. EMERGENCY STOP CONDITIONS

Immediately **STOP** implementation and report the issue if:

- Existing business rules conflict with the requested behavior.
- Required authorization is unclear.
- Production data may be affected.
- A destructive migration appears necessary.
- Existing architecture cannot safely support the requirement.
- Multiple modules have conflicting implementations.
- The requested behavior would violate database integrity.
- Required information is missing.
- Tests reveal an unrelated critical regression.
- A security boundary would need to be weakened.

**Do not silently choose an interpretation.**

<!-- BEGIN:turborepo-agent-rules -->

# This is NOT the Turborepo you know

Turborepo configuration, task behavior, and CLI commands can vary between installed versions and may differ from your training data. Resolve the `turbo` package from this file's directory or relevant workspace; in monorepos, it may not be visible from the repository root. For example, run `node -p "require.resolve('turbo/package.json')"` from a workspace that depends on `turbo`.

Read `docs/README.md` inside that installed package first, then read the relevant pages from its `docs/` directory before changing Turborepo configuration or commands. Heed deprecation notices. These bundled docs match the installed package version and are available without network access.

This block is written and re-added by `turbo` before repository-scoped commands when an AI agent is detected. In the Turborepo source repository, its template is defined in `crates/turborepo-cli/src/cli/agent_guidance.rs`. Removing the managed block while updates are enabled means a later qualifying invocation will add it again. Set `"agentGuidance": false` in the root `turbo.json` or `turbo.jsonc` to opt out; this does not remove an existing block. Keep the block committed with your work to avoid an uncommitted change on the next agent invocation.
<!-- END:turborepo-agent-rules -->
