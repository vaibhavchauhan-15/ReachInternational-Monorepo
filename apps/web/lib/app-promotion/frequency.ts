import {
  APP_PROMO_EXCLUDED_PATTERNS,
  APP_PROMO_EXCLUDED_PREFIXES,
  APP_PROMO_FREQUENCY,
  APP_PROMO_STORAGE_KEYS,
  type AppPromoFrequencyConfig,
} from "./config.ts";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

const memoryLocalFallback = new Map<string, string>();
const memorySessionFallback = new Map<string, string>();

export function createSafeStorageAdapter(
  kind: "local" | "session",
  explicit?: StorageLike | null
): StorageLike {
  const memoryMap = kind === "local" ? memoryLocalFallback : memorySessionFallback;

  return {
    getItem(key: string): string | null {
      if (explicit) {
        try {
          return explicit.getItem(key);
        } catch {
          return memoryMap.get(key) ?? null;
        }
      }

      if (typeof window === "undefined") {
        return memoryMap.get(key) ?? null;
      }

      try {
        const storage =
          kind === "local" ? window.localStorage : window.sessionStorage;
        return storage.getItem(key);
      } catch {
        // Storage blocked (e.g., private mode or iframe sandbox)
        return memoryMap.get(key) ?? null;
      }
    },

    setItem(key: string, value: string): void {
      if (explicit) {
        try {
          explicit.setItem(key, value);
          return;
        } catch {
          memoryMap.set(key, value);
          return;
        }
      }

      if (typeof window === "undefined") {
        memoryMap.set(key, value);
        return;
      }
      try {
        const storage =
          kind === "local" ? window.localStorage : window.sessionStorage;
        storage.setItem(key, value);
      } catch {
        memoryMap.set(key, value);
      }
    },

    removeItem(key: string): void {
      memoryMap.delete(key);
      if (explicit?.removeItem) {
        try {
          explicit.removeItem(key);
        } catch {
          // Ignore
        }
        return;
      }

      if (typeof window === "undefined") return;
      try {
        const storage =
          kind === "local" ? window.localStorage : window.sessionStorage;
        storage.removeItem(key);
      } catch {
        // Ignore
      }
    },
  };
}

export function resetMemoryPromotionFallbackForTests(): void {
  memoryLocalFallback.clear();
  memorySessionFallback.clear();
}

export function normalizeRoutePath(pathname: string | null | undefined): string {
  if (!pathname) return "/";
  const base = pathname.split("?")[0]?.split("#")[0] || "/";
  if (base.length > 1) {
    return base.replace(/\/+$/, "") || "/";
  }
  return base;
}

export function isBannerExcludedRoute(pathname: string | null | undefined): boolean {
  const clean = normalizeRoutePath(pathname);

  if (
    APP_PROMO_EXCLUDED_PREFIXES.some(
      (prefix) => clean === prefix || clean.startsWith(`${prefix}/`)
    )
  ) {
    return true;
  }

  return APP_PROMO_EXCLUDED_PATTERNS.some((pattern) => pattern.test(clean));
}

/**
 * Parses a positive Unix epoch timestamp safely, rejecting NaN, negative, zero,
 * or absurd far-future values from corrupted storage.
 */
export function parsePositiveTimestamp(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value <= 0) return null;
  // Sanity ceiling: year 2100
  if (value > 4_102_444_800_000) return null;
  return value;
}

export type BannerSuppressionReason =
  | "eligible"
  | "unsupported_device"
  | "excluded_route"
  | "already_shown_in_session"
  | "dismissed"
  | "download_page_visited"
  | "repeat_cooldown";

export interface BannerEligibilityResult {
  eligible: boolean;
  reason: BannerSuppressionReason;
}

export interface EvaluateBannerEligibilityParams {
  isAndroidMobile: boolean;
  pathname: string | null | undefined;
  now?: number;
  localStorage?: StorageLike | null;
  sessionStorage?: StorageLike | null;
  config?: AppPromoFrequencyConfig;
}

