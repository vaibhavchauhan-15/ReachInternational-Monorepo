/**
 * ServiceCentric Shared Utilities — Date Formatting
 * Enforces explicit DD-MM-YYYY rendering on both server (Node.js) and client environments without hydration mismatches.
 */

export function formatDate(dateInput: string | Date | null | undefined): string {
  if (!dateInput) return '—';
  let date: Date;
  if (typeof dateInput === 'string') {
    const cleanStr = dateInput.trim();
    if (!cleanStr) return '—';

    // Check YYYY-MM-DD or YYYY-MM-DDTHH:mm:ss
    const isoParts = cleanStr.split('T')[0].split('-');
    if (isoParts.length === 3 && isoParts[0].length === 4) {
      const year = parseInt(isoParts[0], 10);
      const month = parseInt(isoParts[1], 10) - 1;
      const day = parseInt(isoParts[2], 10);
      date = new Date(year, month, day);
    } else {
      // Check DD-MM-YYYY or DD/MM/YYYY
      const dmParts = cleanStr.split(/[/-]/);
      if (dmParts.length === 3 && dmParts[0].length <= 2 && dmParts[2].length === 4) {
        const day = parseInt(dmParts[0], 10);
        const month = parseInt(dmParts[1], 10) - 1;
        const year = parseInt(dmParts[2], 10);
        date = new Date(year, month, day);
      } else {
        date = new Date(cleanStr);
      }
    }
  } else {
    date = dateInput;
  }
  if (isNaN(date.getTime())) return '—';

  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = date.getFullYear();
  return `${day}-${month}-${year}`;
}

export function formatDisplayDate(dateInput: string | Date | null | undefined): string {
  return formatDate(dateInput);
}

export function formatDateTime(dateInput: string | Date | null | undefined): string {
  if (!dateInput) return '—';
  let date: Date;
  if (typeof dateInput === 'string') {
    const cleanStr = dateInput.trim();
    const isoParts = cleanStr.split('T')[0].split('-');
    if (isoParts.length === 3 && isoParts[0].length === 4 && !cleanStr.includes('T')) {
      const year = parseInt(isoParts[0], 10);
      const month = parseInt(isoParts[1], 10) - 1;
      const day = parseInt(isoParts[2], 10);
      date = new Date(year, month, day);
    } else {
      date = new Date(cleanStr);
    }
  } else {
    date = dateInput;
  }
  if (isNaN(date.getTime())) return '—';

  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = date.getFullYear();
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${day}-${month}-${year}, ${hours}:${minutes}`;
}

/**
 * Formats an exact timestamp (e.g. log entry / audit timestamp) in 12-hour AM/PM format.
 * Format: "DD-MM-YYYY, hh:mm:ss A" (e.g. "02-09-2026, 04:35:18 PM")
 * When includeSeconds is false: "DD-MM-YYYY, hh:mm A" (e.g. "02-09-2026, 04:35 PM")
 */
export function formatExactTimestamp(
  dateInput: string | Date | null | undefined,
  includeSeconds: boolean = true
): string {
  if (!dateInput) return '—';
  let date: Date;
  if (typeof dateInput === 'string') {
    const cleanStr = dateInput.trim();
    if (!cleanStr) return '—';
    date = new Date(cleanStr);
  } else {
    date = dateInput;
  }
  if (isNaN(date.getTime())) return '—';

  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = date.getFullYear();

  let rawHours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const seconds = String(date.getSeconds()).padStart(2, '0');
  const period = rawHours >= 12 ? 'PM' : 'AM';
  let hours = rawHours % 12;
  if (hours === 0) hours = 12;
  const hoursStr = String(hours).padStart(2, '0');

  if (includeSeconds) {
    return `${day}-${month}-${year}, ${hoursStr}:${minutes}:${seconds} ${period}`;
  }
  return `${day}-${month}-${year}, ${hoursStr}:${minutes} ${period}`;
}

/**
 * Formats an exact timestamp in a compact 12-hour AM/PM format without space before AM/PM.
 * Format: "DD-MM-YYYY, hh:mmA" (e.g. "08-09-2026, 10:55AM")
 * When includeSeconds is true: "DD-MM-YYYY, hh:mm:ssA" (e.g. "08-09-2026, 10:55:53AM")
 */
export function formatCompactExactTimestamp(
  dateInput: string | Date | null | undefined,
  includeSeconds: boolean = false
): string {
  if (!dateInput) return '—';
  let date: Date;
  if (typeof dateInput === 'string') {
    const cleanStr = dateInput.trim();
    if (!cleanStr) return '—';
    date = new Date(cleanStr);
  } else {
    date = dateInput;
  }
  if (isNaN(date.getTime())) return '—';

  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = date.getFullYear();

  let rawHours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const seconds = String(date.getSeconds()).padStart(2, '0');
  const period = rawHours >= 12 ? 'PM' : 'AM';
  let hours = rawHours % 12;
  if (hours === 0) hours = 12;
  const hoursStr = String(hours).padStart(2, '0');

  if (includeSeconds) {
    return `${day}-${month}-${year}, ${hoursStr}:${minutes}:${seconds}${period}`;
  }
  return `${day}-${month}-${year}, ${hoursStr}:${minutes}${period}`;
}

/**
 * Splits an exact timestamp into separate Time and Date strings.
 * Format: { time: "06:15:24 PM", date: "02-09-2026" } or null if invalid.
 */
export function splitExactTimestamp(
  dateInput: string | Date | null | undefined,
  includeSeconds: boolean = true
): { time: string; date: string } | null {
  if (!dateInput) return null;
  let date: Date;
  if (typeof dateInput === 'string') {
    const cleanStr = dateInput.trim();
    if (!cleanStr) return null;
    date = new Date(cleanStr);
  } else {
    date = dateInput;
  }
  if (isNaN(date.getTime())) return null;

  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = date.getFullYear();

  let rawHours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const seconds = String(date.getSeconds()).padStart(2, '0');
  const period = rawHours >= 12 ? 'PM' : 'AM';
  let hours = rawHours % 12;
  if (hours === 0) hours = 12;
  const hoursStr = String(hours).padStart(2, '0');

  const time = includeSeconds
    ? `${hoursStr}:${minutes}:${seconds} ${period}`
    : `${hoursStr}:${minutes} ${period}`;
  const dateStr = `${day}-${month}-${year}`;

  return { time, date: dateStr };
}



export function formatTimeAgo(dateInput: string | Date | null | undefined): string {
  if (!dateInput) return '—';
  let date: Date;
  if (typeof dateInput === 'string') {
    date = new Date(dateInput);
  } else {
    date = dateInput;
  }
  if (isNaN(date.getTime())) return '—';

  const diffMs = Date.now() - date.getTime();
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHour = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHour / 24);

  if (diffSec < 60) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  if (diffHour < 24) return `${diffHour}h ago`;
  if (diffDay === 1) return 'Yesterday';
  if (diffDay < 30) return `${diffDay}d ago`;
  return formatDate(date);
}

/**
 * Formats a date into an ultra-compact relative time representation.
 * Examples: "1min", "10min", "1h", "20h", "1d", "7d", "1m", "10m", "1y".
 */
export function formatTinyRelativeTime(dateInput: string | Date | null | undefined): string {
  if (!dateInput) return '—';
  let date: Date;
  if (typeof dateInput === 'string') {
    const cleanStr = dateInput.trim();
    if (!cleanStr) return '—';
    date = new Date(cleanStr);
  } else {
    date = dateInput;
  }
  if (isNaN(date.getTime())) return '—';

  const diffMs = Math.max(0, Date.now() - date.getTime());
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHour = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHour / 24);
  const diffMonth = Math.floor(diffDay / 30);
  const diffYear = Math.floor(diffDay / 365);

  if (diffMin < 1) return '1min';
  if (diffMin < 60) return `${diffMin}min`;
  if (diffHour < 24) return `${diffHour}h`;
  if (diffDay < 30) return `${diffDay}d`;
  if (diffMonth < 12) return `${diffMonth}m`;
  return `${diffYear}y`;
}

/**
 * Formats any raw time input (e.g. "06:00:00", "18:00:00", "18:30", "6:00", "06:00 AM")
 * into user-friendly 12-hour format with AM/PM (e.g. "06:00 AM", "06:00 PM").
 */
export function formatTo12Hour(timeStr?: string | null): string {
  if (!timeStr) return '';
  const trimmed = timeStr.trim().toUpperCase();
  if (!trimmed) return '';

  // Already formatted with AM/PM (e.g. "06:00 AM", "6:00PM", "010:030 AM", "06:00:00 AM")
  const ampmMatch = trimmed.match(/^(\d{1,3}):(\d{1,3})(?::\d{2})?\s*(AM|PM)$/i);
  if (ampmMatch) {
    const rawH = parseInt(ampmMatch[1], 10);
    const rawM = parseInt(ampmMatch[2], 10);
    const p = ampmMatch[3].toUpperCase();
    const h = isNaN(rawH) ? 0 : rawH;
    const m = isNaN(rawM) ? 0 : rawM;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} ${p}`;
  }

  // 24-hour format (e.g. "06:00:00", "18:00:00", "18:30", "6:00", "010:030")
  const match24 = trimmed.match(/^(\d{1,3}):(\d{1,3})(?::\d{2})?$/);
  if (match24) {
    let hours = parseInt(match24[1], 10);
    const rawM = parseInt(match24[2], 10);
    const minutes = isNaN(rawM) ? 0 : rawM;
    const period = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12;
    if (hours === 0) hours = 12;
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')} ${period}`;
  }

  return trimmed;
}

