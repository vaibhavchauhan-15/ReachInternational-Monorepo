"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_SEARCH_DEBOUNCE_MS,
  classifyError,
  dedupeAndIndexHybridPool,
  dedupeHybridItems,
  defaultGetHybridId,
  isAbortError,
  normalizeSearchQuery,
  queryPreIndexedHybridSearch,
  type SearchOptions,
} from "@reachinternational/utils";

export interface UseHybridSearchOptions<T> {
  /** Authoritative list of currently loaded items (e.g. initial RSC page). */
  baseItems: readonly T[];
  /** Optional extra cached items (e.g. previously loaded pages) for broader 0ms hits. */
  cachedPool?: readonly T[];
  /** Field extractor used for 0ms in-memory matching across Web & Native. */
  extractSearchFields: (item: T) => (string | number | null | undefined)[];
  /** Stable identifier extractor for deduplicating local pool entries. */
  getId?: (item: T, index: number) => string;
  /** Controlled external/URL search value when initialized from SSR. */
  initialQuery?: string;
  /** Typing-pause delay before server sync fires (default: 250ms). */
  debounceMs?: number;
  /**
   * When true, all records are already in `baseItems` so typing requires zero
   * server fetch (still calls `onDebouncedCommit` if provided for URL sync).
   */
  skipServerWhenComplete?: boolean;
  /** Abortable server search callback (Route Handler GET or fast DAL). */
  fetchServerSearch?: (
    query: string,
    signal: AbortSignal
  ) => Promise<{ items: T[]; totalCount?: number } | readonly T[]>;
  /** Optional callback fired after the typing pause (e.g. lightweight URL sync). */
  onDebouncedCommit?: (query: string) => void;
  /** Optional key representing active non-search filters; changes reset/re-sync. */
  filterKey?: string;
  /** Search matching options (defaults to AND semantics + digit matching). */
  searchOptions?: SearchOptions;
}

export interface UseHybridSearchResult<T> {
  searchQuery: string;
  setSearchQuery: (val: string) => void;
  committedQuery: string;
  displayItems: T[];
  localMatches: T[];
  serverItems: T[] | null;
  serverQuery: string | null;
  serverTotalCount: number | null;
  isSearchActive: boolean;
  isSyncing: boolean;
  isAwaitingServerFirstHit: boolean;
  isShowingServerResults: boolean;
  searchError: string | null;
  retrySearch: () => void;
  flushSearch: (explicitQuery?: string) => void;
  resetSearch: () => void;
  syncExternalQuery: (externalQuery: string) => void;
  mutateItem: (id: string, updater: (prev: T) => T) => void;
  removeItem: (id: string) => void;
}

const EMPTY_POOL: readonly never[] = [];

