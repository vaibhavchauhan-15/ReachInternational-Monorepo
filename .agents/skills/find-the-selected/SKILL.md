---
name: find-the-selected
description: >-
  Triggered whenever the user says "Find the selected" (or asks to find, import, and reuse a UI component, background, section, or motion pattern) with a component name and/or target file/route location. Searches all connected MCP servers, registries, and CLIs matching ReachInternational's Web and Native Mobile tech stacks, checks existing local reusable components first, imports the best reusable match, normalizes it to Vercel Geist theme tokens (DESIGN.md) and Web/Mobile parity, wires it into the target location, and reuses it cleanly.
---

# Find the Selected — Reusable Component Discovery, Import & Reuse Protocol

> **TRIGGER**: Whenever the user says **"Find the selected"** (or similar phrasing like *"find the selected component/section/background"*) along with a **component name/description** and/or **target location** (file path, route, screen, or platform), execute this workflow end-to-end without skipping steps.

---

## Step 1 — Parse Input & Audit Existing Local Reusable Code First

1. **Extract from the user prompt**:
   - **Query / Component Name**: What UI element, section, background, icon, chart, or interaction is requested (e.g., `"animated hero text"`, `"bottom sheet"`, `"pull to refresh"`, `"pricing card"`, `"shader background"`).
   - **Target Location & Platform Scope**:
     - Path in `apps/web/...` -> Web target. If it is a shared `(app)` feature (not public `(marketing)`-only), check the `apps/mobile/...` counterpart too per `web-mobile-parity`.
     - Path in `apps/mobile/...` -> Native Mobile target. If it is a shared app feature, synchronize `apps/web/...` too.
     - No path specified -> Evaluate whether the requested component applies to `apps/web`, `apps/mobile`, or both.
