"use client";

import React, { useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  ZIndexLayer,
  DefaultZIndexes,
  usePlotArea,
  useXAxisScale,
  useYAxisScale,
} from "recharts";
import { useReducedMotion } from "framer-motion";
import type {
  DashboardDailyMetricPoint,
  DashboardAuditTrendPoint,
  DashboardTimeframe,
} from "@reachinternational/types";
import {
  allocatePercentagesTo100,
  formatChartDateTitle,
  formatChartHours,
  formatChartNumber,
} from "@reachinternational/utils";
import {
  ChartTooltipPortal,
  useInteractiveChartTooltip,
  type ChartAnchorRect,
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
import { useWebTypeScale } from "@/lib/preferences/store";

export type TrendMode = "hours" | "attendance" | "audit" | "outcomes";

export interface DailyTrendAreaChartProps {
  mode: TrendMode;
  data?: DashboardDailyMetricPoint[];
  byTimeframe?: Partial<Record<DashboardTimeframe, DashboardDailyMetricPoint[]>>;
  auditData?: DashboardAuditTrendPoint[];
  auditByTimeframe?: Partial<Record<DashboardTimeframe, DashboardAuditTrendPoint[]>>;
  height?: number;
}

interface TrendDatum {
  xKey: string;
  date: string;
  label: string;
  fullDate: string;
  primary: number;
  secondary: number;
}

interface PlotBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface MeasuredPoint {
  x: number;
  primaryY: number;
  secondaryY: number;
}

function selectReadableTicks(keys: string[], maxTicks: number): string[] {
  if (keys.length <= maxTicks) return keys;
  const result: string[] = [];
  const step = Math.ceil((keys.length - 1) / Math.max(maxTicks - 1, 1));
  for (let i = 0; i < keys.length; i += step) {
    result.push(keys[i]);
  }
  const last = keys[keys.length - 1];
  if (result[result.length - 1] !== last) {
    if (result.length >= maxTicks) result[result.length - 1] = last;
    else result.push(last);
  }
  return result;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function resolvePlotX(
  datum: TrendDatum,
  idx: number,
  total: number,
  plotArea: PlotBox,
  xScale: ((v: unknown) => number | undefined) | undefined
): number {
  const scaled = xScale ? xScale(datum.xKey) : undefined;
  if (typeof scaled === "number" && Number.isFinite(scaled)) {
    return scaled;
  }
  if (total <= 1) return plotArea.x + plotArea.width / 2;
  return plotArea.x + (idx / (total - 1)) * plotArea.width;
}

function resolvePlotY(
  value: number,
  plotArea: PlotBox,
  yScale: ((v: unknown) => number | undefined) | undefined
): number {
  const scaled = yScale ? yScale(value) : undefined;
  if (typeof scaled === "number" && Number.isFinite(scaled)) {
    return scaled;
  }
  return plotArea.y + plotArea.height;
}

interface LineCursorOverlayProps {
  chartData: TrendDatum[];
  highlightedIndex: number | null;
  mode: TrendMode;
  primaryColor: string;
  secondaryColor: string;
  onMeasure: (plotArea: PlotBox, points: MeasuredPoint[]) => void;
}

/**
 * Renders inside Recharts `<AreaChart>` so crosshair and dual-line dots align
 * directly with the SVG curve coordinates from Recharts' internal scales.
 */
function LineCursorOverlay({
  chartData,
  highlightedIndex,
  mode,
  primaryColor,
  secondaryColor,
  onMeasure,
}: LineCursorOverlayProps) {
  const plotArea = usePlotArea();
  const xScale = useXAxisScale();
  const yScale = useYAxisScale();

  useLayoutEffect(() => {
    if (!plotArea || plotArea.width <= 0 || plotArea.height <= 0 || chartData.length === 0) {
      return;
    }
    const points: MeasuredPoint[] = chartData.map((d, idx) => ({
      x: resolvePlotX(d, idx, chartData.length, plotArea, xScale),
      primaryY: resolvePlotY(d.primary, plotArea, yScale),
      secondaryY: mode !== "audit" ? resolvePlotY(d.secondary, plotArea, yScale) : plotArea.y + plotArea.height,
    }));
    onMeasure(
      {
        x: plotArea.x,
        y: plotArea.y,
        width: plotArea.width,
        height: plotArea.height,
      },
      points
    );
  }, [plotArea, xScale, yScale, chartData, mode, onMeasure]);

  if (
    !plotArea ||
    plotArea.width <= 0 ||
    plotArea.height <= 0 ||
    highlightedIndex === null ||
    highlightedIndex < 0 ||
    highlightedIndex >= chartData.length
  ) {
    return null;
  }

  const datum = chartData[highlightedIndex];
  const ptX = resolvePlotX(datum, highlightedIndex, chartData.length, plotArea, xScale);
  const ptPrimaryY = resolvePlotY(datum.primary, plotArea, yScale);
  const ptSecondaryY =
    mode !== "audit" ? resolvePlotY(datum.secondary, plotArea, yScale) : undefined;
  const overlapping =
    ptSecondaryY !== undefined && Math.abs(ptPrimaryY - ptSecondaryY) < 6;

  return (
    <>
      <ZIndexLayer zIndex={DefaultZIndexes.cursorLine}>
        <line
          data-testid="trend-crosshair"
          x1={ptX}
          y1={plotArea.y}
          x2={ptX}
          y2={plotArea.y + plotArea.height}
          stroke="var(--color-ink)"
          strokeOpacity={0.28}
          strokeWidth={1}
          strokeDasharray="3 3"
          pointerEvents="none"
        />
      </ZIndexLayer>
      <ZIndexLayer zIndex={DefaultZIndexes.activeDot}>
        <g pointerEvents="none">
          <circle
            cx={ptX}
            cy={ptPrimaryY}
            r={8.5}
            fill={primaryColor}
            fillOpacity={0.18}
          />
          <circle
            data-testid="trend-active-dot-primary"
            cx={ptX}
            cy={ptPrimaryY}
            r={4.5}
            fill={primaryColor}
            stroke="var(--color-canvas-elevated)"
            strokeWidth={2}
          />
          {ptSecondaryY !== undefined ? (
            <>
              <circle
                cx={ptX}
                cy={ptSecondaryY}
                r={8}
                fill={secondaryColor}
                fillOpacity={0.18}
              />
              <circle
                data-testid="trend-active-dot-secondary"
                cx={ptX}
                cy={ptSecondaryY}
                r={overlapping ? 3 : 4.25}
                fill={secondaryColor}
                stroke="var(--color-canvas-elevated)"
                strokeWidth={overlapping ? 1.5 : 2}
              />
            </>
          ) : null}
        </g>
      </ZIndexLayer>
    </>
  );
}

export const DailyTrendAreaChart = React.memo(function DailyTrendAreaChart({
  mode,
  data = [],
  byTimeframe,
  auditData = [],
  auditByTimeframe,
  height = 220,
}: DailyTrendAreaChartProps) {
  const mounted = useChartMounted();
  const isCompact = useIsCompactViewport();
  const timeframe = useAnalyticsTimeframe();
  const { scale: fontScale } = useWebTypeScale();
  const axisTickFontSize = Math.round((isCompact ? 10 : 11) * fontScale * 10) / 10;
  const reduceMotion = Boolean(useReducedMotion());
  const uid = useId().replace(/:/g, "");
  const chartBoxRef = useRef<HTMLDivElement | null>(null);
  const measuredRef = useRef<{ plotArea: PlotBox; points: MeasuredPoint[] } | null>(null);
  const lastPointerTypeRef = useRef<string>("mouse");
  const lastScrubAtRef = useRef<number>(0);
  const touchGestureRef = useRef<{
    startX: number;
    startY: number;
    axis: "x" | "y" | null;
    scrubbed: boolean;
  } | null>(null);

  const resolvedHeight = isCompact ? Math.min(height, 190) : height;
  const fallbackPlotBox = useMemo<PlotBox>(
    () => ({
      x: 42,
      y: 8,
      width: 220,
      height: Math.max(resolvedHeight - 38, 60),
    }),
    [resolvedHeight]
  );
  const [plotBox, setPlotBox] = useState<PlotBox | null>(null);
  const [boundsState, setBoundsState] = useState<{
    boundsRect: ChartAnchorRect;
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
    setTap,
  } = useInteractiveChartTooltip(timeframe);

  const activeDaily = useMemo(
    () => byTimeframe?.[timeframe] ?? data,
    [byTimeframe, timeframe, data]
  );
  const activeAudit = useMemo(
    () => auditByTimeframe?.[timeframe] ?? auditData,
    [auditByTimeframe, timeframe, auditData]
  );

  const chartData = useMemo<TrendDatum[]>(
    () =>
      mode === "audit"
        ? activeAudit.map((d, idx) => ({
            xKey: `${d.date || d.label}__${idx}`,
            date: d.date,
            label: d.label,
            fullDate: formatChartDateTitle(d.date, d.label),
            primary: d.events,
            secondary: 0,
          }))
        : mode === "attendance"
        ? activeDaily.map((d, idx) => ({
            xKey: `${d.date || d.label}__${idx}`,
            date: d.date,
            label: d.label,
            fullDate: formatChartDateTitle(d.date, d.label),
            primary: d.activeOperators ?? 0,
            secondary: d.logs,
          }))
        : mode === "outcomes"
        ? activeDaily.map((d, idx) => {
            const breakdowns = Math.max(d.breakdowns ?? 0, 0);
            const regular = Math.max((d.logs ?? 0) - breakdowns, 0);
            return {
              xKey: `${d.date || d.label}__${idx}`,
              date: d.date,
              label: d.label,
              fullDate: formatChartDateTitle(d.date, d.label),
              primary: regular,
              secondary: breakdowns,
            };
          })
        : activeDaily.map((d, idx) => ({
            xKey: `${d.date || d.label}__${idx}`,
            date: d.date,
            label: d.label,
            fullDate: formatChartDateTitle(d.date, d.label),
            primary: d.runningHours,
            secondary: d.overtimeHours,
          })),
    [mode, activeAudit, activeDaily]
  );

  const labelByXKey = useMemo(
    () => new Map(chartData.map((d) => [d.xKey, d.label])),
    [chartData]
  );

  const xTickKeys = useMemo(
    () => selectReadableTicks(chartData.map((d) => d.xKey), isCompact ? 4 : 6),
    [chartData, isCompact]
  );

  const hasData = chartData.some((d) => d.primary > 0 || d.secondary > 0);
  const outcomesTotals = useMemo(() => {
    if (mode !== "outcomes") return null;
    return chartData.reduce(
      (acc, d) => {
        acc.normal += d.primary;
        acc.breakdowns += d.secondary;
        acc.total += d.primary + d.secondary;
        return acc;
      },
      { normal: 0, breakdowns: 0, total: 0 }
    );
  }, [chartData, mode]);
  const maxSeriesVal = useMemo(
    () =>
      Math.max(
        ...chartData.map((d) => Math.max(d.primary, mode !== "audit" ? d.secondary : 0)),
        1
      ),
    [chartData, mode]
  );
  const baseYAxisWidth =
    maxSeriesVal >= 10000
      ? 46
      : maxSeriesVal >= 1000
      ? 40
      : isCompact
      ? 30
      : 36;
  const yAxisWidth = Math.ceil(baseYAxisWidth * Math.max(fontScale, 1));

  const primaryLabel =
    mode === "audit"
      ? "Audit Events"
      : mode === "attendance"
      ? "Active Operators"
      : mode === "outcomes"
      ? "Normal Shifts"
      : "Running Hours";
  const secondaryLabel =
    mode === "attendance"
      ? "Shift Logs"
      : mode === "outcomes"
      ? "Breakdowns"
      : "Overtime Hours";
  const primaryColor =
    mode === "audit" ? CHART_TONE_COLOR.violet : CHART_TONE_COLOR.primary;
  const secondaryColor =
    mode === "attendance"
      ? CHART_TONE_COLOR.success
      : mode === "outcomes"
      ? CHART_TONE_COLOR.error
      : CHART_TONE_COLOR.warning;

  const fmtPrimary = (v: number) =>
    mode === "hours"
      ? formatChartHours(v)
      : mode === "outcomes"
      ? `${formatChartNumber(v, 0)} ${v === 1 ? "entry" : "entries"}`
      : formatChartNumber(v, 0);
  const fmtSecondary = (v: number) =>
    mode === "hours"
      ? formatChartHours(v)
      : mode === "outcomes"
      ? `${formatChartNumber(v, 0)} ${v === 1 ? "entry" : "entries"}`
      : `${formatChartNumber(v, 0)} ${v === 1 ? "log" : "logs"}`;

  const handleMeasure = useCallback((nextPlot: PlotBox, nextPoints: MeasuredPoint[]) => {
    measuredRef.current = { plotArea: nextPlot, points: nextPoints };
    setPlotBox((prev) => {
      if (
        prev &&
        Math.abs(prev.x - nextPlot.x) < 0.5 &&
        Math.abs(prev.y - nextPlot.y) < 0.5 &&
        Math.abs(prev.width - nextPlot.width) < 0.5 &&
        Math.abs(prev.height - nextPlot.height) < 0.5
      ) {
        return prev;
      }
      return nextPlot;
    });
  }, []);

  const getIndexAndAnchor = useCallback(
    (clientX: number | null, clientY: number | null, explicitIndex?: number) => {
      const boxEl = chartBoxRef.current;
      if (!boxEl || chartData.length === 0) return null;
      const boxRect = boxEl.getBoundingClientRect();
      if (boxRect.width <= 0 || boxRect.height <= 0) return null;

      const activePlot = measuredRef.current?.plotArea ?? {
        x: 42,
        y: 8,
        width: Math.max(boxRect.width - 62, 60),
        height: Math.max(boxRect.height - 38, 60),
      };

      let idx: number;
      if (explicitIndex !== undefined) {
        idx = clamp(explicitIndex, 0, chartData.length - 1);
      } else {
        const relX = (clientX ?? boxRect.left + activePlot.x + activePlot.width) - boxRect.left;
        const ratio = clamp((relX - activePlot.x) / Math.max(activePlot.width, 1), 0, 1);
        idx =
          chartData.length <= 1
            ? 0
            : Math.round(ratio * (chartData.length - 1));
      }

      const measuredPt = measuredRef.current?.points[idx];
      const datum = chartData[idx];
      const ptX =
        measuredPt?.x ??
        (chartData.length <= 1
          ? activePlot.x + activePlot.width / 2
          : activePlot.x + (idx / (chartData.length - 1)) * activePlot.width);
      const ptPrimaryY =
        measuredPt?.primaryY ??
        activePlot.y + activePlot.height - (datum.primary / maxSeriesVal) * activePlot.height;
      const ptSecondaryY =
        mode !== "audit"
          ? measuredPt?.secondaryY ??
            activePlot.y + activePlot.height - (datum.secondary / maxSeriesVal) * activePlot.height
          : ptPrimaryY;

      let anchorY: number;
      if (clientY !== null && mode !== "audit") {
        const relY = clientY - boxRect.top;
        anchorY =
          Math.abs(relY - ptSecondaryY) < Math.abs(relY - ptPrimaryY)
            ? ptSecondaryY
            : ptPrimaryY;
      } else if (mode !== "audit") {
        anchorY = Math.min(ptPrimaryY, ptSecondaryY);
      } else {
        anchorY = ptPrimaryY;
      }

      const cx = boxRect.left + ptX;
      const cy = boxRect.top + anchorY;
      const half = 7;
      const anchorRect: ChartAnchorRect = {
        left: cx - half,
        top: cy - half,
        right: cx + half,
        bottom: cy + half,
        width: half * 2,
        height: half * 2,
      };

      const boundsRect: ChartAnchorRect = {
        left: boxRect.left,
        top: boxRect.top,
        right: boxRect.right,
        bottom: boxRect.top + activePlot.y + activePlot.height,
        width: boxRect.width,
        height: activePlot.y + activePlot.height,
      };

      return { index: idx, anchorRect, boundsRect };
    },
    [chartData, maxSeriesVal, mode]
  );

  const activeDatum = activeIndex !== null ? chartData[activeIndex] ?? null : null;
  const activeOutcomesShares = useMemo(() => {
    if (mode !== "outcomes" || !activeDatum) return null;
    const total = activeDatum.primary + activeDatum.secondary;
    if (total <= 0) return { normalPct: 0, breakdownPct: 0, total: 0 };
    const [normalPct, breakdownPct] = allocatePercentagesTo100(
      [activeDatum.primary, activeDatum.secondary],
      0
    );
    return { normalPct, breakdownPct, total };
  }, [mode, activeDatum]);
  const activeBoundsRect =
    boundsState?.timeframe === timeframe ? boundsState.boundsRect : null;
  const preferredSide = isCompact
    ? "top"
    : activeIndex !== null && chartData.length > 1 && activeIndex > (chartData.length - 1) * 0.55
    ? "left"
    : "right";
  const showSparseDots = chartData.length <= 12;

  const overlayStyle: React.CSSProperties = plotBox
    ? {
        left: plotBox.x,
        top: plotBox.y,
        width: Math.max(plotBox.width, 44),
        height: Math.max(plotBox.height, 44),
      }
    : {
        left: fallbackPlotBox.x,
        right: 20,
        top: fallbackPlotBox.y,
        bottom: 30,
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
            No activity recorded for {getTimeframeEmptyHint(timeframe)}
          </p>
          <p className="text-[11px] text-[var(--color-body)] mt-0.5">
            Trend line populates automatically as entries arrive.
          </p>
        </div>
      ) : (
        <div ref={rootRef} data-chart-interactive-root="true" className="w-full">
          <div className="flex items-center gap-4 mb-2 text-[11px] text-[var(--color-body)] flex-wrap">
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span
                aria-hidden="true"
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: primaryColor }}
              />
              {outcomesTotals ? (
                <span>
                  Normal (
                  <AnimatedChartNumber
                    key={`${timeframe}-normal-${outcomesTotals.normal}`}
                    value={outcomesTotals.normal}
                    durationMs={520}
                  />
                  )
                </span>
              ) : (
                primaryLabel
              )}
            </span>
            {mode !== "audit" ? (
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span
                  aria-hidden="true"
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: secondaryColor }}
                />
                {outcomesTotals ? (
                  <span>
                    Breakdowns (
                    <AnimatedChartNumber
                      key={`${timeframe}-bd-${outcomesTotals.breakdowns}`}
                      value={outcomesTotals.breakdowns}
                      durationMs={520}
                    />
                    )
                  </span>
                ) : (
                  secondaryLabel
                )}
              </span>
            ) : null}
          </div>

          <div
            ref={chartBoxRef}
            className="relative w-full"
            style={{ height: resolvedHeight }}
          >
            {/* Recharts SVG with dual-line curves, vertical crosshair & line dots */}
            <div className="relative z-10 w-full h-full">
              <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                <AreaChart
                  key={timeframe}
                  data={chartData}
                  margin={{ top: 8, right: 20, left: 4, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id={`${uid}-primary`} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor={primaryColor} stopOpacity={0.22} />
                      <stop offset="95%" stopColor={primaryColor} stopOpacity={0.01} />
                    </linearGradient>
                    <linearGradient id={`${uid}-secondary`} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor={secondaryColor} stopOpacity={0.18} />
                      <stop offset="95%" stopColor={secondaryColor} stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid
                    stroke="var(--color-hairline)"
                    strokeDasharray="3 3"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="xKey"
                    ticks={xTickKeys}
                    tickFormatter={(val) => labelByXKey.get(String(val)) ?? String(val)}
                    interval={0}
                    height={Math.ceil(30 * Math.max(fontScale, 1))}
                    tick={{
                      fill: CHART_AXIS_COLOR,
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
                    allowDecimals={mode === "hours"}
                    width={yAxisWidth}
                  />
                  <Area
                    type="monotone"
                    dataKey="primary"
                    name={primaryLabel}
                    stroke={primaryColor}
                    strokeWidth={2}
                    fill={`url(#${uid}-primary)`}
                    dot={
                      showSparseDots
                        ? {
                            r: 2.5,
                            strokeWidth: 1.5,
                            stroke: "var(--color-canvas-elevated)",
                            fill: primaryColor,
                          }
                        : false
                    }
                    activeDot={false}
                    isAnimationActive={!reduceMotion}
                    animationBegin={60}
                    animationDuration={560}
                    animationEasing="ease-out"
                  />
                  {mode !== "audit" ? (
                    <Area
                      type="monotone"
                      dataKey="secondary"
                      name={secondaryLabel}
                      stroke={secondaryColor}
                      strokeWidth={1.75}
                      fill={`url(#${uid}-secondary)`}
                      dot={
                        showSparseDots
                          ? {
                              r: 2,
                              strokeWidth: 1.5,
                              stroke: "var(--color-canvas-elevated)",
                              fill: secondaryColor,
                            }
                          : false
                      }
                      activeDot={false}
                      isAnimationActive={!reduceMotion}
                      animationBegin={60}
                      animationDuration={560}
                      animationEasing="ease-out"
                    />
                  ) : null}
                  <LineCursorOverlay
                    chartData={chartData}
                    highlightedIndex={activeIndex}
                    mode={mode}
                    primaryColor={primaryColor}
                    secondaryColor={secondaryColor}
                    onMeasure={handleMeasure}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>

            {/* Plot-aligned transparent continuous line scrubber for hover, touch tap/scrub & keyboard */}
            <div
              data-testid="trend-line-scrubber"
              className="absolute z-20 min-h-[44px] bg-transparent cursor-default touch-pan-y select-none rounded-[var(--radius-sm)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-link)]"
              style={overlayStyle}
              role="slider"
              tabIndex={0}
              aria-label={`${primaryLabel} trend`}
              aria-valuemin={1}
              aria-valuemax={Math.max(chartData.length, 1)}
              aria-valuenow={(activeIndex ?? 0) + 1}
              aria-valuetext={
                activeDatum
                  ? `${activeDatum.fullDate}: ${primaryLabel} ${fmtPrimary(activeDatum.primary)}${
                      mode !== "audit"
                        ? `, ${secondaryLabel} ${fmtSecondary(activeDatum.secondary)}`
                        : ""
                    }`
                  : `Use Left and Right arrow keys to inspect ${primaryLabel}`
              }
              onFocus={() => {
                if (chartData.length === 0) return;
                const targetIdx = activeIndex ?? chartData.length - 1;
                const resolved = getIndexAndAnchor(null, null, targetIdx);
                if (resolved) {
                  setBoundsState({ boundsRect: resolved.boundsRect, timeframe });
                  showFocus(resolved.index, resolved.anchorRect);
                }
              }}
              onBlur={hideFocus}
              onKeyDown={(e) => {
                if (chartData.length === 0) return;
                const cur = activeIndex ?? chartData.length - 1;
                let nextIdx: number | null = null;
                if (e.key === "ArrowLeft") {
                  e.preventDefault();
                  nextIdx = Math.max(0, cur - 1);
                } else if (e.key === "ArrowRight") {
                  e.preventDefault();
                  nextIdx = Math.min(chartData.length - 1, cur + 1);
                } else if (e.key === "Home") {
                  e.preventDefault();
                  nextIdx = 0;
                } else if (e.key === "End") {
                  e.preventDefault();
                  nextIdx = chartData.length - 1;
                } else if (e.key === "Escape") {
                  hideFocus();
                  return;
                }
                if (nextIdx !== null) {
                  const resolved = getIndexAndAnchor(null, null, nextIdx);
                  if (resolved) {
                    setBoundsState({ boundsRect: resolved.boundsRect, timeframe });
                    showFocus(resolved.index, resolved.anchorRect);
                  }
                }
              }}
              onTouchStart={(e) => {
                lastPointerTypeRef.current = "touch";
                const touch = e.touches[0];
                if (!touch) return;
                touchGestureRef.current = {
                  startX: touch.clientX,
                  startY: touch.clientY,
                  axis: null,
                  scrubbed: false,
                };
              }}
              onTouchMove={(e) => {
                const state = touchGestureRef.current;
                const touch = e.touches[0];
                if (!state || !touch) return;
                if (state.axis === "y") return;
                const dx = Math.abs(touch.clientX - state.startX);
                const dy = Math.abs(touch.clientY - state.startY);
                if (state.axis === null) {
                  if (dx < 6 && dy < 6) return;
                  if (dy > dx) {
                    state.axis = "y";
                    return;
                  }
                  state.axis = "x";
                }
                state.scrubbed = true;
                lastScrubAtRef.current = Date.now();
                const resolved = getIndexAndAnchor(touch.clientX, touch.clientY);
                if (resolved) {
                  setBoundsState({ boundsRect: resolved.boundsRect, timeframe });
                  setTap(resolved.index, resolved.anchorRect);
                }
              }}
              onTouchEnd={() => {
                if (touchGestureRef.current?.scrubbed) {
                  lastScrubAtRef.current = Date.now();
                  window.setTimeout(() => {
                    touchGestureRef.current = null;
                  }, 320);
                } else {
                  touchGestureRef.current = null;
                }
              }}
              onPointerDown={(e) => {
                lastPointerTypeRef.current = e.pointerType || "mouse";
              }}
              onPointerEnter={(e) => {
                lastPointerTypeRef.current = e.pointerType || "mouse";
                if (e.pointerType !== "touch") {
                  const resolved = getIndexAndAnchor(e.clientX, e.clientY);
                  if (resolved) {
                    setBoundsState({ boundsRect: resolved.boundsRect, timeframe });
                    showHover(resolved.index, resolved.anchorRect);
                  }
                }
              }}
              onPointerMove={(e) => {
                lastPointerTypeRef.current = e.pointerType || "mouse";
                if (e.pointerType !== "touch") {
                  const resolved = getIndexAndAnchor(e.clientX, e.clientY);
                  if (resolved) {
                    setBoundsState({ boundsRect: resolved.boundsRect, timeframe });
                    showHover(resolved.index, resolved.anchorRect);
                  }
                }
              }}
              onPointerLeave={(e) => {
                if (e.pointerType !== "touch") {
                  hideHover();
                }
              }}
              onClick={(e) => {
                if (
                  touchGestureRef.current?.scrubbed ||
                  Date.now() - lastScrubAtRef.current < 450
                ) {
                  return;
                }
                const resolved = getIndexAndAnchor(e.clientX, e.clientY);
                if (!resolved) return;
                setBoundsState({ boundsRect: resolved.boundsRect, timeframe });
                if (lastPointerTypeRef.current === "touch") {
                  toggleTap(resolved.index, resolved.anchorRect);
                } else {
                  showHover(resolved.index, resolved.anchorRect);
                }
              }}
            />
          </div>

          <ChartTooltipPortal
            open={Boolean(active && activeDatum)}
            anchorRect={active?.anchorRect ?? null}
            boundsRect={activeBoundsRect}
            preferredSide={preferredSide}
            title={activeDatum?.fullDate}
            rows={
              activeDatum
                ? [
                    {
                      key: "primary",
                      label: primaryLabel,
                      value: fmtPrimary(activeDatum.primary),
                      percentage: activeOutcomesShares
                        ? `${activeOutcomesShares.normalPct}%`
                        : undefined,
                      color: primaryColor,
                      marker: "dot",
                    },
                    ...(mode !== "audit"
                      ? [
                          {
                            key: "secondary",
                            label: secondaryLabel,
                            value: fmtSecondary(activeDatum.secondary),
                            percentage: activeOutcomesShares
                              ? `${activeOutcomesShares.breakdownPct}%`
                              : undefined,
                            color: secondaryColor,
                            marker: "dot" as const,
                          },
                        ]
                      : []),
                  ]
                : []
            }
            totalRow={
              activeDatum && activeOutcomesShares
                ? {
                    label: "Total",
                    value: `${formatChartNumber(activeOutcomesShares.total, 0)} ${
                      activeOutcomesShares.total === 1 ? "entry" : "entries"
                    }`,
                    percentage: activeOutcomesShares.total > 0 ? "100%" : "0%",
                  }
                : undefined
            }
          />
        </div>
      )}
    </ChartTransitionContainer>
  );
});
