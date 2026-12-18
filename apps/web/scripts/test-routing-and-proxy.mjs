#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(__dirname, "..");

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    console.log(`  \x1b[32m✓\x1b[0m ${name}`);
    passed++;
  } catch (err) {
    console.error(`  \x1b[31m✗\x1b[0m ${name}`);
    console.error(`    ${err instanceof Error ? err.message : String(err)}`);
    failed++;
  }
}

function readWebFile(rel) {
  return fs.readFileSync(path.join(webRoot, rel), "utf8");
}

console.log("\n=================================================================");
console.log("  Web Routing, 404/403, Proxy Fast-Path & Animation Verification");
console.log("=================================================================\n");

// 1. next.config.ts invariants
const nextConfigSrc = readWebFile("next.config.ts");
check("next.config.ts enables authInterrupts and clean single-hop redirects without 2-hop /notification loop", () => {
  assert.ok(nextConfigSrc.includes("authInterrupts: true"));
  assert.equal(nextConfigSrc.includes('destination: "/notifications"'), false);
  assert.ok(nextConfigSrc.includes('source: "/signin"'));
  assert.ok(nextConfigSrc.includes('source: "/account-deletion/guide"'));
  assert.ok(nextConfigSrc.includes('source: "/settings/notifications"'));
  assert.ok(nextConfigSrc.includes('source: "/settings/preferences"'));
  assert.equal(nextConfigSrc.includes('source: "/industries/:slug*"'), true);
  assert.equal(nextConfigSrc.includes("static: 0"), false);
  assert.equal(nextConfigSrc.includes('source: "/_next/static/:path*"'), false);
});

// 2. Dead/redundant route stubs removed & required boundaries present
check("Redundant redirect stubs & confirmed dead files are deleted", () => {
  const removed = [
    "app/signin/page.tsx",
    "app/account-deletion/page.tsx",
    "app/account-deletion/guide/page.tsx",
    "app/(app)/rfq/page.tsx",
    "app/(app)/rfq/loading.tsx",
    "app/(app)/dashboard/logs/page.tsx",
    "app/(app)/dashboard/logs/loading.tsx",
    "app/(app)/hiring/page.tsx",
    "app/(app)/marketing/page.tsx",
    "components/layout/sidebar/MobileSidebarDrawer.tsx",
    "lib/queries/challans.ts",
    "lib/queries/purchase-orders.ts",
    "lib/queries/vendors.ts",
    "lib/queries/reports.ts",
    "app/actions/branches.ts",
    "app/actions/client-detail.ts",
    "app/actions/log-detail.ts",
    "app/(marketing)/careers/preview/[token]/page.tsx",
    "lib/queries/documents.ts",
    "lib/queries/notifications.ts",
    "app/api/signup/register/route.ts",
    "app/actions/equipment-auth.test.ts",
    "app/actions/refresh.ts",
  ];
  for (const rel of removed) {
    assert.equal(fs.existsSync(path.join(webRoot, rel)), false, `Expected ${rel} to be removed`);
  }
  assert.ok(fs.existsSync(path.join(webRoot, "app/(app)/hiring/loading.tsx")));
  assert.ok(fs.existsSync(path.join(webRoot, "app/(app)/marketing/loading.tsx")));
});

check("404 (context-aware root + in-shell), 403 forbidden, and segment error boundaries exist", () => {
  const requiredFiles = [
    "app/not-found.tsx",
    "app/forbidden.tsx",
    "app/(app)/not-found.tsx",
    "app/(app)/forbidden.tsx",
    "app/(app)/approvals/error.tsx",
    "app/(app)/running-logs/error.tsx",
    "app/(app)/hiring/error.tsx",
    "app/(app)/marketing/error.tsx",
    "app/(app)/admin/sales/rfq/error.tsx",
    "app/(app)/profile/error.tsx",
    "app/(app)/settings/error.tsx",
    "app/(app)/clients/[id]/error.tsx",
    "app/(app)/users/[id]/error.tsx",
    "app/(app)/attendance/[userId]/error.tsx",
    "app/(app)/audit/[id]/error.tsx",
    "app/(app)/machines/[...id]/error.tsx",
    "app/(app)/admin/sales/rfq/[id]/loading.tsx",
    "app/(app)/admin/sales/rfq/clients/loading.tsx",
    "app/(app)/admin/sales/rfq/new/loading.tsx",
    "app/(app)/admin/sales/rfq/settings/loading.tsx",
    "app/(app)/hiring/jobs/new/loading.tsx",
    "app/(app)/hiring/jobs/[id]/loading.tsx",
    "app/(app)/hiring/jobs/[id]/edit/loading.tsx",
    "app/(app)/marketing/equipment/[id]/loading.tsx",
    "app/(app)/marketing/equipment/enquiries/loading.tsx",
    "app/(app)/marketing/equipment/new/loading.tsx",
    "app/(app)/marketing/equipment/settings/loading.tsx",
    "app/(marketing)/error.tsx",
  ];
  for (const rel of requiredFiles) {
    assert.ok(fs.existsSync(path.join(webRoot, rel)), `Missing boundary: ${rel}`);
  }

  const rootNotFoundSrc = readWebFile("app/not-found.tsx");
  assert.ok(rootNotFoundSrc.includes("isProtectedRoute(pathname)"));
  assert.ok(rootNotFoundSrc.includes("my-custom-face-container"));
  assert.ok(rootNotFoundSrc.includes("face__eyes"));
  assert.ok(rootNotFoundSrc.includes("Browse Equipment"));
});

