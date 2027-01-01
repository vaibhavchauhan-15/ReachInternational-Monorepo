import type {
  MachineHmrBounds,
  MachineHmrLatestLogSummary,
  MachineHmrNextLogSummary,
  OperatorLastLogSummary,
} from "@reachinternational/types";
import { parseDateTimeToDate } from "./date.ts";

/** Maximum clock/rounding tolerance in hours for consecutive HMR readings. */
export const HMR_CONTINUITY_TOLERANCE_HOURS = 0.05;

/** Minimum length for non-prefixed explanatory remarks on zero-running-hour or staff-gap shifts. */
export const ZERO_HMR_MIN_REMARKS_LENGTH = 5;

/** Maximum realistic cumulative Hour Meter Reading across fleet machinery. */
export const HMR_MAX_READING = 1_000_000;

export const HMR_ERROR_CODES = {
  CONTINUITY_REGRESSION: "HMR_CONTINUITY_REGRESSION",
  CONTINUITY_MISMATCH: "HMR_CONTINUITY_MISMATCH",
  GAP_REMARKS_REQUIRED: "HMR_GAP_REMARKS_REQUIRED",
  NEXT_SHIFT_OVERLAP: "HMR_NEXT_SHIFT_OVERLAP",
  ZERO_HMR_REMARKS_REQUIRED: "ZERO_HMR_REMARKS_REQUIRED",
  ZERO_HMR_REMARKS_TOO_SHORT: "ZERO_HMR_REMARKS_TOO_SHORT",
} as const;

export type HmrErrorCode = (typeof HMR_ERROR_CODES)[keyof typeof HMR_ERROR_CODES];

export interface ParsedHmrInput {
  trimmed: string;
  value: number;
  isEmpty: boolean;
  isInvalid: boolean;
  isNegative: boolean;
  isOverMax: boolean;
}

const STRICT_HMR_NUMBER_REGEX = /^-?(?:\d+\.?\d*|\.\d+)$/;

/**
 * Strictly parses a user-entered HMR string without silent suffix truncation
 * (rejecting inputs like "12abc" or "12..4"), surfacing negative and > 1,000,000 bounds.
 */
export function parseStrictHmrInput(raw?: string | number | null): ParsedHmrInput {
  if (raw === null || raw === undefined) {
    return {
      trimmed: "",
      value: NaN,
      isEmpty: true,
      isInvalid: false,
      isNegative: false,
      isOverMax: false,
    };
  }
  const trimmed = String(raw).trim();
  if (trimmed === "") {
    return {
      trimmed: "",
      value: NaN,
      isEmpty: true,
      isInvalid: false,
      isNegative: false,
      isOverMax: false,
    };
  }
  if (!STRICT_HMR_NUMBER_REGEX.test(trimmed)) {
    return {
      trimmed,
      value: NaN,
      isEmpty: false,
      isInvalid: true,
      isNegative: false,
      isOverMax: false,
    };
  }
  const value = Number(trimmed);
  if (!Number.isFinite(value)) {
    return {
      trimmed,
      value: NaN,
      isEmpty: false,
      isInvalid: true,
      isNegative: false,
      isOverMax: false,
    };
  }
  return {
    trimmed,
    value,
    isEmpty: false,
    isInvalid: false,
    isNegative: value < 0,
    isOverMax: value > HMR_MAX_READING,
  };
}

/**
 * Strips the auto-generated `[Breakdown Duration: ...]` prefix from remarks
 * so length validation measures the operator's or supervisor's own explanation.
 */
export function stripBreakdownPrefixForRemarks(remarks?: string | null): string {
  if (!remarks) return "";
  return remarks.replace(/^\[Breakdown Duration:[^\]]+\]\s*/i, "").trim();
}

/**
 * Returns true when an active operational (non-standby, non-breakdown) entry
 * records identical Opening and Closing HMR readings.
 */
export function isZeroRunningHoursEntry(params: {
  startMeter: number | null | undefined;
  endMeter: number | null | undefined;
  isStandby?: boolean | null;
  isBreakdown?: boolean | null;
}): boolean {
  if (params.isStandby || params.isBreakdown) return false;
  const { startMeter, endMeter } = params;
  if (
    startMeter === null ||
    startMeter === undefined ||
    endMeter === null ||
    endMeter === undefined ||
    !Number.isFinite(startMeter) ||
    !Number.isFinite(endMeter)
  ) {
    return false;
  }
  return Math.abs(endMeter - startMeter) < 0.0001;
}

