import fs from "node:fs";
import path from "node:path";
import { test, expect, type Locator, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { createAuthenticatedContext, hasDevAdminCredentials } from "./helpers/auth";
import {
  assertThemeApplied,
  assertVisualIntegrity,
  attachErrorMonitors,
} from "./helpers/viewports";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const CAPTURE_DIR = process.env.QA_MORPH_SCREENSHOT_DIR || "";

async function maybeCapture(page: Page, filename: string) {
  if (!CAPTURE_DIR) return;
  fs.mkdirSync(CAPTURE_DIR, { recursive: true });
  await page.screenshot({ path: path.join(CAPTURE_DIR, filename), fullPage: false });
}

async function assertTriggerRestored(trigger: Locator, label: string) {
  await expect(trigger, `[${label}] trigger should remain visible`).toBeVisible();
  await expect
    .poll(
      async () => {
        return trigger.evaluate((el) => parseFloat(window.getComputedStyle(el).opacity || "1"));
      },
      { timeout: 3_000, message: `[${label}] trigger opacity did not restore to 1` }
    )
    .toBeGreaterThan(0.95);
}

async function verifyOverlayMorphAndClose(
  page: Page,
  trigger: Locator,
  panelSelector: string,
  scrimSelector: string,
  label: string,
  screenshotName?: string
) {
  await trigger.scrollIntoViewIfNeeded();
  await trigger.click();

  const panel = page.locator(panelSelector).last();
  await expect(panel, `[${label}] panel should mount`).toBeVisible({ timeout: 5_000 });
  await expect(panel, `[${label}] panel should use MorphOverlaySurface`).toHaveAttribute(
    "data-morph-overlay",
    /(animating|settled)/
  );
  await expect(panel, `[${label}] overlay should settle`).toHaveAttribute(
    "data-morph-overlay",
    "settled",
    { timeout: 3_000 }
  );

  // Non-blur scrim verification (60fps compositor invariant)
  const scrim = page.locator(scrimSelector).last();
  if ((await scrim.count()) > 0) {
    const blur = await scrim.evaluate((el) => {
      const cs = window.getComputedStyle(el);
      return `${cs.backdropFilter || ""} ${(cs as any).webkitBackdropFilter || ""}`.trim();
    });
    expect(blur, `[${label}] scrim must not apply backdrop-blur`).not.toContain("blur");
  }

  // Ensure panel sits inside viewport with no cutoff
  const box = await panel.boundingBox();
  const vp = page.viewportSize()!;
  expect(box, `[${label}] panel boundingBox`).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.y).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(vp.width + 2);
  expect(box!.y + box!.height).toBeLessThanOrEqual(vp.height + 2);

  if (screenshotName) {
    await maybeCapture(page, screenshotName);
  }

  // Dismiss via Escape (fallback Cancel button if needed)
  await page.keyboard.press("Escape");
  await expect(panel, `[${label}] overlay should unmount after Escape`).toBeHidden({
    timeout: 4_000,
  });
  await assertTriggerRestored(trigger, label);
}

async function verifyPopoverMorphAndClose(
  page: Page,
  trigger: Locator,
  label: string,
  screenshotName?: string
) {
  await trigger.scrollIntoViewIfNeeded();
  await trigger.click();

  const popover = page.locator('[data-portal-dropdown="true"][data-morph-popover]').last();
  await expect(popover, `[${label}] morph popover should mount`).toBeVisible({ timeout: 4_000 });
  await expect(popover, `[${label}] popover should settle`).toHaveAttribute(
    "data-morph-popover",
    "settled",
    { timeout: 3_000 }
  );

  // Confirm no heavy backdrop-blur on morphed popover
  const hasBlur = await popover.evaluate((el) => {
    const cs = window.getComputedStyle(el);
    return `${cs.backdropFilter || ""} ${(cs as any).webkitBackdropFilter || ""}`.includes("blur");
  });
  expect(hasBlur, `[${label}] morph popover must avoid backdrop-blur`).toBe(false);

  // Strictly clamped inside viewport bounds down to 320px phones
  const box = await popover.boundingBox();
  const vp = page.viewportSize()!;
  expect(box, `[${label}] popover boundingBox`).not.toBeNull();
  expect(box!.x, `[${label}] left edge >= 4px`).toBeGreaterThanOrEqual(4);
  expect(box!.y, `[${label}] top edge >= 4px`).toBeGreaterThanOrEqual(4);
  expect(box!.x + box!.width, `[${label}] right edge <= vp-4`).toBeLessThanOrEqual(vp.width - 4);
  expect(box!.y + box!.height, `[${label}] bottom edge <= vp-4`).toBeLessThanOrEqual(vp.height - 4);

  if (screenshotName) {
    await maybeCapture(page, screenshotName);
  }

  await page.keyboard.press("Escape");
  await expect(popover, `[${label}] popover should dismiss on Escape`).toBeHidden({
    timeout: 4_000,
  });
  await assertTriggerRestored(trigger, label);
}

