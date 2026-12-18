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
  LabelList,
  type BarShapeProps,
} from "recharts";
import { useReducedMotion } from "framer-motion";
import type { DashboardHistogramBin, DashboardTimeframe } from "@reachinternational/types";
import {
  allocatePercentagesTo100,
  describeHistogramBin,
  formatChartNumber,
} from "@reachinternational/utils";
import {
  ChartTooltipPortal,
  useInteractiveChartTooltip,
} from "./ChartTooltip";
import {
  CHART_AXIS_COLOR,
  CHART_LABEL_COLOR,
  CHART_TONE_COLOR,
  ChartTransitionContainer,
  getTimeframeEmptyHint,
  useAnalyticsTimeframe,
  useChartMounted,
  useIsCompactViewport,
} from "./chart-theme";
import { useWebTypeScale } from "@/lib/preferences/store";

export interface DistributionHistogramChartProps {
  bins: DashboardHistogramBin[];
  byTimeframe?: Partial<Record<DashboardTimeframe, DashboardHistogramBin[]>>;
  unitLabel?: string;
  height?: number;
}

export const DistributionHistogramChart = React.memo(function DistributionHistogramChart({
  bins,
  byTimeframe,
  unitLabel = "entries",
  height = 210,
}: DistributionHistogramChartProps) {
  const mounted = useChartMounted();
  const isCompact = useIsCompactViewport();
  const timeframe = useAnalyticsTimeframe();
  const { scale: fontScale } = useWebTypeScale();
  const axisTickFontSize = Math.round((isCompact ? 10 : 11) * fontScale * 10) / 10;
  const barLabelFontSize = Math.round(10 * fontScale * 10) / 10;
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

  const activeBins = useMemo(() => byTimeframe?.[timeframe] ?? bins, [byTimeframe, timeframe, bins]);
  const totalCount = useMemo(
    () => activeBins.reduce((acc, b) => acc + b.count, 0),
    [activeBins]
  );
  const maxBinCount = useMemo(
    () => Math.max(...activeBins.map((b) => b.count), 0),
    [activeBins]
  );

  const sharePcts = useMemo(
    () => allocatePercentagesTo100(activeBins.map((b) => b.count), 1),
    [activeBins]
  );

  const chartBins = useMemo(
    () =>
      activeBins.map((bin, idx) => {
        const desc = describeHistogramBin(bin.bucket);
        const pct = sharePcts[idx] ?? 0;
        const isPeak = bin.count === maxBinCount && bin.count > 0;
        return {
          ...bin,
          shortLabel: desc.shortLabel,
          rangeLabel: desc.rangeLabel,
          edgeRule: desc.edgeRule,
          sharePct: pct,
          shareLabel: bin.count > 0 ? `${pct}%` : "",
          isPeak,
          fill: bin.tone
            ? CHART_TONE_COLOR[bin.tone]
            : isPeak
            ? CHART_TONE_COLOR.primary
            : CHART_TONE_COLOR.info,
        };
      }),
    [activeBins, sharePcts, maxBinCount]
  );

  const resolvedHeight = isCompact ? Math.min(height, 184) : height;
  const activeBin = activeIndex !== null ? chartBins[activeIndex] ?? null : null;
  const pressedIndex = pressedState?.timeframe === timeframe ? pressedState.index : null;
  const highlightedIndex = pressedIndex ?? activeIndex;
  const hasHighlight =
    highlightedIndex !== null && highlightedIndex >= 0 && highlightedIndex < chartBins.length;
  const xAxisHeight = Math.ceil(30 * Math.max(fontScale, 1));
  const yAxisWidth = Math.ceil(36 * Math.max(fontScale, 1));
  const plotInset = { top: 20, right: 8, bottom: xAxisHeight, left: 4 + yAxisWidth } as const;

  const renderBinShape = (shapeProps: BarShapeProps) => {
    const { x, y, width, height: barHeight, originalDataIndex, index } = shapeProps;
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
    const bin = chartBins[dataIdx];
    const isActive = hasHighlight && highlightedIndex === dataIdx;
    const isDimmed = hasHighlight && highlightedIndex !== dataIdx;
    const fill = bin?.fill ?? CHART_TONE_COLOR.info;

    return (
      <Rectangle
        x={x}
        y={y}
        width={width}
        height={barHeight}
        radius={[3, 3, 0, 0]}
        fill={fill}
        fillOpacity={isDimmed ? 0.28 : isActive || bin?.isPeak ? 1 : 0.86}
        stroke={isActive || bin?.isPeak ? "var(--color-ink)" : "transparent"}
        strokeWidth={isActive ? 1.5 : bin?.isPeak ? 1 : 0}
        data-bar-state={isActive ? "active" : isDimmed ? "dimmed" : "idle"}
        style={{
          transition: "fill-opacity 140ms ease, stroke-width 140ms ease",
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
      {chartBins.length === 0 || totalCount === 0 ? (
        <div
          className="w-full flex flex-col items-center justify-center rounded-[var(--radius-sm)] border border-dashed border-[var(--color-hairline)] bg-[var(--color-canvas)]/60 text-center px-4"
          style={{ height: resolvedHeight }}
        >
          <p className="text-xs font-medium text-[var(--color-ink)]">
            No distribution data for {getTimeframeEmptyHint(timeframe)}
          </p>
          <p className="text-[11px] text-[var(--color-body)] mt-0.5">
            Histogram bins appear once {unitLabel} are recorded.
          </p>
        </div>
      ) : (
        <div ref={rootRef} data-chart-interactive-root="true" className="w-full">
          <div className="relative w-full" style={{ height: resolvedHeight }}>
            {/* Layer 1: Column highlight backdrop BEHIND the SVG bars */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute z-0 flex items-stretch"
              style={plotInset}
            >
              {chartBins.map((bin, idx) => {
                const isHighlighted = hasHighlight && highlightedIndex === idx;
                return (
                  <div
                    key={`${bin.bucket}-bg-${idx}`}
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
                        style={{ backgroundColor: bin.fill }}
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
                  data={chartBins}
                  barCategoryGap="14%"
                  margin={{ top: 20, right: 8, left: 4, bottom: 0 }}
                >
                  <CartesianGrid
                    stroke="var(--color-hairline)"
                    strokeDasharray="3 3"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="shortLabel"
                    interval={0}
                    height={xAxisHeight}
                    tick={{
                      fill: CHART_LABEL_COLOR,
                      fontSize: axisTickFontSize,
                      fontFamily: "var(--font-mono)",
                    }}
                    axisLine={{ stroke: "var(--color-hairline)" }}
                    tickLine={false}
                    tickMargin={6}
                  />
                  <YAxis
                    tick={{
                      fill: CHART_AXIS_COLOR,
                      fontSize: axisTickFontSize,
                      fontFamily: "var(--font-mono)",
                    }}
                    axisLine={false}
                    tickLine={false}
                    allowDecimals={false}
                    width={yAxisWidth}
                  />
                  <Bar
                    dataKey="count"
                    name={unitLabel}
                    isAnimationActive={!reduceMotion}
                    animationBegin={60}
                    animationDuration={560}
                    animationEasing="ease-out"
                    shape={renderBinShape}
                  >
                    <LabelList
                      dataKey="shareLabel"
                      position="top"
                      fill={CHART_LABEL_COLOR}
                      fontSize={barLabelFontSize}
                      fontFamily="var(--font-mono)"
                    />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>

            {/* Layer 3: Strictly transparent interactive triggers aligned over the bins */}
            <div
              className="absolute z-20 flex items-stretch rounded-t-[var(--radius-sm)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-link)]"
              style={plotInset}
              role="slider"
              tabIndex={0}
              aria-label={`Histogram of ${totalCount} ${unitLabel}`}
              aria-valuemin={1}
              aria-valuemax={Math.max(chartBins.length, 1)}
              aria-valuenow={(highlightedIndex ?? 0) + 1}
              aria-valuetext={
                activeBin
                  ? `${activeBin.rangeLabel} (${activeBin.edgeRule}): ${activeBin.count} ${unitLabel}, ${activeBin.sharePct}% share${activeBin.isPeak ? ", peak bin" : ""}`
                  : `Use Left and Right arrow keys to inspect ${unitLabel} distribution`
              }
              onFocus={() => {
                if (chartBins.length > 0) {
                  const targetIdx = activeIndex ?? 0;
                  showFocus(targetIdx, colRefs.current[targetIdx]);
                }
              }}
              onBlur={hideFocus}
              onKeyDown={(e) => {
                if (chartBins.length === 0) return;
                const cur = activeIndex ?? 0;
                if (e.key === "ArrowLeft") {
                  e.preventDefault();
                  const next = Math.max(0, cur - 1);
                  showFocus(next, colRefs.current[next]);
                } else if (e.key === "ArrowRight") {
                  e.preventDefault();
                  const next = Math.min(chartBins.length - 1, cur + 1);
                  showFocus(next, colRefs.current[next]);
                } else if (e.key === "Home") {
                  e.preventDefault();
                  showFocus(0, colRefs.current[0]);
                } else if (e.key === "End") {
                  e.preventDefault();
                  const last = chartBins.length - 1;
                  showFocus(last, colRefs.current[last]);
                } else if (e.key === "Escape") {
                  hideFocus();
                }
              }}
            >
              {chartBins.map((bin, idx) => (
                <div
                  key={`${bin.bucket}-btn-${idx}`}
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
            open={Boolean(active && activeBin)}
            anchorRect={active?.anchorRect ?? null}
            preferredSide="top"
            title={activeBin?.rangeLabel}
            subtitle={
              activeBin
                ? `Bin rule: ${activeBin.edgeRule}${activeBin.isPeak ? " · Peak" : ""}`
                : undefined
            }
            rows={
              activeBin
                ? [
                    {
                      key: activeBin.bucket,
                      label: unitLabel.charAt(0).toUpperCase() + unitLabel.slice(1),
                      value: `${formatChartNumber(activeBin.count, 0)} ${unitLabel}`,
                      percentage: `${activeBin.sharePct}%`,
                      color: activeBin.fill,
                      marker: "square",
                    },
                  ]
                : []
            }
            totalRow={
              activeBin
                ? {
                    label: "Total",
                    value: `${formatChartNumber(totalCount, 0)} ${unitLabel}`,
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
