"use client";

import React from "react";
import dynamic from "next/dynamic";
import type { FlaggedMachineLogReviewsCounts, TodayShiftMonitorRow } from "@reachinternational/types";
import type { Machine, User } from "@/lib/types/database";
import type {
  AssignOperatorDrawerProps,
  AssignPersonnelSuccessResult,
} from "@/components/assignments/AssignOperatorDrawer";
import type { MonitorEntryPatch } from "@/lib/operations/monitor-optimistic";
import type { MorphOriginSource } from "@/components/ui/MorphSurface";

export type { MonitorEntryPatch };

const AssistedShiftEntryModal = dynamic(
  () => import("../AssistedShiftEntryModal").then((mod) => mod.AssistedShiftEntryModal),
  { ssr: false }
);
const AssignOperatorDrawer = dynamic<AssignOperatorDrawerProps>(
  () => import("@/components/assignments/AssignOperatorDrawer").then((mod) => mod.AssignOperatorDrawer),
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
const FlaggedLogReviewsModal = dynamic(
  () => import("../modals/FlaggedLogReviewsModal").then((mod) => mod.FlaggedLogReviewsModal),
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
  endDate?: string;
  assignTargetDate?: string;
  machines: Machine[];
  operators: User[];
  rows: TodayShiftMonitorRow[];
  entryRow: TodayShiftMonitorRow | null;
  entryOpen: boolean;
  entryOrigin?: MorphOriginSource | null;
  entryModalMounted: boolean;
  onCloseEntry: () => void;
  onEntrySuccess: (data?: MonitorEntryPatch) => void;
  assignModalMounted: boolean;
  isAssignOpen: boolean;
  assignMachineId?: string;
  assignOrigin?: MorphOriginSource | null;
  onCloseAssign: () => void;
  onAssignSuccess: (result?: AssignPersonnelSuccessResult) => void;
  warningMachine: MonitorWarningMachine | null;
  isWarningOpen: boolean;
  warningOrigin?: MorphOriginSource | null;
  onCloseWarning: () => void;
  onConfirmActiveAndAssign: (machineId: string) => void;
  exportModalMounted: boolean;
  isExportOpen: boolean;
  exportOrigin?: MorphOriginSource | null;
  onCloseExport: () => void;
  reviewModalMounted?: boolean;
  isReviewOpen?: boolean;
  reviewOrigin?: MorphOriginSource | null;
  reviewMachineId?: string | null;
  reviewMachineCode?: string | null;
  reviewHighlightLogId?: string | null;
  canEditEntry?: boolean;
  onCloseReview?: () => void;
  onClearReviewMachine?: () => void;
  onEditShiftFromReview?: (row: TodayShiftMonitorRow) => void;
  onReviewCountsChange?: (counts: FlaggedMachineLogReviewsCounts) => void;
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
  endDate,
  assignTargetDate,
  machines,
  operators,
  rows,
  entryRow,
  entryOpen,
  entryOrigin,
  entryModalMounted,
  onCloseEntry,
  onEntrySuccess,
  assignModalMounted,
  isAssignOpen,
  assignMachineId,
  assignOrigin,
  onCloseAssign,
  onAssignSuccess,
  warningMachine,
  isWarningOpen,
  warningOrigin,
  onCloseWarning,
  onConfirmActiveAndAssign,
  exportModalMounted,
  isExportOpen,
  exportOrigin,
  onCloseExport,
  reviewModalMounted = false,
  isReviewOpen = false,
  reviewOrigin = null,
  reviewMachineId = null,
  reviewMachineCode = null,
  reviewHighlightLogId = null,
  canEditEntry = false,
  onCloseReview,
  onClearReviewMachine,
  onEditShiftFromReview,
  onReviewCountsChange,
}: MonitorModalsProps) {
  // Pass only the 1 clicked seed machine when opening from a table row, or [] when
  // opening from the header so Phase 1 bootstraps 1 machine and Equipment dropdown lazy-loads the fleet.
  const seedMachines = React.useMemo(() => {
    if (!assignMachineId) return [];
    const found = machines.find((m) => m.id === assignMachineId);
    return found ? [found] : [];
  }, [assignMachineId, machines]);

  return (
    <>
      {entryModalMounted && (
        <AssistedShiftEntryModal
          open={entryOpen && Boolean(entryRow && canEnterLog)}
          onClose={onCloseEntry}
          origin={entryOrigin}
          row={entryRow}
          userRole={userRole}
          selectedDate={entryRow?.log_date || selectedDate}
          onSuccess={onEntrySuccess}
        />
      )}

      {assignModalMounted && (
        <AssignOperatorDrawer
          isOpen={isAssignOpen}
          onClose={onCloseAssign}
          origin={assignOrigin}
          machines={seedMachines}
          initialMachineId={assignMachineId}
          userRole={userRole}
          userId={user.id}
          initialAssignmentDate={assignTargetDate || selectedDate}
          onSuccess={onAssignSuccess}
        />
      )}

      {(isWarningOpen || Boolean(warningMachine)) && (
        <MachineStatusWarningDialog
          isOpen={isWarningOpen}
          onClose={onCloseWarning}
          origin={warningOrigin}
          machine={warningMachine}
          onConfirmActiveAndAssign={onConfirmActiveAndAssign}
        />
      )}

      {exportModalMounted && (
        <TodayShiftExportModal
          open={isExportOpen}
          onClose={onCloseExport}
          origin={exportOrigin}
          rows={rows}
          user={user}
          dateStr={selectedDate}
          endDate={endDate}
        />
      )}

      {reviewModalMounted && onCloseReview && (
        <FlaggedLogReviewsModal
          open={isReviewOpen}
          onClose={onCloseReview}
          origin={reviewOrigin}
          machineIdFilter={reviewMachineId}
          machineCodeLabel={reviewMachineCode}
          onClearMachineFilter={onClearReviewMachine}
          highlightLogId={reviewHighlightLogId}
          canEditEntry={canEditEntry}
          onEditShift={onEditShiftFromReview}
          onReviewed={onReviewCountsChange}
        />
      )}
    </>
  );
});
