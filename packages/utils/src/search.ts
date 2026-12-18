/**
 * Universal Instant Search Primitives
 * Framework-agnostic search utilities for React Web, React Native, and Node.js.
 *
 * Provides:
 * - O(N) pre-computed search blob indexing
 * - Sub-millisecond multi-term AND search with automatic phone/digit normalization
 * - Framework-agnostic text segmentation for match highlighting on Web and Mobile
 */

/**
 * Canonical server-search contract for machine hour logs.
 *
 * ONE rule set for Web, Native, and exports:
 * - Fields: location, remarks, shift, shift_code, plus the resolved operators,
 *   machines, and clients of the active view (matched by id).
 * - AND/OR: a single term is OR-ed across every field. Whitespace runs collapse
 *   to one space, so "  volvo   xc90 " matches the phrase "volvo xc90".
 * - Case: case-insensitive (SQL ILIKE); diacritics are NOT folded (Postgres
 *   ILIKE does not normalise them) — document as literal byte-wise matching.
 * - Minimum length: 2 characters after normalisation. Shorter or blank input is
 *   a no-op (no filter), never a 1-character full scan.
 * - Escaping: PostgREST structure characters (, ) " \ and SQL LIKE wildcards
 *   % _ * are replaced with spaces, and control characters/newlines collapse to
 *   spaces. User input can therefore never open a new filter group or act as a
 *   wildcard.
 */
export const OPERATIONS_SEARCH_MIN_LENGTH = 2;

/**
 * Default typing-pause debounce (in milliseconds) before firing a background
 * server reconciliation search while 0 ms instant local filtering stays live.
 */
export const DEFAULT_SEARCH_DEBOUNCE_MS = 250;

/** Max normalized search length forwarded to APIs / RPCs. */
export const MAX_SEARCH_QUERY_LENGTH = 120;

const COMBINING_DIACRITICS_REGEX = /[\u0300-\u036f]/g;

/** Normalizes any arbitrary text for accent-insensitive, case-insensitive local search. */
export function normalizeSearchText(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined) return "";
  const str = String(raw).trim().toLowerCase();
  if (!str) return "";
  // Fast ASCII path avoids costly NFD normalization on pure ASCII strings
  for (let i = 0; i < str.length; i++) {
    if (str.charCodeAt(i) >= 128) {
      return str.normalize("NFD").replace(COMBINING_DIACRITICS_REGEX, "");
    }
  }
  return str;
}

/** Normalizes whitespace and casing for search query comparison. */
export function normalizeSearchQuery(raw: string | null | undefined): string {
  return normalizeSearchText(raw).replace(/\s+/g, " ");
}

/**
 * Normalizes and sanitizes any raw search input for PostgREST `.or()` / RPC calls:
 * removes structural PostgREST operators `, ( ) " \` and LIKE wildcards `% _ *`,
 * collapses whitespace/control characters, and caps length.
 */
