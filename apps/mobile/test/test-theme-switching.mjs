#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const MOBILE_ROOT = path.resolve(import.meta.dirname, '..');

function readMobileFile(relPath) {
  return fs.readFileSync(path.join(MOBILE_ROOT, relPath), 'utf8');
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
  assert.ok(storeSrc.includes("setTimeout(persist, Platform.OS === 'web' ? 0 : 420)"), 'store.ts must defer native AsyncStorage persistence past the 400ms M3 animation');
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
  assert.ok(motionSrc.includes('M3_THEME_DURATION_MS = 400'), 'Material 3 theme transition must use smooth 400ms duration');
  assert.ok(motionSrc.includes('Easing.bezier(0.05, 0.7, 0.1, 1.0)'), 'Material 3 theme transition must use Google Emphasized easing (0.05, 0.7, 0.1, 1.0)');
  assert.ok(motionSrc.includes('ReduceMotion.System'), 'Material 3 theme motion must respect ReduceMotion.System');
  assert.ok(motionSrc.includes('ThemeMotionProvider'), 'motion.tsx must export ThemeMotionProvider');
  assert.ok(motionSrc.includes('getLastCommitInstant()'), 'motion.tsx must skip per-surface color glides when the reveal already animated the commit');
  assert.ok(motionSrc.includes('useLayoutEffect('), 'motion.tsx must apply instant motion changes synchronously via useLayoutEffect before reveal unmount');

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
  assert.ok(revealSrc.includes('THEME_REVEAL_DURATION_MS = 340'), 'reveal must stay sub-400ms (one coordinated animation, faster than the old glide)');
  assert.ok(revealSrc.includes('useSyncExternalStore'), 'reveal store must be a module store, not React state');
  assert.ok(revealSrc.includes('clearThemeReveal(id?: number): boolean'), 'reveal store must expose id-guarded clearing (stale completions)');

  // Reveal layer: single GPU ripple above all chrome
  const revealLayerSrc = readMobileFile('components/ui/ThemeRevealLayer.tsx');
  assert.ok(revealLayerSrc.includes('useThemeReveal()'), 'ThemeRevealLayer must subscribe to the reveal store');
  assert.ok(revealLayerSrc.includes('finishThemeReveal'), 'ThemeRevealLayer must commit the theme once fully covered');
  assert.ok(revealLayerSrc.includes('scheduleOnRN(finishThemeReveal, revealId)'), 'ThemeRevealLayer must use react-native-worklets scheduleOnRN');
  assert.ok(!revealLayerSrc.includes('runOnJS'), 'ThemeRevealLayer must not use deprecated runOnJS');
  assert.ok(revealLayerSrc.includes('useLayoutEffect('), 'ThemeRevealLayer must restart animation shared values synchronously via useLayoutEffect');
  assert.ok(revealLayerSrc.includes('maxScaleSV.get()'), 'ThemeRevealLayer worklet must read maxScaleSV SharedValue');
  assert.ok(revealLayerSrc.includes('transform: [{ scale:'), 'ripple must animate transform scale on the UI thread (no layout work)');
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
  assert.ok(rootLayoutSrc.includes('dissolveSV.get()'), 'app/_layout.tsx must smoothly cross-dissolve stack content');

  // Store integration: no double animation, no stale commit, origin-driven
  const storeSrc = readMobileFile('lib/theming/store.ts');
  assert.ok(storeSrc.includes('startThemeReveal(point, nextIsDark)'), 'setMode must start the reveal at the trigger origin');
  assert.ok(storeSrc.includes('pendingRevealMode'), 'store must remember the in-flight reveal target');
  assert.ok(storeSrc.includes('export function finishThemeReveal'), 'store must expose the reveal completion commit');
  assert.ok(
    storeSrc.includes('isReducedMotionActive() || nextIsDark === currentIsDark'),
    'store must bypass the reveal under OS reduced motion or same resolved polarity'
  );
  assert.ok(storeSrc.includes('commitThemeChange(mode, true)'), 'reduced-motion commits must mark the motion as instant');
  assert.ok(storeSrc.includes('export function getLastCommitInstant'), 'store must expose the instant-commit flag to the motion driver');
  assert.ok(
    storeSrc.indexOf('commitThemeChange(targetMode, true);') < storeSrc.indexOf('requestAnimationFrame(() => {'),
    'finishThemeReveal must commit the theme BEFORE unmounting the ripple (no stale-canvas flash frame)'
  );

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

console.log('\nALL MOBILE MATERIAL 3 THEME TRANSITION & OPTIMIZATION CHECKS PASSED!');
