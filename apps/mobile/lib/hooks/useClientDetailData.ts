/**
 * Native Mobile Client Detail Server State & Data Access Hook
 *
 * Adheres to monorepo mobile backend architecture:
 * - TanStack Query (@tanstack/react-query) for server state caching
 * - 30-second stale time and background refetching
 * - Exact column projections (zero SELECT *)
 * - Canonical client ID resolution (supports CLI-0050, custom codes, and UUIDs)
 * - On-demand lazy tab loading (machines, sites, logs, assignments, shifts, history, audit)
 * - Mutation reconciliation with surgical cache invalidation
 */

import { useMemo, useCallback } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { DEFAULT_CLIENT_SHIFT_PRESET_ID, getClientShiftPresetById } from '@reachinternational/utils';
import { supabase } from '../supabase';

// ─── Interfaces ──────────────────────────────────────────────────────────────

export interface ClientDetailRecord {
  id: string;
  client_id?: string;
  code: string;
  company_name: string;
  contact_person?: string | null;
  phone?: string | null;
  email?: string | null;
  gstin?: string | null;
  pan_number?: string | null;
  street?: string | null;
  address?: string | null;
  city: string | null;
  district?: string | null;
  state: string | null;
  pincode?: string | null;
  is_billing_address_different?: boolean;
  billing_address?: string | null;
  billing_city?: string | null;
  billing_district?: string | null;
  billing_state?: string | null;
  billing_pincode?: string | null;
  maintenance_allowance_minutes?: number | null;
  shift_type?: 'fixed' | 'variable';
  machine_type?: 'fixed' | 'variable';
  status: 'active' | 'inactive';
  deleted_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ClientDetailKPIs {
  fleetCount: number;
  sitesCount: number;
  activeAssignmentsCount: number;
  runningLogsCount: number;
  totalRunningHours: number;
}

export interface ClientMachineItem {
  id: string;
  machine_id: string;
  model: string;
  status: string;
  health_status: string;
  serial_number: string | null;
  manufacturer: string | null;
  year_of_mfg: string | null;
  hour_meter: number | null;
  site_id?: string | null;
  current_supervisor_id?: string | null;
  supervisor_ids?: string[] | null;
  updated_at: string;
}

export interface AssignableMachineCandidateItem {
  id: string;
  machine_id: string;
  model: string;
  serial_number: string | null;
  status: string;
  health_status: string;
  client_id: string | null;
  client_name: string | null;
}

export interface ClientSiteItem {
  id: string;
  client_id: string;
  site_code: string;
  site_name: string;
  street: string | null;
  city: string;
  district: string | null;
  state_id: number;
  state_name: string;
  pincode: string | null;
  status: 'active' | 'inactive';
  created_at: string;
  updated_at: string;
}

export interface ClientRunningLogItem {
  id: string;
  machine_id: string;
  operator_id: string | null;
  log_date: string;
  start_meter: number | null;
  end_meter: number | null;
  running_hours: number;
  normal_working_hours: number | null;
  overtime_hours: number | null;
  shift: string | null;
  is_breakdown: boolean;
  remarks: string | null;
  location: string | null;
  created_at: string;
  machine_code: string;
  machine_model: string;
  operator_name: string;
  operator_phone: string | null;
}

export interface ClientAssignmentItem {
  id: string;
  machine_id: string;
  operator_id: string;
  shift_code: string | null;
  shift_name: string;
  shift_start_time: string | null;
  shift_end_time: string | null;
  is_active: boolean;
  assigned_at: string;
  machine_code: string;
  machine_model: string;
  operator_name: string;
  operator_phone: string | null;
}

export interface ClientShiftCodeItem {
  id: string;
  client_id: string;
  code: string;
  name: string;
  start_time: string;
  end_time: string;
  ot_threshold_minutes: number;
  is_active: boolean;
  display_order: number;
}

export interface ClientHistoryItem {
  id: string;
  title: string;
  desc: string;
  date: string;
  badge_color?: 'emerald' | 'sky' | 'amber' | 'rose' | 'purple';
}

export interface ClientAuditItem {
  id: string;
  action: string;
  actor_name: string | null;
  actor_role: string | null;
  severity: string;
  created_at: string;
}

export interface ClientSupervisorItem {
  id: string; // client_supervisors.id
  client_id: string;
  supervisor_id: string;
  supervisor_name: string;
  supervisor_email?: string | null;
  supervisor_phone?: string | null;
  assigned_at: string;
  assigned_by?: string | null;
}

export interface CandidateSupervisorItem {
  id: string;
  full_name: string;
  phone: string | null;
  email: string | null;
  employee_id?: string | null;
  status: string;
}

export interface ClientOperatorItem {
  id: string; // client_operator_assignments.id
  client_id: string;
  operator_id: string;
  operator_name: string;
  operator_email?: string | null;
  operator_phone?: string | null;
  employee_id?: string | null;
  shift_code?: string | null;
  shift_start?: string | null;
  shift_end?: string | null;
  valid_from: string;
  valid_to?: string | null;
  is_active: boolean;
  assigned_at: string;
  assigned_by?: string | null;
  notes?: string | null;
}

export interface CandidateOperatorItem {
  id: string;
  full_name: string;
  phone: string | null;
  email: string | null;
  employee_id?: string | null;
  status: string;
  assigned_client_id?: string | null;
  assigned_client_name?: string | null;
  assigned_machines?: string[];
}

export type ClientDetailTabKey =
  | 'machines'
  | 'sites'
  | 'logs'
  | 'assignments'
  | 'shifts'
  | 'history'
  | 'audit';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidUuid(id?: string | null): boolean {
  if (!id || typeof id !== 'string') return false;
  return UUID_REGEX.test(id.trim());
}

/**
 * Resolves a client identifier (UUID, CLI-0050, or code) securely to a database UUID.
 */
export async function resolveClientId(rawId: string): Promise<string | null> {
  if (!rawId || typeof rawId !== 'string') return null;
  const trimmed = decodeURIComponent(rawId).trim();
  if (!trimmed) return null;

  if (isValidUuid(trimmed)) {
    return trimmed;
  }

  const { data, error } = await supabase
    .from('clients')
    .select('id')
    .or(`client_id.ilike.${trimmed},code.ilike.${trimmed}`)
    .maybeSingle();

  if (error || !data) {
    return null;
  }

  return data.id;
}

// ─── Main Hook ───────────────────────────────────────────────────────────────

export function useClientDetailData(rawId: string, activeTab: ClientDetailTabKey = 'machines') {
  const queryClient = useQueryClient();

  // 1. Resolve raw ID / code into UUID
  const {
    data: resolvedId,
    isLoading: isResolvingId,
    isError: isResolveError,
  } = useQuery<string | null>({
    queryKey: ['clientResolve', rawId],
    queryFn: () => resolveClientId(rawId),
    staleTime: 60 * 1000,
    enabled: Boolean(rawId),
  });

  const clientId = resolvedId || null;

  // 2. Fetch Client Overview Record & Key Metrics
  const {
    data: clientDetailData,
    isLoading: isClientLoading,
    isFetching: isClientFetching,
    isError: isClientError,
    error: clientError,
    refetch: refetchClient,
  } = useQuery<{ client: ClientDetailRecord; kpis: ClientDetailKPIs } | null>({
    queryKey: ['clientDetail', clientId, 'summary'],
    enabled: Boolean(clientId),
    staleTime: 30 * 1000,
    queryFn: async () => {
      if (!clientId) return null;

      // Single-roundtrip consolidated overview RPC (client profile + counts + operating model)
      const { data: overviewData, error: overviewErr } = await supabase.rpc('get_client_detail_overview', {
        p_client_id: clientId,
      });

      if (!overviewErr && overviewData && (overviewData as any).client) {
        const raw = (overviewData as any).client;
        const counts = (overviewData as any).counts || {};
        const client: ClientDetailRecord = {
          ...raw,
          shift_type: raw.shift_type === 'variable' ? 'variable' : 'fixed',
          machine_type: raw.machine_type === 'variable' ? 'variable' : 'fixed',
          address: raw.street || '',
          email: null,
        };
        const kpis: ClientDetailKPIs = {
          fleetCount: Number(counts.machine_count ?? 0),
          sitesCount: Number(counts.site_count ?? 0),
          activeAssignmentsCount: Number(counts.active_assignment_count ?? 0),
          runningLogsCount: Number(counts.log_count ?? 0),
          totalRunningHours: Number(counts.total_running_hours ?? 0),
        };
        return { client, kpis };
      }

      const [clientRes, fleetRes, sitesRes, assignmentsRes, logStatsRes] = await Promise.all([
        supabase
          .from('clients')
          .select(`
            id,
            client_id,
            code,
            company_name,
            contact_person,
            phone,
            gstin,
            pan_number,
            street,
            city,
            district,
            state,
            pincode,
            is_billing_address_different,
            billing_address,
            billing_city,
            billing_district,
            billing_state,
            billing_pincode,
            maintenance_allowance_minutes,
            shift_type,
            machine_type,
            status,
            deleted_at,
            created_at,
            updated_at
          `)
          .eq('id', clientId)
          .single(),
        supabase
          .from('machines')
          .select('id', { count: 'exact', head: true })
          .eq('client_id', clientId),
        supabase
          .from('client_sites')
          .select('id', { count: 'exact', head: true })
          .eq('client_id', clientId),
        supabase
          .from('operator_machine_assignments')
          .select('id, machines!inner(client_id)', { count: 'exact', head: true })
          .eq('machines.client_id', clientId)
          .eq('is_active', true),
        supabase.rpc('get_client_detail_kpi_stats', { p_client_id: clientId }),
      ]);

      if (clientRes.error || !clientRes.data) {
        throw new Error(clientRes.error?.message || 'Client record not found');
      }

      const raw = clientRes.data as any;
      const client: ClientDetailRecord = {
        ...raw,
        shift_type: raw.shift_type === 'variable' ? 'variable' : 'fixed',
        machine_type: raw.machine_type === 'variable' ? 'variable' : 'fixed',
        address: raw.street || '',
        email: null,
      };

      let runningLogsCount = 0;
      let totalHours = 0;

      if (!logStatsRes.error && logStatsRes.data) {
        runningLogsCount = Number((logStatsRes.data as any).log_count ?? 0);
        totalHours = Number((logStatsRes.data as any).total_running_hours ?? 0);
      } else {
        // Fallback when RPC isn't yet available in target DB environment
        const { data: logsData } = await supabase
          .from('machine_hour_logs')
          .select('running_hours')
          .eq('client_id', clientId);
        const logs = logsData || [];
        runningLogsCount = logs.length;
        totalHours = logs.reduce((acc, l: any) => acc + Number(l.running_hours || 0), 0);
      }

      const kpis: ClientDetailKPIs = {
        fleetCount: fleetRes.count || 0,
        sitesCount: sitesRes.count || 0,
        activeAssignmentsCount: assignmentsRes.count || 0,
        runningLogsCount,
        totalRunningHours: Math.round(totalHours * 10) / 10,
      };

      return { client, kpis };
    },
  });

  // 3. Tab: Machines Query (Lazy on machines OR assignments tab so AssignOperatorDrawer has client fleet ready)
  const {
    data: machines = [],
    isLoading: isMachinesLoading,
    refetch: refetchMachines,
  } = useQuery<ClientMachineItem[]>({
    queryKey: ['clientDetail', clientId, 'machines'],
    enabled: Boolean(clientId) && (activeTab === 'machines' || activeTab === 'assignments'),
    staleTime: 30 * 1000,
    queryFn: async () => {
      if (!clientId) return [];
      const { data, error } = await supabase
        .from('machines')
        .select(`
          id,
          machine_id,
          model,
          status,
          health_status,
          serial_number,
          manufacturer,
          year_of_mfg,
          hour_meter,
          site_id,
          current_supervisor_id,
          supervisor_ids,
          updated_at
        `)
        .eq('client_id', clientId)
        .order('machine_id', { ascending: true });

      if (error) throw error;
      return (data || []).map((m: any) => ({
        id: m.id,
        machine_id: m.machine_id,
        model: m.model,
        status: m.status,
        health_status: m.health_status,
        serial_number: m.serial_number,
        manufacturer: m.manufacturer,
        year_of_mfg: m.year_of_mfg ? String(m.year_of_mfg) : null,
        hour_meter: m.hour_meter !== null ? Number(m.hour_meter) : null,
        site_id: m.site_id || null,
        current_supervisor_id: m.current_supervisor_id || null,
        supervisor_ids: Array.isArray(m.supervisor_ids) ? m.supervisor_ids : null,
        updated_at: m.updated_at,
      }));
    },
  });

  // 4. Tab: Sites Query (Lazy on tab active)
  const {
    data: sites = [],
    isLoading: isSitesLoading,
    refetch: refetchSites,
  } = useQuery<ClientSiteItem[]>({
    queryKey: ['client-sites', clientId],
    enabled: Boolean(clientId) && activeTab === 'sites',
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      if (!clientId) return [];
      const { data, error } = await supabase
        .from('client_sites')
        .select(`
          id,
          client_id,
          site_code,
          site_name,
          street,
          city,
          district,
          state_id,
          pincode,
          status,
          created_at,
          updated_at,
          states!inner(name)
        `)
        .eq('client_id', clientId)
        .order('site_code', { ascending: true });

      if (error) throw error;
      return (data || []).map((s: any) => ({
        id: s.id,
        client_id: s.client_id,
        site_code: s.site_code,
        site_name: s.site_name,
        street: s.street,
        city: s.city,
        district: s.district,
        state_id: s.state_id,
        state_name: s.states?.name || '',
        pincode: s.pincode,
        status: s.status,
        created_at: s.created_at,
        updated_at: s.updated_at,
      }));
    },
  });

