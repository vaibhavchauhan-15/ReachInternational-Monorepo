/**
 * Reach International Shared Utilities — Operator Default Shift Resolver
 * Deterministically resolves and pre-selects the operator's assigned or roster shift.
 */

import { parseTimeToMinutes, formatTo12Hour, formatDate, computeShiftTiming } from './date.ts';
export { parseTimeToMinutes, formatTo12Hour };

export interface ShiftMatchTarget {
  code: string;
  name?: string | null;
  start_time?: string | null;
  end_time?: string | null;
  raw_start_time?: string | null;
  raw_end_time?: string | null;
  [key: string]: any;
}

export interface OperatorShiftContextMeta {
  assigned_shift_code?: string | null;
  assigned_shift_codes?: string[] | null;
  operator?: {
    shift_code?: string | null;
    shift_start?: string | null;
    shift_end?: string | null;
    raw_shift_start?: string | null;
    raw_shift_end?: string | null;
    [key: string]: any;
  } | null;
  [key: string]: any;
}

/**
 * Resolves operator's default shift from context and available shift options:
 * 1. Direct code equality match against assigned_shift_code or operator.shift_code
 * 2. Normalized code match (e.g., "Shift S1" matches "S1")
 * 3. Shift name match
 * 4. Exact / closest start time match within 180 minutes of operator profile shift_start
 * 5. Fallback to first available shift
 */
export function resolveDefaultOperatorShift<T extends ShiftMatchTarget = ShiftMatchTarget>(
  context: OperatorShiftContextMeta | null | undefined,
  availableShifts: readonly T[]
): T | undefined {
  if (!availableShifts || availableShifts.length === 0) return undefined;
  const shifts: T[] = availableShifts as T[];
  if (!context) return shifts[0];

  const assignedCode = (
    context.assigned_shift_code ||
    (Array.isArray(context.assigned_shift_codes) && context.assigned_shift_codes.length > 0 ? context.assigned_shift_codes[0] : '') ||
    context.operator?.shift_code ||
    ''
  ).trim();

  // 1. Direct code equality match
  if (assignedCode) {
    const direct = shifts.find(
      (s) => s.code.trim().toUpperCase() === assignedCode.toUpperCase()
    );
    if (direct) return direct;

    const cleanAssigned = assignedCode.replace(/^shift\s+/i, '').trim().toUpperCase();
    const normalized = shifts.find(
      (s) => s.code.replace(/^shift\s+/i, '').trim().toUpperCase() === cleanAssigned
    );
    if (normalized) return normalized;

    // Cross-system mapping: S1/S2/S3/S4 <-> A/B/C/D
    const sMap: Record<string, string> = {
      S1: 'A',
      S2: 'B',
      S3: 'C',
      S4: 'D',
      A: 'S1',
      B: 'S2',
      C: 'S3',
      D: 'S4',
    };
    const mapped = sMap[cleanAssigned];
    if (mapped) {
      const matchMapped = shifts.find(
        (s) => s.code.replace(/^shift\s+/i, '').trim().toUpperCase() === mapped
      );
      if (matchMapped) return matchMapped;
    }

    const nameMatch = shifts.find(
      (s) => s.name?.toUpperCase().includes(assignedCode.toUpperCase())
    );
    if (nameMatch) return nameMatch;
  }

  // 2. Start Time Match against operator's raw_shift_start or shift_start
  const opStartStr = context.operator?.raw_shift_start || context.operator?.shift_start;
  if (opStartStr) {
    const opMinutes = parseTimeToMinutes(opStartStr);
    if (opMinutes !== null) {
      let closestShift: T | undefined;
      let minDistance = Infinity;

      for (const s of shifts) {
        const sTime = s.raw_start_time || s.start_time;
        const sMinutes = parseTimeToMinutes(sTime);
        if (sMinutes !== null) {
          const diff = Math.abs(opMinutes - sMinutes);
          const circularDist = Math.min(diff, 1440 - diff);
          if (circularDist < minDistance) {
            minDistance = circularDist;
            closestShift = s;
          }
        }
      }

      if (closestShift && minDistance <= 180) {
        return closestShift;
      }
    }
  }

  return shifts[0];
}

/**
 * Normalizes and compares shift codes across alphanumeric systems (S1 <-> A, S2 <-> B, S3 <-> C, S4 <-> D).
 */
export function isShiftCodeEqual(codeA?: string | null, codeB?: string | null): boolean {
  if (!codeA || !codeB) return false;
  const a = codeA.replace(/^shift\s+/i, '').trim().toUpperCase();
  const b = codeB.replace(/^shift\s+/i, '').trim().toUpperCase();
  if (a === b) return true;
  const sMap: Record<string, string> = {
    S1: 'A',
    S2: 'B',
    S3: 'C',
    S4: 'D',
    A: 'S1',
    B: 'S2',
    C: 'S3',
    D: 'S4',
  };
  return sMap[a] === b;
}

/**
 * Returns formatted shift title (e.g. "Shift S1", "Shift A").
 *
 * Null-safe: variable-shift clients have no configured shift code, so the
 * client-defined `name` is used when available and "Variable Shift" is the
 * final fallback (matching the "Variable" wording used across Operations).
 */
export function getShiftDisplayTitle(sc: {
  code?: string | null;
  name?: string | null;
}): string {
  const code = (sc.code || "").trim();
  if (code) {
    return /^shift\s+/i.test(code) ? code : `Shift ${code}`;
  }
  const name = (sc.name || "").trim();
  return name || "Variable Shift";
}

/**
 * Formats a shift slot name cleanly for selector cards and badges by removing
 * parenthesized qualifiers such as `(Morning)`, `(Evening)`, `(Night)`.
 * Falls back to `getShiftDisplayTitle(sc)` when empty.
 */
export function formatShiftSlotName(sc: {
  code?: string | null;
  name?: string | null;
}): string {
  const rawName = (sc.name || "").trim();
  if (rawName) {
    const cleaned = rawName.replace(/\s*\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
    if (cleaned) return cleaned;
  }
  return getShiftDisplayTitle(sc);
}

/**
 * Produces a concise, responsive Shift Override notice shared verbatim
 * across Web and Native Mobile shift entry/edit modals.
 */
export function formatShiftOverrideWarning(params: {
  selectedShiftCode?: string | null;
  assignedShiftCodes?: string[] | null;
  logDate?: string | null;
}): string {
  const cleanSelected = (params.selectedShiftCode || "")
    .replace(/^shift\s+/i, "")
    .trim();
  const shiftLabel = cleanSelected ? `Shift ${cleanSelected}` : "this shift";
  const cleanedAssigned = (params.assignedShiftCodes || [])
    .map((c) => c.replace(/^shift\s+/i, "").trim())
    .filter(Boolean);

  if (cleanedAssigned.length > 0) {
    return `${shiftLabel} not assigned (assigned: ${cleanedAssigned.join(", ")}).`;
  }
  if (params.logDate) {
    return `Unassigned slot (${params.logDate}) · logging ${shiftLabel}.`;
  }
  return `Logging unassigned ${shiftLabel}.`;
}

/**
 * Extracts a concise human-readable shift name / subtitle from the client-defined shift.
 * E.g.
 * - "Shift A (Morning)" -> "Morning"
 * - "Shift B (Evening)" -> "Evening"
 * - "Shift C (Night)" -> "Night"
 * - "Morning Shift" -> "Morning Shift"
 * - "General Shift" -> "General Shift"
 * - "Shift A" -> ""
 */
export function getShiftSubtitle(sc: { code: string; name?: string | null }): string {
  if (!sc.name) return "";
  const name = sc.name.trim();
  const code = sc.code.trim();

  // If name has parenthesized clarification, extract it (e.g. "Shift A (Morning)" -> "Morning")
  const parenMatch = name.match(/\(([^)]+)\)/);
  if (parenMatch && parenMatch[1]?.trim()) {
    return parenMatch[1].trim();
  }

  // If name starts with "Shift <code|name>", strip "Shift <code>" prefix
  const stripped = name.replace(new RegExp(`^shift\\s*${code}\\s*[:\\-•]?\\s*`, "i"), "").trim();
  if (stripped && stripped.toLowerCase() !== code.toLowerCase()) {
    return stripped;
  }

  return name.toLowerCase() === `shift ${code}`.toLowerCase() || name.toLowerCase() === code.toLowerCase()
    ? ""
    : name;
}

/**
 * Calculates working hours for an individual shift log.
 */
export function calculateShiftWorkingHours(log: {
  normal_working_hours?: number | string | null;
  overtime_hours?: number | string | null;
  start_time?: string | null;
  end_time?: string | null;
  shift_scheduled_minutes?: number | string | null;
  running_hours?: number | string | null;
  [key: string]: any;
}): number {
  if (log.normal_working_hours != null && Number(log.normal_working_hours) > 0) {
    const normal = Number(log.normal_working_hours);
    const ot = Number(log.overtime_hours || 0);
    return normal + ot;
  }
  if (log.start_time && log.end_time) {
    const sParts = String(log.start_time).split(":").map(Number);
    const eParts = String(log.end_time).split(":").map(Number);
    if (!isNaN(sParts[0]) && !isNaN(eParts[0])) {
      const sMin = sParts[0] * 60 + (sParts[1] || 0);
      let eMin = eParts[0] * 60 + (eParts[1] || 0);
      if (eMin <= sMin) {
        if (eParts[0] === 23 && (eParts[1] || 0) === 59) {
          eMin = 1440;
        } else {
          eMin += 1440;
        }
      }
      return (eMin - sMin) / 60;
    }
  }
  if (log.shift_scheduled_minutes != null && Number(log.shift_scheduled_minutes) > 0) {
    return Number(log.shift_scheduled_minutes) / 60;
  }
  return Number(log.running_hours || 0);
}

/**
 * Computes the total effective duration (in decimal hours) of a shift window,
 * taking into account start time, end time, shift template metadata (scheduled/normal minutes),
 * and manual overtime.
 * Robustly handles:
 * - 12-hour AM/PM formats ("06:00 AM", "02:00 PM")
 * - 24-hour formats with/without seconds ("06:00:00", "14:00:00", "06:00", "14:00")
 * - Cross-midnight / overnight shifts
 * - Overtime inclusion
 * - Fallback to shift template norm (e.g. 480 minutes = 8 hours)
 */
