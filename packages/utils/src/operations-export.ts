/**
 * Shared operations export contract, UI copy helpers, and RFC 4180 CSV serializer.
 *
 * Pure and platform-independent so the web streaming route, web preview/print UI,
 * and native mobile exporter emit byte-identical output and identical UX states
 * for the same filter selection.
 *
 * Security: every cell is escaped for CSV injection (OWASP "CSV Injection") before
 * quoting, so values beginning with =, +, -, @, TAB, or CR can never execute in a
 * spreadsheet. Quoting follows RFC 4180 (double quotes and line breaks).
 */

import { formatDate } from "./date.ts";
import { formatOperationsMonthLabel } from "./operations-dates.ts";

// ─── Authoritative Export Constants ──────────────────────────────────────────

export const OPERATIONS_EXPORT_MAX_ROWS = 50_000;
export const OPERATIONS_EXPORT_BATCH_SIZE = 1_000;
export const OPERATIONS_EXPORT_PREVIEW_ROWS = 5_000;

export const OPERATIONS_EXPORT_ROW_COUNT_HEADER = "X-Export-Row-Count";
export const OPERATIONS_EXPORT_MAX_ROWS_HEADER = "X-Export-Max-Rows";
export const OPERATIONS_EXPORT_GENERATED_AT_HEADER = "X-Export-Generated-At";

export const OPERATIONS_EXPORT_VIEW_MODES = [
  "all",
  "machine",
  "client",
  "operator",
] as const;

export const OPERATIONS_EXPORT_SORTS = ["date-asc", "date-desc"] as const;

export const OPERATIONS_EXPORT_CONDITIONS = [
  "all",
  "normal",
  "breakdown",
] as const;

export const OPERATIONS_EXPORT_MONTH_VALUES = [
  "all",
  "current",
  "today",
  "yesterday",
  "week",
  "month",
  "01",
  "02",
  "03",
  "04",
  "05",
  "06",
  "07",
  "08",
  "09",
  "10",
  "11",
  "12",
  "custom",
] as const;

export type OperationsExportViewMode = (typeof OPERATIONS_EXPORT_VIEW_MODES)[number];
export type OperationsExportSort = (typeof OPERATIONS_EXPORT_SORTS)[number];
export type OperationsExportCondition = (typeof OPERATIONS_EXPORT_CONDITIONS)[number];
export type OperationsExportMonthValue = (typeof OPERATIONS_EXPORT_MONTH_VALUES)[number];

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidExportUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_REGEX.test(value.trim());
}

/**
 * Strips empty strings and sentinel strings like "all", "null", "undefined"
 * so UI state never leaks invalid IDs to Postgres UUID columns or URL params.
 */
export function normalizeOptionalExportId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const lower = trimmed.toLowerCase();
  if (lower === "all" || lower === "null" || lower === "undefined") {
    return undefined;
  }
  return isValidExportUuid(trimmed) ? trimmed : undefined;
}

export function normalizeOptionalExportText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const lower = trimmed.toLowerCase();
  if (lower === "all" || lower === "null" || lower === "undefined") {
    return undefined;
  }
  return trimmed;
}

// ─── Shared UI Copy & Labels (Web & Native 100% Parity) ──────────────────────

export const OPERATIONS_EXPORT_COPY = {
  modalTitle: "Logbook Print & Export",
  activeFiltersTitle: "Active Filters",
  exportCsvLabel: "Export CSV",
  exportingCsvLabel: "Streaming CSV...",
  cancelExportLabel: "Cancel Export",
  printLabel: "Print Report",
  sharePdfLabel: "Share PDF",
  preparingCountLabel: "Checking matching row count...",
  emptyStateTitle: "No logs match the current selection",
  emptyStateDescription:
    "Try selecting a broader period, clearing search text, or resetting machine/site filters.",
  signaturePreparedBy: "Prepared & Verified By",
  signatureSupervisorRole: "Site Supervisor / Operations",
  signatureClientLabel: "Client Sign-Off",
  signatureDateLabel: "Date & Time",
  cancelSuccessTitle: "Export Cancelled",
  cancelSuccessDescription:
    "Streaming CSV download was aborted by user request.",
  exportErrorTitle: "Export Failed",
} as const;

export function getOperationsExportModalTitle(
  viewMode: OperationsExportViewMode
): string {
  switch (viewMode) {
    case "machine":
      return "Machine Running Hours Report";
    case "client":
      return "Client Running Hours Report";
    case "operator":
      return "Operator Running Hours Report";
    default:
      return "Operations Running Hours Report";
  }
}

