import {
  resolveSiteFilterContext,
  buildPostgrestSiteOrClause,
  type ResolvedSiteFilterContext,
} from "@/lib/data/operations/operations-log-helpers";
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  OPERATIONS_EXPORT_MAX_ROWS,
  OPERATIONS_EXPORT_PREVIEW_ROWS,
  type OperationsExportQuery,
} from "@reachinternational/validation";
import {
  normalizeRole,
  roleHasPermission,
} from "@reachinternational/permissions";
import {
  formatOperationsExportTooManyRowsMessage,
  normalizeOptionalExportId,
  normalizeOptionalExportText,
  normalizeOperationsSearchTerm,
  resolveOperationsDateRange,
  resolveSiteMatchCandidates,
  type OperationsExportRow,
} from "@reachinternational/utils";

/**
 * Roles allowed to export operational logs.
 *
 * This mirrors the historical Server Action allowlist exactly (`super_admin`,
 * `admin`, `manager`, `supervisor`, `operator`). `hr`, `client`, `sales`,
 * `marketing`, and `anon` are always rejected.
 */
export const EXPORT_ALLOWED_ROLES = [
  "super_admin",
  "admin",
  "manager",
  "supervisor",
  "operator",
] as const;

export type ExportActor = { userId: string; role: string };

export const OPERATIONS_EXPORT_VIEW_NAME = "machine_hour_logs_export_view";

export const OPERATIONS_EXPORT_VIEW_SELECT = `
  id,
  machine_id,
  operator_id,
  supervisor_id,
  client_id,
  site_id,
  log_date,
  start_meter,
  end_meter,
  running_hours,
  start_time,
  end_time,
  overtime_hours,
  normal_working_hours,
  is_breakdown,
  is_standby,
  standby_reason,
  shift,
  shift_code,
  location,
  remarks,
  breakdown_start_time,
  breakdown_end_time,
  breakdown_duration,
  breakdown_hours,
  breakdown_minutes,
  maintenance_minutes,
  machine_condition,
  conflict_flag,
  conflict_reason,
  conflict_status,
  idempotency_key,
  created_at,
  machine_code,
  machine_name,
  machine_model,
  machine_serial_number,
  machine_customer_name,
  machine_customer_address,
  machine_city,
  client_code,
  client_company_name,
  client_city,
  client_district,
  client_state,
  client_street,
  operator_full_name,
  operator_phone,
  operator_email,
  supervisor_full_name
`;

/**
 * Legacy base-table projection used strictly as a fallback if
 * `machine_hour_logs_export_view` has not yet been deployed to an environment.
 * Uses strictly verified column names (never non-existent `clients.client_name`).
 */
export const OPERATIONS_EXPORT_SELECT = `
  id,
  machine_id,
  operator_id,
  supervisor_id,
  client_id,
  site_id,
  log_date,
  start_meter,
  end_meter,
  running_hours,
  start_time,
  end_time,
  overtime_hours,
  normal_working_hours,
  is_breakdown,
  is_standby,
  standby_reason,
  shift,
  shift_code,
  location,
  remarks,
  breakdown_start_time,
  breakdown_end_time,
  breakdown_duration,
  breakdown_hours,
  breakdown_minutes,
  maintenance_minutes,
  machine_condition,
  conflict_flag,
  conflict_reason,
  conflict_status,
  idempotency_key,
  created_at,
  machine:machines!machine_hour_logs_machine_id_fkey(id, machine_id, machine_name, model, serial_number, customer_name, customer_address, city),
  client:clients!machine_hour_logs_client_id_fkey(id, code, company_name, city, district, state, street),
  operator:users!machine_hour_logs_operator_id_fkey(id, full_name, phone, email),
  supervisor:users!machine_hour_logs_supervisor_id_fkey(id, full_name)
`;

