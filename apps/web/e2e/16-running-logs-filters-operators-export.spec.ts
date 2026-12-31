import fs from "node:fs";
import path from "node:path";
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { createClient } from "@supabase/supabase-js";
import { createAuthenticatedContext, hasDevAdminCredentials } from "./helpers/auth";
import { getDevSupabaseConfig } from "./helpers/env";
import {
  assertThemeApplied,
  assertVisualIntegrity,
  attachErrorMonitors,
} from "./helpers/viewports";

const CAPTURE_SCREENSHOTS = process.env.QA_CAPTURE_SCREENSHOTS === "1";
const SCREENSHOT_DIR = path.resolve(__dirname, "../../../reports/ui-qa-screenshots");
const VARIABLE_CLIENT_ID = "14af18a9-3251-47f8-9fc5-d2c0e98a6a30";
const VARIABLE_SITE_ID = "6382674d-bfd2-4beb-a0a7-c11fc4248420";
const MACHINE_1_ID = "8d0011dd-150e-4f71-b166-a8eb9e460480"; // M/C-0001 (3DX Super)
const OPERATOR_VAIBHAV_ID = "9dea5fc3-7846-48fa-a799-55b6bc10d00d"; // VAIBHAV CHAuhannn
const SUPERVISOR_ID = "e48e754c-0026-46a4-9539-fc4547963cdf";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

