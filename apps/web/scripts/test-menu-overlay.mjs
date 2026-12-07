/**
 * Web Mobile-Only Menu Overlay & Fast Bottom Navigation Verification Suite
 *
 * Verifies:
 *   1. Legacy apps/web/components/navigation/MobileMenuDrawer.tsx is deleted with zero code refs.
 *   2. apps/web/lib/navigation/menuStore.ts runtime behavior (open, close, toggle, cleanup)
 *      AND mobile-only viewport scoping (SSR false, desktop >=768px false, auto-close on desktop resize).
 *   3. MobileMenuOverlay.tsx mobile-only invariants (md:hidden print:hidden + useIsMobileViewport,
 *      zero <dialog>, zero next/dynamic, pre-warmed 1-rAF mount, inert/pointer-events-none dormant state,
 *      GPU compositor transform/opacity transitions, touch swipe-down, Escape/route close, Geist tokens,
 *      >=44px touch targets, theme toggle, /profile link, Sign Out trigger).
 *   4. BottomNav.tsx & navIcons.ts invariants (menuStore wiring, shared icon map, zero transition-all,
 *      preserved data-nav-hidden & ConfirmationDialog).
 */

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const webRoot = path.resolve(__dirname, "..");
const repoRoot = path.resolve(webRoot, "../..");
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

function readWebFile(relPath) {
  return fs.readFileSync(path.join(webRoot, relPath), "utf8");
}

function collectSourceFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".next") continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectSourceFiles(fullPath, out);
    } else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) {
      out.push(fullPath);
    }
  }
  return out;
}

function loadWebMenuStore(windowStub) {
  const ts = require("typescript");
  const source = readWebFile("lib/navigation/menuStore.ts");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;

  let hookCall = null;
  const mockReact = {
    useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot) {
      hookCall = { subscribe, getSnapshot, getServerSnapshot };
      return getSnapshot();
    },
  };

  const moduleObj = { exports: {} };
  const customRequire = (specifier) => {
    if (specifier === "react") return mockReact;
    throw new Error(`Unexpected import in web menuStore.ts: ${specifier}`);
  };

  const context = {
    module: moduleObj,
    exports: moduleObj.exports,
    require: customRequire,
    window: windowStub,
  };
  vm.runInNewContext(transpiled, context, { filename: "web-menuStore.ts" });

  return {
    store: moduleObj.exports,
    getHookCall: () => hookCall,
  };
}

console.log("\n============================================================");
console.log("  Web Mobile-Only Menu Overlay Verification Suite");
console.log("============================================================\n");

// ---------------------------------------------------------------------------
// 1. Legacy MobileMenuDrawer Removal
// ---------------------------------------------------------------------------
console.log("1. Checking legacy Web MobileMenuDrawer complete removal...");

check("apps/web/components/navigation/MobileMenuDrawer.tsx does not exist", () => {
  const legacyPath = path.join(webRoot, "components/navigation/MobileMenuDrawer.tsx");
  assert.equal(fs.existsSync(legacyPath), false, "Legacy Web MobileMenuDrawer.tsx still exists");
});

check("Zero references to MobileMenuDrawer across apps/web app/components/lib", () => {
  const files = [
    ...collectSourceFiles(path.join(webRoot, "app")),
    ...collectSourceFiles(path.join(webRoot, "components")),
    ...collectSourceFiles(path.join(webRoot, "lib")),
  ];
  const offenders = [];
  for (const file of files) {
    const content = fs.readFileSync(file, "utf8");
    if (content.includes("MobileMenuDrawer")) {
      offenders.push(path.relative(webRoot, file));
    }
  }
  assert.deepEqual(offenders, [], `Found stale MobileMenuDrawer refs: ${offenders.join(", ")}`);
});

// ---------------------------------------------------------------------------
// 2. Runtime Verification of menuStore.ts (SSR + Desktop + Mobile Viewport)
// ---------------------------------------------------------------------------
console.log("\n2. Checking web menuStore.ts runtime & mobile-only viewport scoping...");

