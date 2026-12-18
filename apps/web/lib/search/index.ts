/**
 * Universal Instant Search System — Web Exports
 */

export {
  DEFAULT_SEARCH_DEBOUNCE_MS,
  MAX_SEARCH_QUERY_LENGTH,
  sanitizeSearchInput,
  tokenizeSearchQuery,
  buildSmartSearchTokenClauses,
  buildSmartSearchOrClause,
  extractMonitorRowSearchFields,
  mergeHybridSearchDisplay,
  buildSearchIndex,
  searchIndexedItems,
  getSearchMatchSegments,
  type IndexedItem,
  type SearchOptions,
  type MatchSegment,
  type MonitorSearchableFields,
  type MergeHybridSearchInput,
  type MergeHybridSearchOutput,
} from "@reachinternational/utils";
export * from "@/lib/hooks/useInstantSearch";
export * from "@/lib/hooks/useHybridSearch";
export * from "@/components/ui/Highlight";
