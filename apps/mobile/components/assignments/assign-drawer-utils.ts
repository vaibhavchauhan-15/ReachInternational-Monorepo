import type { OperatorOtherClientConflict } from '@reachinternational/utils';

export interface OperatorAssignmentRow {
  assignmentId?: string;
  operatorId: string;
  operatorName: string;
  employeeId: string | null;
  phone: string | null;
  email: string | null;
  shiftCode: string;
  shiftStartTime: string;
  shiftEndTime: string;
  /** True when the operator row was pre-populated for a client without fixed shift codes */
  isVariable?: boolean;
}

export interface PendingCandidateConflict {
  conflict: OperatorOtherClientConflict;
  operator: any;
}

export interface PendingSaveConflict {
  message: string;
  existingClientName: string;
}

export function normalizeMobile24HourTime(timeStr: string): string {
  if (!timeStr) return '08:00:00';
  const trimmed = timeStr.trim();
  if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(trimmed)) {
    const parts = trimmed.split(':');
    return `${parts[0].padStart(2, '0')}:${parts[1].padStart(2, '0')}:${parts[2] ? parts[2].padStart(2, '0') : '00'}`;
  }
  const match = trimmed.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (match) {
    let h = parseInt(match[1], 10);
    const m = match[2];
    const mod = match[3].toUpperCase();
    if (mod === 'PM' && h < 12) h += 12;
    if (mod === 'AM' && h === 12) h = 0;
    return `${String(h).padStart(2, '0')}:${m}:00`;
  }
  return '08:00:00';
}
