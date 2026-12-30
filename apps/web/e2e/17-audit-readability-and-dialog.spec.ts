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
const CAPTURE = process.env.QA_CAPTURE_SCREENSHOTS === "1";
const SHOT_DIR = path.resolve(__dirname, "../../../reports/ui-qa-screenshots/audit");
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

async function dismissCookieBanner(page: Page) {
  const reject = page.getByRole("button", { name: /reject all/i });
  if (await reject.isVisible({ timeout: 1200 }).catch(() => false)) {
    await reject.click();
  }
}

async function runAxe(page: Page, label: string, include?: string) {
  let builder = new AxeBuilder({ page }).withTags(WCAG_TAGS);
  if (include) builder = builder.include(include);
  const res = await builder.analyze();
  const severe = res.violations.filter(
    (v) => v.impact === "critical" || v.impact === "serious"
  );
  if (severe.length > 0) {
    const summary = severe
      .map(
        (v) =>
          `[${v.impact}] ${v.id}: ${v.help} (${v.nodes.length}) -> ${v.nodes
            .slice(0, 3)
            .map((n) => n.target.join(" "))
            .join(", ")}`
      )
      .join("\n");
    expect(severe, `Axe violations on ${label}:\n${summary}`).toEqual([]);
  }
}

test.describe("Audit Logs Readability & Centered Dialog QA", () => {
  test.beforeAll(() => {
    if (CAPTURE) fs.mkdirSync(SHOT_DIR, { recursive: true });
  });

  test("table, mobile cards, and centered detail dialog across viewports & themes", async ({
    browser,
  }) => {
    test.skip(!hasDevAdminCredentials(), "Dev admin credentials not configured");

    const viewports = [
      { name: "desktop-light", width: 1536, height: 791, theme: "light" as const },
      { name: "desktop-dark", width: 1536, height: 791, theme: "dark" as const },
      { name: "tablet-light", width: 768, height: 1024, theme: "light" as const },
      { name: "mobile-light", width: 375, height: 812, theme: "light" as const },
      { name: "mobile-dark", width: 375, height: 812, theme: "dark" as const },
    ];

    for (const vp of viewports) {
      const ctx = await createAuthenticatedContext(browser, "admin", {
        viewport: { width: vp.width, height: vp.height },
      });
      const page = await ctx.newPage();
      const errors = attachErrorMonitors(page);

      try {
        await page.emulateMedia({ colorScheme: vp.theme });
        await page.addInitScript((theme) => {
          localStorage.setItem("reach-theme", theme);
          localStorage.setItem("theme", theme);
          localStorage.setItem("reach-international-theme", theme);
        }, vp.theme);

        await page.goto("/audit?tab=machine", { waitUntil: "networkidle" });
        await page.evaluate((theme) => {
          document.documentElement.classList.toggle("dark", theme === "dark");
          document.documentElement.dataset.theme = theme;
        }, vp.theme);
        await dismissCookieBanner(page);
        await page.waitForTimeout(150);
        await assertThemeApplied(page, vp.theme, vp.name);
        await assertVisualIntegrity(page, vp.name);

        if (vp.width >= 641) {
          // Verify Machine header renamed & zero UUIDs rendered in visible table
          const headers = await page.locator("table thead th").allInnerTexts();
          const headerJoined = headers.join(" | ");
          expect(headerJoined).not.toContain("MACHINE CODE / ID");
          expect(headerJoined.toUpperCase()).toContain("MACHINE");
          expect(headerJoined.toUpperCase()).toContain("MODIFICATION DETAILS");

          const bodyText = await page.locator("table tbody").innerText();
          expect(UUID_RE.test(bodyText), `Raw UUID leaked in table on ${vp.name}`).toBe(false);
          expect(bodyText).toContain("SN:");
          expect(bodyText).toContain("M/C-");
        } else {
          // Mobile cards visible with zero UUIDs
          const cardsText = await page.locator('[role="button"]').allInnerTexts();
          const joined = cardsText.join(" ");
          expect(UUID_RE.test(joined), `Raw UUID leaked in mobile cards on ${vp.name}`).toBe(false);
        }

        if (CAPTURE) {
          await page.screenshot({
            path: path.join(SHOT_DIR, `audit-list-${vp.name}.png`),
            fullPage: false,
          });
        }

        await runAxe(page, `audit-list-${vp.name}`);

        // Open a "Machine Hour Logged" row (or first row) and verify centered dialog
        const hourLoggedRow =
          vp.width >= 641
            ? page.locator("table tbody tr", { hasText: /Machine Hour Logged/i }).first()
            : page.locator('[role="button"]', { hasText: /Machine Hour Logged/i }).first();

        if (await hourLoggedRow.isVisible().catch(() => false)) {
          await hourLoggedRow.click();
        } else if (vp.width >= 641) {
          await page.locator("table tbody tr").first().click();
        } else {
          await page.locator('[role="button"]').first().click();
        }

        const dialog = page.locator('[role="dialog"]:not([aria-hidden="true"]):not([data-testid="mobile-menu-overlay"])').last();
        await expect(dialog).toBeVisible({ timeout: 5000 });
        await page.waitForFunction(
          () => {
            const els = Array.from(
              document.querySelectorAll('[role="dialog"]:not([aria-hidden="true"]):not([data-testid="mobile-menu-overlay"])')
            );
            const el = els[els.length - 1];
            return Boolean(el && parseFloat(getComputedStyle(el).opacity) >= 0.99);
          },
          { timeout: 3000 }
        );
        await page.waitForTimeout(150);

        // Verify dialog is centered in the viewport (NOT a right-edge sidebar)
        const box = await dialog.boundingBox();
        expect(box).not.toBeNull();
        if (box) {
          const leftGap = box.x;
          const rightGap = vp.width - (box.x + box.width);
          expect(
            Math.abs(leftGap - rightGap),
            `Dialog not horizontally centered on ${vp.name}: leftGap=${leftGap}, rightGap=${rightGap}, w=${box.width}, vpW=${vp.width}`
          ).toBeLessThan(12);
          expect(box.x).toBeGreaterThanOrEqual(8);
          expect(box.x + box.width).toBeLessThanOrEqual(vp.width + 1);
        }

        // Verify clean, readable dialog content (NO raw UUIDs, NO ISO string, NO raw JSON <pre>)
        const dialogText = await dialog.innerText();
        expect(UUID_RE.test(dialogText), `Raw UUID leaked in dialog on ${vp.name}: ${dialogText}`).toBe(false);
        expect(dialogText).not.toContain("ISO:");
        expect(dialogText).not.toContain("ENTITY ID");
        expect(dialogText).not.toContain("Copy Raw JSON");
        expect(await dialog.locator("pre").count()).toBe(0);

        if (CAPTURE) {
          await page.screenshot({
            path: path.join(SHOT_DIR, `audit-dialog-${vp.name}.png`),
            fullPage: false,
          });
        }

        await runAxe(
          page,
          `audit-dialog-${vp.name}`,
          '[role="dialog"]:not([aria-hidden="true"]):not([data-testid="mobile-menu-overlay"])'
        );

        // Close dialog
        await page.keyboard.press("Escape");
        await expect(dialog).toBeHidden({ timeout: 4000 });

        expect(errors.consoleErrors).toEqual([]);
        expect(errors.pageErrors).toEqual([]);
      } finally {
        await ctx.close();
      }
    }
  });
});
