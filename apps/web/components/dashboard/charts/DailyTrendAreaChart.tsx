"use client";

import React, { useId, useMemo, useRef, useState } from "react";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
} from "recharts";
import { useReducedMotion } from "framer-motion";
import type {
  DashboardDailyMetricPoint,
  DashboardAuditTrendPoint,
  DashboardTimeframe,
} from "@reachinternational/types";
import {
  formatChartDateTitle,
  formatChartHours,
  formatChartNumber,
} from "@reachinternational/utils";
import {
  ChartTooltipPortal,
  useInteractiveChartTooltip,
} from "./ChartTooltip";
import {
  CHART_AXIS_COLOR,
  CHART_TONE_COLOR,
  ChartTransitionContainer,
  getTimeframeEmptyHint,
  useAnalyticsTimeframe,
  useChartMounted,
  useIsCompactViewport,
} from "./chart-theme";

export type TrendMode = "hours" | "attendance" | "audit";

export interface DailyTrendAreaChartProps {
  mode: TrendMode;
  data?: DashboardDailyMetricPoint[];
  byTimeframe?: Partial<Record<DashboardTimeframe, DashboardDailyMetricPoint[]>>;
  auditData?: DashboardAuditTrendPoint[];
  auditByTimeframe?: Partial<Record<DashboardTimeframe, DashboardAuditTrendPoint[]>>;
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
    if (result.length >= maxTicks) result[result.length - 1] = last;
    else result.push(last);
  }
  return result;
}

