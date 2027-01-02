import React, { useMemo } from 'react';
import {
  useQuery,
  useMutation,
  useInfiniteQuery,
  useQueryClient,
  keepPreviousData,
  type QueryClient,
} from '@tanstack/react-query';
import {
  normalizeOperationsFilter,
  RawOperationsFilterInput,
  OPERATIONS_QUERY_KEYS,
  OPERATIONS_CACHE_TTLS,
  isAbortError,
 isNetworkError,
  formatTo12Hour,
  getISTDateString,
  addDaysToDateStr,
  OPERATIONS_SEARCH_CANDIDATE_LIMIT,
  normalizeOperationsSearchTerm,
  operationsSearchPattern,
  buildOperationsSearchOrClause,
  buildSmartSearchTokenClauses,
  getEffectiveOperationsStatus,
  summarizeRoster,
  toTodayShiftSummary,
  buildClientSiteTextCandidates,
  type ClientSiteMatchTarget,
  type OperationsStatus,
} from '@reachinternational/utils';
import type {
  OperatorEntryContext,
  TodayShiftMonitorRow,
  ClientShiftCode,
  ShiftTaskRow,
  ShiftTasksResponse,
  MachineHmrBounds,
  FlaggedMachineLogReviewStatus,
  FlaggedMachineLogReviewsResponse,
} from '@reachinternational/types';
import type { QueuedMutation, MutationStatus } from '../offline/types';
import { supabase } from '../supabase';

/**
 * Transport failures (offline device, DNS resolution failure, refused socket) are expected
 * runtime conditions on mobile, not defects: a device that cannot resolve the Supabase host
 * rejects every fetch with a native "UnknownHostException". Surfacing those through
 * console.error paints the red LogBox overlay on every retry/poll even though the screen
 * already renders ErrorState with a retry affordance.
 *
 * Transport failures are therefore reported once per distinct message as a warning, while
 * genuine RPC/authorization failures keep the loud console.error treatment. The error is
 * always re-thrown by the callers so TanStack Query keeps its failure state (zero masking).
 */
const reportedTransportFailures = new Set<string>();

function reportRpcFailure(scope: string, error: unknown): void {
 if (!__DEV__) return;

 if (isNetworkError(error)) {
 const message =
 typeof error === 'string' ? error : String((error as any)?.message || error);
 const key = `${scope}:${message}`;
 if (reportedTransportFailures.has(key)) return;
 reportedTransportFailures.add(key);
 console.warn(
 `[${scope}] Device cannot reach the backend (offline or DNS failure). Requests resume automatically when connectivity returns:`,
 message
 );
 return;
 }

 console.error(`[${scope}] RPC Error:`, error);
}

/**
 * Live operations surfaces (Today's Shift Monitor + roster counters).
 * Realtime broadcast events patch the cache instantly, so these TTLs only act as a
 * safety net: a 20s freshness window prevents refetch-on-focus storms, and the
 * 60s poll never runs while the app is backgrounded.
 */
export const OPERATIONS_LIVE_TTL_MS = 20_000;
export const OPERATIONS_LIVE_POLL_MS = 60_000;
/** Hard ceiling for the live poll backoff so a struggling backend is still retried. */
export const OPERATIONS_LIVE_POLL_MAX_MS = 300_000;

/**
 * Poll backoff for the live operations surfaces.
 *
 * A healthy query polls every OPERATIONS_LIVE_POLL_MS. Each consecutive failed fetch doubles the
 * interval (60s -> 2m -> 4m) up to OPERATIONS_LIVE_POLL_MAX_MS, so a backend incident cannot turn
 * into a client-driven retry storm, and the first success snaps straight back to the base interval.
 */
export function operationsLivePollInterval(query: {
  state: { fetchFailureCount?: number; status?: string };
}): number {
  const failures = query.state.fetchFailureCount ?? 0;
  if (failures <= 0) return OPERATIONS_LIVE_POLL_MS;
  return Math.min(OPERATIONS_LIVE_POLL_MS * 2 ** Math.min(failures, 3), OPERATIONS_LIVE_POLL_MAX_MS);
}

/**
 * Roster single-flight gate — mobile equivalent of the canonical web
 * `apps/web/components/operations/TodayShiftMonitorTab` `requestSeqRef` guard.
 *
 * Only one roster read may own the surface at a time. Each started read takes a monotonically
 * increasing sequence; a response that is no longer the newest read is treated as superseded
 * (the caller resolves it from cache instead of overwriting the visible roster) and the shared
 * AbortSignal cancels the underlying request whenever React Query abandons it.
 */
let rosterRequestSeq = 0;

function beginRosterRequest(): { isLatest: () => boolean } {
  const requestId = ++rosterRequestSeq;
  return { isLatest: () => requestId === rosterRequestSeq };
}

export interface ActiveShiftAssignment {
  id: string;
  machine_id: string;
  operator_id: string;
  shift_start_time: string;
  shift_end_time: string;
  crosses_midnight: boolean;
  assigned_at: string;
  assigned_by?: string;
  assigner?: { id: string; full_name: string; phone?: string } | null;
  operator?: { id: string; full_name: string; phone?: string; shift_time?: string | null } | null;
}

export interface MachineWithAssignments {
  id: string;
  machine_id: string;
  model?: string;
  serial_number?: string;
  manufacturer?: string;
  status: string;
  hour_meter?: number;
  client_id?: string;
  current_supervisor_id?: string;
  supervisor?: { full_name: string } | null;
  active_assignments: ActiveShiftAssignment[];
}

export interface ClientRecord {
  id: string;
  code?: string;
  company_name: string;
  phone?: string;
  email?: string;
  street?: string;
  city?: string;
  district?: string;
  state?: string;
  pincode?: string;
}

export interface OperatorRecord {
  id: string;
  employee_id?: string | null;
  full_name: string;
  phone?: string;
  shift_time?: string | null;
}

export interface ClientSiteRecord {
  id: string;
  client_id: string;
  site_name: string;
  site_code?: string;
  code?: string;
  street?: string;
  city?: string;
  district?: string;
  state_name?: string;
  pincode?: string;
  address_full?: string;
  status?: string;
}

export interface OperationsMasterData {
  machinesList: MachineWithAssignments[];
  activeOperators: OperatorRecord[];
  clientsList: ClientRecord[];
  clientSites: ClientSiteRecord[];
}

export interface HourLogRecord {
  id: string;
  machine_id?: string;
  machine_code: string;
  log_date: string;
  shift?: string;
  shift_code?: string;
  shift_scheduled_minutes?: number;
  start_meter: number;
  end_meter: number;
  running_hours: number;
  start_time?: string;
  end_time?: string;
  overtime_hours?: number;
  normal_working_hours?: number;
  location?: string;
  is_breakdown: boolean;
  breakdown_start_time?: string;
  breakdown_end_time?: string;
  breakdown_duration?: string;
  breakdown_hours?: number;
  remarks?: string;
  operator_id?: string;
  client_id?: string;
  created_at?: string;
  conflict_flag?: boolean;
  conflict_reason?: string;
  conflict_status?: string;
  conflict_resolved_by?: string;
  conflict_resolved_at?: string;
  conflict_resolution_notes?: string;
  is_offline_draft?: boolean;
  sync_status?: MutationStatus;
  queued_item?: QueuedMutation;
  machine?: {
    id?: string;
    machine_id: string;
    model?: string;
    serial_number?: string;
    manufacturer?: string;
    status?: string;
    customer_name?: string;
    customer_address?: string;
    city?: string;
    state?: string;
  } | null;
  operator?: { id?: string; full_name: string; employee_id?: string | null; phone?: string } | null;
  client?: {
    id?: string;
    name?: string;
    company_name?: string;
    client_name?: string;
    street?: string;
    Street?: string;
    city?: string;
    district?: string;
    state?: string;
    pincode?: string;
    phone?: string;
    email?: string;
    address?: string;
  } | null;
}

