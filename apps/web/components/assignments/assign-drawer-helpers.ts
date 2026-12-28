import type { ActiveOperatorOtherAssignment } from "@reachinternational/types";
import type {
  OperatorOtherClientConflict,
  OperatorClientAssignmentRef,
} from "@reachinternational/utils";

export const ASSIGN_CANDIDATES_PAGE_SIZE = 60;

export interface PendingCandidateConflictState {
  conflict: OperatorOtherClientConflict;
  operator: any;
  effectiveShiftCode: string;
}

export interface PendingSaveConflictState {
  message: string;
  existingClientName: string;
}

export interface CandidatesCacheRecord {
  operators: any[];
  otherAssignments: ActiveOperatorOtherAssignment[];
  clientAssignments: OperatorClientAssignmentRef[];
  totalCount: number;
  hasMore: boolean;
}

/**
 * Hydrates slim SQL candidate conflict rows with operator names from loaded operators
 * so Migration 311 payloads can omit duplicated `operatorName` fields safely.
 */
export function hydrateCandidateConflicts(
  operatorsList: any[],
  rawOtherAssignments: any[],
  rawClientAssignments: any[]
): {
  otherAssignments: ActiveOperatorOtherAssignment[];
  clientAssignments: OperatorClientAssignmentRef[];
} {
  const nameById = new Map<string, string>();
  for (const op of operatorsList) {
    if (op?.id) {
      nameById.set(op.id, op.full_name || op.name || "Operator");
    }
  }

  const otherAssignments: ActiveOperatorOtherAssignment[] = (rawOtherAssignments || []).map(
    (oa: any) => ({
      ...oa,
      operatorName: oa.operatorName || nameById.get(oa.operatorId) || "Operator",
    })
  );

  const clientAssignments: OperatorClientAssignmentRef[] = (rawClientAssignments || []).map(
    (ca: any) => ({
      ...ca,
      operatorName: ca.operatorName || nameById.get(ca.operatorId) || "Operator",
    })
  );

  return { otherAssignments, clientAssignments };
}

export function mergeUniqueById<T extends { id?: string }>(existing: T[], incoming: T[]): T[] {
  if (!existing.length) return incoming;
  if (!incoming.length) return existing;
  const byId = new Map<string, T>();
  for (const item of existing) {
    if (item?.id) byId.set(item.id, item);
  }
  for (const item of incoming) {
    if (item?.id) byId.set(item.id, item);
  }
  return Array.from(byId.values());
}