type FilterBuilder = {
  eq: (column: string, value: unknown) => FilterBuilder;
  in: (column: string, values: unknown[]) => FilterBuilder;
  gte: (column: string, value: unknown) => FilterBuilder;
  lte: (column: string, value: unknown) => FilterBuilder;
  lt: (column: string, value: unknown) => FilterBuilder;
  ilike: (column: string, pattern: string) => FilterBuilder;
  or: (filters: string) => FilterBuilder;
  abortSignal?: (signal: AbortSignal) => FilterBuilder;
};

export function isAuthorizedExportRole(rawRole: string | null | undefined): boolean {
  const role = normalizeRole(rawRole);
  if (!role) return false;
  if (!(EXPORT_ALLOWED_ROLES as readonly string[]).includes(role)) {
    return false;
  }
  return role === "operator" || roleHasPermission(role, "machine.export");
}

function sanitizeSearchTerm(term: string): string {
  // Canonical semantics shared with Web/Native log search: 2-char minimum and
  // PostgREST structural characters / LIKE wildcards neutralised.
  return normalizeOperationsSearchTerm(term) ?? "";
}

export function isMissingExportViewError(error: {
  code?: string;
  message?: string;
} | null | undefined): boolean {
  if (!error) return false;
  const code = String(error.code || "");
  const msg = String(error.message || "").toLowerCase();
  return (
    code === "42P01" ||
    code === "42703" ||
    code === "PGRST205" ||
    (msg.includes("machine_hour_logs_export_view") &&
      (msg.includes("does not exist") || msg.includes("could not find"))) ||
    msg.includes("site_id")
  );
}

/**
 * Applies the canonical export filter contract plus the server-side scope guard.
 *
 * The returned query is always executed through an RLS-bound client, so the
 * database re-enforces the same predicates as defence in depth.
 */
export function applyOperationsExportFilters<T>(
  query: T,
  params: OperationsExportQuery,
  actor: ExportActor,
  options: {
    useView?: boolean;
    signal?: AbortSignal;
    resolvedSiteFilter?: ResolvedSiteFilterContext | null;
  } = {}
): T {
  let q = query as unknown as FilterBuilder;
  const useView = options.useView ?? true;

  const applyExportSitePredicate = (siteValue: string | undefined) => {
    if (!siteValue) return;
    if (options.resolvedSiteFilter?.isUuid) {
      const orClause = buildPostgrestSiteOrClause(options.resolvedSiteFilter);
      if (orClause) q = q.or(orClause);
      return;
    }
    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(siteValue);
    if (isUuid) {
      q = q.eq("site_id", siteValue);
      return;
    }
    const candidates = resolveSiteMatchCandidates(siteValue);
    if (candidates.length === 1) q = q.eq("location", candidates[0]);
    else if (candidates.length > 1) q = q.in("location", candidates);
  };

  if (options.signal && typeof q.abortSignal === "function") {
    q = q.abortSignal(options.signal);
  }

  // Operators can only ever export their own rows, regardless of requested view
  // mode, entity id, or client/machine scope.
  const actorRole = normalizeRole(actor.role);
  if (actorRole === "operator") {
    q = q.eq("operator_id", actor.userId);
  } else if (params.viewMode === "machine") {
    const machineId =
      normalizeOptionalExportId(params.machineId) ??
      normalizeOptionalExportId(params.entityId);
    if (machineId) q = q.eq("machine_id", machineId);
  } else if (params.viewMode === "client") {
    const clientId =
      normalizeOptionalExportId(params.clientId) ??
      normalizeOptionalExportId(params.entityId);
    const clientMachineId = normalizeOptionalExportId(params.clientMachineId);
    const site = normalizeOptionalExportText(params.site);
    if (clientId) q = q.eq("client_id", clientId);
    if (clientMachineId) q = q.eq("machine_id", clientMachineId);
    applyExportSitePredicate(site);
  } else if (params.viewMode === "operator") {
    const operatorId =
      normalizeOptionalExportId(params.operatorId) ??
      normalizeOptionalExportId(params.entityId);
    if (operatorId) q = q.eq("operator_id", operatorId);
  } else {
    // `viewMode === "all"`: still honour explicit secondary filters if passed
    const clientId = normalizeOptionalExportId(params.clientId);
    const machineId =
      normalizeOptionalExportId(params.machineId) ??
      normalizeOptionalExportId(params.clientMachineId);
    const operatorId = normalizeOptionalExportId(params.operatorId);
    const site = normalizeOptionalExportText(params.site);
    if (clientId) q = q.eq("client_id", clientId);
    if (machineId) q = q.eq("machine_id", machineId);
    if (operatorId) q = q.eq("operator_id", operatorId);
    applyExportSitePredicate(site);
  }

  const resolvedRange = resolveOperationsDateRange({
    month: params.month,
    customStart: params.customStartDate,
    customEnd: params.customEndDate,
    startDate: params.startDate,
    endDate: params.endDate,
  });

  if (resolvedRange.startDate) q = q.gte("log_date", resolvedRange.startDate);
  if (resolvedRange.endDate) {
    q =
      resolvedRange.endOperator === "lt"
        ? q.lt("log_date", resolvedRange.endDate)
        : q.lte("log_date", resolvedRange.endDate);
  }

  if (params.condition === "normal") q = q.eq("is_breakdown", false);
  else if (params.condition === "breakdown") q = q.eq("is_breakdown", true);

  if (params.search) {
    const term = sanitizeSearchTerm(params.search);
    if (term) {
      if (useView) {
        q = q.ilike("search_text", `%${term}%`);
      } else {
        q = q.or(
          [`remarks.ilike.%${term}%`, `location.ilike.%${term}%`].join(",")
        );
      }
    }
  }

  return q as unknown as T;
}