/**
 * Formats a start and end time range in 12-hour AM/PM format (e.g. "06:00 AM — 06:00 PM").
 */
export function formatShiftTimingRange(startStr?: string | null, endStr?: string | null): string {
  const s = formatTo12Hour(startStr) || '06:00 AM';
  const e = formatTo12Hour(endStr) || '02:00 PM';
  return `${s} — ${e}`;
}

/**
 * Formats a start and end time range in compact 12-hour AM/PM format for tables/exports (e.g. "06:00AM-06:00PM").
 */
export function formatCompactTiming(startStr?: string | null, endStr?: string | null): string {
  const formattedStart = formatTo12Hour(startStr) || '06:00 AM';
  const formattedEnd = formatTo12Hour(endStr) || '02:00 PM';
  return `${formattedStart.replace(/\s+/g, '')}-${formattedEnd.replace(/\s+/g, '')}`;
}

export interface ShiftTimingComputation {
  startDateTime: Date | null;
  endDateTime: Date | null;
  resolvedStartDate: string;
  resolvedEndDate: string;
  resolvedRangeFormatted: string; // e.g. "31 Aug 08:00 PM → 01 Sep 06:00 AM"
  durationHours: number;
  durationMinutes: number;
  durationFormatted: string; // e.g. "10h 00m"
  isOvernight: boolean;
  overtimeHours: number;
  normalWorkingHours: number;
  breakHours: number;
  isValid: boolean;
  errorMessage: string | null;
  isFutureEnd?: boolean;
}

/**
 * Returns a YYYY-MM-DD date string in Indian Standard Time (Asia/Kolkata - UTC+5:30).
 * Eliminates premature calendar day rollback between 12:00 AM and 05:29 AM IST caused by UTC ISO conversion.
 */
const IST_OFFSET_MS = 19_800_000; // UTC+05:30 fixed year-round (India observes no DST)

