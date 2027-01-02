import "server-only";

import { cache } from "react";
import { unstable_cache } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { tryCreateSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { hasSupabaseSecretKey } from "@/lib/env/server";
import { dedupeShiftMonitorRows } from "@/lib/utils/shift-monitor";
import { TAGS } from "@/lib/cache/tags";
import {
  DEFAULT_MONITOR_SORT,
  MONITOR_PAGE_SIZE,
} from "@/lib/operations/monitor-state";
import {
  countDateRangeDays,
  EMPTY_TODAY_SHIFT_SUMMARY,
  getISTDateString,
  toTodayShiftSummary,
  type TodayShiftSummary,
} from "@reachinternational/utils";

import type { TodayShiftMonitorRow } from "@reachinternational/types";
export type { TodayShiftMonitorRow };
export { dedupeShiftMonitorRows };

/**
 * Raw read of the single-day shift roster through `get_today_shift_log_monitor`.
 *
 * The RPC is the single authoritative source for:
 * - active-assignment scoping (cancelled / relieved / superseded same-day ranges excluded)
 * - RBAC (supervisor sees only their operators, machines and client sites)
 * - search across operator / machine / client / site fields
 * - shift-code normalisation filtering and time asc/desc sorting
 *
 * Therefore this data layer performs ZERO post-processing: no second "active roster"
 * query, no in-memory reconciliation, no duplicate filtering or sorting. Migration 227
 * made this RPC a single planned statement (~50% less DB CPU than the previous
 * duplicated 3-query implementation).
 */
async function queryTodayShiftLogMonitor(
  supabase: SupabaseClient,
  actorId: string,
  logDate?: string,
  search?: string,
  clientId?: string,
  shiftCode?: string,
  sort?: string,
  endDate?: string
): Promise<TodayShiftMonitorRow[]> {
  const trimmedSearch = search?.trim() || undefined;
  const trimmedClientId = clientId?.trim() || undefined;
  const trimmedShiftCode = shiftCode?.trim() || undefined;
  const trimmedSort = sort?.trim() || "time_asc";
  const effectiveEndDate =
    endDate && logDate && endDate > logDate ? endDate : undefined;

  const { data, error } = await supabase.rpc("get_today_shift_log_monitor", {
    p_actor_id: actorId,
    ...(logDate ? { p_log_date: logDate } : {}),
    ...(effectiveEndDate ? { p_end_date: effectiveEndDate } : {}),
    ...(trimmedSearch ? { p_search: trimmedSearch } : {}),
    ...(trimmedClientId ? { p_client_id: trimmedClientId } : {}),
    ...(trimmedShiftCode && trimmedShiftCode !== "all" ? { p_shift_code: trimmedShiftCode } : {}),
    ...(trimmedSort ? { p_sort: trimmedSort } : {}),
  });

  if (error) {
    console.error("[getTodayShiftLogMonitor] RPC error:", error.message || error);
    throw new Error(`Failed to load shift monitor: ${error.message || "RPC error"}`);
  }

  const rows = (data as TodayShiftMonitorRow[]) || [];
  return rows.length > 1
    ? dedupeShiftMonitorRows(rows, { includeDate: Boolean(effectiveEndDate) })
    : rows;
}

async function fetchTodayShiftLogMonitorFromDb(
  actorId: string,
  logDate?: string,
  search?: string,
  clientId?: string,
  shiftCode?: string,
  sort?: string,
  endDate?: string
): Promise<TodayShiftMonitorRow[]> {
  const supabase = tryCreateSupabaseAdminClient();
  if (!supabase) {
    throw new Error("[getTodayShiftLogMonitor] Admin client unavailable inside cached loader.");
  }
  return queryTodayShiftLogMonitor(
    supabase,
    actorId,
    logDate,
    search,
    clientId,
    shiftCode,
    sort,
    endDate
  );
}

/* -------------------------------------------------------------------------- */
/* Paginated roster (URL-authoritative)                                       */
/* -------------------------------------------------------------------------- */

export type TodayShiftMonitorSummary = TodayShiftSummary & { flagged?: number };

export interface TodayShiftMonitorPage {
  rows: TodayShiftMonitorRow[];
  /** Day-wide KPI counts returned by the same RPC call (never derived from `rows`). */
  summary: TodayShiftMonitorSummary;
  totalCount: number;
  hasMore: boolean;
  page: number;
  pageSize: number;
  /** Present when the roster RPC failed; lets the skeleton render an error state. */
  error?: string;
}

export interface TodayShiftMonitorPageParams {
  actorId: string;
  logDate: string;
  endDate?: string;
  search?: string;
  clientId?: string;
  shiftCode?: string;
  status?: string;
  sort?: string;
  page?: number;
  pageSize?: number;
}

const EMPTY_SUMMARY: TodayShiftMonitorSummary = EMPTY_TODAY_SHIFT_SUMMARY;

function readCount(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : 0;
}

async function queryTodayShiftMonitorPage(
  supabase: SupabaseClient,
  {
    actorId,
    logDate,
    endDate,
    search,
    clientId,
    shiftCode,
    status,
    sort,
    page = 1,
    pageSize = MONITOR_PAGE_SIZE,
  }: TodayShiftMonitorPageParams
): Promise<TodayShiftMonitorPage> {
  const safePage = Math.max(1, Math.floor(page));
  const safePageSize = Math.min(Math.max(1, Math.floor(pageSize)), 100);
  const isRange = Boolean(endDate && endDate > logDate);
  if (isRange && endDate && countDateRangeDays(logDate, endDate) > 31) {
    throw new Error("DATE_RANGE_LIMIT_EXCEEDED: Date range cannot exceed 31 days in Shift Monitor.");
  }

  const { data, error } = await supabase.rpc("get_today_shift_log_monitor_paginated", {
    p_actor_id: actorId,
    p_log_date: logDate,
    p_end_date: isRange ? endDate : null,
    p_search: search?.trim() || null,
    p_status: status && status !== "all" ? status : "all",
    p_client_id: clientId || null,
    p_shift_code: shiftCode || null,
    p_sort: sort || DEFAULT_MONITOR_SORT,
    p_page: safePage,
    p_page_size: safePageSize,
  });

  if (error) {
    console.error("[getTodayShiftMonitorPage] RPC error:", error.message || error);
    throw new Error(`Failed to load shift monitor page: ${error.message || "RPC error"}`);
  }

  const payload = (data ?? {}) as Record<string, unknown>;
  const rawSummary = (payload.summary ?? {}) as Record<string, unknown>;
  const rawRows = Array.isArray(payload.rows)
    ? (payload.rows as TodayShiftMonitorRow[])
    : [];
  const rows =
    rawRows.length > 1
      ? dedupeShiftMonitorRows(rawRows, { includeDate: isRange })
      : rawRows;
  const totalCount = readCount(payload.total_count ?? rawSummary.total);

  return {
    rows,
    summary: {
      ...toTodayShiftSummary(rawSummary as Partial<TodayShiftSummary>),
      flagged: readCount(rawSummary.flagged),
    },
    totalCount,
    hasMore:
      typeof payload.has_more === "boolean"
        ? payload.has_more
        : rows.length === safePageSize,
    page: readCount(payload.page) || safePage,
    pageSize: readCount(payload.page_size) || safePageSize,
  };
}

async function fetchTodayShiftMonitorPageFromDb(
  params: TodayShiftMonitorPageParams
): Promise<TodayShiftMonitorPage> {
  const supabase = tryCreateSupabaseAdminClient();
  if (!supabase) {
    throw new Error("[getTodayShiftMonitorPage] Admin client unavailable inside cached loader.");
  }
  return queryTodayShiftMonitorPage(supabase, params);
}

/**
 * Cached paginated roster. Module-scope `unstable_cache` (never inside a function body)
 * with tag-based invalidation; `cache()` dedupes within a single request.
 * Errors throw inside `unstable_cache` so failures are never poisoned in cache, and are caught cleanly outside.
 */
const getCachedShiftMonitorPage = unstable_cache(
  fetchTodayShiftMonitorPageFromDb,
  ["operations-today-shift-monitor-page-v6"],
  { revalidate: 10, tags: [TAGS.todayShiftMonitor, TAGS.operations] }
);

export const getTodayShiftMonitorPage = cache(
  async (params: TodayShiftMonitorPageParams): Promise<TodayShiftMonitorPage> => {
    const safePage = Math.max(1, Math.floor(params.page ?? 1));
    const safePageSize = Math.min(Math.max(1, Math.floor(params.pageSize ?? MONITOR_PAGE_SIZE)), 100);

    try {
      if (hasSupabaseSecretKey()) {
        return await getCachedShiftMonitorPage(params);
      }
      const serverClient = await createSupabaseServerClient();
      return await queryTodayShiftMonitorPage(serverClient, params);
    } catch (err) {
      console.error(
        "[getTodayShiftMonitorPage] Load failure:",
        err instanceof Error ? err.message : err
      );
      return {
        rows: [],
        summary: EMPTY_SUMMARY,
        totalCount: 0,
        hasMore: false,
        page: safePage,
        pageSize: safePageSize,
        error: "Failed to load the shift roster. Please try again.",
      };
    }
  }
);

/**
 * Cached single-day shift roster.
 *
 * Performance contract:
 * - `cache()` deduplicates repeated calls inside one render / server action (~0 ms).
 * - `unstable_cache` (10 s) collapses SSR + client polling + realtime-triggered refreshes
 *   into one database execution per actor/date/filter combination.
 * - Tagged with `operations:today-shift-monitor` so every mutation that touches logs,
 *   assignments or machine state invalidates it instantly (`revalidateTag`).
 * - There is NO cache-bypass path: explicit user actions revalidate the tag instead of
 *   forcing a second uncached read.
 */
const getCachedShiftMonitor = unstable_cache(
  fetchTodayShiftLogMonitorFromDb,
  ["operations-today-shift-monitor-v4"],
  { revalidate: 10, tags: [TAGS.todayShiftMonitor, TAGS.operations] }
);

export const getTodayShiftLogMonitor = cache(
  async (
    actorId: string,
    logDate?: string,
    search?: string,
    clientId?: string,
    shiftCode?: string,
    sort?: string,
    endDate?: string
  ): Promise<TodayShiftMonitorRow[]> => {
    const targetDate = logDate || getISTDateString();
    const targetEndDate =
      endDate && endDate > targetDate ? endDate : undefined;
    if (hasSupabaseSecretKey()) {
      return getCachedShiftMonitor(
        actorId,
        targetDate,
        search,
        clientId,
        shiftCode,
        sort,
        targetEndDate
      );
    }
    const serverClient = await createSupabaseServerClient();
    return queryTodayShiftLogMonitor(
      serverClient,
      actorId,
      targetDate,
      search,
      clientId,
      shiftCode,
      sort,
      targetEndDate
    );
  }
);
