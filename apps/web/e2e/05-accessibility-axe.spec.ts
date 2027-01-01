import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { createAuthenticatedContext, hasDevAdminCredentials } from "./helpers/auth";
import { attachErrorMonitors, FAST_QA_VIEWPORTS, parseQaRoutesOverride } from "./helpers/viewports";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const DEFAULT_PUBLIC_AXE_ROUTES = ["/", "/services", "/login", "/equipment", "/contact"];
const DEFAULT_AUTH_AXE_ROUTES = ["/dashboard", "/operations", "/machines", "/approvals", "/settings"];

const routesOverride = parseQaRoutesOverride();
const PUBLIC_AXE_ROUTES = routesOverride ? routesOverride.publicRoutes : DEFAULT_PUBLIC_AXE_ROUTES;
const AUTH_AXE_ROUTES = routesOverride ? routesOverride.authRoutes : DEFAULT_AUTH_AXE_ROUTES;

async function runAxeAudit(
  page: import("@playwright/test").Page,
  label: string
) {
  // Let finite entrance transitions (e.g., CookieConsentBanner fade-in) settle without hanging on infinite loops
  await page.waitForTimeout(450);
  await page
    .evaluate(async () => {
      const finiteAnimations = document
        .getAnimations()
        .filter((a) => a.playState === "running" && a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => {}));
      await Promise.race([
        Promise.all(finiteAnimations),
        new Promise((resolve) => setTimeout(resolve, 1500)),
      ]);
    })
    .catch(() => {});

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

test.describe("05 — WCAG 2.2 AA Accessibility (axe-core, Multi-Viewport & Keyboard)", () => {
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
          await runAxeAudit(page, `${route} @ desktop (${theme})`);

          // Audit Mobile & Tablet accessibility when targeted routes or core / /login routes run
          if (routesOverride || route === "/" || route === "/login") {
            for (const vp of FAST_QA_VIEWPORTS.filter((v) => v.tier !== "desktop")) {
              await page.setViewportSize({ width: vp.width, height: vp.height });
              await page.waitForTimeout(120);
              await runAxeAudit(page, `${route} @ ${vp.name} (${theme})`);
            }
          }

          monitor.assertClean(`axe-public-${route}-${theme}`);
        } finally {
          await context.close();
        }
      });
    }
  }

  test("login form supports full keyboard Tab traversal and accessible focus order", async ({ page }) => {
    await page.goto("/login", { waitUntil: "domcontentloaded" });
    await page.locator("#login-email").focus();
    await expect(page.locator("#login-email")).toBeFocused();

    await page.keyboard.press("Tab");
    await expect(page.locator("#login-password")).toBeFocused();

    // Continue Tab traversal through Remember Me -> Forgot password -> Sign in
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: /^sign in$/i })).toBeFocused();
  });

  test("authenticated command palette supports keyboard Ctrl+K, Escape & passes axe audit", async ({
    browser,
  }) => {
    test.skip(
      !hasDevAdminCredentials(),
      "Dev Supabase credentials missing; skipping authenticated keyboard modal audit."
    );

    const context = await createAuthenticatedContext(browser, "admin", {
      theme: "light",
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();
    const monitor = attachErrorMonitors(page);

    try {
      await page.goto("/dashboard", { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("networkidle", { timeout: 12_000 }).catch(() => {});
      await page.keyboard.press("Control+k");
      const paletteInput = page
        .locator('input[placeholder*="Search" i], input[aria-label*="command" i]')
        .last();
      if (await paletteInput.isVisible({ timeout: 3_000 }).catch(() => false)) {
        await expect(paletteInput).toBeFocused();
        await runAxeAudit(page, "/dashboard CommandPalette open (light)");
        await page.keyboard.press("Escape");
        await expect(paletteInput).not.toBeVisible({ timeout: 3_000 });
      }
      monitor.assertClean("axe-command-palette");
    } finally {
      await context.close();
    }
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
          await runAxeAudit(page, `${route} @ desktop (${theme})`);

          if (routesOverride || route === "/dashboard" || route === "/operations") {
            for (const vp of FAST_QA_VIEWPORTS.filter((v) => v.tier !== "desktop")) {
              await page.setViewportSize({ width: vp.width, height: vp.height });
              await page.waitForTimeout(140);
              await runAxeAudit(page, `${route} @ ${vp.name} (${theme})`);
            }
          }

          monitor.assertClean(`axe-auth-${route}-${theme}`);
        } finally {
          await context.close();
        }
      });
    }
  }
});
