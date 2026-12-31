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

async function preAcceptCookies(
  context: import("@playwright/test").BrowserContext
) {
  await context.addInitScript(() => {
    try {
      window.localStorage.setItem("cookie-consent", "accepted");
    } catch {
      // Ignore storage errors
    }
  });
}

async function dismissCookieBannerIfPresent(page: Page) {
  const rejectCookies = page.getByRole("button", { name: /reject all/i });
  if (await rejectCookies.isVisible({ timeout: 600 }).catch(() => false)) {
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

test.describe("19 — Admin & Super Admin Responsive Monthly Logsheet Editor", () => {
  test.skip(
    !hasDevAdminCredentials(),
    "Dev Supabase credentials missing; skipping live Monthly Logsheet Editor E2E."
  );

  test("enforces admin/super_admin RBAC and renders full responsive editor on mobile & tablet", async ({
    browser,
  }) => {
    // Runs manager RBAC check + 4 separate authenticated viewport contexts with full Axe WCAG scans
    test.setTimeout(180_000);
    // 1. Manager must NEVER see Logsheet Editor button or access /operations/logsheeteditor
    const mgrContext = await createAuthenticatedContext(browser, "manager", {
      viewport: { width: 1536, height: 791 },
      theme: "light",
    });
    await preAcceptCookies(mgrContext);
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

    // 2. Mobile (375x812) & Tablet (768x1024) render full responsive Logsheet Editor (no desktop-only block)
    const { url, secretKey } = getDevSupabaseConfig();
    const adminClient = createClient(url, secretKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: afconsMachine } = await adminClient
      .from("machines")
      .select("id, client_id")
      .eq("client_id", "1114121d-71ae-4b51-a2b0-1a1553e2ce9d")
      .limit(1)
      .maybeSingle();

    for (const vp of [
      { name: "tablet", width: 768, height: 1024 },
      { name: "mobile-440", width: 440, height: 956 },
      { name: "mobile", width: 375, height: 812 },
      { name: "mobile-320", width: 320, height: 568 },
    ]) {
      const admNarrowCtx = await createAuthenticatedContext(browser, "admin", {
        viewport: { width: vp.width, height: vp.height },
        theme: "light",
      });
      await preAcceptCookies(admNarrowCtx);
      const narrowPage = await admNarrowCtx.newPage();
      const narrowMonitor = attachErrorMonitors(narrowPage);
      try {
        if (vp.name === "tablet") {
          await narrowPage.goto("/operations", { waitUntil: "domcontentloaded" });
          await narrowPage.waitForLoadState("networkidle", { timeout: 12_000 }).catch(() => {});
          await expect(
            narrowPage.getByTestId("operations-btn-logsheeteditor")
          ).toBeVisible({ timeout: 10_000 });
        }

        const targetUrl = afconsMachine
          ? `/operations/logsheeteditor?lsclient=${afconsMachine.client_id}&lsmachine=${afconsMachine.id}&lsmode=month`
          : "/operations/logsheeteditor";
        await narrowPage.goto(targetUrl, {
          waitUntil: "domcontentloaded",
        });
        await narrowPage.waitForLoadState("networkidle", { timeout: 12_000 }).catch(() => {});
        await dismissCookieBannerIfPresent(narrowPage);

        await expect(
          narrowPage.getByRole("heading", { name: "Desktop Viewport Required" })
        ).toHaveCount(0);
        await expect(
          narrowPage.getByText(/1\.\s*Client/i).first()
        ).toBeVisible({ timeout: 12_000 });
        // Month/Cycle/Custom tabs & MonthSelect quick-nav buttons must NOT exist
        await expect(
          narrowPage.getByRole("tablist", { name: /Period mode/i })
        ).toHaveCount(0);
        await expect(
          narrowPage.getByRole("button", { name: "Previous Month" })
        ).toHaveCount(0);

        if (afconsMachine) {
          await expect(
            narrowPage.getByRole("button", { name: /Afcons Infrastructure/i }).first()
          ).toBeVisible({ timeout: 12_000 });
          await expect(
            narrowPage.getByTestId("logsheet-mobile-cards")
          ).toBeVisible({ timeout: 12_000 });
          await expect(
            narrowPage.getByTestId("logsheet-header-db-meter")
          ).toHaveCount(0);

          if (vp.name === "mobile-440") {
            const mobileCards = narrowPage.getByTestId("logsheet-mobile-cards");
            // Verify Breakdown labels above inputs & Start/End in one row with AM/PM toggles at 440x956
            const firstBkdToggle = mobileCards
              .getByRole("switch", { name: /Breakdown toggle for/i })
              .first();
            await expect(firstBkdToggle).toBeVisible({ timeout: 8_000 });
            const firstCard = firstBkdToggle.locator("xpath=ancestor::div[@data-row-key]");
            const firstBkdLabel = firstBkdToggle.locator("xpath=ancestor::label");
            const wasChecked = await firstBkdToggle.isChecked();
            if (!wasChecked) {
              await firstCard.scrollIntoViewIfNeeded();
              await firstBkdLabel.click();
            }
            const firstStartHour = firstCard.getByLabel(/Breakdown start hour for/i);
            const firstEndHour = firstCard.getByLabel(/Breakdown end hour for/i);
            const startLabel = firstCard.getByText(/^Start$/);
            const endLabel = firstCard.getByText(/^End$/);
            await expect(firstStartHour).toBeVisible({ timeout: 5_000 });
            await expect(firstEndHour).toBeVisible({ timeout: 5_000 });
            const startLabelBox = await startLabel.boundingBox();
            const endLabelBox = await endLabel.boundingBox();
            const startBox = await firstStartHour.boundingBox();
            const endBox = await firstEndHour.boundingBox();
            expect(startLabelBox).not.toBeNull();
            expect(endLabelBox).not.toBeNull();
            expect(startBox).not.toBeNull();
            expect(endBox).not.toBeNull();
            expect(startLabelBox!.y + startLabelBox!.height).toBeLessThanOrEqual(startBox!.y + 2);
            expect(endLabelBox!.y + endLabelBox!.height).toBeLessThanOrEqual(endBox!.y + 2);
            expect(Math.abs(startBox!.y - endBox!.y)).toBeLessThanOrEqual(4);
            expect(endBox!.x).toBeGreaterThan(startBox!.x);

            // Verify summary strip tiles share consistent height and zero DB Meter
            const tileHeights = await narrowPage
              .getByTestId("logsheet-summary-strip")
              .locator(":scope > div > div")
              .evaluateAll((els) =>
                els.map((el) => Math.round(el.getBoundingClientRect().height))
              );
            expect(tileHeights.length).toBeGreaterThanOrEqual(6);
            expect(Math.max(...tileHeights) - Math.min(...tileHeights)).toBeLessThanOrEqual(4);
          }
        } else {
          await expect(
            narrowPage.getByRole("heading", { name: "Select Client & Machine" })
          ).toBeVisible({ timeout: 12_000 });
          await expect(
            narrowPage.getByRole("button", { name: /select client/i }).first()
          ).toBeVisible({ timeout: 12_000 });
        }
        await assertVisualIntegrity(narrowPage, `logsheet-${vp.name}`);
        await runAxeAudit(narrowPage, `logsheet-${vp.name}`);
        if (CAPTURE_SCREENSHOTS) {
          fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
          await narrowPage.screenshot({
            path: path.join(SCREENSHOT_DIR, `logsheet-editor-${vp.name}-${vp.width}x${vp.height}.png`),
            fullPage: false,
          });
        }
        narrowMonitor.assertClean(`logsheet-${vp.name}`);
      } finally {
        await admNarrowCtx.close();
      }
    }
  });

  for (const theme of ["light", "dark"] as const) {
    test(`full fixed-shift workflow: scoped client/machine operators, custom shift dropdown, hidden OT, centered inputs, header meters & visual QA (${theme})`, async ({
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

        // Pick 3 canonical active operators without disturbing existing active COA/OMA seeded rows
        const [{ data: opRows }, { data: existingCoa }, { data: existingOma }] =
          await Promise.all([
            adminClient
              .from("users")
              .select("id, full_name, employee_id")
              .eq("role", "operator")
              .eq("status", "active")
              .order("full_name", { ascending: true })
              .limit(40),
            adminClient
              .from("client_operator_assignments")
              .select("operator_id")
              .eq("is_active", true),
            adminClient
              .from("operator_machine_assignments")
              .select("operator_id")
              .eq("is_active", true),
          ]);
        const seededBusyIds = new Set([
          ...(existingCoa || []).map((r) => r.operator_id).filter(Boolean),
          ...(existingOma || []).map((r) => r.operator_id).filter(Boolean),
        ]);
        const freeOps = (opRows || []).filter((u) => !seededBusyIds.has(u.id));
        const opPool = freeOps.length >= 3 ? freeOps : opRows || [];
        expect(opPool.length).toBeGreaterThanOrEqual(3);
        const op1 = opPool[0];
        const op2 = opPool[1];
        const op3 = opPool[2];

        const { data: admUser } = await adminClient
          .from("users")
          .select("id")
          .eq("role", "admin")
          .eq("status", "active")
          .limit(1)
          .single();

        // Provision ephemeral Client + Fixed Shifts (short "Shift A", "Shift B", longer "Extended Night Shift")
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
              name: "Extended Night Shift",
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

        const { data: machine2, error: m2Err } = await adminClient
          .from("machines")
          .insert({
            machine_id: `E2E-MC2-${tag}`,
            machine_name: "HYUNDAI 210 QA",
            model: "210",
            serial_number: `0868-${tag}`,
            status: "rented",
            health_status: "active",
            client_id: client.id,
            hour_meter: 4100,
          })
          .select("*")
          .single();
        expect(m2Err).toBeNull();
        cleanupMachines.push(machine2.id);

        // Assign op1 directly to client (COA) and op2 to machine2 (client's other rented machine!)
        // Leave op3 completely unassigned to this client.
        const { error: coaErr } = await adminClient
          .from("client_operator_assignments")
          .insert({
            client_id: client.id,
            operator_id: op1.id,
            shift_code: "A",
            shift_start_time: "06:00:00",
            shift_end_time: "14:00:00",
            valid_from: d1,
            is_active: true,
            assigned_by: admUser?.id,
          });
        expect(coaErr).toBeNull();

        const { error: omaErr } = await adminClient
          .from("operator_machine_assignments")
          .insert({
            machine_id: machine2.id,
            operator_id: op2.id,
            shift_code: "B",
            shift_start_time: "14:00:00",
            shift_end_time: "22:00:00",
            valid_from: d1,
            valid_to: null,
            is_active: true,
            assigned_by: admUser?.id,
          });
        expect(omaErr).toBeNull();

        // Shift A entered log with inflated meter 13210 (to test correction down to 13205.5)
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
          viewport: { width: 1536, height: 735 },
          theme,
        });
        await preAcceptCookies(context);
        const page = await context.newPage();
        const monitor = attachErrorMonitors(page);

        try {
          await page.goto("/operations", { waitUntil: "domcontentloaded" });
          await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
          if (!new URL(page.url()).pathname.startsWith("/operations")) {
            await page.goto("/operations", { waitUntil: "domcontentloaded" });
            await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
          }
          await dismissCookieBannerIfPresent(page);
          await assertThemeApplied(page, theme, `operations-landing-${theme}`);

          const logsheetBtn = page.getByTestId("operations-btn-logsheeteditor");
          await expect(logsheetBtn).toBeVisible({ timeout: 15_000 });
          await logsheetBtn.click();
          await page.waitForURL((u) => u.pathname === "/operations/logsheeteditor", {
            timeout: 15_000,
          });

          // Top visible Breadcrumb/Title/SegmentedToggle header removed (#1); Month/Cycle/Custom moved inside Step 3 (#2)
          await expect(page.getByRole("navigation", { name: /breadcrumb/i })).toHaveCount(0);
          await expect(page.getByRole("heading", { name: "Select Client & Machine" })).toBeVisible({
            timeout: 15_000,
          });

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

          // Verify consistent dropdown heights & padding across 1. Client, 2. Machine, and 3. Period
          const selectorMetrics = await page
            .getByTestId("logsheet-selector-bar")
            .locator("button[aria-haspopup='listbox'], button[aria-haspopup='dialog']")
            .evaluateAll((els) =>
              els.map((el) => {
                const rect = el.getBoundingClientRect();
                const cs = getComputedStyle(el);
                return {
                  height: Math.round(rect.height),
                  paddingLeft: cs.paddingLeft,
                  paddingRight: cs.paddingRight,
                };
              })
            );
          expect(selectorMetrics.length).toBe(3);
          for (const m of selectorMetrics) {
            expect(m.height).toBe(52);
            expect(m.paddingLeft).toBe("14px");
            expect(m.paddingRight).toBe("14px");
          }

          // Ensure d1 is inside loaded range even on days 1-3 of a calendar month
          if (d1.slice(0, 7) !== toIstDate(0).slice(0, 7)) {
            const monthYm = d1.slice(0, 7);
            const [yy, mm] = monthYm.split("-").map(Number);
            const monthName = new Intl.DateTimeFormat("en-US", {
              month: "long",
              year: "numeric",
              timeZone: "UTC",
            }).format(new Date(Date.UTC(yy, mm - 1, 1)));
            await page
              .getByTestId("logsheet-selector-bar")
              .getByRole("button", { name: /3\.\s*Period/i })
              .click();
            const periodDialogFixed = page.getByRole("dialog", { name: /3\.\s*Period/i });
            await periodDialogFixed.getByRole("tab", { name: "Month" }).click();
            if (yy < Number(toIstDate(0).slice(0, 4))) {
              await periodDialogFixed.getByRole("button", { name: "Previous year" }).click();
            }
            await periodDialogFixed
              .getByRole("button", { name: new RegExp(monthName, "i") })
              .first()
              .click();
          }

          const shiftARow = page.locator(`tr[data-row-key="log:${seededLog!.id}"]`);
          await expect(shiftARow).toBeVisible({ timeout: 15_000 });
          const shiftCRow = page.locator(`tr[data-row-key="slot:${d1}:C"]`);
          await expect(shiftCRow).toBeVisible();

          // #6: Fixed shift hides BOTH "In Time – Out Time" AND "OT" columns & summary OT
          await expect(page.getByRole("columnheader", { name: /In Time – Out Time/i })).toHaveCount(0);
          await expect(page.getByRole("columnheader", { name: /^OT$/i })).toHaveCount(0);
          await expect(page.getByLabel(`OT hours for ${d1} A`)).toHaveCount(0);
          await expect(
            page.getByTestId("logsheet-summary-strip").getByText(/^OT$/)
          ).toHaveCount(0);

          // DB Meter removed from summary header; bottom meter strip removed
          await expect(page.getByTestId("logsheet-bottom-meter-strip")).toHaveCount(0);
          await expect(page.getByTestId("logsheet-header-db-meter")).toHaveCount(0);

          // #4 & #7: Custom Shift Dropdown (no native <select>) with dynamic width depending on shift name
          await expect(page.locator("table select")).toHaveCount(0);
          const shiftABtn = shiftARow.locator('button[data-field="shift-trigger"]');
          const shiftCBtn = shiftCRow.locator('button[data-field="shift-trigger"]');
          await expect(shiftABtn).toContainText("Shift A");
          await expect(shiftCBtn).toContainText("Extended Night Shift");
          const shiftABox = await shiftABtn.boundingBox();
          const shiftCBox = await shiftCBtn.boundingBox();
          expect(shiftABox).not.toBeNull();
          expect(shiftCBox).not.toBeNull();
          expect(shiftCBox!.width).toBeGreaterThan(shiftABox!.width + 20);

          // Open custom shift dropdown on Shift B -> pick Shift B back cleanly
          const shiftBRow = page.locator(`tr[data-row-key="slot:${d1}:B"]`);
          const shiftBBtn = shiftBRow.locator('button[data-field="shift-trigger"]');
          await shiftBBtn.click();
          const shiftListbox = page.getByRole("listbox", { name: "Select Shift" });
          await expect(shiftListbox).toBeVisible({ timeout: 5_000 });
          await shiftListbox.getByRole("option", { name: /Shift B/i }).click();
          await expect(shiftListbox).toHaveCount(0);

          // #8 & #9: Input box values must be centered (text-align: center)
          const startAlign = await shiftCRow
            .getByLabel(`Start HMR for ${d1} C`)
            .evaluate((el) => getComputedStyle(el).textAlign);
          const closedAlign = await shiftARow
            .getByLabel(`Closed HMR for ${d1} A`)
            .evaluate((el) => getComputedStyle(el).textAlign);
          expect(startAlign).toBe("center");
          expect(closedAlign).toBe("center");

          // #10: Concise footer idle status
          await expect(page.getByText("No unsaved changes")).toBeVisible();

          // Edit 1 (Existing Shift A): adjust Closed HMR 13210 -> 13205.5, change operator to op2 (assigned to machine2!),
          // and enable Breakdown toggle with Start & End times!
          await shiftARow.getByLabel(`Closed HMR for ${d1} A`).fill("13205.5");
          await shiftARow.locator('button[data-field="operator-trigger"]').click();
          const opListbox = page.getByRole("listbox", { name: "Select Operator" });
          await expect(opListbox).toBeVisible({ timeout: 8_000 });

          // #3: Verify op1 & op2 appear, while unrelated op3 is EXCLUDED!
          await expect(
            opListbox.getByRole("option", {
              name: new RegExp(op1.full_name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"),
            })
          ).toHaveCount(1);
          await expect(
            opListbox.getByRole("option", {
              name: new RegExp(op2.full_name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"),
            })
          ).toHaveCount(1);
          await expect(
            opListbox.getByRole("option", {
              name: new RegExp(op3.full_name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"),
            })
          ).toHaveCount(0);

          await opListbox
            .getByRole("option", {
              name: new RegExp(op2.full_name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"),
            })
            .first()
            .click();

          await shiftARow.getByLabel(`Breakdown toggle for ${d1} A`).click({ force: true });
          const bkdErr = shiftARow.getByText("Enter breakdown times");
          await expect(bkdErr).toBeVisible({ timeout: 5_000 });

          // Concise error message in footer (#10)
          await expect(page.getByText(/1 unsaved · 1 error/i)).toBeVisible();

          await shiftARow.getByLabel(`Breakdown start hour for ${d1} A`).fill("09");
          await shiftARow.getByLabel(`Breakdown start minute for ${d1} A`).fill("00");
          await shiftARow.getByLabel(`Breakdown end hour for ${d1} A`).fill("10");
          await shiftARow.getByLabel(`Breakdown end minute for ${d1} A`).fill("30");
          await expect(bkdErr).toHaveCount(0);

          // Edit 2 (Unassigned Shift C): pick client-assigned operator op1 and enter 13205.5 -> 13209.0
          await shiftCRow.locator('button[data-field="operator-trigger"]').click();
          await expect(opListbox).toBeVisible({ timeout: 8_000 });
          await opListbox
            .getByRole("option", {
              name: new RegExp(op1.full_name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"),
            })
            .first()
            .click();
          await shiftCRow.getByLabel(`Start HMR for ${d1} C`).fill("13205.5");
          await shiftCRow.getByLabel(`Closed HMR for ${d1} C`).fill("13209");

          // #10: Concise footer dirty copy
          await expect(page.getByText("2 rows unsaved")).toBeVisible();

          // Assert zero horizontal table scrolling/clipping at 1536x735 desktop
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

          await assertVisualIntegrity(page, `logsheet-editor-staged-${theme}`);
          await runAxeAudit(page, `logsheet-editor-staged-${theme}`);

          if (CAPTURE_SCREENSHOTS) {
            await page.screenshot({
              path: path.join(SCREENSHOT_DIR, `logsheet-editor-${theme}-1536x735.png`),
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
          await expect(page.getByText("No unsaved changes")).toBeVisible({
            timeout: 15_000,
          });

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
          expect(Number(savedA.breakdown_hours)).toBe(1.5);
          expect(Number(savedC.start_meter)).toBe(13205.5);
          expect(Number(savedC.end_meter)).toBe(13209);
          expect(savedC.operator_id).toBe(op1.id);

          const { data: postMachine } = await adminClient
            .from("machines")
            .select("hour_meter")
            .eq("id", machine.id)
            .single();
          expect(Number(postMachine!.hour_meter)).toBe(13209);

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

  test("variable shift client: shows In/Out Time & OT, Month+Custom Range switch in Step 3, and saves cleanly", async ({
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
      const { data: activeCoa } = await adminClient
        .from("client_operator_assignments")
        .select("operator_id")
        .eq("is_active", true);
      const { data: activeOma } = await adminClient
        .from("operator_machine_assignments")
        .select("operator_id")
        .eq("is_active", true);
      const busyOpIds = new Set([
        ...(dayBusyLogs || []).map((r) => r.operator_id).filter(Boolean),
        ...(activeCoa || []).map((r) => r.operator_id).filter(Boolean),
        ...(activeOma || []).map((r) => r.operator_id).filter(Boolean),
      ]);
      const opRow = (opRows || []).find((u) => !busyOpIds.has(u.id)) ?? opRows?.[0];
      expect(opRow).toBeTruthy();

      const { data: admUser } = await adminClient
        .from("users")
        .select("id")
        .eq("role", "admin")
        .eq("status", "active")
        .limit(1)
        .single();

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

      // Assign opRow to this client's rented machine so it appears in scoped dropdown
      const { error: varOmaErr } = await adminClient
        .from("operator_machine_assignments")
        .insert({
          machine_id: machine.id,
          operator_id: opRow!.id,
          shift_start_time: "09:00:00",
          shift_end_time: "17:00:00",
          valid_from: d1,
          valid_to: null,
          is_active: true,
          assigned_by: admUser?.id,
        });
      expect(varOmaErr).toBeNull();

      const context = await createAuthenticatedContext(browser, "admin", {
        viewport: { width: 1536, height: 735 },
        theme: "light",
      });
      await preAcceptCookies(context);
      const page = await context.newPage();
      const monitor = attachErrorMonitors(page);

      try {
        const targetYm = d1.slice(0, 7);
        const [d1Y, d1M] = targetYm.split("-").map(Number);
        const targetMonthLabel = new Intl.DateTimeFormat("en-US", {
          month: "long",
          year: "numeric",
          timeZone: "UTC",
        }).format(new Date(Date.UTC(d1Y, d1M - 1, 1)));
        await page.goto(
          `/operations/logsheeteditor?lsclient=${client.id}&lsmachine=${machine.id}&lsmode=month&lsfrom=${targetYm}-01&lsto=${d1}`,
          { waitUntil: "domcontentloaded" }
        );
        await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
        await dismissCookieBannerIfPresent(page);

        await expect(page.getByTestId("logsheet-client-shift-chip")).toHaveText("Variable Shift");
        // #6: Variable shift renders BOTH "In Time – Out Time" AND "OT"
        await expect(
          page.getByRole("columnheader", { name: /In Time – Out Time/i })
        ).toBeVisible({ timeout: 15_000 });
        await expect(
          page.getByRole("columnheader", { name: /^OT$/i })
        ).toBeVisible();
        await expect(
          page.getByTestId("logsheet-summary-strip").getByText(/^OT$/)
        ).toBeVisible();

        const row = page.locator(`tr[data-row-key="slot:${d1}:var:0"]`);
        await expect(row).toBeVisible({ timeout: 15_000 });

        // Switch between Month and Custom Range inside the unified CustomDatePicker ("3. Period")
        const selectorBar = page.getByTestId("logsheet-selector-bar");
        await expect(page.getByRole("tablist", { name: /Period mode/i })).toHaveCount(0);
        const periodTrigger = selectorBar.getByRole("button", { name: /3\.\s*Period/i });
        await expect(periodTrigger).toBeVisible({ timeout: 5_000 });

        // Verify all 3 controls (Client, Machine, Period) have exact 52px height & 14px padding
        const customSelectorMetrics = await selectorBar
          .locator("button[aria-haspopup='listbox'], button[aria-haspopup='dialog']")
          .evaluateAll((els) =>
            els.map((el) => {
              const rect = el.getBoundingClientRect();
              const cs = getComputedStyle(el);
              return {
                height: Math.round(rect.height),
                paddingLeft: cs.paddingLeft,
                paddingRight: cs.paddingRight,
              };
            })
          );
        expect(customSelectorMetrics.length).toBe(3);
        for (const m of customSelectorMetrics) {
          expect(m.height).toBe(52);
          expect(m.paddingLeft).toBe("14px");
          expect(m.paddingRight).toBe("14px");
        }

        // Open unified calendar popover -> switch to Custom Range tab -> switch back to Month tab
        await periodTrigger.click();
        const periodDialog = page.getByRole("dialog", { name: /3\.\s*Period/i });
        await expect(periodDialog).toBeVisible({ timeout: 5_000 });
        await periodDialog.getByRole("tab", { name: "Custom Range" }).click();
        await expect(periodDialog.getByRole("button", { name: /Apply Range/i })).toBeVisible({
          timeout: 5_000,
        });
        await periodDialog.getByRole("tab", { name: "Month" }).click();
        await expect(periodDialog.getByRole("grid", { name: /Select month/i })).toBeVisible({
          timeout: 5_000,
        });
        await page.keyboard.press("Escape");
        await expect(row).toBeVisible({ timeout: 15_000 });

        // Verify scoped operator dropdown includes assigned operator
        await row.locator('button[data-field="operator-trigger"]').click();
        const varOpListbox = page.getByRole("listbox", { name: "Select Operator" });
        await expect(varOpListbox).toBeVisible({ timeout: 8_000 });
        await varOpListbox
          .getByRole("option", {
            name: new RegExp(
              opRow!.full_name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
              "i"
            ),
          })
          .first()
          .click();

        // #8 & #9: Variable OT input is centered
        const otAlign = await row
          .getByLabel(`OT hours for ${d1}`)
          .evaluate((el) => getComputedStyle(el).textAlign);
        expect(otAlign).toBe("center");

        // Variable Shift uses CustomTimePicker: set In 09:00 AM -> Out 07:30 PM (19:30, 10.5h -> OT 2.5)
        await expect(row.getByLabel(`Pick In Time for ${d1}`)).toBeVisible();
        await row.getByLabel(`In Time hour for ${d1}`).fill("09");
        await row.getByLabel(`In Time minute for ${d1}`).fill("00");
        await row.getByLabel(`Out Time hour for ${d1}`).fill("07");
        await row.getByLabel(`Out Time minute for ${d1}`).fill("30");
        await expect(row.getByLabel(`OT hours for ${d1}`)).toHaveValue("2.5");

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
            path: path.join(SCREENSHOT_DIR, "logsheet-editor-variable-top-1536x735.png"),
            fullPage: false,
          });
          await row.scrollIntoViewIfNeeded();
          await page.screenshot({
            path: path.join(SCREENSHOT_DIR, "logsheet-editor-variable-light-1536x735.png"),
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
