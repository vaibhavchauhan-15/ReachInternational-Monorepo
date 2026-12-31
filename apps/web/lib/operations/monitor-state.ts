/**
 * Canonical URL state for the operations shift monitor.
 *
 * The URL is the single source of truth: `?date=&machine=&client=&shift=&status=&q=&sort=&page=`.
 * Every value is validated here (server-side too) and invalid values fall back to the
 * default instead of being forwarded to the database RPC.
 */

import type { TodayShiftKPIStatus } from "@reachinternational/utils";

export const MONITOR_PAGE_SIZE = 50;
export const MONITOR_MAX_PAGE = 10_000;
export const MONITOR_MAX_QUERY_LENGTH = 120;
export const MONITOR_MAX_SHIFT_LENGTH = 32;
export const MONITOR_MAX_RANGE_DAYS = 31;

export const MONITOR_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
export const MONITOR_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const MONITOR_SORT_VALUES = [
  "default",
  "time_asc",
  "time_desc",
  "machine_asc",
  "machine_desc",
] as const;

/** Statuses the paginated RPC (`get_today_shift_monitor_page`) filters by (`p_status`). */
export const MONITOR_STATUS_VALUES = [
  "all",
  "entered",
  "pending",
  "unassigned",
  "breakdown",
  "maintenance",
] as const satisfies readonly TodayShiftKPIStatus[];

export type MonitorSort = (typeof MONITOR_SORT_VALUES)[number];
export type MonitorStatus = (typeof MONITOR_STATUS_VALUES)[number];

export const DEFAULT_MONITOR_SORT: MonitorSort = "time_asc";
export const DEFAULT_MONITOR_STATUS: MonitorStatus = "all";

export interface MonitorUrlState {
  /** `YYYY-MM-DD`; omitted means today (IST). Also acts as range start when `endDate` is set. */
  date?: string;
  /** Inclusive range end (`YYYY-MM-DD`) when viewing a multi-day roster (max 31 days). */
  endDate?: string;
  /** Machine UUID deep-link / preselect. */
  machine?: string;
  /** Client UUID filter. */
  client?: string;
  /** Normalized shift code (e.g. `S1`, `VARIABLE`). */
  shift?: string;
  status: MonitorStatus;
  q: string;
  sort: MonitorSort;
  /** 1-based page number. */
  page: number;
}

export type MonitorSearchParams =
  | Record<string, string | string[] | undefined>
  | undefined
  | null;

function readParam(input: MonitorSearchParams, key: string): string | undefined {
  if (!input) return undefined;
  const raw = input[key];
  if (typeof raw === "string") return raw;
  if (Array.isArray(raw)) return raw[0];
  return undefined;
}

export function isValidMonitorDate(value: string | undefined | null): value is string {
  if (!value || !MONITOR_DATE_PATTERN.test(value)) return false;
  const [yearText, monthText, dayText] = value.split("-");
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  if (year < 1900 || year > 2999) return false;
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

export function isValidMonitorUuid(value: string | undefined | null): value is string {
  return Boolean(value && MONITOR_UUID_PATTERN.test(value));
}

/** `shift s1` -> `S1`, `variable` -> `VARIABLE`; invalid -> undefined. */
export function normalizeMonitorShiftCode(
  value: string | undefined | null
): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value
    .trim()
    .replace(/^shift\s*/i, "")
    .trim()
    .toUpperCase();
  if (!normalized || normalized === "ALL") return undefined;
  if (!/^[A-Z0-9_-]{1,32}$/.test(normalized)) return undefined;
  return normalized.slice(0, MONITOR_MAX_SHIFT_LENGTH);
}

function parsePage(raw: string | undefined): number {
  if (!raw || !/^\d{1,6}$/.test(raw.trim())) return 1;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1) return 1;
  return Math.min(parsed, MONITOR_MAX_PAGE);
}

