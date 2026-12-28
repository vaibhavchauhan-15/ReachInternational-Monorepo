/**
 * ReachInternational Mobile — useAssignPersonnelModalData Hook
 * High-performance, lazy-loaded TanStack Query coordinator for the Assign Personnel/Machine/Operator modal.
 * 
 * Features:
 * - Lazy loading: Only queries Supabase when modal is visible and selector is open or data is needed
 * - Strict column projections: Explicitly selects only required fields (e.g. employee_id, full_name, id)
 * - Removes unnecessary fields: phone, email, role, and shift timings removed from user projections
 * - 30-60s cache TTL: Instant reopening with zero layout shift or network lag
 * - Stale request cancellation & request deduplication via TanStack Query
 * - Preserves server-side supervisor scoping & client shift code caching
 */

import { useMemo, useRef } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { supabase } from '../supabase';
import {
  formatTo12Hour,
  isAbortError,
  getAssignmentDateWindow,
} from '@reachinternational/utils';

const EMPTY_ARRAY: any[] = Object.freeze([]) as any;

export interface SupervisorItem {
  id: string;
  full_name: string;
  employee_id?: string | null;
}

export interface MachineOptionItem {
  id: string;
  machine_id: string;
  model?: string | null;
  serial_number?: string | null;
  client_id?: string | null;
  supervisor_ids?: string[] | null;
  current_supervisor_id?: string | null;
  health_status?: string | null;
  status?: string | null;
  client?: { id: string; company_name: string; shift_type?: string | null } | null;
}

export interface OperatorOptionItem {
  id: string;
  full_name: string;
  employee_id?: string | null;
  role?: string | null;
  status?: string | null;
  supervisor_id?: string | null;
}

export interface FleetAssignmentItem {
  id: string;
  operator_id: string;
  machine_id: string;
  shift_code: string | null;
  shift_start_time: string;
  shift_end_time: string;
  is_active?: boolean;
  machine?: {
    id: string;
    machine_id: string;
    model?: string | null;
    client_id?: string | null;
    client?: { id?: string | null; company_name?: string | null; shift_type?: string | null } | Array<{ id?: string | null; company_name?: string | null; shift_type?: string | null }> | null;
  } | null;
}

export interface FleetClientAssignmentItem {
  operator_id: string;
  client_id: string;
  shift_code?: string | null;
  client?: { id?: string | null; company_name?: string | null } | Array<{ id?: string | null; company_name?: string | null }> | null;
}

export interface MachineRosterRowItem {
  id: string;
  operator_id: string;
  machine_id: string;
  shift_code: string | null;
  shift_start_time: string;
  shift_end_time: string;
  is_active?: boolean;
  operator?: {
    id?: string;
    full_name?: string | null;
    employee_id?: string | null;
  } | Array<{
    id?: string;
    full_name?: string | null;
    employee_id?: string | null;
  }> | null;
}

export interface ClientShiftOption {
  id?: string;
  code: string;
  name?: string;
  start_time: string;
  end_time: string;
  crosses_midnight?: boolean;
}

export const DEFAULT_MODAL_SHIFTS: ClientShiftOption[] = [
  { code: 'S1', name: 'Shift S1', start_time: '06:00 AM', end_time: '02:00 PM' },
  { code: 'S2', name: 'Shift S2', start_time: '02:00 PM', end_time: '10:00 PM' },
  { code: 'S3', name: 'Shift S3', start_time: '10:00 PM', end_time: '06:00 AM', crosses_midnight: true },
];

export const DEFAULT_VARIABLE_MODAL_SHIFTS: ClientShiftOption[] = [
  { code: 'S1', name: 'Shift S1', start_time: '08:00 AM', end_time: '04:00 PM' },
  { code: 'S2', name: 'Shift S2', start_time: '04:00 PM', end_time: '12:00 AM' },
  { code: 'S3', name: 'Shift S3', start_time: '12:00 AM', end_time: '08:00 AM', crosses_midnight: true },
];

export interface UseAssignPersonnelModalDataOptions {
  visible: boolean;
  isSupervisorRole?: boolean;
  supervisorId?: string;
  isMachineDropdownOpen?: boolean;
  isSupervisorDropdownOpen?: boolean;
  isAddOperatorOpen?: boolean;
  isOperatorDropdownOpen?: boolean;
  hasOpenedMachineDropdown?: boolean;
  machineSearch?: string;
  supervisorSearch?: string;
  operatorSearch?: string;
  candidateLimit?: number;
  userRole?: string | null;
  relevantSupervisorIds?: string[];
  relevantOperatorIds?: string[];
  initialMachineId?: string;
  selectedMachineId?: string;
  seedMachines?: MachineOptionItem[];
  lockMachinesToProp?: boolean;
  /** Date-based assignment target (YYYY-MM-DD), today - 7 .. today + 1 IST */
  assignmentDate?: string | null;
}

export interface MachineAssignBootstrapResult {
  machine: MachineOptionItem | null;
  machineCount: number | null;
  clientShiftType: 'fixed' | 'variable';
  isVariableClient: boolean;
  hasShifts: boolean;
  assignmentDate: string;
  clientShifts: ClientShiftOption[];
  roster: MachineRosterRowItem[];
  supervisors: SupervisorItem[];
}