export function DailyTrendAreaChart({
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
  const reduceMotion = Boolean(useReducedMotion());
  const uid = useId().replace(/:/g, "");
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

  const activeDaily = useMemo(() => byTimeframe?.[timeframe] ?? data, [byTimeframe, timeframe, data]);
  const activeAudit = useMemo(
    () => auditByTimeframe?.[timeframe] ?? auditData,
    [auditByTimeframe, timeframe, auditData]
  );

  const chartData = useMemo(
    () =>
      mode === "audit"
        ? activeAudit.map((d) => ({
            date: d.date,
            label: d.label,
            fullDate: formatChartDateTitle(d.date, d.label),
            primary: d.events,
            secondary: 0,
          }))
        : mode === "attendance"
        ? activeDaily.map((d) => ({
            date: d.date,
            label: d.label,
            fullDate: formatChartDateTitle(d.date, d.label),
            primary: d.activeOperators ?? 0,
            secondary: d.logs,
          }))
        : activeDaily.map((d) => ({
            date: d.date,
            label: d.label,
            fullDate: formatChartDateTitle(d.date, d.label),
            primary: d.runningHours,
            secondary: d.overtimeHours,
          })),
    [mode, activeAudit, activeDaily]
  );

  const hasData = chartData.some((d) => d.primary > 0 || d.secondary > 0);
  const resolvedHeight = isCompact ? Math.min(height, 190) : height;
  const xTicks = useMemo(
    () => selectReadableTicks(chartData.map((d) => d.label), isCompact ? 4 : 6),
    [chartData, isCompact]
  );

  const primaryLabel =
    mode === "audit"
      ? "Audit Events"
      : mode === "attendance"
      ? "Active Operators"
      : "Running Hours";
  const secondaryLabel = mode === "attendance" ? "Shift Logs" : "Overtime Hours";
  const primaryColor =
    mode === "audit" ? CHART_TONE_COLOR.violet : CHART_TONE_COLOR.primary;
  const secondaryColor =
    mode === "attendance" ? CHART_TONE_COLOR.success : CHART_TONE_COLOR.warning;

  const fmtPrimary = (v: number) =>
    mode === "hours" ? formatChartHours(v) : formatChartNumber(v, 0);
  const fmtSecondary = (v: number) =>
    mode === "hours"
      ? formatChartHours(v)
      : `${formatChartNumber(v, 0)} ${v === 1 ? "log" : "logs"}`;

  const activeDatum = activeIndex !== null ? chartData[activeIndex] ?? null : null;
  const pressedIndex = pressedState?.timeframe === timeframe ? pressedState.index : null;
  const highlightedIndex = pressedIndex ?? activeIndex;
  const hasHighlight =
    highlightedIndex !== null && highlightedIndex >= 0 && highlightedIndex < chartData.length;
  const plotInset = { top: 8, right: 20, bottom: 30, left: 42 } as const;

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
                className="w-2.5 h-2.5 rounded-full"
                style={{ backgroundColor: primaryColor }}
              />
              {primaryLabel}
            </span>
            {mode !== "audit" ? (
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span
                  aria-hidden="true"
                  className="w-2.5 h-2.5 rounded-[2px]"
                  style={{ backgroundColor: secondaryColor }}
                />
                {secondaryLabel}
              </span>
            ) : null}
          </div>

          <div className="relative w-full" style={{ height: resolvedHeight }}>
            {/* Layer 1: Column highlight backdrop BEHIND the SVG area chart */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute z-0 flex items-stretch"
              style={plotInset}
            >
              {chartData.map((d, idx) => {
                const isHighlighted = hasHighlight && highlightedIndex === idx;
                return (
                  <div
                    key={`${d.date || d.label}-bg-${idx}`}
                    data-chart-col-backdrop={isHighlighted ? "active" : "idle"}
                    className={`relative flex-1 min-w-0 h-full transition-colors duration-150 ${
                      isHighlighted
                        ? "bg-[var(--color-hairline-soft)] border-x border-[var(--color-ink)]/15"
                        : "bg-transparent"
                    }`}
                  >
                    {isHighlighted ? (
                      <span
                        className="absolute inset-x-0.5 bottom-0 h-[2px] rounded-full"
                        style={{ backgroundColor: primaryColor }}
                      />
                    ) : null}
                  </div>
                );
              })}
            </div>

            {/* Layer 2: Recharts SVG above backdrop */}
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
                    allowDecimals={mode === "hours"}
                    width={38}
                  />
                  <Area
                    type="monotone"
                    dataKey="primary"
                    name={primaryLabel}
                    stroke={primaryColor}
                    strokeWidth={2}
                    fill={`url(#${uid}-primary)`}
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
                      activeDot={false}
                      isAnimationActive={!reduceMotion}
                      animationBegin={60}
                      animationDuration={560}
                      animationEasing="ease-out"
                    />
                  ) : null}
                </AreaChart>
              </ResponsiveContainer>
            </div>

            {/* Layer 3: Strictly transparent interactive triggers for hover, focus, press & tap */}
            <div
              className="absolute z-20 flex items-stretch rounded-t-[var(--radius-sm)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-link)]"
              style={plotInset}
              role="slider"
              tabIndex={0}
              aria-label={`${primaryLabel} trend`}
              aria-valuemin={1}
              aria-valuemax={Math.max(chartData.length, 1)}
              aria-valuenow={(highlightedIndex ?? 0) + 1}
              aria-valuetext={
                activeDatum
                  ? `${activeDatum.fullDate}: ${primaryLabel} ${fmtPrimary(activeDatum.primary)}${
                      mode !== "audit" ? `, ${secondaryLabel} ${fmtSecondary(activeDatum.secondary)}` : ""
                    }`
                  : `Use Left and Right arrow keys to inspect ${primaryLabel}`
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
                  className="flex-1 min-w-0 h-full bg-transparent cursor-pointer touch-manipulation"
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
                      key: "primary",
                      label: primaryLabel,
                      value: fmtPrimary(activeDatum.primary),
                      color: primaryColor,
                      marker: "dot",
                    },
                    ...(mode !== "audit"
                      ? [
                          {
                            key: "secondary",
                            label: secondaryLabel,
                            value: fmtSecondary(activeDatum.secondary),
                            color: secondaryColor,
                            marker: "square" as const,
                          },
                        ]
                      : []),
                  ]
                : []
            }
          />
        </div>
      )}
    </ChartTransitionContainer>
  );
}