function formatISTDateWithFixedOffset(d: Date): string {
  const istDate = new Date(d.getTime() + IST_OFFSET_MS);
  const y = istDate.getUTCFullYear();
  const m = String(istDate.getUTCMonth() + 1).padStart(2, '0');
  const day = String(istDate.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getISTDateString(dateInput?: Date | string | number | null): string {
  const raw = dateInput ? new Date(dateInput) : new Date();
  const d = isNaN(raw.getTime()) ? new Date() : raw;
  try {
    const formatted = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d);
    if (/^\d{4}-\d{2}-\d{2}$/.test(formatted)) {
      return formatted;
    }
  } catch {
    // Fallback below uses exact fixed +05:30 offset when ICU timeZone data is unavailable
  }
  return formatISTDateWithFixedOffset(d);
}

/**
 * Formats 24-hour "HH:MM" in India Standard Time (Asia/Kolkata, UTC+05:30).
 */
export function formatISTTimeHHMM(dateInput?: Date | string | number | null): string {
  const raw = dateInput ? new Date(dateInput) : new Date();
  const d = isNaN(raw.getTime()) ? new Date() : raw;
  const istDate = new Date(d.getTime() + IST_OFFSET_MS);
  const hh = String(istDate.getUTCHours()).padStart(2, '0');
  const mm = String(istDate.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Adds days to a date string (supporting both YYYY-MM-DD and DD-MM-YYYY).
 * Uses UTC arithmetic to avoid DST or local midnight boundary errors and returns YYYY-MM-DD.
 */
export function addDaysToDateStr(dateStr: string, days: number): string {
  if (!dateStr) return dateStr;
  const cleanDate = dateStr.trim().split('T')[0];
  const parts = cleanDate.split(/[/-]/).map(Number);
  if (parts.length < 3 || isNaN(parts[0]) || isNaN(parts[1]) || isNaN(parts[2])) return dateStr;

  let year: number;
  let month: number;
  let day: number;

  if (parts[0] >= 1000) {
    year = parts[0];
    month = parts[1];
    day = parts[2];
  } else if (parts[2] >= 1000) {
    day = parts[0];
    month = parts[1];
    year = parts[2];
  } else {
    return dateStr;
  }

  const d = new Date(Date.UTC(year, month - 1, day));
  d.setUTCDate(d.getUTCDate() + days);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dNum = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${dNum}`;
}

/**
 * Maximum number of past calendar days an operator assignment can be back-dated.
 * Combined with {@link ASSIGNMENT_DATE_WINDOW_FUTURE_DAYS} this yields the canonical
 * assignment window [today_IST - 7, today_IST + 1] => 9 dates (7 past + today + tomorrow).
 * Enforced identically on Web, Native Mobile and inside the database RPCs.
 */
export const ASSIGNMENT_DATE_WINDOW_PAST_DAYS = 7;

/**
 * Maximum number of future calendar days an operator can be planned onto a machine.
 * Planning is capped at TOMORROW (no long-range future planning).
 */
export const ASSIGNMENT_DATE_WINDOW_FUTURE_DAYS = 1;

/** Semantic bucket of an assignable date relative to today (IST). */
export type AssignmentDateKind = "past" | "today" | "tomorrow";

export interface AssignmentDateWindow {
  /** Today in IST (YYYY-MM-DD) */
  today: string;
  /** Earliest selectable date (today - 7) */
  minDate: string;
  /** Latest selectable date (today + 1) */
  maxDate: string;
  /** Number of back-datable days (7) */
  pastDays: number;
  /** Number of plannable future days (1 == tomorrow) */
  futureDays: number;
  /** All 9 selectable calendar dates, ascending (today - 7 .. today + 1) */
  dates: string[];
}

/**
 * Canonical date-based operator assignment window
 * (today - 7 days .. today + 1 day, IST) => 9 selectable dates.
 * Never derives from local device time so Web and Native stay bit-identical.
 */
export function getAssignmentDateWindow(
  referenceDate?: string | Date | null
): AssignmentDateWindow {
  const today = getISTDateString(referenceDate ?? null);
  const minDate = addDaysToDateStr(today, -ASSIGNMENT_DATE_WINDOW_PAST_DAYS);
  const maxDate = addDaysToDateStr(today, ASSIGNMENT_DATE_WINDOW_FUTURE_DAYS);
  const dates: string[] = [];
  for (let i = -ASSIGNMENT_DATE_WINDOW_PAST_DAYS; i <= ASSIGNMENT_DATE_WINDOW_FUTURE_DAYS; i++) {
    dates.push(i === 0 ? today : addDaysToDateStr(today, i));
  }
  return {
    today,
    minDate,
    maxDate,
    pastDays: ASSIGNMENT_DATE_WINDOW_PAST_DAYS,
    futureDays: ASSIGNMENT_DATE_WINDOW_FUTURE_DAYS,
    dates,
  };
}

/**
 * Classifies an assignment date as past / today / tomorrow relative to today (IST).
 * Returns null when the date is not a valid calendar date.
 */
export function getAssignmentDateKind(
  dateStr?: string | null,
  referenceDate?: string | Date | null
): AssignmentDateKind | null {
  if (!dateStr) return null;
  const clean = String(dateStr).trim().split("T")[0];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return null;
  const parsed = new Date(`${clean}T00:00:00Z`);
  if (isNaN(parsed.getTime())) return null;
  if (parsed.toISOString().slice(0, 10) !== clean) return null;

  const today = getISTDateString(referenceDate ?? null);
  if (clean === today) return "today";
  if (clean === addDaysToDateStr(today, 1)) return "tomorrow";
  if (clean < today) return "past";
  // Anything beyond tomorrow is still "future"; callers validate the window separately.
  return null;
}

/**
 * Validates that an ISO date string is a real calendar date inside the
 * assignable window [today_IST - 7, today_IST + 1].
 */
export function isValidAssignmentDate(
  dateStr?: string | null,
  referenceDate?: string | Date | null
): boolean {
  if (!dateStr) return false;
  const clean = String(dateStr).trim().split('T')[0];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return false;
  const parsed = new Date(`${clean}T00:00:00Z`);
  if (isNaN(parsed.getTime())) return false;
  // Reject impossible calendar dates such as 2026-02-31
  if (parsed.toISOString().slice(0, 10) !== clean) return false;
  const { minDate, maxDate } = getAssignmentDateWindow(referenceDate);
  return clean >= minDate && clean <= maxDate;
}

/**
 * Resolves a requested assignment date to a safe in-window date, defaulting to today.
 */
export function resolveAssignmentDate(
  dateStr?: string | null,
  referenceDate?: string | Date | null
): string {
  return isValidAssignmentDate(dateStr, referenceDate)
    ? String(dateStr).trim().split('T')[0]
    : getAssignmentDateWindow(referenceDate).today;
}

/**
 * Parses time string (e.g. "08:00 AM", "05:30 PM", "17:00") into minutes from midnight (0..1439).
 */
export function parseTimeToMinutes(timeStr?: string | null): number | null {
  if (!timeStr) return null;
  const str = timeStr.trim().toUpperCase();
  const match = str.match(/^(\d{1,3}):(\d{1,3})(?::\d{1,2})?\s*(AM|PM)?$/i);
  if (!match) return null;

  let hours = parseInt(match[1], 10);
  const minutes = parseInt(match[2], 10);
  const period = match[3];

  if (period) {
    if (period === 'PM' && hours < 12) hours += 12;
    if (period === 'AM' && hours === 12) hours = 0;
  }
  return hours * 60 + minutes;
}

/**
 * Parses date string (YYYY-MM-DD or DD-MM-YYYY) and 12/24-hour time string (e.g. "08:00 PM")
 * into a Date object strictly calibrated to Indian Standard Time (Asia/Kolkata - UTC+05:30).
 * This ensures deterministic UTC timestamps across all runtime environments (Vercel server, browser, mobile, Node).
 */
export function parseDateTimeToDate(dateStr?: string | null, timeStr?: string | null): Date | null {
  if (!dateStr || !timeStr) return null;
  const cleanDate = dateStr.trim().split('T')[0];
  const parts = cleanDate.split(/[/-]/).map(Number);
  if (parts.length < 3 || isNaN(parts[0]) || isNaN(parts[1]) || isNaN(parts[2])) return null;

  let year: number;
  let month: number;
  let day: number;

  if (parts[0] >= 1000) {
    year = parts[0];
    month = parts[1];
    day = parts[2];
  } else if (parts[2] >= 1000) {
    day = parts[0];
    month = parts[1];
    year = parts[2];
  } else {
    return null;
  }

  const tTrimmed = timeStr.trim().toUpperCase();
  const match = tTrimmed.match(/^(\d{1,3}):(\d{1,3})(?::(\d{1,3}))?\s*(AM|PM)?$/i);
  if (!match) return null;

  let hours = parseInt(match[1], 10);
  const minutes = parseInt(match[2], 10);
  const seconds = match[3] ? parseInt(match[3], 10) : 0;
  const period = match[4];

  if (period) {
    if (period === 'PM' && hours < 12) hours += 12;
    if (period === 'AM' && hours === 12) hours = 0;
  }

  const yStr = String(year).padStart(4, '0');
  const mStr = String(month).padStart(2, '0');
  const dStr = String(day).padStart(2, '0');
  const hStr = String(hours).padStart(2, '0');
  const minStr = String(minutes).padStart(2, '0');
  const secStr = String(seconds).padStart(2, '0');

  // Indian Standard Time (Asia/Kolkata) is strictly UTC+05:30
  const isoWithOffset = `${yStr}-${mStr}-${dStr}T${hStr}:${minStr}:${secStr}+05:30`;
  const d = new Date(isoWithOffset);
  return isNaN(d.getTime()) ? null : d;
}

/**
 * Formats a resolved shift datetime range for secondary display.
 * e.g. "31 Aug 08:00 PM → 01 Sep 06:00 AM" or "31 Aug 06:00 AM → 31 Aug 02:00 PM"
 */
export function formatResolvedRange(
  startDateStr: string,
  startTimeStr: string,
  endDateStr: string,
  endTimeStr: string
): string {
  const formatShortDate = (dStr: string) => {
    const clean = dStr.trim().split('T')[0];
    const parts = clean.split(/[/-]/).map(Number);
    if (parts.length >= 3 && !isNaN(parts[0]) && !isNaN(parts[1]) && !isNaN(parts[2])) {
      let year: number;
      let month: number;
      let day: number;
      if (parts[0] >= 1000) {
        year = parts[0];
        month = parts[1];
        day = parts[2];
      } else if (parts[2] >= 1000) {
        day = parts[0];
        month = parts[1];
        year = parts[2];
      } else {
        return formatDate(dStr);
      }
      const d = new Date(Date.UTC(year, month - 1, day));
      const dayVal = d.getUTCDate();
      const monthVal = d.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
      return `${dayVal} ${monthVal}`;
    }
    return formatDate(dStr);
  };

  const sDate = formatShortDate(startDateStr);
  const eDate = formatShortDate(endDateStr);
  const sTime = formatTo12Hour(startTimeStr) || '06:00 AM';
  const eTime = formatTo12Hour(endTimeStr) || '02:00 PM';

  return `${sDate} ${sTime} → ${eDate} ${eTime}`;
}

/**
 * Computes shift duration, overnight flag, overtime hours, normal working hours,
 * automatically derives End Date for overnight shifts (when End Time < Start Time),
 * and validates that Start Time and End Time are not identical.
 */
export function computeShiftTiming(params: {
  startDate?: string | null;
  logDate?: string | null;
  startTime?: string | null;
  endDate?: string | null;
  endTime?: string | null;
  manualOvertime?: number;
  disallowFutureEnd?: boolean;
  currentTimestamp?: number;
}): ShiftTimingComputation {
  const { startDate, logDate, startTime, endDate, endTime, manualOvertime } = params;
  const effectiveStartDate = startDate || logDate || getISTDateString();

  if (!startTime || !endTime) {
    return {
      startDateTime: null,
      endDateTime: null,
      resolvedStartDate: effectiveStartDate,
      resolvedEndDate: effectiveStartDate,
      resolvedRangeFormatted: '',
      durationHours: 0,
      durationMinutes: 0,
      durationFormatted: '0h 00m',
      isOvernight: false,
      overtimeHours: 0,
      normalWorkingHours: 0,
      breakHours: 0.0,
      isValid: false,
      errorMessage: 'Start time and end time are required.',
    };
  }

  const sMins = parseTimeToMinutes(startTime);
  const eMins = parseTimeToMinutes(endTime);

  if (sMins === null || eMins === null) {
    return {
      startDateTime: null,
      endDateTime: null,
      resolvedStartDate: effectiveStartDate,
      resolvedEndDate: effectiveStartDate,
      resolvedRangeFormatted: '',
      durationHours: 0,
      durationMinutes: 0,
      durationFormatted: '0h 00m',
      isOvernight: false,
      overtimeHours: 0,
      normalWorkingHours: 0,
      breakHours: 0.0,
      isValid: false,
      errorMessage: 'Invalid time format.',
    };
  }

  // Edge case: Same Start Time and End Time (e.g. 08:00 AM -> 08:00 AM)
  if (sMins === eMins && (!endDate || endDate === effectiveStartDate)) {
    const startDateTime = parseDateTimeToDate(effectiveStartDate, startTime);
    return {
      startDateTime,
      endDateTime: startDateTime,
      resolvedStartDate: effectiveStartDate,
      resolvedEndDate: effectiveStartDate,
      resolvedRangeFormatted: formatResolvedRange(effectiveStartDate, startTime, effectiveStartDate, endTime),
      durationHours: 0,
      durationMinutes: 0,
      durationFormatted: '0h 00m',
      isOvernight: false,
      overtimeHours: 0,
      normalWorkingHours: 0,
      breakHours: 0.0,
      isValid: false,
      errorMessage: 'Start time and end time cannot be identical.',
    };
  }

  // Automatically derive End Date if not explicitly passed or if matching start date
  let effectiveEndDate = endDate || effectiveStartDate;
  let isOvernight = false;

  if (!endDate || endDate === effectiveStartDate) {
    if (eMins < sMins) {
      // Overnight shift: moves to next calendar day
      effectiveEndDate = addDaysToDateStr(effectiveStartDate, 1);
      isOvernight = true;
    } else {
      // Same-day shift
      effectiveEndDate = effectiveStartDate;
      isOvernight = false;
    }
  } else {
    // Explicit endDate passed
    isOvernight = effectiveEndDate !== effectiveStartDate;
  }

  const startDateTime = parseDateTimeToDate(effectiveStartDate, startTime);
  const endDateTime = parseDateTimeToDate(effectiveEndDate, endTime);

  if (!startDateTime || !endDateTime) {
    return {
      startDateTime,
      endDateTime,
      resolvedStartDate: effectiveStartDate,
      resolvedEndDate: effectiveEndDate,
      resolvedRangeFormatted: '',
      durationHours: 0,
      durationMinutes: 0,
      durationFormatted: '0h 00m',
      isOvernight,
      overtimeHours: 0,
      normalWorkingHours: 0,
      breakHours: 0.0,
      isValid: false,
      errorMessage: 'Invalid date or time format.',
    };
  }

  const diffMs = endDateTime.getTime() - startDateTime.getTime();
  if (diffMs <= 0) {
    return {
      startDateTime,
      endDateTime,
      resolvedStartDate: effectiveStartDate,
      resolvedEndDate: effectiveEndDate,
      resolvedRangeFormatted: formatResolvedRange(effectiveStartDate, startTime, effectiveEndDate, endTime),
      durationHours: 0,
      durationMinutes: 0,
      durationFormatted: '0h 00m',
      isOvernight,
      overtimeHours: 0,
      normalWorkingHours: 0,
      breakHours: 0.0,
      isValid: false,
      errorMessage: 'End time must be after start time.',
    };
  }

  const diffMinutes = Math.round(diffMs / (1000 * 60));
  const hours = Math.floor(diffMinutes / 60);
  const mins = diffMinutes % 60;
  const durationFormatted = `${hours}h ${String(mins).padStart(2, '0')}m`;
  const durationHours = Math.round((diffMinutes / 60) * 10) / 10;

  const breakHours = 0.0;
  const autoOvertime = Math.max(0, Math.round((durationHours - 8.0) * 10) / 10);
  // Manual overtime cannot be negative and cannot exceed total shift duration or an unreasonable threshold (>16h)
  const clampedManualOt = manualOvertime !== undefined && !isNaN(manualOvertime)
    ? Math.min(Math.max(0, Math.round(manualOvertime * 10) / 10), durationHours, 16.0)
    : undefined;
  const overtimeHours = clampedManualOt !== undefined ? clampedManualOt : autoOvertime;
  const normalWorkingHours = durationHours >= 7.95
    ? 8.0
    : Math.max(0, Math.round((durationHours - overtimeHours) * 10) / 10);

  if (diffMinutes > 24 * 60) {
    return {
      startDateTime,
      endDateTime,
      resolvedStartDate: effectiveStartDate,
      resolvedEndDate: effectiveEndDate,
      resolvedRangeFormatted: formatResolvedRange(effectiveStartDate, startTime, effectiveEndDate, endTime),
      durationHours,
      durationMinutes: diffMinutes,
      durationFormatted,
      isOvernight,
      overtimeHours,
      normalWorkingHours,
      breakHours,
      isValid: false,
      errorMessage: 'Shift cannot exceed 24 hours.',
    };
  }

  const nowMs = params.currentTimestamp || Date.now();
  const isFutureEnd = Boolean(endDateTime && endDateTime.getTime() > nowMs);

  if (params.disallowFutureEnd && isFutureEnd) {
    return {
      startDateTime,
      endDateTime,
      resolvedStartDate: effectiveStartDate,
      resolvedEndDate: effectiveEndDate,
      resolvedRangeFormatted: formatResolvedRange(effectiveStartDate, startTime, effectiveEndDate, endTime),
      durationHours,
      durationMinutes: diffMinutes,
      durationFormatted,
      isOvernight,
      overtimeHours,
      normalWorkingHours,
      breakHours,
      isValid: false,
      errorMessage: 'Cannot log before shift end.',
      isFutureEnd: true,
    };
  }

  return {
    startDateTime,
    endDateTime,
    resolvedStartDate: effectiveStartDate,
    resolvedEndDate: effectiveEndDate,
    resolvedRangeFormatted: formatResolvedRange(effectiveStartDate, startTime, effectiveEndDate, endTime),
    durationHours,
    durationMinutes: diffMinutes,
    durationFormatted,
    isOvernight,
    overtimeHours,
    normalWorkingHours,
    breakHours,
    isValid: true,
    errorMessage: null,
    isFutureEnd,
  };
}

/**
 * Validates whether a shift end datetime is in the future.
 * Optionally allows a small grace period (in minutes) for network lag / clock skew.
 * Supports Date object or timestamp string (with automatic IST fallback if no offset specified).
 */
export function isShiftEndInFuture(
  endDateTime: Date | string | null | undefined,
  graceMinutes: number = 0
): boolean {
  if (!endDateTime) return false;
  let endMs: number;
  if (typeof endDateTime === 'string') {
    const str = endDateTime.trim();
    if (!str.includes('+') && !str.endsWith('Z') && !str.match(/-\d{2}:\d{2}$/)) {
      const cleanStr = str.replace(' ', 'T');
      endMs = new Date(`${cleanStr}+05:30`).getTime();
    } else {
      endMs = new Date(str).getTime();
    }
  } else {
    endMs = endDateTime.getTime();
  }
  if (isNaN(endMs)) return false;
  return endMs > Date.now() + graceMinutes * 60 * 1000;
}

/**
 * Checks whether two half-open datetime intervals [start1, end1) and [start2, end2) overlap.
 * Exact handover where end1 === start2 returns false (no overlap, valid handover).
 */
export function checkIntervalOverlap(
  start1: Date | null,
  end1: Date | null,
  start2: Date | null,
  end2: Date | null
): boolean {
  if (!start1 || !end1 || !start2 || !end2) return false;
  return Math.max(start1.getTime(), start2.getTime()) < Math.min(end1.getTime(), end2.getTime());
}

/**
 * Finds the latest machine hour log recorded for a machine by its end datetime.
 */
export function findLatestMachineLogTimeline(
  logs: any[],
  machineId: string,
  excludeLogId?: string
): {
  latestLog: any | null;
  endDateTime: Date | null;
  formattedEndTime: string;
  formattedEndDate: string;
  formattedRange: string;
} {
  if (!logs || logs.length === 0 || !machineId) {
    return {
      latestLog: null,
      endDateTime: null,
      formattedEndTime: '',
      formattedEndDate: '',
      formattedRange: '',
    };
  }

  const machineLogs = logs.filter(
    (l) => l.machine_id === machineId && (!excludeLogId || l.id !== excludeLogId)
  );

  if (machineLogs.length === 0) {
    return {
      latestLog: null,
      endDateTime: null,
      formattedEndTime: '',
      formattedEndDate: '',
      formattedRange: '',
    };
  }

  let latestLog: any = null;
  let latestEndMs = -1;
  let latestEndDateObj: Date | null = null;

  for (const log of machineLogs) {
    let endDateObj: Date | null = null;
    if (log.end_datetime) {
      endDateObj = new Date(log.end_datetime);
    } else if (log.log_date && log.end_time) {
      const isOvernight = log.start_time && log.end_time && parseTimeToMinutes(log.end_time)! <= parseTimeToMinutes(log.start_time)!;
      const targetDate = log.end_date || (isOvernight ? addDaysToDateStr(log.log_date, 1) : log.log_date);
      endDateObj = parseDateTimeToDate(targetDate, log.end_time);
    }

    if (endDateObj && !isNaN(endDateObj.getTime())) {
      if (endDateObj.getTime() > latestEndMs) {
        latestEndMs = endDateObj.getTime();
        latestLog = log;
        latestEndDateObj = endDateObj;
      }
    }
  }

  if (!latestLog || !latestEndDateObj) {
    return {
      latestLog: machineLogs[0],
      endDateTime: null,
      formattedEndTime: '',
      formattedEndDate: '',
      formattedRange: '',
    };
  }

  const formattedEndTime = formatTo12Hour(latestLog.end_time) || latestEndDateObj.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const formattedEndDate = formatDate(latestLog.end_date || latestLog.log_date || latestEndDateObj);
  const startT = formatTo12Hour(latestLog.start_time) || '06:00 AM';
  const formattedRange = `${startT} — ${formattedEndTime}`;

  return {
    latestLog,
    endDateTime: latestEndDateObj,
    formattedEndTime,
    formattedEndDate,
    formattedRange,
  };
}

export interface BreakdownDurationComputation {
  durationFormatted: string; // e.g. "55min", "3h:55min", "2h"
  fullBreakdownString: string; // e.g. "02:30 PM - 03:25 PM (55min)", "02:30 PM - 06:25 PM (3h:55min)"
  hours: number;
  minutes: number;
  totalMinutes: number;
  durationDecimalHours: number; // e.g. 0.92, 3.92
  isValid: boolean;
  errorMessage?: string;
}

/**
 * Computes breakdown duration, formatted label, and timestamp range between Start Time and End Time.
 * Formats:
 * - When < 60 mins: "(55min)" -> "02:30 PM - 03:25 PM (55min)"
 * - When >= 60 mins with minutes: "(3h:55min)" -> "02:30 PM - 06:25 PM (3h:55min)"
 * - When exact hours: "(2h)" -> "02:30 PM - 04:30 PM (2h)"
 * Supports overnight breakdowns crossing midnight safely.
 */
export function computeBreakdownDuration(
  startTime?: string | null,
  endTime?: string | null
): BreakdownDurationComputation {
  if (!startTime || !endTime) {
    return {
      durationFormatted: '',
      fullBreakdownString: '',
      hours: 0,
      minutes: 0,
      totalMinutes: 0,
      durationDecimalHours: 0,
      isValid: false,
      errorMessage: 'Breakdown start time and end time are required.',
    };
  }

  const sMins = parseTimeToMinutes(startTime);
  const eMins = parseTimeToMinutes(endTime);

  if (sMins === null || eMins === null) {
    return {
      durationFormatted: '',
      fullBreakdownString: '',
      hours: 0,
      minutes: 0,
      totalMinutes: 0,
      durationDecimalHours: 0,
      isValid: false,
      errorMessage: 'Invalid breakdown time format.',
    };
  }

  if (sMins === eMins) {
    return {
      durationFormatted: '0min',
      fullBreakdownString: '',
      hours: 0,
      minutes: 0,
      totalMinutes: 0,
      durationDecimalHours: 0,
      isValid: false,
      errorMessage: 'Breakdown start time and end time cannot be identical.',
    };
  }

  // Handle standard interval and overnight interval (crossing midnight)
  let totalMinutes = eMins - sMins;
  if (totalMinutes < 0) {
    totalMinutes += 24 * 60;
  }

  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const durationDecimalHours = Math.round((totalMinutes / 60) * 100) / 100;

  let durationFormatted = '';
  if (hours === 0) {
    durationFormatted = `${minutes}min`;
  } else if (minutes === 0) {
    durationFormatted = `${hours}h`;
  } else {
    durationFormatted = `${hours}h:${minutes}min`;
  }

  const formattedStart = formatTo12Hour(startTime) || startTime.trim();
  const formattedEnd = formatTo12Hour(endTime) || endTime.trim();
  const fullBreakdownString = `${formattedStart} - ${formattedEnd} (${durationFormatted})`;

  return {
    durationFormatted,
    fullBreakdownString,
    hours,
    minutes,
    totalMinutes,
    durationDecimalHours,
    isValid: true,
  };
}

/**
 * Parses breakdown string or remarks to extract start time, end time, and duration formatted text.
 * Matches:
 * - "02:30 PM - 03:25 PM (55min)"
 * - "[Breakdown Duration: 02:30 PM - 03:25 PM (55min)]"
 * - "02:30Pm-03:25pm(55min)"
 * - Legacy format "[Breakdown Duration: 2h 30m]"
 */
export function parseBreakdownString(rawString?: string | null): {
  startTime?: string;
  endTime?: string;
  durationText?: string;
  durationFormatted?: string;
  fullBreakdownString?: string;
} | null {
  if (!rawString) return null;
  const clean = rawString.trim();

  // Pattern 1: Range with parentheses e.g. "02:30 PM - 03:25 PM (55min)" or with "[Breakdown Duration: ...]"
  const rangeMatch = clean.match(
    /(?:\[Breakdown(?:\s+Duration)?:\s*)?(\d{1,2}:\d{2}\s*(?:AM|PM)?)\s*[-–—]\s*(\d{1,2}:\d{2}\s*(?:AM|PM)?)\s*\(([^)]+)\)\]?/i
  );
  if (rangeMatch) {
    const startTime = formatTo12Hour(rangeMatch[1]) || rangeMatch[1].trim();
    const endTime = formatTo12Hour(rangeMatch[2]) || rangeMatch[2].trim();
    const durationFormatted = rangeMatch[3].trim();
    return {
      startTime,
      endTime,
      durationText: durationFormatted,
      durationFormatted,
      fullBreakdownString: `${startTime} - ${endTime} (${durationFormatted})`,
    };
  }

  // Pattern 2: Legacy format e.g. "[Breakdown Duration: 2h 30m]" or "Breakdown (2h 30m)"
  const legacyMatch = clean.match(
    /(?:\[Breakdown(?:\s+Duration)?:\s*|Breakdown\s*\()?\s*(\d+h(?:\s*\d+m)?|\d+m)\)?\]?/i
  );
  if (legacyMatch) {
    return {
      durationText: legacyMatch[1].trim(),
      durationFormatted: legacyMatch[1].trim(),
      fullBreakdownString: legacyMatch[1].trim(),
    };
  }

  return null;
}

export interface FormattedBreakdownDetails {
  timingRange: string | null;
  duration: string | null;
  durationRaw: string | null;
  displayText: string;
}

/**
 * Formats duration in minutes into a human-readable string:
 * e.g. 36 -> "36m", 60 -> "1h", 90 -> "1h 30m", 0 -> "0h"
 */
export function formatBreakdownMinutes(m: number): string {
  if (!m || isNaN(m) || m <= 0) return "0h";
  const h = Math.floor(m / 60);
  const rem = m % 60;
  if (h === 0) return `${rem}m`;
  if (rem === 0) return `${h}h`;
  return `${h}h ${rem}m`;
}

/**
 * Parses and formats breakdown timing and duration into structured, display-ready parts.
 * Formats:
 * - Start/End range: compact zero-space timing range e.g. "12:30PM-03:00PM"
 * - Duration: formatted duration wrapped in parentheses e.g. "(2h:30min)" or "(55min)"
 * - Single-line fallback: e.g. "12:30PM-03:00PM (2h:30min)"
 */
export function parseBreakdownDetails(
  logOrRemarks?: {
    remarks?: string | null;
    is_breakdown?: boolean | null;
    breakdown_start_time?: string | null;
    breakdown_end_time?: string | null;
    breakdown_duration?: string | null;
    breakdown_hours?: number | null;
    breakdown_minutes?: number | null;
  } | string | null
): FormattedBreakdownDetails {
  if (!logOrRemarks) {
    return { timingRange: null, duration: null, durationRaw: null, displayText: "Normal" };
  }

  const isObj = typeof logOrRemarks === "object";
  const isBreakdown = isObj ? Boolean(logOrRemarks.is_breakdown) : true;
  if (!isBreakdown) {
    return { timingRange: null, duration: null, durationRaw: null, displayText: "0" };
  }

  const remarks = isObj ? logOrRemarks.remarks || "" : logOrRemarks;
  const rawStart = isObj ? logOrRemarks.breakdown_start_time : null;
  const rawEnd = isObj ? logOrRemarks.breakdown_end_time : null;
  const rawDuration = isObj ? logOrRemarks.breakdown_duration : null;
  const rawHours = isObj ? logOrRemarks.breakdown_hours : null;
  const rawMinutes = isObj ? logOrRemarks.breakdown_minutes : null;

  const parsed =
    parseBreakdownString(remarks) ||
    (rawDuration ? parseBreakdownString(rawDuration) : null);

  const startTime = rawStart ? (formatTo12Hour(rawStart) || rawStart) : parsed?.startTime;
  const endTime = rawEnd ? (formatTo12Hour(rawEnd) || rawEnd) : parsed?.endTime;

  let timingRange: string | null = null;
  if (startTime && endTime) {
    timingRange = formatCompactTiming(startTime, endTime);
  }

  let durationText: string | null = null;
  if (rawMinutes != null && Number(rawMinutes) > 0) {
    durationText = formatBreakdownMinutes(Number(rawMinutes));
  } else if (rawStart && rawEnd) {
    const stats = computeBreakdownDuration(rawStart, rawEnd);
    if (stats.isValid && stats.totalMinutes > 0) {
      durationText = formatBreakdownMinutes(stats.totalMinutes);
    }
  }

  if (!durationText) {
    durationText =
      parsed?.durationFormatted ||
      parsed?.durationText ||
      rawDuration ||
      (rawHours ? formatBreakdownMinutes(Math.round(Number(rawHours) * 60)) : null);
  }

  // If no range found yet, check remarks regex match
  if (!timingRange && remarks) {
    const bkdMatch =
      remarks.match(/\[Breakdown Duration:\s*([^\]]+)\]/i) ||
      remarks.match(/Breakdown\s*(?:Duration)?:?\s*(\d+h?\s*\d*m?)/i);
    if (bkdMatch) {
      const matchStr = bkdMatch[1].trim();
      const p2 = parseBreakdownString(matchStr);
      if (p2?.startTime && p2?.endTime) {
        timingRange = formatCompactTiming(p2.startTime, p2.endTime);
        durationText = p2.durationFormatted || durationText;
      } else if (!durationText && matchStr.toLowerCase() !== "breakdown") {
        durationText = matchStr;
      }
    }
  }

  let durationRaw: string | null = null;
  let duration: string | null = null;
  if (durationText) {
    let clean = durationText.trim();
    clean = clean
      .replace(/^Breakdown\s*\((.*)\)$/i, "$1")
      .replace(/^Machine Breakdown\s*\((.*)\)$/i, "$1")
      .replace(/^Breakdown\s*/i, "")
      .replace(/\s*duration$/i, "")
      .replace(/^\(/, "")
      .replace(/\)$/, "")
      .trim();
    if (clean && clean.toLowerCase() !== "breakdown") {
      durationRaw = clean;
      duration = `(${clean})`;
    }
  }

  const displayText = timingRange
    ? duration
      ? `${timingRange} ${duration}`
      : timingRange
    : duration
    ? duration
    : "Breakdown";

  return { timingRange, duration, durationRaw, displayText };
}

/**
 * Converts minutes from midnight (0..1439) to "HH:MM:SS" 24-hour time format.
 */
export function minutesTo24HourTime(minutes: number): string {
  const normalized = ((minutes % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`;
}

/**
 * Parses user profile shift_time text (e.g. "08:00 AM - 08:00 PM") into structured 24-hour time strings.
 */
export function parseProfileShiftTime(rawString?: string | null): {
  startTime: string;
  endTime: string;
  displayString: string;
} | null {
  if (!rawString) return null;
  const clean = rawString.trim();
  const parts = clean.split(/\s*[-–—]\s*/);
  if (parts.length !== 2) return null;

  const startMins = parseTimeToMinutes(parts[0]);
  const endMins = parseTimeToMinutes(parts[1]);
  if (startMins === null || endMins === null || startMins === endMins) return null;

  const startTime = minutesTo24HourTime(startMins);
  const endTime = minutesTo24HourTime(endMins);
  const displayStart = formatTo12Hour(parts[0]) || parts[0];
  const displayEnd = formatTo12Hour(parts[1]) || parts[1];

  return {
    startTime,
    endTime,
    displayString: `${displayStart} - ${displayEnd}`,
  };
}
