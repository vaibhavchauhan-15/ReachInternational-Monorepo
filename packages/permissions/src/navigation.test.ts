import { test } from "node:test";
import assert from "node:assert/strict";
import {
  NAV_ITEMS,
  getNavForRole,
  getDrawerItems,
  ROLE_HOME_ROUTES,
  MOBILE_ROLE_HOME_ROUTES,
  getRoleHomeRoute,
  getMobileRoleHomeRoute,
  isProtectedRoute,
  isAuthRoute,
  isPublicLegalRoute,
  isDeprecatedRoute,
  isRouteAllowedForRole,
  labelFor,
} from "./navigation.ts";
import type { UserRole } from "@reachinternational/types";

const ROLES: UserRole[] = [
  "super_admin",
  "admin",
  "manager",
  "supervisor",
  "hr",
  "operator",
  "sales",
  "marketing",
];

test("every allowed page is reachable, bar stays within 5 slots", () => {
  for (const role of ROLES) {
    const { primary, more } = getNavForRole(role);
    const allowed = NAV_ITEMS.filter((i) => i.roles.includes(role))
      .map((i) => i.key)
      .sort();
    assert.deepEqual(
      [...primary, ...more].map((i) => i.key).sort(),
      allowed,
      `${role}: mismatch in reachable pages`
    );
    assert.ok(primary.length + 1 <= 5, `${role}: bar too long (${primary.length + 1} slots)`);
    assert.equal(primary[0]?.key, "home", `${role}: Home must be first`);
  }
});

test("ROLE_HOME_ROUTES and getRoleHomeRoute resolve properly for all roles", () => {
  for (const role of ROLES) {
    const webHome = getRoleHomeRoute(role);
    const mobileHome = getMobileRoleHomeRoute(role);
    assert.equal(webHome, "/dashboard", `${role}: Web Home route should be /dashboard`);
    assert.equal(mobileHome, "/(app)/dashboard", `${role}: Mobile Home route should be /(app)/dashboard`);
  }
  // Fallback for null/undefined/unknown
  assert.equal(getRoleHomeRoute(null), "/dashboard");
  assert.equal(getRoleHomeRoute(undefined), "/dashboard");
  assert.equal(getRoleHomeRoute("unknown"), "/dashboard");
  assert.equal(getMobileRoleHomeRoute(null), "/(app)/dashboard");
});

