"use client";

import React, { useMemo } from "react";
import type { User, MachineHourLog } from "@/lib/types/database";
import {
  formatDate,
  formatOperationsExportFilterSummaryText,
} from "@reachinternational/utils";
import {
  PDFKPIStrip,
  PDFSignatureBlock,
  PDFTableWrapper,
} from "@/components/pdf";
import { formatExportDateTimeSlug, MONTH_NAMES } from "@/lib/pdf/pdf-config";
import {
  groupLogsByDate,
  formatHoursWithUnit,
  calculateShiftWorkingHours,
} from "../logs/OperationsLogsTable";
import {
  calculateA4RowHeight,
  formatBreakdownCellModel,
  paginateClientMachineGroups,
  paginateSupervisorLogGroups,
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
  selectedMonth: string;
  customStartDate?: string;
  customEndDate?: string;
  totalRunningHours: number;
  totalOtHours: number;
  totalBreakdowns: number;
  totalWorkingHours?: number;
  selectedSite?: string;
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
    return <span style={{ color: "#9ca3af" }}>{model.text}</span>;
  }
  if (model.kind === "maintenance") {
    return (
      <span style={{ color: "#b45309", fontWeight: "bold" }}>{model.text}</span>
    );
  }
  if (model.kind === "mixed") {
    return (
      <span>
        <span style={{ color: "#b45309" }}>{model.maintText}</span> /{" "}
        <span style={{ color: "#be123c" }}>{model.bdText}</span>
      </span>
    );
  }
  return <span style={{ color: "#be123c" }}>{model.text}</span>;
}

