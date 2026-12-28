"use client";

import React, { useMemo } from "react";
import type { User, MachineHourLog } from "@/lib/types/database";
import {
  buildA4PrintCssVars,
  formatAssignedSupervisorDisplay,
  formatDate,
  formatReportCityState,
} from "@reachinternational/utils";
import {
  PDFKPIStrip,
  PDFSignatureBlock,
  PDFTableWrapper,
  type PDFKPIItem,
  type PDFSignatureColumn,
} from "@/components/pdf";
import { formatExportDateTimeSlug, MONTH_NAMES } from "@/lib/pdf/pdf-config";
import {
  groupLogsByDate,
  formatHoursWithUnit,
  calculateShiftWorkingHours,
} from "../logs/OperationsLogsTable";
import {
  calculateA4PrintLayout,
  formatBreakdownCellModel,
  paginateClientMachineGroups,
  paginateSupervisorLogGroups,
  type A4PrintLayoutMetrics,
  type PrintableDailyGroup,
  type PrintableMachineInfo,
} from "./print-pagination";
import { SupervisorPrintHeader } from "./SupervisorPrintHeader";

export interface SupervisorPrintTableProps {
  logs: MachineHourLog[];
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
  selectedMonth: string;
  customStartDate?: string;
  customEndDate?: string;
  totalRunningHours: number;
  totalOtHours: number;
  totalBreakdowns: number;
  totalWorkingHours?: number;
  selectedSite?: string;
  selectedSiteRecord?: {
    id?: string;
    client_id?: string | null;
    site_name?: string | null;
    street?: string | null;
    city?: string | null;
    district?: string | null;
    state?: string | null;
    state_name?: string | null;
    is_default?: boolean | null;
  } | null;
  selectedOperatorRecord?: {
    id?: string;
    full_name?: string | null;
    phone?: string | null;
  } | null;
  assignedSupervisorNames?: string[];
  isLoadingSupervisors?: boolean;
  selectedClientMachineId?: string;
  condition?: string;
  search?: string;
  sort?: string;
  machines?: PrintableMachineInfo[];
}

function BreakdownCellContent({
  totalBreakdownHours,
  totalMaintenanceMinutes,
}: {
  totalBreakdownHours: number;
  totalMaintenanceMinutes: number;
}) {
  const model = formatBreakdownCellModel(
    totalBreakdownHours,
    totalMaintenanceMinutes
  );

  if (model.kind === "zero") {
    return <span className="text-neutral-400">{model.text}</span>;
  }
  if (model.kind === "maintenance") {
    return <span className="text-amber-700 font-bold">{model.text}</span>;
  }
  if (model.kind === "mixed") {
    return (
      <span>
        <span className="text-amber-700">{model.maintText}</span> /{" "}
        <span className="text-rose-700">{model.bdText}</span>
      </span>
    );
  }
  return <span className="text-rose-700">{model.text}</span>;
}

interface PrintLogTableBannerProps {
  machineObj: PrintableMachineInfo;
  rowCount: number;
  sumDayRT: number;
  sumWorkingHours: number;
  sumBreakdownHours: number;
  compact: boolean;
}

const PrintMachineBanner = React.memo(function PrintMachineBanner({
  machineObj,
  rowCount,
  sumDayRT,
  sumWorkingHours,
  sumBreakdownHours,
  compact,
}: PrintLogTableBannerProps) {
  const serialOrCode = machineObj.serial_number || machineObj.machine_code;
  const badgeCode = machineObj.machine_id || machineObj.machine_code;

  return (
    <div
      data-machine-banner="true"
      className={`bg-neutral-100 border-b border-neutral-900 flex items-center justify-between gap-2 font-bold select-none ${
        compact ? "px-1.5 py-1 text-[9px]" : "p-1.5 sm:p-2 text-[10px] sm:text-[10.5px]"
      }`}
    >
      <div className="flex items-center gap-1.5 min-w-0 truncate">
        <span
          className={`font-black text-black tracking-wide truncate ${
            compact ? "text-[9.5px]" : "text-[10.5px] sm:text-[11px]"
          }`}
        >
          EQUIPMENT: {String(machineObj.model || "Machine").toUpperCase()}
        </span>
        {serialOrCode && (
          <span className="font-mono font-bold text-neutral-800 text-[9px] shrink-0">
            (SN: {String(serialOrCode)})
          </span>
        )}
        {badgeCode && (
          <span className="font-mono font-black px-1.5 py-0.5 bg-white border border-neutral-800 rounded text-[8px] text-neutral-900 shrink-0">
            {String(badgeCode)}
          </span>
        )}
      </div>
      <div className="flex items-center gap-2.5 sm:gap-3 font-mono text-[8.5px] sm:text-[9.5px] shrink-0">
        <span>
          Days: <strong className="font-black text-neutral-900">{rowCount}</strong>
        </span>
        <span>
          M/C RT:{" "}
          <strong className="font-black text-sky-800">
            {formatHoursWithUnit(sumDayRT)}
          </strong>
        </span>
        <span>
          WH:{" "}
          <strong className="font-black text-neutral-900">
            {formatHoursWithUnit(sumWorkingHours)}
          </strong>
        </span>
        {sumBreakdownHours > 0 && (
          <span className="text-rose-700">
            B/D:{" "}
            <strong className="font-black text-rose-700">
              {formatHoursWithUnit(sumBreakdownHours)}
            </strong>
          </span>
        )}
      </div>
    </div>
  );
});
PrintMachineBanner.displayName = "PrintMachineBanner";

