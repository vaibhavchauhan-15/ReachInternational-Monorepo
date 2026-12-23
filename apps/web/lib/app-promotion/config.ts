export const PLAY_STORE_PACKAGE_ID = "com.reachinternational.app" as const;

export const PLAY_STORE_APP_URL =
  `https://play.google.com/store/apps/details?id=${PLAY_STORE_PACKAGE_ID}` as const;

export const ANDROID_APP_INFO = {
  name: "Reach Ops",
  organization: "Reach International",
  packageId: PLAY_STORE_PACKAGE_ID,
  version: "1.6.1",
  playStoreUrl: PLAY_STORE_APP_URL,
  downloadPagePath: "/download-app",
  iconPath: "/images/mobile-app/app-icon.png",
} as const;

export const APP_PROMO_STORAGE_KEYS = {
  dismissedUntil: "reach_app_banner_dismissed_until",
  lastShown: "reach_app_banner_last_shown",
  downloadPageVisited: "reach_app_download_page_visited",
  sessionShown: "reach_app_banner_session_shown",
} as const;

export interface AppPromoFrequencyConfig {
  /** Minimum active foreground time before the banner becomes eligible (ms). */
  initialDelayMs: number;
  /** Minimum distinct route views before the banner becomes eligible. */
  minPageViews: number;
  /** Minimum interval between banner impressions (ms). Default: 7 days. */
  repeatCooldownMs: number;
  /** Suppression window after the user closes or clicks "Maybe later" (ms). Default: 30 days. */
  dismissSuppressionMs: number;
  /** Suppression window after the user visits /download-app (ms). Default: 30 days. */
  downloadPageSuppressionMs: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export const APP_PROMO_FREQUENCY: Readonly<AppPromoFrequencyConfig> = {
  initialDelayMs: 25_000,
  minPageViews: 2,
  repeatCooldownMs: 7 * DAY_MS,
  dismissSuppressionMs: 30 * DAY_MS,
  downloadPageSuppressionMs: 30 * DAY_MS,
};

/**
 * Routes where promotional app reminders must never interrupt critical workflows.
 */
export const APP_PROMO_EXCLUDED_PREFIXES: readonly string[] = [
  "/download-app",
  "/login",
  "/signup",
  "/forgot-password",
  "/reset-password",
  "/onboarding",
  "/delete-account",
  "/account-deletion-guide",
  "/request-a-quote",
  "/hiring/jobs/new",
  "/marketing/equipment/new",
  "/admin/sales/rfq/new",
];

export const APP_PROMO_EXCLUDED_PATTERNS: readonly RegExp[] = [
  /^\/careers\/[^/]+\/apply(?:\/|$)/,
  /^\/hiring\/jobs\/[^/]+\/edit(?:\/|$)/,
];

export interface AppScreenshotAsset {
  id: string;
  tabLabel: string;
  title: string;
  caption: string;
  src: string;
  width: number;
  height: number;
}

export const APP_PROMO_SCREENSHOTS: readonly AppScreenshotAsset[] = [
  {
    id: "operations",
    tabLabel: "Shift Logs",
    title: "Today's Shift Logs & Monitor",
    caption:
      "Track active, pending, unassigned, breakdown, and maintenance shifts with one-tap HMR entry.",
    src: "/images/mobile-app/screen-operations.png",
    width: 1080,
    height: 2400,
  },
  {
    id: "dashboard",
    tabLabel: "Dashboard",
    title: "Role-Based Fleet Analytics",
    caption:
      "Interactive shift outcome charts, breakdown tracking, and fleet deployment breakdowns.",
    src: "/images/mobile-app/screen-dashboard.png",
    width: 1080,
    height: 2400,
  },
  {
    id: "machines",
    tabLabel: "Fleet",
    title: "Machinery Directory & Status",
    caption:
      "Inspect hour meter readings, serial numbers, assigned clients, and active operator custody.",
    src: "/images/mobile-app/screen-machines.png",
    width: 1080,
    height: 2400,
  },
  {
    id: "running-logs",
    tabLabel: "Running Logs",
    title: "Daily Running Hours",
    caption:
      "Filter running hours by client, machine, or operator with shift remarks and timestamps.",
    src: "/images/mobile-app/screen-running-logs.png",
    width: 1080,
    height: 2400,
  },
  {
    id: "attendance",
    tabLabel: "Attendance",
    title: "Monthly Attendance Muster",
    caption:
      "Monitor scheduled, present, absent, half-day, and worked hour totals across field staff.",
    src: "/images/mobile-app/screen-attendance.png",
    width: 1080,
    height: 2400,
  },
];

export interface DownloadFaqItem {
  q: string;
  a: string;
}

export const DOWNLOAD_APP_FAQS: readonly DownloadFaqItem[] = [
  {
    q: "Is Reach Ops available for iPhone or iPad (iOS)?",
    a: "Right now, the native mobile application is published exclusively for Android devices on Google Play. iPhone, iPad, and desktop users enjoy the full responsive experience directly in this web application.",
  },
  {
    q: "How do I verify I am downloading the official Reach International app?",
    a: `Check that the Google Play URL and package identifier match ${PLAY_STORE_PACKAGE_ID}. We never distribute unofficial third-party APK links.`,
  },
  {
    q: "Do I need a separate account for the Android app?",
    a: "No. Use your existing Reach International account credentials. Your role permissions, assigned machines, and operational history stay synchronized across Android and web.",
  },
  {
    q: "Can I continue using the Reach web app instead?",
    a: "Yes. Installing the Android app is completely optional. You can return to the web application at any time without losing any features or data.",
  },
];
