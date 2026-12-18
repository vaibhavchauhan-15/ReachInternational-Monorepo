# External UI, Component, Background & Motion Libraries — Tech-Stack Filter & Geist Theme Parity Rule

> **MANDATORY RULE**: Whenever importing, generating, or adapting components, backgrounds, layouts, or animations from any connected MCP server, registry, CLI, or reference website, AI agents MUST filter for ReachInternational's exact tech stack and normalize every visual token to `DESIGN.md` (Vercel Geist System) + `AI/RULES/WEB-MOBILE-PARITY.md`.

---

## 1. Approved Tech-Stack Matrix

### Web (`apps/web` — Next.js 16 + React 19 + Tailwind CSS v4 + Base UI / Radix + Motion / GSAP)
| Source | Connection Type | Scope & Role | Stack Match |
| :--- | :--- | :--- | :--- |
| **shadcn MCP (`shadcn`)** | MCP (`~/.gemini/config/mcp_config.json`) + CLI (`pnpm -C apps/web dlx shadcn@latest`) | Base UI / Radix + Tailwind v4 components & custom registries (`@shadcn`, `@supabase`, `@lucide-animated`, `@spectrumui`, `@react-bits`) | 100% Match |
| **React Bits (`@react-bits`)** | Registry in `apps/web/components.json` (`https://reactbits.dev/r/{name}.json`) | Animated React + Tailwind + Motion/GSAP text, backgrounds, cards, & interactive effects | 100% Match (Web) |
| **Spectrum UI (`spectrum-ui` / `@spectrumui`)** | MCP + Registry in `apps/web/components.json` | React + Tailwind + Framer Motion UI blocks | 100% Match (Web) |
| **21st.dev (`21st`)** | Remote MCP (`https://21st.dev/api/mcp`) | React/shadcn components, sections, SVG logos, themes | 100% Match (Web) |
| **HeroUI v3 (`heroui-react`)** | MCP (`@heroui/react-mcp`) + Skill (`.agents/skills/heroui-react`) | Tailwind v4 + React Aria v3 components (no `<HeroUIProvider>`, compound API) | 100% Match (Web) |
| **MotionSites (`motionsites`)** | Remote MCP (`https://studio.motionsites.ai/api/mcp`, OAuth) | React + Tailwind + `motion/react` animated landing/hero sections | 100% Match (Web) |
| **Gluestack UI (`gluestack-ui`)** | CLI (`pnpm dlx gluestack-ui@latest`) | Cross-platform React + NativeWind v4 UI primitives when building shared Web/Mobile blocks | Match (Universal) |

### Native Mobile (`apps/mobile` — Expo SDK 58 + React Native 0.88 + NativeWind v4 + `@rn-primitives/*` + Reanimated 4)
| Source | Connection Type | Scope & Role | Stack Match |
| :--- | :--- | :--- | :--- |
| **React Native Reusables (`@rnr`)** | Registry in `apps/mobile/components.json` (`https://reactnativereusables.com/r/nativewind/{name}.json`) + MCP (`shadcn-mobile`) + CLI (`pnpm dlx @react-native-reusables/cli@latest`) | NativeWind v4 + `@rn-primitives/*` UI primitives (already used in `apps/mobile/components/ui/`) | 100% Match (Native) |
| **Gluestack UI (`gluestack-ui`)** | CLI (`pnpm dlx gluestack-ui@latest`) | NativeWind v4 universal RN components (hosted MCP requires personal API key; use CLI directly) | Match (NativeWind) |
| **60fps (`60fps`)** | Remote MCP (`https://mcp.60fps.design/mcp`, OAuth) | Mobile interaction choreography & timing reference (MCP outputs SwiftUI — translate physics/springs to `react-native-reanimated` & `expo-haptics`) | Motion Reference Only |

### Excluded / Incompatible Stack Items (Do NOT Install)
- **`heroui-native`**: Requires Uniwind (`@import "uniwind"`), which conflicts with `apps/mobile`'s NativeWind v4 + Tailwind v3 pipeline. Use **React Native Reusables (`@rnr`)** or **Gluestack (`gluestack-ui`)** instead.
- **60fps SwiftUI Skills (`Motion.swift`)**: Native app is React Native / Expo, not SwiftUI. Use `60fps` MCP solely for interaction feel/timing reference.

### Reference-Only Websites (No MCP / No CLI)
- `https://motionin.design/` — Interactive Web Sections (React + Tailwind + GSAP / Motion / rAF inspiration)
- `https://www.footer.design` — Curated website footer inspiration (`SiteFooter`)
- `https://recent.design/` — Curated visual & motion design inspiration

---

## 2. Mandatory Theme Color & Design Parity Normalization

Whenever importing ANY component, background, or section from the sources above:
1. **Replace All Arbitrary Colors with Geist Tokens**:
   - **Web (`apps/web`)**: Never keep third-party hardcoded hex values (`#000`, `#fff`, `indigo-*`, `violet-*`, `slate-*`, etc.) for surfaces, text, or primary CTAs. Map everything to `DESIGN.md` CSS variables / `@theme inline` tokens (`bg-[var(--color-canvas)]`, `bg-[var(--color-canvas-elevated)]`, `text-[var(--color-ink)]`, `text-[var(--color-body)]`, `text-[var(--color-mute)]`, `border-[var(--color-hairline)]`, `bg-[var(--color-primary)]` `#0284c7` / `#0ea5e9`, `text-[var(--color-link)]` `#0070f3` / `#3b82f6`).
   - **Mobile (`apps/mobile`)**: Use `useThemeColors()` / `useThemeColor()` from `lib/theming/` and `@reachinternational/design-tokens` (plus `apps/mobile/global.css` `--primary: 201 98% 39%` / `199 89% 48%`).
2. **Typography & Mobile Invariants**:
   - Web: Use `--font-sans` (Geist Sans) and `--font-mono` (Geist Mono).
   - Mobile: Strictly use `<Text variant="...">` or `useTypeStyle()` — **zero raw typography properties** (`fontSize`, `fontWeight`, `fontFamily`, `lineHeight`, `letterSpacing`) in `StyleSheet.create`.
3. **Touch, Motion & Accessibility**:
   - Minimum `44px` touch targets (`min-h-[44px]` on Web mobile breakpoints; `minHeight: 44` + `Haptics` on Native).
   - Respect `prefers-reduced-motion` / `ReduceMotion.System`.
   - Maintain 1px crisp hairline borders (`#ebebeb` light / `#262626` dark) and bimodal radii (`6px` app chrome, `100px` marketing pills).
4. **Web + Mobile Parity**:
   - Shared product/app features added to `apps/web` MUST be synchronized to `apps/mobile` with native-compatible equivalents (`@rnr`, `react-native-reanimated`, `expo-linear-gradient`, bottom sheets, touch cards) in the same session.