  // 5. Tab: Running Logs Query (Lazy on tab active, limited to 50 entries)
  const {
    data: runningLogs = [],
    isLoading: isLogsLoading,
    refetch: refetchLogs,
  } = useQuery<ClientRunningLogItem[]>({
    queryKey: ['clientDetail', clientId, 'logs'],
    enabled: Boolean(clientId) && activeTab === 'logs',
    staleTime: 30 * 1000,
    queryFn: async () => {
      if (!clientId) return [];
      const { data, error } = await supabase
        .from('machine_hour_logs')
        .select(`
          id,
          machine_id,
          operator_id,
          log_date,
          start_meter,
          end_meter,
          running_hours,
          normal_working_hours,
          overtime_hours,
          shift,
          is_breakdown,
          remarks,
          location,
          created_at,
          machines!inner(id, machine_id, model),
          users!operator_id(id, full_name, phone)
        `)
        .eq('client_id', clientId)
        .order('log_date', { ascending: false })
        .limit(50);

      if (error) throw error;
      return (data || []).map((l: any) => {
        const m = Array.isArray(l.machines) ? l.machines[0] : l.machines;
        const u = Array.isArray(l.users) ? l.users[0] : l.users;
        return {
          id: l.id,
          machine_id: l.machine_id,
          operator_id: l.operator_id,
          log_date: l.log_date,
          start_meter: l.start_meter !== null ? Number(l.start_meter) : null,
          end_meter: l.end_meter !== null ? Number(l.end_meter) : null,
          running_hours: Number(l.running_hours ?? 0),
          normal_working_hours: l.normal_working_hours !== null ? Number(l.normal_working_hours) : null,
          overtime_hours: l.overtime_hours !== null ? Number(l.overtime_hours) : null,
          shift: l.shift,
          is_breakdown: Boolean(l.is_breakdown),
          remarks: l.remarks,
          location: l.location,
          created_at: l.created_at,
          machine_code: m?.machine_id || '—',
          machine_model: m?.model || '—',
          operator_name: u?.full_name || 'Unassigned',
          operator_phone: u?.phone || null,
        };
      });
    },
  });

