/**
 * Pure domain helpers for the Desktop Admin Monthly Machine Logsheet Editor.
 *
 * Shared across Server Actions, React UI, and unit tests so date generation,
 * shift-slot matching, continuity checks, dirty-state detection, and validation
 * behave deterministically with zero platform-specific side effects.
 */

import { estimateShiftHoursAndOvertime } from "./shift.ts";
import {
  HMR_CONTINUITY_TOLERANCE_HOURS,
  HMR_MAX_READING,
  ZERO_HMR_MIN_REMARKS_LENGTH,
  isZeroRunningHoursEntry,
  stripBreakdownPrefixForRemarks,
} from "./hmr-bounds.ts";

export interface LogsheetMachineInfo {
  id: string;
  machine_id: string;
  machine_name: string;
  model: string | null;
  serial_number: string | null;
  hour_meter: number;
  status: string;
  health_status: string;
  client_id: string | null;
  site_id: string | null;
  city: string | null;
  state: string | null;
}

export interface LogsheetClientInfo {
  id: string;
  code: string | null;
  company_name: string;
  shift_type: "fixed" | "variable";
  machine_type: "fixed" | "variable";
  city: string | null;
  state: string | null;
  maintenance_allowance_minutes: number;
}

export interface LogsheetShiftCodeOption {
  id: string;
  code: string;
  name: string;
  start_time: string;
  end_time: string;
  crosses_midnight: boolean;
  scheduled_minutes: number;
  normal_minutes: number;
  display_order: number;
}

export interface LogsheetAssignmentRecord {
  id: string;
  operator_id: string;
  operator_name: string;
  operator_employee_id: string | null;
  operator_status: string | null;
  shift_code: string | null;
  shift_start_time: string | null;
  shift_end_time: string | null;
  crosses_midnight: boolean;
  valid_from: string;
  valid_to: string | null;
  is_active: boolean;
}

export interface LogsheetExistingLogRecord {
  id: string;
  machine_id: string;
  operator_id: string;
  operator_name: string;
  operator_employee_id: string | null;
  operator_status: string | null;
  client_id: string | null;
  site_id: string | null;
  assignment_id: string | null;
  log_date: string;
  end_date: string | null;
  start_time: string | null;
  end_time: string | null;
  start_meter: number;
  end_meter: number;
  running_hours: number;
  normal_working_hours: number;
  overtime_hours: number;
  ot_basis: string;
  shift: string | null;
  shift_code: string | null;
  is_breakdown: boolean;
  breakdown_start_time: string | null;
  breakdown_end_time: string | null;
  breakdown_duration: string | null;
  breakdown_hours: number;
  breakdown_minutes: number;
  machine_condition: string;
  is_standby: boolean;
  standby_reason: string | null;
  standby_minutes: number;
  location: string | null;
  remarks: string | null;
  entered_by: string | null;
  entered_by_name: string | null;
  entry_source: string | null;
  conflict_flag: boolean;
  conflict_status: string | null;
  created_at: string;
}

export interface LogsheetPreviousClosing {
  log_id: string;
  log_date: string;
  end_meter: number;
  shift_code: string | null;
}

export interface LogsheetClientOperatorRecord {
  id: string;
  full_name: string;
  employee_id: string | null;
  role: string;
  status: string;
}

export interface LogsheetEditorPayload {
  today_ist: string;
  machine: LogsheetMachineInfo;
  client: LogsheetClientInfo | null;
  previous_closing: LogsheetPreviousClosing | null;
  shift_codes: LogsheetShiftCodeOption[];
  client_operators?: LogsheetClientOperatorRecord[];
  assignments: LogsheetAssignmentRecord[];
  logs: LogsheetExistingLogRecord[];
}

export type LogsheetRowBaseKind =
  | "entered"
  | "pending"
  | "unassigned"
  | "standby"
  | "new";

export type LogsheetMachineConditionValue =
  | "good"
  | "fair"
  | "needs_attention"
  | "breakdown";

export interface LogsheetRowSnapshot {
  logDate: string;
  operatorId: string | null;
  shiftCode: string | null;
  startTime: string;
  endTime: string;
  startMeterInput: string;
  endMeterInput: string;
  overtimeInput: string;
  isBreakdown: boolean;
  breakdownStartTime: string;
  breakdownEndTime: string;
  breakdownHoursInput: string;
  machineCondition: LogsheetMachineConditionValue;
  isStandby: boolean;
  standbyReason: string | null;
  remarks: string;
}

