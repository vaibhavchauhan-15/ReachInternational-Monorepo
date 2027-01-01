/**
 * Test Suite: Native Mobile UI-Thread Navigation Transitions & Performance Architecture
 *
 * Verifies:
 * 1. Navigation motion engine & presets (UI-thread FAST_TRANSITION_SPEC, appTab, appPush, appNone)
 *    with legacy JS-thread forTabDirectionalSlide / tabSlideTransitionSpec completely removed
 * 2. FastAppNavigator UI-thread Reanimated 4 transitions, bounded LRU warm scene cache,
 *    FrozenSceneBody blur freeze, Gesture.Pan swipe-back, scheduleOnRN, and ReduceMotion.System
 * 3. Root & Auth native <Stack> layouts and FastAppNavigator (app) layout wiring
 * 4. Reduced-motion accessibility compliance across all navigators
 * 5. Global performance optimizations (MobileCommandPaletteHost hoisted, static Icon fast path,
 *    static Text variant cache, synchronous usePersistentListState hydration cache)
 * 6. Deep link whitelist, +not-found normalization, and deterministic back handling
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert';
import Module, { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.resolve(path.dirname(__filename), '..');
const rootDir = path.resolve(__dirname, '../..');
const mobileDir = path.resolve(rootDir, 'apps/mobile');
const require = createRequire(import.meta.url);

console.log('🧪 Starting Mobile UI-Thread Navigation Transitions & Performance Verification Suite...\n');

// -------------------------------------------------------------
// Group 1: Navigation Motion Engine & Presets Contract
// -------------------------------------------------------------
console.log('--- 1. Navigation Motion Engine & Presets Invariants ---');

const motionNavFile = path.join(mobileDir, 'lib/motion/navigation.ts');
assert(fs.existsSync(motionNavFile), 'lib/motion/navigation.ts must exist');
const motionNavContent = fs.readFileSync(motionNavFile, 'utf-8');

assert(motionNavContent.includes('export function getNavigationPresets'), 'Must export getNavigationPresets');
assert(motionNavContent.includes('export const navigationPresets'), 'Must export static navigationPresets');
assert(motionNavContent.includes('export const screenAnim'), 'Must export screenAnim');
assert(motionNavContent.includes('export function useNavigationMotion'), 'Must export useNavigationMotion hook');
assert(motionNavContent.includes('export const FAST_TRANSITION_SPEC'), 'Must export FAST_TRANSITION_SPEC');

const motionNavCodeOnly = motionNavContent
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');
assert(
  !motionNavCodeOnly.includes('forTabDirectionalSlide') &&
    !motionNavCodeOnly.includes('tabSlideTransitionSpec') &&
    !motionNavCodeOnly.includes('Dimensions.get('),
  'Legacy JS-thread forTabDirectionalSlide / Dimensions.get interpolator MUST be completely removed'
);

// Check native stack presets & FastAppNavigator presets
assert(motionNavContent.includes("'slide_from_right'"), 'stackDefault must configure slide_from_right');
assert(motionNavContent.includes('gestureEnabled: true'), 'stackDefault must configure gestureEnabled: true');
assert(motionNavContent.includes("'slide_from_bottom'"), 'stackModalSheet must configure slide_from_bottom');
assert(motionNavContent.includes("presentation: 'modal'"), 'stackModalSheet must configure presentation: modal');
assert(motionNavContent.includes('appTab'), 'Must define UI-thread appTab preset');
assert(motionNavContent.includes('appPush'), 'Must define UI-thread appPush preset');
assert(motionNavContent.includes('appNone'), 'Must define appNone instant preset');
assert(motionNavContent.includes('durationMs: 145'), 'Peer tab transition target must be 145ms');
assert(motionNavContent.includes('durationMs: 210'), 'Push transition target must be 210ms');
assert(motionNavContent.includes('maxWarmScenes: 8'), 'Must configure bounded LRU warm cache (maxWarmScenes: 8)');
assert(motionNavContent.includes("isReduced ? ('none' as const)"), 'Presets must collapse to none when isReduced is true');
assert(motionNavContent.includes('isReduced ? 0 :'), 'Durations must collapse to 0 when isReduced is true');
console.log('  ✓ UI-thread motion presets verified and legacy JS-thread interpolator removed');

// -------------------------------------------------------------
// Group 2: Root Layout Stack & Modal Architecture
// -------------------------------------------------------------
console.log('\n--- 2. Root Layout Stack & Modal Architecture ---');

const rootLayoutFile = path.join(mobileDir, 'app/_layout.tsx');
const rootLayoutContent = fs.readFileSync(rootLayoutFile, 'utf-8');

assert(!rootLayoutContent.includes('<Slot />'), 'Root layout must not use bare un-navigated <Slot />');
assert(rootLayoutContent.includes('<Stack'), 'Root layout must mount a native <Stack>');
assert(rootLayoutContent.includes('useNavigationMotion()'), 'Root layout must consume useNavigationMotion()');
assert(rootLayoutContent.includes('name="index"'), 'Root layout must register index screen');
assert(rootLayoutContent.includes('name="(auth)"'), 'Root layout must register (auth) group');
assert(rootLayoutContent.includes('name="(app)"'), 'Root layout must register (app) group');
assert(rootLayoutContent.includes('name="privacy"'), 'Root layout must register privacy modal');
assert(rootLayoutContent.includes('name="terms"'), 'Root layout must register terms modal');
assert(rootLayoutContent.includes('name="+not-found"'), 'Root layout must register +not-found fallback');
assert(motionNavContent.includes('stackModalSheet') && rootLayoutContent.includes('motion.stackModalSheet'), 'Root privacy & terms must use stackModalSheet');
console.log('  ✓ Root layout uses native <Stack> with modal presentations and useNavigationMotion()');

// -------------------------------------------------------------
// Group 3: Auth Layout Transitions & Gestures
// -------------------------------------------------------------
console.log('\n--- 3. Auth Layout Transitions & Gestures ---');

const authLayoutFile = path.join(mobileDir, 'app/(auth)/_layout.tsx');
const authLayoutContent = fs.readFileSync(authLayoutFile, 'utf-8');

assert(authLayoutContent.includes('<Stack'), 'Auth layout must mount <Stack>');
assert(authLayoutContent.includes('useNavigationMotion()'), 'Auth layout must consume useNavigationMotion()');
assert(authLayoutContent.includes('name="login"'), 'Auth layout must register login');
assert(authLayoutContent.includes('name="signup"'), 'Auth layout must register signup');
assert(authLayoutContent.includes('name="forgot-password"'), 'Auth layout must register forgot-password');
assert(authLayoutContent.includes('name="onboarding"'), 'Auth layout must register onboarding');
assert(authLayoutContent.includes('motion.stackModalSheet'), 'Forgot-password must be configured as a vertical modal sheet');
assert(authLayoutContent.includes('motion.stackDefault'), 'Signup & onboarding must use stackDefault slide transitions');
console.log('  ✓ Auth layout configures horizontal slide for signup/onboarding and modal sheet for forgot-password');

// -------------------------------------------------------------
// Group 4: FastAppNavigator & App Layout Routes
// -------------------------------------------------------------
console.log('\n--- 4. FastAppNavigator Architecture & App Layout ---');

const fastNavFile = path.join(mobileDir, 'components/navigation/FastAppNavigator.tsx');
assert(fs.existsSync(fastNavFile), 'FastAppNavigator.tsx must exist');
const fastNavContent = fs.readFileSync(fastNavFile, 'utf-8');

assert(
  fastNavContent.includes('createStandardRouterNavigator') &&
    fastNavContent.includes('Navigator') &&
    fastNavContent.includes('TabRouter'),
  'FastAppNavigator integrates Expo Router createStandardRouterNavigator + TabRouter'
);
assert(
  !fastNavContent.includes('Navigator.useContext') && !fastNavContent.includes('<NavigationContent'),
  'FastAppNavigator must not render <NavigationContent> inside a child component across render phases'
);
assert(fastNavContent.includes('unstable_useReconcileTabHistory'), 'FastAppNavigator reconciles deep-link tab history');
assert(fastNavContent.includes('useAnimatedStyle') && fastNavContent.includes('withTiming'), 'FastAppNavigator drives transitions on Reanimated 4 UI thread');
assert(fastNavContent.includes("from 'react-native-worklets'") && fastNavContent.includes('scheduleOnRN'), 'FastAppNavigator uses scheduleOnRN from react-native-worklets');
assert(fastNavContent.includes('ReduceMotion.System'), 'FastAppNavigator respects ReduceMotion.System');
assert(fastNavContent.includes('Gesture.Pan()') && fastNavContent.includes('GestureDetector'), 'FastAppNavigator implements interactive UI-thread swipe-back gesture');
assert(fastNavContent.includes('FrozenSceneBody') && fastNavContent.includes('MAX_WARM_SCENES'), 'FastAppNavigator implements bounded LRU warm scene cache with frozen inactive bodies');
assert(fastNavContent.includes('showScrollChrome()'), 'FastAppNavigator reveals scroll chrome on every navigation change');
assert(fastNavContent.includes('requestAnimationFrame'), 'FastAppNavigator syncs cold first-time screen transition start with requestAnimationFrame');
console.log('  ✓ FastAppNavigator UI-thread transition engine, LRU scene cache & swipe-back verified');

const appLayoutFile = path.join(mobileDir, 'app/(app)/_layout.tsx');
const appLayoutContent = fs.readFileSync(appLayoutFile, 'utf-8');

assert(appLayoutContent.includes('<FastAppNavigator'), 'App layout must mount <FastAppNavigator>');
assert(!appLayoutContent.includes('<Tabs'), 'App layout must completely eliminate legacy JS <Tabs> navigator');
assert(appLayoutContent.includes('backBehavior="history"'), 'FastAppNavigator must configure backBehavior="history"');
assert(appLayoutContent.includes('useNavigationMotion()'), 'App layout must consume useNavigationMotion()');
assert(appLayoutContent.includes('motion.appTab'), 'App layout must configure motion.appTab');
assert(appLayoutContent.includes('<MobileCommandPaletteHost />'), 'App layout must mount single global <MobileCommandPaletteHost />');

const peerTabRoutes = [
  'dashboard',
  'operations',
  'machines',
  'attendance',
  'running-logs',
  'users/index',
  'clients/index',
  'payroll',
  'settings/index',
  'profile/index',
];

for (const route of peerTabRoutes) {
  const routeRegex = new RegExp(`<FastAppNavigator\\.Screen\\s+name=["']${route.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["'][^>]+>`);
  const match = appLayoutContent.match(routeRegex);
  assert(match, `Peer route ${route} must be registered in (app)/_layout.tsx`);
  assert(match[0].includes('motion.appTab'), `Peer route ${route} must use motion.appTab`);
}
console.log(`  ✓ All ${peerTabRoutes.length} peer routes configured with UI-thread motion.appTab`);

const pushRoutes = [
  'users/[id]',
  'clients/[id]',
  'notifications',
  'approvals',
  'settings/account/index',
  'settings/account/profile',
  'settings/account/change-password',
  'settings/account/forgot-password',
  'settings/account/change-email',
  'settings/notifications',
  'settings/preferences/index',
  'settings/preferences/font-size',
  'settings/about/index',
  'settings/about/app-info',
  'settings/about/privacy',
  'settings/about/terms',
  'settings/about/support',
  'settings/about/cookies',
  'audit/[id]',
  'profile/edit',
  'account-deletion/index',
  'account-deletion/guide',
  'motion-lab',
];

for (const route of pushRoutes) {
  const routeRegex = new RegExp(`<FastAppNavigator\\.Screen\\s+name=["']${route.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["'][^>]+>`);
  const match = appLayoutContent.match(routeRegex);
  assert(match, `Push sub-route ${route} must be registered in (app)/_layout.tsx`);
  assert(match[0].includes('motion.appPush'), `Push sub-route ${route} must use motion.appPush`);
}
console.log(`  ✓ All ${pushRoutes.length} hierarchical detail/sub-routes configured with motion.appPush`);

// -------------------------------------------------------------
// Group 5: Global Chrome & Render Bloat Eliminations
// -------------------------------------------------------------
console.log('\n--- 5. Global Chrome & Per-Screen Overhead Eliminations ---');

const headerContent = fs.readFileSync(path.join(mobileDir, 'components/ui/MobileHeader.tsx'), 'utf-8');
const headerCodeOnly = headerContent.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
assert(!headerContent.includes('<MobileCommandPalette'), 'MobileHeader must not mount per-screen MobileCommandPalette');
assert(headerContent.includes('openCommandPalette'), 'MobileHeader triggers global commandPaletteStore');
assert(
  (headerContent.includes('{menuOpen ? (') ||
    (headerContent.includes('useMorphPopoverMotion(menuOpen') && headerContent.includes('{menuMounted ? ('))) &&
    headerContent.includes('<Portal'),
  'MobileHeader lazily mounts 3-dot <Portal> popover only when open'
);
assert(!/<Modal[\s>\/]/.test(headerCodeOnly), 'MobileHeader must not mount heavyweight React Native <Modal>');
assert(headerContent.includes('useIsOfflineBannerVisible'), 'MobileHeader uses lightweight external offline banner store');
assert(headerContent.includes('lockScrollChrome'), 'MobileHeader locks scroll chrome visible while search/popover is active');
assert(!headerContent.includes('Dimensions.addEventListener'), 'MobileHeader uses shared useWindowDimensions instead of per-instance Dimensions listeners');

const iconContent = fs.readFileSync(path.join(mobileDir, 'components/ui/icon/Icon.tsx'), 'utf-8');
assert(iconContent.includes('!needsAnimatedPath') && iconContent.includes('AnimatedIconBody'), 'Icon.tsx isolates static icons from useIconBehavior worklets');

const textContent = fs.readFileSync(path.join(mobileDir, 'components/ui/Text.tsx'), 'utf-8');
assert(textContent.includes('STATIC_TEXT_VARIANT_MAP'), 'Text.tsx precomputes static variant classes without invoking cn() per static node');

const persistentHookContent = fs.readFileSync(path.join(mobileDir, 'lib/hooks/usePersistentListState.ts'), 'utf-8');
assert(persistentHookContent.includes('hydratedListStateCache'), 'usePersistentListState caches hydrated state synchronously for instant tab revisits');

const bellContent = fs.readFileSync(path.join(mobileDir, 'components/notifications/MobileNotificationBell.tsx'), 'utf-8');
const bellMountBlock = bellContent.match(/if \(!hasMountedRef\.current\)\s*\{[\s\S]*?\}/)?.[0] ?? '';
assert(bellMountBlock && !bellMountBlock.includes('setDisplayedCount'), 'MobileNotificationBell must not trigger initial mount setDisplayedCount re-render');

const opsContent = fs.readFileSync(path.join(mobileDir, 'app/(app)/operations.tsx'), 'utf-8');
assert(!opsContent.includes('FadeIn.duration(200)'), 'operations.tsx must not double-animate tab content with entering={FadeIn}');
assert(opsContent.includes('{showConflictModal && selectedConflictLog ? ('), 'operations.tsx lazily mounts MobileConflictResolutionModal');
console.log('  ✓ Global chrome hoisting, static icon fast path, static Text cache & synchronous list hydration verified');

// -------------------------------------------------------------
// Group 6: Deep Link Whitelist & Normalization Compatibility
// -------------------------------------------------------------
console.log('\n--- 6. Deep Link Security & Normalization Compatibility ---');

const securityFile = path.join(mobileDir, 'lib/security.ts');
const securityContent = fs.readFileSync(securityFile, 'utf-8');

const securityWhitelistedRoutes = [
  'dashboard',
  'operations',
  'machines',
  'attendance',
  'running-logs',
  'users/index',
  'clients/index',
  'payroll',
  'settings/index',
  'profile/index',
  'clients/[id]',
  'approvals',
  'settings/account/index',
  'settings/account/profile',
  'settings/account/change-password',
  'settings/account/forgot-password',
  'settings/account/change-email',
  'settings/notifications',
  'settings/preferences/index',
  'settings/preferences/font-size',
  'settings/about/index',
  'settings/about/app-info',
  'settings/about/privacy',
  'settings/about/terms',
  'settings/about/support',
  'settings/about/cookies',
  'audit/[id]',
  'profile/edit',
  'account-deletion/index',
  'account-deletion/guide',
  'motion-lab',
];

for (const route of securityWhitelistedRoutes) {
  const normalizedSecurityPath = '/' + route.replace(/\/index$/, '');
  const isDynamicParamRoute = normalizedSecurityPath.includes('[');
  if (isDynamicParamRoute) {
    const prefix = normalizedSecurityPath.split('[')[0].replace(/\/$/, '');
    assert(
      securityContent.includes(prefix),
      `Dynamic route base ${prefix} for /${route} must be supported in lib/security.ts`
    );
  } else {
    assert(
      securityContent.includes(`'/${route}'`) || securityContent.includes(`'${normalizedSecurityPath}'`),
      `Deep-link whitelist in security.ts must include /${route} or ${normalizedSecurityPath}`
    );
  }
}
console.log('  ✓ All routes remain whitelisted in lib/security.ts');

const notFoundFile = path.join(mobileDir, 'app/+not-found.tsx');
const notFoundContent = fs.readFileSync(notFoundFile, 'utf-8');
assert(notFoundContent.includes("return <Redirect href=\"/settings\" />"), '+not-found.tsx normalizes settings');
assert(notFoundContent.includes("return <Redirect href=\"/settings/notifications\" />"), '+not-found.tsx normalizes notifications');
console.log('  ✓ Route normalizer (+not-found.tsx) safely handles legacy aliases and groups');

// -------------------------------------------------------------
// Group 7: Deterministic Back Handling & Gestures
// -------------------------------------------------------------
console.log('\n--- 7. Deterministic Back Handling & Hardware Back ---');

const containerFile = path.join(mobileDir, 'components/settings/SettingsScreenContainer.tsx');
const containerContent = fs.readFileSync(containerFile, 'utf-8');

assert(containerContent.includes('router.canGoBack()'), 'SettingsScreenContainer checks router.canGoBack()');
assert(containerContent.includes('router.back()'), 'SettingsScreenContainer calls router.back() when history exists');
assert(containerContent.includes('BackHandler.addEventListener'), 'SettingsScreenContainer registers Android hardware back listener');
console.log('  ✓ SettingsScreenContainer implements pop-first back navigation with Android BackHandler interception');

// -------------------------------------------------------------
// Group 8: Synchronized Collapsible Scroll Chrome & Runtime Store Behavior
// -------------------------------------------------------------
console.log('\n--- 8. Synchronized Collapsible Scroll Chrome Runtime & Integration ---');

const scrollStoreSource = fs.readFileSync(path.join(mobileDir, 'lib/navigation/scrollChromeStore.ts'), 'utf-8');
const ts = require('typescript');
const transpiledStore = ts.transpileModule(scrollStoreSource, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2020,
    esModuleInterop: true,
  },
}).outputText;

const storeModule = { exports: {} };
new vm.Script(`(function(exports, require, module) {\n${transpiledStore}\n})`, {
  filename: 'scrollChromeStore.ts',
}).runInThisContext()(
  storeModule.exports,
  (spec) => {
    if (spec === 'react') {
      return { useSyncExternalStore: (_sub, getSnap) => getSnap() };
    }
    throw new Error(`Unexpected import in scrollChromeStore.ts: ${spec}`);
  },
  storeModule
);

const scrollStore = storeModule.exports;
scrollStore._resetScrollChromeForTesting();
assert.strictEqual(scrollStore.getScrollChromeVisibleSnapshot(), true, 'Scroll chrome defaults visible');

// Test hysteresis state machine
const tracker = scrollStore.createInitialScrollTrackerState();
// Near top stays visible
assert.strictEqual(
  scrollStore.evaluateScrollChromeTransition(tracker, { y: 12, contentHeight: 1600, layoutHeight: 700 }),
  'show'
);
// Small scroll past top stays null before hide hysteresis (+14 delta & >= 36px)
assert.strictEqual(
  scrollStore.evaluateScrollChromeTransition(tracker, { y: 22, contentHeight: 1600, layoutHeight: 700 }),
  null
);
// Upward content scroll (+28 >= 14 delta & y >= 36) hides chrome
assert.strictEqual(
  scrollStore.evaluateScrollChromeTransition(tracker, { y: 50, contentHeight: 1600, layoutHeight: 700 }),
  'hide'
);
// Small jitter downward stays null until show hysteresis threshold (-10 delta) is met
assert.strictEqual(
  scrollStore.evaluateScrollChromeTransition(tracker, { y: 45, contentHeight: 1600, layoutHeight: 700 }),
  null
);
// Continued downward scroll reveals chrome (total -11 <= -10 delta)
assert.strictEqual(
  scrollStore.evaluateScrollChromeTransition(tracker, { y: 39, contentHeight: 1600, layoutHeight: 700 }),
  'show'
);
// Non-overflowing content always keeps chrome visible
assert.strictEqual(
  scrollStore.evaluateScrollChromeTransition(tracker, { y: 100, contentHeight: 720, layoutHeight: 700 }),
  'show'
);

// External visibility store & overlay lock guards
let listenerFires = 0;
const unsub = scrollStore.subscribeScrollChromeVisible(() => listenerFires++);
scrollStore.hideScrollChrome();
assert.strictEqual(scrollStore.getScrollChromeVisibleSnapshot(), false);
assert.strictEqual(listenerFires, 1);

scrollStore.lockScrollChrome('menu');
assert.strictEqual(scrollStore.getScrollChromeVisibleSnapshot(), true, 'Locking forces chrome visible');
scrollStore.hideScrollChrome();
assert.strictEqual(scrollStore.getScrollChromeVisibleSnapshot(), true, 'hideScrollChrome ignored while locked');
scrollStore.unlockScrollChrome('menu');
scrollStore.hideScrollChrome();
assert.strictEqual(scrollStore.getScrollChromeVisibleSnapshot(), false, 'hideScrollChrome works after unlock');
unsub();

scrollStore.setOfflineBannerVisible(true);
assert.strictEqual(scrollStore.getOfflineBannerVisibleSnapshot(), true);
scrollStore.setOfflineBannerVisible(false);
assert.strictEqual(scrollStore.getOfflineBannerVisibleSnapshot(), false);
scrollStore._resetScrollChromeForTesting();
console.log('  ✓ scrollChromeStore runtime state machine, hysteresis, locks & offline store verified');

const bottomNavContent = fs.readFileSync(path.join(mobileDir, 'components/navigation/MobileBottomNav.tsx'), 'utf-8');
assert(
  bottomNavContent.includes('useScrollChromeProgress') && bottomNavContent.includes('useIsScrollChromeVisible'),
  'MobileBottomNav integrates synchronized UI-thread scroll chrome collapse'
);

const scrollAreaContent = fs.readFileSync(path.join(mobileDir, 'components/ui/ScrollArea.tsx'), 'utf-8');
assert(
  scrollAreaContent.includes('chrome?: CollapsibleScrollChrome'),
  'ScrollArea & ScrollAreaFlatList accept optional chrome handler'
);

const chromeScreens = [
  'app/(app)/dashboard.tsx',
  'app/(app)/operations.tsx',
  'app/(app)/machines.tsx',
  'app/(app)/users/index.tsx',
  'app/(app)/clients/index.tsx',
  'app/(app)/attendance.tsx',
  'app/(app)/payroll.tsx',
  'app/(app)/running-logs.tsx',
  'components/settings/SettingsScreenContainer.tsx',
];
for (const rel of chromeScreens) {
  const src = fs.readFileSync(path.join(mobileDir, rel), 'utf-8');
  assert(
    src.includes('<CollapsibleTopChrome') && src.includes('useCollapsibleScrollChrome'),
    `${rel} must integrate <CollapsibleTopChrome> and useCollapsibleScrollChrome`
  );
}
console.log(`  ✓ Verified synchronized CollapsibleTopChrome across ${chromeScreens.length} screens & ScrollArea`);

// -------------------------------------------------------------
// Group 9: Reanimated Native Hook Deps Guard & Live Expo Router Runtime
// -------------------------------------------------------------
console.log('\n--- 9. Reanimated Native Hook Deps Guard & Live Expo Router Runtime ---');

function collectTsFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.expo' || entry.name === 'dist') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectTsFiles(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

const reanimatedDepOffenders = [];
for (const subdir of ['app', 'components', 'lib', 'shell']) {
  for (const file of collectTsFiles(path.join(mobileDir, subdir))) {
    const src = fs.readFileSync(file, 'utf-8');
    const hookRe = /use(AnimatedScrollHandler|AnimatedGestureHandler|Handler|AnimatedStyle|DerivedValue|AnimatedProps|AnimatedReaction)\s*\(/g;
    let m;
    while ((m = hookRe.exec(src))) {
      let depth = 1;
      let i = m.index + m[0].length;
      let str = null;
      let esc = false;
      let hasSecondArg = false;
      for (; i < src.length && depth > 0; i++) {
        const c = src[i];
        if (str) {
          if (esc) { esc = false; continue; }
          if (c === '\\') { esc = true; continue; }
          if (c === str) str = null;
          continue;
        }
        if (c === '"' || c === "'" || c === '`') { str = c; continue; }
        if (c === '(' || c === '[' || c === '{') depth++;
        else if (c === ')' || c === ']' || c === '}') { depth--; if (depth === 0) break; }
        else if (c === ',' && depth === 1) hasSecondArg = true;
      }
      if (hasSecondArg) {
        const line = src.slice(0, m.index).split('\n').length;
        reanimatedDepOffenders.push(`${path.relative(mobileDir, file)}:${line}`);
      }
    }
  }
}
assert.deepStrictEqual(
  reanimatedDepOffenders,
  [],
  `Reanimated hooks must not pass native-ignored dependency arrays (found: ${reanimatedDepOffenders.join(', ')})`
);
console.log('  ✓ Zero Reanimated hooks pass native-ignored dependency arrays across apps/mobile');

await (async function verifyLiveFastAppNavigatorRuntime() {
  const prevDev = globalThis.__DEV__;
  const prevAct = globalThis.IS_REACT_ACT_ENVIRONMENT;
  const prevExpoOs = process.env.EXPO_OS;
  const prevNodeEnv = process.env.NODE_ENV;
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCaf = globalThis.cancelAnimationFrame;
  const origLoad = Module._load;
  const origError = console.error;

  try {
    globalThis.__DEV__ = true;
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    process.env.EXPO_OS = 'android';
    process.env.NODE_ENV = 'development';

    class FakeIFrame {}
    const makeNode = (tag) => ({
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      nodeName: String(tag).toUpperCase(),
      childNodes: [],
      children: [],
      parentNode: null,
      style: {},
      attributes: {},
      ownerDocument: null,
      textContent: '',
      appendChild(c) {
        c.parentNode = this;
        this.childNodes.push(c);
        if (c.nodeType === 1) this.children.push(c);
        return c;
      },
      insertBefore(c, ref) {
        c.parentNode = this;
        const idx = this.childNodes.indexOf(ref);
        if (idx === -1) this.childNodes.push(c);
        else this.childNodes.splice(idx, 0, c);
        return c;
      },
      removeChild(c) {
        const idx = this.childNodes.indexOf(c);
        if (idx >= 0) this.childNodes.splice(idx, 1);
        c.parentNode = null;
        return c;
      },
      setAttribute(k, v) { this.attributes[k] = String(v); },
      removeAttribute(k) { delete this.attributes[k]; },
      addEventListener() {},
      removeEventListener() {},
      get firstChild() { return this.childNodes[0] || null; },
      get nextSibling() {
        if (!this.parentNode) return null;
        const i = this.parentNode.childNodes.indexOf(this);
        return this.parentNode.childNodes[i + 1] || null;
      },
    });
    const win = {
      HTMLIFrameElement: FakeIFrame,
      location: { href: 'http://localhost/dashboard', pathname: '/dashboard', search: '', hash: '' },
      history: { state: null, pushState() {}, replaceState() {}, go() {} },
      addEventListener() {},
      removeEventListener() {},
      navigator: { userAgent: 'node' },
      getComputedStyle: () => ({}),
      requestAnimationFrame: (cb) => setTimeout(() => cb(Date.now()), 0),
      cancelAnimationFrame: (id) => clearTimeout(id),
    };
    const doc = {
      nodeType: 9,
      defaultView: win,
      HTMLIFrameElement: FakeIFrame,
      createElement: (t) => { const n = makeNode(t); n.ownerDocument = doc; return n; },
      createElementNS: (_ns, t) => { const n = makeNode(t); n.ownerDocument = doc; return n; },
      createTextNode: (txt) => ({ nodeType: 3, nodeValue: String(txt), data: String(txt), parentNode: null, ownerDocument: doc }),
      createComment: (txt) => ({ nodeType: 8, nodeValue: String(txt), data: String(txt), parentNode: null, ownerDocument: doc }),
      getElementById: () => null,
      activeElement: null,
      body: makeNode('body'),
      documentElement: makeNode('html'),
      addEventListener() {},
      removeEventListener() {},
    };
    doc.body.ownerDocument = doc;
    win.document = doc;
    globalThis.document = doc;
    globalThis.window = win;
    globalThis.requestAnimationFrame = win.requestAnimationFrame;
    globalThis.cancelAnimationFrame = win.cancelAnimationFrame;

    const mobileReq = createRequire(path.join(mobileDir, 'package.json'));
    const expoRouterRootDir = path.dirname(mobileReq.resolve('expo-router'));
    const nativeBrowserHistoryAdapterPath = path.join(expoRouterRootDir, 'global-state/browserHistoryAdapter.native.js');
    const React = mobileReq('react');
    const divView = ({ children, style: _s, pointerEvents: _pe, accessibilityElementsHidden: _aeh, importantForAccessibility: _ifa, ...rest }) =>
      React.createElement('div', rest, children);
    const mockRN = {
      Platform: { OS: 'android', select: (o) => o.android ?? o.default },
      StyleSheet: { create: (s) => s, hairlineWidth: 1, flatten: (s) => s },
      View: divView,
      Text: (p) => React.createElement('span', p),
      Image: (p) => React.createElement('img', p),
      Pressable: (p) => React.createElement('button', p),
      ScrollView: divView,
      Animated: {
        createAnimatedComponent: (C) => C,
        View: divView,
        Value: class { constructor(v) { this.v = v; } },
      },
      useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
      useColorScheme: () => 'light',
      Appearance: { getColorScheme: () => 'light', addChangeListener: () => ({ remove() {} }) },
      Dimensions: { get: () => ({ width: 390, height: 844 }), addEventListener: () => ({ remove() {} }) },
      BackHandler: { addEventListener: () => ({ remove() {} }) },
      Linking: { addEventListener: () => ({ remove() {} }), getInitialURL: async () => null },
      AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
      NativeComponentRegistry: { get: () => divView },
      codegenNativeComponent: () => divView,
      PixelRatio: { get: () => 2 },
      I18nManager: { isRTL: false, getConstants: () => ({ isRTL: false }) },
    };
    const mockSafeArea = {
      SafeAreaProvider: ({ children }) => children,
      SafeAreaView: ({ children }) => children,
      useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
      initialWindowMetrics: { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } },
    };
    Module._load = function (request, parent, isMain) {
      if (/\.(png|jpg|jpeg|gif|webp|ttf|otf|woff|woff2)$/.test(request)) return 1;
      if (request.endsWith('browserHistoryAdapter') && parent?.filename?.includes('BaseNavigationContainer')) {
        return origLoad.call(this, nativeBrowserHistoryAdapterPath, parent, isMain);
      }
      if (request === 'react-native') return mockRN;
      if (request === 'react-native-safe-area-context') return mockSafeArea;
      if (request === 'react-native-screens' || request.startsWith('react-native-screens/')) {
        return { enableScreens() {}, Screen: divView, ScreenContainer: divView, ScreenStack: divView, ScreenStackItem: divView, featureFlags: { experiment: {} } };
      }
      if (request === 'expo' || request.startsWith('expo/')) {
        return { Platform: mockRN.Platform, registerRootComponent: (c) => c, requireOptionalNativeModule: () => null, requireNativeModule: () => ({}), addGlobalDomEventListener: () => () => {} };
      }
      if (request === 'expo-glass-effect') return { GlassView: divView, GlassContainer: divView, isLiquidGlassAvailable: () => false };
      if (request === 'expo-haptics') return {};
      if (request === 'expo-linking') {
        return { parse: (u) => ({ path: u, queryParams: {} }), createURL: (p) => p, unwrapDevLaunchURL: (u) => u, addEventListener: () => ({ remove() {} }), getInitialURL: async () => null };
      }
      if (request === 'expo-constants') return { default: { expoConfig: {} } };
      if (request === 'expo-splash-screen') return { preventAutoHideAsync: async () => {}, hideAsync: async () => {}, hide: () => {} };
      return origLoad.apply(this, arguments);
    };

    const { createRoot } = mobileReq('react-dom/client');
    const { act } = React;
    const expoRouter = mobileReq('expo-router');
    const expoRouterRoot = path.dirname(mobileReq.resolve('expo-router'));
    const { inMemoryContext } = mobileReq(path.join(expoRouterRoot, 'testing-library/context-stubs'));

    const mockGesture = () => {
      const chain = {
        enabled: () => chain,
        activeOffsetX: () => chain,
        failOffsetY: () => chain,
        onUpdate: () => chain,
        onEnd: () => chain,
        onFinalize: () => chain,
      };
      return chain;
    };
    const mockReanimated = {
      __esModule: true,
      default: { View: divView },
      Easing: { bezier: () => () => 0 },
      ReduceMotion: { System: 'system' },
      cancelAnimation: () => {},
      useAnimatedStyle: (fn) => fn(),
      useSharedValue: (init) => {
        let v = init;
        return { get: () => v, set: (nv) => { v = nv; }, get value() { return v; }, set value(nv) { v = nv; } };
      },
      withTiming: (to, _cfg, cb) => { if (cb) cb(true); return to; },
    };

    const navMotionJS = ts.transpileModule(motionNavContent, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    }).outputText;
    const navMotionMod = { exports: {} };
    new vm.Script(`(function(exports,require,module){${navMotionJS}})`).runInThisContext()(
      navMotionMod.exports,
      (id) => {
        if (id === 'react') return React;
        if (id === './tokens') return { DUR: { sm: 120, md: 200 } };
        if (id === '../preferences/useReducedMotion') return { isReducedMotionActive: () => false, useReducedMotion: () => false };
        throw new Error(`Unexpected import in navigation.ts: ${id}`);
      },
      navMotionMod
    );

    const fastNavJS = ts.transpileModule(fastNavContent, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    }).outputText;
    const fastNavMod = { exports: {} };
    new vm.Script(`(function(exports,require,module){${fastNavJS}})`, { filename: 'FastAppNavigator.tsx' }).runInThisContext()(
      fastNavMod.exports,
      (id) => {
        if (id === 'react') return React;
        if (id === 'react/jsx-runtime') return mobileReq('react/jsx-runtime');
        if (id === 'react-native') return mockRN;
        if (id === 'expo-router') return expoRouter;
        if (id === 'react-native-gesture-handler') return { Gesture: { Pan: mockGesture }, GestureDetector: ({ children }) => children };
        if (id === 'react-native-reanimated') return mockReanimated;
        if (id === 'react-native-worklets') return { scheduleOnRN: (fn, ...a) => fn(...a) };
        if (id === '../../lib/preferences/useReducedMotion') return { useReducedMotion: () => false };
        if (id === '../../lib/navigation/scrollChromeStore') return { showScrollChrome: () => {} };
        if (id === '../../lib/motion/navigation') return navMotionMod.exports;
        if (id === '../../lib/theming/store') {
          return {
            SceneThemeStoreContext: React.createContext({}),
            useThemeColor: () => '#fafafa',
            createSceneThemeStore: () => ({
              subscribe: () => () => {},
              getSnapshot: () => ({}),
              getIsDark: () => false,
              getMode: () => 'system',
              getColors: () => ({}),
              getColor: () => '#171717',
              getSelector: () => undefined,
              setActive: () => {},
            }),
          };
        }
        throw new Error(`Unexpected import in FastAppNavigator.tsx: ${id}`);
      },
      fastNavMod
    );
    const FastAppNavigatorRuntime = fastNavMod.exports.FastAppNavigator;

    const loggedErrors = [];
    console.error = (...a) => { loggedErrors.push(a.map(String).join(' ')); };

    const routeNames = [
      'dashboard', 'operations', 'machines', 'attendance', 'running-logs',
      'users/index', 'clients/index', 'payroll', 'settings/index', 'users/[id]',
    ];
    const ScreenLabel = ({ name }) => {
      const focused = expoRouter.useIsFocused();
      return React.createElement('span', null, `[${name}:${focused ? 'FOCUSED' : 'BLURRED'}]`);
    };
    function AppLayout() {
      return React.createElement(
        FastAppNavigatorRuntime,
        { backBehavior: 'history', sceneBackgroundColor: '#fafafa' },
        ...routeNames.map((n) => React.createElement(FastAppNavigatorRuntime.Screen, { key: n, name: n }))
      );
    }
    const ctx = inMemoryContext({
      '_layout': { default: () => React.createElement(expoRouter.Slot) },
      '(app)/_layout': { default: AppLayout },
      '(app)/attendance': { default: () => React.createElement(ScreenLabel, { name: 'attendance' }) },
      '(app)/clients/index': { default: () => React.createElement(ScreenLabel, { name: 'clients' }) },
      '(app)/dashboard': { default: () => React.createElement(ScreenLabel, { name: 'dashboard' }) },
      '(app)/machines': { default: () => React.createElement(ScreenLabel, { name: 'machines' }) },
      '(app)/operations': { default: () => React.createElement(ScreenLabel, { name: 'operations' }) },
      '(app)/payroll': { default: () => React.createElement(ScreenLabel, { name: 'payroll' }) },
      '(app)/running-logs': { default: () => React.createElement(ScreenLabel, { name: 'running-logs' }) },
      '(app)/settings/index': { default: () => React.createElement(ScreenLabel, { name: 'settings' }) },
      '(app)/users/index': { default: () => React.createElement(ScreenLabel, { name: 'users' }) },
      '(app)/users/[id]': { default: () => React.createElement(ScreenLabel, { name: 'user-detail' }) },
    });

    const getText = (n) => (!n ? '' : n.nodeType === 3 ? n.nodeValue : (n.textContent || '') + (n.childNodes || []).map(getText).join(''));
    const container = doc.createElement('div');
    const root = createRoot(container);

    await act(async () => {
      root.render(React.createElement(expoRouter.ExpoRoot, { context: ctx, location: '/dashboard' }));
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    assert(getText(container).includes('[dashboard:FOCUSED]'), 'Initial mount renders focused dashboard');

    for (const dest of ['/operations', '/machines', '/attendance', '/running-logs', '/users', '/clients', '/payroll', '/settings', '/users/42']) {
      await act(async () => { expoRouter.router.navigate(dest); });
      await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    }
    const textAfterWalk = getText(container);
    assert(textAfterWalk.includes('[user-detail:FOCUSED]'), 'Navigates to hierarchical detail route cleanly');
    assert(textAfterWalk.includes('[dashboard:BLURRED]'), 'Pinned dashboard route stays warm in LRU cache');

    await act(async () => { expoRouter.router.back(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    assert(getText(container).includes('[settings:FOCUSED]'), 'History back returns to previous route cleanly');

    await act(async () => { root.unmount(); });
    assert.deepStrictEqual(
      loggedErrors,
      [],
      `Expected 0 Expo Router / useComponent / ROUTE_NAMES_CHANGED errors, got: ${loggedErrors.join(' | ')}`
    );
    console.log('  ✓ Live ExpoRoot + FastAppNavigator runtime (ROUTE_NAMES_CHANGED, NavigationContent, LRU & back) passed with 0 errors');
  } finally {
    Module._load = origLoad;
    console.error = origError;
    globalThis.__DEV__ = prevDev;
    globalThis.IS_REACT_ACT_ENVIRONMENT = prevAct;
    if (prevExpoOs === undefined) delete process.env.EXPO_OS; else process.env.EXPO_OS = prevExpoOs;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = prevNodeEnv;
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCaf;
  }
})();

// -------------------------------------------------------------
// Group 7: Container Transform (Expand-Same-Element) Morph Optimization
// -------------------------------------------------------------
console.log('\n--- 7. Container Transform Morph Optimization Contracts ---');

const mobileDialogSrc = fs
  .readFileSync(path.join(mobileDir, 'components/ui/overlay/Dialog.tsx'), 'utf-8')
  .replace(/\r\n/g, '\n');
const mobileMorphSrc = fs
  .readFileSync(path.join(mobileDir, 'components/ui/MorphSurface.tsx'), 'utf-8')
  .replace(/\r\n/g, '\n');
const mobileRunningLogsSrc = fs
  .readFileSync(path.join(mobileDir, 'app/(app)/running-logs.tsx'), 'utf-8')
  .replace(/\r\n/g, '\n');
const mobileHistoryTabSrc = fs
  .readFileSync(path.join(mobileDir, 'components/operations/MobileOperatorHistoryTab.tsx'), 'utf-8')
  .replace(/\r\n/g, '\n');

assert(
  mobileDialogSrc.includes('launchNativeOpenWorklet') &&
    mobileDialogSrc.includes('scheduleOnUI') &&
    !mobileDialogSrc.includes('runOnJS'),
  'Mobile Dialog must launch morph on UI thread with single scheduleOnUI worklet and zero deprecated runOnJS'
);
assert(
  mobileDialogSrc.includes('scrimOpacitySV = useDerivedValue') &&
    mobileDialogSrc.includes('animatedOpacity={scrimOpacitySV}'),
  'Mobile Dialog must synchronize Scrim opacity 1:1 with morph progress via animatedOpacity'
);
assert(
  mobileDialogSrc.includes("left: 0,\n      top: 0,") &&
    mobileDialogSrc.includes('translateX: curX') &&
    mobileDialogSrc.includes('translateX: -(tw - curW) * ax') &&
    mobileDialogSrc.includes('translateX: (curW - ow) * ax'),
  'Mobile Dialog must isolate outer/inner/ghost motion onto GPU transform translateX/translateY instead of per-frame left/top Yoga layout'
);
assert(
  mobileMorphSrc.includes("left: 0,\n        top: 0,") &&
    mobileMorphSrc.includes('translateX: curX') &&
    mobileMorphSrc.includes('translateX: -(dw * anchorXSV.get())') &&
    mobileMorphSrc.includes('translateX: ox.get() - curX'),
  'Mobile MorphSurface popover must drive position via GPU transform translateX/translateY instead of per-frame left/top Yoga layout'
);
assert(
  mobileRunningLogsSrc.includes('exportMorph = useMorphOrigin') &&
    mobileRunningLogsSrc.includes('hasMountedExportModal') &&
    mobileRunningLogsSrc.includes('origin={exportOrigin ?? exportMorph.origin}'),
  'Mobile running-logs screen must wire useMorphOrigin and lazy-mount OperationsExportModal'
);
assert(
  mobileHistoryTabSrc.includes("ghostLabel: 'Print'"),
  'MobileOperatorHistoryTab printMorph must pass ghostLabel for Frame-0 ghost continuity'
);

// /operations Container Transform parity contracts
const mobileOpsSrc = fs.readFileSync(
  path.join(mobileDir, 'app/(app)/operations.tsx'),
  'utf-8'
);
const mobileAssignDrawerSrc = fs.readFileSync(
  path.join(mobileDir, 'components/assignments/AssignOperatorDrawer.tsx'),
  'utf-8'
);
const mobileMeterLogSrc = fs.readFileSync(
  path.join(mobileDir, 'components/work/MeterLogModal.tsx'),
  'utf-8'
);
const mobileMonitorTabSrc = fs.readFileSync(
  path.join(mobileDir, 'components/operations/MobileTodayShiftMonitorTab.tsx'),
  'utf-8'
);
const mobileShiftCardSrc = fs.readFileSync(
  path.join(mobileDir, 'components/operations/MobileTodayShiftCard.tsx'),
  'utf-8'
);
const mobileActionDrawerSrc = fs.readFileSync(
  path.join(mobileDir, 'components/ui/ActionDrawer.tsx'),
  'utf-8'
);
const mobileDropdownSrc = fs.readFileSync(
  path.join(mobileDir, 'components/ui/DropdownFilterSelector.tsx'),
  'utf-8'
);
const mobileDatePickerSrc = fs.readFileSync(
  path.join(mobileDir, 'components/ui/CustomDatePicker.tsx'),
  'utf-8'
);
const mobileConfirmDialogSrc = fs.readFileSync(
  path.join(mobileDir, 'components/ui/ConfirmDialog.tsx'),
  'utf-8'
);

assert(
  mobileDialogSrc.includes('suspended = false') &&
    mobileDialogSrc.includes('resumedFromSuspendRef') &&
    mobileDialogSrc.includes('suppressExitMorph') &&
    mobileDialogSrc.includes('ghostContent'),
  'Mobile Dialog must support suspended state, suppressExitMorph handoff, ghostContent, and non-replaying resume'
);
assert(
  mobileAssignDrawerSrc.includes("from '../ui/overlay/Dialog'") &&
    mobileAssignDrawerSrc.includes('origin={origin}') &&
    mobileAssignDrawerSrc.includes('suspended={isConflictDialogOpen}') &&
    !mobileAssignDrawerSrc.includes('<AppModal'),
  'AssignOperatorDrawer must use Dialog when origin is set without AppModal while retaining Drawer/Sheet fallback'
);
assert(
  mobileMeterLogSrc.includes('origin?: MorphOriginSource | null') &&
    mobileMeterLogSrc.includes("variant={origin ? 'center' : 'bottom'}") &&
    mobileMeterLogSrc.includes('origin={origin}'),
  'MeterLogModal must morph cleanly via AppModal center Dialog when origin is provided'
);
assert(
  mobileConfirmDialogSrc.includes('origin?: MorphOriginSource | null') &&
    mobileConfirmDialogSrc.includes('origin={origin}'),
  'ConfirmDialog must accept and forward origin to Dialog'
);
assert(
  mobileActionDrawerSrc.includes("variant?: 'sheet' | 'dialog'") &&
    mobileActionDrawerSrc.includes('<Dialog') &&
    mobileActionDrawerSrc.includes('suppressExitMorphOnActionIds') &&
    mobileActionDrawerSrc.includes('triggerOrigin?: MorphOriginSource | null') &&
    mobileActionDrawerSrc.includes('measureViewInWindow') &&
    mobileActionDrawerSrc.includes('ActionDrawerTriggerMorph'),
  'ActionDrawer must support centered Dialog variant with suppressExitMorphOnActionIds handoff, useMorphOrigin triggers, and CTA measurements'
);
assert(
  mobileShiftCardSrc.includes('menuMorph = useMorphOrigin') &&
    mobileShiftCardSrc.includes('morph={menuMorph}'),
  'MobileTodayShiftCard must attach useMorphOrigin to 3-dot ActionDrawerTrigger'
);
assert(
  mobileMonitorTabSrc.includes('variant="dialog"') &&
    mobileMonitorTabSrc.includes("suppressExitMorphOnActionIds={['primary']}") &&
    mobileMonitorTabSrc.includes('triggerOrigin={menuOrigin}') &&
    mobileMonitorTabSrc.includes('origin={reactivateOrigin}') &&
    mobileMonitorTabSrc.includes('emptyAssignMorph = useMorphOrigin'),
  'MobileTodayShiftMonitorTab must open card actions as a centered Container Transform Dialog with handoff, ConfirmDialog origin, and EmptyState assign CTA'
);
assert(
  mobileOpsSrc.includes('assignOrigin') &&
    mobileOpsSrc.includes('assistedOpen') &&
    mobileOpsSrc.includes('assistedOrigin') &&
    mobileOpsSrc.includes('origin={assignOrigin}') &&
    mobileOpsSrc.includes('origin={assistedOrigin}'),
  'Mobile operations screen must retain assistedRow on close and forward assignOrigin/assistedOrigin'
);
assert(
  mobileDropdownSrc.includes('useMorphOrigin') &&
    mobileDropdownSrc.includes('useMorphPopoverMotion') &&
    mobileDropdownSrc.includes('<MorphPopoverSurface') &&
    mobileDropdownSrc.includes('<Dialog'),
  'DropdownFilterSelector must use Container Transform morphs for portal & modal presentations'
);
assert(
  mobileDatePickerSrc.includes('useMorphOrigin') &&
    mobileDatePickerSrc.includes('useMorphPopoverMotion') &&
    mobileDatePickerSrc.includes('<MorphPopoverSurface') &&
    mobileDatePickerSrc.includes('<Dialog'),
  'CustomDatePicker must use Container Transform morphs for portal & modal presentations'
);

console.log('  ✓ Zero per-frame Yoga left/top mutations, single UI-thread launch, synchronized Scrim, and /operations morph parity verified');

console.log('\n======================================================');
console.log('🎉 ALL NAVIGATION TRANSITIONS & PERFORMANCE CHECKS PASSED (100%)!');
console.log('======================================================\n');
