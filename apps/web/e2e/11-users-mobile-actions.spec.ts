import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { createAuthenticatedContext, hasDevAdminCredentials } from "./helpers/auth";
import {
  attachErrorMonitors,
  assertThemeApplied,
  assertVisualIntegrity,
} from "./helpers/viewports";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const CAPTURE_SCREENSHOTS = process.env.QA_CAPTURE_SCREENSHOTS === "1";
const SCREENSHOT_DIR = path.resolve(__dirname, "../../../reports/ui-qa-screenshots");

async function dismissCookieBannerIfPresent(page: Page) {
  const rejectCookies = page.getByRole("button", { name: /reject all/i });
  if (await rejectCookies.isVisible({ timeout: 1200 }).catch(() => false)) {
    await rejectCookies.click();
  }
}

async function runAxeAudit(page: Page, label: string, scopeSelector?: string) {
  let builder = new AxeBuilder({ page }).withTags(WCAG_TAGS);
  if (scopeSelector) {
    builder = builder.include(scopeSelector);
  }
  const results = await builder.analyze();
  const severe = results.violations.filter(
    (v) => v.impact === "critical" || v.impact === "serious"
  );
  if (severe.length > 0) {
    const summary = severe
      .map(
        (v) =>
          `[${v.impact}] ${v.id}: ${v.help} (${v.nodes.length} node(s)) -> ${v.nodes
            .slice(0, 3)
            .map((n) => n.target.join(" "))
            .join(", ")}`
      )
      .join("\n");
    expect(severe, `WCAG critical/serious violations on ${label}:\n${summary}`).toEqual([]);
  }
}