/**
 * Returns true when identical Start and End HMR are submitted on a non-standby,
 * non-breakdown shift without an explanatory remark of at least 5 characters.
 */
export function isZeroRunningHoursWithoutReason(params: {
  startMeter: number | null | undefined;
  endMeter: number | null | undefined;
  isStandby?: boolean | null;
  isBreakdown?: boolean | null;
  remarks?: string | null;
}): boolean {
  if (!isZeroRunningHoursEntry(params)) return false;
  return stripBreakdownPrefixForRemarks(params.remarks).length < ZERO_HMR_MIN_REMARKS_LENGTH;
}

/**
 * Default shift start time matching SQL `_resolve_machine_hmr_bounds` conventions
 * when explicit shift start times are unavailable.
 */
export function getDefaultShiftStartTimeForHmr(shiftCode?: string | null): string {
  const normalized = (shiftCode ?? "")
    .trim()
    .replace(/^shift\s*/i, "")
    .trim()
    .toUpperCase();
  if (normalized === "B" || normalized === "S2" || normalized === "2") return "16:00";
  if (normalized === "C" || normalized === "S3" || normalized === "3") return "00:00";
  return "08:00";
}

function getEffectiveStartMs(params: {
  logDate: string;
  startTime?: string | null;
  startDatetime?: string | null;
  shiftCode?: string | null;
}): number {
  if (params.startDatetime) {
    const parsed = Date.parse(params.startDatetime);
    if (!Number.isNaN(parsed)) return parsed;
  }
  const timeToParse =
    (params.startTime && params.startTime.trim()) ||
    getDefaultShiftStartTimeForHmr(params.shiftCode);
  const dt = parseDateTimeToDate(params.logDate, timeToParse);
  if (dt && !Number.isNaN(dt.getTime())) {
    return dt.getTime();
  }
  const fallback = Date.parse(`${params.logDate}T08:00:00+05:30`);
  return Number.isNaN(fallback) ? 0 : fallback;
}

function getEffectiveEndMs(params: {
  logDate: string;
  endDate?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  endDatetime?: string | null;
  startMs: number;
}): number {
  if (params.endDatetime) {
    const parsed = Date.parse(params.endDatetime);
    if (!Number.isNaN(parsed)) return parsed;
  }
  const endDate = params.endDate || params.logDate;
  if (params.endTime && params.endTime.trim()) {
    const dt = parseDateTimeToDate(endDate, params.endTime);
    if (dt && !Number.isNaN(dt.getTime())) {
      const ms = dt.getTime();
      return ms <= params.startMs ? ms + 86_400_000 : ms;
    }
  }
  return params.startMs;
}

export interface HmrTimelineLogCandidate {
  id: string;
  machine_id: string;
  log_date: string;
  end_date?: string | null;
  start_time?: string | null;
  end_time?: string | null;
  start_datetime?: string | null;
  end_datetime?: string | null;
  start_meter: number;
  end_meter: number;
  running_hours?: number | null;
  normal_working_hours?: number | null;
  overtime_hours?: number | null;
  shift?: string | null;
  shift_code?: string | null;
  is_breakdown?: boolean | null;
  breakdown_duration?: string | null;
  is_standby?: boolean | null;
  standby_reason?: string | null;
  remarks?: string | null;
  operator_id?: string | null;
  operator_name?: string | null;
  entered_by?: string | null;
  entered_by_name?: string | null;
  entry_source?: string | null;
  client_id?: string | null;
}

