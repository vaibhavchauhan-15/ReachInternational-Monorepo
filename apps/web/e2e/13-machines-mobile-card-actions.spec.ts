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

async function readRgba(el: Locator, prop: "backgroundColor" | "color") {
  return el.evaluate((node, cssProp) => {
    const raw = window.getComputedStyle(node)[cssProp];
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext("2d");
    if (!ctx) return { raw, r: 0, g: 0, b: 0, a: 0 };
    ctx.fillStyle = raw;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, aByte] = ctx.getImageData(0, 0, 1, 1).data;
    return { raw, r, g, b, a: aByte / 255 };
  }, prop);
}

async function assertMachineDrawerVisualContract(
  container: Locator,
  label: string,
  expectedHealthBadgeRegex: RegExp,
  expectedRentalBadgeRegex: RegExp,
  expectedClientBtnRegex: RegExp
) {
  // 1. Metadata card: Supervisor (LEFT) | Operator (RIGHT) | Client (NO HMR, NO Rental label in card)
  const supLabel = container.getByText(/^supervisor$/i).first();
  const opLabel = container.getByText(/^operator$/i).first();
  await expect(supLabel).toBeVisible();
  await expect(opLabel).toBeVisible();
  await expect(container.getByText(/^client$|^worksite$/i).first()).toBeVisible();
  await expect(container.getByText(/^hmr$/i)).toHaveCount(0);
  await expect(container.getByText(/^rental$/i)).toHaveCount(0);

  const [supBox, opBox] = await Promise.all([supLabel.boundingBox(), opLabel.boundingBox()]);
  expect(supBox && opBox, `${label}: Supervisor & Operator geometry`).toBeTruthy();
  if (supBox && opBox) {
    expect(supBox.x, `${label}: Supervisor must sit to the left of Operator`).toBeLessThan(opBox.x);
    expect(Math.abs(supBox.y - opBox.y), `${label}: Supervisor & Operator share top row`).toBeLessThanOrEqual(4);
  }

  // Multi-name cells must stack vertically (no comma-joined horizontal lists)
  const supValues = supLabel.locator("xpath=..").locator("p").nth(1).locator("xpath=..").locator("p");
  const supCount = await supValues.count();
  for (let i = 1; i < supCount; i++) {
    const txt = (await supValues.nth(i).textContent()) ?? "";
    expect(txt.includes(","), `${label}: supervisor name "${txt}" must stack vertically, not comma-join`).toBe(false);
    if (i >= 2) {
      const [prevB, currB] = await Promise.all([
        supValues.nth(i - 1).boundingBox(),
        supValues.nth(i).boundingBox(),
      ]);
      if (prevB && currB) {
        expect(currB.y, `${label}: supervisor names stacked vertically`).toBeGreaterThanOrEqual(prevB.y + prevB.height - 2);
      }
    }
  }

  // 2. Alert status banner removed
  await expect(container.getByRole("status")).toHaveCount(0);

  // 3. Records 2-col row
  await expect(container.getByText(/^records$/i).first()).toBeVisible();
  await expect(container.getByRole("button", { name: /^running logs$/i })).toBeVisible();
  await expect(container.getByRole("button", { name: /^audit trail$/i })).toBeVisible();

  // 4. Header Row 1: Model & Serial Number inline on left + Close button on right
  const titleEl = container.locator("h4").first();
  await expect(titleEl).toBeVisible();
  const closeBtn = container.getByRole("button", { name: /close actions/i });
  await expect(closeBtn).toBeVisible();
  const serialEl = container.locator("h4 + span").first();
  const [titleBox, closeBox, containerBox] = await Promise.all([
    titleEl.boundingBox(),
    closeBtn.boundingBox(),
    container.boundingBox(),
  ]);
  expect(titleBox && closeBox && containerBox, `${label}: header Row 1 geometry`).toBeTruthy();
  if (await serialEl.isVisible().catch(() => false)) {
    const sBox = await serialEl.boundingBox();
    if (titleBox && sBox && closeBox) {
      expect(
        Math.abs(titleBox.y - sBox.y),
        `${label}: model and serial must sit on one single row`
      ).toBeLessThanOrEqual(12);
      expect(sBox.x, `${label}: serial sits right of model`).toBeGreaterThanOrEqual(
        titleBox.x + titleBox.width - 2
      );
      expect(sBox.x + sBox.width, `${label}: serial stays left of close`).toBeLessThanOrEqual(
        closeBox.x + 12
      );
    }
  }

  // 5. Header Row 2 (BELOW model/serial): Machine ID chip LEFT + Health & Rental badges RIGHT
  const idChip = container.locator("span").filter({ hasText: /^M\/C-/i }).first();
  const badges = container.locator(".badge-base");
  await expect(badges).toHaveCount(2);
  await expect(badges.nth(0)).toHaveText(expectedHealthBadgeRegex);
  await expect(badges.nth(1)).toHaveText(expectedRentalBadgeRegex);

  const [idBox, b0, b1] = await Promise.all([
    idChip.boundingBox(),
    badges.nth(0).boundingBox(),
    badges.nth(1).boundingBox(),
  ]);
  expect(idBox && b0 && b1 && titleBox && containerBox, `${label}: header Row 2 geometry`).toBeTruthy();
  if (idBox && b0 && b1 && titleBox && containerBox) {
    expect(idBox.y, `${label}: machine ID sits below model/serial`).toBeGreaterThanOrEqual(
      titleBox.y + titleBox.height - 2
    );
    expect(b0.y, `${label}: health badge sits below model/serial`).toBeGreaterThanOrEqual(
      titleBox.y + titleBox.height - 2
    );
    expect(b1.y, `${label}: rental badge sits below model/serial`).toBeGreaterThanOrEqual(
      titleBox.y + titleBox.height - 2
    );
    expect(b0.x, `${label}: health badge pushed right of machine ID (not attached)`).toBeGreaterThan(
      idBox.x + idBox.width + 8
    );
    expect(
      containerBox.x + containerBox.width - (b1.x + b1.width),
      `${label}: rental badge aligned to right edge of drawer`
    ).toBeLessThanOrEqual(24);
  }

  // 6. Manage Machine balanced row: Client + Update Machine side by side
  const clientBtn = container.getByRole("button", { name: expectedClientBtnRegex });
  const updateBtn = container.getByRole("button", { name: /^update machine$/i });
  await expect(clientBtn).toBeVisible();
  await expect(updateBtn).toBeVisible();
  const [cBox, uBox] = await Promise.all([clientBtn.boundingBox(), updateBtn.boundingBox()]);
  if (cBox && uBox) {
    expect(
      Math.abs(cBox.y - uBox.y),
      `${label}: Client and Update Machine must sit in the same row`
    ).toBeLessThanOrEqual(4);
    expect(uBox.x, `${label}: Update Machine sits right of Client`).toBeGreaterThanOrEqual(
      cBox.x + cBox.width - 1
    );
  }

  // 7. Bottom separate full-width rows: RED-SHADED Delete Machine directly above soft-red Cancel
  const deleteBtn = container.getByRole("button", { name: /^delete machine$/i });
  const cancelBtn = container.getByRole("button", { name: /^cancel$/i });
  await expect(deleteBtn).toBeVisible();
  await expect(cancelBtn).toBeVisible();

  const [dBox, xBox] = await Promise.all([deleteBtn.boundingBox(), cancelBtn.boundingBox()]);
  if (dBox && xBox) {
    expect(xBox.y, `${label}: Cancel sits directly below Delete Machine`).toBeGreaterThanOrEqual(
      dBox.y + dBox.height - 1
    );
    expect(Math.abs(dBox.width - xBox.width), `${label}: Delete Machine and Cancel share full row width`).toBeLessThanOrEqual(4);
  }

  const deleteBg = await readRgba(deleteBtn, "backgroundColor");
  const deleteFg = await readRgba(deleteBtn, "color");
  const relLum = (c: { r: number; g: number; b: number }) => {
    const ch = (v: number) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b);
  };
  const l1 = Math.max(relLum(deleteBg), relLum(deleteFg));
  const l2 = Math.min(relLum(deleteBg), relLum(deleteFg));
  const deleteContrast = (l1 + 0.05) / (l2 + 0.05);
  const isDarkTheme = await container.evaluate(() =>
    document.documentElement.classList.contains("dark")
  );
  const expectedBg = isDarkTheme ? [85, 34, 43] : [254, 205, 211];
  const expectedFg = isDarkTheme ? [255, 228, 230] : [136, 19, 55];
  expect(deleteBg.a, `${label}: delete bg opaque (${deleteBg.raw})`).toBe(1);
  expect([deleteBg.r, deleteBg.g, deleteBg.b], `${label}: delete bg soft smooth rose`).toEqual(expectedBg);
  expect([deleteFg.r, deleteFg.g, deleteFg.b], `${label}: delete label high-contrast rose`).toEqual(expectedFg);
  expect(deleteContrast, `${label}: delete label/bg WCAG contrast >= 4.5 (${deleteContrast.toFixed(2)}:1)`).toBeGreaterThanOrEqual(4.5);

  const cancelBg = await readRgba(cancelBtn, "backgroundColor");
  const cancelFg = await readRgba(cancelBtn, "color");
  expect(cancelBg.a, `${label}: cancel bg tinted (${cancelBg.raw})`).toBeGreaterThan(0.1);
  expect(cancelFg.r, `${label}: cancel text rose/red-shaded (${cancelFg.raw})`).toBeGreaterThan(
    cancelFg.b + 20
  );

  // All visible buttons inside sheet >= 44px height
  const btns = container.locator("button");
  const count = await btns.count();
  for (let i = 0; i < count; i++) {
    const btn = btns.nth(i);
    if (!(await btn.isVisible())) continue;
    const box = await btn.boundingBox();
    expect(box?.height ?? 0, `${label}: button #${i} height >= 44px`).toBeGreaterThanOrEqual(44);
  }
}