test.describe("11 — /users Mobile View Card More Actions & Touch Responsiveness", () => {
  for (const theme of ["light", "dark"] as const) {
    test(`mobile card exposes >=44px More actions button, touch-optimized bottom sheet & modals (${theme})`, async ({
      browser,
    }) => {
      test.skip(
        !hasDevAdminCredentials(),
        "Dev Supabase credentials missing; skipping authenticated /users mobile E2E."
      );

      const context = await createAuthenticatedContext(browser, "super_admin", {
        viewport: { width: 375, height: 812 },
        theme,
      });
      const page = await context.newPage();
      const monitor = attachErrorMonitors(page);

      try {
        await page.goto("/users", { waitUntil: "domcontentloaded" });
        await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
        await dismissCookieBannerIfPresent(page);
        await assertThemeApplied(page, theme, `/users mobile (${theme})`);

        // 1. Mobile cards must be visible and carry >=44x44px More actions buttons
        const moreBtns = page.locator("article").getByRole("button", { name: /more actions for/i });
        await expect(moreBtns.first()).toBeVisible({ timeout: 15_000 });
        const count = await moreBtns.count();
        expect(count, "Expected mobile user cards to show More actions buttons").toBeGreaterThan(0);

        const firstTriggerBox = await moreBtns.first().boundingBox();
        expect(firstTriggerBox?.width ?? 0, "More actions trigger width must be >= 44px").toBeGreaterThanOrEqual(44);
        expect(firstTriggerBox?.height ?? 0, "More actions trigger height must be >= 44px").toBeGreaterThanOrEqual(44);

        // Verify zero overflow + WCAG 2.2 AA (including contrast) on /users mobile cards
        await assertVisualIntegrity(page, `/users @ 375x812 (${theme})`);
        await runAxeAudit(page, `/users mobile cards (${theme})`, "article");

        if (CAPTURE_SCREENSHOTS) {
          fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
          await page.screenshot({
            path: path.join(SCREENSHOT_DIR, `users-mobile-cards--375x812--${theme}.png`),
            fullPage: false,
            animations: "disabled",
          });
        }

        // 2. Click More actions on a user card -> must NOT navigate away; opens Bottom Sheet dialog
        await moreBtns.first().click();
        expect(new URL(page.url()).pathname).toBe("/users");

        const sheetDialog = page.getByRole("dialog", { name: /actions for/i });
        await expect(sheetDialog).toBeVisible({ timeout: 5_000 });

        // Close button + all action buttons inside sheet must be >= 44px tall
        const closeBtn = sheetDialog.getByRole("button", { name: /close actions/i });
        await expect(closeBtn).toBeVisible();
        const closeBox = await closeBtn.boundingBox();
        expect(closeBox?.width ?? 0).toBeGreaterThanOrEqual(44);
        expect(closeBox?.height ?? 0).toBeGreaterThanOrEqual(44);

        const sheetActionButtons = sheetDialog.locator("button");
        const actionBtnCount = await sheetActionButtons.count();
        expect(actionBtnCount).toBeGreaterThanOrEqual(5);
        for (let i = 0; i < actionBtnCount; i++) {
          const btn = sheetActionButtons.nth(i);
          if (!(await btn.isVisible())) continue;
          const box = await btn.boundingBox();
          expect(
            box?.height ?? 0,
            `Sheet button #${i} height (${box?.height}) must be >= 44px`
          ).toBeGreaterThanOrEqual(44);
        }

        // Wait for spring slide-up animation to settle before measuring layout & running Axe
        await page.waitForTimeout(350);

        // Verify removed action description subtitles stay absent & header places EMP ID below name with badges right-aligned
        const sheetText = await sheetDialog.innerText();
        expect(sheetText).not.toMatch(/KYC documents, shifts & activity trail/i);
        expect(sheetText).not.toMatch(/Update contact info, address & salary/i);
        expect(sheetText).not.toMatch(/Generate a temporary sign-in password/i);
        expect(sheetText).not.toMatch(/Current:\s+(Super Admin|Admin|Manager|Supervisor|HR|Operator)/i);
        expect(sheetText).not.toMatch(/Pause login access & detach shifts/i);
        expect(sheetText).not.toMatch(/Remove or safely deactivate account/i);

        const headerRects = await sheetDialog.evaluate((dialog) => {
          const nameEl = dialog.querySelector("h4");
          const empEl = dialog.querySelector('[data-sheet-employee-id="true"]');
          const badgesEl = dialog.querySelector('[data-sheet-badges="true"]');
          const toRect = (el: Element | null) => {
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom };
          };
          return {
            name: toRect(nameEl),
            emp: toRect(empEl),
            badges: toRect(badgesEl),
          };
        });
        expect(headerRects.name, "Sheet header name must render").toBeTruthy();
        expect(headerRects.badges, "Sheet header badges must render").toBeTruthy();
        if (headerRects.emp) {
          expect(
            headerRects.emp.y,
            "Employee ID must sit below user name"
          ).toBeGreaterThanOrEqual(headerRects.name!.bottom - 2);
          expect(
            headerRects.badges!.x,
            "Role and status badges must sit to the right of Employee ID"
          ).toBeGreaterThanOrEqual(headerRects.emp.right - 1);
        }

        await assertVisualIntegrity(page, `/users bottom sheet open @ 375x812 (${theme})`);
        await runAxeAudit(page, `/users bottom sheet (${theme})`, '[role="dialog"]');

        if (CAPTURE_SCREENSHOTS) {
          await page.screenshot({
            path: path.join(SCREENSHOT_DIR, `users-mobile-sheet--375x812--${theme}.png`),
            fullPage: false,
            animations: "disabled",
          });
        }

        // 3. Test Change Access Role sub-view + Back + Escape focus restore
        const changeRoleBtn = sheetDialog.getByRole("button", { name: /change access role/i });
        if (await changeRoleBtn.isEnabled()) {
          await changeRoleBtn.click();
          const backBtn = sheetDialog.getByRole("button", { name: /back to actions/i });
          await expect(backBtn).toBeVisible({ timeout: 3_000 });
          const backBox = await backBtn.boundingBox();
          expect(backBox?.height ?? 0).toBeGreaterThanOrEqual(44);
          expect(backBox?.width ?? 0).toBeGreaterThanOrEqual(44);

          // Escape returns to main sheet view
          await page.keyboard.press("Escape");
          await expect(sheetDialog.getByRole("button", { name: /view profile details/i })).toBeVisible({
            timeout: 3_000,
          });
        }

        // Second Escape closes the sheet and returns focus to trigger
        await page.keyboard.press("Escape");
        await expect(sheetDialog).not.toBeVisible({ timeout: 3_000 });
        await expect(moreBtns.first()).toBeFocused();

        // 4. Verify ConfirmationDialog touch button height (>= 44px) via Reset Password -> Cancel (read-only)
        await moreBtns.first().click();
        await expect(sheetDialog).toBeVisible({ timeout: 3_000 });
        const resetBtn = sheetDialog.getByRole("button", { name: /reset password/i });
        if (await resetBtn.isEnabled()) {
          await resetBtn.click();
          const confirmDlg = page.getByRole("dialog", { name: /reset user password/i });
          await expect(confirmDlg).toBeVisible({ timeout: 5_000 });
          await page.waitForTimeout(260);
          const cancelConfirm = confirmDlg.getByRole("button", { name: /^cancel$/i });
          const cancelBox = await cancelConfirm.boundingBox();
          expect(cancelBox?.height ?? 0).toBeGreaterThanOrEqual(44);
          await cancelConfirm.click();
          await expect(confirmDlg).not.toBeVisible({ timeout: 3_000 });
        } else {
          await closeBtn.click();
        }

        // 5. Verify Operator filter shows Assign Supervisor option inside bottom sheet
        const filterToggle = page.getByRole("button", { name: /filter/i }).first();
        if (await filterToggle.isVisible().catch(() => false)) {
          await filterToggle.click();
          const roleSelector = page.getByRole("button", { name: /filter by role/i });
          await expect(roleSelector).toBeVisible({ timeout: 3_000 });
          await roleSelector.click();
          await page.getByRole("option", { name: /operators/i }).click();
          await page.waitForTimeout(500);

          const opMoreBtn = page.locator("article").getByRole("button", { name: /more actions for/i }).first();
          if (await opMoreBtn.isVisible({ timeout: 5_000 }).catch(() => false)) {
            await opMoreBtn.click();
            const opSheet = page.getByRole("dialog", { name: /actions for/i });
            await expect(opSheet).toBeVisible({ timeout: 5_000 });
            const assignSupBtn = opSheet.getByRole("button", { name: /assign supervisor/i });
            await expect(assignSupBtn).toBeVisible({ timeout: 3_000 });
            await assignSupBtn.click();
            await expect(opSheet.getByRole("button", { name: /no supervisor/i })).toBeVisible({ timeout: 3_000 });
            await opSheet.getByRole("button", { name: /close actions/i }).click();
          }

          // Check active filter chip clear button >= 44px on mobile
          const clearRoleChip = page.getByRole("button", { name: /clear role filter/i });
          if (await clearRoleChip.isVisible().catch(() => false)) {
            const chipBox = await clearRoleChip.boundingBox();
            expect(chipBox?.height ?? 0).toBeGreaterThanOrEqual(44);
            expect(chipBox?.width ?? 0).toBeGreaterThanOrEqual(44);
            await clearRoleChip.click();
            await page.waitForTimeout(400);
          }
        }

        // 6. Small Mobile (320x568) + Tablet Portrait (768x1024) checks
        await page.setViewportSize({ width: 320, height: 568 });
        await page.waitForTimeout(160);
        await assertVisualIntegrity(page, `/users @ 320x568 (${theme})`);

        await page.setViewportSize({ width: 768, height: 1024 });
        await page.waitForTimeout(160);
        await assertVisualIntegrity(page, `/users @ 768x1024 (${theme})`);

        // Verify Export dropdown does not clip left edge on 768px Tablet
        const exportBtn = page.getByRole("button", { name: /export user directory options/i });
        if (await exportBtn.isVisible().catch(() => false)) {
          await exportBtn.click();
          const exportAllBtn = page.getByRole("button", { name: /full directory/i });
          await expect(exportAllBtn).toBeVisible({ timeout: 3_000 });
          const exportRect = await exportAllBtn.boundingBox();
          expect(exportRect?.x ?? -1, "Export dropdown clipped past left viewport edge on tablet").toBeGreaterThanOrEqual(0);
          await exportBtn.click();
        }

        // Tablet card More actions button must still be >= 44px
        const tabletMoreBtn = page.locator("article").getByRole("button", { name: /more actions for/i }).first();
        await expect(tabletMoreBtn).toBeVisible({ timeout: 5_000 });
        const tabletBox = await tabletMoreBtn.boundingBox();
        expect(tabletBox?.height ?? 0).toBeGreaterThanOrEqual(44);
        expect(tabletBox?.width ?? 0).toBeGreaterThanOrEqual(44);

        monitor.assertClean(`users-mobile-actions-${theme}`);
      } finally {
        await context.close();
      }
    });
  }

  test("desktop table row More actions popover preserves all actions and role sub-view", async ({
    browser,
  }) => {
    test.skip(
      !hasDevAdminCredentials(),
      "Dev Supabase credentials missing; skipping desktop /users popover E2E."
    );

    const context = await createAuthenticatedContext(browser, "super_admin", {
      viewport: { width: 1440, height: 900 },
      theme: "light",
    });
    const page = await context.newPage();
    const monitor = attachErrorMonitors(page);

    try {
      await page.goto("/users", { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
      await dismissCookieBannerIfPresent(page);

      const desktopMoreBtn = page.locator("table tbody tr").getByRole("button", { name: /more actions/i }).first();
      await expect(desktopMoreBtn).toBeVisible({ timeout: 15_000 });
      await desktopMoreBtn.click();

      const menu = page.getByRole("menu", { name: /actions for/i });
      await expect(menu).toBeVisible({ timeout: 3_000 });
      await expect(menu.getByRole("menuitem", { name: /view profile details/i })).toBeVisible();
      await expect(menu.getByRole("menuitem", { name: /edit user account/i })).toBeVisible();
      await expect(menu.getByRole("menuitem", { name: /change access role/i })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(menu).not.toBeVisible({ timeout: 3_000 });

      monitor.assertClean("users-desktop-popover");
    } finally {
      await context.close();
    }
  });
});

async function navigateToUserDetailByRole(page: Page, roleOptionRegex: RegExp): Promise<string> {
  await page.goto("/users", { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
  await dismissCookieBannerIfPresent(page);

  const filterToggle = page.getByRole("button", { name: /filter/i }).first();
  if (await filterToggle.isVisible().catch(() => false)) {
    await filterToggle.click();
  }
  const roleSelector = page.getByRole("button", { name: /filter by role/i });
  await expect(roleSelector).toBeVisible({ timeout: 10_000 });
  await roleSelector.click();
  await page.getByRole("option", { name: roleOptionRegex }).click();
  await page.waitForTimeout(600);

  const firstMoreBtn = page.locator("article").getByRole("button", { name: /more actions for/i }).first();
  await expect(firstMoreBtn).toBeVisible({ timeout: 15_000 });
  await firstMoreBtn.click();

  const sheetDialog = page.getByRole("dialog", { name: /actions for/i });
  await expect(sheetDialog).toBeVisible({ timeout: 5_000 });
  await sheetDialog.getByRole("button", { name: /view profile details/i }).click();
  await page.waitForURL(/\/users\/[^/]+$/, { timeout: 15_000 });
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
  return new URL(page.url()).pathname;
}

test.describe("11B — /users/[id] Mobile Header, Chip Scroll, and KYC Card Cleanups", () => {
  for (const theme of ["light", "dark"] as const) {
    test(`operator detail at 440x956 hides hero 3-dot, adds Assign Supervisor to header 3-dot, scrolls chips in 1 row, and cleans KYC cards (${theme})`, async ({
      browser,
    }) => {
      test.skip(
        !hasDevAdminCredentials(),
        "Dev Supabase credentials missing; skipping authenticated /users/[id] mobile E2E."
      );

      const context = await createAuthenticatedContext(browser, "super_admin", {
        viewport: { width: 440, height: 956 },
        theme,
      });
      const page = await context.newPage();
      const monitor = attachErrorMonitors(page);

      try {
        const operatorPath = await navigateToUserDetailByRole(page, /operators/i);
        await assertThemeApplied(page, theme, `${operatorPath} @ 440x956 (${theme})`);

        // 1. Feedback #1: UserDetailClient inline 3-dot must be hidden on mobile; MobilePageHeader 3-dot must be visible
        const mobileHeader = page.locator('[data-mobile-chrome-header="true"]');
        await expect(mobileHeader).toBeVisible({ timeout: 10_000 });
        const headerMoreBtn = mobileHeader.getByRole("button", { name: /more options/i });
        await expect(headerMoreBtn).toBeVisible();

        const heroMoreBtns = page.locator("main section").first().getByRole("button", { name: /more options/i });
        await expect(heroMoreBtns).toBeHidden();

        // 2. Feedback #2: Header 3-dot exposes Assign Supervisor + Assign Equipment for operator role
        await headerMoreBtn.click();
        const headerMenu = page.locator('[data-mobile-more-menu="true"]');
        await expect(headerMenu).toBeVisible({ timeout: 5_000 });
        const assignSupItem = headerMenu.getByRole("menuitem", { name: /assign supervisor/i });
        await expect(assignSupItem).toBeVisible();
        await expect(headerMenu.getByRole("menuitem", { name: /assign equipment/i })).toBeVisible();

        await assignSupItem.click();
        const assignSupDialog = page.getByRole("dialog", { name: /assign reporting supervisor/i });
        await expect(assignSupDialog).toBeVisible({ timeout: 5_000 });
        await assertVisualIntegrity(page, `${operatorPath} assign supervisor dialog @ 440x956 (${theme})`);
        await assignSupDialog.getByRole("button", { name: /^cancel$/i }).click();
        await expect(assignSupDialog).not.toBeVisible({ timeout: 3_000 });

        // 3. Feedback #3: Profile sections chips sit in one horizontal scrollable row with >=44px tap height
        const nav = page.getByRole("navigation", { name: /profile sections/i });
        await expect(nav).toBeVisible();
        const chipButtons = nav.locator("button");
        const chipCount = await chipButtons.count();
        expect(chipCount).toBeGreaterThanOrEqual(4);

        const navMetrics = await nav.evaluate((el) => {
          const buttons = Array.from(el.querySelectorAll("button"));
          const rects = buttons.map((b) => b.getBoundingClientRect());
          const firstTop = rects[0]?.top ?? 0;
          const allSameRow = rects.every((r) => Math.abs(r.top - firstTop) <= 4);
          const minHeight = Math.min(...rects.map((r) => r.height));
          return {
            allSameRow,
            minHeight,
            scrollWidth: el.scrollWidth,
            clientWidth: el.clientWidth,
            overflowX: getComputedStyle(el).overflowX,
          };
        });
        expect(navMetrics.allSameRow, "All profile section chips must be on a single horizontal row on mobile").toBe(true);
        expect(navMetrics.minHeight, "Profile section chips must be >= 44px tall on mobile").toBeGreaterThanOrEqual(44);
        expect(["auto", "scroll"]).toContain(navMetrics.overflowX);

        if (CAPTURE_SCREENSHOTS) {
          fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
          await page.screenshot({
            path: path.join(SCREENSHOT_DIR, `user-detail-overview--440x956--${theme}.png`),
            fullPage: false,
            animations: "disabled",
          });
        }

        // 4. Feedback #4 & #5: Click KYC & Documents chip -> no "X verified" pill & no "View document" button
        const docsChip = chipButtons.filter({ hasText: /kyc & documents/i });
        await docsChip.click();
        await expect(page.getByRole("heading", { name: /identity & kyc documents/i })).toBeVisible({ timeout: 5_000 });

        const docsSection = page.locator("section").filter({
          has: page.getByRole("heading", { name: /identity & kyc documents/i }),
        });
        const docsHeaderText = await docsSection.locator("header").innerText();
        expect(docsHeaderText).not.toMatch(/\b\d+\s+verified\b/i);
        expect(await docsSection.getByRole("button", { name: /view document/i }).count()).toBe(0);

        // Clicking thumbnail still opens document viewer if user has uploaded scans
        const thumbBtn = docsSection.getByRole("button", { name: /view full .* document/i }).first();
        if (await thumbBtn.isVisible().catch(() => false)) {
          await thumbBtn.click();
          const viewerDlg = page.getByRole("dialog").first();
          await expect(viewerDlg).toBeVisible({ timeout: 5_000 });
          await page.keyboard.press("Escape");
        }

        await docsSection.scrollIntoViewIfNeeded();
        await page
          .waitForFunction(
            () =>
              Array.from(document.querySelectorAll("section img")).every(
                (img) => (img as HTMLImageElement).complete
              ),
            { timeout: 10_000 }
          )
          .catch(() => {});

        await assertVisualIntegrity(page, `${operatorPath} kyc tab @ 440x956 (${theme})`);
        await runAxeAudit(page, `${operatorPath} @ 440x956 (${theme})`, "main");

        if (CAPTURE_SCREENSHOTS) {
          fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
          await page.screenshot({
            path: path.join(SCREENSHOT_DIR, `user-detail-docs--440x956--${theme}.png`),
            fullPage: false,
            animations: "disabled",
          });
        }

        // Also check 320x568 small mobile and 768x1024 tablet responsiveness on user detail
        await page.setViewportSize({ width: 320, height: 568 });
        await page.waitForTimeout(160);
        await assertVisualIntegrity(page, `${operatorPath} @ 320x568 (${theme})`);

        await page.setViewportSize({ width: 768, height: 1024 });
        await page.waitForTimeout(160);
        await assertVisualIntegrity(page, `${operatorPath} @ 768x1024 (${theme})`);

        // Restore 440x956 before next navigation
        await page.setViewportSize({ width: 440, height: 956 });
        await page.waitForTimeout(120);

        // 5. Verify non-operator profile does NOT expose Assign Supervisor in MobilePageHeader 3-dot
        if (theme === "light") {
          const nonOpPath = await navigateToUserDetailByRole(page, /supervisors/i);
          const nonOpMoreBtn = page.locator('[data-mobile-chrome-header="true"]').getByRole("button", { name: /more options/i });
          await nonOpMoreBtn.click();
          const nonOpMenu = page.locator('[data-mobile-more-menu="true"]');
          await expect(nonOpMenu).toBeVisible({ timeout: 5_000 });
          await expect(nonOpMenu.getByRole("menuitem", { name: /assign supervisor/i })).toHaveCount(0);
          await expect(nonOpMenu.getByRole("menuitem", { name: /assign equipment/i })).toHaveCount(0);
          await page.keyboard.press("Escape");
          expect(nonOpPath).toMatch(/^\/users\//);
        }

        monitor.assertClean(`user-detail-mobile-${theme}`);
      } finally {
        await context.close();
      }
    });
  }

  test("desktop 1440x900 keeps UserDetailClient 3-dot visible with Assign Supervisor for operator", async ({
    browser,
  }) => {
    test.skip(
      !hasDevAdminCredentials(),
      "Dev Supabase credentials missing; skipping desktop /users/[id] E2E."
    );

    const context = await createAuthenticatedContext(browser, "super_admin", {
      viewport: { width: 1440, height: 900 },
      theme: "light",
    });
    const page = await context.newPage();
    const monitor = attachErrorMonitors(page);

    try {
      await page.goto("/users?role=operator", { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
      await dismissCookieBannerIfPresent(page);

      const firstRowMore = page.locator("table tbody tr").getByRole("button", { name: /more actions/i }).first();
      await expect(firstRowMore).toBeVisible({ timeout: 15_000 });
      await firstRowMore.click();
      await page.getByRole("menu", { name: /actions for/i }).getByRole("menuitem", { name: /view profile details/i }).click();
      await page.waitForURL(/\/users\/[^/]+$/, { timeout: 15_000 });
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});

      const heroMoreBtn = page.locator("main section").first().getByRole("button", { name: /more options/i });
      await expect(heroMoreBtn).toBeVisible({ timeout: 10_000 });
      await heroMoreBtn.click();
      await expect(page.getByRole("button", { name: /assign supervisor/i })).toBeVisible({ timeout: 3_000 });
      await page.keyboard.press("Escape");

      // Desktop KYC & Documents parity: no "X verified" chip and no "View document" button
      const docsChip = page
        .getByRole("navigation", { name: /profile sections/i })
        .locator("button")
        .filter({ hasText: /kyc & documents/i });
      await docsChip.click();
      await expect(page.getByRole("heading", { name: /identity & kyc documents/i })).toBeVisible({ timeout: 5_000 });
      const docsSection = page.locator("section").filter({
        has: page.getByRole("heading", { name: /identity & kyc documents/i }),
      });
      expect(await docsSection.locator("header").innerText()).not.toMatch(/\b\d+\s+verified\b/i);
      expect(await docsSection.getByRole("button", { name: /view document/i }).count()).toBe(0);
      await page
        .waitForFunction(
          () =>
            Array.from(document.querySelectorAll("section img")).every(
              (img) => (img as HTMLImageElement).complete
            ),
          { timeout: 10_000 }
        )
        .catch(() => {});
      await assertVisualIntegrity(page, "user detail @ 1440x900 (light)");

      monitor.assertClean("user-detail-desktop");
    } finally {
      await context.close();
    }
  });
});
