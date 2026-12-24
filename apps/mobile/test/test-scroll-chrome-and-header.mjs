#!/usr/bin/env node
/**
 * Scroll-Driven Collapsible Chrome, Header, Bell & Bottom Navbar Verification Suite
 *
 * Verifies:
 *   1. scrollChromeStore.ts directional state machine, hysteresis, overscroll clamp,
 *      horizontal-scroll ignore, short-content reveal, and lock/banner external stores.
 *   2. MobileHeader.tsx, MobileNotificationBell.tsx, and MobileBottomNav.tsx optimizations
 *      (portal menu without native Modal, static glyphs, UI-thread animations, Geist tokens,
 *       circular hairline icon buttons, active pill indicator, 0 raw typography).
 *   3. ScrollChromeProvider, CollapsibleTopChrome, FastAppNavigator, OfflineBanner, and ScrollArea.
 *   4. All scrollable app screens and detail views wire CollapsibleTopChrome + useCollapsibleScrollChrome.
 *   5. All 14 removed unused components/hooks stay deleted with zero dangling references.
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const mobileRoot = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

let passed = 0;
let failed = 0;

function check(label, fn) {
  try {
    fn();
    console.log(`  [PASS] ${label}`);
    passed++;
  } catch (err) {
    console.error(`  [FAIL] ${label}: ${err.message}`);
    failed++;
  }
}

function readMobileFile(relPath) {
  return fs.readFileSync(path.join(mobileRoot, relPath), 'utf8');
}

function collectSourceFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.expo') continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectSourceFiles(fullPath, out);
    } else if (/\.(ts|tsx|js|jsx|mjs)$/.test(entry.name)) {
      out.push(fullPath);
    }
  }
  return out;
}

function loadScrollChromeStore() {
  const ts = require('typescript');
  const source = readMobileFile('lib/navigation/scrollChromeStore.ts');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;

  const mockReact = {
    useSyncExternalStore(subscribe, getSnapshot) {
      return getSnapshot();
    },
  };

  const moduleObj = { exports: {} };
  const customRequire = (specifier) => {
    if (specifier === 'react') return mockReact;
    throw new Error(`Unexpected import in scrollChromeStore.ts: ${specifier}`);
  };

  const fn = new vm.Script(
    `(function(exports, require, module) {\n${transpiled}\n})`,
    { filename: 'scrollChromeStore.ts' }
  ).runInThisContext();
  fn(moduleObj.exports, customRequire, moduleObj);
  return moduleObj.exports;
}

console.log('\n================================================================');
console.log('  Scroll-Driven Chrome, Header & Bottom Navbar Verification');
console.log('================================================================\n');

console.log('--- 1. scrollChromeStore Runtime State Machine ---');
const store = loadScrollChromeStore();

check('Initial chrome visibility is true and offline banner is false', () => {
  assert.equal(store.getScrollChromeVisibleSnapshot(), true);
  assert.equal(store.useIsScrollChromeVisible(), true);
  assert.equal(store.useIsOfflineBannerVisible(), false);
});

check('Directional evaluator hides on upward content scroll past threshold and shows on downward scroll', () => {
  const tracker = store.createInitialScrollTrackerState();
  // First sample past top threshold establishes baseline
  assert.equal(
    store.evaluateScrollChromeTransition(tracker, { y: 40, contentHeight: 1600, layoutHeight: 700 }),
    null
  );
  // Small upward content scroll (dy = +8 < 14) stays neutral due to hysteresis
  assert.equal(
    store.evaluateScrollChromeTransition(tracker, { y: 48, contentHeight: 1600, layoutHeight: 700 }),
    null
  );
  // Continued upward content scroll crosses hide threshold (+14)
  assert.equal(
    store.evaluateScrollChromeTransition(tracker, { y: 58, contentHeight: 1600, layoutHeight: 700 }),
    'hide'
  );
  // Slight downward jitter (-4) waits for show threshold (-10)
  assert.equal(
    store.evaluateScrollChromeTransition(tracker, { y: 54, contentHeight: 1600, layoutHeight: 700 }),
    null
  );
  // Continued downward scroll crosses show threshold (-10) -> reveal chrome
  assert.equal(
    store.evaluateScrollChromeTransition(tracker, { y: 44, contentHeight: 1600, layoutHeight: 700 }),
    'show'
  );
});

check('Top zone, horizontal scroll, non-overflowing list, and bottom bounce guards hold', () => {
  const tracker = store.createInitialScrollTrackerState();
  // Near top always shows
  assert.equal(
    store.evaluateScrollChromeTransition(tracker, { y: 12, contentHeight: 1600, layoutHeight: 700 }),
    'show'
  );
  // Horizontal scroll events are ignored completely
  assert.equal(
    store.evaluateScrollChromeTransition(tracker, { y: 200, contentHeight: 1600, layoutHeight: 700, isHorizontal: true }),
    null
  );
  // Non-overflowing content (overflow < 48px) always stays visible
  assert.equal(
    store.evaluateScrollChromeTransition(tracker, { y: 30, contentHeight: 720, layoutHeight: 700 }),
    'show'
  );
  // Bottom overscroll clamp prevents bounce-back from triggering show falsely
  const bottomTracker = store.createInitialScrollTrackerState();
  store.evaluateScrollChromeTransition(bottomTracker, { y: 380, contentHeight: 1100, layoutHeight: 700 });
  assert.equal(
    store.evaluateScrollChromeTransition(bottomTracker, { y: 420, contentHeight: 1100, layoutHeight: 700 }),
    'hide'
  );
  // Settling from 420 -> 405 still clamps to maxScroll (400), so dy === 0 -> null
  assert.equal(
    store.evaluateScrollChromeTransition(bottomTracker, { y: 405, contentHeight: 1100, layoutHeight: 700 }),
    null
  );
  // Genuine upward recovery from 400 -> 382 triggers show
  assert.equal(
    store.evaluateScrollChromeTransition(bottomTracker, { y: 382, contentHeight: 1100, layoutHeight: 700 }),
    'show'
  );
});

check('Global locks force chrome open across overlapping consumers', () => {
  let notifications = 0;
  const unsub = store.subscribeScrollChromeVisible(() => {
    notifications++;
  });

  store.hideScrollChrome();
  assert.equal(store.getScrollChromeVisibleSnapshot(), false);
  assert.equal(notifications, 1);

  store.lockScrollChrome('menu');
  store.lockScrollChrome('palette');
  assert.equal(store.getScrollChromeVisibleSnapshot(), true);
  assert.equal(store.isScrollChromeLocked(), true);

  store.hideScrollChrome();
  assert.equal(store.getScrollChromeVisibleSnapshot(), true);

  store.unlockScrollChrome('menu');
  assert.equal(store.isScrollChromeLocked(), true);
  store.hideScrollChrome();
  assert.equal(store.getScrollChromeVisibleSnapshot(), true);

  store.unlockScrollChrome('palette');
  assert.equal(store.isScrollChromeLocked(), false);
  store.hideScrollChrome();
  assert.equal(store.getScrollChromeVisibleSnapshot(), false);

  store.showScrollChrome();
  assert.equal(store.getScrollChromeVisibleSnapshot(), true);
  unsub();
});

console.log('\n--- 2. MobileHeader, Notification Bell & BottomNav Contracts ---');
const headerSrc = readMobileFile('components/ui/MobileHeader.tsx');
const bellSrc = readMobileFile('components/notifications/MobileNotificationBell.tsx');
const navSrc = readMobileFile('components/navigation/MobileBottomNav.tsx');

check('MobileHeader uses lightweight Portal popover + scroll locks + circular hairline buttons', () => {
  const headerCodeOnly = headerSrc.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  assert(!/<Modal\b/.test(headerCodeOnly), 'Must not render native <Modal> for header action popover');
  assert(!/from\s+['"]react-native['"][^;]*\bModal\b/.test(headerCodeOnly), 'Must not import native Modal');
  assert(headerSrc.includes('Portal') && headerSrc.includes('@rn-primitives/portal'), 'Uses Portal primitive for menu overlay');
  assert(headerSrc.includes('useIsOfflineBannerVisible'), 'Reads compact offline banner store');
  assert(!headerSrc.includes('useOfflineQueue'), 'Avoids subscribing every header to offline queue array');
  assert(headerSrc.includes('lockScrollChrome') && headerSrc.includes('unlockScrollChrome'), 'Locks scroll chrome when search/menu open');
  assert(
    headerSrc.includes('{menuOpen ? (') ||
      (headerSrc.includes('useMorphPopoverMotion(menuOpen') && headerSrc.includes('{menuMounted ? (')),
    'Preserves lazy action menu mount gate'
  );
  assert(!/(fontSize|fontWeight|lineHeight|letterSpacing|fontFamily)\s*:/.test(headerSrc), 'Zero raw typography properties');
});

check('MobileNotificationBell matches circular 34x34 hairline aesthetic and Reanimated safety', () => {
  assert(bellSrc.includes('width: 34') && bellSrc.includes('height: 34'), 'Matches 34x34 header button size');
  assert(bellSrc.includes('radiusNumeric.full'), 'Uses circular border radius matching header buttons');
  assert(bellSrc.includes('scheduleOnRN(setDisplayedCount, formatted)'), 'Uses scheduleOnRN worklet safety');
  assert(bellSrc.includes('if (!finished) return;'), 'Guards withTiming completion on finished');
});

check('MobileBottomNav integrates UI-thread scroll hide/reveal and Geist active pill wash', () => {
  assert(navSrc.includes('useScrollChromeProgress'), 'Reads ScrollChromeContext progress SharedValue');
  assert(navSrc.includes('useIsScrollChromeVisible'), 'Syncs pointerEvents with discrete visibility');
  assert(navSrc.includes('ReduceMotion.System'), 'Honors system reduced motion');
  assert(!navSrc.includes('activeDot:'), 'Removes legacy bottom dot under icon');
  assert(navSrc.includes('withAlpha'), 'Applies Geist active pill wash');
  assert(!/(fontSize|fontWeight|lineHeight|letterSpacing|fontFamily)\s*:/.test(navSrc), 'Zero raw typography properties');
});

console.log('\n--- 3. ScrollChromeProvider, CollapsibleTopChrome & ScrollArea Wiring ---');
check('Core navigation & scroll infrastructure wired cleanly', () => {
  const layoutSrc = readMobileFile('app/(app)/_layout.tsx');
  const fastNavSrc = readMobileFile('components/navigation/FastAppNavigator.tsx');
  const topChromeSrc = readMobileFile('components/navigation/CollapsibleTopChrome.tsx');
  const bannerSrc = readMobileFile('components/offline/OfflineBanner.tsx');
  const scrollAreaSrc = readMobileFile('components/ui/ScrollArea.tsx');

  assert(layoutSrc.includes('ScrollChromeProvider'), '_layout.tsx wraps shell in ScrollChromeProvider');
  assert(fastNavSrc.includes('showScrollChrome'), 'FastAppNavigator reveals chrome on focus switches');
  assert(topChromeSrc.includes('statusBarShield') && topChromeSrc.includes('onChromeLayout'), 'CollapsibleTopChrome includes status bar shield and measurement handler');
  assert(bannerSrc.includes('setOfflineBannerVisible'), 'OfflineBanner syncs global banner visibility store');
  assert(scrollAreaSrc.includes('chrome?: CollapsibleScrollChrome') && scrollAreaSrc.includes('!isHorizontal'), 'ScrollArea & ScrollAreaFlatList forward chrome props only for vertical scroll');
});

console.log('\n--- 4. App Screens Collapsible Chrome Integration ---');
const wiredScreens = [
  'app/(app)/dashboard.tsx',
  'app/(app)/machines.tsx',
  'app/(app)/operations.tsx',
  'app/(app)/attendance.tsx',
  'app/(app)/running-logs.tsx',
  'app/(app)/payroll.tsx',
  'app/(app)/notifications.tsx',
  'app/(app)/approvals.tsx',
  'app/(app)/clients/index.tsx',
  'app/(app)/users/index.tsx',
  'app/(app)/audit/index.tsx',
  'app/(app)/audit/[id].tsx',
  'app/(app)/hiring/index.tsx',
  'app/(app)/hiring/applications.tsx',
  'app/(app)/hiring/jobs/index.tsx',
  'app/(app)/hiring/jobs/new.tsx',
  'app/(app)/hiring/jobs/[id]/index.tsx',
  'app/(app)/hiring/jobs/[id]/edit.tsx',
  'app/(app)/marketing/equipment/index.tsx',
  'app/(app)/marketing/equipment/enquiries.tsx',
  'app/(app)/marketing/equipment/new.tsx',
  'app/(app)/marketing/equipment/settings.tsx',
  'app/(app)/marketing/equipment/[id].tsx',
  'app/(app)/admin/sales/rfq/index.tsx',
  'app/(app)/admin/sales/rfq/clients.tsx',
  'app/(app)/admin/sales/rfq/new.tsx',
  'app/(app)/admin/sales/rfq/settings.tsx',
  'app/(app)/admin/sales/rfq/[id].tsx',
  'app/(app)/profile/index.tsx',
  'app/(app)/profile/edit.tsx',
  'app/(app)/profile/documents.tsx',
  'app/(app)/account-deletion/index.tsx',
  'app/(app)/account-deletion/guide.tsx',
  'app/(app)/motion-lab.tsx',
  'app/privacy.tsx',
  'app/terms.tsx',
  'components/settings/SettingsScreenContainer.tsx',
  'components/clients/ClientDetailView.tsx',
  'components/machines/MachineDetailView.tsx',
  'components/users/UserDetailView.tsx',
];

check(`All ${wiredScreens.length} scrollable screens & detail views integrate CollapsibleTopChrome`, () => {
  for (const rel of wiredScreens) {
    const content = readMobileFile(rel);
    assert(
      content.includes('CollapsibleTopChrome') && content.includes('useCollapsibleScrollChrome'),
      `${rel} must use CollapsibleTopChrome and useCollapsibleScrollChrome`
    );
  }
});

console.log('\n--- 5. Removed Unused Dead Components & Hooks Verification ---');
const removedFiles = [
  'components/ui/InteractiveIcon.tsx',
  'components/ui/AppLinearGradient.tsx',
  'components/navigation/MobileProfileSheet.tsx',
  'components/operations/SiteMovementModal.tsx',
  'components/operations/RunningLogDayGroup.tsx',
  'components/machines/MachineDetailSkeleton.tsx',
  'components/notifications/PostNotificationBanner.tsx',
  'components/notifications/PostNotificationFeedModal.tsx',
  'components/settings/SettingsDivider.tsx',
  'components/settings/SettingsRadioOption.tsx',
  'components/settings/SettingsRow.tsx',
  'components/settings/SettingsSwitchRow.tsx',
  'components/settings/SettingsValueRow.tsx',
  'lib/hooks/useClientsData.ts',
];

const removedSymbols = [
  'InteractiveIcon',
  'AppLinearGradient',
  'MobileProfileSheet',
  'SiteMovementModal',
  'RunningLogDayGroup',
  'MachineDetailSkeleton',
  'PostNotificationFeedModal',
  'SettingsDivider',
  'SettingsRadioOption',
  'SettingsRow',
  'SettingsSwitchRow',
  'SettingsValueRow',
  'useClientsData',
];

check('All 14 dead files deleted with zero remaining imports across codebase', () => {
  for (const rel of removedFiles) {
    assert(!fs.existsSync(path.join(mobileRoot, rel)), `Dead file still exists: ${rel}`);
  }
  const sourceFiles = [
    ...collectSourceFiles(path.join(mobileRoot, 'app')),
    ...collectSourceFiles(path.join(mobileRoot, 'components')),
    ...collectSourceFiles(path.join(mobileRoot, 'lib')),
  ];
  for (const sym of removedSymbols) {
    for (const file of sourceFiles) {
      const content = fs.readFileSync(file, 'utf8');
      assert(
        !content.includes(sym),
        `Stale reference to removed symbol ${sym} in ${path.relative(mobileRoot, file)}`
      );
    }
  }
});

console.log(`\n----------------------------------------------------------------`);
console.log(`  RESULT: ${passed} PASSED / ${failed} FAILED`);
console.log(`================================================================\n`);

process.exit(failed > 0 ? 1 : 0);
