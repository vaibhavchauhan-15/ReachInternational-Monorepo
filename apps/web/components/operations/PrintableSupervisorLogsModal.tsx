"use client";

import React, {
  useState,
  useEffect,
  useMemo,
  useRef,
  useCallback,
} from "react";
import { createPortal } from "react-dom";
import { Modal, useToast } from "@/components/ui";
import type { User, MachineHourLog } from "@/lib/types/database";
import {
  formatDate,
  getISTDateString,
  isAbortError,
  buildOperationsExportFilterBadges,
  buildOperationsExportQueryString,
  formatOperationsExportCountLabel,
  formatOperationsExportSuccessToast,
  normalizeOptionalExportId,
  normalizeOptionalExportText,
  OPERATIONS_EXPORT_COPY,
  OPERATIONS_EXPORT_MAX_ROWS,
  OPERATIONS_EXPORT_ROW_COUNT_HEADER,
} from "@reachinternational/utils";
import { openPrintWindow } from "@/components/pdf";
import {
  MONTH_NAMES,
  getCurrentMonthNumber,
  formatExportDateTimeSlug,
  buildExportFileName,
  buildMachineExportFileName,
} from "@/lib/pdf/pdf-config";
import { getPrintStylesheet } from "@/lib/pdf/pdf-print-styles";
import { getOperationsExportLogsAction } from "@/app/actions/operators";
import { calculateShiftWorkingHours } from "./logs/OperationsLogsTable";
import {
  SupervisorPrintControls,
  SupervisorPrintSkeleton,
  SupervisorPrintTable,
  type PrintableMachineInfo,
} from "./print";
import {
  FileDown,
  FileSpreadsheet,
  Loader2,
  Printer,
  X,
} from "lucide-react";

const PRINT_DOC_ID = "printable-supervisor-logs-document";
const PREVIEW_ID = "printable-supervisor-logs-document-preview";

interface SaveFileWritable {
  write: (data: Uint8Array) => Promise<void>;
  close: () => Promise<void>;
  abort: () => Promise<void>;
}

interface SaveFilePickerWindow extends Window {
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: Array<{
      description?: string;
      accept: Record<string, string[]>;
    }>;
  }) => Promise<{
    createWritable: () => Promise<SaveFileWritable>;
  }>;
}

export interface PrintableSupervisorLogsModalProps {
  open: boolean;
  onClose: () => void;
  logs?: MachineHourLog[];
  user: User;
  viewMode: "all" | "machine" | "client" | "operator";
  selectedEntityId: string;
  selectedEntityName?: string;
  selectedClientId?: string;
  selectedClientName?: string;
  selectedMachineId?: string;
  selectedOperatorId?: string;
  selectedMonthValue: string;
  selectedSite?: string;
  selectedClientMachineId?: string;
  machines?: PrintableMachineInfo[];
  clientSites?: string[];
  clientMachines?: PrintableMachineInfo[];
  customStartDate?: string;
  customEndDate?: string;
  search?: string;
  condition?: "all" | "normal" | "breakdown";
  sort?: "date-asc" | "date-desc";
}

function parseContentDispositionFilename(header: string | null): string {
  if (!header) return "operations-running-logs.csv";
  const match = header.match(/filename="?([^"]+)"?/i);
  return match?.[1] || "operations-running-logs.csv";
}

function countChunkNewlines(bytes: Uint8Array): number {
  let count = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 10) count++;
  }
  return count;
}