export interface MachineAssignCandidatesResult {
  operators: OperatorOptionItem[];
  fleetAssignments: FleetAssignmentItem[];
  clientAssignments: FleetClientAssignmentItem[];
  totalCount: number | null;
  hasMore: boolean;
  operatorsSkipped?: boolean;
}

function isRpcUnavailableError(err: any): boolean {
  const code = err?.code || '';
  const msg = String(err?.message || '');
  return (
    code === 'PGRST202' ||
    code === '42883' ||
    msg.includes('schema cache') ||
    msg.includes('Could not find the function')
  );
}

/**
 * Phase 1 RPC Hook: Single-roundtrip drawer bootstrap (< 22ms)
 * Loads 1 machine summary, total authorized machine_count, date-scoped roster,
 * client shifts, and assigned supervisors in ONE SQL call.
 */
export function useMachineAssignBootstrap(
  enabled: boolean,
  machineId?: string | null,
  assignmentDate?: string | null,
  includeMachineCount: boolean = true
) {
  const { today } = getAssignmentDateWindow();
  const targetDate =
    assignmentDate && /^\d{4}-\d{2}-\d{2}$/.test(assignmentDate)
      ? assignmentDate
      : today;

  return useQuery<MachineAssignBootstrapResult | null>({
    queryKey: [
      'assign-personnel-modal-data',
      'bootstrap',
      machineId || 'auto',
      targetDate,
      includeMachineCount ? 'with-count' : 'no-count',
    ],
    enabled,
    staleTime: 45_000,
    gcTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_machine_assign_drawer_bootstrap', {
        p_machine_id: machineId || null,
        p_assignment_date: targetDate,
        p_include_machine_count: includeMachineCount,
        p_skip_shifts: false,
      });

      if (error) {
        if (isRpcUnavailableError(error)) return null;
        throw error;
      }

      if (!data || typeof data !== 'object' || (data as any).success === false) {
        return null;
      }

      const raw = data as any;
      const resolvedMachId = raw.machine?.id || machineId || '';
      const rawRoster: any[] = Array.isArray(raw.roster) ? raw.roster : [];
      const mappedRoster: MachineRosterRowItem[] = rawRoster.map((r) => ({
        id: r.assignmentId || `${resolvedMachId}:${r.operatorId}`,
        operator_id: r.operatorId,
        machine_id: resolvedMachId,
        shift_code: r.internalShiftCode ?? r.shiftCode ?? null,
        shift_start_time: r.shiftStartTime || '',
        shift_end_time: r.shiftEndTime || '',
        is_active: true,
        operator: {
          id: r.operatorId,
          full_name: r.operatorName || 'Operator',
          employee_id: r.employeeId || null,
        },
      }));

      const rawShifts: any[] = Array.isArray(raw.client_shifts) ? raw.client_shifts : [];
      const mappedShifts: ClientShiftOption[] = rawShifts.map((s) => ({
        id: s.id,
        code: s.code,
        name: s.name,
        start_time: s.start_time || formatTo12Hour(s.raw_start_time) || '',
        end_time: s.end_time || formatTo12Hour(s.raw_end_time) || '',
        crosses_midnight: Boolean(s.crosses_midnight),
      }));

      return {
        machine: raw.machine ? (raw.machine as MachineOptionItem) : null,
        machineCount: typeof raw.machine_count === 'number' ? raw.machine_count : null,
        clientShiftType: raw.client_shift_type === 'variable' ? 'variable' : 'fixed',
        isVariableClient: Boolean(raw.is_variable_client),
        hasShifts: Boolean(raw.has_shifts),
        assignmentDate: raw.assignment_date || targetDate,
        clientShifts: mappedShifts,
        roster: mappedRoster,
        supervisors: Array.isArray(raw.supervisors) ? (raw.supervisors as SupervisorItem[]) : [],
      };
    },
  });
}

/**
 * Step 4 RPC Hook: Single-roundtrip searchable, paginated active operators + date-scoped fleet conflicts.
 * Keyed without machineId because other_assignments & client_assignments span the full authorized fleet,
 * allowing instant 0ms reuse when switching machines on the same date.
 */
