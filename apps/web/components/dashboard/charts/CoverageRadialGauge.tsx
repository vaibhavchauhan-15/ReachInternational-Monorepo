"use client";

import React, { useEffect } from "react";
import { animate, motion, useMotionValue, useReducedMotion } from "framer-motion";
import type { DashboardChartTone, DashboardTimeframe } from "@reachinternational/types";
import { AnimatedChartNumber, CHART_TONE_COLOR, useAnalyticsTimeframe } from "./chart-theme";

export interface CoverageRadialGaugeSlice {
  completed: number;
  total: number;
  label: string;
  sublabel?: string;
  tone?: DashboardChartTone;
}

export interface CoverageRadialGaugeProps {
  completed: number;
  total: number;
  label: string;
  sublabel?: string;
  tone?: DashboardChartTone;
  byTimeframe?: Partial<Record<DashboardTimeframe, CoverageRadialGaugeSlice>>;
  size?: number;
}

export const CoverageRadialGauge = React.memo(function CoverageRadialGauge({
  completed,
  total,
  label,
  sublabel,
  tone = "primary",
  byTimeframe,
  size = 132,
}: CoverageRadialGaugeProps) {
  const timeframe = useAnalyticsTimeframe();
  const reduceMotion = Boolean(useReducedMotion());
  const slice = byTimeframe?.[timeframe];

  const activeCompleted = slice?.completed ?? completed;
  const activeTotal = slice?.total ?? total;
  const activeLabel = slice?.label ?? label;
  const activeSublabel = slice?.sublabel ?? sublabel;
  const activeTone = slice?.tone ?? tone;

  const safeTotal = Math.max(activeTotal, 0);
  const ratio = safeTotal > 0 ? Math.min(Math.max(activeCompleted / safeTotal, 0), 1) : 0;
  const pct = Math.round(ratio * 100);
  const strokeWidth = 10;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference * (1 - ratio);
  const strokeColor = CHART_TONE_COLOR[activeTone];

  const dashOffset = useMotionValue(reduceMotion ? strokeDashoffset : circumference);

  useEffect(() => {
    if (reduceMotion) {
      dashOffset.set(strokeDashoffset);
      return;
    }

    dashOffset.set(circumference);
    const controls = animate(dashOffset, strokeDashoffset, {
      duration: 0.58,
      ease: [0.16, 1, 0.3, 1],
    });
    return () => controls.stop();
  }, [strokeDashoffset, circumference, timeframe, reduceMotion, dashOffset]);

  return (
    <div className="flex flex-col @[280px]:flex-row items-center gap-4">
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="var(--color-hairline-soft)"
            strokeWidth={strokeWidth}
          />
          <motion.circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={strokeColor}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            style={{ strokeDashoffset: dashOffset }}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-2xl font-bold tabular-nums text-[var(--color-ink)] leading-none">
            <AnimatedChartNumber
              key={`${timeframe}-${pct}`}
              value={pct}
              suffix="%"
              durationMs={540}
            />
          </span>
          <span className="text-[10px] font-mono uppercase tracking-wider text-[var(--color-body)] mt-1 tabular-nums">
            {activeCompleted}/{safeTotal}
          </span>
        </div>
      </div>

      <div className="min-w-0 text-center @[280px]:text-left space-y-1">
        <p className="text-sm font-semibold text-[var(--color-ink)]">{activeLabel}</p>
        {activeSublabel ? (
          <p className="text-xs text-[var(--color-body)] leading-relaxed">{activeSublabel}</p>
        ) : null}
      </div>
    </div>
  );
});