  // 6. Tab: Assignments Query (Lazy on tab active)
  const {
    data: assignments = [],
    isLoading: isAssignmentsLoading,
    refetch: refetchAssignments,
  } = useQuery<ClientAssignmentItem[]>({
    queryKey: ['clientDetail', clientId, 'assignments'],
    enabled: Boolean(clientId) && activeTab === 'assignments',
    staleTime: 30 * 1000,
    queryFn: async () => {
      if (!clientId) return [];
      const [assRes, shiftsRes] = await Promise.all([
        supabase
          .from('operator_machine_assignments')
          .select(`
            id,
            machine_id,
            operator_id,
            shift_code,
            shift_start_time,
            shift_end_time,
            is_active,
            assigned_at,
            machines!inner(id, machine_id, model, client_id),
            users!operator_id(id, full_name, phone)
          `)
          .eq('machines.client_id', clientId)
          .order('is_active', { ascending: false })
          .order('assigned_at', { ascending: false }),
        supabase
          .from('client_shift_codes')
          .select('code, name, start_time, end_time')
          .eq('client_id', clientId),
      ]);

      if (assRes.error) throw assRes.error;
      const shiftsMap = new Map((shiftsRes.data || []).map((s: any) => [String(s.code).toUpperCase(), s]));

      return (assRes.data || []).map((a: any) => {
        const m = Array.isArray(a.machines) ? a.machines[0] : a.machines;
        const u = Array.isArray(a.users) ? a.users[0] : a.users;
        const sc = a.shift_code ? shiftsMap.get(String(a.shift_code).toUpperCase()) : null;
        const shiftName = sc?.name || (a.shift_code ? `Shift ${a.shift_code}` : 'Standard Shift');

        return {
          id: a.id,
          machine_id: a.machine_id,
          operator_id: a.operator_id,
          shift_code: a.shift_code,
          shift_name: shiftName,
          shift_start_time: a.shift_start_time,
          shift_end_time: a.shift_end_time,
          is_active: Boolean(a.is_active),
          assigned_at: a.assigned_at,
          machine_code: m?.machine_id || '—',
          machine_model: m?.model || '—',
          operator_name: u?.full_name || 'Unassigned',
          operator_phone: u?.phone || null,
        };
      });
    },
  });

  // 7. Tab: Shift Codes Query (Lazy on tab active)
  const {
    data: shiftCodes = [],
    isLoading: isShiftsLoading,
    refetch: refetchShifts,
  } = useQuery<ClientShiftCodeItem[]>({
    queryKey: ['clientDetail', clientId, 'shifts'],
    enabled: Boolean(clientId) && activeTab === 'shifts',
    staleTime: 30 * 1000,
    queryFn: async () => {
      if (!clientId) return [];
      const { data, error } = await supabase
        .from('client_shift_codes')
        .select('id, client_id, code, name, start_time, end_time, scheduled_minutes, normal_minutes, is_active, display_order')
        .eq('client_id', clientId)
        .order('display_order', { ascending: true })
        .order('code', { ascending: true });

      if (error) throw error;
      return (data || []).map((sc: any) => ({
        id: sc.id,
        client_id: sc.client_id,
        code: sc.code,
        name: sc.name,
        start_time: sc.start_time,
        end_time: sc.end_time,
        scheduled_minutes: sc.scheduled_minutes,
        ot_threshold_minutes: sc.normal_minutes ?? 480,
        is_active: sc.is_active,
        display_order: sc.display_order,
      })) as ClientShiftCodeItem[];
    },
  });

  // 8. Tab: History Query (Lazy on tab active)
  const {
    data: history = [],
    isLoading: isHistoryLoading,
    refetch: refetchHistory,
  } = useQuery<ClientHistoryItem[]>({
    queryKey: ['clientDetail', clientId, 'history'],
    enabled: Boolean(clientId) && activeTab === 'history',
    staleTime: 30 * 1000,
    queryFn: async () => {
      if (!clientId) return [];
      const [clientRes, machinesRes, auditRes] = await Promise.all([
        supabase.from('clients').select('created_at, code, status').eq('id', clientId).single(),
        supabase.from('machines').select('id, machine_id, created_at').eq('client_id', clientId),
        supabase
          .from('audit_logs')
          .select('id, action, actor_name, created_at')
          .or(`entity_id.eq.${clientId},details->>clientId.eq.${clientId}`)
          .order('created_at', { ascending: false })
          .limit(15),
      ]);

      const events: ClientHistoryItem[] = [];

      if (clientRes.data?.created_at) {
        events.push({
          id: `hist-create-${clientId}`,
          title: 'Account Registered',
          desc: `Client profile created under code ${clientRes.data.code}. Status: ${clientRes.data.status?.toUpperCase() || 'ACTIVE'}.`,
          date: clientRes.data.created_at,
          badge_color: 'emerald',
        });
      }

      if (machinesRes.data && machinesRes.data.length > 0) {
        events.push({
          id: `hist-machines-${clientId}`,
          title: 'Fleet Equipment Deployed',
          desc: `${machinesRes.data.length} equipment unit(s) deployed: ${machinesRes.data.map((m: any) => m.machine_id).slice(0, 4).join(', ')}${machinesRes.data.length > 4 ? ` and ${machinesRes.data.length - 4} more` : ''}.`,
          date: machinesRes.data[0].created_at || new Date().toISOString(),
          badge_color: 'sky',
        });
      }

      if (auditRes.data) {
        for (const a of auditRes.data) {
          events.push({
            id: `hist-audit-${a.id}`,
            title: a.action.replace(/_/g, ' '),
            desc: `Audit event recorded by ${a.actor_name || 'System'}.`,
            date: a.created_at,
            badge_color: a.action.includes('DELETE') ? 'rose' : a.action.includes('UPDATE') ? 'amber' : 'purple',
          });
        }
      }

      return events.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    },
  });