function toLastLogSummary(c: HmrTimelineLogCandidate): OperatorLastLogSummary {
  return {
    id: c.id,
    log_date: c.log_date,
    end_date: c.end_date ?? null,
    start_meter: Number(c.start_meter),
    end_meter: Number(c.end_meter),
    start_time: c.start_time ?? null,
    end_time: c.end_time ?? null,
    start_datetime: c.start_datetime ?? null,
    end_datetime: c.end_datetime ?? null,
    running_hours:
      c.running_hours !== null && c.running_hours !== undefined
        ? Number(c.running_hours)
        : Math.max(0, Math.round((Number(c.end_meter) - Number(c.start_meter)) * 100) / 100),
    normal_working_hours:
      c.normal_working_hours !== null && c.normal_working_hours !== undefined
        ? Number(c.normal_working_hours)
        : undefined,
    overtime_hours:
      c.overtime_hours !== null && c.overtime_hours !== undefined
        ? Number(c.overtime_hours)
        : 0,
    shift: c.shift ?? null,
    shift_code: c.shift_code ?? null,
    is_breakdown: Boolean(c.is_breakdown),
    breakdown_duration: c.breakdown_duration ?? null,
    is_standby: Boolean(c.is_standby),
    standby_reason: c.standby_reason ?? null,
    remarks: c.remarks ?? null,
    operator_id: c.operator_id ?? null,
    operator_name: c.operator_name ?? null,
    entered_by: c.entered_by ?? null,
    entered_by_name: c.entered_by_name ?? null,
    entry_source: c.entry_source ?? null,
  };
}

function toNextLogSummary(c: HmrTimelineLogCandidate): MachineHmrNextLogSummary {
  return {
    id: c.id,
    log_date: c.log_date,
    end_date: c.end_date ?? null,
    start_time: c.start_time ?? null,
    end_time: c.end_time ?? null,
    start_datetime: c.start_datetime ?? null,
    end_datetime: c.end_datetime ?? null,
    start_meter: Number(c.start_meter),
    end_meter: Number(c.end_meter),
    shift: c.shift ?? null,
    shift_code: c.shift_code ?? null,
    is_breakdown: Boolean(c.is_breakdown),
    is_standby: Boolean(c.is_standby),
    operator_id: c.operator_id ?? null,
    operator_name: c.operator_name ?? null,
  };
}

function toLatestLogSummary(c: HmrTimelineLogCandidate): MachineHmrLatestLogSummary {
  return {
    id: c.id,
    log_date: c.log_date,
    end_time: c.end_time ?? null,
    start_meter: Number(c.start_meter),
    end_meter: Number(c.end_meter),
    shift_code: c.shift_code ?? null,
    operator_name: c.operator_name ?? null,
  };
}

/**
 * Pure chronological HMR neighbor & bounds resolver mirroring SQL `_resolve_machine_hmr_bounds`.
 * Used for offline client-side resolution and test verification without needing a DB roundtrip.
 */
