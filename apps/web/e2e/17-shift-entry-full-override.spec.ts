import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { createClient } from "@supabase/supabase-js";
import { createAuthenticatedContext, hasDevAdminCredentials } from "./helpers/auth";
import { getDevSupabaseConfig } from "./helpers/env";
import {
  attachErrorMonitors,
  assertThemeApplied,
  assertVisualIntegrity,
} from "./helpers/viewports";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const CAPTURE_SCREENSHOTS = process.env.QA_CAPTURE_SCREENSHOTS === "1";
const SCREENSHOT_DIR = path.resolve(
  process.env.QA_SCREENSHOT_DIR || path.join(__dirname, "../../../reports/ui-qa-screenshots")
);

async function dismissCookieBannerIfPresent(page: Page) {
  const rejectCookies = page.getByRole("button", { name: /reject all/i });
  if (await rejectCookies.isVisible({ timeout: 1200 }).catch(() => false)) {
    await rejectCookies.click();
  }
}

async function runAxeAudit(page: Page, label: string, scopeSelector?: string) {
  let builder = new AxeBuilder({ page }).withTags(WCAG_TAGS);
  if (scopeSelector) builder = builder.include(scopeSelector);
  const results = await builder.analyze();
  const severe = results.violations.filter(
    (v) => v.impact === "critical" || v.impact === "serious"
  );
  if (severe.length > 0) {
    const summary = severe
      .map(
        (v) =>
          `[${v.impact}] ${v.id}: ${v.help} (${v.nodes.length} node(s))`
      )
      .join("\n");
    expect(severe, `WCAG critical/serious violations on ${label}:\n${summary}`).toEqual([]);
  }
}

async function assertSingleRowShiftBadgeAndTime(dialog: ReturnType<Page["getByRole"]>, label: string) {
  const shiftBadge = dialog.locator(".badge-base").filter({ hasText: /shift|variable|standby/i }).first();
  const shiftTime = dialog.locator("span.font-mono, div.font-mono").filter({ hasText: /\d{1,2}:\d{2}\s*[AP]M\s*[–-]\s*\d{1,2}:\d{2}\s*[AP]M|0h Idle Standby/i }).first();

  await expect(shiftBadge, `${label}: shift badge visible`).toBeVisible();
  await expect(shiftTime, `${label}: shift time visible`).toBeVisible();

  await expect.poll(async () => {
    const badgeBox = await shiftBadge.boundingBox();
    const timeBox = await shiftTime.boundingBox();
    if (!badgeBox || !timeBox) return false;
    return (
      Math.abs(badgeBox.y + badgeBox.height / 2 - (timeBox.y + timeBox.height / 2)) <= 8 &&
      badgeBox.x + badgeBox.width <= timeBox.x + 2
    );
  }, {
    message: `${label}: shift badge and shift time must align on one single row without overlap`,
    timeout: 4_000,
  }).toBe(true);
}

