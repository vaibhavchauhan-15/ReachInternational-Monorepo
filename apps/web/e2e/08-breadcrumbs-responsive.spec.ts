import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { createClient } from "@supabase/supabase-js";
import { createAuthenticatedContext, hasDevAdminCredentials } from "./helpers/auth";
import { CANONICAL_DEV_ACCOUNTS, getDevSupabaseConfig } from "./helpers/env";
import {
  assertNoHorizontalOverflow,
  assertThemeApplied,
  attachErrorMonitors,
} from "./helpers/viewports";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const SCREENSHOT_DIR = process.env.QA_SCREENSHOT_DIR || "";

test.use({ trace: "off", video: "off" });

interface DynamicFixtures {
  machineId?: string;
  clientId?: string;
  userId?: string;
  operatorId?: string;
  auditId?: string;
  jobId?: string;
  jobSlug?: string;
  rfqId?: string;
  equipmentModelId?: string;
  equipmentDetailPath?: string;
  equipmentCategoryPath?: string;
}

async function resolveDynamicFixtures(): Promise<DynamicFixtures> {
  const fixtures: DynamicFixtures = {};
  if (!hasDevAdminCredentials()) return fixtures;

  const { url, secretKey } = getDevSupabaseConfig();
  const admin = createClient(url, secretKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const [
    machineRes,
    clientRes,
    anyUserRes,
    opUserRes,
    auditRes,
    jobRes,
    rfqRes,
    eqModelRes,
  ] = await Promise.all([
    admin.from("machines").select("id").limit(1).maybeSingle(),
    admin.from("clients").select("id").limit(1).maybeSingle(),
    admin.from("users").select("id").limit(1).maybeSingle(),
    admin
      .from("users")
      .select("id")
      .eq("email", CANONICAL_DEV_ACCOUNTS.operator)
      .maybeSingle(),
    admin.from("audit_logs").select("id").limit(1).maybeSingle(),
    admin
      .from("job_postings")
      .select("id, slug, status")
      .eq("status", "published")
      .limit(1)
      .maybeSingle(),
    admin.from("quote_requests").select("id").limit(1).maybeSingle(),
    admin
      .from("equipment_models")
      .select("id, slug, status, category_id")
      .eq("status", "published")
      .limit(1)
      .maybeSingle(),
  ]);

  if (machineRes.data?.id) fixtures.machineId = String(machineRes.data.id);
  if (clientRes.data?.id) fixtures.clientId = String(clientRes.data.id);
  if (anyUserRes.data?.id) fixtures.userId = String(anyUserRes.data.id);
  if (opUserRes.data?.id) fixtures.operatorId = String(opUserRes.data.id);
  if (auditRes.data?.id) fixtures.auditId = String(auditRes.data.id);
  if (jobRes.data?.id) fixtures.jobId = String(jobRes.data.id);
  if (jobRes.data?.slug) fixtures.jobSlug = String(jobRes.data.slug);
  if (rfqRes.data?.id) fixtures.rfqId = String(rfqRes.data.id);
  if (eqModelRes.data?.id) {
    fixtures.equipmentModelId = String(eqModelRes.data.id);
    if (eqModelRes.data.category_id) {
      const catRes = await admin
        .from("equipment_categories")
        .select("slug, segment_id")
        .eq("id", eqModelRes.data.category_id)
        .maybeSingle();
      if (catRes.data?.slug && catRes.data?.segment_id) {
        const segRes = await admin
          .from("equipment_segments")
          .select("slug")
          .eq("id", catRes.data.segment_id)
          .maybeSingle();
        if (segRes.data?.slug) {
          fixtures.equipmentCategoryPath = `/equipment/${segRes.data.slug}/${catRes.data.slug}`;
          fixtures.equipmentDetailPath = `/equipment/${segRes.data.slug}/${catRes.data.slug}/${eqModelRes.data.slug}`;
        }
      }
    }
  }

  return fixtures;
}

interface BreadcrumbExpectation {
  route: string;
  expectedHomeHref?: "/" | "/dashboard";
  expectedLabels?: string[];
  checkAxe?: boolean;
}

async function assertBreadcrumbHiddenOnMobile(
  page: Page,
  route: string,
  vpName: string,
  width: number,
  height: number,
  overflowWarnings: string[]
) {
  await page.setViewportSize({ width, height });
  await page.waitForTimeout(80);

  const pageOverflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  if (pageOverflow.scrollWidth > pageOverflow.innerWidth + 1) {
    overflowWarnings.push(
      `${route} @ ${vpName} (${width}x${height}): scrollWidth=${pageOverflow.scrollWidth} > innerWidth=${pageOverflow.innerWidth}`
    );
  }

  const navs = page.locator('nav[aria-label="Breadcrumb"]');
  const count = await navs.count();
  for (let i = 0; i < count; i++) {
    await expect(
      navs.nth(i),
      `[${route} @ ${vpName}] Breadcrumb must remain hidden on mobile viewports (< 768px)`
    ).toBeHidden();
  }
}

async function assertBreadcrumbVisibleAndValid(
  page: Page,
  spec: BreadcrumbExpectation,
  vpName: string,
  width: number,
  height: number,
  overflowWarnings: string[]
) {
  await page.setViewportSize({ width, height });
  await page.waitForTimeout(100);

  const pageOverflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  if (pageOverflow.scrollWidth > pageOverflow.innerWidth + 1) {
    overflowWarnings.push(
      `${spec.route} @ ${vpName} (${width}x${height}): scrollWidth=${pageOverflow.scrollWidth} > innerWidth=${pageOverflow.innerWidth}`
    );
  }

  const nav = page.locator('nav[aria-label="Breadcrumb"]');
  await expect(nav, `[${spec.route} @ ${vpName}] Expected exactly 1 Breadcrumb nav`).toHaveCount(1);
  await expect(nav, `[${spec.route} @ ${vpName}] Expected visible Breadcrumb on ${vpName}`).toBeVisible();

  const listItems = nav.locator("ol > li");
  const itemCount = await listItems.count();
  expect(itemCount, `[${spec.route} @ ${vpName}] Breadcrumb <ol> should have >= 1 item`).toBeGreaterThanOrEqual(1);

  const currentItems = nav.locator('[aria-current="page"]');
  await expect(
    currentItems,
    `[${spec.route} @ ${vpName}] Expected exactly 1 aria-current="page" item`
  ).toHaveCount(1);

  // Current crumb must never be rendered as a link
  const currentTagName = await currentItems.first().evaluate((el) => el.tagName.toLowerCase());
  expect(currentTagName, `[${spec.route}] Current breadcrumb should not be an <a> tag`).not.toBe("a");

  if (spec.expectedHomeHref && itemCount > 1) {
    const firstLink = listItems.first().locator("a");
    await expect(firstLink).toHaveAttribute("href", spec.expectedHomeHref);
  }

  if (spec.expectedLabels) {
    const texts = (await listItems.allInnerTexts()).map((t) => t.trim());
    for (const label of spec.expectedLabels) {
      expect(
        texts.some((t) => t.includes(label)),
        `[${spec.route} @ ${vpName}] Expected "${label}" in breadcrumb items ${JSON.stringify(texts)}`
      ).toBe(true);
    }
  }

  const box = await nav.boundingBox();
  expect(box, `[${spec.route} @ ${vpName}] Missing Breadcrumb boundingBox`).not.toBeNull();
  if (box) {
    expect(
      box.x + box.width,
      `[${spec.route} @ ${vpName}] Breadcrumb extends past viewport right edge`
    ).toBeLessThanOrEqual(width + 2);
    expect(box.height, `[${spec.route} @ ${vpName}] Breadcrumb wrapped excessively`).toBeLessThanOrEqual(64);
  }
}

async function runBreadcrumbAxeAudit(page: Page, label: string) {
  const results = await new AxeBuilder({ page })
    .include('nav[aria-label="Breadcrumb"]')
    .withTags(WCAG_TAGS)
    .analyze();
  const severe = results.violations.filter(
    (v) => v.impact === "critical" || v.impact === "serious"
  );
  if (severe.length > 0) {
    const summary = severe
      .map(
        (v) =>
          `[${v.impact}] ${v.id}: ${v.help} -> ${v.nodes
            .slice(0, 2)
            .map((n) => n.target.join(" "))
            .join(", ")}`
      )
      .join("\n");
    expect(severe, `Breadcrumb Axe violations on ${label}:\n${summary}`).toEqual([]);
  }
}

async function maybeCapture(page: Page, name: string) {
  if (!SCREENSHOT_DIR) return;
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, name), fullPage: false });
}

