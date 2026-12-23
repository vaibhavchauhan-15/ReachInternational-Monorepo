import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { createAuthenticatedContext, hasDevAdminCredentials } from "./helpers/auth";
import {
  attachErrorMonitors,
  assertThemeApplied,
  assertVisualIntegrity,
  VISUAL_AUDIT_VIEWPORTS,
} from "./helpers/viewports";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function runAxeAudit(page: Page, label: string) {
  // 1. Strict WCAG 2.2 AA (including contrast) on all tab switchers we modified
  const tablistResults = await new AxeBuilder({ page })
    .include('[role="tablist"]')
    .withTags(WCAG_TAGS)
    .analyze();
  const tablistSevere = tablistResults.violations.filter(
    (v) => v.impact === "critical" || v.impact === "serious"
  );
  expect(
    tablistSevere,
    `WCAG tablist violations on ${label}: ${JSON.stringify(tablistSevere)}`
  ).toEqual([]);

  // 2. Full-page structural / ARIA / inert / heading WCAG 2.2 AA audit
  const pageResults = await new AxeBuilder({ page })
    .disableRules(["color-contrast"])
    .withTags(WCAG_TAGS)
    .analyze();
  const severe = pageResults.violations.filter(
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

async function dismissCookieBannerIfPresent(page: Page) {
  const rejectCookies = page.getByRole("button", { name: /reject all/i });
  if (await rejectCookies.isVisible({ timeout: 1500 }).catch(() => false)) {
    await rejectCookies.click();
  }
}

async function assertSlidingPillAligned(page: Page, tablistLabel: string, activeTabName: string) {
  const metrics = await page.evaluate(
    ({ tlLabel, tabName }) => {
      const tablist = document.querySelector(`[role="tablist"][aria-label="${tlLabel}"]`);
      if (!tablist) return { found: false as const };
      const tabs = Array.from(tablist.querySelectorAll('[role="tab"]')) as HTMLElement[];
      const activeTab = tabs.find(
        (el) => (el.textContent || "").replace(/\s+/g, " ").trim().startsWith(tabName)
      );
      if (!activeTab) return { found: false as const };
      const pill = activeTab.querySelector("div.pointer-events-none") as HTMLElement | null;
      const tabRect = activeTab.getBoundingClientRect();
      const pillRect = pill ? pill.getBoundingClientRect() : null;
      return {
        found: true as const,
        selected: activeTab.getAttribute("aria-selected"),
        tabRect: { left: tabRect.left, width: tabRect.width, height: tabRect.height },
        pillRect: pillRect
          ? { left: pillRect.left, width: pillRect.width, height: pillRect.height }
          : null,
      };
    },
    { tlLabel: tablistLabel, tabName: activeTabName }
  );

  expect(metrics.found, `Missing tablist "${tablistLabel}" or tab "${activeTabName}"`).toBe(true);
  if (!metrics.found) return;
  expect(metrics.selected).toBe("true");
  expect(metrics.pillRect, `Sliding pill missing inside "${activeTabName}"`).not.toBeNull();
  if (metrics.pillRect) {
    expect(Math.abs(metrics.pillRect.left - metrics.tabRect.left)).toBeLessThanOrEqual(3);
    expect(Math.abs(metrics.pillRect.width - metrics.tabRect.width)).toBeLessThanOrEqual(3);
  }
}

async function maybeCaptureScreenshot(page: Page, fileName: string) {
  const dir = process.env.QA_TAB_SCREENSHOT_DIR;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, fileName), fullPage: false });
}

