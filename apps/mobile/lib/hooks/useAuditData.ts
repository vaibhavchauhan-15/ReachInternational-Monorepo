import { useQuery, useInfiniteQuery, keepPreviousData } from '@tanstack/react-query';
import { buildSmartSearchTokenClauses, sanitizeSearchInput } from '@reachinternational/utils';
import { supabase } from '../supabase';

export type AuditTab =
  | 'all'
  | 'machine'
  | 'assignments'
  | 'rentals'
  | 'employees'
  | 'auth'
  | 'documents'
  | 'others';

export interface AuditTabCounts {
  all: number;
  machine: number;
  assignments: number;
  rentals: number;
  employees: number;
  auth: number;
  documents: number;
  others: number;
}

export interface AuditLogItem {
  id: string;
  user_id: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  entity_name: string | null;
  category: string | null;
  severity: string | null;
  actor_name: string | null;
  actor_role: string | null;
  ip_address: string | null;
  metadata: Record<string, unknown> | null;
  details: Record<string, unknown> | null;
  before_state: Record<string, unknown> | null;
  after_state: Record<string, unknown> | null;
  created_at: string;
}

const AUDIT_LOG_COLUMNS = `
  id,
  user_id,
  action,
  entity_type,
  entity_id,
  entity_name,
  category,
  severity,
  actor_name,
  actor_role,
  ip_address,
  metadata,
  details,
  before_state,
  after_state,
  created_at
`;

const PAGE_SIZE = 25;

export const EMPTY_AUDIT_TAB_COUNTS: AuditTabCounts = {
  all: 0,
  machine: 0,
  assignments: 0,
  rentals: 0,
  employees: 0,
  auth: 0,
  documents: 0,
  others: 0,
};

function sanitizeSearch(input: string): string {
  return sanitizeSearchInput(input);
}

function applyTabFilter(query: any, tab: AuditTab) {
  switch (tab) {
    case 'machine':
      return query
        .or('action.like.machine.%,category.eq.machine')
        .not('action', 'in', '(machine.assigned_to_client,machine.removed_from_client)');
    case 'assignments':
      return query.or('action.like.assignment.%,action.like.operator.%,category.eq.assignment');
    case 'rentals':
      return query.or(
        'action.eq.machine.assigned_to_client,action.eq.machine.removed_from_client,action.like.rental.%,action.like.client.%,category.eq.rental,category.eq.client'
      );
    case 'employees':
      return query
        .or('action.like.employee.%,action.like.user.%,category.eq.employee')
        .neq('action', 'user.signup');
    case 'auth':
      return query.or('action.like.auth.%,action.eq.user.signup,category.eq.auth');
    case 'documents':
      return query.or(
        'action.like.document.%,action.eq.aadhaar.reveal,action.eq.bank_account.reveal,category.eq.document,category.eq.documents'
      );
    case 'others':
      return query
        .not('action', 'like', 'machine.%')
        .not('action', 'like', 'assignment.%')
        .not('action', 'like', 'operator.%')
        .not('action', 'like', 'rental.%')
        .not('action', 'like', 'client.%')
        .not('action', 'like', 'employee.%')
        .not('action', 'like', 'user.%')
        .not('action', 'like', 'auth.%')
        .not('action', 'like', 'document.%')
        .not('action', 'in', '(aadhaar.reveal,bank_account.reveal)')
        .not(
          'category',
          'in',
          '(machine,assignment,rental,client,employee,auth,document,documents)'
        );
    case 'all':
    default:
      return query;
  }
}

export function useAuditTabCounts(enabled: boolean) {
  return useQuery<AuditTabCounts>({
    queryKey: ['audit', 'counts'],
    enabled,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const rpcRes = await supabase.rpc('get_audit_tab_counts');
      if (!rpcRes.error && rpcRes.data) {
        const d = rpcRes.data as Record<string, unknown>;
        return {
          all: Number(d.all ?? 0),
          machine: Number(d.machine ?? 0),
          assignments: Number(d.assignments ?? 0),
          rentals: Number(d.rentals ?? 0),
          employees: Number(d.employees ?? 0),
          auth: Number(d.auth ?? 0),
          documents: Number(d.documents ?? 0),
          others: Number(d.others ?? 0),
        };
      }

      // Compatibility fallback if get_audit_tab_counts isn't deployed in target env
      const { count } = await supabase
        .from('audit_logs')
        .select('id', { count: 'exact', head: true });
      return {
        ...EMPTY_AUDIT_TAB_COUNTS,
        all: count ?? 0,
      };
    },
  });
}

