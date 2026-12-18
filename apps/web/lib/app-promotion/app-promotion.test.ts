import { beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  APP_PROMO_FREQUENCY,
  APP_PROMO_STORAGE_KEYS,
  PLAY_STORE_APP_URL,
  PLAY_STORE_PACKAGE_ID,
} from "./config.ts";
import {
  detectDeviceCategory,
  isEligibleAndroidMobileDevice,
  type DeviceSignals,
} from "./device.ts";
import {
  evaluateBannerEligibility,
  isBannerExcludedRoute,
  markBannerDismissed,
  markBannerShown,
  markDownloadPageVisited,
  parsePositiveTimestamp,
  resetMemoryPromotionFallbackForTests,
  type StorageLike,
} from "./frequency.ts";

class MockStorage implements StorageLike {
  private map = new Map<string, string>();
  constructor(initial?: Record<string, string>) {
    if (initial) {
      for (const [k, v] of Object.entries(initial)) {
        this.map.set(k, v);
      }
    }
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

class ThrowingStorage implements StorageLike {
  getItem(): string | null {
    throw new Error("SecurityError: storage blocked");
  }
  setItem(): void {
    throw new Error("QuotaExceededError: storage blocked");
  }
}

function makeSignals(overrides: Partial<DeviceSignals> = {}): DeviceSignals {
  return {
    userAgent:
      "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
    uaDataPlatform: "Android",
    uaDataMobile: true,
    maxTouchPoints: 5,
    hasCoarsePointer: true,
    hasTouchEvent: true,
    screenWidth: 412,
    screenHeight: 915,
    isStandalone: false,
    isReactNativeWebView: false,
    ...overrides,
  };
}

describe("App Promotion Config & Device Detection", () => {
  test("centralized Google Play configuration matches official Reach Ops package", () => {
    assert.equal(PLAY_STORE_PACKAGE_ID, "com.reachinternational.app");
    assert.equal(
      PLAY_STORE_APP_URL,
      "https://play.google.com/store/apps/details?id=com.reachinternational.app"
    );
    assert.ok(APP_PROMO_FREQUENCY.initialDelayMs >= 20_000);
    assert.ok(APP_PROMO_FREQUENCY.initialDelayMs <= 30_000);
    assert.equal(APP_PROMO_FREQUENCY.minPageViews, 2);
  });

  test("returns false on SSR / null signals", () => {
    assert.equal(isEligibleAndroidMobileDevice(null), false);
    assert.equal(detectDeviceCategory(null), "other");
  });

  test("accepts Android Chrome & Android Firefox mobile phones", () => {
    const androidChrome = makeSignals();
    assert.equal(isEligibleAndroidMobileDevice(androidChrome), true);
    assert.equal(detectDeviceCategory(androidChrome), "android_mobile");

    const androidFirefox = makeSignals({
      userAgent:
        "Mozilla/5.0 (Android 14; Mobile; rv:128.0) Gecko/128.0 Firefox/128.0",
      uaDataPlatform: undefined,
      uaDataMobile: undefined,
      screenWidth: 393,
      screenHeight: 851,
    });
    assert.equal(isEligibleAndroidMobileDevice(androidFirefox), true);
    assert.equal(detectDeviceCategory(androidFirefox), "android_mobile");

    const emulatedAndroidWithHostUaData = makeSignals({
      uaDataPlatform: "Windows",
      uaDataMobile: false,
      screenWidth: 1920,
      screenHeight: 1080,
      viewportWidth: 390,
    });
    assert.equal(
      isEligibleAndroidMobileDevice(emulatedAndroidWithHostUaData),
      true
    );
  });

  test("rejects desktop browsers even with narrow mobile viewport widths", () => {
    const narrowDesktop = makeSignals({
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      uaDataPlatform: "Windows",
      uaDataMobile: false,
      maxTouchPoints: 0,
      hasCoarsePointer: false,
      hasTouchEvent: false,
      screenWidth: 375,
      screenHeight: 812,
    });
    assert.equal(isEligibleAndroidMobileDevice(narrowDesktop), false);
    assert.equal(detectDeviceCategory(narrowDesktop), "desktop");

    const spoofedUaNoTouch = makeSignals({
      uaDataPlatform: undefined,
      uaDataMobile: undefined,
      maxTouchPoints: 0,
      hasCoarsePointer: false,
      hasTouchEvent: false,
    });
    assert.equal(isEligibleAndroidMobileDevice(spoofedUaNoTouch), false);
  });

  test("rejects iOS devices (iPhone Safari, iPad)", () => {
    const iPhone = makeSignals({
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
      uaDataPlatform: undefined,
      uaDataMobile: undefined,
      screenWidth: 390,
      screenHeight: 844,
    });
    assert.equal(isEligibleAndroidMobileDevice(iPhone), false);
    assert.equal(detectDeviceCategory(iPhone), "ios_mobile");
  });

  test("rejects Android tablets, standalone PWAs, and embedded WebViews", () => {
    const androidTabletNoMobileToken = makeSignals({
      userAgent:
        "Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      uaDataPlatform: "Android",
      uaDataMobile: false,
      screenWidth: 800,
      screenHeight: 1280,
    });
    assert.equal(isEligibleAndroidMobileDevice(androidTabletNoMobileToken), false);
    assert.equal(detectDeviceCategory(androidTabletNoMobileToken), "android_tablet");

    const androidTabletLargeScreen = makeSignals({
      screenWidth: 768,
      screenHeight: 1024,
    });
    assert.equal(isEligibleAndroidMobileDevice(androidTabletLargeScreen), false);

    assert.equal(
      isEligibleAndroidMobileDevice(makeSignals({ isStandalone: true })),
      false
    );
    assert.equal(
      isEligibleAndroidMobileDevice(makeSignals({ isReactNativeWebView: true })),
      false
    );
  });
});

describe("App Promotion Frequency, Route Exclusions & Storage Resilience", () => {
  beforeEach(() => {
    resetMemoryPromotionFallbackForTests();
  });

  test("excludes download page, auth, onboarding, deletion, and quote/apply forms", () => {
    assert.equal(isBannerExcludedRoute("/download-app"), true);
    assert.equal(isBannerExcludedRoute("/download-app/"), true);
    assert.equal(isBannerExcludedRoute("/login"), true);
    assert.equal(isBannerExcludedRoute("/signup"), true);
    assert.equal(isBannerExcludedRoute("/forgot-password"), true);
    assert.equal(isBannerExcludedRoute("/reset-password"), true);
    assert.equal(isBannerExcludedRoute("/onboarding"), true);
    assert.equal(isBannerExcludedRoute("/delete-account"), true);
    assert.equal(isBannerExcludedRoute("/request-a-quote"), true);
    assert.equal(isBannerExcludedRoute("/careers/site-engineer/apply"), true);

    assert.equal(isBannerExcludedRoute("/"), false);
    assert.equal(isBannerExcludedRoute("/equipment"), false);
    assert.equal(isBannerExcludedRoute("/dashboard"), false);
    assert.equal(isBannerExcludedRoute("/machines"), false);
  });

  test("enforces 30-day dismissal, 30-day download-page suppression, and 7-day repeat cap", () => {
    const now = 1_800_000_000_000;
    const local = new MockStorage();
    const session = new MockStorage();

    // Fresh eligible visitor
    assert.deepEqual(
      evaluateBannerEligibility({
        isAndroidMobile: true,
        pathname: "/equipment",
        now,
        localStorage: local,
        sessionStorage: session,
      }),
      { eligible: true, reason: "eligible" }
    );

    // Same browsing session suppression after impression
    markBannerShown(now, { localStorage: local, sessionStorage: session });
    assert.deepEqual(
      evaluateBannerEligibility({
        isAndroidMobile: true,
        pathname: "/services",
        now: now + 5_000,
        localStorage: local,
        sessionStorage: session,
      }),
      { eligible: false, reason: "already_shown_in_session" }
    );

    // New browsing session within 7 days -> blocked by repeat cooldown
    const newSessionAfter3Days = new MockStorage();
    assert.deepEqual(
      evaluateBannerEligibility({
        isAndroidMobile: true,
        pathname: "/services",
        now: now + 3 * 24 * 60 * 60 * 1000,
        localStorage: local,
        sessionStorage: newSessionAfter3Days,
      }),
      { eligible: false, reason: "repeat_cooldown" }
    );

    // New browsing session after 8 days -> eligible again
    assert.deepEqual(
      evaluateBannerEligibility({
        isAndroidMobile: true,
        pathname: "/services",
        now: now + 8 * 24 * 60 * 60 * 1000,
        localStorage: local,
        sessionStorage: newSessionAfter3Days,
      }),
      { eligible: true, reason: "eligible" }
    );

    // Dismissal hides banner for 30 days
    const dismissTime = now + 8 * 24 * 60 * 60 * 1000;
    markBannerDismissed(dismissTime, {
      localStorage: local,
      sessionStorage: newSessionAfter3Days,
    });
    assert.deepEqual(
      evaluateBannerEligibility({
        isAndroidMobile: true,
        pathname: "/dashboard",
        now: dismissTime + 29 * 24 * 60 * 60 * 1000,
        localStorage: local,
        sessionStorage: new MockStorage(),
      }),
      { eligible: false, reason: "dismissed" }
    );
    assert.deepEqual(
      evaluateBannerEligibility({
        isAndroidMobile: true,
        pathname: "/dashboard",
        now: dismissTime + 31 * 24 * 60 * 60 * 1000,
        localStorage: local,
        sessionStorage: new MockStorage(),
      }),
      { eligible: true, reason: "eligible" }
    );

    // Visiting /download-app suppresses banner for 30 days
    const visitTime = dismissTime + 31 * 24 * 60 * 60 * 1000;
    markDownloadPageVisited(visitTime, {
      localStorage: local,
      sessionStorage: new MockStorage(),
    });
    assert.deepEqual(
      evaluateBannerEligibility({
        isAndroidMobile: true,
        pathname: "/dashboard",
        now: visitTime + 15 * 24 * 60 * 60 * 1000,
        localStorage: local,
        sessionStorage: new MockStorage(),
      }),
      { eligible: false, reason: "download_page_visited" }
    );
  });

  test("handles corrupted localStorage values and inaccessible storage gracefully", () => {
    const now = 1_800_000_000_000;
    assert.equal(parsePositiveTimestamp("not-a-number"), null);
    assert.equal(parsePositiveTimestamp("-500"), null);
    assert.equal(parsePositiveTimestamp("NaN"), null);

    const corruptedLocal = new MockStorage({
      [APP_PROMO_STORAGE_KEYS.dismissedUntil]: "corrupted_abc",
      [APP_PROMO_STORAGE_KEYS.lastShown]: "-999",
      [APP_PROMO_STORAGE_KEYS.downloadPageVisited]: "999999999999999999",
    });

    assert.deepEqual(
      evaluateBannerEligibility({
        isAndroidMobile: true,
        pathname: "/",
        now,
        localStorage: corruptedLocal,
        sessionStorage: new MockStorage(),
      }),
      { eligible: true, reason: "eligible" }
    );

    const throwing = new ThrowingStorage();
    assert.doesNotThrow(() => {
      markBannerDismissed(now, { localStorage: throwing, sessionStorage: throwing });
    });
    assert.deepEqual(
      evaluateBannerEligibility({
        isAndroidMobile: true,
        pathname: "/",
        now: now + 1000,
        localStorage: throwing,
        sessionStorage: throwing,
      }),
      { eligible: false, reason: "already_shown_in_session" }
    );
  });
});
