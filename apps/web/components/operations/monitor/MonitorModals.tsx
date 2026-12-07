"use client";

import React from "react";
import dynamic from "next/dynamic";
import type { TodayShiftMonitorRow } from "@reachinternational/types";
import type { Machine, User } from "@/lib/types/database";
import type {
  AssignOperatorModalProps,
  AssignPersonnelSuccessResult,
} from "../modals/AssignOperatorModal";
import type { MonitorEntryPatch } from "@/lib/operations/monitor-optimistic";

export type { MonitorEntryPatch };

const AssistedShiftEntryModal = dynamic(
  () => import("../AssistedShiftEntryModal").then((mod) => mod.AssistedShiftEntryModal),
  { ssr: false }
);
const AssignOperatorModal = dynamic<AssignOperatorModalProps>(
  () => import("../modals/AssignOperatorModal").then((mod) => mod.AssignOperatorModal),
  { ssr: false }
);
const MachineStatusWarningDialog = dynamic(
  () => import("../modals/MachineStatusWarningDialog").then((mod) => mod.MachineStatusWarningDialog),
  { ssr: false }
);
const TodayShiftExportModal = dynamic(
  () => import("../TodayShiftExportModal").then((mod) => mod.TodayShiftExportModal),
  { ssr: false }
);

export interface MonitorWarningMachine {
  id: string;
  code: string;
  serialNumber?: string | null;
  model?: string | null;
  healthStatus?: string | null;
  status?: string | null;
  clientName?: string | null;
}

export interface MonitorModalsProps {
  user: User;
  userRole: string;
  canEnterLog: boolean;
  selectedDate: string;
  machines: Machine[];
  operators: User[];
  rows: TodayShiftMonitorRow[];
  entryRow: TodayShiftMonitorRow | null;
  entryModalMounted: boolean;
  onCloseEntry: () => void;
  onEntrySuccess: (data?: MonitorEntryPatch) => void;
  assignModalMounted: boolean;
  isAssignOpen: boolean;
  assignMachineId?: string;
  onCloseAssign: () => void;
  onAssignSuccess: (result?: AssignPersonnelSuccessResult) => void;
  warningMachine: MonitorWarningMachine | null;
  isWarningOpen: boolean;
  onCloseWarning: () => void;
  onConfirmActiveAndAssign: (machineId: string) => void;
  isExportOpen: boolean;
  onCloseExport: () => void;
}

/**
 * Lazily-mounted modal bundle. Modal chunks load on first open, never on page mount,
 * so the roster paints without waiting for the entry/assign/export JavaScript.
 */
export const MonitorModals = React.memo(function MonitorModals({
  user,
  userRole,
  canEnterLog,
  selectedDate,
  machines,
  operators,
  rows,
  entryRow,
  entryModalMounted,
  onCloseEntry,
  onEntrySuccess,
  assignModalMounted,
  isAssignOpen,
  assignMachineId,
  onCloseAssign,
  onAssignSuccess,
  warningMachine,
  isWarningOpen,
  onCloseWarning,
  onConfirmActiveAndAssign,
  isExportOpen,
  onCloseExport,
}: MonitorModalsProps) {
  return (
    <>
      {entryModalMounted && (
        <AssistedShiftEntryModal
          open={Boolean(entryRow && canEnterLog)}
          onClose={onCloseEntry}
          row={entryRow}
          userRole={userRole}
          selectedDate={selectedDate}
          onSuccess={onEntrySuccess}
        />
      )}

      {assignModalMounted && (
        <AssignOperatorModal
          isOpen={isAssignOpen}
          onClose={onCloseAssign}
          machines={machines}
          operators={operators}
          initialMachineId={assignMachineId}
          userRole={userRole}
          userId={user.id}
          initialAssignmentDate={selectedDate}
          onSuccess={onAssignSuccess}
        />
      )}

      {isWarningOpen && (
        <MachineStatusWarningDialog
          isOpen={isWarningOpen}
          onClose={onCloseWarning}
          machine={warningMachine}
          onConfirmActiveAndAssign={onConfirmActiveAndAssign}
        />
      )}

      {isExportOpen && (
        <TodayShiftExportModal
          open={isExportOpen}
          onClose={onCloseExport}
          rows={rows}
          user={user}
          dateStr={selectedDate}
        />
      )}
    </>
  );
});
