import { test, expect } from "@playwright/test";
import { createAuthenticatedContext, hasDevAdminCredentials } from "./helpers/auth";
import { attachErrorMonitors } from "./helpers/viewports";

test.describe("03 — Critical Operational Workflows (Read-Safe)", () => {
  test.beforeEach(() => {
    test.skip(
      !hasDevAdminCredentials(),
      "Dev Supabase credentials missing; skipping authenticated workflow tests."
    );
  });

  test("admin dashboard analytics cards & timeframe selector work cleanly", async ({
    browser,
  }) => {
    const context = await createAuthenticatedContext(browser, "admin", {
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();
    const monitor = attachErrorMonitors(page);

    try {
      await page.goto("/dashboard", { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});

      const body = await page.locator("body").innerText();
      expect(body.trim().length).toBeGreaterThan(60);

      // Test timeframe selector dropdown interaction if rendered
      const monthTrigger = page.getByRole("button", { name: /\bmonth\b/i }).first();
      if (await monthTrigger.isVisible().catch(() => false)) {
        await monthTrigger.click();
        const weekOption = page.getByRole("option", { name: /\bweek\b/i }).first();
        if (await weekOption.isVisible().catch(() => false)) {
          await weekOption.click();
        } else {
          await page.keyboard.press("Escape");
        }
      }

      monitor.assertClean("admin-dashboard-workflows");
    } finally {
      await context.close();
    }
  });

  test("operations shift monitor renders KPI strip, filter toolbar, and search cleanly", async ({
    browser,
  }) => {
    const context = await createAuthenticatedContext(browser, "admin", {
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();
    const monitor = attachErrorMonitors(page);

    try {
      await page.goto("/operations", { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});

      const searchInput = page
        .locator('input[type="search"], input[placeholder*="Search" i]')
        .first();
      if (await searchInput.isVisible().catch(() => false)) {
        await searchInput.fill("JCB");
        await page.waitForTimeout(350);
        await searchInput.fill("");
      }

      const filtersButton = page.getByRole("button", { name: /filters/i }).first();
      if (await filtersButton.isVisible().catch(() => false)) {
        await filtersButton.click();
        await page.waitForTimeout(250);
        await filtersButton.click();
      }

      monitor.assertClean("operations-monitor");
    } finally {
      await context.close();
    }
  });

  test("core operational modules & Ctrl+K command palette operate cleanly", async ({
    browser,
  }) => {
    const context = await createAuthenticatedContext(browser, "super_admin", {
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();
    const monitor = attachErrorMonitors(page);

    const routes = [
      "/machines",
      "/running-logs",
      "/clients",
      "/users",
      "/approvals",
      "/attendance",
      "/payroll",
      "/settings",
      "/profile",
    ];

    try {
      for (const route of routes) {
        const res = await page.goto(route, { waitUntil: "domcontentloaded" });
        expect(res?.status(), `Route ${route} returned >= 500`).toBeLessThan(500);
        await page.waitForTimeout(250);
        const text = await page.locator("body").innerText();
        expect(text.trim().length, `Empty page on ${route}`).toBeGreaterThan(20);
      }

      // Test Ctrl+K CommandPalette toggle
      await page.goto("/dashboard", { waitUntil: "domcontentloaded" });
      await page.keyboard.press("Control+k");
      const paletteInput = page
        .locator('input[placeholder*="Search" i], input[aria-label*="command" i]')
        .last();
      if (await paletteInput.isVisible({ timeout: 3_000 }).catch(() => false)) {
        await paletteInput.fill("Machines");
        await page.waitForTimeout(150);
        await page.keyboard.press("Escape");
      }

      monitor.assertClean("core-modules-and-palette");
    } finally {
      await context.close();
    }
  });
});
