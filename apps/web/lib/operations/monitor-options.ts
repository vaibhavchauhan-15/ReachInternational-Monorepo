import type { FilterDropdownOption } from "@/components/ui";
import type {
  TodayShiftMonitorRow,
  TodayShiftMonitorSummary,
} from "@/lib/data/operations/today-shift-monitor";
import type { Machine } from "@/lib/types/database";

export interface MonitorClientOptionSource {
  id: string;
  company_name: string;
  code?: string | null;
  status?: string | null;
}

/**
 * Client filter options backed by all active database clients and merged with
 * any additional clients present in the loaded roster rows so clients without
 * today's active assignments (or on other pages) are never omitted.
 */
export function buildMonitorClientOptions(
  rows: TodayShiftMonitorRow[],
  dbClients: MonitorClientOptionSource[] = []
): FilterDropdownOption[] {
  const names = new Map<string, string>();
  dbClients.forEach((client) => {
    const id = client.id?.trim();
    const name = client.company_name?.trim();
    if (!id || !name || client.status === "inactive") return;
    names.set(id, name);
  });
  rows.forEach((row) => {
    const key = row.client_id || (row.client_name ? `name:${row.client_name}` : "");
    const cleanName = row.client_name?.trim();
    if (key && cleanName && !names.has(key)) {
      names.set(key, cleanName);
    }
  });
  const list: FilterDropdownOption[] = [{ value: "all", label: "All Clients", count: names.size }];
  Array.from(names.entries())
    .sort((a, b) => a[1].localeCompare(b[1]))
    .forEach(([id, name]) => list.push({ value: id, label: name }));
  return list;
}

export function buildMonitorShiftOptions(rows: TodayShiftMonitorRow[]): FilterDropdownOption[] {
  const counts = new Map<string, number>();
  rows.forEach((row) => {
    const isVariable = row.client_shift_type === "variable" || !row.shift_code;
    const code = isVariable
      ? "VARIABLE"
      : (row.shift_code || "").trim().toUpperCase().replace(/^SHIFT\s*/i, "");
    if (code) counts.set(code, (counts.get(code) || 0) + 1);
  });
  const list: FilterDropdownOption[] = [{ value: "all", label: "All Shifts", count: rows.length }];
  Array.from(counts.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .forEach(([code, count]) =>
      list.push({
        value: code,
        label: code === "VARIABLE" ? "Variable Shift" : `Shift ${code}`,
        count,
      })
    );
  return list;
}

import { TODAY_SHIFT_KPI_LABELS } from "@reachinternational/utils";

/** Counts come from the day-wide RPC summary, never from the visible rows. */
export function buildMonitorStatusOptions(summary: TodayShiftMonitorSummary): FilterDropdownOption[] {
  return [
    { value: "all", label: "All", count: summary.total },
    { value: "pending", label: TODAY_SHIFT_KPI_LABELS.pending, dotColor: "bg-[#f5a623]", count: summary.pending },
    { value: "entered", label: TODAY_SHIFT_KPI_LABELS.entered, dotColor: "bg-[#10b981]", count: summary.entered },
    { value: "flagged", label: "Flagged for Review", dotColor: "bg-amber-500", count: summary.flagged ?? 0 },
    { value: "unassigned", label: TODAY_SHIFT_KPI_LABELS.unassigned, dotColor: "bg-[#ee0000]", count: summary.unassigned },
    { value: "breakdown", label: TODAY_SHIFT_KPI_LABELS.breakdown, dotColor: "bg-[#ee0000]", count: summary.breakdown },
    { value: "maintenance", label: TODAY_SHIFT_KPI_LABELS.maintenance, dotColor: "bg-[#3b82f6]", count: summary.maintenance },
  ];
}

/** Merge prop machines with machines present in the current window for full modal coverage. */
export function mergeMonitorMachines(
  machines: Machine[],
  rows: TodayShiftMonitorRow[]
): Machine[] {
  const map = new Map<string, Machine>();
  machines.forEach((machine) => {
    if (machine.id) map.set(machine.id, machine);
  });
  rows.forEach((row) => {
    if (!row.machine_id || map.has(row.machine_id)) return;
    const shiftType =
      row.client_shift_type === "variable" || !row.shift_code ? "variable" : "fixed";
    map.set(row.machine_id, {
      id: row.machine_id,
      machine_id: row.machine_code,
      serial_number: row.machine_serial_number,
      model: row.machine_model,
      client_id: row.client_id,
      client_shift_type: shiftType,
      client: row.client_name
        ? {
            id: row.client_id,
            company_name: row.client_name,
            code: row.client_code,
            shift_type: shiftType,
          }
        : undefined,
      status: row.machine_status || "active",
      health_status: row.machine_health_status || "active",
    } as unknown as Machine);
  });
  return Array.from(map.values());
}