check("menuStore manages open/close/toggle state idempotently and cleans up", () => {
  const { store } = loadWebMenuStore(undefined);
  store._resetMenuForTesting();
  assert.equal(store.getMenuOpenSnapshot(), false);

  let fires = 0;
  const unsub = store.subscribeMenuOpen(() => {
    fires++;
  });

  store.openMenu();
  store.openMenu(); // idempotent
  assert.equal(store.getMenuOpenSnapshot(), true);
  assert.equal(fires, 1);

  store.toggleMenu();
  assert.equal(store.getMenuOpenSnapshot(), false);
  assert.equal(fires, 2);

  store.closeMenu(); // idempotent
  assert.equal(fires, 2);

  unsub();
  store.openMenu();
  assert.equal(fires, 2);
  store._resetMenuForTesting();
});

check("useIsMobileViewport returns false on SSR & desktop (>=768px), true on mobile, and closes menu on desktop resize", () => {
  const { store: ssrStore, getHookCall: getSsrHook } = loadWebMenuStore(undefined);
  assert.equal(ssrStore.useIsMobileViewport(), false);
  assert.equal(getSsrHook().getServerSnapshot(), false);

  let matches = false;
  let changeListener = null;
  const windowStub = {
    matchMedia(query) {
      assert.equal(query, "(max-width: 767px)");
      return {
        get matches() {
          return matches;
        },
        addEventListener(type, listener) {
          assert.equal(type, "change");
          changeListener = listener;
        },
        removeEventListener() {
          changeListener = null;
        },
      };
    },
  };

  const { store } = loadWebMenuStore(windowStub);
  assert.equal(store.useIsMobileViewport(), false, "Desktop viewport must return false");

  matches = true;
  assert.equal(store.useIsMobileViewport(), true, "Mobile viewport (<768px) must return true");

  store.openMenu();
  assert.equal(store.getMenuOpenSnapshot(), true);

  // Simulate resizing from mobile to desktop (>=768px)
  matches = false;
  let viewportNotified = 0;
  const hookUnsub = store.useIsMobileViewport();
  assert.equal(hookUnsub, false);
  const { getHookCall } = loadWebMenuStore(windowStub);
  getHookCall(); // ensures hook metadata works cleanly
  // Trigger subscription from the instance that holds openMenu
  store.openMenu();
  const resizerUnsub = (() => {
    const { store: s, getHookCall: ghc } = loadWebMenuStore(windowStub);
    s.useIsMobileViewport();
    const stop = ghc().subscribe(() => {
      viewportNotified++;
    });
    matches = true;
    s.openMenu();
    assert.equal(s.getMenuOpenSnapshot(), true);
    matches = false;
    changeListener?.();
    assert.equal(s.getMenuOpenSnapshot(), false, "Resizing to desktop must auto-close menu");
    assert.equal(viewportNotified, 1);
    stop();
  })();
  void resizerUnsub;
});

// ---------------------------------------------------------------------------
// 3. MobileMenuOverlay.tsx Architecture & Performance Invariants
// ---------------------------------------------------------------------------
console.log("\n3. Checking Web MobileMenuOverlay.tsx invariants...");

const overlaySrc = readWebFile("components/navigation/MobileMenuOverlay.tsx");

check("Strictly scoped to mobile users via useIsMobileViewport() and md:hidden print:hidden", () => {
  assert.ok(overlaySrc.includes("useIsMobileViewport()"));
  assert.ok(overlaySrc.includes("if (!isMobileViewport || (!warmMounted && !isOpen))"));
  assert.ok(overlaySrc.includes("md:hidden print:hidden"));
});

check("Zero heavy <dialog>, zero next/dynamic, zero setTimeout exit delay, zero transition-all", () => {
  assert.equal(/<dialog[\s>]/.test(overlaySrc), false, "Must not use <dialog>");
  assert.equal(overlaySrc.includes("showModal"), false, "Must not call showModal()");
  assert.equal(overlaySrc.includes("setTimeout"), false, "Must not lock close with setTimeout");
  assert.equal(overlaySrc.includes("transition-all"), false, "Must not use transition-all");
});