export function calculateEffectiveShiftDurationHours(params: {
  startTime?: string | null;
  endTime?: string | null;
  scheduledMinutes?: number | null;
  normalMinutes?: number | null;
  overtimeHours?: number | string | null;
}): number {
  const { startTime, endTime, scheduledMinutes, normalMinutes, overtimeHours } = params;
  let baseHours = 0;

  if (startTime && endTime) {
    const sMins = parseTimeToMinutes(startTime);
    const eMins = parseTimeToMinutes(endTime);
    if (sMins !== null && eMins !== null) {
      let diff = eMins - sMins;
      if (diff < 0) diff += 24 * 60;
      baseHours = Math.round((diff / 60) * 10) / 10;
    }
  }

  if (baseHours <= 0) {
    if (scheduledMinutes != null && Number(scheduledMinutes) > 0) {
      baseHours = Math.round((Number(scheduledMinutes) / 60) * 10) / 10;
    } else if (normalMinutes != null && Number(normalMinutes) > 0) {
      baseHours = Math.round((Number(normalMinutes) / 60) * 10) / 10;
    }
  }

  // Default to 8.0h standard shift if still unresolvable
  if (baseHours <= 0) {
    baseHours = 8.0;
  }

  const ot = typeof overtimeHours === "string" ? parseFloat(overtimeHours) : Number(overtimeHours || 0);
  const safeOt = !isNaN(ot) && ot > 0 ? ot : 0;

  return Math.max(0, Math.round((baseHours + safeOt) * 10) / 10);
}

export interface ClientShiftPresetItem {
  code: string;
  name: string;
  startTime: string; // "06:00:00"
  endTime: string;   // "14:00:00"
  scheduledMinutes: number;
  normalMinutes: number;
  crossesMidnight: boolean;
  displayOrder: number;
}

export interface ClientShiftPreset {
  id: string;
  name: string;
  badge: string;
  description: string;
  shifts: ClientShiftPresetItem[];
}

export const CLIENT_SHIFT_PRESETS: ClientShiftPreset[] = [
  {
    id: "three_8h",
    name: "Three 8-Hour Shifts [A, B, C]",
    badge: "3 Shifts • 24h Coverage",
    description: "Standard continuous 24-hour plant & site operations across three 8-hour shift windows.",
    shifts: [
      {
        code: "A",
        name: "Shift A (Morning)",
        startTime: "06:00:00",
        endTime: "14:00:00",
        scheduledMinutes: 480,
        normalMinutes: 480,
        crossesMidnight: false,
        displayOrder: 1,
      },
      {
        code: "B",
        name: "Shift B (Evening)",
        startTime: "14:00:00",
        endTime: "22:00:00",
        scheduledMinutes: 480,
        normalMinutes: 480,
        crossesMidnight: false,
        displayOrder: 2,
      },
      {
        code: "C",
        name: "Shift C (Night)",
        startTime: "22:00:00",
        endTime: "06:00:00",
        scheduledMinutes: 480,
        normalMinutes: 480,
        crossesMidnight: true,
        displayOrder: 3,
      },
    ],
  },
  {
    id: "two_12h",
    name: "Two 12-Hour Shifts [Day, Night]",
    badge: "2 Shifts • 24h Heavy Site",
    description: "Heavy civil & remote site roster with 8h base work + 4h scheduled built-in overtime.",
    shifts: [
      {
        code: "DAY",
        name: "Day Shift (12h)",
        startTime: "08:00:00",
        endTime: "20:00:00",
        scheduledMinutes: 720,
        normalMinutes: 480,
        crossesMidnight: false,
        displayOrder: 1,
      },
      {
        code: "NIGHT",
        name: "Night Shift (12h)",
        startTime: "20:00:00",
        endTime: "08:00:00",
        scheduledMinutes: 720,
        normalMinutes: 480,
        crossesMidnight: true,
        displayOrder: 2,
      },
    ],
  },
  {
    id: "two_8h",
    name: "Two 8-Hour Shifts [A, B]",
    badge: "2 Shifts • 16h Operations",
    description: "Dual-shift coverage for urban sites and daytime production without overnight sound emissions.",
    shifts: [
      {
        code: "A",
        name: "Shift A (Morning)",
        startTime: "06:00:00",
        endTime: "14:00:00",
        scheduledMinutes: 480,
        normalMinutes: 480,
        crossesMidnight: false,
        displayOrder: 1,
      },
      {
        code: "B",
        name: "Shift B (Evening)",
        startTime: "14:00:00",
        endTime: "22:00:00",
        scheduledMinutes: 480,
        normalMinutes: 480,
        crossesMidnight: false,
        displayOrder: 2,
      },
    ],
  },
  {
    id: "single_general",
    name: "Single General Shift [General]",
    badge: "1 Shift • 8h–9h General",
    description: "Standard daytime commercial & workshop schedule with 1-hour lunch break.",
    shifts: [
      {
        code: "GEN",
        name: "General Shift (Day)",
        startTime: "09:00:00",
        endTime: "18:00:00",
        scheduledMinutes: 540,
        normalMinutes: 480,
        crossesMidnight: false,
        displayOrder: 1,
      },
    ],
  },
  {
    id: "none",
    name: "Custom (No Preset)",
    badge: "Manual Setup",
    description: "Start without pre-configured shifts. Manually define custom shift codes and timings later.",
    shifts: [],
  },
];

export const DEFAULT_CLIENT_SHIFT_PRESET_ID = "three_8h";

export function getClientShiftPresetById(id?: string | null): ClientShiftPreset | undefined {
  if (!id) return undefined;
  return CLIENT_SHIFT_PRESETS.find((p) => p.id === id);
}

/**
 * Optional shift-entry details used to make mapped errors specific to the
 * equipment, date, shift, and meter values the operator just entered.
 */
export interface OperationalErrorContext {
  endTime?: string;
  startTime?: string;
  logDate?: string;
  shiftCode?: string;
  machineCode?: string;
  startMeter?: number;
  endMeter?: number;
  assignedShifts?: string[];
}

export interface OperationalErrorMessage {
  title: string;
  message: string;
  code?: string;
}

/**
 * Converts raw shift-entry failures into short, specific, user-facing messages.
 * Never exposes SQL, constraint names, or other database internals.
 */
