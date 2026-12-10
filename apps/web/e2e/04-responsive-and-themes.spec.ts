import { test, expect } from "@playwright/test";
import { createAuthenticatedContext, hasDevAdminCredentials } from "./helpers/auth";
import {
  QA_VIEWPORTS,
  assertNoHorizontalOverflow,
  assertThemeApplied,
  attachErrorMonitors,
} from "./helpers/viewports";

const THEMES = ["light", "dark"] as const;
const PUBLIC_RESPONSIVE_ROUTES = ["/", "/login", "/equipment"];
const AUTH_RESPONSIVE_ROUTES = ["/dashboard", "/operations", "/machines", "/settings"];

test.describe("04 — 3-Tier Responsive (8 Viewports) & Light/Dark Theme Parity", () => {
  for (const theme of THEMES) {
    test(`public routes across all 8 viewports in ${theme} mode have zero overflow`, async ({
      browser,
    }) => {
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

          for (const vp of QA_VIEWPORTS) {
            await page.setViewportSize({ width: vp.width, height: vp.height });
            await page.waitForTimeout(120);
            await assertNoHorizontalOverflow(page, `${route} @ ${vp.name} (${vp.width}x${vp.height}, ${theme})`);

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

    test(`authenticated routes across all 8 viewports in ${theme} mode have zero overflow`, async ({
      browser,
    }) => {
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

          for (const vp of QA_VIEWPORTS) {
            await page.setViewportSize({ width: vp.width, height: vp.height });
            await page.waitForTimeout(150);
            await assertNoHorizontalOverflow(page, `${route} @ ${vp.name} (${vp.width}x${vp.height}, ${theme})`);
          }
        }
        monitor.assertClean(`responsive-auth-${theme}`);
      } finally {
        await context.close();
      }
    });
  }
});
