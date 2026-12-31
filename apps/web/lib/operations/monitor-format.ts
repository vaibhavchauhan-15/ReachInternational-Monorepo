/**
 * Pure, presentation-only helpers for the operations shift monitor.
 *
 * No React and no data access: shared by the desktop table, the mobile cards,
 * the KPI strip and the export modal so formatting can never drift per platform.
 */

import {
  buildCallUrl,
  buildWhatsAppUrl,
  getEffectiveOperationsStatus,
  getMonitorRangeRowIdentityKey,
  isRosterRowBreakdown,
  isRosterRowMaintenance,
  type OperationsRosterRow,
  type OperationsStatus,
  type ShiftReminderContext,
} from "@reachinternational/utils";
import type { TodayShiftMonitorRow } from "@reachinternational/types";
import type { User } from "@/lib/types/database";

/** Normalize any stored shift code to its display key (`S1`, `VARIABLE`, ...). */
export function normalizeShiftCode(value?: string | null): string {
  const raw = (value ?? "").trim();
  if (!raw) return "VARIABLE";
  const normalized = raw.toUpperCase().replace(/^SHIFT\s*/i, "").trim();
  return normalized || "VARIABLE";
}

/** Human label for a shift code: `SHIFT S1` -> `Shift S1`, variable -> `Variable Shift`. */
export function formatShiftLabel(value?: string | null): string {
  const code = normalizeShiftCode(value);
  if (code === "VARIABLE") return "Variable Shift";
  return /^SHIFT\b/i.test((value ?? "").trim()) ? value!.trim() : `Shift ${code}`;
}

/** Convert `14:30:00` or `2:30 PM` to `2:30 PM`; never produces `NaN`. */
export function formatTime(value: string | null | undefined): string {
  if (!value) return "—";
  const str = value.trim();
  if (str === "—" || str === "-" || str === "") return "—";
  if (str.includes("AM") || str.includes("PM")) return str;
  const [hourText, minuteText] = str.split(":");
  const hour = Number.parseInt(hourText, 10);
  const minute = Number.parseInt(minuteText ?? "0", 10) || 0;
  if (Number.isNaN(hour)) return str;
  const period = hour >= 12 ? "PM" : "AM";
  const hour12 = hour % 12 || 12;
  return `${hour12}:${String(minute).padStart(2, "0")} ${period}`;
}

/** Minutes since midnight, or null for flexible / invalid values. */
export function parseTimeToMinutesSafe(value?: string | null): number | null {
  if (!value) return null;
  const str = value.trim();
  if (!str || str === "—" || str === "-") return null;
  if (str.includes("AM") || str.includes("PM")) {
    const match = str.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
    if (!match) return null;
    let hour = Number.parseInt(match[1], 10);
    const minute = Number.parseInt(match[2], 10);
    if (match[3].toUpperCase() === "PM" && hour < 12) hour += 12;
    if (match[3].toUpperCase() === "AM" && hour === 12) hour = 0;
    return hour * 60 + minute;
  }
  const [hourText, minuteText] = str.split(":");
  const hour = Number.parseInt(hourText, 10);
  const minute = Number.parseInt(minuteText ?? "0", 10) || 0;
  if (Number.isNaN(hour)) return null;
  return hour * 60 + minute;
}

export interface MonitorRowFlags {
  isUnassigned: boolean;
  isEntered: boolean;
  isBreakdown: boolean;
  isMaintenance: boolean;
  effectiveStatus: OperationsStatus;
}

/** Structural subset accepted by the badge helpers (table rows and card rows alike). */
export interface MonitorRowStatusInput {
  machine_id?: string | null;
  log_id?: string | null;
  status?: string | null;
  operator_id?: string | null;
  machine_health_status?: string | null;
  machine_status?: string | null;
}

export function getMonitorRowFlags(row: MonitorRowStatusInput): MonitorRowFlags {
  const rosterRow: OperationsRosterRow = {
    ...row,
    machine_id: row.machine_id ?? "",
    status: (row.status ?? null) as OperationsRosterRow["status"],
  };
  return {
    isUnassigned: row.status === "unassigned" || !row.operator_id,
    isEntered: row.status === "entered",
    isBreakdown: isRosterRowBreakdown(rosterRow),
    isMaintenance: isRosterRowMaintenance(rosterRow),
    effectiveStatus: getEffectiveOperationsStatus(rosterRow),
  };
}

export function getOperatorPhone(
  row: TodayShiftMonitorRow,
  operators: User[] = []
): string | null {
  return (
    row.operator_phone ||
    operators.find((operator) => operator.id === row.operator_id)?.phone ||
    null
  );
}

export function getRowKey(row: TodayShiftMonitorRow, _idx?: number): string {
  return getMonitorRangeRowIdentityKey(row);
}

/** Shared reminder context so call / WhatsApp links stay byte-identical everywhere. */
export function buildMonitorReminderContext(
  row: TodayShiftMonitorRow,
  selectedDate?: string,
  operators: User[] = []
): ShiftReminderContext {
  return {
    operatorName: row.operator_name,
    operatorPhone: getOperatorPhone(row, operators),
    machineCode: row.machine_code,
    machineModel: row.machine_model,
    machineSerialNumber: row.machine_serial_number,
    clientName: row.client_name,
    siteName: row.client_city || row.site_name,
    shiftCode: row.shift_code,
    shiftName: row.shift_name,
    shiftStart: row.shift_start,
    shiftEnd: row.shift_end,
    logDate: row.log_date || selectedDate,
    currentMeter: row.current_meter,
    startMeter: row.start_meter,
    endMeter: row.end_meter,
    runningHours: row.running_hours,
    status: row.status,
  };
}

export function callUrlFor(row: TodayShiftMonitorRow, operators: User[] = []): string | null {
  const phone = getOperatorPhone(row, operators);
  return phone ? buildCallUrl(phone) : null;
}

export function whatsAppUrlFor(
  row: TodayShiftMonitorRow,
  selectedDate?: string,
  operators: User[] = []
): string | null {
  return buildWhatsAppUrl(buildMonitorReminderContext(row, selectedDate, operators));
}

/**
 * Cheap identity check for two roster payloads. Replacing `rows` with an equal-but-new
 * array re-renders every row for no visible change, so equal payloads keep the old identity.
 */
export function isSameMonitorRoster(
  a: TodayShiftMonitorRow[],
  b: TodayShiftMonitorRow[]
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i];
    const y = b[i];
    if (
      x.machine_id !== y.machine_id ||
      x.log_date !== y.log_date ||
      x.shift_code !== y.shift_code ||
      x.operator_id !== y.operator_id ||
      x.status !== y.status ||
      x.log_id !== y.log_id ||
      x.start_meter !== y.start_meter ||
      x.end_meter !== y.end_meter ||
      x.running_hours !== y.running_hours ||
      x.remarks !== y.remarks ||
      x.entered_by !== y.entered_by ||
      x.machine_status !== y.machine_status ||
      x.machine_health_status !== y.machine_health_status
    ) {
      return false;
    }
  }
  return true;
}
