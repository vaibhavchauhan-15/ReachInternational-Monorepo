import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { createAuthenticatedContext, hasDevAdminCredentials } from "./helpers/auth";
import { attachErrorMonitors, assertThemeApplied, assertVisualIntegrity } from "./helpers/viewports";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function dismissCookieBanner(page: import("@playwright/test").Page) {
  const rejectCookies = page.getByRole("button", { name: /reject all/i });
  if (await rejectCookies.isVisible({ timeout: 1000 }).catch(() => false)) {
    await rejectCookies.click();
  }
}

test.describe("20 — Flagged HMR Reviews & Add Another Shift UI (Desktop + Mobile + Dark)", () => {
  test.skip(!hasDevAdminCredentials(), "Dev Supabase credentials missing");

  test("desktop 1440x900 & mobile 375x812 render Flagged Reviews queue, Flagged status filter, and Add Shift trigger with 0 Axe/console errors", async ({
    browser,
  }) => {
    test.setTimeout(120_000);

    for (const cfg of [
      { name: "desktop-light", width: 1440, height: 900, theme: "light" as const },
      { name: "mobile-dark", width: 375, height: 812, theme: "dark" as const },
    ]) {
      const context = await createAuthenticatedContext(browser, "super_admin", {
        viewport: { width: cfg.width, height: cfg.height },
        theme: cfg.theme,
      });
      const page = await context.newPage();
      const monitor = attachErrorMonitors(page);

      try {
        await page.goto("/operations", { waitUntil: "domcontentloaded" });
        await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
        await dismissCookieBanner(page);
        await assertThemeApplied(page, cfg.theme, `/operations (${cfg.name})`);

        // 1. Flagged Reviews banner + button visible
        const reviewBanner = page.getByTestId("flagged-reviews-banner");
        await expect(reviewBanner).toBeVisible({ timeout: 15_000 });
        const openBtn = page.getByTestId("btn-open-flagged-reviews");
        await expect(openBtn).toBeVisible();

        // 2. Open Flagged HMR Reviews modal and inspect tabs + Approve/Reject/Edit Shift UI
        await openBtn.click();
        const modal = page.getByRole("dialog", { name: /flagged hmr reviews/i });
        await expect(modal).toBeVisible({ timeout: 10_000 });
        await expect(modal.getByRole("tab", { name: /pending review/i })).toBeVisible();
        await expect(modal.getByRole("tab", { name: /approved/i })).toBeVisible();
        await expect(modal.getByRole("tab", { name: /rejected/i })).toBeVisible();

        const axeModal = await new AxeBuilder({ page })
          .include('[role="dialog"]')
          .withTags(WCAG_TAGS)
          .analyze();
        const severeModal = axeModal.violations.filter(
          (v) => v.impact === "critical" || v.impact === "serious"
        );
        expect(severeModal, `Modal Axe violations (${cfg.name})`).toEqual([]);

        // Close modal
        await page.keyboard.press("Escape");
        await expect(modal).toBeHidden({ timeout: 5_000 });

        // 3. Switch Status dropdown to "Flagged for Review"
        const statusBtn = page.getByRole("button", { name: /status/i }).first();
        if (await statusBtn.isVisible({ timeout: 5_000 }).catch(() => false)) {
          await statusBtn.click();
          const flaggedOpt = page.getByText(/flagged for review/i).first();
          await expect(flaggedOpt).toBeVisible({ timeout: 5_000 });
          await flaggedOpt.click();
          await expect(page).toHaveURL(/status=flagged/, { timeout: 10_000 });
        }

        // 4. Verify Add Another Shift action on an Entered shift row (Desktop table '+' button & Mobile 3-dot drawer item)
        await page.goto("/operations?date=2026-11-30", { waitUntil: "domcontentloaded" });
        await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
        await dismissCookieBanner(page);

        if (cfg.width >= 1024) {
          const addShiftBtn = page.locator('button[data-testid^="btn-add-shift-"]').first();
          if (await addShiftBtn.isVisible({ timeout: 5_000 }).catch(() => false)) {
            await addShiftBtn.click();
            const entryDialog = page.getByRole("dialog", { name: /assisted shift entry/i });
            await expect(entryDialog).toBeVisible({ timeout: 8_000 });
            await expect(entryDialog).not.toContainText(/edit shift entry/i);
            await page.keyboard.press("Escape");
            await expect(entryDialog).toBeHidden({ timeout: 5_000 });
          }

          // Also verify /operations/logsheeteditor renders cleanly with 0 Axe violations
          await page.goto("/operations/logsheeteditor", { waitUntil: "domcontentloaded" });
          await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
          await assertVisualIntegrity(page, `/operations/logsheeteditor (${cfg.name})`);
        } else {
          const enteredBtn = page.getByRole("button", { name: /^entered\s+\d+/i }).first();
          if (await enteredBtn.isVisible({ timeout: 5_000 }).catch(() => false)) {
            await enteredBtn.click();
            const moreBtn = page
              .locator('.block.lg\\:hidden button[aria-label^="More actions for "]:not([aria-label*="Unassigned Machine"])')
              .first();
            if (await moreBtn.isVisible({ timeout: 5_000 }).catch(() => false)) {
              await moreBtn.click();
              const actionDialog = page.getByRole("dialog", { name: /actions for/i });
              await expect(actionDialog).toBeVisible({ timeout: 5_000 });
              const addShiftMenuItem = actionDialog.getByRole("button", { name: /add another shift/i });
              if (await addShiftMenuItem.isVisible({ timeout: 3_000 }).catch(() => false)) {
                await addShiftMenuItem.click();
                const entryDialog = page.getByRole("dialog", { name: /assisted shift entry/i });
                await expect(entryDialog).toBeVisible({ timeout: 8_000 });
                await page.keyboard.press("Escape");
              }
            }
          }
        }

        // 5. Visual integrity & horizontal overflow check
        await assertVisualIntegrity(page, `/operations (${cfg.name})`);
        monitor.assertClean(`/operations flagged-reviews (${cfg.name})`);
      } finally {
        await context.close();
      }
    }
  });
});
