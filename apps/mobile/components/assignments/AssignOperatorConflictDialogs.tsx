import React from 'react';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { formatOperatorClientConflictMessage } from '@reachinternational/utils';
import type {
  PendingCandidateConflict,
  PendingSaveConflict,
} from './assign-drawer-utils';

interface AssignOperatorConflictDialogsProps {
  pendingCandidateConflict: PendingCandidateConflict | null;
  pendingSaveConflict: PendingSaveConflict | null;
  targetClientName: string | null;
  isSavingRoster: boolean;
  onDismissCandidateConflict: () => void;
  onConfirmCandidateConflict: () => void;
  onDismissSaveConflict: () => void;
  onConfirmSaveConflict: () => void;
}

export const AssignOperatorConflictDialogs: React.FC<AssignOperatorConflictDialogsProps> = ({
  pendingCandidateConflict,
  pendingSaveConflict,
  targetClientName,
  isSavingRoster,
  onDismissCandidateConflict,
  onConfirmCandidateConflict,
  onDismissSaveConflict,
  onConfirmSaveConflict,
}) => (
  <>
    <ConfirmDialog
      visible={Boolean(pendingCandidateConflict)}
      onClose={onDismissCandidateConflict}
      onConfirm={onConfirmCandidateConflict}
      title="Reassign Operator From Current Client?"
      message={
        pendingCandidateConflict
          ? formatOperatorClientConflictMessage(
              pendingCandidateConflict.conflict,
              targetClientName
            )
          : ''
      }
      confirmText="Proceed & Unassign"
      cancelText="Cancel"
      variant="warning"
    />

    <ConfirmDialog
      visible={Boolean(pendingSaveConflict)}
      onClose={() => {
        if (!isSavingRoster) onDismissSaveConflict();
      }}
      onConfirm={onConfirmSaveConflict}
      title="Confirm Unassigning Previous Client"
      message={
        pendingSaveConflict
          ? `${pendingSaveConflict.message} Proceed to unassign the conflicting assignment(s) under ${pendingSaveConflict.existingClientName} and save?`
          : ''
      }
      confirmText="Proceed & Unassign"
      cancelText="Cancel"
      variant="warning"
      isLoading={isSavingRoster}
    />
  </>
);
