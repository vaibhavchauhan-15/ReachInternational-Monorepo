"use client";

import React, { useMemo, useRef, useState } from "react";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  Rectangle,
  XAxis,
  YAxis,
  CartesianGrid,
  type BarShapeProps,
} from "recharts";
import { useReducedMotion } from "framer-motion";
import type { DashboardDailyMetricPoint, DashboardTimeframe } from "@reachinternational/types";
import {
  allocatePercentagesTo100,
  formatChartDateTitle,
  formatChartNumber,
} from "@reachinternational/utils";
import {
  ChartTooltipPortal,
  useInteractiveChartTooltip,
} from "./ChartTooltip";
import {
  AnimatedChartNumber,
  CHART_AXIS_COLOR,
  CHART_TONE_COLOR,
  ChartTransitionContainer,
  getTimeframeEmptyHint,
  useAnalyticsTimeframe,
  useChartMounted,
  useIsCompactViewport,
} from "./chart-theme";

export interface ShiftOutcomesBarChartProps {
  data: DashboardDailyMetricPoint[];
  byTimeframe?: Partial<Record<DashboardTimeframe, DashboardDailyMetricPoint[]>>;
  height?: number;
}

function selectReadableTicks(labels: string[], maxTicks: number): string[] {
  if (labels.length <= maxTicks) return labels;
  const result: string[] = [];
  const step = Math.ceil((labels.length - 1) / Math.max(maxTicks - 1, 1));
  for (let i = 0; i < labels.length; i += step) {
    result.push(labels[i]);
  }
  const last = labels[labels.length - 1];
  if (result[result.length - 1] !== last) {
    if (result.length >= maxTicks) {
      result[result.length - 1] = last;
    } else {
      result.push(last);
    }
  }
  return result;
}