interface PrintLogDataTableProps {
  rows: PrintableDailyGroup[];
  viewMode: "all" | "machine" | "client" | "operator";
  pageIndex: number;
  rowKeyPrefix: string;
  layout: A4PrintLayoutMetrics;
  showTotals: boolean;
  totalDaysCount: number;
  sumDayRT: number;
  sumWorkingHours: number;
  sumBreakdownHours: number;
  machineBanner?: {
    machineObj: PrintableMachineInfo;
    rowCount: number;
    sumDayRT: number;
    sumWorkingHours: number;
    sumBreakdownHours: number;
  };
}

/**
 * Single reusable A4 log table shared across ALL running-logs tabs
 * (`machine`, `client`, `operator`, and `all`).
 *
 * Applies row height, padding, font size, and line height via CSS custom
 * properties on `<table>` once per page instead of thousands of inline cell
 * style objects, keeping render & print layout ultra-fast.
 */
const PrintLogDataTable = React.memo(function PrintLogDataTable({
  rows,
  viewMode,
  pageIndex,
  rowKeyPrefix,
  layout,
  showTotals,
  totalDaysCount,
  sumDayRT,
  sumWorkingHours,
  sumBreakdownHours,
  machineBanner,
}: PrintLogDataTableProps) {
  const isClientView = viewMode === "client";
  const isOperatorView = viewMode === "operator";
  const colCount = isClientView ? 6 : 7;

  const tableCssVars = useMemo(
    () => buildA4PrintCssVars(layout) as React.CSSProperties,
    [layout]
  );

  const tableBody = (
    <PDFTableWrapper className={machineBanner ? "border-0" : undefined}>
      <table
        className={`w-full text-center border-collapse print-table table-fixed min-w-[700px] sm:min-w-0 mx-auto ${
          machineBanner ? "" : "border border-neutral-900"
        }`}
        style={tableCssVars}
        data-density={layout.density}
        data-row-count={rows.length}
        data-row-height-mm={layout.rowHeightMm}
      >
        <thead>
          <tr className="bg-neutral-100 text-black font-black uppercase tracking-wider border-b-2 border-neutral-900">
            <th className="border border-neutral-900 w-[12%] font-mono text-center align-middle">
              Date
            </th>
            {!isClientView && (
              <th className="border border-neutral-900 w-[17%] text-center align-middle">
                {isOperatorView ? "Machine" : "Client"}
              </th>
            )}
            <th className="border border-neutral-900 w-[8%] font-mono text-center align-middle">
              Shift
            </th>
            <th
              className={`border border-neutral-900 text-center align-middle ${
                isClientView ? "w-[51%]" : "w-[34%]"
              }`}
            >
              OPERATOR NAME
            </th>
            <th className="border border-neutral-900 w-[9%] font-mono text-center align-middle">
              M/C RT
            </th>
            <th className="border border-neutral-900 w-[9%] font-mono text-center align-middle">
              WH
            </th>
            <th className="border border-neutral-900 w-[11%] font-mono text-center align-middle">
              B/D
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.length > 0 ? (
            rows.map((group) => {
              const machineOrClient = isOperatorView
                ? group.machineModel
                  ? `${group.machineModel}${
                      group.machineSerial ? ` (${group.machineSerial})` : ""
                    }`
                  : group.clientName || "Machine"
                : group.clientName || "—";

              return (
                <tr
                  key={`${rowKeyPrefix}-${pageIndex}-${group.date}-${group.shiftsDisplay}`}
                  className="bg-white border-b border-neutral-300"
                >
                  <td className="border border-neutral-300 font-mono font-bold text-center align-middle whitespace-nowrap">
                    {group.formattedDate}
                  </td>
                  {!isClientView && (
                    <td className="border border-neutral-300 text-center align-middle font-semibold whitespace-normal break-words">
                      {machineOrClient}
                    </td>
                  )}
                  <td className="border border-neutral-300 font-mono font-bold text-sky-800 text-center align-middle whitespace-nowrap">
                    {group.shiftsDisplay}
                  </td>
                  <td className="border border-neutral-300 text-center align-middle font-medium whitespace-normal break-words">
                    {group.operatorsDisplay || "Unassigned"}
                  </td>
                  <td className="border border-neutral-300 font-mono font-bold text-sky-800 text-center align-middle whitespace-nowrap">
                    {formatHoursWithUnit(group.totalRunningHours)}
                  </td>
                  <td className="border border-neutral-300 font-mono font-bold text-neutral-900 text-center align-middle whitespace-nowrap">
                    {formatHoursWithUnit(group.totalWorkingHours)}
                  </td>
                  <td className="border border-neutral-300 font-mono font-bold text-center align-middle whitespace-normal">
                    <BreakdownCellContent
                      totalBreakdownHours={group.totalBreakdownHours}
                      totalMaintenanceMinutes={group.totalMaintenanceMinutes}
                    />
                  </td>
                </tr>
              );
            })
          ) : (
            <tr className="bg-white">
              <td
                colSpan={colCount}
                className="p-3 border border-neutral-300 text-center align-middle text-neutral-500 font-medium"
              >
                No machine running hour logs found for the active filter selection.
              </td>
            </tr>
          )}
        </tbody>
        {showTotals && rows.length > 0 && (
          <tfoot className="border-t-2 border-neutral-900 border-b-2 bg-neutral-100 font-bold select-none">
            <tr className="font-mono font-bold">
              <td
                colSpan={isClientView ? 3 : 4}
                className="border border-neutral-900 font-sans font-black text-center align-middle uppercase tracking-wide"
              >
                Total ({totalDaysCount} {totalDaysCount === 1 ? "day" : "days"})
              </td>
              <td className="border border-neutral-900 text-center align-middle font-black text-sky-800 whitespace-nowrap">
                {formatHoursWithUnit(sumDayRT)}
              </td>
              <td className="border border-neutral-900 text-center align-middle font-black text-neutral-900 whitespace-nowrap">
                {formatHoursWithUnit(sumWorkingHours)}
              </td>
              <td className="border border-neutral-900 text-center align-middle font-black whitespace-nowrap">
                {formatHoursWithUnit(sumBreakdownHours)}
              </td>
            </tr>
          </tfoot>
        )}
      </table>
    </PDFTableWrapper>
  );

  if (!machineBanner) return tableBody;

  return (
    <div className="w-full border border-neutral-900 rounded overflow-hidden">
      <PrintMachineBanner
        machineObj={machineBanner.machineObj}
        rowCount={machineBanner.rowCount}
        sumDayRT={machineBanner.sumDayRT}
        sumWorkingHours={machineBanner.sumWorkingHours}
        sumBreakdownHours={machineBanner.sumBreakdownHours}
        compact={layout.isCompactChrome}
      />
      {tableBody}
    </div>
  );
});
PrintLogDataTable.displayName = "PrintLogDataTable";