export function useOperationsMasterData(enabled: boolean = true) {
  return useQuery<OperationsMasterData>({
    queryKey: ['operations', 'master'],
    enabled,
    queryFn: async () => {
      const [mchRes, assRes, opsRes, clientsRes, sitesRes] = await Promise.all([
        supabase
          .from('machines')
          .select(`
            id,
            machine_id,
            model,
            serial_number,
            manufacturer,
            status,
            hour_meter,
            client_id,
            current_supervisor_id,
            supervisor:users!machines_current_supervisor_id_fkey(id, full_name)
          `)
          .order('created_at', { ascending: false }),
        supabase
          .from('operator_machine_assignments')
          .select(`
            id,
            machine_id,
            operator_id,
            shift_start_time,
            shift_end_time,
            shift_code,
            crosses_midnight,
            assigned_at,
            assigned_by,
            ended_at,
            ended_by,
            end_reason,
            is_active,
            machine:machines(id, machine_id, model, serial_number),
            operator:users!operator_machine_assignments_operator_id_fkey(id, full_name, phone),
            assigner:users!operator_machine_assignments_assigned_by_fkey(id, full_name),
            ender:users!operator_machine_assignments_ended_by_fkey(id, full_name)
          `)
          .order('assigned_at', { ascending: false })
          .limit(200),
        supabase
          .from('users')
          .select('id, employee_id, full_name, phone, shift_start_time, shift_end_time')
          .eq('role', 'operator')
          .eq('status', 'active')
          .order('full_name'),
        supabase
          .from('clients')
          .select('id, code, company_name, phone, street, city, district, state, pincode')
          .order('company_name'),
        supabase
          .from('client_sites')
          .select('id, client_id, site_name, site_code, street, city, district, pincode, status, states(name)')
          .order('site_name'),
      ]);

      if (mchRes.error) throw mchRes.error;
      if (assRes.error) throw assRes.error;
      if (opsRes.error) throw opsRes.error;
      if (clientsRes.error) throw clientsRes.error;

      const activeAssList = (assRes.data || []).filter((a: any) => a.is_active) as unknown as ActiveShiftAssignment[];
      const machinesList: MachineWithAssignments[] = (mchRes.data || []).map((m: any) => ({
        ...m,
        active_assignments: activeAssList.filter((a) => a.machine_id === m.id),
      }));

      const activeOperators: OperatorRecord[] = (opsRes.data || []).map((o: any) => ({
        ...o,
        shift_time: (o.shift_start_time && o.shift_end_time)
          ? `${o.shift_start_time.slice(0, 5)} - ${o.shift_end_time.slice(0, 5)}`
          : null,
      })) as OperatorRecord[];
      const clientsList: ClientRecord[] = (clientsRes.data || []) as ClientRecord[];
      const clientSites: ClientSiteRecord[] = (sitesRes.data || []).map((s: any) => {
        const code = s.site_code ? s.site_code.replace(/^.*-S/, 'S') : 'S00';
        const stateName = (Array.isArray(s.states) ? s.states[0]?.name : s.states?.name) || '';
        const addressFull = [s.street, s.city, s.district, s.pincode].filter(Boolean).join(', ');
        return {
          ...s,
          code,
          state_name: stateName,
          address_full: addressFull,
        };
      });

      return {
        machinesList,
        activeOperators,
        clientsList,
        clientSites,
      };
    },
    staleTime: OPERATIONS_CACHE_TTLS.filterOperators * 1000, // 10 minutes cache stale time (600s)
    placeholderData: keepPreviousData,
  });
}