async function suppressCookieBanner(context: import("@playwright/test").BrowserContext) {
  await context.addInitScript(() => {
    try {
      localStorage.setItem("cookie-consent", "accepted");
    } catch {
      // Ignore storage errors
    }
  });
}

async function dismissCookieBannerIfPresent(page: Page) {
  const acceptBtn = page.getByRole("button", { name: /^Accept All$/i }).first();
  if ((await acceptBtn.count()) > 0 && (await acceptBtn.isVisible().catch(() => false))) {
    await acceptBtn.click();
    await page.waitForTimeout(150);
  }
}

async function expandMonitorFilters(page: Page) {
  const filterToggle = page.locator('button[aria-controls="filter-panel-content"]').first();
  await expect(filterToggle).toBeVisible({ timeout: 15_000 });
  await expect(async () => {
    const expanded = await filterToggle.getAttribute("aria-expanded");
    if (expanded !== "true") {
      await filterToggle.click();
    }
    await expect(filterToggle).toHaveAttribute("aria-expanded", "true", { timeout: 1_500 });
  }).toPass({ timeout: 12_000 });
  // Allow FilterToolbar CSS grid transition to settle cleanly
  await page.waitForTimeout(420);
}

test.describe("17 — /operations Container Transform (Origin Morph) Across Web & Responsive Tiers", () => {
  test.skip(
    !hasDevAdminCredentials(),
    "Dev Supabase credentials missing; skipping live /operations morph E2E suite."
  );

  for (const theme of ["light", "dark"] as const) {
    test(`desktop 1536x791 (${theme}): header Assign Operator, table Assign & Enter Shift, FilterDropdowns & CustomDatePicker morph cleanly`, async ({
      browser,
    }) => {
      const context = await createAuthenticatedContext(browser, "super_admin", {
        viewport: { width: 1536, height: 791 },
        theme,
      });
      await suppressCookieBanner(context);
      const page = await context.newPage();
      const monitor = attachErrorMonitors(page);

      try {
        await page.goto("/operations", { waitUntil: "domcontentloaded" });
        await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
        const headerAssignBtn = page.getByRole("button", { name: /^Assign Operator$/i }).first();
        await expect(headerAssignBtn).toBeVisible({ timeout: 20_000 });
        await expect(page.locator('button[aria-controls="filter-panel-content"]').first()).toBeVisible({
          timeout: 20_000,
        });
        await dismissCookieBannerIfPresent(page);
        await assertThemeApplied(page, theme, `ops-desktop-${theme}`);
        await assertVisualIntegrity(page, `ops-desktop-${theme}-initial`);

        // 1. Header [Assign Operator] -> AssignOperatorDrawer via Drawer + MorphOverlaySurface
        await verifyOverlayMorphAndClose(
          page,
          headerAssignBtn,
          '[data-drawer-panel="true"][data-drawer-position="modal"]',
          '[data-drawer-scrim="true"]',
          `header-assign-${theme}`,
          `ops-desktop-${theme}-assign-drawer.png`
        );

        // 2. Expand FilterToolbar -> Shift, Client, Status FilterDropdowns + CustomDatePicker -> MorphPopoverSurface
        await expandMonitorFilters(page);

        const shiftBtn = page.locator('#filter-panel-content button').filter({ hasText: /^Shift:/i }).first();
        await expect(shiftBtn).toBeVisible();
        await verifyPopoverMorphAndClose(
          page,
          shiftBtn,
          `filter-shift-${theme}`,
          `ops-desktop-${theme}-shift-popover.png`
        );

        const clientBtn = page.locator('#filter-panel-content button').filter({ hasText: /^Client:/i }).first();
        await expect(clientBtn).toBeVisible();
        await verifyPopoverMorphAndClose(page, clientBtn, `filter-client-${theme}`);

        const statusBtn = page.locator('#filter-panel-content button').filter({ hasText: /^Status:/i }).first();
        await expect(statusBtn).toBeVisible();
        await verifyPopoverMorphAndClose(page, statusBtn, `filter-status-${theme}`);

        const dateBtn = page.locator('#filter-panel-content button[aria-haspopup="dialog"]').first();
        await expect(dateBtn).toBeVisible();
        await verifyPopoverMorphAndClose(
          page,
          dateBtn,
          `datepicker-${theme}`,
          `ops-desktop-${theme}-datepicker-popover.png`
        );

        // 3. Table "Assign" / "Activate & Assign" (or Machine cell trigger)
        const tableAssignBtn = page.locator('tbody button[data-assign-trigger="true"]').first();
        const machineAssignBtn = page.locator("tbody tr td:nth-child(3) button").first();
        if ((await tableAssignBtn.count()) > 0) {
          await verifyOverlayMorphAndClose(
            page,
            tableAssignBtn,
            '[data-morph-overlay]',
            '[data-drawer-scrim="true"], div.fixed.inset-0.bg-black\\/45',
            `table-assign-${theme}`
          );
        } else if ((await machineAssignBtn.count()) > 0) {
          await verifyOverlayMorphAndClose(
            page,
            machineAssignBtn,
            '[data-morph-overlay]',
            '[data-drawer-scrim="true"], div.fixed.inset-0.bg-black\\/45',
            `table-machine-assign-${theme}`
          );
        }

        // 4. Table "Enter Shift" / "Edit Shift" / "Add Shift" -> AssistedShiftEntryModal
        const enterShiftBtn = page
          .locator("tbody button")
          .filter({ hasText: /Enter Shift|Edit Shift|Add Shift/i })
          .first();
        if ((await enterShiftBtn.count()) > 0) {
          await verifyOverlayMorphAndClose(
            page,
            enterShiftBtn,
            '[role="dialog"][data-morph-overlay]',
            "div.fixed.inset-0.bg-black\\/45",
            `table-enter-shift-${theme}`,
            `ops-desktop-${theme}-shift-entry.png`
          );
        }

        // 5. WCAG 2.2 AA accessibility check on /operations
        const axe = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
        const severe = axe.violations.filter(
          (v) => v.impact === "critical" || v.impact === "serious"
        );
        expect(severe, `WCAG severe violations on /operations (${theme})`).toEqual([]);

        monitor.assertClean(`ops-desktop-${theme}`);
      } finally {
        await context.close();
      }
    });
  }

  for (const vp of [
    { name: "tablet-768", width: 768, height: 1024, theme: "light" as const },
    { name: "mobile-440", width: 440, height: 956, theme: "light" as const },
    { name: "mobile-375", width: 375, height: 812, theme: "dark" as const },
    { name: "small-mobile-320", width: 320, height: 568, theme: "light" as const },
  ]) {
    test(`${vp.name} (${vp.width}x${vp.height}, ${vp.theme}): clamped popovers, Action Dialog morph + CTA handoff & zero horizontal overflow`, async ({
      browser,
    }) => {
      const context = await createAuthenticatedContext(browser, "super_admin", {
        viewport: { width: vp.width, height: vp.height },
        theme: vp.theme,
      });
      await suppressCookieBanner(context);
      const page = await context.newPage();
      const monitor = attachErrorMonitors(page);

      try {
        await page.goto("/operations", { waitUntil: "domcontentloaded" });
        await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
        const shiftToggle = page.locator('button[aria-controls="filter-panel-content"]').first();
        await expect(shiftToggle).toBeVisible({ timeout: 20_000 });
        await dismissCookieBannerIfPresent(page);
        await assertThemeApplied(page, vp.theme, vp.name);
        await assertVisualIntegrity(page, `${vp.name}-initial`);

        // Popovers must clamp safely within 320px/375px/440px/768px viewports
        await expandMonitorFilters(page);
        const shiftBtn = page.locator('#filter-panel-content button').filter({ hasText: /^Shift:/i }).first();
        await expect(shiftBtn).toBeVisible({ timeout: 15_000 });
        await verifyPopoverMorphAndClose(page, shiftBtn, `${vp.name}-shift-filter`);

        const dateBtn = page.locator('#filter-panel-content button[aria-haspopup="dialog"]').first();
        await expect(dateBtn).toBeVisible();
        await verifyPopoverMorphAndClose(
          page,
          dateBtn,
          `${vp.name}-datepicker`,
          `ops-${vp.name}-datepicker.png`
        );

        // Card 3-dot ActionDrawerTrigger -> centered Action Dialog (zero bottom-sheet drawer) -> primary CTA hands off smoothly to morphing modal
        const moreCardBtn = page.getByRole("button", { name: /^More actions/i }).first();
        if ((await moreCardBtn.count()) > 0 && (await moreCardBtn.isVisible())) {
          await moreCardBtn.scrollIntoViewIfNeeded();
          await moreCardBtn.click();

          const actionDialog = page.locator('[role="dialog"][data-action-dialog="true"][data-morph-overlay]').last();
          await expect(actionDialog).toBeVisible({ timeout: 5_000 });
          await expect(actionDialog).toHaveAttribute("data-morph-overlay", "settled", {
            timeout: 3_000,
          });
          await expect(page.locator(".rounded-t-\\[24px\\]")).toHaveCount(0);
          await maybeCapture(page, `ops-${vp.name}-action-dialog.png`);

          const primaryCta = actionDialog
            .locator("button:visible")
            .filter({ hasText: /Assign Operator|Activate & Assign|Enter Shift|Edit Entry|Edit Shift|Add Shift/i })
            .last();
          await expect(primaryCta).toBeVisible({ timeout: 4_000 });
          await primaryCta.click();

          await expect(actionDialog).toBeHidden({ timeout: 3_000 });
          const overlay = page.locator("[data-morph-overlay]").last();
          await expect(overlay).toBeVisible({ timeout: 5_000 });
          await expect(overlay).toHaveAttribute("data-morph-overlay", "settled", {
            timeout: 3_000,
          });
          await maybeCapture(page, `ops-${vp.name}-card-morph.png`);

          await page.keyboard.press("Escape");
          await expect(overlay).toBeHidden({ timeout: 4_000 });
          await assertTriggerRestored(moreCardBtn, `${vp.name}-card-menu`);
        }

        await assertVisualIntegrity(page, `${vp.name}-final`);
        monitor.assertClean(vp.name);
      } finally {
        await context.close();
      }
    });
  }

  test("desktop 1536x735: CustomDatePicker switches Single Date <-> Date Range, filters Monitor via ?from=&to=, and shows Date column", async ({
    browser,
  }) => {
    const context = await createAuthenticatedContext(browser, "super_admin", {
      viewport: { width: 1536, height: 735 },
      theme: "light",
    });
    await suppressCookieBanner(context);
    const page = await context.newPage();
    const monitor = attachErrorMonitors(page);

    try {
      await page.goto("/operations", { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
      await dismissCookieBannerIfPresent(page);
      await expandMonitorFilters(page);

      const dateBtn = page
        .locator('#filter-panel-content button[aria-haspopup="dialog"]')
        .first();
      await expect(dateBtn).toBeVisible({ timeout: 15_000 });
      await dateBtn.click();

      const dialog = page.getByRole("dialog", { name: /Select date/i }).last();
      await expect(dialog).toBeVisible({ timeout: 5_000 });

      // Built-in mode switcher: Single Date | Date Range
      await dialog.getByRole("tab", { name: "Date Range" }).click();
      const applyBtn = dialog.getByRole("button", { name: /Apply Range/i });
      await expect(applyBtn).toBeVisible({ timeout: 5_000 });

      // Pick start and end dates in the visible month (e.g. 25 -> 31)
      const day25 = dialog.getByRole("button", { name: /\b25-\d{2}-\d{4}\b/ }).first();
      const day31 = dialog.getByRole("button", { name: /31-\d{2}-\d{4}/ }).first();
      await day25.click();
      await day31.click();
      await expect(applyBtn).toBeEnabled();
      await maybeCapture(page, "ops-desktop-range-popover-1536x735.png");
      await applyBtn.click();

      // URL & range banner & Date column update cleanly
      await page.waitForURL(/from=\d{4}-\d{2}-25&to=\d{4}-\d{2}-31/, { timeout: 15_000 });
      await expect(page.getByText(/Viewing shift roster from/i)).toBeVisible({
        timeout: 10_000,
      });
      await expect(page.getByRole("columnheader", { name: /^Date$/i })).toBeVisible({
        timeout: 10_000,
      });
      await assertVisualIntegrity(page, "ops-desktop-range-1536x735");
      await maybeCapture(page, "ops-desktop-range-active-1536x735.png");

      // Return to Today resets cleanly
      await page.getByRole("button", { name: /Return to Today/i }).click();
      await page.waitForURL((url) => !url.searchParams.has("from") && !url.searchParams.has("to"), {
        timeout: 15_000,
      });
      await expect(page.getByRole("columnheader", { name: /^Date$/i })).toHaveCount(0);

      monitor.assertClean("ops-range-desktop");
    } finally {
      await context.close();
    }
  });
});