export function parseOperationalErrorMessage(
  err: unknown,
  context?: OperationalErrorContext
): OperationalErrorMessage {
  const errorObject =
    err && typeof err === 'object'
      ? (err as {
          message?: unknown;
          details?: unknown;
          hint?: unknown;
          constraint?: unknown;
          code?: unknown;
          name?: unknown;
        })
      : null;

  const rawMsg =
    typeof err === 'string'
      ? err.trim()
      : typeof errorObject?.message === 'string' && errorObject.message.trim().length > 0
        ? errorObject.message.trim()
        : typeof errorObject?.details === 'string'
          ? errorObject.details.trim()
          : '';
  const rawDetails = typeof errorObject?.details === 'string' ? errorObject.details.trim() : '';
  const rawHint = typeof errorObject?.hint === 'string' ? errorObject.hint.trim() : '';
  const rawConstraint = typeof errorObject?.constraint === 'string' ? errorObject.constraint.trim() : '';
  const lower = `${rawMsg} ${rawDetails} ${rawHint} ${rawConstraint}`.toLowerCase();
  const msgLower = rawMsg.toLowerCase();
  const errorCode = typeof errorObject?.code === 'string' ? errorObject.code.trim() : '';
  const errorName = typeof errorObject?.name === 'string' ? errorObject.name.trim() : '';

  if (errorCode === 'QUEUE_FULL' || lower.includes('offline queue is full')) {
    return {
      title: 'Offline Queue Full',
      message:
        rawMsg ||
        'Offline queue is full (50 pending items). Please connect to the internet and sync pending items before submitting more.',
      code: 'QUEUE_FULL',
    };
  }

  const startLabel = formatTo12Hour(context?.startTime) || '';
  const endLabel = formatTo12Hour(context?.endTime) || '';
  const dateLabel = context?.logDate ? formatDate(context.logDate) : '';
  const shiftCode = (context?.shiftCode || '').replace(/^shift\s*/i, '').trim().toUpperCase();
  const shiftLabel = shiftCode ? `Shift ${shiftCode}` : 'This shift';
  const machineCode = (context?.machineCode || '').trim();
  const range = startLabel && endLabel ? ` from ${startLabel} to ${endLabel}` : '';
  const dateSuffix = dateLabel && dateLabel !== '—' ? ` on ${dateLabel}` : '';
  const assignedShifts = (context?.assignedShifts || [])
    .map((code) => code.replace(/^shift\s*/i, '').trim().toUpperCase())
    .filter(Boolean);

  // 1. Connection / transport failures
  if (
    lower.includes('failed to fetch') ||
    lower.includes('fetch failed') ||
    lower.includes('network request failed') ||
    lower.includes('network error') ||
    lower.includes('connection lost') ||
    lower.includes('connection dropped') ||
    lower.includes('unable to resolve host') ||
    lower.includes('network is unreachable') ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    (errorName === 'TypeError' && lower.includes('fetch'))
  ) {
    return {
      title: 'Connection Lost',
      message: 'Check your internet connection and try again.',
      code: 'NETWORK_ERROR',
    };
  }

  // 1b. Session / authentication expiry
  if (
    lower.includes('jwt expired') ||
    lower.includes('session expired') ||
    lower.includes('session has expired') ||
    lower.includes('auth session missing') ||
    lower.includes('invalid refresh token') ||
    lower.includes('authentication required') ||
    errorCode === 'PGRST301'
  ) {
    return {
      title: 'Session Expired',
      message: 'Sign in again to submit your shift.',
      code: 'SESSION_EXPIRED',
    };
  }

  if (lower.includes('already being submitted') || lower.includes('submission_in_progress')) {
    return {
      title: 'Please Wait',
      message: 'This shift is already being submitted.',
      code: 'SUBMISSION_IN_PROGRESS',
    };
  }

  // 2. Missing required fields & input syntax validation (Zod / client / Postgres 23502 / 22P02 / 22007)
  if (
    lower.includes('machine reference is required') ||
    lower.includes('machine id is required') ||
    lower.includes('no machine selected') ||
    lower.includes('null value in column "machine_id"')
  ) {
    return {
      title: 'Select a Machine',
      message: 'Select a machine before submitting.',
      code: 'MACHINE_REQUIRED',
    };
  }

  if (
    lower.includes('operator required') ||
    lower.includes('operator profile not found') ||
    lower.includes('invalid operator id') ||
    lower.includes('null value in column "operator_id"')
  ) {
    return {
      title: 'Select an Operator',
      message: 'Select the operator for this shift.',
      code: 'OPERATOR_REQUIRED',
    };
  }

  if (
    lower.includes('shift required') ||
    lower.includes('select an operational shift')
  ) {
    return {
      title: 'Select a Shift',
      message: 'Select a shift slot before submitting.',
      code: 'SHIFT_REQUIRED',
    };
  }

  if (
    lower.includes('start meter reading is required') ||
    lower.includes('starting hour meter reading is required') ||
    lower.includes('start meter reading must be a valid number') ||
    lower.includes('starting hour meter reading must be a valid number') ||
    lower.includes('null value in column "start_meter"')
  ) {
    return {
      title: 'Start Meter Required',
      message: 'Enter a valid start meter reading.',
      code: 'INVALID_METER',
    };
  }

  if (
    lower.includes('end meter reading is required') ||
    lower.includes('ending hour meter reading is required') ||
    lower.includes('end meter reading must be a valid number') ||
    lower.includes('ending hour meter reading must be a valid number') ||
    lower.includes('null value in column "end_meter"') ||
    lower.includes('invalid input syntax for type numeric')
  ) {
    return {
      title: 'End Meter Required',
      message: 'Enter a valid end meter reading.',
      code: 'INVALID_METER',
    };
  }

  if (lower.includes('remarks cannot exceed 500 characters')) {
    return {
      title: 'Remarks Too Long',
      message: 'Keep breakdown remarks under 500 characters.',
      code: 'REMARKS_TOO_LONG',
    };
  }

  // 3. Shift timing order, format & duration
  if (lower.includes('start time and end time are required')) {
    return {
      title: 'Shift Time Required',
      message: 'Enter both shift start and end times.',
      code: 'INVALID_SHIFT_TIME',
    };
  }

  if (
    !lower.includes('breakdown') &&
    (lower.includes('cannot be identical for operational shifts') ||
      lower.includes('start time and end time cannot be identical') ||
      (lower.includes('start time') && lower.includes('end time') && lower.includes('cannot be identical')))
  ) {
    return {
      title: 'Invalid Shift Time',
      message: 'Shift start and end time cannot be the same.',
      code: 'INVALID_SHIFT_TIME',
    };
  }

  if (
    !lower.includes('breakdown') &&
    (lower.includes('invalid time format') || lower.includes('invalid input syntax for type time'))
  ) {
    return {
      title: 'Invalid Shift Time',
      message: 'Enter valid shift times (for example, 06:00 AM).',
      code: 'INVALID_SHIFT_TIME',
    };
  }

  if (
    lower.includes('must be strictly after start') ||
    lower.includes('end time must be after start') ||
    lower.includes('invalid shift timing') ||
    lower.includes('machine_hour_logs_datetime_order')
  ) {
    return {
      title: 'Invalid Shift Time',
      message: 'End time must be after start time.',
      code: 'INVALID_SHIFT_TIME',
    };
  }

  if (
    lower.includes('shift duration must be at least 15 minutes') ||
    lower.includes('at least 15 minutes')
  ) {
    return {
      title: 'Shift Too Short',
      message: 'Shift must be at least 15 minutes long.',
      code: 'SHIFT_TOO_SHORT',
    };
  }

  // 4. Shift has not ended yet
  if (
    lower.includes('cannot log before shift end') ||
    lower.includes('before shift end') ||
    lower.includes('end_dt=') ||
    lower.includes('future shift end') ||
    lower.includes('shift end cannot be in the future') ||
    lower.includes('shift is in progress') ||
    lower.includes('has not ended yet')
  ) {
    return {
      title: 'Shift In Progress',
      message: endLabel
        ? `Shift ends at ${endLabel}. Submit after it finishes.`
        : 'This shift has not ended yet. Submit after it finishes.',
      code: 'SHIFT_IN_PROGRESS',
    };
  }

  // 5. Standby-specific conflicts & rules
  if (
    lower.includes('cannot log regular shift when machine is marked on standby') ||
    lower.includes('full-day standby') ||
    lower.includes('already marked as standby') ||
    lower.includes('already marked on standby') ||
    lower.includes('uq_machine_hour_logs_machine_date_standby') ||
    lower.includes('chk_mhl_standby_exclusivity')
  ) {
    return {
      title: 'Standby Already Entered',
      message: `Standby is already logged for this machine${dateSuffix}.`,
      code: 'STANDBY_CONFLICT',
    };
  }

  if (
    lower.includes('cannot log standby when operational shift logs exist') ||
    lower.includes('cannot record standby: equipment already has recorded operational shift logs') ||
    lower.includes('operational shifts already exist')
  ) {
    return {
      title: 'Shifts Already Entered',
      message: `Regular shifts already exist${dateSuffix}. Standby cannot be added.`,
      code: 'STANDBY_CONFLICT',
    };
  }

  if (
    lower.includes('standby log requires a valid reason') ||
    lower.includes('standby reason is mandatory') ||
    lower.includes('standby reason is required') ||
    lower.includes('machine_hour_logs_standby_reason_check')
  ) {
    return {
      title: 'Standby Reason Required',
      message: 'Select why the machine was idle.',
      code: 'STANDBY_REASON_REQUIRED',
    };
  }

  if (
    lower.includes('standby log must have identical start and end meters') ||
    lower.includes('must equal start meter') ||
    lower.includes('must match start meter on standby') ||
    lower.includes('must match starting meter on standby') ||
    lower.includes('chk_mhl_standby_meter')
  ) {
    return {
      title: 'Invalid Standby Meter',
      message: 'Start and end meters must match on standby.',
      code: 'STANDBY_METER_MISMATCH',
    };
  }

  if (lower.includes('machine_hour_logs_standby_minutes_check')) {
    return {
      title: 'Invalid Standby Time',
      message: 'Standby minutes cannot be negative.',
      code: 'STANDBY_ERROR',
    };
  }

  if (lower.includes('cannot submit standby log for future dates') || lower.includes('standby log for future')) {
    return {
      title: 'Future Date Not Allowed',
      message: 'Standby can only be logged for today or a past date.',
      code: 'FUTURE_DATE',
    };
  }

  // 6. Mechanical / shift length plausibility
  if (
    lower.includes('running + breakdown exceeds shift duration') ||
    lower.includes('mechanical mismatch') ||
    lower.includes('chk_mhl_variable_mechanical_plausible') ||
    lower.includes('exceeds shift duration by more than 30 minutes') ||
    lower.includes('exceed shift duration by more than 30 minutes')
  ) {
    return {
      title: 'Hours Exceed Shift Time',
      message: 'Meter hours + breakdown exceed the shift time. Check meters or shift times.',
      code: 'MECHANICAL_MISMATCH',
    };
  }

  if (lower.includes('standby log') || lower.includes('standby entry')) {
    return {
      title: 'Standby Entry Error',
      message: 'Check the standby reason and meter reading.',
      code: 'STANDBY_ERROR',
    };
  }

  if (
    lower.includes('replaced log not found or already replaced') ||
    lower.includes('already been superseded') ||
    lower.includes('log_already_replaced')
  ) {
    return {
      title: 'Log Already Replaced',
      message: 'This shift log was already replaced. Refresh to view the latest log.',
      code: 'REPLACEMENT_CONFLICT',
    };
  }

  if (
    lower.includes('log_not_found') ||
    lower.includes('shift log entry not found') ||
    errorCode === 'P0002'
  ) {
    return {
      title: 'Log Not Found',
      message: 'This shift log was not found. Refresh and try again.',
      code: 'LOG_NOT_FOUND',
    };
  }

  // 7. Meter reading failures
  if (
    lower.includes('exceeds maximum allowed limit') ||
    lower.includes('cannot exceed 1,000,000') ||
    lower.includes('1000000')
  ) {
    return {
      title: 'HMR Above Limit',
      message: 'Meter reading cannot exceed 1,000,000 hrs.',
      code: 'METER_LIMIT_EXCEEDED',
    };
  }

  if (
    lower.includes('cannot be negative') ||
    lower.includes('must be non-negative') ||
    lower.includes('must be 0 or greater') ||
    lower.includes('valid start meter') ||
    lower.includes('valid end meter') ||
    lower.includes('valid number') ||
    lower.includes('chk_machine_hour_logs_start_meter_positive') ||
    lower.includes('chk_machine_hour_logs_end_meter_positive') ||
    lower.includes('chk_machines_hour_meter_positive')
  ) {
    return {
      title: 'Meter Reading Error',
      message: lower.includes('valid') && !lower.includes('negative')
        ? 'Enter a valid numeric meter reading.'
        : 'Meter readings cannot be negative.',
      code: 'INVALID_METER',
    };
  }

  if (
    lower.includes('hmr_continuity_regression') ||
    lower.includes('opening hmr cannot be lower') ||
    lower.includes('cannot be less than previous') ||
    lower.includes('cannot be lower than previous') ||
    lower.includes('cannot be below prior') ||
    lower.includes('lower than the previous closing')
  ) {
    const startMatch = rawMsg.match(/Opening HMR\s*\(([\d.]+)\)/i);
    const prevMatch = rawMsg.match(/closing HMR\s*\(([\d.]+)/i) || rawMsg.match(/prior.*?Close[^)]*\(([\d.]+)\)/i);
    const compactMsg =
      startMatch?.[1] && prevMatch?.[1]
        ? `Start HMR (${startMatch[1]}) cannot be below prior Close (${prevMatch[1]}).`
        : 'Start HMR cannot be below the previous shift’s Close.';
    return {
      title: 'Opening HMR Too Low',
      message: compactMsg,
      code: 'HMR_CONTINUITY_REGRESSION',
    };
  }

  if (
    lower.includes('hmr_continuity_mismatch') ||
    lower.includes('must match previous') ||
    lower.includes('must match the previous') ||
    lower.includes('locked to the previous')
  ) {
    const startMatch = rawMsg.match(/Opening HMR\s*\(([\d.]+)\)/i);
    const prevMatch = rawMsg.match(/closing HMR\s*\(([\d.]+)/i) || rawMsg.match(/prior.*?Close[^)]*\(([\d.]+)\)/i);
    const compactMsg =
      startMatch?.[1] && prevMatch?.[1]
        ? `Start HMR (${startMatch[1]}) must match prior Close (${prevMatch[1]}). Ask supervisor to adjust.`
        : 'Start HMR must match prior Closing HMR. Ask supervisor to adjust.';
    return {
      title: 'Opening HMR Mismatch',
      message: compactMsg,
      code: 'HMR_CONTINUITY_MISMATCH',
    };
  }

  if (lower.includes('hmr_gap_remarks_required') || lower.includes('explaining the meter jump')) {
    const gapMatch = rawMsg.match(/\+([\d.]+)\s*h(?:rs)?/i);
    const prevMatch = rawMsg.match(/closing HMR\s*\(([\d.]+)/i);
    const compactMsg =
      gapMatch?.[1] && prevMatch?.[1]
        ? `Explain +${gapMatch[1]}h HMR jump vs prior Close (${prevMatch[1]}) in Remarks (5+ chars).`
        : 'Add a 5+ char remark explaining the HMR jump from prior Close.';
    return {
      title: 'Remark Required for HMR Gap',
      message: compactMsg,
      code: 'HMR_GAP_REMARKS_REQUIRED',
    };
  }

  if (
    lower.includes('hmr_next_shift_overlap') ||
    lower.includes('exceeds subsequent') ||
    lower.includes('exceed the next shift') ||
    lower.includes('exceeds next')
  ) {
    const endMatch = rawMsg.match(/Closing HMR\s*\(([\d.]+)\)/i);
    const nextMatch = rawMsg.match(/opening HMR\s*\(([\d.]+)/i) || rawMsg.match(/next.*?Start[^)]*\(([\d.]+)\)/i);
    const compactMsg =
      endMatch?.[1] && nextMatch?.[1]
        ? `Closing HMR (${endMatch[1]}) exceeds next shift Start (${nextMatch[1]}).`
        : 'Closing HMR exceeds the next shift’s Start HMR.';
    return {
      title: 'Closing HMR Overlaps Next Shift',
      message: compactMsg,
      code: 'HMR_NEXT_SHIFT_OVERLAP',
    };
  }

  if (
    lower.includes('zero_hmr_breakdown_required') ||
    lower.includes('only allowed when breakdown is enabled')
  ) {
    return {
      title: 'Breakdown Required for Same HMR',
      message: 'Start and End HMR can be the same only if it is a Breakdown. Turn on the Breakdown toggle below to submit.',
      code: 'ZERO_HMR_BREAKDOWN_REQUIRED',
    };
  }

  if (
    lower.includes('zero_hmr_remarks_required') ||
    lower.includes('zero_hmr_remarks_too_short') ||
    lower.includes('chk_mhl_non_breakdown_zero_hmr_remarks') ||
    lower.includes('same start & end hmr') ||
    lower.includes('identical start and end hmr') ||
    lower.includes('0.0 running hours')
  ) {
    const isTooShort = lower.includes('zero_hmr_remarks_too_short') || lower.includes('minimum 5') || lower.includes('at least 5');
    return {
      title: 'Breakdown Required for Same HMR',
      message: 'Start and End HMR can be the same only if it is a Breakdown. Turn on the Breakdown toggle below to submit.',
      code: isTooShort ? 'ZERO_HMR_REMARKS_TOO_SHORT' : 'ZERO_HMR_REMARKS_REQUIRED',
    };
  }

  if (
    lower.includes('cannot be less than start meter') ||
    lower.includes('cannot be less than starting hour meter') ||
    lower.includes('cannot be lower than start meter') ||
    lower.includes('cannot be below start hmr') ||
    lower.includes('chk_machine_hour_logs_meter_range') ||
    lower.includes('chk_end_meter_gte_start') ||
    lower.includes('must be ≥') ||
    lower.includes('end meter must be')
  ) {
    const startValue =
      context?.startMeter !== undefined && Number.isFinite(context.startMeter)
        ? ` (${context.startMeter.toFixed(1)})`
        : '';
    return {
      title: 'Meter Reading Error',
      message: `End meter cannot be lower than start meter${startValue}.`,
      code: 'METER_REGRESSION',
    };
  }

  if (
    lower.includes('cannot exceed 24 hours') ||
    lower.includes('cannot exceed 24 running hours') ||
    lower.includes('cannot exceed 24h') ||
    lower.includes('chk_machine_hour_logs_max_running_hours')
  ) {
    return {
      title: 'Too Many Hours',
      message: 'Running hours cannot exceed 24h per shift.',
      code: 'EXCESS_HOURS',
    };
  }

  if (
    lower.includes('maintenance or decommissioned') ||
    lower.includes('maintenance or inactive') ||
    lower.includes('inactive or under maintenance') ||
    lower.includes('currently in maintenance') ||
    lower.includes('equipment currently in maintenance') ||
    lower.includes('maintenance window') ||
    lower.includes('approved maintenance') ||
    lower.includes('under maintenance') ||
    lower.includes('is inactive') ||
    lower.includes('is decommissioned') ||
    lower.includes('is scrapped')
  ) {
    return {
      title: 'Equipment Unavailable',
      message: 'This machine is under maintenance or inactive.',
      code: 'EQUIPMENT_UNAVAILABLE',
    };
  }

  // 8. Breakdown & maintenance bounds failures
  if (lower.includes('chk_mhl_maintenance_bounds')) {
    return {
      title: 'Invalid Breakdown Time',
      message: 'Maintenance allowance cannot exceed breakdown time.',
      code: 'INVALID_BREAKDOWN',
    };
  }

  if (
    lower.includes('breakdown start time and end time are required') ||
    lower.includes('enter both the breakdown start and end times') ||
    lower.includes('enter breakdown start and end times')
  ) {
    return {
      title: 'Breakdown Time Required',
      message: 'Enter both breakdown start and end times.',
      code: 'INVALID_BREAKDOWN',
    };
  }

  if (
    lower.includes('breakdown start time and end time cannot be identical') ||
    lower.includes('invalid breakdown time format')
  ) {
    return {
      title: 'Invalid Breakdown Time',
      message: 'Breakdown start and end time cannot be the same.',
      code: 'INVALID_BREAKDOWN',
    };
  }

  if (
    lower.includes('breakdown duration') ||
    lower.includes('cannot exceed total shift duration') ||
    lower.includes('cannot exceed shift duration')
  ) {
    return {
      title: 'Breakdown Too Long',
      message: 'Breakdown time cannot exceed the shift duration.',
      code: 'BREAKDOWN_TOO_LONG',
    };
  }

  // 9. Operator and equipment timeline / slot conflicts
  if (
    lower.includes('shift overlap on machine') ||
    lower.includes('machine_shift_overlap') ||
    lower.includes('machine_shift_slot_conflict')
  ) {
    const machineMatch = rawMsg.match(/(?:shift overlap on(?:\s+machine)?|machine)\s+([A-Za-z0-9/_-]+)/i);
    const targetLabel = machineMatch?.[1] || machineCode || 'this machine';

    if (lower.includes('machine_shift_slot_conflict') || msgLower.includes('is already logged') || msgLower.includes('is already recorded')) {
      const slotMatch = rawMsg.match(/shift\s+([A-Za-z0-9_-]+)\s+on\s+([0-9A-Za-z -]+?)\s+is already/i);
      const slotName = slotMatch?.[1] ? `Shift ${slotMatch[1].toUpperCase()}` : shiftLabel;
      const slotDate = slotMatch?.[2] ? ` on ${slotMatch[2].trim()}` : dateSuffix;
      return {
        title: 'Shift Overlap Detected',
        message: `${slotName} is already logged on ${targetLabel}${slotDate}.`,
        code: 'SHIFT_OVERLAP',
      };
    }

    const existingRangeMatch =
      rawMsg.match(/overlaps with an existing[^()]*\(([^)]+)\)/i) ||
      rawMsg.match(/overlapping shift from\s+([^.]+)/i);
    const existingWindow = existingRangeMatch?.[1]?.trim();

    return {
      title: 'Shift Overlap Detected',
      message: existingWindow
        ? `${targetLabel} already has a shift (${existingWindow}). Adjust the time or machine.`
        : `${targetLabel} already has an overlapping shift${range}${dateSuffix}.`,
      code: 'SHIFT_OVERLAP',
    };
  }

  if (
    lower.includes('forbidden_admin_only') ||
    lower.includes('only admin or super admin users are permitted to edit') ||
    lower.includes('only super admin, admin, or manager') ||
    lower.includes('only administrators can edit') ||
    lower.includes('only administrators are permitted to edit')
  ) {
    return {
      title: 'Management Access Required',
      message: 'Only Super Admin, Admin, or Manager can edit submitted shift logs.',
      code: 'FORBIDDEN_ADMIN_ONLY',
    };
  }

  if (
    lower.includes('operator_shift_overlap') ||
    lower.includes('operator shift overlap') ||
    lower.includes('operator timeline overlap') ||
    lower.includes('operator is already logged')
  ) {
    const otherMachineMatch = rawMsg.match(/logged on (?:equipment\s+)?([A-Za-z0-9/_-]+)\s+during/i);
    const otherCode =
      otherMachineMatch?.[1] && !['other', 'another'].includes(otherMachineMatch[1].toLowerCase())
        ? ` (${otherMachineMatch[1]})`
        : '';
    return {
      title: 'Operator Shift Conflict',
      message: `This operator already has a shift on another machine${otherCode}${range}${dateSuffix}.`,
      code: 'OPERATOR_OVERLAP',
    };
  }

  if (
    lower.includes('operator has already submitted a log for shift') ||
    lower.includes('already submitted a log for shift') ||
    lower.includes('uq_machine_hour_logs_operator_date_shift') ||
    (lower.includes('cannot operate two machines') && !lower.includes('overlap'))
  ) {
    return {
      title: 'Shift Already Entered',
      message: `This operator already logged ${shiftLabel} on another machine${dateSuffix}.`,
      code: 'OPERATOR_DUPLICATE',
    };
  }

  if (
    lower.includes('uq_machine_hour_logs_machine_date_shift') ||
    lower.includes('idx_mhl_assignment_log_date_unique') ||
    (lower.includes('a log for shift') && (lower.includes('already') || lower.includes('exists'))) ||
    lower.includes('already has an active log for shift') ||
    lower.includes('already been recorded for this equipment') ||
    lower.includes('duplicate entries are not permitted') ||
    lower.includes('already been logged')
  ) {
    return {
      title: 'Shift Already Entered',
      message: `${shiftLabel} is already recorded on this equipment${dateSuffix}.`,
      code: 'SHIFT_DUPLICATE',
    };
  }

  if (
    lower.includes('cannot precede prev shift end') ||
    lower.includes('precede previous shift end')
  ) {
    return {
      title: 'Shift Time Conflict',
      message: rawMsg.length <= 140 ? rawMsg : 'Start time cannot be before the previous shift ended.',
      code: 'SHIFT_OVERLAP',
    };
  }

  if (
    lower.includes('shift time overlap') ||
    lower.includes('machine_timeline_overlap_excl') ||
    lower.includes('conflicting key value violates exclusion') ||
    lower.includes('tstzrange') ||
    lower.includes('overlap') ||
    errorCode === '23P01'
  ) {
    const existingLogMatch = rawMsg.match(/overlaps with an existing log \(([^)]+)\)/i);
    const existingSpan = existingLogMatch?.[1]?.trim();
    return {
      title: 'Shift Already Entered',
      message: existingSpan
        ? `This machine already has a shift${range}${dateSuffix} (existing: ${existingSpan}). Choose a different time.`
        : `This equipment already has a shift${range}${dateSuffix}. Choose a different time.`,
      code: 'SHIFT_OVERLAP',
    };
  }

  // 10. Operating model lock enforcement (checked before generic assignment errors)
  if (
    lower.includes('forbidden_fixed_machine_scope') ||
    lower.includes('fixed-machine clients only allow') ||
    lower.includes('supervisor-assigned equipment')
  ) {
    return {
      title: 'Machine Locked',
      message: 'You can only log shifts on your assigned machine.',
      code: 'FORBIDDEN_FIXED_MACHINE_SCOPE',
    };
  }

  if (
    lower.includes('no fixed shift is assigned to you') ||
    lower.includes('no fixed shift is assigned')
  ) {
    return {
      title: 'No Shift Assigned',
      message: `No shift is assigned to you${dateSuffix}. Ask your supervisor to assign a shift.`,
      code: 'SHIFT_NOT_ASSIGNED',
    };
  }

  if (
    lower.includes('forbidden_fixed_shift_override') ||
    lower.includes('fixed-shift clients require your supervisor-assigned shift') ||
    lower.includes('cannot change shift')
  ) {
    const assignedMatch = rawMsg.match(/assigned to shift\s+([A-Za-z0-9, _-]+?)\s+on this fixed-shift/i);
    const parsedAssigned = assignedMatch?.[1]?.trim();
    const effectiveAssigned = assignedShifts.length > 0 ? assignedShifts.join(', ') : parsedAssigned;
    return {
      title: 'Shift Locked',
      message: effectiveAssigned
        ? `You can only log your assigned shift (Shift ${effectiveAssigned}).`
        : 'You can only log the shift assigned by your supervisor.',
      code: 'FORBIDDEN_FIXED_SHIFT_OVERRIDE',
    };
  }

  // 11. Assignment, date window & immutability rules
  if (
    lower.includes('assigned to shift') ||
    lower.includes('select your assigned shift') ||
    lower.includes('please select which assigned shift')
  ) {
    return {
      title: 'Shift Not Assigned',
      message: assignedShifts.length
        ? `You are not assigned to this shift. Choose Shift ${assignedShifts.join(', ')}.`
        : 'You are not assigned to this shift for the selected date.',
      code: 'SHIFT_NOT_ASSIGNED',
    };
  }

  if (
    lower.includes('valid assignment covering this work date') ||
    lower.includes('unassigned shift') ||
    lower.includes('not assigned to the machine')
  ) {
    return {
      title: 'Machine Not Assigned',
      message: `You are not assigned to this machine${dateSuffix}. Contact your supervisor.`,
      code: 'SHIFT_NOT_ASSIGNED',
    };
  }

  if (
    lower.includes('previous 7 days') ||
    lower.includes('older than 7 days') ||
    lower.includes('7-day retrospective window') ||
    lower.includes('7-day allowable window') ||
    lower.includes('outside the 7-day') ||
    lower.includes('shift log has expired')
  ) {
    return {
      title: 'Date Not Allowed',
      message: 'Shifts can only be logged up to 7 days back.',
      code: 'DATE_OUT_OF_RANGE',
    };
  }

  if (
    lower.includes('future date') ||
    lower.includes('cannot submit machine log for future')
  ) {
    return {
      title: 'Future Date Not Allowed',
      message: 'Future shifts cannot be logged.',
      code: 'FUTURE_DATE',
    };
  }

  if (
    lower.includes('invalid shift date') ||
    lower.includes('invalid log date') ||
    lower.includes('log date is required') ||
    lower.includes('invalid date') ||
    lower.includes('invalid input syntax for type date') ||
    errorCode === '22007' ||
    errorCode === '22008'
  ) {
    return {
      title: 'Invalid Shift Date',
      message: 'Select a valid date and time for this shift.',
      code: 'INVALID_DATE',
    };
  }

  if (lower.includes('strictly immutable')) {
    return {
      title: 'Log Locked',
      message: 'Submitted shift logs can only be edited by an admin.',
      code: 'LOG_IMMUTABLE',
    };
  }

  // 12. Equipment, client & supervisor authorization scope
  if (lower.includes('client id does not match') || lower.includes('client does not match')) {
    return {
      title: 'Wrong Client Site',
      message: 'This machine belongs to a different client.',
      code: 'CLIENT_MISMATCH',
    };
  }

  if (
    lower.includes('forbidden_variable_machine_scope') ||
    lower.includes('client scope') ||
    lower.includes('not authorized to submit shift logs for this equipment') ||
    lower.includes('must be assigned to the machine')
  ) {
    return {
      title: 'Equipment Out of Scope',
      message: 'Select an active rented machine from your assigned client.',
      code: 'OUT_OF_SCOPE',
    };
  }

  if (
    lower.includes('forbidden_supervisor_scope') ||
    lower.includes('supervisors can only fill shift entries') ||
    lower.includes('assigned under their supervision')
  ) {
    return {
      title: 'Supervisor Scope',
      message: 'You can only log shifts for operators or machines under your supervision.',
      code: 'SUPERVISOR_SCOPE',
    };
  }

  if (
    lower.includes('forbidden_actor_claim') ||
    lower.includes('does not match authenticated')
  ) {
    return {
      title: 'Session Mismatch',
      message: 'Refresh the page and try submitting again.',
      code: 'FORBIDDEN_ACTOR_CLAIM',
    };
  }

  if (lower.includes('row-level security') && lower.includes('machine_hour_logs')) {
    return {
      title: 'Access Denied',
      message: `You are not assigned to log shifts on this machine${dateSuffix}.`,
      code: 'UNAUTHORIZED',
    };
  }

  if (
    lower.includes('unauthorized operator') ||
    lower.includes('not authorized to submit shift log') ||
    lower.includes('on behalf of operators') ||
    lower.includes('only roles above supervisor') ||
    lower.includes('machine_hour_logs_entry_source_check') ||
    errorCode === '42501'
  ) {
    return {
      title: 'Access Denied',
      message: 'You do not have permission to submit this shift.',
      code: 'UNAUTHORIZED',
    };
  }

  // 13. Missing records, unique keys & foreign keys
  if (lower.includes('target machine not found') || lower.includes('machine not found')) {
    return {
      title: 'Machine Not Found',
      message: 'Selected machine was not found.',
      code: 'MACHINE_NOT_FOUND',
    };
  }

  if (lower.includes('idempotency')) {
    return {
      title: 'Already Submitted',
      message: 'This shift was already submitted. Refresh to view it.',
      code: 'ALREADY_SUBMITTED',
    };
  }

  if (lower.includes('duplicate key') || errorCode === '23505') {
    return {
      title: 'Shift Already Entered',
      message: `A shift log already exists${dateSuffix}. Refresh to view it.`,
      code: 'SHIFT_DUPLICATE',
    };
  }

  if (errorCode === '23503' || lower.includes('violates foreign key')) {
    if (lower.includes('machine_id')) {
      return {
        title: 'Machine Not Found',
        message: 'Selected machine is no longer available.',
        code: 'MACHINE_NOT_FOUND',
      };
    }
    if (lower.includes('operator_id')) {
      return {
        title: 'Operator Not Found',
        message: 'Selected operator is no longer active.',
        code: 'INVALID_REFERENCE',
      };
    }
    if (lower.includes('assignment_id')) {
      return {
        title: 'Assignment Changed',
        message: 'Shift assignment was updated. Refresh and try again.',
        code: 'INVALID_REFERENCE',
      };
    }
    return {
      title: 'Record Not Available',
      message: 'Selected machine, operator, or client is no longer available.',
      code: 'INVALID_REFERENCE',
    };
  }

  if (errorCode === '22P02' || lower.includes('invalid input syntax for type uuid')) {
    return {
      title: 'Invalid Selection',
      message: 'Re-select the machine and shift, then try again.',
      code: 'INVALID_INPUT',
    };
  }

  if (lower.includes('machine_hour_logs_ot_basis_check')) {
    return {
      title: 'Invalid Overtime Setting',
      message: 'Refresh the page to reload client shift rules and try again.',
      code: 'CHECK_CONSTRAINT',
    };
  }

  // 14. Clean human-readable exception vs raw SQL / check-constraint fallback
  const clean = rawMsg
    .replace(/^error:\s*/i, '')
    .replace(/\(sqlstate\s+\w+\)/i, '')
    .replace(/context:[\s\S]*/i, '')
    .replace(/where:[\s\S]*/i, '')
    .replace(/detail:[\s\S]*/i, '')
    .trim();
  const technical =
    /constraint|violates|sqlstate|relation "|column "|row-level|pgrst|syntax error|schema cache|typeerror|chk_|uq_|idx_|tstzrange/i.test(
      clean
    );

  if (!technical && clean.length > 0 && clean.length <= 160) {
    return {
      title: errorCode === '23514' ? 'Check Shift Details' : "Couldn't Submit Shift",
      message: clean,
      code: errorCode || 'SHIFT_ENTRY_FAILED',
    };
  }

  // 15. Pinpointed fallback for raw database check constraints (never vague multi-field guessing)
  if (errorCode === '23514' || lower.includes('violates check constraint')) {
    if (lower.includes('meter')) {
      return {
        title: 'Meter Reading Error',
        message: 'End meter must be equal to or greater than start meter (max 24 hrs).',
        code: 'CHECK_CONSTRAINT',
      };
    }
    if (lower.includes('breakdown') || lower.includes('maintenance')) {
      return {
        title: 'Invalid Breakdown Time',
        message: 'Check breakdown start and end times.',
        code: 'CHECK_CONSTRAINT',
      };
    }
    if (lower.includes('standby')) {
      return {
        title: 'Standby Entry Error',
        message: 'Select a standby reason and keep start and end meters equal.',
        code: 'CHECK_CONSTRAINT',
      };
    }
    if (lower.includes('datetime') || lower.includes('time')) {
      return {
        title: 'Invalid Shift Time',
        message: 'Check shift start and end times.',
        code: 'CHECK_CONSTRAINT',
      };
    }
    if (lower.includes('date')) {
      return {
        title: 'Date Not Allowed',
        message: 'Select a valid shift date within the last 7 days.',
        code: 'CHECK_CONSTRAINT',
      };
    }
    return {
      title: 'Invalid Shift Entry',
      message: 'One of the shift fields is out of range. Refresh and try again.',
      code: 'CHECK_CONSTRAINT',
    };
  }

  return {
    title: "Couldn't Submit Shift",
    message: 'Unable to save this shift right now. Refresh and try again.',
    code: errorCode || 'SHIFT_ENTRY_FAILED',
  };
}

