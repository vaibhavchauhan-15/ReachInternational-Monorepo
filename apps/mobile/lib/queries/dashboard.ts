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
 * Freshness budget for the role dashboard: 30 s.
 *
 * Matches the web dashboard's 30 s unstable_cache revalidate window while keeping native
 * responsive via foreground cooldown recovery and immediate mutation/sync invalidation.
 */
export const DASHBOARD_STALE_MS = 30_000;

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

let operatorRpcSupportsAlertsParam: boolean | null = null;

async function fetchOperatorDashboardCompatible(userId: string): Promise<OperatorDashboardDTO> {
  if (operatorRpcSupportsAlertsParam === false) {
    const oneArg = await supabase.rpc('get_operator_dashboard', {
      p_operator_id: userId,
    });
    if (oneArg.error) throw toRpcError(oneArg.error);
    return oneArg.data as OperatorDashboardDTO;
  }

  // Dev DB (migration 264+) supports 2 args (p_operator_id, p_include_alerts); Prod DB has 1 arg.
  const twoArg = await supabase.rpc('get_operator_dashboard', {
    p_operator_id: userId,
    p_include_alerts: false,
  });
  if (!twoArg.error) {
    operatorRpcSupportsAlertsParam = true;
    return twoArg.data as OperatorDashboardDTO;
  }

  const msg = `${twoArg.error.message || ''} ${twoArg.error.code || ''}`;
  const isSignatureMismatch =
    twoArg.error.code === 'PGRST202' ||
    msg.includes('Could not find the function') ||
    msg.includes('p_include_alerts');

  if (isSignatureMismatch) {
    operatorRpcSupportsAlertsParam = false;
    const oneArg = await supabase.rpc('get_operator_dashboard', {
      p_operator_id: userId,
    });
    if (oneArg.error) throw toRpcError(oneArg.error);
    return oneArg.data as OperatorDashboardDTO;
  }

  throw toRpcError(twoArg.error);
}

export async function fetchSalesDashboard(): Promise<SalesDashboardSummary> {
  const nowIso = new Date().toISOString();
  const [
    { count: activeCount, error: activeErr },
    { count: newCount, error: newErr },
    { count: overdueCount, error: overdueErr },
    { count: clientCount, error: clientErr },
  ] = await Promise.all([
    supabase
      .from('quote_requests')
      .select('id', { count: 'exact', head: true })
      .is('deleted_at', null)
      .not('status', 'in', '(converted,lost,spam)'),
    supabase
      .from('quote_requests')
      .select('id', { count: 'exact', head: true })
      .is('deleted_at', null)
      .eq('status', 'new'),
    supabase
      .from('quote_requests')
      .select('id', { count: 'exact', head: true })
      .is('deleted_at', null)
      .not('status', 'in', '(converted,lost,spam)')
      .lt('follow_up_at', nowIso),
    supabase
      .from('clients')
      .select('id', { count: 'exact', head: true })
      .is('deleted_at', null),
  ]);

  if (activeErr) throw toRpcError(activeErr);
  if (newErr) throw toRpcError(newErr);
  if (overdueErr) throw toRpcError(overdueErr);
  if (clientErr) throw toRpcError(clientErr);

  return {
    totalActiveRfqs: activeCount || 0,
    newRfqs: newCount || 0,
    overdueFollowUps: overdueCount || 0,
    totalClients: clientCount || 0,
  };
}

export async function fetchMarketingDashboard(): Promise<MarketingDashboardSummary> {
  const [
    { count: totalModels, error: totalModErr },
    { count: publishedModels, error: pubModErr },
    { count: draftModels, error: draftModErr },
    { count: totalEnquiries, error: totalEnqErr },
    { count: newEnquiries, error: newEnqErr },
  ] = await Promise.all([
    supabase
      .from('equipment_models')
      .select('id', { count: 'exact', head: true })
      .is('deleted_at', null),
    supabase
      .from('equipment_models')
      .select('id', { count: 'exact', head: true })
      .is('deleted_at', null)
      .eq('status', 'published'),
    supabase
      .from('equipment_models')
      .select('id', { count: 'exact', head: true })
      .is('deleted_at', null)
      .eq('status', 'draft'),
    supabase.from('equipment_enquiries').select('id', { count: 'exact', head: true }),
    supabase
      .from('equipment_enquiries')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'new'),
  ]);

  if (totalModErr) throw toRpcError(totalModErr);
  if (pubModErr) throw toRpcError(pubModErr);
  if (draftModErr) throw toRpcError(draftModErr);
  if (totalEnqErr) throw toRpcError(totalEnqErr);
  if (newEnqErr) throw toRpcError(newEnqErr);

  return {
    totalModels: totalModels || 0,
    publishedModels: publishedModels || 0,
    draftModels: draftModels || 0,
    totalEnquiries: totalEnquiries || 0,
    newEnquiries: newEnquiries || 0,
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