// 3. proxy.ts fast-path, leak cleanup, burst cache, and 1-hop redirects
const proxySrc = readWebFile("proxy.ts");
check("proxy.ts clears timeout timer, skips empty-cookie/public auth, and deduplicates prefetch bursts", () => {
  assert.ok(proxySrc.includes("clearTimeout(authTimeoutId)"));
  assert.ok(proxySrc.includes('c.name.startsWith("sb-")'));
  assert.ok(proxySrc.includes("hasSbCookie"));
  assert.ok(proxySrc.includes("needsAuthResolution"));
  assert.ok(proxySrc.includes("hashSupabaseCookies"));
  assert.ok(proxySrc.includes("proxyAuthBurstCache"));
  assert.ok(proxySrc.includes("proxyAuthInFlight"));
  assert.ok(proxySrc.includes('path === "/admin" || path === "/admin/sales"'));
  assert.ok(proxySrc.includes('path === "/dashboard/logs"'));
  assert.ok(proxySrc.includes('path === "/hiring"'));
  assert.ok(proxySrc.includes('path === "/marketing"'));
});

// 4. RBAC & BOLA metadata hardening
check("RBAC & generateMetadata guards enforced on clients, hiring, users, attendance, and rfq", () => {
  const clientsPage = readWebFile("app/(app)/clients/page.tsx");
  const clientDetailPage = readWebFile("app/(app)/clients/[id]/page.tsx");
  const hiringJobPage = readWebFile("app/(app)/hiring/jobs/[id]/page.tsx");
  const userDetailPage = readWebFile("app/(app)/users/[id]/page.tsx");
  const attendanceDetailPage = readWebFile("app/(app)/attendance/[userId]/page.tsx");
  const rfqDetailPage = readWebFile("app/(app)/admin/sales/rfq/[id]/page.tsx");

  assert.ok(clientsPage.includes('"sales"'));
  assert.ok(clientDetailPage.includes('"sales"'));
  assert.ok(clientDetailPage.includes("forbidden()"));
  assert.ok(clientDetailPage.includes("notFound()"));
  assert.ok(clientDetailPage.includes("checkSupervisorClientAccess(clientId, currentUser.id)"));

  assert.ok(hiringJobPage.includes("forbidden()"));
  assert.ok(userDetailPage.includes("notFound()"));
  assert.ok(userDetailPage.includes("forbidden()"));
  assert.ok(attendanceDetailPage.includes("notFound()"));
  assert.ok(rfqDetailPage.includes('["super_admin", "admin", "sales"].includes(currentUser.role)'));
});

// 5. Marketing ISR, trailing slashes, footer anchors, and root bundle scope
check("Static ISR preserved on /request-a-quote, no trailing-slash internal links, QueryClientProvider scoped to (app)", () => {
  const rfqPage = readWebFile("app/(marketing)/request-a-quote/page.tsx");
  const rfqForm = readWebFile("components/rfq/RfqForm.tsx");
  const eqCatchAll = readWebFile("app/(marketing)/equipment/[...slug]/page.tsx");
  const homePage = readWebFile("app/(marketing)/page.tsx");
  const footer = readWebFile("components/marketing/footer/SiteFooter.tsx");
  const hero = readWebFile("components/marketing/hero/HeroSection.tsx");
  const rootLayout = readWebFile("app/layout.tsx");
  const appLayout = readWebFile("app/(app)/layout.tsx");

  assert.equal(rfqPage.includes("await searchParams"), false);
  assert.ok(rfqForm.includes("useSearchParams"));
  assert.ok(rfqForm.includes("<Suspense"));
  assert.equal(eqCatchAll.indexOf("await searchParams") > eqCatchAll.indexOf("if (slug.length === 1)"), true);

  assert.equal(/href=["'`]\/(equipment|request-a-quote|contact|about)\/["'`]/.test(homePage), false);
  assert.equal(/href=["'`]\/(equipment|request-a-quote|contact|about)\/["'`]/.test(footer), false);
  assert.equal(/href=["'`]\/(equipment|request-a-quote|contact|about)\/["'`]/.test(hero), false);
  assert.equal(footer.includes("/equipment#construction"), false);
  assert.ok(footer.includes("/#industry-construction"));

  assert.equal(rootLayout.includes("QueryClientProvider"), false);
  assert.ok(appLayout.includes("QueryClientProvider"));
});

// 6. All existing UI/Navigation animations preserved
check("Existing page-open, page-close, sidebar, flyout, and modal animations remain intact", () => {
  const globals = readWebFile("app/globals.css");
  const transitionShell = readWebFile("components/navigation/MobileRouteTransitionShell.tsx");
  const navItem = readWebFile("components/layout/sidebar/NavigationItem.tsx");
  const flyout = readWebFile("components/layout/sidebar/CollapsedSidebarFlyout.tsx");
  const profileDropdown = readWebFile("components/layout/sidebar/UserProfileDropdown.tsx");
  const palette = readWebFile("components/ui/CommandPalette.tsx");

  assert.ok(globals.includes("mobileRouteEnterForward"));
  assert.ok(globals.includes("mobileRouteEnterBack"));
  assert.ok(transitionShell.includes("EDGE_SWIPE_ZONE_PX"));
  assert.ok(navItem.includes("router.prefetch"));
  assert.ok(navItem.includes("duration-[260ms]"));
  assert.ok(flyout.includes("AnimatePresence"));
  assert.ok(flyout.includes("router.prefetch"));
  assert.ok(profileDropdown.includes("POPOVER_CLOSE_MS"));
  assert.ok(palette.includes("AnimatePresence"));
  assert.ok(palette.includes('href: "/hiring/jobs"'));
});

console.log("\n-----------------------------------------------------------------");
console.log(`  Routing & Proxy Verification Results: ${passed}/${passed + failed} passed`);
console.log("-----------------------------------------------------------------\n");

process.exit(failed > 0 ? 1 : 0);