  // 9. Tab: Audit Query (Lazy on tab active)
  const {
    data: audits = [],
    isLoading: isAuditLoading,
    refetch: refetchAudit,
  } = useQuery<ClientAuditItem[]>({
    queryKey: ['clientDetail', clientId, 'audit'],
    enabled: Boolean(clientId) && activeTab === 'audit',
    staleTime: 30 * 1000,
    queryFn: async () => {
      if (!clientId) return [];
      const { data, error } = await supabase
        .from('audit_logs')
        .select('id, action, actor_name, actor_role, severity, created_at')
        .or(`entity_id.eq.${clientId},details->>clientId.eq.${clientId}`)
        .order('created_at', { ascending: false })
        .limit(30);

      if (error) throw error;
      return (data || []).map((a: any) => ({
        id: a.id,
        action: a.action,
        actor_name: a.actor_name,
        actor_role: a.actor_role,
        severity: a.severity || 'info',
        created_at: a.created_at,
      }));
    },
  });

  // 9b. Client Supervisors Query (Active when clientId exists)
  const {
    data: supervisors = [],
    isLoading: isSupervisorsLoading,
    refetch: refetchSupervisors,
  } = useQuery<ClientSupervisorItem[]>({
    queryKey: ['clientDetail', clientId, 'supervisors'],
    enabled: Boolean(clientId),
    staleTime: 30 * 1000,
    queryFn: async () => {
      if (!clientId) return [];
      const { data, error } = await supabase
        .from('client_supervisors')
        .select(`
          id,
          client_id,
          supervisor_id,
          assigned_at,
          assigned_by,
          supervisor:users!client_supervisors_supervisor_id_fkey(id, full_name, email, phone, status)
        `)
        .eq('client_id', clientId)
        .order('assigned_at', { ascending: false });

      if (error) {
        return [];
      }

      return (data || []).map((row: any) => {
        const sup = Array.isArray(row.supervisor) ? row.supervisor[0] : row.supervisor;
        return {
          id: row.id,
          client_id: row.client_id,
          supervisor_id: row.supervisor_id,
          supervisor_name: sup?.full_name || 'Unknown Supervisor',
          supervisor_email: sup?.email || null,
          supervisor_phone: sup?.phone || null,
          assigned_at: row.assigned_at,
          assigned_by: row.assigned_by,
        };
      });
    },
  });


  // 9c. Client Operators Query (client-level roster, any rented machine)
  const {
    data: clientOperators = [],
    isLoading: isClientOperatorsLoading,
    refetch: refetchClientOperators,
  } = useQuery<ClientOperatorItem[]>({
    queryKey: ['clientDetail', clientId, 'clientOperators'],
    enabled: Boolean(clientId),
    staleTime: 30 * 1000,
    queryFn: async () => {
      if (!clientId) return [];
      const { data, error } = await supabase
        .from('client_operator_assignments')
        .select(`
          id,
          client_id,
          operator_id,
          shift_code,
          shift_start_time,
          shift_end_time,
          valid_from,
          valid_to,
          is_active,
          assigned_at,
          assigned_by,
          notes,
          operator:users!client_operator_assignments_operator_id_fkey(id, full_name, email, phone, employee_id, status)
        `)
        .eq('client_id', clientId)
        .eq('is_active', true)
        .order('assigned_at', { ascending: false });

      if (error) {
        return [];
      }

      return (data || []).map((row: any) => {
        const operator = Array.isArray(row.operator) ? row.operator[0] : row.operator;
        return {
          id: row.id,
          client_id: row.client_id,
          operator_id: row.operator_id,
          operator_name: operator?.full_name || 'Unknown Operator',
          operator_email: operator?.email || null,
          operator_phone: operator?.phone || null,
          employee_id: operator?.employee_id || null,
          shift_code: row.shift_code || null,
          shift_start: row.shift_start_time || null,
          shift_end: row.shift_end_time || null,
          valid_from: row.valid_from,
          valid_to: row.valid_to || null,
          is_active: row.is_active,
          assigned_at: row.assigned_at,
          assigned_by: row.assigned_by,
          notes: row.notes || null,
        };
      });
    },
  });

  // 10. Mutation: Update Client
  const updateClientMutation = useMutation({
    mutationFn: async (payload: Partial<ClientDetailRecord> & { shift_preset?: string }) => {
      if (!clientId) throw new Error('No client selected');
      const { email: _e, address: _a, shift_preset: shiftPresetId, ...safePayload } = payload as any;
      const streetVal = safePayload.street || _a;
      const { data: existingClient } = await supabase
        .from('clients')
        .select('shift_type')
        .eq('id', clientId)
        .maybeSingle();
      const prevShiftType = existingClient?.shift_type === 'variable' ? 'variable' : 'fixed';

      const { data, error } = await supabase
        .from('clients')
        .update({
          ...safePayload,
          ...(streetVal ? { street: streetVal } : {}),
          updated_at: new Date().toISOString(),
        })
        .eq('id', clientId)
        .select()
        .single();

      if (error) throw error;
      const raw = data as any;
      if (safePayload.shift_type === 'variable') {
        await supabase.rpc('normalize_client_to_variable_shifts', {
          p_client_id: clientId,
        });
        await supabase
          .from('client_operator_assignments')
          .update({
            shift_code: null,
            updated_at: new Date().toISOString(),
          })
          .eq('client_id', clientId)
          .eq('is_active', true);
      } else if (
        safePayload.shift_type === 'fixed' &&
        (prevShiftType === 'variable' || (shiftPresetId && shiftPresetId !== 'none'))
      ) {
        const { count: activeShiftCount } = await supabase
          .from('client_shift_codes')
          .select('id', { count: 'exact', head: true })
          .eq('client_id', clientId)
          .eq('is_active', true);

        if ((activeShiftCount ?? 0) === 0) {
          const resolvedPresetId =
            shiftPresetId && shiftPresetId !== 'none'
              ? shiftPresetId
              : DEFAULT_CLIENT_SHIFT_PRESET_ID;
          const preset = getClientShiftPresetById(resolvedPresetId);
          if (preset && preset.shifts.length > 0) {
            const shiftRecords = preset.shifts.map((s) => ({
              client_id: clientId,
              code: s.code,
              name: s.name,
              start_time: s.startTime,
              end_time: s.endTime,
              scheduled_minutes: s.scheduledMinutes,
              normal_minutes: s.normalMinutes,
              crosses_midnight: s.crossesMidnight,
              display_order: s.displayOrder,
              is_active: true,
              updated_at: new Date().toISOString(),
            }));
            await supabase
              .from('client_shift_codes')
              .upsert(shiftRecords, { onConflict: 'client_id,code' });
          }
        }
      }
      return {
        ...raw,
        shift_type: raw.shift_type === 'variable' ? 'variable' : 'fixed',
        machine_type: raw.machine_type === 'variable' ? 'variable' : 'fixed',
        address: raw.street || '',
        email: null,
      } as ClientDetailRecord;
    },
    onSuccess: (updatedClient) => {
      queryClient.setQueryData(
        ['clientDetail', clientId, 'summary'],
        (old: any) => (old ? { ...old, client: { ...old.client, ...updatedClient } } : old)
      );
      queryClient.invalidateQueries({ queryKey: ['clients'] });
      queryClient.invalidateQueries({ queryKey: ['clientDetail', clientId] });
      queryClient.invalidateQueries({ queryKey: ['operator', 'entry-context'] });
      queryClient.invalidateQueries({ queryKey: ['operations'] });
      queryClient.invalidateQueries({ queryKey: ['operations', 'today-shift-monitor'] });
      queryClient.invalidateQueries({ queryKey: ['operations', 'today-shift-summary'] });
      queryClient.invalidateQueries({ queryKey: ['machines'] });
    },
  });