function parseSort(raw: string | undefined): MonitorSort {
  const candidate = raw?.trim().toLowerCase();
  return (MONITOR_SORT_VALUES as readonly string[]).includes(candidate ?? "")
    ? (candidate as MonitorSort)
    : DEFAULT_MONITOR_SORT;
}

function parseStatus(raw: string | undefined): MonitorStatus {
  const candidate = raw?.trim().toLowerCase();
  return (MONITOR_STATUS_VALUES as readonly string[]).includes(candidate ?? "")
    ? (candidate as MonitorStatus)
    : DEFAULT_MONITOR_STATUS;
}

function parseSearchQuery(raw: string | undefined): string {
  if (typeof raw !== "string") return "";
  // Strip control characters, collapse whitespace and bound the payload so a
  // crafted URL can never forward an unbounded string to the RPC.
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MONITOR_MAX_QUERY_LENGTH);
}

function clampMonitorRange(
  rawStart: string,
  rawEnd: string,
  maxDays: number = MONITOR_MAX_RANGE_DAYS
): { startDate: string; endDate: string } {
  const startDate = rawStart <= rawEnd ? rawStart : rawEnd;
  const endCandidate = rawStart <= rawEnd ? rawEnd : rawStart;
  const [sy, sm, sd] = startDate.split("-").map(Number);
  const [ey, em, ed] = endCandidate.split("-").map(Number);
  const startMs = Date.UTC(sy, sm - 1, sd);
  const endMs = Date.UTC(ey, em - 1, ed);
  const inclusiveDays = Math.floor((endMs - startMs) / 86_400_000) + 1;
  if (inclusiveDays <= maxDays) {
    return { startDate, endDate: endCandidate };
  }
  const capped = new Date(startMs + (maxDays - 1) * 86_400_000);
  return {
    startDate,
    endDate: capped.toISOString().slice(0, 10),
  };
}

export function parseMonitorUrlState(input: MonitorSearchParams): MonitorUrlState {
  const rawFrom = readParam(input, "from")?.trim();
  const rawTo = readParam(input, "to")?.trim();
  const rawDate = readParam(input, "date")?.trim();
  const rawEndDate = readParam(input, "endDate")?.trim();
  const rawMachine = readParam(input, "machine")?.trim();
  const rawClient = readParam(input, "client")?.trim();

  const startCandidate = isValidMonitorDate(rawFrom)
    ? rawFrom
    : isValidMonitorDate(rawDate)
    ? rawDate
    : undefined;
  const endCandidate = isValidMonitorDate(rawTo)
    ? rawTo
    : isValidMonitorDate(rawEndDate)
    ? rawEndDate
    : undefined;

  let date = startCandidate;
  let endDate: string | undefined;

  if (startCandidate && endCandidate) {
    const clamped = clampMonitorRange(
      startCandidate,
      endCandidate,
      MONITOR_MAX_RANGE_DAYS
    );
    date = clamped.startDate;
    endDate = clamped.endDate > clamped.startDate ? clamped.endDate : undefined;
  }

  return {
    date,
    endDate,
    machine: isValidMonitorUuid(rawMachine) ? rawMachine : undefined,
    client: isValidMonitorUuid(rawClient) ? rawClient : undefined,
    shift: normalizeMonitorShiftCode(readParam(input, "shift")),
    status: parseStatus(readParam(input, "status")),
    q: parseSearchQuery(readParam(input, "q")),
    sort: parseSort(readParam(input, "sort")),
    page: parsePage(readParam(input, "page")),
  };
}

export function parseMonitorTab(
  input: MonitorSearchParams
): "entry" | "history" | "logsheet" | undefined {
  const raw = readParam(input, "tab")?.trim().toLowerCase();
  if (raw === "entry" || raw === "history" || raw === "logsheet") return raw;
  return undefined;
}

export interface LogsheetUrlState {
  clientId?: string;
  machineId?: string;
  startDate?: string;
  endDate?: string;
  mode?: "month" | "cycle" | "custom";
}

