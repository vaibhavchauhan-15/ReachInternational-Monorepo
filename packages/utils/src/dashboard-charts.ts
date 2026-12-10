/**
 * Shared Dashboard Chart Utilities (Web & Native Mobile)
 *
 * Pure deterministic helpers for percentage allocation summing to 100%,
 * tabular number/hour formatting, readable date titles, and histogram bin edges.
 */

export interface HistogramBinDescriptor {
  shortLabel: string;
  rangeLabel: string;
  edgeRule: string;
}

export interface ParsedAnimatedMetric {
  numericValue: number;
  decimals: number;
  suffix: string;
  isHours: boolean;
}

/**
 * Parses scalar numeric or unit-suffixed KPI values (e.g. `38`, `"214.8 h"`, `"67%"`)
 * so charts and card headers can animate smoothly from 0 to their actual values.
 * Returns null for non-scalar strings (e.g. `"3/5"`, `"—"`).
 */
export function parseAnimatedMetric(value: string | number): ParsedAnimatedMetric | null {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    const str = String(value);
    const dotIdx = str.indexOf(".");
    const decimals = dotIdx >= 0 ? Math.min(str.length - dotIdx - 1, 2) : 0;
    return {
      numericValue: value,
      decimals,
      suffix: "",
      isHours: false,
    };
  }

  const trimmed = value.trim();
  const match = /^(-?\d[\d,]*(?:\.(\d+))?)(\s*(?:h|hrs|%)?)$/i.exec(trimmed);
  if (!match) return null;

  const numericValue = Number(match[1].replace(/,/g, ""));
  if (!Number.isFinite(numericValue)) return null;

  const decimals = match[2] ? Math.min(match[2].length, 2) : 0;
  const suffix = match[3] ?? "";
  const isHours = /^\s*(?:h|hrs)$/i.test(suffix);

  return {
    numericValue,
    decimals,
    suffix,
    isHours,
  };
}

/**
 * Allocates percentages across `values` using the Largest Remainder (Hamilton)
 * method so that positive-sum distributions ALWAYS sum to exactly 100
 * (or 100.0 when `decimals = 1`). Zero values always receive 0.
 */
export function allocatePercentagesTo100(
  values: readonly number[],
  decimals: 0 | 1 = 0
): number[] {
  if (values.length === 0) return [];
  const safeValues = values.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  const total = safeValues.reduce((acc, v) => acc + v, 0);
  if (total <= 0) {
    return safeValues.map(() => 0);
  }

  const factor = decimals === 1 ? 10 : 1;
  const targetUnits = 100 * factor;

  const exactUnits = safeValues.map((v) => (v / total) * targetUnits);
  const flooredUnits = exactUnits.map((u) => Math.floor(u));
  let remainder = targetUnits - flooredUnits.reduce((acc, u) => acc + u, 0);

  if (remainder > 0) {
    const ranked = exactUnits
      .map((u, idx) => ({
        idx,
        frac: u - flooredUnits[idx],
        val: safeValues[idx],
      }))
      .filter((entry) => entry.val > 0)
      .sort((a, b) => b.frac - a.frac || b.val - a.val || a.idx - b.idx);

    let cursor = 0;
    while (remainder > 0 && ranked.length > 0) {
      const target = ranked[cursor % ranked.length];
      flooredUnits[target.idx] += 1;
      remainder -= 1;
      cursor += 1;
    }
  }

  return flooredUnits.map((u) => (factor === 1 ? u : Number((u / factor).toFixed(1))));
}

/**
 * Formats numeric values consistently using tabular-ready locale grouping.
 */
export function formatChartNumber(value: number, maxDecimals = 1): string {
  if (!Number.isFinite(value)) return "0";
  const rounded =
    maxDecimals === 0
      ? Math.round(value)
      : Number(value.toFixed(maxDecimals));
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: maxDecimals,
  }).format(rounded);
}

/**
 * Formats duration in hours with consistent `h` unit (e.g. `197.4 h`, `0 h`).
 */
export function formatChartHours(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return `${formatChartNumber(safe, 1)} h`;
}

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

