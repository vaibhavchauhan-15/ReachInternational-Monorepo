"use client";

import React, { createContext, useContext, useEffect, useRef, useSyncExternalStore } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { breakpointsNumeric } from "@reachinternational/design-tokens";
import { formatChartHours, formatChartNumber } from "@reachinternational/utils";
import type { DashboardChartTone, DashboardTimeframe } from "@reachinternational/types";

/**
 * Semantic chart stroke/fill colors mapped strictly to Geist CSS variables.
 * Uses deep accessible stops in light mode (`>= 3:1` against `#ffffff`)
 * and high-luminance stops in dark mode (`>= 5:1` against `#171717`).
 */
export const CHART_TONE_COLOR: Record<DashboardChartTone, string> = {
  primary: "var(--color-primary)",
  success: "var(--color-success-deep)",
  warning: "var(--color-priority-high)",
  error: "var(--color-error)",
  info: "var(--color-link)",
  violet: "var(--color-violet)",
  neutral: "var(--color-priority-low)",
};

/** WCAG AA (>= 4.5:1) muted text color for chart axes & labels across light/dark themes */
export const CHART_AXIS_COLOR = "var(--color-priority-low)";
export const CHART_LABEL_COLOR = "var(--color-body)";

export const CHART_TONE_BADGE_CLASS: Record<DashboardChartTone, string> = {
  primary:
    "bg-sky-50 text-sky-900 border-sky-200/90 dark:bg-sky-500/15 dark:text-sky-200 dark:border-sky-400/35",
  success:
    "bg-emerald-50 text-emerald-900 border-emerald-200/90 dark:bg-emerald-500/15 dark:text-emerald-200 dark:border-emerald-400/35",
  warning:
    "bg-amber-50 text-amber-900 border-amber-200/90 dark:bg-amber-500/15 dark:text-amber-200 dark:border-amber-400/35",
  error:
    "bg-rose-50 text-rose-900 border-rose-200/90 dark:bg-rose-500/15 dark:text-rose-200 dark:border-rose-400/35",
  info:
    "bg-blue-50 text-blue-900 border-blue-200/90 dark:bg-blue-500/15 dark:text-blue-200 dark:border-blue-400/35",
  violet:
    "bg-violet-50 text-violet-900 border-violet-200/90 dark:bg-violet-500/15 dark:text-violet-200 dark:border-violet-400/35",
  neutral:
    "bg-neutral-100 text-neutral-800 border-neutral-300/90 dark:bg-neutral-800/90 dark:text-neutral-200 dark:border-neutral-600/75",
};

export const CHART_TONE_DOT_CLASS: Record<DashboardChartTone, string> = {
  primary: "bg-sky-600 dark:bg-sky-400",
  success: "bg-emerald-600 dark:bg-emerald-400",
  warning: "bg-amber-600 dark:bg-amber-400",
  error: "bg-rose-600 dark:bg-rose-400",
  info: "bg-blue-600 dark:bg-blue-400",
  violet: "bg-violet-600 dark:bg-violet-400",
  neutral: "bg-neutral-500 dark:bg-neutral-400",
};

const emptySubscribe = () => () => {};

export function useChartMounted(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
}

const COMPACT_QUERY = `(max-width: ${breakpointsNumeric.sm - 1}px)`;

function subscribeCompactViewport(callback: () => void) {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  const mql = window.matchMedia(COMPACT_QUERY);
  mql.addEventListener("change", callback);
  return () => mql.removeEventListener("change", callback);
}

export function useIsCompactViewport(): boolean {
  return useSyncExternalStore(
    subscribeCompactViewport,
    () =>
      typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia(COMPACT_QUERY).matches
        : false,
    () => false
  );
}

export const AnalyticsTimeframeContext = createContext<DashboardTimeframe>("month");

export function useAnalyticsTimeframe(): DashboardTimeframe {
  return useContext(AnalyticsTimeframeContext);
}

export function getTimeframeEmptyHint(timeframe: DashboardTimeframe): string {
  switch (timeframe) {
    case "1d":
      return "today (1D)";
    case "week":
      return "the last 7 days";
    case "year":
      return "the last 12 months";
    case "month":
    default:
      return "the last 30 days";
  }
}

export function getTimeframeUnitSuffix(timeframe: DashboardTimeframe): string {
  switch (timeframe) {
    case "1d":
      return "today";
    case "week":
      return "7d";
    case "year":
      return "12m";
    case "month":
    default:
      return "30d";
  }
}

export function ChartTransitionContainer({
  transitionKey,
  children,
  className = "",
}: {
  transitionKey: string;
  children: React.ReactNode;
  className?: string;
}) {
  const shouldReduceMotion = useReducedMotion();

  if (shouldReduceMotion) {
    return <div className={`w-full ${className}`}>{children}</div>;
  }

  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={transitionKey}
        initial={{ opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -3 }}
        transition={{ duration: 0.16, ease: [0.32, 0.72, 0, 1] }}
        className={`w-full ${className}`}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}