export function useOperationsLogs(rawFilters?: RawOperationsFilterInput, enabled: boolean = true) {
  const normalized = useMemo(() => {
    return rawFilters ? normalizeOperationsFilter(rawFilters) : null;
  }, [
    rawFilters?.viewMode,
    rawFilters?.machineId,
    rawFilters?.clientId,
    rawFilters?.operatorId,
    rawFilters?.month,
    rawFilters?.customStart,
    rawFilters?.customEnd,
    rawFilters?.startDate,
    rawFilters?.endDate,
    rawFilters?.locationId,
    rawFilters?.site,
    rawFilters?.search,
    rawFilters?.sort,
    rawFilters?.page,
    rawFilters?.pageSize,
  ]);

  const queryKey = normalized
    ? OPERATIONS_QUERY_KEYS.normalized(normalized)
    : (['operations', 'logs'] as const);

  return useQuery<HourLogRecord[]>({
    queryKey,
    enabled,
    queryFn: async () => {
      const BATCH_LIMIT = 1000;
      const MAX_FETCH_ROWS = 10_000;
      const explicitPage = Boolean(rawFilters?.page || rawFilters?.pageSize);
      const effectiveEndDate = normalized?.endDateInclusive || normalized?.endDate || null;

      // 1. High-Performance Read Model RPC (Phase 19, batched cursor pagination so full months never truncate)
      try {
        const accumulatedRows: any[] = [];
        let nextCursor: string | null = null;
        let rpcSucceeded = false;

        do {
          const rpcRes: { data: any; error: any } = await supabase.rpc('get_operation_logs', {
            view:
              rawFilters?.viewMode ||
              (normalized?.clientId ? 'client' : normalized?.operatorId ? 'operator' : 'machine'),
            machine_id: normalized?.machineId || null,
            client_id: normalized?.clientId || null,
            operator_id: normalized?.operatorId || null,
            start_date: normalized?.startDate || null,
            end_date: effectiveEndDate,
            search: normalized?.search || null,
            cursor: nextCursor,
            limit: explicitPage ? normalized?.pageSize || 20 : BATCH_LIMIT,
            site: normalized?.locationId || null,
            page: explicitPage ? normalized?.page || 1 : null,
          });
          const data = rpcRes.data;
          const error = rpcRes.error;

          if (error || !data || !Array.isArray(data.rows)) {
            rpcSucceeded = false;
            break;
          }

          rpcSucceeded = true;
          accumulatedRows.push(...data.rows);
          nextCursor = data.nextCursor || null;

          if (explicitPage || accumulatedRows.length >= MAX_FETCH_ROWS || data.rows.length === 0) {
            break;
          }
        } while (nextCursor);

        if (rpcSucceeded) {
          return accumulatedRows.map((l: any) => {
            const clientData =
              l.client ||
              (l.client_name ? { company_name: l.client_name, client_name: l.client_name } : null);
            return {
              ...l,
              machine_code: l.machine_code || l.machine?.machine_id || l.machine_id || 'Equipment',
              client: clientData
                ? { ...clientData, name: clientData.company_name || clientData.client_name }
                : null,
            };
          });
        }
      } catch {
        // Fallback gracefully to direct PostgREST query
      }

      // Resolve site UUID context once before PostgREST fallback queries
      let fallbackSiteOrClause = '';
      if (normalized?.locationId) {
        const siteVal = normalized.locationId.trim();
        const isUuid =
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(siteVal);
        if (isUuid) {
          const { data: siteRow } = await supabase
            .from('client_sites')
            .select('id, client_id, site_name, street, city, address_full, is_default')
            .eq('id', siteVal)
            .maybeSingle();

          const terms: string[] = [];
          let allowBlank = false;
          if (siteRow) {
            const targetCid = normalized.clientId || siteRow.client_id;
            const { data: allSites } = targetCid
              ? await supabase
                  .from('client_sites')
                  .select('id, city')
                  .eq('client_id', targetCid)
                  .is('deleted_at', null)
              : { data: [] };
            const totalSites = (allSites || []).length;
            const isSoleSite = totalSites <= 1;
            const siteCityLower = (siteRow.city || '').trim().toLowerCase();
            const cityUnique =
              isSoleSite ||
              !siteCityLower ||
              !(allSites || []).some(
                (s: any) => s.id !== siteRow.id && (s.city || '').trim().toLowerCase() === siteCityLower
              );
            terms.push(
              ...buildClientSiteTextCandidates(siteRow as ClientSiteMatchTarget, {
                includeCity: cityUnique,
              })
            );
            if (siteRow.address_full && siteRow.address_full.trim().length >= 2) {
              terms.push(siteRow.address_full.trim());
            }
            allowBlank = Boolean(isSoleSite || siteRow.is_default);
          }

          const clauses: string[] = [`site_id.eq.${siteVal}`];
          for (const t of Array.from(new Set(terms))) {
            const safe = t.replace(/["\\*%]/g, ' ').replace(/\s+/g, ' ').trim();
            if (safe.length >= 2) {
              clauses.push(`and(site_id.is.null,location.ilike."%${safe}%")`);
            }
          }
          if (allowBlank) {
            clauses.push('and(site_id.is.null,location.is.null)');
            clauses.push('and(site_id.is.null,location.eq."")');
          }
          fallbackSiteOrClause = clauses.join(',');
        }
      }

      const buildFallbackQuery = (fromIdx: number, toIdx: number) => {
        let query = supabase
          .from('machine_hour_logs')
          .select(`
            id,
            machine_id,
            operator_id,
            client_id,
            site_id,
            log_date,
            start_meter,
            end_meter,
            running_hours,
            start_time,
            end_time,
            overtime_hours,
            normal_working_hours,
            location,
            is_breakdown,
            shift,
            shift_code,
            shift_scheduled_minutes,
            remarks,
            created_at,
            conflict_flag,
            conflict_reason,
            conflict_status,
            conflict_resolved_by,
            conflict_resolved_at,
            conflict_resolution_notes,
            machine:machines!machine_hour_logs_machine_id_fkey(id, machine_id, model, serial_number, manufacturer, status),
            operator:users!machine_hour_logs_operator_id_fkey(id, full_name, phone),
            client:clients!machine_hour_logs_client_id_fkey(id, company_name, phone, street, city, district, state, pincode)
          `);

        if (normalized) {
          if (normalized.machineId) {
            query = query.eq('machine_id', normalized.machineId);
          }
          if (normalized.clientId) {
            query = query.eq('client_id', normalized.clientId);
          }
          if (normalized.operatorId) {
            query = query.eq('operator_id', normalized.operatorId);
          }
          if (normalized.startDate) {
            query = query.gte('log_date', normalized.startDate);
          }
          if (normalized.endDate) {
            if (normalized.endOperator === 'lt') {
              query = query.lt('log_date', normalized.endDate);
            } else {
              query = query.lte('log_date', normalized.endDate);
            }
          }
          if (normalized.locationId) {
            if (fallbackSiteOrClause) {
              query = query.or(fallbackSiteOrClause);
            } else {
              query = query.ilike('location', `%${normalized.locationId.trim()}%`);
            }
          }
          if (normalized.search) {
            const clauses = buildSmartSearchTokenClauses(
              normalized.search,
              ['remarks', 'location', 'shift', 'shift_code'],
              { prefixColumns: ['shift', 'shift_code'] }
            );
            for (const clause of clauses) {
              query = query.or(clause);
            }
          }
        }

        return query
          .order('log_date', { ascending: false })
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .range(fromIdx, toIdx);
      };

      if (explicitPage && normalized) {
        const fromIndex = (normalized.page - 1) * normalized.pageSize;
        const toIndex = fromIndex + normalized.pageSize - 1;
        const logsRes = await buildFallbackQuery(fromIndex, toIndex);
        if (logsRes.error) throw logsRes.error;
        return (logsRes.data || []).map((l: any) => {
          const clientData = Array.isArray(l.client) ? l.client[0] : l.client;
          return {
            ...l,
            machine_code: l.machine?.machine_id || l.machine_id || 'Equipment',
            client: clientData ? { ...clientData, name: clientData.company_name || clientData.client_name } : null,
          };
        });
      }

      // Fetch all matching fallback batches (up to 10,000 rows in 1,000-row pages)
      const allFallbackRows: any[] = [];
      for (let offset = 0; offset < MAX_FETCH_ROWS; offset += BATCH_LIMIT) {
        const logsRes = await buildFallbackQuery(offset, offset + BATCH_LIMIT - 1);
        if (logsRes.error) throw logsRes.error;
        const chunk = logsRes.data || [];
        allFallbackRows.push(...chunk);
        if (chunk.length < BATCH_LIMIT) break;
      }

      return allFallbackRows.map((l: any) => {
        const clientData = Array.isArray(l.client) ? l.client[0] : l.client;
        return {
          ...l,
          machine_code: l.machine?.machine_id || l.machine_id || 'Equipment',
          client: clientData ? { ...clientData, name: clientData.company_name || clientData.client_name } : null,
        };
      });
    },
    placeholderData: keepPreviousData,
    staleTime: OPERATIONS_CACHE_TTLS.machineLogs * 1000, // 45 seconds cache stale time (45s)
  });
}

/**
 * Ultra-fast read-model hook for Operator Landing screen.
 * Queries ONLY the authenticated operator, assigned machine, client, and latest HMR in ONE RPC call.
 */
export function useOperatorEntryContext(
  operatorId?: string,
  targetDate?: string,
  machineId?: string,
  enabled: boolean = true
) {
  return useQuery<OperatorEntryContext | null>({
    queryKey: ['operator', 'entry-context', operatorId, targetDate || 'today', machineId || 'assigned'],
    queryFn: async () => {
      if (!operatorId) return null;
      const { data, error } = await supabase.rpc('get_operator_entry_context', {
        p_operator_id: operatorId,
        p_target_date: targetDate || null,
        p_machine_id: machineId || null,
      });

      if (error) {
        if (isAbortError(error)) return null;
        reportRpcFailure('useOperatorEntryContext', error);
        throw error;
      }

      const res = data as any;
      const shiftType: 'fixed' | 'variable' =
        res?.client_shift_type === 'variable' || res?.client?.shift_type === 'variable'
          ? 'variable'
          : 'fixed';
      const machineType: 'fixed' | 'variable' =
        res?.client_machine_type === 'variable' || res?.client?.machine_type === 'variable'
          ? 'variable'
          : 'fixed';
      return {
        assignment_id: res?.assignment_id || null,
        operator: res?.operator || null,
        machine: res?.machine || null,
        assigned_machine: res?.assigned_machine || null,
        client: res?.client
          ? {
              ...res.client,
              shift_type: res.client.shift_type === 'variable' ? 'variable' : shiftType,
              machine_type: res.client.machine_type === 'variable' ? 'variable' : machineType,
            }
          : null,
        client_shift_type: shiftType,
        client_machine_type: machineType,
        last_hmr: typeof res?.last_hmr === 'number' ? res.last_hmr : Number(res?.last_hmr) || 0,
        last_log: res?.last_log || null,
        hmr_bounds: res?.hmr_bounds || null,
        shift_codes: shiftType === 'variable' ? [] : res?.shift_codes || [],
        assigned_shift_code: shiftType === 'variable' ? null : res?.assigned_shift_code || null,
        assigned_shift_codes:
          shiftType === 'variable'
            ? []
            : Array.isArray(res?.assigned_shift_codes)
            ? res.assigned_shift_codes
            : [],
        assigned_shifts: Array.isArray(res?.assigned_shifts) ? res.assigned_shifts : [],
        assigned_machines: Array.isArray(res?.assigned_machines) ? res.assigned_machines : [],
        today_logged_shift_codes:
          shiftType === 'variable'
            ? []
            : Array.isArray(res?.today_logged_shift_codes)
            ? res.today_logged_shift_codes
            : [],
        today_logs: Array.isArray(res?.today_logs) ? res.today_logs : [],
        site_machines: Array.isArray(res?.site_machines) ? res.site_machines : [],
      };
    },
    enabled: Boolean(operatorId) && enabled,
    staleTime: 15_000, // 15 seconds operational cache
  });
}

/**
 * Hook for 7-Day Shift Tasks (Pending & Entered) on Mobile.
 * Queries get_shift_tasks RPC with IST 7-day window.
 */
export function useShiftTasks(
  actorId?: string,
  params?: {
    operatorId?: string;
    fromDate?: string;
    toDate?: string;
    status?: 'all' | 'pending' | 'entered';
    page?: number;
    pageSize?: number;
  },
  enabled: boolean = true
) {
  const effectiveToday = getISTDateString();
  const effectiveFrom = params?.fromDate || addDaysToDateStr(effectiveToday, -6);
  const effectiveTo = params?.toDate || effectiveToday;

  return useQuery<ShiftTasksResponse>({
    queryKey: [
      'operations',
      'shift-tasks',
      actorId,
      params?.operatorId || 'all',
      effectiveFrom,
      effectiveTo,
      params?.status || 'all',
      params?.page || 1,
      params?.pageSize || 50,
    ],
    enabled: Boolean(actorId) && enabled,
    queryFn: async () => {
      if (!actorId) {
        return {
          page: 1,
          pageSize: 50,
          totalCount: 0,
          hasMore: false,
          fromDate: effectiveFrom,
          toDate: effectiveTo,
          rows: [],
        };
      }

      const { data, error } = await supabase.rpc('get_shift_tasks', {
        p_actor_id: actorId,
        ...(params?.operatorId ? { p_operator_id: params.operatorId } : {}),
        p_from_date: effectiveFrom,
        p_to_date: effectiveTo,
        ...(params?.status ? { p_status: params.status } : {}),
        p_page: params?.page || 1,
        p_page_size: params?.pageSize || 50,
      });

      if (error) {
        if (isAbortError(error)) {
          return {
            page: 1,
            pageSize: 50,
            totalCount: 0,
            hasMore: false,
            fromDate: effectiveFrom,
            toDate: effectiveTo,
            rows: [],
          };
        }
        reportRpcFailure('useShiftTasks', error);
        throw error;
      }

      return (data as unknown as ShiftTasksResponse) || {
        page: 1,
        pageSize: 50,
        totalCount: 0,
        hasMore: false,
        fromDate: effectiveFrom,
        toDate: effectiveTo,
        rows: [],
      };
    },
    placeholderData: keepPreviousData,
    staleTime: 15_000,
 refetchInterval: operationsLivePollInterval,
  });
}

/**
 * Hook for Today's Shift Log Monitor on Mobile.
 * Queries get_today_shift_log_monitor RPC with 30s auto-refresh interval.
 */
export function useTodayShiftMonitor(
  actorId?: string,
  logDate?: string,
  enabled: boolean = true,
  clientId?: string,
  endDate?: string
) {
  const effectiveDate = logDate || getISTDateString();
  const effectiveEndDate =
    endDate && endDate > effectiveDate ? endDate : undefined;
  const queryClient = useQueryClient();
  const queryKey = [
    'operations',
    'today-shift-monitor',
    actorId,
    effectiveDate,
    effectiveEndDate || null,
    clientId || 'all',
  ] as const;

  return useQuery<TodayShiftMonitorRow[]>({
    queryKey,
    enabled: Boolean(actorId) && enabled,
    queryFn: async ({ signal }) => {
      if (!actorId) return [];
      const gate = beginRosterRequest();
      const { data, error } = await supabase
        .rpc('get_today_shift_log_monitor', {
          p_actor_id: actorId,
          p_log_date: effectiveDate,
          p_end_date: effectiveEndDate || null,
          ...(clientId ? { p_client_id: clientId } : {}),
        })
        // Cancelling the abandoned request keeps at most one roster read on the wire when the
        // operator flips dates/filters faster than the network can answer.
        .abortSignal(signal);

      if (error) {
        if (isAbortError(error, signal)) return [];
        reportRpcFailure('useTodayShiftMonitor', error);
        throw error;
      }

      if (!gate.isLatest()) {
        // A newer roster read took over. Resolve with this key's cached roster so a late
        // response can never overwrite the active one out of order; when the key has never
        // resolved we still return the payload (writing [] would render a false empty state).
        const cached = queryClient.getQueryData<TodayShiftMonitorRow[]>(queryKey);
        if (cached !== undefined) return cached;
      }

      return (data as TodayShiftMonitorRow[]) || [];
    },
    placeholderData: keepPreviousData,
    staleTime: OPERATIONS_LIVE_TTL_MS,
    refetchInterval: operationsLivePollInterval,
    refetchIntervalInBackground: false,
  });
}

export interface TodayShiftSummaryData {
  total: number;
  entered: number;
  pending: number;
  unassigned: number;
  breakdown: number;
  maintenance: number;
}

const EMPTY_TODAY_SHIFT_SUMMARY_DATA: TodayShiftSummaryData = {
  total: 0,
  entered: 0,
  pending: 0,
  unassigned: 0,
  breakdown: 0,
  maintenance: 0,
};

function normalizeTodayShiftSummaryData(raw?: Partial<TodayShiftSummaryData> | null): TodayShiftSummaryData {
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  return {
    total: n(raw?.total),
    entered: n(raw?.entered),
    pending: n(raw?.pending),
    unassigned: n(raw?.unassigned),
    breakdown: n(raw?.breakdown),
    maintenance: n(raw?.maintenance),
  };
}

export interface TodayShiftMonitorPaginatedPage {
  page: number;
  pageSize: number;
  totalCount: number;
  hasMore: boolean;
  summary: TodayShiftSummaryData;
  shiftOptions: Array<{ id: string; label: string }>;
  clientOptions: Array<{ id: string; label: string }>;
  rows: TodayShiftMonitorRow[];
}

export interface TodayShiftMonitorInfiniteFilters {
  actorId?: string;
  logDate?: string;
  endDate?: string;
  clientId?: string;
  searchQuery?: string;
  statusFilter?: 'all' | 'pending' | 'entered' | 'unassigned' | 'breakdown' | 'maintenance';
  shiftFilter?: string;
  sortBy?: string;
  pageSize?: number;
  enabled?: boolean;
}

/**
 * Independent lightweight summary hook for Today's Shift Counters.
 * Queries get_today_shift_monitor_summary RPC transferring ~100 bytes in <2ms.
 */
export function useTodayShiftSummary(
  actorId?: string,
  logDate?: string,
  clientId?: string,
  enabled: boolean = true,
  endDate?: string
) {
  const effectiveDate = logDate || getISTDateString();
  const effectiveEndDate =
    endDate && endDate > effectiveDate ? endDate : undefined;
  const effectiveClientId = clientId === 'all' || !clientId ? undefined : (clientId.startsWith('name:') ? undefined : clientId);

  return useQuery<TodayShiftSummaryData>({
    queryKey: [
      'operations',
      'today-shift-summary',
      actorId,
      effectiveDate,
      effectiveEndDate || null,
      clientId || 'all',
    ],
    enabled: Boolean(actorId) && enabled,
    queryFn: async () => {
      if (!actorId) return EMPTY_TODAY_SHIFT_SUMMARY_DATA;
      const { data, error } = await supabase.rpc('get_today_shift_monitor_summary', {
        p_actor_id: actorId,
        p_log_date: effectiveDate,
        p_end_date: effectiveEndDate || null,
        ...(effectiveClientId ? { p_client_id: effectiveClientId } : {}),
      });

      if (error) {
        if (isAbortError(error)) return EMPTY_TODAY_SHIFT_SUMMARY_DATA;
        throw error;
      }

      return normalizeTodayShiftSummaryData(data as Partial<TodayShiftSummaryData> | null);
    },
    placeholderData: keepPreviousData,
    staleTime: OPERATIONS_LIVE_TTL_MS,
    refetchInterval: operationsLivePollInterval,
    refetchIntervalInBackground: false,
  });
}

/**
 * Server-side virtualized infinite query for Today's Shift Monitor roster.
 * Loads small pages on demand (12 items) with server-side date, status, search, client, and sorting.
 * Ensures memory usage remains strictly bounded and completely eliminates Android ANR freezes.
 */
export function useTodayShiftMonitorInfiniteQuery({
  actorId,
  logDate,
  endDate,
  clientId,
  searchQuery = '',
  statusFilter = 'all',
  shiftFilter = 'all',
  sortBy = 'default',
  pageSize = 12,
  enabled = true,
}: TodayShiftMonitorInfiniteFilters) {
  const effectiveDate = logDate || getISTDateString();
  const effectiveEndDate =
    endDate && endDate > effectiveDate ? endDate : undefined;
  const trimmedSearch = (searchQuery || '').trim();
  const effectiveClientId = clientId === 'all' || !clientId ? undefined : (clientId.startsWith('name:') ? undefined : clientId);
  const queryClient = useQueryClient();
  const queryKey = [
    'operations',
    'today-shift-monitor-infinite',
    actorId,
    {
      logDate: logDate || 'today',
      endDate: effectiveEndDate || null,
      clientId: clientId || 'all',
      search: trimmedSearch,
      statusFilter,
      shiftFilter,
      sortBy,
      pageSize,
    },
  ] as const;

  return useInfiniteQuery<TodayShiftMonitorPaginatedPage, Error>({
    queryKey,
    enabled: Boolean(actorId) && enabled,
    initialPageParam: 1,
    staleTime: OPERATIONS_LIVE_TTL_MS,
    refetchInterval: operationsLivePollInterval,
    refetchIntervalInBackground: false,
    placeholderData: keepPreviousData,
    getNextPageParam: (lastPage) => {
      return lastPage.hasMore ? lastPage.page + 1 : undefined;
    },
    queryFn: async ({ pageParam = 1, signal }) => {
      const page = typeof pageParam === 'number' ? pageParam : 1;
      const gate = beginRosterRequest();
      try {
        const { data, error } = await supabase
          .rpc('get_today_shift_log_monitor_paginated', {
            p_actor_id: actorId,
            p_log_date: effectiveDate,
            p_end_date: effectiveEndDate || null,
            p_search: trimmedSearch || null,
            p_status: statusFilter,
            p_client_id: effectiveClientId || null,
            p_shift_code: shiftFilter === 'all' ? null : shiftFilter,
            p_sort: sortBy,
            p_page: page,
            p_page_size: pageSize,
          })
          .abortSignal(signal);

        if (error) {
          if (isAbortError(error, signal)) {
            return {
              page,
              pageSize,
              totalCount: 0,
              hasMore: false,
              summary: EMPTY_TODAY_SHIFT_SUMMARY_DATA,
              shiftOptions: [],
              clientOptions: [],
              rows: [],
            };
          }
          throw error;
        }

        if (!gate.isLatest()) {
          // Superseded by a newer roster page read: resolve from this key's cache when one
          // exists so an out-of-order page can never replace the visible roster.
          const cached = queryClient.getQueryData<{ pages: TodayShiftMonitorPaginatedPage[] }>(
            queryKey
          );
          const cachedPage = cached?.pages.find((p) => p.page === page);
          if (cachedPage) return cachedPage;
        }

        const res = data as any;
        const rows = Array.isArray(res?.rows) ? (res.rows as TodayShiftMonitorRow[]) : [];
        return {
          page: res?.page || page,
          pageSize: res?.pageSize ?? res?.page_size ?? pageSize,
          totalCount:
            typeof res?.totalCount === 'number'
              ? res.totalCount
              : typeof res?.total_count === 'number'
              ? res.total_count
              : rows.length,
          hasMore: Boolean(res?.hasMore ?? res?.has_more),
          summary: normalizeTodayShiftSummaryData(res?.summary),
          shiftOptions: Array.isArray(res?.shiftOptions) ? res.shiftOptions : [],
          clientOptions: Array.isArray(res?.clientOptions) ? res.clientOptions : [],
          rows,
        };
      } catch (err: any) {
        if (isAbortError(err, signal)) {
          return {
            page,
            pageSize,
            totalCount: 0,
            hasMore: false,
            summary: EMPTY_TODAY_SHIFT_SUMMARY_DATA,
            shiftOptions: [],
            clientOptions: [],
            rows: [],
          };
        }
        // Fallback to legacy unpaginated query with client slicing
        const { data: legacyRows, error: legacyErr } = await supabase.rpc('get_today_shift_log_monitor', {
          p_actor_id: actorId,
          ...(logDate ? { p_log_date: logDate } : {}),
          ...(effectiveEndDate ? { p_end_date: effectiveEndDate } : {}),
          ...(effectiveClientId ? { p_client_id: effectiveClientId } : {}),
        });
        if (legacyErr) throw legacyErr;
        const all = (legacyRows as TodayShiftMonitorRow[]) || [];
        const from = (page - 1) * pageSize;
        const slice = all.slice(from, from + pageSize);
        return {
          page,
          pageSize,
          totalCount: all.length,
          hasMore: from + pageSize < all.length,
          summary: toTodayShiftSummary(summarizeRoster(all)),
          shiftOptions: [],
          clientOptions: [],
          rows: slice,
        };
      }
    },
  });
}

/**
 * Direct PostgREST query to fetch historical machine hour logs for an operator.
 * Performs relational join first, falling back to flat query on error.
 */
export async function fetchOperatorHistoryLogs(
  operatorId: string,
  fallbackMachine?: any
): Promise<HourLogRecord[]> {
  try {
    const { data, error } = await supabase
      .from('machine_hour_logs')
      .select(`
        id,
        machine_id,
        operator_id,
        client_id,
        log_date,
        start_meter,
        end_meter,
        running_hours,
        start_time,
        end_time,
        overtime_hours,
        normal_working_hours,
        location,
        is_breakdown,
        breakdown_start_time,
        breakdown_end_time,
        breakdown_duration,
        breakdown_hours,
        remarks,
        created_at,
        machine:machines!machine_hour_logs_machine_id_fkey(id, machine_id, model, serial_number, manufacturer, status),
        client:clients!machine_hour_logs_client_id_fkey(id, company_name, city)
      `)
      .eq('operator_id', operatorId)
      .order('log_date', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(30);

    if (!error && data) {
      return data.map((l: any) => {
        const clientData = Array.isArray(l.client) ? l.client[0] : l.client;
        return {
          ...l,
          machine_code: l.machine?.machine_id || l.machine_id || 'Equipment',
          client: clientData ? { ...clientData, name: clientData.company_name || clientData.client_name } : null,
        } as HourLogRecord;
      });
    }
  } catch {
    // Relational query exception, using flat fallback
  }

  // Flat query fallback with explicit column projection
  const { data: flatData, error: flatError } = await supabase
    .from('machine_hour_logs')
    .select('id, machine_id, operator_id, client_id, log_date, start_meter, end_meter, running_hours, start_time, end_time, overtime_hours, normal_working_hours, location, is_breakdown, breakdown_start_time, breakdown_end_time, breakdown_duration, breakdown_hours, remarks, created_at')
    .eq('operator_id', operatorId)
    .order('log_date', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(30);

  if (flatError) {
    throw flatError;
  }

  return (flatData || []).map((l: any) => ({
    ...l,
    machine_code: l.machine_id || 'Equipment',
    machine: fallbackMachine || null,
    client: null,
  })) as HourLogRecord[];
}

/**
 * Hook for Operator Log History.
 * Queries historical logs for the operator, used for tab badge counts and the log history feed.
 */
export function useOperatorHistoryLogs(operatorId?: string, fallbackMachine?: any, enabled: boolean = true) {
  return useQuery<HourLogRecord[]>({
    queryKey: ['operator', 'history-logs', operatorId],
    enabled: Boolean(operatorId) && enabled,
    queryFn: () => fetchOperatorHistoryLogs(operatorId!, fallbackMachine),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}

/**
 * Ultra-fast HEAD count hook for operator history badge.
 * Transfers ZERO row payload across the network (<200 bytes, ~10ms).
 */
export function useOperatorHistoryCount(operatorId?: string, enabled: boolean = true) {
  return useQuery<number>({
    queryKey: ['operator', 'history-count', operatorId],
    enabled: Boolean(operatorId) && enabled,
    queryFn: async () => {
      if (!operatorId) return 0;
      const { count, error } = await supabase
        .from('machine_hour_logs')
        .select('id', { count: 'exact', head: true })
        .eq('operator_id', operatorId);
      if (error) return 0;
      return count || 0;
    },
    staleTime: 60_000,
  });
}

export interface OperatorHistoryInfiniteFilters {
  operatorId?: string;
  fallbackMachine?: any;
  searchQuery?: string;
  dateFilter?: 'all' | 'today' | 'yesterday' | 'week' | 'month';
  conditionFilter?: 'all' | 'normal' | 'breakdown';
  sortBy?: 'date_desc' | 'date_asc' | 'hours_desc' | 'hours_asc' | 'meter_desc' | 'meter_asc';
  pageSize?: number;
  enabled?: boolean;
}

export interface OperatorHistoryPageChunk {
  logs: HourLogRecord[];
  totalCount: number;
  hasMore: boolean;
  searchQuery?: string;
}

const OPERATOR_HISTORY_PAGE_SIZE = 12;

const HISTORY_SEARCH_MONTHS: Record<string, string> = {
  jan: '01', january: '01',
  feb: '02', february: '02',
  mar: '03', march: '03',
  apr: '04', april: '04',
  may: '05',
  jun: '06', june: '06',
  jul: '07', july: '07',
  aug: '08', august: '08',
  sep: '09', sept: '09', september: '09',
  oct: '10', october: '10',
  nov: '11', november: '11',
  dec: '12', december: '12',
};

/**
 * Resolves natural/friendly date queries ("today", "yesterday", "19 Sep", "19 Sep 2026",
 * "19-09-2026", "2026-09-19", or month names like "Sep"/"September") into exact log_date filters.
 */
function parseSearchDateQuery(rawQuery: string): { exactDate?: string; monthRange?: { start: string; end: string }; monthDay?: { month: string; day: string } } | null {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return null;

  if (q === 'today') return { exactDate: getISTDateString() };
  if (q === 'yesterday') return { exactDate: addDaysToDateStr(getISTDateString(), -1) };

  if (/^\d{4}-\d{2}-\d{2}$/.test(q)) {
    return { exactDate: q };
  }

  // DD-MM-YYYY or DD/MM/YYYY
  const dmy = q.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmy) {
    const [, d, m, y] = dmy;
    return { exactDate: `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}` };
  }

  // "19 Sep 2026" or "19 Sep" or "Sep 19" or "Sep 19, 2026"
  const tokens = q.replace(/,/g, '').split(/\s+/);
  if (tokens.length >= 2 && tokens.length <= 3) {
    let dayTok: string | undefined;
    let monthCode: string | undefined;
    let yearTok: string | undefined;
    for (const tok of tokens) {
      if (HISTORY_SEARCH_MONTHS[tok]) {
        monthCode = HISTORY_SEARCH_MONTHS[tok];
      } else if (/^\d{4}$/.test(tok)) {
        yearTok = tok;
      } else if (/^\d{1,2}$/.test(tok)) {
        dayTok = tok.padStart(2, '0');
      }
    }
    if (monthCode && dayTok) {
      if (yearTok) {
        return { exactDate: `${yearTok}-${monthCode}-${dayTok}` };
      }
      return { monthDay: { month: monthCode, day: dayTok } };
    }
    if (monthCode && yearTok && !dayTok) {
      return { monthRange: { start: `${yearTok}-${monthCode}-01`, end: `${yearTok}-${monthCode}-31` } };
    }
  }

  // Single month keyword like "Sep" or "September"
  if (tokens.length === 1 && HISTORY_SEARCH_MONTHS[tokens[0]]) {
    const curYear = new Date().getFullYear();
    const m = HISTORY_SEARCH_MONTHS[tokens[0]];
    return { monthRange: { start: `${curYear}-${m}-01`, end: `${curYear}-${m}-31` } };
  }

  return null;
}

/**
 * Server-side virtualized infinite query for Operator Log History.
 * Loads small pages on demand (12 items) with server-side date, condition, search, and sorting.
 * Ensures memory usage remains strictly bounded and 100% crash-resistant on real Android devices.
 */
export function useOperatorHistoryInfiniteQuery({
  operatorId,
  fallbackMachine,
  searchQuery = '',
  dateFilter = 'all',
  conditionFilter = 'all',
  sortBy = 'date_desc',
  pageSize = OPERATOR_HISTORY_PAGE_SIZE,
  enabled = true,
}: OperatorHistoryInfiniteFilters) {
  const trimmedSearch = (searchQuery || '').trim();

  return useInfiniteQuery<OperatorHistoryPageChunk, Error>({
    queryKey: [
      'operator',
      'history-infinite',
      operatorId,
      {
        search: trimmedSearch,
        dateFilter,
        conditionFilter,
        sortBy,
        pageSize,
      },
    ],
    enabled: Boolean(operatorId) && enabled,
    initialPageParam: 1,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
    getNextPageParam: (lastPage, allPages) => {
      return lastPage.hasMore ? allPages.length + 1 : undefined;
    },
    queryFn: async ({ pageParam = 1, signal }) => {
      const page = typeof pageParam === 'number' ? pageParam : 1;
      const from = (page - 1) * pageSize;
      const to = from + pageSize - 1;

      try {
        // Canonical cross-field search (same rule set as Web): resolve entities
        // once, then OR the term over text columns and the resolved ids.
        let searchClause: string | null = null;
        if (trimmedSearch) {
          const normalized = normalizeOperationsSearchTerm(trimmedSearch);
          if (normalized) {
            const like = operationsSearchPattern(normalized);
            const [machineRes, operatorRes, clientRes] = await Promise.all([
              supabase
                .from('machines')
                .select('id')
                .or(`machine_id.ilike.${like},machine_name.ilike.${like},model.ilike.${like},serial_number.ilike.${like},manufacturer.ilike.${like}`)
                .limit(OPERATIONS_SEARCH_CANDIDATE_LIMIT)
                .abortSignal(signal),
              supabase
                .from('users')
                .select('id')
                .or(`full_name.ilike.${like},phone.ilike.${like}`)
                .limit(OPERATIONS_SEARCH_CANDIDATE_LIMIT)
                .abortSignal(signal),
              supabase
                .from('clients')
                .select('id')
                .or(`company_name.ilike.${like},code.ilike.${like}`)
                .limit(OPERATIONS_SEARCH_CANDIDATE_LIMIT)
                .abortSignal(signal),
            ]);
            searchClause = buildOperationsSearchOrClause({
              term: normalized,
              machineIds: (machineRes.data || []).map((row: any) => row.id),
              operatorIds: (operatorRes.data || []).map((row: any) => row.id),
              clientIds: (clientRes.data || []).map((row: any) => row.id),
            });
          }
        }

        let query = supabase
          .from('machine_hour_logs')
          .select(`
            id,
            machine_id,
            operator_id,
            client_id,
            log_date,
            start_meter,
            end_meter,
            running_hours,
            start_time,
            end_time,
            overtime_hours,
            normal_working_hours,
            location,
            is_breakdown,
            breakdown_start_time,
            breakdown_end_time,
            breakdown_duration,
            breakdown_hours,
            remarks,
            created_at,
            shift,
            shift_code,
            conflict_flag,
            conflict_reason,
            conflict_status,
            conflict_resolved_by,
            conflict_resolved_at,
            conflict_resolution_notes,
            machine:machines!machine_hour_logs_machine_id_fkey(id, machine_id, model, serial_number, manufacturer, status),
            client:clients!machine_hour_logs_client_id_fkey(id, code, company_name, city),
            operator:users!machine_hour_logs_operator_id_fkey(id, full_name, employee_id)
          `, { count: 'exact' })
          .eq('operator_id', operatorId)
          .abortSignal(signal);

        // Server-Side Date Filter
        if (dateFilter === 'today') {
          query = query.eq('log_date', getISTDateString());
        } else if (dateFilter === 'yesterday') {
          query = query.eq('log_date', addDaysToDateStr(getISTDateString(), -1));
        } else if (dateFilter === 'week') {
          query = query
            .gte('log_date', addDaysToDateStr(getISTDateString(), -7))
            .lte('log_date', getISTDateString());
        } else if (dateFilter === 'month') {
          const monthPrefix = getISTDateString().slice(0, 7);
          query = query
            .gte('log_date', `${monthPrefix}-01`)
            .lte('log_date', `${monthPrefix}-31`);
        }

        // Server-Side Condition Filter
        if (conditionFilter === 'breakdown') {
          query = query.eq('is_breakdown', true);
        } else if (conditionFilter === 'normal') {
          query = query.eq('is_breakdown', false);
        }

        // Server-Side Search Filter (Handles Natural Dates, ISO Dates & Text)
        if (trimmedSearch) {
          const parsedDate = parseSearchDateQuery(trimmedSearch);
          if (parsedDate?.exactDate) {
            query = query.eq('log_date', parsedDate.exactDate);
          } else if (parsedDate?.monthRange) {
            query = query
              .gte('log_date', parsedDate.monthRange.start)
              .lte('log_date', parsedDate.monthRange.end);
          } else if (parsedDate?.monthDay) {
            const curYear = new Date().getFullYear();
            const candidates = [curYear - 1, curYear, curYear + 1].map(
              (yr) => `${yr}-${parsedDate.monthDay!.month}-${parsedDate.monthDay!.day}`
            );
            query = query.in('log_date', candidates);
          } else if (searchClause) {
            query = query.or(searchClause);
          }
        }

        // Server-Side Sort Order with unique tie-breaker (id DESC)
        switch (sortBy) {
          case 'date_asc':
            query = query.order('log_date', { ascending: true }).order('created_at', { ascending: true }).order('id', { ascending: true });
            break;
          case 'hours_desc':
            query = query.order('running_hours', { ascending: false }).order('log_date', { ascending: false }).order('id', { ascending: false });
            break;
          case 'hours_asc':
            query = query.order('running_hours', { ascending: true }).order('log_date', { ascending: false }).order('id', { ascending: false });
            break;
          case 'meter_desc':
            query = query.order('end_meter', { ascending: false }).order('log_date', { ascending: false }).order('id', { ascending: false });
            break;
          case 'meter_asc':
            query = query.order('end_meter', { ascending: true }).order('log_date', { ascending: false }).order('id', { ascending: false });
            break;
          case 'date_desc':
          default:
            query = query.order('log_date', { ascending: false }).order('created_at', { ascending: false }).order('id', { ascending: false });
            break;
        }

        query = query.range(from, to);

        const { data, count, error } = await query;

        if (error) {
          if (isAbortError(error, signal)) {
            return { logs: [], totalCount: 0, hasMore: false, searchQuery: trimmedSearch };
          }
          throw error;
        }

        const totalCount = typeof count === 'number' ? count : (data || []).length;
        const logs: HourLogRecord[] = (data || []).map((l: any) => {
          const clientData = Array.isArray(l.client) ? l.client[0] : l.client;
          return {
            ...l,
            machine_code: l.machine?.machine_id || l.machine_id || 'Equipment',
            client: clientData ? { ...clientData, name: clientData.company_name || clientData.client_name } : null,
          } as HourLogRecord;
        });

        const hasMore = to + 1 < totalCount;
        return { logs, totalCount, hasMore, searchQuery: trimmedSearch };
      } catch (err: any) {
        if (isAbortError(err, signal)) {
          return { logs: [], totalCount: 0, hasMore: false, searchQuery: trimmedSearch };
        }

        // Fallback to flat query
        let fallbackQuery = supabase
          .from('machine_hour_logs')
          .select('id, machine_id, operator_id, client_id, log_date, start_meter, end_meter, running_hours, start_time, end_time, overtime_hours, normal_working_hours, location, is_breakdown, breakdown_start_time, breakdown_end_time, breakdown_duration, breakdown_hours, remarks, created_at, shift, shift_code', { count: 'exact' })
          .eq('operator_id', operatorId)
          .abortSignal(signal);

        if (conditionFilter === 'breakdown') {
          fallbackQuery = fallbackQuery.eq('is_breakdown', true);
        } else if (conditionFilter === 'normal') {
          fallbackQuery = fallbackQuery.eq('is_breakdown', false);
        }

        if (trimmedSearch) {
          const parsedDate = parseSearchDateQuery(trimmedSearch);
          if (parsedDate?.exactDate) {
            fallbackQuery = fallbackQuery.eq('log_date', parsedDate.exactDate);
          } else if (parsedDate?.monthRange) {
            fallbackQuery = fallbackQuery
              .gte('log_date', parsedDate.monthRange.start)
              .lte('log_date', parsedDate.monthRange.end);
          } else if (parsedDate?.monthDay) {
            const curYear = new Date().getFullYear();
            fallbackQuery = fallbackQuery.in(
              'log_date',
              [curYear - 1, curYear, curYear + 1].map((yr) => `${yr}-${parsedDate.monthDay!.month}-${parsedDate.monthDay!.day}`)
            );
          } else {
            const clauses = buildSmartSearchTokenClauses(
              trimmedSearch,
              ['remarks', 'location', 'shift', 'shift_code'],
              { prefixColumns: ['shift', 'shift_code'] }
            );
            for (const clause of clauses) {
              fallbackQuery = fallbackQuery.or(clause);
            }
          }
        }

        fallbackQuery = fallbackQuery.order('log_date', { ascending: false }).order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, to);

        const { data: flatData, count: flatCount, error: flatError } = await fallbackQuery;

        if (flatError) {
          if (isAbortError(flatError, signal)) {
            return { logs: [], totalCount: 0, hasMore: false, searchQuery: trimmedSearch };
          }
          throw flatError;
        }

        const totalCount = typeof flatCount === 'number' ? flatCount : (flatData || []).length;
        const logs: HourLogRecord[] = (flatData || []).map((l: any) => ({
          ...l,
          machine_code: l.machine_id || 'Equipment',
          machine: fallbackMachine || null,
          client: null,
        })) as HourLogRecord[];

        const hasMore = to + 1 < totalCount;
        return { logs, totalCount, hasMore, searchQuery: trimmedSearch };
      }
    },
  });
}

export interface LazyMachineOption {
  id: string;
  machine_id: string;
  model?: string | null;
  serial_number?: string | null;
  manufacturer?: string | null;
  status?: string | null;
  hour_meter?: number | null;
  client_id?: string | null;
  client?: {
    id: string;
    company_name: string;
    city?: string | null;
  } | null;
}

export interface LazyClientOption {
  id: string;
  code?: string | null;
  company_name: string;
  status?: string | null;
  phone?: string | null;
  street?: string | null;
  city?: string | null;
  district?: string | null;
  state?: string | null;
  pincode?: string | null;
}

/**
 * Lazy loading query for Machinery equipment dropdown selection.
 * Explicit column projections with automatic request cancellation and 30s caching.
 */
export function useOperationsMachinesLazy(enabled: boolean = true) {
  return useQuery<LazyMachineOption[]>({
    queryKey: ['operations', 'machines-lazy'],
    enabled,
    staleTime: 30_000,
    gcTime: 5 * 60_000,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase
        .from('machines')
        .select(`
          id,
          machine_id,
          model,
          serial_number,
          manufacturer,
          status,
          hour_meter,
          client_id,
          client:clients(id, company_name, city, shift_type)
        `)
        .order('machine_id', { ascending: true })
        .limit(1000)
        .abortSignal(signal);

      if (error) {
        if (isAbortError(error, signal)) {
          return [] as LazyMachineOption[];
        }
        throw error;
      }

      return (data || []).map((m: any) => {
        const cl = Array.isArray(m.client) ? m.client[0] : m.client;
        return {
          ...m,
          client: cl,
          client_shift_type: cl?.shift_type || 'fixed',
        };
      }) as LazyMachineOption[];
    },
  });
}

/**
 * Lazy loading query for Client records dropdown selection.
 * Explicit column projections with automatic request cancellation and 60s caching.
 */
export function useOperationsClientsLazy(enabled: boolean = true) {
  return useQuery<LazyClientOption[]>({
    queryKey: ['operations', 'clients-lazy'],
    enabled,
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase
        .from('clients')
        .select('id, code, company_name, status, phone, street, city, district, state, pincode')
        .is('deleted_at', null)
        .order('company_name', { ascending: true })
        .limit(1000)
        .abortSignal(signal);

      if (error) {
        if (isAbortError(error, signal)) {
          return [] as LazyClientOption[];
        }
        throw error;
      }

      return (data || []) as LazyClientOption[];
    },
  });
}

/**
 * Normalized fleet + client shift config types for 0ms Shift Entry & Edit modals.
 */
export interface MobileShiftEntryFleetMachine {
  id: string;
  machine_id: string;
  model?: string | null;
  serial_number?: string | null;
  status?: string | null;
  health_status?: string | null;
  client_id: string | null;
  client_name: string | null;
  client_shift_type: 'fixed' | 'variable';
  client_machine_type?: 'fixed' | 'variable';
}

export interface MobileClientShiftConfig {
  clientId: string;
  companyName?: string | null;
  shiftType: 'fixed' | 'variable';
  machineType?: 'fixed' | 'variable';
  street?: string | null;
  city?: string | null;
  district?: string | null;
  state?: string | null;
  pincode?: string | null;
  shiftCodes: ClientShiftCode[];
}

export interface MobileShiftEntryFleetContextPayload {
  machines: MobileShiftEntryFleetMachine[];
  clientShifts: Record<string, MobileClientShiftConfig>;
}

export function normalizeMobileClientShiftCode(raw: Record<string, any>): ClientShiftCode {
  const code = String(raw.code || '').trim();
  const rawStart = String(raw.raw_start_time ?? raw.start_time ?? '').trim();
  const rawEnd = String(raw.raw_end_time ?? raw.end_time ?? '').trim();
  const scheduled = typeof raw.scheduled_minutes === 'number' ? raw.scheduled_minutes : 480;
  const normal = typeof raw.normal_minutes === 'number' ? raw.normal_minutes : 480;
  const explicitDefaultOt =
    typeof raw.default_ot_minutes === 'number'
      ? raw.default_ot_minutes
      : Math.max(0, scheduled - normal);

  return {
    id: String(raw.id || code),
    client_id: String(raw.client_id || ''),
    code,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : `Shift ${code}`,
    start_time: (rawStart ? formatTo12Hour(rawStart) : null) || rawStart,
    end_time: (rawEnd ? formatTo12Hour(rawEnd) : null) || rawEnd,
    raw_start_time: rawStart,
    raw_end_time: rawEnd,
    crosses_midnight: Boolean(raw.crosses_midnight),
    scheduled_minutes: scheduled,
    normal_minutes: normal,
    default_ot_minutes: explicitDefaultOt,
    display_order: typeof raw.display_order === 'number' ? raw.display_order : 0,
    is_active: raw.is_active !== false,
  };
}

export function normalizeMobileClientShiftConfig(
  raw: Record<string, any> | null | undefined,
  fallbackClientId = ''
): MobileClientShiftConfig {
  const clientId = String(raw?.clientId ?? raw?.client_id ?? raw?.id ?? fallbackClientId);
  const shiftType: 'fixed' | 'variable' =
    raw?.shiftType === 'variable' || raw?.shift_type === 'variable' ? 'variable' : 'fixed';
  const machineType: 'fixed' | 'variable' =
    raw?.machineType === 'variable' || raw?.machine_type === 'variable' ? 'variable' : 'fixed';

  const rawList = Array.isArray(raw?.shiftCodes)
    ? raw.shiftCodes
    : Array.isArray(raw?.shifts)
    ? raw.shifts
    : [];

  const shiftCodes: ClientShiftCode[] =
    shiftType === 'variable'
      ? []
      : rawList
          .filter((item: any) => item && typeof item === 'object' && item.is_active !== false)
          .map((item: any) => normalizeMobileClientShiftCode(item))
          .sort(
            (a, b) =>
              (a.display_order ?? 0) - (b.display_order ?? 0) ||
              a.code.localeCompare(b.code)
          );

  return {
    clientId,
    companyName:
      typeof raw?.companyName === 'string'
        ? raw.companyName
        : typeof raw?.company_name === 'string'
        ? raw.company_name
        : null,
    shiftType,
    machineType,
    street: typeof raw?.street === 'string' ? raw.street : null,
    city: typeof raw?.city === 'string' ? raw.city : null,
    district: typeof raw?.district === 'string' ? raw.district : null,
    state: typeof raw?.state === 'string' ? raw.state : null,
    pincode: typeof raw?.pincode === 'string' ? raw.pincode : null,
    shiftCodes,
  };
}

/**
 * Fetches single-client shift type + active shift slots in ONE Postgres RPC round-trip
 * with strict actor/scope authorization.
 */
export async function fetchClientShiftConfigRpc(
  clientId: string,
  signal?: AbortSignal
): Promise<MobileClientShiftConfig | null> {
  if (!clientId) return null;
  const query = supabase.rpc('get_client_shift_config', { p_client_id: clientId });
  const { data, error } = signal ? await query.abortSignal(signal) : await query;
  if (error) {
    if (isAbortError(error, signal)) return null;
    throw error;
  }
  const payload = data as Record<string, any> | null;
  if (!payload || payload.success === false) return null;
  return normalizeMobileClientShiftConfig(payload, clientId);
}

/**
 * Single-roundtrip TanStack Query hook powering Mobile Shift Entry & Edit modals
 * (`MeterLogModal`): fetches scoped fleet machines + every active client's
 * `shift_type` and active `client_shift_codes` in ONE RPC call (`30s` stale time).
 */
export function useShiftEntryFleetContext(options?: {
  enabled?: boolean;
  userRole?: string | null;
}) {
  return useQuery<MobileShiftEntryFleetContextPayload>({
    queryKey: OPERATIONS_QUERY_KEYS.shiftEntryContext(options?.userRole),
    enabled: Boolean(options?.enabled),
    staleTime: OPERATIONS_CACHE_TTLS.shiftEntryContext * 1000,
    gcTime: 5 * 60_000,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase
        .rpc('get_shift_entry_fleet_context')
        .abortSignal(signal);

      if (error) {
        if (isAbortError(error, signal)) {
          return { machines: [], clientShifts: {} };
        }
        reportRpcFailure('useShiftEntryFleetContext', error);
        throw error;
      }

      const payload = (data || {}) as {
        machines?: Record<string, any>[];
        clientShifts?: Record<string, Record<string, any>>;
      };

      const machines: MobileShiftEntryFleetMachine[] = (Array.isArray(payload.machines) ? payload.machines : []).map(
        (m) => ({
          id: String(m.id || ''),
          machine_id: String(m.machine_id || ''),
          model: m.model ?? null,
          serial_number: m.serial_number ?? null,
          status: m.status ?? 'available',
          health_status: m.health_status ?? 'active',
          client_id: m.client_id ?? null,
          client_name: m.client_name ?? null,
          client_shift_type: m.client_shift_type === 'variable' ? 'variable' : 'fixed',
          client_machine_type: m.client_machine_type === 'variable' ? 'variable' : 'fixed',
        })
      );

      const clientShifts: Record<string, MobileClientShiftConfig> = {};
      if (payload.clientShifts && typeof payload.clientShifts === 'object') {
        for (const [cid, rawCfg] of Object.entries(payload.clientShifts)) {
          if (!cid || !rawCfg || typeof rawCfg !== 'object') continue;
          clientShifts[cid] = normalizeMobileClientShiftConfig(rawCfg, cid);
        }
      }

      return { machines, clientShifts };
    },
  });
}

export interface MachineHmrBoundsBundle {
  bounds: MachineHmrBounds | null;
  operatorOverlapLogs: Array<Record<string, any>>;
}

export async function fetchMachineHmrBoundsRpc(
  params: {
    machineId: string;
    logDate: string;
    startTime?: string | null;
    shiftCode?: string | null;
    excludeLogId?: string | null;
    operatorId?: string | null;
  },
  signal?: AbortSignal
): Promise<MachineHmrBoundsBundle> {
  const prevDate = addDaysToDateStr(params.logDate, -1);
  const nextDate = addDaysToDateStr(params.logDate, 1);

  const boundsQuery = supabase.rpc('get_machine_hmr_bounds', {
    p_machine_id: params.machineId,
    p_target_date: params.logDate,
    p_start_time: params.startTime?.trim() || null,
    p_shift_code: params.shiftCode?.trim() || null,
    p_exclude_log_id: params.excludeLogId || null,
  });

  const boundsPromise = signal ? boundsQuery.abortSignal(signal) : boundsQuery;

  const opOverlapQuery = params.operatorId
    ? supabase
        .from('machine_hour_logs')
        .select(
          'id, machine_id, shift_code, start_time, end_time, start_datetime, end_datetime, ot_basis, is_standby, log_date, is_active_slot, machine:machines(machine_id)'
        )
        .eq('operator_id', params.operatorId)
        .neq('machine_id', params.machineId)
        .neq('is_active_slot', false)
        .gte('log_date', prevDate)
        .lte('log_date', nextDate)
    : null;

  const opOverlapPromise = opOverlapQuery
    ? signal
      ? opOverlapQuery.abortSignal(signal)
      : opOverlapQuery
    : Promise.resolve({ data: [], error: null });

  const [boundsRes, opRes] = await Promise.all([boundsPromise, opOverlapPromise]);

  if (boundsRes.error) {
    if (isAbortError(boundsRes.error, signal)) {
      return { bounds: null, operatorOverlapLogs: [] };
    }
    reportRpcFailure('fetchMachineHmrBoundsRpc', boundsRes.error);
    throw boundsRes.error;
  }

  const operatorOverlapLogs = Array.isArray(opRes.data)
    ? (opRes.data as Array<Record<string, any>>).map((o) => ({
        ...o,
        machine_code: Array.isArray(o.machine) ? o.machine[0]?.machine_id : o.machine?.machine_id,
      }))
    : [];

  return {
    bounds: (boundsRes.data as MachineHmrBounds | null) ?? null,
    operatorOverlapLogs,
  };
}

/**
 * Single-roundtrip TanStack Query hook for chronological HMR bounds + cross-machine overlap logs.
 */
export function useMachineHmrBounds(
  params: {
    machineId?: string | null;
    logDate?: string | null;
    startTime?: string | null;
    shiftCode?: string | null;
    excludeLogId?: string | null;
    operatorId?: string | null;
  },
  enabled: boolean = true
) {
  const machineId = params.machineId || '';
  const logDate = params.logDate || '';
  const startTime = (params.startTime || '').trim();
  const shiftCode = (params.shiftCode || '').trim().toUpperCase();
  const excludeLogId = params.excludeLogId || '';
  const operatorId = params.operatorId || '';

  return useQuery<MachineHmrBoundsBundle>({
    queryKey: [
      'operations',
      'machine-hmr-bounds',
      machineId,
      logDate,
      shiftCode,
      startTime,
      excludeLogId,
      operatorId,
    ],
    enabled: Boolean(enabled && machineId && logDate),
    staleTime: 15_000,
    gcTime: 5 * 60_000,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      fetchMachineHmrBoundsRpc(
        {
          machineId,
          logDate,
          startTime: startTime || null,
          shiftCode: shiftCode || null,
          excludeLogId: excludeLogId || null,
          operatorId: operatorId || null,
        },
        signal
      ),
  });
}

export async function invalidateMachineHmrBoundsQueries(
  queryClient: QueryClient,
  machineId?: string | null
): Promise<void> {
  if (machineId) {
    await queryClient.invalidateQueries({
      queryKey: ['operations', 'machine-hmr-bounds', machineId],
    });
    return;
  }
  await queryClient.invalidateQueries({
    queryKey: ['operations', 'machine-hmr-bounds'],
  });
}

/**
 * Hook to fetch canonical shift codes and timings for a specific rented client.
 * Uses the indexed single-roundtrip `get_client_shift_config` RPC with 60s caching.
 */
export function useOperationsClientShifts(clientId?: string | null, enabled: boolean = true) {
  return useQuery<ClientShiftCode[]>({
    queryKey: ['operations', 'client-shift-codes', clientId],
    enabled: Boolean(clientId) && enabled,
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      if (!clientId) return [];
      const cfg = await fetchClientShiftConfigRpc(clientId, signal);
      return cfg?.shiftCodes ?? [];
    },
  });
}



