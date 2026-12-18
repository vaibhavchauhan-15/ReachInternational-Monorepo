# Web Application Agent Rules — `apps/web`

> **Inherits from**: Root `AGENTS.md` (global engineering rules)
>
> These rules EXTEND the global rules. When a module rule conflicts with a global rule, the **STRICTER** rule wins.

---

## Technology Stack

- **Framework**: Next.js 16.2 (App Router) — `node_modules/next/dist/docs/` is the source of truth for APIs
- **Rendering**: React Server Components (RSC) by default; `'use client'` only at leaf nodes
- **Language**: TypeScript 5 (Strict Mode)
- **UI**: React 19.2, Tailwind CSS v4, Base UI, Lucide Icons, Recharts
- **Animations**: Framer Motion 12, TW Animate CSS
- **State**: Zustand (client state), React Query is NOT used on web (server components handle data)
- **Validation**: Zod v4 via `@reachinternational/validation`
- **Auth**: Supabase SSR Auth (`lib/supabase/server.ts`)

---

## Directory Structure

```text
apps/web/
├── app/                    # Next.js App Router
│   ├── (app)/              # Protected routes (authenticated)
│   ├── actions/            # Server Actions (mutations)
│   ├── api/                # API routes
│   ├── login/              # Public auth pages
│   ├── signup/
│   ├── onboarding/
│   ├── layout.tsx          # Root layout
│   └── page.tsx            # Landing / redirect
├── components/             # UI components
│   ├── ui/                 # Design system primitives
│   ├── forms/              # Form components
│   ├── branding/           # Brand elements
│   └── [module]/           # Module-specific components
├── lib/                    # Core utilities
│   ├── supabase/           # Supabase clients (server/client/middleware)
│   ├── dal.ts              # Data Access Layer
│   ├── queries/            # Server-side query functions
│   ├── audit.ts            # Audit logging
│   └── utils.ts            # Shared utilities
├── public/                 # Static assets
├── next.config.ts
├── tsconfig.json
└── package.json
```

---

## Web-Specific Rules

### 0. Primary Authorities & 100% Parity Mandate
- **PRIMARY AUTHORITIES**: Root `DESIGN.md` and `ARCHITECTURE.md` are the single sources of truth for design tokens, components, and architecture.
- **AUTHORITATIVE PARITY RULES**: `AI/RULES/WEB-MOBILE-PARITY.md`, `.agents/rules/web_mobile_ui_consistency.md`, and the agent skill `.agents/skills/web-mobile-parity/SKILL.md`.
- **100% WEB & MOBILE PARITY ACROSS ALL 8 DIMENSIONS**:
  1. **UI/UX**: Identical components, empty states (`EmptyState`), confirmation dialogs (`ConfirmationDialog`), segmented toggles, badges, status pills.
  2. **Behavior**: Identical loading skeleton loaders, toast feedback, error retry, real-time form validation.
  3. **Responsiveness**: 3-tier viewport protocol (Mobile ≤640px touch cards, Tablet 641–1023px 2-col grids, Desktop ≥1024px tables).
  4. **Design**: Vercel Geist design system (1px hairline borders `#ebebeb` / `#262626`, bimodal radius 6px app / 64px pill).
  5. **Layout**: Identical visual hierarchy, card metadata order, action placement.
  6. **Color**: 100% exact hex tokens (Reach Sky Blue `#0284c7` / `#0ea5e9`, Success `#10b981`, Warning `#f5a623`, Error `#ee0000`).
  7. **Theme**: 100% synchronized Light (`#fafafa` canvas / `#ffffff` cards) and Dark (`#0a0a0a` canvas / `#171717` cards) modes.
  8. **Typography**: Geist Sans & Geist Mono across all views.
- **MANDATORY MOBILE MIRRORING**: Whenever ANY feature, page, modal, form field, status badge, style, or workflow is added or modified in `apps/web`, the AI agent MUST MANDATORILY apply and synchronize the exact same change in `apps/mobile` with full mobile compatibility in the same session. Web and Mobile MUST NEVER drift out of sync.

### 1. Server Components First

- **Default to RSC**. Only add `'use client'` when the component genuinely needs browser APIs, event handlers, or hooks.
- `'use client'` components must be **leaf nodes** — never wrap a server component tree.
- Data fetching happens in server components or server actions, never in client components via `fetch`.

### 2. Data Access Layer (DAL)

- All server-side data reads go through `lib/dal.ts` or `lib/queries/*`.
- The DAL creates authenticated Supabase clients per-request.
- **Never** import `createClient` directly in components — use DAL functions.
- **Never** use `SELECT *` — always specify exact columns.

### 3. Server Actions for Mutations

- All database writes go through `app/actions/*`.
- Every server action MUST:
  1. Authenticate the user (`getUser()` or equivalent)
  2. Authorize the action (check role via `@reachinternational/permissions`)
  3. Validate input (Zod schema from `@reachinternational/validation`)
  4. Execute the database operation
  5. Revalidate affected cache tags
  6. Return typed success/error response