export function formatOperationsExportCountLabel(count: number | null): string {
  if (count === null || Number.isNaN(count)) {
    return OPERATIONS_EXPORT_COPY.preparingCountLabel;
  }
  if (count === 0) return "0 matching rows";
  if (count === 1) return "1 row ready to export";
  return `${count.toLocaleString("en-IN")} rows ready to export`;
}

export function formatOperationsExportTooManyRowsMessage(
  count: number,
  maxRows: number = OPERATIONS_EXPORT_MAX_ROWS
): string {
  return `Export exceeds the maximum of ${maxRows.toLocaleString(
    "en-IN"
  )} rows (${count.toLocaleString(
    "en-IN"
  )} matching rows). Narrow the filters and try again.`;
}

export function formatOperationsExportPreviewNotice(
  previewCount: number,
  totalCount: number,
  maxRows: number = OPERATIONS_EXPORT_MAX_ROWS
): string {
  return `Print preview shows the first ${previewCount.toLocaleString(
    "en-IN"
  )} of ${totalCount.toLocaleString(
    "en-IN"
  )} matching rows. Use Export CSV to stream all ${totalCount.toLocaleString(
    "en-IN"
  )} rows in batches (up to ${maxRows.toLocaleString("en-IN")}).`;
}

export function formatOperationsExportProgressLabel(
  exportedRows: number,
  totalRows: number | null
): string {
  if (totalRows && totalRows > 0) {
    const pct = Math.min(100, Math.round((exportedRows / totalRows) * 100));
    return `Streaming ${exportedRows.toLocaleString(
      "en-IN"
    )} of ${totalRows.toLocaleString("en-IN")} rows (${pct}%)`;
  }
  if (exportedRows > 0) {
    return `Streaming ${exportedRows.toLocaleString("en-IN")} rows...`;
  }
  return "Connecting to export stream...";
}

export function formatOperationsExportSuccessToast(
  rowCount: number
): { title: string; description: string } {
  return {
    title: "CSV Export Complete",
    description: `Downloaded ${rowCount.toLocaleString(
      "en-IN"
    )} operational log ${rowCount === 1 ? "row" : "rows"}.`,
  };
}

// ─── Active Filter Summary Model ─────────────────────────────────────────────

export interface OperationsExportFilterSummaryInput {
  viewMode?: string | null;
  entityName?: string | null;
  clientName?: string | null;
  site?: string | null;
  machineName?: string | null;
  month?: string | null;
  monthLabel?: string | null;
  customStartDate?: string | null;
  customEndDate?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  condition?: string | null;
  search?: string | null;
  sort?: string | null;
}

export interface OperationsExportFilterBadge {
  key: string;
  label: string;
  value: string;
}

const MONTH_LABEL_MAP: Record<string, string> = {
  all: "All Months",
  current: "Current Month",
  month: "Current Month",
  today: "Today",
  yesterday: "Yesterday",
  week: "Last 7 Days",
  custom: "Custom Range",
  "01": "January",
  "02": "February",
  "03": "March",
  "04": "April",
  "05": "May",
  "06": "June",
  "07": "July",
  "08": "August",
  "09": "September",
  "10": "October",
  "11": "November",
  "12": "December",
};

const VIEW_MODE_LABEL_MAP: Record<string, string> = {
  all: "Fleet-Wide",
  client: "By Client",
  machine: "By Machine",
  operator: "By Operator",
};

export function buildOperationsExportFilterBadges(
  input: OperationsExportFilterSummaryInput
): OperationsExportFilterBadge[] {
  const badges: OperationsExportFilterBadge[] = [];

  const viewMode = (input.viewMode || "all").toLowerCase();
  const scopeLabel = VIEW_MODE_LABEL_MAP[viewMode] || "Fleet-Wide";
  const scopeValue =
    viewMode === "client"
      ? input.clientName || input.entityName || "All Clients"
      : viewMode === "machine"
      ? input.entityName || "All Machines"
      : viewMode === "operator"
      ? input.entityName || "All Operators"
      : input.entityName || "All Records";

  badges.push({
    key: "scope",
    label: scopeLabel,
    value: scopeValue,
  });

  if (input.site && input.site !== "all") {
    badges.push({
      key: "site",
      label: "Site",
      value: input.site,
    });
  }

  if (input.machineName && input.machineName !== "all") {
    badges.push({
      key: "machine",
      label: "Machine",
      value: input.machineName,
    });
  }

  const start = input.customStartDate || input.startDate;
  const end = input.customEndDate || input.endDate;
  const periodValue =
    input.month === "custom" && (start || end)
      ? `${start ? formatDate(start) : "..."} to ${end ? formatDate(end) : "..."}`
      : input.monthLabel ||
        MONTH_LABEL_MAP[input.month || "all"] ||
        formatOperationsMonthLabel(input.month);

  badges.push({
    key: "period",
    label: "Period",
    value: periodValue,
  });

  if (input.condition && input.condition !== "all") {
    badges.push({
      key: "condition",
      label: "Condition",
      value: input.condition === "breakdown" ? "Breakdown Only" : "Normal Only",
    });
  }

  if (input.search && input.search.trim()) {
    badges.push({
      key: "search",
      label: "Search",
      value: `"${input.search.trim()}"`,
    });
  }

  badges.push({
    key: "sort",
    label: "Order",
    value: input.sort === "date-desc" ? "Newest First" : "Chronological",
  });

  return badges;
}

