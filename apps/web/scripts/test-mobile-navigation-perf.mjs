/**
 * Web Mobile-Only (< 768px) Fast Page Switching & Smooth Motion Verification Suite
 *
 * Verifies:
 *   1. mobileTransitionStore.ts VM runtime behavior (peer tab-left/tab-right, forward push,
 *      back pop, debounced 85ms progress bar, commit cleanup).
 *   2. mobileScrollChromeStore.ts VM runtime behavior (directional hysteresis thresholds,
 *      DOM data-mobile-chrome="collapsed" synchronization, lock/unlock guards, route reset).
 *   3. MobileRouteTransitionShell, AppSidebar, AppShellClient, MobilePageHeader, BottomNav,
 *      MobileMenuOverlay, ScrollCloud, PullToRefresh, and globals.css desktop-isolation &
 *      GPU-compositor invariants.
 *   4. App Router loading.tsx instant-navigation boundary coverage across all (app) routes.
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

function transpileTsFile(relPath, customRequire, extraGlobals = {}) {
  const ts = require("typescript");
  const source = readWebFile(relPath);
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;

  const moduleObj = { exports: {} };
  const context = {
    module: moduleObj,
    exports: moduleObj.exports,
    require: customRequire,
    setTimeout,
    clearTimeout,
    Date,
    Math,
    ...extraGlobals,
  };
  vm.runInNewContext(transpiled, context, { filename: relPath });
  return moduleObj.exports;
}

function loadMobileTransitionStore() {
  const permissionsSource = fs.readFileSync(
    path.join(repoRoot, "packages/permissions/src/navigation.ts"),
    "utf8"
  );
  // Extract NAV_ITEMS href order lightly for rank classification
  const navHrefs = [...permissionsSource.matchAll(/href:\s*["']([^"']+)["']/g)].map((m) => ({
    href: m[1],
  }));

  const navSource = readWebFile("lib/navigation.ts");
  const ts = require("typescript");
  const navExports = (() => {
    const mod = { exports: {} };
    vm.runInNewContext(
      ts.transpileModule(navSource, {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2020,
          esModuleInterop: true,
        },
      }).outputText,
      { module: mod, exports: mod.exports, window: undefined },
      { filename: "lib/navigation.ts" }
    );
    return mod.exports;
  })();

  const mockReact = {
    useSyncExternalStore(_sub, getSnap) {
      return getSnap();
    },
  };

  return transpileTsFile(
    "lib/navigation/mobileTransitionStore.ts",
    (specifier) => {
      if (specifier === "react") return mockReact;
      if (specifier === "@reachinternational/permissions") return { NAV_ITEMS: navHrefs };
      if (specifier === "@/lib/navigation") return navExports;
      throw new Error(`Unexpected import in mobileTransitionStore.ts: ${specifier}`);
    },
    { window: undefined }
  );
}

function loadMobileScrollChromeStore() {
  const attrs = new Map();
  const mockDoc = {
    documentElement: {
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
      getAttribute(k) {
        return attrs.get(k) ?? null;
      },
    },
  };

  const store = transpileTsFile(
    "lib/navigation/mobileScrollChromeStore.ts",
    (specifier) => {
      throw new Error(`Unexpected import in mobileScrollChromeStore.ts: ${specifier}`);
    },
    { document: mockDoc }
  );

  return { store, attrs };
}

console.log("\n=================================================================");
console.log("  Web Mobile-Only Navigation Speed & Transition Verification");
console.log("=================================================================\n");

// ---------------------------------------------------------------------------
// 1. mobileTransitionStore VM Tests
// ---------------------------------------------------------------------------
console.log("1. Checking mobileTransitionStore runtime classification & timing...");

check("Classifies forward drill-down, back return, and ordered peer tab glides accurately", () => {
  const store = loadMobileTransitionStore();
  store._resetMobileTransitionForTesting("/dashboard");

  assert.equal(store.classifyMobileRouteDirection("/machines", "/machines/123"), "forward");
  assert.equal(store.classifyMobileRouteDirection("/settings", "/settings/account"), "forward");
  assert.equal(store.classifyMobileRouteDirection("/machines/123", "/machines"), "back");
  assert.equal(store.classifyMobileRouteDirection("/settings/account", "/settings"), "back");
  assert.equal(store.classifyMobileRouteDirection("/dashboard", "/machines"), "tab-left");
  assert.equal(store.classifyMobileRouteDirection("/machines", "/dashboard"), "tab-right");
  assert.equal(store.classifyMobileRouteDirection("/dashboard", "/dashboard/logs"), "forward");
  assert.equal(store.classifyMobileRouteDirection("/dashboard/logs", "/dashboard"), "back");
  assert.equal(
    store.classifyMobileRouteDirection("/dashboard", "/settings", "back"),
    "back"
  );
});

check("markMobileNavIntent -> fast commit skips bar flash; delayed intent shows progress; commit advances sequence", async () => {
  const store = loadMobileTransitionStore();
  store._resetMobileTransitionForTesting("/dashboard");

  store.markMobileNavIntent("/machines");
  assert.equal(store.getMobileNavSnapshot().isNavigating, true);
  assert.equal(store.getMobileNavSnapshot().showProgressBar, false, "Must debounce 85ms");

  // Fast commit clears timer before 85ms
  const committed = store.commitMobileRouteChange("/machines");
  assert.equal(committed.sequence, 1);
  assert.equal(committed.direction, "tab-left");
  assert.equal(committed.isNavigating, false);
  assert.equal(committed.showProgressBar, false);

  // Explicit Back or push beyond 90ms shows progress bar and settles on commit
  store.markMobileNavIntent("/machines/abc-1", "forward");
  await new Promise((r) => setTimeout(r, 110));
  assert.equal(store.getMobileNavSnapshot().showProgressBar, true);
  const pushed = store.commitMobileRouteChange("/machines/abc-1");
  assert.equal(pushed.sequence, 2);
  assert.equal(pushed.direction, "forward");
  assert.equal(pushed.showProgressBar, false);

  store._resetMobileTransitionForTesting();
});

// ---------------------------------------------------------------------------
// 2. mobileScrollChromeStore VM Tests
// ---------------------------------------------------------------------------
console.log("\n2. Checking mobileScrollChromeStore hysteresis & lock behavior...");

check("Collapses only after down delta past 48px, reveals on up delta or top return, respects locks", () => {
  const { store, attrs } = loadMobileScrollChromeStore();
  store._resetMobileScrollChromeForTesting();
  assert.equal(store.isMobileScrollChromeCollapsed(), false);

  // Near top never collapses
  assert.equal(store.handleMobileScrollPosition(10), false);
  assert.equal(store.handleMobileScrollPosition(30), false);

  // Down past HIDE_MIN_Y (48) + HIDE_DELTA (14) -> collapses
  assert.equal(store.handleMobileScrollPosition(50), true);
  assert.equal(attrs.get("data-mobile-chrome"), "collapsed");

  // Micro jitter upward (< 10px) stays collapsed
  assert.equal(store.handleMobileScrollPosition(44), true);

  // Intentional upward scroll (>= 10px accum from reversal) -> reveals
  assert.equal(store.handleMobileScrollPosition(39), false);
  assert.equal(attrs.get("data-mobile-chrome"), undefined);

  // Re-collapse incrementally (dy = +6 under HIDE_DELTA 14, then +15 -> collapses), then lock forces reveal
  assert.equal(store.handleMobileScrollPosition(45), false);
  assert.equal(store.handleMobileScrollPosition(60), true);
  store.lockMobileScrollChrome("mobile-menu");
  assert.equal(store.isMobileScrollChromeCollapsed(), false);
  assert.equal(attrs.get("data-mobile-chrome"), undefined);
  store.unlockMobileScrollChrome("mobile-menu");
  store.resetMobileScrollChromeSample();
});

check("Enforces 48px minimum overflow guard and bottom rubber-band overscroll clamping", () => {
  const { store, attrs } = loadMobileScrollChromeStore();
  store._resetMobileScrollChromeForTesting();

  // Short page (740px inside 720px viewport -> 20px maxScroll < 48px) must never collapse
  assert.equal(
    store.handleMobileScrollPosition(10, { contentHeight: 740, viewportHeight: 720 }),
    false
  );
  assert.equal(
    store.handleMobileScrollPosition(20, { contentHeight: 740, viewportHeight: 720 }),
    false
  );
  assert.equal(attrs.get("data-mobile-chrome"), undefined);

  // Scrollable page (1600px in 800px viewport -> 800px maxScroll) collapses normally
  store.resetMobileScrollChromeSample();
  assert.equal(
    store.handleMobileScrollPosition(10, { contentHeight: 1600, viewportHeight: 800 }),
    false
  );
  assert.equal(
    store.handleMobileScrollPosition(790, { contentHeight: 1600, viewportHeight: 800 }),
    true
  );

  // Overshooting bottom (> 800) and rubber-banding back must NOT phantom-reveal header/nav
  assert.equal(
    store.handleMobileScrollPosition(840, { contentHeight: 1600, viewportHeight: 800 }),
    true
  );
  assert.equal(
    store.handleMobileScrollPosition(810, { contentHeight: 1600, viewportHeight: 800 }),
    true
  );
  assert.equal(
    store.handleMobileScrollPosition(800, { contentHeight: 1600, viewportHeight: 800 }),
    true
  );

  // Intentional upward scroll (>= 10px inside valid scroll bounds) reveals chrome cleanly
  assert.equal(
    store.handleMobileScrollPosition(785, { contentHeight: 1600, viewportHeight: 800 }),
    false
  );

  // Shrinking content height below 48px overflow forces reveal if collapsed
  assert.equal(
    store.handleMobileScrollPosition(80, { contentHeight: 1600, viewportHeight: 800 }),
    false
  );
  assert.equal(
    store.handleMobileScrollPosition(120, { contentHeight: 1600, viewportHeight: 800 }),
    true
  );
  assert.equal(
    store.handleMobileScrollPosition(30, { contentHeight: 820, viewportHeight: 800 }),
    false
  );
  store.resetMobileScrollChromeSample();
});

// ---------------------------------------------------------------------------
// 3. Architecture, GPU Compositor & Desktop-Zero-Impact Invariants
// ---------------------------------------------------------------------------
console.log("\n3. Checking component & CSS desktop isolation + optimization invariants...");

const transitionShellSrc = readWebFile("components/navigation/MobileRouteTransitionShell.tsx");
const globalsSrc = readWebFile("app/globals.css");
const shellClientSrc = readWebFile("components/layout/AppShellClient.tsx");
const sidebarSrc = readWebFile("components/layout/AppSidebar.tsx");
const headerSrc = readWebFile("components/layout/MobilePageHeader.tsx");
const bellSrc = readWebFile("components/notifications/NotificationBell.tsx");
const bottomNavSrc = readWebFile("components/navigation/BottomNav.tsx");
const scrollCloudSrc = readWebFile("components/ui/ScrollCloud.tsx");
const ptrSrc = readWebFile("components/ui/PullToRefresh.tsx");
const userDetailSrc = readWebFile("app/(app)/users/[id]/UserDetailClient.tsx");

check("MobileRouteTransitionShell is strictly passthrough on SSR & desktop and wires swipe-back on mobile", () => {
  assert.ok(transitionShellSrc.includes("useIsMobileViewport()"));
  assert.ok(transitionShellSrc.includes("if (!isMobileViewport) {\n    return <>{children}</>;") ||
    transitionShellSrc.includes("if (!isMobileViewport) {\r\n    return <>{children}</>;"));
  assert.ok(transitionShellSrc.includes("popPreviousAppRoute"));
  assert.ok(transitionShellSrc.includes("handleClickCapture"));
  assert.ok(transitionShellSrc.includes("EDGE_SWIPE_ZONE_PX"));
  assert.ok(transitionShellSrc.includes("contentHeight"));
  assert.ok(transitionShellSrc.includes("viewportHeight"));
});

check("AppShellClient mounts MobileRouteTransitionShell and AppSidebar skips hidden DOM on < 768px", () => {
  assert.ok(shellClientSrc.includes("<MobileRouteTransitionShell>"));
  assert.ok(sidebarSrc.includes("useIsMobileViewport()"));
  assert.ok(sidebarSrc.includes("if (isMobileViewport) {\n    return null;") ||
    sidebarSrc.includes("if (isMobileViewport) {\r\n    return null;"));
});

check("MobilePageHeader & NotificationBell use lightweight circular hairline pills, matchMedia, 44px targets & RBAC", () => {
  assert.equal(headerSrc.includes("@/components/ui/animated-icons"), false);
  assert.equal(headerSrc.includes("shadow-xs"), false);
  assert.ok(headerSrc.includes('from "lucide-react"'));
  assert.ok(headerSrc.includes("next/dynamic"));
  assert.ok(headerSrc.includes("isMobileViewport"));
  assert.ok(headerSrc.includes("<NotificationBell mobileCompact />"));
  assert.ok(headerSrc.includes("min-h-[44px] min-w-[44px]"));
  assert.ok(headerSrc.includes("h-[34px] w-[34px] rounded-full border border-[var(--color-hairline)]"));
  assert.ok(headerSrc.includes('data-mobile-chrome-header="true"'));
  assert.ok(headerSrc.includes("hasMachineCapability(userRole, MACHINE_CAPABILITIES."));
  assert.ok(headerSrc.includes("mobile-nav-progress-bar"));

  assert.ok(bellSrc.includes('matchMedia("(min-width: 1024px)")'));
  assert.ok(bellSrc.includes("mobileCompact"));
  assert.ok(bellSrc.includes("lockMobileScrollChrome"));
});

check("BottomNav wires pill active states, ScrollChrome, prefetch={true}, useLinkStatus & mobile-only focus guard", () => {
  assert.ok(bottomNavSrc.includes('data-mobile-chrome-nav="true"'));
  assert.ok(bottomNavSrc.includes("prefetch={true}"));
  assert.ok(bottomNavSrc.includes("useLinkStatus"));
  assert.ok(bottomNavSrc.includes("LinkTabPill"));
  assert.ok(bottomNavSrc.includes("useIsMobileViewport"));
  assert.equal(bottomNavSrc.includes("TabPendingDot"), false);
  assert.equal(bottomNavSrc.includes("h-1 w-1 rounded-full"), false);
  assert.ok(bottomNavSrc.includes("h-[28px] w-[48px] rounded-full"));
  assert.ok(bottomNavSrc.includes("markMobileNavIntent"));
  assert.equal(bottomNavSrc.includes("transition-all"), false);
});

check("ScrollCloud & PullToRefresh eliminate per-frame React state updates & listener thrashing", () => {
  assert.equal(scrollCloudSrc.includes("useState"), false, "ScrollCloud must mutate DOM ref directly");
  assert.ok(scrollCloudSrc.includes("cloudRef.current"));
  assert.equal(ptrSrc.includes("setPullDistance"), false, "PullToRefresh must not setState pullDistance per drag pixel");
  assert.ok(ptrSrc.includes("pullDistanceRef"));
  assert.ok(ptrSrc.includes("useMemo("));
});

check("globals.css & sticky sub-headers sync --mobile-chrome-h and GPU keyboard hide inside @media (max-width: 767px)", () => {
  const mediaStart = globalsSrc.indexOf("@media (max-width: 767px)");
  assert.ok(mediaStart !== -1);
  const mediaEnd = globalsSrc.indexOf("Mobile Viewport Typography Scale", mediaStart);
  assert.ok(mediaEnd > mediaStart);
  const mobileBlock = globalsSrc.slice(mediaStart, mediaEnd);
  assert.ok(mobileBlock.includes("--mobile-chrome-h: 48px;"));
  assert.ok(mobileBlock.includes("--mobile-chrome-h: 0px;"));
  assert.ok(mobileBlock.includes('data-mobile-chrome="collapsed"'));
  assert.ok(mobileBlock.includes("@keyframes mobileRouteEnterForward"));
  assert.ok(mobileBlock.includes("@keyframes mobileRouteEnterBack"));
  assert.ok(mobileBlock.includes("@keyframes mobileRouteEnterTabLeft"));
  assert.ok(mobileBlock.includes("@keyframes mobileRouteEnterTabRight"));
  assert.ok(mobileBlock.includes("mobile-nav-progress-bar"));
  assert.ok(globalsSrc.includes('html[data-nav-hidden] nav[aria-label="Primary"] {\n  transform: translate3d(0, 100%, 0);') ||
    globalsSrc.includes('html[data-nav-hidden] nav[aria-label="Primary"] {\r\n  transform: translate3d(0, 100%, 0);'));
  assert.ok(userDetailSrc.includes("top-[var(--mobile-chrome-h,48px)]"));
  assert.ok(userDetailSrc.includes("md:top-0"));
});

check("Legacy dead components & hooks are cleanly deleted from apps/web", () => {
  const removedFiles = [
    "app/actions/categories.ts",
    "components/clients/ClientDetailModal.tsx",
    "components/clients/ClientsToolbar.tsx",
    "components/documents/DocumentUploadSection.tsx",
    "components/layout/GlobalCreateModal.tsx",
    "components/layout/Navbar.tsx",
    "components/layout/PublicNavbar.tsx",
    "components/machines/MachineCategoryModal.tsx",
    "components/machines/OperatorShiftRosterEditor.tsx",
    "components/motion/SplitWords.tsx",
    "components/spectrumui/notification-bell.tsx",
    "components/ui/empty-icons.tsx",
    "lib/hooks/useUrlListQuery.ts",
    "lib/queries/categories.ts",
    "lib/queries/dashboard.ts",
  ];
  for (const rel of removedFiles) {
    assert.equal(fs.existsSync(path.join(webRoot, rel)), false, `Expected ${rel} to remain deleted`);
  }
});

// ---------------------------------------------------------------------------
// 4. App Router loading.tsx Coverage Check
// ---------------------------------------------------------------------------
console.log("\n4. Checking loading.tsx instant-navigation coverage across apps/web/app/(app)...");

check("Every protected route under app/(app) resolves a loading.tsx boundary in its segment or parent segment", () => {
  const appRoot = path.join(webRoot, "app/(app)");
  const pageFiles = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === "page.tsx") pageFiles.push(full);
    }
  }
  walk(appRoot);
  assert.ok(pageFiles.length >= 35);

  const uncovered = [];
  for (const pageFile of pageFiles) {
    let dir = path.dirname(pageFile);
    let found = false;
    while (dir.startsWith(appRoot)) {
      if (fs.existsSync(path.join(dir, "loading.tsx"))) {
        found = true;
        break;
      }
      if (dir === appRoot) break;
      dir = path.dirname(dir);
    }
    if (!found) {
      uncovered.push(path.relative(appRoot, pageFile));
    }
  }
  assert.deepEqual(uncovered, [], `Routes missing loading.tsx boundary: ${uncovered.join(", ")}`);
});

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------
console.log("\n-----------------------------------------------------------------");
console.log(`  Web Mobile Navigation & Transition Results: ${passed}/${passed + failed} passed`);
console.log("-----------------------------------------------------------------\n");

process.exit(failed > 0 ? 1 : 0);