/**
 * Canonical standby reasons matching Postgres constraint
 * `machine_hour_logs_standby_reason_check` and Zod `SubmitHourLogSchema`.
 */
export const STANDBY_REASONS = [
  { id: 'weather_heavy_rain', label: 'Heavy Rain / Adverse Weather' },
  { id: 'client_site_stoppage', label: 'Site Work Stoppage' },
  { id: 'client_no_material', label: 'No Material / Supply Wait' },
  { id: 'client_requested_standby', label: 'Client Directed Standby' },
] as const;

export type StandbyReasonId = (typeof STANDBY_REASONS)[number]['id'];
export const DEFAULT_STANDBY_REASON: StandbyReasonId = 'weather_heavy_rain';

/**
 * Canonical deduplication for today's shift log monitor rows.
 * Guarantees that each machine has at most one record per normalized shift code.
 * Prioritizes 'entered' (with log) over 'pending' (assigned) over 'unassigned'.
 * When both are pending, prioritizes assigned operator records over unassigned placeholders.
 */
export interface MonitorRowIdentityInput {
  machine_id: string;
  shift_code?: string | null;
  client_shift_type?: string | null;
  status?: string | null;
  log_id?: string | null;
  operator_id?: string | null;
  is_standby?: boolean | null;
  log_date?: string | null;
}