  // 10b. Mutation: Set Client Operating Model (shift_type & machine_type)
  const setOperatingModelMutation = useMutation({
    mutationFn: async (payload: { shiftType?: 'fixed' | 'variable'; machineType?: 'fixed' | 'variable' }) => {
      if (!clientId) throw new Error('No client selected');
      const { data, error } = await supabase.rpc('set_client_operating_model', {
        p_client_id: clientId,
        p_shift_type: payload.shiftType ?? null,
        p_machine_type: payload.machineType ?? null,
      });
      if (error) throw error;
      return data as { shift_type?: 'fixed' | 'variable'; machine_type?: 'fixed' | 'variable' };
    },
    onSuccess: (res) => {
      queryClient.setQueryData(['clientDetail', clientId, 'summary'], (old: any) =>
        old
          ? {
              ...old,
              client: {
                ...old.client,
                ...(res?.shift_type ? { shift_type: res.shift_type } : {}),
                ...(res?.machine_type ? { machine_type: res.machine_type } : {}),
              },
            }
          : old
      );
      queryClient.invalidateQueries({ queryKey: ['clients'] });
      queryClient.invalidateQueries({ queryKey: ['clientDetail', clientId] });
      queryClient.invalidateQueries({ queryKey: ['operator', 'entry-context'] });
      queryClient.invalidateQueries({ queryKey: ['operations'] });
    },
  });

