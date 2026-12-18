import fs from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { test, expect, type Page } from "@playwright/test";
import { ensureRoleStorageState, hasDevAdminCredentials } from "./helpers/auth";
import { attachErrorMonitors } from "./helpers/viewports";

const ANDROID_CHROME_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";

const ANDROID_FIREFOX_UA =
  "Mozilla/5.0 (Android 14; Mobile; rv:127.0) Gecko/127.0 Firefox/127.0";

const ANDROID_TABLET_UA =
  "Mozilla/5.0 (Linux; Android 14; SM-X810) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

const IPHONE_SAFARI_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";

const DESKTOP_CHROME_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

const PLAY_STORE_URL =
  "https://play.google.com/store/apps/details?id=com.reachinternational.app";

async function seedAcceptedCookies(page: Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem("cookie-consent", "accepted");
  });
}

async function getTrackedEvents(
  page: Page,
  eventName: string
): Promise<Array<Record<string, unknown>>> {
  return page.evaluate((name) => {
    const dl = (window as unknown as { dataLayer?: unknown[] }).dataLayer;
    if (!Array.isArray(dl)) return [];

    const matched: Array<Record<string, unknown>> = [];
    for (const entry of dl) {
      if (!entry || typeof entry !== "object") continue;
      const record = entry as Record<string, unknown>;

      // Case 1: GTM-style object { event: 'name', ... }
      if (record.event === name) {
        matched.push(record);
        continue;
      }

      // Case 2: gtag/gtagSafe args tuple/Arguments ['event', 'name', params]
      const cmd = (entry as ArrayLike<unknown>)[0];
      const evt = (entry as ArrayLike<unknown>)[1];
      const params = (entry as ArrayLike<unknown>)[2];
      if (cmd === "event" && evt === name) {
        matched.push(
          params && typeof params === "object"
            ? (params as Record<string, unknown>)
            : {}
        );
      }
    }
    return matched;
  }, eventName);
}