export function resolveChronologicalHmrBoundsFromLogs(params: {
  logs: readonly HmrTimelineLogCandidate[];
  machineId: string;
  logDate: string;
  startTime?: string | null;
  shiftCode?: string | null;
  excludeLogId?: string | null;
  machineHourMeter?: number | null;
  machineCode?: string | null;
  clientId?: string | null;
  clientShiftType?: "fixed" | "variable" | null;
}): MachineHmrBounds {
  const targetStartMs = getEffectiveStartMs({
    logDate: params.logDate,
    startTime: params.startTime,
    shiftCode: params.shiftCode,
  });

  const decorated = params.logs
    .filter(
      (l) =>
        l.machine_id === params.machineId &&
        (!params.excludeLogId || l.id !== params.excludeLogId) &&
        Boolean(l.log_date)
    )
    .map((log) => {
      const startMs = getEffectiveStartMs({
        logDate: log.log_date,
        startTime: log.start_time,
        startDatetime: log.start_datetime,
        shiftCode: log.shift_code,
      });
      const endMs = getEffectiveEndMs({
        logDate: log.log_date,
        endDate: log.end_date,
        startTime: log.start_time,
        endTime: log.end_time,
        endDatetime: log.end_datetime,
        startMs,
      });
      return { log, startMs, endMs };
    })
    .sort((a, b) => {
      if (a.log.log_date !== b.log.log_date) {
        return a.log.log_date < b.log.log_date ? -1 : 1;
      }
      if (a.startMs !== b.startMs) return a.startMs - b.startMs;
      if (a.endMs !== b.endMs) return a.endMs - b.endMs;
      return a.log.id.localeCompare(b.log.id);
    });

  let prevItem: (typeof decorated)[number] | null = null;
  let nextItem: (typeof decorated)[number] | null = null;

  for (const item of decorated) {
    const isBefore =
      item.log.log_date < params.logDate ||
      (item.log.log_date === params.logDate && item.startMs < targetStartMs);

    if (isBefore) {
      prevItem = item;
    } else if (!nextItem) {
      const isAfter =
        item.log.log_date > params.logDate ||
        (item.log.log_date === params.logDate && item.startMs > targetStartMs);
      if (isAfter) {
        nextItem = item;
      }
    }
  }

  const latestItem = decorated.length > 0 ? decorated[decorated.length - 1] : null;
  const dayLogs = decorated
    .filter((item) => item.log.log_date === params.logDate)
    .map((item) => toLastLogSummary(item.log));

  const minStartMeter = prevItem ? Number(prevItem.log.end_meter) : null;
  const hasLegacyChainInversion =
    prevItem !== null &&
    nextItem !== null &&
    Number(nextItem.log.start_meter) <
      Number(prevItem.log.end_meter) - HMR_CONTINUITY_TOLERANCE_HOURS;

  const maxEndMeter =
    nextItem !== null && !hasLegacyChainInversion
      ? Number(nextItem.log.start_meter)
      : null;

  const hasFutureLogsOnly = prevItem === null && nextItem !== null;
  const recommendedStartMeter =
    minStartMeter !== null
      ? minStartMeter
      : !hasFutureLogsOnly &&
          params.machineHourMeter !== null &&
          params.machineHourMeter !== undefined &&
          Number.isFinite(params.machineHourMeter)
        ? Number(params.machineHourMeter)
        : null;

  return {
    success: true,
    machine_id: params.machineId,
    machine_code: params.machineCode ?? null,
    machine_hour_meter:
      params.machineHourMeter !== null &&
      params.machineHourMeter !== undefined &&
      Number.isFinite(params.machineHourMeter)
        ? Number(params.machineHourMeter)
        : 0,
    client_id: params.clientId ?? null,
    client_shift_type: params.clientShiftType ?? null,
    target_date: params.logDate,
    effective_start_datetime: new Date(targetStartMs).toISOString(),
    has_future_logs_only: hasFutureLogsOnly,
    has_legacy_chain_inversion: hasLegacyChainInversion,
    has_standby_on_date: dayLogs.some((d) => Boolean(d.is_standby)),
    recommended_start_meter: recommendedStartMeter,
    min_start_meter: minStartMeter,
    max_end_meter: maxEndMeter,
    prev_log: prevItem ? toLastLogSummary(prevItem.log) : null,
    next_log: nextItem ? toNextLogSummary(nextItem.log) : null,
    latest_log: latestItem ? toLatestLogSummary(latestItem.log) : null,
    day_logs: dayLogs,
  };
}

export interface ValidateHmrEntryBoundsResult {
  isValid: boolean;
  blockingCode?:
    | HmrErrorCode
    | "INVALID_METER"
    | "METER_LIMIT_EXCEEDED"
    | "METER_REGRESSION"
    | "STANDBY_METER_MISMATCH"
    | "EXCESS_HOURS";
  blockingTitle?: string;
  blockingError?: string;
  fieldErrors?: Partial<Record<"startMeter" | "endMeter" | "remarks", string>>;
  continuityWarning?: string;
  gapHours: number | null;
  nextGapHours: number | null;
  isGapOverriddenByStaff: boolean;
  isZeroRunningHours: boolean;
}

/**
 * Pure validation matching Postgres chronological continuity, operator lock,
 * staff gap-remark requirement, next-shift ceiling, and zero-HMR guards.
 */
