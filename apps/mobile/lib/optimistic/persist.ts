/**
 * Optimistic UI Architecture — Persistent Query Cache
 * Conforms to Section 4.3 of Optimistic UI Implementation Plan:
 * - Uses @tanstack/query-async-storage-persister and AsyncStorage.
 * - 24-hour maxAge, buster derived from app version.
 * - Strict Deny-List: Sensitive queries (payroll, salary, bank, KYC, auth, docs)
 *   are NEVER saved to AsyncStorage (enforced via meta: { sensitive: true } and key checks).
 * - Strips optimistic temporary IDs (`tmp_*`) before dehydration so stale temp rows never persist.
 * - Exposes clearPersistedCache() for logout and role change cleanup.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import Constants from 'expo-constants';
import type { Query, DehydrateOptions } from '@tanstack/react-query';
import { isTempId } from './tempId';

export const PERSIST_CACHE_STORAGE_KEY = '@reach:react_query_cache_v1';
export const CACHE_MAX_AGE_MS = 1000 * 60 * 60 * 24; // 24 hours

export const appBuster =
  Constants.expoConfig?.version ||
  Constants.manifest2?.extra?.expoClient?.version ||
  '1.6.0';

function hasTempIdInValue(data: unknown): boolean {
  if (!data || typeof data !== 'object') return false;
  if (Array.isArray(data)) {
    for (let i = 0; i < data.length; i++) {
      if (hasTempIdInValue(data[i])) return true;
    }
    return false;
  }
  const record = data as Record<string, unknown>;
  if ('id' in record && typeof record.id === 'string' && isTempId(record.id)) {
    return true;
  }
  for (const key of Object.keys(record)) {
    if (hasTempIdInValue(record[key])) return true;
  }
  return false;
}

/**
 * Strips temporary optimistic rows (`tmp_*`) from cached collections before dehydration.
 * Returns the original reference with zero allocations when no `tmp_*` records are present.
 */
export function sanitizeDataForPersistence<T>(data: T): T {
  if (!hasTempIdInValue(data)) return data;

  if (Array.isArray(data)) {
    return data
      .filter((item) => {
        if (item && typeof item === 'object' && 'id' in item) {
          return !isTempId(item.id);
        }
        return true;
      })
      .map((item) => sanitizeDataForPersistence(item)) as unknown as T;
  }

  if (typeof data === 'object' && data !== null) {
    const record = data as Record<string, any>;
    // If the record itself is an optimistic temp item, omit or preserve non-temp
    if ('id' in record && isTempId(record.id)) {
      return null as unknown as T;
    }

    const cleaned: Record<string, any> = {};
    for (const key of Object.keys(record)) {
      cleaned[key] = sanitizeDataForPersistence(record[key]);
    }
    return cleaned as T;
  }

  return data;
}

/**
 * Deny-list predicate: ensures sensitive domains NEVER persist into AsyncStorage.
 */
export function isSensitiveQuery(query: Query): boolean {
  if (query.meta?.sensitive === true) {
    return true;
  }

  const keyString = JSON.stringify(query.queryKey).toLowerCase();
  const sensitivePatterns = [
    'payroll',
    'salary',
    'bank',
    'aadhaar',
    'licence',
    'license',
    'document',
    'documents',
    'signed-url',
    'auth',
    'session',
    'token',
    'credential',
    'security',
    'account-deletion',
    'user_detail',
    'users',
    'approvals',
    'hiring',
    'rfq',
    'profile',
    'mobile-my-documents',
  ];

  return sensitivePatterns.some((pattern) => keyString.includes(pattern));
}

export const dehydrateOptions = {
  shouldDehydrateQuery: (query: any) => {
    // 1. Exclude sensitive and protected data
    if (isSensitiveQuery(query)) {
      return false;
    }
    // 2. Only dehydrate successful queries
    return query?.state?.status === 'success';
  },
};

/**
 * AsyncStorage persister instance configured for 24h cache persistence.
 */
export const asyncStoragePersister = createAsyncStoragePersister({
  storage: AsyncStorage,
  key: PERSIST_CACHE_STORAGE_KEY,
  throttleTime: 2500,
  serialize: (client) => {
    // Strip tmp_ optimistic records before writing to disk; read-only dashboard snapshots
    // never contain optimistic temp rows so they skip recursive traversal completely.
    const sanitizedClient = {
      ...client,
      clientState: {
        ...client.clientState,
        queries: client.clientState.queries.map((q) => {
          const isReadOnlyDashboard =
            Array.isArray(q.queryKey) && q.queryKey[0] === 'dashboard';
          const nextData = isReadOnlyDashboard
            ? q.state.data
            : sanitizeDataForPersistence(q.state.data);
          if (nextData === q.state.data) {
            return q;
          }
          return {
            ...q,
            state: {
              ...q.state,
              data: nextData,
            },
          };
        }),
      },
    };
    return JSON.stringify(sanitizedClient);
  },
  deserialize: (cachedString) => JSON.parse(cachedString),
});

/**
 * Purges the entire persisted query cache from disk.
 * MUST be invoked on user logout and role changes.
 */
export async function clearPersistedCache(): Promise<void> {
  try {
    await AsyncStorage.removeItem(PERSIST_CACHE_STORAGE_KEY);
  } catch (err) {
    console.warn('[OptimisticPersist] Error clearing persisted cache:', err);
  }
}