  // 11. Mutation: Add Client Site
  const addSiteMutation = useMutation({
    mutationFn: async (payload: {
      site_name: string;
      street?: string;
      city: string;
      district?: string;
      state_id: number;
      pincode?: string;
    }) => {
      if (!clientId) throw new Error('No client selected');

      const { data, error } = await supabase
        .from('client_sites')
        .insert({
          client_id: clientId,
          site_name: payload.site_name,
          street: payload.street || '',
          city: payload.city,
          district: payload.district || '',
          state_id: payload.state_id,
          pincode: payload.pincode || '',
          status: 'active',
        })
        .select(`
          id,
          client_id,
          site_code,
          site_name,
          street,
          city,
          district,
          state_id,
          pincode,
          status,
          created_at,
          updated_at,
          states!inner(name)
        `)
        .single();

      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['client-sites', clientId] });
      queryClient.invalidateQueries({ queryKey: ['clientDetail', clientId, 'sites'] });
      queryClient.invalidateQueries({ queryKey: ['clientDetail', clientId, 'summary'] });
      queryClient.invalidateQueries({ queryKey: ['clients'] });
    },
  });

  // 12. Mutation: Assign Client Supervisor (with optimistic update & snapshot rollback)
  const assignSupervisorMutation = useMutation({
    mutationFn: async (payload: { supervisorId: string }) => {
      if (!clientId) throw new Error('No client selected');
      const { data, error } = await supabase.rpc('assign_client_supervisor_atomic', {
        p_client_id: clientId,
        p_supervisor_id: payload.supervisorId,
      });

      if (error) throw error;
      if (data && !data.success) {
        throw new Error(data.error || 'Failed to assign supervisor to client.');
      }
      return data;
    },
    onMutate: async (payload) => {
      await queryClient.cancelQueries({ queryKey: ['clientDetail', clientId, 'supervisors'] });
      const previousSupervisors =
        queryClient.getQueryData<ClientSupervisorItem[]>(['clientDetail', clientId, 'supervisors']) || [];
      const eligible =
        queryClient.getQueryData<CandidateSupervisorItem[]>(['eligibleClientSupervisors', clientId]) || [];
      const candidate = eligible.find((c) => c.id === payload.supervisorId);

      if (candidate) {
        const optimisticItem: ClientSupervisorItem = {
          id: `tmp_${payload.supervisorId}_${Date.now()}`,
          client_id: clientId!,
          supervisor_id: payload.supervisorId,
          assigned_at: new Date().toISOString(),
          supervisor_name: candidate.full_name,
          supervisor_phone: candidate.phone || null,
          supervisor_email: candidate.email || null,
        };
        queryClient.setQueryData<ClientSupervisorItem[]>(
          ['clientDetail', clientId, 'supervisors'],
          [...previousSupervisors, optimisticItem]
        );
      }
      return { previousSupervisors };
    },
    onError: (_err, _payload, context) => {
      if (context?.previousSupervisors) {
        queryClient.setQueryData(['clientDetail', clientId, 'supervisors'], context.previousSupervisors);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['clientDetail', clientId, 'supervisors'] });
      queryClient.invalidateQueries({ queryKey: ['clientDetail', clientId] });
      queryClient.invalidateQueries({ queryKey: ['clients'] });
      queryClient.invalidateQueries({ queryKey: ['eligibleClientSupervisors', clientId] });
    },
  });

  // 13. Mutation: Remove Client Supervisor (with optimistic update & snapshot rollback)
  const removeSupervisorMutation = useMutation({
    mutationFn: async (payload: { supervisorId: string }) => {
      if (!clientId) throw new Error('No client selected');
      const { data, error } = await supabase.rpc('remove_client_supervisor_atomic', {
        p_client_id: clientId,
        p_supervisor_id: payload.supervisorId,
      });

      if (error) throw error;
      if (data && !data.success) {
        throw new Error(data.error || 'Failed to remove supervisor from client.');
      }
      return data;
    },
    onMutate: async (payload) => {
      await queryClient.cancelQueries({ queryKey: ['clientDetail', clientId, 'supervisors'] });
      const previousSupervisors =
        queryClient.getQueryData<ClientSupervisorItem[]>(['clientDetail', clientId, 'supervisors']) || [];
      queryClient.setQueryData<ClientSupervisorItem[]>(
        ['clientDetail', clientId, 'supervisors'],
        previousSupervisors.filter((s) => s.supervisor_id !== payload.supervisorId)
      );
      return { previousSupervisors };
    },
    onError: (_err, _payload, context) => {
      if (context?.previousSupervisors) {
        queryClient.setQueryData(['clientDetail', clientId, 'supervisors'], context.previousSupervisors);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['clientDetail', clientId, 'supervisors'] });
      queryClient.invalidateQueries({ queryKey: ['clientDetail', clientId] });
      queryClient.invalidateQueries({ queryKey: ['clients'] });
      queryClient.invalidateQueries({ queryKey: ['eligibleClientSupervisors', clientId] });
    },
  });


  // 13b. Mutation: Assign Client Operator (client-level, one client at a time)
  const assignClientOperatorMutation = useMutation({
    mutationFn: async (payload: {
      operatorId: string;
      shiftCode?: string | null;
      shiftStartTime?: string | null;
      shiftEndTime?: string | null;
      notes?: string | null;
      unassignOtherClients?: boolean;
    }) => {
      if (!clientId) throw new Error('No client selected');
      const { data, error } = await supabase.rpc('assign_client_operator_atomic', {
        p_client_id: clientId,
        p_operator_id: payload.operatorId,
        p_shift_code: payload.shiftCode || null,
        p_shift_start_time: payload.shiftStartTime || null,
        p_shift_end_time: payload.shiftEndTime || null,
        p_notes: payload.notes || null,
        p_unassign_other_clients: Boolean(payload.unassignOtherClients),
      });

      if (error) throw error;
      if (data && !data.success) {
        const err = new Error(data.error || 'Failed to assign operator to client.') as Error & {
          code?: string;
          existingClientId?: string;
          existingClientName?: string;
          conflictingMachines?: any[];
        };
        err.code = data.code;
        err.existingClientId = data.existing_client_id;
        err.existingClientName = data.existing_client_name;
        err.conflictingMachines = data.conflicting_machines;
        throw err;
      }
      return data;
    },
    onMutate: async (payload) => {
      await queryClient.cancelQueries({ queryKey: ['clientDetail', clientId, 'clientOperators'] });
      const previousOperators =
        queryClient.getQueryData<ClientOperatorItem[]>(['clientDetail', clientId, 'clientOperators']) || [];
      const eligible =
        queryClient.getQueryData<CandidateOperatorItem[]>(['eligibleClientOperators', clientId]) || [];
      const candidate = eligible.find((c) => c.id === payload.operatorId);

      if (candidate) {
        const optimisticItem: ClientOperatorItem = {
          id: `tmp_${payload.operatorId}_${Date.now()}`,
          client_id: clientId!,
          operator_id: payload.operatorId,
          operator_name: candidate.full_name,
          operator_phone: candidate.phone || null,
          operator_email: candidate.email || null,
          employee_id: candidate.employee_id || null,
          shift_code: payload.shiftCode || null,
          shift_start: payload.shiftStartTime || null,
          shift_end: payload.shiftEndTime || null,
          valid_from: new Date().toISOString().slice(0, 10),
          valid_to: null,
          is_active: true,
          assigned_at: new Date().toISOString(),
          notes: payload.notes || null,
        };
        queryClient.setQueryData<ClientOperatorItem[]>(
          ['clientDetail', clientId, 'clientOperators'],
          [optimisticItem, ...previousOperators]
        );
      }
      return { previousOperators };
    },
    onError: (_err, _payload, context) => {
      if (context?.previousOperators) {
        queryClient.setQueryData(['clientDetail', clientId, 'clientOperators'], context.previousOperators);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['clientDetail', clientId, 'clientOperators'] });
      queryClient.invalidateQueries({ queryKey: ['clientDetail'] });
      queryClient.invalidateQueries({ queryKey: ['clients'] });
      queryClient.invalidateQueries({ queryKey: ['eligibleClientOperators'] });
      queryClient.invalidateQueries({ queryKey: ['machines'] });
      queryClient.invalidateQueries({ queryKey: ['operations'] });
      queryClient.invalidateQueries({ queryKey: ['operations', 'today-shift-monitor'] });
      queryClient.invalidateQueries({ queryKey: ['operations', 'today-shift-summary'] });
      queryClient.invalidateQueries({ queryKey: ['assign-personnel-modal-data'] });
    },
  });

  // 13c. Mutation: Remove Client Operator (soft-end, rollback on failure)
  const removeClientOperatorMutation = useMutation({
    mutationFn: async (payload: { assignmentId: string }) => {
      if (!clientId) throw new Error('No client selected');
      const { data, error } = await supabase.rpc('remove_client_operator_atomic', {
        p_assignment_id: payload.assignmentId,
      });

      if (error) throw error;
      if (data && !data.success) {
        throw new Error(data.error || 'Failed to remove operator from client.');
      }
      return data;
    },
    onMutate: async (payload) => {
      await queryClient.cancelQueries({ queryKey: ['clientDetail', clientId, 'clientOperators'] });
      const previousOperators =
        queryClient.getQueryData<ClientOperatorItem[]>(['clientDetail', clientId, 'clientOperators']) || [];
      queryClient.setQueryData<ClientOperatorItem[]>(
        ['clientDetail', clientId, 'clientOperators'],
        previousOperators.filter((operator) => operator.id !== payload.assignmentId)
      );
      return { previousOperators };
    },
    onError: (_err, _payload, context) => {
      if (context?.previousOperators) {
        queryClient.setQueryData(['clientDetail', clientId, 'clientOperators'], context.previousOperators);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['clientDetail', clientId, 'clientOperators'] });
      queryClient.invalidateQueries({ queryKey: ['clientDetail'] });
      queryClient.invalidateQueries({ queryKey: ['clients'] });
      queryClient.invalidateQueries({ queryKey: ['eligibleClientOperators'] });
      queryClient.invalidateQueries({ queryKey: ['machines'] });
      queryClient.invalidateQueries({ queryKey: ['operations'] });
      queryClient.invalidateQueries({ queryKey: ['operations', 'today-shift-monitor'] });
      queryClient.invalidateQueries({ queryKey: ['operations', 'today-shift-summary'] });
      queryClient.invalidateQueries({ queryKey: ['assign-personnel-modal-data'] });
    },
  });

  // 13d. Mutation: Batch-assign machines to this client
  const assignMachinesToClientMutation = useMutation({
    mutationFn: async (payload: { machineIds: string[]; siteId?: string | null }) => {
      if (!clientId) throw new Error('No client selected');
      const uniqueIds = Array.from(new Set(payload.machineIds.filter(isValidUuid)));
      if (uniqueIds.length === 0) {
        throw new Error('Select at least one machine to assign.');
      }
      const validSiteId = payload.siteId && isValidUuid(payload.siteId) ? payload.siteId : null;
      const nowIso = new Date().toISOString();

      const { data, error } = await supabase
        .from('machines')
        .update({
          client_id: clientId,
          site_id: validSiteId,
          status: 'rented',
          updated_at: nowIso,
        })
        .in('id', uniqueIds)
        .select(
          'id, machine_id, model, status, health_status, serial_number, manufacturer, year_of_mfg, hour_meter, site_id, updated_at'
        );

      if (error) throw error;
      return (data || []).map((m: any) => ({
        id: m.id,
        machine_id: m.machine_id,
        model: m.model,
        status: m.status,
        health_status: m.health_status,
        serial_number: m.serial_number,
        manufacturer: m.manufacturer,
        year_of_mfg: m.year_of_mfg ? String(m.year_of_mfg) : null,
        hour_meter: m.hour_meter !== null ? Number(m.hour_meter) : null,
        site_id: m.site_id || null,
        updated_at: m.updated_at,
      })) as ClientMachineItem[];
    },
    onSuccess: (assigned) => {
      queryClient.setQueryData<ClientMachineItem[]>(
        ['clientDetail', clientId, 'machines'],
        (prev = []) => {
          const map = new Map(prev.map((m) => [m.id, m]));
          for (const item of assigned) {
            map.set(item.id, item);
          }
          return Array.from(map.values()).sort((a, b) =>
            (a.machine_id || '').localeCompare(b.machine_id || '')
          );
        }
      );
      queryClient.invalidateQueries({ queryKey: ['clientDetail'] });
      queryClient.invalidateQueries({ queryKey: ['clients'] });
      queryClient.invalidateQueries({ queryKey: ['machines'] });
      queryClient.invalidateQueries({ queryKey: ['operations'] });
      queryClient.invalidateQueries({ queryKey: ['assign-personnel-modal-data'] });
      queryClient.invalidateQueries({ queryKey: ['assignableMachinesForClient'] });
    },
  });

  // 13e. Mutation: Unassign a machine from this client
  const unassignMachineFromClientMutation = useMutation({
    mutationFn: async (payload: { machineId: string }) => {
      if (!clientId) throw new Error('No client selected');
      if (!isValidUuid(payload.machineId)) throw new Error('Invalid machine ID.');
      const { error } = await supabase
        .from('machines')
        .update({
          client_id: null,
          site_id: null,
          status: 'available',
          updated_at: new Date().toISOString(),
        })
        .eq('id', payload.machineId)
        .eq('client_id', clientId);

      if (error) throw error;
      return payload.machineId;
    },
    onMutate: async (payload) => {
      await queryClient.cancelQueries({ queryKey: ['clientDetail', clientId, 'machines'] });
      const previousMachines =
        queryClient.getQueryData<ClientMachineItem[]>(['clientDetail', clientId, 'machines']) || [];
      queryClient.setQueryData<ClientMachineItem[]>(
        ['clientDetail', clientId, 'machines'],
        previousMachines.filter((m) => m.id !== payload.machineId)
      );
      return { previousMachines };
    },
    onError: (_err, _payload, context) => {
      if (context?.previousMachines) {
        queryClient.setQueryData(['clientDetail', clientId, 'machines'], context.previousMachines);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['clientDetail'] });
      queryClient.invalidateQueries({ queryKey: ['clients'] });
      queryClient.invalidateQueries({ queryKey: ['machines'] });
      queryClient.invalidateQueries({ queryKey: ['operations'] });
      queryClient.invalidateQueries({ queryKey: ['assign-personnel-modal-data'] });
      queryClient.invalidateQueries({ queryKey: ['assignableMachinesForClient'] });
    },
  });

  // 14. Combined Invalidation & Refresh Helper
  const refetchAll = useCallback(async () => {
    await Promise.all([
      refetchClient(),
      refetchSupervisors(),
      refetchClientOperators(),
      activeTab === 'machines' ? refetchMachines() : Promise.resolve(),
      activeTab === 'sites' ? refetchSites() : Promise.resolve(),
      activeTab === 'logs' ? refetchLogs() : Promise.resolve(),
      activeTab === 'assignments' ? refetchAssignments() : Promise.resolve(),
      activeTab === 'shifts' ? refetchShifts() : Promise.resolve(),
      activeTab === 'history' ? refetchHistory() : Promise.resolve(),
      activeTab === 'audit' ? refetchAudit() : Promise.resolve(),
    ]);
  }, [
    activeTab,
    refetchClient,
    refetchSupervisors,
    refetchClientOperators,
    refetchMachines,
    refetchSites,
    refetchLogs,
    refetchAssignments,
    refetchShifts,
    refetchHistory,
    refetchAudit,
  ]);

  return {
    clientId,
    isResolvingId,
    isResolveError,
    client: clientDetailData?.client || null,
    kpis: clientDetailData?.kpis || null,
    isLoading: isResolvingId || isClientLoading,
    isFetching: isClientFetching,
    isError: isResolveError || isClientError,
    error: clientError,
    refetchAll,
    refetchClient,
    // Tab Data
    machines,
    isMachinesLoading,
    sites,
    isSitesLoading,
    runningLogs,
    isLogsLoading,
    assignments,
    isAssignmentsLoading,
    supervisors,
    isSupervisorsLoading,
    clientOperators,
    isClientOperatorsLoading,
    shiftCodes,
    isShiftsLoading,
    history,
    isHistoryLoading,
    audits,
    isAuditLoading,
    // Mutations
    updateClient: updateClientMutation.mutateAsync,
    isUpdatingClient: updateClientMutation.isPending,
    setOperatingModel: setOperatingModelMutation.mutateAsync,
    isUpdatingOperatingModel: setOperatingModelMutation.isPending,
    addSite: addSiteMutation.mutateAsync,
    isAddingSite: addSiteMutation.isPending,
    assignSupervisor: assignSupervisorMutation.mutateAsync,
    isAssigningSupervisor: assignSupervisorMutation.isPending,
    removeSupervisor: removeSupervisorMutation.mutateAsync,
    isRemovingSupervisor: removeSupervisorMutation.isPending,
    assignClientOperator: assignClientOperatorMutation.mutateAsync,
    isAssigningClientOperator: assignClientOperatorMutation.isPending,
    removeClientOperator: removeClientOperatorMutation.mutateAsync,
    isRemovingClientOperator: removeClientOperatorMutation.isPending,
    assignMachinesToClient: assignMachinesToClientMutation.mutateAsync,
    isAssigningMachinesToClient: assignMachinesToClientMutation.isPending,
    unassignMachineFromClient: unassignMachineFromClientMutation.mutateAsync,
    isUnassigningMachineFromClient: unassignMachineFromClientMutation.isPending,
  };
}