export interface OperationsExportCursor {
  logDate: string;
  createdAt: string;
  id: string;
}

/**
 * Applies the stable keyset predicate for ORDER BY (log_date, created_at, id).
 *
 * The triple-column comparison is expressed as PostgREST OR clauses so rows that
 * share a log_date but differ in created_at/id are never skipped or duplicated.
 */
export function applyOperationsExportCursor<T>(
  query: T,
  cursor: OperationsExportCursor,
  ascending: boolean
): T {
  const op = ascending ? "gt" : "lt";
  return (query as unknown as FilterBuilder).or(
    [
      `log_date.${op}.${cursor.logDate}`,
      `and(log_date.eq.${cursor.logDate},created_at.${op}."${cursor.createdAt}")`,
      `and(log_date.eq.${cursor.logDate},created_at.eq."${cursor.createdAt}",id.${op}.${cursor.id})`,
    ].join(",")
  ) as unknown as T;
}

/**
 * Counts the exact number of rows the current caller may export for a selection.
 * Uses the RLS-bound client so the count can never exceed what the caller may read.
 */
export async function countOperationsExportRows(
  supabase: SupabaseClient,
  params: OperationsExportQuery,
  actor: ExportActor,
  options: { signal?: AbortSignal } = {}
): Promise<number> {
  const clientIdForSite =
    normalizeOptionalExportId(params.clientId) ??
    (params.viewMode === "client" ? normalizeOptionalExportId(params.entityId) : undefined);
  const rawSite = normalizeOptionalExportText(params.site);
  const resolvedSiteFilter = rawSite
    ? await resolveSiteFilterContext(supabase, rawSite, clientIdForSite, null)
    : null;

  const viewBase = supabase
    .from(OPERATIONS_EXPORT_VIEW_NAME)
    .select("id", { count: "exact", head: true });
  const viewQuery = applyOperationsExportFilters(viewBase, params, actor, {
    useView: true,
    signal: options.signal,
    resolvedSiteFilter,
  });
  const viewRes = await (viewQuery as unknown as PromiseLike<{
    count: number | null;
    error: { code?: string; message: string } | null;
  }>);

  if (!viewRes.error) {
    return viewRes.count ?? 0;
  }

  if (!isMissingExportViewError(viewRes.error)) {
    throw new Error(viewRes.error.message);
  }

  const base = supabase
    .from("machine_hour_logs")
    .select("id", { count: "exact", head: true });
  const query = applyOperationsExportFilters(base, params, actor, {
    useView: false,
    signal: options.signal,
    resolvedSiteFilter,
  });
  const { count, error } = await (query as unknown as PromiseLike<{
    count: number | null;
    error: { message: string } | null;
  }>);
  if (error) throw new Error(error.message);
  return count ?? 0;
}

