import type {
  AdminDashboardDTO,
  DashboardRole,
  HRDashboardDTO,
  ManagerDashboardDTO,
  OperatorDashboardDTO,
  RoleDashboardMap,
  SuperAdminDashboardDTO,
  SupervisorDashboardDTO,
} from '@reachinternational/types';
import { supabase } from '../supabase';

/**
 * Dashboard query layer.
 *
 * One place owns the cache key, the freshness budget and the role -> RPC mapping so the
 * dashboard screen, the mutation invalidators (SyncCoordinator) and the realtime cache
 * sync all agree on the same key shape and cannot drift apart.
 */

/**
 * Freshness budget for the role dashboard: 60 s.
 *
 * The web dashboard caches its DAL payload for 15 s (unstable_cache), so a 60 s client
 * budget keeps native inside the 5-minute parity budget while removing the refetch storm
 * the old 5-minute key-without-invalidation produced.
 */
export const DASHBOARD_STALE_MS = 60_000;

/** Root key prefix. Kept in sync with SCREEN_QUERY_PREFIXES in lib/offline/SyncCoordinator.ts. */
export const DASHBOARD_QUERY_ROOT = 'dashboard' as const;

export type AnyDashboardRole = DashboardRole | 'sales' | 'marketing';

export interface SalesDashboardSummary {
  totalActiveRfqs: number;
  newRfqs: number;
  overdueFollowUps: number;
  totalClients: number;
}

export interface MarketingDashboardSummary {
  totalModels: number;
  publishedModels: number;
  draftModels: number;
  totalEnquiries: number;
  newEnquiries: number;
}

export type DashboardData =
  | RoleDashboardMap[keyof RoleDashboardMap]
  | SalesDashboardSummary
  | MarketingDashboardSummary;

export function dashboardQueryKey(role: AnyDashboardRole, userId: string | undefined) {
  return [DASHBOARD_QUERY_ROOT, role, userId ?? null] as const;
}

function toRpcError(error: unknown): Error {
  if (error instanceof Error) return error;
  if (error && typeof error === 'object' && 'message' in error) {
    return new Error(String((error as { message: unknown }).message));
  }
  return new Error('Dashboard request failed');
}

async function rpc<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw toRpcError(error);
  return data as T;
}

async function fetchOperatorDashboardCompatible(userId: string): Promise<OperatorDashboardDTO> {
  // Dev DB (migration 264+) supports 2 args (p_operator_id, p_include_alerts); Prod DB has 1 arg.
  const twoArg = await supabase.rpc('get_operator_dashboard', {
    p_operator_id: userId,
    p_include_alerts: false,
  });
  if (!twoArg.error) {
    return twoArg.data as OperatorDashboardDTO;
  }

  const msg = `${twoArg.error.message || ''} ${twoArg.error.code || ''}`;
  const isSignatureMismatch =
    twoArg.error.code === 'PGRST202' ||
    msg.includes('Could not find the function') ||
    msg.includes('p_include_alerts');

  if (isSignatureMismatch) {
    const oneArg = await supabase.rpc('get_operator_dashboard', {
      p_operator_id: userId,
    });
    if (oneArg.error) throw toRpcError(oneArg.error);
    return oneArg.data as OperatorDashboardDTO;
  }

  throw toRpcError(twoArg.error);
}

export async function fetchSalesDashboard(): Promise<SalesDashboardSummary> {
  const [{ data: rfqs, error: rfqErr }, { count: clientCount }] = await Promise.all([
    supabase
      .from('quote_requests')
      .select('id, status, follow_up_at')
      .is('deleted_at', null),
    supabase
      .from('clients')
      .select('id', { count: 'exact', head: true })
      .is('deleted_at', null),
  ]);
  if (rfqErr) throw toRpcError(rfqErr);

  const now = Date.now();
  let totalActiveRfqs = 0;
  let newRfqs = 0;
  let overdueFollowUps = 0;

  for (const row of rfqs || []) {
    const isClosed = row.status === 'converted' || row.status === 'lost' || row.status === 'spam';
    if (!isClosed) totalActiveRfqs++;
    if (row.status === 'new') newRfqs++;
    if (!isClosed && row.follow_up_at && new Date(row.follow_up_at).getTime() < now) {
      overdueFollowUps++;
    }
  }

  return {
    totalActiveRfqs,
    newRfqs,
    overdueFollowUps,
    totalClients: clientCount || 0,
  };
}

export async function fetchMarketingDashboard(): Promise<MarketingDashboardSummary> {
  const [{ data: models, error: modErr }, { data: enquiries, error: enqErr }] = await Promise.all([
    supabase
      .from('equipment_models')
      .select('id, status')
      .is('deleted_at', null),
    supabase.from('equipment_enquiries').select('id, status'),
  ]);
  if (modErr) throw toRpcError(modErr);
  if (enqErr) throw toRpcError(enqErr);

  return {
    totalModels: (models || []).length,
    publishedModels: (models || []).filter((m: any) => m.status === 'published').length,
    draftModels: (models || []).filter((m: any) => m.status === 'draft').length,
    totalEnquiries: (enquiries || []).length,
    newEnquiries: (enquiries || []).filter((e: any) => e.status === 'new').length,
  };
}

export async function fetchDashboard(role: AnyDashboardRole, userId: string): Promise<DashboardData> {
  switch (role) {
    case 'super_admin':
      return rpc<SuperAdminDashboardDTO>('get_super_admin_dashboard');
    case 'admin':
      return rpc<AdminDashboardDTO>('get_admin_dashboard');
    case 'manager':
      return rpc<ManagerDashboardDTO>('get_manager_dashboard');
    case 'supervisor':
      return rpc<SupervisorDashboardDTO>('get_supervisor_dashboard', { p_supervisor_id: userId });
    case 'hr':
      return rpc<HRDashboardDTO>('get_hr_dashboard');
    case 'sales':
      return fetchSalesDashboard();
    case 'marketing':
      return fetchMarketingDashboard();
    case 'operator':
    default:
      // p_include_alerts=false: the native operator card renders no AlertWidget (Feedback 3),
      // so the server skips building an alert array this surface never displays.
      return fetchOperatorDashboardCompatible(userId);
  }
}

export interface DashboardQueryOptionsArgs {
  role: AnyDashboardRole;
  userId: string | undefined;
  enabled?: boolean;
}

/**
 * Reuse the previous payload only for the SAME role and SAME user, so a role switch or an
 * account switch never paints another role's numbers while the new request is in flight.
 */
function sameRoleAndUser(
  previousQuery: { queryKey?: readonly unknown[] } | undefined,
  role: AnyDashboardRole,
  userId: string | undefined,
) {
  const key = previousQuery?.queryKey;
  if (!key) return false;
  return key[1] === role && key[2] === (userId ?? null);
}

/**
 * Shared useQuery options for the role dashboard.
 */
export function dashboardQueryOptions({ role, userId, enabled = true }: DashboardQueryOptionsArgs) {
  return {
    queryKey: dashboardQueryKey(role, userId),
    queryFn: () => {
      if (!userId) throw new Error('Dashboard requires an authenticated user');
      return fetchDashboard(role, userId);
    },
    enabled: Boolean(userId) && enabled,
    staleTime: DASHBOARD_STALE_MS,
    retry: 1,
    placeholderData: (
      previousData: DashboardData | undefined,
      previousQuery: { queryKey?: readonly unknown[] } | undefined,
    ) => (sameRoleAndUser(previousQuery, role, userId) ? previousData : undefined),
  };
}
