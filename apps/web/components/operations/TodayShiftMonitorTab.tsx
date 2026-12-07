"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle } from "lucide-react";
import { useToast } from "@/components/ui";
import { classifyError, getISTDateString } from "@reachinternational/utils";
import { isAdminRole } from "@reachinternational/permissions";
import { activateMachineAction } from "@/app/actions/operators";
import { useRegisterPageActions } from "@/components/layout/PageActionContext";
import { useMonitorRevalidation } from "@/lib/operations/use-monitor-revalidation";
import { dedupeShiftMonitorRows } from "@/lib/utils/shift-monitor";
import { useMonitorUrlWriter } from "@/lib/operations/use-monitor-url-writer";
import {
  getMonitorRowFlags,
  isSameMonitorRoster,
} from "@/lib/operations/monitor-format";
import {
  buildMonitorClientOptions,
  buildMonitorShiftOptions,
  buildMonitorStatusOptions,
  mergeMonitorMachines,
} from "@/lib/operations/monitor-options";
import type {
  MonitorStatus,
  MonitorSort,
  MonitorUrlState,
} from "@/lib/operations/monitor-state";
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
import type { AssignPersonnelSuccessResult } from "./modals/AssignOperatorModal";

export interface TodayShiftMonitorProps {
  user: User;
  userRole?: string;
  machines?: Machine[];
  operators?: User[];
  /** Validated URL state — the single source of truth for date / filters / sort / page. */
  state: MonitorUrlState;
  /** The exact server window for `state` (50 rows) plus the day-wide KPI summary. */
  page: TodayShiftMonitorPage;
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
}: TodayShiftMonitorProps) {
  const { toast } = useToast();
  const router = useRouter();
  const { write, isPending } = useMonitorUrlWriter(state);
  const viewMode = useActiveViewMode();
  const renderTableView = viewMode !== "mobile";
  const renderCardView = viewMode !== "desktop";

  const effectiveRole = userRole || user?.role || "";
  const canEnterLog = ["super_admin", "admin", "manager", "supervisor"].includes(effectiveRole);
  const isAdmin = isAdminRole(effectiveRole);
  const isDateFiltered = Boolean(state.date);
  const selectedDate = state.date || getISTDateString();
  const [rows, setRows] = useState<TodayShiftMonitorRow[]>(() =>
    dedupeShiftMonitorRows(page.rows)
  );
  const tuple = `${state.date ?? ""}|${state.client ?? ""}|${state.shift ?? ""}|${state.status}|${state.q}|${state.sort}`;
  const adoptedRef = useRef({ tuple, page: page.page });
  const lastOptimisticEditRef = useRef(0);
  const lastRefreshAtRef = useRef(0);
  const [entryRow, setEntryRow] = useState<TodayShiftMonitorRow | null>(null);
  const [entryModalMounted, setEntryModalMounted] = useState(false);
  const [assignModalMounted, setAssignModalMounted] = useState(false);
  const [isAssignOpen, setIsAssignOpen] = useState(false);
  const [assignMachineId, setAssignMachineId] = useState<string | undefined>();
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [warningMachine, setWarningMachine] = useState<MonitorWarningMachine | null>(null);
  const [isWarningOpen, setIsWarningOpen] = useState(false);

  // Adopt the RSC payload: same page replaces, the next page appends (Load more), any
  // other jump (deep link / Back) resets to that server window.
  useEffect(() => {
    const previous = adoptedRef.current;
    adoptedRef.current = { tuple, page: page.page };
    lastRefreshAtRef.current = Date.now();
    if (tuple !== previous.tuple || page.page !== previous.page + 1) {
      setRows(dedupeShiftMonitorRows(page.rows));
      return;
    }
    if (page.page === previous.page) {
      if (Date.now() - lastOptimisticEditRef.current < 1_200) return;
      setRows((prev) => {
        const next = dedupeShiftMonitorRows(page.rows);
        return isSameMonitorRoster(prev, next) ? prev : next;
      });
      return;
    }
    setRows((prev) => dedupeShiftMonitorRows([...prev, ...page.rows]));
  }, [tuple, page.page, page.rows]);

  useMonitorRevalidation(lastOptimisticEditRef, lastRefreshAtRef);

  const handleDateChange = useCallback(
    (newDate: string) => {
      write({ date: newDate === getISTDateString() ? undefined : newDate, page: 1 });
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
  const handleSearchChange = useCallback(
    (value: string) => write({ q: value, page: 1 }, { replace: true }),
    [write]
  );
  const handleSortChange = useCallback(
    (sort: MonitorSort) => write({ sort, page: 1 }),
    [write]
  );
  const handleResetFilters = useCallback(
    () =>
      write({
        date: undefined,
        machine: undefined,
        client: undefined,
        shift: undefined,
        status: "all",
        q: "",
        sort: "time_asc",
        page: 1,
      }),
    [write]
  );
  const handleLoadMore = useCallback(() => {
    if (!page.hasMore || isPending) return;
    write({ page: page.page + 1 });
  }, [page.hasMore, page.page, isPending, write]);

  const clientOptions = useMemo(() => buildMonitorClientOptions(rows), [rows]);
  const shiftOptions = useMemo(() => buildMonitorShiftOptions(rows), [rows]);
  const statusOptions = useMemo(() => buildMonitorStatusOptions(page.summary), [page.summary]);
  const combinedMachines = useMemo(() => mergeMonitorMachines(machines, rows), [machines, rows]);

  const activeFilterCount =
    (state.status !== "all" ? 1 : 0) +
    (isDateFiltered ? 1 : 0) +
    (state.client ? 1 : 0) +
    (state.shift ? 1 : 0);

  const handleAssignOperator = useCallback((machineId?: string) => {
    setAssignMachineId(machineId);
    setAssignModalMounted(true);
    setIsAssignOpen(true);
  }, []);

  const handleInitiateAssign = useCallback(
    (rowOrMachineId: TodayShiftMonitorRow | string) => {
      const targetRow =
        typeof rowOrMachineId === "string"
          ? rows.find((row) => row.machine_id === rowOrMachineId)
          : rowOrMachineId;
      if (targetRow) {
        const flags = getMonitorRowFlags(targetRow);
        if (flags.isBreakdown || flags.isMaintenance) {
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
        typeof rowOrMachineId === "string" ? rowOrMachineId : rowOrMachineId.machine_id
      );
    },
    [rows, handleAssignOperator]
  );

  const handleEnterLog = useCallback((row: TodayShiftMonitorRow) => {
    setEntryModalMounted(true);
    setEntryRow(row);
  }, []);

  const handleEntrySuccess = useCallback(
    (entryData?: MonitorEntryPatch) => {
      if (entryData) {
        lastOptimisticEditRef.current = Date.now();
        setRows((prev) => applyMonitorEntryPatch(prev, entryData, user));
      }
      router.refresh();
    },
    [router, user]
  );

  const handleAssignSuccess = useCallback(
    (result?: AssignPersonnelSuccessResult) => {
      if (!result?.machineId) return;
      const savedDate = result.assignmentDate || getISTDateString();
      if (savedDate !== selectedDate) return;
      lastOptimisticEditRef.current = Date.now();
      setRows((prevRows) =>
        applyMonitorAssignPatch(prevRows, result.machineId!, result.operators || [])
      );
      router.refresh();
    },
    [router, selectedDate]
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
        setWarningMachine(null);
        handleAssignOperator(machineId);
        router.refresh();
      } catch (error) {
        const info = classifyError(error);
        toast("error", "Activation Error", info.message);
      }
    },
    [warningMachine, toast, handleAssignOperator, router]
  );

  useEffect(() => {
    const openExport = (event: Event) => {
      event.preventDefault();
      if (rows.length === 0) {
        toast("info", "No Data", "No shifts to export for this date.");
        return;
      }
      setIsExportOpen(true);
    };
    const events = ["reach:export-print", "reach:quick-print", "reach:quick-export-excel", "reach:quick-export"];
    events.forEach((name) => window.addEventListener(name, openExport));
    return () => events.forEach((name) => window.removeEventListener(name, openExport));
  }, [rows.length, toast]);

  useEffect(() => {
    const handleQuickAssign = (event: Event) => {
      const machineId = (event as CustomEvent<{ machineId?: string }>).detail?.machineId;
      handleInitiateAssign(machineId || "");
    };
    window.addEventListener("reach:quick-assign", handleQuickAssign);
    return () => window.removeEventListener("reach:quick-assign", handleQuickAssign);
  }, [handleInitiateAssign]);

  useRegisterPageActions(
    useMemo(
      () => ({
        onQuickAssign: () => handleAssignOperator(undefined),
        onPrint: () => {
          if (rows.length === 0) {
            toast("info", "No Data", "No shifts to export for this date.");
            return;
          }
          setIsExportOpen(true);
        },
        onExportExcel: () => {
          if (rows.length === 0) {
            toast("info", "No Data", "No shifts to export for this date.");
            return;
          }
          setIsExportOpen(true);
        },
      }),
      [rows.length, toast, handleAssignOperator]
    )
  );

  return (
    <div className="space-y-4">
      <MonitorToolbar
        state={state}
        statusOptions={statusOptions}
        clientOptions={clientOptions}
        shiftOptions={shiftOptions}
        activeFilterCount={activeFilterCount}
        isPending={isPending}
        onDateChange={handleDateChange}
        onStatusChange={handleStatusChange}
        onClientChange={handleClientChange}
        onShiftChange={handleShiftChange}
        onSearchChange={handleSearchChange}
        onResetFilters={handleResetFilters}
      />

      <TodayShiftMonitorKPIStrip
        summary={page.summary}
        activeStatus={state.status}
        onSelectStatus={handleStatusChange}
      />

      {page.error && rows.length > 0 && (
        <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg border border-rose-500/20 bg-rose-500/5 text-xs text-rose-600 dark:text-rose-400">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle size={14} className="shrink-0" />
            <span className="truncate">{page.error}</span>
          </div>
          <button
            type="button"
            onClick={() => router.refresh()}
            className="font-semibold underline hover:no-underline cursor-pointer text-xs shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {page.error && rows.length === 0 ? (
        <MonitorErrorState error={page.error} onRetry={() => router.refresh()} />
      ) : rows.length === 0 ? (
        <MonitorEmptyState
          isDateFiltered={isDateFiltered}
          selectedDate={selectedDate}
          onReturnToToday={() => write({ date: undefined, page: 1 })}
          onAssign={() => handleAssignOperator(undefined)}
        />
      ) : (
        <>
          {renderTableView && (
            <MonitorTable
              rows={rows}
              searchQuery={state.q}
              canEnterLog={canEnterLog}
              isAdmin={isAdmin}
              operators={operators}
              selectedDate={state.date}
              sort={state.sort}
              isPending={isPending}
              onSortChange={handleSortChange}
              onInitiateAssign={handleInitiateAssign}
              onEnterLog={handleEnterLog}
            />
          )}
          {renderCardView && (
            <MonitorCards
              rows={rows}
              searchQuery={state.q}
              canEnterLog={canEnterLog}
              isAdmin={isAdmin}
              operators={operators}
              selectedDate={state.date}
              isPending={isPending}
              onInitiateAssign={handleInitiateAssign}
              onEnterLog={handleEnterLog}
            />
          )}
          <MonitorFooter
            shownEnd={rows.length}
            totalCount={page.totalCount}
            hasMore={rows.length < page.totalCount}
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
        machines={combinedMachines}
        operators={operators}
        rows={rows}
        entryRow={entryRow}
        entryModalMounted={entryModalMounted}
        onCloseEntry={() => setEntryRow(null)}
        onEntrySuccess={handleEntrySuccess}
        assignModalMounted={assignModalMounted}
        isAssignOpen={isAssignOpen}
        assignMachineId={assignMachineId}
        onCloseAssign={() => {
          setIsAssignOpen(false);
          setAssignMachineId(undefined);
        }}
        onAssignSuccess={handleAssignSuccess}
        warningMachine={warningMachine}
        isWarningOpen={isWarningOpen}
        onCloseWarning={() => {
          setIsWarningOpen(false);
          setWarningMachine(null);
        }}
        onConfirmActiveAndAssign={handleConfirmActiveAndAssign}
        isExportOpen={isExportOpen}
        onCloseExport={() => setIsExportOpen(false)}
      />
    </div>
  );
}
