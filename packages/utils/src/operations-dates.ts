/**
 * ReachInternational Operations Date & Month Architecture
 *
 * Provides a canonical, IST-safe date and month resolution engine
 * for the entire Operations domain across Web (Next.js App Router RSC,
 * Server Actions, Edge) and Mobile (React Native / Expo).
 *
 * Eliminates UTC calendar day rollback between 12:00 AM and 05:29 AM IST,
 * and ensures all database queries target exact ISO date boundaries for
 * composite B-tree index scans on `(entity_id, log_date DESC)`.
 */

import { addDaysToDateStr, getISTDateString } from "./date.ts";

export const MAX_MONITOR_RANGE_DAYS = 31;

export interface OperationsDateRangeInput {
  month?: string | null;
  customStart?: string | null;
  customEnd?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  year?: number | null;
}

export interface OperationsDateRangeResult {
  startDate: string | null;
  endDate: string | null;
  endDateInclusive: string | null;
  endOperator: "lt" | "lte";
  month: string;
  isCustom: boolean;
  isAll: boolean;
}

export interface OperationsMonthOption {
  value: string;
  label: string;
  year: number;
  month: number;
  startDate: string;
  endDate: string;
}

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

/**
 * Extracts year, month (1-12), and day (1-31) in India Standard Time (Asia/Kolkata).
 */
export function getISTYearMonthDay(dateInput?: Date | string | number | null): {
  year: number;
  month: number;
  day: number;
} {
  const istStr = getISTDateString(dateInput); // YYYY-MM-DD
  const [y, m, d] = istStr.split("-").map(Number);
  return { year: y, month: m, day: d };
}

/**
 * Returns "YYYY-MM" for the given instant (or current time) in India Standard Time (IST).
 */
export function getISTMonthString(dateInput?: Date | string | number | null): string {
  return getISTDateString(dateInput).slice(0, 7);
}

/**
 * Returns the UTC ISO timestamp corresponding to 00:00:00 IST on the specified IST calendar date.
 */
export function getISTStartOfDayISOString(dateStr?: string | null): string {
  const target = isValidIsoCalendarDate(dateStr) ? dateStr.trim() : getISTDateString();
  return new Date(`${target}T00:00:00+05:30`).toISOString();
}

/**
 * Computes signed calendar-day difference (todayIST - targetDate) in India Standard Time.
 * Positive values indicate past dates (e.g. 7 = 7 days ago in IST); negative values indicate future dates.
 * Returns null when targetDateStr is not a valid YYYY-MM-DD calendar date.
 */
export function getCalendarDateDiffDaysIST(
  targetDateStr?: string | null,
  referenceDate?: Date | string | number | null
): number | null {
  if (!targetDateStr) return null;
  const rawDate = String(targetDateStr).trim().split("T")[0];
  if (!isValidIsoCalendarDate(rawDate)) return null;

  const todayIST = getISTDateString(referenceDate ?? null);
  const [ty, tm, td] = todayIST.split("-").map(Number);
  const [py, pm, pd] = rawDate.split("-").map(Number);

  const todayUtc = Date.UTC(ty, tm - 1, td);
  const targetUtc = Date.UTC(py, pm - 1, pd);
  return Math.round((todayUtc - targetUtc) / 86_400_000);
}

/**
 * Validates strict YYYY-MM-DD calendar date strings (rejects Feb 31, non-leap Feb 29, etc.).
 */
