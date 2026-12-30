"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { animate, motion, useMotionValue, useReducedMotion } from "framer-motion";
import type { DashboardSeriesItem, DashboardTimeframe } from "@reachinternational/types";
import {
  allocatePercentagesTo100,
  formatChartHours,
  formatChartNumber,
} from "@reachinternational/utils";
import { RANK_BAR_METRICS } from "@reachinternational/design-tokens";
import { haptics } from "@/lib/haptics";
import { ScrollArea } from "@/components/ui/scroll";
import { CHART_MULTI_LINE_ROW_BASE_CLASS } from "./ChartInteractivePrimitives";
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

const ANIMATED_ROW_LIMIT = 8;
const DESKTOP_SCROLL_MAX_HEIGHT = 168;
const COMPACT_SCROLL_MAX_HEIGHT = 192;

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
      className="h-full rounded-full"
      style={{
        width,
        backgroundColor: color,
      }}
    />
  );
}

interface RankBarRowProps {
  item: DashboardSeriesItem;
  idx: number;
  isSelected: boolean;
  isDimmed: boolean;
  pctOfMax: number;
  formattedVal: string;
  isHoursUnit: boolean;
  unit: string;
  secondaryLabel?: string;
  barColor: string;
  timeframe: DashboardTimeframe;
  reduceMotion: boolean;
  animateRow: boolean;
  registerRowRef: (idx: number, el: HTMLButtonElement | null) => void;
  onHoverStart: (idx: number, el: HTMLButtonElement | null) => void;
  onHoverEnd: () => void;
  onFocusRow: (idx: number, el: HTMLButtonElement | null) => void;
  onBlurRow: () => void;
  onTapRow: (idx: number, el: HTMLButtonElement | null) => void;
}