/**
 * Converts ISO date (`YYYY-MM-DD`), 3h slot (`YYYY-MM-DDTHH`), or month (`YYYY-MM`)
 * into a concise, unambiguous readable title for chart tooltips.
 */
export function formatChartDateTitle(
  isoDate: string | undefined,
  fallbackLabel = ""
): string {
  if (!isoDate) return fallbackLabel;

  // Hourly 1D slot: YYYY-MM-DDTHH
  const slotMatch = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})$/.exec(isoDate);
  if (slotMatch) {
    const startHour = Number(slotMatch[4]);
    const endHour = (startHour + 3) % 24;
    const fmt = (h: number) => {
      const suffix = h >= 12 ? "PM" : "AM";
      const h12 = h % 12 === 0 ? 12 : h % 12;
      return `${h12}:00 ${suffix}`;
    };
    return `${fmt(startHour)} – ${fmt(endHour)}`;
  }

  // Daily date: YYYY-MM-DD
  const dayMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (dayMatch) {
    const y = Number(dayMatch[1]);
    const m = Number(dayMatch[2]) - 1;
    const d = Number(dayMatch[3]);
    const dt = new Date(Date.UTC(y, m, d));
    const wd = WEEKDAY_NAMES[dt.getUTCDay()];
    const mon = MONTH_NAMES[m] ?? "";
    return `${wd}, ${mon} ${d}, ${y}`;
  }

  // Monthly date: YYYY-MM
  const monthMatch = /^(\d{4})-(\d{2})$/.exec(isoDate);
  if (monthMatch) {
    const y = Number(monthMatch[1]);
    const m = Number(monthMatch[2]) - 1;
    return `${MONTH_NAMES[m] ?? monthMatch[2]} ${y}`;
  }

  return fallbackLabel || isoDate;
}

const SHIFT_BIN_MAP: Record<string, HistogramBinDescriptor> = {
  "0h": {
    shortLabel: "0 h",
    rangeLabel: "0 h (Standby / Zero run)",
    edgeRule: "hours = 0",
  },
  "0–4h": {
    shortLabel: ">0–4 h",
    rangeLabel: ">0 to 4 h",
    edgeRule: "0 < hours ≤ 4",
  },
  "4–8h": {
    shortLabel: ">4–8 h",
    rangeLabel: ">4 to 8 h",
    edgeRule: "4 < hours ≤ 8",
  },
  "8–12h": {
    shortLabel: ">8–12 h",
    rangeLabel: ">8 to 12 h",
    edgeRule: "8 < hours ≤ 12",
  },
  "12h+": {
    shortLabel: ">12 h",
    rangeLabel: "Over 12 h",
    edgeRule: "hours > 12",
  },
};

const METER_BIN_MAP: Record<string, HistogramBinDescriptor> = {
  "<1k": {
    shortLabel: "<1k h",
    rangeLabel: "Under 1,000 h",
    edgeRule: "0 ≤ meter < 1,000",
  },
  "1k–3k": {
    shortLabel: "1k–<3k h",
    rangeLabel: "1,000 to <3,000 h",
    edgeRule: "1,000 ≤ meter < 3,000",
  },
  "3k–6k": {
    shortLabel: "3k–<6k h",
    rangeLabel: "3,000 to <6,000 h",
    edgeRule: "3,000 ≤ meter < 6,000",
  },
  "6k–10k": {
    shortLabel: "6k–<10k h",
    rangeLabel: "6,000 to <10,000 h",
    edgeRule: "6,000 ≤ meter < 10,000",
  },
  "10k+": {
    shortLabel: "≥10k h",
    rangeLabel: "10,000+ h",
    edgeRule: "meter ≥ 10,000",
  },
};

/**
 * Returns unambiguous bin labels & boundary rules for shift duration
 * and machine hour-meter histograms.
 */
export function describeHistogramBin(bucket: string): HistogramBinDescriptor {
  if (SHIFT_BIN_MAP[bucket]) return SHIFT_BIN_MAP[bucket];
  if (METER_BIN_MAP[bucket]) return METER_BIN_MAP[bucket];
  return {
    shortLabel: bucket,
    rangeLabel: bucket,
    edgeRule: bucket,
  };
}
