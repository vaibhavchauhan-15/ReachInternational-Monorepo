/**
 * ReachInternational Mobile — Shared TanStack Query Client Singleton
 * Exported as a dedicated module so auth lifecycle handlers (signOut / token revocation)
 * can purge in-memory caches cleanly alongside AsyncStorage persistence.
 */

import { QueryClient } from '@tanstack/react-query';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5, // 5 minutes cache stale time
      retry: 2,
      refetchOnReconnect: false, // Managed by SyncCoordinator for screen-scoped revalidation
    },
  },
});