export function formatOperationsExportFilterSummaryText(
  input: OperationsExportFilterSummaryInput
): string {
  return buildOperationsExportFilterBadges(input)
    .map((b) => `${b.label}: ${b.value}`)
    .join("  |  ");
}

// ─── Query Param Serialization ───────────────────────────────────────────────

export interface OperationsExportQueryParamInput {
  viewMode?: string | null;
  entityId?: string | null;
  clientId?: string | null;
  clientName?: string | null;
  machineId?: string | null;
  operatorId?: string | null;
  site?: string | null;
  clientMachineId?: string | null;
  month?: string | null;
  customStartDate?: string | null;
  customEndDate?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  search?: string | null;
  condition?: string | null;
  sort?: string | null;
}

/**
 * Serializes export filter params into canonical query pairs for `/api/operations/export`,
 * stripping empty strings and `"all"` ID sentinels so validation & caching stay uniform.
 */
export function buildOperationsExportQueryString(
  input: OperationsExportQueryParamInput
): string {
  const sp = new URLSearchParams();

  if (input.viewMode) sp.set("viewMode", input.viewMode);

  const entityId = normalizeOptionalExportId(input.entityId);
  if (entityId) sp.set("entityId", entityId);

  const clientId = normalizeOptionalExportId(input.clientId);
  if (clientId) sp.set("clientId", clientId);

  const clientName = normalizeOptionalExportText(input.clientName);
  if (clientName) sp.set("clientName", clientName);

  const machineId = normalizeOptionalExportId(input.machineId);
  if (machineId) sp.set("machineId", machineId);

  const operatorId = normalizeOptionalExportId(input.operatorId);
  if (operatorId) sp.set("operatorId", operatorId);

  const site = normalizeOptionalExportText(input.site);
  if (site) sp.set("site", site);

  const clientMachineId = normalizeOptionalExportId(input.clientMachineId);
  if (clientMachineId) sp.set("clientMachineId", clientMachineId);

  if (input.month) sp.set("month", input.month);

  if (input.month === "custom") {
    if (input.customStartDate) sp.set("customStartDate", input.customStartDate);
    if (input.customEndDate) sp.set("customEndDate", input.customEndDate);
    if (input.startDate) sp.set("startDate", input.startDate);
    if (input.endDate) sp.set("endDate", input.endDate);
  } else {
    if (input.startDate) sp.set("startDate", input.startDate);
    if (input.endDate) sp.set("endDate", input.endDate);
  }

  const search = typeof input.search === "string" ? input.search.trim() : "";
  if (search) sp.set("search", search);

  if (input.condition && input.condition !== "all") {
    sp.set("condition", input.condition);
  }

  if (input.sort === "date-asc" || input.sort === "date-desc") {
    sp.set("sort", input.sort);
  }

  return sp.toString();
}

// ─── CSV Serialization (31-Column RFC 4180 Schema) ───────────────────────────

export interface OperationsExportRow {
  id?: string | null;
  log_date?: string | null;
  machine_code?: string | null;
  machine_model?: string | null;
  serial_number?: string | null;
  client_name?: string | null;
  client_code?: string | null;
  operator_name?: string | null;
  operator_phone?: string | null;
  supervisor_name?: string | null;
  shift?: string | null;
  shift_code?: string | null;
  start_meter?: number | null;
  end_meter?: number | null;
  running_hours?: number | null;
  overtime_hours?: number | null;
  normal_working_hours?: number | null;
  start_time?: string | null;
  end_time?: string | null;
  location?: string | null;
  site?: string | null;
  machine_condition?: string | null;
  is_breakdown?: boolean | null;
  breakdown_start_time?: string | null;
  breakdown_end_time?: string | null;
  breakdown_duration?: string | null;
  breakdown_hours?: number | null;
  breakdown_minutes?: number | null;
  maintenance_minutes?: number | null;
  remarks?: string | null;
  idempotency_key?: string | null;
  created_at?: string | null;
}

