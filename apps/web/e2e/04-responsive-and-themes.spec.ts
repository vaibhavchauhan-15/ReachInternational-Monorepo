import { test, expect } from "@playwright/test";
import { createAuthenticatedContext, hasDevAdminCredentials } from "./helpers/auth";
import {
  assertNoHorizontalOverflow,
  assertThemeApplied,
  assertVisualIntegrity,
  attachErrorMonitors,
  getSelectedViewports,
  parseQaRoutesOverride,
} from "./helpers/viewports";

const THEMES = ["light", "dark"] as const;
const DEFAULT_PUBLIC_RESPONSIVE_ROUTES = ["/", "/services", "/login", "/equipment"];
const DEFAULT_AUTH_RESPONSIVE_ROUTES = ["/dashboard", "/operations", "/machines", "/settings"];

const routesOverride = parseQaRoutesOverride();
const PUBLIC_RESPONSIVE_ROUTES = routesOverride
  ? routesOverride.publicRoutes
  : DEFAULT_PUBLIC_RESPONSIVE_ROUTES;
const AUTH_RESPONSIVE_ROUTES = routesOverride
  ? routesOverride.authRoutes
  : DEFAULT_AUTH_RESPONSIVE_ROUTES;
const TARGET_VIEWPORTS = getSelectedViewports();

test.describe("04 — 3-Tier Responsive, Interactive & Light/Dark Theme Parity", () => {
  for (const theme of THEMES) {
    test(`public routes across responsive viewports in ${theme} mode have zero overflow`, async ({
      browser,
    }) => {
      test.skip(PUBLIC_RESPONSIVE_ROUTES.length === 0, "No public routes targeted in QA_ROUTES.");
      const context = await browser.newContext({
        colorScheme: theme,
      });
      await context.addInitScript((selectedTheme: "light" | "dark") => {
        try {
          localStorage.setItem("reachinternational-theme", selectedTheme);
        } catch {
          // Ignore storage errors
        }
      }, theme);

      const page = await context.newPage();
      const monitor = attachErrorMonitors(page);

      try {
        for (const route of PUBLIC_RESPONSIVE_ROUTES) {
          await page.goto(route, { waitUntil: "domcontentloaded" });
          await page.waitForLoadState("load");
          await assertThemeApplied(page, theme, `${route} (${theme})`);

          for (const vp of TARGET_VIEWPORTS) {
            await page.setViewportSize({ width: vp.width, height: vp.height });
            await page.waitForTimeout(120);
            await assertVisualIntegrity(page, `${route} @ ${vp.name} (${vp.width}x${vp.height}, ${theme})`);

            if (route === "/login" && vp.tier === "mobile") {
              const signInBtn = page.getByRole("button", { name: /^sign in$/i });
              const box = await signInBtn.boundingBox();
              expect(box?.height ?? 0, `Sign in button too small on ${vp.name}`).toBeGreaterThanOrEqual(40);
            }
          }
        }
        monitor.assertClean(`responsive-public-${theme}`);
      } finally {
        await context.close();
      }
    });

    test(`authenticated routes across responsive viewports in ${theme} mode have zero overflow`, async ({
      browser,
    }) => {
      test.skip(AUTH_RESPONSIVE_ROUTES.length === 0, "No authenticated routes targeted in QA_ROUTES.");
      test.skip(
        !hasDevAdminCredentials(),
        "Dev Supabase credentials missing; skipping authenticated responsive sweep."
      );

      const context = await createAuthenticatedContext(browser, "admin", {
        theme,
        viewport: { width: 1440, height: 900 },
      });
      const page = await context.newPage();
      const monitor = attachErrorMonitors(page);

      try {
        for (const route of AUTH_RESPONSIVE_ROUTES) {
          await page.goto(route, { waitUntil: "domcontentloaded" });
          await page.waitForLoadState("networkidle", { timeout: 12_000 }).catch(() => {});
          await assertThemeApplied(page, theme, `${route} (${theme})`);

          for (const vp of TARGET_VIEWPORTS) {
            await page.setViewportSize({ width: vp.width, height: vp.height });
            await page.waitForTimeout(150);
            await assertVisualIntegrity(page, `${route} @ ${vp.name} (${vp.width}x${vp.height}, ${theme})`);
          }
        }
        monitor.assertClean(`responsive-auth-${theme}`);
      } finally {
        await context.close();
      }
    });
  }

  test("Stage 2 interactive responsive checks: mobile navigation, login toggle & form controls", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 375, height: 812 },
      colorScheme: "light",
    });
    const page = await context.newPage();
    const monitor = attachErrorMonitors(page);

    try {
      // 1. Mobile landing navbar toggle & clean escape
      await page.goto("/", { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("load");
      const menuTrigger = page.getByRole("button", { name: /menu|navigation|toggle/i }).first();
      if (await menuTrigger.isVisible().catch(() => false)) {
        await menuTrigger.click();
        await page.waitForTimeout(180);
        await assertNoHorizontalOverflow(page, "mobile-nav-drawer-open");
        await page.keyboard.press("Escape");
      }

      // 2. Interactive login form fields & password visibility toggle across Mobile -> Tablet -> Desktop
      await page.goto("/login", { waitUntil: "domcontentloaded" });
      for (const vp of [
        { width: 375, height: 812, name: "mobile" },
        { width: 768, height: 1024, name: "tablet" },
        { width: 1440, height: 900, name: "desktop" },
      ]) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.locator("#login-email").fill("qa.check@reachinternational.co.in");
        await page.locator("#login-password").fill("SamplePass123!");
        const showBtn = page.getByRole("button", { name: /^show password$/i });
        if (await showBtn.isVisible().catch(() => false)) {
          await showBtn.click();
          await expect(page.locator("#login-password")).toHaveAttribute("type", "text");
          await page.getByRole("button", { name: /^hide password$/i }).click();
          await expect(page.locator("#login-password")).toHaveAttribute("type", "password");
        }
        await assertNoHorizontalOverflow(page, `/login interactive @ ${vp.name}`);
      }

      monitor.assertClean("interactive-responsive-public");
    } finally {
      await context.close();
    }
  });
});