test("route classification helpers classify accurately", () => {
  assert.equal(isProtectedRoute("/operations"), true);
  assert.equal(isProtectedRoute("/operations?tab=logs"), true);
  assert.equal(isProtectedRoute("/running-logs"), true);
  assert.equal(isProtectedRoute("/dashboard"), true);
  assert.equal(isProtectedRoute("/users/123"), true);
  assert.equal(isProtectedRoute("/hiring"), true);
  assert.equal(isProtectedRoute("/admin/sales/rfq"), true);
  assert.equal(isProtectedRoute("/rfq"), true);
  assert.equal(isProtectedRoute("/request-a-quote"), false);
  assert.equal(isProtectedRoute("/request-a-quote/thank-you"), false);
  assert.equal(isProtectedRoute("/services"), false);
  assert.equal(isDeprecatedRoute("/services"), false);
  assert.equal(isProtectedRoute("/login"), false);

  assert.equal(isAuthRoute("/login"), true);
  assert.equal(isAuthRoute("/signup"), true);
  assert.equal(isAuthRoute("/operations"), false);

  assert.equal(isPublicLegalRoute("/privacy"), true);
  assert.equal(isPublicLegalRoute("/terms"), true);
  assert.equal(isPublicLegalRoute("/operations"), false);

  assert.equal(isDeprecatedRoute("/finance"), true);
  assert.equal(isDeprecatedRoute("/operations"), false);

  // Role permissions per route
  assert.equal(isRouteAllowedForRole("/dashboard", "operator"), true);
  assert.equal(isRouteAllowedForRole("/operations", "operator"), true);
  assert.equal(isRouteAllowedForRole("/operations", "hr"), false);
  assert.equal(isRouteAllowedForRole("/operations/logsheeteditor", "super_admin"), true);
  assert.equal(isRouteAllowedForRole("/operations/logsheeteditor", "admin"), true);
  assert.equal(isRouteAllowedForRole("/operations/logsheeteditor", "manager"), false);
  assert.equal(isRouteAllowedForRole("/operations/logsheeteditor", "supervisor"), false);
  assert.equal(isRouteAllowedForRole("/operations/logsheeteditor", "operator"), false);
  assert.equal(isRouteAllowedForRole("/operations/logsheeteditor", "hr"), false);
  assert.equal(isRouteAllowedForRole("/machines", "operator"), true);
  assert.equal(isRouteAllowedForRole("/running-logs", "operator"), false);
  assert.equal(isRouteAllowedForRole("/running-logs", "supervisor"), true);
  assert.equal(isRouteAllowedForRole("/running-logs", "manager"), true);
  assert.equal(isRouteAllowedForRole("/running-logs", "admin"), true);
  assert.equal(isRouteAllowedForRole("/running-logs", "super_admin"), true);
  assert.equal(isRouteAllowedForRole("/running-logs", "hr"), true);
  assert.equal(isRouteAllowedForRole("/audit", "operator"), false);
  assert.equal(isRouteAllowedForRole("/audit", "super_admin"), true);
  assert.equal(isRouteAllowedForRole("/payroll", "operator"), false);
  assert.equal(isRouteAllowedForRole("/payroll", "hr"), true);
  assert.equal(isRouteAllowedForRole("/payroll", "manager"), false);
  assert.equal(isRouteAllowedForRole("/hr", "operator"), false);
  assert.equal(isRouteAllowedForRole("/hr", "hr"), true);
  assert.equal(isRouteAllowedForRole("/hr", "manager"), false);
  assert.equal(isRouteAllowedForRole("/attendance", "manager"), true);
  assert.equal(isRouteAllowedForRole("/attendance", "hr"), true);
  assert.equal(isRouteAllowedForRole("/attendance", "admin"), true);
  assert.equal(isRouteAllowedForRole("/attendance", "super_admin"), true);
  assert.equal(isRouteAllowedForRole("/attendance", "supervisor"), true);
  assert.equal(isRouteAllowedForRole("/attendance", "operator"), true);
  assert.equal(isRouteAllowedForRole("/hiring", "super_admin"), true);
  assert.equal(isRouteAllowedForRole("/hiring", "admin"), true);
  assert.equal(isRouteAllowedForRole("/hiring", "hr"), true);
  assert.equal(isRouteAllowedForRole("/hiring", "manager"), true);
  assert.equal(isRouteAllowedForRole("/hiring", "supervisor"), false);
  assert.equal(isRouteAllowedForRole("/hiring", "operator"), false);

  // RFQ Sales / Admin routing permissions
  assert.equal(isRouteAllowedForRole("/admin/sales/rfq", "super_admin"), true);
  assert.equal(isRouteAllowedForRole("/admin/sales/rfq", "admin"), true);
  assert.equal(isRouteAllowedForRole("/admin/sales/rfq", "sales"), true);
  assert.equal(isRouteAllowedForRole("/admin/sales/rfq", "marketing"), false);
  assert.equal(isRouteAllowedForRole("/admin/sales/rfq", "operator"), false);
  assert.equal(isRouteAllowedForRole("/admin/sales/rfq", "hr"), false);
  assert.equal(isRouteAllowedForRole("/admin/sales/rfq", "manager"), false);
  assert.equal(isRouteAllowedForRole("/admin/sales/rfq", "supervisor"), false);

  // Marketing Equipment catalog permissions
  assert.equal(isProtectedRoute("/marketing"), true);
  assert.equal(isProtectedRoute("/marketing/equipment"), true);
  assert.equal(isRouteAllowedForRole("/marketing/equipment", "super_admin"), true);
  assert.equal(isRouteAllowedForRole("/marketing/equipment", "admin"), true);
  assert.equal(isRouteAllowedForRole("/marketing/equipment", "manager"), true);
  assert.equal(isRouteAllowedForRole("/marketing/equipment", "marketing"), true);
  assert.equal(isRouteAllowedForRole("/marketing/equipment", "operator"), false);
  assert.equal(isRouteAllowedForRole("/marketing/equipment", "sales"), false);

  // Segment-boundary matching & /admin fail-closed rules
  assert.equal(isProtectedRoute("/users-guide"), false);
  assert.equal(isProtectedRoute("/rfq-info"), false);
  assert.equal(isDeprecatedRoute("/notification-center"), false);
  assert.equal(isProtectedRoute("/admin"), true);
  assert.equal(isProtectedRoute("/admin/unknown"), true);
  assert.equal(isRouteAllowedForRole("/admin", "super_admin"), true);
  assert.equal(isRouteAllowedForRole("/admin", "admin"), true);
  assert.equal(isRouteAllowedForRole("/admin", "sales"), true);
  assert.equal(isRouteAllowedForRole("/admin", "operator"), false);
  assert.equal(isRouteAllowedForRole("/admin/unknown", "super_admin"), true);
  assert.equal(isRouteAllowedForRole("/admin/unknown", "admin"), false);
  assert.equal(isRouteAllowedForRole("/admin/unknown", "operator"), false);
  assert.equal(isRouteAllowedForRole("/clients", "sales"), true);
  assert.equal(isRouteAllowedForRole("/dashboard", "sales"), true);
  assert.equal(isRouteAllowedForRole("/dashboard", "marketing"), true);
});

test("getDrawerItems returns correct overflow items and no /more exists in any role", () => {
  for (const role of ROLES) {
    const drawerItems = getDrawerItems(role);
    const { more } = getNavForRole(role);
    assert.deepEqual(drawerItems, more);

    // Settings and Profile must be present in drawer items for every role
    assert.ok(
      drawerItems.some((item) => item.key === "settings" && item.href === "/settings"),
      `${role}: drawer items must include settings`
    );
    assert.ok(
      drawerItems.some((item) => item.key === "profile" && item.href === "/profile"),
      `${role}: drawer items must include profile`
    );

    // Zero /more references across all nav items and destinations
    assert.ok(
      !drawerItems.some((item) => item.href.includes("/more")),
      `${role}: drawer items should not contain /more`
    );
  }

  assert.ok(
    !NAV_ITEMS.some((item) => item.href.includes("/more")),
    "NAV_ITEMS should not contain /more"
  );
  assert.ok(
    NAV_ITEMS.some((item) => item.key === "settings"),
    "NAV_ITEMS must contain settings"
  );
  assert.ok(
    NAV_ITEMS.some((item) => item.key === "profile"),
    "NAV_ITEMS must contain profile"
  );
});

test("labelFor resolves correctly including operator Shift override", () => {
  const operationsItem = NAV_ITEMS.find((i) => i.key === "operations")!;
  assert.equal(labelFor(operationsItem, "operator"), "Shift");
  assert.equal(labelFor(operationsItem, "admin"), "Operations");
  assert.equal(labelFor(operationsItem, "supervisor"), "Operations");

  const homeItem = NAV_ITEMS.find((i) => i.key === "home")!;
  assert.equal(labelFor(homeItem, "operator"), "Home");
  assert.equal(labelFor(homeItem, "admin"), "Home");
});
