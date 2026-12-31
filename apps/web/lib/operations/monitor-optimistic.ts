/**
 * Pure optimistic-patch builders for the shift monitor. Kept outside React so the
 * rollback/merge rules stay identical between the table, the mobile cards and any
 * future surface, and so they can be unit tested without a renderer.
 */

import type { TodayShiftMonitorRow } from "@/lib/data/operations/today-shift-monitor";
import { dedupeShiftMonitorRows } from "@/lib/utils/shift-monitor";

export interface MonitorEntryPatch {
  machineId: string;
  operatorId?: string;
  startMeter: number;
  endMeter: number;
  runningHours: number;
  shiftCode?: string | null;
  logDate: string;
}

export interface MonitorAssignedOperator {
  id: string;
  full_name: string;
  employee_id?: string | null;
  phone?: string | null;
}

function normalizeShiftCode(value?: string | null): string {
  return (value || "").replace(/^shift\s*/i, "").trim().toUpperCase();
}

/** Switch the row that the entry modal just saved to `entered` with its new meters. */
export function applyMonitorEntryPatch(
  rows: TodayShiftMonitorRow[],
  entry: MonitorEntryPatch,
  actor?: { full_name?: string | null; role?: string | null } | null
): TodayShiftMonitorRow[] {
  return dedupeShiftMonitorRows(
    rows.map((row) => {
      const isVariable = row.client_shift_type === "variable";
      const matches =
        row.machine_id === entry.machineId &&
        (!row.log_date || !entry.logDate || row.log_date === entry.logDate) &&
        (isVariable
          ? row.status !== "entered" &&
            (!entry.operatorId ||
              row.operator_id === entry.operatorId ||
              !row.operator_id)
          : (Boolean(entry.shiftCode) &&
              normalizeShiftCode(row.shift_code) === normalizeShiftCode(entry.shiftCode)) ||
            (!row.operator_id && row.status === "unassigned"));
      if (!matches) return row;
      return {
        ...row,
        operator_id: row.operator_id || entry.operatorId || null,
        status: "entered",
        start_meter: entry.startMeter,
        end_meter: entry.endMeter,
        running_hours: entry.runningHours,
        shift_code: isVariable ? null : entry.shiftCode || row.shift_code,
        entered_by_name: actor?.full_name || "Supervisor",
        entry_source: actor?.role === "operator" ? "operator" : actor?.role || "supervisor",
      };
    })
  );
}

/** Reflect a saved assignment on every row of the machine; empty operators = unassigned. */
export function applyMonitorAssignPatch(
  rows: TodayShiftMonitorRow[],
  machineId: string,
  operators: MonitorAssignedOperator[]
): TodayShiftMonitorRow[] {
  const operator = operators[0];
  return dedupeShiftMonitorRows(
    rows.map((row) => {
      if (row.machine_id !== machineId) return row;
      if (!operator) return { ...row, operator_id: null, status: "unassigned" };
      return {
        ...row,
        operator_id: operator.id,
        operator_name: operator.full_name,
        operator_employee_id: operator.employee_id || row.operator_employee_id,
        operator_phone: operator.phone || row.operator_phone,
        status: "pending",
      };
    })
  );
}

/** Reactivating a machine clears the breakdown/maintenance banner on its rows. */
export function applyMonitorActivationPatch(
  rows: TodayShiftMonitorRow[],
  machineId: string
): TodayShiftMonitorRow[] {
  return rows.map((row) =>
    row.machine_id === machineId
      ? {
          ...row,
          machine_health_status: "active",
          machine_status: row.client_id ? "rented" : "active",
        }
      : row
  );
}
