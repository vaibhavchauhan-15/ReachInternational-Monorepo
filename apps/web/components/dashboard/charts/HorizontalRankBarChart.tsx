"use client";

import React, { useEffect, useMemo, useRef } from "react";
import { animate, motion, useMotionValue, useReducedMotion } from "framer-motion";
import type { DashboardSeriesItem, DashboardTimeframe } from "@reachinternational/types";
import {
  allocatePercentagesTo100,
  formatChartHours,
  formatChartNumber,
} from "@reachinternational/utils";
import {
  AnimatedChartNumber,
  CHART_AXIS_COLOR,
  CHART_LABEL_COLOR,
  CHART_TONE_COLOR,
  ChartTransitionContainer,
  getTimeframeEmptyHint,
  useAnalyticsTimeframe,
  useChartMounted,
  useIsCompactViewport,
} from "./chart-theme";
import { ChartTooltipPortal, useInteractiveChartTooltip } from "./ChartTooltip";

function AnimatedRankBar({
  targetPct,
  color,
  delayMs,
  reduceMotion,
  animationKey,
}: {
  targetPct: number;
  color: string;
  delayMs: number;
  reduceMotion: boolean;
  animationKey: string;
}) {
  const width = useMotionValue(reduceMotion ? `${targetPct}%` : "0%");

  useEffect(() => {
    if (reduceMotion) {
      width.set(`${targetPct}%`);
      return;
    }

    width.set("0%");
    const controls = animate(width, `${targetPct}%`, {
      duration: 0.58,
      delay: delayMs / 1000,
      ease: [0.16, 1, 0.3, 1],
    });
    return () => controls.stop();
  }, [targetPct, delayMs, reduceMotion, animationKey, width]);

  return (
    <motion.div
      data-testid="rank-bar-fill"
      className="h-full rounded-[3px]"
      style={{
        width,
        backgroundColor: color,
      }}
    />
  );
}

export interface HorizontalRankBarChartProps {
  items: DashboardSeriesItem[];
  byTimeframe?: Partial<Record<DashboardTimeframe, DashboardSeriesItem[]>>;
  unit?: string;
  secondaryLabel?: string;
  height?: number;
}

