"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import { motion } from "framer-motion";
import { AlertCircle, ClipboardList, ShieldAlert } from "lucide-react";
import {
  buildLogsheetDraftRows,
  calculateLogsheetVariableOvertime,
  getBillingCycleRange,
  getCalendarMonthRange,
  isLogsheetRowDirty,
  normalizeLogsheetShiftKey,
  validateLogsheetDraftRows,
  type LogsheetDraftRow,
  type LogsheetEditorPayload,
} from "@reachinternational/utils";
import {
  AnimatePresence,
  ConfirmationDialog,
  MotionDirectionalContent,
  Skeleton,
  useToast,
  type DateRange,
} from "@/components/ui";
import { cn } from "@/lib/utils";
import {
  loadAdminMachineLogsheetAction,
  saveAdminMachineLogsheetBatchAction,
} from "@/app/actions/logsheet-editor";
import type { AdminLogsheetBootstrapData } from "@/lib/data/operations/logsheet-editor";
import {
  LogsheetSelectorBar,
  type LogsheetPeriodMode,
} from "./LogsheetSelectorBar";
import { LogsheetSummaryStrip } from "./LogsheetSummaryStrip";
import { LogsheetEditableGrid } from "./LogsheetEditableGrid";
import { LogsheetBatchFooter } from "./LogsheetBatchFooter";
import { FlaggedLogReviewsModal } from "../modals/FlaggedLogReviewsModal";
import type { LogsheetOperatorOption } from "./LogsheetOperatorCombobox";

export function LogsheetEditorSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <Skeleton className="h-14 w-full rounded-xl" />
      <Skeleton className="h-24 w-full rounded-xl" />
      <Skeleton className="h-[420px] w-full rounded-xl" />
    </div>
  );
}

export interface LogsheetEditorClientProps {
  bootstrap: AdminLogsheetBootstrapData;
  initialClientId?: string;
  initialMachineId?: string;
  initialPeriodMode?: LogsheetPeriodMode;
  initialStartDate?: string;
  initialEndDate?: string;
  initialPayload?: LogsheetEditorPayload | null;
  initialError?: string | null;
  onDirtyChange?: (isDirty: boolean) => void;
}

function getDefaultMonthString(todayIst: string): string {
  return todayIst.slice(0, 7);
}

function computeRangeForMode(
  mode: "month" | "cycle",
  monthStr: string,
  todayIst: string
): DateRange {
  const [y, m] = monthStr.split("-").map(Number);
  if (mode === "cycle") {
    return getBillingCycleRange(y, m, todayIst);
  }
  return getCalendarMonthRange(y, m, todayIst);
}

function parseBreakdownHours(row: LogsheetDraftRow): number {
  if (!row.isBreakdown) return 0;
  if (row.breakdownStartTime && row.breakdownEndTime) {
    const [sh, sm] = row.breakdownStartTime.split(":").map(Number);
    const [eh, em] = row.breakdownEndTime.split(":").map(Number);
    if (
      Number.isFinite(sh) &&
      Number.isFinite(sm) &&
      Number.isFinite(eh) &&
      Number.isFinite(em)
    ) {
      let mins = eh * 60 + em - (sh * 60 + sm);
      if (mins < 0) mins += 1440;
      return Math.round((mins / 60) * 100) / 100;
    }
  }
  const n = Number(row.breakdownHoursInput);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
}

function syncUrlQueryParams(params: {
  clientId: string;
  machineId: string;
  mode: LogsheetPeriodMode;
  startDate: string;
  endDate: string;
}) {
  if (typeof window === "undefined") return;
  const sp = new URLSearchParams();
  if (params.clientId) sp.set("lsclient", params.clientId);
  if (params.machineId) sp.set("lsmachine", params.machineId);
  sp.set("lsmode", params.mode);
  if (params.startDate) sp.set("lsfrom", params.startDate);
  if (params.endDate) sp.set("lsto", params.endDate);
  const qs = sp.toString();
  window.history.replaceState(
    null,
    "",
    qs ? `${window.location.pathname}?${qs}` : window.location.pathname
  );
}