/**
 * Hook to fetch candidate supervisors eligible to be assigned to a client.
 * Excludes supervisors already assigned to the given clientId.
 */
export function useEligibleClientSupervisors(clientId?: string) {
  return useQuery<CandidateSupervisorItem[]>({
    queryKey: ['eligibleClientSupervisors', clientId || 'all'],
    staleTime: 30 * 1000,
    queryFn: async () => {
      const { data: supervisors, error } = await supabase
        .from('users')
        .select('id, full_name, phone, email, employee_id, status')
        .eq('role', 'supervisor')
        .eq('status', 'active')
        .order('full_name', { ascending: true });

      if (error || !supervisors) {
        return [];
      }

      if (!clientId || !isValidUuid(clientId)) {
        return (supervisors || []) as CandidateSupervisorItem[];
      }

      const { data: assigned } = await supabase
        .from('client_supervisors')
        .select('supervisor_id')
        .eq('client_id', clientId);

      const assignedIds = new Set((assigned || []).map((a: any) => a.supervisor_id));
      return ((supervisors || []) as CandidateSupervisorItem[]).filter((s) => !assignedIds.has(s.id));
    },
  });
}

/**
 * Hook to fetch active operators eligible for client-level assignment.
 * Annotates operators currently assigned on any other client (via client roster or machine roster)
 * so the UI can show a confirmation warning and unassign them cleanly on confirmation.
 */