export interface LogsheetDraftRow extends LogsheetRowSnapshot {
  rowKey: string;
  logId: string | null;
  baseKind: LogsheetRowBaseKind;
  daySlotIndex: number;
  assignedOperatorName: string | null;
  assignedOperatorEmployeeId: string | null;
  originalOperatorName: string | null;
  originalOperatorEmployeeId: string | null;
  originalOperatorStatus: string | null;
  enteredByName: string | null;
  entrySource: string | null;
  original: LogsheetRowSnapshot | null;
}

export interface LogsheetGridStats {
  totalDays: number;
  totalRows: number;
  enteredCount: number;
  pendingCount: number;
  unassignedCount: number;
  standbyCount: number;
  dirtyCount: number;
  errorCount: number;
  totalRunningHours: number;
  totalOvertimeHours: number;
}

export interface LogsheetGridValidation {
  dirtyKeys: Set<string>;
  rowErrors: Record<string, string[]>;
  continuityWarnings: Record<string, string>;
  prevClosingByRowKey: Record<string, number | null>;
  stats: LogsheetGridStats;
}

const DEFAULT_FIXED_FALLBACK_SHIFT: LogsheetShiftCodeOption = {
  id: "fallback-s1",
  code: "S1",
  name: "Shift 1",
  start_time: "08:00",
  end_time: "16:00",
  crosses_midnight: false,
  scheduled_minutes: 480,
  normal_minutes: 480,
  display_order: 1,
};

/**
 * Mirrors SQL `public.logsheet_shift_key(text)` so client code matching (`A` <-> `S1`) stays 100% consistent.
 */
export function normalizeLogsheetShiftKey(code?: string | null): string {
  const stripped = (code ?? "")
    .trim()
    .replace(/^shift\s*/i, "")
    .trim()
    .toUpperCase();
  if (!stripped) return "";
  if (/^[A-D]$/.test(stripped)) {
    return `s${stripped.charCodeAt(0) - "A".charCodeAt(0) + 1}`;
  }
  if (/^[1-4]$/.test(stripped)) {
    return `s${stripped}`;
  }
  return stripped.toLowerCase();
}

export function normalizeHHMM(value?: string | null, fallback = "08:00"): string {
  const trimmed = (value ?? "").trim();
  const match = trimmed.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match) return fallback;
  const hh = parseInt(match[1], 10);
  const mm = parseInt(match[2], 10);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return fallback;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

export function timeStringToMinutes(hhmm: string): number {
  const [h, m] = normalizeHHMM(hhmm, "00:00").split(":").map(Number);
  return h * 60 + m;
}

export function formatMeterDisplay(num: number | null | undefined): string {
  if (num === null || num === undefined || !Number.isFinite(num)) return "";
  const rounded = Math.round(num * 100) / 100;
  return Number.isInteger(rounded) ? `${rounded}` : `${rounded}`;
}

