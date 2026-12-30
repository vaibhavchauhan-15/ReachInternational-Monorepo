import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { createClient } from "@supabase/supabase-js";
import { createAuthenticatedContext, hasDevAdminCredentials } from "./helpers/auth";
import { getDevSupabaseConfig } from "./helpers/env";
import {
  assertThemeApplied,
  assertVisualIntegrity,
  attachErrorMonitors,
} from "./helpers/viewports";
import {
  deleteEphemeralClients,
  deleteEphemeralMachines,
} from "../../../scripts/lib/dev-test-cleanup.mjs";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const CAPTURE_SCREENSHOTS = process.env.QA_CAPTURE_SCREENSHOTS === "1";
const SCREENSHOT_DIR = path.resolve(
  __dirname,
  "../../../reports/ui-qa-screenshots/logsheet-editor"
);

function toIstDate(offsetDays = 0): string {
  const now = new Date();
  const istMs = now.getTime() + 5.5 * 3600 * 1000 + offsetDays * 86400 * 1000;
  return new Date(istMs).toISOString().slice(0, 10);
}

async function dismissCookieBannerIfPresent(page: Page) {
  const rejectCookies = page.getByRole("button", { name: /reject all/i });
  if (await rejectCookies.isVisible({ timeout: 1200 }).catch(() => false)) {
    await rejectCookies.click();
  }
}

async function runAxeAudit(page: Page, label: string) {
  const results = await new AxeBuilder({ page })
    .include("#main-content")
    .withTags(WCAG_TAGS)
    .analyze();
  const severe = results.violations.filter(
    (v) => v.impact === "critical" || v.impact === "serious"
  );
  expect(
    severe,
    `WCAG critical/serious violations on ${label}: ${JSON.stringify(
      severe.map((v) => ({
        id: v.id,
        impact: v.impact,
        nodes: v.nodes.map((n) => n.target),
      }))
    )}`
  ).toEqual([]);
}