function readUuidParam(
  input: MonitorSearchParams,
  key: string
): string | undefined {
  const raw = readParam(input, key)?.trim();
  if (
    raw &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      raw
    )
  ) {
    return raw;
  }
  return undefined;
}

function readIsoDateParam(
  input: MonitorSearchParams,
  key: string
): string | undefined {
  const raw = readParam(input, key)?.trim();
  if (raw && /^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return raw;
  }
  return undefined;
}

export function parseLogsheetUrlState(
  input: MonitorSearchParams
): LogsheetUrlState {
  const rawMode = readParam(input, "lsmode")?.trim().toLowerCase();
  const mode =
    rawMode === "month" || rawMode === "cycle" || rawMode === "custom"
      ? rawMode
      : undefined;
  return {
    clientId: readUuidParam(input, "lsclient"),
    machineId: readUuidParam(input, "lsmachine"),
    startDate: readIsoDateParam(input, "lsfrom"),
    endDate: readIsoDateParam(input, "lsto"),
    mode,
  };
}

export function isMonitorRange(
  state: Pick<MonitorUrlState, "date" | "endDate">
): boolean {
  return Boolean(state.date && state.endDate && state.endDate > state.date);
}

export function monitorStateKey(state: MonitorUrlState): string {
  return [
    state.date ?? "",
    state.endDate ?? "",
    state.machine ?? "",
    state.client ?? "",
    state.shift ?? "",
    state.status,
    state.q,
    state.sort,
    state.page,
  ].join("|");
}

export function isDefaultMonitorState(state: MonitorUrlState): boolean {
  return (
    !state.date &&
    !state.endDate &&
    !state.machine &&
    !state.client &&
    !state.shift &&
    state.status === DEFAULT_MONITOR_STATUS &&
    !state.q &&
    state.sort === DEFAULT_MONITOR_SORT &&
    state.page === 1
  );
}

/** Serialize canonical state in the documented parameter order. */
export function buildMonitorSearchParams(state: MonitorUrlState): URLSearchParams {
  const params = new URLSearchParams();
  if (state.date && state.endDate && state.endDate > state.date) {
    const clamped = clampMonitorRange(
      state.date,
      state.endDate,
      MONITOR_MAX_RANGE_DAYS
    );
    params.set("from", clamped.startDate);
    if (clamped.endDate > clamped.startDate) {
      params.set("to", clamped.endDate);
    }
  } else if (state.date) {
    params.set("date", state.date);
  }
  if (state.machine) params.set("machine", state.machine);
  if (state.client) params.set("client", state.client);
  if (state.shift) params.set("shift", state.shift);
  if (state.status !== DEFAULT_MONITOR_STATUS) params.set("status", state.status);
  if (state.q) params.set("q", state.q);
  if (state.sort !== DEFAULT_MONITOR_SORT) params.set("sort", state.sort);
  if (state.page > 1) params.set("page", String(state.page));
  return params;
}

/**
 * Single URL writer target used by the monitor client. `current` is the authoritative
 * state from the RSC payload, `patch` is the user intent. Defaults are omitted so a
 * reset returns to the bare `/operations` URL.
 */
export function buildMonitorHref(
  pathname: string,
  current: MonitorUrlState,
  patch: Partial<MonitorUrlState>
): string {
  const next: MonitorUrlState = { ...current, ...patch };
  if (
    next.date &&
    next.endDate &&
    next.endDate > next.date
  ) {
    const clamped = clampMonitorRange(
      next.date,
      next.endDate,
      MONITOR_MAX_RANGE_DAYS
    );
    next.date = clamped.startDate;
    next.endDate = clamped.endDate > clamped.startDate ? clamped.endDate : undefined;
  } else if (next.endDate && !next.date) {
    next.date = next.endDate;
    next.endDate = undefined;
  } else {
    next.endDate = undefined;
  }
  const search = buildMonitorSearchParams(next).toString();
  return search ? `${pathname}?${search}` : pathname;
}