export function ShiftOutcomesBarChart({
  data,
  byTimeframe,
  height = 220,
}: ShiftOutcomesBarChartProps) {
  const mounted = useChartMounted();
  const isCompact = useIsCompactViewport();
  const timeframe = useAnalyticsTimeframe();
  const reduceMotion = Boolean(useReducedMotion());
  const colRefs = useRef<Array<HTMLDivElement | null>>([]);
  const [pressedState, setPressedState] = useState<{
    index: number;
    timeframe: DashboardTimeframe;
  } | null>(null);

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

  const activeData = useMemo(() => byTimeframe?.[timeframe] ?? data, [byTimeframe, timeframe, data]);

  const chartData = useMemo(
    () =>
      activeData.map((d) => {
        const breakdowns = Math.max(d.breakdowns ?? 0, 0);
        const regular = Math.max((d.logs ?? 0) - breakdowns, 0);
        const total = regular + breakdowns;
        const pcts = total > 0 ? allocatePercentagesTo100([regular, breakdowns], 0) : [0, 0];
        return {
          date: d.date,
          label: d.label,
          fullDate: formatChartDateTitle(d.date, d.label),
          regular,
          breakdowns,
          total,
          normalPct: pcts[0],
          breakdownPct: pcts[1],
          overtimeHours: d.overtimeHours,
        };
      }),
    [activeData]
  );

  const hasData = chartData.some((d) => d.total > 0);
  const resolvedHeight = isCompact ? Math.min(height, 192) : height;
  const periodTotals = useMemo(
    () =>
      chartData.reduce(
        (acc, d) => {
          acc.normal += d.regular;
          acc.breakdowns += d.breakdowns;
          acc.total += d.total;
          return acc;
        },
        { normal: 0, breakdowns: 0, total: 0 }
      ),
    [chartData]
  );

  const xTicks = useMemo(
    () => selectReadableTicks(chartData.map((d) => d.label), isCompact ? 4 : 6),
    [chartData, isCompact]
  );

  const activeDatum = activeIndex !== null ? chartData[activeIndex] ?? null : null;
  const pressedIndex = pressedState?.timeframe === timeframe ? pressedState.index : null;
  const highlightedIndex = pressedIndex ?? activeIndex;
  const hasHighlight =
    highlightedIndex !== null && highlightedIndex >= 0 && highlightedIndex < chartData.length;
  const plotInset = { top: 8, right: isCompact ? 26 : 22, bottom: 30, left: 38 } as const;

  const renderBarShape = (
    shapeProps: BarShapeProps,
    series: "regular" | "breakdowns",
    toneColor: string
  ) => {
    const { x, y, width, height: barHeight, originalDataIndex, index, payload } = shapeProps;
    if (
      x == null ||
      y == null ||
      width == null ||
      barHeight == null ||
      width <= 0 ||
      barHeight <= 0
    ) {
      return <g />;
    }

    const dataIdx = typeof originalDataIndex === "number" ? originalDataIndex : index;
    const isActive = hasHighlight && highlightedIndex === dataIdx;
    const isDimmed = hasHighlight && highlightedIndex !== dataIdx;
    const hasBreakdowns = Number((payload as { breakdowns?: number } | undefined)?.breakdowns ?? 0) > 0;
    const radius: [number, number, number, number] =
      series === "regular" && hasBreakdowns ? [0, 0, 0, 0] : [3, 3, 0, 0];

    return (
      <Rectangle
        x={x}
        y={y}
        width={width}
        height={barHeight}
        radius={radius}
        fill={toneColor}
        fillOpacity={isDimmed ? 0.28 : 1}
        data-bar-state={isActive ? "active" : isDimmed ? "dimmed" : "idle"}
        style={{
          transition: "fill-opacity 140ms ease, filter 140ms ease",
          filter: isActive
            ? "saturate(1.08) drop-shadow(0 2px 4px color-mix(in srgb, var(--color-ink) 16%, transparent))"
            : undefined,
        }}
      />
    );
  };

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
      {chartData.length === 0 || !hasData ? (
        <div
          className="w-full flex flex-col items-center justify-center rounded-[var(--radius-sm)] border border-dashed border-[var(--color-hairline)] bg-[var(--color-canvas)]/60 text-center px-4"
          style={{ height: resolvedHeight }}
        >
          <p className="text-xs font-medium text-[var(--color-ink)]">
            No shift entries submitted for {getTimeframeEmptyHint(timeframe)}
          </p>
          <p className="text-[11px] text-[var(--color-body)] mt-0.5">
            Daily stacked entry volume and breakdowns will display here.
          </p>
        </div>
      ) : (
        <div ref={rootRef} data-chart-interactive-root="true" className="w-full">
          {/* Legend with matching color swatches + summary counts */}
          <div className="flex items-center justify-between gap-2 mb-2 text-[11px] flex-wrap">
            <div className="flex items-center gap-3.5 flex-wrap text-[var(--color-body)]">
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span
                  aria-hidden="true"
                  className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                  style={{ backgroundColor: CHART_TONE_COLOR.primary }}
                />
                <span>
                  Normal (
                  <AnimatedChartNumber
                    key={`${timeframe}-normal-${periodTotals.normal}`}
                    value={periodTotals.normal}
                    durationMs={520}
                  />
                  )
                </span>
              </span>
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span
                  aria-hidden="true"
                  className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                  style={{ backgroundColor: CHART_TONE_COLOR.error }}
                />
                <span>
                  Breakdowns (
                  <AnimatedChartNumber
                    key={`${timeframe}-bd-${periodTotals.breakdowns}`}
                    value={periodTotals.breakdowns}
                    durationMs={520}
                  />
                  )
                </span>
              </span>
            </div>
          </div>

          <div className="relative w-full" style={{ height: resolvedHeight }}>
            {/* Layer 1: Column highlight backdrop BEHIND the SVG bars so bars are never washed out */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute z-0 flex items-stretch"
              style={plotInset}
            >
              {chartData.map((d, idx) => {
                const isHighlighted = hasHighlight && highlightedIndex === idx;
                const accentColor =
                  d.regular === 0 && d.breakdowns > 0
                    ? CHART_TONE_COLOR.error
                    : CHART_TONE_COLOR.primary;
                return (
                  <div
                    key={`${d.date || d.label}-bg-${idx}`}
                    data-chart-col-backdrop={isHighlighted ? "active" : "idle"}
                    className={`relative flex-1 min-w-0 h-full rounded-t-[var(--radius-sm)] transition-colors duration-150 ${
                      isHighlighted
                        ? "bg-[var(--color-hairline-soft)] ring-1 ring-inset ring-[var(--color-hairline)]"
                        : "bg-transparent"
                    }`}
                  >
                    {isHighlighted ? (
                      <span
                        className="absolute inset-x-0.5 bottom-0 h-[2px] rounded-full"
                        style={{ backgroundColor: accentColor }}
                      />
                    ) : null}
                  </div>
                );
              })}
            </div>

            {/* Layer 2: Recharts SVG above backdrop */}
            <div className="relative z-10 w-full h-full">
              <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                <BarChart
                  key={timeframe}
                  data={chartData}
                  margin={{ top: 8, right: isCompact ? 26 : 22, left: 4, bottom: 0 }}
                >
                  <CartesianGrid
                    stroke="var(--color-hairline)"
                    strokeDasharray="3 3"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="label"
                    ticks={xTicks}
                    interval={0}
                    height={30}
                    tick={{
                      fill: CHART_AXIS_COLOR,
                      fontSize: isCompact ? 10 : 11,
                      fontFamily: "var(--font-mono)",
                    }}
                    axisLine={{ stroke: "var(--color-hairline)" }}
                    tickLine={false}
                    tickMargin={6}
                  />
                  <YAxis
                    tick={{
                      fill: CHART_AXIS_COLOR,
                      fontSize: isCompact ? 10 : 11,
                      fontFamily: "var(--font-mono)",
                    }}
                    axisLine={false}
                    tickLine={false}
                    allowDecimals={false}
                    width={34}
                  />
                  <Bar
                    dataKey="regular"
                    name="Normal Shifts"
                    stackId="shifts"
                    fill={CHART_TONE_COLOR.primary}
                    maxBarSize={timeframe === "month" ? 18 : 26}
                    isAnimationActive={!reduceMotion}
                    animationBegin={60}
                    animationDuration={560}
                    animationEasing="ease-out"
                    shape={(shapeProps: BarShapeProps) =>
                      renderBarShape(shapeProps, "regular", CHART_TONE_COLOR.primary)
                    }
                  />
                  <Bar
                    dataKey="breakdowns"
                    name="Breakdowns"
                    stackId="shifts"
                    fill={CHART_TONE_COLOR.error}
                    maxBarSize={timeframe === "month" ? 18 : 26}
                    isAnimationActive={!reduceMotion}
                    animationBegin={60}
                    animationDuration={560}
                    animationEasing="ease-out"
                    shape={(shapeProps: BarShapeProps) =>
                      renderBarShape(shapeProps, "breakdowns", CHART_TONE_COLOR.error)
                    }
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>

            {/* Layer 3: Strictly transparent interactive hit targets for hover, focus & mobile press/tap */}
            <div
              className="absolute z-20 flex items-stretch rounded-t-[var(--radius-sm)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-link)]"
              style={plotInset}
              role="slider"
              tabIndex={0}
              aria-label="Daily entries and breakdowns by date"
              aria-valuemin={1}
              aria-valuemax={Math.max(chartData.length, 1)}
              aria-valuenow={(highlightedIndex ?? 0) + 1}
              aria-valuetext={
                activeDatum
                  ? `${activeDatum.fullDate}: ${activeDatum.regular} normal, ${activeDatum.breakdowns} breakdowns, ${activeDatum.total} total entries`
                  : "Use Left and Right arrow keys to inspect daily entries"
              }
              onFocus={() => {
                if (chartData.length > 0) {
                  const targetIdx = activeIndex ?? chartData.length - 1;
                  showFocus(targetIdx, colRefs.current[targetIdx]);
                }
              }}
              onBlur={hideFocus}
              onKeyDown={(e) => {
                if (chartData.length === 0) return;
                const cur = activeIndex ?? chartData.length - 1;
                if (e.key === "ArrowLeft") {
                  e.preventDefault();
                  const next = Math.max(0, cur - 1);
                  showFocus(next, colRefs.current[next]);
                } else if (e.key === "ArrowRight") {
                  e.preventDefault();
                  const next = Math.min(chartData.length - 1, cur + 1);
                  showFocus(next, colRefs.current[next]);
                } else if (e.key === "Home") {
                  e.preventDefault();
                  showFocus(0, colRefs.current[0]);
                } else if (e.key === "End") {
                  e.preventDefault();
                  const last = chartData.length - 1;
                  showFocus(last, colRefs.current[last]);
                } else if (e.key === "Escape") {
                  hideFocus();
                }
              }}
            >
              {chartData.map((d, idx) => (
                <div
                  key={d.date || `${d.label}-${idx}`}
                  ref={(el) => {
                    colRefs.current[idx] = el;
                  }}
                  onPointerEnter={(e) => {
                    if (e.pointerType !== "touch") {
                      showHover(idx, colRefs.current[idx]);
                    }
                  }}
                  onPointerLeave={(e) => {
                    if (e.pointerType !== "touch") {
                      hideHover();
                    }
                    setPressedState((prev) => (prev?.index === idx ? null : prev));
                  }}
                  onPointerDown={(e) => {
                    if (e.pointerType === "touch") {
                      setPressedState({ index: idx, timeframe });
                    }
                  }}
                  onPointerUp={() => setPressedState(null)}
                  onPointerCancel={() => setPressedState(null)}
                  onClick={() => {
                    setPressedState(null);
                    toggleTap(idx, colRefs.current[idx]);
                  }}
                  className="flex-1 min-w-0 h-full rounded-t-[var(--radius-sm)] bg-transparent cursor-pointer touch-manipulation"
                />
              ))}
            </div>
          </div>

          <ChartTooltipPortal
            open={Boolean(active && activeDatum)}
            anchorRect={active?.anchorRect ?? null}
            preferredSide="top"
            title={activeDatum?.fullDate}
            rows={
              activeDatum
                ? [
                    {
                      key: "normal",
                      label: "Normal Shifts",
                      value: `${formatChartNumber(activeDatum.regular, 0)} ${
                        activeDatum.regular === 1 ? "entry" : "entries"
                      }`,
                      percentage: `${activeDatum.normalPct}%`,
                      color: CHART_TONE_COLOR.primary,
                      marker: "square",
                    },
                    {
                      key: "breakdowns",
                      label: "Breakdowns",
                      value: `${formatChartNumber(activeDatum.breakdowns, 0)} ${
                        activeDatum.breakdowns === 1 ? "entry" : "entries"
                      }`,
                      percentage: `${activeDatum.breakdownPct}%`,
                      color: CHART_TONE_COLOR.error,
                      marker: "square",
                    },
                  ]
                : []
            }
            totalRow={
              activeDatum
                ? {
                    label: "Total",
                    value: `${formatChartNumber(activeDatum.total, 0)} ${
                      activeDatum.total === 1 ? "entry" : "entries"
                    }`,
                    percentage: activeDatum.total > 0 ? "100%" : "0%",
                  }
                : undefined
            }
          />
        </div>
      )}
    </ChartTransitionContainer>
  );
}