/**
 * Canonical position-independent identity key for Today Shift Monitor rows.
 * Shared verbatim by `dedupeShiftMonitorRows`, hybrid search deduplication,
 * and React / FlatList keys across Web and Native Mobile so unlogged (`log_id: null`)
 * rows never duplicate when list ordering or pagination shifts.
 */
export function getMonitorRowIdentityKey(
  r: MonitorRowIdentityInput,
  options?: { includeDate?: boolean }
): string {
  const isVariable = r.client_shift_type === 'variable' || !r.shift_code;
  let baseKey: string;
  if (r.is_standby && r.log_id) {
    baseKey = `${r.machine_id}-standby-${r.log_id}`;
  } else if (isVariable) {
    if (r.log_id) baseKey = `${r.machine_id}-var-log-${r.log_id}`;
    else if (r.operator_id) baseKey = `${r.machine_id}-var-op-${r.operator_id}`;
    else baseKey = `${r.machine_id}-var-unassigned`;
  } else {
    const rawCode = (r.shift_code || 'S1').trim();
    const shiftNorm = rawCode.toUpperCase().replace(/^SHIFT\s*/i, '') || 'S1';
    baseKey = `${r.machine_id}-${shiftNorm}`;
  }

  if (options?.includeDate && r.log_date) {
    return `${r.log_date.slice(0, 10)}|${baseKey}`;
  }
  return baseKey;
}

