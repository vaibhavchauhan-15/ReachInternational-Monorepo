/**
 * Mobile Menu Overlay & Fast Bottom Navigation Verification Suite
 *
 * Verifies:
 *   1. Legacy MobileMenuDrawer.tsx has been completely removed and has zero references.
 *   2. Synchronous menuStore.ts external store runtime behavior (open, close, toggle, cleanup).
 *   3. MobileMenuOverlay.tsx pre-warmed overlay invariants (zero Modal, zero nested GHRV,
 *      UI-thread Reanimated + scheduleOnRN worklets, lazy ConfirmDialog, min 44px touch targets,
 *      zero raw typography, zero showsVerticalScrollIndicator, OverlayHost + Escape wiring).
 *   4. MobileBottomNav.tsx fast-tap invariants (no Pressable render-callback re-renders,
 *      static Lucide glyphs, preserved navTab haptic contract, stable callbacks).
 *   5. App layout mounting (<MobileMenuOverlay />) and CheckCheck icon registry entry.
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
    } else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) {
      out.push(fullPath);
    }
  }
  return out;
}

function loadMenuStore() {
  const ts = require('typescript');
  const source = readMobileFile('lib/navigation/menuStore.ts');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;

  let hookInvocation = null;
  const mockReact = {
    useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot) {
      hookInvocation = { subscribe, getSnapshot, getServerSnapshot };
      return getSnapshot();
    },
  };

  const moduleObj = { exports: {} };
  const customRequire = (specifier) => {
    if (specifier === 'react') return mockReact;
    throw new Error(`Unexpected import in menuStore.ts: ${specifier}`);
  };

  const fn = new vm.Script(
    `(function(exports, require, module) {\n${transpiled}\n})`,
    { filename: 'menuStore.ts' }
  ).runInThisContext();
  fn(moduleObj.exports, customRequire, moduleObj);

  return {
    store: moduleObj.exports,
    getHookInvocation: () => hookInvocation,
  };
}

console.log('\n============================================================');
console.log('  Mobile Menu Overlay & Fast Trigger Verification Suite');
console.log('============================================================\n');

// ---------------------------------------------------------------------------
// 1. Legacy MobileMenuDrawer Removal
// ---------------------------------------------------------------------------
console.log('1. Checking legacy MobileMenuDrawer complete removal...');

check('MobileMenuDrawer.tsx file no longer exists on disk', () => {
  const legacyPath = path.join(
    mobileRoot,
    'components/navigation/MobileMenuDrawer.tsx'
  );
  assert.equal(fs.existsSync(legacyPath), false, 'Legacy MobileMenuDrawer.tsx still exists');
});

check('Zero references to MobileMenuDrawer across apps/mobile app/components/lib', () => {
  const files = [
    ...collectSourceFiles(path.join(mobileRoot, 'app')),
    ...collectSourceFiles(path.join(mobileRoot, 'components')),
    ...collectSourceFiles(path.join(mobileRoot, 'lib')),
  ];
  const matches = [];
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    if (content.includes('MobileMenuDrawer')) {
      matches.push(path.relative(mobileRoot, file));
    }
  }
  assert.deepEqual(matches, [], `Unexpected MobileMenuDrawer refs: ${matches.join(', ')}`);
});

// ---------------------------------------------------------------------------
// 2. Runtime Verification of Synchronous menuStore.ts
// ---------------------------------------------------------------------------
console.log('\n2. Checking menuStore.ts runtime behavior...');

const { store: menuStore, getHookInvocation } = loadMenuStore();

check('menuStore exports expected API surface and starts closed', () => {
  assert.equal(typeof menuStore.getMenuOpenSnapshot, 'function');
  assert.equal(typeof menuStore.subscribeMenuOpen, 'function');
  assert.equal(typeof menuStore.openMenu, 'function');
  assert.equal(typeof menuStore.closeMenu, 'function');
  assert.equal(typeof menuStore.toggleMenu, 'function');
  assert.equal(typeof menuStore.useIsMenuOpen, 'function');
  assert.equal(typeof menuStore._resetMenuForTesting, 'function');
  menuStore._resetMenuForTesting();
  assert.equal(menuStore.getMenuOpenSnapshot(), false);
});

check('openMenu / closeMenu / toggleMenu notify subscribers cleanly without duplicate fires', () => {
  menuStore._resetMenuForTesting();
  let notifications = 0;
  const unsubscribe = menuStore.subscribeMenuOpen(() => {
    notifications++;
  });

  menuStore.openMenu();
  assert.equal(menuStore.getMenuOpenSnapshot(), true);
  assert.equal(notifications, 1);

  // Repeated openMenu should be idempotent (zero duplicate re-renders)
  menuStore.openMenu();
  assert.equal(menuStore.getMenuOpenSnapshot(), true);
  assert.equal(notifications, 1);

  menuStore.toggleMenu();
  assert.equal(menuStore.getMenuOpenSnapshot(), false);
  assert.equal(notifications, 2);

  // Repeated closeMenu while closed should be idempotent
  menuStore.closeMenu();
  assert.equal(menuStore.getMenuOpenSnapshot(), false);
  assert.equal(notifications, 2);

  menuStore.toggleMenu();
  assert.equal(menuStore.getMenuOpenSnapshot(), true);
  assert.equal(notifications, 3);

  unsubscribe();
  menuStore.closeMenu();
  assert.equal(menuStore.getMenuOpenSnapshot(), false);
  assert.equal(notifications, 3);

  menuStore._resetMenuForTesting();
});

check('useIsMenuOpen delegates to React.useSyncExternalStore with snapshot callbacks', () => {
  menuStore._resetMenuForTesting();
  const initial = menuStore.useIsMenuOpen();
  assert.equal(initial, false);
  const hookCall = getHookInvocation();
  assert.ok(hookCall, 'Expected useSyncExternalStore invocation');
  assert.equal(hookCall.subscribe, menuStore.subscribeMenuOpen);
  assert.equal(hookCall.getSnapshot, menuStore.getMenuOpenSnapshot);
  assert.equal(hookCall.getServerSnapshot, menuStore.getMenuOpenSnapshot);
});

// ---------------------------------------------------------------------------
// 3. MobileMenuOverlay.tsx Performance, UI, Accessibility & Guardrails
// ---------------------------------------------------------------------------
console.log('\n3. Checking MobileMenuOverlay.tsx architecture & invariants...');

const overlaySrc = readMobileFile('components/navigation/MobileMenuOverlay.tsx');
const navIndexSrc = readMobileFile('components/navigation/index.ts');

check('MobileMenuOverlay is exported from components/navigation/index.ts', () => {
  assert.ok(
    navIndexSrc.includes("export * from './MobileMenuOverlay'"),
    'Missing export in components/navigation/index.ts'
  );
});

check('No Modal, nested GestureHandlerRootView, or legacy Drawer inside MobileMenuOverlay', () => {
  const codeOnly = overlaySrc
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
  const rnImportMatch = codeOnly.match(/import\s*\{([^}]*)\}\s*from\s*['"]react-native['"]/);
  assert.equal(
    Boolean(rnImportMatch && /\bModal\b/.test(rnImportMatch[1])) ||
      /<Modal[\s>\/]/.test(codeOnly),
    false,
    'Must not import or render RN <Modal>'
  );
  assert.equal(
    /<GestureHandlerRootView[\s>]/.test(codeOnly),
    false,
    'Must not nest GestureHandlerRootView'
  );
  assert.equal(
    /<Drawer[\s>]/.test(codeOnly),
    false,
    'Must not wrap in Drawer'
  );
});

check('Uses deferred 1-frame pre-warmed mount and non-blocking dormant props', () => {
  assert.ok(overlaySrc.includes('requestAnimationFrame'), 'Missing requestAnimationFrame pre-warm');
  assert.ok(overlaySrc.includes('cancelAnimationFrame'), 'Missing cancelAnimationFrame cleanup');
  assert.ok(
    overlaySrc.includes("pointerEvents={isOpen ? 'auto' : 'none'}"),
    'Overlay root must block touches only when open'
  );
  assert.ok(
    overlaySrc.includes('accessibilityElementsHidden={!isOpen}'),
    'Hidden overlay should set accessibilityElementsHidden'
  );
  assert.ok(
    overlaySrc.includes("elevation: isOpen ? 24 : 0"),
    'Android elevation must drop to 0 when overlay is dormant'
  );
});

check('Uses GPU-composited Reanimated animations, ReduceMotion.System, and scheduleOnRN', () => {
  assert.ok(overlaySrc.includes('withTiming'), 'Expected crisp withTiming transition');
  assert.ok(overlaySrc.includes('Gesture.Pan()'), 'Expected swipe-down Gesture.Pan dismiss');
  assert.ok(overlaySrc.includes('ReduceMotion.System'), 'Must respect ReduceMotion.System');
  assert.ok(
    overlaySrc.includes("from 'react-native-worklets'") && overlaySrc.includes('scheduleOnRN'),
    'Must use scheduleOnRN from react-native-worklets'
  );
  assert.equal(overlaySrc.includes('runOnJS'), false, 'Do not use deprecated runOnJS');
});

check('Registers with OverlayHostProvider and supports Web Escape dismissal', () => {
  assert.ok(overlaySrc.includes('useOverlayHost'), 'Must register with OverlayHostProvider');
  assert.ok(overlaySrc.includes('registerOverlay'), 'Missing registerOverlay call');
  assert.ok(overlaySrc.includes("e.key === 'Escape'"), 'Missing Web Escape dismiss handler');
});

check('Mounts ConfirmDialog lazily only when Sign Out confirmation is requested', () => {
  assert.ok(
    overlaySrc.includes('showLogoutConfirm ? (') && overlaySrc.includes('<ConfirmDialog'),
    'ConfirmDialog should be lazily mounted when showLogoutConfirm is true'
  );
});

check('Uses RBAC navigation manifest, static Lucide glyphs, and theme toggle parity', () => {
  assert.ok(overlaySrc.includes('getNavForRole'), 'Must derive menu items from getNavForRole');
  assert.ok(overlaySrc.includes('labelFor'), 'Must use role-aware labelFor');
  assert.ok(overlaySrc.includes('getIconDescriptor'), 'Must resolve static icons via getIconDescriptor');
  assert.equal(
    overlaySrc.includes('CanonicalIcon'),
    false,
    'Avoid heavy per-row CanonicalIcon state/pulse overhead inside overlay'
  );
  assert.ok(
    overlaySrc.includes('setMode(') && overlaySrc.includes('haptics.toggle('),
    'Must provide fast theme toggle'
  );
  assert.ok(overlaySrc.includes("'/profile'"), 'Must link profile header to /profile');
});

check('Enforces >=44px touch targets, zero showsVerticalScrollIndicator, zero raw typography', () => {
  assert.equal(
    overlaySrc.includes('showsVerticalScrollIndicator'),
    false,
    'Forbidden showsVerticalScrollIndicator literal present'
  );
  assert.equal(
    /\b(fontSize|fontFamily|fontWeight|lineHeight|letterSpacing)\s*:/.test(overlaySrc),
    false,
    'Raw typography properties forbidden outside Text.tsx'
  );
  assert.ok(overlaySrc.includes('minHeight: 44'), 'Must enforce >=44px minimum touch targets');
  assert.ok(overlaySrc.includes('minWidth: 44'), 'Icon buttons must enforce >=44px width');
});

// ---------------------------------------------------------------------------
// 4. MobileBottomNav.tsx Fast-Response Invariants
// ---------------------------------------------------------------------------
console.log('\n4. Checking MobileBottomNav.tsx fast-tap invariants...');

const bottomNavSrc = readMobileFile('components/navigation/MobileBottomNav.tsx');

check('MobileBottomNav delegates Menu open state to external menuStore', () => {
  assert.ok(bottomNavSrc.includes('useIsMenuOpen'), 'Missing useIsMenuOpen subscription');
  assert.ok(bottomNavSrc.includes('toggleMenu'), 'Missing toggleMenu call');
  assert.ok(bottomNavSrc.includes('closeMenu'), 'Missing closeMenu on tab switch');
  assert.equal(bottomNavSrc.includes('MobileMenuDrawer'), false, 'Legacy MobileMenuDrawer ref');
});

check('MobileBottomNav avoids render-callback re-renders and MenuCloseMorph overhead', () => {
  assert.equal(
    /children=\{\s*\(\s*\{\s*pressed\s*\}/.test(bottomNavSrc),
    false,
    'Avoid Pressable render callback ({ pressed }) => to prevent extra JS re-renders'
  );
  assert.ok(bottomNavSrc.includes('usePressProgress'), 'Should drive tap highlight via usePressProgress');
  assert.equal(
    bottomNavSrc.includes('CanonicalIcon') || bottomNavSrc.includes('MenuCloseMorph'),
    false,
    'Avoid morphing SVG animations on bottom nav taps'
  );
  assert.ok(
    bottomNavSrc.includes('getIconDescriptor') && bottomNavSrc.includes('?.Static'),
    'Must render static Lucide glyph directly'
  );
  assert.ok(bottomNavSrc.includes('useCallback'), 'Must stabilize tab selection callback for memo');
});

check('MobileBottomNav preserves Canonical Pressable + navTab haptic contract', () => {
  assert.ok(bottomNavSrc.includes("from '../ui/touch/Pressable'"));
  assert.ok(bottomNavSrc.includes('variant="navTab"'));
  assert.ok(bottomNavSrc.includes('if (!isActive'));
});

check('MobileBottomNav contains zero raw typography properties', () => {
  assert.equal(
    /\b(fontSize|fontFamily|fontWeight|lineHeight|letterSpacing)\s*:/.test(bottomNavSrc),
    false,
    'Raw typography properties found in MobileBottomNav.tsx'
  );
});

// ---------------------------------------------------------------------------
// 5. Layout Mount & Icon Registry Completeness
// ---------------------------------------------------------------------------
console.log('\n5. Checking App layout mounting & CheckCheck icon registration...');

const appLayoutSrc = readMobileFile('app/(app)/_layout.tsx');
const iconRegistrySrc = readMobileFile('components/ui/icon/registry.ts');
const iconsSrc = readMobileFile('components/ui/icon/icons.ts');

check('(app)/_layout.tsx mounts MobileMenuOverlay in main tree and ErrorBoundary', () => {
  const occurrences = appLayoutSrc.match(/<MobileMenuOverlay\s*\/>/g) || [];
  assert.equal(
    occurrences.length,
    2,
    `Expected <MobileMenuOverlay /> mounted in both ErrorBoundary and AppLayout (found ${occurrences.length})`
  );
});

check('icon registry registers check-check / CheckCheck for Approvals nav item', () => {
  assert.ok(iconRegistrySrc.includes("'check-check'"), "Missing 'check-check' key in registry.ts");
  assert.ok(iconRegistrySrc.includes('CheckCheck'), 'Missing CheckCheck glyph in registry.ts');
  assert.ok(
    iconsSrc.includes("export const CheckCheck = createIconComponent('check-check')"),
    'Missing CheckCheck export in icons.ts'
  );
});

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------
console.log('\n------------------------------------------------------------');
console.log(`  Menu Overlay Suite Results: ${passed}/${passed + failed} passed`);
console.log('------------------------------------------------------------\n');

process.exit(failed > 0 ? 1 : 0);