interface PrintReportPageFrameProps {
  pageIndex: number;
  dataMachineIdx?: number;
  reportTitle: string;
  headerSubtitle?: string;
  subtitleParts?: string[];
  metadataItems: { label: string; value: string }[];
  pageNumber: number;
  totalPages: number;
  isFirstPage: boolean;
  isLastPage: boolean;
  kpiItems?: PDFKPIItem[];
  signatureColumns: PDFSignatureColumn[];
  layout: A4PrintLayoutMetrics;
  children: React.ReactNode;
}

const PrintReportPageFrame = React.memo(function PrintReportPageFrame({
  pageIndex,
  dataMachineIdx,
  reportTitle,
  headerSubtitle,
  subtitleParts,
  metadataItems,
  pageNumber,
  totalPages,
  isFirstPage,
  isLastPage,
  kpiItems,
  signatureColumns,
  layout,
  children,
}: PrintReportPageFrameProps) {
  return (
    <div
      data-page-idx={pageIndex}
      data-machine-idx={dataMachineIdx}
      data-density={layout.density}
      className={`print-page bg-white text-black rounded-lg border border-neutral-300 shadow-md flex flex-col justify-between text-xs font-sans max-w-[210mm] min-w-[640px] sm:min-w-0 w-full min-h-[297mm] sm:min-h-[287mm] mx-auto print:min-w-0 print:p-0 print:border-none print:shadow-none print:rounded-none ${
        layout.isCompactChrome ? "p-2.5 sm:p-3.5" : "p-4 sm:p-5"
      }`}
    >
      <div
        className="flex flex-col"
        style={{ gap: `${layout.sectionGapMm}mm` }}
      >
        <SupervisorPrintHeader
          reportTitle={reportTitle}
          headerSubtitle={headerSubtitle}
          subtitleParts={subtitleParts}
          metadataItems={metadataItems}
          pageNumber={pageNumber}
          totalPages={totalPages}
          isFirstPage={isFirstPage}
          compact={layout.isCompactChrome}
        />

        {isFirstPage && kpiItems && kpiItems.length > 0 && (
          <PDFKPIStrip
            variant="light"
            density={layout.isCompactChrome ? "ultra" : "thin"}
            items={kpiItems}
          />
        )}

        {children}
      </div>

      {isLastPage && (
        <div className={layout.isCompactChrome ? "pt-1" : "pt-2"}>
          <PDFSignatureBlock
            columns={signatureColumns}
            compact={layout.isCompactChrome}
          />
        </div>
      )}
    </div>
  );
});
PrintReportPageFrame.displayName = "PrintReportPageFrame";