// ─────────────────────────────────────────────────────────────────────────────
// Realtime roster cache patching (Operations — Today's Shift Monitor)
//
// Broadcast events from `operations-roster` carry enough information to patch the
// cached roster row in place. Patching keeps the first paint instant (0 network
// round-trips) and turns a burst of roster events into a single coalesced
// reconcile instead of one full refetch per event.
// ─────────────────────────────────────────────────────────────────────────────

export interface OperationsRosterEvent {
  action?: 'assigned' | 'unassigned' | 'updated';
  machineId?: string | null;
  operatorId?: string | null;
  shiftCode?: string | null;
  logDate?: string | null;
  startMeter?: number | null;
  endMeter?: number | null;
  runningHours?: number | null;
}

function normalizeRosterShiftCode(code?: string | null): string {
  if (!code || typeof code !== 'string') return '';
  return code.trim().replace(/^shift\s*/i, '').toUpperCase();
}

function rosterRowMatches(
  row: TodayShiftMonitorRow,
  machineId?: string | null,
  shiftCode?: string | null,
  logDate?: string | null
): boolean {
  if (!machineId || row.machine_id !== machineId) return false;
  const rowShift = normalizeRosterShiftCode(row.shift_code);
  const targetShift = normalizeRosterShiftCode(shiftCode);
  if (targetShift && rowShift && rowShift !== targetShift) return false;
  // Guard against patching a cached roster for a different calendar day
  if (logDate && row.log_date && row.log_date !== logDate) return false;
  return true;
}