test.describe("/operations SuperAdmin / Admin / Manager Full Shift Entry & Edit Override", () => {
  for (const theme of ["light", "dark"] as const) {
    test(`manager role sees full override Edit Shift Entry @ 440x956, 320x568, 768x1024 (${theme})`, async ({
      browser,
    }) => {
      test.skip(!hasDevAdminCredentials(), "Dev Supabase credentials missing");

      const context = await createAuthenticatedContext(browser, "manager", {
        viewport: { width: 440, height: 956 },
        theme,
      });
      const page = await context.newPage();
      const monitor = attachErrorMonitors(page);

      try {
        await page.goto("/operations?date=2026-11-30", { waitUntil: "domcontentloaded" });
        await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
        await dismissCookieBannerIfPresent(page);
        await assertThemeApplied(page, theme, `/operations?date=2026-11-30 (${theme})`);

        // Filter to Entered shifts cleanly and target Rohit Singh's Shift C entry on NCC Limited
        const enteredFilterBtn = page.getByRole("button", { name: /^entered\s+\d+/i }).first();
        await expect(enteredFilterBtn).toBeVisible({ timeout: 15_000 });
        await enteredFilterBtn.click();
        await expect(enteredFilterBtn).toHaveAttribute("aria-pressed", "true", { timeout: 10_000 });
        await expect(page.getByText(/showing \d+ of \d+ shifts/i)).toBeVisible({ timeout: 10_000 });

        // Open 3-dot drawer on Rohit Singh's entered card
        const moreBtn = page
          .locator('.block.lg\\:hidden button[aria-label="More actions for Rohit Singh"]')
          .first();
        await expect(moreBtn).toBeVisible({ timeout: 10_000 });
        await moreBtn.click();

        const actionDialog = page.getByRole("dialog", { name: /actions for/i });
        await expect(actionDialog).toBeVisible({ timeout: 5_000 });
        const editBtn = actionDialog.getByRole("button", { name: /edit entry/i });
        await expect(editBtn, "Manager must see Edit Entry on entered shift").toBeVisible({ timeout: 5_000 });
        await editBtn.click();

        const modal = page.getByRole("dialog", { name: /edit shift entry/i });
        await expect(modal).toBeVisible({ timeout: 8_000 });
        // Wait for async client shift codes & fleet machines to finish loading
        await expect(modal.locator(".badge-base").filter({ hasText: /^shift c$/i }).first()).toBeVisible({ timeout: 10_000 });

        // 1. Removed DialogDescription ("Editing shift entry for ...")
        await expect(modal).not.toContainText(/editing shift entry for/i);
        await expect(modal).not.toContainText(/recording shift entry for/i);

        // 2. Operator name is static (NO Operator dropdown when operator is assigned) + single-row Shift Badge + Shift Time
        const staticOpRow = modal.getByTestId("static-operator-row");
        await expect(staticOpRow).toBeVisible();
        await expect(staticOpRow).toContainText(/rohit singh/i);
        await expect(staticOpRow).toContainText(/EMP-0338/i);
        await expect(modal.locator('button[aria-haspopup="listbox"]')).toHaveCount(1);
        await assertSingleRowShiftBadgeAndTime(modal, `440x956 ${theme}`);

        // 3. Rented Client pill sits strictly above the Machine dropdown
        const clientBadge = modal.getByTestId("machine-rented-client-badge");
        await expect(clientBadge).toBeVisible();
        await expect(clientBadge).toContainText(/rented:\s*ncc limited/i);

        // 4. Clean shift names (no Morning/Evening/Night), time ONLY on selected shift, smooth expand/shrink, no manual timings/OT on fixed client
        await expect(modal.getByText(/select shift slot/i)).toBeVisible();
        const radioA = modal.getByRole("radio", { name: /^✓?\s*shift a\b/i });
        const radioB = modal.getByRole("radio", { name: /^✓?\s*shift b\b/i });
        const radioC = modal.getByRole("radio", { name: /^✓?\s*shift c\b/i });
        await expect(radioA).toBeVisible();
        await expect(radioB).toBeVisible();
        await expect(radioC).toBeVisible();
        await expect(modal).not.toContainText(/\(morning\)|\(evening\)|\(night\)/i);
        // Selected Shift C shows 10:00PM-6:00AM; unselected Shift A & B hide times
        await expect(modal.getByTestId("selected-shift-time")).toHaveCount(1);
        await expect(radioC).toContainText(/10:00PM-6:00AM/i);
        await expect(radioA).not.toContainText(/6:00AM-2:00PM/i);
        await expect(radioB).not.toContainText(/2:00PM-10:00PM/i);

        // Selected Shift C card must be expanded wider than unselected Shift A & B
        await expect.poll(async () => {
          const boxA = await radioA.boundingBox();
          const boxB = await radioB.boundingBox();
          const boxC = await radioC.boundingBox();
          return Boolean(boxA && boxB && boxC && boxC.width > boxA.width + 15 && boxC.width > boxB.width + 15);
        }, { message: "Selected Shift C must expand wider than unselected Shift A and B", timeout: 4_000 }).toBe(true);

        // Selecting unassigned Shift A switches expanded width & selected-time ONLY to Shift A and shows concise Shift Override warning!
        await radioA.click();
        await expect(radioA).toHaveAttribute("aria-checked", "true");
        await expect(radioA).toContainText(/6:00AM-2:00PM/i);
        await expect(radioC).not.toContainText(/10:00PM-6:00AM/i);
        await expect(modal.getByTestId("selected-shift-time")).toHaveCount(1);
        await expect.poll(async () => {
          const boxA = await radioA.boundingBox();
          const boxC = await radioC.boundingBox();
          return Boolean(boxA && boxC && boxA.width > boxC.width + 15);
        }, { message: "Newly selected Shift A must smoothly expand wider than Shift C", timeout: 4_000 }).toBe(true);
        await expect(modal.getByText(/shift override:/i)).toBeVisible({ timeout: 3_000 });
        await radioC.click();
        await expect(radioC).toHaveAttribute("aria-checked", "true");

        // Full-width responsive HMR error/warning checks below BOTH Start & End HMR inputs
        const startHmr = modal.locator("#start_meter_hmr");
        const endHmr = modal.locator("#end_meter_hmr");
        const origEndVal = await endHmr.inputValue();
        const startNum = parseFloat(await startHmr.inputValue()) || 0;
        await endHmr.fill(String(startNum + 26));
        const hmr24Alert = modal.getByRole("alert").filter({ hasText: /running hours cannot exceed 24h\./i }).first();
        await expect(hmr24Alert).toBeVisible();
        await expect.poll(async () => {
          const sBox = await startHmr.boundingBox();
          const eBox = await endHmr.boundingBox();
          const aBox = await hmr24Alert.boundingBox();
          if (!sBox || !eBox || !aBox) return false;
          const fullRowW = eBox.x + eBox.width - sBox.x;
          return aBox.y >= eBox.y + eBox.height - 2 && aBox.width >= fullRowW * 0.85;
        }, { message: "HMR >24h alert must span full Start+End width cleanly below both inputs", timeout: 3_000 }).toBe(true);
        await endHmr.fill(origEndVal);

        await expect(modal.locator("#shift-overtime-hours-input")).toHaveCount(0);
        await expect(modal.getByText("Shift Start Time")).toHaveCount(0);
        await expect(modal.getByText("Shift End Time")).toHaveCount(0);

        // 5. Verify responsive & accessibility across 440x956, 320x568, 768x1024
        await assertVisualIntegrity(page, `/operations Edit Shift Entry @ 440x956 (${theme})`);
        await runAxeAudit(page, `Edit Shift Entry 440x956 (${theme})`, '[role="dialog"]');
        if (CAPTURE_SCREENSHOTS) {
          fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
          await page.screenshot({
            path: path.join(SCREENSHOT_DIR, `shift-edit-modal--440x956--${theme}.png`),
            fullPage: false,
            animations: "disabled",
          });
        }

        // Test 320x568 tiny mobile viewport — single-row Shift+Time & zero overflow
        await page.setViewportSize({ width: 320, height: 568 });
        await page.waitForTimeout(200);
        await assertSingleRowShiftBadgeAndTime(modal, `320x568 ${theme}`);
        await assertVisualIntegrity(page, `/operations Edit Shift Entry @ 320x568 (${theme})`);
        if (CAPTURE_SCREENSHOTS && theme === "light") {
          await page.screenshot({
            path: path.join(SCREENSHOT_DIR, `shift-edit-modal--320x568--${theme}.png`),
            fullPage: false,
            animations: "disabled",
          });
        }

        // Test 768x1024 tablet viewport (close & reopen from tablet card menu if responsive hook remounted on tier switch)
        await page.keyboard.press("Escape").catch(() => {});
        await page.setViewportSize({ width: 768, height: 1024 });
        await page.waitForTimeout(250);
        const tabletMoreBtn = page
          .locator('.block.lg\\:hidden button[aria-label="More actions for Rohit Singh"]')
          .first();
        await expect(tabletMoreBtn).toBeVisible({ timeout: 5_000 });
        await tabletMoreBtn.click();
        const tabletActionDialog = page.getByRole("dialog", { name: /actions for/i });
        await expect(tabletActionDialog).toBeVisible({ timeout: 5_000 });
        await tabletActionDialog.getByRole("button", { name: /edit entry/i }).click();
        const tabletModal = page.getByRole("dialog", { name: /edit shift entry/i });
        await expect(tabletModal).toBeVisible({ timeout: 8_000 });
        await expect(tabletModal.locator(".badge-base").filter({ hasText: /^shift c$/i }).first()).toBeVisible({ timeout: 10_000 });
        await assertSingleRowShiftBadgeAndTime(tabletModal, `768x1024 ${theme}`);
        await assertVisualIntegrity(page, `/operations Edit Shift Entry @ 768x1024 (${theme})`);
        if (CAPTURE_SCREENSHOTS && theme === "light") {
          await page.screenshot({
            path: path.join(SCREENSHOT_DIR, "shift-edit-modal--768x1024--light.png"),
            fullPage: false,
            animations: "disabled",
          });
        }

        // Dynamic client badge + shift selector update when switching Machine on tablet modal
        const machineTrigger = tabletModal.locator('button[aria-haspopup="listbox"]').first();
        await expect(machineTrigger).toBeVisible();
        await machineTrigger.click();
        const ltOpt = page.locator("div.fixed button").filter({ hasText: /larsen & toubro|tata projects|reliance infrastructure|afcons infrastructure/i }).first();
        if (await ltOpt.isVisible({ timeout: 3_000 }).catch(() => false)) {
          await ltOpt.click();
          await expect(tabletModal.getByTestId("machine-rented-client-badge")).toContainText(/rented:/i, { timeout: 5_000 });
          await expect(tabletModal.locator("#shift-overtime-hours-input")).toHaveCount(0);
          await expect(tabletModal.getByText("Shift Start Time")).toHaveCount(0);
          await expect(tabletModal.getByText("Shift End Time")).toHaveCount(0);
        }

        await tabletModal.getByRole("button", { name: /^cancel$/i }).click();
        await expect(tabletModal).not.toBeVisible({ timeout: 3_000 });
        monitor.assertClean(`manager-shift-edit-modal-${theme}`);
      } finally {
        await context.close();
      }
    });
  }

  test("desktop 1440x900 super_admin Edit & Enter Shift full override parity", async ({
    browser,
  }) => {
    test.skip(!hasDevAdminCredentials(), "Dev Supabase credentials missing");

    const saCtx = await createAuthenticatedContext(browser, "super_admin", {
      viewport: { width: 1440, height: 900 },
      theme: "light",
    });
    const saPage = await saCtx.newPage();
    const saMon = attachErrorMonitors(saPage);
    try {
      await saPage.goto("/operations?date=2026-11-30", { waitUntil: "domcontentloaded" });
      await saPage.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
      await dismissCookieBannerIfPresent(saPage);

      const rohitRow = saPage
        .locator("table tbody tr", { hasText: /Rohit Singh/i })
        .filter({ has: saPage.getByRole("button", { name: /^edit shift$/i }) })
        .first();
      const editShiftBtn = rohitRow.getByRole("button", { name: /^edit shift$/i }).first();
      await expect(editShiftBtn).toBeVisible({ timeout: 20_000 });
      await editShiftBtn.click();

      const modal = saPage.getByRole("dialog", { name: /edit shift entry/i });
      await expect(modal).toBeVisible({ timeout: 8_000 });
      await expect(modal.locator(".badge-base").filter({ hasText: /^shift c$/i }).first()).toBeVisible({ timeout: 10_000 });
      await expect(modal).not.toContainText(/editing shift entry for/i);
      await expect(modal.getByTestId("static-operator-row")).toBeVisible();
      await expect(modal.locator('button[aria-haspopup="listbox"]')).toHaveCount(1);
      await expect(modal.locator("#shift-overtime-hours-input")).toHaveCount(0);
      await expect(modal.getByText("Shift Start Time")).toHaveCount(0);
      await expect(modal.getByText("Shift End Time")).toHaveCount(0);
      await expect(modal.getByRole("radio", { name: /^✓?\s*shift c\b/i })).toContainText(/10:00PM-6:00AM/i);
      await expect(modal.getByTestId("selected-shift-time")).toHaveCount(1);
      await assertSingleRowShiftBadgeAndTime(modal, "1440x900 super_admin");
      await expect(modal.getByTestId("machine-rented-client-badge")).toBeVisible();
      await assertVisualIntegrity(saPage, "/operations Edit Shift Entry @ 1440x900 (light)");
      if (CAPTURE_SCREENSHOTS) {
        fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
        await saPage.screenshot({
          path: path.join(SCREENSHOT_DIR, "shift-edit-modal--1440x900--light.png"),
          fullPage: false,
          animations: "disabled",
        });
      }
      await modal.getByRole("button", { name: /^cancel$/i }).click();
      await expect(modal).not.toBeVisible({ timeout: 5_000 });

      // Also verify Enter Shift full override on Pending fixed-client shift (Afcons Infrastructure) for super_admin
      const afconsEnterRow = saPage.locator("table tbody tr", { hasText: /Afcons Infrastructure/i }).first();
      const enterShiftBtn = afconsEnterRow.getByRole("button", { name: /^enter shift$/i }).first();
      await expect(enterShiftBtn).toBeVisible({ timeout: 5_000 });
      await enterShiftBtn.click();
      const enterModal = saPage.getByRole("dialog", { name: /assisted shift entry/i });
      await expect(enterModal).toBeVisible({ timeout: 8_000 });
      await expect(enterModal).not.toContainText(/recording shift entry for/i);
      await expect(enterModal.getByTestId("static-operator-row")).toBeVisible();
      await expect(enterModal.locator('button[aria-haspopup="listbox"]')).toHaveCount(1);
      await expect(enterModal.getByTestId("machine-rented-client-badge")).toBeVisible({ timeout: 5_000 });
      await expect(enterModal.getByText(/select shift slot/i)).toBeVisible({ timeout: 8_000 });
      await expect(enterModal.locator("#shift-overtime-hours-input")).toHaveCount(0);
      await expect(enterModal.getByText("Shift Start Time")).toHaveCount(0);
      await expect(enterModal.getByText("Shift End Time")).toHaveCount(0);
      await assertSingleRowShiftBadgeAndTime(enterModal, "1440x900 super_admin enter shift");
      await enterModal.getByRole("button", { name: /^cancel$/i }).click();
      await expect(enterModal).not.toBeVisible({ timeout: 5_000 });

      saMon.assertClean("super-admin-desktop-shift-edit");
    } finally {
      await saPage.close().catch(() => {});
      await saCtx.close().catch(() => {});
    }
  });

  test("supervisor remains scoped to Add Shift without full-override Edit Entry controls", async ({
    browser,
  }) => {
    test.skip(!hasDevAdminCredentials(), "Dev Supabase credentials missing");

    const supCtx = await createAuthenticatedContext(browser, "supervisor", {
      viewport: { width: 440, height: 956 },
      theme: "light",
    });
    const supPage = await supCtx.newPage();
    const supMon = attachErrorMonitors(supPage);
    try {
      await supPage.goto("/operations?date=2026-11-30", { waitUntil: "domcontentloaded" });
      await supPage.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
      await dismissCookieBannerIfPresent(supPage);

      const moreBtn = supPage
        .locator('.block.lg\\:hidden button[aria-label^="More actions for "]')
        .first();
      if (await moreBtn.isVisible({ timeout: 12_000 }).catch(() => false)) {
        await moreBtn.click();
        const dialog = supPage.getByRole("dialog", { name: /actions for/i });
        await expect(dialog).toBeVisible({ timeout: 5_000 });
        await expect(dialog.getByRole("button", { name: /edit entry/i })).toHaveCount(0);
        const addOrEnter = dialog.getByRole("button", { name: /add shift|enter shift/i }).first();
        if (await addOrEnter.isVisible().catch(() => false)) {
          await addOrEnter.click();
          const supModal = supPage.getByRole("dialog", { name: /assisted shift entry/i });
          await expect(supModal).toBeVisible({ timeout: 8_000 });
          await expect(supModal.getByTestId("machine-rented-client-badge")).toHaveCount(0);
          await expect(supModal.locator("#shift-overtime-hours-input")).toHaveCount(0);
          await supModal.getByRole("button", { name: /^cancel$/i }).click();
        }
      }
      supMon.assertClean("supervisor-scoped-operations");
    } finally {
      await supPage.close().catch(() => {});
      await supCtx.close().catch(() => {});
    }
  });

  test("switching Machine to a variable-shift client toggles manual Start/End & Overtime Hours cleanly (440x956)", async ({
    browser,
  }) => {
    test.skip(!hasDevAdminCredentials(), "Dev Supabase credentials missing");
    const { url, secretKey } = getDevSupabaseConfig();
    if (!url || !secretKey || !url.includes("vlmxciuogczumumrwyot")) {
      test.skip(true, "Requires Dev Supabase credentials");
      return;
    }

    const admin = createClient(url, secretKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const suffix = Date.now().toString().slice(-6);
    let tempClientId: string | null = null;
    let tempMachineId: string | null = null;

    const ctx = await createAuthenticatedContext(browser, "super_admin", {
      viewport: { width: 440, height: 956 },
      theme: "dark",
    });
    const page = await ctx.newPage();
    const mon = attachErrorMonitors(page);

    try {
      // Pre-sweep any stale temp variable fixtures
      const { data: staleMachines } = await admin
        .from("machines")
        .select("id")
        .ilike("machine_id", "M/C-VAR-E2E-%");
      for (const sm of staleMachines || []) {
        await admin.from("machines").delete().eq("id", sm.id);
      }
      const { data: staleClients } = await admin
        .from("clients")
        .select("id")
        .ilike("company_name", "__VAR_E2E_CLIENT_%");
      for (const sc of staleClients || []) {
        await admin.from("clients").delete().eq("id", sc.id);
      }

      const { data: cl, error: clErr } = await admin
        .from("clients")
        .insert({
          company_name: `__VAR_E2E_CLIENT_${suffix}`,
          code: `VE2E-${suffix}`,
          contact_person: "Variable QA",
          phone: "+919876543299",
          gstin: "27AAAAA0000A1Z5",
          pan_number: "AAAAA0000A",
          street: "Plot 9",
          city: "Pune",
          district: "Pune",
          state: "Maharashtra",
          status: "active",
          shift_type: "variable",
        })
        .select("id, company_name")
        .single();
      if (clErr || !cl) throw new Error(`Create variable client failed: ${clErr?.message}`);
      tempClientId = cl.id;

      const { data: mch, error: mErr } = await admin
        .from("machines")
        .insert({
          machine_id: `M/C-VAR-E2E-${suffix}`,
          machine_name: "JCB JS205 Variable QA",
          model: "JCB JS205 Variable QA",
          serial_number: `JCB-VAR-${suffix}`,
          status: "rented",
          health_status: "active",
          client_id: cl.id,
        })
        .select("id, machine_id")
        .single();
      if (mErr || !mch) throw new Error(`Create variable machine failed: ${mErr?.message}`);
      tempMachineId = mch.id;

      await page.goto("/operations?date=2026-11-30", { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
      await dismissCookieBannerIfPresent(page);

      const enteredFilterBtn = page.getByRole("button", { name: /^entered\s+\d+/i }).first();
      await expect(enteredFilterBtn).toBeVisible({ timeout: 15_000 });
      await enteredFilterBtn.click();
      await expect(enteredFilterBtn).toHaveAttribute("aria-pressed", "true", { timeout: 10_000 });

      const moreBtn = page
        .locator('.block.lg\\:hidden button[aria-label^="More actions for "]')
        .first();
      await expect(moreBtn).toBeVisible({ timeout: 10_000 });
      await moreBtn.click();

      const actionDialog = page.getByRole("dialog", { name: /actions for/i });
      await actionDialog.getByRole("button", { name: /edit entry/i }).click();

      const modal = page.getByRole("dialog", { name: /edit shift entry/i });
      await expect(modal).toBeVisible({ timeout: 8_000 });
      await expect(modal.getByText(/select shift slot/i)).toBeVisible({ timeout: 10_000 });
      await expect(modal.getByText("Shift Start Time")).toHaveCount(0);
      await expect(modal.locator("#shift-overtime-hours-input")).toHaveCount(0);

      // Switch Machine dropdown to ephemeral variable-shift client machine
      const machineTrigger = modal.locator('button[aria-haspopup="listbox"]').first();
      await machineTrigger.click();
      const varSearch = page.getByPlaceholder(/search machine/i);
      if (await varSearch.isVisible({ timeout: 2_000 }).catch(() => false)) {
        await varSearch.fill(`M/C-VAR-E2E-${suffix}`);
      }
      const varOption = page.locator("div.fixed button").filter({ hasText: new RegExp(`M/C-VAR-E2E-${suffix}`) }).first();
      await expect(varOption).toBeVisible({ timeout: 5_000 });
      await varOption.click();

      // Variable client machine must show Variable Shift badge, Start/End Time, and Overtime Hours, and HIDE Select Shift Slot
      await expect(modal.getByTestId("machine-rented-client-badge")).toContainText(`Rented: __VAR_E2E_CLIENT_${suffix}`, {
        timeout: 5_000,
      });
      await expect(modal.getByText("Select Shift Slot")).toHaveCount(0);
      await expect(modal.getByText("Shift Start Time")).toBeVisible({ timeout: 5_000 });
      await expect(modal.getByText("Shift End Time")).toBeVisible({ timeout: 5_000 });
      await expect(modal.locator("#shift-overtime-hours-input")).toBeVisible({ timeout: 5_000 });
      await expect(modal.getByText(/Optional \(0–16 hrs\)/i)).toBeVisible({ timeout: 3_000 });
      await modal.locator("#shift-overtime-hours-input").fill("2.5");
      await expect(modal.locator("#shift-overtime-hours-input")).toHaveValue("2.5");
      await assertVisualIntegrity(page, "/operations Edit Shift Entry Variable Mode @ 440x956 (dark)");
      if (CAPTURE_SCREENSHOTS) {
        fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
        await page.screenshot({
          path: path.join(SCREENSHOT_DIR, "shift-edit-modal-variable--440x956--dark.png"),
          fullPage: false,
          animations: "disabled",
        });
      }

      await modal.getByRole("button", { name: /^cancel$/i }).click();
      await expect(modal).not.toBeVisible({ timeout: 5_000 });

      // Also verify Enter Shift flow @ 440x956 (Pending filter -> 3-dot Action Dialog -> Variable Client card & Enter Shift)
      const pendingFilterBtn = page.getByRole("button", { name: /^pending\s+\d+/i }).first();
      if (await pendingFilterBtn.isVisible({ timeout: 5_000 }).catch(() => false)) {
        await pendingFilterBtn.click();
        await expect(pendingFilterBtn).toHaveAttribute("aria-pressed", "true", { timeout: 10_000 });
        const pendingMore = page.locator('.block.lg\\:hidden button[aria-label^="More actions for "]').first();
        if (await pendingMore.isVisible({ timeout: 8_000 }).catch(() => false)) {
          await pendingMore.click();
          const pActionDialog = page.getByRole("dialog", { name: /actions for/i });
          const enterBtn = pActionDialog.getByRole("button", { name: /enter shift/i }).first();
          if (await enterBtn.isVisible({ timeout: 4_000 }).catch(() => false)) {
            await enterBtn.click();
            const enterModal = page.getByRole("dialog", { name: /assisted shift entry/i });
            await expect(enterModal).toBeVisible({ timeout: 8_000 });
            await expect(enterModal.getByTestId("static-operator-row")).toBeVisible();
            await expect(enterModal.getByTestId("static-operator-row")).toContainText(/EMP-/i);
            await expect(enterModal.locator("button[aria-haspopup='listbox']")).toHaveCount(1);
            await expect(enterModal.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 10_000 });
            const hasVarInputs = await enterModal.locator("#shift-overtime-hours-input").isVisible().catch(() => false);
            if (hasVarInputs) {
              await expect(enterModal.getByText("Shift Start Time")).toBeVisible();
              await expect(enterModal.getByText("Shift End Time")).toBeVisible();
              await expect(enterModal.getByText("Select Shift Slot")).toHaveCount(0);
            } else {
              await expect(enterModal.getByText(/select shift slot/i)).toBeVisible({ timeout: 8_000 });
              await expect(enterModal.getByText("Shift Start Time")).toHaveCount(0);
            }
            await assertVisualIntegrity(page, "/operations Enter Shift Entry @ 440x956 (dark)");
            if (CAPTURE_SCREENSHOTS) {
              await page.screenshot({
                path: path.join(SCREENSHOT_DIR, "shift-enter-modal--440x956--dark.png"),
                fullPage: false,
                animations: "disabled",
              });
            }
            await enterModal.getByRole("button", { name: /^cancel$/i }).click();
            await expect(enterModal).not.toBeVisible({ timeout: 5_000 });
          } else {
            await page.keyboard.press("Escape");
          }
        }
      }
      mon.assertClean("variable-shift-client-switch");
    } finally {
      await page.close().catch(() => {});
      await ctx.close().catch(() => {});
      if (tempMachineId) {
        await admin.from("machines").delete().eq("id", tempMachineId);
      }
      if (tempClientId) {
        await admin.from("clients").delete().eq("id", tempClientId);
      }
    }
  });

  for (const theme of ["light", "dark"] as const) {
    test(`desktop 1536x791 /operations?date=2026-11-30 fixed multi-shifts, variable controls, and 0-extra-request switching (${theme})`, async ({
      browser,
    }) => {
      test.skip(!hasDevAdminCredentials(), "Dev Supabase credentials missing");

      const ctx = await createAuthenticatedContext(browser, "admin", {
        viewport: { width: 1536, height: 791 },
        theme,
      });
      const page = await ctx.newPage();
      const monitor = attachErrorMonitors(page);

      const shiftEntryRequests: string[] = [];
      page.on("request", (req) => {
        if (req.url().includes("/api/operations/shift-entry-context")) {
          shiftEntryRequests.push(req.url());
        }
      });

      try {
        // 1. Verify /api/operations/shift-entry-context unauthenticated fails closed (401)
        const anonCtx = await browser.newContext();
        try {
          const unauthRes = await anonCtx.request.get("http://localhost:3000/api/operations/shift-entry-context");
          expect(unauthRes.status()).toBe(401);
        } finally {
          await anonCtx.close();
        }

        await page.goto("/operations?date=2026-11-30", { waitUntil: "domcontentloaded" });
        await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
        await dismissCookieBannerIfPresent(page);
        await assertThemeApplied(page, theme, `/operations?date=2026-11-30 (${theme})`);

        // Open Pending filter cleanly so Afcons (fixed) and Variable Client rows are visible in Desktop table
        const pendingBtn = page.getByRole("button", { name: /^pending\s+\d+/i }).first();
        if (await pendingBtn.isVisible({ timeout: 5_000 }).catch(() => false)) {
          await pendingBtn.click();
          await expect(pendingBtn).toHaveAttribute("aria-pressed", "true", { timeout: 10_000 });
        }

        // Open Enter Shift on Afcons Infrastructure row (M/C-0004)
        const afconsRow = page.locator("table tbody tr", { hasText: "M/C-0004" }).first();
        await expect(afconsRow).toBeVisible({ timeout: 10_000 });
        const afconsEnterBtn = afconsRow.getByRole("button", { name: /enter shift/i }).first();
        await expect(afconsEnterBtn).toBeVisible({ timeout: 5_000 });
        await afconsEnterBtn.click();

        const modal = page.getByRole("dialog", { name: /assisted shift entry/i });
        await expect(modal).toBeVisible({ timeout: 8_000 });

        // Fixed shift client: clean shift names (no Morning/Evening/Night), selected-only time, smooth expand; no Start/End manual time or Overtime box
        await expect(modal.getByText(/select shift slot/i)).toBeVisible({ timeout: 10_000 });
        await expect(modal.getByRole("radio", { name: /^✓?\s*Shift A\b/i })).toBeVisible({ timeout: 5_000 });
        await expect(modal.getByRole("radio", { name: /^✓?\s*Shift B\b/i })).toBeVisible({ timeout: 5_000 });
        await expect(modal.getByRole("radio", { name: /^✓?\s*Shift C\b/i })).toBeVisible({ timeout: 5_000 });
        await expect(modal).not.toContainText(/\(morning\)|\(evening\)|\(night\)/i);
        await expect(modal.getByTestId("selected-shift-time")).toHaveCount(1);
        await expect(modal.getByText("Shift Start Time")).toHaveCount(0);
        await expect(modal.locator("#shift-overtime-hours-input")).toHaveCount(0);

        if (CAPTURE_SCREENSHOTS) {
          fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
          await page.screenshot({
            path: path.join(SCREENSHOT_DIR, `shift-enter-fixed-afcons--1536x791--${theme}.png`),
            fullPage: false,
            animations: "disabled",
          });
        }

        // Verify fleet + shifts loaded via single /api/operations/shift-entry-context request, then freeze count
        await expect.poll(() => shiftEntryRequests.length, { timeout: 8_000 }).toBeGreaterThanOrEqual(1);
        const requestsBeforeSwitch = shiftEntryRequests.length;

        // Switch Machine dropdown to M/C-0001 (Variable Client) — must switch synchronously with 0 extra network calls!
        const machineTrigger = modal.locator('button[aria-haspopup="listbox"]').first();
        await machineTrigger.click();
        const varMachineOpt = page.locator("div.fixed button").filter({ hasText: /M\/C-0001/i }).first();
        await expect(varMachineOpt).toBeVisible({ timeout: 5_000 });
        await varMachineOpt.click();

        await expect(modal.getByTestId("machine-rented-client-badge")).toContainText(/Variable Client/i, { timeout: 5_000 });
        await expect(modal.getByText("Select Shift Slot")).toHaveCount(0);
        await expect(modal.getByText("Shift Start Time")).toBeVisible({ timeout: 5_000 });
        await expect(modal.getByText("Shift End Time")).toBeVisible({ timeout: 5_000 });
        await expect(modal.locator("#shift-overtime-hours-input")).toBeVisible({ timeout: 5_000 });

        if (CAPTURE_SCREENSHOTS) {
          await page.screenshot({
            path: path.join(SCREENSHOT_DIR, `shift-enter-variable--1536x791--${theme}.png`),
            fullPage: false,
            animations: "disabled",
          });
        }

        // Switch back to fixed NCC Limited (M/C-0003) and ensure 0 extra requests & immediate 3 shifts render!
        await machineTrigger.click();
        const nccOpt = page.locator("div.fixed button").filter({ hasText: /M\/C-0003/i }).first();
        await expect(nccOpt).toBeVisible({ timeout: 5_000 });
        await nccOpt.click();

        await expect(modal.getByTestId("machine-rented-client-badge")).toContainText(/NCC Limited/i, { timeout: 5_000 });
        await expect(modal.getByRole("radio", { name: /^✓?\s*Shift A\b/i })).toBeVisible({ timeout: 5_000 });
        await expect(modal.getByRole("radio", { name: /^✓?\s*Shift B\b/i })).toBeVisible({ timeout: 5_000 });
        await expect(modal.getByRole("radio", { name: /^✓?\s*Shift C\b/i })).toBeVisible({ timeout: 5_000 });
        await expect(modal.locator("#shift-overtime-hours-input")).toHaveCount(0);

        // Zero additional /api/operations/shift-entry-context fetches across switches
        expect(shiftEntryRequests.length).toBe(requestsBeforeSwitch);

        // Verify Manager+ can switch to an already-logged shift slot (M/C-0003 Shift C on 2026-11-30) and is STRICTLY blocked from overlapping submission
        const startHmrInput = modal.locator("#start_meter_hmr");
        const endHmrInput = modal.locator("#end_meter_hmr");
        const sVal = parseFloat((await startHmrInput.inputValue()) || "0") || 0;
        await endHmrInput.fill(String(sVal + 4));
        await expect(modal.getByRole("button", { name: /save changes|submit/i })).toBeEnabled({ timeout: 3_000 });
        const nccShiftC = modal.getByRole("radio", { name: /^✓?\s*Shift C\b/i });
        await nccShiftC.click();
        await expect(nccShiftC).toHaveAttribute("aria-checked", "true");
        const overlapAlert = modal.getByRole("alert").filter({ hasText: /already logged|overlap/i }).first();
        await expect(overlapAlert).toBeVisible({ timeout: 4_000 });
        await expect(modal.getByRole("button", { name: /save changes|submit/i })).toBeDisabled({ timeout: 3_000 });

        await assertVisualIntegrity(page, `/operations Shift Entry Desktop (${theme})`);
        await runAxeAudit(page, `/operations Shift Entry Desktop (${theme})`, '[role="dialog"]');
        await modal.getByRole("button", { name: /^cancel$/i }).click();
        await expect(modal).not.toBeVisible({ timeout: 5_000 });

        // Verify unassigned row exposes Enter Shift for Manager+ on Desktop (while blocking overlaps)
        const unassignedRow = page.locator("table tbody tr").filter({ hasText: /assign/i }).first();
        if (await unassignedRow.isVisible({ timeout: 3_000 }).catch(() => false)) {
          const fillBtn = unassignedRow.getByRole("button", { name: /^enter shift$/i }).first();
          await expect(fillBtn).toBeVisible({ timeout: 5_000 });
          await fillBtn.click();
          const unassignedModal = page.getByRole("dialog", { name: /assisted shift entry/i });
          await expect(unassignedModal).toBeVisible({ timeout: 8_000 });
          await expect(unassignedModal.getByText(/select.*operator|choose active operator/i).first()).toBeVisible({ timeout: 5_000 });
          await unassignedModal.getByRole("button", { name: /^cancel$/i }).click();
          await expect(unassignedModal).not.toBeVisible({ timeout: 5_000 });
        }

        monitor.assertClean(`desktop-1536-shift-entry-${theme}`);
      } finally {
        await page.close().catch(() => {});
        await ctx.close().catch(() => {});
      }
    });
  }
});