export function evaluateBannerEligibility({
  isAndroidMobile,
  pathname,
  now = Date.now(),
  localStorage: customLocal,
  sessionStorage: customSession,
  config = APP_PROMO_FREQUENCY,
}: EvaluateBannerEligibilityParams): BannerEligibilityResult {
  if (!isAndroidMobile) {
    return { eligible: false, reason: "unsupported_device" };
  }

  if (isBannerExcludedRoute(pathname)) {
    return { eligible: false, reason: "excluded_route" };
  }

  const localStore = createSafeStorageAdapter("local", customLocal);
  const sessionStore = createSafeStorageAdapter("session", customSession);

  if (sessionStore.getItem(APP_PROMO_STORAGE_KEYS.sessionShown) === "1") {
    return { eligible: false, reason: "already_shown_in_session" };
  }

  const dismissedUntil = parsePositiveTimestamp(
    localStore.getItem(APP_PROMO_STORAGE_KEYS.dismissedUntil)
  );
  if (dismissedUntil !== null && dismissedUntil > now) {
    return { eligible: false, reason: "dismissed" };
  }

  const downloadVisitedAt = parsePositiveTimestamp(
    localStore.getItem(APP_PROMO_STORAGE_KEYS.downloadPageVisited)
  );
  if (
    downloadVisitedAt !== null &&
    downloadVisitedAt <= now &&
    now - downloadVisitedAt < config.downloadPageSuppressionMs
  ) {
    return { eligible: false, reason: "download_page_visited" };
  }

  const lastShownAt = parsePositiveTimestamp(
    localStore.getItem(APP_PROMO_STORAGE_KEYS.lastShown)
  );
  if (
    lastShownAt !== null &&
    lastShownAt <= now &&
    now - lastShownAt < config.repeatCooldownMs
  ) {
    return { eligible: false, reason: "repeat_cooldown" };
  }

  return { eligible: true, reason: "eligible" };
}

export function markBannerShown(
  now = Date.now(),
  storages?: { localStorage?: StorageLike | null; sessionStorage?: StorageLike | null }
): void {
  const localStore = createSafeStorageAdapter("local", storages?.localStorage);
  const sessionStore = createSafeStorageAdapter("session", storages?.sessionStorage);

  localStore.setItem(APP_PROMO_STORAGE_KEYS.lastShown, String(now));
  sessionStore.setItem(APP_PROMO_STORAGE_KEYS.sessionShown, "1");
}

export function markBannerDismissed(
  now = Date.now(),
  storages?: { localStorage?: StorageLike | null; sessionStorage?: StorageLike | null },
  config: AppPromoFrequencyConfig = APP_PROMO_FREQUENCY
): void {
  const localStore = createSafeStorageAdapter("local", storages?.localStorage);
  const sessionStore = createSafeStorageAdapter("session", storages?.sessionStorage);

  const suppressedUntil = now + config.dismissSuppressionMs;
  localStore.setItem(APP_PROMO_STORAGE_KEYS.dismissedUntil, String(suppressedUntil));
  sessionStore.setItem(APP_PROMO_STORAGE_KEYS.sessionShown, "1");
}

export function markDownloadPageVisited(
  now = Date.now(),
  storages?: { localStorage?: StorageLike | null; sessionStorage?: StorageLike | null }
): void {
  const localStore = createSafeStorageAdapter("local", storages?.localStorage);
  const sessionStore = createSafeStorageAdapter("session", storages?.sessionStorage);

  localStore.setItem(APP_PROMO_STORAGE_KEYS.downloadPageVisited, String(now));
  sessionStore.setItem(APP_PROMO_STORAGE_KEYS.sessionShown, "1");
}

export function hasUnresolvedCookieConsent(customLocal?: StorageLike | null): boolean {
  if (typeof window === "undefined" && !customLocal) return false;
  try {
    const raw = customLocal
      ? customLocal.getItem("cookie-consent")
      : window.localStorage.getItem("cookie-consent");
    return !raw;
  } catch {
    // If localStorage is blocked, do not block the app banner indefinitely
    return false;
  }
}