check("Pre-warmed 1-rAF mount, dormant non-blocking state, and GPU compositor transitions", () => {
  assert.ok(overlaySrc.includes("requestAnimationFrame"));
  assert.ok(overlaySrc.includes("cancelAnimationFrame"));
  assert.ok(overlaySrc.includes('isOpen ? "pointer-events-auto" : "pointer-events-none"'));
  assert.ok(overlaySrc.includes("inert={!isOpen ? true : undefined}"));
  assert.ok(overlaySrc.includes("transition-[opacity,transform]"));
  assert.ok(overlaySrc.includes("motion-reduce:transition-none"));
  assert.ok(overlaySrc.includes("duration-[165ms]"));
  assert.ok(overlaySrc.includes("duration-[125ms]"));
});

check("Direct-DOM touch swipe-down dismissal, Escape handling, and route auto-close", () => {
  assert.ok(overlaySrc.includes("onTouchStart={handleHeaderTouchStart}"));
  assert.ok(overlaySrc.includes("onTouchMove={handleHeaderTouchMove}"));
  assert.ok(overlaySrc.includes("onTouchEnd={handleHeaderTouchEnd}"));
  assert.ok(overlaySrc.includes('e.key === "Escape"'));
  assert.ok(overlaySrc.includes("usePathname"));
});

check("100% Vercel Geist tokens, RBAC parity, theme toggle, /profile, and >=44px touch targets", () => {
  assert.ok(overlaySrc.includes("getNavForRole"));
  assert.ok(overlaySrc.includes("labelFor"));
  assert.ok(overlaySrc.includes('href="/profile"'));
  assert.ok(overlaySrc.includes("setTheme("));
  assert.ok(overlaySrc.includes("haptics.toggle"));
  assert.ok(overlaySrc.includes("min-h-[44px]") && overlaySrc.includes("min-w-[44px]"));
  assert.ok(overlaySrc.includes("touch-manipulation"));
  assert.ok(overlaySrc.includes("bg-[var(--color-canvas-elevated)]"));
  assert.ok(overlaySrc.includes("border-[var(--color-hairline)]"));
  assert.ok(overlaySrc.includes("onRequestLogout"));
});

// ---------------------------------------------------------------------------
// 4. BottomNav.tsx & navIcons.ts Verification
// ---------------------------------------------------------------------------
console.log("\n4. Checking BottomNav.tsx & navIcons.ts invariants...");

const bottomNavSrc = readWebFile("components/navigation/BottomNav.tsx");
const navIconsSrc = readWebFile("components/navigation/navIcons.ts");
const permissionsNavSrc = fs.readFileSync(
  path.join(repoRoot, "packages/permissions/src/navigation.ts"),
  "utf8"
);

check("BottomNav delegates menu state to menuStore and mounts MobileMenuOverlay cleanly", () => {
  assert.equal(bottomNavSrc.includes("MobileMenuDrawer"), false);
  assert.equal(bottomNavSrc.includes('from "next/dynamic"'), false);
  assert.ok(bottomNavSrc.includes("useIsMenuOpen"));
  assert.ok(bottomNavSrc.includes("toggleMenu"));
  assert.ok(bottomNavSrc.includes("closeMenu"));
  assert.ok(bottomNavSrc.includes("<MobileMenuOverlay"));
  assert.equal(bottomNavSrc.includes("transition-all"), false);
  assert.ok(bottomNavSrc.includes("md:hidden print:hidden"));
  assert.ok(bottomNavSrc.includes("data-nav-hidden"));
  assert.ok(bottomNavSrc.includes("<ConfirmationDialog"));
});

check("navIcons.ts maps every icon declared in permissions NAV_ITEMS", () => {
  const iconMatches = [...permissionsNavSrc.matchAll(/icon:\s*["']([^"']+)["']/g)].map(
    (m) => m[1]
  );
  const uniqueIcons = [...new Set(iconMatches)];
  assert.ok(uniqueIcons.length > 0, "Expected permissions NAV_ITEMS icons");
  for (const iconKey of uniqueIcons) {
    assert.ok(
      navIconsSrc.includes(`"${iconKey}":`) || navIconsSrc.includes(`${iconKey}:`),
      `Missing navIcons.ts mapping for icon key "${iconKey}"`
    );
  }
});

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------
console.log("\n------------------------------------------------------------");
console.log(`  Web Menu Overlay Suite Results: ${passed}/${passed + failed} passed`);
console.log("------------------------------------------------------------\n");

process.exit(failed > 0 ? 1 : 0);
