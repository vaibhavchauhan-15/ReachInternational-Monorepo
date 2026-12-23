/**
 * ReachInternational Mobile — Shared TanStack Query Client Singleton
 * Exported as a dedicated module so auth lifecycle handlers (signOut / token revocation)
 * can purge in-memory caches cleanly alongside AsyncStorage persistence.
 */

import { QueryClient } from '@tanstack/react-query';
import { classifyError, isAbortError } from '@reachinternational/utils';

function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  if (failureCount >= 2) return false;
  if (isAbortError(error)) return false;

  const status = Number((error as { status?: unknown; statusCode?: unknown })?.status ?? (error as { statusCode?: unknown })?.statusCode ?? 0);
  if (status === 400 || status === 403 || status === 404 || status === 422) {
    return false;
  }

  const classified = classifyError(error);
  if (classified.classification === 'permission' || classified.classification === 'not_found') {
    return false;
  }

  return true;
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5, // 5 minutes cache stale time
      retry: shouldRetryQuery,
      retryDelay: (attemptIndex) => Math.min(400 * Math.pow(2, attemptIndex), 3000),
      refetchOnReconnect: false, // Managed by SyncCoordinator for screen-scoped revalidation
    },
  },
});