export const HorizontalRankBarChart = React.memo(function HorizontalRankBarChart({
  items,
  byTimeframe,
  unit = "h",
  secondaryLabel,
  height = 220,
}: HorizontalRankBarChartProps) {
  const mounted = useChartMounted();
  const isCompact = useIsCompactViewport();
  const timeframe = useAnalyticsTimeframe();
  const reduceMotion = Boolean(useReducedMotion());
  const rowRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const {
    rootRef,
    active,
    activeIndex,
    showHover,
    hideHover,
    showFocus,
    hideFocus,
    toggleTap,
  } = useInteractiveChartTooltip(timeframe);

  const activeItems = useMemo(() => byTimeframe?.[timeframe] ?? items, [byTimeframe, timeframe, items]);
  const hasAnyValue = activeItems.some((i) => i.value > 0 || (i.secondaryValue ?? 0) > 0);
  const isHoursUnit = unit === "h" || unit === "hrs";

  const formatVal = (val: number) =>
    isHoursUnit ? formatChartHours(val) : `${formatChartNumber(val, 0)}${unit ? ` ${unit}` : ""}`;

  const maxVal = useMemo(
    () => Math.max(...activeItems.map((i) => i.value), 1),
    [activeItems]
  );
  const totalValue = useMemo(
    () => activeItems.reduce((acc, item) => acc + Math.max(item.value, 0), 0),
    [activeItems]
  );
  const sharePcts = useMemo(
    () => allocatePercentagesTo100(activeItems.map((i) => i.value), 0),
    [activeItems]
  );

  const scaleTicks = useMemo(() => {
    if (maxVal <= 0) return [0];
    return isCompact
      ? [0, Math.round(maxVal / 2), Math.ceil(maxVal)]
      : [0, Math.round(maxVal * 0.5), Math.ceil(maxVal)];
  }, [maxVal, isCompact]);

  const resolvedHeight = Math.min(height, 212);
  const activeItem = activeIndex !== null ? activeItems[activeIndex] ?? null : null;
  const activePct = activeIndex !== null ? sharePcts[activeIndex] ?? 0 : 0;

  if (!mounted) {
    return (
      <div
        className="w-full rounded-[var(--radius-sm)] bg-[var(--color-hairline-soft)] animate-pulse motion-reduce:animate-none"
        style={{ height: resolvedHeight }}
      />
    );
  }

  return (
    <ChartTransitionContainer transitionKey={timeframe}>
      {activeItems.length === 0 || !hasAnyValue ? (
        <div
          className="w-full flex flex-col items-center justify-center rounded-[var(--radius-sm)] border border-dashed border-[var(--color-hairline)] bg-[var(--color-canvas)]/60 text-center px-4"
          style={{ height: resolvedHeight }}
        >
          <p className="text-xs font-medium text-[var(--color-ink)]">
            No ranking data for {getTimeframeEmptyHint(timeframe)}
          </p>
          <p className="text-[11px] text-[var(--color-body)] mt-0.5">
            Top contributors appear once operational activity is logged.
          </p>
        </div>
      ) : (
        <div ref={rootRef} data-chart-interactive-root="true" className="w-full">
          <div className="space-y-1" role="group" aria-label="Ranked items">
            {activeItems.map((item, idx) => {
              const isSelected = activeIndex === idx;
              const isDimmed = activeIndex !== null && !isSelected;
              const pctOfMax = item.value > 0 ? Math.max((item.value / maxVal) * 100, 3) : 0;
              const sharePct = sharePcts[idx] ?? 0;
              const formattedVal = formatVal(item.value);
              const barColor = CHART_TONE_COLOR[item.tone];
              const hourDecimals = Number.isInteger(item.value) ? 0 : 1;

              return (
                <button
                  key={item.key}
                  ref={(el) => {
                    rowRefs.current[idx] = el;
                  }}
                  type="button"
                  aria-pressed={isSelected}
                  onPointerEnter={(e) => {
                    if (e.pointerType !== "touch") {
                      showHover(idx, rowRefs.current[idx]);
                    }
                  }}
                  onPointerLeave={(e) => {
                    if (e.pointerType !== "touch") {
                      hideHover();
                    }
                  }}
                  onFocus={() => showFocus(idx, rowRefs.current[idx])}
                  onBlur={hideFocus}
                  onClick={() => toggleTap(idx, rowRefs.current[idx])}
                  className={`w-full min-h-[44px] md:min-h-0 flex flex-col justify-center text-left rounded-[var(--radius-sm)] px-1.5 py-1 md:py-0.5 border transition-colors cursor-pointer touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-link)] ${
                    isSelected
                      ? "bg-[var(--color-hairline-soft)] border-[var(--color-ink)]/25"
                      : "border-transparent hover:bg-[var(--color-hairline-soft)]/60"
                  } ${isDimmed ? "opacity-55" : "opacity-100"}`}
                >
                  {/* Full name (never truncated) + value at bar end */}
                  <div className="flex items-baseline justify-between gap-2 mb-0.5">
                    <span className="text-xs font-medium text-[var(--color-ink)] leading-snug break-words min-w-0">
                      {item.label}
                    </span>
                    <span className="inline-flex items-baseline gap-1.5 shrink-0 font-mono tabular-nums whitespace-nowrap">
                      {secondaryLabel && item.secondaryValue != null ? (
                        <span
                          className="text-[10px]"
                          style={{ color: CHART_AXIS_COLOR }}
                        >
                          {item.secondaryValue}{" "}
                          {item.secondaryValue === 1 && secondaryLabel.endsWith("s")
                            ? secondaryLabel.slice(0, -1)
                            : secondaryLabel}{" "}
                          ·
                        </span>
                      ) : null}
                      <span
                        className="text-[11px] font-semibold"
                        style={{
                          color: item.value > 0 ? "var(--color-ink)" : CHART_AXIS_COLOR,
                        }}
                      >
                        {item.value > 0 ? (
                          <AnimatedChartNumber
                            key={`${timeframe}-${item.key}-${item.value}`}
                            value={item.value}
                            decimals={isHoursUnit ? hourDecimals : 0}
                            suffix={isHoursUnit ? " h" : unit ? ` ${unit}` : ""}
                            isHours={isHoursUnit}
                            durationMs={580}
                            delayMs={idx * 40}
                          />
                        ) : (
                          formattedVal
                        )}
                      </span>
                    </span>
                  </div>

                  {/* Proportional bar track with subtle vertical gridlines & 0 -> target width animation */}
                  <div className="relative h-2.5 w-full rounded-[3px] bg-[var(--color-hairline-soft)] overflow-hidden">
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-0 left-1/2 w-px border-l border-dashed border-[var(--color-hairline)]"
                    />
                    {item.value > 0 ? (
                      <AnimatedRankBar
                        targetPct={pctOfMax}
                        color={barColor}
                        delayMs={idx * 40}
                        reduceMotion={reduceMotion}
                        animationKey={`${timeframe}-${item.key}`}
                      />
                    ) : null}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Subtle axis scale baseline */}
          <div
            className="flex items-center justify-between mt-1.5 px-1.5 text-[10px] font-mono tabular-nums"
            style={{ color: CHART_AXIS_COLOR }}
          >
            {scaleTicks.map((tick, idx) => (
              <span key={`${tick}-${idx}`}>
                {isHoursUnit ? formatChartHours(tick) : formatChartNumber(tick, 0)}
              </span>
            ))}
          </div>

          <ChartTooltipPortal
            open={Boolean(active && activeItem)}
            anchorRect={active?.anchorRect ?? null}
            preferredSide="top"
            title={activeItem?.label}
            rows={
              activeItem
                ? [
                    {
                      key: activeItem.key,
                      label: isHoursUnit ? "Running Hours" : unit || "Total",
                      value: formatVal(activeItem.value),
                      percentage: `${activePct}%`,
                      color: CHART_TONE_COLOR[activeItem.tone],
                      marker: "square",
                    },
                    ...(secondaryLabel && activeItem.secondaryValue != null
                      ? [
                          {
                            key: `${activeItem.key}-sec`,
                            label:
                              secondaryLabel.charAt(0).toUpperCase() +
                              secondaryLabel.slice(1),
                            value: `${formatChartNumber(activeItem.secondaryValue, 0)} ${
                              activeItem.secondaryValue === 1 && secondaryLabel.endsWith("s")
                                ? secondaryLabel.slice(0, -1)
                                : secondaryLabel
                            }`,
                            color: CHART_LABEL_COLOR,
                            marker: "ring" as const,
                          },
                        ]
                      : []),
                  ]
                : []
            }
            totalRow={
              activeItem && totalValue > 0
                ? {
                    label: "Group Total",
                    value: formatVal(totalValue),
                    percentage: "100%",
                  }
                : undefined
            }
          />
        </div>
      )}
    </ChartTransitionContainer>
  );
});