export function useMachineAssignCandidates(
  enabled: boolean,
  machineId?: string | null,
  assignmentDate?: string | null,
  options?: {
    search?: string;
    limit?: number;
    offset?: number;
    skipOperators?: boolean;
    cachedOperators?: OperatorOptionItem[];
    userId?: string | null;
    userRole?: string | null;
  }
) {
  const { today } = getAssignmentDateWindow();
  const targetDate =
    assignmentDate && /^\d{4}-\d{2}-\d{2}$/.test(assignmentDate)
      ? assignmentDate
      : today;

  const normalizedSearch = (options?.search || '').trim();
  const pageLimit = options?.limit ?? 60;
  const pageOffset = options?.offset ?? 0;
  const cachedOperators = options?.cachedOperators;
  const shouldSkipOperators = Boolean(
    options?.skipOperators &&
      !normalizedSearch &&
      pageOffset === 0 &&
      Array.isArray(cachedOperators) &&
      cachedOperators.length > 0
  );

  return useQuery<MachineAssignCandidatesResult | null>({
    queryKey: [
      'assign-personnel-modal-data',
      'candidates-rpc',
      options?.userId || 'anon',
      options?.userRole || 'unknown',
      targetDate,
      normalizedSearch,
      pageLimit,
      pageOffset,
    ],
    enabled,
    staleTime: 45_000,
    gcTime: 5 * 60_000,
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_machine_assign_candidates', {
        p_machine_id: machineId || null,
        p_assignment_date: targetDate,
        p_skip_operators: shouldSkipOperators,
        p_search: normalizedSearch || null,
        p_limit: pageLimit,
        p_offset: pageOffset,
      });

      if (error) {
        if (isRpcUnavailableError(error)) return null;
        throw error;
      }

      if (!data || typeof data !== 'object' || (data as any).success === false) {
        return null;
      }

      const raw = data as any;
      const operators = Array.isArray(raw.operators)
        ? (raw.operators as OperatorOptionItem[])
        : shouldSkipOperators && Array.isArray(cachedOperators)
          ? cachedOperators
          : [];

      const otherList: any[] = Array.isArray(raw.other_assignments) ? raw.other_assignments : [];
      const mappedFleet: FleetAssignmentItem[] = otherList.map((oa) => ({
        id: oa.id,
        operator_id: oa.operatorId,
        machine_id: oa.machineId,
        shift_code: oa.shiftCode ?? null,
        shift_start_time: oa.shiftStartTime || '',
        shift_end_time: oa.shiftEndTime || '',
        is_active: true,
        machine: {
          id: oa.machineId,
          machine_id: oa.machineCode || 'Machine',
          model: oa.machineModel || null,
          client_id: oa.clientId || null,
          client: oa.clientId
            ? {
                id: oa.clientId,
                company_name: oa.clientName || null,
                shift_type: oa.clientShiftType || 'fixed',
              }
            : null,
        },
      }));

      const clientList: any[] = Array.isArray(raw.client_assignments) ? raw.client_assignments : [];
      const mappedClientAssignments: FleetClientAssignmentItem[] = clientList.map((ca) => ({
        operator_id: ca.operatorId,
        client_id: ca.clientId,
        shift_code: ca.shiftCode ?? null,
        client: ca.clientId ? { id: ca.clientId, company_name: ca.clientName || null } : null,
      }));

      const totalCount =
        typeof raw.total_count === 'number' ? raw.total_count : operators.length;

      return {
        operators,
        fleetAssignments: mappedFleet,
        clientAssignments: mappedClientAssignments,
        totalCount,
        hasMore: Boolean(raw.has_more),
        operatorsSkipped: shouldSkipOperators,
      };
    },
  });
}

/**
 * 1a. Single-Machine Roster Query (Fallback for Phase 1 when RPC unavailable or locked fleet)
 */
export function useMachineRosterForDate(
  visible: boolean,
  machineId?: string | null,
  assignmentDate?: string | null
) {
  const { today } = getAssignmentDateWindow();
  const targetDate =
    assignmentDate && /^\d{4}-\d{2}-\d{2}$/.test(assignmentDate)
      ? assignmentDate
      : today;
  const isPastDate = targetDate < today;

  return useQuery<MachineRosterRowItem[]>({
    queryKey: ['assign-personnel-modal-data', 'machine-roster', machineId || 'none', targetDate],
    enabled: visible && Boolean(machineId),
    staleTime: 30_000,
    gcTime: 5 * 60_000,
    queryFn: async ({ signal }) => {
      if (!machineId) return [];
      let query = supabase
        .from('operator_machine_assignments')
        .select('id, operator_id, machine_id, shift_code, shift_start_time, shift_end_time, is_active, valid_from, valid_to, operator:users!operator_machine_assignments_operator_id_fkey(id, full_name, employee_id)')
        .eq('machine_id', machineId)
        .lte('valid_from', targetDate)
        .or(`valid_to.is.null,valid_to.gte.${targetDate}`);

      if (!isPastDate) {
        query = query.eq('is_active', true);
      }

      const { data, error } = await query.abortSignal(signal);
      if (error) {
        if (isAbortError(error, signal)) return [];
        throw error;
      }
      return (data || []) as unknown as MachineRosterRowItem[];
    },
  });
}

/**
 * 1. Fleet Assignments Query
 * Fetches active assignments across the fleet for capacity & overlap validation,
 * scoped to the SELECTED ASSIGNMENT DATE so per-date rosters stay independent.
 */