test.describe("13 — /machines Mobile Card Top-Right 3-Dot Trigger & Card-Type Action Drawer", () => {
  for (const theme of ["light", "dark"] as const) {
    test(`mobile cards at 440x956 remove Logs & Assign Operator footer buttons, pin 3-dot top-right, and open clean drawer (${theme})`, async ({
      browser,
    }) => {
      test.skip(
        !hasDevAdminCredentials(),
        "Dev Supabase credentials missing; skipping authenticated /machines mobile E2E."
      );

      const context = await createAuthenticatedContext(browser, "super_admin", {
        viewport: { width: 440, height: 956 },
        theme,
      });
      const page = await context.newPage();
      const monitor = attachErrorMonitors(page);

      try {
        await page.goto("/machines", { waitUntil: "domcontentloaded" });
        await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
        await dismissCookieBannerIfPresent(page);
        await assertThemeApplied(page, theme, `/machines @ 440x956 (${theme})`);

        const cards = page.locator('[role="article"]');
        await expect(cards.first()).toBeVisible({ timeout: 15_000 });
        expect(await cards.count()).toBeGreaterThan(0);

        const firstCard = cards.first();
        await firstCard.scrollIntoViewIfNeeded();

        // 1. Logs & Assign Operator footer buttons must be completely gone from card
        await expect(firstCard.getByRole("button", { name: /^logs$/i })).toHaveCount(0);
        await expect(firstCard.getByRole("button", { name: /^assign operator$/i })).toHaveCount(0);

        // 2. 3-dot trigger pinned at top right of the rental chip, >= 44x44px hit box
        const moreBtn = firstCard.locator('button[aria-label^="More actions for "]');
        await expect(moreBtn).toBeVisible();
        const badges = firstCard.locator(".badge-base");
        const lastBadge = badges.last();
        const [moreBox, badgeBox, cardBox] = await Promise.all([
          moreBtn.boundingBox(),
          lastBadge.boundingBox(),
          firstCard.boundingBox(),
        ]);
        expect(moreBox?.width ?? 0).toBeGreaterThanOrEqual(44);
        expect(moreBox?.height ?? 0).toBeGreaterThanOrEqual(44);
        if (moreBox && badgeBox && cardBox) {
          expect(moreBox.x, "3-dot must sit strictly right of rental chip").toBeGreaterThanOrEqual(
            badgeBox.x + badgeBox.width - 1
          );
          expect(moreBox.y - cardBox.y, "3-dot must stay in top header row").toBeLessThanOrEqual(24);
          expect(moreBox.x + moreBox.width).toBeLessThanOrEqual(cardBox.x + cardBox.width + 1);
        }

        // 3. Open first card drawer, inspect non-blur scrim, contract, Axe & screenshot
        await moreBtn.click();
        const sheet = page.getByRole("dialog", { name: /actions for/i });
        await expect(sheet).toBeVisible({ timeout: 5_000 });
        await page.waitForTimeout(260);

        const scrimBlur = await page.locator('[data-action-drawer-scrim="true"]').evaluate((el) => {
          const cs = window.getComputedStyle(el);
          return (
            cs.backdropFilter ||
            (cs as unknown as { webkitBackdropFilter?: string }).webkitBackdropFilter ||
            "none"
          );
        });
        expect(scrimBlur, `Drawer scrim must have no backdrop-blur (got ${scrimBlur})`).toBe("none");

        await assertMachineDrawerVisualContract(
          sheet,
          `first machine card (${theme})`,
          /breakdown|maintenance|spare|active/i,
          /rented|available/i,
          /change client|assign client|deploy to client/i
        );
        await assertVisualIntegrity(page, `/machines drawer @ 440x956 (${theme})`);
        await runAxeAudit(page, `/machines drawer (${theme})`, '[role="dialog"]');

        if (CAPTURE_SCREENSHOTS) {
          fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
          await page.screenshot({
            path: path.join(SCREENSHOT_DIR, `machines-mobile-card-closed-bg-open--440x956--${theme}.png`),
            fullPage: false,
            animations: "disabled",
          });
        }

        // Escape closes drawer and restores focus to trigger
        await page.keyboard.press("Escape");
        await expect(sheet).not.toBeVisible({ timeout: 3_000 });
        await expect(moreBtn).toBeFocused();

        if (CAPTURE_SCREENSHOTS) {
          await page.screenshot({
            path: path.join(SCREENSHOT_DIR, `machines-mobile-card--440x956--${theme}.png`),
            fullPage: false,
            animations: "disabled",
          });
        }

        // 4. Verify card-type-specific actions across Breakdown / Rented / Available
        const checkFilteredCardType = async (
          urlQuery: string,
          label: string,
          expectedHealth: RegExp,
          expectedRental: RegExp,
          expectedClientBtn: RegExp,
          screenshotName?: string
        ) => {
          await page.goto(`/machines${urlQuery}`, { waitUntil: "domcontentloaded" });
          await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
          const targetCard = page.locator('[role="article"]').first();
          if (!(await targetCard.isVisible({ timeout: 3_500 }).catch(() => false))) return;

          await expect(targetCard.getByRole("button", { name: /^logs$/i })).toHaveCount(0);
          await expect(targetCard.getByRole("button", { name: /^assign operator$/i })).toHaveCount(0);

          await targetCard.locator('button[aria-label^="More actions for "]').click();
          const typeSheet = page.getByRole("dialog", { name: /actions for/i });
          await expect(typeSheet).toBeVisible({ timeout: 5_000 });
          await page.waitForTimeout(240);

          await assertMachineDrawerVisualContract(
            typeSheet,
            `${label} (${theme})`,
            expectedHealth,
            expectedRental,
            expectedClientBtn
          );
          await runAxeAudit(page, `/machines ${label} drawer (${theme})`, '[role="dialog"]');

          if (CAPTURE_SCREENSHOTS && screenshotName && theme === "light") {
            fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
            await page.screenshot({
              path: path.join(SCREENSHOT_DIR, screenshotName),
              fullPage: false,
              animations: "disabled",
            });
          }

          await page.keyboard.press("Escape");
          await expect(typeSheet).not.toBeVisible({ timeout: 3_000 });
        };

        await checkFilteredCardType(
          "?health_status=breakdown",
          "breakdown",
          /^breakdown$/i,
          /rented|available/i,
          /change client|assign client/i,
          "machines-mobile-breakdown-drawer--440x956--light.png"
        );
        await checkFilteredCardType(
          "?status=available&health_status=active",
          "active-available",
          /^active$/i,
          /^available$/i,
          /^assign client$/i,
          "machines-mobile-available-drawer--440x956--light.png"
        );
        await checkFilteredCardType(
          "?status=rented&health_status=active",
          "active-rented",
          /^active$/i,
          /^rented$/i,
          /^change client$/i,
          "machines-mobile-rented-drawer--440x956--light.png"
        );
        await checkFilteredCardType(
          "?health_status=under_maintenance",
          "under-maintenance",
          /^maintenance$/i,
          /rented|available/i,
          /change client|assign client/i
        );
        await checkFilteredCardType(
          "?health_status=spare",
          "spare",
          /^spare$/i,
          /rented|available/i,
          /change client|deploy to client/i
        );

        // 5. Compact 320x568 viewport check (zero horizontal overflow & pinned 3-dot)
        await page.setViewportSize({ width: 320, height: 568 });
        await page.goto("/machines", { waitUntil: "domcontentloaded" });
        await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
        const compactCard = page.locator('[role="article"]').first();
        await expect(compactCard).toBeVisible({ timeout: 10_000 });
        await assertVisualIntegrity(page, `/machines cards @ 320x568 (${theme})`);

        await compactCard.locator('button[aria-label^="More actions for "]').click();
        const compactSheet = page.getByRole("dialog", { name: /actions for/i });
        await expect(compactSheet).toBeVisible({ timeout: 5_000 });
        await page.waitForTimeout(240);
        await assertVisualIntegrity(page, `/machines drawer @ 320x568 (${theme})`);
        if (CAPTURE_SCREENSHOTS && theme === "light") {
          await page.screenshot({
            path: path.join(SCREENSHOT_DIR, `machines-mobile-drawer--320x568--light.png`),
            fullPage: false,
            animations: "disabled",
          });
        }
        await page.keyboard.press("Escape");
        await expect(compactSheet).not.toBeVisible({ timeout: 3_000 });

        monitor.assertClean(`machines-mobile-card-actions-${theme}`);
      } finally {
        await context.close();
      }
    });
  }

  test("desktop 1440x900 table retains EnterpriseTable and row actions menu intact", async ({
    browser,
  }) => {
    test.skip(
      !hasDevAdminCredentials(),
      "Dev Supabase credentials missing; skipping desktop /machines table E2E."
    );

    const context = await createAuthenticatedContext(browser, "super_admin", {
      viewport: { width: 1440, height: 900 },
      theme: "light",
    });
    const page = await context.newPage();
    const monitor = attachErrorMonitors(page);

    try {
      await page.goto("/machines", { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
      await dismissCookieBannerIfPresent(page);

      const rows = page.locator("table tbody tr");
      await expect(rows.first()).toBeVisible({ timeout: 15_000 });
      await expect(page.locator('[role="article"]')).toHaveCount(0);
      await expect(page.getByRole("button", { name: "More actions" }).first()).toBeVisible();

      monitor.assertClean("machines-desktop-table-actions");
    } finally {
      await context.close();
    }
  });
});