test.describe("09 — Android App Promotion Banner & /download-app Landing", () => {
  test("Android Chrome mobile shows banner after 25s engagement timer (not immediately) without overlapping StickyActionBar", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      screen: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      userAgent: ANDROID_CHROME_UA,
    });
    const page = await context.newPage();
    const monitor = attachErrorMonitors(page);

    try {
      await page.clock.install();
      await seedAcceptedCookies(page);

      await page.goto("/", { waitUntil: "networkidle" });

      // Not shown immediately upon load
      await page.clock.runFor(2_000);
      await expect(page.getByTestId("android-app-banner")).toHaveCount(0);

      // Shown after 25 seconds of active engagement
      await page.clock.runFor(26_000);
      const banner = page.getByTestId("android-app-banner");
      await expect(banner).toBeVisible();

      if (process.env.QA_CAPTURE_SCREENSHOTS === "1") {
        const outDir = path.resolve(__dirname, "../../../reports/ui-qa-screenshots");
        fs.mkdirSync(outDir, { recursive: true });
        await page.screenshot({
          path: path.join(outDir, "android-banner-mobile-light.png"),
        });
      }

      const axeResults = await new AxeBuilder({ page })
        .include('[data-testid="android-app-banner"]')
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      const severe = axeResults.violations.filter(
        (v) => v.impact === "critical" || v.impact === "serious"
      );
      expect(severe, `Banner WCAG violations: ${JSON.stringify(severe)}`).toEqual([]);

      // Verify banner never overlaps the mobile sticky bottom bar
      const stickyBar = page.locator('[data-sticky-bottom-bar="true"]').first();
      if (await stickyBar.isVisible()) {
        const bannerBox = await banner.boundingBox();
        const stickyBox = await stickyBar.boundingBox();
        expect(bannerBox).toBeTruthy();
        expect(stickyBox).toBeTruthy();
        expect(bannerBox!.y + bannerBox!.height).toBeLessThanOrEqual(stickyBox!.y);
      }

      const impressions = await getTrackedEvents(page, "app_banner_impression");
      expect(impressions.length).toBe(1);
      expect(impressions[0]?.device_type).toBe("android_mobile");

      // Clicking Explore App navigates cleanly to /download-app & fires app_banner_clicked
      await page.getByTestId("android-banner-cta").click();
      await page.waitForURL("**/download-app");
      await expect(
        page.getByRole("heading", { name: /fleet operations/i })
      ).toBeVisible();

      const visitedStorage = await page.evaluate(() =>
        window.localStorage.getItem("reach_app_download_page_visited")
      );
      expect(visitedStorage).toBeTruthy();

      monitor.assertClean("android-chrome-timer-to-download");
    } finally {
      await context.close();
    }
  });

  test("Android Firefox triggers on 2nd page view, dismiss persists for 30 days across reload", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      screen: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      userAgent: ANDROID_FIREFOX_UA,
    });
    const page = await context.newPage();
    const monitor = attachErrorMonitors(page);

    try {
      await seedAcceptedCookies(page);

      // Page 1: /
      await page.goto("/", { waitUntil: "networkidle" });
      await expect(page.getByTestId("android-app-banner")).toHaveCount(0);

      // Navigate to 2nd page: /equipment -> banner appears
      await page.goto("/equipment", { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("load");
      const banner = page.getByTestId("android-app-banner");
      await expect(banner).toBeVisible({ timeout: 5_000 });

      if (process.env.QA_CAPTURE_SCREENSHOTS === "1") {
        const outDir = path.resolve(__dirname, "../../../reports/ui-qa-screenshots");
        fs.mkdirSync(outDir, { recursive: true });
        await page.emulateMedia({ colorScheme: "dark" });
        await page.evaluate(() => {
          document.documentElement.classList.add("dark");
        });
        await page.waitForTimeout(150);
        await page.screenshot({
          path: path.join(outDir, "android-banner-mobile-dark.png"),
        });
        await page.evaluate(() => {
          document.documentElement.classList.remove("dark");
        });
        await page.emulateMedia({ colorScheme: "light" });
      }

      // Dismiss via Close button
      await page.getByTestId("android-banner-close").click();
      await expect(banner).toHaveCount(0);

      const dismissedUntil = await page.evaluate(() =>
        Number(window.localStorage.getItem("reach_app_banner_dismissed_until"))
      );
      expect(dismissedUntil).toBeGreaterThan(Date.now() + 28 * 24 * 60 * 60 * 1000);

      // Reload and visit another page -> must NOT reappear
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForLoadState("load");
      await page.goto("/services", { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("load");
      await page.waitForTimeout(800);
      await expect(page.getByTestId("android-app-banner")).toHaveCount(0);

      monitor.assertClean("android-firefox-dismiss-persistence");
    } finally {
      await context.close();
    }
  });

  test("Cookie consent gates banner until resolved, and excluded routes never show banner", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      screen: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      userAgent: ANDROID_CHROME_UA,
    });
    const page = await context.newPage();

    try {
      // Do NOT pre-seed cookie consent: visiting 2 pages still waits for cookie consent
      await page.goto("/", { waitUntil: "networkidle" });
      await page.goto("/equipment", { waitUntil: "networkidle" });
      await expect(page.getByTestId("android-app-banner")).toHaveCount(0);

      // Accept cookies -> banner becomes eligible immediately
      const acceptCookies = page.getByRole("button", { name: /^accept all$/i });
      if (await acceptCookies.isVisible().catch(() => false)) {
        await acceptCookies.click();
      }
      await expect(page.getByTestId("android-app-banner")).toBeVisible({
        timeout: 5_000,
      });

      // Navigating onto excluded critical workflows immediately hides the banner
      await page.goto("/login", { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("load");
      await expect(page.getByTestId("android-app-banner")).toHaveCount(0);

      await page.goto("/request-a-quote", { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("load");
      await expect(page.getByTestId("android-app-banner")).toHaveCount(0);
    } finally {
      await context.close();
    }
  });

  test("7-day repeat cap blocks impression in new session within 7 days and allows after 7 days", async ({
    browser,
  }) => {
    // Part A: 2 days since last shown -> suppressed
    const recentCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      screen: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      userAgent: ANDROID_CHROME_UA,
    });
    const recentPage = await recentCtx.newPage();
    try {
      await recentPage.addInitScript(() => {
        window.localStorage.setItem("cookie-consent", "accepted");
        window.localStorage.setItem(
          "reach_app_banner_last_shown",
          String(Date.now() - 2 * 24 * 60 * 60 * 1000)
        );
      });
      await recentPage.goto("/", { waitUntil: "networkidle" });
      await recentPage.goto("/services", { waitUntil: "networkidle" });
      await recentPage.waitForTimeout(500);
      await expect(recentPage.getByTestId("android-app-banner")).toHaveCount(0);
    } finally {
      await recentCtx.close();
    }

    // Part B: 8 days since last shown -> eligible again
    const eligibleCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      screen: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      userAgent: ANDROID_CHROME_UA,
    });
    const eligiblePage = await eligibleCtx.newPage();
    try {
      await eligiblePage.addInitScript(() => {
        window.localStorage.setItem("cookie-consent", "accepted");
        window.localStorage.setItem(
          "reach_app_banner_last_shown",
          String(Date.now() - 8 * 24 * 60 * 60 * 1000)
        );
      });
      await eligiblePage.goto("/", { waitUntil: "networkidle" });
      await eligiblePage.goto("/services", { waitUntil: "networkidle" });
      await expect(eligiblePage.getByTestId("android-app-banner")).toBeVisible({
        timeout: 5_000,
      });
    } finally {
      await eligibleCtx.close();
    }
  });

  test("iPhone Safari, Android Tablet, Desktop Chrome wide, and Desktop Chrome narrow (375px) NEVER show banner", async ({
    browser,
  }) => {
    const unsupportedProfiles = [
      {
        name: "iPhone Safari",
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
        userAgent: IPHONE_SAFARI_UA,
      },
      {
        name: "Android Tablet",
        viewport: { width: 800, height: 1280 },
        hasTouch: true,
        isMobile: false,
        userAgent: ANDROID_TABLET_UA,
      },
      {
        name: "Desktop Chrome Wide",
        viewport: { width: 1440, height: 900 },
        hasTouch: false,
        isMobile: false,
        userAgent: DESKTOP_CHROME_UA,
      },
      {
        name: "Desktop Chrome Narrow 375px",
        viewport: { width: 375, height: 812 },
        hasTouch: false,
        isMobile: false,
        userAgent: DESKTOP_CHROME_UA,
      },
    ];

    for (const profile of unsupportedProfiles) {
      const context = await browser.newContext({
        viewport: profile.viewport,
        hasTouch: profile.hasTouch,
        isMobile: profile.isMobile,
        userAgent: profile.userAgent,
      });
      const page = await context.newPage();
      try {
        await page.clock.install();
        await seedAcceptedCookies(page);
        await page.goto("/", { waitUntil: "domcontentloaded" });
        await page.goto("/equipment", { waitUntil: "domcontentloaded" });
        await page.clock.runFor(35_000);
        await expect(
          page.getByTestId("android-app-banner"),
          `${profile.name} must never see Android app banner`
        ).toHaveCount(0);
      } finally {
        await context.close();
      }
    }
  });

  test("Dedicated /download-app page renders cleanly, does not auto-redirect, tracks events, and exposes exact Play Store URL", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      screen: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      userAgent: ANDROID_CHROME_UA,
    });
    const page = await context.newPage();
    const monitor = attachErrorMonitors(page);

    try {
      await seedAcceptedCookies(page);
      await page.goto("/download-app", { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("load");
      await page.waitForTimeout(1_000);

      // Must remain on /download-app (zero auto-redirect)
      expect(new URL(page.url()).pathname).toBe("/download-app");

      // Check Play Store CTAs
      const heroCta = page.getByTestId("playstore-cta-hero");
      await expect(heroCta).toHaveAttribute("href", PLAY_STORE_URL);
      await expect(heroCta).toHaveAttribute("target", "_blank");
      const rel = (await heroCta.getAttribute("rel")) || "";
      expect(rel).toContain("noopener");
      expect(rel).toContain("noreferrer");

      const bottomCta = page.getByTestId("playstore-cta-bottom");
      await expect(bottomCta).toHaveAttribute("href", PLAY_STORE_URL);

      // Switch interactive screenshot tabs
      await page.getByTestId("screen-tab-machines").click();
      await expect(
        page.getByAltText(/Machinery Directory & Status screen/i)
      ).toBeVisible();

      // Copy Play Store link action + analytics
      await page.getByTestId("copy-playstore-link").click();

      const pageViews = await getTrackedEvents(page, "app_download_page_view");
      expect(pageViews.length).toBeGreaterThanOrEqual(1);

      const playClicks = await getTrackedEvents(page, "app_playstore_clicked");
      expect(playClicks.length).toBeGreaterThanOrEqual(1);

      // Secondary action returns to web app
      await page.getByTestId("continue-web-cta-hero").click();
      await page.waitForURL((url) => url.pathname === "/");

      // Visiting /download-app suppresses banner for 30 days on Android
      await page.goto("/services", { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(600);
      await expect(page.getByTestId("android-app-banner")).toHaveCount(0);

      monitor.assertClean("download-app-direct-visit");
    } finally {
      await context.close();
    }
  });

  test("Authenticated user sees non-overlapping Android banner above BottomNav and can visit /download-app", async ({
    browser,
  }) => {
    test.skip(
      !hasDevAdminCredentials(),
      "Skipped authenticated check because Dev Supabase credentials are unavailable."
    );

    const storageState = await ensureRoleStorageState(browser, "admin");
    const context = await browser.newContext({
      storageState,
      viewport: { width: 390, height: 844 },
      screen: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      userAgent: ANDROID_CHROME_UA,
    });
    const page = await context.newPage();

    try {
      await seedAcceptedCookies(page);

      // Navigate across two authenticated workspaces
      await page.goto("/dashboard", { waitUntil: "networkidle" });
      await page.goto("/machines", { waitUntil: "networkidle" });

      const banner = page.getByTestId("android-app-banner");
      await expect(banner).toBeVisible({ timeout: 6_000 });

      // Assert Android banner floats cleanly above BottomNav
      const bottomNav = page.locator('[data-mobile-chrome-nav="true"]').first();
      if (await bottomNav.isVisible()) {
        const bannerBox = await banner.boundingBox();
        const bottomNavBox = await bottomNav.boundingBox();
        expect(bannerBox).toBeTruthy();
        expect(bottomNavBox).toBeTruthy();
        expect(bannerBox!.y + bannerBox!.height).toBeLessThanOrEqual(
          bottomNavBox!.y
        );
      }

      // Click Explore App -> opens /download-app while authenticated
      await page.getByTestId("android-banner-cta").click();
      await page.waitForURL("**/download-app");
      await expect(page.getByTestId("playstore-cta-hero")).toBeVisible();
    } finally {
      await context.close();
    }
  });
});