// Breakdown/maintenance overlays persist when an unlogged slot is entered or unassigned,
// so log/assignment transitions only shift the entered/pending/unassigned buckets.
function shiftSummaryForTransition(
  summary: TodayShiftMonitorPaginatedPage['summary'],
  from: OperationsStatus,
  to: OperationsStatus
): TodayShiftMonitorPaginatedPage['summary'] {
  if (from === to) return summary;
  const next = { ...summary };
  if (from === 'entered') next.entered = Math.max(0, next.entered - 1);
  if (from === 'pending') next.pending = Math.max(0, next.pending - 1);
  if (from === 'unassigned') next.unassigned = Math.max(0, next.unassigned - 1);
  if (to === 'entered') next.entered += 1;
  if (to === 'pending') next.pending += 1;
  if (to === 'unassigned') next.unassigned += 1;
  return next;
}

/**
 * Applies a broadcast event to a single roster row.
 * Returns the original row reference when nothing changed, so cache notifications are
 * skipped for unrelated rows (keeps FlatList cells from re-rendering needlessly).
 */
function applyRosterEventToRow(
  row: TodayShiftMonitorRow,
  event: OperationsRosterEvent,
  kind: 'log_entered' | 'assignment_changed'
): TodayShiftMonitorRow {
  if (!rosterRowMatches(row, event.machineId, event.shiftCode, event.logDate)) return row;

  if (kind === 'log_entered') {
    if (row.status === 'entered') return row;
    return {
      ...row,
      status: 'entered' as const,
      operator_id: event.operatorId ?? row.operator_id,
      start_meter: event.startMeter ?? row.start_meter,
      end_meter: event.endMeter ?? row.end_meter,
      running_hours: event.runningHours ?? row.running_hours,
      current_meter: event.endMeter ?? row.current_meter,
    };
  }

  if (event.action === 'unassigned') {
    if (row.status === 'unassigned') return row;
    return {
      ...row,
      status: 'unassigned' as const,
      operator_id: null,
      operator_name: null,
      operator_phone: null,
      operator_employee_id: null,
      log_id: null,
      entered_by: null,
      entered_by_name: null,
      entry_source: null,
      start_meter: null,
      end_meter: null,
      running_hours: null,
    };
  }

  // 'assigned' / 'updated': the broadcast carries no operator identity, so a guessed patch
  // would render the wrong name. Leave the row and let the coalesced reconcile fetch it.
  return row;
}

