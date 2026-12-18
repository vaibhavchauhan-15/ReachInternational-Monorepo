import "server-only";

import { cache } from "react";
import { unstable_cache } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { hasSupabaseSecretKey } from "@/lib/env/server";
import { TAGS } from "@/lib/cache/tags";

const DASHBOARD_REVALIDATE_SECONDS = 30;
const SCOPED_CACHE_LRU_LIMIT = 250;

export type DashboardRpcResult<T> = {
  data: T | null;
  error: { message?: string; code?: string | null } | null;
};

interface GlobalDashboardLoaderConfig<T> {
  name: string;
  cacheKey: string;
  rpcName: string;
  fallback: T;
  extraTags?: string[];
}

interface ScopedDashboardLoaderConfig<T> {
  name: string;
  cacheKeyPrefix: string;
  rpcFn: (supabase: SupabaseClient, userId: string) => Promise<DashboardRpcResult<T>>;
  fallback: T;
  extraTags?: string[];
  getPerUserTags?: (userId: string) => string[];
}

/**
 * Shared module-scoped cached dashboard loader for global role views
 * (`super_admin`, `admin`, `manager`, `hr`). Shares one Data Cache entry per
 * role across all viewers while deduplicating repeated RSC reads within a request.
 */
export function createGlobalDashboardLoader<T>({
  name,
  cacheKey,
  rpcName,
  fallback,
  extraTags = [],
}: GlobalDashboardLoaderConfig<T>): (userId: string) => Promise<T> {
  const fetchCached = unstable_cache(
    async (): Promise<T> => {
      const supabase = createSupabaseAdminClient();
      const { data, error } = await supabase.rpc(rpcName);

      if (error) {
        console.error(`[DAL] ${name} RPC error:`, error.message);
        throw new Error(`Failed to load ${rpcName}: ${error.message}`);
      }

      return (data as T) || fallback;
    },
    [cacheKey],
    {
      revalidate: DASHBOARD_REVALIDATE_SECONDS,
      tags: [TAGS.dashboard, TAGS.dashboardKpis, TAGS.dashboardCharts, ...extraTags],
    }
  );

  return cache(async (): Promise<T> => {
    if (hasSupabaseSecretKey()) {
      try {
        return await fetchCached();
      } catch (cacheErr) {
        console.warn(
          `[DAL] ${name} cache execution failed, falling back to server client:`,
          cacheErr
        );
      }
    }

    try {
      const supabase = await createSupabaseServerClient();
      const { data, error } = await supabase.rpc(rpcName);
      if (!error && data) {
        return data as T;
      }
      if (error) {
        console.warn(`[DAL] ${name} server client fallback returned error:`, error.message);
      }
    } catch (fallbackErr) {
      console.error(`[DAL] ${name} direct server client fallback error:`, fallbackErr);
    }

    return fallback;
  });
}

/**
 * Shared module-scoped cached dashboard loader for user-scoped role views
 * (`supervisor`, `operator`). Supports both shared role tags (zero closure churn)
 * and bounded per-user tag wrappers when actions invalidate user-specific tags.
 */
export function createScopedDashboardLoader<T>({
  name,
  cacheKeyPrefix,
  rpcFn,
  fallback,
  extraTags = [],
  getPerUserTags,
}: ScopedDashboardLoaderConfig<T>) {
  const sharedTags = [TAGS.dashboard, TAGS.dashboardKpis, TAGS.dashboardCharts, ...extraTags];
  const perUserCache = new Map<string, () => Promise<T>>();

  const sharedFetchCached = unstable_cache(
    async (userId: string): Promise<T> => {
      const supabase = createSupabaseAdminClient();
      const { data, error } = await rpcFn(supabase, userId);

      if (error) {
        console.error(`[DAL] ${name} RPC error:`, error.message);
        throw new Error(`Failed to load ${name}: ${error.message}`);
      }

      return data || fallback;
    },
    [cacheKeyPrefix],
    {
      revalidate: DASHBOARD_REVALIDATE_SECONDS,
      tags: sharedTags,
    }
  );

  const getPerUserFetcher = (userId: string): (() => Promise<T>) => {
    const existing = perUserCache.get(userId);
    if (existing) {
      perUserCache.delete(userId);
      perUserCache.set(userId, existing);
      return existing;
    }

    const tags = [...sharedTags, ...(getPerUserTags ? getPerUserTags(userId) : [])];
    const fetcher = unstable_cache(
      async (): Promise<T> => {
        const supabase = createSupabaseAdminClient();
        const { data, error } = await rpcFn(supabase, userId);

        if (error) {
          console.error(`[DAL] ${name} RPC error:`, error.message);
          throw new Error(`Failed to load ${name}: ${error.message}`);
        }

        return data || fallback;
      },
      [cacheKeyPrefix, userId],
      {
        revalidate: DASHBOARD_REVALIDATE_SECONDS,
        tags,
      }
    );

    if (perUserCache.size >= SCOPED_CACHE_LRU_LIMIT) {
      const oldestKey = perUserCache.keys().next().value;
      if (oldestKey !== undefined) {
        perUserCache.delete(oldestKey);
      }
    }
    perUserCache.set(userId, fetcher);
    return fetcher;
  };

  return cache(async (userId: string): Promise<T> => {
    if (hasSupabaseSecretKey()) {
      try {
        return getPerUserTags
          ? await getPerUserFetcher(userId)()
          : await sharedFetchCached(userId);
      } catch (cacheErr) {
        console.warn(
          `[DAL] ${name} cache execution failed, falling back to server client:`,
          cacheErr
        );
      }
    }

    try {
      const supabase = await createSupabaseServerClient();
      const { data, error } = await rpcFn(supabase, userId);
      if (!error && data) {
        return data;
      }
      if (error) {
        console.warn(`[DAL] ${name} server client fallback returned error:`, error.message);
      }
    } catch (fallbackErr) {
      console.error(`[DAL] ${name} direct server client fallback error:`, fallbackErr);
    }

    return fallback;
  });
}