test.describe("19 — Admin & Super Admin Desktop Monthly Logsheet Editor", () => {
  test.skip(
    !hasDevAdminCredentials(),
    "Dev Supabase credentials missing; skipping live Monthly Logsheet Editor E2E."
  );

  test("enforces admin/super_admin RBAC, header entry link, and desktop-only guard", async ({ browser }) => {
    // 1. Manager must NEVER see Logsheet Editor button or access /operations/logsheeteditor
    const mgrContext = await createAuthenticatedContext(browser, "manager", {
      viewport: { width: 1536, height: 791 },
      theme: "light",
    });
    const mgrPage = await mgrContext.newPage();
    const mgrMonitor = attachErrorMonitors(mgrPage);
    try {
      await mgrPage.goto("/operations", { waitUntil: "domcontentloaded" });
      await mgrPage.waitForLoadState("networkidle", { timeout: 12_000 }).catch(() => {});
      await dismissCookieBannerIfPresent(mgrPage);

      await expect(
        mgrPage.getByTestId("operations-btn-logsheeteditor")
      ).toHaveCount(0);

      await mgrPage.goto("/operations/logsheeteditor", { waitUntil: "domcontentloaded" });
      await mgrPage.waitForLoadState("networkidle", { timeout: 12_000 }).catch(() => {});
      await expect(
        mgrPage.getByRole("heading", { name: "Monthly Machine Logsheet Editor" })
      ).toHaveCount(0);

      await mgrPage.goto("/operations?tab=logsheet", { waitUntil: "domcontentloaded" });
      await mgrPage.waitForLoadState("networkidle", { timeout: 12_000 }).catch(() => {});
      await expect(
        mgrPage.getByRole("heading", { name: "Monthly Machine Logsheet Editor" })
      ).toHaveCount(0);

      mgrMonitor.assertClean("manager-rbac-operations");
    } finally {
      await mgrContext.close();
    }

    // 2. Mobile/Tablet viewports display the Desktop Viewport Required guard cleanly
    for (const vp of [
      { name: "tablet", width: 768, height: 1024 },
      { name: "mobile", width: 375, height: 812 },
    ]) {
      const admNarrowCtx = await createAuthenticatedContext(browser, "admin", {
        viewport: { width: vp.width, height: vp.height },
        theme: "light",
      });
      const narrowPage = await admNarrowCtx.newPage();
      const narrowMonitor = attachErrorMonitors(narrowPage);
      try {
        await narrowPage.goto("/operations/logsheeteditor", {
          waitUntil: "domcontentloaded",
        });
        await narrowPage.waitForLoadState("networkidle", { timeout: 12_000 }).catch(() => {});
        await dismissCookieBannerIfPresent(narrowPage);
        await expect(
          narrowPage.getByRole("heading", { name: "Desktop Viewport Required" })
        ).toBeVisible();
        await assertVisualIntegrity(narrowPage, `logsheet-${vp.name}`);
        narrowMonitor.assertClean(`logsheet-${vp.name}`);
      } finally {
        await admNarrowCtx.close();
      }
    }
  });

  for (const theme of ["light", "dark"] as const) {
    test(`full desktop workflow: client->machine cascade, inter & non-inter rows, deferred batch save, WCAG & visual QA (${theme})`, async ({
      browser,
    }) => {
      if (CAPTURE_SCREENSHOTS) {
        fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
      }

      const { url, secretKey } = getDevSupabaseConfig();
      const adminClient = createClient(url, secretKey, {
        auth: { autoRefreshToken: false, persistSession: false },
      });

      const tag = `${theme[0].toUpperCase()}${String(Date.now()).slice(-5)}`;
      const cleanupClients: string[] = [];
      const cleanupMachines: string[] = [];
      const d1 = toIstDate(-3);
      const d2 = toIstDate(-2);

      try {
        // Self-healing cleanup of any aborted prior E2E fixtures
        const { data: staleMachines } = await adminClient
          .from("machines")
          .select("id")
          .ilike("machine_id", "E2E-MC-%");
        if ((staleMachines || []).length > 0) {
          await deleteEphemeralMachines(
            adminClient,
            staleMachines!.map((m) => m.id)
          );
        }
        const { data: staleClients } = await adminClient
          .from("clients")
          .select("id")
          .ilike("company_name", "__E2E_LOGSHEET_%");
        if ((staleClients || []).length > 0) {
          await deleteEphemeralClients(
            adminClient,
            staleClients!.map((c) => c.id)
          );
        }

        // Pick 2 canonical active operators
        const { data: opRows } = await adminClient
          .from("users")
          .select("id, full_name, employee_id")
          .eq("role", "operator")
          .eq("status", "active")
          .order("full_name", { ascending: true })
          .limit(2);
        expect((opRows || []).length).toBeGreaterThanOrEqual(2);
        const op1 = opRows![0];
        const op2 = opRows![1];

        const { data: admUser } = await adminClient
          .from("users")
          .select("id")
          .eq("role", "admin")
          .eq("status", "active")
          .limit(1)
          .single();

        // Provision ephemeral Client + Fixed Shifts (A, B, C) + Machine + 1 entered log + 1 pending assignment
        const { data: client, error: clErr } = await adminClient
          .from("clients")
          .insert({
            company_name: `__E2E_LOGSHEET_${tag}`,
            code: `E2L-${tag}`,
            contact_person: "E2E Logsheet QA",
            phone: "+919876543210",
            gstin: "27AAAAA0000A1Z5",
            pan_number: "AAAAA0000A",
            street: "Plot 42",
            city: "Pune",
            district: "Pune",
            state: "Maharashtra",
            status: "active",
            shift_type: "fixed",
          })
          .select("*")
          .single();
        expect(clErr).toBeNull();
        cleanupClients.push(client.id);

        const { error: scErr } = await adminClient
          .from("client_shift_codes")
          .insert([
            {
              client_id: client.id,
              code: "A",
              name: "Shift A",
              start_time: "06:00:00",
              end_time: "14:00:00",
              crosses_midnight: false,
              scheduled_minutes: 480,
              normal_minutes: 480,
              display_order: 1,
              is_active: true,
            },
            {
              client_id: client.id,
              code: "B",
              name: "Shift B",
              start_time: "14:00:00",
              end_time: "22:00:00",
              crosses_midnight: false,
              scheduled_minutes: 480,
              normal_minutes: 480,
              display_order: 2,
              is_active: true,
            },
            {
              client_id: client.id,
              code: "C",
              name: "Shift C",
              start_time: "22:00:00",
              end_time: "06:00:00",
              crosses_midnight: true,
              scheduled_minutes: 480,
              normal_minutes: 480,
              display_order: 3,
              is_active: true,
            },
          ]);
        expect(scErr).toBeNull();

        const { data: machine, error: mErr } = await adminClient
          .from("machines")
          .insert({
            machine_id: `E2E-MC-${tag}`,
            machine_name: "HYUNDAI 20B-9F QA",
            model: "20B-9F",
            serial_number: `0867-${tag}`,
            status: "rented",
            health_status: "active",
            client_id: client.id,
            hour_meter: 13210,
          })
          .select("*")
          .single();
        expect(mErr).toBeNull();
        cleanupMachines.push(machine.id);

        // Shift B assigned -> shows Pending; Shift C unassigned -> shows Unassigned
        await adminClient.from("operator_machine_assignments").insert({
          machine_id: machine.id,
          operator_id: op2.id,
          shift_code: "B",
          shift_start_time: "14:00:00",
          shift_end_time: "22:00:00",
          valid_from: d1,
          valid_to: d2,
          is_active: true,
          assigned_by: admUser?.id,
        });

        // Shift A entered log with inflated meter 13400 (to test correction down to 13205)
        const { data: seededLog, error: logErr } = await adminClient
          .from("machine_hour_logs")
          .insert({
            machine_id: machine.id,
            operator_id: op1.id,
            client_id: client.id,
            log_date: d1,
            end_date: d1,
            start_time: "06:00:00",
            end_time: "14:00:00",
            start_meter: 13200,
            end_meter: 13210,
            shift: "Shift A",
            shift_code: "A",
            entered_by: admUser?.id,
            entry_source: "admin",
          })
          .select("id")
          .single();
        expect(logErr).toBeNull();

        const role = theme === "light" ? "admin" : "super_admin";
        const context = await createAuthenticatedContext(browser, role, {
          viewport: { width: 1536, height: 791 },
          theme,
        });
        const page = await context.newPage();
        const monitor = attachErrorMonitors(page);

        try {
          // Visit /operations and click [Logsheet Editor] button just left of [Assign Operator]
          await page.goto("/operations", { waitUntil: "domcontentloaded" });
          await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
          if (!new URL(page.url()).pathname.startsWith("/operations")) {
            await page.goto("/operations", { waitUntil: "domcontentloaded" });
            await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
          }
          await dismissCookieBannerIfPresent(page);
          await assertThemeApplied(page, theme, `operations-landing-${theme}`);

          await expect(page.getByTestId("operations-tab-monitor")).toHaveCount(0);
          const logsheetBtn = page.getByTestId("operations-btn-logsheeteditor");
          const assignBtn = page.getByRole("button", { name: /Assign Operator/i });
          await expect(logsheetBtn).toBeVisible({ timeout: 15_000 });
          await expect(assignBtn).toBeVisible({ timeout: 15_000 });
          const logsheetBox = await logsheetBtn.boundingBox();
          const assignBox = await assignBtn.boundingBox();
          expect(logsheetBox).not.toBeNull();
          expect(assignBox).not.toBeNull();
          expect(logsheetBox!.x).toBeLessThan(assignBox!.x);

          await logsheetBtn.click();
          await page.waitForURL((u) => u.pathname === "/operations/logsheeteditor", {
            timeout: 15_000,
          });

          await expect(
            page.getByRole("heading", { name: "Monthly Machine Logsheet Editor" })
          ).toBeVisible({ timeout: 15_000 });

          // Header carries period toggle; Reload, date span & subtitle are removed; empty prompt is concise
          await expect(page.getByRole("tab", { name: /Calendar Month/i })).toBeVisible();
          await expect(page.getByRole("button", { name: /^Reload$/i })).toHaveCount(0);
          await expect(page.getByText(/Select Client → Machine/i)).toHaveCount(0);
          await expect(page.getByRole("heading", { name: "Select Client & Machine" })).toBeVisible();

          // Drive Client -> Machine cascade interactively!
          const clientTrigger = page.getByRole("button", { name: /select client/i }).first();
          await clientTrigger.click();
          const clientSearch = page.getByPlaceholder(/Search by Client Name/i);
          await expect(clientSearch).toBeVisible({ timeout: 8_000 });
          await clientSearch.fill(client.company_name);
          await page.getByText(client.company_name, { exact: false }).first().click();

          await expect(page.getByTestId("logsheet-client-shift-chip")).toHaveText("Fixed Shift");

          const machineTrigger = page.getByRole("button", { name: /select machine/i }).first();
          await expect(machineTrigger).toBeEnabled({ timeout: 8_000 });
          await machineTrigger.click();
          await page.getByText(machine.machine_id, { exact: false }).first().click();

          // Ensure d1 is inside loaded range even on days 1-3 of a calendar month
          if (d1.slice(0, 7) !== toIstDate(0).slice(0, 7)) {
            await page.getByRole("tab", { name: /Cycle \(26th–25th\)/i }).click();
          }

          // Verify both entered (A), pending (B), and unassigned (C) rows appear
          const shiftARow = page.locator(`tr[data-row-key="log:${seededLog!.id}"]`);
          await expect(shiftARow).toBeVisible({ timeout: 15_000 });

          const shiftBRow = page.locator(`tr[data-row-key="slot:${d1}:B"]`);
          const shiftCRow = page.locator(`tr[data-row-key="slot:${d1}:C"]`);
          await expect(shiftBRow).toBeVisible();
          await expect(shiftCRow).toBeVisible();

          // Fixed shift: In Time – Out Time column is HIDDEN, Shift shows shift names,
          // no remarks input / wrench popover, DB Meter moved to bottom
          await expect(page.getByRole("columnheader", { name: /In Time – Out Time/i })).toHaveCount(0);
          await expect(page.getByPlaceholder("Detail / OT / remarks...")).toHaveCount(0);
          await expect(page.getByLabel(`Breakdown details for ${d1} A`)).toHaveCount(0);
          await expect(page.getByTestId("logsheet-bottom-meter-strip")).toBeVisible();
          await expect(shiftARow.getByLabel(`Shift for ${d1} slot 1`)).toContainText("Shift A");

          // Edit 1 (Existing Shift A): adjust Closed HMR from 13210 -> 13205.5, change operator to op2,
          // and enable Breakdown toggle with Start & End times!
          await shiftARow.getByLabel(`Closed HMR for ${d1} A`).fill("13205.5");
          await shiftARow.locator('button[data-field="operator-trigger"]').click();
          const opSearchInput = page.getByLabel("Search operators by name or employee ID");
          await expect(opSearchInput).toBeVisible({ timeout: 8_000 });
          await opSearchInput.fill(op2.full_name);
          await page.getByRole("option", { name: new RegExp(op2.full_name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") }).first().click();

          await shiftARow.getByLabel(`Breakdown toggle for ${d1} A`).click({ force: true });

          // Verify concise single-line breakdown error in row & NO error text in summary strip
          const bkdErr = shiftARow.getByText("Enter breakdown times");
          await expect(bkdErr).toBeVisible({ timeout: 5_000 });
          const errMetrics = await bkdErr.evaluate((el) => {
            const rect = el.getBoundingClientRect();
            const lh = parseFloat(getComputedStyle(el).lineHeight) || rect.height;
            return { height: rect.height, lineHeight: lh, whiteSpace: getComputedStyle(el).whiteSpace };
          });
          expect(errMetrics.whiteSpace).toBe("nowrap");
          expect(errMetrics.height).toBeLessThanOrEqual(errMetrics.lineHeight * 1.45);
          await expect(page.getByTestId("logsheet-summary-strip")).not.toContainText(/need attention/i);

          // Verify Breakdown Start & End use CustomTimePicker (Hour/Min + AM/PM + Clock trigger)
          const bkdStartHour = shiftARow.getByLabel(`Breakdown start hour for ${d1} A`);
          const bkdStartMin = shiftARow.getByLabel(`Breakdown start minute for ${d1} A`);
          const bkdEndHour = shiftARow.getByLabel(`Breakdown end hour for ${d1} A`);
          const bkdEndMin = shiftARow.getByLabel(`Breakdown end minute for ${d1} A`);
          await expect(bkdStartHour).toBeVisible();
          await expect(bkdEndHour).toBeVisible();
          await expect(shiftARow.getByLabel(`Pick Breakdown start time for ${d1} A`)).toBeVisible();

          await bkdStartHour.fill("09");
          await bkdStartMin.fill("00");
          await bkdEndHour.fill("10");
          await bkdEndMin.fill("30");
          await expect(bkdErr).toHaveCount(0);

          // Verify Add extra shift button sits vertically centered against the Date / Status block
          const addShiftBtn = shiftARow.getByRole("button", {
            name: new RegExp(`Add extra shift on`, "i"),
          });
          await expect(addShiftBtn).toBeVisible();
          const btnCenterCheck = await shiftARow.locator("td").first().evaluate((td) => {
            const btn = td.querySelector('button[aria-label^="Add extra shift"]');
            const tdRect = td.getBoundingClientRect();
            const btnRect = btn?.getBoundingClientRect();
            if (!btnRect) return null;
            const tdCenterY = tdRect.top + tdRect.height / 2;
            const btnCenterY = btnRect.top + btnRect.height / 2;
            return Math.abs(tdCenterY - btnCenterY);
          });
          expect(btnCenterCheck).not.toBeNull();
          expect(btnCenterCheck!).toBeLessThanOrEqual(8);

          // Edit 2 (Unassigned Shift C): pick operator op1 and enter 13205.5 -> 13209.0 + 2 OT
          await shiftCRow.locator('button[data-field="operator-trigger"]').click();
          await expect(opSearchInput).toBeVisible({ timeout: 8_000 });
          await opSearchInput.fill(op1.full_name);
          await page.getByRole("option", { name: new RegExp(op1.full_name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") }).first().click();
          await shiftCRow.getByLabel(`Start HMR for ${d1} C`).fill("13205.5");
          await shiftCRow.getByLabel(`Closed HMR for ${d1} C`).fill("13209");
          await shiftCRow.getByLabel(`OT hours for ${d1} C`).fill("2");

          // Verify strict DEFERRED save guarantee: edits staged locally, DB untouched before Save Changes!
          await expect(
            page.getByText(/2 modified rows staged locally \(not saved to database yet\)/i)
          ).toBeVisible();

          const { data: preSaveDbLogs } = await adminClient
            .from("machine_hour_logs")
            .select("id, end_meter, operator_id")
            .eq("machine_id", machine.id)
            .eq("is_active_slot", true);
          expect(preSaveDbLogs?.length).toBe(1);
          expect(Number(preSaveDbLogs![0].end_meter)).toBe(13210);
          expect(preSaveDbLogs![0].operator_id).toBe(op1.id);

          // Assert zero horizontal table scrolling/clipping at 1536x791 desktop
          const tableMetrics = await page
            .getByTestId("logsheet-table-scroll")
            .evaluate((el) => ({
              scrollLeft: el.scrollLeft,
              scrollWidth: el.scrollWidth,
              clientWidth: el.clientWidth,
            }));
          expect(tableMetrics.scrollLeft).toBe(0);
          expect(tableMetrics.scrollWidth).toBeLessThanOrEqual(
            tableMetrics.clientWidth + 1
          );

          // Visual & WCAG audit while edits are staged
          await assertVisualIntegrity(page, `logsheet-editor-staged-${theme}`);
          await runAxeAudit(page, `logsheet-editor-staged-${theme}`);

          if (CAPTURE_SCREENSHOTS) {
            await page.screenshot({
              path: path.join(SCREENSHOT_DIR, `logsheet-editor-${theme}-1536x791.png`),
              fullPage: false,
            });
          }

          // Click Save Changes -> batch persisted atomically!
          const saveBtn = page.getByRole("button", { name: /Save Changes \(2\)/i });
          await expect(saveBtn).toBeEnabled();
          await saveBtn.click();

          await expect(page.getByText(/Logsheet saved/i)).toBeVisible({
            timeout: 15_000,
          });
          await expect(
            page.getByText(/No pending edits\./i)
          ).toBeVisible({ timeout: 15_000 });

          // Verify persisted values in Dev DB + machine hour_meter recalibration
          const { data: postSaveLogs } = await adminClient
            .from("machine_hour_logs")
            .select("id, shift_code, operator_id, start_meter, end_meter, overtime_hours, is_breakdown, breakdown_start_time, breakdown_end_time, breakdown_hours")
            .eq("machine_id", machine.id)
            .eq("log_date", d1)
            .eq("is_active_slot", true);

          expect(postSaveLogs?.length).toBe(2);
          const savedA = postSaveLogs!.find((l) => l.shift_code === "A")!;
          const savedC = postSaveLogs!.find((l) => l.shift_code === "C")!;
          expect(Number(savedA.end_meter)).toBe(13205.5);
          expect(savedA.operator_id).toBe(op2.id);
          expect(savedA.is_breakdown).toBe(true);
          expect(savedA.breakdown_start_time).toMatch(/^09:00/);
          expect(savedA.breakdown_end_time).toMatch(/^10:30/);
          expect(Number(savedA.breakdown_hours)).toBe(1.5);
          expect(Number(savedC.start_meter)).toBe(13205.5);
          expect(Number(savedC.end_meter)).toBe(13209);
          expect(Number(savedC.overtime_hours)).toBe(2);
          expect(savedC.operator_id).toBe(op1.id);

          const { data: postMachine } = await adminClient
            .from("machines")
            .select("hour_meter")
            .eq("id", machine.id)
            .single();
          expect(Number(postMachine!.hour_meter)).toBe(13209);

          // Reload browser tab & confirm fresh DB render matches!
          await page.reload({ waitUntil: "domcontentloaded" });
          await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
          await expect(
            page.locator(`tr[data-row-key="log:${savedC.id}"]`)
          ).toBeVisible({ timeout: 15_000 });
          await expect(
            page.locator(`tr[data-row-key="log:${savedA.id}"]`).getByLabel(`Closed HMR for ${d1} A`)
          ).toHaveValue("13205.5");
          await expect(
            page.locator(`tr[data-row-key="log:${savedA.id}"]`).getByLabel(`Breakdown start hour for ${d1} A`)
          ).toHaveValue("09");
          await expect(
            page.locator(`tr[data-row-key="log:${savedA.id}"]`).getByLabel(`Breakdown start minute for ${d1} A`)
          ).toHaveValue("00");

          monitor.assertClean(`logsheet-editor-${theme}`);
        } finally {
          await context.close();
        }
      } finally {
        if (cleanupMachines.length > 0) {
          await deleteEphemeralMachines(adminClient, cleanupMachines);
        }
        if (cleanupClients.length > 0) {
          await deleteEphemeralClients(adminClient, cleanupClients);
        }
      }
    });
  }

  test("variable shift client: shows In/Out Time inputs, auto-calculates OT, and saves cleanly", async ({
    browser,
  }) => {
    if (CAPTURE_SCREENSHOTS) {
      fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    }

    const { url, secretKey } = getDevSupabaseConfig();
    const adminClient = createClient(url, secretKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const tag = `V${String(Date.now()).slice(-5)}`;
    const cleanupClients: string[] = [];
    const cleanupMachines: string[] = [];
    const d1 = toIstDate(-2);

    try {
      const { data: opRows } = await adminClient
        .from("users")
        .select("id, full_name")
        .eq("role", "operator")
        .eq("status", "active")
        .order("full_name", { ascending: true })
        .limit(40);
      const { data: dayBusyLogs } = await adminClient
        .from("machine_hour_logs")
        .select("operator_id")
        .eq("log_date", d1)
        .eq("is_active_slot", true);
      const { data: activeAssignments } = await adminClient
        .from("operator_machine_assignments")
        .select("operator_id")
        .eq("status", "active");
      const busyOpIds = new Set([
        ...(dayBusyLogs || []).map((r) => r.operator_id).filter(Boolean),
        ...(activeAssignments || []).map((r) => r.operator_id).filter(Boolean),
      ]);
      const opRow = (opRows || []).find((u) => !busyOpIds.has(u.id)) ?? opRows?.[0];
      expect(opRow).toBeTruthy();

      const { data: client, error: clErr } = await adminClient
        .from("clients")
        .insert({
          company_name: `__E2E_LOGSHEET_VAR_${tag}`,
          code: `E2V-${tag}`,
          contact_person: "E2E Variable QA",
          phone: "+919876543219",
          gstin: "27AAAAA0000A1Z5",
          pan_number: "AAAAA0000A",
          street: "Plot 99",
          city: "Pune",
          district: "Pune",
          state: "Maharashtra",
          status: "active",
          shift_type: "variable",
        })
        .select("*")
        .single();
      expect(clErr).toBeNull();
      cleanupClients.push(client.id);

      const { data: machine, error: mErr } = await adminClient
        .from("machines")
        .insert({
          machine_id: `E2E-MC-${tag}`,
          machine_name: "JCB 3DX VAR QA",
          model: "3DX",
          serial_number: `9900-${tag}`,
          status: "rented",
          health_status: "active",
          client_id: client.id,
          hour_meter: 500,
        })
        .select("*")
        .single();
      expect(mErr).toBeNull();
      cleanupMachines.push(machine.id);

      const context = await createAuthenticatedContext(browser, "admin", {
        viewport: { width: 1536, height: 791 },
        theme: "light",
      });
      const page = await context.newPage();
      const monitor = attachErrorMonitors(page);

      try {
        const modeParam = d1.slice(0, 7) !== toIstDate(0).slice(0, 7) ? "cycle" : "month";
        await page.goto(
          `/operations/logsheeteditor?lsclient=${client.id}&lsmachine=${machine.id}&lsmode=${modeParam}`,
          { waitUntil: "domcontentloaded" }
        );
        await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
        await dismissCookieBannerIfPresent(page);

        await expect(page.getByTestId("logsheet-client-shift-chip")).toHaveText("Variable Shift");
        await expect(
          page.getByRole("columnheader", { name: /In Time – Out Time/i })
        ).toBeVisible({ timeout: 15_000 });

        const row = page.locator(`tr[data-row-key="slot:${d1}:var:0"]`);
        await expect(row).toBeVisible({ timeout: 15_000 });

        // Verify SegmentedToggle Custom Range switches smoothly to DateRangePicker & back (while clean)
        await page.getByRole("tab", { name: /Custom Range/i }).click();
        await expect(page.getByText(/3\. Date Range/i)).toBeVisible({ timeout: 5_000 });
        await page
          .getByRole("tab", { name: new RegExp(modeParam === "cycle" ? "Cycle" : "Calendar Month", "i") })
          .click();
        await expect(page.getByText(/3\. Month/i)).toBeVisible({ timeout: 5_000 });
        await expect(row).toBeVisible({ timeout: 15_000 });

        // Default 09:00 -> 17:00 must render in 12h CustomTimePicker without red error border
        await expect(row.getByLabel(`In Time hour for ${d1}`)).toHaveValue("09");
        await expect(row.getByLabel(`Out Time hour for ${d1}`)).toHaveValue("05");

        // Select operator + set In/Out Time 09:00 -> 19:30 (10.5h) -> OT auto-calculates to 2.5!
        await row.locator('button[data-field="operator-trigger"]').click();
        const opSearchInput = page.getByLabel("Search operators by name or employee ID");
        await expect(opSearchInput).toBeVisible({ timeout: 8_000 });
        await opSearchInput.fill(opRow!.full_name);
        await page
          .getByRole("option", {
            name: new RegExp(
              opRow!.full_name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
              "i"
            ),
          })
          .first()
          .click();

        // Variable Shift uses CustomTimePicker: set In 09:00 AM -> Out 07:30 PM (19:30, 10.5h -> OT 2.5)
        await expect(row.getByLabel(`Pick In Time for ${d1}`)).toBeVisible();
        await row.getByLabel(`In Time hour for ${d1}`).fill("09");
        await row.getByLabel(`In Time minute for ${d1}`).fill("00");
        await row.getByLabel(`Out Time hour for ${d1}`).fill("07");
        await row.getByLabel(`Out Time minute for ${d1}`).fill("30");
        await expect(row.getByLabel(`OT hours for ${d1}`)).toHaveValue("2.5");

        // Verify radial clock dial opens and closes cleanly on CustomTimePicker
        await row.getByLabel(`Pick Out Time for ${d1}`).click();
        const clockDialog = page.getByRole("dialog", { name: "Clock time selector" });
        await expect(clockDialog).toBeVisible({ timeout: 5_000 });
        await clockDialog.getByRole("button", { name: "Done" }).click();
        await expect(clockDialog).toHaveCount(0);

        await row.getByLabel(`Start HMR for ${d1}`).fill("500");
        await row.getByLabel(`Closed HMR for ${d1}`).fill("509.5");

        const tableMetrics = await page
          .getByTestId("logsheet-table-scroll")
          .evaluate((el) => ({
            scrollLeft: el.scrollLeft,
            scrollWidth: el.scrollWidth,
            clientWidth: el.clientWidth,
          }));
        expect(tableMetrics.scrollLeft).toBe(0);
        expect(tableMetrics.scrollWidth).toBeLessThanOrEqual(
          tableMetrics.clientWidth + 1
        );

        await runAxeAudit(page, "logsheet-editor-variable-light");

        if (CAPTURE_SCREENSHOTS) {
          await page.evaluate(() => window.scrollTo(0, 0));
          await page.screenshot({
            path: path.join(SCREENSHOT_DIR, "logsheet-editor-variable-top-1536x791.png"),
            fullPage: false,
          });
          await row.scrollIntoViewIfNeeded();
          await page.screenshot({
            path: path.join(SCREENSHOT_DIR, "logsheet-editor-variable-light-1536x791.png"),
            fullPage: false,
          });
        }

        await page.getByRole("button", { name: /Save Changes \(1\)/i }).click();
        await expect(page.getByText(/Logsheet saved/i)).toBeVisible({
          timeout: 15_000,
        });

        const { data: savedRows } = await adminClient
          .from("machine_hour_logs")
          .select("start_time, end_time, overtime_hours, start_meter, end_meter")
          .eq("machine_id", machine.id)
          .eq("log_date", d1)
          .eq("is_active_slot", true);
        expect(savedRows?.length).toBe(1);
        expect(savedRows![0].start_time).toMatch(/^09:00/);
        expect(savedRows![0].end_time).toMatch(/^19:30/);
        expect(Number(savedRows![0].overtime_hours)).toBe(2.5);

        monitor.assertClean("logsheet-editor-variable");
      } finally {
        await context.close();
      }
    } finally {
      if (cleanupMachines.length > 0) {
        await deleteEphemeralMachines(adminClient, cleanupMachines);
      }
      if (cleanupClients.length > 0) {
        await deleteEphemeralClients(adminClient, cleanupClients);
      }
    }
  });
});
