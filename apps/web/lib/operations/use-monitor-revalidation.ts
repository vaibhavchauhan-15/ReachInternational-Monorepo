"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

/**
 * Revalidation side of the monitor: the roster itself is never fetched here. Realtime
 * broadcasts and the visibility poll only call `router.refresh()`, so the RSC payload
 * remains the single authoritative reader and the URL remains the single writer.
 */
export function useMonitorRevalidation(
  lastOptimisticEditRef: React.RefObject<number>,
  lastRefreshAtRef: React.RefObject<number>
) {
  const router = useRouter();
  const broadcastDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const supabase = createSupabaseBrowserClient();
    const channel = supabase.channel("operations-roster");
    const triggerRefresh = () => {
      void import("@/lib/cache/assign-drawer-cache").then((m) =>
        m.invalidateAssignDrawerCache({ keepStatic: true })
      );
      void import("@/lib/cache/client-shifts-cache").then((m) =>
        m.invalidateShiftEntryContextCache()
      );
      if (broadcastDebounceRef.current) clearTimeout(broadcastDebounceRef.current);
      broadcastDebounceRef.current = setTimeout(() => {
        // A local mutation already refreshed the roster; skip its own broadcast echo.
        if (Date.now() - lastOptimisticEditRef.current < 1_200) return;
        router.refresh();
      }, 400);
    };
    channel
      .on("broadcast", { event: "assignment_changed" }, triggerRefresh)
      .on("broadcast", { event: "roster_updated" }, triggerRefresh)
      .on("broadcast", { event: "log_entered" }, triggerRefresh)
      .subscribe();
    return () => {
      if (broadcastDebounceRef.current) clearTimeout(broadcastDebounceRef.current);
      supabase.removeChannel(channel);
    };
  }, [lastOptimisticEditRef, router]);

  useEffect(() => {
    const refreshIfStale = () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      if (Date.now() - lastRefreshAtRef.current < 20_000) return;
      router.refresh();
    };
    const interval = setInterval(refreshIfStale, 30_000);
    document.addEventListener("visibilitychange", refreshIfStale);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshIfStale);
    };
  }, [lastRefreshAtRef, router]);
}
