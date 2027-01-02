"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { AlertCircle, Loader2, ShieldAlert } from "lucide-react";
import { useToast, MotionCollapse, useRetainedValue, type DateRange } from "@/components/ui";
import { captureMorphOrigin, type MorphOriginSource } from "@/components/ui/MorphSurface";
import {
  classifyError,
  extractMonitorRowSearchFields,
  getISTDateString,
  getMonitorRangeRowIdentityKey,
} from "@reachinternational/utils";
import { isAdminRole, isManagerOrAbove } from "@reachinternational/permissions";
import type { FlaggedMachineLogReviewsCounts } from "@reachinternational/types";
import {
  activateMachineAction,
  getFlaggedMachineLogReviewsAction,
} from "@/app/actions/operators";
import { useRegisterPageActions } from "@/components/layout/PageActionContext";
import { useMonitorRevalidation } from "@/lib/operations/use-monitor-revalidation";
import { useHybridSearch } from "@/lib/hooks/useHybridSearch";
import { dedupeShiftMonitorRows } from "@/lib/utils/shift-monitor";
import { useMonitorUrlWriter } from "@/lib/operations/use-monitor-url-writer";
import {
  buildMonitorHref,
  isMonitorRange,
  MONITOR_PAGE_SIZE,
  type MonitorStatus,
  type MonitorSort,
  type MonitorUrlState,
} from "@/lib/operations/monitor-state";
import {
  getMonitorRowFlags,
  isSameMonitorRoster,
} from "@/lib/operations/monitor-format";
import {
  buildMonitorClientOptions,
  buildMonitorShiftOptions,
  buildMonitorStatusOptions,
  mergeMonitorMachines,
  type MonitorClientOptionSource,
} from "@/lib/operations/monitor-options";
import type {
  TodayShiftMonitorPage,
  TodayShiftMonitorRow,
} from "@/lib/data/operations/today-shift-monitor";
import type { Machine, User } from "@/lib/types/database";
import { useActiveViewMode } from "@/lib/hooks/useMediaQuery";
import { TodayShiftMonitorKPIStrip } from "./TodayShiftMonitorKPIStrip";
import { MonitorToolbar } from "./monitor/MonitorToolbar";
import { MonitorTable } from "./monitor/MonitorTable";
import { MonitorCards } from "./monitor/MonitorCards";
import { MonitorFooter } from "./monitor/MonitorFooter";
import { MonitorEmptyState } from "./monitor/MonitorEmptyState";
import { MonitorErrorState } from "./monitor/MonitorErrorState";
import {
  MonitorModals,
  type MonitorWarningMachine,
} from "./monitor/MonitorModals";
import {
  applyMonitorActivationPatch,
  applyMonitorAssignPatch,
  applyMonitorEntryPatch,
  type MonitorEntryPatch,
} from "@/lib/operations/monitor-optimistic";
import type { AssignPersonnelSuccessResult } from "@/components/assignments/AssignOperatorDrawer";

export interface TodayShiftMonitorProps {
  user: User;
  userRole?: string;
  machines?: Machine[];
  operators?: User[];
  /** Validated URL state — the single source of truth for date / filters / sort / page. */
  state: MonitorUrlState;
  /** The exact server window for `state` (50 rows) plus the day-wide KPI summary. */
  page: TodayShiftMonitorPage;
  /** Active database clients so the Client filter always includes every client in DB. */
  clients?: MonitorClientOptionSource[];
}

/**
 * Client view for the operations shift monitor.
 *
 * The server owns every read: this component never calls the roster RPC, never filters
 * or sorts in memory, and never writes the URL directly. All intents funnel through
 * `useMonitorUrlWriter`, so `?date=&machine=&client=&shift=&status=&q=&sort=&page=` stays
 * authoritative and Back/Forward restore the exact window. Local `rows` exists only to
 * apply optimistic assign / entry patches until the RSC payload confirms them.
 */
