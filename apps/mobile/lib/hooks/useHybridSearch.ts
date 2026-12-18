/**
 * ReachInternational Mobile — Canonical Hybrid Search Hook
 *
 * Parity partner of `apps/web/lib/hooks/useHybridSearch.ts`:
 * - 0 ms in-memory filtering via `@reachinternational/utils` (`mergeHybridSearchDisplay`)
 * - Seamless transition to authoritative TanStack Query server results after typing pause
 * - Zero blank flashes when cached/loaded items already match the query
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  dedupeAndIndexHybridPool,
  dedupeHybridItems,
  defaultGetHybridId,
  normalizeSearchQuery,
  queryPreIndexedHybridSearch,
  type SearchOptions,
} from '@reachinternational/utils';

export interface UseHybridSearchOptions<T> {
  /** Live uncontrolled/controlled text in the FilterToolbar input (0ms updates). */
  searchQuery: string;
  /** Committed/debounced query matching the current server/TanStack query response. */
  committedQuery: string;
  /** Unfiltered base rows or loaded rows currently cached on device. */
  baseItems: readonly T[];
  /** Optional extra cached rows (e.g. last unfiltered pages) for offline/0ms hits. */
  cachedPool?: readonly T[];
  /** Server rows belonging to `committedQuery`, if distinct from `baseItems`. */
  serverItems?: readonly T[] | null;
  /**
   * Exact search query string that produced `serverItems` (e.g. `data.pages[0].searchQuery`).
   * Prevents TanStack Query `placeholderData: keepPreviousData` from flashing unfiltered rows
   * while a new debounced query fetch is in flight.
   */
  serverQuery?: string | null;
  /** TanStack Query `isPlaceholderData` flag; keeps 0ms local search active while true. */
  isPlaceholderData?: boolean;
  /** True when the remote TanStack Query for `committedQuery` is currently fetching. */
  isFetching?: boolean;
  /** Field extractor matching Web parity. */
  extractSearchFields: (item: T) => (string | number | null | undefined)[];
  /** Stable identifier resolver. */
  getId?: (item: T, index: number) => string;
  /** Optional search matching options. */
  searchOptions?: SearchOptions;
  /** Optional filter/scope key; resets the internal seen-items cache when changed. */
  filterKey?: string;
}

export interface UseHybridSearchResult<T> {
  displayItems: T[];
  localMatches: T[];
  isSearchActive: boolean;
  isShowingServerResults: boolean;
  isSyncing: boolean;
  isAwaitingServerFirstHit: boolean;
}

const EMPTY_POOL: readonly never[] = [];
const MAX_SEEN_POOL_SIZE = 1000;

export function useHybridSearch<T>({
  searchQuery,
  committedQuery,
  baseItems,
  cachedPool = EMPTY_POOL,
  serverItems = null,
  serverQuery,
  isPlaceholderData = false,
  isFetching = false,
  extractSearchFields,
  getId = defaultGetHybridId,
  searchOptions,
  filterKey = '__default__',
}: UseHybridSearchOptions<T>): UseHybridSearchResult<T> {
  const getIdRef = useRef(getId);
  useEffect(() => {
    getIdRef.current = getId;
  }, [getId]);

  const readId = useCallback(
    (item: T, index: number) => getIdRef.current(item, index),
    []
  );

  const [poolState, setPoolState] = useState<{
    filterKey: string;
    items: readonly T[];
  }>(() => ({
    filterKey,
    items: EMPTY_POOL,
  }));

  const lastCommittedPoolRef = useRef<{
    filterKey: string;
    items: readonly T[];
  }>({
    filterKey,
    items: EMPTY_POOL,
  });

  useEffect(() => {
    const prev = lastCommittedPoolRef.current;
    const hasBase = baseItems.length > 0;
    const hasServer = Boolean(serverItems && serverItems.length > 0);

    if (!hasBase && !hasServer) {
      if (prev.filterKey === filterKey) {
        return;
      }
      const resetState = { filterKey, items: EMPTY_POOL };
      lastCommittedPoolRef.current = resetState;
      setPoolState((cur) =>
        cur.filterKey === filterKey && cur.items.length === 0 ? cur : resetState
      );
      return;
    }

    const scopeChanged = prev.filterKey !== filterKey;
    const seed = scopeChanged ? EMPTY_POOL : prev.items;
    const merged = dedupeHybridItems([baseItems, serverItems, seed], readId);
    const nextItems =
      merged.length > MAX_SEEN_POOL_SIZE
        ? merged.slice(0, MAX_SEEN_POOL_SIZE)
        : merged;

    if (
      !scopeChanged &&
      nextItems.length === prev.items.length &&
      nextItems.every((item, idx) => Object.is(item, prev.items[idx]))
    ) {
      return;
    }

    const nextState = { filterKey, items: nextItems };
    lastCommittedPoolRef.current = nextState;
    setPoolState((cur) => {
      if (
        cur.filterKey === filterKey &&
        nextItems.length === cur.items.length &&
        nextItems.every((item, idx) => Object.is(item, cur.items[idx]))
      ) {
        return cur;
      }
      return nextState;
    });
  }, [baseItems, serverItems, filterKey, readId]);

  const activeSeenPool =
    poolState.filterKey === filterKey ? poolState.items : EMPTY_POOL;

  const effectiveCachedPool = useMemo(
    () =>
      cachedPool.length === 0
        ? activeSeenPool
        : dedupeHybridItems([activeSeenPool, cachedPool], readId),
    [activeSeenPool, cachedPool, readId]
  );

  // Pre-build search index ONCE per pool update so keystrokes scan blobs with zero allocations
  const indexedPool = useMemo(
    () =>
      dedupeAndIndexHybridPool({
        baseItems,
        cachedPool: effectiveCachedPool,
        serverItems,
        extractSearchFields,
        getId: readId,
      }),
    [baseItems, effectiveCachedPool, serverItems, extractSearchFields, readId]
  );

  // When callers don't track `serverQuery` explicitly, hold off switching to `serverItems`
  // while React Query is still fetching or displaying `placeholderData`.
  const isServerDataFresh =
    !isPlaceholderData && (serverQuery !== undefined ? true : !isFetching);

  const hybrid = useMemo(
    () =>
      queryPreIndexedHybridSearch({
        localQuery: searchQuery,
        committedQuery,
        baseItems,
        indexedPool,
        serverItems,
        serverQuery,
        isServerDataFresh,
        getId: readId,
        searchOptions,
      }),
    [
      searchQuery,
      committedQuery,
      baseItems,
      indexedPool,
      serverItems,
      serverQuery,
      isServerDataFresh,
      readId,
      searchOptions,
    ]
  );

  const isWaitingForDebounce =
    hybrid.isSearchActive &&
    normalizeSearchQuery(searchQuery) !== normalizeSearchQuery(committedQuery);
  const isSyncing = hybrid.isSearchActive && (isFetching || isWaitingForDebounce);
  const isAwaitingServerFirstHit =
    hybrid.isSearchActive && hybrid.displayItems.length === 0 && isSyncing;

  return {
    displayItems: hybrid.displayItems,
    localMatches: hybrid.localMatches,
    isSearchActive: hybrid.isSearchActive,
    isShowingServerResults: hybrid.isShowingServerResults,
    isSyncing,
    isAwaitingServerFirstHit,
  };
}
