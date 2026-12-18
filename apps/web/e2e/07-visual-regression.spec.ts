import fs from "node:fs";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { createAuthenticatedContext, hasDevAdminCredentials } from "./helpers/auth";
import {
  assertThemeApplied,
  assertVisualIntegrity,
  attachErrorMonitors,
  parseQaRoutesOverride,
  VISUAL_AUDIT_VIEWPORTS,
} from "./helpers/viewports";

const RUN_VISUAL = process.env.QA_RUN_VISUAL === "1";
const CAPTURE_SCREENSHOTS = process.env.QA_CAPTURE_SCREENSHOTS === "1";
const SCREENSHOT_DIR = path.resolve(__dirname, "../../../reports/ui-qa-screenshots");

const VISUAL_VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "mobile", width: 375, height: 812 },
] as const;

function sanitizeRouteSlug(route: string): string {
  return route === "/" ? "home" : route.replace(/^\/+/, "").replace(/[^a-zA-Z0-9_-]+/g, "-");
}

test.describe("07 — Stage 3 Visual Capture Audit & Release Baselines (@visual)", () => {
  test.describe("Fast Visual Capture & Geometry Audit (QA_CAPTURE_SCREENSHOTS=1)", () => {
    test.skip(
      !CAPTURE_SCREENSHOTS,
      "Fast Stage 3 visual capture runs via pnpm qa:ui or QA_CAPTURE_SCREENSHOTS=1."
    );

    const routesOverride = parseQaRoutesOverride();
    const publicCaptureRoutes = routesOverride ? routesOverride.publicRoutes : ["/", "/login"];
    const authCaptureRoutes = routesOverride ? routesOverride.authRoutes : ["/dashboard", "/operations"];

    for (const theme of ["light", "dark"] as const) {
      test(`capture public UI screenshots + geometry checks (${theme})`, async ({ browser }) => {
        test.skip(publicCaptureRoutes.length === 0, "No public routes targeted for capture.");
        fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

        const context = await browser.newContext({ colorScheme: theme });
        await context.addInitScript((selectedTheme: "light" | "dark") => {
          try {
            localStorage.setItem("reachinternational-theme", selectedTheme);
          } catch {
            // Ignore
          }
        }, theme);

        const page = await context.newPage();
        const monitor = attachErrorMonitors(page);

        try {
          for (const route of publicCaptureRoutes) {
            await page.goto(route, { waitUntil: "domcontentloaded" });
            await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
            await assertThemeApplied(page, theme, `${route} (${theme})`);

            for (const vp of VISUAL_AUDIT_VIEWPORTS) {
              await page.setViewportSize({ width: vp.width, height: vp.height });
              await page.waitForTimeout(140);
              await assertVisualIntegrity(page, `${route} @ ${vp.name} (${theme})`);

              const filename = `${sanitizeRouteSlug(route)}--${vp.name}-${vp.width}x${vp.height}--${theme}.png`;
              await page.screenshot({
                path: path.join(SCREENSHOT_DIR, filename),
                fullPage: false,
                animations: "disabled",
              });
            }
          }
          monitor.assertClean(`visual-capture-public-${theme}`);
        } finally {
          await context.close();
        }
      });

      test(`capture authenticated UI screenshots + geometry checks (${theme})`, async ({ browser }) => {
        test.skip(authCaptureRoutes.length === 0, "No authenticated routes targeted for capture.");
        test.skip(
          !hasDevAdminCredentials(),
          "Dev Supabase credentials missing; skipping authenticated visual capture."
        );
        fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

        const context = await createAuthenticatedContext(browser, "admin", {
          viewport: { width: 1440, height: 900 },
          theme,
        });
        const page = await context.newPage();
        const monitor = attachErrorMonitors(page);

        try {
          for (const route of authCaptureRoutes) {
            await page.goto(route, { waitUntil: "domcontentloaded" });
            await page.waitForLoadState("networkidle", { timeout: 12_000 }).catch(() => {});
            await assertThemeApplied(page, theme, `${route} (${theme})`);

            for (const vp of VISUAL_AUDIT_VIEWPORTS) {
              await page.setViewportSize({ width: vp.width, height: vp.height });
              await page.waitForTimeout(160);
              await assertVisualIntegrity(page, `${route} @ ${vp.name} (${theme})`);

              const filename = `${sanitizeRouteSlug(route)}--${vp.name}-${vp.width}x${vp.height}--${theme}.png`;
              await page.screenshot({
                path: path.join(SCREENSHOT_DIR, filename),
                fullPage: false,
                animations: "disabled",
              });
            }
          }
          monitor.assertClean(`visual-capture-auth-${theme}`);
        } finally {
          await context.close();
        }
      });
    }
  });

  test.describe("Release Pixel Baselines (QA_RUN_VISUAL=1)", () => {
    test.skip(!RUN_VISUAL, "Pixel visual regression runs via pnpm qa:visual or QA_RUN_VISUAL=1.");

    for (const vp of VISUAL_VIEWPORTS) {
      for (const theme of ["light", "dark"] as const) {
        test(`/login visual baseline @ ${vp.name} (${theme})`, async ({ browser }) => {
          const context = await browser.newContext({
            viewport: { width: vp.width, height: vp.height },
            colorScheme: theme,
          });
          await context.addInitScript((selectedTheme: "light" | "dark") => {
            try {
              localStorage.setItem("reachinternational-theme", selectedTheme);
            } catch {
              // Ignore
            }
          }, theme);
          const page = await context.newPage();

          try {
            await page.goto("/login", { waitUntil: "networkidle" });
            await expect(page).toHaveScreenshot(`login-${vp.name}-${theme}.png`, {
              fullPage: false,
              animations: "disabled",
              maxDiffPixelRatio: 0.02,
            });
          } finally {
            await context.close();
          }
        });

        test(`/settings visual baseline @ ${vp.name} (${theme})`, async ({ browser }) => {
          test.skip(
            !hasDevAdminCredentials(),
            "Dev Supabase credentials missing; skipping authenticated visual baseline."
          );
          const context = await createAuthenticatedContext(browser, "admin", {
            viewport: { width: vp.width, height: vp.height },
            theme,
          });
          const page = await context.newPage();

          try {
            await page.goto("/settings", { waitUntil: "networkidle" });
            await expect(page).toHaveScreenshot(`settings-${vp.name}-${theme}.png`, {
              fullPage: false,
              animations: "disabled",
              maxDiffPixelRatio: 0.02,
            });
          } finally {
            await context.close();
          }
        });
      }
    }
  });
});
