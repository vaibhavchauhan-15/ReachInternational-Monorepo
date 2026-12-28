/**
 * Bounded short-TTL client session cache for AssignOperatorDrawer.
 *
 * Strictly scoped by userId + userRole so switching accounts never leaks state.
 * Eliminates skeleton flashes when closing and reopening the drawer within the TTL,
 * while invalidating mutable roster/candidate entries on save or realtime updates.
 */

export const ASSIGN_DRAWER_CACHE_TTL_MS = 45_000;
const MAX_ROSTER_ENTRIES = 24;
const MAX_CANDIDATE_ENTRIES = 24;
const MAX_MACHINES_POOL_ENTRIES = 6;

interface TimedEntry<T> {
  value: T;
  expiresAt: number;
}

const rosterCache = new Map<string, TimedEntry<unknown>>();
const machinesPoolCache = new Map<string, TimedEntry<unknown>>();
const candidatesCache = new Map<string, TimedEntry<unknown>>();

function buildScopePrefix(userId?: string, userRole?: string): string {
  return `${userId ?? "anon"}:${userRole ?? "unknown"}`;
}

function getValidEntry<T>(
  store: Map<string, TimedEntry<unknown>>,
  key: string
): T | null {
  const entry = store.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    store.delete(key);
    return null;
  }
  // Refresh LRU recency
  store.delete(key);
  store.set(key, entry);
  return entry.value as T;
}

function setBoundedEntry<T>(
  store: Map<string, TimedEntry<unknown>>,
  key: string,
  value: T,
  maxEntries: number,
  ttlMs: number = ASSIGN_DRAWER_CACHE_TTL_MS
): void {
  if (store.has(key)) {
    store.delete(key);
  }
  while (store.size >= maxEntries) {
    const oldestKey = store.keys().next().value;
    if (oldestKey === undefined) break;
    store.delete(oldestKey);
  }
  store.set(key, {
    value,
    expiresAt: Date.now() + ttlMs,
  });
}

export function buildRosterCacheKey(
  userId: string | undefined,
  userRole: string | undefined,
  machineId: string,
  assignmentDate: string,
  includeMachineCount: boolean
): string {
  return `${buildScopePrefix(userId, userRole)}|r|${machineId}|${assignmentDate}|${
    includeMachineCount ? "1" : "0"
  }`;
}

export function buildMachinesPoolCacheKey(
  userId: string | undefined,
  userRole: string | undefined,
  clientId?: string
): string {
  return `${buildScopePrefix(userId, userRole)}|m|${clientId || "all"}`;
}

export function buildCandidatesCacheKey(
  userId: string | undefined,
  userRole: string | undefined,
  assignmentDate: string,
  searchQuery: string,
  limit: number,
  offset: number,
  machineId?: string
): string {
  const normalizedSearch = searchQuery.trim().toLowerCase();
  return `${buildScopePrefix(userId, userRole)}|c|${assignmentDate}|${normalizedSearch}|${limit}|${offset}|${
    machineId || "any"
  }`;
}

export function getCachedAssignRoster<T>(key: string): T | null {
  return getValidEntry<T>(rosterCache, key);
}

export function setCachedAssignRoster<T>(key: string, value: T): void {
  setBoundedEntry(rosterCache, key, value, MAX_ROSTER_ENTRIES);
}

export function getCachedAssignMachinesPool<T>(key: string): T | null {
  return getValidEntry<T>(machinesPoolCache, key);
}

export function setCachedAssignMachinesPool<T>(key: string, value: T): void {
  setBoundedEntry(machinesPoolCache, key, value, MAX_MACHINES_POOL_ENTRIES);
}

export function getCachedAssignCandidates<T>(key: string): T | null {
  return getValidEntry<T>(candidatesCache, key);
}

export function setCachedAssignCandidates<T>(key: string, value: T): void {
  setBoundedEntry(candidatesCache, key, value, MAX_CANDIDATE_ENTRIES);
}

export function invalidateAssignDrawerCache(options?: {
  keepStatic?: boolean;
  machineId?: string;
  assignmentDate?: string;
}): void {
  const keepStatic = options?.keepStatic ?? true;
  if (options?.machineId && options?.assignmentDate) {
    const marker = `|r|${options.machineId}|${options.assignmentDate}|`;
    for (const k of rosterCache.keys()) {
      if (k.includes(marker)) rosterCache.delete(k);
    }
  } else {
    rosterCache.clear();
  }
  // Candidates include cross-client conflicts and active slot tags; always drop on roster mutation.
  candidatesCache.clear();
  if (!keepStatic) {
    machinesPoolCache.clear();
  }
}

export function clearAssignDrawerCache(): void {
  rosterCache.clear();
  machinesPoolCache.clear();
  candidatesCache.clear();
}
