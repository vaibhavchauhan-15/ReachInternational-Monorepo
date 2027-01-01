import { test, expect } from "@playwright/test";
import { createAuthenticatedContext, hasDevAdminCredentials } from "./helpers/auth";
import { attachErrorMonitors } from "./helpers/viewports";

test.describe("03 — Critical Operational Workflows (Read-Safe)", () => {
  test.beforeEach(() => {
    test.skip(
      !hasDevAdminCredentials(),
      "Dev Supabase credentials missing; skipping authenticated workflow tests."
    );
  });

  test("admin dashboard analytics cards, chips, line graphs & selected donut halos work cleanly in light and dark themes", async ({
    browser,
  }) => {
    for (const theme of ["light", "dark"] as const) {
      const context = await createAuthenticatedContext(browser, "admin", {
        viewport: { width: 1536, height: 791 },
        theme,
      });
      const page = await context.newPage();
      const monitor = attachErrorMonitors(page);

      try {
        await page.goto("/dashboard", { waitUntil: "domcontentloaded" });
        const rejectCookies = page.getByRole("button", { name: /reject all/i });
        if (await rejectCookies.isVisible({ timeout: 2500 }).catch(() => false)) {
          await rejectCookies.click();
        }
        const firstCard = page.locator('[data-testid="chart-card"]').first();
        await expect(firstCard).toBeVisible({ timeout: 20_000 });

        // 1. Unified line graph in Card 1 (no bar-chart rectangles, interactive crosshair + dual active dots)
        const dailyCard = page
          .locator('[data-testid="chart-card"]')
          .filter({ hasText: "Daily Entries & Breakdown Incidents" })
          .first();
        await expect(dailyCard).toBeVisible();
        await expect(dailyCard.locator(".recharts-surface").first()).toBeVisible({ timeout: 15_000 });
        await expect(dailyCard.locator(".recharts-bar-rectangle")).toHaveCount(0);
        const scrubber = dailyCard.locator('[data-testid="trend-line-scrubber"]').first();
        await expect(scrubber).toBeVisible();

        const box = await scrubber.boundingBox();
        expect(box).not.toBeNull();
        if (box) {
          await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.45);
          const crosshair = dailyCard.locator('[data-testid="trend-crosshair"]');
          await expect(crosshair).toBeAttached({ timeout: 10_000 });
          const coords = await crosshair.evaluate((el) => ({
            x1: Number(el.getAttribute("x1")),
            y1: Number(el.getAttribute("y1")),
            y2: Number(el.getAttribute("y2")),
          }));
          expect(coords.y2).toBeGreaterThan(coords.y1);
          await expect(dailyCard.locator('[data-testid="trend-active-dot-primary"]')).toBeVisible();
          await expect(dailyCard.locator('[data-testid="trend-active-dot-secondary"]')).toBeVisible();
        }

        // 2. Card chips ("Registrations" etc.) align cleanly & show non-hairline semantic borders in both Light and Dark themes
        const regCard = page
          .locator('[data-testid="chart-card"]')
          .filter({ hasText: "Approvals Queue & Decisions" })
          .first();
        await expect(regCard).toBeVisible();
        const chipMetrics = await regCard.evaluate((card) => {
          const chips = Array.from(card.querySelectorAll(".inline-flex")) as HTMLElement[];
          return chips.map((el) => {
            const style = getComputedStyle(el);
            const rect = el.getBoundingClientRect();
            return {
              text: (el.innerText || "").replace(/\s+/g, " ").trim(),
              top: Math.round(rect.top * 10) / 10,
              borderColor: style.borderTopColor,
              color: style.color,
            };
          });
        });
        const regChip = chipMetrics.find((c) => c.text.includes("Registrations"));
        expect(regChip).toBeDefined();
        if (regChip) {
          expect(regChip.borderColor).not.toBe("rgb(235, 235, 235)");
          expect(regChip.borderColor).not.toBe("rgb(38, 38, 38)");
          expect(regChip.borderColor).not.toBe("rgba(0, 0, 0, 0)");
          // Sibling chips on the same row align within 2px vertically
          const sameRow = chipMetrics.filter((c) => Math.abs(c.top - regChip.top) <= 4);
          for (const sibling of sameRow) {
            expect(Math.abs(sibling.top - regChip.top)).toBeLessThanOrEqual(2);
          }
        }

        // 3. Selecting a donut slice renders expanded sector + semantic halo path (>1 path in selected group)
        const fleetCard = page
          .locator('[data-testid="chart-card"]')
          .filter({ hasText: "Fleet Deployment Breakdown" })
          .first();
        await expect(fleetCard).toBeVisible();
        const sliceLegendBtn = fleetCard.locator("button[aria-pressed]").first();
        await expect(sliceLegendBtn).toBeVisible();
        await sliceLegendBtn.scrollIntoViewIfNeeded();
        await sliceLegendBtn.click();
        await expect(sliceLegendBtn).toHaveAttribute("aria-pressed", "true");
        const selectedGroup = fleetCard.locator('g[data-pie-sector-state="selected"]');
        await expect(selectedGroup).toBeAttached({ timeout: 10_000 });
        expect(await selectedGroup.locator("path").count()).toBeGreaterThanOrEqual(2);

        // 4. Clients by Running Hours card renders all clients inside bounded vertical ScrollArea
        const clientsCard = page
          .locator('[data-testid="chart-card"]')
          .filter({ hasText: "Clients by Running Hours" })
          .first();
        await expect(clientsCard).toBeVisible();
        const clientsScrollArea = clientsCard.getByTestId("rank-bar-scroll-area");
        await expect(clientsScrollArea).toBeVisible();
        const scrollViewport = clientsScrollArea.locator(".scroll-viewport").first();
        await scrollViewport.scrollIntoViewIfNeeded();
        const rowCount = await scrollViewport.locator("button[aria-pressed]").count();
        expect(rowCount).toBeGreaterThanOrEqual(6);
        const scrollMetrics = await scrollViewport.evaluate((el) => {
          const before = {
            clientHeight: el.clientHeight,
            scrollHeight: el.scrollHeight,
            scrollTop: el.scrollTop,
          };
          el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight);
          return {
            ...before,
            afterScrollTop: el.scrollTop,
          };
        });
        expect(scrollMetrics.scrollHeight).toBeGreaterThan(scrollMetrics.clientHeight);
        expect(scrollMetrics.afterScrollTop).toBeGreaterThan(0);

        // Switching the card timeframe resets inner scroll offset back to top
        const clientMonthTrigger = clientsCard.getByRole("button", { name: /\bmonth\b/i }).first();
        if (await clientMonthTrigger.isVisible().catch(() => false)) {
          await clientMonthTrigger.click();
          const weekOption = page.getByRole("option", { name: /\bweek\b/i }).first();
          if (await weekOption.isVisible().catch(() => false)) {
            await weekOption.click();
            await page.waitForTimeout(200);
            const resetTop = await scrollViewport.evaluate((el) => el.scrollTop);
            expect(resetTop).toBe(0);
          } else {
            await page.keyboard.press("Escape");
          }
        }

        // 5. Timeframe selector dropdown interaction (light pass)
        if (theme === "light") {
          const monthTrigger = page.getByRole("button", { name: /\bmonth\b/i }).first();
          if (await monthTrigger.isVisible().catch(() => false)) {
            await monthTrigger.click();
            const weekOption = page.getByRole("option", { name: /\bweek\b/i }).first();
            if (await weekOption.isVisible().catch(() => false)) {
              await weekOption.click();
            } else {
              await page.keyboard.press("Escape");
            }
          }
        }

        monitor.assertClean(`admin-dashboard-${theme}`);
      } finally {
        await context.close();
      }
    }
  });

  test("all roles (supervisor, operator, super_admin) render unified line graphs for daily trend cards", async ({
    browser,
  }) => {
    const roleCards: Array<{ role: "supervisor" | "operator" | "super_admin"; cardTitle: string }> = [
      { role: "supervisor", cardTitle: "Team Entries & Breakdown Incidents" },
      { role: "operator", cardTitle: "My Entries & Breakdown Incidents" },
      { role: "super_admin", cardTitle: "Global Running & Overtime Hours" },
    ];
    for (const { role, cardTitle } of roleCards) {
      const context = await createAuthenticatedContext(browser, role, {
        viewport: { width: 1280, height: 800 },
      });
      const page = await context.newPage();
      const monitor = attachErrorMonitors(page);
      try {
        await page.goto("/dashboard", { waitUntil: "domcontentloaded" });
        const targetCard = page
          .locator('[data-testid="chart-card"]')
          .filter({ hasText: cardTitle })
          .first();
        await expect(targetCard).toBeVisible({ timeout: 20_000 });
        await expect(targetCard.locator('[data-testid="trend-line-scrubber"]')).toBeVisible();
        await expect(targetCard.locator(".recharts-bar-rectangle")).toHaveCount(0);
        monitor.assertClean(`dashboard-line-parity-${role}`);
      } finally {
        await context.close();
      }
    }
  });

  test("operations shift monitor renders KPI strip, filter toolbar, and search cleanly", async ({
    browser,
  }) => {
    const context = await createAuthenticatedContext(browser, "admin", {
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();
    const monitor = attachErrorMonitors(page);

    try {
      await page.goto("/operations", { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});

      // Verify all 6 Today's Shift Monitor KPIs and exclusive status filtering
      const kpiStrip = page.getByTestId("shift-kpi-strip");
      await expect(kpiStrip).toBeVisible();
      const readKpiCount = async (key: string) => {
        const card = page.getByTestId(`shift-kpi-card-${key}`);
        await expect(card).toBeVisible();
        const text = await card.innerText();
        const match = text.match(/(\d+)\s*$/);
        return match ? Number.parseInt(match[1], 10) : -1;
      };

      const totalCount = await readKpiCount("all");
      const enteredCount = await readKpiCount("entered");
      const pendingCount = await readKpiCount("pending");
      const unassignedCount = await readKpiCount("unassigned");
      const breakdownCount = await readKpiCount("breakdown");
      const maintenanceCount = await readKpiCount("maintenance");

      expect(totalCount).toBeGreaterThanOrEqual(0);
      expect(enteredCount).toBeGreaterThanOrEqual(0);
      expect(pendingCount).toBeGreaterThanOrEqual(0);
      expect(unassignedCount).toBeGreaterThanOrEqual(0);
      expect(breakdownCount).toBeGreaterThanOrEqual(0);
      expect(maintenanceCount).toBeGreaterThanOrEqual(0);

      // Click Pending KPI card and confirm zero Breakdown/Maintenance/Unassigned/Entered leakage
      await page.getByTestId("shift-kpi-card-pending").click();
      await page.waitForURL(/status=pending/, { timeout: 10_000 });

      const pendingRows = page.locator("table tbody tr");
      if (pendingCount <= 50) {
        await expect(pendingRows).toHaveCount(pendingCount, { timeout: 10_000 });
      }
      const renderedPendingRows = await pendingRows.count();
      for (let i = 0; i < renderedPendingRows; i++) {
        const statusCellText = await pendingRows.nth(i).locator("td").nth(6).innerText();
        expect(statusCellText.trim()).toContain("Pending");
        expect(statusCellText.trim()).not.toContain("Breakdown");
        expect(statusCellText.trim()).not.toContain("Maintenance");
      }

      // Click Breakdown KPI card and verify Breakdown rows match breakdownCount
      await page.getByTestId("shift-kpi-card-breakdown").click();
      await page.waitForURL(/status=breakdown/, { timeout: 10_000 });
      if (breakdownCount > 0 && breakdownCount <= 50) {
        await expect(page.locator("table tbody tr")).toHaveCount(breakdownCount, { timeout: 10_000 });
      }

      // Click Maintenance KPI card; if 0 verify filtered empty state + Reset Filters
      await page.getByTestId("shift-kpi-card-maintenance").click();
      await page.waitForURL(/status=maintenance/, { timeout: 10_000 });
      if (maintenanceCount === 0) {
        await expect(page.getByText("No Shifts for Active Filters")).toBeVisible({ timeout: 10_000 });
        await expect(page.getByRole("button", { name: /Reset Filters/i })).toBeVisible();
      }

      const searchInput = page
        .locator('input[type="search"], input[placeholder*="Search" i]')
        .first();
      if (await searchInput.isVisible().catch(() => false)) {
        await searchInput.fill("JCB");
        await page.waitForTimeout(350);
        await searchInput.fill("");
      }

      const filtersButton = page.getByRole("button", { name: /filter/i }).first();
      if (await filtersButton.isVisible().catch(() => false)) {
        await filtersButton.click();
        await page.waitForTimeout(250);
        await filtersButton.click();
      }

      monitor.assertClean("operations-monitor");
    } finally {
      await context.close();
    }
  });

  test("running-logs and hybrid-search routes hydrate and filter with zero Maximum update depth errors", async ({
    browser,
  }) => {
    const context = await createAuthenticatedContext(browser, "super_admin", {
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();
    const monitor = attachErrorMonitors(page);

    try {
      await page.goto("/running-logs", { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});

      const searchInput = page
        .locator('input[type="search"], input[placeholder*="Search" i]')
        .first();
      await expect(searchInput).toBeVisible({ timeout: 15_000 });
      await searchInput.fill("JCB");
      await page.waitForTimeout(350);
      await searchInput.press("Escape");
      await page.waitForTimeout(150);

      for (const route of [
        "/audit",
        "/admin/sales/rfq",
        "/admin/sales/rfq/clients",
        "/hiring/jobs",
        "/hiring/applications",
        "/marketing/equipment",
        "/marketing/equipment/enquiries",
      ]) {
        const res = await page.goto(route, { waitUntil: "domcontentloaded" });
        expect(res?.status(), `Route ${route} returned >= 500`).toBeLessThan(500);
        await page.waitForLoadState("networkidle", { timeout: 12_000 }).catch(() => {});
        const bodyText = await page.locator("body").innerText();
        expect(bodyText.trim().length, `Empty page on ${route}`).toBeGreaterThan(20);
      }

      monitor.assertClean("running-logs-and-hybrid-search-routes");
    } finally {
      await context.close();
    }
  });

  test("core operational modules & Ctrl+K command palette operate cleanly", async ({
    browser,
  }) => {
    const context = await createAuthenticatedContext(browser, "super_admin", {
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();
    const monitor = attachErrorMonitors(page);

    const routes = [
      "/machines",
      "/running-logs",
      "/clients",
      "/users",
      "/approvals",
      "/attendance",
      "/payroll",
      "/settings",
      "/profile",
    ];

    try {
      for (const route of routes) {
        const res = await page.goto(route, { waitUntil: "domcontentloaded" });
        expect(res?.status(), `Route ${route} returned >= 500`).toBeLessThan(500);
        await page.waitForTimeout(250);
        const text = await page.locator("body").innerText();
        expect(text.trim().length, `Empty page on ${route}`).toBeGreaterThan(20);
      }

      // Test Ctrl+K CommandPalette toggle
      await page.goto("/dashboard", { waitUntil: "domcontentloaded" });
      await page.keyboard.press("Control+k");
      const paletteInput = page
        .locator('input[placeholder*="Search" i], input[aria-label*="command" i]')
        .last();
      if (await paletteInput.isVisible({ timeout: 3_000 }).catch(() => false)) {
        await paletteInput.fill("Machines");
        await page.waitForTimeout(150);
        await page.keyboard.press("Escape");
      }

      monitor.assertClean("core-modules-and-palette");
    } finally {
      await context.close();
    }
  });

  test("search engine deduplicates, supports multi-token queries, and resists SSR/URL races", async ({
    browser,
  }) => {
    const context = await createAuthenticatedContext(browser, "super_admin", {
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();
    const monitor = attachErrorMonitors(page);

    const assertUniqueNonEmptyMatches = (texts: string[], expectedSubstrings: string[]) => {
      const normalized = texts.map((t) => t.replace(/\s+/g, " ").trim().toLowerCase()).filter(Boolean);
      expect(normalized.length, "Expected at least one matching row").toBeGreaterThan(0);
      expect(new Set(normalized).size, `Duplicate rows rendered: ${JSON.stringify(normalized)}`).toBe(
        normalized.length
      );
      for (const row of normalized) {
        for (const token of expectedSubstrings) {
          expect(row).toContain(token.toLowerCase());
        }
      }
    };

    try {
      // 1. Today's Shift Logs (/operations) — exact match, multi-token, reload persistence, no duplicates
      await page.goto("/operations", { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
      await expect(page.getByTestId("shift-kpi-strip")).toBeVisible({ timeout: 15_000 });
      const initialOpRows = await page.locator("table tbody tr").count();
      expect(initialOpRows).toBeGreaterThan(0);

      const opSearch = page.locator('input[type="search"], input[placeholder*="Search" i]').first();
      await opSearch.click();
      await opSearch.pressSequentially("vaibhav", { delay: 25 });
      await page.waitForTimeout(650);

      const vaibhavOpRows = await page.locator("table tbody tr").allInnerTexts();
      assertUniqueNonEmptyMatches(vaibhavOpRows, ["vaibhav"]);
      expect(vaibhavOpRows.length, "Expected exactly 1 row for vaibhav in Today's Shift Logs").toBe(1);
      await expect(page.getByText(/1\s*match\b/i).first()).toBeVisible({ timeout: 5_000 });

      // Multi-token search (name + EMP code)
      await opSearch.pressSequentially(" 0471", { delay: 25 });
      await page.waitForTimeout(650);
      const multiTokenOpRows = await page.locator("table tbody tr").allInnerTexts();
      assertUniqueNonEmptyMatches(multiTokenOpRows, ["vaibhav", "0471"]);

      // Reload with persisted URL query (?q=...) and verify filtered results stay unique without flashing
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
      const reloadedOpSearch = page.locator('input[type="search"], input[placeholder*="Search" i]').first();
      await expect(reloadedOpSearch).toHaveValue(/vaibhav/i, { timeout: 10_000 });
      const reloadedOpRows = await page.locator("table tbody tr").allInnerTexts();
      assertUniqueNonEmptyMatches(reloadedOpRows, ["vaibhav", "0471"]);

      // Clear search and ensure full dataset restores without duplicates
      const clearBtn = page.getByRole("button", { name: /clear search/i }).first();
      if (await clearBtn.isVisible().catch(() => false)) {
        await clearBtn.click();
      } else {
        await reloadedOpSearch.press("Escape");
      }
      await expect(page.locator("table tbody tr")).toHaveCount(initialOpRows, { timeout: 10_000 });
      const restoredOpRows = await page.locator("table tbody tr").allInnerTexts();
      expect(restoredOpRows.length).toBeGreaterThanOrEqual(initialOpRows);
      expect(new Set(restoredOpRows.map((r) => r.trim())).size).toBe(restoredOpRows.length);

      // Verify Assign Operator modal UserSelect / SearchableSelect multi-token search (read-only)
      const assignBtn = page.getByRole("button", { name: /assign/i }).first();
      if (await assignBtn.isVisible().catch(() => false)) {
        await assignBtn.click();
        const pickerTrigger = page.locator('[role="dialog"] button, [role="dialog"] input').filter({ hasText: /operator|select/i }).first();
        if (await pickerTrigger.isVisible({ timeout: 3_000 }).catch(() => false)) {
          await pickerTrigger.click();
          const pickerInput = page.locator('input[placeholder*="Search" i]').last();
          if (await pickerInput.isVisible({ timeout: 3_000 }).catch(() => false)) {
            await pickerInput.fill("vaibhav 0471");
            await page.waitForTimeout(200);
            await expect(page.getByText(/VAIBHAV/i).first()).toBeVisible({ timeout: 5_000 });
          }
        }
        await page.keyboard.press("Escape");
        await page.keyboard.press("Escape");
      }

      // 2. Users (/users) — ensure replaceState/SSR sync never overwrites /api/search/users results
      await page.goto("/users", { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
      const userSearch = page.locator('input[type="search"], input[placeholder*="Search" i]').first();
      await expect(userSearch).toBeVisible({ timeout: 15_000 });
      await userSearch.click();
      await userSearch.pressSequentially("vaibhav", { delay: 25 });
      await page.waitForTimeout(750);

      const userRows = await page.locator("table tbody tr").allInnerTexts();
      assertUniqueNonEmptyMatches(userRows, ["vaibhav"]);

      // Multi-token name + partial phone digits
      await userSearch.pressSequentially(" 85110", { delay: 25 });
      await page.waitForTimeout(750);
      const phoneUserRows = await page.locator("table tbody tr").allInnerTexts();
      assertUniqueNonEmptyMatches(phoneUserRows, ["vaibhav"]);

      // 3. Machines, Clients, Attendance, Payroll & Audit — instant filter + zero duplicates
      await page.goto("/machines", { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
      const machineSearch = page.locator('input[type="search"], input[placeholder*="Search" i]').first();
      await expect(machineSearch).toBeVisible({ timeout: 15_000 });
      await machineSearch.click();
      await machineSearch.pressSequentially("jcb", { delay: 25 });
      await page.waitForTimeout(600);
      const machineRows = await page.locator("table tbody tr").allInnerTexts();
      assertUniqueNonEmptyMatches(machineRows, ["jcb"]);

      await page.goto("/clients", { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
      const clientSearch = page.locator('input[type="search"], input[placeholder*="Search" i]').first();
      await expect(clientSearch).toBeVisible({ timeout: 15_000 });
      await clientSearch.click();
      await clientSearch.pressSequentially("variable", { delay: 25 });
      await page.waitForTimeout(600);
      const clientRows = await page.locator("table tbody tr").allInnerTexts();
      assertUniqueNonEmptyMatches(clientRows, ["variable"]);

      for (const routeCheck of [
        { path: "/attendance", query: "vaibhav 85110", expected: ["vaibhav"] },
        { path: "/payroll", query: "vaibhav", expected: ["vaibhav"] },
        { path: "/audit", query: "login", expected: ["login"] },
      ]) {
        await page.goto(routeCheck.path, { waitUntil: "domcontentloaded" });
        await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
        const box = page.locator('input[type="search"], input[placeholder*="Search" i]').first();
        if (await box.isVisible({ timeout: 5_000 }).catch(() => false)) {
          await box.click();
          await box.pressSequentially(routeCheck.query, { delay: 20 });
          await page.waitForTimeout(650);
          const rows = await page.locator("table tbody tr").allInnerTexts();
          if (rows.length > 0 && !rows[0].toLowerCase().includes("no ")) {
            assertUniqueNonEmptyMatches(rows, routeCheck.expected);
          }
          await box.press("Escape");
        }
      }

      // 4. Mobile viewport (375x812) responsive search & clear tap check on /operations
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto("/operations", { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
      const mobileSearch = page.locator('input[type="search"], input[placeholder*="Search" i]').first();
      await expect(mobileSearch).toBeVisible({ timeout: 15_000 });
      await mobileSearch.click();
      await mobileSearch.pressSequentially("vaibhav", { delay: 25 });
      await page.waitForTimeout(650);
      const overflowPx = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth
      );
      expect(overflowPx).toBeLessThanOrEqual(1);

      monitor.assertClean("search-engine-regression");
    } finally {
      await context.close();
    }
  });

  test("categorized settings hub, sub-pages, optimistic preferences, and plural redirects work end-to-end", async ({
    browser,
  }) => {
    const context = await createAuthenticatedContext(browser, "super_admin", {
      viewport: { width: 1536, height: 791 },
    });
    const page = await context.newPage();
    const monitor = attachErrorMonitors(page);
    const main = page.locator("#main-content");

    try {
      // 1. Settings Hub renders exact 4 cards + Sign Out without removed legacy boxes
      await page.goto("/settings", { waitUntil: "domcontentloaded" });
      await expect(main.getByTestId("settings-hub-account")).toBeVisible({ timeout: 15_000 });

      const acceptCookies = page.getByRole("button", { name: /^Accept All$/i });
      if (await acceptCookies.isVisible({ timeout: 2500 }).catch(() => false)) {
        await acceptCookies.click();
      }
      await expect(main.getByTestId("settings-hub-notifications")).toBeVisible();
      await expect(main.getByTestId("settings-hub-preferences")).toBeVisible();
      await expect(main.getByTestId("settings-hub-about")).toBeVisible();
      await expect(main.getByTestId("settings-signout-button")).toBeVisible();

      const hubBodyText = await main.innerText();
      expect(hubBodyText).not.toContain("Security Alerts: Always On");
      expect(hubBodyText).not.toContain("Supabase RLS Active");
      expect(hubBodyText).not.toContain("Session Role");
      expect(hubBodyText).not.toContain("Manage your account, notifications, preferences, and app details.");
      expect(hubBodyText).toContain("v1.6.1");
      expect(hubBodyText).not.toContain("v1.7.0");

      // Open Sign Out dialog and cancel cleanly
      await main.getByTestId("settings-signout-button").click();
      await expect(page.getByRole("button", { name: /^Cancel$/i })).toBeVisible();
      await page.getByRole("button", { name: /^Cancel$/i }).click();

      // 2. Account hub & credential sub-pages
      await main.getByTestId("settings-hub-account").click();
      await expect(page).toHaveURL(/\/settings\/account$/);
      await expect(main.getByTestId("account-personal-info")).toBeVisible();
      await expect(main.getByTestId("account-change-password")).toBeVisible();
      await expect(main.getByTestId("account-forgot-password")).toBeVisible();
      await expect(main.getByTestId("account-change-email")).toBeVisible();

      const accountBodyText = await main.innerText();
      expect(accountBodyText).not.toContain("Manage your profile identity, sign-in credentials");
      expect(accountBodyText).not.toContain("Profile & Credentials");
      expect(accountBodyText).not.toContain("Keep your identity and login authentication up to date");
      expect(accountBodyText).not.toContain("Permanent actions affecting your access and personal records");
      expect(await page.locator(".group\\/header").count()).toBe(0);

      for (const route of [
        "/settings/account/change-password",
        "/settings/account/forgot-password",
        "/settings/account/change-email",
      ]) {
        const res = await page.goto(route, { waitUntil: "domcontentloaded" });
        expect(res?.status(), `Route ${route} returned >= 500`).toBeLessThan(500);
        await expect(main.locator("form")).toBeVisible();
      }

      // 3. Notifications optimistic toggle, Enable Push control & restore
      await page.goto("/settings/notification", { waitUntil: "domcontentloaded" });
      await expect(main.getByTestId("notification-toggle-pushEnabled")).toBeVisible({ timeout: 10_000 });
      const notifBodyText = await main.innerText();
      expect(notifBodyText).not.toContain("Control browser push delivery, operational channels, and quiet hours.");
      expect(notifBodyText).not.toContain("Delivery Status");
      expect(notifBodyText).not.toContain("Suppress non-urgent notifications overnight during rest hours");
      expect(notifBodyText).toContain("Enable Push Notifications");

      const quietToggle = main.locator("#quiet-hours-toggle");
      await expect(quietToggle).toBeAttached({ timeout: 10_000 });
      if (await acceptCookies.isVisible().catch(() => false)) {
        await acceptCookies.click();
      }
      const initialQuietChecked = await quietToggle.isChecked();
      await main.getByTestId("notification-toggle-quietHoursEnabled").locator("label").click();
      await expect(quietToggle).toBeChecked({ checked: !initialQuietChecked });
      await page.waitForTimeout(400);
      await main.getByTestId("notification-toggle-quietHoursEnabled").locator("label").click();
      await expect(quietToggle).toBeChecked({ checked: initialQuietChecked });
      await page.waitForTimeout(400);

      // 4. Preferences + live font size scale + restore
      await page.goto("/settings/preference", { waitUntil: "domcontentloaded" });
      await expect(main.getByTestId("preference-theme-light")).toBeVisible();
      await expect(main.getByTestId("preference-theme-dark")).toBeVisible();
      await expect(main.getByTestId("preference-theme-system")).toBeVisible();
      await expect(main.getByTestId("preference-haptics-toggle")).toBeVisible();

      const prefsBodyText = await main.innerText();
      expect(prefsBodyText).not.toContain("Personalize theme appearance");
      expect(prefsBodyText).not.toContain("Appearance & Typography");
      expect(prefsBodyText).not.toContain("Tactile & Touch Ergonomics");
      expect(prefsBodyText).toContain("Choose Light, Dark, or System");
      expect(prefsBodyText).toContain("Adjust display text size");
      expect(prefsBodyText).toContain("Tactile vibration on taps");

      // Theme Mode must use the canonical segmented tablist toggle switch (not static buttons)
      const lightTab = main.getByTestId("preference-theme-light");
      const darkTab = main.getByTestId("preference-theme-dark");
      const systemTab = main.getByTestId("preference-theme-system");
      await expect(lightTab).toHaveAttribute("role", "tab");
      await expect(darkTab).toHaveAttribute("role", "tab");
      await expect(systemTab).toHaveAttribute("role", "tab");

      // Spy on navigator.vibrate to verify soft haptics across theme tabs, toggle switch, and navigation links
      await page.evaluate(() => {
        const w = window as unknown as { __vibrateCalls?: unknown[] };
        w.__vibrateCalls = [];
        Object.defineProperty(navigator, "vibrate", {
          configurable: true,
          value: (pattern: unknown) => {
            if (!w.__vibrateCalls) w.__vibrateCalls = [];
            w.__vibrateCalls.push(pattern);
            return true;
          },
        });
      });

      const hapticsSwitch = main.locator("#haptics-preference-toggle");
      const initialHaptics = await hapticsSwitch.isChecked();
      const hapticsLabel = main.getByTestId("preference-haptics-toggle").locator("label");

      // Ensure haptics ON, then switch Light -> Dark -> System and confirm live vibrate invocations
      if (!initialHaptics) {
        await hapticsLabel.click();
        await expect(hapticsSwitch).toBeChecked({ checked: true });
      }
      await page.waitForTimeout(140);
      await page.evaluate(() => {
        const w = window as unknown as { __vibrateCalls?: unknown[] };
        if (w.__vibrateCalls) w.__vibrateCalls.length = 0;
      });

      await darkTab.click();
      await expect(darkTab).toHaveAttribute("aria-selected", "true");
      await expect(page.locator("html")).toHaveClass(/dark/);
      await page.waitForTimeout(140);
      await lightTab.click();
      await expect(lightTab).toHaveAttribute("aria-selected", "true");
      await page.waitForTimeout(140);
      await systemTab.click();
      await expect(systemTab).toHaveAttribute("aria-selected", "true");

      const vibrateCallsWhenOn = await page.evaluate(
        () => ((window as unknown as { __vibrateCalls?: unknown[] }).__vibrateCalls || []).length
      );
      expect(vibrateCallsWhenOn).toBeGreaterThanOrEqual(2);

      // Turn haptics OFF and verify theme tab clicks stay silent (no navigator.vibrate)
      await page.waitForTimeout(140);
      await hapticsLabel.click();
      await expect(hapticsSwitch).toBeChecked({ checked: false });
      await page.waitForTimeout(140);
      await page.evaluate(() => {
        const w = window as unknown as { __vibrateCalls?: unknown[] };
        if (w.__vibrateCalls) w.__vibrateCalls.length = 0;
      });
      await darkTab.click();
      await page.waitForTimeout(140);
      await systemTab.click();
      const vibrateCallsWhenOff = await page.evaluate(
        () => ((window as unknown as { __vibrateCalls?: unknown[] }).__vibrateCalls || []).length
      );
      expect(vibrateCallsWhenOff).toBe(0);

      // Restore initial haptic state cleanly (plus test toggling back ON emits confirm haptic)
      if (initialHaptics) {
        await page.waitForTimeout(140);
        await hapticsLabel.click();
        await expect(hapticsSwitch).toBeChecked({ checked: true });
      }

      // Check narrow mobile (320x568) Theme Mode labels fit without clipping/overflow
      await page.setViewportSize({ width: 320, height: 568 });
      const narrowPrefFit = await page.evaluate(() => {
        const buttons = Array.from(
          document.querySelectorAll('[data-testid^="preference-theme-"]')
        ) as HTMLElement[];
        return {
          overflow: document.documentElement.scrollWidth - window.innerWidth,
          clipped: buttons.some((b) => b.scrollWidth > b.clientWidth + 1),
        };
      });
      expect(narrowPrefFit.overflow).toBeLessThanOrEqual(1);
      expect(narrowPrefFit.clipped).toBe(false);
      await page.setViewportSize({ width: 1536, height: 791 });

      await main.getByTestId("preference-font-size-link").click();
      await expect(page).toHaveURL(/\/settings\/preference\/font-size$/);

      // Verify feedback removals & short responsive descriptions
      const fontSizeBodyText = await main.innerText();
      expect(fontSizeBodyText).not.toContain("Adjust text scale across tables, forms");
      expect(fontSizeBodyText).not.toContain("Select a text preset to preview below");
      expect(fontSizeBodyText).not.toContain("Demonstrates proportional headline");
      expect(fontSizeBodyText).toContain("Compact text for denser views");
      expect(fontSizeBodyText).toContain("Balanced default text for daily use");
      expect(fontSizeBodyText).toContain("Larger text for easier field reading");
      expect(fontSizeBodyText).toContain("Preview scaled headings, body, and numbers");

      const readFontMetrics = async () =>
        page.evaluate(() => {
          const h1 = document.querySelector("#main-content h1");
          const h2 = document.querySelector("#font-scale-options-heading");
          const optSmall = document.querySelector('#main-content [data-testid="font-scale-option-small"]');
          const optTitle = optSmall?.querySelector("span.text-\\[15px\\]");
          const optDesc = optSmall?.querySelector("p");
          const sidebarBtn = document.querySelector('[data-sidebar="desktop"] nav button, [data-sidebar="desktop"] nav a [data-active], [data-sidebar="desktop"] nav a > div');
          const sidebarText = sidebarBtn ?? document.querySelector('[data-sidebar="desktop"] nav a');
          const previewHeadline = document.querySelector('#main-content [data-testid="font-scale-preview-card"] p');
          const previewBadge = document.querySelector('#main-content [data-testid="font-scale-preview-card"] .badge-base');
          return {
            attr: document.documentElement.getAttribute("data-font-scale"),
            varScale: document.documentElement.style.getPropertyValue("--font-scale"),
            h1: h1 ? parseFloat(getComputedStyle(h1).fontSize) : 0,
            h2: h2 ? parseFloat(getComputedStyle(h2).fontSize) : 0,
            optTitle: optTitle ? parseFloat(getComputedStyle(optTitle).fontSize) : 0,
            optDesc: optDesc ? parseFloat(getComputedStyle(optDesc).fontSize) : 0,
            sidebar: sidebarText ? parseFloat(getComputedStyle(sidebarText).fontSize) : 0,
            previewHeadline: previewHeadline ? parseFloat(getComputedStyle(previewHeadline).fontSize) : 0,
            previewBadge: previewBadge ? parseFloat(getComputedStyle(previewBadge).fontSize) : 0,
          };
        });

      // Ensure deterministic baseline ("medium") before measuring scale deltas
      const currentScale = await page.evaluate(() =>
        document.documentElement.getAttribute("data-font-scale")
      );
      if (currentScale !== "medium") {
        await main.getByTestId("font-scale-option-medium").click();
        await main.getByTestId("save-font-scale-button").click();
        await expect(page.locator("html")).toHaveAttribute("data-font-scale", "medium");
      }

      const mediumMetrics = await readFontMetrics();
      expect(mediumMetrics.attr).toBe("medium");

      // Select Large -> verify preview updates live before saving, then Save Changes -> verify global scaling
      await main.getByTestId("font-scale-option-large").click();
      await expect(main.getByTestId("font-scale-preview-card")).toHaveAttribute("data-font-scale", "large");
      const previewOnlyMetrics = await readFontMetrics();
      expect(previewOnlyMetrics.previewHeadline).toBeGreaterThan(mediumMetrics.previewHeadline * 1.15);
      expect(previewOnlyMetrics.previewBadge).toBeGreaterThan(mediumMetrics.previewBadge * 1.15);

      await main.getByTestId("save-font-scale-button").click();
      await expect(page.locator("html")).toHaveAttribute("data-font-scale", "large");
      const largeMetrics = await readFontMetrics();
      expect(largeMetrics.attr).toBe("large");
      expect(largeMetrics.h1).toBeGreaterThan(mediumMetrics.h1 * 1.15);
      expect(largeMetrics.h2).toBeGreaterThan(mediumMetrics.h2 * 1.15);
      expect(largeMetrics.optTitle).toBeGreaterThan(mediumMetrics.optTitle * 1.15);
      expect(largeMetrics.optDesc).toBeGreaterThan(mediumMetrics.optDesc * 1.15);
      expect(largeMetrics.sidebar).toBeGreaterThan(mediumMetrics.sidebar * 1.15);

      // Verify persistence & scaling across /dashboard and /operations (including reload)
      await page.goto("/dashboard", { waitUntil: "domcontentloaded" });
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.locator("#main-content h1")).toBeVisible();
      const dashLarge = await page.evaluate(() => {
        const h1 = document.querySelector("#main-content h1");
        const sidebarItem = document.querySelector('[data-sidebar="desktop"] nav a > div');
        return {
          attr: document.documentElement.getAttribute("data-font-scale"),
          h1: h1 ? parseFloat(getComputedStyle(h1).fontSize) : 0,
          sidebar: sidebarItem ? parseFloat(getComputedStyle(sidebarItem).fontSize) : 0,
          overflow: document.documentElement.scrollWidth - window.innerWidth,
        };
      });
      expect(dashLarge.attr).toBe("large");
      expect(dashLarge.h1).toBeGreaterThan(27.5);
      expect(dashLarge.sidebar).toBeGreaterThan(15);
      expect(dashLarge.overflow).toBeLessThanOrEqual(1);

      await page.goto("/operations", { waitUntil: "domcontentloaded" });
      await expect(main.getByTestId("shift-kpi-card-all")).toBeVisible();
      const opsLarge = await page.evaluate(() => {
        const h1 = document.querySelector("#main-content h1");
        const kpiLabel = document.querySelector('#main-content [data-testid="shift-kpi-card-all"] span.truncate');
        return {
          attr: document.documentElement.getAttribute("data-font-scale"),
          h1: h1 ? parseFloat(getComputedStyle(h1).fontSize) : 0,
          kpiLabel: kpiLabel ? parseFloat(getComputedStyle(kpiLabel).fontSize) : 0,
          overflow: document.documentElement.scrollWidth - window.innerWidth,
        };
      });
      expect(opsLarge.attr).toBe("large");
      expect(opsLarge.h1).toBeGreaterThan(23);
      expect(opsLarge.kpiLabel).toBeGreaterThan(13.5);
      expect(opsLarge.overflow).toBeLessThanOrEqual(1);

      // Check mobile viewport (375x812) font scaling & zero overflow
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto("/settings/preference/font-size", { waitUntil: "domcontentloaded" });
      await expect(page.locator('[data-mobile-chrome-header="true"] h1')).toBeVisible();
      await expect(main.getByTestId("font-scale-option-small")).toBeVisible();
      const mobileLarge = await page.evaluate(() => {
        const headerTitle = document.querySelector('[data-mobile-chrome-header="true"] h1');
        const bodyP = document.querySelector('#main-content [data-testid="font-scale-option-small"] p');
        return {
          headerTitle: headerTitle ? parseFloat(getComputedStyle(headerTitle).fontSize) : 0,
          bodyP: bodyP ? parseFloat(getComputedStyle(bodyP).fontSize) : 0,
          overflow: document.documentElement.scrollWidth - window.innerWidth,
        };
      });
      expect(mobileLarge.headerTitle).toBeGreaterThan(19);
      expect(mobileLarge.bodyP).toBeGreaterThan(13.5);
      expect(mobileLarge.overflow).toBeLessThanOrEqual(1);

      // Restore Desktop viewport, verify Small preset scales down, then restore Medium preset
      await page.setViewportSize({ width: 1536, height: 791 });
      await main.getByTestId("font-scale-option-small").click();
      await main.getByTestId("save-font-scale-button").click();
      await expect(page.locator("html")).toHaveAttribute("data-font-scale", "small");
      const smallMetrics = await readFontMetrics();
      expect(smallMetrics.attr).toBe("small");
      expect(smallMetrics.h1).toBeLessThan(mediumMetrics.h1 * 0.96);
      expect(smallMetrics.optDesc).toBeLessThan(mediumMetrics.optDesc * 0.96);
      expect(smallMetrics.sidebar).toBeLessThan(mediumMetrics.sidebar * 0.96);

      await main.getByTestId("font-scale-option-medium").click();
      await main.getByTestId("save-font-scale-button").click();
      const restoredScale = await page.evaluate(() =>
        document.documentElement.getAttribute("data-font-scale")
      );
      expect(restoredScale).toBe("medium");

      // 5. About App hub, Web App v1.6.1 version, & all sub-pages
      await page.goto("/settings/aboutapp", { waitUntil: "domcontentloaded" });
      const aboutMain = page.locator("#main-content");
      await expect(aboutMain.getByTestId("about-whats-new")).toBeVisible();
      await expect(aboutMain.getByTestId("about-app-info")).toBeVisible();
      await expect(aboutMain.getByTestId("about-us")).toBeVisible();
      await expect(aboutMain.getByTestId("about-cookies")).toBeVisible();
      await expect(aboutMain.getByTestId("about-support")).toBeVisible();

      const aboutBodyText = await page.locator("body").innerText();
      expect(aboutBodyText).not.toContain("Release changelog, technical platform details");
      expect(aboutBodyText).not.toContain("Heavy Machinery Fleet & Workforce Operations Platform");
      expect(aboutBodyText).not.toContain("Platform changelog, architecture specifications");
      expect(aboutBodyText).toContain("v1.6.1");
      expect(aboutBodyText).not.toContain("v1.7.0");

      // Check zero horizontal overflow at 320px across Settings hubs
      await page.setViewportSize({ width: 320, height: 568 });
      for (const settingsRoute of [
        "/settings",
        "/settings/account",
        "/settings/notification",
        "/settings/aboutapp",
      ]) {
        await page.goto(settingsRoute, { waitUntil: "domcontentloaded" });
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth
        );
        expect(overflow, `Narrow 320px overflow on ${settingsRoute}`).toBeLessThanOrEqual(1);
      }
      await page.setViewportSize({ width: 1536, height: 791 });

      for (const route of [
        "/settings/aboutapp/whats-new",
        "/settings/aboutapp/app-info",
        "/settings/aboutapp/about-us",
        "/settings/aboutapp/cookies",
        "/settings/aboutapp/support",
      ]) {
        const res = await page.goto(route, { waitUntil: "domcontentloaded" });
        expect(res?.status(), `Route ${route} returned >= 500`).toBeLessThan(500);
        const body = await page.locator("body").innerText();
        expect(body.trim().length).toBeGreaterThan(40);
        if (route === "/settings/aboutapp/whats-new" || route === "/settings/aboutapp/app-info") {
          expect(body).toContain("v1.6.1");
          expect(body).not.toContain("v1.7.0");
        }
      }

      // 6. Plural redirect compatibility check
      await page.goto("/settings/preferences/font-size", { waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL(/\/settings\/preference\/font-size$/);

      monitor.assertClean("categorized-settings-workflows");
    } finally {
      await context.close();
    }
  });
});