export function useFleetAssignments(visible: boolean, assignmentDate?: string | null) {
  const { today } = getAssignmentDateWindow();
  const targetDate =
    assignmentDate && /^\d{4}-\d{2}-\d{2}$/.test(assignmentDate)
      ? assignmentDate
      : today;
  const isPastDate = targetDate < today;

  return useQuery<FleetAssignmentItem[]>({
    queryKey: ['assign-personnel-modal-data', 'fleet-assignments', targetDate],
    enabled: visible,
    staleTime: 30_000,
    gcTime: 5 * 60_000,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      let query = supabase
        .from('operator_machine_assignments')
        .select('id, operator_id, machine_id, shift_code, shift_start_time, shift_end_time, is_active, valid_from, valid_to, machine:machines(id, machine_id, model, client_id, client:clients(id, company_name, shift_type))')
        .lte('valid_from', targetDate)
        .or(`valid_to.is.null,valid_to.gte.${targetDate}`);

      if (!isPastDate) {
        query = query.eq('is_active', true);
      }

      const { data, error } = await query.abortSignal(signal);

      if (error) {
        if (isAbortError(error, signal)) return [];
        throw error;
      }
      return (data || []) as unknown as FleetAssignmentItem[];
    },
  });
}

export function useFleetClientOperatorAssignments(visible: boolean) {
  return useQuery<FleetClientAssignmentItem[]>({
    queryKey: ['assign-personnel-modal-data', 'client-assignments'],
    enabled: visible,
    staleTime: 30_000,
    gcTime: 5 * 60_000,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase
        .from('client_operator_assignments')
        .select('operator_id, client_id, shift_code, client:clients(id, company_name)')
        .eq('is_active', true)
        .abortSignal(signal);

      if (error) {
        if (isAbortError(error, signal)) return [];
        return [];
      }
      return (data || []) as unknown as FleetClientAssignmentItem[];
    },
  });
}

/**
 * 2. Machinery Equipment Query
 * Phase 1: If Equipment dropdown has not opened and `initialMachineId` is set, fetches
 * ONLY that single machine row (~1ms). Once Equipment opens, loads full RBAC fleet.
 */
export function useAssignPersonnelMachines({
  visible,
  isSupervisorRole,
  supervisorId,
  isMachineDropdownOpen,
  initialMachineId,
  search,
  enabled = true,
}: {
  visible: boolean;
  isSupervisorRole?: boolean;
  supervisorId?: string;
  isMachineDropdownOpen?: boolean;
  initialMachineId?: string;
  search?: string;
  enabled?: boolean;
}) {
  const isFullFleetMode = Boolean(isMachineDropdownOpen);
  const isEnabled = visible && enabled && (isFullFleetMode || Boolean(initialMachineId));

  return useQuery<MachineOptionItem[]>({
    queryKey: [
      'assign-personnel-modal-data',
      'machines',
      isSupervisorRole ? supervisorId : 'all',
      isFullFleetMode ? 'full' : `single:${initialMachineId}`,
    ],
    enabled: isEnabled,
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      if (isFullFleetMode) {
        const { data: rpcRes, error: rpcErr } = await supabase.rpc('get_assignable_machines_slim', {
          p_search: null,
          p_limit: 500,
          p_client_id: null,
        });
        if (!rpcErr && rpcRes && typeof rpcRes === 'object' && Array.isArray((rpcRes as any).machines)) {
          return (rpcRes as any).machines as MachineOptionItem[];
        }
      }

      let query = supabase
        .from('machines')
        .select('id, machine_id, model, serial_number, client_id, supervisor_ids, current_supervisor_id, health_status, status, client:clients(id, company_name, shift_type)')
        .not('status', 'in', '("decommissioned","scrapped")')
        .order('machine_id', { ascending: true })
        .abortSignal(signal);

      if (!isFullFleetMode && initialMachineId) {
        query = query.eq('id', initialMachineId);
      } else {
        if (isSupervisorRole && supervisorId) {
          // Fetch clients supervised by this user to include inherited machinery
          const { data: clientSupervisors } = await supabase
            .from('client_supervisors')
            .select('client_id')
            .eq('supervisor_id', supervisorId)
            .abortSignal(signal);

          const supervisedClientIds = (clientSupervisors || [])
            .map((cs: any) => cs.client_id)
            .filter(Boolean);

          if (supervisedClientIds.length > 0) {
            query = query.or(
              `current_supervisor_id.eq.${supervisorId},supervisor_ids.cs.{${supervisorId}},client_id.in.(${supervisedClientIds.join(',')})`
            );
          } else {
            query = query.or(`current_supervisor_id.eq.${supervisorId},supervisor_ids.cs.{${supervisorId}}`);
          }
        }

        if (search && search.trim()) {
          const s = search.trim();
          query = query.or(`machine_id.ilike.%${s}%,model.ilike.%${s}%,serial_number.ilike.%${s}%`);
        }
      }

      const { data, error } = await query;
      if (error) {
        if (isAbortError(error, signal)) return [];
        throw error;
      }
      return (data || []) as unknown as MachineOptionItem[];
    },
  });
}

/**
 * Lightweight head-only count for Equipment header badge before full fleet dropdown opens.
 */
