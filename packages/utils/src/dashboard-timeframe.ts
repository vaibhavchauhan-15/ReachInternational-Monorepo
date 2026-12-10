import type { DashboardTimeframe } from "@reachinternational/types";

export const DASHBOARD_TIMEFRAMES: readonly DashboardTimeframe[] = [
  "1d",
  "week",
  "month",
  "year",
] as const;

export interface DashboardTimeframeMeta {
  value: DashboardTimeframe;
  label: string;
  shortLabel: string;
  unitLabel: string;
  description: string;
}

export const DASHBOARD_TIMEFRAME_META: Record<DashboardTimeframe, DashboardTimeframeMeta> = {
  "1d": {
    value: "1d",
    label: "1D",
    shortLabel: "1D",
    unitLabel: "today",
    description: "Today (24h)",
  },
  week: {
    value: "week",
    label: "Week",
    shortLabel: "Week",
    unitLabel: "7d",
    description: "Last 7 days",
  },
  month: {
    value: "month",
    label: "Month",
    shortLabel: "Month",
    unitLabel: "30d",
    description: "Last 30 days",
  },
  year: {
    value: "year",
    label: "Year",
    shortLabel: "Year",
    unitLabel: "12m",
    description: "Last 12 months",
  },
};

export function pickTimeframeField<
  TSlice extends object,
  K extends keyof TSlice
>(
  byTimeframe: Partial<Record<DashboardTimeframe, TSlice>> | undefined,
  field: K
): Partial<Record<DashboardTimeframe, TSlice[K]>> | undefined {
  if (!byTimeframe) return undefined;
  const out: Partial<Record<DashboardTimeframe, TSlice[K]>> = {};
  let hasAny = false;
  for (const tf of DASHBOARD_TIMEFRAMES) {
    const slice = byTimeframe[tf];
    if (slice && slice[field] !== undefined) {
      out[tf] = slice[field];
      hasAny = true;
    }
  }
  return hasAny ? out : undefined;
}

export function mapTimeframeEntries<TSlice extends object, TOut>(
  byTimeframe: Partial<Record<DashboardTimeframe, TSlice>> | undefined,
  mapper: (slice: TSlice, timeframe: DashboardTimeframe, meta: DashboardTimeframeMeta) => TOut
): Partial<Record<DashboardTimeframe, TOut>> | undefined {
  if (!byTimeframe) return undefined;
  const out: Partial<Record<DashboardTimeframe, TOut>> = {};
  let hasAny = false;
  for (const tf of DASHBOARD_TIMEFRAMES) {
    const slice = byTimeframe[tf];
    if (slice) {
      out[tf] = mapper(slice, tf, DASHBOARD_TIMEFRAME_META[tf]);
      hasAny = true;
    }
  }
  return hasAny ? out : undefined;
}
