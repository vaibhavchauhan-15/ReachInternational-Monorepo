"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { ArrowRight, X } from "lucide-react";
import {
  trackAppBannerClicked,
  trackAppBannerDismissed,
  trackAppBannerImpression,
} from "@/lib/app-promotion/analytics";
import {
  ANDROID_APP_INFO,
  APP_PROMO_FREQUENCY,
} from "@/lib/app-promotion/config";
import { isEligibleAndroidMobileDevice } from "@/lib/app-promotion/device";
import {
  createSafeStorageAdapter,
  evaluateBannerEligibility,
  hasUnresolvedCookieConsent,
  isBannerExcludedRoute,
  markBannerDismissed,
  markBannerShown,
  normalizeRoutePath,
} from "@/lib/app-promotion/frequency";
import { haptics } from "@/lib/haptics";

const SESSION_VISITED_PATHS_KEY = "reach_app_promo_session_paths";
const COOKIE_CONSENT_EVENT = "reachinternational-cookie-consent-change";
const subscribeNoop = () => () => {};
const getServerEligibleSnapshot = () => false;

function readSessionVisitedPaths(): string[] {
  const sessionStore = createSafeStorageAdapter("session");
  try {
    const raw = sessionStore.getItem(SESSION_VISITED_PATHS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    return [];
  }
}

function recordSessionVisitedPath(pathname: string): number {
  const normalized = normalizeRoutePath(pathname);
  const existing = readSessionVisitedPaths();
  if (!existing.includes(normalized)) {
    const updated = [...existing, normalized].slice(-20);
    const sessionStore = createSafeStorageAdapter("session");
    try {
      sessionStore.setItem(SESSION_VISITED_PATHS_KEY, JSON.stringify(updated));
    } catch {
      // Safe fallback handled by adapter
    }
    return updated.length;
  }
  return existing.length;
}

function isAnyModalOrEditableActive(): boolean {
  if (typeof document === "undefined") return false;

  if (document.documentElement.hasAttribute("data-nav-hidden")) {
    return true;
  }

  const openDialog = document.querySelector(
    '[role="dialog"][aria-modal="true"], dialog[open]'
  );
  if (openDialog) {
    return true;
  }

  const active = document.activeElement;
  if (active instanceof HTMLElement) {
    const tag = active.tagName;
    if (
      tag === "INPUT" ||
      tag === "TEXTAREA" ||
      tag === "SELECT" ||
      active.isContentEditable
    ) {
      return true;
    }
  }

  return false;
}

function measureBottomChromeHeight(): number {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return 0;
  }

  const candidates = document.querySelectorAll<HTMLElement>(
    '[data-mobile-chrome-nav="true"], [data-sticky-bottom-bar="true"]'
  );

  let maxVisibleHeight = 0;
  candidates.forEach((el) => {
    const style = window.getComputedStyle(el);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      style.opacity === "0"
    ) {
      return;
    }
    const rect = el.getBoundingClientRect();
    if (rect.height > 0 && rect.top < window.innerHeight + 2) {
      maxVisibleHeight = Math.max(maxVisibleHeight, Math.ceil(rect.height));
    }
  });

  return maxVisibleHeight;
}

