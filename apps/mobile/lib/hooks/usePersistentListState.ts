import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

export interface PersistentListState<TFilters extends Record<string, any>> {
  search: string;
  sort: string;
  order: 'asc' | 'desc';
  filters: TFilters;
}

export interface UsePersistentListStateConfig<TFilters extends Record<string, any>> {
  storageKey: string;
  defaultSearch?: string;
  defaultSort?: string;
  defaultOrder?: 'asc' | 'desc';
  defaultFilters: TFilters;
  debounceMs?: number;
  persistDebounceMs?: number;
  onStateHydrated?: (state: PersistentListState<TFilters>) => void;
}

export interface UsePersistentListStateReturn<TFilters extends Record<string, any>> {
  search: string;
  inputValue: string;
  page: number;
  sort: string;
  order: 'asc' | 'desc';
  filters: TFilters;
  isHydrated: boolean;
  isDebouncing: boolean;
  activeFilterCount: number;
  setSearch: (term: string, immediate?: boolean) => void;
  setPage: (page: number | ((prev: number) => number)) => void;
  setFilter: <K extends keyof TFilters>(key: K, value: TFilters[K] | ((prev: TFilters[K]) => TFilters[K])) => void;
  setFilters: (updates: Partial<TFilters>) => void;
  setSorting: (sort: string, order?: 'asc' | 'desc') => void;
  resetFilters: () => void;
}

/**
 * Reusable Mobile Standard Hook: Persists Search, Filters, and Sorting in AsyncStorage
 * while strictly resetting pagination back to Page 1 on initial screen mounts.
 *
 * Implements ReachInternational Cross-Platform State Protocol:
 * - Fluid local text input state (inputValue)
 * - 280ms debounced query dispatch
 * - 600ms trailing debounced storage write (never one write per keystroke)
 * - Identical payloads are never rewritten
 * - isHydrated lets callers gate server queries so the screen paints once
 *   (no default-filter fetch followed by a restored-filter fetch)
 */
/**
 * In-memory synchronous cache keyed by `storageKey` so returning to any list/directory
 * screen (`machines`, `users`, `clients`, `attendance`, `payroll`) hydrates instantaneously
 * on frame 0 without waiting for an AsyncStorage round-trip or triggering a double fetch.
 */
const hydratedListStateCache = new Map<string, PersistentListState<any>>();

