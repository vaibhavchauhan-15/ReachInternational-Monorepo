/**
 * Reach International Shared Utilities — Operator Default Shift Resolver
 * Deterministically resolves and pre-selects the operator's assigned or roster shift.
 */

import { parseTimeToMinutes, formatTo12Hour } from './date.ts';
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
 */
export function getShiftDisplayTitle(sc: { code: string; name?: string | null }): string {
  const code = (sc.code || "").trim();
  if (/^shift\s+/i.test(code)) {
    return code;
  }
  return `Shift ${code}`;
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
 * Sanitizes and cleans operational shift log errors into short, human-readable titles and messages.
 * Replaces cryptic database exceptions like:
 * "Cannot log before shift end. (end_dt=2026-10-11 14:00:00+05:30, now=2026-10-11 10:55:51.30018+05:30)"
 * with clean, meaningful instructions:
 * { title: 'Shift In Progress', message: 'Shift has not ended yet. Logs can be submitted after shift ends.' }
 */
export function parseOperationalErrorMessage(
  err: any,
  context?: {
    endTime?: string;
    startMeter?: number;
    endMeter?: number;
    assignedShifts?: string[];
  }
): { title: string; message: string } {
  const rawMsg = (err?.message || err?.details || (typeof err === 'string' ? err : '')).trim();
  const lower = rawMsg.toLowerCase();
  const formattedEnd = context?.endTime ? formatTo12Hour(context.endTime) || context.endTime : null;

  // 1. Shift End Future Guard
  if (
    lower.includes('cannot log before shift end') ||
    lower.includes('end_dt=') ||
    lower.includes('future shift end') ||
    lower.includes('shift end timestamp') ||
    lower.includes('shift is in progress') ||
    lower.includes('shift end cannot be in the future')
  ) {
    return {
      title: 'Shift In Progress',
      message: formattedEnd
        ? `Shift has not ended yet. Logs can be submitted after ${formattedEnd}.`
        : 'Shift has not ended yet. Logs can be submitted after shift ends.',
    };
  }

  // 1b. Standby Conflict Guards
  if (
    lower.includes('cannot log regular shift when machine is marked on standby') ||
    lower.includes('machine on standby') ||
    lower.includes('chk_mhl_standby_exclusivity')
  ) {
    return {
      title: 'Standby Conflict',
      message: 'Machine is already recorded on standby for this date. Standby and operational shifts cannot be logged on the same day.',
    };
  }

  if (lower.includes('cannot log standby when operational shift logs exist')) {
    return {
      title: 'Standby Not Allowed',
      message: 'Operational shift logs already exist for this date. Standby cannot be logged.',
    };
  }

  if (
    lower.includes('standby log requires a valid reason') ||
    lower.includes('chk_mhl_standby_reason')
  ) {
    return {
      title: 'Standby Reason Required',
      message: 'Please select a valid reason why the machine was idle (e.g., Heavy Rain, Site Stoppage, No Material, Client Request).',
    };
  }

  if (
    lower.includes('standby log must have identical start and end meters') ||
    lower.includes('chk_mhl_standby_meter')
  ) {
    return {
      title: 'Invalid Standby Reading',
      message: 'For a standby entry, start and end meter readings must be identical.',
    };
  }

  // 1c. Mechanical Plausibility Guard (running + breakdown > duration + 30m)
  if (
    lower.includes('running + breakdown exceeds shift duration') ||
    lower.includes('chk_mhl_variable_mechanical_plausible') ||
    lower.includes('exceeds shift duration by more than 30 minutes')
  ) {
    return {
      title: 'Mechanical Mismatch',
      message: 'Reported running hours and breakdown exceed shift duration by more than 30 minutes. Please check your start/end times or meter readings.',
    };
  }

  // 1d. Shift Duration Range
  if (
    lower.includes('shift duration must be at least 15 minutes') ||
    lower.includes('cannot be identical for operational shifts')
  ) {
    return {
      title: 'Invalid Shift Duration',
      message: 'Shift duration must be at least 15 minutes. Start and end times cannot be identical.',
    };
  }

  if (lower.includes('replaced log not found or already replaced')) {
    return {
      title: 'Invalid Replacement Log',
      message: 'The original shift log to replace was not found or has already been replaced.',
    };
  }

  // 2. Meter Regression (End < Start)
  if (
    lower.includes('cannot be less than start meter') ||
    lower.includes('chk_machine_hour_logs_meter_range') ||
    lower.includes('must be ≥ start meter') ||
    lower.includes('end meter must be')
  ) {
    const startStr = context?.startMeter !== undefined ? `${context.startMeter.toFixed(1)}` : 'start meter';
    return {
      title: 'Invalid Meter Reading',
      message: `Ending meter reading cannot be less than starting meter (${startStr}).`,
    };
  }

  // 3. Exceeds 24 Hours
  if (lower.includes('cannot exceed 24 hours') || lower.includes('exceed 24h')) {
    return {
      title: 'Operating Limit Exceeded',
      message: 'Operating hours cannot exceed 24 hours in a single shift.',
    };
  }

  // 4. Overlapping / Conflict
  if (lower.includes('overlap') || lower.includes('overlapping') || lower.includes('tstzrange')) {
    if (lower.includes('operator') || lower.includes('another equipment') || lower.includes('another machine')) {
      return {
        title: 'Operator Timeline Conflict',
        message: 'Operator timeline overlaps with another machine shift during this operational window.',
      };
    }
    return {
      title: 'Shift Time Conflict',
      message: 'This equipment already has a log recorded for this time window.',
    };
  }

  // 4b. Operator Cross-Machine Conflict
  if (
    lower.includes('uq_machine_hour_logs_operator_date_shift') ||
    lower.includes('already has a log recorded for shift') ||
    lower.includes('another machine')
  ) {
    return {
      title: 'Operator Shift Conflict',
      message: 'Operator already has a shift log recorded on another machine for this date and shift.',
    };
  }

  // 4c. Machine Shift Duplicate
  if (
    lower.includes('uq_machine_hour_logs_machine_date_shift') ||
    lower.includes('already has an active log for shift') ||
    lower.includes('already been logged')
  ) {
    return {
      title: 'Shift Already Recorded',
      message: 'This equipment already has an active log recorded for this date and shift.',
    };
  }

  // 5. Breakdown duration exceeds shift
  if (
    lower.includes('breakdown duration') ||
    lower.includes('cannot exceed total shift duration') ||
    lower.includes('cannot exceed shift')
  ) {
    return {
      title: 'Invalid Breakdown Time',
      message: 'Breakdown duration cannot exceed total shift hours.',
    };
  }

  // 6. Unassigned Shift
  if (
    lower.includes('assigned to shift') ||
    lower.includes('unassigned shift') ||
    lower.includes('please select your assigned shift')
  ) {
    const shiftsStr = context?.assignedShifts && context.assignedShifts.length > 0
      ? `Shift ${context.assignedShifts.join(', ')}`
      : 'your assigned shift';
    return {
      title: 'Unassigned Shift',
      message: `You are assigned to ${shiftsStr}. Please select your assigned shift.`,
    };
  }

  // 7. Machine inactive or in maintenance
  if (lower.includes('maintenance or decommissioned') || lower.includes('inactive')) {
    return {
      title: 'Equipment Unavailable',
      message: 'This equipment is currently inactive or under maintenance.',
    };
  }

  // 8. Unauthorized operator / equipment / supervisory scope
  if (
    lower.includes('not authorized to submit shift logs for this equipment') ||
    lower.includes('must be assigned to the machine')
  ) {
    return {
      title: 'Unauthorized Action',
      message: 'You are not authorized to submit logs for this equipment. You must be assigned to the machine to submit logs.',
    };
  }

  if (
    lower.includes('supervisors can only fill shift entries') ||
    lower.includes('assigned under their supervision')
  ) {
    return {
      title: 'Supervisory Scope Error',
      message: 'Supervisors can only fill shift entries for operators or machinery assigned under their supervision.',
    };
  }

  // 8b. Unauthorized generic action
  if (lower.includes('unauthorized operator') || err?.code === '42501') {
    return {
      title: 'Unauthorized Action',
      message: 'You are not authorized to submit logs for this equipment.',
    };
  }

  // 9. Client mismatch
  if (lower.includes('client id does not match') || err?.code === '23503') {
    return {
      title: 'Site Mismatch',
      message: 'Equipment is not deployed at the selected client site.',
    };
  }

  // 10. Date older than 7 days
  if (lower.includes('previous 7 days') || lower.includes('older than 7 days')) {
    return {
      title: 'Date Window Locked',
      message: 'Shift logs cannot be submitted for dates older than 7 days.',
    };
  }

  // 11. Duplicate key (idempotency)
  if (lower.includes('duplicate key') || err?.code === '23505') {
    return {
      title: 'Already Recorded',
      message: 'This shift log has already been recorded in the system.',
    };
  }

  // 12. Network / connection drop
  if (
    lower.includes('failed to fetch') ||
    lower.includes('network request failed') ||
    lower.includes('network error') ||
    lower.includes('timeout') ||
    lower.includes('connection')
  ) {
    return {
      title: 'Network Disconnected',
      message: 'Connection dropped. Shift log saved offline and will auto-sync.',
    };
  }

  // 13. Clean any remaining raw Postgres/DB error
  const clean = rawMsg
    .replace(/^error:\s*/i, '')
    .replace(/\(sqlstate\s+\w+\)/i, '')
    .replace(/context:[\s\S]*/i, '')
    .replace(/where:[\s\S]*/i, '')
    .replace(/detail:[\s\S]*/i, '')
    .trim();

  return {
    title: 'Submission Error',
    message: clean || 'Failed to submit shift log. Please verify details and try again.',
  };
}

/**
 * Canonical deduplication for today's shift log monitor rows.
 * Guarantees that each machine has at most one record per normalized shift code.
 * Prioritizes 'entered' (with log) over 'pending' (assigned) over 'unassigned'.
 * When both are pending, prioritizes assigned operator records over unassigned placeholders.
 */
export function dedupeShiftMonitorRows<T extends {
  machine_id: string;
  shift_code?: string | null;
  status?: string | null;
  log_id?: string | null;
  operator_id?: string | null;
}>(rows: T[]): T[] {
  if (!Array.isArray(rows) || rows.length <= 1) return rows || [];
  const map = new Map<string, T>();

  for (const r of rows) {
    const rawCode = (r.shift_code || 'S1').trim();
    const shiftNorm = rawCode.toUpperCase().replace(/^SHIFT\s*/i, '') || 'S1';
    const key = `${r.machine_id}-${shiftNorm}`;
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
      mechanicalWarning = `Running hours (${(runningMinutes / 60).toFixed(1)}h) + breakdown/standby (${((breakdownMinutes + standbyMinutes) / 60).toFixed(1)}h) exceeds total duration (${durationHours}h) by more than 30m.`;
    } else if (durationMinutes > 0 && mechanicalSum > durationMinutes + 6) {
      mechanicalWarning = `Running hours + breakdown/standby slightly exceeds total duration. This log will be flagged for review.`;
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