2. **Check Existing Local Components FIRST (`REUSE → EXTEND → IMPORT`)**:
   - Inspect [apps/web/components/ui/index.ts](file:///c:/Users/Reach%20International/Projects/ReachInternational-Monorepo/apps/web/components/ui/index.ts) and [apps/mobile/components/ui/index.ts](file:///c:/Users/Reach%20International/Projects/ReachInternational-Monorepo/apps/mobile/components/ui/index.ts), plus feature folders (`components/marketing/*`, `components/operations/*`, `components/dashboard/*`).
   - If an existing local reusable component already satisfies the request (or needs only a clean prop/variant extension), **reuse or extend it directly** instead of importing a duplicate.

---

## Step 2 — Search All Tech-Stack-Matched MCPs, Registries & CLIs

Query all applicable connected sources for the target platform(s) and compare candidates:

### A. Web (`apps/web`: Next.js 16, React 19, Tailwind CSS v4, Base UI / Radix, Motion / GSAP)
1. **`shadcn` MCP** (`search_items_in_registries`, `list_items_in_registries`, `view_items_in_registries`):
   - `@shadcn` (Base UI / Radix + Tailwind primitives)
   - `@react-bits` (`https://reactbits.dev/r/{name}.json` — animated text, backgrounds, shaders, cards, cursors)
   - `@spectrumui` (`https://ui.spectrumhq.in/r/{name}.json` — UI blocks & Framer Motion components)
   - `@lucide-animated` (`https://lucide-animated.com/r/{name}.json` — animated Lucide icons)
   - `@supabase` (`https://supabase.com/ui/r/{name}.json` — Supabase auth/dropzone/realtime blocks)
2. **`21st` MCP** (`find` with `type: "component" | "site" | "logo" | "theme"`) — React/shadcn/Tailwind components, real landing sections, SVG logos.
3. **`heroui-react` MCP** (`list_components`, `get_component_docs`, `get_component_source_code`) — HeroUI v3 (React 19 + Tailwind v4 + React Aria). Follow `.agents/skills/heroui-react/SKILL.md` (v3 compound API, NO `<HeroUIProvider>`, NO HeroUI v2).
4. **`spectrum-ui` MCP** (`search_components`, `get_component`, `list_components`).
5. **`motionsites` MCP** — Animated React + Tailwind + `motion/react` landing/hero sections (when authenticated).
6. **CLI Fallback (`gluestack-ui`)**: `pnpm dlx gluestack-ui@latest` for cross-platform universal components.
7. **Reference-Only Websites** (only when no MCP/registry match fits; re-implement natively using Geist tokens): `https://motionin.design/`, `https://www.footer.design`, `https://recent.design/`.

### B. Native Mobile (`apps/mobile`: Expo SDK 58, React Native 0.88, NativeWind v4, `@rn-primitives/*`, Reanimated 4)
1. **`shadcn-mobile` MCP** (`search_items_in_registries`, `list_items_in_registries`, `view_items_in_registries`):
   - `@rnr` (`https://reactnativereusables.com/r/nativewind/{name}.json` — React Native Reusables NativeWind primitives)
   - `@shadcn` (compatible schema items)
2. **CLIs**:
   - `pnpm -C apps/mobile --silent dlx @react-native-reusables/cli@latest add <component>` (or `pnpm -C apps/mobile --silent dlx shadcn@latest add @rnr/<component>`)
   - `pnpm dlx gluestack-ui@latest add <component>` (NativeWind-compatible universal RN primitives)
3. **`60fps` MCP** (`60fps_search_shots`, when authenticated):
   - **Motion choreography reference ONLY**: Inspect springs, durations, easing, and haptic moments, then implement natively with `react-native-reanimated`, `react-native-gesture-handler`, and `expo-haptics`. Never paste SwiftUI code.

### Strict Exclusions (Never Import)
- **Never** install or import `heroui-native` or Uniwind (`apps/mobile` uses NativeWind v4 + React Native Reusables).
- **Never** import SwiftUI code (`60fps` skills / `.swift` files) or HeroUI v2 (`<HeroUIProvider>`).
- **Never** copy arbitrary raw hex palettes from external libraries without normalizing them in Step 4.

---

## Step 3 — Select the Best Reusable Candidate

Evaluate candidates and choose the single best match using these criteria:
1. **Tech-Stack Fit**: Matches React 19 + Tailwind v4 (`apps/web`) or NativeWind v4 + Reanimated 4 (`apps/mobile`) with minimal new dependencies.
2. **Reusability**: Clean props/variants API (`cva`, `className`, `forwardRef` / React 19 ref prop, typed TypeScript interfaces) suitable for monorepo-wide reuse.
3. **Performance & RSC Safety**:
   - Web: `'use client'` strictly on leaf interactive nodes; respects `prefers-reduced-motion`; zero heavy runtime overhead on SSR pages.
   - Mobile: UI-thread `react-native-reanimated` animations (`ReduceMotion.System`), zero raw typography in `StyleSheet.create`, `>= 44px` touch targets.
4. **Accessibility**: Keyboard navigation, ARIA labels, contrast compliance (WCAG 2.2 AA).

---

## Step 4 — Import Into Canonical Reusable Path & Normalize Theme Colors

1. **Canonical Target Location**:
   - **Web shared UI primitive**: `apps/web/components/ui/<ComponentName>.tsx` and export from `apps/web/components/ui/index.ts`.
   - **Web marketing/feature section**: `apps/web/components/marketing/<section>/<ComponentName>.tsx` or `apps/web/components/<feature>/<ComponentName>.tsx`.
   - **Mobile shared UI primitive**: `apps/mobile/components/ui/<ComponentName>.tsx` and export from `apps/mobile/components/ui/index.ts`.
   - **Safe Import Guard**: Always inspect the component source (`view_items_in_registries` / `get_component` / `get_component_source_code` / `show`) BEFORE writing files, and **never blindly overwrite** existing canonical primitives (`Button.tsx`, `Card.tsx`, `Input.tsx`, `Badge.tsx`, `Text.tsx`, `Dialog.tsx`, `Modal.tsx`).
2. **Mandatory `DESIGN.md` Geist Token Normalization** (see `.agents/rules/external_ui_component_theming.md`):
   - **Web (`apps/web`)**: Replace external colors (`bg-white`, `bg-black`, `bg-slate-*`, `bg-zinc-*`, `text-gray-*`, `indigo-*`, `violet-*`, hardcoded `#...`) with Geist tokens:
     - Canvas: `bg-[var(--color-canvas)]` (`#fafafa` / `#0a0a0a`)
     - Elevated surface / card: `bg-[var(--color-canvas-elevated)]` (`#ffffff` / `#171717`)
     - Ink / headings: `text-[var(--color-ink)]` (`#171717` / `#fafafa`)
     - Body / muted text: `text-[var(--color-body)]` / `text-[var(--color-mute)]`
     - Borders: `border-[var(--color-hairline)]` (`1px` crisp `#ebebeb` / `#262626`)
     - Primary CTA / accent: `bg-[var(--color-primary)]` (`#0284c7` / `#0ea5e9`), `text-[var(--color-on-primary)]`, `text-[var(--color-link)]` (`#0070f3` / `#3b82f6`)
     - Fonts: `--font-sans` (Geist Sans) & `--font-mono` (Geist Mono)
     - Radius: `6px` (`rounded-sm`) for app chrome, `100px` (`rounded-full`) for marketing CTAs.
   - **Mobile (`apps/mobile`)**:
     - Use `useThemeColors()` / `useThemeColor()` from `@/lib/theming` and `@reachinternational/design-tokens`.
     - Use `<Text variant="...">` or `useTypeStyle()` — **zero raw typography properties** in `StyleSheet.create`.
     - Enforce `minHeight: 44` touch targets and `Haptics.selectionAsync()` on interactive presses.

---

## Step 5 — Wire & Reuse at Target Location (+ Sync Cross-Platform Parity)

1. Import the component via canonical project paths (`@/components/ui`, `@/components/...`) at the user's specified file/route/section.
2. Refactor any duplicate inline UI in that location (and immediate sibling variants if relevant) to reuse the new component.
3. If the target is a shared Web + Mobile app feature (not marketing-only), implement and verify the matching Mobile (`apps/mobile`) or Web (`apps/web`) counterpart in the same session per `.agents/skills/web-mobile-parity/SKILL.md`.

---

## Step 6 — Verify & Report

Before finishing, run and report exact observed results for:
1. `pnpm typecheck` (`0` errors across all workspace packages)
2. Targeted ESLint on created/edited files (or `pnpm --filter @reachinternational/web lint` / `mobile lint`)
3. `node scripts/check-typography.mjs` (`0` raw typography violations on Mobile)
4. `node scripts/test-touch-haptics.mjs` (when Mobile touch interactions were modified)
5. `node scripts/qa-secret-scan.mjs --strict`
6. Relevant unit/E2E checks and update `AI/STATE.md`, `AI/CURRENT_TASK.md`, and `AI/CHANGELOG_AI.md`.