const RankBarRow = React.memo(function RankBarRow({
  item,
  idx,
  isSelected,
  isDimmed,
  pctOfMax,
  formattedVal,
  isHoursUnit,
  unit,
  secondaryLabel,
  barColor,
  timeframe,
  reduceMotion,
  animateRow,
  registerRowRef,
  onHoverStart,
  onHoverEnd,
  onFocusRow,
  onBlurRow,
  onTapRow,
}: RankBarRowProps) {
  const hourDecimals = Number.isInteger(item.value) ? 0 : 1;
  const delayMs = Math.min(idx, 6) * 35;

  return (
    <button
      ref={(el) => registerRowRef(idx, el)}
      type="button"
      aria-pressed={isSelected}
      onPointerEnter={(e) => {
        if (e.pointerType !== "touch") {
          onHoverStart(idx, e.currentTarget);
        }
      }}
      onPointerLeave={(e) => {
        if (e.pointerType !== "touch") {
          onHoverEnd();
        }
      }}
      onFocus={(e) => onFocusRow(idx, e.currentTarget)}
      onBlur={onBlurRow}
      onClick={(e) => {
        haptics.select();
        onTapRow(idx, e.currentTarget);
      }}
      className={`${CHART_MULTI_LINE_ROW_BASE_CLASS} min-h-[44px] md:min-h-0 px-2 py-1.5 md:py-1 ${
        isSelected
          ? "bg-[var(--color-hairline-soft)] border-[var(--color-ink)]/25"
          : "border-transparent"
      } ${isDimmed ? "opacity-55" : "opacity-100"}`}
    >
      {/* Full name (never truncated) + value at bar end */}
      <div className="flex items-baseline justify-between gap-2 mb-0.5">
        <span className="text-xs font-medium text-[var(--color-ink)] leading-snug break-words min-w-0">
          {item.label}
        </span>
        <span className="inline-flex items-baseline gap-1.5 shrink-0 font-mono tabular-nums whitespace-nowrap">
          {secondaryLabel && item.secondaryValue != null ? (
            <span className="text-[10px]" style={{ color: CHART_AXIS_COLOR }}>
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
            {item.value > 0 && animateRow ? (
              <AnimatedChartNumber
                key={`${timeframe}-${item.key}-${item.value}`}
                value={item.value}
                decimals={isHoursUnit ? hourDecimals : 0}
                suffix={isHoursUnit ? " h" : unit ? ` ${unit}` : ""}
                isHours={isHoursUnit}
                durationMs={580}
                delayMs={delayMs}
              />
            ) : (
              formattedVal
            )}
          </span>
        </span>
      </div>

      {/* Proportional full-rounded capsule bar track with subtle vertical gridlines & 0 -> target width animation */}
      <div
        className="relative w-full rounded-full bg-[var(--color-hairline-soft)] overflow-hidden"
        style={{ height: RANK_BAR_METRICS.heightPx }}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-1/2 w-px border-l border-dashed border-[var(--color-hairline)]"
        />
        {item.value > 0 ? (
          animateRow ? (
            <AnimatedRankBar
              targetPct={pctOfMax}
              color={barColor}
              delayMs={delayMs}
              reduceMotion={reduceMotion}
              animationKey={`${timeframe}-${item.key}`}
            />
          ) : (
            <div
              data-testid="rank-bar-fill"
              className="h-full rounded-full"
              style={{
                width: `${pctOfMax}%`,
                backgroundColor: barColor,
              }}
            />
          )
        ) : null}
      </div>
    </button>
  );
});

export interface HorizontalRankBarChartProps {
  items: DashboardSeriesItem[];
  byTimeframe?: Partial<Record<DashboardTimeframe, DashboardSeriesItem[]>>;
  unit?: string;
  secondaryLabel?: string;
  height?: number;
  maxHeight?: number;
  scrollable?: boolean;
  scrollAriaLabel?: string;
}

export const HorizontalRankBarChart = React.memo(function HorizontalRankBarChart({
  items,
  byTimeframe,
  unit = "h",
  secondaryLabel,
  height = 220,
  maxHeight,
  scrollable = true,
  scrollAriaLabel = "Ranked items",
}: HorizontalRankBarChartProps) {
  const mounted = useChartMounted();
  const isCompact = useIsCompactViewport();
  const timeframe = useAnalyticsTimeframe();
  const reduceMotion = Boolean(useReducedMotion());
  const rowRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const prevTimeframeRef = useRef<DashboardTimeframe>(timeframe);
  const [hasVerticalOverflow, setHasVerticalOverflow] = useState(false);

  const {
    rootRef,
    active,
    activeIndex,
    clear,
    showHover,
    hideHover,
    showFocus,
    hideFocus,
    toggleTap,
  } = useInteractiveChartTooltip(timeframe);

  const activeRef = useRef(active);
  useEffect(() => {
    activeRef.current = active;
  }, [active]);

  const activeItems = useMemo(() => byTimeframe?.[timeframe] ?? items, [byTimeframe, timeframe, items]);
  const hasAnyValue = activeItems.some((i) => i.value > 0 || (i.secondaryValue ?? 0) > 0);
  const isHoursUnit = unit === "h" || unit === "hrs";

  const formatVal = useCallback(
    (val: number) =>
      isHoursUnit ? formatChartHours(val) : `${formatChartNumber(val, 0)}${unit ? ` ${unit}` : ""}`,
    [isHoursUnit, unit]
  );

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
  const scrollMaxHeight = maxHeight ?? (isCompact ? COMPACT_SCROLL_MAX_HEIGHT : DESKTOP_SCROLL_MAX_HEIGHT);

  const registerRowRef = useCallback((idx: number, el: HTMLButtonElement | null) => {
    rowRefs.current[idx] = el;
  }, []);

  // Reset scroll to top on timeframe switches & measure scroll overflow without per-scroll renders
  useEffect(() => {
    const vp = viewportRef.current;
    if (!mounted || !vp || !scrollable) {
      return;
    }

    if (prevTimeframeRef.current !== timeframe) {
      prevTimeframeRef.current = timeframe;
      vp.scrollTop = 0;
    }

    const updateOverflow = () => {
      const next = vp.scrollHeight - vp.clientHeight > 2;
      setHasVerticalOverflow((prev) => (prev === next ? prev : next));
    };

    const rafId = window.requestAnimationFrame(updateOverflow);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(updateOverflow);
      ro.observe(vp);
      if (vp.firstElementChild) {
        ro.observe(vp.firstElementChild);
      }
    }
    return () => {
      window.cancelAnimationFrame(rafId);
      ro?.disconnect();
    };
  }, [mounted, scrollable, timeframe, activeItems.length, scrollMaxHeight]);

  // Dismiss hover/tap tooltips cleanly on inner vertical scroll and re-sync focus tooltip
  useEffect(() => {
    const vp = viewportRef.current;
    if (!mounted || !vp || !scrollable) return;

    const handleViewportScroll = () => {
      const current = activeRef.current;
      if (!current) return;
      if (current.mode === "hover" || current.mode === "tap") {
        clear();
        return;
      }
      if (current.mode === "focus") {
        const row = rowRefs.current[current.index];
        if (!row) {
          clear();
          return;
        }
        const vpRect = vp.getBoundingClientRect();
        const rowRect = row.getBoundingClientRect();
        if (rowRect.bottom < vpRect.top || rowRect.top > vpRect.bottom) {
          clear();
        } else {
          showFocus(current.index, row);
        }
      }
    };

    vp.addEventListener("scroll", handleViewportScroll, { passive: true });
    return () => {
      vp.removeEventListener("scroll", handleViewportScroll);
    };
  }, [mounted, scrollable, clear, showFocus]);

  const showScrollChrome = scrollable && hasVerticalOverflow;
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

  const listRows = (
    <div className="space-y-1" role="group" aria-label={scrollAriaLabel}>
      {activeItems.map((item, idx) => {
        const isSelected = activeIndex === idx;
        const isDimmed = activeIndex !== null && !isSelected;
        const pctOfMax = item.value > 0 ? Math.max((item.value / maxVal) * 100, 3) : 0;

        return (
          <RankBarRow
            key={item.key}
            item={item}
            idx={idx}
            isSelected={isSelected}
            isDimmed={isDimmed}
            pctOfMax={pctOfMax}
            formattedVal={formatVal(item.value)}
            isHoursUnit={isHoursUnit}
            unit={unit}
            secondaryLabel={secondaryLabel}
            barColor={CHART_TONE_COLOR[item.tone]}
            timeframe={timeframe}
            reduceMotion={reduceMotion}
            animateRow={idx < ANIMATED_ROW_LIMIT}
            registerRowRef={registerRowRef}
            onHoverStart={showHover}
            onHoverEnd={hideHover}
            onFocusRow={showFocus}
            onBlurRow={hideFocus}
            onTapRow={toggleTap}
          />
        );
      })}
    </div>
  );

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
            Contributors appear once operational activity is logged.
          </p>
        </div>
      ) : (
        <div ref={rootRef} data-chart-interactive-root="true" className="w-full">
          {scrollable ? (
            <ScrollArea
              orientation="vertical"
              visibility="always"
              aria-label={scrollAriaLabel}
              data-testid="rank-bar-scroll-area"
              viewportRef={viewportRef}
              className="flex-none w-full"
              viewportClassName={showScrollChrome ? "pr-2.5" : undefined}
              viewportStyle={{ height: "auto", maxHeight: scrollMaxHeight }}
            >
              {listRows}
            </ScrollArea>
          ) : (
            listRows
          )}

          {/* Subtle pinned axis scale baseline */}
          <div
            className={`flex items-center justify-between px-1.5 text-[10px] font-mono tabular-nums ${
              showScrollChrome
                ? "mt-1.5 pt-1.5 pr-4 border-t border-[var(--color-hairline)]"
                : "mt-1.5"
            }`}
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
