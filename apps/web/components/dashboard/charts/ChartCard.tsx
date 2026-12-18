"use client";

import React, { useCallback, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { AlertTriangle, ArrowUpRight, RotateCcw } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { parseAnimatedMetric } from "@reachinternational/utils";
import type { DashboardChartTone, DashboardTimeframe } from "@reachinternational/types";
import {
  AnalyticsTimeframeContext,
  AnimatedChartNumber,
  CHART_TONE_BADGE_CLASS,
  CHART_TONE_DOT_CLASS,
} from "./chart-theme";
import { TimeframeDropdown } from "./TimeframeDropdown";

export interface AnalyticsKpiBadge {
  label: string;
  value: string | number;
  tone?: DashboardChartTone;
  href?: string;
}

export interface AnalyticsTimeframeKpi {
  value: number | string;
  unit?: string;
  badges?: AnalyticsKpiBadge[];
}

export interface ChartCardProps {
  title: string;
  /** Primary total / KPI value shown in the card header */
  total?: number | string;
  /** Alias for `total` for backward compatibility */
  kpiValue?: number | string;
  totalUnit?: string;
  /** Alias for `totalUnit` for backward compatibility */
  kpiUnit?: string;
  href?: string;
  hrefLabel?: string;
  badges?: AnalyticsKpiBadge[];
  defaultTimeframe?: DashboardTimeframe;
  timeframe?: DashboardTimeframe;
  onTimeframeChange?: (timeframe: DashboardTimeframe) => void;
  showTimeframeSelector?: boolean;
  kpiByTimeframe?: Partial<Record<DashboardTimeframe, AnalyticsTimeframeKpi>>;
  loading?: boolean;
  empty?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  error?: string | Error | null;
  onRetry?: () => void;
  skeletonHeight?: number;
  className?: string;
  children: React.ReactNode;
}

export type AnalyticsCardProps = ChartCardProps;

export const ChartCard = React.memo(function ChartCard({
  title,
  total,
  kpiValue,
  totalUnit,
  kpiUnit,
  href,
  hrefLabel = "Open",
  badges,
  defaultTimeframe = "month",
  timeframe: controlledTimeframe,
  onTimeframeChange,
  showTimeframeSelector,
  kpiByTimeframe,
  loading = false,
  empty = false,
  emptyTitle = "No records available",
  emptyDescription = "Analytics populate automatically once activity is logged.",
  error = null,
  onRetry,
  skeletonHeight = 204,
  className = "",
  children,
}: ChartCardProps) {
  const [internalTimeframe, setInternalTimeframe] = useState<DashboardTimeframe>(defaultTimeframe);
  const shouldReduceMotion = useReducedMotion();

  const activeTimeframe = controlledTimeframe ?? internalTimeframe;
  const hasTimeframeSelector =
    showTimeframeSelector ?? Boolean(kpiByTimeframe || onTimeframeChange || controlledTimeframe);

  const handleTimeframeChange = useCallback(
    (next: DashboardTimeframe) => {
      if (controlledTimeframe === undefined) {
        setInternalTimeframe(next);
      }
      onTimeframeChange?.(next);
    },
    [controlledTimeframe, onTimeframeChange]
  );

  const activeKpiSlice = kpiByTimeframe?.[activeTimeframe];
  const baseValue = total ?? kpiValue ?? 0;
  const baseUnit = totalUnit ?? kpiUnit;
  const resolvedKpiValue = activeKpiSlice?.value ?? baseValue;
  const resolvedKpiUnit = activeKpiSlice?.unit ?? baseUnit;
  const resolvedBadges = activeKpiSlice?.badges ?? badges;
  const parsedMetric = parseAnimatedMetric(resolvedKpiValue);

  const errorMessage =
    error instanceof Error ? error.message : typeof error === "string" ? error : null;

  return (
    <AnalyticsTimeframeContext.Provider value={activeTimeframe}>
      <Card
        padding="none"
        data-testid="chart-card"
        className={`flex flex-col justify-between rounded-[var(--radius-md)] border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] p-3.5 sm:p-5 transition-colors hover:border-[var(--color-ink)]/25 min-w-0 max-w-full ${className}`}
      >
        {/* Header: Title, Timeframe Selector, Primary Total & Drill-down link */}
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2.5 pb-3 border-b border-[var(--color-hairline)] min-w-0">
          <div className="min-w-0 flex-1 basis-[140px]">
            <h3 className="text-sm sm:text-[15px] font-semibold text-[var(--color-ink)] tracking-tight leading-snug line-clamp-2">
              {title}
            </h3>
          </div>

          <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 sm:gap-2.5 max-w-full min-w-0 w-full sm:w-auto">
            {hasTimeframeSelector ? (
              <TimeframeDropdown
                value={activeTimeframe}
                onChange={handleTimeframeChange}
                ariaLabel={`${title} timeframe`}
              />
            ) : null}

            <div className="flex items-center gap-2 min-w-0 ml-auto sm:ml-0">
              <div className="text-right min-w-0">
                <div className="flex items-baseline justify-end gap-1.5 whitespace-nowrap">
                  {parsedMetric ? (
                    <span className="text-xl sm:text-2xl font-bold tracking-tight tabular-nums text-[var(--color-ink)]">
                      <AnimatedChartNumber
                        key={`${activeTimeframe}-${parsedMetric.numericValue}-${parsedMetric.suffix}`}
                        value={parsedMetric.numericValue}
                        decimals={parsedMetric.decimals}
                        suffix={parsedMetric.suffix}
                        isHours={parsedMetric.isHours}
                        durationMs={540}
                      />
                    </span>
                  ) : (
                    <AnimatePresence mode="popLayout" initial={false}>
                      <motion.span
                        key={String(resolvedKpiValue)}
                        initial={shouldReduceMotion ? false : { opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={shouldReduceMotion ? undefined : { opacity: 0, y: -4 }}
                        transition={{ duration: 0.16, ease: [0.32, 0.72, 0, 1] }}
                        className="inline-block text-xl sm:text-2xl font-bold tracking-tight tabular-nums text-[var(--color-ink)]"
                      >
                        {resolvedKpiValue}
                      </motion.span>
                    </AnimatePresence>
                  )}
                  {resolvedKpiUnit ? (
                    <span className="text-xl sm:text-2xl font-semibold tracking-tight text-[var(--color-body)]">
                      {resolvedKpiUnit}
                    </span>
                  ) : null}
                </div>
              </div>

              {href ? (
                <Link
                  href={href}
                  aria-label={`${hrefLabel}: ${title}`}
                  className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] sm:min-h-[32px] sm:min-w-[32px] w-11 h-11 sm:w-8 sm:h-8 shrink-0 rounded-[var(--radius-sm)] border border-[var(--color-hairline)] bg-[var(--color-canvas)] text-[var(--color-body)] hover:text-[var(--color-ink)] hover:border-[var(--color-ink)]/30 transition-colors touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-link)]"
                >
                  <ArrowUpRight className="w-4 h-4" />
                </Link>
              ) : null}
            </div>
          </div>
        </div>

        {/* KPI Context Pills */}
        {resolvedBadges && resolvedBadges.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2 pt-3 pb-0.5 min-w-0">
            {resolvedBadges.map((b, idx) => {
              const tone = b.tone ?? "neutral";
              const toneClass = CHART_TONE_BADGE_CLASS[tone];
              const dotClass = CHART_TONE_DOT_CLASS[tone];
              const pill = (
                <span
                  className={`inline-flex items-center gap-1.5 min-h-[28px] sm:min-h-[26px] px-2.5 py-1 rounded-[var(--radius-sm)] border text-[11px] leading-none font-medium whitespace-nowrap transition-all ${toneClass} ${
                    b.href ? "hover:brightness-95 dark:hover:brightness-110 cursor-pointer" : ""
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass}`}
                  />
                  <span className="font-medium opacity-90">{b.label}</span>
                  <span className="font-mono font-bold tabular-nums">{b.value}</span>
                </span>
              );
              return b.href ? (
                <Link
                  key={`${b.label}-${idx}`}
                  href={b.href}
                  className="inline-flex items-center rounded-[var(--radius-sm)] touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-link)]"
                >
                  {pill}
                </Link>
              ) : (
                <React.Fragment key={`${b.label}-${idx}`}>{pill}</React.Fragment>
              );
            })}
          </div>
        ) : null}

        {/* Chart Canvas with standardized Loading / Error / Empty states */}
        <div className="@container pt-3 flex-1 min-w-0 touch-pan-y">
          {loading ? (
            <div
              role="status"
              aria-label={`Loading ${title}`}
              className="w-full rounded-[var(--radius-sm)] bg-[var(--color-hairline-soft)] animate-pulse motion-reduce:animate-none"
              style={{ height: skeletonHeight }}
            />
          ) : errorMessage ? (
            <div
              role="alert"
              className="w-full flex flex-col items-center justify-center rounded-[var(--radius-sm)] border border-rose-500/25 bg-rose-500/[0.04] text-center px-4 py-6 gap-2.5"
              style={{ minHeight: skeletonHeight }}
            >
              <AlertTriangle className="w-5 h-5 text-[var(--color-error)]" aria-hidden="true" />
              <div className="space-y-1 max-w-xs">
                <p className="text-xs font-semibold text-[var(--color-ink)]">
                  Unable to render {title}
                </p>
                <p className="text-[11px] text-[var(--color-body)]">{errorMessage}</p>
              </div>
              {onRetry ? (
                <button
                  type="button"
                  onClick={onRetry}
                  className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-[var(--radius-sm)] border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] text-xs font-medium text-[var(--color-ink)] hover:border-[var(--color-ink)]/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-link)] cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  Retry
                </button>
              ) : null}
            </div>
          ) : empty ? (
            <div
              className="w-full flex flex-col items-center justify-center rounded-[var(--radius-sm)] border border-dashed border-[var(--color-hairline)] bg-[var(--color-canvas)]/60 text-center px-4"
              style={{ minHeight: skeletonHeight }}
            >
              <p className="text-xs font-medium text-[var(--color-ink)]">{emptyTitle}</p>
              <p className="text-[11px] text-[var(--color-body)] mt-0.5">{emptyDescription}</p>
            </div>
          ) : (
            children
          )}
        </div>
      </Card>
    </AnalyticsTimeframeContext.Provider>
  );
});

export const AnalyticsCard = ChartCard;
