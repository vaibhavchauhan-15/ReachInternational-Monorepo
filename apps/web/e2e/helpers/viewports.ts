import { expect, type Page } from "@playwright/test";

export interface QaViewport {
  name: string;
  tier: "mobile" | "tablet" | "desktop";
  width: number;
  height: number;
}

export const QA_VIEWPORTS: readonly QaViewport[] = [
  { name: "small-mobile", tier: "mobile", width: 320, height: 568 },
  { name: "standard-mobile", tier: "mobile", width: 375, height: 812 },
  { name: "large-mobile", tier: "mobile", width: 430, height: 932 },
  { name: "tablet-portrait", tier: "tablet", width: 768, height: 1024 },
  { name: "tablet-landscape", tier: "tablet", width: 1024, height: 768 },
  { name: "laptop", tier: "desktop", width: 1366, height: 768 },
  { name: "desktop", tier: "desktop", width: 1440, height: 900 },
  { name: "large-desktop", tier: "desktop", width: 1920, height: 1080 },
];

export interface ErrorMonitor {
  pageErrors: string[];
  consoleErrors: string[];
  serverErrors: string[];
  assertClean: (contextLabel: string) => void;
}

const HARMLESS_CONSOLE_FILTERS = [
  "Download the React DevTools",
  "WebPush",
  "push subscription",
];

export function attachErrorMonitors(page: Page): ErrorMonitor {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const serverErrors: string[] = [];

  page.on("pageerror", (err) => {
    pageErrors.push(err.message);
  });

  page.on("console", (msg) => {
    if (msg.type() === "error") {
      const text = msg.text();
      if (!HARMLESS_CONSOLE_FILTERS.some((f) => text.includes(f))) {
        consoleErrors.push(text);
      }
    }
  });

  page.on("response", (res) => {
    if (res.status() >= 500) {
      serverErrors.push(`${res.status()} ${res.url()}`);
    }
  });

  return {
    pageErrors,
    consoleErrors,
    serverErrors,
    assertClean(contextLabel: string) {
      expect(
        pageErrors,
        `[${contextLabel}] Uncaught pageerror(s): ${pageErrors.join(" | ")}`
      ).toEqual([]);
      expect(
        serverErrors,
        `[${contextLabel}] HTTP 5xx response(s): ${serverErrors.join(" | ")}`
      ).toEqual([]);
    },
  };
}

export async function assertNoHorizontalOverflow(page: Page, label: string) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));

  expect(
    metrics.scrollWidth,
    `[${label}] Horizontal overflow detected: scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`
  ).toBeLessThanOrEqual(metrics.innerWidth + 1);
}

export async function assertThemeApplied(page: Page, theme: "light" | "dark", label: string) {
  const isDark = await page.evaluate(() => document.documentElement.classList.contains("dark"));
  expect(
    isDark,
    `[${label}] Expected ${theme} mode on <html>, got dark=${isDark}`
  ).toBe(theme === "dark");
}