export function PrintableSupervisorLogsModal({
  open,
  onClose,
  user,
  viewMode,
  selectedEntityId,
  selectedEntityName,
  selectedClientId,
  selectedClientName,
  selectedMachineId,
  selectedOperatorId,
  selectedMonthValue,
  selectedSite = "all",
  selectedClientMachineId = "all",
  machines = [],
  customStartDate: initialCustomStartDate,
  customEndDate: initialCustomEndDate,
  search,
  condition: initialCondition = "all",
  sort = "date-asc",
}: PrintableSupervisorLogsModalProps) {
  const { toast } = useToast();
  const [mounted, setMounted] = useState(false);

  const [activeMonth, setActiveMonth] = useState<string>(
    () => selectedMonthValue || getCurrentMonthNumber()
  );
  const [customStartDate, setCustomStartDate] = useState<string>(() => {
    if (initialCustomStartDate) return initialCustomStartDate;
    try {
      return getISTDateString().slice(0, 7) + "-01";
    } catch {
      return "";
    }
  });
  const [customEndDate, setCustomEndDate] = useState<string>(() => {
    if (initialCustomEndDate) return initialCustomEndDate;
    try {
      return getISTDateString();
    } catch {
      return "";
    }
  });
  const [activeCondition, setActiveCondition] = useState<
    "all" | "normal" | "breakdown"
  >(initialCondition);

  const activeSite = normalizeOptionalExportText(selectedSite);
  const activeMachineId = normalizeOptionalExportId(selectedClientMachineId);

  const [fetchedLogs, setFetchedLogs] = useState<MachineHourLog[]>([]);
  const [isLoadingLogs, setIsLoadingLogs] = useState<boolean>(true);
  const [fetchedMetrics, setFetchedMetrics] = useState<{
    totalRunningHours: number;
    totalOtHours: number;
    totalBreakdowns: number;
    totalWorkingHours?: number;
    loggedDaysCount: number;
  }>({
    totalRunningHours: 0,
    totalOtHours: 0,
    totalBreakdowns: 0,
    totalWorkingHours: 0,
    loggedDaysCount: 0,
  });

  const [matchingCount, setMatchingCount] = useState<number | null>(null);
  const [countError, setCountError] = useState<string | null>(null);
  const [isStreamingCsv, setIsStreamingCsv] = useState(false);
  const [streamedRowsCount, setStreamedRowsCount] = useState(0);
  const csvAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const id = requestAnimationFrame(() => setMounted(true));
    return () => {
      cancelAnimationFrame(id);
      csvAbortRef.current?.abort();
      csvAbortRef.current = null;
    };
  }, []);

  const handleModalClose = useCallback(() => {
    csvAbortRef.current?.abort();
    csvAbortRef.current = null;
    setIsStreamingCsv(false);
    onClose();
  }, [onClose]);

  const normalizedClientId =
    normalizeOptionalExportId(selectedClientId) ??
    (viewMode === "client" ? normalizeOptionalExportId(selectedEntityId) : undefined);
  const normalizedMachineId =
    normalizeOptionalExportId(selectedMachineId) ??
    (viewMode === "machine" ? normalizeOptionalExportId(selectedEntityId) : undefined);
  const normalizedOperatorId =
    normalizeOptionalExportId(selectedOperatorId) ??
    (viewMode === "operator" ? normalizeOptionalExportId(selectedEntityId) : undefined);

  const exportParams = useMemo(
    () => ({
      viewMode,
      entityId: normalizeOptionalExportId(selectedEntityId),
      clientId: normalizedClientId,
      clientName: selectedClientName,
      machineId: normalizedMachineId,
      operatorId: normalizedOperatorId,
      site: activeSite,
      clientMachineId: activeMachineId,
      month: activeMonth,
      customStartDate: activeMonth === "custom" ? customStartDate : undefined,
      customEndDate: activeMonth === "custom" ? customEndDate : undefined,
      search,
      condition: activeCondition,
      sort,
    }),
    [
      viewMode,
      selectedEntityId,
      normalizedClientId,
      selectedClientName,
      normalizedMachineId,
      normalizedOperatorId,
      activeSite,
      activeMachineId,
      activeMonth,
      customStartDate,
      customEndDate,
      search,
      activeCondition,
      sort,
    ]
  );

  const exportQueryString = useMemo(
    () => buildOperationsExportQueryString(exportParams),
    [exportParams]
  );

  // Pre-export exact row count via HEAD /api/operations/export
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();

    fetch(`/api/operations/export?${exportQueryString}`, {
      method: "HEAD",
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (controller.signal.aborted) return;
        const header = response.headers.get(OPERATIONS_EXPORT_ROW_COUNT_HEADER);
        if (header !== null && (response.ok || response.status === 422)) {
          const parsedCount = Number(header);
          if (!Number.isNaN(parsedCount)) {
            setMatchingCount(parsedCount);
          }
          if (response.ok) {
            setCountError(null);
            return;
          }
        }
        const body = (await response.json().catch(() => null)) as {
          error?: string;
          totalCount?: number;
        } | null;
        if (typeof body?.totalCount === "number") {
          setMatchingCount(body.totalCount);
        }
        setCountError(body?.error || "Unable to determine export row count.");
      })
      .catch((err) => {
        if (!controller.signal.aborted && !isAbortError(err)) {
          setCountError("Unable to determine export row count.");
        }
      });

    return () => controller.abort();
  }, [open, exportQueryString]);

  // Bounded preview fetch (max 5,000 rows) for Print & Excel preview
  useEffect(() => {
    if (!open) {
      csvAbortRef.current?.abort();
      csvAbortRef.current = null;
      return;
    }

    let isCancelled = false;

    Promise.resolve()
      .then(() => {
        if (!isCancelled) setIsLoadingLogs(true);
        return getOperationsExportLogsAction(exportParams);
      })
      .then((res) => {
        if (isCancelled) return;
        if (res.success && res.logs) {
          setFetchedLogs(res.logs);
          if (res.summary) setFetchedMetrics(res.summary);
          if (typeof res.totalCount === "number") {
            setMatchingCount((prev) => prev ?? res.totalCount);
          }
        } else {
          setFetchedLogs([]);
        }
      })
      .catch((err) => {
        if (!isCancelled) {
          console.error("Failed to fetch export preview logs:", err);
          setFetchedLogs([]);
        }
      })
      .finally(() => {
        if (!isCancelled) setIsLoadingLogs(false);
      });

    return () => {
      isCancelled = true;
    };
  }, [open, exportParams]);

  const countsExceedMaximum =
    matchingCount !== null && matchingCount > OPERATIONS_EXPORT_MAX_ROWS;
  const previewTruncated =
    matchingCount !== null && fetchedLogs.length < matchingCount;

  const selectedMachineRecord = useMemo(
    () =>
      machines.find((m) => m.id === (activeMachineId || selectedEntityId)),
    [machines, activeMachineId, selectedEntityId]
  );

  const filterBadges = useMemo(() => {
    const monthMeta = MONTH_NAMES.find((m) => m.value === activeMonth);
    return buildOperationsExportFilterBadges({
      viewMode,
      entityName: selectedEntityName,
      clientName: selectedClientName,
      site: activeSite,
      machineName: activeMachineId
        ? String(
            selectedMachineRecord?.machine_id ||
              selectedMachineRecord?.machine_name ||
              selectedMachineRecord?.model ||
              ""
          )
        : undefined,
      month: activeMonth,
      monthLabel: monthMeta?.label,
      customStartDate: activeMonth === "custom" ? customStartDate : undefined,
      customEndDate: activeMonth === "custom" ? customEndDate : undefined,
      condition: activeCondition,
      search,
      sort,
    });
  }, [
    viewMode,
    selectedEntityName,
    selectedClientName,
    activeSite,
    activeMachineId,
    selectedMachineRecord,
    activeMonth,
    customStartDate,
    customEndDate,
    activeCondition,
    search,
    sort,
  ]);

  const handleCancelCsv = useCallback(() => {
    if (csvAbortRef.current) {
      csvAbortRef.current.abort();
    }
  }, []);

  const handleExportCsv = useCallback(async () => {
    if (isLoadingLogs || countsExceedMaximum || isStreamingCsv) return;

    const controller = new AbortController();
    csvAbortRef.current = controller;
    setIsStreamingCsv(true);
    setStreamedRowsCount(0);

    try {
      const response = await fetch(
        `/api/operations/export?${exportQueryString}`,
        {
          method: "GET",
          cache: "no-store",
          signal: controller.signal,
        }
      );

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(
          body?.error || `Export failed with status ${response.status}`
        );
      }

      const headerCountRaw = response.headers.get(
        OPERATIONS_EXPORT_ROW_COUNT_HEADER
      );
      const expectedTotal =
        headerCountRaw !== null && !Number.isNaN(Number(headerCountRaw))
          ? Number(headerCountRaw)
          : matchingCount;
      const filename = parseContentDispositionFilename(
        response.headers.get("content-disposition")
      );

      const reader = response.body?.getReader();
      if (!reader) {
        throw new Error("Streaming response body is unavailable.");
      }

      let newlineTotal = 0;
      const pickerWin = window as SaveFilePickerWindow;
      let fileWritable: SaveFileWritable | null = null;
      const fallbackChunks: BlobPart[] = [];

      if (typeof pickerWin.showSaveFilePicker === "function") {
        try {
          const fileHandle = await pickerWin.showSaveFilePicker({
            suggestedName: filename,
            types: [{ description: "CSV File", accept: { "text/csv": [".csv"] } }],
          });
          fileWritable = await fileHandle.createWritable();
        } catch (pickerErr) {
          if (isAbortError(pickerErr)) {
            controller.abort();
            toast(
              "warning",
              OPERATIONS_EXPORT_COPY.cancelSuccessTitle,
              OPERATIONS_EXPORT_COPY.cancelSuccessDescription
            );
            return;
          }
          // Non-abort SecurityError (e.g. iframe/automated browser): stream to Blob parts.
          fileWritable = null;
        }
      }

      try {
        for (;;) {
          if (controller.signal.aborted) {
            throw new DOMException("Aborted", "AbortError");
          }
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            if (fileWritable) {
              await fileWritable.write(value);
            } else {
              fallbackChunks.push(new Uint8Array(value));
            }
            newlineTotal += countChunkNewlines(value);
            setStreamedRowsCount(Math.max(0, newlineTotal - 1));
          }
        }

        if (fileWritable) {
          await fileWritable.close();
        } else {
          const blob = new Blob(fallbackChunks, {
            type: "text/csv;charset=utf-8",
          });
          const blobUrl = URL.createObjectURL(blob);
          const anchor = document.createElement("a");
          anchor.href = blobUrl;
          anchor.download = filename;
          document.body.appendChild(anchor);
          anchor.click();
          anchor.remove();
          setTimeout(() => URL.revokeObjectURL(blobUrl), 2_000);
        }

        const exportedRows =
          expectedTotal !== null ? expectedTotal : Math.max(0, newlineTotal - 1);
        const msg = formatOperationsExportSuccessToast(exportedRows);
        toast("success", msg.title, msg.description);
      } catch (streamErr) {
        if (fileWritable) {
          await fileWritable.abort().catch(() => {});
        }
        throw streamErr;
      }
    } catch (err) {
      if (controller.signal.aborted || isAbortError(err)) {
        toast(
          "warning",
          OPERATIONS_EXPORT_COPY.cancelSuccessTitle,
          OPERATIONS_EXPORT_COPY.cancelSuccessDescription
        );
      } else {
        const message =
          err instanceof Error
            ? err.message
            : "Failed to stream CSV export.";
        toast("error", OPERATIONS_EXPORT_COPY.exportErrorTitle, message);
      }
    } finally {
      csvAbortRef.current = null;
      setIsStreamingCsv(false);
    }
  }, [
    isLoadingLogs,
    countsExceedMaximum,
    isStreamingCsv,
    exportQueryString,
    matchingCount,
    toast,
  ]);

  const totalRunningHours = fetchedMetrics.totalRunningHours;
  const totalOtHours = fetchedMetrics.totalOtHours;
  const totalBreakdowns = fetchedMetrics.totalBreakdowns;
  const totalWorkingHours =
    fetchedMetrics.totalWorkingHours ||
    fetchedLogs.reduce((acc, l) => acc + calculateShiftWorkingHours(l), 0);

  const doPrint = () => {
    if (isLoadingLogs || fetchedLogs.length === 0) return;
    let pdfFileName = "";

    if (viewMode === "operator") {
      const firstOpObj = fetchedLogs[0]?.operator as
        | Record<string, unknown>
        | undefined;
      const opName =
        selectedEntityName || String(firstOpObj?.full_name || "Operator");
      pdfFileName = buildExportFileName(
        opName,
        activeMonth,
        "pdf",
        customStartDate,
        customEndDate
      );
    } else if (viewMode === "machine") {
      const machineObj = (machines.find((m) => m.id === selectedEntityId) ||
        fetchedLogs[0]?.machine) as Record<string, unknown> | undefined;
      const mSerial = String(
        machineObj?.serial_number || machineObj?.machine_code || "Machine"
      );
      pdfFileName = buildMachineExportFileName(
        mSerial,
        "pdf",
        customStartDate,
        customEndDate
      );
    } else if (viewMode === "client" && activeMachineId) {
      const clientMachine = (machines.find((m) => m.id === activeMachineId) ||
        fetchedLogs.find((l) => l.machine_id === activeMachineId)?.machine) as
        | Record<string, unknown>
        | undefined;
      const mSerial = String(
        clientMachine?.serial_number || clientMachine?.machine_code || "Machine"
      );
      pdfFileName = buildMachineExportFileName(
        mSerial,
        "pdf",
        customStartDate,
        customEndDate
      );
    } else if (viewMode === "client") {
      const { slugDateTime } = formatExportDateTimeSlug();
      const rawClientName =
        selectedEntityName ||
        selectedClientName ||
        String(
          (fetchedLogs[0]?.client as Record<string, unknown> | undefined)
            ?.company_name || "Client"
        );
      const clientSlug =
        rawClientName
          .split(/[^a-zA-Z0-9]+/)
          .filter(Boolean)
          .join("-") || "Client";
      const monthSlug =
        activeMonth === "custom" && customStartDate && customEndDate
          ? `${formatDate(customStartDate).replace(/\s+/g, "")}-to-${formatDate(
              customEndDate
            ).replace(/\s+/g, "")}`
          : activeMonth !== "all"
          ? MONTH_NAMES.find((m) => m.value === activeMonth)?.short ||
            activeMonth
          : "AllMonths";
      pdfFileName = `${clientSlug}-${monthSlug}-${slugDateTime}.pdf`;
    } else {
      const { slugDateTime } = formatExportDateTimeSlug();
      const rangeSlug =
        activeMonth === "custom" && customStartDate && customEndDate
          ? `-${formatDate(customStartDate).replace(/\s+/g, "")}-to-${formatDate(
              customEndDate
            ).replace(/\s+/g, "")}`
          : "";
      pdfFileName = `Supervisor-Running-Logs-${viewMode}${rangeSlug}-${slugDateTime}.pdf`;
    }

    const previewEl = document.getElementById(PREVIEW_ID);
    const portalEl = document.getElementById(PRINT_DOC_ID);
    const targetEl = previewEl || portalEl;
    if (targetEl) {
      openPrintWindow(targetEl.innerHTML, pdfFileName);
    }
  };

  const handleExportExcel = async () => {
    if (isLoadingLogs || fetchedLogs.length === 0) return;
    if (previewTruncated) return;
    const { exportSupervisorRunningLogsToExcel } = await import(
      "@/lib/utils/supervisor-logs-export"
    );
    exportSupervisorRunningLogsToExcel({
      logs: fetchedLogs,
      viewMode,
      selectedEntityId,
      selectedClientId,
      selectedClientName,
      selectedMachineId,
      selectedOperatorId,
      selectedMonthValue: activeMonth,
      supervisorName: user.full_name,
      selectedSite: activeSite ?? "all",
      selectedClientMachineId: activeMachineId ?? "all",
      machines,
      customStartDate: activeMonth === "custom" ? customStartDate : undefined,
      customEndDate: activeMonth === "custom" ? customEndDate : undefined,
    });
  };

  const reportProps = {
    logs: fetchedLogs,
    user,
    viewMode,
    selectedEntityId,
    selectedEntityName,
    selectedClientId,
    selectedClientName,
    selectedMonth: activeMonth,
    customStartDate: activeMonth === "custom" ? customStartDate : undefined,
    customEndDate: activeMonth === "custom" ? customEndDate : undefined,
    totalRunningHours,
    totalOtHours,
    totalBreakdowns,
    totalWorkingHours,
    selectedSite: activeSite ?? "all",
    selectedClientMachineId: activeMachineId ?? "all",
    condition: activeCondition,
    search,
    sort,
    machines,
  };

  return (
    <>
      <style>
        {getPrintStylesheet(PRINT_DOC_ID, PREVIEW_ID, {
          includePreviewStyles: true,
          includeKpiStrip: true,
        })}
      </style>

      {mounted &&
        open &&
        createPortal(
          <div id={PRINT_DOC_ID}>
            <SupervisorPrintTable {...reportProps} />
          </div>,
          document.body
        )}

      <Modal
        open={open}
        onClose={handleModalClose}
        title={
          <div className="flex items-center justify-between w-full pr-6">
            <span className="text-base font-extrabold text-[var(--color-ink)]">
              {viewMode === "operator"
                ? "Operator Daily Machine Logs PDF Report"
                : viewMode === "client"
                ? "Site Machine Running Hours PDF Report"
                : viewMode === "machine"
                ? "Machine Running Hours PDF Report"
                : OPERATIONS_EXPORT_COPY.modalTitle}
            </span>
          </div>
        }
        size="xl"
        footer={
          <div className="flex flex-wrap items-center justify-between gap-3 w-full pt-2 no-print">
            <div className="text-xs text-[var(--color-mute)] font-medium flex items-center gap-1.5">
              {isLoadingLogs ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 text-sky-500 animate-spin" />
                  <span>{OPERATIONS_EXPORT_COPY.preparingCountLabel}</span>
                </>
              ) : (
                <span>
                  {countError ?? formatOperationsExportCountLabel(matchingCount)}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleExportExcel}
                disabled={
                  isLoadingLogs ||
                  fetchedLogs.length === 0 ||
                  countsExceedMaximum ||
                  previewTruncated
                }
                title={
                  previewTruncated
                    ? "Excel export is limited to the 5,000-row preview. Use CSV for the complete export."
                    : undefined
                }
                className="px-4 py-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-bold text-xs hover:bg-emerald-500/20 disabled:opacity-50 disabled:cursor-not-allowed transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs"
              >
                {isLoadingLogs ? (
                  <Loader2 className="h-4 w-4 animate-spin text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <FileSpreadsheet className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                )}
                Export Excel (.xlsx)
              </button>

              {isStreamingCsv ? (
                <button
                  type="button"
                  onClick={handleCancelCsv}
                  className="px-4 py-2 rounded-xl border border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300 font-bold text-xs hover:bg-rose-500/20 transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs"
                >
                  <X className="h-4 w-4" />
                  {OPERATIONS_EXPORT_COPY.cancelExportLabel}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleExportCsv}
                  disabled={
                    isLoadingLogs ||
                    countError !== null ||
                    countsExceedMaximum ||
                    matchingCount === 0
                  }
                  className="px-4 py-2 rounded-xl border border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300 font-bold text-xs hover:bg-sky-500/20 disabled:opacity-50 disabled:cursor-not-allowed transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs"
                >
                  <FileDown className="h-4 w-4 text-sky-600 dark:text-sky-400" />
                  {OPERATIONS_EXPORT_COPY.exportCsvLabel}
                </button>
              )}

              <button
                type="button"
                onClick={doPrint}
                disabled={isLoadingLogs || fetchedLogs.length === 0}
                className="px-5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold text-xs shadow-md transition-all flex items-center gap-1.5 cursor-pointer"
              >
                {isLoadingLogs ? (
                  <Loader2 className="h-4 w-4 animate-spin text-white" />
                ) : (
                  <Printer className="h-4 w-4" />
                )}
                {OPERATIONS_EXPORT_COPY.printLabel}
              </button>
            </div>
          </div>
        }
      >
        <div className="max-w-full space-y-4">
          <SupervisorPrintControls
            activeMonth={activeMonth}
            onSelectMonth={setActiveMonth}
            customStartDate={customStartDate}
            customEndDate={customEndDate}
            onChangeCustomDates={({ startDate, endDate }) => {
              setCustomStartDate(startDate);
              setCustomEndDate(endDate);
            }}
            activeCondition={activeCondition}
            onChangeCondition={setActiveCondition}
            filterBadges={filterBadges}
            matchingCount={matchingCount}
            countError={countError}
            countsExceedMaximum={countsExceedMaximum}
            previewTruncated={previewTruncated}
            previewCount={fetchedLogs.length}
            isStreamingCsv={isStreamingCsv}
            streamedRowsCount={streamedRowsCount}
            onCancelCsv={handleCancelCsv}
          />

          <div
            id={PREVIEW_ID}
            className="max-w-full overflow-x-auto flex justify-center py-2"
          >
            {isLoadingLogs ? (
              <SupervisorPrintSkeleton />
            ) : (
              <SupervisorPrintTable {...reportProps} />
            )}
          </div>
        </div>
      </Modal>
    </>
  );
}