test.describe("16 — Running Logs: Month Completeness, Repeated Operators, Filters & Full Export", () => {
  test.skip(
    !hasDevAdminCredentials(),
    "Dev Supabase credentials missing; skipping live /running-logs verification."
  );

  test("verifies operator repetition across shifts, all filters, cross-tab cache, full export, and 3-tier responsive Light/Dark UI", async ({
    browser,
  }) => {
    const { url, secretKey } = getDevSupabaseConfig();
    const admin = createClient(url, secretKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // Find a second active operator for 3-shift (A, B, C) disambiguation test
    const { data: secondOpRows } = await admin
      .from("users")
      .select("id, full_name")
      .eq("role", "operator")
      .neq("id", OPERATOR_VAIBHAV_ID)
      .limit(1);
    const secondOpId = secondOpRows?.[0]?.id || OPERATOR_VAIBHAV_ID;
    const secondOpName = secondOpRows?.[0]?.full_name || "Second Operator";

    const testDate2Shifts = "2026-12-20";
    const testDate3Shifts = "2026-12-21";
    const tempPrefix = "QA_TEMP_RUNNING_LOGS_16";
    const insertedIds: string[] = [];

    try {
      // Seed ephemeral Dec logs on Dev DB (Variable Client, M/C-0001):
      // Day 20: Shift A = VAIBHAV CHAuhannn, Shift B = VAIBHAV CHAuhannn, Shift C = secondOpName -> ["VAIBHAV CHAuhannn", "VAIBHAV CHAuhannn", secondOpName]
      // Day 21: Shift A, B, C2 all = VAIBHAV CHAuhannn -> 3 pills of VAIBHAV CHAuhannn
      // Legacy site_id=null row test on Day 20 Shift A won't break because Client Site ID filter resolves BOTH site_id & site_id IS NULL!
      const seedPayload = [
        {
          machine_id: MACHINE_1_ID,
          client_id: VARIABLE_CLIENT_ID,
          operator_id: OPERATOR_VAIBHAV_ID,
          supervisor_id: SUPERVISOR_ID,
          entered_by: SUPERVISOR_ID,
          entry_source: "supervisor",
          site_id: null,
          log_date: testDate2Shifts,
          shift: "Shift A",
          shift_code: "A",
          start_time: "06:00",
          end_time: "14:00",
          start_meter: 100,
          end_meter: 105,
          normal_working_hours: 8,
          overtime_hours: 0,
          location: "Variable Client - Main Site",
          remarks: `${tempPrefix}_DAY20_A`,
          ot_basis: "daily",
        },
        {
          machine_id: MACHINE_1_ID,
          client_id: VARIABLE_CLIENT_ID,
          operator_id: OPERATOR_VAIBHAV_ID,
          supervisor_id: SUPERVISOR_ID,
          entered_by: SUPERVISOR_ID,
          entry_source: "supervisor",
          site_id: VARIABLE_SITE_ID,
          log_date: testDate2Shifts,
          shift: "Shift B",
          shift_code: "B",
          start_time: "14:00",
          end_time: "22:00",
          start_meter: 105,
          end_meter: 111,
          normal_working_hours: 8,
          overtime_hours: 0,
          location: "Variable Client - Main Site",
          remarks: `${tempPrefix}_DAY20_B`,
          ot_basis: "daily",
        },
        {
          machine_id: MACHINE_1_ID,
          client_id: VARIABLE_CLIENT_ID,
          operator_id: secondOpId,
          supervisor_id: SUPERVISOR_ID,
          entered_by: SUPERVISOR_ID,
          entry_source: "supervisor",
          site_id: VARIABLE_SITE_ID,
          log_date: testDate2Shifts,
          shift: "Shift C",
          shift_code: "C",
          start_time: "22:00",
          end_time: "06:00",
          start_meter: 111,
          end_meter: 115,
          normal_working_hours: 8,
          overtime_hours: 0,
          location: "Variable Client - Main Site",
          remarks: `${tempPrefix}_DAY20_C`,
          ot_basis: "daily",
        },
        {
          machine_id: MACHINE_1_ID,
          client_id: VARIABLE_CLIENT_ID,
          operator_id: OPERATOR_VAIBHAV_ID,
          supervisor_id: SUPERVISOR_ID,
          entered_by: SUPERVISOR_ID,
          entry_source: "supervisor",
          site_id: VARIABLE_SITE_ID,
          log_date: testDate3Shifts,
          shift: "Shift A",
          shift_code: "A",
          start_time: "06:00",
          end_time: "14:00",
          start_meter: 120,
          end_meter: 124,
          normal_working_hours: 8,
          overtime_hours: 0,
          location: "Variable Client - Main Site",
          remarks: `${tempPrefix}_DAY21_A`,
          ot_basis: "daily",
        },
        {
          machine_id: MACHINE_1_ID,
          client_id: VARIABLE_CLIENT_ID,
          operator_id: OPERATOR_VAIBHAV_ID,
          supervisor_id: SUPERVISOR_ID,
          entered_by: SUPERVISOR_ID,
          entry_source: "supervisor",
          site_id: VARIABLE_SITE_ID,
          log_date: testDate3Shifts,
          shift: "Shift B",
          shift_code: "B",
          start_time: "14:00",
          end_time: "22:00",
          start_meter: 124,
          end_meter: 128,
          normal_working_hours: 8,
          overtime_hours: 0,
          location: "Variable Client - Main Site",
          remarks: `${tempPrefix}_DAY21_B`,
          ot_basis: "daily",
        },
        {
          machine_id: MACHINE_1_ID,
          client_id: VARIABLE_CLIENT_ID,
          operator_id: OPERATOR_VAIBHAV_ID,
          supervisor_id: SUPERVISOR_ID,
          entered_by: SUPERVISOR_ID,
          entry_source: "supervisor",
          site_id: VARIABLE_SITE_ID,
          log_date: testDate3Shifts,
          shift: "Shift C2",
          shift_code: "C2",
          start_time: "22:00",
          end_time: "06:00",
          start_meter: 128,
          end_meter: 132,
          normal_working_hours: 8,
          overtime_hours: 0,
          location: "Variable Client - Main Site",
          remarks: `${tempPrefix}_DAY21_C2`,
          ot_basis: "daily",
        },
      ];

      const { data: insertedRows, error: insertErr } = await admin
        .from("machine_hour_logs")
        .insert(seedPayload)
        .select("id");
      if (insertErr) {
        throw new Error(`Failed inserting temp Dec fixtures: ${insertErr.message}`);
      }
      for (const r of insertedRows || []) {
        insertedIds.push(r.id);
      }

      if (CAPTURE_SCREENSHOTS) {
        fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
      }

      // ── 1. Desktop 1536×791 Light Mode Interactive Flow ──
      const context = await createAuthenticatedContext(browser, "admin", {
        viewport: { width: 1536, height: 791 },
        theme: "light",
      });
      const page = await context.newPage();
      const monitor = attachErrorMonitors(page);

      try {
        const targetUrl = `/running-logs?view=client&client=${VARIABLE_CLIENT_ID}&month=12`;
        await page.goto(targetUrl, { waitUntil: "domcontentloaded" });
        await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
        await assertThemeApplied(page, "light", "running-logs desktop light");
        await assertVisualIntegrity(page, "running-logs desktop 1536x791");

        // Verify both Dec machines appear (3DX Super + CAT 320D2)
        await expect(page.getByText("3DX Super").first()).toBeVisible({ timeout: 15_000 });
        await expect(page.getByText("CAT 320D2").first()).toBeVisible({ timeout: 15_000 });

        // Verify Day 20-Dec-26 repeats VAIBHAV CHAuhannn TWICE + secondOpName ONCE in shift A/B/C order
        const rowDay20 = page.locator("tr", { hasText: "20-Dec-26" }).first();
        await expect(rowDay20).toBeVisible();
        await expect(rowDay20).toContainText("S1/S2/S3");
        const day20OpBadges = rowDay20.locator("td").nth(2).locator("span.inline-flex");
        await expect(day20OpBadges).toHaveCount(3);
        await expect(day20OpBadges.nth(0)).toHaveText("VAIBHAV CHAuhannn");
        await expect(day20OpBadges.nth(1)).toHaveText("VAIBHAV CHAuhannn");
        await expect(day20OpBadges.nth(2)).toHaveText(secondOpName);

        // Verify Day 21-Dec-26 repeats VAIBHAV CHAuhannn THREE times in shift A/B/C2 order
        const rowDay21 = page.locator("tr", { hasText: "21-Dec-26" }).first();
        await expect(rowDay21).toBeVisible();
        await expect(rowDay21).toContainText("S1/S2/S3");
        const day21OpBadges = rowDay21.locator("td").nth(2).locator("span.inline-flex");
        await expect(day21OpBadges).toHaveCount(3);
        await expect(day21OpBadges.nth(0)).toHaveText("VAIBHAV CHAuhannn");
        await expect(day21OpBadges.nth(1)).toHaveText("VAIBHAV CHAuhannn");
        await expect(day21OpBadges.nth(2)).toHaveText("VAIBHAV CHAuhannn");

        if (CAPTURE_SCREENSHOTS) {
          await page.screenshot({
            path: path.join(SCREENSHOT_DIR, "running-logs-client-1536x791--light.png"),
            fullPage: false,
            animations: "disabled",
          });
        }

        // Test Location Filter (including legacy site_id IS NULL row 20-Dec Shift A!)
        const locationTrigger = page.getByRole("button", { name: /All Sites & Locations/i }).first();
        await locationTrigger.click();
        await page.getByRole("button", { name: /Variable Client - Main Site/i }).first().click();
        await expect(page.locator("tr", { hasText: "20-Dec-26" }).first()).toContainText("S1/S2/S3");
        await expect(page.locator("tr", { hasText: "21-Dec-26" }).first()).toContainText("S1/S2/S3");

        // Clear Location back to All Sites & Locations (must reset cleanly, not get stuck!)
        await page.getByRole("button", { name: /Variable Client - Main Site/i }).first().click();
        await page.getByRole("button", { name: /All Sites & Locations/i }).first().click();
        await expect(page).not.toHaveURL(/site=/);

        // Test Select Machine filter -> M/C-0002 -> back to All Machines
        await page.getByRole("button", { name: /All Machines/i }).first().click();
        await page.getByRole("button", { name: /CAT 320D2/i }).first().click();
        await expect(page.locator("tr", { hasText: "04-Dec-26" }).first()).toBeVisible();
        await expect(page.locator("tr", { hasText: "21-Dec-26" })).toHaveCount(0);

        // Switch back to All Machines (previously broken because undefined fell back to ref!)
        await page.getByRole("button", { name: /CAT 320D2/i }).first().click();
        await page.getByRole("button", { name: /All Machines/i }).first().click();
        await expect(page.locator("tr", { hasText: "21-Dec-26" }).first()).toBeVisible();

        // Test Month switch to November -> then switch sub-tab to Operator and verify November stays active (no stale Dec cache!)
        await page.getByRole("button", { name: /December/i }).first().click();
        await page.getByRole("button", { name: /November/i }).first().click();
        await expect(page.locator("tr", { hasText: "26-Nov-26" }).first()).toBeVisible();
        await expect(page.locator("tr", { hasText: "21-Dec-26" })).toHaveCount(0);

        await page.getByRole("tab", { name: /^Operator$/i }).click();
        await page.waitForTimeout(400);
        await expect(page.locator("tr", { hasText: "21-Dec-26" })).toHaveCount(0);

        // Switch back to Clients tab & restore December
        await page.getByRole("tab", { name: /^Clients$/i }).click();
        await page.getByRole("button", { name: /November/i }).first().click();
        await page.getByRole("button", { name: /December/i }).first().click();
        await expect(page.locator("tr", { hasText: "21-Dec-26" }).first()).toBeVisible();

        // Test Reset Filters
        const resetBtn = page.getByRole("button", { name: /Reset/i }).first();
        if (await resetBtn.isVisible().catch(() => false)) {
          await resetBtn.click();
          await page.waitForTimeout(300);
        }

        // Re-ensure December selected for Export verification
        const decBtnCheck = page.getByRole("button", { name: /December/i }).first();
        if (!(await decBtnCheck.isVisible().catch(() => false))) {
          await page.getByRole("button", { name: /Select Period|Select Month/i }).first().click().catch(() => {});
        }

        // Open Export / Print modal & verify full export (Print table + CSV download)
        const exportBtn = page.getByRole("button", { name: /Export Report/i }).first();
        await expect(exportBtn).toBeVisible();
        await exportBtn.click();

        const printPreview = page.locator("#printable-supervisor-logs-document-preview");
        await expect(printPreview).toBeVisible({ timeout: 15_000 });
        await expect(printPreview).toContainText("VAIBHAV CHAuhannn, VAIBHAV CHAuhannn, VAIBHAV CHAuhannn");

        if (CAPTURE_SCREENSHOTS) {
          await page.screenshot({
            path: path.join(SCREENSHOT_DIR, "running-logs-export-modal--light.png"),
            fullPage: false,
            animations: "disabled",
          });
        }

        const downloadPromise = page.waitForEvent("download");
        await page.getByRole("button", { name: /Export CSV/i }).click();
        const download = await downloadPromise;
        const downloadedPath = await download.path();
        expect(downloadedPath).toBeTruthy();
        const csvText = fs.readFileSync(downloadedPath!, "utf8");
        expect(csvText).toContain(`${tempPrefix}_DAY20_A`);
        expect(csvText).toContain(`${tempPrefix}_DAY21_C2`);
        expect(csvText).toContain("2026-12-04");

        // Close modal via Escape
        await page.keyboard.press("Escape");

        // Accessibility audit on desktop light
        const axeLight = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
        const severeLight = axeLight.violations.filter(
          (v) => v.impact === "critical" || v.impact === "serious"
        );
        expect(severeLight, "Desktop Light WCAG violations").toEqual([]);

        monitor.assertClean("running-logs-desktop-light");
      } finally {
        await context.close();
      }

      // ── 2. Mobile 320×568 & 375×812 + Tablet 768×1024 Dark Mode Check ──
      const darkContext = await createAuthenticatedContext(browser, "admin", {
        viewport: { width: 375, height: 812 },
        theme: "dark",
      });
      const darkPage = await darkContext.newPage();
      const darkMonitor = attachErrorMonitors(darkPage);

      try {
        await darkPage.goto(
          `/running-logs?view=client&client=${VARIABLE_CLIENT_ID}&month=12`,
          { waitUntil: "domcontentloaded" }
        );
        await darkPage.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
        await assertThemeApplied(darkPage, "dark", "running-logs mobile dark");

        // Verify mobile cards repeat operator names 1:1 per shift
        const mobileList = darkPage.locator("div.block.sm\\:hidden");
        await expect(mobileList.getByText("21-Dec-26").first()).toBeVisible({ timeout: 15_000 });
        const day21MobileCard = mobileList.locator("div.rounded-xl", { hasText: "21-Dec-26" }).first();
        await expect(day21MobileCard).toContainText("S1/S2/S3");
        await expect(day21MobileCard.locator("span.inline-flex", { hasText: "VAIBHAV CHAuhannn" })).toHaveCount(3);
        await assertVisualIntegrity(darkPage, "running-logs mobile 375x812 dark");

        if (CAPTURE_SCREENSHOTS) {
          await darkPage.screenshot({
            path: path.join(SCREENSHOT_DIR, "running-logs-mobile-375x812--dark.png"),
            fullPage: false,
            animations: "disabled",
          });
        }

        // Check unified CustomDatePicker (Month + Custom Range) fits at narrow 320×568 without overflow
        await darkPage.setViewportSize({ width: 320, height: 568 });
        await darkPage.waitForTimeout(150);
        await assertVisualIntegrity(darkPage, "running-logs mobile 320x568 dark");
        const periodBtn = darkPage.getByRole("button", { name: "Select Period" }).first();
        await expect(periodBtn).toBeVisible({ timeout: 5_000 });
        await periodBtn.click();
        const periodDialog = darkPage.getByRole("dialog", { name: "Select Period" }).first();
        await expect(periodDialog).toBeVisible({ timeout: 5_000 });
        await periodDialog.getByRole("tab", { name: "Custom Range" }).click();
        await darkPage.waitForTimeout(150);
        await assertVisualIntegrity(darkPage, "running-logs custom range popover 320x568 dark");
        const dpBox = await periodDialog.boundingBox();
        expect(dpBox).toBeTruthy();
        expect(dpBox!.x).toBeGreaterThanOrEqual(0);
        expect(dpBox!.x + dpBox!.width).toBeLessThanOrEqual(321);

        // Tablet 768×1024 dark check
        await darkPage.keyboard.press("Escape").catch(() => {});
        await darkPage.setViewportSize({ width: 768, height: 1024 });
        await darkPage.waitForTimeout(200);
        await assertVisualIntegrity(darkPage, "running-logs tablet 768x1024 dark");

        if (CAPTURE_SCREENSHOTS) {
          await darkPage.screenshot({
            path: path.join(SCREENSHOT_DIR, "running-logs-tablet-768x1024--dark.png"),
            fullPage: false,
            animations: "disabled",
          });
        }

        const axeDark = await new AxeBuilder({ page: darkPage }).withTags(WCAG_TAGS).analyze();
        const severeDark = axeDark.violations.filter(
          (v) => v.impact === "critical" || v.impact === "serious"
        );
        expect(severeDark, "Tablet Dark WCAG violations").toEqual([]);

        darkMonitor.assertClean("running-logs-responsive-dark");
      } finally {
        await darkContext.close();
      }
    } finally {
      if (insertedIds.length > 0) {
        await admin.from("machine_hour_logs").delete().in("id", insertedIds);
      }
      // Defence-in-depth cleanup by prefix
      await admin
        .from("machine_hour_logs")
        .delete()
        .like("remarks", `${tempPrefix}%`);
    }
  });
});