const DECIMAL_FORMATTERS = new Map<number, Intl.NumberFormat>();

function getDecimalFormatter(decimals: number): Intl.NumberFormat {
  let formatter = DECIMAL_FORMATTERS.get(decimals);
  if (!formatter) {
    formatter = new Intl.NumberFormat("en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
    DECIMAL_FORMATTERS.set(decimals, formatter);
  }
  return formatter;
}

const WEB_CHART_TICKER_SUBS = new Set<(now: number) => void>();
let webChartTickerRafId = 0;
let webChartTickerLastCommit = 0;

function stepWebChartTicker(now: number) {
  webChartTickerRafId = 0;
  if (WEB_CHART_TICKER_SUBS.size === 0) return;

  if (webChartTickerLastCommit === 0 || now - webChartTickerLastCommit >= 32) {
    webChartTickerLastCommit = now;
    const subs = Array.from(WEB_CHART_TICKER_SUBS);
    for (let i = 0; i < subs.length; i++) {
      subs[i](now);
    }
  }

  if (WEB_CHART_TICKER_SUBS.size > 0 && webChartTickerRafId === 0) {
    webChartTickerRafId = window.requestAnimationFrame(stepWebChartTicker);
  }
}

function subscribeWebChartTicker(cb: (now: number) => void): () => void {
  WEB_CHART_TICKER_SUBS.add(cb);
  if (webChartTickerRafId === 0 && typeof window !== "undefined") {
    webChartTickerRafId = window.requestAnimationFrame(stepWebChartTicker);
  }
  return () => {
    WEB_CHART_TICKER_SUBS.delete(cb);
    if (
      WEB_CHART_TICKER_SUBS.size === 0 &&
      webChartTickerRafId !== 0 &&
      typeof window !== "undefined"
    ) {
      window.cancelAnimationFrame(webChartTickerRafId);
      webChartTickerRafId = 0;
      webChartTickerLastCommit = 0;
    }
  };
}

function formatAnimatedChartValue(
  shown: number,
  target: number,
  isDone: boolean,
  decimals: number,
  isHours: boolean,
  suffix: string
): string {
  if (isDone) {
    return isHours
      ? formatChartHours(target)
      : `${formatChartNumber(target, decimals)}${suffix}`;
  }
  if (decimals > 0) {
    const fixed = getDecimalFormatter(decimals).format(
      Number(shown.toFixed(decimals))
    );
    return `${fixed}${isHours ? " h" : suffix}`;
  }
  return `${formatChartNumber(Math.round(shown), 0)}${suffix}`;
}

export function AnimatedChartNumber({
  value,
  decimals = 0,
  suffix = "",
  isHours = false,
  durationMs = 540,
  delayMs = 0,
  className = "",
}: {
  value: number;
  decimals?: number;
  suffix?: string;
  isHours?: boolean;
  durationMs?: number;
  delayMs?: number;
  className?: string;
}) {
  const shouldReduceMotion = Boolean(useReducedMotion());
  const spanRef = useRef<HTMLSpanElement | null>(null);
  const shouldAnimate =
    Number.isFinite(value) && value !== 0 && !shouldReduceMotion;
  const finalText = formatAnimatedChartValue(
    value,
    value,
    true,
    decimals,
    isHours,
    suffix
  );
  const initialText = shouldAnimate
    ? formatAnimatedChartValue(0, value, false, decimals, isHours, suffix)
    : finalText;

  useEffect(() => {
    const el = spanRef.current;
    if (!el) return;

    if (!shouldAnimate) {
      if (el.textContent !== finalText) {
        el.textContent = finalText;
      }
      return;
    }

    let startTime: number | null = null;
    let lastShown: number | null = null;
    if (el.textContent !== initialText) {
      el.textContent = initialText;
    }

    const unsubscribe = subscribeWebChartTicker((now) => {
      if (startTime === null) {
        startTime = now + delayMs;
      }
      if (now < startTime) return;

      const progress = Math.min((now - startTime) / Math.max(durationMs, 1), 1);
      if (progress >= 1) {
        el.textContent = finalText;
        unsubscribe();
        return;
      }

      const eased = 1 - Math.pow(1 - progress, 3);
      const current = value * eased;
      const quantized =
        decimals > 0 ? Number(current.toFixed(decimals)) : Math.round(current);
      if (quantized !== lastShown) {
        lastShown = quantized;
        el.textContent = formatAnimatedChartValue(
          quantized,
          value,
          false,
          decimals,
          isHours,
          suffix
        );
      }
    });

    return unsubscribe;
  }, [
    shouldAnimate,
    value,
    decimals,
    suffix,
    isHours,
    durationMs,
    delayMs,
    finalText,
    initialText,
  ]);

  return (
    <span ref={spanRef} className={`tabular-nums ${className}`}>
      {initialText}
    </span>
  );
}

export {
  GeistChartTooltip,
} from "./ChartTooltip";
export type {
  GeistTooltipEntry,
} from "./ChartTooltip";