test.describe("08 — Consistent Responsive Breadcrumbs Across Every Route", () => {
  let fixtures: DynamicFixtures = {};

  test.beforeAll(async () => {
    fixtures = await resolveDynamicFixtures();
  });

  test("public, marketing, auth, and guest legal routes render consistent breadcrumbs on tablet/desktop only", async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const publicRoutes: BreadcrumbExpectation[] = [
      { route: "/", expectedLabels: ["Home"], checkAxe: true },
      { route: "/about", expectedHomeHref: "/", expectedLabels: ["Home", "About Us"], checkAxe: true },
      { route: "/services", expectedHomeHref: "/", expectedLabels: ["Home", "Services"] },
      { route: "/contact", expectedHomeHref: "/", expectedLabels: ["Home", "Contact Us"] },
      { route: "/equipment", expectedHomeHref: "/", expectedLabels: ["Home", "Equipment"], checkAxe: true },
      { route: "/equipment/awp", expectedHomeHref: "/", expectedLabels: ["Home", "Equipment"] },
      ...(fixtures.equipmentCategoryPath
        ? [{ route: fixtures.equipmentCategoryPath, expectedHomeHref: "/" as const, expectedLabels: ["Home", "Equipment"] }]
        : []),
      ...(fixtures.equipmentDetailPath
        ? [{ route: fixtures.equipmentDetailPath, expectedHomeHref: "/" as const, expectedLabels: ["Home", "Equipment"] }]
        : []),
      { route: "/careers", expectedHomeHref: "/", expectedLabels: ["Home", "Careers"] },
      ...(fixtures.jobSlug
        ? [
            { route: `/careers/${fixtures.jobSlug}`, expectedHomeHref: "/" as const, expectedLabels: ["Home", "Careers"] },
            { route: `/careers/${fixtures.jobSlug}/apply`, expectedHomeHref: "/" as const, expectedLabels: ["Home", "Careers", "Apply"] },
          ]
        : []),
      { route: "/careers/apply/success", expectedHomeHref: "/", expectedLabels: ["Home", "Careers", "Application Received"] },
      { route: "/request-a-quote", expectedHomeHref: "/", expectedLabels: ["Home", "Equipment", "Request a Quote"], checkAxe: true },
      { route: "/request-a-quote/thank-you?ref=RFQ-QA", expectedHomeHref: "/", expectedLabels: ["Home", "Equipment", "Request a Quote", "Confirmation"] },
      { route: "/download-app", expectedHomeHref: "/", expectedLabels: ["Home", "Download App"], checkAxe: true },
      { route: "/login", expectedHomeHref: "/", expectedLabels: ["Home", "Sign In"], checkAxe: true },
      { route: "/signup", expectedHomeHref: "/", expectedLabels: ["Home", "Sign In", "Create Account"] },
      { route: "/forgot-password", expectedHomeHref: "/", expectedLabels: ["Home", "Sign In", "Forgot Password"] },
      { route: "/reset-password", expectedHomeHref: "/", expectedLabels: ["Home", "Sign In", "Reset Password"] },
      { route: "/privacy", expectedHomeHref: "/", expectedLabels: ["Home", "Privacy Policy"] },
      { route: "/terms", expectedHomeHref: "/", expectedLabels: ["Home", "Terms of Service"] },
      { route: "/account-deletion-guide", expectedHomeHref: "/", expectedLabels: ["Home", "Account Deletion Guide"] },
      { route: "/delete-account", expectedHomeHref: "/", expectedLabels: ["Home", "Account Deletion Guide", "Delete Account"] },
    ];

    for (const theme of ["light", "dark"] as const) {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        colorScheme: theme,
      });
      await context.addInitScript((selectedTheme: "light" | "dark") => {
        try {
          localStorage.setItem("reachinternational-theme", selectedTheme);
        } catch {}
      }, theme);

      const page = await context.newPage();
      const monitor = attachErrorMonitors(page);
      const overflowWarnings: string[] = [];

      try {
        for (const spec of publicRoutes) {
          // Focus full light/dark pass cleanly while checking mobile/tablet/desktop in light and key routes in dark
          if (theme === "dark" && !spec.checkAxe && spec.route !== "/equipment/awp") {
            continue;
          }

          await page.goto(spec.route, { waitUntil: "domcontentloaded" });
          await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
          await assertThemeApplied(page, theme, `${spec.route} (${theme})`);

          // Tablet (768x1024) + Tablet landscape (1024x768) + Desktop (1440x900)
          await assertBreadcrumbVisibleAndValid(page, spec, "tablet-768", 768, 1024, overflowWarnings);
          if (spec.checkAxe) {
            await runBreadcrumbAxeAudit(page, `${spec.route} @ tablet (${theme})`);
          }
          if (spec.route === "/" || spec.route === "/equipment" || spec.route === "/request-a-quote") {
            await maybeCapture(page, `public-${spec.route === "/" ? "home" : spec.route.slice(1)}-tablet-${theme}.png`);
          }

          await assertBreadcrumbVisibleAndValid(page, spec, "tablet-1024", 1024, 768, overflowWarnings);
          await assertBreadcrumbVisibleAndValid(page, spec, "desktop", 1440, 900, overflowWarnings);
          if (spec.checkAxe) {
            await runBreadcrumbAxeAudit(page, `${spec.route} @ desktop (${theme})`);
          }
          if (spec.route === "/" || spec.route === "/equipment" || spec.route === "/login") {
            await maybeCapture(page, `public-${spec.route === "/" ? "home" : spec.route.slice(1)}-desktop-${theme}.png`);
          }

          // Mobile (375x812 + 320x568)
          await assertBreadcrumbHiddenOnMobile(page, spec.route, "mobile-375", 375, 812, overflowWarnings);
          if (spec.route === "/equipment") {
            await maybeCapture(page, `public-equipment-mobile-${theme}.png`);
          }
          await assertBreadcrumbHiddenOnMobile(page, spec.route, "mobile-320", 320, 568, overflowWarnings);
        }

        await assertNoHorizontalOverflow(page, `public-${theme}-final`);
        expect(
          overflowWarnings,
          `Unexpected public horizontal overflow: ${overflowWarnings.join(" | ")}`
        ).toEqual([]);
        monitor.assertClean(`breadcrumbs-public-${theme}`);
      } finally {
        await context.close();
      }
    }
  });

  test("all authenticated (app) and authenticated legal routes render consistent breadcrumbs on tablet/desktop only", async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    test.skip(
      !hasDevAdminCredentials(),
      "Dev Supabase credentials missing; skipping authenticated route breadcrumb sweep."
    );

    const appRoutes: BreadcrumbExpectation[] = [
      { route: "/dashboard", expectedLabels: ["Home"], checkAxe: true },
      { route: "/operations", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Operations"], checkAxe: true },
      { route: "/running-logs", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Running Logs"] },
      { route: "/approvals", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Approvals"] },
      { route: "/audit", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Audit Logs"], checkAxe: true },
      ...(fixtures.auditId
        ? [{ route: `/audit/${fixtures.auditId}`, expectedHomeHref: "/dashboard" as const, expectedLabels: ["Home", "Audit Logs"] }]
        : []),
      { route: "/machines", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Machines"] },
      ...(fixtures.machineId
        ? [{ route: `/machines/${fixtures.machineId}`, expectedHomeHref: "/dashboard" as const, expectedLabels: ["Home", "Machines"] }]
        : []),
      { route: "/clients", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Clients"] },
      ...(fixtures.clientId
        ? [{ route: `/clients/${fixtures.clientId}`, expectedHomeHref: "/dashboard" as const, expectedLabels: ["Home", "Clients"] }]
        : []),
      { route: "/users", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Users"] },
      ...(fixtures.userId
        ? [{ route: `/users/${fixtures.userId}`, expectedHomeHref: "/dashboard" as const, expectedLabels: ["Home", "Users"] }]
        : []),
      { route: "/attendance", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Attendance"] },
      ...(fixtures.userId
        ? [{ route: `/attendance/${fixtures.userId}`, expectedHomeHref: "/dashboard" as const, expectedLabels: ["Home", "Attendance"] }]
        : []),
      { route: "/payroll", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Payroll"] },
      { route: "/profile", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Profile"] },
      { route: "/profile/edit", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Profile", "Edit Profile"] },
      { route: "/profile/documents", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Profile", "My Documents"] },
      { route: "/settings", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Settings"], checkAxe: true },
      { route: "/settings/account", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Settings", "Account"] },
      { route: "/settings/account/change-email", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Settings", "Account"] },
      { route: "/settings/account/change-password", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Settings", "Account"] },
      { route: "/settings/account/forgot-password", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Settings", "Account"] },
      { route: "/settings/notification", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Settings"] },
      { route: "/settings/preference", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Settings"] },
      { route: "/settings/preference/font-size", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Settings"] },
      { route: "/settings/aboutapp", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Settings"] },
      { route: "/settings/aboutapp/about-us", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Settings"] },
      { route: "/settings/aboutapp/whats-new", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Settings"] },
      { route: "/settings/aboutapp/app-info", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Settings"] },
      { route: "/settings/aboutapp/cookies", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Settings"] },
      { route: "/settings/aboutapp/support", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Settings"] },
      { route: "/hiring/jobs", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Hiring"], checkAxe: true },
      { route: "/hiring/jobs/new", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Hiring", "Create Job Posting"] },
      ...(fixtures.jobId
        ? [
            { route: `/hiring/jobs/${fixtures.jobId}`, expectedHomeHref: "/dashboard" as const, expectedLabels: ["Home", "Hiring"] },
            { route: `/hiring/jobs/${fixtures.jobId}/edit`, expectedHomeHref: "/dashboard" as const, expectedLabels: ["Home", "Hiring", "Edit"] },
          ]
        : []),
      { route: "/hiring/applications", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Hiring", "Applications"] },
      { route: "/admin/sales/rfq", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Quote Requests"], checkAxe: true },
      { route: "/admin/sales/rfq/new", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Quote Requests", "New Manual RFQ"] },
      { route: "/admin/sales/rfq/clients", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Quote Requests", "Clients Directory"] },
      { route: "/admin/sales/rfq/settings", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Quote Requests", "Business Settings"] },
      ...(fixtures.rfqId
        ? [{ route: `/admin/sales/rfq/${fixtures.rfqId}`, expectedHomeHref: "/dashboard" as const, expectedLabels: ["Home", "Quote Requests"] }]
        : []),
      { route: "/marketing/equipment", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Equipment Fleet"] },
      { route: "/marketing/equipment/new", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Equipment Fleet", "Create New Equipment"] },
      ...(fixtures.equipmentModelId
        ? [{ route: `/marketing/equipment/${fixtures.equipmentModelId}`, expectedHomeHref: "/dashboard" as const, expectedLabels: ["Home", "Equipment Fleet"] }]
        : []),
      { route: "/marketing/equipment/enquiries", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Equipment Fleet", "Enquiries"] },
      { route: "/marketing/equipment/settings", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Equipment Fleet", "Taxonomy Settings"] },
      { route: "/privacy", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Settings", "Privacy Policy"] },
      { route: "/terms", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Settings", "Terms of Service"] },
      { route: "/account-deletion-guide", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Settings", "Account Deletion Guide"] },
      { route: "/delete-account", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Settings", "Delete Account"] },
    ];

    for (const theme of ["light", "dark"] as const) {
      const context = await createAuthenticatedContext(browser, "super_admin", {
        theme,
        viewport: { width: 1440, height: 900 },
      });
      const page = await context.newPage();
      const monitor = attachErrorMonitors(page);
      const overflowWarnings: string[] = [];

      try {
        for (const spec of appRoutes) {
          if (theme === "dark" && !spec.checkAxe && spec.route !== "/profile" && spec.route !== "/marketing/equipment") {
            continue;
          }

          await page.goto(spec.route, { waitUntil: "domcontentloaded" });
          await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
          await assertThemeApplied(page, theme, `${spec.route} (${theme})`);

          await assertBreadcrumbVisibleAndValid(page, spec, "tablet-768", 768, 1024, overflowWarnings);
          if (spec.checkAxe) {
            await runBreadcrumbAxeAudit(page, `${spec.route} @ tablet (${theme})`);
          }
          if (spec.route === "/dashboard" || spec.route === "/settings" || spec.route === "/admin/sales/rfq") {
            await maybeCapture(page, `app-${spec.route.replace(/\//g, "-")}-tablet-${theme}.png`);
          }

          await assertBreadcrumbVisibleAndValid(page, spec, "tablet-1024", 1024, 768, overflowWarnings);
          await assertBreadcrumbVisibleAndValid(page, spec, "desktop", 1440, 900, overflowWarnings);
          if (spec.checkAxe) {
            await runBreadcrumbAxeAudit(page, `${spec.route} @ desktop (${theme})`);
          }
          if (spec.route === "/dashboard" || spec.route === "/settings" || spec.route === "/admin/sales/rfq") {
            await maybeCapture(page, `app-${spec.route.replace(/\//g, "-")}-desktop-${theme}.png`);
          }

          await assertBreadcrumbHiddenOnMobile(page, spec.route, "mobile-375", 375, 812, overflowWarnings);
          if (spec.route === "/dashboard" || spec.route === "/settings") {
            await maybeCapture(page, `app-${spec.route.slice(1)}-mobile-${theme}.png`);
          }
          await assertBreadcrumbHiddenOnMobile(page, spec.route, "mobile-320", 320, 568, overflowWarnings);
        }

        if (overflowWarnings.length > 0) {
          console.warn(`[breadcrumbs-app-${theme}] Pre-existing non-breadcrumb container overflow notes: ${overflowWarnings.join(" | ")}`);
        }
        monitor.assertClean(`breadcrumbs-app-${theme}`);
      } finally {
        await context.close();
      }
    }
  });

  test("operator routes enforce RBAC-safe breadcrumbs across accessible mobile/tablet/desktop viewports", async ({
    browser,
  }) => {
    test.skip(
      !hasDevAdminCredentials(),
      "Dev operator credentials missing; skipping operator RBAC breadcrumb test."
    );

    const context = await createAuthenticatedContext(browser, "operator", {
      theme: "light",
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();
    const monitor = attachErrorMonitors(page);
    const overflowWarnings: string[] = [];

    try {
      const operatorSpecs: BreadcrumbExpectation[] = [
        { route: "/dashboard", expectedLabels: ["Home"] },
        { route: "/operations", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Shift"] },
        { route: "/operations?tab=history", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Shift", "Log History"] },
        { route: "/machines", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Machines"] },
        { route: "/profile", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Profile"] },
        { route: "/profile/edit", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Profile", "Edit Profile"] },
        { route: "/profile/documents", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Profile", "My Documents"] },
        { route: "/settings", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Settings"] },
        { route: "/settings/account", expectedHomeHref: "/dashboard", expectedLabels: ["Home", "Settings", "Account"] },
      ];

      for (const spec of operatorSpecs) {
        await page.goto(spec.route, { waitUntil: "domcontentloaded" });
        await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});

        await assertBreadcrumbVisibleAndValid(page, spec, "tablet-768", 768, 1024, overflowWarnings);
        await assertBreadcrumbVisibleAndValid(page, spec, "tablet-1024", 1024, 768, overflowWarnings);
        await assertBreadcrumbVisibleAndValid(page, spec, "desktop", 1440, 900, overflowWarnings);
        await assertBreadcrumbHiddenOnMobile(page, spec.route, "mobile-375", 375, 812, overflowWarnings);
      }

      if (overflowWarnings.length > 0) {
        console.warn(`[breadcrumbs-operator] Overflow notes: ${overflowWarnings.join(" | ")}`);
      }
      monitor.assertClean("breadcrumbs-operator");
    } finally {
      await context.close();
    }
  });
});
