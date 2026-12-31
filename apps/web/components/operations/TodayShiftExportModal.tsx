"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef, useSyncExternalStore, startTransition } from "react";
import { createPortal } from "react-dom";
import { morphMotion } from "@reachinternational/design-tokens";
import { Modal, Button, useToast, Badge, Skeleton } from "@/components/ui";
import type { MorphOriginSource } from "@/components/ui/MorphSurface";
import type { User } from "@/lib/types/database";
import type { TodayShiftMonitorRow } from "@/lib/data/operations/today-shift-monitor";
import {
  formatDate,
  getEffectiveOperationsStatus,
  getISTDateString,
  summarizeRoster,
} from "@reachinternational/utils";
import {
  handleBrowserPrint,
  isUuid,
  MONTH_NAMES,
  PDFReportHeader,
  PDFKPIStrip,
  PDFSignatureBlock,
  PDFTableWrapper,
  getPrintStylesheet,
} from "@/components/pdf";
import { formatShiftLabel } from "@/lib/operations/monitor-format";
import { Printer, FileSpreadsheet } from "lucide-react";

const PRINT_DOC_ID = "printable-today-shifts-document";
const PREVIEW_ID = "printable-today-shifts-document-preview";
const REPORT_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const subscribeNoop = () => () => {};
const getClientMounted = () => true;
const getServerMounted = () => false;

export interface TodayShiftExportModalProps {
  open: boolean;
  onClose: () => void;
  origin?: MorphOriginSource | null;
  rows: TodayShiftMonitorRow[];
  user?: User;
  dateStr?: string;
  endDate?: string;
}

const formatTime12H = (t?: string | null): string => {
  if (!t) return "—";
  try {
    const [h, m] = t.split(":").map(Number);
    if (isNaN(h)) return t;
    const ampm = h >= 12 ? "PM" : "AM";
    const h12 = h % 12 || 12;
    return `${h12}:${String(m || 0).padStart(2, "0")} ${ampm}`;
  } catch {
    return t;
  }
};

/** Deterministic "24 Dec 2026" formatter without locale/timezone hydration drift. */
function formatMediumDate(dateStr?: string | null): string {
  if (!dateStr) return "—";
  const clean = dateStr.trim().split("T")[0];
  const parts = clean.split("-");
  let year: number;
  let month: number;
  let day: number;
  if (parts.length === 3 && parts[0].length === 4) {
    year = Number.parseInt(parts[0], 10);
    month = Number.parseInt(parts[1], 10);
    day = Number.parseInt(parts[2], 10);
  } else if (parts.length === 3 && parts[2].length === 4) {
    day = Number.parseInt(parts[0], 10);
    month = Number.parseInt(parts[1], 10);
    year = Number.parseInt(parts[2], 10);
  } else {
    return formatDate(dateStr);
  }
  const monthKey = String(month).padStart(2, "0");
  const monthMeta = MONTH_NAMES.find((m) => m.value === monthKey);
  if (!monthMeta || !Number.isFinite(day) || !Number.isFinite(year)) {
    return formatDate(dateStr);
  }
  return `${String(day).padStart(2, "0")} ${monthMeta.short} ${year}`;
}

function normalizeShiftKey(value?: string | null): string {
  return (value ?? "")
    .trim()
    .toLowerCase()
    .replace(/^shift\s*/i, "")
    .replace(/\s+/g, " ");
}