export function useHybridSearch<T>({
  baseItems,
  cachedPool = EMPTY_POOL,
  extractSearchFields,
  getId = defaultGetHybridId,
  initialQuery = "",
  debounceMs = DEFAULT_SEARCH_DEBOUNCE_MS,
  skipServerWhenComplete = false,
  fetchServerSearch,
  onDebouncedCommit,
  filterKey = "",
  searchOptions,
}: UseHybridSearchOptions<T>): UseHybridSearchResult<T> {
  const [searchQuery, setSearchQueryState] = useState(initialQuery);
  const [committedQuery, setCommittedQuery] = useState(initialQuery);
  // Pair server items with the exact query that produced them so stale snapshots,
  // URL replaceState echoes, or out-of-order responses NEVER mask local search.
  const [serverResult, setServerResult] = useState<{
    query: string;
    items: T[];
    totalCount: number | null;
  } | null>(null);
  const [isServerFetching, setIsServerFetching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const serverItems = serverResult?.items ?? null;
  const serverTotalCount = serverResult?.totalCount ?? null;

  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);
  const lastExternalRef = useRef(initialQuery);
  const lastFilterKeyRef = useRef(filterKey);
  const lastPoolFilterKeyRef = useRef(filterKey);
  const [seenPool, setSeenPool] = useState<T[]>([]);

  // Keep latest callbacks/values in refs updated via effects so inline callers
  // never re-trigger external-sync or filterKey effects.
  const getIdRef = useRef(getId);
  const searchQueryRef = useRef(searchQuery);
  const fetchServerSearchRef = useRef(fetchServerSearch);
  const onDebouncedCommitRef = useRef(onDebouncedCommit);
  const skipServerWhenCompleteRef = useRef(skipServerWhenComplete);

  useEffect(() => {
    getIdRef.current = getId;
  }, [getId]);
  useEffect(() => {
    searchQueryRef.current = searchQuery;
  }, [searchQuery]);
  useEffect(() => {
    fetchServerSearchRef.current = fetchServerSearch;
  }, [fetchServerSearch]);
  useEffect(() => {
    onDebouncedCommitRef.current = onDebouncedCommit;
  }, [onDebouncedCommit]);
  useEffect(() => {
    skipServerWhenCompleteRef.current = skipServerWhenComplete;
  }, [skipServerWhenComplete]);

  // Accumulate seen items (bounded to 1,000 entries) so prior searches enrich 0ms hits;
  // automatically drops stale items whenever `filterKey` changes.
  useEffect(() => {
    const scopeChanged = lastPoolFilterKeyRef.current !== filterKey;
    if (scopeChanged) {
      lastPoolFilterKeyRef.current = filterKey;
    }
    const currentServerItems = serverResult?.items;
    const incoming =
      currentServerItems && currentServerItems.length > 0
        ? [...baseItems, ...currentServerItems]
        : baseItems;
    if (incoming.length === 0 && !scopeChanged) return;
    setSeenPool((prev) => {
      const seed = scopeChanged ? [] : prev;
      if (incoming.length === 0) {
        return seed.length === 0 ? prev : [];
      }
      const readId = getIdRef.current;
      const merged = dedupeHybridItems([incoming, seed], readId);
      const next = merged.length > 1000 ? merged.slice(0, 1000) : merged;
      if (
        !scopeChanged &&
        next.length === prev.length &&
        next.every((item, idx) => Object.is(item, prev[idx]))
      ) {
        return prev;
      }
      return next;
    });
  }, [baseItems, serverResult, filterKey]);

  const cancelPendingWork = useCallback(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      cancelPendingWork();
    };
  }, [cancelPendingWork]);

  const runServerSync = useCallback(
    async (rawQuery: string, opts?: { skipCommit?: boolean }) => {
      const trimmed = rawQuery.trim();
      lastExternalRef.current = trimmed;
      if (!opts?.skipCommit) {
        onDebouncedCommitRef.current?.(rawQuery);
      }

      if (!trimmed) {
        cancelPendingWork();
        setCommittedQuery("");
        setServerResult(null);
        setIsServerFetching(false);
        setSearchError(null);
        return;
      }

      const fetcher = fetchServerSearchRef.current;
      if (skipServerWhenCompleteRef.current || !fetcher) {
        setCommittedQuery(trimmed);
        setServerResult(null);
        setIsServerFetching(false);
        setSearchError(null);
        return;
      }

      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      const controller = new AbortController();
      abortControllerRef.current = controller;
      const reqId = ++requestSeqRef.current;
      setIsServerFetching(true);
      setSearchError(null);

      try {
        const res = await fetcher(trimmed, controller.signal);
        if (controller.signal.aborted || reqId !== requestSeqRef.current) return;

        const rawItems = Array.isArray(res) ? res : ((res as { items: T[] }).items ?? []);
        const items = dedupeHybridItems([rawItems], getIdRef.current);
        const total = Array.isArray(res)
          ? items.length
          : typeof (res as { totalCount?: number }).totalCount === "number"
            ? (res as { totalCount?: number }).totalCount ?? null
            : items.length;

        setServerResult({
          query: trimmed,
          items,
          totalCount: total,
        });
        setCommittedQuery(trimmed);
        setSearchError(null);
      } catch (err: unknown) {
        if (!isAbortError(err, controller.signal) && reqId === requestSeqRef.current) {
          setIsServerFetching(false);
          setSearchError(classifyError(err).message);
        }
      } finally {
        if (!controller.signal.aborted && reqId === requestSeqRef.current) {
          setIsServerFetching(false);
        }
      }
    },
    [cancelPendingWork]
  );

  // Re-sync cleanly if external filterKey changes while search is active
  useEffect(() => {
    if (lastFilterKeyRef.current === filterKey) return;
    lastFilterKeyRef.current = filterKey;
    cancelPendingWork();
    setServerResult(null);
    const currentQuery = searchQueryRef.current;
    if (
      currentQuery.trim() &&
      fetchServerSearchRef.current &&
      !skipServerWhenCompleteRef.current
    ) {
      void runServerSync(currentQuery);
    } else if (!currentQuery.trim()) {
      setIsServerFetching(false);
    }
  }, [filterKey, cancelPendingWork, runServerSync]);

  const setSearchQuery = useCallback(
    (nextVal: string) => {
      searchQueryRef.current = nextVal;
      setSearchQueryState(nextVal);
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }

      const trimmed = nextVal.trim();
      if (!trimmed) {
        cancelPendingWork();
        lastExternalRef.current = "";
        setCommittedQuery("");
        setServerResult(null);
        setIsServerFetching(false);
        setSearchError(null);
        onDebouncedCommitRef.current?.("");
        return;
      }

      debounceTimerRef.current = setTimeout(() => {
        debounceTimerRef.current = null;
        void runServerSync(nextVal);
      }, debounceMs);
    },
    [cancelPendingWork, debounceMs, runServerSync]
  );

  const flushSearch = useCallback(
    (explicitQuery?: string) => {
      const target = explicitQuery !== undefined ? explicitQuery : searchQueryRef.current;
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (explicitQuery !== undefined) {
        searchQueryRef.current = explicitQuery;
        setSearchQueryState(explicitQuery);
      }
      void runServerSync(target);
    },
    [runServerSync]
  );

  const resetSearch = useCallback(() => {
    cancelPendingWork();
    searchQueryRef.current = "";
    setSearchQueryState("");
    setCommittedQuery("");
    setServerResult(null);
    setIsServerFetching(false);
    setSearchError(null);
    lastExternalRef.current = "";
    onDebouncedCommitRef.current?.("");
  }, [cancelPendingWork]);

  const retrySearch = useCallback(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    void runServerSync(searchQueryRef.current);
  }, [runServerSync]);

  const syncExternalQuery = useCallback(
    (externalQuery: string) => {
      const trimmedExternal = externalQuery.trim();
      if (normalizeSearchQuery(trimmedExternal) === normalizeSearchQuery(lastExternalRef.current)) {
        return;
      }
      lastExternalRef.current = trimmedExternal;
      cancelPendingWork();
      searchQueryRef.current = externalQuery;
      setSearchQueryState(externalQuery);
      setCommittedQuery(trimmedExternal);
      setServerResult(null);
      setIsServerFetching(false);
      if (
        trimmedExternal &&
        fetchServerSearchRef.current &&
        !skipServerWhenCompleteRef.current
      ) {
        void runServerSync(externalQuery, { skipCommit: true });
      }
    },
    [cancelPendingWork, runServerSync]
  );

  const mutateItem = useCallback(
    (id: string, updater: (prev: T) => T) => {
      const readId = getIdRef.current;
      const match = (item: T, idx: number) => readId(item, idx) === id;
      setServerResult((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((item, idx) => (match(item, idx) ? updater(item) : item)),
            }
          : prev
      );
      setSeenPool((prev) => prev.map((item, idx) => (match(item, idx) ? updater(item) : item)));
    },
    []
  );

  const removeItem = useCallback((id: string) => {
    const readId = getIdRef.current;
    setServerResult((prev) =>
      prev
        ? {
            ...prev,
            items: prev.items.filter((item, idx) => readId(item, idx) !== id),
            totalCount:
              prev.totalCount !== null ? Math.max(0, prev.totalCount - 1) : null,
          }
        : prev
    );
    setSeenPool((prev) => prev.filter((item, idx) => readId(item, idx) !== id));
  }, []);

  const mergedPool = useMemo(() => {
    if (cachedPool.length === 0) return seenPool;
    return dedupeHybridItems([cachedPool, seenPool], getId);
  }, [cachedPool, seenPool, getId]);

  // Pre-build search index ONCE when data pools change so keystrokes scan blobs with zero allocations
  const indexedPool = useMemo(
    () =>
      dedupeAndIndexHybridPool({
        baseItems,
        cachedPool: mergedPool,
        serverItems,
        extractSearchFields,
        getId,
      }),
    [baseItems, mergedPool, serverItems, extractSearchFields, getId]
  );

  const hybrid = useMemo(
    () =>
      queryPreIndexedHybridSearch({
        localQuery: searchQuery,
        committedQuery,
        baseItems,
        indexedPool,
        serverItems,
        serverQuery: serverResult ? serverResult.query : null,
        getId,
        searchOptions,
      }),
    [
      searchQuery,
      committedQuery,
      baseItems,
      indexedPool,
      serverItems,
      serverResult,
      getId,
      searchOptions,
    ]
  );

  const isTypingPendingSync =
    hybrid.isSearchActive &&
    !skipServerWhenComplete &&
    Boolean(fetchServerSearch || onDebouncedCommit) &&
    normalizeSearchQuery(searchQuery) !== normalizeSearchQuery(committedQuery);

  // Only show spinner in toolbar while an actual network request is in flight (zero keystroke flicker)
  const isSyncing = isServerFetching;
  const isAwaitingServerFirstHit =
    hybrid.isSearchActive &&
    hybrid.displayItems.length === 0 &&
    (isServerFetching || isTypingPendingSync);

  return {
    searchQuery,
    setSearchQuery,
    committedQuery,
    displayItems: hybrid.displayItems,
    localMatches: hybrid.localMatches,
    serverItems,
    serverQuery: serverResult?.query ?? null,
    serverTotalCount,
    isSearchActive: hybrid.isSearchActive,
    isSyncing,
    isAwaitingServerFirstHit,
    isShowingServerResults: hybrid.isShowingServerResults,
    searchError,
    retrySearch,
    flushSearch,
    resetSearch,
    syncExternalQuery,
    mutateItem,
    removeItem,
  };
}