- **Never** put mutation logic in API routes when a server action suffices.

### 4. Routing & Layout

- Protected routes live under `app/(app)/` with middleware auth checks.
- Public routes (login, signup, landing) live at `app/` root.
- Use `AI/ROUTING_MAP.md` to identify existing routes before creating new ones.
- Route groups use parenthesized names: `(app)`, `(auth)`, etc.

### 5. Component Architecture

- **Check `components/ui/*` first** before creating any UI primitive.
- Module-specific components go in `components/[module]/`.
- Follow the Geist Design System tokens from `DESIGN.md` and `AI/RULES/DESIGN-SYSTEM.md`.
- Every component must support 3-tier responsive viewports:
  - Mobile (≤640px): Touch-optimized cards, `block sm:hidden`
  - Tablet (641–1023px): 2-column grids, adaptive modals
  - Desktop (≥1024px): Full tables, multi-column layouts, hover tooltips

### 6. Error Handling & States

- Use `error.tsx` boundary files at route level.
- Every data-driven page must handle: loading (skeleton), empty, error, and data states.
- Toast notifications for action feedback (success/error).
- Confirmation dialogs before destructive actions.

### 7. Performance

- Use `next/image` with explicit dimensions for all images.
- Dynamic imports (`next/dynamic`) for heavy client components.
- Parallel data fetching with `Promise.all()` in server components.
- Tag-based cache revalidation (`revalidateTag`) over path-based.
- No N+1 query patterns — batch or join at the database level.

### 8. Build & Verification Commands

```bash
# TypeScript check
pnpm --filter @reachinternational/web exec tsc --noEmit

# Lint
pnpm --filter @reachinternational/web lint

# Build
pnpm --filter @reachinternational/web build

# Full monorepo typecheck
pnpm typecheck
```

### 9. Web-Specific Prohibitions

- **NEVER** use `useEffect` for data fetching — use server components or server actions.
- **NEVER** expose `SUPABASE_SERVICE_ROLE_KEY` in client components.
- **NEVER** use `router.push()` for server-side redirects — use `redirect()` from `next/navigation`.
- **NEVER** create a new page without adding it to `AI/ROUTING_MAP.md`.
- **NEVER** skip middleware auth checks for protected routes.
- **NEVER** import from `apps/mobile` into `apps/web`.

### 10. Web Security Enforcement & Mandatory Pre-Change Protocol

> **CRITICAL REQUIREMENT**: Every web engineering task MUST consult and enforce the scoped web security policy and monorepo baseline.

Before modifying any web code, every AI agent MUST:
1. **Read Scoped Security Policy**:
   - Web rules: [`security/SECURITY-RULES.md`](security/SECURITY-RULES.md)
   - Web attack surface: [`security/ATTACK-SURFACE.md`](security/ATTACK-SURFACE.md)
   - Web threat model: [`security/THREAT-MODEL.md`](security/THREAT-MODEL.md)
   - Root baseline rules: [`security/SECURITY-RULES.md`](security/SECURITY-RULES.md)
2. **Execute Compliance Checklist**: Check all implementation steps against [`security/SECURITY-CHECKLIST.md`](security/SECURITY-CHECKLIST.md).
3. **Mandatory Invariants**:
   - Server Components by default; client components strictly leaf nodes.
   - All mutations in Server Actions (`app/actions/*`) with `requireRole()` / `requirePermission()`.
   - All server-side data reads via `lib/dal.ts` or `lib/queries/*` with explicit column projections (no `SELECT *`).
   - All payloads validated with `@reachinternational/validation` Zod schemas.
   - Structured audit logging via `logAudit()` in `lib/audit.ts` for elevated mutations.
   - Secrets isolated via `import "server-only"` in `lib/env/server.ts`.

### 11. Strict Monorepo Cross-Platform Parity Contract & 5-Stage UI/UX QA

> **ABSOLUTE RULE**: Any change that affects shared product functionality, business logic, UI/UX, user workflows, API integration, data handling, validation, permissions, or application behavior in Web MUST be evaluated and implemented consistently in Native Mobile (`apps/mobile`).
>
> Follow the 10-point directive in `AI/RULES/WEB-MOBILE-PARITY.md` and `.agents/rules/web_mobile_parity.md`. Web and Native Mobile must remain 100% functionally equivalent, visually consistent, and behaviorally aligned.
>
> **Mandatory 5-Stage Post-Change UI/UX QA**: After any Web UI/UX, layout, form, or route edit, execute `.agents/rules/post_change_5_stage_ui_qa.md` (`pnpm qa:ui` fast loop across Desktop/Tablet/Mobile × Light/Dark, interactive Playwright, visual screenshot inspection, `@axe-core/playwright`, keyboard/focus-trap, and UX audit; or `pnpm qa:ui:full` / `pnpm qa:l2` / `pnpm qa:l3` for feature completion/release).



<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
