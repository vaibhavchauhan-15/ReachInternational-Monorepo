import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { createAuthenticatedContext, hasDevAdminCredentials } from "./helpers/auth";
import { attachErrorMonitors } from "./helpers/viewports";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const PUBLIC_AXE_ROUTES = ["/", "/login", "/equipment", "/contact"] as const;
const AUTH_AXE_ROUTES = ["/dashboard", "/operations", "/machines", "/approvals", "/settings"] as const;

async function runAxeAudit(
  page: import("@playwright/test").Page,
  label: string
) {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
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

test.describe("05 — WCAG 2.2 AA Accessibility (axe-core & Keyboard)", () => {
  for (const theme of ["light", "dark"] as const) {
    for (const route of PUBLIC_AXE_ROUTES) {
      test(`public route ${route} passes WCAG 2.2 AA critical/serious axe checks (${theme})`, async ({
        browser,
      }) => {
        const context = await browser.newContext({
          viewport: { width: 1440, height: 900 },
          colorScheme: theme,
        });
        await context.addInitScript((selectedTheme: "light" | "dark") => {
          try {
            localStorage.setItem("reachinternational-theme", selectedTheme);
          } catch {
            // Ignore
          }
        }, theme);

        const page = await context.newPage();
        const monitor = attachErrorMonitors(page);

        try {
          await page.goto(route, { waitUntil: "domcontentloaded" });
          await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
          await runAxeAudit(page, `${route} (${theme})`);
          monitor.assertClean(`axe-public-${route}-${theme}`);
        } finally {
          await context.close();
        }
      });
    }
  }

  test("login form supports full keyboard Tab traversal", async ({ page }) => {
    await page.goto("/login", { waitUntil: "domcontentloaded" });
    await page.locator("#login-email").focus();
    await expect(page.locator("#login-email")).toBeFocused();

    await page.keyboard.press("Tab");
    await expect(page.locator("#login-password")).toBeFocused();
  });

  for (const theme of ["light", "dark"] as const) {
    for (const route of AUTH_AXE_ROUTES) {
      test(`authenticated route ${route} passes WCAG 2.2 AA critical/serious axe checks (${theme})`, async ({
        browser,
      }) => {
        test.skip(
          !hasDevAdminCredentials(),
          "Dev Supabase credentials missing; skipping authenticated axe audit."
        );

        const context = await createAuthenticatedContext(browser, "admin", {
          theme,
          viewport: { width: 1440, height: 900 },
        });
        const page = await context.newPage();
        const monitor = attachErrorMonitors(page);

        try {
          await page.goto(route, { waitUntil: "domcontentloaded" });
          await page.waitForLoadState("networkidle", { timeout: 12_000 }).catch(() => {});
          await runAxeAudit(page, `${route} (${theme})`);
          monitor.assertClean(`axe-auth-${route}-${theme}`);
        } finally {
          await context.close();
        }
      });
    }
  }
});
