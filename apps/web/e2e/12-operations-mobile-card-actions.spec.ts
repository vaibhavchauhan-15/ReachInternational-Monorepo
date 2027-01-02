import fs from "node:fs";
import path from "node:path";
import { test, expect, type Locator, type Page } from "@playwright/test";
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

/**
 * Verifies the screenshot-matched Action Dialog header, centered dialog bounds, & button invariants:
 * - Centered Container Transform Dialog (`data-morph-overlay` & `data-action-dialog="true"`, zero bottom sheet drawer)
 * - Status badge sits at the top right (strictly right of title, left of close button)
 * - Info card displays `Shift`, `Client` (never `Asset ID`), and `Equipment`
 * - `Cancel` button is a solid rose-shaded button (never ghost/transparent)
 * - Primary CTA is a solid blue-shaded button
 */
async function assertActionDialogContract(
  page: Page,
  container: Locator,
  label: string,
  options: { expectCloseBtn: boolean }
) {
  await expect(container, `${label}: dialog must carry data-action-dialog="true"`).toHaveAttribute(
    "data-action-dialog",
    "true"
  );
  await expect(container, `${label}: dialog must morph via MorphOverlaySurface`).toHaveAttribute(
    "data-morph-overlay",
    "settled",
    { timeout: 3_000 }
  );

  // Zero bottom-sheet drawer markup or edge-clamped popover should be present on /operations
  await expect(page.locator(".rounded-t-\\[24px\\]")).toHaveCount(0);

  const vp = page.viewportSize()!;
  const dialogBounds = await container.boundingBox();
  expect(dialogBounds, `${label}: dialog bounds`).not.toBeNull();
  if (dialogBounds) {
    const centerDiffX = Math.abs(dialogBounds.x + dialogBounds.width / 2 - vp.width / 2);
    expect(
      centerDiffX,
      `${label}: Action Dialog must remain horizontally centered (diff ${centerDiffX.toFixed(1)}px)`
    ).toBeLessThanOrEqual(4);
    expect(dialogBounds.x, `${label}: left margin >= 8px`).toBeGreaterThanOrEqual(8);
    expect(
      dialogBounds.x + dialogBounds.width,
      `${label}: right margin <= vp - 8px`
    ).toBeLessThanOrEqual(vp.width - 8);
    expect(
      dialogBounds.y + dialogBounds.height,
      `${label}: bottom margin <= vp - 8px (never bottom-flush drawer)`
    ).toBeLessThanOrEqual(vp.height - 8);
  }

  await expect(container.getByText(/^shift$/i).first()).toBeVisible();
  await expect(container.getByText(/^client$/i).first()).toBeVisible();
  await expect(container.getByText(/^equipment$/i).first()).toBeVisible();
  await expect(container).not.toContainText(/asset id/i);

  const badge = container.locator(".badge-base").first();
  const titleEl = container.locator("h4").first();
  await expect(badge).toBeVisible();
  await expect(titleEl).toBeVisible();

  const [badgeBox, titleBox, containerBox] = await Promise.all([
    badge.boundingBox(),
    titleEl.boundingBox(),
    container.boundingBox(),
  ]);
  expect(badgeBox, `${label}: badge box`).not.toBeNull();
  expect(titleBox, `${label}: title box`).not.toBeNull();
  expect(containerBox, `${label}: container box`).not.toBeNull();
  if (badgeBox && titleBox && containerBox) {
    expect(
      badgeBox.x,
      `${label}: status badge must sit at the top right (right of title)`
    ).toBeGreaterThanOrEqual(titleBox.x + titleBox.width - 2);
    expect(
      badgeBox.y - containerBox.y,
      `${label}: status badge must sit near the top header row`
    ).toBeLessThanOrEqual(72);
    expect(
      badgeBox.x + badgeBox.width,
      `${label}: status badge must stay inside drawer bounds`
    ).toBeLessThanOrEqual(containerBox.x + containerBox.width + 1);
  }

  if (options.expectCloseBtn) {
    const closeBtn = container.getByRole("button", { name: /close actions/i });
    const closeBox = await closeBtn.boundingBox();
    if (badgeBox && closeBox) {
      expect(
        badgeBox.x + badgeBox.width,
        `${label}: status badge must sit left of the close button`
      ).toBeLessThanOrEqual(closeBox.x + 12);
    }
  }

  const cancelBtn = container.getByRole("button", { name: /^cancel$/i });
  await expect(cancelBtn).toBeVisible();
  const cancelStyle = await cancelBtn.evaluate((el) => {
    const cs = window.getComputedStyle(el);
    const toRgba = (raw: string) => {
      const canvas = document.createElement("canvas");
      canvas.width = 1;
      canvas.height = 1;
      const ctx = canvas.getContext("2d");
      if (!ctx) return { raw, r: 0, g: 0, b: 0, a: 0 };
      ctx.fillStyle = raw;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, aByte] = ctx.getImageData(0, 0, 1, 1).data;
      return { raw, r, g, b, a: aByte / 255 };
    };
    return {
      bg: toRgba(cs.backgroundColor),
      fg: toRgba(cs.color),
      borderWidth: parseFloat(cs.borderTopWidth) || 0,
    };
  });
  expect(cancelStyle.bg.a, `${label}: Cancel button must have tinted background (got ${cancelStyle.bg.raw})`).toBeGreaterThan(0.1);
  expect(cancelStyle.borderWidth, `${label}: Cancel button must have hairline tinted border`).toBeGreaterThanOrEqual(1);
  expect(cancelStyle.fg.r, `${label}: Cancel button text must be rose/red-shaded (got ${cancelStyle.fg.raw})`).toBeGreaterThan(cancelStyle.fg.b + 20);
  expect(cancelStyle.bg.r, `${label}: Cancel button surface must be soft red-shaded (got ${cancelStyle.bg.raw})`).toBeGreaterThanOrEqual(cancelStyle.bg.g);
}

