"use client";

import React from "react";
import type { DashboardDailyMetricPoint, DashboardTimeframe } from "@reachinternational/types";
import { DailyTrendAreaChart } from "./DailyTrendAreaChart";

export interface ShiftOutcomesBarChartProps {
  data: DashboardDailyMetricPoint[];
  byTimeframe?: Partial<Record<DashboardTimeframe, DashboardDailyMetricPoint[]>>;
  height?: number;
}

/**
 * Unified dual-line outcomes trend chart (Normal Shifts vs Breakdowns).
 * Delegates directly to `DailyTrendAreaChart` (`mode="outcomes"`) so every role
 * across Web and Mobile consistently renders an interactive, touch-responsive line graph.
 */
export const ShiftOutcomesBarChart = React.memo(function ShiftOutcomesBarChart({
  data,
  byTimeframe,
  height = 220,
}: ShiftOutcomesBarChartProps) {
  return (
    <DailyTrendAreaChart
      mode="outcomes"
      data={data}
      byTimeframe={byTimeframe}
      height={height}
    />
  );
});
