export interface DeviceSignals {
  userAgent: string;
  uaDataPlatform?: string;
  uaDataMobile?: boolean;
  maxTouchPoints: number;
  hasCoarsePointer: boolean;
  hasTouchEvent: boolean;
  screenWidth: number;
  screenHeight: number;
  viewportWidth?: number;
  isStandalone: boolean;
  isReactNativeWebView: boolean;
}

export type DeviceCategory =
  | "android_mobile"
  | "android_tablet"
  | "ios_mobile"
  | "desktop"
  | "other";

const BOT_UA_PATTERN =
  /bot|crawl|spider|slurp|googlebot|bingbot|duckduckbot|baiduspider|yandex|lighthouse|headlesschrome/i;
const NON_ANDROID_PLATFORM_PATTERN =
  /iPhone|iPad|iPod|Windows NT|Macintosh|Mac OS X|CrOS/i;
const ANDROID_TABLET_UA_PATTERN =
  /\b(Tablet|PlayBook|Kindle|Silk|SM-T\d+|Nexus (?:7|9|10)|Lenovo Tab|iPad)\b/i;

type NavigatorWithUAData = Navigator & {
  userAgentData?: {
    mobile?: boolean;
    platform?: string;
  };
  standalone?: boolean;
};

type WindowWithRN = Window & {
  ReactNativeWebView?: unknown;
};

/**
 * Safely gathers client-only browser signals. Returns null on SSR.
 */
export function collectBrowserDeviceSignals(): DeviceSignals | null {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return null;
  }

  const nav = navigator as NavigatorWithUAData;
  const win = window as WindowWithRN;

  let hasCoarsePointer = false;
  let isDisplayStandalone = false;
  try {
    if (typeof window.matchMedia === "function") {
      hasCoarsePointer = window.matchMedia("(pointer: coarse)").matches;
      isDisplayStandalone = window.matchMedia("(display-mode: standalone)").matches;
    }
  } catch {
    // Ignore restricted matchMedia environments
  }

  const screenWidth =
    typeof window.screen?.width === "number" && Number.isFinite(window.screen.width)
      ? window.screen.width
      : 0;
  const screenHeight =
    typeof window.screen?.height === "number" && Number.isFinite(window.screen.height)
      ? window.screen.height
      : 0;
  const viewportWidth =
    typeof window.innerWidth === "number" && Number.isFinite(window.innerWidth)
      ? window.innerWidth
      : undefined;

  return {
    userAgent: typeof nav.userAgent === "string" ? nav.userAgent : "",
    uaDataPlatform:
      typeof nav.userAgentData?.platform === "string"
        ? nav.userAgentData.platform
        : undefined,
    uaDataMobile:
      typeof nav.userAgentData?.mobile === "boolean"
        ? nav.userAgentData.mobile
        : undefined,
    maxTouchPoints:
      typeof nav.maxTouchPoints === "number" && Number.isFinite(nav.maxTouchPoints)
        ? nav.maxTouchPoints
        : 0,
    hasCoarsePointer,
    hasTouchEvent: "ontouchstart" in window,
    screenWidth,
    screenHeight,
    viewportWidth,
    isStandalone: Boolean(isDisplayStandalone || nav.standalone === true),
    isReactNativeWebView: Boolean(win.ReactNativeWebView),
  };
}

/**
 * Determines whether the visitor is on an Android mobile phone browser
 * (excluding desktop browsers, iOS devices, Android tablets, and standalone PWAs).
 */
export function isEligibleAndroidMobileDevice(
  signals?: DeviceSignals | null
): boolean {
  const resolved = signals === undefined ? collectBrowserDeviceSignals() : signals;
  if (!resolved) return false;

  if (resolved.isStandalone || resolved.isReactNativeWebView) {
    return false;
  }

  const ua = resolved.userAgent || "";
  if (!ua || BOT_UA_PATTERN.test(ua)) {
    return false;
  }

  if (NON_ANDROID_PLATFORM_PATTERN.test(ua)) {
    return false;
  }

  const hasExplicitAndroidUA = /\bAndroid\b/i.test(ua);
  const isAndroidUA =
    hasExplicitAndroidUA || resolved.uaDataPlatform?.toLowerCase() === "android";
  if (!isAndroidUA) {
    return false;
  }

  if (
    resolved.uaDataPlatform &&
    resolved.uaDataPlatform.trim() !== "" &&
    resolved.uaDataPlatform.toLowerCase() !== "android" &&
    !hasExplicitAndroidUA
  ) {
    return false;
  }

  if (ANDROID_TABLET_UA_PATTERN.test(ua)) {
    return false;
  }

  // Chromium Client Hints explicitly marks Android tablets with platform "Android" + mobile: false.
  // Do not reject when host desktop Chromium leaks uaDataMobile: false during mobile UA emulation.
  if (
    resolved.uaDataPlatform?.toLowerCase() === "android" &&
    resolved.uaDataMobile === false
  ) {
    return false;
  }

  // Standard Android phone browsers (Chrome, Firefox, Edge, Samsung Internet) include "Mobile".
  // Android tablets intentionally omit "Mobile" from the UA string.
  const hasMobileSignal = resolved.uaDataMobile === true || /\bMobile\b/i.test(ua);
  if (!hasMobileSignal) {
    return false;
  }

  // Exclude tablet-sized logical screens (>= 600px) while allowing mobile DevTools/emulation viewports (< 600px)
  if (typeof resolved.viewportWidth === "number" && resolved.viewportWidth > 0) {
    if (resolved.viewportWidth >= 600) {
      return false;
    }
  } else if (resolved.screenWidth > 0 && resolved.screenHeight > 0) {
    const shortestCssEdge = Math.min(resolved.screenWidth, resolved.screenHeight);
    if (shortestCssEdge >= 600) {
      return false;
    }
  }

  // Require touch/coarse-pointer support so desktop UA overrides without touch emulation do not match
  const hasTouchSupport =
    resolved.maxTouchPoints > 0 || resolved.hasCoarsePointer || resolved.hasTouchEvent;
  if (!hasTouchSupport) {
    return false;
  }

  return true;
}

export function detectDeviceCategory(signals?: DeviceSignals | null): DeviceCategory {
  const resolved = signals === undefined ? collectBrowserDeviceSignals() : signals;
  if (!resolved) return "other";

  if (isEligibleAndroidMobileDevice(resolved)) {
    return "android_mobile";
  }

  const ua = resolved.userAgent || "";
  if (/\bAndroid\b/i.test(ua) || resolved.uaDataPlatform?.toLowerCase() === "android") {
    return "android_tablet";
  }
  if (/iPhone|iPad|iPod/i.test(ua)) {
    return "ios_mobile";
  }
  if (/Windows NT|Macintosh|Mac OS X|CrOS|X11|Linux/i.test(ua)) {
    return "desktop";
  }
  return "other";
}