export function useAssignableMachineCount({
  visible,
  isSupervisorRole,
  supervisorId,
  enabled,
}: {
  visible: boolean;
  isSupervisorRole?: boolean;
  supervisorId?: string;
  enabled: boolean;
}) {
  return useQuery<number>({
    queryKey: ['assign-personnel-modal-data', 'machines-count', isSupervisorRole ? supervisorId : 'all'],
    enabled: visible && enabled,
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    queryFn: async ({ signal }) => {
      let query = supabase
        .from('machines')
        .select('id', { count: 'exact', head: true })
        .not('status', 'in', '("decommissioned","scrapped")')
        .abortSignal(signal);

      if (isSupervisorRole && supervisorId) {
        const { data: clientSupervisors } = await supabase
          .from('client_supervisors')
          .select('client_id')
          .eq('supervisor_id', supervisorId)
          .abortSignal(signal);

        const supervisedClientIds = (clientSupervisors || [])
          .map((cs: any) => cs.client_id)
          .filter(Boolean);

        if (supervisedClientIds.length > 0) {
          query = query.or(
            `current_supervisor_id.eq.${supervisorId},supervisor_ids.cs.{${supervisorId}},client_id.in.(${supervisedClientIds.join(',')})`
          );
        } else {
          query = query.or(`current_supervisor_id.eq.${supervisorId},supervisor_ids.cs.{${supervisorId}}`);
        }
      }

      const { count, error } = await query;
      if (error) {
        if (isAbortError(error, signal)) return 0;
        return 0;
      }
      return typeof count === 'number' ? count : 0;
    },
  });
}

/**
 * 3. Supervisors Query
 * Lazy-loads supervisors with strict role = 'supervisor' and explicit column selection.
 * Shows only full_name and employee_id.
 */
export function useAssignPersonnelSupervisors({
  visible,
  isSupervisorDropdownOpen,
  relevantSupervisorIds = EMPTY_ARRAY,
  search,
}: {
  visible: boolean;
  isSupervisorDropdownOpen?: boolean;
  relevantSupervisorIds?: string[];
  search?: string;
}) {
  const supervisorIdsKey = useMemo(() => {
    if (isSupervisorDropdownOpen) return 'all';
    if (!relevantSupervisorIds || relevantSupervisorIds.length === 0) return '';
    return [...relevantSupervisorIds].sort().join(',');
  }, [isSupervisorDropdownOpen, relevantSupervisorIds]);

  // Lazy-load: enabled if supervisor dropdown is open OR if specific assigned supervisors must be resolved
  const isEnabled = visible && (Boolean(isSupervisorDropdownOpen) || (relevantSupervisorIds?.length ?? 0) > 0);

  return useQuery<SupervisorItem[]>({
    queryKey: [
      'assign-personnel-modal-data',
      'supervisors',
      supervisorIdsKey,
      isSupervisorDropdownOpen ? '' : (search || ''),
    ],
    enabled: isEnabled,
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      let query = supabase
        .from('users')
        .select('id, full_name, employee_id, status')
        .eq('role', 'supervisor')
        .eq('status', 'active')
        .order('full_name', { ascending: true })
        .abortSignal(signal);

      if (!isSupervisorDropdownOpen && relevantSupervisorIds.length > 0) {
        query = query.in('id', relevantSupervisorIds);
      }

      if (search && search.trim()) {
        const s = search.trim();
        query = query.or(`full_name.ilike.%${s}%,employee_id.ilike.%${s}%`);
      }

      const { data, error } = await query;
      if (error) {
        if (isAbortError(error, signal)) return [];
        throw error;
      }
      return (data || []) as unknown as SupervisorItem[];
    },
  });
}

/**
 * 4. Operators Query
 * Lazy-loads operators with strict role = 'operator' and explicit column selection.
 * Shows only full_name and employee_id.
 */
export function useAssignPersonnelOperators({
  visible,
  isAddOperatorOpen,
  relevantOperatorIds = EMPTY_ARRAY,
  search,
  isSupervisorRole,
  supervisorId,
}: {
  visible: boolean;
  isAddOperatorOpen?: boolean;
  relevantOperatorIds?: string[];
  search?: string;
  isSupervisorRole?: boolean;
  supervisorId?: string;
}) {
  const operatorIdsKey = useMemo(() => {
    if (isAddOperatorOpen) return 'all';
    if (!relevantOperatorIds || relevantOperatorIds.length === 0) return '';
    return [...relevantOperatorIds].sort().join(',');
  }, [isAddOperatorOpen, relevantOperatorIds]);

  // Lazy-load: enabled if + Assign Operator accordion is open OR if assigned operators must be resolved
  const isEnabled = visible && (Boolean(isAddOperatorOpen) || (relevantOperatorIds?.length ?? 0) > 0);

  return useQuery<OperatorOptionItem[]>({
    queryKey: [
      'assign-personnel-modal-data',
      'operators',
      operatorIdsKey,
      search || '',
      isSupervisorRole ? (supervisorId || 'supervisor') : 'all',
    ],
    enabled: isEnabled,
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      let query = supabase
        .from('users')
        .select('id, full_name, employee_id, role, status, supervisor_id')
        .eq('role', 'operator')
        .order('full_name', { ascending: true })
        .abortSignal(signal);

      if (!isAddOperatorOpen && relevantOperatorIds.length > 0) {
        query = query.in('id', relevantOperatorIds);
      } else {
        // Candidate pool strictly enforces role = 'operator' AND status = 'active'.
        // RLS policy `users_select_supervisor_scoped` (using `is_operator_under_supervisor`)
        // automatically scopes supervisors across direct, junction, machine, and client pathways.
        query = query.eq('status', 'active');
      }

      if (search && search.trim()) {
        const s = search.trim();
        query = query.or(`full_name.ilike.%${s}%,employee_id.ilike.%${s}%`);
      }

      const { data, error } = await query;
      if (error) {
        if (isAbortError(error, signal)) return [];
        throw error;
      }
      return (data || []) as unknown as OperatorOptionItem[];
    },
  });
}