export const SupervisorPrintTable = React.memo(function SupervisorPrintTable({
  logs,
  user,
  viewMode,
  selectedEntityId,
  selectedEntityName,
  selectedClientName,
  selectedClientRecord = null,
  selectedMonth,
  customStartDate,
  customEndDate,
  totalRunningHours,
  totalOtHours,
  totalBreakdowns,
  totalWorkingHours = 0,
  selectedSite,
  selectedSiteRecord = null,
  selectedOperatorRecord = null,
  assignedSupervisorNames,
  isLoadingSupervisors = false,
  selectedClientMachineId,
  condition = "all",
  search,
  sort = "date-asc",
  machines = [],
}: SupervisorPrintTableProps) {
  const isOperatorView = viewMode === "operator";
  const exportedByName = user.full_name?.trim() || "—";
  const assignedSupervisorDisplay = formatAssignedSupervisorDisplay(
    assignedSupervisorNames,
    isLoadingSupervisors
  );
  const hasAssignedSupervisors = Boolean(
    assignedSupervisorNames && assignedSupervisorNames.length > 0
  );

  const selectedMachineObj = useMemo(
    () =>
      (machines.find((m) => m.id === selectedEntityId) ||
        (logs[0]?.machine as Record<string, unknown> | undefined)) as
        | Record<string, unknown>
        | undefined,
    [machines, selectedEntityId, logs]
  );

  const clientMachineObj = useMemo(() => {
    if (!selectedClientMachineId || selectedClientMachineId === "all") return undefined;
    return (machines.find((m) => m.id === selectedClientMachineId) ||
      logs.find((l) => l.machine_id === selectedClientMachineId)?.machine) as
      | Record<string, unknown>
      | undefined;
  }, [machines, selectedClientMachineId, logs]);

  const operatorName = isOperatorView
    ? selectedEntityName ||
      selectedOperatorRecord?.full_name ||
      logs[0]?.operator?.full_name ||
      user.full_name ||
      "Operator"
    : "";
  const operatorPhone = isOperatorView
    ? selectedOperatorRecord?.phone ||
      ((logs[0]?.operator as Record<string, unknown> | undefined)?.phone as string) ||
      (user.id === selectedEntityId ? user.phone || "" : "")
    : "";

  const cleanClientName =
    viewMode === "client"
      ? selectedClientName ||
        selectedClientRecord?.company_name ||
        selectedClientRecord?.client_name ||
        selectedEntityName ||
        ((logs[0]?.client as Record<string, unknown> | undefined)?.company_name as string) ||
        "All Clients"
      : "";

  const resolvedClientLocation =
    ((logs[0] as unknown as Record<string, unknown> | undefined)?.site_location as string) ||
    logs[0]?.location ||
    ((logs[0]?.client as Record<string, unknown> | undefined)?.city as string) ||
    "";

  // Strictly ONLY city and state name for the Client tab header subtitle
  const clientSiteCityState = useMemo(() => {
    if (viewMode !== "client") return "";
    const hasSpecificSite = Boolean(selectedSite && selectedSite !== "all");
    if (hasSpecificSite && selectedSiteRecord) {
      const fromSite = formatReportCityState(
        selectedSiteRecord.city,
        selectedSiteRecord.state_name || selectedSiteRecord.state
      );
      if (fromSite) return fromSite;
    }
    const clientFromLog = logs[0]?.client as Record<string, unknown> | undefined;
    const fromClient = formatReportCityState(
      selectedClientRecord?.city ?? (clientFromLog?.city as string | null | undefined),
      selectedClientRecord?.state ?? (clientFromLog?.state as string | null | undefined)
    );
    if (fromClient) return fromClient;
    if (selectedSiteRecord) {
      return formatReportCityState(
        selectedSiteRecord.city,
        selectedSiteRecord.state_name || selectedSiteRecord.state
      );
    }
    return "";
  }, [viewMode, selectedSite, selectedSiteRecord, selectedClientRecord, logs]);

  const machineModelDisplay =
    ((selectedMachineObj?.model as string) ||
      ((logs[0]?.machine as Record<string, unknown> | undefined)?.model as string) ||
      "").trim();
  const machineSerialDisplay =
    ((selectedMachineObj?.serial_number as string) ||
      (selectedMachineObj?.machine_code as string) ||
      "").trim();
  const machineManufacturerDisplay =
    ((selectedMachineObj?.manufacturer as string) ||
      ((logs[0]?.machine as Record<string, unknown> | undefined)?.manufacturer as string) ||
      "").trim();

  // Entity-first big bold title & subtitle per tab
  const { reportTitle, headerSubtitle } = useMemo(() => {
    if (viewMode === "client") {
      return {
        reportTitle: cleanClientName || "All Clients",
        headerSubtitle: clientSiteCityState,
      };
    }
    if (viewMode === "machine") {
      if (selectedEntityId !== "all") {
        return {
          reportTitle: machineModelDisplay || machineSerialDisplay || "Machine",
          headerSubtitle:
            machineModelDisplay && machineSerialDisplay
              ? `Serial No.: ${machineSerialDisplay}`
              : machineSerialDisplay
              ? `Serial No.: ${machineSerialDisplay}`
              : "",
        };
      }
      return {
        reportTitle: "All Fleet Machines",
        headerSubtitle: "Running Hours Report",
      };
    }
    if (isOperatorView) {
      if (selectedEntityId !== "all") {
        return {
          reportTitle: operatorName || "Operator",
          headerSubtitle: operatorPhone ? operatorPhone : "",
        };
      }
      return {
        reportTitle: "All Operators",
        headerSubtitle: "Running Hours Report",
      };
    }
    return {
      reportTitle: "All Fleet Operations",
      headerSubtitle: "Running Hours Report",
    };
  }, [
    viewMode,
    cleanClientName,
    clientSiteCityState,
    selectedEntityId,
    machineModelDisplay,
    machineSerialDisplay,
    isOperatorView,
    operatorName,
    operatorPhone,
  ]);

  const subtitleParts = useMemo(
    () => (headerSubtitle ? [headerSubtitle] : []),
    [headerSubtitle]
  );

  const monthOption = MONTH_NAMES.find((m) => m.value === selectedMonth);
  const periodLabel =
    selectedMonth === "custom" && customStartDate && customEndDate
      ? `${formatDate(customStartDate)} - ${formatDate(customEndDate)}`
      : monthOption?.label || selectedMonth;

  const { displayDateTime } = useMemo(() => formatExportDateTimeSlug(), []);

  const metadataItems = useMemo(() => {
    const items: { label: string; value: string }[] = [];

    if (viewMode === "client") {
      // Client Name & Site (City, State) moved to the big bold header — never duplicated here.
      if (clientMachineObj) {
        const cMachName =
          (clientMachineObj.machine_name as string) ||
          (clientMachineObj.model as string) ||
          selectedClientMachineId ||
          "";
        if (cMachName) items.push({ label: "Machine", value: cMachName });
      }
      items.push({ label: "Supervisor", value: assignedSupervisorDisplay });
    } else if (viewMode === "machine") {
      // Model & Serial No. moved to the big bold header — remaining details stay below.
      if (selectedEntityId !== "all" && machineManufacturerDisplay) {
        items.push({ label: "Manufacturer", value: machineManufacturerDisplay });
      }
      if (hasAssignedSupervisors || isLoadingSupervisors) {
        items.push({ label: "Supervisor", value: assignedSupervisorDisplay });
      }
      if (resolvedClientLocation) {
        items.push({ label: "Location", value: resolvedClientLocation });
      }
    } else if (isOperatorView) {
      // Operator Name & Number moved to the big bold header — remaining details stay below.
      if (
        user.id !== selectedEntityId &&
        user.role !== "operator" &&
        (hasAssignedSupervisors || isLoadingSupervisors)
      ) {
        items.push({ label: "Supervisor", value: assignedSupervisorDisplay });
      }
      if (resolvedClientLocation) {
        items.push({ label: "Location", value: resolvedClientLocation });
      }
    } else {
      if (hasAssignedSupervisors || isLoadingSupervisors) {
        items.push({ label: "Supervisor", value: assignedSupervisorDisplay });
      }
      if (resolvedClientLocation) {
        items.push({ label: "Location", value: resolvedClientLocation });
      }
    }

    items.push({
      label: selectedMonth === "custom" ? "Date Range" : "Period",
      value: periodLabel,
    });
    items.push({ label: "Exported By", value: exportedByName });
    items.push({ label: "Export Date", value: displayDateTime });
    return items;
  }, [
    viewMode,
    clientMachineObj,
    selectedClientMachineId,
    assignedSupervisorDisplay,
    hasAssignedSupervisors,
    isLoadingSupervisors,
    selectedEntityId,
    machineManufacturerDisplay,
    resolvedClientLocation,
    isOperatorView,
    user.id,
    user.role,
    selectedMonth,
    periodLabel,
    exportedByName,
    displayDateTime,
  ]);

  const clientLocationText =
    clientSiteCityState
      ? `Site: ${clientSiteCityState}`
      : selectedSite && selectedSite !== "all"
      ? `Site: ${selectedSite}`
      : resolvedClientLocation
      ? `Site: ${resolvedClientLocation}`
      : "All Operational Sites";

  const signaturePreparedByName = isOperatorView
    ? operatorName
    : viewMode === "client"
    ? assignedSupervisorDisplay
    : hasAssignedSupervisors
    ? assignedSupervisorDisplay
    : exportedByName;

  const signatureColumns: PDFSignatureColumn[] = useMemo(
    () => [
      {
        heading: "Prepared By",
        name: signaturePreparedByName,
        role: isOperatorView ? "(Machine Operator)" : "(Operations Supervisor)",
      },
      {
        heading: "Client Details & Sign-off",
        name: cleanClientName || "Client Representative",
        role: clientLocationText,
        nameUppercase: true,
      },
      {
        heading: "Verified & Approved By",
        name: "REACH INTERNATIONAL",
        role: "(Operations / Service Manager)",
        nameUppercase: true,
      },
    ],
    [
      signaturePreparedByName,
      isOperatorView,
      cleanClientName,
      clientLocationText,
    ]
  );

  const computedTotalWorkingHours = useMemo(
    () =>
      totalWorkingHours > 0
        ? totalWorkingHours
        : logs.reduce((acc, l) => acc + calculateShiftWorkingHours(l), 0),
    [totalWorkingHours, logs]
  );

  const clientKpiItems: PDFKPIItem[] = useMemo(
    () => [
      {
        label: "Total Shifts",
        value: `${logs.length} ${logs.length === 1 ? "Shift" : "Shifts"}`,
      },
      {
        label: "Operating Hours",
        value: `${Math.round(totalRunningHours * 10) / 10} hrs`,
        valueColor: "text-sky-700",
      },
      {
        label: "Total Work Hours",
        value: `${Math.round(computedTotalWorkingHours * 10) / 10} hrs`,
        valueColor: "text-emerald-700",
      },
      {
        label: "Breakdown Incidents",
        value: `${totalBreakdowns} Events`,
        valueColor: "text-rose-700",
      },
    ],
    [logs.length, totalRunningHours, computedTotalWorkingHours, totalBreakdowns]
  );

  const standardKpiItems: PDFKPIItem[] = useMemo(
    () => [
      { label: "Total Logs", value: `${logs.length} Logs` },
      {
        label: "Operating Hours",
        value: `${Math.round(totalRunningHours * 10) / 10} hrs`,
        valueColor: "text-sky-700",
      },
      {
        label: "Total Work Hours",
        value: `${Math.round(computedTotalWorkingHours * 10) / 10} hrs`,
        valueColor: "text-emerald-700",
      },
      {
        label: "Overtime Hours",
        value: `${Math.round(totalOtHours * 10) / 10} hrs`,
        valueColor: "text-amber-700",
      },
      {
        label: "Breakdown Incidents",
        value: `${totalBreakdowns} Events`,
        valueColor: "text-rose-700",
      },
    ],
    [logs.length, totalRunningHours, computedTotalWorkingHours, totalOtHours, totalBreakdowns]
  );

  const clientPages = useMemo(() => {
    if (viewMode !== "client") return [];

    const logsByMachineId = new Map<string, MachineHourLog[]>();
    for (const log of logs) {
      const mId =
        log.machine_id ||
        ((log.machine as Record<string, unknown> | undefined)?.id as string) ||
        "unassigned";
      const existing = logsByMachineId.get(mId);
      if (existing) existing.push(log);
      else logsByMachineId.set(mId, [log]);
    }

    const targetMachineIds: string[] = [];
    if (selectedClientMachineId && selectedClientMachineId !== "all") {
      targetMachineIds.push(selectedClientMachineId);
    } else {
      for (const m of machines) {
        const id = m?.id as string | undefined;
        if (id && logsByMachineId.has(id)) targetMachineIds.push(id);
      }
      for (const mId of logsByMachineId.keys()) {
        if (!targetMachineIds.includes(mId)) targetMachineIds.push(mId);
      }
    }

    const machineWiseGroups = targetMachineIds
      .map((mId) => {
        const machLogs = logsByMachineId.get(mId) || [];
        const machineObj = (machines.find((m) => m.id === mId) ||
          (machLogs[0]?.machine as PrintableMachineInfo | undefined) || {
            id: mId,
            model: "Equipment",
          }) as PrintableMachineInfo;

        const dailyGroups = groupLogsByDate(
          machLogs,
          "client"
        ) as unknown as PrintableDailyGroup[];

        return {
          machineId: mId,
          machineObj,
          dailyGroups,
          sumDayRT: dailyGroups.reduce((acc, g) => acc + g.totalRunningHours, 0),
          sumWorkingHours: dailyGroups.reduce(
            (acc, g) => acc + g.totalWorkingHours,
            0
          ),
          sumBreakdownHours: dailyGroups.reduce(
            (acc, g) => acc + g.totalBreakdownHours,
            0
          ),
        };
      })
      .filter((g) => g.dailyGroups.length > 0);

    const totalsByMachineId = new Map<string, number>();
    for (const mg of machineWiseGroups) {
      totalsByMachineId.set(mg.machineId, mg.dailyGroups.length);
    }

    return paginateClientMachineGroups(machineWiseGroups).map((page) => ({
      ...page,
      machineTotalDays:
        totalsByMachineId.get(page.machineId) ?? page.dailyGroups.length,
    }));
  }, [viewMode, logs, machines, selectedClientMachineId]);

  const standardPages = useMemo(() => {
    if (viewMode === "client") {
      return {
        groupedLogs: [] as PrintableDailyGroup[],
        sumDayRT: 0,
        sumWorkingHours: 0,
        sumBreakdownHours: 0,
        pages: [],
      };
    }

    const groupedLogs = groupLogsByDate(
      logs,
      viewMode
    ) as unknown as PrintableDailyGroup[];

    return {
      groupedLogs,
      sumDayRT: groupedLogs.reduce((acc, g) => acc + g.totalRunningHours, 0),
      sumWorkingHours: groupedLogs.reduce(
        (acc, g) => acc + g.totalWorkingHours,
        0
      ),
      sumBreakdownHours: groupedLogs.reduce(
        (acc, g) => acc + g.totalBreakdownHours,
        0
      ),
      pages: paginateSupervisorLogGroups(groupedLogs),
    };
  }, [viewMode, logs]);

  if (viewMode === "client") {
    if (clientPages.length === 0) {
      const emptyLayout = calculateA4PrintLayout({
        rowCount: 1,
        isFirstPage: true,
        isLastPage: true,
        hasKpiStrip: false,
        hasMachineBanner: false,
        hasTfoot: false,
      });

      return (
        <div className="print-document-container w-full" data-page-total={1}>
          <PrintReportPageFrame
            pageIndex={0}
            reportTitle={reportTitle}
            headerSubtitle={headerSubtitle}
            subtitleParts={subtitleParts}
            metadataItems={metadataItems}
            pageNumber={1}
            totalPages={1}
            isFirstPage
            isLastPage
            signatureColumns={signatureColumns}
            layout={emptyLayout}
          >
            <PrintLogDataTable
              rows={[]}
              viewMode="client"
              pageIndex={0}
              rowKeyPrefix="empty"
              layout={emptyLayout}
              showTotals={false}
              totalDaysCount={0}
              sumDayRT={0}
              sumWorkingHours={0}
              sumBreakdownHours={0}
            />
          </PrintReportPageFrame>
        </div>
      );
    }

    return (
      <div
        className="print-document-container w-full space-y-6 print:space-y-0"
        data-machine-total={clientPages.length}
        data-page-total={clientPages.length}
      >
        {clientPages.map((page) => {
          const showTotals = page.isLastChunkOfMachine && page.dailyGroups.length > 0;
          const layout = calculateA4PrintLayout({
            rowCount: page.dailyGroups.length,
            isFirstPage: page.isFirstPage,
            isLastPage: page.isLastPage,
            hasKpiStrip: page.isFirstPage,
            hasMachineBanner: true,
            hasTfoot: showTotals,
          });

          return (
            <PrintReportPageFrame
              key={`${page.machineId}-p${page.pageIndex}`}
              pageIndex={page.pageIndex}
              dataMachineIdx={page.pageIndex}
              reportTitle={reportTitle}
              headerSubtitle={headerSubtitle}
              subtitleParts={subtitleParts}
              metadataItems={metadataItems}
              pageNumber={page.pageNumber}
              totalPages={page.totalPages}
              isFirstPage={page.isFirstPage}
              isLastPage={page.isLastPage}
              kpiItems={page.isFirstPage ? clientKpiItems : undefined}
              signatureColumns={signatureColumns}
              layout={layout}
            >
              <PrintLogDataTable
                rows={page.dailyGroups}
                viewMode="client"
                pageIndex={page.pageIndex}
                rowKeyPrefix={page.machineId}
                layout={layout}
                showTotals={showTotals}
                totalDaysCount={page.machineTotalDays}
                sumDayRT={page.sumDayRT}
                sumWorkingHours={page.sumWorkingHours}
                sumBreakdownHours={page.sumBreakdownHours}
                machineBanner={{
                  machineObj: page.machineObj,
                  rowCount: page.machineTotalDays,
                  sumDayRT: page.sumDayRT,
                  sumWorkingHours: page.sumWorkingHours,
                  sumBreakdownHours: page.sumBreakdownHours,
                }}
              />
            </PrintReportPageFrame>
          );
        })}
      </div>
    );
  }

  return (
    <div
      className="print-document-container w-full space-y-6 print:space-y-0"
      data-page-total={standardPages.pages.length}
    >
      {standardPages.pages.map((page) => {
        const showTotals = page.isLastPage && standardPages.groupedLogs.length > 0;
        const layout = calculateA4PrintLayout({
          rowCount: page.rows.length,
          isFirstPage: page.isFirstPage,
          isLastPage: page.isLastPage,
          hasKpiStrip: page.isFirstPage,
          hasMachineBanner: false,
          hasTfoot: showTotals,
        });

        return (
          <PrintReportPageFrame
            key={page.pageIndex}
            pageIndex={page.pageIndex}
            reportTitle={reportTitle}
            headerSubtitle={headerSubtitle}
            subtitleParts={subtitleParts}
            metadataItems={metadataItems}
            pageNumber={page.pageNumber}
            totalPages={page.totalPages}
            isFirstPage={page.isFirstPage}
            isLastPage={page.isLastPage}
            kpiItems={page.isFirstPage ? standardKpiItems : undefined}
            signatureColumns={signatureColumns}
            layout={layout}
          >
            <PrintLogDataTable
              rows={page.rows}
              viewMode={viewMode}
              pageIndex={page.pageIndex}
              rowKeyPrefix={viewMode}
              layout={layout}
              showTotals={showTotals}
              totalDaysCount={standardPages.groupedLogs.length}
              sumDayRT={standardPages.sumDayRT}
              sumWorkingHours={standardPages.sumWorkingHours}
              sumBreakdownHours={standardPages.sumBreakdownHours}
            />
          </PrintReportPageFrame>
        );
      })}
    </div>
  );
});
SupervisorPrintTable.displayName = "SupervisorPrintTable";