export function LogsheetEditorClient({
  bootstrap,
  initialClientId = "",
  initialMachineId = "",
  initialPeriodMode = "month",
  initialStartDate,
  initialEndDate,
  initialPayload = null,
  initialError = null,
  onDirtyChange,
}: LogsheetEditorClientProps) {
  const { toast } = useToast();

  const defaultMonth = getDefaultMonthString(bootstrap.todayIst);
  const initialRange = useMemo<DateRange>(() => {
    if (initialStartDate && initialEndDate) {
      return { startDate: initialStartDate, endDate: initialEndDate };
    }
    return computeRangeForMode(
      initialPeriodMode === "cycle" ? "cycle" : "month",
      defaultMonth,
      bootstrap.todayIst
    );
  }, [
    initialStartDate,
    initialEndDate,
    initialPeriodMode,
    defaultMonth,
    bootstrap.todayIst,
  ]);

  const [selectedClientId, setSelectedClientId] = useState(initialClientId);
  const [selectedMachineId, setSelectedMachineId] = useState(initialMachineId);
  const [periodMode, setPeriodMode] =
    useState<LogsheetPeriodMode>(initialPeriodMode);
  const [selectedMonth, setSelectedMonth] = useState(() =>
    (initialEndDate || initialRange.endDate).slice(0, 7)
  );
  const [dateRange, setDateRange] = useState<DateRange>(initialRange);

  const [loadedPayload, setLoadedPayload] =
    useState<LogsheetEditorPayload | null>(initialPayload);
  const [loadedRange, setLoadedRange] = useState<DateRange | null>(
    initialPayload ? initialRange : null
  );
  const [draftRows, setDraftRows] = useState<LogsheetDraftRow[]>(() =>
    initialPayload
      ? buildLogsheetDraftRows(
          initialPayload,
          initialRange.startDate,
          initialRange.endDate
        )
      : []
  );

  const [loadError, setLoadError] = useState<string | null>(initialError);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isLoadingData, setIsLoadingData] = useState(false);
  const [isSaving, startSaveTransition] = useTransition();
  const [discardDialogOpen, setDiscardDialogOpen] = useState(false);
  const [reviewsOpen, setReviewsOpen] = useState(false);
  const [reviewScopeMachineOnly, setReviewScopeMachineOnly] = useState(true);
  const [pendingNavAction, setPendingNavAction] = useState<{
    description: string;
    run: () => void;
  } | null>(null);

  const requestSeqRef = useRef(0);
  const extraRowSeqRef = useRef(1);

  const clientMachines = useMemo(() => {
    if (!selectedClientId) return [];
    return bootstrap.machines.filter((m) => m.client_id === selectedClientId);
  }, [bootstrap.machines, selectedClientId]);

  const shiftType = loadedPayload?.client?.shift_type ?? "fixed";

  const scopedOperators = useMemo<LogsheetOperatorOption[]>(() => {
    if (!loadedPayload) return [];
    const byId = new Map<string, LogsheetOperatorOption>();
    for (const op of loadedPayload.client_operators ?? []) {
      byId.set(op.id, {
        id: op.id,
        full_name: op.full_name,
        employee_id: op.employee_id ?? null,
        role: op.role || "operator",
        status: op.status || "active",
      });
    }
    return Array.from(byId.values());
  }, [loadedPayload]);

  const validation = useMemo(() => {
    return validateLogsheetDraftRows(draftRows, {
      shiftType,
      previousClosingMeter: loadedPayload?.previous_closing?.end_meter ?? null,
    });
  }, [draftRows, shiftType, loadedPayload]);

  const isDirty = validation.stats.dirtyCount > 0;

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  useEffect(() => {
    if (!isDirty) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isDirty]);

  const fetchMachineRange = useCallback(
    async (
      machineId: string,
      range: DateRange,
      clientId: string,
      mode: LogsheetPeriodMode
    ) => {
      if (!machineId || !range.startDate || !range.endDate) return;
      const reqId = ++requestSeqRef.current;
      setIsLoadingData(true);
      setLoadError(null);
      setSaveError(null);

      syncUrlQueryParams({
        clientId,
        machineId,
        mode,
        startDate: range.startDate,
        endDate: range.endDate,
      });

      const res = await loadAdminMachineLogsheetAction({
        machineId,
        startDate: range.startDate,
        endDate: range.endDate,
      });

      if (reqId !== requestSeqRef.current) return;
      setIsLoadingData(false);

      if (!res.success || !res.data) {
        const err = res.error || "Unable to load logsheet entries.";
        setLoadError(err);
        toast("error", "Failed to load logsheet", err);
        return;
      }

      setLoadedPayload(res.data);
      setLoadedRange(range);
      setDraftRows(
        buildLogsheetDraftRows(res.data, range.startDate, range.endDate)
      );
    },
    [toast]
  );

  const guardUnsaved = useCallback(
    (description: string, run: () => void) => {
      if (!isDirty) {
        run();
        return;
      }
      setPendingNavAction({ description, run });
    },
    [isDirty]
  );

  const handleSelectClient = useCallback(
    (nextClientId: string) => {
      if (nextClientId === selectedClientId) return;
      guardUnsaved(
        "Switching the selected client will discard your unsaved logsheet edits.",
        () => {
          setSelectedClientId(nextClientId);
          setSelectedMachineId("");
          setLoadedPayload(null);
          setLoadedRange(null);
          setDraftRows([]);
          setLoadError(null);
          setSaveError(null);
          syncUrlQueryParams({
            clientId: nextClientId,
            machineId: "",
            mode: periodMode,
            startDate: dateRange.startDate,
            endDate: dateRange.endDate,
          });
        }
      );
    },
    [selectedClientId, guardUnsaved, periodMode, dateRange]
  );

  const handleSelectMachine = useCallback(
    (nextMachineId: string) => {
      if (nextMachineId === selectedMachineId) return;
      guardUnsaved(
        "Switching machines will discard your unsaved logsheet edits.",
        () => {
          setSelectedMachineId(nextMachineId);
          if (!nextMachineId) {
            setLoadedPayload(null);
            setLoadedRange(null);
            setDraftRows([]);
            return;
          }
          void fetchMachineRange(
            nextMachineId,
            dateRange,
            selectedClientId,
            periodMode
          );
        }
      );
    },
    [
      selectedMachineId,
      guardUnsaved,
      fetchMachineRange,
      dateRange,
      selectedClientId,
      periodMode,
    ]
  );

  const handleChangePeriodMode = useCallback(
    (nextMode: LogsheetPeriodMode) => {
      if (nextMode === periodMode) return;
      guardUnsaved(
        "Changing the date range mode will discard your unsaved logsheet edits.",
        () => {
          setPeriodMode(nextMode);
          if (nextMode === "custom") {
            syncUrlQueryParams({
              clientId: selectedClientId,
              machineId: selectedMachineId,
              mode: nextMode,
              startDate: dateRange.startDate,
              endDate: dateRange.endDate,
            });
            return;
          }
          const nextRange = computeRangeForMode(
            nextMode,
            selectedMonth,
            bootstrap.todayIst
          );
          setDateRange(nextRange);
          if (selectedMachineId) {
            void fetchMachineRange(
              selectedMachineId,
              nextRange,
              selectedClientId,
              nextMode
            );
          } else {
            syncUrlQueryParams({
              clientId: selectedClientId,
              machineId: "",
              mode: nextMode,
              startDate: nextRange.startDate,
              endDate: nextRange.endDate,
            });
          }
        }
      );
    },
    [
      periodMode,
      guardUnsaved,
      selectedMonth,
      bootstrap.todayIst,
      selectedMachineId,
      selectedClientId,
      dateRange,
      fetchMachineRange,
    ]
  );

  const handleSelectMonth = useCallback(
    (nextMonth: string) => {
      if (nextMonth === selectedMonth && periodMode === "month") return;
      const nextRange = computeRangeForMode(
        "month",
        nextMonth,
        bootstrap.todayIst
      );
      guardUnsaved(
        "Changing the selected month will discard your unsaved logsheet edits.",
        () => {
          setPeriodMode("month");
          setSelectedMonth(nextMonth);
          setDateRange(nextRange);
          if (selectedMachineId) {
            void fetchMachineRange(
              selectedMachineId,
              nextRange,
              selectedClientId,
              "month"
            );
          } else {
            syncUrlQueryParams({
              clientId: selectedClientId,
              machineId: "",
              mode: "month",
              startDate: nextRange.startDate,
              endDate: nextRange.endDate,
            });
          }
        }
      );
    },
    [
      selectedMonth,
      periodMode,
      bootstrap.todayIst,
      guardUnsaved,
      selectedMachineId,
      selectedClientId,
      fetchMachineRange,
    ]
  );

  const handleSelectDateRange = useCallback(
    (nextRange: DateRange) => {
      if (!nextRange.startDate || !nextRange.endDate) return;
      guardUnsaved(
        "Changing the date range will discard your unsaved logsheet edits.",
        () => {
          setPeriodMode("custom");
          setDateRange(nextRange);
          if (selectedMachineId) {
            void fetchMachineRange(
              selectedMachineId,
              nextRange,
              selectedClientId,
              "custom"
            );
          } else {
            syncUrlQueryParams({
              clientId: selectedClientId,
              machineId: "",
              mode: "custom",
              startDate: nextRange.startDate,
              endDate: nextRange.endDate,
            });
          }
        }
      );
    },
    [guardUnsaved, selectedMachineId, selectedClientId, fetchMachineRange]
  );

  // Row mutations (STRICTLY local draft state — zero network writes)
  // On variable-shift clients, editing Start/End Time (or Operator) automatically recalculates OT.
  const handleUpdateRow = useCallback(
    (rowKey: string, patch: Partial<LogsheetDraftRow>) => {
      setSaveError(null);
      setDraftRows((prev) =>
        prev.map((row) => {
          if (row.rowKey !== rowKey) return row;
          const updated: LogsheetDraftRow = { ...row, ...patch };
          const shouldAutoCalcVariableOt =
            shiftType === "variable" &&
            !updated.isStandby &&
            patch.overtimeInput === undefined &&
            (patch.startTime !== undefined ||
              patch.endTime !== undefined ||
              patch.operatorId !== undefined ||
              patch.isStandby === false);
          if (shouldAutoCalcVariableOt) {
            updated.overtimeInput = calculateLogsheetVariableOvertime(
              prev,
              rowKey,
              updated.startTime,
              updated.endTime,
              updated.operatorId
            );
          }
          return updated;
        })
      );
    },
    [shiftType]
  );

  const handleRevertRow = useCallback((rowKey: string) => {
    setSaveError(null);
    setDraftRows((prev) =>
      prev.map((row) => {
        if (row.rowKey !== rowKey || !row.original) return row;
        return { ...row, ...row.original };
      })
    );
  }, []);

  const handleAddExtraRow = useCallback(
    (logDate: string) => {
      if (!loadedPayload) return;
      const clientShiftType = loadedPayload.client?.shift_type ?? "fixed";
      const shiftCodes = loadedPayload.shift_codes ?? [];
      setSaveError(null);

      setDraftRows((prev) => {
        const dayRows = prev.filter((r) => r.logDate === logDate);
        const usedKeys = new Set(
          dayRows.map((r) => normalizeLogsheetShiftKey(r.shiftCode))
        );
        const unusedCode = shiftCodes.find(
          (sc) => !usedKeys.has(normalizeLogsheetShiftKey(sc.code))
        );

        const nextCode =
          clientShiftType === "variable"
            ? null
            : unusedCode?.code ?? shiftCodes[0]?.code ?? "S1";

        const startTime =
          clientShiftType === "variable"
            ? "09:00"
            : unusedCode?.start_time ?? "08:00";
        const endTime =
          clientShiftType === "variable"
            ? "17:00"
            : unusedCode?.end_time ?? "16:00";

        const newRow: LogsheetDraftRow = {
          rowKey: `new:${logDate}:${extraRowSeqRef.current++}`,
          logId: null,
          baseKind: "new",
          daySlotIndex: dayRows.length,
          logDate,
          operatorId: null,
          shiftCode: nextCode,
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
          assignedOperatorName: null,
          assignedOperatorEmployeeId: null,
          originalOperatorName: null,
          originalOperatorEmployeeId: null,
          originalOperatorStatus: null,
          enteredByName: null,
          entrySource: null,
          original: null,
        };

        const lastIdx = prev.reduce(
          (acc, r, idx) => (r.logDate === logDate ? idx : acc),
          -1
        );
        if (lastIdx === -1) return [...prev, newRow];
        return [
          ...prev.slice(0, lastIdx + 1),
          newRow,
          ...prev.slice(lastIdx + 1),
        ];
      });
    },
    [loadedPayload]
  );

  const handleRemoveAddedRow = useCallback((rowKey: string) => {
    setSaveError(null);
    setDraftRows((prev) => prev.filter((r) => r.rowKey !== rowKey));
  }, []);

  const handleDiscardAllConfirmed = useCallback(() => {
    setDiscardDialogOpen(false);
    setSaveError(null);
    if (loadedPayload && loadedRange) {
      setDraftRows(
        buildLogsheetDraftRows(
          loadedPayload,
          loadedRange.startDate,
          loadedRange.endDate
        )
      );
      toast("info", "Edits discarded", "All staged changes were reverted.");
    }
  }, [loadedPayload, loadedRange, toast]);

  const handleJumpToFirstError = useCallback(() => {
    const firstErrKey = Object.keys(validation.rowErrors)[0];
    if (!firstErrKey || typeof document === "undefined") return;
    const candidates = Array.from(
      document.querySelectorAll<HTMLElement>(
        `[data-row-key="${CSS.escape(firstErrKey)}"]`
      )
    );
    const visibleTarget =
      candidates.find((el) => el.offsetParent !== null) ?? candidates[0];
    visibleTarget?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [validation.rowErrors]);

  // Explicit single batch SAVE
  const handleSaveBatch = useCallback(() => {
    if (!selectedMachineId || !loadedPayload) return;

    const dirtyRows = draftRows.filter((r) => isLogsheetRowDirty(r));
    if (dirtyRows.length === 0 || validation.stats.errorCount > 0) return;

    setSaveError(null);
    const batchId = `web_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    startSaveTransition(async () => {
      const payloadRows = dirtyRows.map((r) => ({
        row_key: r.rowKey,
        log_id: r.logId,
        log_date: r.logDate,
        operator_id: r.operatorId!,
        shift_code:
          loadedPayload.client?.shift_type === "variable"
            ? null
            : r.shiftCode,
        start_time: r.isStandby ? "00:00" : r.startTime,
        end_time: r.isStandby ? "00:00" : r.endTime,
        start_meter: Number(r.startMeterInput),
        end_meter: Number(r.endMeterInput),
        overtime_hours: r.isStandby ? 0 : Number(r.overtimeInput || 0),
        is_breakdown: r.isStandby ? false : r.isBreakdown,
        breakdown_start_time:
          r.isBreakdown && r.breakdownStartTime ? r.breakdownStartTime : null,
        breakdown_end_time:
          r.isBreakdown && r.breakdownEndTime ? r.breakdownEndTime : null,
        breakdown_hours: parseBreakdownHours(r),
        machine_condition: r.machineCondition,
        is_standby: r.isStandby,
        standby_reason:
          r.isStandby && r.standbyReason
            ? (r.standbyReason as
                | "weather_heavy_rain"
                | "client_site_stoppage"
                | "client_no_material"
                | "client_requested_standby")
            : null,
        remarks: !r.isStandby && r.isBreakdown && r.remarks.trim() ? r.remarks.trim() : null,
      }));

      const saveRes = await saveAdminMachineLogsheetBatchAction({
        machineId: selectedMachineId,
        batchId,
        rows: payloadRows,
      });

      if (!saveRes.success || !saveRes.data) {
        const errMsg = saveRes.error || "Failed to save logsheet changes.";
        setSaveError(errMsg);
        toast("error", "Batch save rolled back", errMsg);
        return;
      }

      toast(
        "success",
        "Logsheet saved",
        `Updated ${saveRes.data.updated_count} and added ${saveRes.data.inserted_count} shift entry${
          saveRes.data.updated_count + saveRes.data.inserted_count === 1
            ? ""
            : "ies"
        } on ${saveRes.data.machine_code}.`
      );

      // Refresh clean view directly from DB
      const targetRange = loadedRange ?? dateRange;
      await fetchMachineRange(
        selectedMachineId,
        targetRange,
        selectedClientId,
        periodMode
      );
    });
  }, [
    selectedMachineId,
    loadedPayload,
    draftRows,
    validation.stats.errorCount,
    toast,
    loadedRange,
    dateRange,
    fetchMachineRange,
    selectedClientId,
    periodMode,
  ]);

  const periodModeOrder: Record<LogsheetPeriodMode, number> = {
    month: 0,
    cycle: 1,
    custom: 2,
  };
  const flaggedDraftCount = useMemo(
    () => draftRows.filter((r) => r.reviewStatus === "flagged").length,
    [draftRows]
  );

  const gridContentKey = loadedPayload
    ? `${loadedPayload.machine.id}:${loadedRange?.startDate ?? ""}:${loadedRange?.endDate ?? ""}:${shiftType}`
    : "empty";
  const gridTransitionIndex =
    periodModeOrder[periodMode] * 100 +
    (selectedMonth
      ? (Number(selectedMonth.slice(0, 4)) - 2020) * 12 +
        Number(selectedMonth.slice(5, 7))
      : 0);

  return (
    <>
      <div className="flex flex-col gap-3 sm:gap-4 w-full">
        <h1 className="sr-only">Monthly Machine Logsheet Editor</h1>

        <LogsheetSelectorBar
          todayIst={bootstrap.todayIst}
          clients={bootstrap.clients}
          selectedClientId={selectedClientId}
          onSelectClient={handleSelectClient}
          clientMachines={clientMachines}
          selectedMachineId={selectedMachineId}
          onSelectMachine={handleSelectMachine}
          periodMode={periodMode}
          onChangePeriodMode={handleChangePeriodMode}
          selectedMonth={selectedMonth}
          onSelectMonth={handleSelectMonth}
          dateRange={dateRange}
          onSelectDateRange={handleSelectDateRange}
        />

        {(loadError || saveError) && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-300"
          >
            <AlertCircle size={15} className="mt-0.5 shrink-0" />
            <div className="flex flex-col gap-0.5">
              <span className="font-semibold">
                {saveError
                  ? "Unable to save changes (no rows modified)"
                  : "Load error"}
              </span>
              <span>{saveError || loadError}</span>
            </div>
          </div>
        )}

        <AnimatePresence mode="wait" initial={false}>
          {isLoadingData && !loadedPayload ? (
            <motion.div
              key="logsheet-skeleton"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4"
            >
              <Skeleton className="h-14 w-full rounded-lg" />
              <Skeleton className="h-10 w-full rounded-lg" />
              <Skeleton className="h-10 w-full rounded-lg" />
              <Skeleton className="h-10 w-full rounded-lg" />
              <Skeleton className="h-10 w-full rounded-lg" />
            </motion.div>
          ) : !selectedClientId || !selectedMachineId || !loadedPayload ? (
            <motion.div
              key="logsheet-empty"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              className="rounded-xl border border-dashed border-border bg-card/60 px-6 py-12 text-center"
            >
              <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/10 text-sky-600 dark:text-sky-400">
                <ClipboardList size={20} />
              </div>
              <h2 className="text-sm font-semibold text-foreground">
                Select Client &amp; Machine
              </h2>
              <p className="mt-1.5 text-xs text-muted-foreground max-w-md mx-auto">
                Choose a client and machine above to load and edit monthly shift
                logs.
              </p>
            </motion.div>
          ) : (
            <motion.div
              key="logsheet-workspace"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              className={cn(
                "flex flex-col gap-3 sm:gap-4 transition-opacity duration-200",
                isLoadingData && "opacity-60 pointer-events-none"
              )}
              aria-busy={isLoadingData || undefined}
            >
              <MotionDirectionalContent
                activeKey={gridContentKey}
                index={gridTransitionIndex}
                className="flex flex-col gap-3 sm:gap-4"
              >
                <div className="flex flex-col gap-3 sm:gap-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3.5 py-2.5 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <ShieldAlert
                        size={14}
                        className={
                          flaggedDraftCount > 0
                            ? "shrink-0 text-amber-600 dark:text-amber-400"
                            : "shrink-0 text-muted-foreground"
                        }
                      />
                      <span className="text-muted-foreground truncate">
                        {flaggedDraftCount > 0
                          ? `${flaggedDraftCount} flagged shift ${flaggedDraftCount === 1 ? "entry" : "entries"} in this period`
                          : "Flagged HMR review queue (all dates)"}
                      </span>
                    </div>
                    <button
                      type="button"
                      data-testid="logsheet-btn-flagged-reviews"
                      onClick={() => {
                        setReviewScopeMachineOnly(Boolean(selectedMachineId));
                        setReviewsOpen(true);
                      }}
                      className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg border border-border bg-background text-[11px] font-semibold text-foreground hover:bg-muted/50 cursor-pointer transition-colors"
                    >
                      <span>Flagged Reviews</span>
                      {flaggedDraftCount > 0 && (
                        <span className="rounded-full bg-amber-500/20 px-1.5 py-0.2 font-mono text-[10px] font-bold text-amber-800 dark:text-amber-300 tabular-nums">
                          {flaggedDraftCount}
                        </span>
                      )}
                    </button>
                  </div>

                  <LogsheetSummaryStrip
                    stats={validation.stats}
                    shiftType={shiftType}
                    previousClosing={loadedPayload.previous_closing}
                  />
                </div>

                <LogsheetEditableGrid
                  rows={draftRows}
                  shiftType={shiftType}
                  shiftCodes={loadedPayload.shift_codes}
                  operators={scopedOperators}
                  validation={validation}
                  onUpdateRow={handleUpdateRow}
                  onRevertRow={handleRevertRow}
                  onAddExtraRow={handleAddExtraRow}
                  onRemoveAddedRow={handleRemoveAddedRow}
                />
              </MotionDirectionalContent>

              <LogsheetBatchFooter
                dirtyCount={validation.stats.dirtyCount}
                errorCount={validation.stats.errorCount}
                isSaving={isSaving}
                onSave={handleSaveBatch}
                onDiscard={() => setDiscardDialogOpen(true)}
                onJumpToFirstError={handleJumpToFirstError}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Discard All confirmation */}
      <ConfirmationDialog
        isOpen={discardDialogOpen}
        onClose={() => setDiscardDialogOpen(false)}
        onConfirm={handleDiscardAllConfirmed}
        variant="warning"
        title="Discard all staged edits?"
        description={`You have ${validation.stats.dirtyCount} modified row(s) not yet saved to the database. Reverting will restore all values to what is currently stored.`}
        confirmLabel="Discard All"
      />

      <FlaggedLogReviewsModal
        open={reviewsOpen}
        onClose={() => setReviewsOpen(false)}
        machineIdFilter={reviewScopeMachineOnly && selectedMachineId ? selectedMachineId : null}
        machineCodeLabel={loadedPayload?.machine?.machine_id ?? null}
        onClearMachineFilter={() => setReviewScopeMachineOnly(false)}
        onReviewed={() => {
          if (selectedMachineId && loadedRange && selectedClientId) {
            void fetchMachineRange(selectedMachineId, loadedRange, selectedClientId, periodMode);
          }
        }}
      />

      {/* Guard switching client / machine / date range while dirty */}
      <ConfirmationDialog
        isOpen={Boolean(pendingNavAction)}
        onClose={() => setPendingNavAction(null)}
        onConfirm={() => {
          const action = pendingNavAction;
          setPendingNavAction(null);
          action?.run();
        }}
        variant="warning"
        title="Unsaved logsheet changes"
        description={pendingNavAction?.description ?? "Discard unsaved edits?"}
        confirmLabel="Discard & Continue"
      />
    </>
  );
}
