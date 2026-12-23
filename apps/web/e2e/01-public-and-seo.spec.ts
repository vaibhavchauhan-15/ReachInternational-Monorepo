import { test, expect } from "@playwright/test";
import { hasDevPublicSupabaseConfig } from "./helpers/auth";
import { attachErrorMonitors } from "./helpers/viewports";

const PUBLIC_PAGES = [
  "/",
  "/about",
  "/services",
  "/equipment",
  "/contact",
  "/careers",
  "/request-a-quote",
  "/download-app",
  "/privacy",
  "/terms",
];

test.describe("01 — Public Marketing, SEO & Health Endpoints", () => {
  for (const route of PUBLIC_PAGES) {
    test(`public route ${route} renders cleanly with SEO metadata`, async ({ page }) => {
      const monitor = attachErrorMonitors(page);
      const response = await page.goto(route, { waitUntil: "domcontentloaded" });
      expect(response?.status(), `Unexpected HTTP status on ${route}`).toBeLessThan(400);

      await page.waitForLoadState("load");

      const title = await page.title();
      expect(title.trim().length, `Missing <title> on ${route}`).toBeGreaterThan(3);

      const metaDescription = await page
        .locator('meta[name="description"]')
        .getAttribute("content");
      expect(
        (metaDescription || "").trim().length,
        `Missing <meta name="description"> on ${route}`
      ).toBeGreaterThan(10);

      const bodyText = await page.locator("body").innerText();
      expect(bodyText.trim().length, `Empty body content on ${route}`).toBeGreaterThan(40);

      monitor.assertClean(`public ${route}`);
    });
  }

  test("crawl & health endpoints (/robots.txt, /sitemap.xml, /llms.txt, /api/health) respond 200", async ({
    request,
  }) => {
    const robots = await request.get("/robots.txt");
    expect(robots.status()).toBe(200);
    const robotsBody = await robots.text();
    expect(robotsBody.toLowerCase()).toContain("user-agent");

    const sitemap = await request.get("/sitemap.xml");
    expect(sitemap.status()).toBe(200);
    const sitemapBody = await sitemap.text();
    expect(sitemapBody).toContain("<urlset");

    const llms = await request.get("/llms.txt");
    expect(llms.status()).toBe(200);
    const llmsBody = await llms.text();
    expect(llmsBody.length).toBeGreaterThan(50);

    const liveness = await request.get("/api/health");
    expect(liveness.status()).toBe(200);
    const livenessJson = await liveness.json();
    expect(livenessJson.status).toBe("ok");
  });

  test("database readiness endpoint (/api/health?check=ready) reports healthy when configured", async ({
    request,
  }) => {
    test.skip(
      !hasDevPublicSupabaseConfig(),
      "Public Supabase env vars missing; skipping live DB readiness check."
    );
    const readiness = await request.get("/api/health?check=ready");
    expect(readiness.status()).toBe(200);
    const readinessJson = await readiness.json();
    expect(readinessJson.status).toBe("ok");
    expect(readinessJson.db).toBe("healthy");
  });
});