/** Date-scoped identity key for multi-day Operations Monitor ranges. */
export function getMonitorRangeRowIdentityKey(r: MonitorRowIdentityInput): string {
  return getMonitorRowIdentityKey(r, { includeDate: true });
}

/**
 * Deduplicate today's shift monitor rows across Web and Mobile.
 * Prioritizes entered logs over pending/unassigned rows for the same machine-shift slot.
 * Automatically keys by `log_date` when rows span multiple calendar dates (range mode).
 */
export function dedupeShiftMonitorRows<T extends MonitorRowIdentityInput>(
  rows: T[],
  options?: { includeDate?: boolean }
): T[] {
  if (!Array.isArray(rows) || rows.length <= 1) return rows || [];
  let includeDate = Boolean(options?.includeDate);
  if (!includeDate) {
    let firstDate: string | null = null;
    for (const row of rows) {
      const d = row.log_date ? row.log_date.slice(0, 10) : null;
      if (!d) continue;
      if (firstDate === null) {
        firstDate = d;
      } else if (d !== firstDate) {
        includeDate = true;
        break;
      }
    }
  }
  const map = new Map<string, T>();

  for (const r of rows) {
    const key = getMonitorRowIdentityKey(r, { includeDate });
    const existing = map.get(key);

    if (!existing) {
      map.set(key, r);
    } else {
      // 1. Prioritize entered (with shift log) over pending or unassigned
      if (r.status === 'entered' && existing.status !== 'entered') {
        map.set(key, r);
      } else if (r.status !== 'entered' && existing.status === 'entered') {
        // Keep existing entered log
      } else if (r.status === 'pending' && existing.status === 'unassigned') {
        map.set(key, r);
      } else if (r.status === 'unassigned' && existing.status === 'pending') {
        // Keep existing pending assignment
      } else if (r.log_id && !existing.log_id) {
        map.set(key, r);
      } else if (r.operator_id && !existing.operator_id) {
        map.set(key, r);
      }
    }
  }

  return Array.from(map.values());
}

/**
 * Interface representing the context required to build operator contact reminders.
 */
export interface ShiftReminderContext {
  operatorName?: string | null;
  operatorPhone?: string | null;
  machineCode?: string | null;
  machineModel?: string | null;
  machineSerialNumber?: string | null;
  clientName?: string | null;
  siteName?: string | null;
  shiftCode?: string | null;
  shiftName?: string | null;
  shiftStart?: string | null;
  shiftEnd?: string | null;
  logDate?: string | null;
  currentMeter?: number | null;
  startMeter?: number | null;
  endMeter?: number | null;
  runningHours?: number | null;
  status?: 'entered' | 'pending' | 'unassigned' | string | null;
}

/**
 * Strips whitespace, dashes, and invalid characters from phone numbers for standard tel: links.
 */
export function cleanPhoneNumber(rawPhone: string | null | undefined): string {
  if (!rawPhone) return '';
  return rawPhone.replace(/[^0-9+]/g, '').trim();
}

/**
 * Normalizes phone numbers for WhatsApp wa.me links:
 * - Strips all non-digit characters.
 * - For Indian 10-digit numbers, prefixes '91'.
 * - For 11-digit numbers starting with '0', replaces '0' with '91'.
 */
export function formatWhatsAppPhone(rawPhone: string | null | undefined): string {
  if (!rawPhone) return '';
  let digits = rawPhone.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) {
    digits = `91${digits}`;
  } else if (digits.length === 11 && digits.startsWith('0')) {
    digits = `91${digits.slice(1)}`;
  }
  return digits;
}

/**
 * Builds a tel: URI for direct phone dialing.
 */
export function buildCallUrl(rawPhone: string | null | undefined): string {
  const cleaned = cleanPhoneNumber(rawPhone);
  return cleaned ? `tel:${cleaned}` : '';
}

/**
 * Builds a structured, professional WhatsApp reminder message containing
 * time, shift, date, machine, client/site, and meter details.
 */
export function buildShiftReminderMessage(ctx: ShiftReminderContext): string {
  const isEntered = ctx.status === 'entered';
  const operator = ctx.operatorName?.trim() || 'Operator';

  // Format Date (e.g. 2026-11-27 -> 27 Nov 2026)
  let dateText = ctx.logDate || 'Today';
  if (ctx.logDate && /^\d{4}-\d{2}-\d{2}$/.test(ctx.logDate)) {
    try {
      const [y, m, d] = ctx.logDate.split('-');
      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const monthName = months[parseInt(m, 10) - 1] || m;
      dateText = `${parseInt(d, 10)} ${monthName} ${y}`;
    } catch {
      dateText = ctx.logDate;
    }
  }

  // Format Shift Code
  const rawCode = (ctx.shiftCode || 'S1').trim();
  const shiftCodeClean = rawCode.replace(/^SHIFT\s*/i, '');
  const shiftCodeText = `Shift ${shiftCodeClean}`;

  // Format Time Range
  const formatT = (t: string | null | undefined) => {
    if (!t) return '';
    const s = t.trim();
    if (!s || s === '—' || s === '-') return '';
    if (s.includes('AM') || s.includes('PM')) return s;
    const [hStr, mStr] = s.split(':');
    const h = parseInt(hStr, 10);
    const m = parseInt(mStr, 10) || 0;
    if (isNaN(h)) return s;
    const ampm = h >= 12 ? 'PM' : 'AM';
    const h12 = h % 12 || 12;
    return `${h12}:${String(m).padStart(2, '0')} ${ampm}`;
  };

  const startT = formatT(ctx.shiftStart);
  const endT = formatT(ctx.shiftEnd);
  const timeRange = startT && endT ? `${startT} - ${endT}` : (startT || endT || 'Scheduled Shift');

  // Format Machine
  let machineText = ctx.machineModel
    ? `${ctx.machineModel} (${ctx.machineCode})`
    : (ctx.machineCode || 'Equipment');
  if (ctx.machineSerialNumber) {
    machineText += ` [SN: ${ctx.machineSerialNumber}]`;
  }

  // Format Client & Site
  const clientText = ctx.clientName || 'N/A';
  const siteText = ctx.siteName || 'N/A';

  const operationsBaseUrl = 'https://dashboard-reachinternational.vercel.app/operations';
  const operationsUrl = ctx.logDate && /^\d{4}-\d{2}-\d{2}$/.test(ctx.logDate)
    ? `${operationsBaseUrl}?date=${ctx.logDate}`
    : operationsBaseUrl;

  if (isEntered) {
    let meterInfo = 'N/A';
    if (ctx.startMeter != null && ctx.endMeter != null) {
      meterInfo = `${ctx.startMeter} to ${ctx.endMeter}`;
    } else if (ctx.endMeter != null) {
      meterInfo = `${ctx.endMeter}`;
    } else if (ctx.currentMeter != null) {
      meterInfo = `${ctx.currentMeter}`;
    }

    return (
      `*Shift Log Summary*\n\n` +
      `Dear *${operator}*,\n\n` +
      `Here are your recorded shift log details:\n\n` +
      `* *Date:* ${dateText}\n` +
      `* *Shift:* ${shiftCodeText} (${timeRange})\n` +
      `* *Machine:* ${machineText}\n` +
      `* *Client:* ${clientText}\n` +
      `* *Site:* ${siteText}\n` +
      `* *HMR Meter:* ${meterInfo}` +
      (ctx.runningHours != null ? `\n* *Running Hours:* ${ctx.runningHours} hrs` : '') +
      `\n\nView shift logs:\n${operationsUrl}\n\n` +
      `Reach International Operations`
    );
  }

  // Pending reminder message
  let meterInfo = 'N/A';
  if (ctx.startMeter != null) {
    meterInfo = `${ctx.startMeter} hrs (Opening)`;
  } else if (ctx.currentMeter != null) {
    meterInfo = `${ctx.currentMeter} hrs (Current)`;
  }

  return (
    `*Pending Shift Entry Reminder*\n\n` +
    `Dear *${operator}*,\n\n` +
    `This is a reminder to submit your shift log entry in the Reach International app:\n\n` +
    `* *Date:* ${dateText}\n` +
    `* *Shift:* ${shiftCodeText} (${timeRange})\n` +
    `* *Machine:* ${machineText}\n` +
    `* *Client:* ${clientText}\n` +
    `* *Site:* ${siteText}\n` +
    `* *Last Meter:* ${meterInfo}\n\n` +
    `Please open the app and submit your closing meter reading as soon as possible:\n` +
    `${operationsUrl}\n\n` +
    `Reach International Operations`
  );
}

