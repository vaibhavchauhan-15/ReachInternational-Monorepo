import { test, expect } from "@playwright/test";
import { createAuthenticatedContext, hasDevAdminCredentials } from "./helpers/auth";

const RUN_VISUAL = process.env.QA_RUN_VISUAL === "1";

const VISUAL_VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "mobile", width: 375, height: 812 },
] as const;

test.describe("07 — Visual Regression Baselines (@visual)", () => {
  test.skip(!RUN_VISUAL, "Visual regression runs via pnpm qa:visual or QA_RUN_VISUAL=1.");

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
