"use client";

import React, { useCallback, useState, useEffect, useMemo } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import type {
  Machine,
  User,
  MachineAssignment,
  OperatorMachineAssignment,
  MachineHourLog,
  CRMClient,
} from "@/lib/types/database";
import { MACHINE_CAPABILITIES, hasMachineCapability } from "@reachinternational/permissions";
import { useRegisterPageActions } from "@/components/layout/PageActionContext";
import type { MorphOriginSource } from "@/components/ui/MorphSurface";
import { prefetchRunningLogsExportModal } from "@/lib/operations/prefetch-export-modal";
import { OperationsHeader } from "./OperationsHeader";
import { OperationsLogsTab } from "./logs/OperationsLogsTab";

const LogsheetImportModal = dynamic(
  () => import("./import/LogsheetImportModal").then((m) => m.LogsheetImportModal),
  { ssr: false }
);

export interface RunningLogsClientProps {
  machines: Machine[];
  dbClients?: CRMClient[];
  operators: User[];
  assignments: (OperatorMachineAssignment | MachineAssignment | any)[];
  hourLogs: MachineHourLog[];
  userRole?: string;
  user: User;
  totalLogsCount?: number;
  currentPage?: number;
  logsPageSize?: number;
  logsSummary?: {
    totalRunHours: number;
    totalOtHours: number;
    totalBreakdowns: number;
    loggedDaysCount: number;
  };
  initialViewMode?: "machine" | "client" | "operator";
  initialMachineId?: string;
  initialClientId?: string;
  mostRecentClientId?: string;
  initialOperatorId?: string;
  initialMonth?: string;
  initialCustomStart?: string;
  initialCustomEnd?: string;
  initialSearch?: string;
  initialSite?: string;
  initialSort?: string;
  initialExpanded?: boolean;
}

export function RunningLogsClient(props: RunningLogsClientProps) {
  const router = useRouter();
  const [importOpen, setImportOpen] = useState(false);

  const canImport = hasMachineCapability(props.userRole, MACHINE_CAPABILITIES.LOGS_IMPORT);

  const handleOpenPrintModal = useCallback((origin?: MorphOriginSource | null) => {
    prefetchRunningLogsExportModal();
    window.dispatchEvent(
      new CustomEvent("reach:export-print", { detail: { origin: origin ?? null } })
    );
  }, []);

  const handleImportLogsheet = useCallback(() => {
    setImportOpen(true);
  }, []);

  // Any header / menu can open the importer through the shared page event
  useEffect(() => {
    const handler = () => setImportOpen(true);
    window.addEventListener("reach:import-logsheet", handler);
    return () => window.removeEventListener("reach:import-logsheet", handler);
  }, []);

  // Register a single direct Export button on mobile (< md); inside the modal users choose Excel, CSV, or PDF/Print.
  useRegisterPageActions(
    useMemo(
      () => ({
        onPrint: handleOpenPrintModal,
        unifiedExportAction: true,
      }),
      [handleOpenPrintModal]
    )
  );

  return (
    <div className="w-full flex flex-col gap-4 sm:gap-6">
      <OperationsHeader
        title="Daily Running Logs"
        breadcrumbs={[{ label: "Running Logs" }]}
        onOpenPrintModal={handleOpenPrintModal}
        onPrefetchExport={prefetchRunningLogsExportModal}
        onImportLogsheet={canImport ? handleImportLogsheet : undefined}
      />
      <OperationsLogsTab {...props} />

      {canImport && (
        <LogsheetImportModal
          open={importOpen}
          onClose={() => setImportOpen(false)}
          onImported={() => router.refresh()}
        />
      )}
    </div>
  );
}