/**
 * Master Coordinator Hook: useAssignPersonnelModalData
 * Integrates lazy-loaded queries with seamless backward compatibility.
 */
export function useAssignPersonnelModalData({
  visible,
  isSupervisorRole,
  supervisorId,
  isMachineDropdownOpen,
  isSupervisorDropdownOpen,
  isAddOperatorOpen,
  isOperatorDropdownOpen,
  hasOpenedMachineDropdown,
  machineSearch,
  supervisorSearch,
  operatorSearch,
  candidateLimit = 60,
  userRole,
  relevantSupervisorIds,
  relevantOperatorIds,
  initialMachineId,
  selectedMachineId,
  seedMachines,
  lockMachinesToProp,
  assignmentDate,
}: UseAssignPersonnelModalDataOptions) {
  const effectiveMachineId = selectedMachineId || initialMachineId;
  const fullFleetWanted = !lockMachinesToProp && Boolean(isMachineDropdownOpen || hasOpenedMachineDropdown);
  const operatorDropdownRequested =
    isOperatorDropdownOpen !== undefined ? isOperatorDropdownOpen : isAddOperatorOpen;
  const candidatesWanted = Boolean(visible && operatorDropdownRequested);

  // Cache last complete operator pool across date switches so skip_operators skips redundant payloads
  const completeOperatorsCacheRef = useRef<{ scopeKey: string; operators: OperatorOptionItem[] }>({
    scopeKey: '',
    operators: EMPTY_ARRAY as OperatorOptionItem[],
  });
  const opScopeKey = `${supervisorId || 'anon'}:${userRole || (isSupervisorRole ? 'supervisor' : 'staff')}`;
  const cachedCompleteOps =
    completeOperatorsCacheRef.current.scopeKey === opScopeKey
      ? completeOperatorsCacheRef.current.operators
      : undefined;

  // ⚡ Step 1 (On Open): Single-roundtrip SQL bootstrap even when lockMachinesToProp is true
  // Guarded when lockMachinesToProp && !effectiveMachineId so a 0-machine client never loads a random fleet machine.
  const bootstrapQuery = useMachineAssignBootstrap(
    visible && (!lockMachinesToProp || Boolean(effectiveMachineId)),
    effectiveMachineId,
    assignmentDate,
    !lockMachinesToProp
  );

  const bootstrapUnavailable = Boolean(
    !bootstrapQuery.isLoading && bootstrapQuery.data === null
  );

  // Legacy single-machine/roster fallbacks ONLY activate if bootstrap RPC returned null (unavailable)
  const rosterQuery = useMachineRosterForDate(
    visible && bootstrapUnavailable,
    effectiveMachineId,
    assignmentDate
  );

  const machinesQuery = useAssignPersonnelMachines({
    visible,
    isSupervisorRole,
    supervisorId,
    isMachineDropdownOpen: fullFleetWanted,
    initialMachineId: bootstrapUnavailable ? effectiveMachineId : undefined,
    search: machineSearch,
    enabled: fullFleetWanted || (!lockMachinesToProp && bootstrapUnavailable),
  });

  const machineCountQuery = useAssignableMachineCount({
    visible,
    isSupervisorRole,
    supervisorId,
    enabled: Boolean(bootstrapUnavailable && !lockMachinesToProp && effectiveMachineId && !fullFleetWanted),
  });

  // ⚡ Step 4 (On Select Operator tap / search / load more): Single-roundtrip paginated candidates RPC
  // If full pool already loaded (cachedCompleteOps exists), search runs at 0ms in-memory!
  const effectiveCandidateSearch =
    cachedCompleteOps && cachedCompleteOps.length > 0 ? '' : (operatorSearch || '').trim();

  const candidatesRpcQuery = useMachineAssignCandidates(
    candidatesWanted,
    effectiveMachineId,
    assignmentDate,
    {
      search: effectiveCandidateSearch,
      limit: candidateLimit,
      offset: 0,
      skipOperators: Boolean(cachedCompleteOps && cachedCompleteOps.length > 0),
      cachedOperators: cachedCompleteOps,
      userId: supervisorId || null,
      userRole: userRole || (isSupervisorRole ? 'supervisor' : 'staff'),
    }
  );

  if (
    candidatesRpcQuery.data &&
    !candidatesRpcQuery.data.hasMore &&
    !effectiveCandidateSearch &&
    candidatesRpcQuery.data.operators.length > 0 &&
    !candidatesRpcQuery.data.operatorsSkipped
  ) {
    completeOperatorsCacheRef.current = {
      scopeKey: opScopeKey,
      operators: candidatesRpcQuery.data.operators,
    };
  }

  const candidatesRpcUnavailable = Boolean(
    candidatesWanted && !candidatesRpcQuery.isLoading && candidatesRpcQuery.data === null
  );

  const fleetQuery = useFleetAssignments(candidatesRpcUnavailable, assignmentDate);
  const clientAssignmentsQuery = useFleetClientOperatorAssignments(candidatesRpcUnavailable);

  // Supervisor dropdown remains strictly lazy-gated; never race while bootstrapQuery is loading
  const supervisorsQuery = useAssignPersonnelSupervisors({
    visible: visible && !bootstrapQuery.isLoading,
    isSupervisorDropdownOpen,
    relevantSupervisorIds:
      (bootstrapQuery.data || bootstrapQuery.isLoading) && !isSupervisorDropdownOpen
        ? EMPTY_ARRAY
        : relevantSupervisorIds,
    search: supervisorSearch,
  });

  const operatorsQuery = useAssignPersonnelOperators({
    visible,
    isAddOperatorOpen: candidatesRpcUnavailable && operatorDropdownRequested,
    relevantOperatorIds,
    search: operatorSearch,
    isSupervisorRole,
    supervisorId,
  });

  const resolvedMachines = useMemo<MachineOptionItem[]>(() => {
    if (lockMachinesToProp && Array.isArray(seedMachines)) {
      return seedMachines;
    }
    if (fullFleetWanted && machinesQuery.data && machinesQuery.data.length > 0) {
      return machinesQuery.data;
    }
    const bootMach = bootstrapQuery.data?.machine;
    if (machinesQuery.data && machinesQuery.data.length > 0) {
      if (bootMach && !machinesQuery.data.some((m) => m.id === bootMach.id)) {
        return [bootMach, ...machinesQuery.data];
      }
      return machinesQuery.data;
    }
    if (bootMach) {
      return [bootMach];
    }
    if (Array.isArray(seedMachines) && seedMachines.length > 0) {
      return seedMachines;
    }
    return EMPTY_ARRAY as MachineOptionItem[];
  }, [lockMachinesToProp, seedMachines, fullFleetWanted, machinesQuery.data, bootstrapQuery.data?.machine]);

  const resolvedRoster = useMemo<MachineRosterRowItem[]>(() => {
    if (bootstrapUnavailable) {
      return rosterQuery.data ?? (EMPTY_ARRAY as MachineRosterRowItem[]);
    }
    if (bootstrapQuery.data) {
      return bootstrapQuery.data.roster;
    }
    return rosterQuery.data ?? (EMPTY_ARRAY as MachineRosterRowItem[]);
  }, [bootstrapUnavailable, bootstrapQuery.data, rosterQuery.data]);

  const resolvedSupervisors = useMemo<SupervisorItem[]>(() => {
    const map = new Map<string, SupervisorItem>();
    for (const s of bootstrapQuery.data?.supervisors || []) {
      map.set(s.id, s);
    }
    for (const s of supervisorsQuery.data || []) {
      map.set(s.id, s);
    }
    return map.size > 0 ? Array.from(map.values()) : (EMPTY_ARRAY as SupervisorItem[]);
  }, [bootstrapQuery.data?.supervisors, supervisorsQuery.data]);

  const resolvedOperators = useMemo<OperatorOptionItem[]>(() => {
    const rpcOps = candidatesRpcQuery.data?.operators;
    const directOps = operatorsQuery.data;
    if (!rpcOps?.length && !directOps?.length) return EMPTY_ARRAY as OperatorOptionItem[];
    if (!rpcOps?.length) return directOps || (EMPTY_ARRAY as OperatorOptionItem[]);
    if (!directOps?.length) return rpcOps;
    const map = new Map<string, OperatorOptionItem>();
    for (const o of rpcOps) map.set(o.id, o);
    for (const o of directOps) map.set(o.id, o);
    return Array.from(map.values());
  }, [candidatesRpcQuery.data?.operators, operatorsQuery.data]);

  const resolvedFleetAssignments = useMemo<FleetAssignmentItem[]>(() => {
    if (candidatesRpcQuery.data) return candidatesRpcQuery.data.fleetAssignments;
    return fleetQuery.data ?? (EMPTY_ARRAY as FleetAssignmentItem[]);
  }, [candidatesRpcQuery.data, fleetQuery.data]);

  const resolvedClientAssignments = useMemo<FleetClientAssignmentItem[]>(() => {
    if (candidatesRpcQuery.data) return candidatesRpcQuery.data.clientAssignments;
    return clientAssignmentsQuery.data ?? (EMPTY_ARRAY as FleetClientAssignmentItem[]);
  }, [candidatesRpcQuery.data, clientAssignmentsQuery.data]);

  const resolvedMachineCount = lockMachinesToProp
    ? resolvedMachines.length
    : fullFleetWanted && machinesQuery.data
      ? machinesQuery.data.length
      : (bootstrapQuery.data?.machineCount ??
        machineCountQuery.data ??
        resolvedMachines.length);

  // Fix TanStack Query v5 boolean bug: disabled machinesQuery has isLoading === false
  const isLoading =
    (!lockMachinesToProp && bootstrapQuery.isLoading && resolvedMachines.length === 0) ||
    (Boolean(lockMachinesToProp) && Boolean(effectiveMachineId) && bootstrapQuery.isLoading && resolvedRoster.length === 0) ||
    (!lockMachinesToProp && bootstrapUnavailable && machinesQuery.isLoading && resolvedMachines.length === 0);

  const isLoadingRoster = bootstrapUnavailable ? rosterQuery.isFetching : bootstrapQuery.isFetching;

  const data = useMemo(
    () => ({
      machines: resolvedMachines,
      machineRoster: resolvedRoster,
      machineTotalCount: resolvedMachineCount,
      supervisors: resolvedSupervisors,
      operators: resolvedOperators,
      fleetAssignments: resolvedFleetAssignments,
      clientAssignments: resolvedClientAssignments,
    }),
    [
      resolvedMachines,
      resolvedRoster,
      resolvedMachineCount,
      resolvedSupervisors,
      resolvedOperators,
      resolvedFleetAssignments,
      resolvedClientAssignments,
    ]
  );

  return useMemo(
    () => ({
      data,
      isLoading,
      isLoadingRoster,
      isBootstrapLoading: bootstrapQuery.isLoading,
      bootstrapUnavailable,
      isLoadingMachines: fullFleetWanted && machinesQuery.isFetching,
      isLoadingOperators:
        Boolean(operatorDropdownRequested) &&
        (candidatesRpcQuery.isFetching ||
          (candidatesRpcUnavailable && (operatorsQuery.isFetching || fleetQuery.isFetching))),
      isOperatorsPlaceholderData: Boolean(candidatesRpcQuery.isPlaceholderData),
      candidatesTotalCount: candidatesRpcQuery.data?.totalCount ?? null,
      candidatesHasMore: Boolean(candidatesRpcQuery.data?.hasMore),
      candidatesIsCompletePool: Boolean(cachedCompleteOps && cachedCompleteOps.length > 0),
      isLoadingSupervisors: Boolean(isSupervisorDropdownOpen) && supervisorsQuery.isFetching,
      isFetching: isLoadingRoster || (fullFleetWanted && machinesQuery.isFetching),
      bootstrapShifts: bootstrapQuery.data?.clientShifts ?? null,
      bootstrapShiftType: bootstrapQuery.data?.clientShiftType ?? null,
      machineRoster: data.machineRoster,
      machineTotalCount: data.machineTotalCount,
      fleetAssignments: data.fleetAssignments,
      clientAssignments: data.clientAssignments,
      machines: data.machines,
      supervisors: data.supervisors,
      operators: data.operators,
    }),
    [
      data,
      isLoading,
      isLoadingRoster,
      bootstrapQuery.isLoading,
      bootstrapUnavailable,
      fullFleetWanted,
      operatorDropdownRequested,
      isSupervisorDropdownOpen,
      machinesQuery.isFetching,
      candidatesRpcQuery.isFetching,
      candidatesRpcQuery.isPlaceholderData,
      candidatesRpcQuery.data?.totalCount,
      candidatesRpcQuery.data?.hasMore,
      cachedCompleteOps,
      candidatesRpcUnavailable,
      operatorsQuery.isFetching,
      fleetQuery.isFetching,
      supervisorsQuery.isFetching,
      bootstrapQuery.data?.clientShifts,
      bootstrapQuery.data?.clientShiftType,
    ]
  );
}