export function TodayShiftMonitorTab({
  user,
  userRole,
  machines = [],
  operators = [],
  state,
  page,
  clients = [],
}: TodayShiftMonitorProps) {
  const { toast } = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const viewMode = useActiveViewMode();
  const renderTableView = viewMode !== "mobile";
  const renderCardView = viewMode !== "desktop";

  const effectiveRole = userRole || user?.role || "";
  const canEnterLog = ["super_admin", "admin", "manager", "supervisor"].includes(effectiveRole);
  const isAdmin = isAdminRole(effectiveRole);
  const canEditEntry = isManagerOrAbove(effectiveRole);
  const isRangeMode = isMonitorRange(state);
  const isDateFiltered = Boolean(state.date || isRangeMode);
  const selectedDate = state.date || getISTDateString();
  const selectedEndDate = isRangeMode ? state.endDate : undefined;
  const [rows, setRows] = useState<TodayShiftMonitorRow[]>(() =>
    dedupeShiftMonitorRows(page.rows, { includeDate: isRangeMode })
  );
  const [clientRecoveredPage, setClientRecoveredPage] = useState<TodayShiftMonitorPage | null>(null);
  const tuple = `${state.date ?? ""}|${state.endDate ?? ""}|${state.client ?? ""}|${state.shift ?? ""}|${state.status}|${state.q}|${state.sort}`;
  const filterScopeKey = `${state.date ?? ""}|${state.endDate ?? ""}|${state.client ?? ""}|${state.shift ?? ""}|${state.status}|${state.sort}`;
  const adoptedRef = useRef({ tuple, scopeKey: filterScopeKey, page: page.page });
  const lastAdoptedPageRowsRef = useRef(page.rows);
  const hasUnfilteredServerDataRef = useRef(!state.q);
  const lastOptimisticEditRef = useRef(0);
  const lastRefreshAtRef = useRef(0);
  const [isRestoringUnfiltered, setIsRestoringUnfiltered] = useState(false);
  const [unfilteredSnapshot, setUnfilteredSnapshot] = useState<{
    scopeKey: string;
    rows: TodayShiftMonitorRow[];
    hasMore: boolean;
  } | null>(
    !state.q
      ? {
          scopeKey: filterScopeKey,
          rows: dedupeShiftMonitorRows(page.rows, { includeDate: isRangeMode }),
          hasMore: page.hasMore,
        }
      : null
  );
  const [restoredPageMeta, setRestoredPageMeta] = useState<{
    scopeKey: string;
    totalCount: number;
    hasMore: boolean;
  } | null>(null);
  const restoreAbortRef = useRef<AbortController | null>(null);
  const [entryRow, setEntryRow] = useState<TodayShiftMonitorRow | null>(null);
  const [isEntryOpen, setIsEntryOpen] = useState(false);
  const [entryOrigin, setEntryOrigin] = useState<MorphOriginSource | null>(null);
  const [entryModalMounted, setEntryModalMounted] = useState(false);
  const [assignModalMounted, setAssignModalMounted] = useState(false);
  const [isAssignOpen, setIsAssignOpen] = useState(false);
  const [assignMachineId, setAssignMachineId] = useState<string | undefined>();
  const [assignTargetDate, setAssignTargetDate] = useState<string | undefined>();
  const [assignOrigin, setAssignOrigin] = useState<MorphOriginSource | null>(null);
  const [exportModalMounted, setExportModalMounted] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [exportOrigin, setExportOrigin] = useState<MorphOriginSource | null>(null);
  const [warningMachine, setWarningMachine] = useState<MonitorWarningMachine | null>(null);
  const [isWarningOpen, setIsWarningOpen] = useState(false);
  const [warningOrigin, setWarningOrigin] = useState<MorphOriginSource | null>(null);
  const [reviewModalMounted, setReviewModalMounted] = useState(false);
  const [isReviewOpen, setIsReviewOpen] = useState(false);
  const [reviewOrigin, setReviewOrigin] = useState<MorphOriginSource | null>(null);
  const [reviewMachineId, setReviewMachineId] = useState<string | null>(null);
  const [reviewMachineCode, setReviewMachineCode] = useState<string | null>(null);
  const [reviewHighlightLogId, setReviewHighlightLogId] = useState<string | null>(null);
  const [crossDateFlaggedCount, setCrossDateFlaggedCount] = useState<number | null>(null);

  // Adopt the RSC payload: same page replaces, the next page appends (Load more), any
  // other jump (deep link / Back) resets to that server window.
  // Never overwrite optimistic/API-restored rows simply because client-side `replaceState`
  // mutated `?q=` without delivering a fresh server `page.rows` payload.
  useEffect(() => {
    setClientRecoveredPage(null);
    const previous = adoptedRef.current;
    const pageRowsChanged = lastAdoptedPageRowsRef.current !== page.rows;
    adoptedRef.current = { tuple, scopeKey: filterScopeKey, page: page.page };
    lastAdoptedPageRowsRef.current = page.rows;
    if (!pageRowsChanged && previous.scopeKey === filterScopeKey && page.page === previous.page) {
      return;
    }
    if (pageRowsChanged) {
      hasUnfilteredServerDataRef.current = !state.q;
    }
    lastRefreshAtRef.current = Date.now();
    if (tuple !== previous.tuple || page.page !== previous.page + 1) {
      setRows(dedupeShiftMonitorRows(page.rows, { includeDate: isRangeMode }));
      return;
    }
    if (page.page === previous.page) {
      if (Date.now() - lastOptimisticEditRef.current < 1_200) return;
      setRows((prev) => {
        const next = dedupeShiftMonitorRows(page.rows, { includeDate: isRangeMode });
        return isSameMonitorRoster(prev, next) ? prev : next;
      });
      return;
    }
    setRows((prev) => dedupeShiftMonitorRows([...prev, ...page.rows], { includeDate: isRangeMode }));
  }, [tuple, filterScopeKey, isRangeMode, state.q, page.page, page.rows]);

  useMonitorRevalidation(lastOptimisticEditRef, lastRefreshAtRef);

  // Remember the complete unfiltered window when available so 0ms instant search never
  // needs a redundant server query for small/medium daily rosters and preserves filter options.
  useEffect(() => {
    if (!state.q && hasUnfilteredServerDataRef.current) {
      const nextHasMore = rows.length < page.totalCount;
      setUnfilteredSnapshot((prev) => {
        if (
          prev &&
          prev.scopeKey === filterScopeKey &&
          prev.hasMore === nextHasMore &&
          isSameMonitorRoster(prev.rows, rows)
        ) {
          return prev;
        }
        return {
          scopeKey: filterScopeKey,
          rows,
          hasMore: nextHasMore,
        };
      });
    }
  }, [state.q, filterScopeKey, rows, page.totalCount]);

  const baseSnapshot =
    unfilteredSnapshot?.scopeKey === filterScopeKey ? unfilteredSnapshot : null;
  const effectivePageTotalCount =
    restoredPageMeta?.scopeKey === filterScopeKey
      ? restoredPageMeta.totalCount
      : (clientRecoveredPage?.totalCount ?? page.totalCount);
  const effectiveHasMore =
    restoredPageMeta?.scopeKey === filterScopeKey
      ? restoredPageMeta.hasMore
      : (clientRecoveredPage?.hasMore ?? page.hasMore);
  const activeSummary = clientRecoveredPage?.summary ?? page.summary;
  const activeError = clientRecoveredPage ? clientRecoveredPage.error : page.error;
  const inlineRosterError = activeError && rows.length > 0 ? activeError : null;
  const retainedInlineRosterError = useRetainedValue(inlineRosterError);

  const isRosterCompleteLocally = Boolean(baseSnapshot && !baseSnapshot.hasMore);

  const handleRetryRoster = useCallback(async () => {
    try {
      const href = buildMonitorHref("/api/operations/monitor", state, {});
      const sep = href.includes("?") ? "&" : "?";
      const response = await fetch(`${href}${sep}pageSize=${MONITOR_PAGE_SIZE}`, {
        credentials: "same-origin",
        headers: { Accept: "application/json" },
        cache: "no-store",
      });
      if (!response.ok) {
        throw new Error(`Roster reload failed (${response.status})`);
      }
      const json = (await response.json()) as { page?: TodayShiftMonitorPage };
      if (json?.page && !json.page.error) {
        const recovered = {
          ...json.page,
          rows: dedupeShiftMonitorRows(json.page.rows ?? [], { includeDate: isRangeMode }),
        };
        setClientRecoveredPage(recovered);
        setRows(recovered.rows);
        router.refresh();
        return;
      }
      if (json?.page?.error) {
        toast("error", "Retry failed", json.page.error);
        return;
      }
    } catch (err) {
      const info = classifyError(err);
      toast("error", info.title, info.message);
      return;
    }
    router.refresh();
  }, [state, router, toast, isRangeMode]);

  useEffect(() => {
    return () => {
      if (restoreAbortRef.current) restoreAbortRef.current.abort();
    };
  }, []);

  const fetchMonitorSearchApi = useCallback(
    async (query: string, signal: AbortSignal) => {
      const targetState: MonitorUrlState = { ...state, q: query, page: 1 };
      const href = buildMonitorHref("/api/operations/monitor", targetState, {
        q: query,
        page: 1,
      });
      const sep = href.includes("?") ? "&" : "?";
      const response = await fetch(`${href}${sep}pageSize=${MONITOR_PAGE_SIZE}`, {
        signal,
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) {
        throw new Error(`Search failed (${response.status})`);
      }
      const json = (await response.json()) as { page?: TodayShiftMonitorPage };
      const nextRows = dedupeShiftMonitorRows(json?.page?.rows ?? [], { includeDate: isRangeMode });
      return {
        items: nextRows,
        totalCount: json?.page?.totalCount ?? nextRows.length,
        hasMore: Boolean(json?.page?.hasMore),
      };
    },
    [state, isRangeMode]
  );

  const handleSearchUrlSync = useCallback(
    (rawQuery: string) => {
      if (typeof window === "undefined") return;
      const trimmed = rawQuery.trim();
      const nextHref = buildMonitorHref(pathname, { ...state, page: 1 }, { q: trimmed, page: 1 });
      if (`${window.location.pathname}${window.location.search}` !== nextHref) {
        window.history.replaceState(null, "", nextHref);
      }

      // If page originally SSR-loaded under ?q=..., restoring to "" needs the unfiltered window
      if (!trimmed && !baseSnapshot) {
        if (restoreAbortRef.current) restoreAbortRef.current.abort();
        const controller = new AbortController();
        restoreAbortRef.current = controller;
        setIsRestoringUnfiltered(true);
        void fetchMonitorSearchApi("", controller.signal)
          .then((res) => {
            if (controller.signal.aborted) return;
            hasUnfilteredServerDataRef.current = true;
            setRows(res.items);
            setUnfilteredSnapshot({
              scopeKey: filterScopeKey,
              rows: res.items,
              hasMore: res.hasMore,
            });
            setRestoredPageMeta({
              scopeKey: filterScopeKey,
              totalCount: res.totalCount,
              hasMore: res.hasMore,
            });
          })
          .catch(() => {
            // Abort / network transient ignored; router refresh remains intact
          })
          .finally(() => {
            if (!controller.signal.aborted) {
              setIsRestoringUnfiltered(false);
            }
          });
      }
    },
    [pathname, state, baseSnapshot, fetchMonitorSearchApi, filterScopeKey]
  );

  const getMonitorRowId = useCallback(
    (row: TodayShiftMonitorRow) => getMonitorRangeRowIdentityKey(row),
    []
  );

  const hybrid = useHybridSearch<TodayShiftMonitorRow>({
    baseItems: baseSnapshot ? baseSnapshot.rows : rows,
    cachedPool: rows,
    extractSearchFields: extractMonitorRowSearchFields,
    getId: getMonitorRowId,
    initialQuery: state.q,
    skipServerWhenComplete: isRosterCompleteLocally,
    fetchServerSearch: fetchMonitorSearchApi,
    onDebouncedCommit: handleSearchUrlSync,
    filterKey: filterScopeKey,
  });

  const inlineSearchError = hybrid.searchError && !activeError ? hybrid.searchError : null;
  const retainedInlineSearchError = useRetainedValue(inlineSearchError);

  useEffect(() => {
    hybrid.syncExternalQuery(state.q);
  }, [state.q, hybrid.syncExternalQuery]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handlePopState = () => {
      const params = new URLSearchParams(window.location.search);
      hybrid.syncExternalQuery(params.get("q") || "");
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [hybrid.syncExternalQuery]);

  const effectiveWriterState = useMemo<MonitorUrlState>(
    () => ({ ...state, q: hybrid.searchQuery.trim() }),
    [state, hybrid.searchQuery]
  );
  const { write, isPending } = useMonitorUrlWriter(effectiveWriterState);

  const displayedRows = hybrid.displayItems;
  const displayedTotalCount = hybrid.isSearchActive
    ? isRosterCompleteLocally
      ? displayedRows.length
      : hybrid.isShowingServerResults && hybrid.serverTotalCount !== null
        ? hybrid.serverTotalCount
        : displayedRows.length
    : effectivePageTotalCount;

  const handleDateChange = useCallback(
    (newDate: string) => {
      write({
        date: newDate === getISTDateString() ? undefined : newDate,
        endDate: undefined,
        page: 1,
      });
    },
    [write]
  );
  const handleRangeChange = useCallback(
    (range: DateRange) => {
      const todayStr = getISTDateString();
      if (!range.startDate || !range.endDate) {
        write({ date: undefined, endDate: undefined, page: 1 });
        return;
      }
      if (range.startDate === range.endDate) {
        write({
          date: range.startDate === todayStr ? undefined : range.startDate,
          endDate: undefined,
          page: 1,
        });
        return;
      }
      write({
        date: range.startDate,
        endDate: range.endDate,
        page: 1,
      });
    },
    [write]
  );
  const handleStatusChange = useCallback(
    (value: string) => write({ status: value as MonitorStatus, page: 1 }),
    [write]
  );
  const handleClientChange = useCallback(
    (value: string) => write({ client: value === "all" ? undefined : value, page: 1 }),
    [write]
  );
  const handleShiftChange = useCallback(
    (value: string) => write({ shift: value === "all" ? undefined : value, page: 1 }),
    [write]
  );
  const handleSortChange = useCallback(
    (sort: MonitorSort) => write({ sort, page: 1 }),
    [write]
  );
  const handleResetFilters = useCallback(() => {
    hybrid.resetSearch();
    write({
      date: undefined,
      endDate: undefined,
      machine: undefined,
      client: undefined,
      shift: undefined,
      status: "all",
      q: "",
      sort: "time_asc",
      page: 1,
    });
  }, [hybrid, write]);
  const handleLoadMore = useCallback(() => {
    if (!page.hasMore || isPending) return;
    write({ page: page.page + 1 });
  }, [page.hasMore, page.page, isPending, write]);

  const optionSourceRows = baseSnapshot ? baseSnapshot.rows : rows;
  const clientOptions = useMemo(
    () => buildMonitorClientOptions(optionSourceRows, clients),
    [optionSourceRows, clients]
  );
  const shiftOptions = useMemo(() => buildMonitorShiftOptions(optionSourceRows), [optionSourceRows]);
  const statusOptions = useMemo(() => buildMonitorStatusOptions(page.summary), [page.summary]);
  const combinedMachines = useMemo(() => mergeMonitorMachines(machines, rows), [machines, rows]);

  const activeFilterCount =
    (state.status !== "all" ? 1 : 0) +
    (isDateFiltered ? 1 : 0) +
    (state.client ? 1 : 0) +
    (state.shift ? 1 : 0);

  const handleAssignOperator = useCallback(
    (machineId?: string, origin?: MorphOriginSource | null, rowDate?: string) => {
      setAssignOrigin(origin ?? null);
      setAssignMachineId(machineId);
      setAssignTargetDate(rowDate);
      setAssignModalMounted(true);
      setIsAssignOpen(true);
    },
    []
  );

  const handleInitiateAssign = useCallback(
    (rowOrMachineId: TodayShiftMonitorRow | string, origin?: MorphOriginSource | null) => {
      const targetRow =
        typeof rowOrMachineId === "string"
          ? rows.find((row) => row.machine_id === rowOrMachineId)
          : rowOrMachineId;
      if (targetRow) {
        const flags = getMonitorRowFlags(targetRow);
        if (flags.isBreakdown || flags.isMaintenance) {
          setWarningOrigin(origin ?? null);
          setWarningMachine({
            id: targetRow.machine_id,
            code: targetRow.machine_code,
            serialNumber: targetRow.machine_serial_number,
            model: targetRow.machine_model,
            healthStatus: targetRow.machine_health_status,
            status: targetRow.machine_status,
            clientName: targetRow.client_name,
          });
          setIsWarningOpen(true);
          return;
        }
      }
      handleAssignOperator(
        typeof rowOrMachineId === "string" ? rowOrMachineId : rowOrMachineId.machine_id,
        origin,
        targetRow?.log_date || undefined
      );
    },
    [rows, handleAssignOperator]
  );

  const handleEnterLog = useCallback(
    (row: TodayShiftMonitorRow, origin?: MorphOriginSource | null) => {
      setEntryOrigin(origin ?? null);
      setEntryModalMounted(true);
      setEntryRow(row);
      setIsEntryOpen(true);
    },
    []
  );

  const handleAddShift = useCallback(
    (row: TodayShiftMonitorRow, origin?: MorphOriginSource | null) => {
      setEntryOrigin(origin ?? null);
      setEntryModalMounted(true);
      setEntryRow({
        ...row,
        status: "pending",
        log_id: null,
        hour_log_id: null,
        shift_code: null,
      });
      setIsEntryOpen(true);
    },
    []
  );

  const refreshGlobalFlaggedCount = useCallback(async () => {
    if (!canEnterLog) return;
    try {
      const res = await getFlaggedMachineLogReviewsAction({ status: "flagged", limit: 1 });
      if (res.success && res.data?.counts) {
        setCrossDateFlaggedCount(res.data.counts.flagged);
      }
    } catch {
      // Non-blocking header counter refresh
    }
  }, [canEnterLog]);

  useEffect(() => {
    void refreshGlobalFlaggedCount();
  }, [refreshGlobalFlaggedCount, tuple]);

  const handleOpenFlaggedReviews = useCallback(
    (row?: TodayShiftMonitorRow | null, origin?: MorphOriginSource | null) => {
      setReviewOrigin(origin ?? null);
      setReviewMachineId(row?.machine_id ?? null);
      setReviewMachineCode(row?.machine_code ?? null);
      setReviewHighlightLogId(row?.log_id ?? null);
      setReviewModalMounted(true);
      setIsReviewOpen(true);
    },
    []
  );

  const handleReviewCountsChange = useCallback(
    (nextCounts: FlaggedMachineLogReviewsCounts) => {
      setCrossDateFlaggedCount(nextCounts.flagged);
      router.refresh();
    },
    [router]
  );

  const handleEditShiftFromReview = useCallback(
    (row: TodayShiftMonitorRow) => {
      setIsReviewOpen(false);
      handleEnterLog(row, null);
    },
    [handleEnterLog]
  );

  const handleEntrySuccess = useCallback(
    (entryData?: MonitorEntryPatch) => {
      if (entryData) {
        lastOptimisticEditRef.current = Date.now();
        setRows((prev) => applyMonitorEntryPatch(prev, entryData, user));
      }
      void refreshGlobalFlaggedCount();
      router.refresh();
    },
    [router, user, refreshGlobalFlaggedCount]
  );

  const handleAssignSuccess = useCallback(
    (result?: AssignPersonnelSuccessResult) => {
      if (!result?.machineId) return;
      const savedDate = result.assignmentDate || getISTDateString();
      const inRange =
        isRangeMode && selectedEndDate
          ? savedDate >= selectedDate && savedDate <= selectedEndDate
          : savedDate === selectedDate;
      if (!inRange) return;
      lastOptimisticEditRef.current = Date.now();
      setRows((prevRows) => {
        if (!isRangeMode) {
          return applyMonitorAssignPatch(prevRows, result.machineId!, result.operators || []);
        }
        return prevRows.map((row) =>
          row.log_date === savedDate
            ? applyMonitorAssignPatch([row], result.machineId!, result.operators || [])[0] ?? row
            : row
        );
      });
      router.refresh();
    },
    [router, selectedDate, isRangeMode, selectedEndDate]
  );

  const handleConfirmActiveAndAssign = useCallback(
    async (machineId: string) => {
      try {
        const result = await activateMachineAction(machineId);
        if (!result.success) {
          const info = classifyError(result.error || "Failed to set machine to active.");
          toast("error", "Activation Failed", info.message);
          return;
        }
        toast(
          "success",
          "Machine Activated",
          `Machine ${warningMachine?.code || ""} has been set to Active.`
        );
        lastOptimisticEditRef.current = Date.now();
        setRows((prev) => applyMonitorActivationPatch(prev, machineId));
        setIsWarningOpen(false);
        handleAssignOperator(machineId, warningOrigin);
        router.refresh();
      } catch (error) {
        const info = classifyError(error);
        toast("error", "Activation Error", info.message);
      }
    },
    [warningMachine, toast, handleAssignOperator, router]
  );

  const openExportModal = useCallback(
    (origin?: MorphOriginSource | null) => {
      if (rows.length === 0) {
        toast("info", "No Data", "No shifts to export for this date.");
        return;
      }
      setExportOrigin(origin ?? null);
      setExportModalMounted(true);
      setIsExportOpen(true);
    },
    [rows.length, toast]
  );

  useEffect(() => {
    const openExport = (event: Event) => {
      event.preventDefault();
      const origin =
        (event as CustomEvent<{ origin?: MorphOriginSource | null }>).detail
          ?.origin ?? null;
      openExportModal(origin);
    };
    const events = ["reach:export-print", "reach:quick-print", "reach:quick-export-excel", "reach:quick-export"];
    events.forEach((name) => window.addEventListener(name, openExport));

    const pendingIntent = (
      window as Window & {
        __reachPendingExportIntent?: {
          origin: MorphOriginSource | null;
          ts: number;
        } | null;
      }
    ).__reachPendingExportIntent;
    if (pendingIntent && Date.now() - pendingIntent.ts < 2500) {
      (
        window as Window & {
          __reachPendingExportIntent?: {
            origin: MorphOriginSource | null;
            ts: number;
          } | null;
        }
      ).__reachPendingExportIntent = null;
      openExportModal(pendingIntent.origin ?? null);
    }

    return () => events.forEach((name) => window.removeEventListener(name, openExport));
  }, [openExportModal]);

  useEffect(() => {
    const consumePending = (detail?: { machineId?: string; origin?: MorphOriginSource | null }) => {
      if (typeof window !== "undefined") {
        delete (window as unknown as { __reachPendingQuickAssign?: unknown })
          .__reachPendingQuickAssign;
      }
      handleInitiateAssign(detail?.machineId || "", detail?.origin);
    };
    const handleQuickAssign = (event: Event) => {
      const detail = (
        event as CustomEvent<{ machineId?: string; origin?: MorphOriginSource | null }>
      ).detail;
      consumePending(detail);
    };
    window.addEventListener("reach:quick-assign", handleQuickAssign);
    const pending = (
      window as unknown as {
        __reachPendingQuickAssign?: { machineId?: string; origin?: MorphOriginSource | null };
      }
    ).__reachPendingQuickAssign;
    if (pending) {
      consumePending(pending);
    }
    return () => window.removeEventListener("reach:quick-assign", handleQuickAssign);
  }, [handleInitiateAssign]);

  useRegisterPageActions(
    useMemo(
      () => ({
        onQuickAssign: (origin) => handleAssignOperator(undefined, origin),
        onPrint: (origin) => openExportModal(origin),
        onExportExcel: (origin) => openExportModal(origin),
        onExportCSV: (origin) => openExportModal(origin),
      }),
      [openExportModal, handleAssignOperator]
    )
  );

  const pendingFlaggedTotal =
    crossDateFlaggedCount ?? activeSummary.flagged ?? 0;

  return (
    <div className="space-y-4">
      <TodayShiftMonitorKPIStrip
        summary={activeSummary}
        activeStatus={state.status}
        onSelectStatus={handleStatusChange}
      />

      {canEnterLog && (
        <div
          data-testid="flagged-reviews-banner"
          className={`flex flex-wrap items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs transition-colors min-w-0 max-w-full overflow-hidden ${
            pendingFlaggedTotal > 0
              ? "border-amber-500/35 bg-amber-500/[0.08] text-amber-900 dark:text-amber-200"
              : "border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] text-muted-foreground"
          }`}
        >
          <div className="flex items-start sm:items-center gap-2 min-w-0 flex-1 basis-[220px] max-w-full">
            <ShieldAlert
              size={14}
              className={
                pendingFlaggedTotal > 0
                  ? "shrink-0 mt-0.5 sm:mt-0 text-amber-600 dark:text-amber-400"
                  : "shrink-0 mt-0.5 sm:mt-0 text-muted-foreground"
              }
            />
            <span className="font-medium leading-snug break-words min-w-0">
              {pendingFlaggedTotal > 0
                ? `${pendingFlaggedTotal} flagged HMR shift ${pendingFlaggedTotal === 1 ? "entry needs" : "entries need"} supervisor review (all dates)`
                : "HMR Continuity & Shift Review Queue (all dates clear)"}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
            {(activeSummary.flagged ?? 0) > 0 && state.status !== "flagged" && (
              <button
                type="button"
                onClick={() => handleStatusChange("flagged")}
                className="inline-flex items-center min-h-[36px] max-w-full px-2.5 rounded-lg border border-amber-500/35 bg-amber-500/12 text-[11px] font-semibold text-amber-900 dark:text-amber-200 hover:bg-amber-500/20 cursor-pointer transition-colors"
              >
                Filter Date Flagged ({activeSummary.flagged})
              </button>
            )}
            <button
              type="button"
              data-testid="btn-open-flagged-reviews"
              onClick={(e) => handleOpenFlaggedReviews(null, captureMorphOrigin(e))}
              className={`inline-flex items-center gap-1.5 min-h-[36px] max-w-full px-3 rounded-lg text-[11px] font-semibold border cursor-pointer transition-colors ${
                pendingFlaggedTotal > 0
                  ? "border-amber-600/40 bg-[var(--color-canvas)] text-[var(--color-ink)] hover:bg-[var(--color-canvas-elevated)] shadow-2xs"
                  : "border-[var(--color-hairline)] bg-[var(--color-canvas)] text-[var(--color-ink)] hover:bg-[var(--color-canvas-elevated)]"
              }`}
            >
              <span>Review Flagged Logs</span>
              {pendingFlaggedTotal > 0 && (
                <span className="inline-flex items-center justify-center rounded-full bg-amber-500/20 px-1.5 py-0.2 font-mono text-[10px] font-bold text-amber-800 dark:text-amber-200 tabular-nums">
                  {pendingFlaggedTotal}
                </span>
              )}
            </button>
          </div>
        </div>
      )}

      <div>
        <MonitorToolbar
          state={effectiveWriterState}
          searchQuery={hybrid.searchQuery}
          statusOptions={statusOptions}
          clientOptions={clientOptions}
          shiftOptions={shiftOptions}
          activeFilterCount={activeFilterCount}
          isPending={isPending || hybrid.isSyncing || isRestoringUnfiltered}
          searchStatusHint={
            hybrid.isSearchActive && !hybrid.isAwaitingServerFirstHit
              ? `${displayedTotalCount} match${displayedTotalCount === 1 ? "" : "es"}`
              : undefined
          }
          onDateChange={handleDateChange}
          onRangeChange={handleRangeChange}
          onStatusChange={handleStatusChange}
          onClientChange={handleClientChange}
          onShiftChange={handleShiftChange}
          onSearchChange={hybrid.setSearchQuery}
          onSubmitSearch={() => hybrid.flushSearch()}
          onResetFilters={handleResetFilters}
        />

        <MotionCollapse open={Boolean(inlineRosterError)} innerClassName="pt-4">
          {retainedInlineRosterError && (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg border border-rose-500/20 bg-rose-500/5 text-xs text-rose-600 dark:text-rose-400"
            >
              <div className="flex items-center gap-2 min-w-0">
                <AlertCircle size={14} className="shrink-0" />
                <span className="truncate">{retainedInlineRosterError}</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  void handleRetryRoster();
                }}
                className="font-semibold underline hover:no-underline cursor-pointer text-xs shrink-0"
              >
                Retry
              </button>
            </div>
          )}
        </MotionCollapse>

        <MotionCollapse open={Boolean(inlineSearchError)} innerClassName="pt-4">
          {retainedInlineSearchError && (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg border border-rose-500/20 bg-rose-500/5 text-xs text-rose-600 dark:text-rose-400"
            >
              <div className="flex items-center gap-2 min-w-0">
                <AlertCircle size={14} className="shrink-0" />
                <span className="truncate">{retainedInlineSearchError}</span>
              </div>
              <button
                type="button"
                onClick={hybrid.retrySearch}
                className="font-semibold underline hover:no-underline cursor-pointer text-xs shrink-0"
              >
                Retry Search
              </button>
            </div>
          )}
        </MotionCollapse>
      </div>

      {activeError && rows.length === 0 ? (
        <MonitorErrorState error={activeError} onRetry={handleRetryRoster} />
      ) : hybrid.isAwaitingServerFirstHit ? (
        <div
          aria-live="polite"
          className="flex items-center justify-center gap-2 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] py-10 px-4 text-xs font-medium text-[var(--color-mute)]"
        >
          <Loader2 size={15} className="animate-spin text-[var(--color-ink)]" />
          <span>Searching all shift assignments for &ldquo;{hybrid.searchQuery.trim()}&rdquo;...</span>
        </div>
      ) : displayedRows.length === 0 ? (
        <MonitorEmptyState
          isDateFiltered={isDateFiltered}
          selectedDate={selectedDate}
          endDate={selectedEndDate}
          searchQuery={hybrid.searchQuery}
          hasActiveFilters={activeFilterCount > 0}
          onClearSearch={hybrid.resetSearch}
          onResetFilters={handleResetFilters}
          onReturnToToday={() => write({ date: undefined, endDate: undefined, page: 1 })}
          onAssign={(origin) => handleAssignOperator(undefined, origin)}
        />
      ) : (
        <>
          {renderTableView && (
            <MonitorTable
              rows={displayedRows}
              searchQuery={hybrid.searchQuery}
              canEnterLog={canEnterLog}
              isAdmin={isAdmin}
              canEditEntry={canEditEntry}
              operators={operators}
              selectedDate={state.date}
              isRangeMode={isRangeMode}
              sort={state.sort}
              isPending={isPending}
              onSortChange={handleSortChange}
              onInitiateAssign={handleInitiateAssign}
              onEnterLog={handleEnterLog}
              onAddShift={handleAddShift}
              onReviewFlag={handleOpenFlaggedReviews}
            />
          )}
          {renderCardView && (
            <MonitorCards
              rows={displayedRows}
              searchQuery={hybrid.searchQuery}
              canEnterLog={canEnterLog}
              isAdmin={isAdmin}
              canEditEntry={canEditEntry}
              operators={operators}
              selectedDate={state.date}
              isRangeMode={isRangeMode}
              isPending={isPending}
              onInitiateAssign={handleInitiateAssign}
              onEnterLog={handleEnterLog}
              onAddShift={handleAddShift}
              onReviewFlag={handleOpenFlaggedReviews}
            />
          )}
          <MonitorFooter
            shownEnd={displayedRows.length}
            totalCount={displayedTotalCount}
            hasMore={!hybrid.isSearchActive && effectiveHasMore}
            isPending={isPending}
            onLoadMore={handleLoadMore}
          />
        </>
      )}

      <MonitorModals
        user={user}
        userRole={effectiveRole}
        canEnterLog={canEnterLog}
        selectedDate={selectedDate}
        endDate={selectedEndDate}
        assignTargetDate={assignTargetDate}
        machines={combinedMachines}
        operators={operators}
        rows={rows}
        entryRow={entryRow}
        entryOpen={isEntryOpen}
        entryOrigin={entryOrigin}
        entryModalMounted={entryModalMounted}
        onCloseEntry={() => setIsEntryOpen(false)}
        onEntrySuccess={handleEntrySuccess}
        assignModalMounted={assignModalMounted}
        isAssignOpen={isAssignOpen}
        assignMachineId={assignMachineId}
        assignOrigin={assignOrigin}
        onCloseAssign={() => {
          setIsAssignOpen(false);
          setAssignMachineId(undefined);
          setAssignTargetDate(undefined);
        }}
        onAssignSuccess={handleAssignSuccess}
        warningMachine={warningMachine}
        isWarningOpen={isWarningOpen}
        warningOrigin={warningOrigin}
        onCloseWarning={() => {
          setIsWarningOpen(false);
        }}
        onConfirmActiveAndAssign={handleConfirmActiveAndAssign}
        exportModalMounted={exportModalMounted}
        isExportOpen={isExportOpen}
        exportOrigin={exportOrigin}
        onCloseExport={() => setIsExportOpen(false)}
        reviewModalMounted={reviewModalMounted}
        isReviewOpen={isReviewOpen}
        reviewOrigin={reviewOrigin}
        reviewMachineId={reviewMachineId}
        reviewMachineCode={reviewMachineCode}
        reviewHighlightLogId={reviewHighlightLogId}
        canEditEntry={canEditEntry}
        onCloseReview={() => setIsReviewOpen(false)}
        onClearReviewMachine={() => {
          setReviewMachineId(null);
          setReviewMachineCode(null);
          setReviewHighlightLogId(null);
        }}
        onEditShiftFromReview={handleEditShiftFromReview}
        onReviewCountsChange={handleReviewCountsChange}
      />
    </div>
  );
}