export const OPERATIONS_EXPORT_CSV_HEADERS = [
  "Log Date",
  "Machine Code",
  "Machine Model",
  "Serial Number",
  "Client",
  "Client Code",
  "Operator",
  "Operator Phone",
  "Supervisor",
  "Shift",
  "Shift Code",
  "Start Meter",
  "End Meter",
  "Running Hours",
  "OT Hours",
  "Normal Working Hours",
  "Start Time",
  "End Time",
  "Location",
  "Site",
  "Machine Condition",
  "Breakdown",
  "Breakdown Start",
  "Breakdown End",
  "Breakdown Duration",
  "Breakdown Hours",
  "Breakdown Minutes",
  "Maintenance Minutes",
  "Remarks",
  "Idempotency Key",
  "Created At",
] as const;

export type OperationsExportCsvHeader =
  (typeof OPERATIONS_EXPORT_CSV_HEADERS)[number];

/** Characters that make a spreadsheet treat a cell as a formula. */
const CSV_FORMULA_PREFIX = /^[=+\-@\t\r]/;

/**
 * Escapes a single CSV cell value.
 * - Formula-like leading characters are neutralized with a leading apostrophe.
 * - Double quotes are doubled.
 * - Cells containing commas, quotes, CR or LF are wrapped in double quotes.
 */
export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let text: string;
  if (value instanceof Date) {
    text = value.toISOString();
  } else {
    text = String(value);
  }

  if (text.length > 0 && CSV_FORMULA_PREFIX.test(text)) {
    text = "'" + text;
  }

  if (/[",\r\n]/.test(text)) {
    return '"' + text.replace(/"/g, '""') + '"';
  }
  return text;
}

export function serializeOperationsExportCsvRow(
  row: OperationsExportRow
): string {
  const values: unknown[] = [
    row.log_date ? String(row.log_date).slice(0, 10) : "",
    row.machine_code ?? "",
    row.machine_model ?? "",
    row.serial_number ?? "",
    row.client_name ?? "",
    row.client_code ?? "",
    row.operator_name ?? "",
    row.operator_phone ?? "",
    row.supervisor_name ?? "",
    row.shift ?? "",
    row.shift_code ?? "",
    row.start_meter ?? "",
    row.end_meter ?? "",
    row.running_hours ?? "",
    row.overtime_hours ?? "",
    row.normal_working_hours ?? "",
    row.start_time ?? "",
    row.end_time ?? "",
    row.location ?? "",
    row.site ?? "",
    row.machine_condition ?? "",
    row.is_breakdown ? "Yes" : "No",
    row.breakdown_start_time ?? "",
    row.breakdown_end_time ?? "",
    row.breakdown_duration ?? "",
    row.breakdown_hours ?? "",
    row.breakdown_minutes ?? "",
    row.maintenance_minutes ?? "",
    row.remarks ?? "",
    row.idempotency_key ?? "",
    row.created_at ?? "",
  ];

  return values.map(escapeCsvCell).join(",");
}

/** Header line plus a trailing CRLF, ready to concatenate with data rows. */
export function serializeOperationsExportCsvHeader(): string {
  return OPERATIONS_EXPORT_CSV_HEADERS.map(escapeCsvCell).join(",") + "\r\n";
}

export function serializeOperationsExportCsvRows(
  rows: OperationsExportRow[]
): string {
  if (rows.length === 0) return "";
  return rows.map(serializeOperationsExportCsvRow).join("\r\n") + "\r\n";
}

/** Deterministic, filesystem-safe export filename. */
export function buildOperationsExportFileName(
  scope: string,
  startDate?: string | null,
  endDate?: string | null
): string {
  const slug =
    (scope || "operations")
      .split(/[^a-zA-Z0-9]+/)
      .filter(Boolean)
      .join("-")
      .slice(0, 60) || "operations";
  const range =
    startDate && endDate
      ? `-${String(startDate).slice(0, 10)}-to-${String(endDate).slice(0, 10)}`
      : startDate
      ? `-from-${String(startDate).slice(0, 10)}`
      : "";
  return `${slug}-running-logs${range}.csv`;
}