export function enumerateDateRange(startDate: string, endDate: string): string[] {
  const [sy, sm, sd] = startDate.split("-").map(Number);
  const [ey, em, ed] = endDate.split("-").map(Number);
  const cur = new Date(Date.UTC(sy, sm - 1, sd));
  const end = new Date(Date.UTC(ey, em - 1, ed));
  const dates: string[] = [];
  while (cur.getTime() <= end.getTime() && dates.length < 70) {
    dates.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return dates;
}

export function getCalendarMonthRange(
  year: number,
  month1Based: number,
  todayIst?: string
): { startDate: string; endDate: string } {
  const start = new Date(Date.UTC(year, month1Based - 1, 1));
  const end = new Date(Date.UTC(year, month1Based, 0));
  const startDate = start.toISOString().slice(0, 10);
  let endDate = end.toISOString().slice(0, 10);
  if (todayIst && endDate > todayIst) {
    endDate = todayIst >= startDate ? todayIst : startDate;
  }
  return { startDate, endDate };
}

/**
 * Billing cycle date range (`26th of previous month` through `25th of selected month`),
 * matching the standard Reach International paper logsheet cycle.
 */
export function getBillingCycleRange(
  year: number,
  month1Based: number,
  todayIst?: string
): { startDate: string; endDate: string } {
  const prevMonthDate = new Date(Date.UTC(year, month1Based - 2, 26));
  const endMonthDate = new Date(Date.UTC(year, month1Based - 1, 25));
  const startDate = prevMonthDate.toISOString().slice(0, 10);
  let endDate = endMonthDate.toISOString().slice(0, 10);
  if (todayIst && endDate > todayIst) {
    endDate = todayIst >= startDate ? todayIst : startDate;
  }
  return { startDate, endDate };
}

function toCondition(value?: string | null): LogsheetMachineConditionValue {
  if (
    value === "good" ||
    value === "fair" ||
    value === "needs_attention" ||
    value === "breakdown"
  ) {
    return value;
  }
  return "good";
}

function extractSnapshot(row: LogsheetRowSnapshot): LogsheetRowSnapshot {
  return {
    logDate: row.logDate,
    operatorId: row.operatorId,
    shiftCode: row.shiftCode,
    startTime: row.startTime,
    endTime: row.endTime,
    startMeterInput: row.startMeterInput,
    endMeterInput: row.endMeterInput,
    overtimeInput: row.overtimeInput,
    isBreakdown: row.isBreakdown,
    breakdownStartTime: row.breakdownStartTime,
    breakdownEndTime: row.breakdownEndTime,
    breakdownHoursInput: row.breakdownHoursInput,
    machineCondition: row.machineCondition,
    isStandby: row.isStandby,
    standbyReason: row.standbyReason,
    remarks: row.remarks,
  };
}

function assignmentMatchesDate(
  ass: LogsheetAssignmentRecord,
  dateStr: string,
  todayIst: string
): boolean {
  if (ass.valid_from > dateStr) return false;
  if (ass.valid_to && ass.valid_to < dateStr) return false;
  if (dateStr >= todayIst && !ass.is_active) return false;
  return true;
}

function fromExistingLog(
  log: LogsheetExistingLogRecord,
  daySlotIndex: number
): LogsheetDraftRow {
  const startTime = log.is_standby
    ? "00:00"
    : normalizeHHMM(log.start_time, "08:00");
  const endTime = log.is_standby
    ? "00:00"
    : normalizeHHMM(log.end_time, "16:00");
  const snap: LogsheetRowSnapshot = {
    logDate: log.log_date,
    operatorId: log.operator_id,
    shiftCode: log.shift_code ?? null,
    startTime,
    endTime,
    startMeterInput: formatMeterDisplay(log.start_meter),
    endMeterInput: formatMeterDisplay(log.end_meter),
    overtimeInput: String(Math.round((log.overtime_hours ?? 0) * 100) / 100),
    isBreakdown: Boolean(log.is_breakdown),
    breakdownStartTime: log.breakdown_start_time
      ? normalizeHHMM(log.breakdown_start_time, "")
      : "",
    breakdownEndTime: log.breakdown_end_time
      ? normalizeHHMM(log.breakdown_end_time, "")
      : "",
    breakdownHoursInput:
      log.breakdown_hours && log.breakdown_hours > 0
        ? String(Math.round(log.breakdown_hours * 100) / 100)
        : "",
    machineCondition: toCondition(log.machine_condition),
    isStandby: Boolean(log.is_standby),
    standbyReason: log.standby_reason ?? null,
    remarks: log.remarks ?? "",
  };
  return {
    ...snap,
    rowKey: `log:${log.id}`,
    logId: log.id,
    baseKind: log.is_standby ? "standby" : "entered",
    daySlotIndex,
    assignedOperatorName: log.operator_name ?? null,
    assignedOperatorEmployeeId: log.operator_employee_id ?? null,
    originalOperatorName: log.operator_name ?? null,
    originalOperatorEmployeeId: log.operator_employee_id ?? null,
    originalOperatorStatus: log.operator_status ?? null,
    enteredByName: log.entered_by_name ?? null,
    entrySource: log.entry_source ?? null,
    original: extractSnapshot(snap),
  };
}

/**
 * Generates chronological entered + non-entered (`pending` / `unassigned`) rows
 * across every calendar date in `[startDate..endDate]`.
 *
 * Notice: NEVER hides entered, pending, or unassigned rows — all slots stay visible.
 */
export function buildLogsheetDraftRows(
  payload: LogsheetEditorPayload,
  startDate: string,
  endDate: string
): LogsheetDraftRow[] {
  const dates = enumerateDateRange(startDate, endDate);
  const shiftType = payload.client?.shift_type ?? "fixed";
  const shiftCodes: LogsheetShiftCodeOption[] =
    shiftType === "fixed"
      ? payload.shift_codes.length > 0
        ? payload.shift_codes
        : [DEFAULT_FIXED_FALLBACK_SHIFT]
      : [];

  const logsByDate = new Map<string, LogsheetExistingLogRecord[]>();
  for (const log of payload.logs) {
    const list = logsByDate.get(log.log_date) ?? [];
    list.push(log);
    logsByDate.set(log.log_date, list);
  }

  const rows: LogsheetDraftRow[] = [];

  for (const dateStr of dates) {
    const dayLogs = logsByDate.get(dateStr) ?? [];
    const standbyLog = dayLogs.find((l) => l.is_standby);

    if (standbyLog) {
      rows.push(fromExistingLog(standbyLog, 0));
      // Append any remaining non-standby edge logs defensively
      dayLogs
        .filter((l) => l.id !== standbyLog.id)
        .forEach((l, idx) => rows.push(fromExistingLog(l, idx + 1)));
      continue;
    }

    if (shiftType === "fixed") {
      const matchedIds = new Set<string>();
      shiftCodes.forEach((sc, slotIdx) => {
        const scKey = normalizeLogsheetShiftKey(sc.code);
        const existingLog = dayLogs.find(
          (l) =>
            !matchedIds.has(l.id) &&
            normalizeLogsheetShiftKey(l.shift_code) === scKey
        );

        if (existingLog) {
          matchedIds.add(existingLog.id);
          rows.push(fromExistingLog(existingLog, slotIdx));
          return;
        }

        // Missing log for this fixed shift slot -> look up assignment on dateStr
        const matchedAss = payload.assignments
          .filter(
            (ass) =>
              assignmentMatchesDate(ass, dateStr, payload.today_ist) &&
              normalizeLogsheetShiftKey(ass.shift_code) === scKey
          )
          .slice(-1)[0];

        const startTime = normalizeHHMM(
          matchedAss?.shift_start_time ?? sc.start_time,
          "08:00"
        );
        const endTime = normalizeHHMM(
          matchedAss?.shift_end_time ?? sc.end_time,
          "16:00"
        );

        const snap: LogsheetRowSnapshot = {
          logDate: dateStr,
          operatorId: matchedAss?.operator_id ?? null,
          shiftCode: sc.code,
          startTime,
          endTime,
          startMeterInput: "",
          endMeterInput: "",
          overtimeInput: "0",
          isBreakdown: false,
          breakdownStartTime: "",
          breakdownEndTime: "",
          breakdownHoursInput: "",
          machineCondition: "good",
          isStandby: false,
          standbyReason: null,
          remarks: "",
        };

        rows.push({
          ...snap,
          rowKey: `slot:${dateStr}:${sc.code}`,
          logId: null,
          baseKind: matchedAss ? "pending" : "unassigned",
          daySlotIndex: slotIdx,
          assignedOperatorName: matchedAss?.operator_name ?? null,
          assignedOperatorEmployeeId:
            matchedAss?.operator_employee_id ?? null,
          originalOperatorName: null,
          originalOperatorEmployeeId: null,
          originalOperatorStatus: matchedAss?.operator_status ?? null,
          enteredByName: null,
          entrySource: null,
          original: extractSnapshot(snap),
        });
      });

      // Include any unexpected fixed-day logs whose shift_code didn't match active shiftCodes
      let extraIdx = shiftCodes.length;
      for (const l of dayLogs) {
        if (!matchedIds.has(l.id)) {
          rows.push(fromExistingLog(l, extraIdx++));
        }
      }
    } else {
      // Variable shift client
      if (dayLogs.length > 0) {
        dayLogs.forEach((l, idx) => rows.push(fromExistingLog(l, idx)));
      } else {
        const dayAss = payload.assignments.filter((ass) =>
          assignmentMatchesDate(ass, dateStr, payload.today_ist)
        );
        if (dayAss.length > 0) {
          dayAss.forEach((ass, idx) => {
            const snap: LogsheetRowSnapshot = {
              logDate: dateStr,
              operatorId: ass.operator_id,
              shiftCode: null,
              startTime: normalizeHHMM(ass.shift_start_time, "09:00"),
              endTime: normalizeHHMM(ass.shift_end_time, "17:00"),
              startMeterInput: "",
              endMeterInput: "",
              overtimeInput: "0",
              isBreakdown: false,
              breakdownStartTime: "",
              breakdownEndTime: "",
              breakdownHoursInput: "",
              machineCondition: "good",
              isStandby: false,
              standbyReason: null,
              remarks: "",
            };
            rows.push({
              ...snap,
              rowKey: `slot:${dateStr}:var:${idx}`,
              logId: null,
              baseKind: "pending",
              daySlotIndex: idx,
              assignedOperatorName: ass.operator_name,
              assignedOperatorEmployeeId: ass.operator_employee_id,
              originalOperatorName: null,
              originalOperatorEmployeeId: null,
              originalOperatorStatus: ass.operator_status,
              enteredByName: null,
              entrySource: null,
              original: extractSnapshot(snap),
            });
          });
        } else {
          const snap: LogsheetRowSnapshot = {
            logDate: dateStr,
            operatorId: null,
            shiftCode: null,
            startTime: "09:00",
            endTime: "17:00",
            startMeterInput: "",
            endMeterInput: "",
            overtimeInput: "0",
            isBreakdown: false,
            breakdownStartTime: "",
            breakdownEndTime: "",
            breakdownHoursInput: "",
            machineCondition: "good",
            isStandby: false,
            standbyReason: null,
            remarks: "",
          };
          rows.push({
            ...snap,
            rowKey: `slot:${dateStr}:var:0`,
            logId: null,
            baseKind: "unassigned",
            daySlotIndex: 0,
            assignedOperatorName: null,
            assignedOperatorEmployeeId: null,
            originalOperatorName: null,
            originalOperatorEmployeeId: null,
            originalOperatorStatus: null,
            enteredByName: null,
            entrySource: null,
            original: extractSnapshot(snap),
          });
        }
      }
    }
  }

  return rows;
}

export function isLogsheetRowDirty(row: LogsheetDraftRow): boolean {
  if (!row.original) {
    // Newly manually added extra row: dirty only once it has any meter or operator input beyond creation
    return (
      row.operatorId !== null ||
      row.startMeterInput.trim() !== "" ||
      row.endMeterInput.trim() !== "" ||
      row.remarks.trim() !== ""
    );
  }
  const orig = row.original;
  return (
    row.logDate !== orig.logDate ||
    row.operatorId !== orig.operatorId ||
    (row.shiftCode ?? "") !== (orig.shiftCode ?? "") ||
    row.startTime !== orig.startTime ||
    row.endTime !== orig.endTime ||
    row.startMeterInput.trim() !== orig.startMeterInput.trim() ||
    row.endMeterInput.trim() !== orig.endMeterInput.trim() ||
    (row.overtimeInput.trim() || "0") !== (orig.overtimeInput.trim() || "0") ||
    row.isBreakdown !== orig.isBreakdown ||
    row.breakdownStartTime !== orig.breakdownStartTime ||
    row.breakdownEndTime !== orig.breakdownEndTime ||
    row.breakdownHoursInput.trim() !== orig.breakdownHoursInput.trim() ||
    row.machineCondition !== orig.machineCondition ||
    row.isStandby !== orig.isStandby ||
    (row.standbyReason ?? null) !== (orig.standbyReason ?? null) ||
    row.remarks.trim() !== orig.remarks.trim()
  );
}

/**
 * Computes IST timeline `[startMs, endMs]` for interval overlap checks inside the browser
 * before hitting the database batch save.
 */
function toIstRangeMinutes(
  logDate: string,
  startHHMM: string,
  endHHMM: string
): [number, number] | null {
  const [y, m, d] = logDate.split("-").map(Number);
  if (!y || !m || !d) return null;
  const dayEpochMin = Math.floor(Date.UTC(y, m - 1, d) / 60_000) - 330; // Asia/Kolkata +05:30 offset
  const sMin = timeStringToMinutes(startHHMM);
  let eMin = timeStringToMinutes(endHHMM);
  if (eMin <= sMin) eMin += 1440;
  return [dayEpochMin + sMin, dayEpochMin + eMin];
}

function getNowIstTimestampMs(nowMs = Date.now()): number {
  return nowMs;
}

function toIstTimestampMs(logDate: string, hhmm: string): number {
  const [y, m, d] = logDate.split("-").map(Number);
  const [hh, mm] = normalizeHHMM(hhmm, "00:00").split(":").map(Number);
  // 00:00 IST == UTC - 05:30
  return Date.UTC(y, m - 1, d, hh, mm, 0, 0) - 330 * 60_000;
}

export function validateLogsheetDraftRows(
  rows: LogsheetDraftRow[],
  options: {
    shiftType: "fixed" | "variable";
    previousClosingMeter: number | null;
    nowMs?: number;
  }
): LogsheetGridValidation {
  const dirtyKeys = new Set<string>();
  const rowErrors: Record<string, string[]> = {};
  const continuityWarnings: Record<string, string> = {};
  const prevClosingByRowKey: Record<string, number | null> = {};

  let enteredCount = 0;
  let pendingCount = 0;
  let unassignedCount = 0;
  let standbyCount = 0;
  let totalRunningHours = 0;
  let totalOvertimeHours = 0;
  const daySet = new Set<string>();

  let lastMeterChain = options.previousClosingMeter;
  let prevActiveRow: {
    row: LogsheetDraftRow;
    dirty: boolean;
    endNum: number;
    origEndNum: number | null;
  } | null = null;

  const activeRowsForOverlap: Array<{
    rowKey: string;
    logDate: string;
    shiftCode: string | null;
    operatorId: string | null;
    range: [number, number];
    isDirty: boolean;
  }> = [];

  for (const row of rows) {
    daySet.add(row.logDate);
    prevClosingByRowKey[row.rowKey] = lastMeterChain;

    const dirty = isLogsheetRowDirty(row);
    if (dirty) dirtyKeys.add(row.rowKey);

    if (row.logId !== null) {
      if (row.isStandby) standbyCount++;
      else enteredCount++;
    } else if (row.baseKind === "pending") {
      pendingCount++;
    } else {
      unassignedCount++;
    }

    const startNum =
      row.startMeterInput.trim() === "" ? null : Number(row.startMeterInput);
    const endNum =
      row.endMeterInput.trim() === "" ? null : Number(row.endMeterInput);
    const otNum =
      row.overtimeInput.trim() === "" ? 0 : Number(row.overtimeInput);

    let gapBlockedMessage: string | null = null;
    let regressionMessage: string | null = null;

    if (
      startNum !== null &&
      endNum !== null &&
      Number.isFinite(startNum) &&
      Number.isFinite(endNum) &&
      endNum >= startNum
    ) {
      totalRunningHours += endNum - startNum;
      if (!row.isStandby && lastMeterChain !== null) {
        const diff = Math.round((startNum - lastMeterChain) * 100) / 100;
        if (Math.abs(diff) > HMR_CONTINUITY_TOLERANCE_HOURS) {
          continuityWarnings[row.rowKey] =
            diff > 0
              ? `Start HMR is +${diff.toFixed(2)}h above prior Closed HMR (${lastMeterChain})`
              : `Start HMR is ${diff.toFixed(2)}h below prior Closed HMR (${lastMeterChain})`;

      if (
        diff > HMR_CONTINUITY_TOLERANCE_HOURS &&
        stripBreakdownPrefixForRemarks(row.remarks).length < ZERO_HMR_MIN_REMARKS_LENGTH
      ) {
        gapBlockedMessage = `+${diff.toFixed(2)}h gap from ${lastMeterChain} needs 5+ char remark`;
      }
      if (diff < -HMR_CONTINUITY_TOLERANCE_HOURS) {
        regressionMessage = `Start (${startNum}) below prior Close (${lastMeterChain})`;
      }
        }
      }

      if (
        !dirty &&
        !row.isStandby &&
        prevActiveRow?.dirty &&
        startNum < prevActiveRow.endNum - HMR_CONTINUITY_TOLERANCE_HOURS
      ) {
        const wasAlreadyInverted =
          prevActiveRow.origEndNum !== null &&
          prevActiveRow.origEndNum > startNum + HMR_CONTINUITY_TOLERANCE_HOURS;
        if (!wasAlreadyInverted) {
          rowErrors[prevActiveRow.row.rowKey] = [
            ...(rowErrors[prevActiveRow.row.rowKey] ?? []),
            `Close (${prevActiveRow.endNum}) > next Start (${startNum})`,
          ];
        }
      }

      const rawOrigEnd = row.original?.endMeterInput?.trim();
      const parsedOrigEnd =
        rawOrigEnd && rawOrigEnd !== "" ? Number(rawOrigEnd) : null;
      lastMeterChain = endNum;
      prevActiveRow = {
        row,
        dirty,
        endNum,
        origEndNum:
          parsedOrigEnd !== null && Number.isFinite(parsedOrigEnd)
            ? parsedOrigEnd
            : null,
      };
    }

    if (Number.isFinite(otNum) && otNum > 0) {
      totalOvertimeHours += otNum;
    }

    if (!row.isStandby && (row.logId !== null || dirty)) {
      const range = toIstRangeMinutes(row.logDate, row.startTime, row.endTime);
      if (range) {
        activeRowsForOverlap.push({
          rowKey: row.rowKey,
          logDate: row.logDate,
          shiftCode: row.shiftCode,
          operatorId: row.operatorId,
          range,
          isDirty: dirty,
        });
      }
    }

    if (!dirty) continue;

    const errs: string[] = [];
    if (regressionMessage) errs.push(regressionMessage);
    if (gapBlockedMessage) errs.push(gapBlockedMessage);
    if (
      startNum !== null &&
      endNum !== null &&
      isZeroRunningHoursEntry({
        startMeter: startNum,
        endMeter: endNum,
        isStandby: row.isStandby,
        isBreakdown: row.isBreakdown,
      }) &&
      stripBreakdownPrefixForRemarks(row.remarks).length <
        ZERO_HMR_MIN_REMARKS_LENGTH
    ) {
      errs.push(
        `0.0h run needs ${ZERO_HMR_MIN_REMARKS_LENGTH}+ char remark or Standby/Breakdown`
      );
    }
    if (!row.operatorId) {
      errs.push("Select an operator");
    }

    if (startNum === null || !Number.isFinite(startNum) || startNum < 0) {
      errs.push("Valid Start HMR required");
    } else if (startNum > HMR_MAX_READING) {
      errs.push("Start HMR exceeds 1,000,000");
    }
    if (endNum === null || !Number.isFinite(endNum) || endNum < 0) {
      errs.push("Valid Closed HMR required");
    } else if (endNum > HMR_MAX_READING) {
      errs.push("Closed HMR exceeds 1,000,000");
    }
    if (
      startNum !== null &&
      endNum !== null &&
      Number.isFinite(startNum) &&
      Number.isFinite(endNum)
    ) {
      if (endNum < startNum) {
        errs.push("Closed HMR < Start HMR");
      } else if (endNum - startNum > 24) {
        errs.push("Run hours exceed 24h limit");
      }
      if (row.isStandby && endNum !== startNum) {
        errs.push("Standby requires Closed = Start HMR");
      }
    }

    if (!Number.isFinite(otNum) || otNum < 0 || otNum > 24) {
      errs.push("OT must be 0–24 hrs");
    }

    if (!row.isStandby) {
      if (row.startTime === row.endTime) {
        errs.push("Out Time must differ from In Time");
      } else {
        const sMs = toIstTimestampMs(row.logDate, row.startTime);
        let eMs = toIstTimestampMs(row.logDate, row.endTime);
        if (eMs <= sMs) eMs += 86_400_000;
        const nowMs = getNowIstTimestampMs(options.nowMs);
        if (eMs > nowMs + 60_000) {
          errs.push("Wait until Out Time passes");
        }
      }

      if (row.isBreakdown) {
        const bStart = row.breakdownStartTime.trim();
        const bEnd = row.breakdownEndTime.trim();
        const legacyHours = Number(row.breakdownHoursInput || 0);
        const isLegacyUntouchedBreakdown =
          Boolean(row.original?.isBreakdown) &&
          !row.original?.breakdownStartTime &&
          !row.original?.breakdownEndTime &&
          !bStart &&
          !bEnd &&
          legacyHours > 0;

        if (!isLegacyUntouchedBreakdown) {
          if (!bStart || !bEnd) {
            errs.push("Enter breakdown times");
          } else if (bStart === bEnd) {
            errs.push("Breakdown start & end must differ");
          } else {
            const bStartMin = timeStringToMinutes(bStart);
            let bEndMin = timeStringToMinutes(bEnd);
            if (bEndMin <= bStartMin) bEndMin += 1440;
            const bDurMin = bEndMin - bStartMin;

            const sMin = timeStringToMinutes(row.startTime);
            let eMin = timeStringToMinutes(row.endTime);
            if (eMin <= sMin) eMin += 1440;
            const shiftDurMin =
              (row.startTime !== row.endTime ? eMin - sMin : 0) +
              (options.shiftType === "fixed" && Number.isFinite(otNum) && otNum > 0
                ? Math.round(otNum * 60)
                : 0);

            if (shiftDurMin > 0 && bDurMin > shiftDurMin) {
              errs.push("Breakdown exceeds shift duration");
            }
          }
        }
      }
    }

    if (errs.length > 0) {
      rowErrors[row.rowKey] = errs;
    }
  }

  // Pairwise overlap & duplicate fixed-shift slot detection among active/dirty rows
  for (let i = 0; i < activeRowsForOverlap.length; i++) {
    const a = activeRowsForOverlap[i];
    for (let j = i + 1; j < activeRowsForOverlap.length; j++) {
      const b = activeRowsForOverlap[j];
      if (!a.isDirty && !b.isDirty) continue;

      if (
        options.shiftType === "fixed" &&
        a.logDate === b.logDate &&
        a.shiftCode &&
        b.shiftCode &&
        normalizeLogsheetShiftKey(a.shiftCode) ===
          normalizeLogsheetShiftKey(b.shiftCode)
      ) {
        const msg = `Duplicate Shift ${a.shiftCode} on ${a.logDate}`;
        if (a.isDirty) {
          rowErrors[a.rowKey] = [...(rowErrors[a.rowKey] ?? []), msg];
        }
        if (b.isDirty) {
          rowErrors[b.rowKey] = [...(rowErrors[b.rowKey] ?? []), msg];
        }
      }

      if (Math.max(a.range[0], b.range[0]) < Math.min(a.range[1], b.range[1])) {
        const msg = `Shift timing overlaps another entry on ${a.logDate}`;
        if (a.isDirty) {
          rowErrors[a.rowKey] = [...(rowErrors[a.rowKey] ?? []), msg];
        }
        if (b.isDirty) {
          rowErrors[b.rowKey] = [...(rowErrors[b.rowKey] ?? []), msg];
        }
      }
    }
  }

  // Deduplicate error strings per row
  for (const key of Object.keys(rowErrors)) {
    rowErrors[key] = Array.from(new Set(rowErrors[key]));
  }

  return {
    dirtyKeys,
    rowErrors,
    continuityWarnings,
    prevClosingByRowKey,
    stats: {
      totalDays: daySet.size,
      totalRows: rows.length,
      enteredCount,
      pendingCount,
      unassignedCount,
      standbyCount,
      dirtyCount: dirtyKeys.size,
      errorCount: Object.keys(rowErrors).length,
      totalRunningHours: Math.round(totalRunningHours * 100) / 100,
      totalOvertimeHours: Math.round(totalOvertimeHours * 100) / 100,
    },
  };
}

/**
 * Calculates variable-shift overtime hours from manual Start Time and End Time
 * using the standard 8h (480 min) daily threshold and same-operator prior shifts
 * on the same calendar date.
 */
export function calculateLogsheetVariableOvertime(
  rows: LogsheetDraftRow[],
  targetRowKey: string,
  nextStartTime: string,
  nextEndTime: string,
  nextOperatorId?: string | null
): string {
  const target = rows.find((r) => r.rowKey === targetRowKey);
  if (!target || target.isStandby) return "0";
  const normStart = normalizeHHMM(nextStartTime, "");
  const normEnd = normalizeHHMM(nextEndTime, "");
  if (!normStart || !normEnd || normStart === normEnd) return "0";

  const operatorId = nextOperatorId !== undefined ? nextOperatorId : target.operatorId;
  const targetStartMins = timeStringToMinutes(normStart);

  let priorMinutes = 0;
  if (operatorId) {
    for (const r of rows) {
      if (r.rowKey === targetRowKey) continue;
      if (r.logDate !== target.logDate || r.isStandby) continue;
      if (r.operatorId !== operatorId) continue;
      if (r.logId === null && !isLogsheetRowDirty(r)) continue;
      const rStart = normalizeHHMM(r.startTime, "");
      const rEnd = normalizeHHMM(r.endTime, "");
      if (!rStart || !rEnd || rStart === rEnd) continue;
      const rStartMins = timeStringToMinutes(rStart);
      if (rStartMins > targetStartMins) continue;
      let rEndMins = timeStringToMinutes(rEnd);
      if (rEndMins <= rStartMins) rEndMins += 1440;
      priorMinutes += rEndMins - rStartMins;
    }
  }

  const estimate = estimateShiftHoursAndOvertime({
    startTime: normStart,
    endTime: normEnd,
    existingShiftsTodayMinutes: priorMinutes,
    standardDailyMinutes: 480,
  });
  return String(Math.round(estimate.overtimeHours * 100) / 100);
}
