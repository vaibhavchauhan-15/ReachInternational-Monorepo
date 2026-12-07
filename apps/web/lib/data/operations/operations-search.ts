import "server-only";

import {
  buildOperationsSearchOrClause,
  normalizeOperationsSearchTerm,
} from "@reachinternational/utils";

import {
  getCachedOperationsOperators,
  getCachedOperationsMachines,
  getCachedOperationsClients,
} from "./operations-filters";

export type OperationsLogViewMode = "all" | "machine" | "client" | "operator";

export interface OperationsSearchResolution {
  clause: string | null;
  truncated: boolean;
}

const CANDIDATE_LIMIT = 500;

function toIdList(rows: { id?: string | null }[] | null | undefined, limit?: number): string[] {
  const ids = (rows || []).map((row) => row.id).filter((id): id is string => Boolean(id));
  if (limit !== undefined && ids.length > limit) return ids.slice(0, limit);
  return ids;
}

/**
 * Canonical multi-field log search shared by Web and Native.
 *
 * Semantics live in @reachinternational/utils (buildOperationsSearchOrClause):
 * case-insensitive OR across remarks, location, shift, shift_code and the
 * resolved operator/machine/client ids, with structural PostgREST characters
 * and LIKE wildcards neutralised, a 2-character minimum, and no truncation of
 * the matched entity sets unless an explicit limit is passed.
 */
export async function resolveOperationsSearchClause(
  rawSearch: string | undefined | null,
  view: OperationsLogViewMode,
  options: { limit?: number } = {}
): Promise<string | null> {
  const term = normalizeOperationsSearchTerm(rawSearch);
  if (!term) return null;

  const [operators, machines, clients] = await Promise.all([
    view === "all" || view === "client" || view === "machine" ? getCachedOperationsOperators() : [],
    view === "all" || view === "operator" || view === "client" ? getCachedOperationsMachines() : [],
    view === "all" || view === "operator" || view === "machine" ? getCachedOperationsClients() : [],
  ]);

  const lower = term.toLowerCase();
  const matchingOperatorIds = toIdList(
    (operators || []).filter(
      (op) =>
        op.full_name?.toLowerCase().includes(lower) ||
        op.name?.toLowerCase().includes(lower) ||
        (op.phone ? op.phone.includes(term) : false)
    ),
    options.limit
  );
  const matchingMachineIds = toIdList(
    (machines || []).filter(
      (m) =>
        m.machine_id?.toLowerCase().includes(lower) ||
        m.machine_code?.toLowerCase().includes(lower) ||
        m.model?.toLowerCase().includes(lower) ||
        m.serial_number?.toLowerCase().includes(lower) ||
        m.manufacturer?.toLowerCase().includes(lower)
    ),
    options.limit
  );
  const matchingClientIds = toIdList(
    (clients || []).filter(
      (c) =>
        c.company_name?.toLowerCase().includes(lower) ||
        c.client_name?.toLowerCase().includes(lower) ||
        (c.code ? c.code.toLowerCase().includes(lower) : false)
    ),
    options.limit
  );

  return buildOperationsSearchOrClause({
    term,
    machineIds: matchingMachineIds,
    operatorIds: matchingOperatorIds,
    clientIds: matchingClientIds,
  });
}

/**
 * Same contract, but reports whether any entity set hit the candidate cap so
 * callers can surface an explicit "showing first N matches" signal.
 */
export async function resolveOperationsSearchClauseDetailed(
  rawSearch: string | undefined | null,
  view: OperationsLogViewMode,
  limit = CANDIDATE_LIMIT
): Promise<OperationsSearchResolution> {
  const term = normalizeOperationsSearchTerm(rawSearch);
  if (!term) return { clause: null, truncated: false };

  const [operators, machines, clients] = await Promise.all([
    view === "all" || view === "client" || view === "machine" ? getCachedOperationsOperators() : [],
    view === "all" || view === "operator" || view === "client" ? getCachedOperationsMachines() : [],
    view === "all" || view === "operator" || view === "machine" ? getCachedOperationsClients() : [],
  ]);

  const lower = term.toLowerCase();
  const matchedOperators = (operators || []).filter(
    (op) =>
      op.full_name?.toLowerCase().includes(lower) ||
      op.name?.toLowerCase().includes(lower) ||
      (op.phone ? op.phone.includes(term) : false)
  );
  const matchedMachines = (machines || []).filter(
    (m) =>
      m.machine_id?.toLowerCase().includes(lower) ||
      m.machine_code?.toLowerCase().includes(lower) ||
      m.model?.toLowerCase().includes(lower) ||
      m.serial_number?.toLowerCase().includes(lower) ||
      m.manufacturer?.toLowerCase().includes(lower)
  );
  const matchedClients = (clients || []).filter(
    (c) =>
      c.company_name?.toLowerCase().includes(lower) ||
      c.client_name?.toLowerCase().includes(lower) ||
      (c.code ? c.code.toLowerCase().includes(lower) : false)
  );

  const truncated =
    matchedOperators.length > limit ||
    matchedMachines.length > limit ||
    matchedClients.length > limit;

  return {
    clause: buildOperationsSearchOrClause({
      term,
      operatorIds: toIdList(matchedOperators, limit),
      machineIds: toIdList(matchedMachines, limit),
      clientIds: toIdList(matchedClients, limit),
    }),
    truncated,
  };
}