export function sanitizeSearchInput(
  raw: string | null | undefined,
  maxLength = MAX_SEARCH_QUERY_LENGTH
): string {
  if (!raw) return "";
  return String(raw)
    .replace(/[,()"\\%_*]/g, " ")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

/** Splits a sanitized search string into unique non-empty query tokens. */
export function tokenizeSearchQuery(
  raw: string | null | undefined,
  maxTokens = 5
): string[] {
  const cleaned = sanitizeSearchInput(raw);
  if (!cleaned) return [];
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const part of cleaned.split(" ")) {
    if (!part) continue;
    const key = part.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tokens.push(part);
    if (tokens.length >= maxTokens) break;
  }
  return tokens;
}

/**
 * Builds PostgREST `.or(...)` filter clauses for multi-column search.
 * Returns one OR-clause per token so callers chaining `.or(clause)` get
 * AND-across-tokens / OR-across-columns semantics, and 1-char queries use
 * fast prefix matching (`term%`) instead of leading-wildcard table scans.
 */
export function buildSmartSearchTokenClauses(
  rawSearch: string | null | undefined,
  columns: readonly string[],
  options: { prefixColumns?: readonly string[]; minLength?: number } = {}
): string[] {
  const cleaned = sanitizeSearchInput(rawSearch);
  const minLen = options.minLength ?? 1;
  if (!cleaned || cleaned.length < minLen || columns.length === 0) return [];

  if (cleaned.length === 1) {
    const prefixCols =
      options.prefixColumns && options.prefixColumns.length > 0
        ? options.prefixColumns
        : columns;
    return [prefixCols.map((col) => `${col}.ilike.${cleaned}%`).join(",")];
  }

  const tokens = tokenizeSearchQuery(cleaned);
  return tokens.map((token) =>
    columns.map((col) => `${col}.ilike.%${token}%`).join(",")
  );
}

/** Single-clause convenience wrapper over `buildSmartSearchTokenClauses`. */
export function buildSmartSearchOrClause(
  rawSearch: string | null | undefined,
  columns: readonly string[],
  options: { prefixColumns?: readonly string[]; minLength?: number } = {}
): string | null {
  const cleaned = sanitizeSearchInput(rawSearch);
  const minLen = options.minLength ?? 1;
  if (!cleaned || cleaned.length < minLen || columns.length === 0) return null;
  if (cleaned.length === 1) {
    const prefixCols =
      options.prefixColumns && options.prefixColumns.length > 0
        ? options.prefixColumns
        : columns;
    return prefixCols.map((col) => `${col}.ilike.${cleaned}%`).join(",");
  }
  return columns.map((col) => `${col}.ilike.%${cleaned}%`).join(",");
}

export interface MonitorSearchableFields {
  operator_name?: string | null;
  operator_phone?: string | null;
  operator_employee_id?: string | null;
  machine_code?: string | null;
  machine_serial_number?: string | null;
  machine_model?: string | null;
  client_name?: string | null;
  client_code?: string | null;
  client_city?: string | null;
  site_name?: string | null;
}

/** Canonical searchable field extractor for Operations Shift Monitor rows (Web + Native parity). */
export function extractMonitorRowSearchFields(
  row: MonitorSearchableFields
): (string | null | undefined)[] {
  return [
    row.operator_name,
    row.operator_phone,
    row.operator_employee_id,
    row.machine_code,
    row.machine_serial_number,
    row.machine_model,
    row.client_name,
    row.client_code,
    row.client_city,
    row.site_name,
  ];
}

export interface MergeHybridSearchInput<T> {
  localQuery: string;
  committedQuery: string;
  baseItems: readonly T[];
  cachedPool?: readonly T[];
  serverItems?: readonly T[] | null;
  /**
   * Exact query string that produced `serverItems`.
   * When provided, `serverItems` will only replace local filtering once `serverQuery`
   * matches `localQuery` (preventing stale `keepPreviousData` / previous responses from
   * flashing unfiltered rows while a new query is in flight).
   */
  serverQuery?: string | null;
  /** Optional explicit freshness flag; when `false`, keeps instant local filtering active. */
  isServerDataFresh?: boolean;
  extractSearchFields: (item: T) => (string | number | null | undefined)[];
  getId?: (item: T, index: number) => string;
  searchOptions?: SearchOptions;
}

export interface MergeHybridSearchOutput<T> {
  displayItems: T[];
  localMatches: T[];
  isSearchActive: boolean;
  isShowingServerResults: boolean;
}

const fallbackObjectIdMap = new WeakMap<object, string>();
let nextFallbackObjectId = 1;

export const defaultGetHybridId = <T,>(item: T, idx: number): string => {
  if (item && typeof item === "object") {
    const rec = item as {
      id?: string | number | null;
      operator_id?: string | number | null;
      employee_id?: string | number | null;
    };
    if (rec.id !== undefined && rec.id !== null && String(rec.id) !== "") {
      return String(rec.id);
    }
    if (
      rec.operator_id !== undefined &&
      rec.operator_id !== null &&
      String(rec.operator_id) !== ""
    ) {
      return String(rec.operator_id);
    }
    if (
      rec.employee_id !== undefined &&
      rec.employee_id !== null &&
      String(rec.employee_id) !== ""
    ) {
      return String(rec.employee_id);
    }
    let assigned = fallbackObjectIdMap.get(item);
    if (!assigned) {
      assigned = `__obj_${nextFallbackObjectId++}`;
      fallbackObjectIdMap.set(item, assigned);
    }
    return assigned;
  }
  return `${String(item)}:${idx}`;
};

/** Deduplicates one or more lists in priority order using a stable identity extractor. */
export function dedupeHybridItems<T>(
  lists: readonly (readonly T[] | null | undefined)[],
  getId: (item: T, index: number) => string = defaultGetHybridId
): T[] {
  const deduped: T[] = [];
  const seen = new Set<string>();
  const seenRefs = new WeakSet<object>();
  for (const list of lists) {
    if (!list) continue;
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (item && typeof item === "object") {
        if (seenRefs.has(item)) continue;
      }
      const rawKey = getId(item, i);
      const key = rawKey && String(rawKey) !== "" ? String(rawKey) : defaultGetHybridId(item, i);
      if (seen.has(key)) continue;
      seen.add(key);
      if (item && typeof item === "object") {
        seenRefs.add(item);
      }
      deduped.push(item);
    }
  }
  return deduped;
}

/**
 * Pre-deduplicates and pre-indexes a hybrid search pool once per data change
 * so keystroke queries perform zero string lowercasing or digit normalization work.
 */
export function dedupeAndIndexHybridPool<T>({
  baseItems,
  cachedPool = [],
  serverItems = null,
  extractSearchFields,
  getId = defaultGetHybridId,
}: {
  baseItems: readonly T[];
  cachedPool?: readonly T[];
  serverItems?: readonly T[] | null;
  extractSearchFields: (item: T) => (string | number | null | undefined)[];
  getId?: (item: T, index: number) => string;
}): IndexedItem<T>[] {
  const dedupedPool = dedupeHybridItems([baseItems, cachedPool, serverItems], getId);
  return buildSearchIndex(dedupedPool, extractSearchFields);
}

/**
 * Evaluates a live query against a pre-built `indexedPool` in O(N) substring checks
 * and switches cleanly to deduplicated `serverItems` once `serverQuery` / `committedQuery` matches.
 */
export function queryPreIndexedHybridSearch<T>({
  localQuery,
  committedQuery,
  baseItems,
  indexedPool,
  serverItems = null,
  serverQuery,
  isServerDataFresh = true,
  getId = defaultGetHybridId,
  searchOptions,
}: {
  localQuery: string;
  committedQuery: string;
  baseItems: readonly T[];
  indexedPool: IndexedItem<T>[];
  serverItems?: readonly T[] | null;
  serverQuery?: string | null;
  isServerDataFresh?: boolean;
  getId?: (item: T, index: number) => string;
  searchOptions?: SearchOptions;
}): MergeHybridSearchOutput<T> {
  const normLocal = normalizeSearchQuery(localQuery);

  if (!normLocal) {
    const cleanBase = dedupeHybridItems([baseItems], getId);
    return {
      displayItems: cleanBase,
      localMatches: cleanBase,
      isSearchActive: false,
      isShowingServerResults: false,
    };
  }

  const authoritativeQuery =
    serverQuery !== undefined
      ? serverQuery === null
        ? ""
        : normalizeSearchQuery(serverQuery)
      : normalizeSearchQuery(committedQuery);

  if (
    serverItems !== null &&
    isServerDataFresh !== false &&
    authoritativeQuery === normLocal
  ) {
    const cleanServer = dedupeHybridItems([serverItems], getId);
    return {
      displayItems: cleanServer,
      localMatches: cleanServer,
      isSearchActive: true,
      isShowingServerResults: true,
    };
  }

  const localMatches = searchIndexedItems(indexedPool, normLocal, searchOptions);

  return {
    displayItems: localMatches,
    localMatches,
    isSearchActive: true,
    isShowingServerResults: false,
  };
}

/**
 * Pure hybrid-search display resolver shared by Web and Native hooks:
 * - Instant 0 ms local match over deduplicated `baseItems + cachedPool + serverItems`
 * - Switches cleanly to authoritative `serverItems` once `serverQuery` / `committedQuery` matches
 */
export function mergeHybridSearchDisplay<T>({
  localQuery,
  committedQuery,
  baseItems,
  cachedPool = [],
  serverItems = null,
  serverQuery,
  isServerDataFresh = true,
  extractSearchFields,
  getId = defaultGetHybridId,
  searchOptions,
}: MergeHybridSearchInput<T>): MergeHybridSearchOutput<T> {
  const normLocal = normalizeSearchQuery(localQuery);
  const authoritativeQuery =
    serverQuery !== undefined
      ? serverQuery === null
        ? ""
        : normalizeSearchQuery(serverQuery)
      : normalizeSearchQuery(committedQuery);

  if (
    !normLocal ||
    (serverItems !== null && isServerDataFresh !== false && authoritativeQuery === normLocal)
  ) {
    return queryPreIndexedHybridSearch({
      localQuery,
      committedQuery,
      baseItems,
      indexedPool: [],
      serverItems,
      serverQuery,
      isServerDataFresh,
      getId,
      searchOptions,
    });
  }

  const indexedPool = dedupeAndIndexHybridPool({
    baseItems,
    cachedPool,
    serverItems,
    extractSearchFields,
    getId,
  });

  return queryPreIndexedHybridSearch({
    localQuery,
    committedQuery,
    baseItems,
    indexedPool,
    serverItems,
    serverQuery,
    isServerDataFresh,
    getId,
    searchOptions,
  });
}

/**
 * Maximum number of resolved machine/operator/client ids embedded in one
 * PostgREST `or` clause. Callers MUST surface truncation when a lookup returns
 * exactly this many rows for the active term.
 */
export const OPERATIONS_SEARCH_CANDIDATE_LIMIT = 500;

/** Normalises a raw search box value into the canonical search term, or null. */
export function normalizeOperationsSearchTerm(
  raw: string | null | undefined
): string | null {
  if (!raw) return null;
  const cleaned = String(raw)
    // Structural PostgREST characters and LIKE wildcards can never be matched literally.
    .replace(/[,()"\\%_*]/g, " ")
    // Newlines, tabs, and other control characters become plain spaces.
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length < OPERATIONS_SEARCH_MIN_LENGTH) return null;
  return cleaned;
}

/** Builds the ILIKE pattern for an already-normalised term. */
export function operationsSearchPattern(term: string): string {
  return `%${term}%`;
}

/**
 * Builds the PostgREST OR clause shared by Web and Native log search.
 * Returns null for blank/too-short terms so callers apply no filter.
 */
export function buildOperationsSearchOrClause(input: {
  term: string | null | undefined;
  machineIds?: readonly string[];
  operatorIds?: readonly string[];
  clientIds?: readonly string[];
}): string | null {
  const term = normalizeOperationsSearchTerm(input.term ?? null);
  if (!term) return null;
  const pattern = operationsSearchPattern(term);
  const parts: string[] = [
    `remarks.ilike.${pattern}`,
    `location.ilike.${pattern}`,
    `shift.ilike.${pattern}`,
    `shift_code.ilike.${pattern}`,
  ];
  const pushIds = (column: string, ids?: readonly string[]) => {
    const unique = Array.from(new Set((ids || []).filter(Boolean)));
    if (unique.length > 0) parts.push(`${column}.in.(${unique.join(",")})`);
  };
  pushIds("machine_id", input.machineIds);
  pushIds("operator_id", input.operatorIds);
  pushIds("client_id", input.clientIds);
  return parts.join(",");
}

export interface IndexedItem<T> {
  item: T;
  blob: string;
}

export interface SearchOptions {
  /**
   * If true (default), all terms must appear in the blob (AND semantics).
   * If false, any term may appear (OR semantics).
   */
  matchAllTerms?: boolean;
  /**
   * If true (default), terms containing digits will also match digit-only substrings
   * (e.g. typing "+91 9812" or "9812" matches "+91 98123 45678").
   */
  matchDigits?: boolean;
}

/**
 * Build a flat search index with pre-computed lowercase blobs.
 * Call this inside useMemo keyed on [items].
 *
 * @example
 * const index = useMemo(() => buildSearchIndex(users, (u) => [
 *   u.full_name,
 *   u.email,
 *   u.phone,
 *   u.role,
 * ]), [users]);
 */
const searchIndexArrayCache = new WeakMap<
  readonly unknown[],
  WeakMap<Function, IndexedItem<unknown>[]>
>();

export function buildSearchIndex<T>(
  items: readonly T[],
  extractSearchFields: (item: T) => (string | number | null | undefined)[]
): IndexedItem<T>[] {
  if (!Array.isArray(items) || items.length === 0) {
    return [];
  }

  let extractorMap = searchIndexArrayCache.get(items);
  const cached = extractorMap?.get(extractSearchFields);
  if (cached) {
    return cached as IndexedItem<T>[];
  }

  const index = items.map((item) => {
    const rawFields = extractSearchFields(item);
    const tokens: string[] = [];

    for (const field of rawFields) {
      if (field === null || field === undefined) continue;
      const str = normalizeSearchText(field);
      if (!str) continue;

      tokens.push(str);

      const digits = str.replace(/\D/g, "");
      if (digits.length >= 2 && digits !== str) {
        tokens.push(digits);
      }
      if (digits.length === 12 && digits.startsWith("91")) {
        tokens.push(digits.slice(2));
      } else if (digits.length === 11 && digits.startsWith("0")) {
        tokens.push(digits.slice(1));
      }
    }

    return {
      item,
      blob: tokens.join(" "),
    };
  });

  if (!extractorMap) {
    extractorMap = new WeakMap<Function, IndexedItem<unknown>[]>();
    searchIndexArrayCache.set(items, extractorMap);
  }
  extractorMap.set(extractSearchFields, index as IndexedItem<unknown>[]);

  return index;
}

export function searchIndexedItems<T>(
  index: readonly IndexedItem<T>[],
  query: string,
  options: SearchOptions = {}
): T[] {
  const { matchAllTerms = true, matchDigits = true } = options;

  const normalized = normalizeSearchQuery(query);
  if (!normalized) {
    return index.map((entry) => entry.item);
  }

  const terms = normalized.split(" ").filter(Boolean);
  if (terms.length === 0) {
    return index.map((entry) => entry.item);
  }

  const termMeta = terms.map((term) => {
    const digits = matchDigits ? term.replace(/\D/g, "") : "";
    const trimmedPhoneDigits =
      digits.length === 12 && digits.startsWith("91")
        ? digits.slice(2)
        : digits.length === 11 && digits.startsWith("0")
        ? digits.slice(1)
        : "";
    return { term, digits, trimmedPhoneDigits };
  });

  const results: T[] = [];
  for (let i = 0; i < index.length; i++) {
    const entry = index[i];
    const blob = entry.blob;
    let matched = matchAllTerms;

    for (let t = 0; t < termMeta.length; t++) {
      const { term, digits, trimmedPhoneDigits } = termMeta[t];
      const hit =
        blob.includes(term) ||
        (digits.length > 0 && blob.includes(digits)) ||
        (trimmedPhoneDigits.length >= 6 && blob.includes(trimmedPhoneDigits));

      if (matchAllTerms && !hit) {
        matched = false;
        break;
      }
      if (!matchAllTerms && hit) {
        matched = true;
        break;
      }
    }

    if (matched) {
      results.push(entry.item);
    }
  }

  return results;
}

/**
 * Zero-boilerplate helper for dropdowns, pickers, and client lists:
 * caches the search index automatically via WeakMap and filters with multi-token
 * AND semantics, accent folding, and formatted digit matching in <1ms.
 */
export function filterItemsBySearch<T>(
  items: readonly T[],
  query: string,
  extractSearchFields: (item: T) => (string | number | null | undefined)[],
  options?: SearchOptions
): T[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  if (!normalizeSearchQuery(query)) return Array.from(items);
  const index = buildSearchIndex(items, extractSearchFields);
  return searchIndexedItems(index, query, options);
}

/**
 * Represents a text segment that is either matched or unmatched by the search query.
 */
export interface MatchSegment {
  text: string;
  isMatch: boolean;
}

/**
 * Breaks a string into matched and unmatched segments based on query terms.
 * Framework-agnostic: returns raw data that can be mapped to <span> on Web
 * or <Text> on React Native.
 *
 * • Case-insensitive
 * • Longest-term-first to prevent partial shadowing
 * • Escapes regex metacharacters in user queries
 * • Handles phone digit variants
 */
export function getSearchMatchSegments(
  text: string | null | undefined,
  query: string | undefined,
  options: { matchDigits?: boolean } = {}
): MatchSegment[] {
  if (!text) {
    return text ? [{ text, isMatch: false }] : [];
  }
  if (!query || !query.trim()) {
    return [{ text, isMatch: false }];
  }

  const { matchDigits = true } = options;

  const terms = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  if (terms.length === 0) {
    return [{ text, isMatch: false }];
  }

  // Collect terms and their numeric digit counterparts
  const allTerms: string[] = [];
  for (const t of terms) {
    allTerms.push(t);
    const alphaNumMatch = t.match(/^([a-z]+)(\d+)$/i);
    if (alphaNumMatch) {
      if (alphaNumMatch[1].length >= 2) allTerms.push(alphaNumMatch[1]);
      if (alphaNumMatch[2].length >= 1) allTerms.push(alphaNumMatch[2]);
    }
    if (matchDigits) {
      const digits = t.replace(/\D/g, "");
      if (digits.length >= 2 && digits !== t) {
        allTerms.push(digits);
      }
    }
  }

  // Deduplicate and sort longest first to prevent shorter prefixes from shadowing longer matches
  const uniqueTerms = Array.from(new Set(allTerms)).sort((a, b) => b.length - a.length);
  const escapedTerms = uniqueTerms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));

  if (escapedTerms.length === 0) {
    return [{ text, isMatch: false }];
  }

  const regex = new RegExp(`(${escapedTerms.join("|")})`, "gi");
  const parts = text.split(regex);

  if (parts.length <= 1) {
    return [{ text, isMatch: false }];
  }

  // In split() with a capture group, odd indices are matches, even indices are non-matches
  const segments: MatchSegment[] = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part) continue; // skip empty strings between consecutive matches
    segments.push({
      text: part,
      isMatch: i % 2 === 1,
    });
  }

  return segments;
}
