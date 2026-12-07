# Feature: Theme Engine (Web + Native Mobile)

> Canonical Light/Dark/System theme switching across `apps/web` and `apps/mobile`,
> with a single GPU-composited circular reveal that starts at the theme toggle button.

## 1. Sources of truth

| Platform | File | Role |
| :--- | :--- | :--- |
| Web tokens | `apps/web/app/globals.css` | Light `:root` tokens (`#fafafa` canvas) + `.dark` re-declaration (`#0a0a0a` canvas, `#171717` cards, `#fafafa` ink), `body { background-color: var(--color-canvas) }`, view-transition pseudo-element layers |
| Web pre-paint boot | `apps/web/components/theme/ThemeScript.tsx` | Reads localStorage + cookie before hydration, toggles `.dark`, sets `color-scheme`, applies `--sidebar-width` |
| Web store | `apps/web/components/theme/ThemeProvider.tsx` | Module store (`STORAGE_KEY = reachinternational-theme`), frozen snapshots, `useSyncExternalStore`, View Transitions circular reveal, `flushSync` commit, guarded `activeViewTransition` lock cleanup |
| Web triggers | `apps/web/components/theme/ThemeToggle.tsx`, `components/ui/SegmentedToggle.tsx` (`dataThemeToggle`), `components/marketing/navigation/ThemeToggle.tsx`, `components/navigation/MobileMenuOverlay.tsx` | All pass the click event as `origin` and expose `data-theme-toggle="true"` so the transition lock excludes them; marketing toggle reads `useTheme()` directly without duplicate `useSyncExternalStore` |
| Mobile palettes | `apps/mobile/lib/theming/palettes.ts` | `LIGHT_THEME` / `DARK_THEME`, deep-frozen, `getFrozenTheme(isDark)` O(1) |
| Mobile provider | `apps/mobile/components/ui/ThemeProvider.tsx` | Zero-Context shim wrapping `<ThemeMotionProvider>` and re-exporting external store hooks directly from `lib/theming` |
| Mobile store | `apps/mobile/lib/theming/store.ts` | `ThemeMode = light | dark | system`, `useSyncExternalStore`, zero-allocation `useTheme` / `useThemeSelector`, `SceneThemeStoreContext`, `setThemeMode(mode, origin)`, same-polarity short-circuit (`system` ↔ resolved polarity), CSS `--color-canvas` + `html.theme-changing` + `instantMotion = true` on Expo Web |
| Mobile motion | `apps/mobile/lib/theming/motion.tsx` | `M3_THEME_DURATION_MS = 400`, Google Emphasized `Easing.bezier(0.05, 0.7, 0.1, 1.0)`, `ReduceMotion.System`, `progressSV` / `dissolveSV`, synchronous `useLayoutEffect` flush + `getLastCommitInstant()` short-circuit |
| Mobile reveal | `apps/mobile/lib/theming/reveal.ts` + `components/ui/ThemeRevealLayer.tsx` | Module reveal store (monotonic id, clamped origin, `THEME_REVEAL_BASE_DIAMETER = 64`, `THEME_REVEAL_DURATION_MS = 340`) and the single full-screen GPU ripple (`useLayoutEffect`, `maxScaleSV`, `scheduleOnRN`) |
| Mobile reduced motion | `apps/mobile/lib/preferences/useReducedMotion.ts` | One unconditional Reanimated hook + `isReducedMotionActive()` module snapshot |

## 2. Behavior contract (identical on both platforms)

1. The user activating any theme trigger starts a circular reveal **from that trigger's origin**
   (web: click `clientX/clientY` with a `getBoundingClientRect` fallback for keyboard;
   native: `nativeEvent.pageX/pageY` with a window-center fallback).
2. The ripple is a single opaque circle the color of the **target** canvas, expanding over the
   whole viewport in 340-380 ms with Google Emphasized easing.
3. Theme tokens commit **only once the circle fully covers the viewport**, so the color swap is
   invisible; the ripple unmounts one frame later so no stale-canvas frame is exposed.
4. Reverting to the current mode or switching between `system` and an already-active polarity
   cancels/skips any opaque ripple and commits immediately.
5. `prefers-reduced-motion` / `ReduceMotion.System` skips the ripple and commits instantly.
6. Persistence is deferred off the interaction path (web: sync localStorage write, then
   `setTimeout(..., 0)`; native: `setTimeout(persist, 420)`).
7. Exactly one animation runs per switch — the reveal never stacks with the 400 ms
   `interpolateColor` chrome glide.

## 3. Performance invariants

- **Web**: animates `clip-path` on `::view-transition-new(root)` only. `html.theme-changing` is a
  single one-frame universal transition lock removed on `vt.ready` (never `animation: none`, which
  would abort View Transitions and marquee keyframes). No React re-render is required to apply the
  theme (external store + `useSyncExternalStore`); no inline body background write.
- **Native**: animates only `transform: scale` on one 64 px solid view — GPU-composited, no layout
  pass, no bitmap, no per-frame React state. Colours are committed in one batch at full coverage.
- Known costs (technique-inherent, not regressions): the browser's full-page View Transition snapshot
  grows with DOM size; the one-frame universal lock is a full-document style recalc.

## 4. Testing

- `node apps/mobile/test/test-theme-switching.mjs` — reveal store/layer contract, single commit,
  no stacked animation, all 6 triggers threaded.
- `node apps/web/scripts/test-theme-switching.mjs` — external store, View Transitions, CSS layering.
- `node apps/mobile/test/test-navigation-transitions.mjs`, `test-menu-overlay.mjs`,
  `test-scroll-chrome-and-header.mjs`, `test-ui-states.mjs`, `node scripts/check-typography.mjs`,
  `node scripts/test-touch-haptics.mjs`.
- Manual: toggle on home, dashboard, settings, admin/manager/HR role views, footer marketing toggle,
  mobile menu overlay and preferences — light and dark, at mobile/tablet/desktop widths.

## 5. Known limitations

- Native modal `<Modal>` presentation screens are separate native windows and cannot be covered by
  the in-tree ripple; the theme still commits correctly underneath.
- Physical iOS/Android reduced-motion and FPS verification is a manual step.