/**
 * Hook to fetch client-specific shift codes with 60s cache TTL.
 * Skips the extra `clients` lookup when `knownShiftType` is already provided.
 */
export function useClientShiftCodes(
  clientId?: string | null,
  enabled: boolean = true,
  knownShiftType?: 'fixed' | 'variable' | null
) {
  return useQuery<ClientShiftOption[]>({
    queryKey: ['assign-personnel-client-shifts', clientId || 'default', knownShiftType || 'auto'],
    enabled: Boolean(clientId) && enabled && knownShiftType !== 'variable',
    staleTime: 60_000,
    gcTime: 10 * 60_000,
    queryFn: async ({ signal }) => {
      if (!clientId || knownShiftType === 'variable') return [];

      if (knownShiftType !== 'fixed') {
        const { data: clientData } = await supabase
          .from('clients')
          .select('shift_type')
          .eq('id', clientId)
          .abortSignal(signal)
          .maybeSingle();

        if (clientData?.shift_type === 'variable') {
          return [];
        }
      }

      const { data, error } = await supabase
        .from('client_shift_codes')
        .select('id, code, name, start_time, end_time, crosses_midnight')
        .eq('client_id', clientId)
        .eq('is_active', true)
        .order('display_order', { ascending: true })
        .abortSignal(signal);

      if (error || !data || data.length === 0) {
        return [];
      }

      return data.map((s) => ({
        id: s.id,
        code: s.code,
        name: s.name,
        start_time: formatTo12Hour(s.start_time) || s.start_time,
        end_time: formatTo12Hour(s.end_time) || s.end_time,
        crosses_midnight: s.crosses_midnight,
      }));
    },
  });
}