export function useEligibleClientOperators(clientId?: string) {
  return useQuery<CandidateOperatorItem[]>({
    queryKey: ['eligibleClientOperators', clientId || 'all'],
    staleTime: 30 * 1000,
    queryFn: async () => {
      const todayIst = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

      const { data: operators, error } = await supabase
        .from('users')
        .select('id, full_name, phone, email, employee_id, status')
        .eq('role', 'operator')
        .eq('status', 'active')
        .order('full_name', { ascending: true });

      if (error || !operators) {
        return [];
      }

      const [{ data: activeCoa }, { data: activeOma }] = await Promise.all([
        supabase
          .from('client_operator_assignments')
          .select('operator_id, client_id, client:clients!client_operator_assignments_client_id_fkey(company_name)')
          .eq('is_active', true),
        supabase
          .from('operator_machine_assignments')
          .select('operator_id, machine:machines!inner(id, machine_id, client_id, client:clients(company_name))')
          .eq('is_active', true)
          .not('machine.client_id', 'is', null)
          .or(`valid_to.is.null,valid_to.gte.${todayIst}`),
      ]);

      const activeOnTargetClientCoa = new Set<string>();
      const assignedByOperator = new Map<
        string,
        { clientId: string; clientName: string | null; machines: Set<string> }
      >();

      for (const row of activeOma || []) {
        const m = Array.isArray((row as any).machine) ? (row as any).machine[0] : (row as any).machine;
        if (!m?.client_id) continue;
        const cl = Array.isArray(m.client) ? m.client[0] : m.client;
        const prev = assignedByOperator.get((row as any).operator_id);
        if (!prev) {
          assignedByOperator.set((row as any).operator_id, {
            clientId: m.client_id,
            clientName: cl?.company_name || null,
            machines: new Set(m.machine_id ? [m.machine_id] : []),
          });
        } else if (prev.clientId === m.client_id && m.machine_id) {
          prev.machines.add(m.machine_id);
        }
      }

      for (const row of activeCoa || []) {
        if (clientId && (row as any).client_id === clientId) {
          activeOnTargetClientCoa.add((row as any).operator_id);
        }
        const cl = Array.isArray((row as any).client) ? (row as any).client[0] : (row as any).client;
        if (!assignedByOperator.has((row as any).operator_id)) {
          assignedByOperator.set((row as any).operator_id, {
            clientId: (row as any).client_id,
            clientName: cl?.company_name || null,
            machines: new Set(),
          });
        }
      }

      return ((operators || []) as CandidateOperatorItem[])
        .filter((operator) => !activeOnTargetClientCoa.has(operator.id))
        .map((operator) => {
          const assigned = assignedByOperator.get(operator.id);
          const isSameTargetClient = Boolean(clientId && assigned?.clientId === clientId);
          return {
            ...operator,
            assigned_client_id: isSameTargetClient ? null : (assigned?.clientId || null),
            assigned_client_name: isSameTargetClient ? null : (assigned?.clientName || null),
            assigned_machines: isSameTargetClient || !assigned ? [] : Array.from(assigned.machines),
          };
        });
    },
  });
}

/**
 * Lazy hook to fetch active operational sites for a client when AssignClientMachineModal opens.
 * Shares cache key `['client-sites', clientId]` with the Sites tab.
 */
export function useClientActiveSites(clientId?: string, enabled = false) {
  return useQuery<ClientSiteItem[]>({
    queryKey: ['client-sites', clientId],
    enabled: Boolean(clientId && isValidUuid(clientId) && enabled),
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      if (!clientId) return [];
      const { data, error } = await supabase
        .from('client_sites')
        .select(`
          id,
          client_id,
          site_code,
          site_name,
          street,
          city,
          district,
          state_id,
          pincode,
          status,
          created_at,
          updated_at,
          states!inner(name)
        `)
        .eq('client_id', clientId)
        .order('site_code', { ascending: true });

      if (error) throw error;
      return (data || []).map((s: any) => ({
        id: s.id,
        client_id: s.client_id,
        site_code: s.site_code,
        site_name: s.site_name,
        street: s.street,
        city: s.city,
        district: s.district,
        state_id: s.state_id,
        state_name: s.states?.name || '',
        pincode: s.pincode,
        status: s.status,
        created_at: s.created_at,
        updated_at: s.updated_at,
      }));
    },
  });
}

/**
 * Lazy on-demand hook to fetch assignable fleet machinery for AssignClientMachineModal.
 * Uses single-roundtrip `get_assignable_machines_slim` RPC with safe table fallback.
 */
export function useAssignableMachinesForClient(enabled = false) {
  return useQuery<AssignableMachineCandidateItem[]>({
    queryKey: ['assignableMachinesForClient'],
    enabled,
    staleTime: 15 * 1000,
    queryFn: async () => {
      const { data: rpcRes, error: rpcErr } = await supabase.rpc('get_assignable_machines_slim', {
        p_limit: 1000,
      });

      if (!rpcErr && rpcRes && Array.isArray((rpcRes as any).machines)) {
        return (rpcRes as any).machines.map((m: any) => ({
          id: m.id,
          machine_id: m.machine_id,
          model: m.model || '',
          serial_number: m.serial_number || null,
          status: m.status || 'available',
          health_status: m.health_status || 'active',
          client_id: m.client_id || null,
          client_name: m.client_name || m.client?.company_name || null,
        }));
      }

      const { data, error } = await supabase
        .from('machines')
        .select(
          'id, machine_id, model, serial_number, status, health_status, client_id, client:clients(company_name)'
        )
        .not('status', 'in', '("decommissioned","scrapped")')
        .order('machine_id', { ascending: true })
        .limit(1000);

      if (error) throw error;
      return (data || []).map((m: any) => {
        const cl = Array.isArray(m.client) ? m.client[0] : m.client;
        return {
          id: m.id,
          machine_id: m.machine_id,
          model: m.model || '',
          serial_number: m.serial_number || null,
          status: m.status || 'available',
          health_status: m.health_status || 'active',
          client_id: m.client_id || null,
          client_name: cl?.company_name || null,
        };
      });
    },
  });
}