export function validateHmrEntryBounds(params: {
  startMeter: number;
  endMeter: number;
  isStandby?: boolean | null;
  isBreakdown?: boolean | null;
  remarks?: string | null;
  isStaffRole?: boolean;
  bounds?: Pick<
    MachineHmrBounds,
    | "min_start_meter"
    | "max_end_meter"
    | "has_legacy_chain_inversion"
    | "prev_log"
    | "next_log"
  > | null;
}): ValidateHmrEntryBoundsResult {
  const {
    startMeter,
    endMeter,
    isStandby = false,
    isBreakdown = false,
    remarks,
    isStaffRole = false,
    bounds,
  } = params;

  const isZeroRun = isZeroRunningHoursEntry({
    startMeter,
    endMeter,
    isStandby,
    isBreakdown,
  });

  if (!Number.isFinite(startMeter) || startMeter < 0 || !Number.isFinite(endMeter) || endMeter < 0) {
    return {
      isValid: false,
      blockingCode: "INVALID_METER",
      blockingTitle: "Meter Reading Error",
      blockingError: "Start and End HMR must be 0 or greater.",
      fieldErrors: {
        ...((!Number.isFinite(startMeter) || startMeter < 0) ? { startMeter: "Must be ≥ 0." } : {}),
        ...((!Number.isFinite(endMeter) || endMeter < 0) ? { endMeter: "Must be ≥ 0." } : {}),
      },
      gapHours: null,
      nextGapHours: null,
      isGapOverriddenByStaff: false,
      isZeroRunningHours: false,
    };
  }

  if (startMeter > HMR_MAX_READING || endMeter > HMR_MAX_READING) {
    return {
      isValid: false,
      blockingCode: "METER_LIMIT_EXCEEDED",
      blockingTitle: "HMR Above Limit",
      blockingError: "Meter reading cannot exceed 1,000,000 hrs.",
      fieldErrors: {
        ...(startMeter > HMR_MAX_READING ? { startMeter: "Max 1,000,000." } : {}),
        ...(endMeter > HMR_MAX_READING ? { endMeter: "Max 1,000,000." } : {}),
      },
      gapHours: null,
      nextGapHours: null,
      isGapOverriddenByStaff: false,
      isZeroRunningHours: false,
    };
  }

  if (endMeter < startMeter) {
    return {
      isValid: false,
      blockingCode: "METER_REGRESSION",
      blockingTitle: "Meter Reading Error",
      blockingError: `End meter must be ≥ ${startMeter}.`,
      fieldErrors: { endMeter: `Must be ≥ ${startMeter}.` },
      gapHours: null,
      nextGapHours: null,
      isGapOverriddenByStaff: false,
      isZeroRunningHours: false,
    };
  }

  if (isStandby && Math.abs(endMeter - startMeter) >= 0.0001) {
    return {
      isValid: false,
      blockingCode: "STANDBY_METER_MISMATCH",
      blockingTitle: "Invalid Standby Meter",
      blockingError: "Standby keeps Start & End HMR equal.",
      fieldErrors: { endMeter: "Must equal Start HMR on standby." },
      gapHours: null,
      nextGapHours: null,
      isGapOverriddenByStaff: false,
      isZeroRunningHours: false,
    };
  }

  if (!isStandby && endMeter - startMeter > 24) {
    return {
      isValid: false,
      blockingCode: "EXCESS_HOURS",
      blockingTitle: "Too Many Hours",
      blockingError: "Running hours cannot exceed 24h.",
      fieldErrors: { endMeter: "Running hours cannot exceed 24h." },
      gapHours: null,
      nextGapHours: null,
      isGapOverriddenByStaff: false,
      isZeroRunningHours: false,
    };
  }

  const cleanRemarks = stripBreakdownPrefixForRemarks(remarks);
  const minStart = bounds?.min_start_meter ?? null;
  const maxEnd = bounds?.max_end_meter ?? null;
  const hasInversion = Boolean(bounds?.has_legacy_chain_inversion);

  let gapHours: number | null = null;
  let nextGapHours: number | null = null;
  let continuityWarning: string | undefined;
  let isGapOverriddenByStaff = false;

  if (minStart !== null && Number.isFinite(minStart)) {
    gapHours = Math.round((startMeter - minStart) * 100) / 100;
    if (gapHours < -HMR_CONTINUITY_TOLERANCE_HOURS) {
      return {
        isValid: false,
        blockingCode: HMR_ERROR_CODES.CONTINUITY_REGRESSION,
        blockingTitle: "Opening HMR Too Low",
        blockingError: `Start HMR (${startMeter}) cannot be below prior Close (${minStart}).`,
        fieldErrors: {
          startMeter: `Must be ≥ ${minStart}.`,
        },
        gapHours,
        nextGapHours: null,
        isGapOverriddenByStaff: false,
        isZeroRunningHours: isZeroRun,
      };
    }

    if (gapHours > HMR_CONTINUITY_TOLERANCE_HOURS) {
      if (!isStaffRole) {
        return {
          isValid: false,
          blockingCode: HMR_ERROR_CODES.CONTINUITY_MISMATCH,
          blockingTitle: "Opening HMR Mismatch",
          blockingError: `Start HMR (${startMeter}) must match prior Close (${minStart}). Ask supervisor to adjust.`,
          fieldErrors: {
            startMeter: `Expected ${minStart}.`,
          },
          gapHours,
          nextGapHours: null,
          isGapOverriddenByStaff: false,
          isZeroRunningHours: isZeroRun,
        };
      }

      if (cleanRemarks.length < ZERO_HMR_MIN_REMARKS_LENGTH) {
        return {
          isValid: false,
          blockingCode: HMR_ERROR_CODES.GAP_REMARKS_REQUIRED,
          blockingTitle: "Remark Required for HMR Gap",
          blockingError: `Explain +${gapHours.toFixed(2)}h HMR jump from prior Close (${minStart}) in Remarks (${ZERO_HMR_MIN_REMARKS_LENGTH}+ chars).`,
          fieldErrors: {
            remarks: `Explain +${gapHours.toFixed(2)}h gap (min ${ZERO_HMR_MIN_REMARKS_LENGTH} chars).`,
          },
          gapHours,
          nextGapHours: null,
          isGapOverriddenByStaff: false,
          isZeroRunningHours: isZeroRun,
        };
      }

      isGapOverriddenByStaff = true;
      continuityWarning = `+${gapHours.toFixed(2)}h gap vs prior Close (${minStart}) — flagged for review.`;
    }
  }

  if (!isStandby && !hasInversion && maxEnd !== null && Number.isFinite(maxEnd)) {
    nextGapHours = Math.round((maxEnd - endMeter) * 100) / 100;
    if (endMeter > maxEnd + HMR_CONTINUITY_TOLERANCE_HOURS) {
      return {
        isValid: false,
        blockingCode: HMR_ERROR_CODES.NEXT_SHIFT_OVERLAP,
        blockingTitle: "Closing HMR Overlaps Next Shift",
        blockingError: `Closing HMR (${endMeter}) exceeds next shift Start (${maxEnd}).`,
        fieldErrors: {
          endMeter: `Must be ≤ ${maxEnd}.`,
        },
        gapHours,
        nextGapHours,
        isGapOverriddenByStaff,
        isZeroRunningHours: isZeroRun,
      };
    }

    if (nextGapHours > HMR_CONTINUITY_TOLERANCE_HOURS) {
      const nextMsg = `${nextGapHours.toFixed(2)}h gap before next Start (${maxEnd}) — flagged.`;
      continuityWarning = continuityWarning ? `${continuityWarning} ${nextMsg}` : nextMsg;
    }
  }

  if (isZeroRun && cleanRemarks.length < ZERO_HMR_MIN_REMARKS_LENGTH) {
    const code =
      cleanRemarks.length === 0
        ? HMR_ERROR_CODES.ZERO_HMR_REMARKS_REQUIRED
        : HMR_ERROR_CODES.ZERO_HMR_REMARKS_TOO_SHORT;
    return {
      isValid: false,
      blockingCode: code,
      blockingTitle: "Remark Required for 0.0h Run",
      blockingError: `Start & End HMR match (0.0h). Add a ${ZERO_HMR_MIN_REMARKS_LENGTH}+ char remark or mark Standby/Breakdown.`,
      fieldErrors: {
        remarks: `Explain 0.0h run (min ${ZERO_HMR_MIN_REMARKS_LENGTH} chars).`,
      },
      gapHours,
      nextGapHours,
      isGapOverriddenByStaff,
      isZeroRunningHours: true,
    };
  }

  return {
    isValid: true,
    continuityWarning,
    gapHours,
    nextGapHours,
    isGapOverriddenByStaff,
    isZeroRunningHours: isZeroRun,
  };
}