export function isValidIsoCalendarDate(value?: string | null): value is string {
  if (!value || typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return false;
  const [yStr, mStr, dStr] = trimmed.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  if (y < 1900 || y > 2999) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/**
 * Counts inclusive calendar days between two YYYY-MM-DD strings.
 */
export function countDateRangeDays(startDate: string, endDate: string): number {
  if (!isValidIsoCalendarDate(startDate) || !isValidIsoCalendarDate(endDate)) return 0;
  const [sy, sm, sd] = startDate.split("-").map(Number);
  const [ey, em, ed] = endDate.split("-").map(Number);
  const startUtc = Date.UTC(sy, sm - 1, sd);
  const endUtc = Date.UTC(ey, em - 1, ed);
  if (endUtc < startUtc) return 0;
  return Math.round((endUtc - startUtc) / 86_400_000) + 1;
}

/**
 * Ensures [startDate, endDate] is ordered and does not exceed `maxDays` inclusive.
 */
export function clampDateRangeDays(
  startDate: string,
  endDate: string,
  maxDays: number = MAX_MONITOR_RANGE_DAYS
): { startDate: string; endDate: string; clamped: boolean } {
  const safeStart = startDate.trim();
  const safeEnd = endDate.trim() < safeStart ? safeStart : endDate.trim();
  if (!isValidIsoCalendarDate(safeStart) || !isValidIsoCalendarDate(safeEnd)) {
    return { startDate: safeStart, endDate: safeEnd, clamped: false };
  }
  const days = countDateRangeDays(safeStart, safeEnd);
  if (days > maxDays && maxDays >= 1) {
    return {
      startDate: safeStart,
      endDate: addDaysToDateStr(safeStart, maxDays - 1),
      clamped: true,
    };
  }
  return { startDate: safeStart, endDate: safeEnd, clamped: false };
}

/**
 * Formats `"all"`, `"custom"`, `"01".."12"`, or `"YYYY-MM"` into a human-readable label.
 */
export function formatOperationsMonthLabel(monthValue?: string | null): string {
  const val = (monthValue || "").trim();
  if (!val || val === "all") return "All Months";
  if (val === "custom") return "Custom Range";
  const ymMatch = val.match(/^(\d{4})-(0[1-9]|1[0-2])$/);
  if (ymMatch) {
    const year = Number(ymMatch[1]);
    const idx = Number(ymMatch[2]) - 1;
    return `${MONTH_NAMES[idx] || "Month"} ${year}`;
  }
  const mNum = parseInt(val, 10);
  if (!isNaN(mNum) && mNum >= 1 && mNum <= 12) {
    return MONTH_NAMES[mNum - 1] || val;
  }
  return val;
}

/**
 * Returns current two-digit month string ("01" to "12") in IST.
 */
export function getOperationsCurrentMonth(): string {
  const { month } = getISTYearMonthDay();
  return String(month).padStart(2, "0");
}

/**
 * Returns current four-digit year in IST.
 */
export function getOperationsCurrentYear(): number {
  const { year } = getISTYearMonthDay();
  return year;
}

/**
 * Returns the exact number of days in a month for a given year.
 */
export function getDaysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Centralized, IST-aware resolver for operational date boundaries.
 * 
 * Accurately handles:
 * - Direct ISO `startDate` and `endDate` parameters
 * - Custom date ranges (`month: "custom", customStart, customEnd`)
 * - Entire historical queries (`month: "all"`)
 * - Current month (`month: "current"`)
 * - Specific month indices (`month: "01"` through `"12"`)
 */
export function resolveOperationsDateRange(
  params: OperationsDateRangeInput = {}
): OperationsDateRangeResult {
  const { year: currentISTYear, month: currentISTMonth } = getISTYearMonthDay();
  const effectiveYear = params.year || currentISTYear;

  // 1. Direct explicit ISO date boundaries take precedence
  const cleanStart = params.startDate ? String(params.startDate).trim() : null;
  const cleanEnd = params.endDate ? String(params.endDate).trim() : null;

  if (cleanStart || cleanEnd) {
    return {
      startDate: cleanStart,
      endDate: cleanEnd,
      endDateInclusive: cleanEnd,
      endOperator: "lte",
      month: params.month || "custom",
      isCustom: true,
      isAll: false,
    };
  }

  // 2. Custom date range (query exactly that range: start -> end inclusive)
  if (params.month === "custom") {
    const s = params.customStart ? String(params.customStart).trim() : null;
    const e = params.customEnd ? String(params.customEnd).trim() : null;
    return {
      startDate: s,
      endDate: e,
      endDateInclusive: e,
      endOperator: "lte",
      month: "custom",
      isCustom: true,
      isAll: false,
    };
  }

  // 3. All dates (unbounded)
  if (params.month === "all") {
    return {
      startDate: null,
      endDate: null,
      endDateInclusive: null,
      endOperator: "lte",
      month: "all",
      isCustom: false,
      isAll: true,
    };
  }

  // 3b. Named relative presets (shared across Web & Native export / filter tabs)
  if (params.month === "today") {
    const today = getISTDateString();
    return {
      startDate: today,
      endDate: today,
      endDateInclusive: today,
      endOperator: "lte",
      month: "today",
      isCustom: false,
      isAll: false,
    };
  }

  if (params.month === "yesterday") {
    const yesterday = addDaysToDateStr(getISTDateString(), -1);
    return {
      startDate: yesterday,
      endDate: yesterday,
      endDateInclusive: yesterday,
      endOperator: "lte",
      month: "yesterday",
      isCustom: false,
      isAll: false,
    };
  }

  if (params.month === "week") {
    const today = getISTDateString();
    const weekStart = addDaysToDateStr(today, -7);
    return {
      startDate: weekStart,
      endDate: today,
      endDateInclusive: today,
      endOperator: "lte",
      month: "week",
      isCustom: false,
      isAll: false,
    };
  }

  // 4. Explicit YYYY-MM month selection (e.g. "2026-11")
  const explicitYmMatch = params.month?.trim().match(/^(\d{4})-(0[1-9]|1[0-2])$/);
  if (explicitYmMatch) {
    const explicitYear = Number(explicitYmMatch[1]);
    const explicitMonthNum = Number(explicitYmMatch[2]);
    const explicitMonthStr = explicitYmMatch[2];
    const nextMonthNum = explicitMonthNum === 12 ? 1 : explicitMonthNum + 1;
    const nextMonthYear = explicitMonthNum === 12 ? explicitYear + 1 : explicitYear;
    const nextMonthStr = String(nextMonthNum).padStart(2, "0");

    const startDate = `${explicitYear}-${explicitMonthStr}-01`;
    const endDate = `${nextMonthYear}-${nextMonthStr}-01`;
    const daysInMonth = getDaysInMonth(explicitYear, explicitMonthNum);
    const endDateInclusive = `${explicitYear}-${explicitMonthStr}-${String(daysInMonth).padStart(2, "0")}`;

    return {
      startDate,
      endDate,
      endDateInclusive,
      endOperator: "lt",
      month: `${explicitYear}-${explicitMonthStr}`,
      isCustom: false,
      isAll: false,
    };
  }

  // 5. Month selection (e.g. September 2026 -> query only 2026-09-01 -> 2026-10-01)
  let targetMonthNum = currentISTMonth;
  let targetMonthStr = String(currentISTMonth).padStart(2, "0");

  if (params.month && params.month !== "current" && params.month !== "month") {
    const parsed = parseInt(params.month, 10);
    if (!isNaN(parsed) && parsed >= 1 && parsed <= 12) {
      targetMonthNum = parsed;
      targetMonthStr = String(parsed).padStart(2, "0");
    }
  }

  // Next month boundary for half-open index query: [start_of_month, start_of_next_month)
  const nextMonthNum = targetMonthNum === 12 ? 1 : targetMonthNum + 1;
  const nextMonthYear = targetMonthNum === 12 ? effectiveYear + 1 : effectiveYear;
  const nextMonthStr = String(nextMonthNum).padStart(2, "0");

  const startDate = `${effectiveYear}-${targetMonthStr}-01`;
  const endDate = `${nextMonthYear}-${nextMonthStr}-01`; // e.g. 2026-10-01 for September 2026

  // Inclusive last day for legacy/RPC queries
  const daysInMonth = getDaysInMonth(effectiveYear, targetMonthNum);
  const endDateInclusive = `${effectiveYear}-${targetMonthStr}-${String(daysInMonth).padStart(2, "0")}`;

  return {
    startDate,
    endDate,
    endDateInclusive,
    endOperator: "lt",
    month: targetMonthStr,
    isCustom: false,
    isAll: false,
  };
}

/**
 * Pre-computes month options with localized labels and exact ISO boundaries.
 */
export function getOperationsMonthOptions(count: number = 12): OperationsMonthOption[] {
  const { year: curYear, month: curMonth } = getISTYearMonthDay();
  const options: OperationsMonthOption[] = [];

  for (let i = 0; i < count; i++) {
    let m = curMonth - i;
    let y = curYear;
    while (m <= 0) {
      m += 12;
      y -= 1;
    }
    const mStr = String(m).padStart(2, "0");
    const lastDay = getDaysInMonth(y, m);
    const label = `${MONTH_NAMES[m - 1]} ${y}`;

    options.push({
      value: mStr,
      label,
      year: y,
      month: m,
      startDate: `${y}-${mStr}-01`,
      endDate: `${y}-${mStr}-${String(lastDay).padStart(2, "0")}`,
    });
  }

  return options;
}

/**
 * Fast ISO date range containment checker.
 */
export function isDateInOperationsRange(
  dateStr: string,
  startDate?: string | null,
  endDate?: string | null
): boolean {
  if (!dateStr) return false;
  const isoDate = dateStr.slice(0, 10);
  if (startDate && isoDate < startDate) return false;
  if (endDate && isoDate > endDate) return false;
  return true;
}
