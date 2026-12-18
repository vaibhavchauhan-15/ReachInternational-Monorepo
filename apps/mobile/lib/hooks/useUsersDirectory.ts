/**
 * Users directory data layer - ONE round trip per paint and ONE per mutation.
 *
 * Before: the screen opened with ~12 PostgREST calls (summary RPC, supervisors, approvals,
 * four sequential supervisor-scope lookups, the page query with an exact count, then three
 * hydration follow-ups per page) and each mutation fanned out into several invalidations.
 *
 * Now: `public.get_users_directory(...)` returns the page slice, the filtered total, the
 * directory KPIs and the supervisor filter options in a single SECURITY INVOKER call, so RLS
 * stays the only authorization boundary (a supervisor still only ever sees the operators
 * they oversee). Search tokenisation, sort whitelist and page-size clamping live in the RPC,
 * mirroring apps/web/lib/data/users/user-list.ts.
 */

import { useCallback, useMemo } from 'react';
import { useInfiniteQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';

const EMPTY_USER_ROWS: never[] = [];
const EMPTY_USER_SUPERVISORS: never[] = [];
import { supabase } from '../supabase';
import type { UserRecord } from '../../components/users/UserDetailModal';

export const USERS_DIRECTORY_PAGE_SIZE = 10;
export const USERS_DIRECTORY_STALE_TIME = 30_000;
export const USERS_DIRECTORY_MAX_EXPORT_ROWS = 2000;

/** A directory row: the list projection only. No Aadhaar, licence or salary values. */
export interface UserDirectoryRow extends UserRecord {
  has_aadhaar?: boolean;
  has_license?: boolean;
  supervisor_name?: string | null;
  complete_profile?: boolean | null;
  created_at?: string;
  updated_at?: string;
}

export interface UserDirectorySummary {
  total: number;
  active: number;
  operators: number;
  new_registrations: number;
}

export interface UserDirectorySupervisor {
  id: string;
  full_name: string;
  email?: string | null;
}

export interface UserDirectoryFilters {
  search: string;
  role: string;
  status: string;
  state: string;
  supervisorId: string | null;
  kyc: string;
  dateRange: string;
  sort: string;
}

export interface UserDirectoryPage {
  rows: UserDirectoryRow[];
  total: number;
  page: number;
  pageSize: number;
  summary: UserDirectorySummary | null;
  supervisors: UserDirectorySupervisor[];
  searchQuery?: string;
}

export const DEFAULT_USER_DIRECTORY_FILTERS: UserDirectoryFilters = {
  search: '',
  role: 'all',
  status: 'all',
  state: 'all',
  supervisorId: null,
  kyc: 'all',
  dateRange: 'all',
  sort: 'newest',
};

const ROLES_WITH_DIRECTORY_ACCESS = ['super_admin', 'admin', 'manager', 'hr', 'supervisor'] as const;

/** Single gate reused by the screen and every query below (no `|| 'super_admin'` fallbacks). */
export function canAccessUsersDirectory(role?: string | null): boolean {
  const normalized = (role || '').toLowerCase().trim();
  return (ROLES_WITH_DIRECTORY_ACCESS as readonly string[]).includes(normalized);
}

export function usersDirectoryQueryKey(filters: UserDirectoryFilters) {
  return ['users', 'directory', filters] as const;
}

function normalizeArgs(filters: UserDirectoryFilters, page: number, pageSize: number) {
  const search = filters.search.trim();
  return {
    p_search: search.length > 0 ? search : null,
    p_role: filters.role || 'all',
    p_status: filters.status || 'all',
    p_state: filters.state || 'all',
    p_supervisor_id: filters.supervisorId || null,
    p_kyc: filters.kyc || 'all',
    p_date_range: filters.dateRange || 'all',
    p_sort: filters.sort || 'newest',
    p_page: page,
    p_page_size: pageSize,
  };
}

function toPage(raw: any, fallbackPage: number, pageSize: number, searchQuery = ''): UserDirectoryPage {
  return {
    rows: Array.isArray(raw?.rows) ? (raw.rows as UserDirectoryRow[]) : [],
    total: Number(raw?.total ?? 0),
    page: Number(raw?.page ?? fallbackPage),
    pageSize: Number(raw?.page_size ?? pageSize),
    summary: (raw?.summary as UserDirectorySummary | undefined) ?? null,
    supervisors: Array.isArray(raw?.supervisors) ? (raw.supervisors as UserDirectorySupervisor[]) : [],
    searchQuery,
  };
}

interface UseUsersDirectoryOptions {
  filters: UserDirectoryFilters;
  role?: string | null;
  enabled?: boolean;
  pageSize?: number;
}

export function useUsersDirectory({
  filters,
  role,
  enabled = true,
  pageSize = USERS_DIRECTORY_PAGE_SIZE,
}: UseUsersDirectoryOptions) {
  const queryClient = useQueryClient();

  const query = useInfiniteQuery({
    queryKey: usersDirectoryQueryKey(filters),
    enabled: enabled && canAccessUsersDirectory(role),
    staleTime: USERS_DIRECTORY_STALE_TIME,
    gcTime: 5 * 60_000,
    // Keep the previous page visible while new filters settle: the list never blanks.
    placeholderData: keepPreviousData,
    initialPageParam: 1,
    queryFn: async ({ pageParam, signal }) => {
      const page = Number(pageParam) || 1;
      const metaKey = ['users', 'directory-meta'] as const;
      const metaState = queryClient.getQueryState(metaKey);
      const cachedMeta = queryClient.getQueryData<{
        summary: UserDirectorySummary | null;
        supervisors: UserDirectorySupervisor[];
      }>(metaKey);
      const hasFreshMeta =
        Boolean(cachedMeta) &&
        metaState?.isInvalidated === false &&
        Date.now() - (metaState.dataUpdatedAt || 0) < USERS_DIRECTORY_STALE_TIME;
      const includeMeta = page === 1 && !hasFreshMeta;

      const { data, error } = await supabase
        .rpc('get_users_directory', {
          ...normalizeArgs(filters, page, pageSize),
          p_include_meta: includeMeta,
        })
        .abortSignal(signal);
      if (error) throw error;

      const parsed = toPage(data, page, pageSize, filters.search.trim());
      if (includeMeta && (parsed.summary || parsed.supervisors.length > 0)) {
        queryClient.setQueryData(metaKey, {
          summary: parsed.summary,
          supervisors: parsed.supervisors,
        });
      } else if (page === 1 && cachedMeta) {
        parsed.summary = parsed.summary ?? cachedMeta.summary;
        if (parsed.supervisors.length === 0 && cachedMeta.supervisors.length > 0) {
          parsed.supervisors = cachedMeta.supervisors;
        }
      }
      return parsed;
    },
    getNextPageParam: (lastPage) =>
      lastPage.page * lastPage.pageSize < lastPage.total ? lastPage.page + 1 : undefined,
  });

  const pages = query.data?.pages;
  const rows = useMemo<UserDirectoryRow[]>(
    () => (pages ? pages.flatMap((page) => page.rows) : EMPTY_USER_ROWS),
    [pages]
  );
  const firstPage = pages?.[0];

  return {
    ...query,
    rows,
    total: firstPage?.total ?? 0,
    summary: firstPage?.summary ?? null,
    supervisors: firstPage?.supervisors ?? EMPTY_USER_SUPERVISORS,
    resolvedSearchQuery: firstPage?.searchQuery ?? '',
  };
}

/** ONE invalidation channel for every user mutation (no per-mutation fan-out). */
export function useInvalidateUsersDirectory() {
  const queryClient = useQueryClient();
  return useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    return queryClient.invalidateQueries({ queryKey: ['users'] });
  }, [queryClient]);
}

/**
 * Shared export read: reuses the exact same RPC, filters, sort and RLS scope as the list, so
 * the exported rows can never disagree with what the directory shows. Uses large 200-row
 * batches with `p_include_meta = false` to minimize sequential round trips.
 */
export async function fetchUsersForExport(
  filters: UserDirectoryFilters,
  maxRows: number = USERS_DIRECTORY_MAX_EXPORT_ROWS
): Promise<UserDirectoryRow[]> {
  const pageSize = 200;
  const rows: UserDirectoryRow[] = [];
  let page = 1;

  while (rows.length < maxRows) {
    const { data, error } = await supabase.rpc('get_users_directory', {
      ...normalizeArgs(filters, page, pageSize),
      p_include_meta: false,
    });
    if (error) throw error;
    const parsed = toPage(data, page, pageSize);
    if (parsed.rows.length === 0) break;
    rows.push(...parsed.rows);
    if (page * pageSize >= parsed.total) break;
    page += 1;
  }

  return rows.slice(0, maxRows);
}