export const SupervisorPrintTable = React.memo(function SupervisorPrintTable({
  logs,
  user,
  viewMode,
  selectedEntityId,
  selectedEntityName,
  selectedClientName,
  selectedMonth,
  customStartDate,
  customEndDate,
  totalRunningHours,
  totalOtHours,
  totalBreakdowns,
  totalWorkingHours = 0,
  selectedSite,
  selectedClientMachineId,
  condition = "all",
  search,
  sort = "date-asc",
  machines = [],
}: SupervisorPrintTableProps) {
  const isOperatorView = viewMode === "operator";
  const supervisorName = user.full_name || "Supervisor";
  const supervisorPhone = user.phone || "";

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

  const reportTitle = isOperatorView
    ? "OPERATOR DAILY MACHINE LOG REPORT"
    : viewMode === "client"
    ? "SITE MACHINE RUNNING HOURS REPORT"
    : viewMode === "machine"
    ? "MACHINE RUNNING HOURS REPORT"
    : "SUPERVISOR MACHINE RUNNING HOURS REPORT";

  const operatorName = isOperatorView
    ? selectedEntityName || logs[0]?.operator?.full_name || user.full_name || "Operator"
    : "";
  const operatorPhone = isOperatorView
    ? ((logs[0]?.operator as Record<string, unknown> | undefined)?.phone as string) ||
      user.phone ||
      ""
    : "";

  const cleanClientName =
    viewMode === "client"
      ? selectedClientName ||
        selectedEntityName ||
        ((logs[0]?.client as Record<string, unknown> | undefined)?.company_name as string) ||
        "Client"
      : "";

  const resolvedClientLocation =
    ((logs[0] as unknown as Record<string, unknown> | undefined)?.site_location as string) ||
    logs[0]?.location ||
    ((logs[0]?.client as Record<string, unknown> | undefined)?.city as string) ||
    "";

  const subtitleParts: string[] = [];
  if (viewMode === "client") {
    subtitleParts.push(`CLIENT: ${(cleanClientName || "ALL CLIENTS").toUpperCase()}`);
    if (clientMachineObj) {
      const cMachName =
        (clientMachineObj.machine_name as string) ||
        (clientMachineObj.model as string) ||
        selectedClientMachineId ||
        "";
      subtitleParts.push(`MACHINE: ${cMachName.toUpperCase()}`);
    }
    subtitleParts.push(
      `LOCATION: ${(
        (selectedSite && selectedSite !== "all" ? selectedSite : resolvedClientLocation) ||
        "ALL SITES"
      ).toUpperCase()}`
    );
  } else if (viewMode === "machine") {
    const mMfr =
      (selectedMachineObj?.manufacturer as string) ||
      ((logs[0]?.machine as Record<string, unknown> | undefined)?.manufacturer as string) ||
      "";
    const mModel =
      (selectedMachineObj?.model as string) ||
      ((logs[0]?.machine as Record<string, unknown> | undefined)?.model as string) ||
      "MACHINE";
    const mSerial =
      (selectedMachineObj?.serial_number as string) ||
      (selectedMachineObj?.machine_code as string) ||
      "N/A";
    const machDisplay =
      selectedEntityId !== "all"
        ? `${mMfr ? `${mMfr} ` : ""}${mModel}`
        : "ALL FLEET MACHINES";
    subtitleParts.push(`EQUIPMENT: ${machDisplay.toUpperCase()}`);
    if (selectedEntityId !== "all") {
      subtitleParts.push(`SERIAL NO.: ${mSerial.toUpperCase()}`);
    }
    subtitleParts.push(
      `LOCATION: ${(resolvedClientLocation || "ALL SITES").toUpperCase()}`
    );
  } else if (isOperatorView) {
    const opDisplay = selectedEntityId !== "all" ? operatorName : "ALL OPERATORS";
    subtitleParts.push(`OPERATOR: ${opDisplay.toUpperCase()}`);
    if (selectedEntityId !== "all" && operatorPhone) {
      subtitleParts.push(`CONTACT: ${operatorPhone}`);
    }
    subtitleParts.push(
      `LOCATION: ${(resolvedClientLocation || "ALL SITES").toUpperCase()}`
    );
  } else {
    subtitleParts.push("SCOPE: ALL FLEET OPERATIONS");
    subtitleParts.push(
      `LOCATION: ${(resolvedClientLocation || "ALL SITES").toUpperCase()}`
    );
  }

  const monthOption = MONTH_NAMES.find((m) => m.value === selectedMonth);
  const periodLabel =
    selectedMonth === "custom" && customStartDate && customEndDate
      ? `${formatDate(customStartDate)} - ${formatDate(customEndDate)}`
      : monthOption?.label || selectedMonth;

  const { displayDateTime } = formatExportDateTimeSlug();

  const filterSummaryText = useMemo(
    () =>
      formatOperationsExportFilterSummaryText({
        viewMode,
        entityName:
          viewMode === "client"
            ? cleanClientName
            : viewMode === "machine"
            ? ((selectedMachineObj?.machine_name as string) ||
                (selectedMachineObj?.model as string) ||
                selectedEntityName)
            : viewMode === "operator"
            ? operatorName
            : "All Operations Fleet",
        clientName: cleanClientName,
        site: selectedSite,
        machineName:
          clientMachineObj
            ? ((clientMachineObj.machine_id as string) ||
                (clientMachineObj.machine_code as string) ||
                (clientMachineObj.model as string))
            : undefined,
        month: selectedMonth,
        monthLabel: monthOption?.label,
        customStartDate,
        customEndDate,
        condition,
        search,
        sort,
      }),
    [
      viewMode,
      cleanClientName,
      selectedMachineObj,
      selectedEntityName,
      operatorName,
      selectedSite,
      clientMachineObj,
      selectedMonth,
      monthOption?.label,
      customStartDate,
      customEndDate,
      condition,
      search,
      sort,
    ]
  );

  const metadataItems: { label: string; value: string }[] = [];
  if (isOperatorView) {
    metadataItems.push({ label: "Operator", value: operatorName });
    if (operatorPhone) metadataItems.push({ label: "Number", value: operatorPhone });
    if (user.id !== selectedEntityId && user.role !== "operator") {
      metadataItems.push({ label: "Supervisor", value: supervisorName });
      if (supervisorPhone) {
        metadataItems.push({ label: "Supervisor Number", value: supervisorPhone });
      }
    }
  } else if (viewMode !== "machine") {
    metadataItems.push({ label: "Supervisor", value: supervisorName });
    if (supervisorPhone) metadataItems.push({ label: "Number", value: supervisorPhone });
  } else if (selectedEntityId !== "all") {
    metadataItems.push({
      label: "Manufacturer",
      value: (selectedMachineObj?.manufacturer as string) || "N/A",
    });
    metadataItems.push({
      label: "Model",
      value: (selectedMachineObj?.model as string) || "N/A",
    });
    metadataItems.push({
      label: "Serial No.",
      value: (selectedMachineObj?.serial_number as string) || "N/A",
    });
  }

  metadataItems.push({
    label: selectedMonth === "custom" ? "Date Range" : "Period",
    value: periodLabel,
  });
  metadataItems.push({ label: "Export Date", value: displayDateTime });

  const clientLocationText =
    selectedSite && selectedSite !== "all"
      ? `Site: ${selectedSite}`
      : resolvedClientLocation
      ? `Site: ${resolvedClientLocation}`
      : "All Operational Sites";

  const signatureColumns = [
    {
      heading: "Prepared By",
      name: isOperatorView ? operatorName : supervisorName,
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
  ];

  const computedTotalWorkingHours =
    totalWorkingHours > 0
      ? totalWorkingHours
      : logs.reduce((acc, l) => acc + calculateShiftWorkingHours(l), 0);

  if (viewMode === "client") {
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

    if (machineWiseGroups.length === 0) {
      return (
        <div
          className="print-document-container w-full"
          data-page-total={1}
        >
          <div
            data-page-idx={0}
            className="print-page bg-white text-black p-4 sm:p-5 rounded-lg border border-neutral-300 shadow-md flex flex-col justify-between text-xs font-sans max-w-[210mm] w-full min-h-[297mm] sm:min-h-[287mm] mx-auto print:p-0 print:border-none print:shadow-none print:rounded-none"
          >
            <div className="flex flex-col gap-y-2">
              <SupervisorPrintHeader
                reportTitle={reportTitle}
                subtitleParts={subtitleParts}
                metadataItems={metadataItems}
                filterSummaryText={filterSummaryText}
                pageNumber={1}
                totalPages={1}
                isFirstPage
              />
              <PDFTableWrapper>
                <div className="p-4 text-center text-neutral-500 font-medium text-xs">
                  No machine running hour logs found for the active filter selection.
                </div>
              </PDFTableWrapper>
            </div>
            <div className="pt-2">
              <PDFSignatureBlock columns={signatureColumns} />
            </div>
          </div>
        </div>
      );
    }

    const clientPages = paginateClientMachineGroups(machineWiseGroups);

    return (
      <div
        className="print-document-container w-full space-y-6 print:space-y-0"
        data-machine-total={clientPages.length}
        data-page-total={clientPages.length}
      >
        {clientPages.map((page) => {
          const { rowHeightMm } = calculateA4RowHeight({
            rowCount: page.dailyGroups.length,
            isFirstPage: page.isFirstPage,
            isLastPage: page.isLastPage,
            hasKpiStrip: page.isFirstPage,
            hasMachineBanner: true,
            hasTfoot: false,
          });

          return (
            <div
              key={`${page.machineId}-p${page.pageIndex}`}
              data-machine-idx={page.pageIndex}
              data-page-idx={page.pageIndex}
              className="print-page bg-white text-black p-4 sm:p-5 rounded-lg border border-neutral-300 shadow-md flex flex-col justify-between text-xs font-sans max-w-[210mm] w-full min-h-[297mm] sm:min-h-[287mm] mx-auto print:p-0 print:border-none print:shadow-none print:rounded-none"
            >
              <div className="flex flex-col gap-y-2">
                <SupervisorPrintHeader
                  reportTitle={reportTitle}
                  subtitleParts={subtitleParts}
                  metadataItems={metadataItems}
                  filterSummaryText={filterSummaryText}
                  pageNumber={page.pageNumber}
                  totalPages={page.totalPages}
                  isFirstPage={page.isFirstPage}
                />

                {page.isFirstPage && (
                  <PDFKPIStrip
                    variant="light"
                    density="thin"
                    items={[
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
                    ]}
                  />
                )}

                <div className="w-full border border-neutral-900 rounded overflow-hidden">
                  <div
                    data-machine-banner="true"
                    className="p-1.5 sm:p-2 bg-neutral-100 border-b border-neutral-900 flex items-center justify-between text-[10px] sm:text-[10.5px] font-bold select-none"
                  >
                    <div className="flex items-center gap-2">
                      <span className="font-black text-black text-[10.5px] sm:text-[11px] tracking-wide">
                        EQUIPMENT:{" "}
                        {String(page.machineObj.model || "Machine").toUpperCase()}
                      </span>
                      {(page.machineObj.serial_number ||
                        page.machineObj.machine_code) && (
                        <span className="font-mono font-bold text-neutral-800 text-[10px]">
                          (SN:{" "}
                          {String(
                            page.machineObj.serial_number ||
                              page.machineObj.machine_code
                          )}
                          )
                        </span>
                      )}
                      {(page.machineObj.machine_id ||
                        page.machineObj.machine_code) && (
                        <span className="font-mono font-black px-1.5 py-0.5 bg-white border border-neutral-800 rounded text-[8.5px] text-neutral-900 shadow-2xs">
                          {String(
                            page.machineObj.machine_id ||
                              page.machineObj.machine_code
                          )}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3.5 font-mono text-[9.5px] sm:text-[10px]">
                      <span>
                        Days:{" "}
                        <strong className="font-black text-neutral-900">
                          {page.dailyGroups.length}
                        </strong>
                      </span>
                      <span>
                        M/C RT:{" "}
                        <strong className="font-black text-sky-800">
                          {formatHoursWithUnit(page.sumDayRT)}
                        </strong>
                      </span>
                      <span>
                        WH:{" "}
                        <strong className="font-black text-neutral-900">
                          {formatHoursWithUnit(page.sumWorkingHours)}
                        </strong>
                      </span>
                      {page.sumBreakdownHours > 0 && (
                        <span className="text-rose-700">
                          B/D:{" "}
                          <strong className="font-black text-rose-700">
                            {formatHoursWithUnit(page.sumBreakdownHours)}
                          </strong>
                        </span>
                      )}
                    </div>
                  </div>

                  <PDFTableWrapper className="border-0">
                    <table className="w-full text-center border-collapse print-table table-fixed min-w-[700px] sm:min-w-0 mx-auto">
                      <thead>
                        <tr className="bg-neutral-100 text-black font-black text-[8.5px] uppercase tracking-wider border-b-2 border-neutral-900">
                          <th className="py-1 px-1 border border-neutral-900 w-[12%] font-mono text-center align-middle">
                            Date
                          </th>
                          <th className="py-1 px-0.5 border border-neutral-900 w-[8%] font-mono text-center align-middle">
                            Shift
                          </th>
                          <th className="py-1 px-1 border border-neutral-900 w-[51%] text-center align-middle">
                            OPERATOR NAME
                          </th>
                          <th className="py-1 px-0.5 border border-neutral-900 w-[9%] font-mono text-center align-middle">
                            M/C RT
                          </th>
                          <th className="py-1 px-0.5 border border-neutral-900 w-[9%] font-mono text-center align-middle">
                            WH
                          </th>
                          <th className="py-1 px-0.5 border border-neutral-900 w-[11%] font-mono text-center align-middle">
                            B/D
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {page.dailyGroups.map((group) => (
                          <tr
                            key={`${page.machineId}-${group.date}-${group.shiftsDisplay}`}
                            className="bg-white border-b border-neutral-300 text-[8.5px]"
                            style={{
                              height: `${rowHeightMm}mm`,
                              minHeight: `${rowHeightMm}mm`,
                            }}
                          >
                            <td
                              className="px-1 border border-neutral-300 font-mono font-bold text-center align-middle whitespace-nowrap"
                              style={{
                                height: `${rowHeightMm}mm`,
                                minHeight: `${rowHeightMm}mm`,
                                verticalAlign: "middle",
                              }}
                            >
                              {group.formattedDate}
                            </td>
                            <td
                              className="px-0.5 border border-neutral-300 font-mono font-bold text-sky-800 text-center align-middle whitespace-nowrap"
                              style={{
                                height: `${rowHeightMm}mm`,
                                minHeight: `${rowHeightMm}mm`,
                                verticalAlign: "middle",
                              }}
                            >
                              {group.shiftsDisplay}
                            </td>
                            <td
                              className="px-1 border border-neutral-300 text-center align-middle font-medium leading-tight whitespace-normal break-words"
                              style={{
                                height: `${rowHeightMm}mm`,
                                minHeight: `${rowHeightMm}mm`,
                                verticalAlign: "middle",
                              }}
                            >
                              {group.operatorsDisplay || "Unassigned"}
                            </td>
                            <td
                              className="px-0.5 border border-neutral-300 font-mono font-bold text-sky-800 text-center align-middle whitespace-nowrap"
                              style={{
                                height: `${rowHeightMm}mm`,
                                minHeight: `${rowHeightMm}mm`,
                                verticalAlign: "middle",
                              }}
                            >
                              {formatHoursWithUnit(group.totalRunningHours)}
                            </td>
                            <td
                              className="px-0.5 border border-neutral-300 font-mono font-bold text-neutral-900 text-center align-middle whitespace-nowrap"
                              style={{
                                height: `${rowHeightMm}mm`,
                                minHeight: `${rowHeightMm}mm`,
                                verticalAlign: "middle",
                              }}
                            >
                              {formatHoursWithUnit(group.totalWorkingHours)}
                            </td>
                            <td
                              className="px-0.5 border border-neutral-300 font-mono font-bold text-center align-middle leading-tight whitespace-normal"
                              style={{
                                height: `${rowHeightMm}mm`,
                                minHeight: `${rowHeightMm}mm`,
                                verticalAlign: "middle",
                              }}
                            >
                              <BreakdownCellContent
                                totalBreakdownHours={group.totalBreakdownHours}
                                totalMaintenanceMinutes={
                                  group.totalMaintenanceMinutes
                                }
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </PDFTableWrapper>
                </div>
              </div>

              {page.isLastPage && (
                <div className="pt-2">
                  <PDFSignatureBlock columns={signatureColumns} />
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  // Non-client views ("machine" | "operator" | "all")
  const groupedLogs = groupLogsByDate(
    logs,
    viewMode
  ) as unknown as PrintableDailyGroup[];
  const sumDayRT = groupedLogs.reduce((acc, g) => acc + g.totalRunningHours, 0);
  const sumWorkingHours = groupedLogs.reduce(
    (acc, g) => acc + g.totalWorkingHours,
    0
  );
  const sumBreakdownHours = groupedLogs.reduce(
    (acc, g) => acc + g.totalBreakdownHours,
    0
  );

  const pages = paginateSupervisorLogGroups(groupedLogs);

  return (
    <div
      className="print-document-container w-full space-y-6 print:space-y-0"
      data-page-total={pages.length}
    >
      {pages.map((page) => {
        const { rowHeightMm, footerRowHeightMm } = calculateA4RowHeight({
          rowCount: page.rows.length,
          isFirstPage: page.isFirstPage,
          isLastPage: page.isLastPage,
          hasKpiStrip: page.isFirstPage,
          hasMachineBanner: false,
          hasTfoot: page.isLastPage && groupedLogs.length > 0,
        });

        return (
          <div
            key={page.pageIndex}
            data-page-idx={page.pageIndex}
            className="print-page bg-white text-black p-4 sm:p-5 rounded-lg border border-neutral-300 shadow-md flex flex-col justify-between text-xs font-sans max-w-[210mm] w-full min-h-[297mm] sm:min-h-[287mm] mx-auto print:p-0 print:border-none print:shadow-none print:rounded-none"
          >
            <div className="flex flex-col gap-y-2">
              <SupervisorPrintHeader
                reportTitle={reportTitle}
                subtitleParts={subtitleParts}
                metadataItems={metadataItems}
                filterSummaryText={filterSummaryText}
                pageNumber={page.pageNumber}
                totalPages={page.totalPages}
                isFirstPage={page.isFirstPage}
              />

              {page.isFirstPage && (
                <PDFKPIStrip
                  variant="light"
                  items={[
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
                  ]}
                />
              )}

              <PDFTableWrapper>
                <table className="w-full text-center border border-neutral-900 border-collapse print-table table-fixed min-w-[700px] sm:min-w-0 mx-auto">
                  <thead>
                    <tr className="bg-neutral-100 text-black font-black text-[8.5px] uppercase tracking-wider border-b-2 border-neutral-900">
                      <th className="py-1 px-1 border border-neutral-900 w-[12%] font-mono text-center align-middle">
                        Date
                      </th>
                      <th className="py-1 px-1 border border-neutral-900 w-[17%] text-center align-middle">
                        {isOperatorView ? "Machine" : "Client"}
                      </th>
                      <th className="py-1 px-0.5 border border-neutral-900 w-[8%] font-mono text-center align-middle">
                        Shift
                      </th>
                      <th className="py-1 px-1 border border-neutral-900 w-[34%] text-center align-middle">
                        OPERATOR NAME
                      </th>
                      <th className="py-1 px-0.5 border border-neutral-900 w-[9%] font-mono text-center align-middle">
                        M/C RT
                      </th>
                      <th className="py-1 px-0.5 border border-neutral-900 w-[9%] font-mono text-center align-middle">
                        WH
                      </th>
                      <th className="py-1 px-0.5 border border-neutral-900 w-[11%] font-mono text-center align-middle">
                        B/D
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {page.rows.length > 0 ? (
                      page.rows.map((group) => {
                        const machineOrClient = isOperatorView
                          ? group.machineModel
                            ? `${group.machineModel}${
                                group.machineSerial
                                  ? ` (${group.machineSerial})`
                                  : ""
                              }`
                            : group.clientName || "Machine"
                          : group.clientName || "—";

                        return (
                          <tr
                            key={`${page.pageIndex}-${group.date}-${group.shiftsDisplay}`}
                            className="bg-white border-b border-neutral-300 text-[8.5px]"
                            style={{
                              height: `${rowHeightMm}mm`,
                              minHeight: `${rowHeightMm}mm`,
                            }}
                          >
                            <td
                              className="px-1 border border-neutral-300 font-mono font-bold text-center align-middle whitespace-nowrap"
                              style={{
                                height: `${rowHeightMm}mm`,
                                minHeight: `${rowHeightMm}mm`,
                                verticalAlign: "middle",
                              }}
                            >
                              {group.formattedDate}
                            </td>
                            <td
                              className="px-1 border border-neutral-300 text-center align-middle font-semibold whitespace-normal break-words leading-tight"
                              style={{
                                height: `${rowHeightMm}mm`,
                                minHeight: `${rowHeightMm}mm`,
                                verticalAlign: "middle",
                              }}
                            >
                              {machineOrClient}
                            </td>
                            <td
                              className="px-0.5 border border-neutral-300 font-mono font-bold text-sky-800 text-center align-middle whitespace-nowrap"
                              style={{
                                height: `${rowHeightMm}mm`,
                                minHeight: `${rowHeightMm}mm`,
                                verticalAlign: "middle",
                              }}
                            >
                              {group.shiftsDisplay}
                            </td>
                            <td
                              className="px-1 border border-neutral-300 text-center align-middle font-medium leading-tight whitespace-normal break-words"
                              style={{
                                height: `${rowHeightMm}mm`,
                                minHeight: `${rowHeightMm}mm`,
                                verticalAlign: "middle",
                              }}
                            >
                              {group.operatorsDisplay || "Unassigned"}
                            </td>
                            <td
                              className="px-0.5 border border-neutral-300 font-mono font-bold text-sky-800 text-center align-middle whitespace-nowrap"
                              style={{
                                height: `${rowHeightMm}mm`,
                                minHeight: `${rowHeightMm}mm`,
                                verticalAlign: "middle",
                              }}
                            >
                              {formatHoursWithUnit(group.totalRunningHours)}
                            </td>
                            <td
                              className="px-0.5 border border-neutral-300 font-mono font-bold text-neutral-900 text-center align-middle whitespace-nowrap"
                              style={{
                                height: `${rowHeightMm}mm`,
                                minHeight: `${rowHeightMm}mm`,
                                verticalAlign: "middle",
                              }}
                            >
                              {formatHoursWithUnit(group.totalWorkingHours)}
                            </td>
                            <td
                              className="px-0.5 border border-neutral-300 font-mono font-bold text-center align-middle leading-tight whitespace-normal"
                              style={{
                                height: `${rowHeightMm}mm`,
                                minHeight: `${rowHeightMm}mm`,
                                verticalAlign: "middle",
                              }}
                            >
                              <BreakdownCellContent
                                totalBreakdownHours={group.totalBreakdownHours}
                                totalMaintenanceMinutes={
                                  group.totalMaintenanceMinutes
                                }
                              />
                            </td>
                          </tr>
                        );
                      })
                    ) : (
                      <tr className="bg-white" style={{ height: "40px" }}>
                        <td
                          colSpan={7}
                          className="p-3 border border-neutral-300 text-center align-middle text-neutral-500 font-medium"
                        >
                          No machine running hour logs found for the active filter
                          selection.
                        </td>
                      </tr>
                    )}
                  </tbody>
                  {page.isLastPage && groupedLogs.length > 0 && (
                    <tfoot className="border-t-2 border-neutral-900 bg-neutral-100 font-bold text-[8.5px] select-none">
                      <tr
                        style={{
                          height: `${footerRowHeightMm}mm`,
                          minHeight: `${footerRowHeightMm}mm`,
                        }}
                      >
                        <td
                          colSpan={7}
                          className="px-1 border border-neutral-900 font-black text-center align-middle"
                          style={{
                            height: `${footerRowHeightMm}mm`,
                            minHeight: `${footerRowHeightMm}mm`,
                            verticalAlign: "middle",
                          }}
                        >
                          Total
                        </td>
                      </tr>
                      <tr
                        className="border-b-2 border-neutral-900 font-mono font-bold"
                        style={{
                          height: `${footerRowHeightMm}mm`,
                          minHeight: `${footerRowHeightMm}mm`,
                        }}
                      >
                        <td
                          className="px-1 border border-neutral-900 text-center align-middle"
                          style={{
                            height: `${footerRowHeightMm}mm`,
                            minHeight: `${footerRowHeightMm}mm`,
                            verticalAlign: "middle",
                          }}
                        >
                          {groupedLogs.length}{" "}
                          {groupedLogs.length === 1 ? "day" : "days"}
                        </td>
                        <td
                          className="px-1 border border-neutral-900 text-center align-middle"
                          style={{ height: `${footerRowHeightMm}mm` }}
                        />
                        <td
                          className="px-0.5 border border-neutral-900 text-center align-middle"
                          style={{ height: `${footerRowHeightMm}mm` }}
                        />
                        <td
                          className="px-1 border border-neutral-900 text-center align-middle"
                          style={{ height: `${footerRowHeightMm}mm` }}
                        />
                        <td
                          className="px-0.5 border border-neutral-900 text-center align-middle font-bold text-sky-800"
                          style={{
                            height: `${footerRowHeightMm}mm`,
                            minHeight: `${footerRowHeightMm}mm`,
                            verticalAlign: "middle",
                          }}
                        >
                          {formatHoursWithUnit(sumDayRT)}
                        </td>
                        <td
                          className="px-0.5 border border-neutral-900 text-center align-middle font-bold text-neutral-900"
                          style={{
                            height: `${footerRowHeightMm}mm`,
                            minHeight: `${footerRowHeightMm}mm`,
                            verticalAlign: "middle",
                          }}
                        >
                          {formatHoursWithUnit(sumWorkingHours)}
                        </td>
                        <td
                          className="px-0.5 border border-neutral-900 text-center align-middle font-bold"
                          style={{
                            height: `${footerRowHeightMm}mm`,
                            minHeight: `${footerRowHeightMm}mm`,
                            verticalAlign: "middle",
                          }}
                        >
                          {formatHoursWithUnit(sumBreakdownHours)}
                        </td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </PDFTableWrapper>
            </div>

            {page.isLastPage && (
              <div className="pt-2">
                <PDFSignatureBlock columns={signatureColumns} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
});
SupervisorPrintTable.displayName = "SupervisorPrintTable";