function formatSupervisorSignatureName(names: string[], loading: boolean): string {
  if (loading && names.length === 0) return "Loading…";
  if (names.length === 0) return "—";
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]}, ${names[1]}`;
  return `${names[0]} +${names.length - 1}`;
}

const TodayShiftsReportContent = React.memo(function TodayShiftsReportContent({
  rows,
  dateStr,
  endDate,
  userName,
  supervisorNames,
  isLoadingSupervisors,
}: {
  rows: TodayShiftMonitorRow[];
  dateStr: string;
  endDate?: string;
  userName: string;
  supervisorNames: string[];
  isLoadingSupervisors: boolean;
}) {
  const summary = summarizeRoster(rows);
  const { total, entered, pending, unassigned, breakdown, maintenance } = summary;
  const totalRunningHours = rows.reduce(
    (acc, r) => acc + (typeof r.running_hours === "number" ? r.running_hours : 0),
    0
  );

  const isRange = Boolean(endDate && endDate > dateStr);
  const reportDateLabel =
    isRange && endDate
      ? `${formatMediumDate(dateStr)} – ${formatMediumDate(endDate)}`
      : formatMediumDate(dateStr);
  const printDateLabel = formatMediumDate(getISTDateString());

  const uniqueClients = useMemo(() => {
    const seen = new Set<string>();
    const names: string[] = [];
    for (const r of rows) {
      const name = r.client_name?.trim();
      if (!name || name === "—" || isUuid(name)) continue;
      const key = name.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        names.push(name);
      }
    }
    return names;
  }, [rows]);

  const clientSignatureName =
    uniqueClients.length === 1
      ? uniqueClients[0]
      : uniqueClients.length > 1
        ? "All Clients"
        : "—";
  const clientSignatureRole =
    uniqueClients.length > 1
      ? `(${uniqueClients.length} Clients)`
      : "(Client Representative)";

  const kpis = [
    { label: "Total Shifts", value: String(total) },
    { label: "Entered Logs", value: String(entered), valueColor: "text-emerald-700" },
    { label: "Pending Logs", value: String(pending), valueColor: "text-amber-700" },
    { label: "Unassigned", value: String(unassigned), valueColor: "text-red-700" },
    ...(breakdown > 0
      ? [{ label: "Breakdown", value: String(breakdown), valueColor: "text-rose-700" }]
      : []),
    ...(maintenance > 0
      ? [{ label: "Maintenance", value: String(maintenance), valueColor: "text-amber-700" }]
      : []),
    { label: "Total Running Hours", value: `${totalRunningHours.toFixed(1)}h`, valueColor: "text-sky-700" },
  ];

  const signatures = [
    {
      heading: "Site Supervisor",
      name: formatSupervisorSignatureName(supervisorNames, isLoadingSupervisors),
      role: "(Site Supervisor)",
      detail: reportDateLabel,
    },
    {
      heading: "Client",
      name: clientSignatureName,
      role: clientSignatureRole,
      detail: reportDateLabel,
    },
    {
      heading: "Authorized Signatory",
      name: "Reach International",
      role: "(Authorized Signatory)",
      detail: reportDateLabel,
    },
  ];

  return (
    <div className="pdf-document today-shifts-pdf-doc w-full min-w-[680px] sm:min-w-0 max-w-[210mm] bg-white text-neutral-900 p-5 sm:p-6 space-y-4 rounded-sm border border-neutral-200/80 shadow-xs">
      {/* Centralized PDF Header */}
      <PDFReportHeader
        title="TODAY'S SHIFT LOGS MONITOR"
        subtitle="Daily Operational Shift Coverage, Operator Roster & Hour Meter Readings"
        logoClassName="h-12 sm:h-14"
        metadataItems={[
          { label: isRange ? "Period" : "Date", value: reportDateLabel },
          { label: "Generated By", value: userName },
          { label: "Print Date", value: printDateLabel },
        ]}
      />

      {/* KPI Summary Strip */}
      <PDFKPIStrip items={kpis} />

      {/* A4-Optimized Table */}
      <PDFTableWrapper className="justify-start overflow-x-visible">
        <table className="today-shifts-table w-full table-fixed text-[10px] text-left border-collapse">
          <colgroup>
            <col style={{ width: "4%" }} />
            {isRange && <col style={{ width: "10%" }} />}
            <col style={{ width: isRange ? "16%" : "19%" }} />
            <col style={{ width: isRange ? "18%" : "20%" }} />
            <col style={{ width: isRange ? "17%" : "20%" }} />
            <col style={{ width: isRange ? "14%" : "15%" }} />
            <col style={{ width: isRange ? "11%" : "12%" }} />
            <col style={{ width: "10%" }} />
          </colgroup>
          <thead>
            <tr className="bg-neutral-100 text-neutral-700 font-semibold border-b border-neutral-300 text-[9.5px] leading-tight">
              <th className="text-center py-2 px-1 align-middle">#</th>
              {isRange && <th className="py-2 px-1.5 align-middle whitespace-nowrap">Date</th>}
              <th className="py-2 px-1.5 align-middle">Operator</th>
              <th className="py-2 px-1.5 align-middle">Machine</th>
              <th className="py-2 px-1.5 align-middle">Client / Site</th>
              <th className="py-2 px-1.5 align-middle whitespace-nowrap">Shift &amp; Timing</th>
              <th className="text-center py-2 px-1 align-middle">Status</th>
              <th className="text-right py-2 px-1.5 align-middle">HMR Reading</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, idx) => {
              const effectiveStatus = getEffectiveOperationsStatus(r);
              const isEntered = effectiveStatus === "entered";
              const isBreakdown = effectiveStatus === "breakdown";
              const isMaintenance = effectiveStatus === "maintenance";
              const isUnassigned = effectiveStatus === "unassigned" || !r.operator_id;
              const statusLabel = isEntered
                ? "Entered"
                : isBreakdown
                  ? "Breakdown"
                  : isMaintenance
                    ? "Maintenance"
                    : isUnassigned
                      ? "Unassigned"
                      : "Pending";
              const statusColors = isEntered
                ? { bg: "#ecfdf5", fg: "#059669", bd: "#a7f3d0" }
                : isBreakdown
                  ? { bg: "#fef2f2", fg: "#dc2626", bd: "#fecaca" }
                  : isMaintenance
                    ? { bg: "#eff6ff", fg: "#2563eb", bd: "#bfdbfe" }
                    : isUnassigned
                      ? { bg: "#fef2f2", fg: "#dc2626", bd: "#fecaca" }
                      : { bg: "#fffbeb", fg: "#d97706", bd: "#fde68a" };

              const timings =
                r.shift_start && r.shift_end
                  ? `${formatTime12H(r.shift_start)} – ${formatTime12H(r.shift_end)}`
                  : "—";

              const isVariableShift = r.client_shift_type === "variable" && !r.shift_code;
              const shiftPrimaryLabel = isVariableShift
                ? "Variable"
                : r.shift_code
                  ? formatShiftLabel(r.shift_code)
                  : "—";
              const shiftNameTrimmed = r.shift_name?.trim() || "";
              const showShiftName =
                Boolean(shiftNameTrimmed) &&
                normalizeShiftKey(shiftNameTrimmed) !== normalizeShiftKey(r.shift_code) &&
                normalizeShiftKey(shiftNameTrimmed) !== normalizeShiftKey(shiftPrimaryLabel);

              const machineModel = r.machine_model?.trim() || "";
              const machineSerial = r.machine_serial_number?.trim() || "";
              const machineIdCode = r.machine_code?.trim() || "";
              const primaryMachineLine = machineModel || machineSerial || machineIdCode || "-";
              const secondaryMachineLine = machineModel
                ? machineSerial || "-"
                : machineSerial && machineSerial !== primaryMachineLine
                  ? machineSerial
                  : "-";
              const showTertiaryMachineId =
                Boolean(machineIdCode) &&
                machineIdCode !== primaryMachineLine &&
                machineIdCode !== secondaryMachineLine;

              return (
                <tr
                  key={
                    r.operator_id
                      ? `${r.log_date ?? dateStr}-${r.operator_id}-${r.machine_id}-${idx}`
                      : `unassigned-${r.log_date ?? dateStr}-${r.machine_id}-${idx}`
                  }
                  className={idx % 2 === 0 ? "bg-white" : "bg-neutral-50/60"}
                  style={{ borderBottom: "1px solid #ebebeb" }}
                >
                  <td className="text-center font-mono text-[9.5px] text-neutral-500 py-2 px-1 align-middle">
                    {idx + 1}
                  </td>

                  {isRange && (
                    <td className="py-2 px-1.5 font-mono text-[9px] text-neutral-700 whitespace-nowrap align-middle tabular-nums">
                      {r.log_date ? formatDate(r.log_date) : "—"}
                    </td>
                  )}

                  <td className="py-2 px-1.5 align-middle min-w-0">
                    {isUnassigned ? (
                      <span className="text-neutral-400 font-medium text-[11px]">-</span>
                    ) : (
                      <>
                        <div className="font-semibold text-[10.5px] leading-snug text-neutral-900 truncate">
                          {r.operator_name || "-"}
                        </div>
                        {(r.operator_employee_id || r.operator_phone) && (
                          <div className="text-[8px] leading-tight text-neutral-500 font-mono whitespace-nowrap truncate mt-0.5">
                            {r.operator_employee_id && (
                              <span className="font-semibold text-sky-700">
                                {r.operator_employee_id}
                              </span>
                            )}
                            {r.operator_employee_id && r.operator_phone && (
                              <span className="mx-1 text-neutral-400">·</span>
                            )}
                            {r.operator_phone && <span>{r.operator_phone}</span>}
                          </div>
                        )}
                      </>
                    )}
                  </td>

                  <td className="py-2 px-1.5 align-middle min-w-0">
                    <div className="font-semibold text-[10px] leading-snug text-neutral-900 whitespace-nowrap truncate">
                      {primaryMachineLine}
                    </div>
                    <div className="font-mono text-[9px] leading-snug text-neutral-700 whitespace-nowrap truncate">
                      {secondaryMachineLine}
                    </div>
                    {showTertiaryMachineId && (
                      <div className="font-mono text-[8px] leading-tight text-neutral-500 whitespace-nowrap truncate">
                        {machineIdCode}
                      </div>
                    )}
                  </td>

                  <td className="py-2 px-1.5 align-middle min-w-0">
                    <div className="text-[10px] leading-snug text-neutral-900 font-medium break-words">
                      {r.client_name || "-"}
                    </div>
                    {(r.client_code || r.client_id || r.client_city || r.site_name) && (
                      <div className="text-[8.5px] leading-tight text-neutral-500 font-mono flex flex-wrap items-center gap-x-1 mt-0.5">
                        {(r.client_code || r.client_id) && (
                          <span className="whitespace-nowrap">{r.client_code || r.client_id}</span>
                        )}
                        {(r.client_code || r.client_id) && (r.client_city || r.site_name) && (
                          <span>·</span>
                        )}
                        {(r.client_city || r.site_name) && (
                          <span className="font-sans font-medium text-neutral-700 truncate">
                            {r.client_city || r.site_name}
                          </span>
                        )}
                      </div>
                    )}
                  </td>

                  <td className="py-2 px-1.5 align-middle min-w-0">
                    <div className="text-[10px] leading-snug font-semibold text-neutral-800 whitespace-nowrap truncate">
                      {shiftPrimaryLabel}
                      {showShiftName && (
                        <span className="font-normal text-neutral-500"> ({shiftNameTrimmed})</span>
                      )}
                    </div>
                    <div className="text-[8.5px] leading-tight text-neutral-500 font-mono tabular-nums whitespace-nowrap mt-0.5">
                      {timings}
                    </div>
                  </td>

                  <td className="py-2 px-1 text-center align-middle">
                    <span
                      style={{
                        display: "inline-block",
                        padding: "2px 9px",
                        borderRadius: "9999px",
                        fontSize: "8.5px",
                        fontWeight: 700,
                        lineHeight: 1.25,
                        letterSpacing: "0.02em",
                        textTransform: "uppercase",
                        whiteSpace: "nowrap",
                        backgroundColor: statusColors.bg,
                        color: statusColors.fg,
                        border: `1px solid ${statusColors.bd}`,
                      }}
                    >
                      {statusLabel}
                    </span>
                  </td>

                  <td className="py-2 px-1.5 text-right font-mono text-[9.5px] align-middle">
                    {isEntered ? (
                      <div className="whitespace-nowrap">
                        <div className="font-semibold text-neutral-900 tabular-nums">
                          {r.start_meter ?? 0} → {r.end_meter ?? 0}
                        </div>
                        {r.running_hours != null && (
                          <div className="text-[8.5px] font-bold text-sky-600 tabular-nums">
                            {r.running_hours} hrs
                          </div>
                        )}
                      </div>
                    ) : (
                      <span className="text-neutral-400">—</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </PDFTableWrapper>

      {/* Signature Section */}
      <PDFSignatureBlock columns={signatures} />
    </div>
  );
});

export function TodayShiftExportModal({
  open,
  onClose,
  origin,
  rows,
  user,
  dateStr: dateStrProp,
  endDate: endDateProp,
}: TodayShiftExportModalProps) {
  const { toast } = useToast();
  const mounted = useSyncExternalStore(subscribeNoop, getClientMounted, getServerMounted);
  const [isPreviewReady, setIsPreviewReady] = useState(false);
  const [isPrintPortalReady, setIsPrintPortalReady] = useState(false);
  const [isExportingExcel, setIsExportingExcel] = useState(false);
  const [supervisorLookup, setSupervisorLookup] = useState<{
    query: string;
    names: string[];
  }>({ query: "", names: [] });
  const isPreviewReadyRef = useRef(isPreviewReady);
  const pendingSupervisorLookupRef = useRef<{
    query: string;
    names: string[];
  } | null>(null);

  useEffect(() => {
    isPreviewReadyRef.current = isPreviewReady;
  }, [isPreviewReady]);

  const dateStr = useMemo(() => dateStrProp || getISTDateString(), [dateStrProp]);
  const userName = user?.full_name || "Manager";

  // Defer heavy HTML report DOM until opening morph finishes so frames never hitch and height stays fixed.
  // Stagger the hidden duplicate print portal 1 frame after preview so both don't commit together.
  useEffect(() => {
    if (!open) {
      pendingSupervisorLookupRef.current = null;
      isPreviewReadyRef.current = false;
      const resetTimer = window.setTimeout(() => {
        setIsPreviewReady(false);
        setIsPrintPortalReady(false);
      }, morphMotion.overlay.targetCloseSettleMs + 60);
      return () => window.clearTimeout(resetTimer);
    }
    const timer = window.setTimeout(() => {
      isPreviewReadyRef.current = true;
      startTransition(() => {
        setIsPreviewReady(true);
        if (pendingSupervisorLookupRef.current) {
          setSupervisorLookup(pendingSupervisorLookupRef.current);
          pendingSupervisorLookupRef.current = null;
        }
      });
    }, morphMotion.overlay.targetOpenSettleMs + 20);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open || !isPreviewReady) {
      setIsPrintPortalReady(false);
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
  }, [open, isPreviewReady]);

  const lookupKeys = useMemo(() => {
    const clientIds = new Set<string>();
    const machineIds = new Set<string>();
    for (const r of rows) {
      if (r.client_id && REPORT_UUID_RE.test(r.client_id)) clientIds.add(r.client_id);
      if (r.machine_id && REPORT_UUID_RE.test(r.machine_id)) machineIds.add(r.machine_id);
    }
    return {
      clientIds: Array.from(clientIds).sort(),
      machineIds: Array.from(machineIds).sort(),
    };
  }, [rows]);

  const lookupQueryString = useMemo(() => {
    const params = new URLSearchParams();
    if (lookupKeys.clientIds.length > 0) {
      params.set("clientIds", lookupKeys.clientIds.join(","));
    }
    if (lookupKeys.machineIds.length > 0) {
      params.set("machineIds", lookupKeys.machineIds.join(","));
    }
    return params.toString();
  }, [lookupKeys]);

  const activeQuery = open ? lookupQueryString : "";
  const supervisorNames =
    activeQuery && supervisorLookup.query === activeQuery
      ? supervisorLookup.names
      : [];
  const isLoadingSupervisors =
    Boolean(activeQuery) && supervisorLookup.query !== activeQuery;

  // Lazy lookup of client supervisors when modal opens (zero extra cost on /operations load)
  useEffect(() => {
    if (!activeQuery) return;

    const controller = new AbortController();

    fetch(`/api/operations/monitor/supervisors?${activeQuery}`, {
      signal: controller.signal,
      credentials: "same-origin",
      headers: { Accept: "application/json" },
      cache: "no-store",
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`Supervisor lookup failed (${res.status})`);
        return (await res.json()) as { supervisorNames?: string[] };
      })
      .then((json) => {
        if (controller.signal.aborted) return;
        const nextLookup = {
          query: activeQuery,
          names: Array.isArray(json.supervisorNames) ? json.supervisorNames : [],
        };
        if (isPreviewReadyRef.current) {
          setSupervisorLookup(nextLookup);
        } else {
          pendingSupervisorLookupRef.current = nextLookup;
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        console.error("[TodayShiftExportModal] Supervisor lookup error:", err);
        const emptyLookup = { query: activeQuery, names: [] };
        if (isPreviewReadyRef.current) {
          setSupervisorLookup(emptyLookup);
        } else {
          pendingSupervisorLookupRef.current = emptyLookup;
        }
      });

    return () => {
      controller.abort();
    };
  }, [activeQuery]);

  const isRange = Boolean(endDateProp && endDateProp > dateStr);
  const effectiveEndDate = isRange ? endDateProp : undefined;
  const pdfFileName =
    effectiveEndDate
      ? `Shift_Monitor_${dateStr}_to_${effectiveEndDate}`
      : `Shift_Monitor_${dateStr}`;

  const printStylesheetCss = useMemo(
    () =>
      `${getPrintStylesheet(PRINT_DOC_ID, PREVIEW_ID, {
        includePreviewStyles: true,
        includeKpiStrip: true,
      })}
      #${PREVIEW_ID} .today-shifts-pdf-doc .pdf-report-header p {
        font-size: 8.5px !important;
        line-height: 1.25 !important;
      }
      @media print {
        #${PRINT_DOC_ID} {
          position: static !important;
          width: 100% !important;
          max-width: 100% !important;
        }
        #${PRINT_DOC_ID} .today-shifts-pdf-doc {
          width: 100% !important;
          min-width: 0 !important;
          max-width: 100% !important;
          padding: 0 !important;
          margin: 0 !important;
          border: none !important;
          border-radius: 0 !important;
          box-shadow: none !important;
        }
        #${PRINT_DOC_ID} .today-shifts-pdf-doc .pdf-report-header p {
          font-size: 8.5px !important;
          line-height: 1.25 !important;
        }
        #${PRINT_DOC_ID} .today-shifts-table {
          min-width: 0 !important;
          width: 100% !important;
          table-layout: fixed !important;
        }
        #${PRINT_DOC_ID} .today-shifts-table tr {
          break-inside: avoid !important;
          page-break-inside: avoid !important;
        }
        #${PRINT_DOC_ID} .today-shifts-table thead {
          display: table-header-group !important;
        }
        #${PRINT_DOC_ID} .today-shifts-table,
        #${PRINT_DOC_ID} .today-shifts-table * {
          -webkit-print-color-adjust: exact !important;
          print-color-adjust: exact !important;
        }
      }`,
    []
  );

  const handleExportExcel = useCallback(async () => {
    if (rows.length === 0) {
      toast("info", "No Data", "No shifts available to export for this date.");
      return;
    }
    if (isExportingExcel) return;
    setIsExportingExcel(true);
    try {
      const { exportTodayShiftLogsToExcel } = await import(
        "@/lib/utils/today-shift-export"
      );
      exportTodayShiftLogsToExcel(rows, dateStr, effectiveEndDate);
      toast("success", "Excel Exported", `Shift logs saved to ${pdfFileName}.xlsx`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to generate Excel file.";
      toast("error", "Export Failed", msg);
    } finally {
      setIsExportingExcel(false);
    }
  }, [rows, dateStr, effectiveEndDate, pdfFileName, toast, isExportingExcel]);

  const handlePrintPdf = useCallback(() => {
    if (rows.length === 0) {
      toast("info", "No Data", "No shifts available to export for this date.");
      return;
    }
    setIsPrintPortalReady(true);
    handleBrowserPrint(pdfFileName);
  }, [rows.length, pdfFileName, toast]);

  const isToday = dateStr === getISTDateString();

  return (
    <>
      {/* Centralized Print Stylesheet + A4 Fitting Overrides */}
      <style>{printStylesheetCss}</style>

      {/* Print Portal (staggered 1 frame after preview settles so opening morph stays 60fps) */}
      {mounted &&
        open &&
        isPreviewReady &&
        isPrintPortalReady &&
        createPortal(
          <div id={PRINT_DOC_ID}>
            <TodayShiftsReportContent
              rows={rows}
              dateStr={dateStr}
              endDate={effectiveEndDate}
              userName={userName}
              supervisorNames={supervisorNames}
              isLoadingSupervisors={isLoadingSupervisors}
            />
          </div>,
          document.body
        )}

      {/* Interactive Modal */}
      <Modal
        open={open}
        onClose={onClose}
        origin={origin}
        title={
          <div className="flex items-center gap-2 pr-6">
            <span className="text-base sm:text-lg font-extrabold text-[var(--color-ink)]">
              {effectiveEndDate
                ? `Export Shift Logs (${formatMediumDate(dateStr)} – ${formatMediumDate(effectiveEndDate)})`
                : isToday
                ? "Export Today's Shift Logs"
                : `Export Shift Logs (${formatMediumDate(dateStr)})`}
            </span>
            <Badge variant="info" className="text-[10px] font-mono px-2 py-0.5">
              {effectiveEndDate
                ? `${formatMediumDate(dateStr)} – ${formatMediumDate(effectiveEndDate)}`
                : formatMediumDate(dateStr)}
            </Badge>
          </div>
        }
        size="xl"
        bodyClassName="bg-[var(--color-canvas)] p-0 overflow-hidden"
        footer={
          <div className="grid grid-cols-1 min-[420px]:grid-cols-2 sm:flex sm:flex-row sm:items-center sm:justify-end gap-2 w-full pt-1 no-print">
            <Button
              variant="outline"
              onClick={handleExportExcel}
              loading={isExportingExcel}
              disabled={rows.length === 0 || isExportingExcel}
              icon={
                <FileSpreadsheet
                  size={14}
                  className="text-emerald-600 dark:text-emerald-400 shrink-0"
                />
              }
              className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9 px-3 text-xs font-bold border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 cursor-pointer shadow-2xs"
              title="Export as Excel (.xlsx)"
            >
              Export Excel (.xlsx)
            </Button>

            <Button
              variant="outline"
              onClick={handlePrintPdf}
              disabled={!isPreviewReady || rows.length === 0 || isLoadingSupervisors}
              icon={
                <Printer
                  size={14}
                  className="text-sky-600 dark:text-sky-400 shrink-0"
                />
              }
              className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-9 px-3 text-xs font-bold border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300 hover:bg-sky-500/20 cursor-pointer shadow-2xs"
              title="Print or Save as PDF"
            >
              Print / Save PDF
            </Button>
          </div>
        }
      >
        <div
          tabIndex={0}
          role="region"
          aria-label="Shift log export preview"
          className="max-w-full h-[min(52dvh,420px)] overflow-auto overscroll-contain focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40 focus-visible:ring-inset p-3 sm:p-5"
        >
          {isPreviewReady ? (
            <div id={PREVIEW_ID} className="w-max min-w-full sm:w-full flex justify-start sm:justify-center">
              <TodayShiftsReportContent
                rows={rows}
                dateStr={dateStr}
                endDate={effectiveEndDate}
                userName={userName}
                supervisorNames={supervisorNames}
                isLoadingSupervisors={isLoadingSupervisors}
              />
            </div>
          ) : (
            <div
              role="status"
              className="w-full space-y-3 p-2 sm:p-4"
              aria-busy="true"
              aria-label="Preparing report preview"
            >
              <div className="flex items-center justify-between gap-4">
                <Skeleton className="h-5 w-44 rounded" />
                <Skeleton className="h-4 w-28 rounded" />
              </div>
              <Skeleton className="h-12 w-full rounded-xl" />
              <Skeleton className="h-8 w-full rounded" />
              <Skeleton className="h-8 w-full rounded" />
              <Skeleton className="h-8 w-5/6 rounded" />
            </div>
          )}
        </div>
      </Modal>
    </>
  );
}