/**
 * Builds a direct wa.me link with encoded pending shift reminder details.
 */
export function buildWhatsAppUrl(ctx: ShiftReminderContext): string {
  const digits = formatWhatsAppPhone(ctx.operatorPhone);
  if (!digits) return '';
  const message = buildShiftReminderMessage(ctx);
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

/**
 * Parameters for estimating shift hours, regular minutes, and overtime.
 */
export interface EstimateShiftHoursParams {
  startTime: string; // HH:mm or HH:mm:ss
  endTime: string;   // HH:mm or HH:mm:ss
  existingShiftsTodayMinutes?: number;
  standardDailyMinutes?: number; // default 480 (8 hours)
  breakdownMinutes?: number; // default 0
  standbyMinutes?: number; // default 0
  startMeter?: number;
  endMeter?: number;
}

/**
 * Result of shift hours estimation with duration and daily cumulative overtime.
 */
export interface EstimateShiftHoursResult {
  durationMinutes: number;
  durationHours: number;
  regularMinutes: number;
  regularHours: number;
  overtimeMinutes: number;
  overtimeHours: number;
  isOvernight: boolean;
  isMechanicalPlausible: boolean;
  mechanicalWarning: string | null;
}

/**
 * Live client-side helper to calculate shift duration, overnight boundary,
 * daily cumulative overtime, and mechanical plausibility.
 */
export function estimateShiftHoursAndOvertime(
  params: EstimateShiftHoursParams
): EstimateShiftHoursResult {
  const {
    startTime,
    endTime,
    existingShiftsTodayMinutes = 0,
    standardDailyMinutes = 480,
    breakdownMinutes = 0,
    standbyMinutes = 0,
    startMeter,
    endMeter,
  } = params;

  const startM = parseTimeToMinutes(startTime);
  const endM = parseTimeToMinutes(endTime);

  if (startM === null || endM === null) {
    return {
      durationMinutes: 0,
      durationHours: 0,
      regularMinutes: 0,
      regularHours: 0,
      overtimeMinutes: 0,
      overtimeHours: 0,
      isOvernight: false,
      isMechanicalPlausible: true,
      mechanicalWarning: null,
    };
  }

  let durationMinutes = 0;
  let isOvernight = false;

  if (endM < startM) {
    // Overnight shift: crosses midnight
    durationMinutes = (1440 - startM) + endM;
    isOvernight = true;
  } else {
    durationMinutes = endM - startM;
    isOvernight = false;
  }

  // Daily cumulative overtime calculation
  const totalMinutesToday = existingShiftsTodayMinutes + durationMinutes;
  let regularMinutes = 0;
  let overtimeMinutes = 0;

  if (existingShiftsTodayMinutes >= standardDailyMinutes) {
    regularMinutes = 0;
    overtimeMinutes = durationMinutes;
  } else if (totalMinutesToday > standardDailyMinutes) {
    regularMinutes = Math.max(0, standardDailyMinutes - existingShiftsTodayMinutes);
    overtimeMinutes = Math.max(0, durationMinutes - regularMinutes);
  } else {
    regularMinutes = durationMinutes;
    overtimeMinutes = 0;
  }

  const durationHours = Math.round((durationMinutes / 60) * 100) / 100;
  const regularHours = Math.round((regularMinutes / 60) * 100) / 100;
  const overtimeHours = Math.round((overtimeMinutes / 60) * 100) / 100;

  // Mechanical plausibility check
  let isMechanicalPlausible = true;
  let mechanicalWarning: string | null = null;

  if (startMeter !== undefined && endMeter !== undefined && endMeter >= startMeter) {
    const runningMinutes = Math.round((endMeter - startMeter) * 60);
    const mechanicalSum = runningMinutes + breakdownMinutes + standbyMinutes;
    if (durationMinutes > 0 && mechanicalSum > durationMinutes + 30) {
      isMechanicalPlausible = false;
      mechanicalWarning = `Meter hours (${(runningMinutes / 60).toFixed(1)}h) + breakdown (${((breakdownMinutes + standbyMinutes) / 60).toFixed(1)}h) exceed the ${durationHours}h shift time.`;
    } else if (durationMinutes > 0 && mechanicalSum > durationMinutes + 6) {
      mechanicalWarning = `Meter + breakdown hours slightly exceed the ${durationHours}h shift time (flagged for review).`;
    }
  }

  return {
    durationMinutes,
    durationHours,
    regularMinutes,
    regularHours,
    overtimeMinutes,
    overtimeHours,
    isOvernight,
    isMechanicalPlausible,
    mechanicalWarning,
  };
}

export type ClientOperatingQuadrant =
  | 'fixed_fixed'
  | 'variable_machine_fixed_shift'
  | 'fixed_machine_variable_shift'
  | 'variable_variable';

export interface OperatorEntryConstraintsInput {
  clientShiftType?: 'fixed' | 'variable' | null;
  clientMachineType?: 'fixed' | 'variable' | null;
  assignedMachineCount?: number;
  siteMachineCount?: number;
  assignedShiftCodes?: string[];
  isAssistedOverride?: boolean;
}

export interface OperatorEntryConstraintsResult {
  shiftType: 'fixed' | 'variable';
  machineType: 'fixed' | 'variable';
  quadrant: ClientOperatingQuadrant;
  isFixedMachine: boolean;
  isVariableMachine: boolean;
  isFixedShift: boolean;
  isVariableShift: boolean;
  /** True when fixed-machine client restricts selection strictly to supervisor-assigned equipment */
  isRestrictedToAssignedMachines: boolean;
  /** True when the operator can change between available/assigned machines */
  canChangeMachine: boolean;
  /** True when machine must be rendered read-only / locked (fixed machine with <=1 assigned machine) */
  isMachineLocked: boolean;
  /** True when the operator can switch between fixed shift pills */
  canChangeShift: boolean;
  /** True when fixed shift pills should lock to supervisor-assigned shift(s) */
  isShiftLocked: boolean;
  /** True when operator may freely enter shift start & end clock times */
  canEditShiftTimes: boolean;
  /** Canonical normalized assigned shift codes for fixed-shift lock enforcement */
  allowedShiftCodes: string[];
  /** Concise human-readable summary rule for UI badges & banners */
  ruleLabel: string;
  ruleDescription: string;
}

/**
 * Single source of truth for the 2x2 Client Operating Model matrix across Web and Native Mobile.
 *
 * Scenarios (for operator self-entry; privileged supervisor/admin assisted overrides bypass operator locks):
 * 1. Fixed Machine + Fixed Shift: Lock machine (to assigned) & lock shift (to supervisor-assigned shift)
 * 2. Variable Machine + Fixed Shift: Allow changing machine (any rented client machine); lock shift
 * 3. Fixed Machine + Variable Shift: Lock machine (to assigned); allow entering any start & end times
 * 4. Variable Machine + Variable Shift: Allow changing machine & entering any start & end times
 */
export function resolveOperatorEntryConstraints(
  input: OperatorEntryConstraintsInput
): OperatorEntryConstraintsResult {
  const shiftType: 'fixed' | 'variable' =
    input.clientShiftType === 'variable' ? 'variable' : 'fixed';
  const machineType: 'fixed' | 'variable' =
    input.clientMachineType === 'variable' ? 'variable' : 'fixed';

  const isFixedMachine = machineType === 'fixed';
  const isVariableMachine = machineType === 'variable';
  const isFixedShift = shiftType === 'fixed';
  const isVariableShift = shiftType === 'variable';

  const quadrant: ClientOperatingQuadrant = isFixedMachine
    ? isFixedShift
      ? 'fixed_fixed'
      : 'fixed_machine_variable_shift'
    : isFixedShift
      ? 'variable_machine_fixed_shift'
      : 'variable_variable';

  const normalizedAllowed = Array.from(
    new Set(
      (input.assignedShiftCodes || [])
        .map((c) => String(c || '').trim())
        .filter(Boolean)
    )
  );

  const assisted = Boolean(input.isAssistedOverride);
  const effectiveMachineCount = isFixedMachine
    ? Math.max(0, input.assignedMachineCount ?? input.siteMachineCount ?? 0)
    : Math.max(0, input.siteMachineCount ?? 0);

  const isRestrictedToAssignedMachines = !assisted && isFixedMachine;
  // For operators on Fixed Machine: lock completely if <= 1 assigned machine; if multiple machines
  // are explicitly assigned by the supervisor, allow picking ONLY among those assigned machines.
  const isMachineLocked = !assisted && isFixedMachine && effectiveMachineCount <= 1;
  const canChangeMachine =
    assisted || (isVariableMachine ? effectiveMachineCount > 0 : effectiveMachineCount > 1);

  // For operators on Fixed Shift: lock shift to supervisor-assigned shift(s).
  // Switching to an unassigned shift slot is strictly disabled when !assisted.
  const isShiftLocked = !assisted && isFixedShift;
  const canChangeShift = assisted ? isFixedShift : normalizedAllowed.length > 1 && isFixedShift;
  const canEditShiftTimes = isVariableShift;

  let ruleLabel = 'Fixed Machine · Fixed Shift';
  let ruleDescription = 'Assigned machine and assigned shift only';

  if (quadrant === 'variable_machine_fixed_shift') {
    ruleLabel = 'Variable Machine · Fixed Shift';
    ruleDescription = 'Any rented client machine; assigned shift locked';
  } else if (quadrant === 'fixed_machine_variable_shift') {
    ruleLabel = 'Fixed Machine · Variable Shift';
    ruleDescription = 'Assigned machine locked; enter shift start & end time';
  } else if (quadrant === 'variable_variable') {
    ruleLabel = 'Variable Machine · Variable Shift';
    ruleDescription = 'Any rented client machine and custom start & end time';
  }

  return {
    shiftType,
    machineType,
    quadrant,
    isFixedMachine,
    isVariableMachine,
    isFixedShift,
    isVariableShift,
    isRestrictedToAssignedMachines,
    canChangeMachine,
    isMachineLocked,
    canChangeShift,
    isShiftLocked,
    canEditShiftTimes,
    allowedShiftCodes: normalizedAllowed,
    ruleLabel,
    ruleDescription,
  };
}

export interface ShiftLogOverlapCandidate {
  id: string;
  machine_id?: string | null;
  log_date?: string | null;
  start_time?: string | null;
  end_time?: string | null;
  start_datetime?: string | null;
  end_datetime?: string | null;
  shift_code?: string | null;
  is_standby?: boolean | null;
  ot_basis?: string | null;
  machine_code?: string | null;
}

export interface CandidateShiftOverlapResult {
  hasOverlap: boolean;
  reason?: 'time_overlap' | 'slot_conflict' | 'operator_overlap';
  conflictingLog?: ShiftLogOverlapCandidate;
  errorMessage?: string;
}

function getOverlapLogIntervalMs(log: ShiftLogOverlapCandidate): { startMs: number; endMs: number } | null {
  if (log.start_datetime && log.end_datetime) {
    const startMs = Date.parse(log.start_datetime);
    const endMs = Date.parse(log.end_datetime);
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
      return { startMs, endMs };
    }
  }
  if (log.log_date && log.start_time && log.end_time) {
    const computed = computeShiftTiming({
      startDate: log.log_date.split('T')[0],
      startTime: log.start_time,
      endTime: log.end_time,
    });
    if (computed.isValid && computed.startDateTime && computed.endDateTime) {
      return {
        startMs: computed.startDateTime.getTime(),
        endMs: computed.endDateTime.getTime(),
      };
    }
  }
  return null;
}