export function usePersistentListState<TFilters extends Record<string, any>>(
  config: UsePersistentListStateConfig<TFilters>
): UsePersistentListStateReturn<TFilters> {
  const {
    storageKey,
    defaultSearch = '',
    defaultSort = '',
    defaultOrder = 'asc',
    defaultFilters,
    debounceMs = 280,
    persistDebounceMs = 600,
    onStateHydrated,
  } = config;

  const cachedState = hydratedListStateCache.get(storageKey) as PersistentListState<TFilters> | undefined;

  const [inputValue, setInputValue] = useState(() => cachedState?.search ?? defaultSearch);
  const [search, setSearchState] = useState(() => cachedState?.search ?? defaultSearch);
  const [page, setPageState] = useState(1);
  const [sort, setSortState] = useState(() => cachedState?.sort ?? defaultSort);
  const [order, setOrderState] = useState<'asc' | 'desc'>(() => cachedState?.order ?? defaultOrder);
  const [filters, setFiltersState] = useState<TFilters>(() =>
    cachedState ? { ...defaultFilters, ...cachedState.filters } : defaultFilters
  );
  const [isHydrated, setIsHydrated] = useState(() => Boolean(cachedState));
  const [isDebouncing, setIsDebouncing] = useState(false);

  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const persistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPersistedRef = useRef<string | null>(null);
  const hasHydratedRef = useRef(Boolean(cachedState));

  const defaultFiltersRef = useRef(defaultFilters);
  defaultFiltersRef.current = defaultFilters;
  const defaultSearchRef = useRef(defaultSearch);
  defaultSearchRef.current = defaultSearch;
  const defaultSortRef = useRef(defaultSort);
  defaultSortRef.current = defaultSort;
  const defaultOrderRef = useRef(defaultOrder);
  defaultOrderRef.current = defaultOrder;

  const onHydratedRef = useRef(onStateHydrated);
  onHydratedRef.current = onStateHydrated;

  const stateRef = useRef({ search, sort, order, filters });
  stateRef.current = { search, sort, order, filters };

  /**
   * Trailing-debounced persistence. Updates in-memory cache immediately for instant
   * tab revisits and collapses disk writes cleanly.
   */
  const schedulePersist = useCallback(
    (payload: { search: string; sort: string; order: 'asc' | 'desc'; filters: TFilters }) => {
      hydratedListStateCache.set(storageKey, payload);
      if (persistTimerRef.current) clearTimeout(persistTimerRef.current);
      persistTimerRef.current = setTimeout(() => {
        persistTimerRef.current = null;
        const serialized = JSON.stringify(payload);
        if (serialized === lastPersistedRef.current) return;
        lastPersistedRef.current = serialized;
        AsyncStorage.setItem(storageKey, serialized).catch((err) => {
          console.warn(`[usePersistentListState] Failed to persist ${storageKey}:`, err);
        });
      }, persistDebounceMs);
    },
    [storageKey, persistDebounceMs]
  );

  // 1. Restore persisted state from AsyncStorage only when not already warmed in memory cache
  useEffect(() => {
    let isMounted = true;

    async function hydrateState() {
      try {
        const stored = await AsyncStorage.getItem(storageKey);
        if (stored && isMounted) {
          const parsed = JSON.parse(stored);
          const restoredSearch = typeof parsed.search === 'string' ? parsed.search : defaultSearchRef.current;
          const restoredSort = typeof parsed.sort === 'string' ? parsed.sort : defaultSortRef.current;
          const restoredOrder = parsed.order === 'desc' ? 'desc' : (defaultOrderRef.current as 'asc' | 'desc');
          const restoredFilters = {
            ...defaultFiltersRef.current,
            ...(parsed.filters || {}),
          };

          const restoredPayload: PersistentListState<TFilters> = {
            search: restoredSearch,
            sort: restoredSort,
            order: restoredOrder,
            filters: restoredFilters,
          };
          hydratedListStateCache.set(storageKey, restoredPayload);
          lastPersistedRef.current = stored;
          setInputValue(restoredSearch);
          setSearchState(restoredSearch);
          setSortState(restoredSort);
          setOrderState(restoredOrder);
          setFiltersState(restoredFilters);
          setPageState(1); // Explicit rule: Reset pagination to Page 1 on screen mount

          if (onHydratedRef.current) {
            onHydratedRef.current(restoredPayload);
          }
        }
      } catch (err) {
        console.warn(`[usePersistentListState] Failed to hydrate ${storageKey}:`, err);
      } finally {
        if (isMounted) {
          if (!hydratedListStateCache.has(storageKey)) {
            hydratedListStateCache.set(storageKey, {
              search: stateRef.current.search,
              sort: stateRef.current.sort,
              order: stateRef.current.order,
              filters: stateRef.current.filters,
            });
          }
          setIsHydrated(true);
        }
      }
    }

    if (cachedState && onHydratedRef.current) {
      onHydratedRef.current({
        search: stateRef.current.search,
        sort: stateRef.current.sort,
        order: stateRef.current.order,
        filters: stateRef.current.filters,
      });
    } else if (!hasHydratedRef.current) {
      hasHydratedRef.current = true;
      hydrateState();
    }

    return () => {
      isMounted = false;
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      if (persistTimerRef.current) clearTimeout(persistTimerRef.current);
    };
  }, [storageKey]);

  // Set Search with fluid debounce
  const setSearch = useCallback(
    (term: string, immediate = false) => {
      setInputValue(term);

      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }

      const commit = (nextTerm: string) => {
        setIsDebouncing(false);
        setSearchState(nextTerm);
        setPageState(1);
        schedulePersist({
          search: nextTerm,
          sort: stateRef.current.sort,
          order: stateRef.current.order,
          filters: stateRef.current.filters,
        });
      };

      if (immediate) {
        commit(term);
        return;
      }

      setIsDebouncing(true);
      debounceTimerRef.current = setTimeout(() => {
        debounceTimerRef.current = null;
        commit(term);
      }, debounceMs);
    },
    [debounceMs, schedulePersist]
  );

  // Set Page (in-memory only, pagination is not persisted across re-opens)
  const setPage = useCallback((newPage: number | ((prev: number) => number)) => {
    setPageState(newPage);
  }, []);

  // Set single filter
  const setFilter = useCallback(
    <K extends keyof TFilters>(key: K, value: TFilters[K] | ((prev: TFilters[K]) => TFilters[K])) => {
      setFiltersState((prev) => {
        const resolvedValue =
          typeof value === 'function'
            ? (value as (prevVal: TFilters[K]) => TFilters[K])(prev[key])
            : value;
        const next = { ...prev, [key]: resolvedValue };
        schedulePersist({
          search: stateRef.current.search,
          sort: stateRef.current.sort,
          order: stateRef.current.order,
          filters: next,
        });
        return next;
      });
      setPageState(1);
    },
    [schedulePersist]
  );

  // Set multiple filters
  const setFilters = useCallback(
    (updates: Partial<TFilters>) => {
      setFiltersState((prev) => {
        const next = { ...prev, ...updates };
        schedulePersist({
          search: stateRef.current.search,
          sort: stateRef.current.sort,
          order: stateRef.current.order,
          filters: next,
        });
        return next;
      });
      setPageState(1);
    },
    [schedulePersist]
  );

  // Set Sorting
  const setSorting = useCallback(
    (newSort: string, newOrder: 'asc' | 'desc' = 'asc') => {
      setSortState(newSort);
      setOrderState(newOrder);
      setPageState(1);
      schedulePersist({
        search: stateRef.current.search,
        sort: newSort,
        order: newOrder,
        filters: stateRef.current.filters,
      });
    },
    [schedulePersist]
  );

  // Reset all filters & search back to defaults
  const resetFilters = useCallback(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    const dSearch = defaultSearchRef.current;
    const dSort = defaultSortRef.current;
    const dOrder = defaultOrderRef.current;
    const dFilters = { ...defaultFiltersRef.current };

    setIsDebouncing(false);
    setInputValue(dSearch);
    setSearchState(dSearch);
    setPageState(1);
    setSortState(dSort);
    setOrderState(dOrder);
    setFiltersState(dFilters);

    schedulePersist({
      search: dSearch,
      sort: dSort,
      order: dOrder,
      filters: dFilters,
    });
  }, [schedulePersist]);

  // Compute active non-default filter count
  const activeFilterCount = useMemo(() => {
    let count = 0;
    const dSearch = defaultSearchRef.current;
    const dSort = defaultSortRef.current;
    const dOrder = defaultOrderRef.current;
    const dFilters = defaultFiltersRef.current;

    if (search.trim() !== dSearch.trim()) count++;
    if (sort !== dSort || order !== dOrder) count++;

    for (const [key, val] of Object.entries(filters)) {
      const def = dFilters[key];
      if (val !== undefined && val !== null && val !== '' && val !== 'all' && val !== def) {
        count++;
      }
    }
    return count;
  }, [search, sort, order, filters]);

  return {
    search,
    inputValue,
    page,
    sort,
    order,
    filters,
    isHydrated,
    isDebouncing,
    activeFilterCount,
    setSearch,
    setPage,
    setFilter,
    setFilters,
    setSorting,
    resetFilters,
  };
}
