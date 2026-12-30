"use client";

import React, { useMemo, useRef } from "react";
import {
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Sector,
  type PieSectorShapeProps,
} from "recharts";
import { useReducedMotion } from "framer-motion";
import type { DashboardSeriesItem, DashboardTimeframe } from "@reachinternational/types";
import { allocatePercentagesTo100, formatChartNumber } from "@reachinternational/utils";
import { haptics } from "@/lib/haptics";
import {
  ChartTooltipPortal,
  useInteractiveChartTooltip,
} from "./ChartTooltip";
import { CHART_PILL_ROW_BASE_CLASS } from "./ChartInteractivePrimitives";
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

export interface CompositionDonutChartProps {
  items: DashboardSeriesItem[];
  byTimeframe?: Partial<Record<DashboardTimeframe, DashboardSeriesItem[]>>;
  centerValue?: string | number;
  centerByTimeframe?: Partial<Record<DashboardTimeframe, string | number>>;
  centerLabel?: string;
  unit?: string;
  height?: number;
}

export const CompositionDonutChart = React.memo(function CompositionDonutChart({
  items,
  byTimeframe,
  centerValue,
  centerByTimeframe,
  centerLabel = "TOTAL",
  unit = "",
  height = 200,
}: CompositionDonutChartProps) {
  const mounted = useChartMounted();
  const isCompact = useIsCompactViewport();
  const timeframe = useAnalyticsTimeframe();
  const reduceMotion = Boolean(useReducedMotion());
  const ringRef = useRef<HTMLDivElement>(null);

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
  const total = useMemo(() => activeItems.reduce((acc, item) => acc + item.value, 0), [activeItems]);
  const percentages = useMemo(
    () => allocatePercentagesTo100(activeItems.map((i) => i.value), 0),
    [activeItems]
  );

  // Pair non-zero slices with their canonical index in activeItems so active slice & legend stay 1:1
  const nonZeroSlices = useMemo(
    () =>
      activeItems
        .map((item, index) => ({ ...item, itemIndex: index, pct: percentages[index] ?? 0 }))
        .filter((item) => item.value > 0),
    [activeItems, percentages]
  );

  const resolvedCenterValue =
    centerByTimeframe?.[timeframe] ?? (byTimeframe ? total : centerValue ?? total);
  const resolvedHeight = isCompact ? Math.min(height, 172) : Math.min(height, 196);

  const activeItem = activeIndex !== null ? activeItems[activeIndex] ?? null : null;
  const activePct = activeIndex !== null ? percentages[activeIndex] ?? 0 : 0;
  const unitText = unit ? ` ${unit}` : "";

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
      {total === 0 || nonZeroSlices.length === 0 ? (
        <div
          className="w-full flex flex-col items-center justify-center rounded-[var(--radius-sm)] border border-dashed border-[var(--color-hairline)] bg-[var(--color-canvas)]/60 text-center px-4"
          style={{ height: resolvedHeight }}
        >
          <p className="text-xs font-medium text-[var(--color-ink)]">
            No distribution records for {getTimeframeEmptyHint(timeframe)}
          </p>
          <p className="text-[11px] text-[var(--color-body)] mt-0.5">
            Breakdown slices populate as records become active.
          </p>
        </div>
      ) : (
        <div
          ref={rootRef}
          data-chart-interactive-root="true"
          className="flex flex-col @[380px]:flex-row items-center gap-3.5"
        >
          <div
            ref={ringRef}
            className="relative w-[164px] @[380px]:w-[148px] shrink-0"
            style={{ height: resolvedHeight }}
          >
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <PieChart key={timeframe}>
                <Pie
                  data={nonZeroSlices}
                  dataKey="value"
                  nameKey="label"
                  cx="50%"
                  cy="50%"
                  startAngle={90}
                  endAngle={-270}
                  innerRadius="58%"
                  outerRadius="81%"
                  paddingAngle={nonZeroSlices.length > 1 ? 2.5 : 0}
                  stroke="none"
                  isAnimationActive={!reduceMotion}
                  animationBegin={60}
                  animationDuration={560}
                  animationEasing="ease-out"
                  shape={(shapeProps: PieSectorShapeProps) => {
                    const {
                      cx,
                      cy,
                      innerRadius: ir,
                      outerRadius: or,
                      startAngle,
                      endAngle,
                      cornerRadius,
                      payload,
                    } = shapeProps;
                    const slice = payload as
                      | { itemIndex?: number; tone?: keyof typeof CHART_TONE_COLOR }
                      | undefined;
                    const itemIndex = slice?.itemIndex;
                    const toneColor =
                      slice?.tone ? CHART_TONE_COLOR[slice.tone] : CHART_TONE_COLOR.primary;
                    const isSelected = itemIndex !== undefined && activeIndex === itemIndex;
                    const hasSelection = activeIndex !== null;

                    if (isSelected) {
                      return (
                        <g
                          data-pie-sector-state="selected"
                          className="cursor-pointer outline-none"
                          style={{
                            filter: `drop-shadow(0 3px 8px color-mix(in srgb, ${toneColor} 34%, transparent))`,
                          }}
                        >
                          {/* Outer semantic accent halo ring */}
                          <Sector
                            cx={cx}
                            cy={cy}
                            innerRadius={or + 4.5}
                            outerRadius={or + 7.5}
                            startAngle={startAngle}
                            endAngle={endAngle}
                            cornerRadius={2}
                            fill={toneColor}
                            fillOpacity={0.34}
                            pointerEvents="none"
                          />
                          {/* Popped-out active category sector */}
                          <Sector
                            cx={cx}
                            cy={cy}
                            innerRadius={Math.max(ir - 1.5, 0)}
                            outerRadius={or + 3.5}
                            startAngle={startAngle}
                            endAngle={endAngle}
                            cornerRadius={3}
                            fill={toneColor}
                            fillOpacity={1}
                            stroke="var(--color-canvas-elevated)"
                            strokeWidth={1.75}
                          />
                        </g>
                      );
                    }

                    return (
                      <Sector
                        cx={cx}
                        cy={cy}
                        innerRadius={ir}
                        outerRadius={or}
                        startAngle={startAngle}
                        endAngle={endAngle}
                        cornerRadius={cornerRadius ?? 2}
                        fill={toneColor}
                        fillOpacity={!hasSelection ? 1 : 0.34}
                        stroke="none"
                        data-pie-sector-state={hasSelection ? "dimmed" : "idle"}
                        className="cursor-pointer outline-none"
                        style={{ transition: "fill-opacity 150ms ease" }}
                      />
                    );
                  }}
                  onMouseEnter={(_, sliceIdx) => {
                    const slice = nonZeroSlices[sliceIdx];
                    if (slice) showHover(slice.itemIndex, ringRef.current);
                  }}
                  onMouseLeave={hideHover}
                  onClick={(_, sliceIdx) => {
                    const slice = nonZeroSlices[sliceIdx];
                    if (slice) toggleTap(slice.itemIndex, ringRef.current);
                  }}
                >
                  {nonZeroSlices.map((slice) => (
                    <Cell
                      key={slice.key}
                      fill={CHART_TONE_COLOR[slice.tone]}
                      className="cursor-pointer outline-none"
                    />
                  ))}
                </Pie>
              </PieChart>
            </ResponsiveContainer>

            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-2">
              <span className="text-xl font-bold tabular-nums text-[var(--color-ink)] leading-none">
                {activeItem ? (
                  formatChartNumber(activeItem.value, 0)
                ) : typeof resolvedCenterValue === "number" ? (
                  <AnimatedChartNumber
                    key={`${timeframe}-center-${resolvedCenterValue}`}
                    value={resolvedCenterValue}
                    durationMs={540}
                  />
                ) : (
                  resolvedCenterValue
                )}
              </span>
              <span className="text-[10px] font-mono uppercase tracking-wider text-[var(--color-body)] mt-1 truncate max-w-[84px]">
                {activeItem ? `${activePct}%` : centerLabel}
              </span>
            </div>
          </div>

          <div
            role="group"
            aria-label={centerLabel}
            data-testid="donut-legend-group"
            className="w-full flex-1 min-w-0 space-y-1.5"
          >
            {activeItems.map((item, idx) => {
              const pct = percentages[idx] ?? 0;
              const isSelected = activeIndex === idx;
              const isDimmed = activeIndex !== null && !isSelected;
              const toneColor = CHART_TONE_COLOR[item.tone];

              return (
                <button
                  key={item.key}
                  type="button"
                  aria-pressed={isSelected}
                  data-testid="donut-legend-item"
                  onPointerEnter={(e) => {
                    if (e.pointerType !== "touch") {
                      showHover(idx, ringRef.current);
                    }
                  }}
                  onPointerLeave={(e) => {
                    if (e.pointerType !== "touch") {
                      hideHover();
                    }
                  }}
                  onFocus={() => showFocus(idx, ringRef.current)}
                  onBlur={hideFocus}
                  onClick={() => {
                    haptics.select();
                    toggleTap(idx, ringRef.current);
                  }}
                  className={`${CHART_PILL_ROW_BASE_CLASS} min-h-[44px] lg:min-h-[34px] [@media(pointer:coarse)]:min-h-[44px] px-2.5 @[380px]:px-3 py-1.5 text-xs ${
                    isDimmed ? "opacity-60" : "opacity-100"
                  }`}
                  style={
                    isSelected
                      ? {
                          backgroundColor: `color-mix(in srgb, ${toneColor} 11%, var(--color-canvas-elevated))`,
                          borderColor: `color-mix(in srgb, ${toneColor} 58%, transparent)`,
                          boxShadow: `0 0 0 1px color-mix(in srgb, ${toneColor} 20%, transparent)`,
                        }
                      : undefined
                  }
                >
                  <div className="flex items-center gap-1.5 @[280px]:gap-2 min-w-0">
                    <span
                      aria-hidden="true"
                      className={`w-2.5 h-2.5 rounded-full shrink-0 transition-transform ${
                        isSelected ? "scale-125" : ""
                      }`}
                      style={{
                        backgroundColor: toneColor,
                        boxShadow: isSelected
                          ? `0 0 0 3px color-mix(in srgb, ${toneColor} 26%, transparent)`
                          : undefined,
                      }}
                    />
                    <span
                      title={item.label}
                      className={`truncate ${
                        isSelected
                          ? "font-semibold text-[var(--color-ink)]"
                          : "font-medium text-[var(--color-body)]"
                      }`}
                    >
                      {item.label}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 @[280px]:gap-2 shrink-0 font-mono tabular-nums">
                    <span className="font-semibold text-[var(--color-ink)]">
                      {formatChartNumber(item.value, 0)}
                      {unitText ? <span className="sr-only">{unitText}</span> : null}
                    </span>
                    <span
                      className="text-[11px] min-w-[26px] @[280px]:w-9 text-right"
                      style={{ color: isSelected ? CHART_LABEL_COLOR : CHART_AXIS_COLOR }}
                    >
                      {pct}%
                    </span>
                  </div>
                </button>
              );
            })}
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
                      label: activeItem.label,
                      value: `${formatChartNumber(activeItem.value, 0)}${unitText}`,
                      percentage: `${activePct}%`,
                      color: CHART_TONE_COLOR[activeItem.tone],
                    },
                  ]
                : []
            }
            totalRow={
              activeItem
                ? {
                    label: "Total",
                    value: `${formatChartNumber(total, 0)}${unitText}`,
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
