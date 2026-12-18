import React from 'react';
import type { DashboardDailyMetricPoint, DashboardTimeframe } from '@reachinternational/types';
import { DailyTrendAreaChart } from './DailyTrendAreaChart';

export interface ShiftOutcomesBarChartProps {
  data: DashboardDailyMetricPoint[];
  byTimeframe?: Partial<Record<DashboardTimeframe, DashboardDailyMetricPoint[]>>;
  height?: number;
}

/**
 * Unified dual-line outcomes trend chart (Normal Shifts vs Breakdowns).
 * Delegates directly to `DailyTrendAreaChart` (`mode="outcomes"`) for 100% Web/Mobile parity.
 */
export const ShiftOutcomesBarChart: React.FC<ShiftOutcomesBarChartProps> = React.memo(({
  data,
  byTimeframe,
  height = 170,
}) => {
  return (
    <DailyTrendAreaChart
      mode="outcomes"
      data={data}
      byTimeframe={byTimeframe}
      height={height}
    />
  );
});