/**
 * Fetches a bounded batch of rows ordered deterministically by
 * `(log_date, created_at, id)` using keyset cursor pagination.
 */
export async function fetchOperationsExportBatch(
  supabase: SupabaseClient,
  params: OperationsExportQuery,
  actor: ExportActor,
  options: {
    limit: number;
    ascending: boolean;
    cursor?: OperationsExportCursor | null;
    signal?: AbortSignal;
  }
): Promise<Record<string, unknown>[]> {
  const clientIdForSite =
    normalizeOptionalExportId(params.clientId) ??
    (params.viewMode === "client" ? normalizeOptionalExportId(params.entityId) : undefined);
  const rawSite = normalizeOptionalExportText(params.site);
  const resolvedSiteFilter = rawSite
    ? await resolveSiteFilterContext(supabase, rawSite, clientIdForSite, null)
    : null;

  const runBatch = async (useView: boolean) => {
    const relation = useView ? OPERATIONS_EXPORT_VIEW_NAME : "machine_hour_logs";
    const cols = useView ? OPERATIONS_EXPORT_VIEW_SELECT : OPERATIONS_EXPORT_SELECT;

    const base = supabase
      .from(relation)
      .select(cols)
      .order("log_date", { ascending: options.ascending })
      .order("created_at", { ascending: options.ascending })
      .order("id", { ascending: options.ascending })
      .limit(options.limit);

    let query = applyOperationsExportFilters(base, params, actor, {
      useView,
      signal: options.signal,
      resolvedSiteFilter,
    });
    if (options.cursor) {
      query = applyOperationsExportCursor(query, options.cursor, options.ascending);
    }
    return await (query as unknown as PromiseLike<{
      data: Record<string, unknown>[] | null;
      error: { code?: string; message: string } | null;
    }>);
  };

  const primaryRes = await runBatch(true);
  if (!primaryRes.error) {
    return primaryRes.data ?? [];
  }
  if (!isMissingExportViewError(primaryRes.error)) {
    throw new Error(primaryRes.error.message);
  }

  const fallbackRes = await runBatch(false);
  if (fallbackRes.error) {
    throw new Error(fallbackRes.error.message);
  }
  return fallbackRes.data ?? [];
}

/**
 * Normalizes a row returned from `machine_hour_logs_export_view` (or legacy join)
 * into the nested shape expected by print & Excel preview callers.
 */
export function normalizeExportLogRecord(
  row: Record<string, unknown>
): Record<string, unknown> {
  if (row.machine && typeof row.machine === "object") {
    return row;
  }

  return {
    ...row,
    machine: row.machine_id
      ? {
          id: row.machine_id,
          machine_id: row.machine_code ?? "",
          machine_name: row.machine_name ?? "",
          model: row.machine_model ?? "",
          serial_number: row.machine_serial_number ?? "",
          customer_name: row.machine_customer_name ?? "",
          customer_address: row.machine_customer_address ?? "",
          city: row.machine_city ?? "",
        }
      : null,
    client: row.client_id
      ? {
          id: row.client_id,
          code: row.client_code ?? "",
          company_name: row.client_company_name ?? "",
          city: row.client_city ?? "",
          district: row.client_district ?? "",
          state: row.client_state ?? "",
          street: row.client_street ?? "",
        }
      : null,
    operator: row.operator_id
      ? {
          id: row.operator_id,
          full_name: row.operator_full_name ?? "",
          phone: row.operator_phone ?? "",
          email: row.operator_email ?? "",
        }
      : null,
    supervisor: row.supervisor_id
      ? {
          id: row.supervisor_id,
          full_name: row.supervisor_full_name ?? "",
        }
      : null,
  };
}

