import { test, expect } from "@playwright/test";
import {
  createAuthenticatedContext,
  hasDevAdminCredentials,
  hasDevPublicSupabaseConfig,
} from "./helpers/auth";
import type { CanonicalQaRole } from "./helpers/env";
import { attachErrorMonitors } from "./helpers/viewports";

const PROTECTED_ROUTES = [
  "/dashboard",
  "/operations",
  "/machines",
  "/clients",
  "/users",
  "/approvals",
  "/payroll",
  "/attendance",
  "/audit",
  "/settings",
];

interface RoleAccessSpec {
  role: CanonicalQaRole;
  allowed: string[];
  forbidden: string[];
}

const ROLE_MATRIX: RoleAccessSpec[] = [
  {
    role: "super_admin",
    allowed: ["/dashboard", "/operations", "/machines", "/clients", "/users", "/approvals", "/payroll", "/audit"],
    forbidden: [],
  },
  {
    role: "admin",
    allowed: ["/dashboard", "/operations", "/machines", "/clients", "/users", "/approvals", "/payroll", "/audit"],
    forbidden: [],
  },
  {
    role: "manager",
    allowed: ["/dashboard", "/operations", "/machines", "/clients", "/users", "/attendance", "/audit"],
    forbidden: ["/approvals", "/payroll"],
  },
  {
    role: "supervisor",
    allowed: ["/dashboard", "/operations", "/machines", "/clients", "/users", "/attendance"],
    forbidden: ["/approvals", "/payroll", "/audit"],
  },
  {
    role: "hr",
    allowed: ["/dashboard", "/operations", "/users", "/payroll", "/attendance", "/hiring"],
    forbidden: ["/approvals", "/machines", "/clients", "/audit"],
  },
  {
    role: "operator",
    allowed: ["/dashboard", "/operations", "/machines", "/attendance"],
    forbidden: ["/approvals", "/payroll", "/audit", "/clients", "/users"],
  },
];

test.describe("02 — Authentication & 6-Role RBAC Enforcement", () => {
  test("unauthenticated access to protected routes redirects to /login", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    try {
      for (const route of PROTECTED_ROUTES) {
        await page.goto(route, { waitUntil: "domcontentloaded" });
        await page.waitForURL((u) => u.pathname.startsWith("/login"), {
          timeout: 15_000,
        });
        expect(new URL(page.url()).pathname).toMatch(/^\/login/);
      }
    } finally {
      await context.close();
    }
  });

  test("login rejects invalid credentials with single alert banner and highlights inputs", async ({
    page,
  }) => {
    test.skip(
      !hasDevPublicSupabaseConfig(),
      "Public Supabase env vars missing; skipping live credential rejection test."
    );
    const monitor = attachErrorMonitors(page);
    await page.goto("/login", { waitUntil: "domcontentloaded" });

    await page.locator("#login-email").fill("nonexistent.qa@reachinternational.co.in");
    await page.locator("#login-password").fill("WrongPassword#999");
    await page.getByRole("button", { name: /^sign in$/i }).click();

    const errorMatches = page.getByText(/invalid email or password|too many (requests|sign-in attempts)|service unavailable/i);
    await expect(errorMatches.first()).toBeVisible({ timeout: 15_000 });
    expect(await errorMatches.count()).toBe(1);

    await expect(page.locator("#login-email")).toHaveClass(/border-rose-500/);
    await expect(page.locator("#login-password")).toHaveClass(/border-rose-500/);
    expect(new URL(page.url()).pathname).toBe("/login");

    monitor.assertClean("invalid-login");
  });

  for (const account of [
    {
      role: "super_admin",
      email: "superadmin@reachinternational.co.in",
    },
    {
      role: "admin",
      email: "admin@reachinternational.co.in",
    },
  ]) {
    test(`login succeeds via web form with ${account.role} credentials and Remember Me`, async ({
      browser,
      browserName,
    }) => {
      test.skip(
        browserName !== "chromium",
        "Live credential POST tests run in Chromium to avoid tripping the 10 req/min AUTH_STRICT rate limit."
      );
      test.skip(
        !hasDevAdminCredentials(),
        "Dev Supabase credentials missing; skipping live credential login test."
      );

      const password = process.env.DEV_QA_PASSWORD || "Password@123456";
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      const monitor = attachErrorMonitors(page);

      try {
        await page.goto("/login", { waitUntil: "domcontentloaded" });
        const loginHtml = await page.content();
        expect(loginHtml).not.toContain("dhbbgfzbyatzvqafnsqp");

        await page.locator("#login-email").fill(account.email);
        await page.locator("#login-password").fill(password);
        await page.locator('input[name="remember"]').check();
        await page.getByRole("button", { name: /^sign in$/i }).click();

        await page.waitForURL((url) => new URL(url).pathname === "/dashboard", {
          timeout: 45_000,
          waitUntil: "domcontentloaded",
        });
        expect(new URL(page.url()).pathname).toBe("/dashboard");

        const rememberedEmail = await page.evaluate(() =>
          window.localStorage.getItem("reach_remembered_email")
        );
        expect(rememberedEmail).toBe(account.email);

        // Verify Remember Me hydrates email cleanly on subsequent /login visit after cookies cleared
        await context.clearCookies();
        await page.goto("/login", { waitUntil: "domcontentloaded" });
        await expect(page.locator("#login-email")).toHaveValue(account.email);
        await expect(page.locator('input[name="remember"]')).toBeChecked();

        monitor.assertClean(`credential-login-${account.role}`);
      } finally {
        await context.close();
      }
    });
  }

  for (const spec of ROLE_MATRIX) {
    test(`role ${spec.role} enforces allowed and forbidden routes`, async ({ browser }) => {
      test.skip(
        !hasDevAdminCredentials(),
        "Dev Supabase credentials missing; cannot mint magiclink session."
      );

      const context = await createAuthenticatedContext(browser, spec.role, {
        viewport: { width: 1440, height: 900 },
      });
      const page = await context.newPage();
      const monitor = attachErrorMonitors(page);

      try {
        for (const allowedRoute of spec.allowed) {
          const resp = await page.goto(allowedRoute, { waitUntil: "domcontentloaded" });
          expect(
            resp?.status(),
            `Role ${spec.role} failed to load allowed route ${allowedRoute}`
          ).toBeLessThan(500);
          await page.waitForTimeout(300);
          const currentPath = new URL(page.url()).pathname;
          expect(
            currentPath.startsWith("/login"),
            `Role ${spec.role} was unexpectedly bounced to /login from ${allowedRoute}`
          ).toBe(false);
        }

        for (const forbiddenRoute of spec.forbidden) {
          await page.goto(forbiddenRoute, { waitUntil: "commit" }).catch(() => {});
          await page.waitForLoadState("domcontentloaded").catch(() => {});
          await page.waitForTimeout(400);
          const currentPath = new URL(page.url()).pathname;
          const bodyText = await page.locator("body").innerText();
          const redirectedAway = !currentPath.startsWith(forbiddenRoute);
          const showsDenied = /access denied|unauthorized|forbidden|permission/i.test(bodyText);
          expect(
            redirectedAway || showsDenied,
            `Role ${spec.role} should be blocked from ${forbiddenRoute}, but stayed at ${currentPath}`
          ).toBe(true);
        }

        monitor.assertClean(`rbac-${spec.role}`);
      } finally {
        await context.close();
      }
    });
  }
});
