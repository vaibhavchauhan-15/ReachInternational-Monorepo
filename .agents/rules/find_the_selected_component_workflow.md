# Authoritative Rule: "Find the Selected" Component Discovery, Import & Reuse Workflow

> **MANDATORY WORKFLOW TRIGGER**: Whenever the user prompts **"Find the selected"** alongside a component/section/background name and/or target location, every AI coding agent MUST load and execute [`.agents/skills/find-the-selected/SKILL.md`](../skills/find-the-selected/SKILL.md) together with [`.agents/rules/external_ui_component_theming.md`](./external_ui_component_theming.md).

---

## 1. Core Mandate

1. **Check Local Code First**: Search `apps/web/components/ui/index.ts`, `apps/mobile/components/ui/index.ts`, and `packages/*` before importing anything external (`REUSE → EXTEND → IMPORT`).
2. **Search Tech-Stack-Matched Sources Only**:
   - **Web (`apps/web`)**: `shadcn` MCP (`@shadcn`, `@react-bits`, `@spectrumui`, `@lucide-animated`, `@supabase`), `21st` MCP, `heroui-react` MCP + skill (v3 only), `spectrum-ui` MCP, `motionsites` MCP, `gluestack-ui` CLI, and reference-only sites (`motionin.design`, `footer.design`, `recent.design`).
   - **Mobile (`apps/mobile`)**: `shadcn-mobile` MCP (`@rnr` React Native Reusables, `@shadcn`), `@react-native-reusables/cli`, `gluestack-ui` CLI, and `60fps` MCP strictly as motion choreography reference translated to `react-native-reanimated` + `expo-haptics`.
   - **Forbidden**: Never install `heroui-native` (Uniwind conflicts with NativeWind v4), HeroUI v2, or raw SwiftUI code into the monorepo.
3. **Import Cleanly for Reuse**: Place shared UI primitives in `apps/web/components/ui/` or `apps/mobile/components/ui/` and export via the canonical `index.ts` barrel; place page-specific marketing/domain sections in `apps/web/components/<domain>/` or `apps/mobile/components/<domain>/`. Never blindly overwrite existing canonical primitives (`Button.tsx`, `Card.tsx`, `Input.tsx`, `Badge.tsx`, `Text.tsx`).
4. **Normalize Every Token to `DESIGN.md` (Geist System)**: Replace all external hardcoded colors, radii, fonts, and shadows with ReachInternational tokens (`#171717` ink, `#fafafa`/`#0a0a0a` canvas, `#ffffff`/`#171717` elevated, `#ebebeb`/`#262626` hairline, `#0284c7`/`#0ea5e9` primary Reach Sky Blue, Geist Sans/Mono, `<Text variant="...">` with zero raw typography in `apps/mobile`, `>= 44px` touch targets).
5. **Enforce Web ↔ Mobile Parity**: When the target location is a shared operational/app workflow (not public marketing-only), synchronize the matching Web or Mobile counterpart in the same session.
6. **Verify Before Reporting**: Run `pnpm typecheck`, targeted lint, `node scripts/check-typography.mjs`, `node scripts/qa-secret-scan.mjs --strict`, and relevant feature tests, then update `AI/STATE.md`, `AI/CURRENT_TASK.md`, and `AI/CHANGELOG_AI.md`.