test.describe("12 — /operations Container Transform Action Dialog & 3-Dot Parity", () => {
  for (const theme of ["light", "dark"] as const) {
    test(`assigned & unassigned centered Action Dialogs at 440x956 remove drawer, use lightweight non-blur scrim, red Cancel & top-right badge (${theme})`, async ({
      browser,
    }) => {
      test.skip(
        !hasDevAdminCredentials(),
        "Dev Supabase credentials missing; skipping authenticated /operations mobile E2E."
      );

      const context = await createAuthenticatedContext(browser, "super_admin", {
        viewport: { width: 440, height: 956 },
        theme,
      });
      const page = await context.newPage();
      const monitor = attachErrorMonitors(page);

      try {
        await page.goto("/operations", { waitUntil: "domcontentloaded" });
        await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
        await dismissCookieBannerIfPresent(page);
        await assertThemeApplied(page, theme, `/operations @ 440x956 (${theme})`);

        // Locate assigned mobile shift cards
        const assignedMoreBtns = page.locator(
          '.block.lg\\:hidden button[aria-label^="More actions for "]:not([aria-label*="Unassigned Machine"]):not([aria-label*="Breakdown Machine"]):not([aria-label*="Under Maintenance"])'
        );
        await expect(assignedMoreBtns.first()).toBeVisible({ timeout: 15_000 });
        expect(await assignedMoreBtns.count()).toBeGreaterThan(0);

        const firstMoreBtn = assignedMoreBtns.first();
        const firstCard = firstMoreBtn.locator("xpath=ancestor::div[contains(@class,'rounded-xl')][1]");
        await firstCard.scrollIntoViewIfNeeded();
        await expect(firstMoreBtn).toBeVisible({ timeout: 5_000 });

        // 1. Trigger >= 44x44px, strictly right of status badge, no bottom action buttons
        await expect.poll(async () => {
          const b = await firstMoreBtn.boundingBox();
          return b?.width ?? 0;
        }, { timeout: 5_000 }).toBeGreaterThanOrEqual(44);
        const [moreBox, badgeBox, cardBox] = await Promise.all([
          firstMoreBtn.boundingBox(),
          firstCard.locator(".badge-base").first().boundingBox(),
          firstCard.boundingBox(),
        ]);
        expect(moreBox?.width ?? 0).toBeGreaterThanOrEqual(44);
        expect(moreBox?.height ?? 0).toBeGreaterThanOrEqual(44);
        if (moreBox && badgeBox && cardBox) {
          expect(moreBox.x).toBeGreaterThanOrEqual(badgeBox.x + badgeBox.width - 1);
          expect(moreBox.x + moreBox.width).toBeLessThanOrEqual(cardBox.x + cardBox.width + 1);
        }
        await expect(firstCard.getByRole("button", { name: /^enter shift$|^edit shift$|^add shift$|^edit entry$/i })).toHaveCount(0);
        await expect(firstCard.getByRole("button", { name: /^call /i })).toHaveCount(0);
        await expect(firstCard.getByRole("button", { name: /whatsapp/i })).toHaveCount(0);

        // 2. Operator name truncation threshold invariant (<= 20 chars)
        const cardNameCheck = await page.evaluate(() => {
          const triggers = Array.from(
            document.querySelectorAll('.block.lg\\:hidden button[aria-label^="More actions for "]')
          );
          const issues: string[] = [];
          for (const btn of triggers) {
            const card = btn.closest(".rounded-xl");
            if (!card) continue;
            const titleEl = card.querySelector("[title]");
            if (!titleEl) continue;
            const fullName = titleEl.getAttribute("title")?.trim() || "";
            const shownName = (titleEl.textContent || "").trim();
            if (shownName.length > 20) {
              issues.push(`Name exceeded 20 chars: "${shownName}"`);
            }
            if (fullName.replace(/\s+/g, " ").length > 20 && !shownName.endsWith("...")) {
              issues.push(`Long name "${fullName}" rendered as "${shownName}" without "..."`);
            }
          }
          return { checked: triggers.length, issues };
        });
        expect(cardNameCheck.checked).toBeGreaterThan(0);
        expect(cardNameCheck.issues, cardNameCheck.issues.join("\n")).toEqual([]);

        // 3. Open assigned centered Action Dialog via Container Transform from 3-dot trigger
        const cardSerialMatch = (await firstCard.textContent())?.match(/\(SN:\s*([^)]+)\)/i);
        const expectedSerial = cardSerialMatch ? cardSerialMatch[1].trim() : null;
        await firstMoreBtn.click();
        const actionDialog = page.getByRole("dialog", { name: /actions for/i });
        await expect(actionDialog).toBeVisible({ timeout: 5_000 });

        // Lightweight scrim: zero backdrop-filter blur
        const scrimBlur = await page.locator('[data-action-drawer-scrim="true"]').evaluate((el) => {
          const cs = window.getComputedStyle(el);
          return cs.backdropFilter || (cs as unknown as { webkitBackdropFilter?: string }).webkitBackdropFilter || "none";
        });
        expect(scrimBlur, `Dialog scrim must avoid heavy backdrop-blur, got: ${scrimBlur}`).toBe("none");

        await assertActionDialogContract(page, actionDialog, `assigned action dialog (${theme})`, {
          expectCloseBtn: true,
        });

        // Equipment row displays serial number when present
        if (expectedSerial) {
          await expect(actionDialog).toContainText(expectedSerial);
        }

        // Contact Operator 2-column grid + solid blue primary CTA
        await expect(actionDialog.getByText(/contact operator/i)).toBeVisible();
        await expect(actionDialog.getByRole("button", { name: /call operator/i })).toBeVisible();
        await expect(actionDialog.getByRole("button", { name: /whatsapp reminder/i })).toBeVisible();
        const primaryBtn = actionDialog.getByRole("button", { name: /enter shift|edit entry|add shift/i });
        await expect(primaryBtn).toBeVisible();
        await expect(actionDialog).not.toContainText(/add shift entry/i);

        const primaryStyle = await primaryBtn.evaluate((el) => {
          const cs = window.getComputedStyle(el);
          const toRgba = (raw: string) => {
            const canvas = document.createElement("canvas");
            canvas.width = 1;
            canvas.height = 1;
            const ctx = canvas.getContext("2d");
            if (!ctx) return { raw, r: 0, g: 0, b: 0, a: 0 };
            ctx.fillStyle = raw;
            ctx.fillRect(0, 0, 1, 1);
            const [r, g, b, aByte] = ctx.getImageData(0, 0, 1, 1).data;
            return { raw, r, g, b, a: aByte / 255 };
          };
          return {
            bg: toRgba(cs.backgroundColor),
            fg: toRgba(cs.color),
            borderWidth: parseFloat(cs.borderTopWidth) || 0,
          };
        });
        expect(primaryStyle.bg.a, `Primary CTA must have soft blue-tinted background (${primaryStyle.bg.raw})`).toBeGreaterThan(0.1);
        expect(primaryStyle.borderWidth, "Primary CTA must have hairline blue border").toBeGreaterThanOrEqual(1);
        expect(primaryStyle.fg.b, `Primary CTA text must be blue-shaded (${primaryStyle.fg.raw})`).toBeGreaterThan(primaryStyle.fg.r + 30);
        expect(primaryStyle.bg.b, `Primary CTA surface must be soft blue-shaded (${primaryStyle.bg.raw})`).toBeGreaterThanOrEqual(primaryStyle.bg.r);

        // All visible buttons inside dialog must be >= 44px tall
        const dialogButtons = actionDialog.locator("button");
        const dialogBtnCount = await dialogButtons.count();
        for (let i = 0; i < dialogBtnCount; i++) {
          const b = dialogButtons.nth(i);
          if (!(await b.isVisible())) continue;
          const box = await b.boundingBox();
          expect(box?.height ?? 0, `Action Dialog button #${i} height must be >= 44px`).toBeGreaterThanOrEqual(44);
        }

        await assertVisualIntegrity(page, `/operations action dialog @ 440x956 (${theme})`);
        await runAxeAudit(page, `/operations action dialog (${theme})`, '[role="dialog"]');

        if (CAPTURE_SCREENSHOTS) {
          fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
          await page.screenshot({
            path: path.join(SCREENSHOT_DIR, `operations-mobile-card-dialog--440x956--${theme}.png`),
            fullPage: false,
            animations: "disabled",
          });
        }

        // Escape shrinks Action Dialog cleanly back into trigger and restores focus & opacity
        await page.keyboard.press("Escape");
        await expect(actionDialog).not.toBeVisible({ timeout: 3_000 });
        await expect(firstMoreBtn).toBeFocused();
        const triggerVisualOp = await firstMoreBtn
          .locator('[data-action-drawer-trigger-visual="true"]')
          .evaluate((el) => parseFloat(window.getComputedStyle(el).opacity || "1"));
        expect(triggerVisualOp).toBeGreaterThan(0.95);

        // 4. Verify unassigned machine Action Dialog (Shift · Model · Serial inline subtitle, no contact section, Client label, blue Assign, red Cancel)
        const unassignedMoreBtn = page
          .locator(
            '.block.lg\\:hidden button[aria-label*="Unassigned Machine"], .block.lg\\:hidden button[aria-label*="Breakdown Machine"], .block.lg\\:hidden button[aria-label*="Under Maintenance"]'
          )
          .first();
        if (await unassignedMoreBtn.isVisible({ timeout: 3_000 }).catch(() => false)) {
          const unassignedCard = unassignedMoreBtn.locator(
            "xpath=ancestor::div[contains(@class,'rounded-xl')][1]"
          );
          await unassignedCard.scrollIntoViewIfNeeded();
          const uCardText = (await unassignedCard.textContent()) || "";
          const uSerialMatch = uCardText.match(/\(SN:\s*([^)]+)\)/i);
          const uExpectedSerial = uSerialMatch ? uSerialMatch[1].trim() : null;

          await expect(
            unassignedCard.getByRole("button", { name: /assign operator|activate & assign/i })
          ).toHaveCount(0);

          await unassignedMoreBtn.click();
          const uDialog = page.getByRole("dialog", { name: /actions for/i });
          await expect(uDialog).toBeVisible({ timeout: 5_000 });

          await assertActionDialogContract(page, uDialog, `unassigned action dialog (${theme})`, {
            expectCloseBtn: true,
          });

          // Unassigned header omits duplicate Shift · Model · Serial subtitle (already shown in card below)
          await expect(uDialog.locator("h4 + p")).toHaveCount(0);
          if (uExpectedSerial) {
            await expect(uDialog).toContainText(uExpectedSerial);
          }

          await expect(uDialog.getByText(/contact operator/i)).toHaveCount(0);
          await expect(uDialog.getByRole("button", { name: /assign operator|activate & assign/i })).toBeVisible();
          await runAxeAudit(page, `/operations unassigned action dialog (${theme})`, '[role="dialog"]');

          if (CAPTURE_SCREENSHOTS) {
            fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
            await page.screenshot({
              path: path.join(SCREENSHOT_DIR, `operations-mobile-unassigned-dialog--440x956--${theme}.png`),
              fullPage: false,
              animations: "disabled",
            });
          }

          // Test 320x568 with Action Dialog open to confirm zero clipping / overflow
          await page.setViewportSize({ width: 320, height: 568 });
          await page.waitForTimeout(160);
          await assertVisualIntegrity(page, `/operations unassigned action dialog @ 320x568 (${theme})`);

          await page.keyboard.press("Escape");
          await expect(uDialog).not.toBeVisible({ timeout: 3_000 });
          await page.setViewportSize({ width: 440, height: 956 });
          await page.waitForTimeout(120);
        }

        // 5. Verify assigned Action Dialog at compact mobile 320x568 & standard 375x812
        await page.setViewportSize({ width: 375, height: 812 });
        await page.waitForTimeout(160);
        await assertVisualIntegrity(page, `/operations @ 375x812 (${theme})`);

        await page.setViewportSize({ width: 320, height: 568 });
        await page.waitForTimeout(160);
        const compactBtn = assignedMoreBtns.first();
        await compactBtn.scrollIntoViewIfNeeded();
        await compactBtn.click();
        const compactDialog = page.getByRole("dialog", { name: /actions for/i });
        await expect(compactDialog).toBeVisible({ timeout: 5_000 });
        await assertActionDialogContract(page, compactDialog, `assigned action dialog @ 320x568 (${theme})`, {
          expectCloseBtn: true,
        });
        await assertVisualIntegrity(page, `/operations assigned action dialog @ 320x568 (${theme})`);
        if (CAPTURE_SCREENSHOTS && theme === "light") {
          fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
          await page.screenshot({
            path: path.join(SCREENSHOT_DIR, `operations-mobile-card-dialog--320x568--${theme}.png`),
            fullPage: false,
            animations: "disabled",
          });
        }
        await page.keyboard.press("Escape");
        await expect(compactDialog).not.toBeVisible({ timeout: 3_000 });

        // 6. Verify tablet (768x1024) ALSO opens centered Container Transform Dialog (no edge popover)
        await page.setViewportSize({ width: 768, height: 1024 });
        await page.waitForTimeout(200);
        const tabletMoreBtn = page
          .locator(
            '.block.lg\\:hidden button[aria-label^="More actions for "]:not([aria-label*="Unassigned Machine"]):not([aria-label*="Breakdown Machine"]):not([aria-label*="Under Maintenance"])'
          )
          .first();
        await expect(tabletMoreBtn).toBeVisible({ timeout: 5_000 });
        await tabletMoreBtn.click();
        const tabletDialog = page.getByRole("dialog", { name: /actions for/i });
        await expect(tabletDialog).toBeVisible({ timeout: 3_000 });
        await assertActionDialogContract(page, tabletDialog, `tablet action dialog (${theme})`, {
          expectCloseBtn: true,
        });
        await expect(tabletDialog.getByRole("button", { name: /call operator/i })).toBeVisible();
        await expect(tabletDialog.getByRole("button", { name: /whatsapp reminder/i })).toBeVisible();
        await expect(tabletDialog.getByRole("button", { name: /enter shift|edit entry|add shift/i })).toBeVisible();
        if (expectedSerial) {
          await expect(tabletDialog).toContainText(expectedSerial);
        }
        await assertVisualIntegrity(page, `/operations tablet action dialog @ 768x1024 (${theme})`);
        await runAxeAudit(page, `/operations tablet action dialog (${theme})`, '[role="dialog"]');
        if (CAPTURE_SCREENSHOTS && theme === "light") {
          fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
          await page.screenshot({
            path: path.join(SCREENSHOT_DIR, `operations-mobile-card-dialog--768x1024--${theme}.png`),
            fullPage: false,
            animations: "disabled",
          });
        }
        await page.keyboard.press("Escape");
        await expect(tabletDialog).not.toBeVisible({ timeout: 3_000 });

        monitor.assertClean(`operations-mobile-card-actions-${theme}`);
      } finally {
        await context.close();
      }
    });
  }

  test("desktop 1440x900 table retains inline Call, WhatsApp, and Enter/Edit Shift actions", async ({
    browser,
  }) => {
    test.skip(
      !hasDevAdminCredentials(),
      "Dev Supabase credentials missing; skipping desktop /operations table E2E."
    );

    const context = await createAuthenticatedContext(browser, "super_admin", {
      viewport: { width: 1440, height: 900 },
      theme: "light",
    });
    const page = await context.newPage();
    const monitor = attachErrorMonitors(page);

    try {
      await page.goto("/operations", { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
      await dismissCookieBannerIfPresent(page);

      const tableRows = page.locator("table tbody tr");
      await expect(tableRows.first()).toBeVisible({ timeout: 15_000 });
      await expect(page.getByRole("button", { name: /^call /i }).first()).toBeVisible();
      await expect(page.getByRole("button", { name: /send whatsapp reminder/i }).first()).toBeVisible();
      await expect(
        page.getByRole("button", { name: /enter shift|edit shift|add shift/i }).first()
      ).toBeVisible();
      await expect(page.getByRole("button", { name: /more actions for/i })).toHaveCount(0);

      monitor.assertClean("operations-desktop-table-actions");
    } finally {
      await context.close();
    }
  });
});
