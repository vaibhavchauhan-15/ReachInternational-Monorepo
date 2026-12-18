"use client";

import { trackEvent } from "@/lib/analytics";
import { ANDROID_APP_INFO } from "./config";
import { detectDeviceCategory } from "./device";

export type AppPromoEventName =
  | "app_banner_impression"
  | "app_banner_dismissed"
  | "app_banner_clicked"
  | "app_download_page_view"
  | "app_playstore_clicked";

function buildBaseMetadata(sourcePage?: string) {
  const resolvedPage =
    sourcePage ||
    (typeof window !== "undefined" ? window.location.pathname : "unknown");

  return {
    app_name: ANDROID_APP_INFO.name,
    package_id: ANDROID_APP_INFO.packageId,
    device_type: detectDeviceCategory(),
    source_page: resolvedPage,
    timestamp: new Date().toISOString(),
  };
}

export function trackAppBannerImpression(
  sourcePage: string,
  triggerReason: "engagement_timer" | "page_views"
): void {
  trackEvent("app_banner_impression", {
    ...buildBaseMetadata(sourcePage),
    trigger_reason: triggerReason,
  });
}

export function trackAppBannerDismissed(
  sourcePage: string,
  dismissMethod: "close_button" | "maybe_later" | "escape"
): void {
  trackEvent("app_banner_dismissed", {
    ...buildBaseMetadata(sourcePage),
    dismiss_method: dismissMethod,
  });
}

export function trackAppBannerClicked(sourcePage: string): void {
  trackEvent("app_banner_clicked", {
    ...buildBaseMetadata(sourcePage),
    destination_path: ANDROID_APP_INFO.downloadPagePath,
  });
}

export function trackAppDownloadPageView(sourcePage = "/download-app"): void {
  trackEvent("app_download_page_view", {
    ...buildBaseMetadata(sourcePage),
  });
}

export function trackAppPlayStoreClicked(
  ctaLocation: "hero" | "bottom_cta" | "install_guide" | "copy_link"
): void {
  trackEvent("app_playstore_clicked", {
    ...buildBaseMetadata("/download-app"),
    cta_location: ctaLocation,
    destination_url: ANDROID_APP_INFO.playStoreUrl,
  });
}