export type AuditDateRange = 'all' | 'today' | '7days' | '30days';
export type AuditSortOrder = 'newest' | 'oldest';

export interface AuditListParams {
  tab: AuditTab;
  search: string;
  severity: string;
  actorRole: string;
  dateRange?: AuditDateRange;
  sortOrder?: AuditSortOrder;
  enabled: boolean;
}

export interface AuditPageResult {
  items: AuditLogItem[];
  total: number;
  hasMore: boolean;
  searchQuery?: string;
}

export function useAuditLogsInfinite({
  tab,
  search,
  severity,
  actorRole,
  dateRange = 'all',
  sortOrder = 'newest',
  enabled,
}: AuditListParams) {
  const cleanSearch = sanitizeSearch(search);

  return useInfiniteQuery<AuditPageResult>({
    queryKey: ['audit', 'list', { tab, search: cleanSearch, severity, actorRole, dateRange, sortOrder }],
    enabled,
    initialPageParam: 1,
    staleTime: 20_000,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
    getNextPageParam: (lastPage, allPages) =>
      lastPage.hasMore ? allPages.length + 1 : undefined,
    queryFn: async ({ pageParam = 1, signal }): Promise<AuditPageResult> => {
      const page = typeof pageParam === 'number' ? pageParam : 1;
      const from = (page - 1) * PAGE_SIZE;
      const to = from + PAGE_SIZE - 1;

      let query = supabase
        .from('audit_logs')
        .select(AUDIT_LOG_COLUMNS, { count: 'exact' })
        .abortSignal(signal);

      query = applyTabFilter(query, tab);

      if (severity && severity !== 'all') {
        query = query.eq('severity', severity);
      }

      if (actorRole && actorRole !== 'all') {
        query = query.eq('actor_role', actorRole);
      }

      if (dateRange && dateRange !== 'all') {
        const now = new Date();
        let cutoff: Date | null = null;
        if (dateRange === 'today') {
          cutoff = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        } else if (dateRange === '7days') {
          cutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        } else if (dateRange === '30days') {
          cutoff = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        }
        if (cutoff) {
          query = query.gte('created_at', cutoff.toISOString());
        }
      }

      if (cleanSearch) {
        const clauses = buildSmartSearchTokenClauses(
          cleanSearch,
          ['action', 'actor_name', 'entity_name', 'entity_type', 'entity_id', 'ip_address'],
          { prefixColumns: ['action', 'actor_name', 'entity_name'] }
        );
        for (const clause of clauses) {
          query = query.or(clause);
        }
      }

      const ascending = sortOrder === 'oldest';
      const { data, count, error } = await query
        .order('created_at', { ascending })
        .order('id', { ascending })
        .range(from, to);

      if (error) {
        throw new Error(error.message || 'Failed to load audit logs');
      }

      const items = (data || []) as AuditLogItem[];
      const total = count ?? items.length;
      return {
        items,
        total,
        hasMore: from + items.length < total,
        searchQuery: cleanSearch,
      };
    },
  });
}

export function useAuditDetail(id?: string, enabled: boolean = true) {
  return useQuery<AuditLogItem | null>({
    queryKey: ['audit', 'detail', id ?? null],
    enabled: enabled && Boolean(id),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      if (!id) return null;
      const { data, error } = await supabase
        .from('audit_logs')
        .select(AUDIT_LOG_COLUMNS)
        .eq('id', id)
        .abortSignal(signal)
        .maybeSingle();

      if (error) throw new Error(error.message || 'Failed to load audit record');
      return (data as AuditLogItem | null) ?? null;
    },
  });
}
