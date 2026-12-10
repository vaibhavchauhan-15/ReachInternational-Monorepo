"use client";

import React, { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";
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
  primary: "bg-sky-500/10 text-sky-800 dark:text-sky-300 border-sky-500/25",
  success: "bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 border-emerald-500/25",
  warning: "bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/25",
  error: "bg-rose-500/10 text-rose-800 dark:text-rose-300 border-rose-500/25",
  info: "bg-blue-500/10 text-blue-800 dark:text-blue-300 border-blue-500/25",
  violet: "bg-violet-500/10 text-violet-800 dark:text-violet-300 border-violet-500/25",
  neutral: "bg-[var(--color-hairline-soft)] text-[var(--color-body)] border-[var(--color-hairline)]",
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
  const [animState, setAnimState] = useState<{ val: number; done: boolean }>({
    val: 0,
    done: false,
  });

  useEffect(() => {
    if (!Number.isFinite(value) || value === 0) {
      return;
    }

    let rafId = 0;
    let startTime: number | null = null;

    const tick = (now: number) => {
      if (shouldReduceMotion) {
        setAnimState({ val: value, done: true });
        return;
      }

      if (startTime === null) {
        startTime = now + delayMs;
      }

      if (now < startTime) {
        rafId = window.requestAnimationFrame(tick);
        return;
      }

      const progress = Math.min((now - startTime) / Math.max(durationMs, 1), 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      const current = value * eased;

      if (progress >= 1) {
        setAnimState({ val: value, done: true });
      } else {
        setAnimState({ val: current, done: false });
        rafId = window.requestAnimationFrame(tick);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [value, durationMs, delayMs, shouldReduceMotion]);

  const isDone = value === 0 || animState.done;
  const shown = value === 0 ? 0 : animState.val;

  let formatted: string;
  if (isDone) {
    formatted = isHours
      ? formatChartHours(value)
      : `${formatChartNumber(value, decimals)}${suffix}`;
  } else if (decimals > 0) {
    const fixed = new Intl.NumberFormat("en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(Number(shown.toFixed(decimals)));
    formatted = `${fixed}${isHours ? " h" : suffix}`;
  } else {
    formatted = `${formatChartNumber(Math.round(shown), 0)}${suffix}`;
  }

  return <span className={`tabular-nums ${className}`}>{formatted}</span>;
}

export {
  GeistChartTooltip,
} from "./ChartTooltip";
export type {
  GeistTooltipEntry,
} from "./ChartTooltip";
