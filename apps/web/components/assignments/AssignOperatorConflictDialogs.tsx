"use client";

import React from "react";
import { ConfirmationDialog } from "@/components/ui/ConfirmationDialog";
import { formatOperatorClientConflictMessage } from "@reachinternational/utils";
import type {
  PendingCandidateConflictState,
  PendingSaveConflictState,
} from "./assign-drawer-helpers";

interface AssignOperatorConflictDialogsProps {
  pendingCandidateConflict: PendingCandidateConflictState | null;
  pendingSaveConflict: PendingSaveConflictState | null;
  targetClientName: string | null;
  isSaving: boolean;
  onDismissCandidateConflict: () => void;
  onConfirmCandidateConflict: () => void;
  onDismissSaveConflict: () => void;
  onConfirmSaveConflict: () => Promise<void> | void;
}

export function AssignOperatorConflictDialogs({
  pendingCandidateConflict,
  pendingSaveConflict,
  targetClientName,
  isSaving,
  onDismissCandidateConflict,
  onConfirmCandidateConflict,
  onDismissSaveConflict,
  onConfirmSaveConflict,
}: AssignOperatorConflictDialogsProps) {
  return (
    <>
      <ConfirmationDialog
        isOpen={Boolean(pendingCandidateConflict)}
        zClassName="z-[75]"
        onClose={onDismissCandidateConflict}
        onConfirm={onConfirmCandidateConflict}
        title="Reassign Operator From Current Client?"
        description={
          pendingCandidateConflict
            ? formatOperatorClientConflictMessage(
                pendingCandidateConflict.conflict,
                targetClientName
              )
            : ""
        }
        confirmLabel="Proceed & Unassign"
        cancelLabel="Cancel"
        variant="warning"
      />

      <ConfirmationDialog
        isOpen={Boolean(pendingSaveConflict)}
        zClassName="z-[75]"
        onClose={() => {
          if (!isSaving) onDismissSaveConflict();
        }}
        onConfirm={onConfirmSaveConflict}
        title="Confirm Unassigning Previous Client"
        description={
          pendingSaveConflict
            ? `${pendingSaveConflict.message} Do you want to unassign the conflicting assignment(s) on ${pendingSaveConflict.existingClientName} and save this roster?`
            : ""
        }
        confirmLabel="Proceed & Unassign"
        cancelLabel="Cancel"
        variant="warning"
        loading={isSaving}
      />
    </>
  );
}