/**
 * Checks whether a candidate shift (on a target machine + optional operator) overlaps
 * with existing active logs on that machine or the operator's other machines.
 * Uses half-open interval intersection [start, end) matching PostgreSQL tstzrange.
 */
export function checkCandidateMachineShiftOverlap(input: {
  machineLogs: ShiftLogOverlapCandidate[];
  operatorLogs?: ShiftLogOverlapCandidate[];
  targetMachineId: string;
  targetMachineCode?: string;
  excludeLogId?: string | null;
  startDate: string;
  startTime: string;
  endDate?: string;
  endTime: string;
  shiftCode?: string | null;
  isVariableShift?: boolean;
}): CandidateShiftOverlapResult {
  const {
    machineLogs,
    operatorLogs = [],
    targetMachineId,
    targetMachineCode,
    excludeLogId,
    startDate,
    startTime,
    endDate,
    endTime,
    shiftCode,
    isVariableShift = false,
  } = input;

  if (!targetMachineId || !startDate || !startTime || !endTime) {
    return { hasOverlap: false };
  }

  const candTiming = computeShiftTiming({
    startDate,
    startTime,
    endDate,
    endTime,
  });
  if (!candTiming.isValid || !candTiming.startDateTime || !candTiming.endDateTime) {
    return { hasOverlap: false };
  }

  const candStartMs = candTiming.startDateTime.getTime();
  const candEndMs = candTiming.endDateTime.getTime();
  const machineLabel = targetMachineCode || 'selected machine';
  const normShift = (shiftCode || '').replace(/^shift\s*/i, '').trim().toUpperCase();

  for (const log of machineLogs) {
    if (!log || (excludeLogId && log.id === excludeLogId) || log.is_standby) continue;
    if (log.machine_id && log.machine_id !== targetMachineId) continue;

    if (!isVariableShift && normShift && log.ot_basis !== 'daily') {
      const logDateOnly = (log.log_date || '').split('T')[0];
      const logShiftNorm = (log.shift_code || '').replace(/^shift\s*/i, '').trim().toUpperCase();
      if (logDateOnly === candTiming.resolvedStartDate && logShiftNorm === normShift) {
        return {
          hasOverlap: true,
          reason: 'slot_conflict',
          conflictingLog: log,
          errorMessage: `Shift ${normShift} is already logged on ${machineLabel} for ${formatDate(candTiming.resolvedStartDate)}.`,
        };
      }
    }

    const range = getOverlapLogIntervalMs(log);
    if (range && candStartMs < range.endMs && range.startMs < candEndMs) {
      const existingRange = `${formatTo12Hour(log.start_time) || '—'} – ${formatTo12Hour(log.end_time) || '—'}`;
      const candidateRange = `${formatTo12Hour(startTime) || startTime} – ${formatTo12Hour(endTime) || endTime}`;
      return {
        hasOverlap: true,
        reason: 'time_overlap',
        conflictingLog: log,
        errorMessage: `${machineLabel} already has a shift (${existingRange}) overlapping ${candidateRange}.`,
      };
    }
  }

  for (const log of operatorLogs) {
    if (!log || (excludeLogId && log.id === excludeLogId) || log.is_standby) continue;
    if (log.machine_id === targetMachineId) continue;

    if (!isVariableShift && normShift && log.ot_basis !== 'daily') {
      const logDateOnly = (log.log_date || '').split('T')[0];
      const logShiftNorm = (log.shift_code || '').replace(/^shift\s*/i, '').trim().toUpperCase();
      if (logDateOnly === candTiming.resolvedStartDate && logShiftNorm === normShift) {
        return {
          hasOverlap: true,
          reason: 'operator_overlap',
          conflictingLog: log,
          errorMessage: `Operator already logged Shift ${normShift} on ${log.machine_code || 'another machine'}.`,
        };
      }
    }

    const range = getOverlapLogIntervalMs(log);
    if (range && candStartMs < range.endMs && range.startMs < candEndMs) {
      const existingRange = `${formatTo12Hour(log.start_time) || '—'} – ${formatTo12Hour(log.end_time) || '—'}`;
      return {
        hasOverlap: true,
        reason: 'operator_overlap',
        conflictingLog: log,
        errorMessage: `Operator already has a shift on ${log.machine_code || 'another machine'} (${existingRange}).`,
      };
    }
  }

  return { hasOverlap: false };
}

export function getClientOperatingModelMeta(
  machineType?: 'fixed' | 'variable' | null,
  shiftType?: 'fixed' | 'variable' | null
): {
  machineType: 'fixed' | 'variable';
  shiftType: 'fixed' | 'variable';
  quadrant: ClientOperatingQuadrant;
  machineBadgeLabel: string;
  shiftBadgeLabel: string;
  summaryLabel: string;
  operatorRuleSummary: string;
} {
  const m: 'fixed' | 'variable' = machineType === 'variable' ? 'variable' : 'fixed';
  const s: 'fixed' | 'variable' = shiftType === 'variable' ? 'variable' : 'fixed';
  const constraints = resolveOperatorEntryConstraints({
    clientMachineType: m,
    clientShiftType: s,
  });

  return {
    machineType: m,
    shiftType: s,
    quadrant: constraints.quadrant,
    machineBadgeLabel: m === 'variable' ? 'Var Machine' : 'Fixed Machine',
    shiftBadgeLabel: s === 'variable' ? 'Var Shift' : 'Fixed Shift',
    summaryLabel: constraints.ruleLabel,
    operatorRuleSummary:
      constraints.quadrant === 'fixed_fixed'
        ? 'Operators are locked to supervisor-assigned machine and shift.'
        : constraints.quadrant === 'variable_machine_fixed_shift'
          ? 'Operators can switch across any rented machine for this client, while their shift stays locked.'
          : constraints.quadrant === 'fixed_machine_variable_shift'
            ? 'Operators are locked to their assigned machine and enter custom shift start & end times.'
            : 'Operators can select any rented machine for this client and enter custom shift start & end times.',
  };
}

export interface OperatorClientAssignmentRef {
  operatorId: string;
  operatorName?: string | null;
  clientId?: string | null;
  clientName?: string | null;
  machineId?: string | null;
  machineCode?: string | null;
  shiftCode?: string | null;
  source?: 'machine' | 'client';
}

export interface OperatorOtherClientConflict {
  operatorId: string;
  operatorName: string;
  existingClientId: string;
  existingClientName: string;
  conflictingMachines: Array<{
    machineId: string;
    machineCode: string;
    shiftCode?: string | null;
  }>;
  hasClientLevelAssignment: boolean;
}

/**
 * Evaluates whether assigning one or more operators to `targetClientId` conflicts with active
 * assignments rented to any DIFFERENT client. Multiple machines belonging to `targetClientId`
 * (the same client) are allowed and produce zero conflicts.
 */
export function findOperatorOtherClientConflicts(params: {
  operatorIds: string[];
  targetClientId?: string | null;
  activeAssignments: OperatorClientAssignmentRef[];
  excludeMachineIds?: string[];
}): OperatorOtherClientConflict[] {
  const { operatorIds, targetClientId, activeAssignments, excludeMachineIds = [] } = params;
  if (!targetClientId || !operatorIds || operatorIds.length === 0) {
    return [];
  }

  const excludedMachineSet = new Set(excludeMachineIds.filter(Boolean));
  const uniqueOpIds = Array.from(new Set(operatorIds.filter(Boolean)));
  const conflicts: OperatorOtherClientConflict[] = [];

  for (const opId of uniqueOpIds) {
    const matching = (activeAssignments || []).filter((ref) => {
      if (!ref || ref.operatorId !== opId) return false;
      if (!ref.clientId || ref.clientId === targetClientId) return false;
      if (ref.machineId && excludedMachineSet.has(ref.machineId)) return false;
      return true;
    });

    if (matching.length === 0) continue;

    const first = matching[0];
    const machineMap = new Map<string, { machineId: string; machineCode: string; shiftCode?: string | null }>();
    let hasClientLevelAssignment = false;
    let resolvedOperatorName = '';
    let resolvedClientName = '';

    for (const ref of matching) {
      if (!resolvedOperatorName && ref.operatorName) resolvedOperatorName = ref.operatorName;
      if (!resolvedClientName && ref.clientName) resolvedClientName = ref.clientName;
      if (ref.source === 'client' || !ref.machineId) {
        hasClientLevelAssignment = true;
      } else if (!machineMap.has(ref.machineId)) {
        machineMap.set(ref.machineId, {
          machineId: ref.machineId,
          machineCode: ref.machineCode || 'Machine',
          shiftCode: ref.shiftCode ?? null,
        });
      }
    }

    conflicts.push({
      operatorId: opId,
      operatorName: resolvedOperatorName || 'This operator',
      existingClientId: first.clientId!,
      existingClientName: resolvedClientName || 'another client',
      conflictingMachines: Array.from(machineMap.values()),
      hasClientLevelAssignment,
    });
  }

  return conflicts;
}

export function formatOperatorClientConflictMessage(
  conflict: OperatorOtherClientConflict,
  targetClientName?: string | null
): string {
  const opName = conflict.operatorName || 'This operator';
  const oldClient = conflict.existingClientName || 'another client';
  const machineCodes = conflict.conflictingMachines
    .map((m) => m.machineCode)
    .filter(Boolean);
  const machineDetail =
    machineCodes.length > 0 ? ` (${machineCodes.join(', ')})` : '';
  const targetDetail = targetClientName ? ` to ${targetClientName}` : '';

  return `${opName} is currently assigned to ${oldClient}${machineDetail}. Each operator can only be assigned to one client at a time. Proceed to unassign them from ${oldClient} before assigning${targetDetail}?`;
}






