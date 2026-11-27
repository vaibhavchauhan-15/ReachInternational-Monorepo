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
import { OperationsHeader } from "./OperationsHeader";
import { OperationsLogsTabSkeleton } from "./skeletons/OperationsSkeletons";

const OperationsLogsTab = dynamic(
  () =>
    import("./logs/OperationsLogsTab").then(
      (mod) => mod.OperationsLogsTab
    ),
  {
    loading: () => <OperationsLogsTabSkeleton />,
    ssr: true,
  }
);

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

  const handleOpenPrintModal = useCallback(() => {
    window.dispatchEvent(new CustomEvent("reach:export-print"));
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

  // Register typed page actions for mobile viewport header
  useRegisterPageActions(
    useMemo(
      () => ({
        onPrint: handleOpenPrintModal,
        customActions: canImport
          ? [
              {
                id: "import-logsheet",
                label: "Import Logsheet (Excel)",
                run: () => {
                  window.dispatchEvent(new CustomEvent("reach:import-logsheet"));
                },
              },
            ]
          : [],
      }),
      [canImport, handleOpenPrintModal]
    )
  );

  return (
    <div className="w-full flex flex-col gap-4 sm:gap-6">
      <OperationsHeader
        title="Daily Running Logs"
        onOpenPrintModal={handleOpenPrintModal}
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