/** Maps a flat view row or raw joined row to the canonical flat CSV record. */
export function toOperationsExportRow(
  log: Record<string, unknown>
): OperationsExportRow {
  const machine = (log.machine ?? {}) as Record<string, unknown>;
  const client = (log.client ?? {}) as Record<string, unknown>;
  const operator = (log.operator ?? {}) as Record<string, unknown>;
  const supervisor = (log.supervisor ?? {}) as Record<string, unknown>;

  return {
    id: (log.id as string) ?? null,
    log_date: (log.log_date as string) ?? null,
    machine_code:
      (log.machine_code as string) ??
      (machine.machine_id as string) ??
      (log.machine_id as string) ??
      null,
    machine_model:
      (log.machine_model as string) ?? (machine.model as string) ?? null,
    serial_number:
      (log.machine_serial_number as string) ??
      (machine.serial_number as string) ??
      null,
    client_name:
      (log.client_company_name as string) ??
      (client.company_name as string) ??
      null,
    client_code:
      (log.client_code as string) ?? (client.code as string) ?? null,
    operator_name:
      (log.operator_full_name as string) ??
      (operator.full_name as string) ??
      null,
    operator_phone:
      (log.operator_phone as string) ?? (operator.phone as string) ?? null,
    supervisor_name:
      (log.supervisor_full_name as string) ??
      (supervisor.full_name as string) ??
      null,
    shift: (log.shift as string) ?? null,
    shift_code: (log.shift_code as string) ?? null,
    start_meter: (log.start_meter as number) ?? null,
    end_meter: (log.end_meter as number) ?? null,
    running_hours: (log.running_hours as number) ?? null,
    overtime_hours: (log.overtime_hours as number) ?? null,
    normal_working_hours: (log.normal_working_hours as number) ?? null,
    start_time: (log.start_time as string) ?? null,
    end_time: (log.end_time as string) ?? null,
    location: (log.location as string) ?? null,
    site: (log.location as string) ?? null,
    machine_condition: (log.machine_condition as string) ?? null,
    is_breakdown: Boolean(log.is_breakdown),
    breakdown_start_time: (log.breakdown_start_time as string) ?? null,
    breakdown_end_time: (log.breakdown_end_time as string) ?? null,
    breakdown_duration: (log.breakdown_duration as string) ?? null,
    breakdown_hours: (log.breakdown_hours as number) ?? null,
    breakdown_minutes: (log.breakdown_minutes as number) ?? null,
    maintenance_minutes: (log.maintenance_minutes as number) ?? null,
    remarks: (log.remarks as string) ?? null,
    idempotency_key: (log.idempotency_key as string) ?? null,
    created_at: (log.created_at as string) ?? null,
  };
}

export function buildOperationsExportFileName(
  params: OperationsExportQuery
): string {
  const resolvedRange = resolveOperationsDateRange({
    month: params.month,
    customStart: params.customStartDate,
    customEnd: params.customEndDate,
    startDate: params.startDate,
    endDate: params.endDate,
  });
  const range =
    resolvedRange.startDate && resolvedRange.endDate
      ? `-${resolvedRange.startDate}-to-${resolvedRange.endDate}`
      : resolvedRange.startDate
      ? `-from-${resolvedRange.startDate}`
      : "";
  const scope = params.viewMode === "all" ? "fleet" : params.viewMode;
  return `operations-${scope}-running-logs${range}.csv`;
}

export {
  OPERATIONS_EXPORT_MAX_ROWS,
  OPERATIONS_EXPORT_PREVIEW_ROWS,
  formatOperationsExportTooManyRowsMessage,
};
export const OPERATIONS_EXPORT_MAX = OPERATIONS_EXPORT_MAX_ROWS;
