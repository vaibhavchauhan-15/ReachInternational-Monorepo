"use client";

import React, {
  startTransition,
  useState,
  useEffect,
  useMemo,
  useRef,
  useCallback,
} from "react";
import { createPortal } from "react-dom";
import { morphMotion } from "@reachinternational/design-tokens";
import { Modal, useToast } from "@/components/ui";
import type { MorphOriginSource } from "@/components/ui/MorphSurface";
import type { User, MachineHourLog } from "@/lib/types/database";
import {
  formatDate,
  isAbortError,
  buildOperationsExportFileName,
  buildOperationsExportQueryString,
  formatOperationsExportSuccessToast,
  getOperationsExportModalTitle,
  normalizeOptionalExportId,
  normalizeOptionalExportText,
  serializeOperationsExportCsvHeader,
  serializeOperationsExportCsvRows,
  OPERATIONS_EXPORT_COPY,
  OPERATIONS_EXPORT_MAX_ROWS,
  OPERATIONS_EXPORT_PREVIEW_ROWS,
  OPERATIONS_EXPORT_ROW_COUNT_HEADER,
  type OperationsExportRow,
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

export interface PrintableLogsSummaryInput {
  totalRunningHours?: number;
  totalRunHours?: number;
  totalOtHours: number;
  totalBreakdowns: number;
  totalWorkingHours?: number;
  loggedDaysCount: number;
}

export interface PrintableSupervisorLogsModalProps {
  open: boolean;
  onClose: () => void;
  origin?: MorphOriginSource | null;
  /**
   * Already-loaded, filtered logs from the parent screen (e.g. `/running-logs`).
   * When provided (even if empty `[]`), the modal opens instantaneously in
   * preloaded mode with ZERO redundant network requests or loading skeletons,
   * and exports strictly the already-loaded rows.
   */
  logs?: MachineHourLog[];
  /** Optional total server count when parent data is paginated. */
  totalLogsCount?: number;
  /** Optional precomputed summary metrics matching `logs`. */
  preloadedSummary?: PrintableLogsSummaryInput;
  user: User;
  viewMode: "all" | "machine" | "client" | "operator";
  selectedEntityId: string;
  selectedEntityName?: string;
  selectedClientId?: string;
  selectedClientName?: string;
  selectedClientRecord?: {
    id?: string;
    company_name?: string | null;
    client_name?: string | null;
    city?: string | null;
    state?: string | null;
  } | null;
  selectedMachineId?: string;
  selectedOperatorId?: string;
  selectedOperatorRecord?: {
    id?: string;
    full_name?: string | null;
    phone?: string | null;
  } | null;
  selectedMonthValue: string;
  selectedSite?: string;
  selectedSiteRecord?: {
    id: string;
    client_id?: string | null;
    site_name?: string | null;
    street?: string | null;
    city?: string | null;
    district?: string | null;
    state?: string | null;
    state_name?: string | null;
    is_default?: boolean | null;
  } | null;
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

function computeLogsSummary(logs: readonly MachineHourLog[]) {
  let totalRunningHours = 0;
  let totalOtHours = 0;
  let totalBreakdowns = 0;
  let totalWorkingHours = 0;
  const uniqueDates = new Set<string>();

  for (const log of logs) {
    const startMtr = Number(log.start_meter ?? 0);
    const endMtr = Number(log.end_meter ?? startMtr);
    const diff = endMtr >= startMtr ? endMtr - startMtr : 0;
    const rawRun = log.running_hours ?? (diff <= 24 ? diff : 0);
    totalRunningHours += Math.max(0, Number(rawRun || 0));
    totalOtHours += Number(log.overtime_hours || 0);
    totalWorkingHours += calculateShiftWorkingHours(log);
    if (log.is_breakdown) totalBreakdowns++;
    if (log.log_date) uniqueDates.add(log.log_date.split("T")[0]);
  }

  return {
    totalRunningHours: Math.round(totalRunningHours * 10) / 10,
    totalOtHours: Math.round(totalOtHours * 10) / 10,
    totalBreakdowns,
    totalWorkingHours: Math.round(totalWorkingHours * 10) / 10,
    loggedDaysCount: uniqueDates.size,
  };
}

function toCsvExportRows(
  logs: readonly MachineHourLog[],
  context: {
    viewMode: "all" | "machine" | "client" | "operator";
    selectedEntityName?: string;
    selectedClientName?: string;
    supervisorName?: string;
    site?: string;
  }
): OperationsExportRow[] {
  return logs.map((log) => {
    const logAny = log as unknown as Record<string, unknown>;
    const machine = log.machine as Record<string, unknown> | undefined;
    const client = log.client as Record<string, unknown> | undefined;
    const operator = log.operator as Record<string, unknown> | undefined;
    const supervisor = logAny.supervisor as Record<string, unknown> | undefined;

    return {
      id: log.id,
      log_date: log.log_date,
      machine_code: String(
        logAny.machine_code || machine?.machine_code || machine?.machine_id || ""
      ),
      machine_model: String(machine?.model || ""),
      serial_number: String(machine?.serial_number || ""),
      client_name:
        (client?.company_name as string) ||
        (client?.client_name as string) ||
        (context.viewMode === "client"
          ? context.selectedClientName || context.selectedEntityName
          : null) ||
        null,
      client_code: (client?.code as string) || null,
      operator_name:
        (operator?.full_name as string) ||
        (logAny.operator_name as string) ||
        (context.viewMode === "operator" ? context.selectedEntityName : null) ||
        null,
      operator_phone: (operator?.phone as string) || null,
      supervisor_name:
        (supervisor?.full_name as string) || context.supervisorName || null,
      shift: log.shift || null,
      shift_code: log.shift_code || null,
      start_meter: log.start_meter ?? null,
      end_meter: log.end_meter ?? null,
      running_hours: log.running_hours ?? null,
      overtime_hours: log.overtime_hours ?? null,
      normal_working_hours: log.normal_working_hours ?? null,
      start_time: log.start_time || null,
      end_time: log.end_time || null,
      location:
        log.location ||
        (client?.city as string) ||
        context.site ||
        null,
      site: log.location || context.site || null,
      machine_condition: (logAny.machine_condition as string) || null,
      is_breakdown: Boolean(log.is_breakdown),
      breakdown_start_time: (logAny.breakdown_start_time as string) || null,
      breakdown_end_time: (logAny.breakdown_end_time as string) || null,
      breakdown_duration: (logAny.breakdown_duration as string) || null,
      breakdown_hours: (logAny.breakdown_hours as number | null) ?? null,
      breakdown_minutes: (logAny.breakdown_minutes as number | null) ?? null,
      maintenance_minutes: (logAny.maintenance_minutes as number | null) ?? null,
      remarks: log.remarks || null,
      idempotency_key: (logAny.idempotency_key as string) || null,
      created_at: log.created_at || null,
    };
  });
}

function triggerCsvBlobDownload(csvContent: string, filename: string): void {
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8" });
  const blobUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = blobUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 2_000);
}

export function PrintableSupervisorLogsModal({
  open,
  onClose,
  origin,
  logs: preloadedLogs,
  totalLogsCount,
  preloadedSummary,
  user,
  viewMode,
  selectedEntityId,
  selectedEntityName,
  selectedClientId,
  selectedClientName,
  selectedClientRecord = null,
  selectedMachineId,
  selectedOperatorId,
  selectedOperatorRecord = null,
  selectedMonthValue,
  selectedSite = "all",
  selectedSiteRecord = null,
  selectedClientMachineId = "all",
  machines = [],
  customStartDate,
  customEndDate,
  search,
  condition = "all",
  sort = "date-asc",
}: PrintableSupervisorLogsModalProps) {
  const { toast } = useToast();
  const [mounted, setMounted] = useState(false);
  const hasOrigin = Boolean(origin);
  const [isPreviewReady, setIsPreviewReady] = useState(!hasOrigin);
  const [isPrintPortalReady, setIsPrintPortalReady] = useState(!hasOrigin);

  // Defer heavy A4 report table & duplicate print portal until opening morph settles
  useEffect(() => {
    if (!open) {
      const t = window.setTimeout(() => {
        if (hasOrigin) {
          setIsPreviewReady(false);
          setIsPrintPortalReady(false);
        }
      }, morphMotion.overlay.targetCloseSettleMs + 60);
      return () => window.clearTimeout(t);
    }
    if (!hasOrigin) {
      setIsPreviewReady(true);
      setIsPrintPortalReady(true);
      return;
    }
    const timer = window.setTimeout(() => {
      startTransition(() => {
        setIsPreviewReady(true);
      });
    }, morphMotion.overlay.targetOpenSettleMs + 20);
    return () => window.clearTimeout(timer);
  }, [open, hasOrigin]);

  useEffect(() => {
    if (!open || !isPreviewReady) return;
    if (!hasOrigin) {
      setIsPrintPortalReady(true);
      return;
    }
    const rafId = window.requestAnimationFrame(() => {
      startTransition(() => {
        setIsPrintPortalReady(true);
      });
    });
    const handleBeforePrint = () => setIsPrintPortalReady(true);
    window.addEventListener("beforeprint", handleBeforePrint);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("beforeprint", handleBeforePrint);
    };
  }, [open, isPreviewReady, hasOrigin]);

  // When parent passes `logs`, open straight onto the loaded data without re-fetching.
  const isPreloadedMode = preloadedLogs !== undefined;

  const activeMonth = selectedMonthValue || getCurrentMonthNumber();
  const activeCondition = condition;
  const activeSite = normalizeOptionalExportText(selectedSite);
  const activeMachineId = normalizeOptionalExportId(selectedClientMachineId);

  const [fetchedLogs, setFetchedLogs] = useState<MachineHourLog[]>([]);
  const [isLoadingRemote, setIsLoadingRemote] = useState<boolean>(!isPreloadedMode);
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

  const [remoteMatchingCount, setRemoteMatchingCount] = useState<number | null>(
    null
  );
  const [countError, setCountError] = useState<string | null>(null);
  const [isStreamingCsv, setIsStreamingCsv] = useState(false);
  const [streamedRowsCount, setStreamedRowsCount] = useState(0);
  const csvAbortRef = useRef<AbortController | null>(null);
  const [supervisorLookup, setSupervisorLookup] = useState<{
    query: string;
    names: string[];
    byClient: Record<string, string[]>;
  }>({ query: "", names: [], byClient: {} });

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
    (viewMode === "client"
      ? normalizeOptionalExportId(selectedEntityId)
      : undefined);
  const normalizedMachineId =
    normalizeOptionalExportId(selectedMachineId) ??
    (viewMode === "machine"
      ? normalizeOptionalExportId(selectedEntityId)
      : undefined);
  const normalizedOperatorId =
    normalizeOptionalExportId(selectedOperatorId) ??
    (viewMode === "operator"
      ? normalizeOptionalExportId(selectedEntityId)
      : undefined);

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

  // Server count preflight ONLY for callers without preloaded logs.
  useEffect(() => {
    if (!open || isPreloadedMode) return;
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
            setRemoteMatchingCount(parsedCount);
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
          setRemoteMatchingCount(body.totalCount);
        }
        setCountError(body?.error || "Unable to determine export row count.");
      })
      .catch((err) => {
        if (!controller.signal.aborted && !isAbortError(err)) {
          setCountError("Unable to determine export row count.");
        }
      });

    return () => controller.abort();
  }, [open, isPreloadedMode, exportQueryString]);

  const needsRemoteUpgrade =
    isPreloadedMode &&
    totalLogsCount !== undefined &&
    preloadedLogs.length < totalLogsCount &&
    preloadedLogs.length < OPERATIONS_EXPORT_PREVIEW_ROWS;

  // Bounded preview fetch for remote callers OR when preloaded parent only holds a partial page.
  useEffect(() => {
    if (!open) {
      csvAbortRef.current?.abort();
      csvAbortRef.current = null;
      return;
    }
    if (isPreloadedMode && !needsRemoteUpgrade) return;

    let isCancelled = false;

    Promise.resolve()
      .then(() => {
        if (!isCancelled) setIsLoadingRemote(true);
        return getOperationsExportLogsAction(exportParams);
      })
      .then((res) => {
        if (isCancelled) return;
        if (res.success && res.logs) {
          setFetchedLogs(res.logs);
          if (res.summary) setFetchedMetrics(res.summary);
          if (typeof res.totalCount === "number") {
            setRemoteMatchingCount((prev) => prev ?? res.totalCount);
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
        if (!isCancelled) setIsLoadingRemote(false);
      });

    return () => {
      isCancelled = true;
    };
  }, [open, isPreloadedMode, needsRemoteUpgrade, exportParams]);

  // Resolve active dataset & metrics directly from preloaded logs when complete,
  // or seamlessly upgraded remote rows when parent had a truncated subset.
  const useRemoteFetched = !isPreloadedMode || (needsRemoteUpgrade && fetchedLogs.length > 0);
  const activeLogs = useMemo(
    () => (useRemoteFetched ? fetchedLogs : preloadedLogs),
    [useRemoteFetched, fetchedLogs, preloadedLogs]
  );

  const isLoadingLogs = useRemoteFetched ? isLoadingRemote : needsRemoteUpgrade && isLoadingRemote;

  const computedPreloadedSummary = useMemo(() => {
    if (!isPreloadedMode || useRemoteFetched) return null;
    if (preloadedSummary) {
      return {
        totalRunningHours:
          preloadedSummary.totalRunningHours ?? preloadedSummary.totalRunHours ?? 0,
        totalOtHours: preloadedSummary.totalOtHours,
        totalBreakdowns: preloadedSummary.totalBreakdowns,
        totalWorkingHours: preloadedSummary.totalWorkingHours,
        loggedDaysCount: preloadedSummary.loggedDaysCount,
      };
    }
    return computeLogsSummary(activeLogs);
  }, [isPreloadedMode, preloadedSummary, activeLogs]);

  const activeMetrics = isPreloadedMode && computedPreloadedSummary
    ? computedPreloadedSummary
    : fetchedMetrics;

  // Lazy zero-PII lookup for the assigned supervisor(s) of the active client/machines
  // (never falls back to the exporting admin user's name on client reports).
  const supervisorLookupQuery = useMemo(() => {
    if (!open || user.role === "operator") return "";

    if (viewMode === "client" && normalizedClientId) {
      const params = new URLSearchParams();
      params.set("clientIds", normalizedClientId);
      // Only include machines currently belonging to THIS client so historical logs
      // from a machine now assigned elsewhere cannot leak another client's supervisor.
      const ownClientMachineIds = machines
        .filter((m) => m.client_id === normalizedClientId && m.id && /^[0-9a-f-]{36}$/i.test(m.id))
        .map((m) => m.id as string)
        .sort()
        .slice(0, 100);
      if (ownClientMachineIds.length > 0) {
        params.set("machineIds", ownClientMachineIds.join(","));
      }
      return params.toString();
    }

    if (viewMode === "machine" && normalizedMachineId) {
      const params = new URLSearchParams();
      params.set("machineIds", normalizedMachineId);
      return params.toString();
    }

    if (viewMode === "operator") {
      const logClientIds = new Set<string>();
      for (const log of activeLogs) {
        if (log.client_id && /^[0-9a-f-]{36}$/i.test(log.client_id)) {
          logClientIds.add(log.client_id);
        }
      }
      if (logClientIds.size === 1) {
        const params = new URLSearchParams();
        params.set("clientIds", Array.from(logClientIds)[0]);
        return params.toString();
      }
    }

    return "";
  }, [
    open,
    user.role,
    viewMode,
    normalizedClientId,
    normalizedMachineId,
    machines,
    activeLogs,
  ]);

  const assignedSupervisorNames = useMemo(() => {
    if (!supervisorLookupQuery || supervisorLookup.query !== supervisorLookupQuery) {
      return undefined;
    }
    if (viewMode === "client" && normalizedClientId) {
      const clientNames = supervisorLookup.byClient[normalizedClientId];
      if (Array.isArray(clientNames) && clientNames.length > 0) {
        return clientNames;
      }
    }
    return supervisorLookup.names;
  }, [supervisorLookupQuery, supervisorLookup, viewMode, normalizedClientId]);
  const isLoadingSupervisors =
    Boolean(supervisorLookupQuery) &&
    supervisorLookup.query !== supervisorLookupQuery;

  useEffect(() => {
    if (!supervisorLookupQuery) return;
    const controller = new AbortController();

    fetch(`/api/operations/monitor/supervisors?${supervisorLookupQuery}`, {
      signal: controller.signal,
      credentials: "same-origin",
      headers: { Accept: "application/json" },
      cache: "no-store",
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`Supervisor lookup failed (${res.status})`);
        return (await res.json()) as {
          supervisorNames?: string[];
          supervisorsByClient?: Record<string, string[]>;
        };
      })
      .then((json) => {
        if (controller.signal.aborted) return;
        setSupervisorLookup({
          query: supervisorLookupQuery,
          names: Array.isArray(json.supervisorNames) ? json.supervisorNames : [],
          byClient:
            json.supervisorsByClient && typeof json.supervisorsByClient === "object"
              ? json.supervisorsByClient
              : {},
        });
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        console.error("[PrintableSupervisorLogsModal] Supervisor lookup error:", err);
        setSupervisorLookup({ query: supervisorLookupQuery, names: [], byClient: {} });
      });

    return () => controller.abort();
  }, [supervisorLookupQuery]);

  const matchingCount = isPreloadedMode
    ? totalLogsCount !== undefined
      ? totalLogsCount
      : activeLogs.length
    : remoteMatchingCount;

  const effectiveCountError = isPreloadedMode ? null : countError;

  const countsExceedMaximum =
    matchingCount !== null && matchingCount > OPERATIONS_EXPORT_MAX_ROWS;
  const previewTruncated =
    matchingCount !== null && activeLogs.length < matchingCount;

  const handleCancelCsv = useCallback(() => {
    if (csvAbortRef.current) {
      csvAbortRef.current.abort();
    }
  }, []);

  const handleExportCsv = useCallback(async () => {
    if (isLoadingLogs || countsExceedMaximum || isStreamingCsv) return;

    // Preloaded mode: export strictly in-memory ONLY when 100% of matching logs are loaded.
    // Whenever previewTruncated is true, stream full rows from /api/operations/export so zero data is missed.
    if (isPreloadedMode && !previewTruncated) {
      if (activeLogs.length === 0) return;
      try {
        const csvRows = toCsvExportRows(activeLogs, {
          viewMode,
          selectedEntityName,
          selectedClientName,
          supervisorName: user.full_name,
          site: activeSite,
        });
        const csvContent =
          serializeOperationsExportCsvHeader() +
          serializeOperationsExportCsvRows(csvRows);
        const scopeName =
          selectedEntityName || selectedClientName || viewMode || "operations";
        const filename = buildOperationsExportFileName(
          scopeName,
          activeMonth === "custom" ? customStartDate : undefined,
          activeMonth === "custom" ? customEndDate : undefined
        );
        triggerCsvBlobDownload(csvContent, filename);
        const msg = formatOperationsExportSuccessToast(csvRows.length);
        toast("success", msg.title, msg.description);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to generate CSV export.";
        toast("error", OPERATIONS_EXPORT_COPY.exportErrorTitle, message);
      }
      return;
    }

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
    isPreloadedMode,
    previewTruncated,
    activeLogs,
    viewMode,
    selectedEntityName,
    selectedClientName,
    user.full_name,
    activeSite,
    activeMonth,
    customStartDate,
    customEndDate,
    exportQueryString,
    matchingCount,
    toast,
  ]);

  const totalRunningHours = activeMetrics.totalRunningHours;
  const totalOtHours = activeMetrics.totalOtHours;
  const totalBreakdowns = activeMetrics.totalBreakdowns;
  const totalWorkingHours =
    activeMetrics.totalWorkingHours ??
    activeLogs.reduce((acc, l) => acc + calculateShiftWorkingHours(l), 0);

  const doPrint = () => {
    if (isLoadingLogs || activeLogs.length === 0) return;
    let pdfFileName = "";

    if (viewMode === "operator") {
      const firstOpObj = activeLogs[0]?.operator as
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
        activeLogs[0]?.machine) as Record<string, unknown> | undefined;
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
        activeLogs.find((l) => l.machine_id === activeMachineId)?.machine) as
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
          (activeLogs[0]?.client as Record<string, unknown> | undefined)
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
    if (isLoadingLogs || activeLogs.length === 0) return;
    if (!isPreloadedMode && previewTruncated) return;
    const { exportSupervisorRunningLogsToExcel } = await import(
      "@/lib/utils/supervisor-logs-export"
    );
    exportSupervisorRunningLogsToExcel({
      logs: activeLogs,
      viewMode,
      selectedEntityId,
      selectedClientId,
      selectedClientName,
      selectedMachineId,
      selectedOperatorId,
      selectedMonthValue: activeMonth,
      supervisorName: user.full_name,
      selectedSite: activeSite ?? "all",
      selectedSiteRecord,
      selectedClientMachineId: activeMachineId ?? "all",
      machines,
      customStartDate: activeMonth === "custom" ? customStartDate : undefined,
      customEndDate: activeMonth === "custom" ? customEndDate : undefined,
    });
  };

  const reportProps = useMemo(
    () => ({
      logs: activeLogs,
      user,
      viewMode,
      selectedEntityId,
      selectedEntityName,
      selectedClientId,
      selectedClientName,
      selectedClientRecord,
      selectedMonth: activeMonth,
      customStartDate: activeMonth === "custom" ? customStartDate : undefined,
      customEndDate: activeMonth === "custom" ? customEndDate : undefined,
      totalRunningHours,
      totalOtHours,
      totalBreakdowns,
      totalWorkingHours,
      selectedSite: activeSite ?? "all",
      selectedSiteRecord,
      selectedOperatorRecord,
      assignedSupervisorNames,
      isLoadingSupervisors,
      selectedClientMachineId: activeMachineId ?? "all",
      condition: activeCondition,
      search,
      sort,
      machines,
    }),
    [
      activeLogs,
      user,
      viewMode,
      selectedEntityId,
      selectedEntityName,
      selectedClientId,
      selectedClientName,
      selectedClientRecord,
      activeMonth,
      customStartDate,
      customEndDate,
      totalRunningHours,
      totalOtHours,
      totalBreakdowns,
      totalWorkingHours,
      activeSite,
      selectedSiteRecord,
      selectedOperatorRecord,
      assignedSupervisorNames,
      isLoadingSupervisors,
      activeMachineId,
      activeCondition,
      search,
      sort,
      machines,
    ]
  );

  const printStylesheetCss = useMemo(
    () =>
      getPrintStylesheet(PRINT_DOC_ID, PREVIEW_ID, {
        includePreviewStyles: true,
        includeKpiStrip: true,
      }),
    []
  );

  return (
    <>
      <style>{printStylesheetCss}</style>

      {mounted &&
        open &&
        isPreviewReady &&
        isPrintPortalReady &&
        createPortal(
          <div id={PRINT_DOC_ID}>
            <SupervisorPrintTable {...reportProps} />
          </div>,
          document.body
        )}

      <Modal
        open={open}
        onClose={handleModalClose}
        origin={origin}
        title={
          <div className="flex items-center justify-between w-full pr-6">
            <span className="text-base font-extrabold text-[var(--color-ink)]">
              {getOperationsExportModalTitle(viewMode)}
            </span>
          </div>
        }
        size="xl"
        footer={
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-end gap-2.5 w-full no-print">
            {(isLoadingLogs || effectiveCountError) && (
              <div className="text-xs font-medium flex items-center gap-1.5 sm:mr-auto text-[var(--color-mute)]">
                {isLoadingLogs ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 text-sky-500 animate-spin shrink-0" />
                    <span>{OPERATIONS_EXPORT_COPY.preparingCountLabel}</span>
                  </>
                ) : (
                  <span className="text-rose-600 dark:text-rose-400">
                    {effectiveCountError}
                  </span>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 min-[420px]:grid-cols-2 sm:flex sm:flex-row sm:items-center sm:justify-end gap-2 w-full sm:w-auto">
              <button
                type="button"
                onClick={handleExportExcel}
                disabled={
                  isLoadingLogs ||
                  activeLogs.length === 0 ||
                  countsExceedMaximum ||
                  (!isPreloadedMode && previewTruncated)
                }
                title={
                  !isPreloadedMode && previewTruncated
                    ? "Excel export is limited to the 5,000-row preview. Use CSV for the complete export."
                    : undefined
                }
                className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-3.5 sm:px-4 py-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-bold text-xs hover:bg-emerald-500/20 disabled:opacity-50 disabled:cursor-not-allowed transition-all inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer shadow-2xs touch-manipulation"
              >
                {isLoadingLogs ? (
                  <Loader2 className="h-4 w-4 animate-spin text-emerald-600 dark:text-emerald-400 shrink-0" />
                ) : (
                  <FileSpreadsheet className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                )}
                <span>Export Excel (.xlsx)</span>
              </button>

              {isStreamingCsv ? (
                <button
                  type="button"
                  onClick={handleCancelCsv}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-3.5 sm:px-4 py-2 rounded-xl border border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300 font-bold text-xs hover:bg-rose-500/20 transition-all inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer shadow-2xs touch-manipulation"
                >
                  <X className="h-4 w-4 shrink-0" />
                  <span>{OPERATIONS_EXPORT_COPY.cancelExportLabel}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleExportCsv}
                  disabled={
                    isLoadingLogs ||
                    effectiveCountError !== null ||
                    countsExceedMaximum ||
                    activeLogs.length === 0
                  }
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-3.5 sm:px-4 py-2 rounded-xl border border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300 font-bold text-xs hover:bg-sky-500/20 disabled:opacity-50 disabled:cursor-not-allowed transition-all inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer shadow-2xs touch-manipulation"
                >
                  <FileDown className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" />
                  <span>{OPERATIONS_EXPORT_COPY.exportCsvLabel}</span>
                </button>
              )}

              <button
                type="button"
                onClick={doPrint}
                disabled={isLoadingLogs || activeLogs.length === 0}
                className="min-[420px]:col-span-2 sm:col-span-1 w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 sm:px-5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold text-xs shadow-md transition-all inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer touch-manipulation"
              >
                {isLoadingLogs ? (
                  <Loader2 className="h-4 w-4 animate-spin text-white shrink-0" />
                ) : (
                  <Printer className="h-4 w-4 shrink-0" />
                )}
                <span>{OPERATIONS_EXPORT_COPY.printLabel}</span>
              </button>
            </div>
          </div>
        }
      >
        <div className="max-w-full space-y-3">
          <SupervisorPrintControls
            matchingCount={matchingCount}
            countsExceedMaximum={countsExceedMaximum}
            previewTruncated={previewTruncated}
            previewCount={activeLogs.length}
            isPreloadedMode={isPreloadedMode}
            isStreamingCsv={isStreamingCsv}
            streamedRowsCount={streamedRowsCount}
            onCancelCsv={handleCancelCsv}
          />

          <div
            id={PREVIEW_ID}
            tabIndex={0}
            role="region"
            aria-label="Printable report preview"
            className="max-w-full overflow-x-auto flex justify-start sm:justify-center py-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)] rounded-lg"
          >
            {isLoadingLogs || !isPreviewReady ? (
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
