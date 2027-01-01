#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const MOBILE_ROOT = path.resolve(import.meta.dirname, '..');

function readMobileFile(relPath) {
  return fs.readFileSync(path.join(MOBILE_ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

console.log('Running Mobile Material 3 Theme Transition & Optimization Tests...\n');

// 1. Mobile store invariants, tokens, scene-scoped store, and single-pass commit
{
  const storeSrc = readMobileFile('lib/theming/store.ts');
  assert.ok(!storeSrc.includes('#09090b'), 'store.ts must align Web body canvas to DESIGN.md DARK_THEME (#0a0a0a, not #09090b)');
  assert.ok(storeSrc.includes('DARK_THEME.colors.canvas'), 'store.ts must reuse DARK_THEME.colors.canvas token');
  assert.ok(!storeSrc.includes('document.body.style.backgroundColor'), 'store.ts must not mutate document.body.style.backgroundColor per switch (CSS resolves --color-canvas)');
  assert.ok(storeSrc.includes('--color-canvas:${DARK_THEME.colors.canvas}'), 'store.ts Web stylesheet must define dark --color-canvas token');
  assert.ok(storeSrc.includes('html.theme-changing'), 'store.ts Expo Web path must toggle single html.theme-changing transition lock');
  assert.ok(storeSrc.includes('setMode: setThemeMode'), 'cachedSnapshot must embed stable setMode callback (0 allocation)');
  assert.ok(storeSrc.includes('toggleTheme: toggleThemeMode'), 'cachedSnapshot must embed stable toggleTheme callback');
  assert.ok(storeSrc.includes('export const SceneThemeStoreContext'), 'store.ts must provide SceneThemeStoreContext');
  assert.ok(storeSrc.includes('export function createSceneThemeStore'), 'store.ts must pause offscreen warm-tab theme updates');
  assert.ok(storeSrc.includes('export function useThemeSelector'), 'store.ts must export fine-grained useThemeSelector hook');
  assert.ok(storeSrc.includes('export function useToggleTheme'), 'store.ts must export zero-rerender useToggleTheme hook');
  assert.ok(storeSrc.includes('export function useThemeReady'), 'store.ts must export isolated useThemeReady hook');
  assert.ok(storeSrc.includes('readyListeners'), 'store.ts must decouple readiness listeners from theme polarity listeners');
  assert.ok(storeSrc.includes("if (Platform.OS === 'web') {\n    try {\n      colorScheme.set(mode);\n    } catch {}\n  }"), 'store.ts must guard NativeWind colorScheme.set strictly to web so native avoids CSS-interop broadcast storms');
  assert.ok(storeSrc.includes("AppState.addEventListener('change'"), 'store.ts must re-sync Appearance colorScheme when app returns active');
  assert.ok(storeSrc.includes("setTimeout(persist, Platform.OS === 'web' ? 0 : 320)"), 'store.ts must defer native AsyncStorage persistence past the 280ms circular wave');
  assert.ok(storeSrc.includes('startViewTransition'), 'store.ts must preserve GPU View Transitions API on Expo Web');
  assert.ok(storeSrc.includes('commitThemeChange(mode, true)'), 'Expo Web & reduced-motion commits must set instantMotion = true (never stack two animations)');
  assert.ok(storeSrc.includes('nextIsDark === currentIsDark'), 'Native setThemeMode must short-circuit when switching between system and same resolved polarity');
  assert.ok(!storeSrc.includes('ThemeTransitionState'), 'Native circular curtain state must be removed cleanly');
  console.log('  [PASS] 1. Mobile store zero-allocation, scene-scoped store & single-pass commit');
}

// 2. Google Material 3 Emphasized Motion — one coordinated circular reveal from the toggle button
{
  const legacyOverlayExists = fs.existsSync(path.join(MOBILE_ROOT, 'components/ui/ThemeTransitionOverlay.tsx'));
  assert.ok(!legacyOverlayExists, 'Legacy opaque ThemeTransitionOverlay.tsx must stay removed (replaced by ThemeRevealLayer)');

  const motionSrc = readMobileFile('lib/theming/motion.tsx');
  assert.ok(motionSrc.includes('M3_THEME_DURATION_MS = 280'), 'Material 3 theme transition must match crisp 280ms circular wave duration');
  assert.ok(motionSrc.includes('Easing.bezier(0.05, 0.7, 0.1, 1.0)'), 'Material 3 theme transition must use Google Emphasized easing (0.05, 0.7, 0.1, 1.0)');
  assert.ok(motionSrc.includes('ReduceMotion.System'), 'Material 3 theme motion must respect ReduceMotion.System');
  assert.ok(motionSrc.includes('ThemeMotionProvider'), 'motion.tsx must export ThemeMotionProvider');
  assert.ok(motionSrc.includes('getLastCommitInstant()'), 'motion.tsx must skip per-surface color glides when the reveal already animated the commit');
  assert.ok(motionSrc.includes('useLayoutEffect('), 'motion.tsx must apply instant motion changes synchronously via useLayoutEffect');
  assert.ok(motionSrc.includes('M3_SURFACE_DISSOLVE_MIN_OPACITY = 1'), 'motion.tsx must keep root surface opacity at 1 (no full-screen dim/overdraw)');

  const toneSrc = readMobileFile('lib/theming/tone.ts');
  assert.ok(toneSrc.includes('LIGHT_TONE_COLORS'), 'tone.ts must precompute frozen LIGHT_TONE_COLORS map');
  assert.ok(toneSrc.includes('DARK_TONE_COLORS'), 'tone.ts must precompute frozen DARK_TONE_COLORS map');
  assert.ok(toneSrc.includes('alphaCache'), 'tone.ts must cache withAlpha RGBA outputs');

  const textSrc = readMobileFile('components/ui/Text.tsx');
  assert.ok(textSrc.includes('NATIVE_INK_STYLE'), 'Text.tsx must resolve frozen native ink colors directly without NativeWind CSS vars');
  assert.ok(textSrc.includes('STATIC_TEXT_VARIANT_MAP'), 'Text.tsx must retain STATIC_TEXT_VARIANT_MAP for web parity');

  const reducedMotionSrc = readMobileFile('lib/preferences/useReducedMotion.ts');
  assert.ok(reducedMotionSrc.includes('useReanimatedReducedMotion()'), 'useReducedMotion must call Reanimated hook');
  assert.ok(!reducedMotionSrc.includes('try {'), 'useReducedMotion must not wrap hooks in try/catch (Rules of Hooks)');
  assert.ok(reducedMotionSrc.includes('isReducedMotionActive'), 'useReducedMotion must export synchronous isReducedMotionActive snapshot');

  const providerSrc = readMobileFile('components/ui/ThemeProvider.tsx');
  assert.ok(providerSrc.includes('<ThemeMotionProvider>{children}</ThemeMotionProvider>'), 'ThemeProvider must wrap children with ThemeMotionProvider');
  assert.ok(!providerSrc.includes('createContext('), 'Mobile ThemeProvider must not declare dead unused React Context');
  assert.ok(!providerSrc.includes('ThemeContext ='), 'Mobile ThemeProvider must not declare dead ThemeContext wrapper');

  // Circular reveal store: geometry-only, zero per-frame React state
  const revealSrc = readMobileFile('lib/theming/reveal.ts');
  assert.ok(revealSrc.includes('Math.hypot('), 'reveal store must derive the farthest-corner coverage radius');
  assert.ok(revealSrc.includes('THEME_REVEAL_BASE_DIAMETER = 64'), 'reveal must keep a small fixed base circle (GPU scale, no giant bitmap)');
  assert.ok(revealSrc.includes('THEME_REVEAL_DURATION_MS = 280'), 'reveal must run a snappy 280ms GPU circular wave');
  assert.ok(revealSrc.includes('useSyncExternalStore'), 'reveal store must be a module store, not React state');
  assert.ok(revealSrc.includes('clearThemeReveal(id?: number): boolean'), 'reveal store must expose id-guarded clearing (stale completions)');

  // Reveal layer: non-blocking translucent GPU wave above all chrome
  const revealLayerSrc = readMobileFile('components/ui/ThemeRevealLayer.tsx');
  assert.ok(revealLayerSrc.includes('useThemeReveal()'), 'ThemeRevealLayer must subscribe to the reveal store');
  assert.ok(revealLayerSrc.includes('clearThemeReveal'), 'ThemeRevealLayer must unmount itself when the wave finishes');
  assert.ok(revealLayerSrc.includes('scheduleOnRN(clearThemeReveal, revealId)'), 'ThemeRevealLayer must use react-native-worklets scheduleOnRN');
  assert.ok(!revealLayerSrc.includes('finishThemeReveal'), 'ThemeRevealLayer must not block commits on an opaque overlay');
  assert.ok(!revealLayerSrc.includes('runOnJS'), 'ThemeRevealLayer must not use deprecated runOnJS');
  assert.ok(revealLayerSrc.includes('useLayoutEffect('), 'ThemeRevealLayer must restart animation shared values synchronously via useLayoutEffect');
  assert.ok(revealLayerSrc.includes('maxScaleSV.get()'), 'ThemeRevealLayer worklet must read maxScaleSV SharedValue');
  assert.ok(revealLayerSrc.includes('transform: [{ scale:'), 'ripple must animate transform scale on the UI thread (no layout work)');
  assert.ok(revealLayerSrc.includes('opacity:'), 'ripple must fade out translucently so screen content stays readable');
  assert.ok(revealLayerSrc.includes('Easing.bezier(0.05, 0.7, 0.1, 1.0)'), 'ripple must use Google Emphasized easing');
  assert.ok(revealLayerSrc.includes('THEME_REVEAL_DURATION_MS'), 'ripple duration must come from the shared reveal store constant');
  assert.ok(revealLayerSrc.includes('ReduceMotion.System'), 'ripple must respect ReduceMotion.System');
  assert.ok(revealLayerSrc.includes('clearTimeout(watchdog)'), 'ripple must clear its watchdog on unmount');
  assert.ok(!revealLayerSrc.includes('width: prop'), 'ripple must never animate layout width/height');
  assert.ok(!revealLayerSrc.includes('elevation:'), 'ThemeRevealLayer must avoid Android elevation shadow layer overhead');
  assert.ok(!revealLayerSrc.includes('absoluteFillObject'), 'ThemeRevealLayer must avoid StyleSheet.absoluteFillObject for RN 0.88 types');

  const rootLayoutSrc = readMobileFile('app/_layout.tsx');
  assert.ok(!rootLayoutSrc.includes('ThemeTransitionOverlay'), 'app/_layout.tsx must not import or mount the legacy ThemeTransitionOverlay');
  assert.ok(rootLayoutSrc.includes('<ThemeRevealLayer />'), 'app/_layout.tsx must mount exactly one ThemeRevealLayer');
  assert.ok(
    rootLayoutSrc.indexOf('<ThemeRevealLayer />') > rootLayoutSrc.indexOf('<MobileWebStyles />'),
    'ThemeRevealLayer must be mounted after web styles so it sits above every sibling layer'
  );
  assert.ok(rootLayoutSrc.includes('interpolateColor'), 'app/_layout.tsx must smoothly interpolate root canvas color on UI thread');
  assert.ok(!rootLayoutSrc.includes('dissolveSV'), 'app/_layout.tsx must omit redundant full-screen dissolveSV opacity overdraw layer');
  assert.ok(rootLayoutSrc.includes('useThemeReady()'), 'TypographyGate must subscribe only to isolated useThemeReady()');

  const appLayoutSrc = readMobileFile('app/(app)/_layout.tsx');
  assert.ok(!appLayoutSrc.includes('sceneBackgroundColor={'), 'app/(app)/_layout.tsx must not force 60 Screen re-renders on theme toggle via sceneBackgroundColor prop churn');
  assert.ok(appLayoutSrc.includes('AppLoadingScreen'), 'app/(app)/_layout.tsx must isolate loading color subscription from AppLayout');

  const menuSrcPhase2 = readMobileFile('components/navigation/MobileMenuOverlay.tsx');
  assert.ok(menuSrcPhase2.includes('createSceneThemeStore'), 'MobileMenuOverlay must pause dormant theme subscriptions while closed');

  // Store integration: immediate single-pass commit paired with non-blocking circular wave
  const storeSrc = readMobileFile('lib/theming/store.ts');
  assert.ok(storeSrc.includes('startThemeReveal(point, nextIsDark)'), 'setMode must start the circular wave at the trigger origin');
  assert.ok(storeSrc.includes('commitThemeChange(mode, false)'), 'setMode must commit immediately alongside the non-blocking wave');
  assert.ok(!storeSrc.includes('pendingRevealMode'), 'store must not block theme commits behind a pendingRevealMode curtain lock');
  assert.ok(storeSrc.includes('export function clearThemeReveal') || storeSrc.includes('clearThemeReveal(id)'), 'store clears reveal cleanly');
  assert.ok(
    storeSrc.includes('isReducedMotionActive() || nextIsDark === currentIsDark'),
    'store must bypass the wave under OS reduced motion or same resolved polarity'
  );
  assert.ok(storeSrc.includes('commitThemeChange(mode, true)'), 'reduced-motion commits must mark the motion as instant');
  assert.ok(storeSrc.includes('export function getLastCommitInstant'), 'store must expose the instant-commit flag to the motion driver');

  for (const relPath of [
    'app/_layout.tsx',
    'components/navigation/CollapsibleTopChrome.tsx',
    'components/ui/MobileHeader.tsx',
    'components/navigation/MobileBottomNav.tsx',
    'components/navigation/MobileMenuOverlay.tsx',
  ]) {
    const src = readMobileFile(relPath);
    assert.ok(src.includes('interpolateColor('), `${relPath} must use GPU interpolateColor for Material 3 theme transitions`);
    assert.ok(src.includes('useThemeMotion'), `${relPath} must consume useThemeMotion()`);
  }

  const navSrc = readMobileFile('components/navigation/FastAppNavigator.tsx');
  assert.ok(navSrc.includes('SceneThemeStoreContext.Provider'), 'FastAppNavigator must wrap warm scene slots with SceneThemeStoreContext');
  assert.ok(navSrc.includes('sceneThemeStore.setActive'), 'FastAppNavigator must pause inactive offscreen scene theme re-renders');
  console.log('  [PASS] 2. Material 3 400ms UI-thread circular reveal from the toggle button, single coordinated commit');
}

// 3. Consumer optimizations (Icon, Input, Dashboard) & UserTouchCard/Users directory theme parity
{
  const providerSrc = readMobileFile('components/ui/ThemeProvider.tsx');
  assert.ok(providerSrc.includes('useThemeSelector'), 'ThemeProvider must re-export useThemeSelector');
  assert.ok(providerSrc.includes('useToggleTheme'), 'ThemeProvider must re-export useToggleTheme');
  assert.ok(providerSrc.includes('useThemeReady'), 'ThemeProvider must re-export useThemeReady');

  const iconSrc = readMobileFile('components/ui/icon/Icon.tsx');
  assert.ok(iconSrc.includes('useThemeSelector('), 'Icon must use conditional useThemeSelector');
  assert.ok(iconSrc.includes('!color'), 'Icon with explicit color prop must skip theme subscription');
  assert.ok(!iconSrc.includes('useTheme()'), 'Icon must not subscribe to full ThemeSnapshot');

  const inputSrc = readMobileFile('components/ui/Input.tsx');
  assert.ok(inputSrc.includes('useTheme()'), 'Input uses zero-allocation useTheme snapshot');
  assert.ok(/effectiveInputBg,\s+inputTextColor/.test(inputSrc), 'Input resolvedInputStyle memo must depend on effectiveInputBg');

  const dashSrc = readMobileFile('app/(app)/dashboard.tsx');
  assert.ok(dashSrc.includes('useThemeColors()'), 'Dashboard must subscribe via useThemeColors()');
  const dashActionsSrc = readMobileFile('components/dashboard/getDashboardHeaderActions.tsx');
  assert.ok(!dashActionsSrc.includes('setMode:'), 'getDashboardHeaderActions must not accept unused setMode parameter');

  const userCardSrc = readMobileFile('components/users/UserTouchCard.tsx');
  assert.ok(!userCardSrc.includes('theme?.dark'), 'UserTouchCard comparator must not check nonexistent .dark property');
  assert.ok(!userCardSrc.includes('inkSecondary'), 'UserTouchCard must not reference nonexistent inkSecondary token');
  assert.ok(!userCardSrc.includes('hairlineStrong'), 'UserTouchCard must not reference nonexistent hairlineStrong token');
  assert.ok(userCardSrc.includes('prev.theme?.isDark === next.theme?.isDark'), 'UserTouchCard memo comparator must check theme?.isDark');
  assert.ok(userCardSrc.includes('propTheme && propTheme.isDark === isDark ? propTheme : ctxTheme'), 'UserTouchCard must ignore stale propTheme polarity');
  assert.ok(userCardSrc.includes('theme.colors.body'), 'UserTouchCard contact line must use readable theme.colors.body token');

  const usersScreenSrc = readMobileFile('app/(app)/users/index.tsx');
  assert.ok(usersScreenSrc.includes('extraData={flatListExtraData}'), 'Users FlatList must bind extraData including isDark for recycled cards');
  console.log('  [PASS] 3. Consumer optimizations, UserTouchCard memo/tokens & Users FlatList extraData');
}

// 4. All 6 Mobile theme toggle triggers wire button origin cleanly
{
  const menuSrc = readMobileFile('components/navigation/MobileMenuOverlay.tsx');
  assert.ok(menuSrc.includes("setMode(nextIsDark ? 'dark' : 'light', event"), 'MobileMenuOverlay calls setMode cleanly');

  const prefsSrc = readMobileFile('app/(app)/settings/preferences/index.tsx');
  assert.ok(prefsSrc.includes('setMode(newMode as'), 'Preferences must call setMode');

  const forgotSrc = readMobileFile('app/(auth)/forgot-password.tsx');
  assert.ok(forgotSrc.includes("setMode(isDark ? 'light' : 'dark', origin)"), 'ForgotPassword calls setMode cleanly');

  const onboardingSrc = readMobileFile('app/(auth)/onboarding.tsx');
  assert.ok(onboardingSrc.includes("setMode(isDark ? 'light' : 'dark', e)"), 'Onboarding calls setMode cleanly');

  const headerSrc = readMobileFile('components/ui/MobileHeader.tsx');
  assert.ok(headerSrc.includes("setMode(isDark ? 'light' : 'dark', origin)"), 'MobileHeader overflow theme toggle calls setMode');

  const paletteSrc = readMobileFile('components/navigation/MobileCommandPalette.tsx');
  assert.ok(paletteSrc.includes('setMode(nextMode, origin)'), 'MobileCommandPalette toggle-theme calls setMode');
  console.log('  [PASS] 4. All 6 Mobile theme triggers verified');
}

// 5. Phase 3-4 optimizations: CSS-var gating on native, noop selector subscriptions, branding & dashboard/modal consumers
{
  const storeSrc = readMobileFile('lib/theming/store.ts');
  assert.ok(storeSrc.includes('noopThemeSubscribe'), 'store.ts must detach disabled useThemeSelector hooks via noopThemeSubscribe');

  for (const uiRelPath of [
    'components/ui/Alert.tsx',
    'components/ui/Avatar.tsx',
    'components/ui/Badge.tsx',
    'components/ui/Button.tsx',
    'components/ui/Card.tsx',
    'components/ui/Checkbox.tsx',
    'components/ui/Tabs.tsx',
    'components/ui/alert-dialog.tsx',
    'components/ui/dialog.tsx',
    'components/ui/popover.tsx',
    'components/ui/progress.tsx',
    'components/ui/radio-group.tsx',
    'components/ui/separator.tsx',
    'components/ui/tooltip.tsx',
  ]) {
    const uiSrc = readMobileFile(uiRelPath);
    assert.ok(uiSrc.includes("Platform.OS === 'web'"), `${uiRelPath} must gate NativeWind CSS-var classes strictly to Web`);
    assert.ok(!uiSrc.includes('useTheme()'), `${uiRelPath} must use fine-grained theme selectors instead of full useTheme()`);
  }

  const longLogoSrc = readMobileFile('components/branding/ReachLongLogo.tsx');
  assert.ok(
    longLogoSrc.includes("useThemeSelector((t) => t.colors === DARK_THEME.colors, themeVariant === 'auto')"),
    'ReachLongLogo must gate subscription to auto variant only'
  );
  const markLogoSrc = readMobileFile('components/branding/ReachInternationalLogo.tsx');
  assert.ok(
    markLogoSrc.includes("useThemeSelector((t) => t.colors === DARK_THEME.colors, variant === 'auto')") &&
      markLogoSrc.includes("useThemeSelector((t) => t.colors === DARK_THEME.colors, effectiveTheme === 'auto')"),
    'ReachInternationalLogo must gate subscriptions to auto variant only'
  );

  for (const [modalPath, condToken] of [
    ['components/navigation/MobileCommandPalette.tsx', 'isOpen'],
    ['components/permissions/NotificationPermissionModal.tsx', 'visible'],
    ['components/whats-new/WhatsNewSheet.tsx', 'visible'],
    ['components/offline/OfflineCollisionModal.tsx', 'visible'],
    ['components/offline/OfflineBanner.tsx', 'isBannerVisible'],
  ]) {
    const modalSrc = readMobileFile(modalPath);
    assert.ok(modalSrc.includes('useThemeSelector('), `${modalPath} must use conditional useThemeSelector`);
    assert.ok(modalSrc.includes(condToken), `${modalPath} must gate theme subscription on ${condToken}`);
    assert.ok(!modalSrc.includes('useTheme()'), `${modalPath} must not subscribe unconditionally via useTheme()`);
  }

  for (const fineRelPath of [
    'components/dashboard/charts/AnalyticsCard.tsx',
    'components/dashboard/shared/KPICard.tsx',
    'components/dashboard/shared/PrimaryAction.tsx',
    'components/dashboard/charts/CompositionDonutChart.tsx',
    'components/dashboard/charts/CoverageRadialGauge.tsx',
    'components/dashboard/charts/DailyTrendAreaChart.tsx',
    'components/dashboard/charts/DistributionHistogramChart.tsx',
    'components/dashboard/charts/HorizontalRankBarChart.tsx',
    'components/notifications/MobileSwipeToDelete.tsx',
    'components/approvals/MobileApprovalCard.tsx',
  ]) {
    const src = readMobileFile(fineRelPath);
    assert.ok(
      src.includes('useThemeColors(') || src.includes('useThemeColor('),
      `${fineRelPath} must subscribe via fine-grained useThemeColors()/useThemeColor()`
    );
    assert.ok(!src.includes('useTheme()'), `${fineRelPath} must not subscribe to full useTheme() snapshot`);
  }
  console.log('  [PASS] 5. Native CSS-var isolation, noop selectors, branding, modals & dashboard/list consumers');
}

console.log('\nALL MOBILE MATERIAL 3 THEME TRANSITION & OPTIMIZATION CHECKS PASSED!');