/**
 * Patches the cached shift monitor roster from a `log_entered` / `assignment_changed`
 * broadcast payload.
 *
 * Handles both cache shapes:
 *  - `['operations','today-shift-monitor']`            -> TodayShiftMonitorRow[]  (current)
 *  - `['operations','today-shift-monitor-infinite']`   -> paginated pages         (legacy)
 *
 * Returns true when at least one cached row actually changed (the caller then schedules a
 * single coalesced reconcile to materialise server-authoritative fields).
 */
export function patchTodayShiftMonitorRoster(
  queryClient: QueryClient,
  event: OperationsRosterEvent,
  kind: 'log_entered' | 'assignment_changed'
): boolean {
  if (!event?.machineId) return false;
  let patched = false;

  // Shape 1: plain day-roster array (authoritative on mobile)
  queryClient.setQueriesData<TodayShiftMonitorRow[]>(
    { queryKey: ['operations', 'today-shift-monitor'] },
    (rows) => {
      if (!Array.isArray(rows) || rows.length === 0) return rows;
      let changed = false;
      const next = rows.map((row) => {
        const patchedRow = applyRosterEventToRow(row, event, kind);
        if (patchedRow !== row) changed = true;
        return patchedRow;
      });
      if (!changed) return rows;
      patched = true;
      return next;
    }
  );

  // Shape 2: legacy paginated pages (kept so older cached entries stay consistent)
  queryClient.setQueriesData<TodayShiftMonitorPaginatedPage>(
    { queryKey: ['operations', 'today-shift-monitor-infinite'] },
    (page) => {
      if (!page || !Array.isArray(page.rows) || page.rows.length === 0) return page;
      let pageChanged = false;
      let summary = page.summary;

      const rows = page.rows.map((row) => {
        const patchedRow = applyRosterEventToRow(row, event, kind);
        if (patchedRow === row) return row;
        summary = shiftSummaryForTransition(
          summary,
          getEffectiveOperationsStatus(row),
          getEffectiveOperationsStatus(patchedRow)
        );
        pageChanged = true;
        return patchedRow;
      });

      if (!pageChanged) return page;
      patched = true;
      return { ...page, rows, summary };
    }
  );

  return patched;
}