export function AndroidAppBanner() {
  const pathname = usePathname() || "/";
  const isEligibleDevice = useSyncExternalStore(
    subscribeNoop,
    isEligibleAndroidMobileDevice,
    getServerEligibleSnapshot
  );
  const [isOpen, setIsOpen] = useState(false);
  const [isObstructed, setIsObstructed] = useState(false);
  const [bottomClearancePx, setBottomClearancePx] = useState(12);

  const accumulatedActiveMsRef = useRef(0);
  const lastTickRef = useRef<number | null>(null);
  const hasRecordedImpressionRef = useRef(false);
  const isOpenRef = useRef(false);
  const pathnameRef = useRef(pathname);

  useEffect(() => {
    isOpenRef.current = isOpen;
  }, [isOpen]);

  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  const tryOpenBanner = useCallback(
    (triggerReason: "engagement_timer" | "page_views") => {
      if (!isEligibleDevice || isOpenRef.current) return;

      const currentPath = pathnameRef.current;
      if (hasUnresolvedCookieConsent()) return;

      const { eligible } = evaluateBannerEligibility({
        isAndroidMobile: true,
        pathname: currentPath,
      });
      if (!eligible) return;

      setIsObstructed(isAnyModalOrEditableActive());
      setIsOpen(true);

      if (!hasRecordedImpressionRef.current) {
        hasRecordedImpressionRef.current = true;
        markBannerShown();
        trackAppBannerImpression(currentPath, triggerReason);
      }
    },
    [isEligibleDevice]
  );

  // Immediately close banner if route transitions onto an excluded workflow or /download-app.
  useEffect(() => {
    if (isBannerExcludedRoute(pathname)) {
      if (isOpenRef.current) {
        setIsOpen(false);
      }
      return;
    }

    if (!isEligibleDevice) return;

    const visitedCount = recordSessionVisitedPath(pathname);
    if (visitedCount >= APP_PROMO_FREQUENCY.minPageViews) {
      tryOpenBanner("page_views");
    }
  }, [isEligibleDevice, pathname, tryOpenBanner]);

  // Foreground engagement timer (25s default) + cookie-consent resolution listener.
  useEffect(() => {
    if (!isEligibleDevice || isOpen) return;
    if (isBannerExcludedRoute(pathname)) return;

    const { eligible } = evaluateBannerEligibility({
      isAndroidMobile: true,
      pathname,
    });
    if (!eligible) return;

    lastTickRef.current =
      document.visibilityState === "visible" ? Date.now() : null;

    const checkTrigger = () => {
      if (document.visibilityState === "visible" && lastTickRef.current !== null) {
        const now = Date.now();
        accumulatedActiveMsRef.current += now - lastTickRef.current;
        lastTickRef.current = now;
      }

      if (hasUnresolvedCookieConsent()) return;

      const visitedCount = readSessionVisitedPaths().length;
      if (visitedCount >= APP_PROMO_FREQUENCY.minPageViews) {
        tryOpenBanner("page_views");
        return;
      }

      if (accumulatedActiveMsRef.current >= APP_PROMO_FREQUENCY.initialDelayMs) {
        tryOpenBanner("engagement_timer");
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        lastTickRef.current = Date.now();
        checkTrigger();
      } else if (lastTickRef.current !== null) {
        accumulatedActiveMsRef.current += Date.now() - lastTickRef.current;
        lastTickRef.current = null;
      }
    };

    const handleConsentChange = () => {
      checkTrigger();
    };

    const intervalId = window.setInterval(checkTrigger, 1000);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener(COOKIE_CONSENT_EVENT, handleConsentChange);
    window.addEventListener("storage", handleConsentChange);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener(COOKIE_CONSENT_EVENT, handleConsentChange);
      window.removeEventListener("storage", handleConsentChange);
    };
  }, [isEligibleDevice, isOpen, pathname, tryOpenBanner]);

  // Monitor modal dialogs, soft-keyboard input focus, and fixed bottom navigation bars.
  useEffect(() => {
    if (!isOpen) return;

    const updateLayoutMetrics = () => {
      setIsObstructed(isAnyModalOrEditableActive());
      const bottomBarHeight = measureBottomChromeHeight();
      setBottomClearancePx(bottomBarHeight > 0 ? bottomBarHeight + 10 : 12);
    };

    updateLayoutMetrics();

    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(updateLayoutMetrics)
        : null;

    const attachBottomBarObservers = () => {
      if (!resizeObserver) return;
      resizeObserver.disconnect();
      document
        .querySelectorAll<HTMLElement>(
          '[data-mobile-chrome-nav="true"], [data-sticky-bottom-bar="true"]'
        )
        .forEach((el) => resizeObserver.observe(el));
    };

    attachBottomBarObservers();

    const mutationObserver = new MutationObserver(() => {
      attachBottomBarObservers();
      updateLayoutMetrics();
    });

    mutationObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-nav-hidden", "data-mobile-chrome"],
    });
    mutationObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["open", "aria-modal", "role", "class", "style"],
    });

    window.addEventListener("resize", updateLayoutMetrics);
    document.addEventListener("focusin", updateLayoutMetrics);
    document.addEventListener("focusout", updateLayoutMetrics);

    return () => {
      resizeObserver?.disconnect();
      mutationObserver.disconnect();
      window.removeEventListener("resize", updateLayoutMetrics);
      document.removeEventListener("focusin", updateLayoutMetrics);
      document.removeEventListener("focusout", updateLayoutMetrics);
    };
  }, [isOpen, pathname]);

  const handleDismiss = useCallback(
    (method: "close_button" | "maybe_later" | "escape") => {
      haptics.tap();
      markBannerDismissed();
      trackAppBannerDismissed(pathnameRef.current, method);
      setIsOpen(false);
    },
    []
  );

  // Support keyboard Escape dismissal when banner is active and focusable.
  useEffect(() => {
    if (!isOpen || isObstructed) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        handleDismiss("escape");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleDismiss, isObstructed, isOpen]);

  const handleExploreClick = useCallback(() => {
    haptics.confirm();
    trackAppBannerClicked(pathnameRef.current);
    setIsOpen(false);
  }, []);

  if (!isEligibleDevice || !isOpen || isObstructed || isBannerExcludedRoute(pathname)) {
    return null;
  }

  return (
    <aside
      role="region"
      aria-label={`${ANDROID_APP_INFO.name} Android app reminder`}
      data-testid="android-app-banner"
      style={{
        bottom: `calc(${bottomClearancePx}px + env(safe-area-inset-bottom, 0px))`,
      }}
      className="fixed left-3 right-3 z-[55] mx-auto max-w-[460px] pointer-events-auto animate-in fade-in-0 slide-in-from-bottom-3 duration-200 motion-reduce:animate-none motion-reduce:transition-none"
    >
      <div className="relative rounded-xl border border-border bg-card/95 backdrop-blur-md p-3.5 shadow-[0_8px_28px_rgba(0,0,0,0.12)] dark:shadow-[0_12px_32px_rgba(0,0,0,0.48)]">
        <div className="flex items-start gap-3">
          <div className="shrink-0 rounded-[10px] border border-border bg-background p-0.5 shadow-xs">
            <Image
              src={ANDROID_APP_INFO.iconPath}
              alt={`${ANDROID_APP_INFO.name} Android app icon`}
              width={44}
              height={44}
              className="h-11 w-11 rounded-[8px] object-cover"
            />
          </div>

          <div className="min-w-0 flex-1 pr-7">
            <div className="mb-1 flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-[#0369a1] dark:bg-sky-950/60 dark:text-[#38bdf8]">
                Android App
              </span>
              <span className="text-[11px] font-medium text-muted-foreground">
                Google Play
              </span>
            </div>

            <p className="text-sm font-semibold leading-snug tracking-tight text-foreground">
              Manage operations on the go
            </p>
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
              Access shifts, machines, and field updates with the official{" "}
              <span className="font-medium text-foreground">
                {ANDROID_APP_INFO.name}
              </span>{" "}
              app.
            </p>
          </div>

          <button
            type="button"
            onClick={() => handleDismiss("close_button")}
            aria-label="Dismiss Android app reminder"
            data-testid="android-banner-close"
            className="absolute right-1.5 top-1.5 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-3 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => handleDismiss("maybe_later")}
            data-testid="android-banner-dismiss"
            className="inline-flex min-h-[44px] items-center justify-center rounded-lg px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Maybe later
          </button>

          <Link
            href={ANDROID_APP_INFO.downloadPagePath}
            onClick={handleExploreClick}
            data-testid="android-banner-cta"
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-[#171717] px-4 text-xs font-medium text-white transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-[#ededed] dark:text-[#0a0a0a]"
          >
            <span>Explore App</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </aside>
  );
}