test.describe("10 — Web Tab Switching & Sliding Pill Transitions", () => {
  test.beforeEach(() => {
    test.skip(
      !hasDevAdminCredentials(),
      "Dev Supabase credentials missing; skipping authenticated tab transition E2E."
    );
  });

  test("Operator Shift Entry / Log History toggles smoothly across viewports & themes without RSC reload", async ({
    browser,
  }) => {
    for (const theme of ["light", "dark"] as const) {
      const context = await createAuthenticatedContext(browser, "operator", {
        viewport: { width: 1440, height: 900 },
        theme,
      });
      const page = await context.newPage();
      const monitor = attachErrorMonitors(page);

      try {
        await page.goto("/operations", { waitUntil: "domcontentloaded" });
        await dismissCookieBannerIfPresent(page);
        await assertThemeApplied(page, theme, `operations-entry (${theme})`);

        const shiftTab = page.getByRole("tab", { name: /^Shift/i });
        const historyTab = page.getByRole("tab", { name: /^Log History/i });
        await expect(shiftTab).toBeVisible({ timeout: 20_000 });
        await expect(historyTab).toBeVisible();

        const navCountBefore = await page.evaluate(
          () => performance.getEntriesByType("navigation").length
        );

        await assertSlidingPillAligned(page, "Operations mode switcher", "Shift");

        // Switch Shift -> Log History cleanly without full reload
        await historyTab.click();
        await page.waitForTimeout(320);

        await expect(historyTab).toHaveAttribute("aria-selected", "true");
        await expect(shiftTab).toHaveAttribute("aria-selected", "false");
        expect(page.url()).toContain("tab=history");
        await expect(page.getByText("Historical Machine Logs")).toBeVisible({ timeout: 15_000 });
        await page.waitForFunction(() => {
          const visiblePanel = document.querySelector('[aria-hidden="false"].z-20') as HTMLElement | null;
          return visiblePanel ? parseFloat(getComputedStyle(visiblePanel).opacity) >= 0.99 : false;
        });
        await assertSlidingPillAligned(page, "Operations mode switcher", "Log History");

        // Verify Shift panel remains kept alive and inert in DOM (no destructive unmount)
        const keptAliveCount = await page.locator('[inert][aria-hidden="true"]').count();
        expect(keptAliveCount).toBeGreaterThanOrEqual(1);

        const navCountAfter = await page.evaluate(
          () => performance.getEntriesByType("navigation").length
        );
        expect(navCountAfter).toBe(navCountBefore);

        if (theme === "light") {
          await maybeCaptureScreenshot(page, "web-operations-history-desktop-light.png");
        } else {
          await maybeCaptureScreenshot(page, "web-operations-history-desktop-dark.png");
        }

        // Switch back to Shift
        await shiftTab.click();
        await page.waitForTimeout(320);
        await expect(shiftTab).toHaveAttribute("aria-selected", "true");
        expect(page.url()).not.toContain("tab=history");

        await runAxeAudit(page, `/operations (${theme})`);

        // Check 320px, 375px, 768px, 1440px viewports
        for (const vp of VISUAL_AUDIT_VIEWPORTS) {
          await page.setViewportSize({ width: vp.width, height: vp.height });
          await page.waitForTimeout(120);
          await assertVisualIntegrity(page, `/operations @ ${vp.name} (${theme})`);
          if (vp.name === "standard-mobile" && theme === "dark") {
            await maybeCaptureScreenshot(page, "web-operations-shift-375-dark.png");
          }
        }

        monitor.assertClean(`operator-tabs-${theme}`);
      } finally {
        await context.close();
      }
    }
  });

  test("Daily Running Logs Machine / Clients / Operator toggles use ink sliding pill across viewports & themes", async ({
    browser,
  }) => {
    for (const theme of ["light", "dark"] as const) {
      const context = await createAuthenticatedContext(browser, "super_admin", {
        viewport: { width: 1440, height: 900 },
        theme,
      });
      const page = await context.newPage();
      const monitor = attachErrorMonitors(page);

      try {
        await page.goto("/running-logs", { waitUntil: "domcontentloaded" });
        await dismissCookieBannerIfPresent(page);
        await assertThemeApplied(page, theme, `running-logs (${theme})`);

        const machineTab = page.getByRole("tab", { name: /^Machine$/i });
        const clientsTab = page.getByRole("tab", { name: /^Clients$/i });
        const operatorTab = page.getByRole("tab", { name: /^Operator$/i });
        await expect(machineTab).toBeVisible({ timeout: 20_000 });
        await expect(clientsTab).toBeVisible();
        await expect(operatorTab).toBeVisible();

        await assertSlidingPillAligned(page, "Daily running logs view switcher", "Machine");

        // Switch Machine -> Clients
        await clientsTab.click();
        await page.waitForTimeout(340);
        await assertSlidingPillAligned(page, "Daily running logs view switcher", "Clients");
        expect(page.url()).toContain("view=client");

        // Switch Clients -> Operator
        await operatorTab.click();
        await page.waitForTimeout(340);
        await assertSlidingPillAligned(page, "Daily running logs view switcher", "Operator");
        expect(page.url()).toContain("view=operator");

        if (theme === "light") {
          await maybeCaptureScreenshot(page, "web-running-logs-operator-desktop-light.png");
        } else {
          await maybeCaptureScreenshot(page, "web-running-logs-operator-desktop-dark.png");
        }

        // Switch back Operator -> Machine
        await machineTab.click();
        await page.waitForTimeout(340);
        await assertSlidingPillAligned(page, "Daily running logs view switcher", "Machine");

        await runAxeAudit(page, `/running-logs (${theme})`);

        for (const vp of VISUAL_AUDIT_VIEWPORTS) {
          await page.setViewportSize({ width: vp.width, height: vp.height });
          await page.waitForTimeout(120);
          await assertVisualIntegrity(page, `/running-logs @ ${vp.name} (${theme})`);
          if (vp.name === "small-mobile" && theme === "light") {
            await maybeCaptureScreenshot(page, "web-running-logs-machine-320-light.png");
          }
        }

        monitor.assertClean(`running-logs-tabs-${theme}`);
      } finally {
        await context.close();
      }
    }
  });

  test("Machine Details Basic Info / HMR / Audit tabs transition smoothly with surface sliding pill & kept-alive panels", async ({
    browser,
  }) => {
    for (const theme of ["light", "dark"] as const) {
      const context = await createAuthenticatedContext(browser, "super_admin", {
        viewport: { width: 1440, height: 900 },
        theme,
      });
      const page = await context.newPage();
      const monitor = attachErrorMonitors(page);

      try {
        await page.goto("/machines", { waitUntil: "domcontentloaded" });
        await dismissCookieBannerIfPresent(page);
        await assertThemeApplied(page, theme, `machines-list (${theme})`);

        // Open a real seeded machine row cleanly (MachineListClient uses clickable table rows)
        const firstMachineRow = page.locator("table tbody tr").first();
        await expect(firstMachineRow).toBeVisible({ timeout: 20_000 });
        await firstMachineRow.click();
        await page.waitForURL(/\/machines\/.+/, { timeout: 20_000 });
        await dismissCookieBannerIfPresent(page);

        const basicTab = page.getByRole("tab", { name: /Basic Info/i });
        const hmrTab = page.getByRole("tab", { name: /HMR/i });
        const auditTab = page.getByRole("tab", { name: /Audit/i });
        await expect(basicTab).toBeVisible({ timeout: 20_000 });
        await expect(hmrTab).toBeVisible();
        await expect(auditTab).toBeVisible();

        const navCountBefore = await page.evaluate(
          () => performance.getEntriesByType("navigation").length
        );

        await assertSlidingPillAligned(page, "Machine details section switcher", "Basic Info");

        // Basic Info -> HMR
        await hmrTab.click();
        await page.waitForTimeout(340);
        await assertSlidingPillAligned(page, "Machine details section switcher", "HMR");
        expect(page.url()).toContain("tab=running_hours");
        await page.waitForFunction(() => {
          const visiblePanel = document.querySelector('[aria-hidden="false"].z-20') as HTMLElement | null;
          return visiblePanel ? parseFloat(getComputedStyle(visiblePanel).opacity) >= 0.99 : false;
        });

        // Basic Info panel must remain kept-alive (inert + aria-hidden)
        expect(await page.locator('[inert][aria-hidden="true"]').count()).toBeGreaterThanOrEqual(1);

        // HMR -> Audit
        await auditTab.click();
        await page.waitForTimeout(340);
        await assertSlidingPillAligned(page, "Machine details section switcher", "Audit");
        expect(page.url()).toContain("tab=audit_trail");

        if (theme === "light") {
          await maybeCaptureScreenshot(page, "web-machine-audit-desktop-light.png");
        } else {
          await maybeCaptureScreenshot(page, "web-machine-audit-desktop-dark.png");
        }

        // Audit -> Basic Info
        await basicTab.click();
        await page.waitForTimeout(340);
        await assertSlidingPillAligned(page, "Machine details section switcher", "Basic Info");
        expect(page.url()).not.toContain("tab=");

        const navCountAfter = await page.evaluate(
          () => performance.getEntriesByType("navigation").length
        );
        expect(navCountAfter).toBe(navCountBefore);

        await runAxeAudit(page, `/machines/[id] (${theme})`);

        for (const vp of VISUAL_AUDIT_VIEWPORTS) {
          await page.setViewportSize({ width: vp.width, height: vp.height });
          await page.waitForTimeout(120);
          await assertVisualIntegrity(page, `/machines/[id] @ ${vp.name} (${theme})`);
          if (vp.name === "standard-mobile" && theme === "light") {
            await maybeCaptureScreenshot(page, "web-machine-basic-375-light.png");
          }
        }

        monitor.assertClean(`machine-detail-tabs-${theme}`);
      } finally {
        await context.close();
      }
    }
  });
});