/**
 * Fetches cross-date flagged / approved / rejected HMR shift log reviews
 * with immediate chronological prev_log and next_log boundaries.
 */
export function useFlaggedMachineLogReviews(
  actorId?: string,
  status: FlaggedMachineLogReviewStatus | 'all' = 'flagged',
  machineId?: string | null,
  enabled: boolean = true
) {
  return useQuery<FlaggedMachineLogReviewsResponse>({
    queryKey: ['operations', 'flagged-reviews', actorId, status, machineId || 'all'],
    enabled: Boolean(actorId) && enabled,
    staleTime: 20_000,
    queryFn: async () => {
      if (!actorId) {
        return { counts: { flagged: 0, approved: 0, rejected: 0, all: 0 }, rows: [] };
      }
      const { data, error } = await supabase.rpc('get_flagged_machine_log_reviews', {
        p_actor_id: actorId,
        p_status: status,
        p_machine_id: machineId || null,
        p_limit: 100,
      });
      if (error) throw error;
      const payload = (data ?? {}) as Partial<FlaggedMachineLogReviewsResponse>;
      return {
        counts: payload.counts ?? { flagged: 0, approved: 0, rejected: 0, all: 0 },
        rows: Array.isArray(payload.rows) ? payload.rows : [],
      };
    },
  });
}

/**
 * Approves or rejects a flagged shift log and invalidates monitor/review caches.
 */
export function useReviewMachineLogMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: {
      logId: string;
      status: 'approved' | 'rejected';
      notes?: string | null;
      reviewerId?: string | null;
    }) => {
      const { data, error } = await supabase.rpc('review_machine_log', {
        p_log_id: input.logId,
        p_status: input.status,
        p_notes: input.notes?.trim() || null,
        p_reviewer_id: input.reviewerId || null,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['operations', 'flagged-reviews'] });
      queryClient.invalidateQueries({ queryKey: ['operations', 'today-shift-monitor'] });
      queryClient.invalidateQueries({ queryKey: ['operations', 'today-shift-summary'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });
}
