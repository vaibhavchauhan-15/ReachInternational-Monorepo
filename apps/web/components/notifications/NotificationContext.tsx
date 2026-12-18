"use client";

import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
} from "react";
import type { RealtimePostgresChangesPayload, RealtimeChannel } from "@supabase/supabase-js";
import { useCurrentUser } from "@/components/auth/CurrentUserContext";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import type { NotificationItem } from "@reachinternational/types";

export interface NotificationContextValue {
  unreadCount: number;
  setUnreadCount: React.Dispatch<React.SetStateAction<number>>;
  totalCount: number;
  setTotalCount: React.Dispatch<React.SetStateAction<number>>;
  realtimeNewItems: NotificationItem[];
  consumeRealtimeItems: () => void;
  refreshUnreadCount: () => Promise<void>;
}

const NotificationContext = createContext<NotificationContextValue | null>(null);

export interface NotificationProviderProps {
  children: React.ReactNode;
  initialUnreadCount?: number;
}

interface NotificationSyncSnapshot {
  unreadCount?: number;
  totalCount?: number;
}

interface NotificationSyncEntry {
  inFlight: Promise<NotificationSyncSnapshot> | null;
  lastSyncedAt: number;
  snapshot?: NotificationSyncSnapshot;
}

const NOTIFICATION_PASSIVE_COOLDOWN_MS = 30_000;
const notificationSyncCache = new Map<string, NotificationSyncEntry>();

export function NotificationProvider({
  children,
  initialUnreadCount = 0,
}: NotificationProviderProps) {
  const { user } = useCurrentUser();
  const [unreadCount, setUnreadCount] = useState<number>(initialUnreadCount);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [realtimeNewItems, setRealtimeNewItems] = useState<NotificationItem[]>([]);

  const syncNotificationCounts = useCallback(
    async (options?: { force?: boolean; includeTotal?: boolean }) => {
      const userId = user?.id;
      if (!userId) return;

      const force = options?.force ?? false;
      const includeTotal = options?.includeTotal ?? false;
      const now = Date.now();
      let entry = notificationSyncCache.get(userId);
      if (!entry) {
        entry = { inFlight: null, lastSyncedAt: 0 };
        notificationSyncCache.set(userId, entry);
      }

      if (!force && entry.snapshot && now - entry.lastSyncedAt < NOTIFICATION_PASSIVE_COOLDOWN_MS) {
        if (typeof entry.snapshot.unreadCount === "number") {
          setUnreadCount(entry.snapshot.unreadCount);
        }
        if (typeof entry.snapshot.totalCount === "number") {
          setTotalCount(entry.snapshot.totalCount);
        }
        return;
      }

      try {
        if (!entry.inFlight) {
          const promise = (async (): Promise<NotificationSyncSnapshot> => {
            const supabase = createSupabaseBrowserClient();
            const unreadPromise = supabase.rpc("notification_unread_count");
            const totalPromise = includeTotal
              ? supabase.from("notifications").select("id", { count: "exact", head: true })
              : Promise.resolve({ count: null });

            const [{ data: unreadData, error: unreadErr }, { count: totalData }] =
              await Promise.all([unreadPromise, totalPromise]);

            const nextSnapshot: NotificationSyncSnapshot = {
              unreadCount:
                !unreadErr && typeof unreadData === "number"
                  ? unreadData
                  : entry!.snapshot?.unreadCount,
              totalCount:
                typeof totalData === "number"
                  ? totalData
                  : entry!.snapshot?.totalCount,
            };

            entry!.snapshot = nextSnapshot;
            entry!.lastSyncedAt = Date.now();
            return nextSnapshot;
          })().finally(() => {
            if (entry && entry.inFlight === promise) {
              entry.inFlight = null;
            }
          });

          entry.inFlight = promise;
        }

        const snapshot = await entry.inFlight;
        if (typeof snapshot.unreadCount === "number") {
          setUnreadCount(snapshot.unreadCount);
        }
        if (typeof snapshot.totalCount === "number") {
          setTotalCount(snapshot.totalCount);
        }
      } catch {
        // ignore network errors during background sync
      }
    },
    [user?.id]
  );

  // Explicit refresh bypasses passive cooldown and fetches both unread and total counts.
  const refreshUnreadCount = useCallback(async () => {
    await syncNotificationCounts({ force: true, includeTotal: true });
  }, [syncNotificationCounts]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    syncNotificationCounts({ force: false, includeTotal: false });

    // Reconcile on tab focus / visibilitychange with deduplicated passive cooldown
    const handleForegroundSync = () => {
      syncNotificationCounts({ force: false, includeTotal: false });
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        handleForegroundSync();
      }
    };

    window.addEventListener("focus", handleForegroundSync);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      window.removeEventListener("focus", handleForegroundSync);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [syncNotificationCounts]);

  // Centralized Realtime subscription: strictly 1 channel per authenticated user session.
  // Prevents multiple NotificationBell instances (e.g. mobile header + desktop sidebar)
  // from calling .on() on an already-subscribed RealtimeChannel.
  useEffect(() => {
    if (!user?.id) return;

    let isMounted = true;
    const supabase = createSupabaseBrowserClient();
    const channelName = `notifications:inbox:${user.id}`;

    // Clean up any pre-existing or lingering channel with this name before subscribing
    const existingChannel = supabase.getChannels().find(
      (ch: RealtimeChannel) => ch.topic === `realtime:${channelName}` || ch.topic === channelName
    );
    if (existingChannel) {
      supabase.removeChannel(existingChannel);
    }

    const channel = supabase
      .channel(channelName)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "notifications",
          filter: `user_id=eq.${user.id}`,
        },
        (payload: RealtimePostgresChangesPayload<Record<string, unknown>>) => {
          if (!isMounted) return;
          const newItem = payload.new as unknown as NotificationItem;
          setUnreadCount((prev) => {
            const next = prev + 1;
            const cached = notificationSyncCache.get(user.id);
            if (cached?.snapshot) cached.snapshot.unreadCount = next;
            return next;
          });
          setTotalCount((prev) => {
            const next = prev + 1;
            const cached = notificationSyncCache.get(user.id);
            if (cached?.snapshot) cached.snapshot.totalCount = next;
            return next;
          });
          setRealtimeNewItems((prev) => [newItem, ...prev]);
        }
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "notifications",
          filter: `user_id=eq.${user.id}`,
        },
        (payload: RealtimePostgresChangesPayload<Record<string, unknown>>) => {
          if (!isMounted) return;
          const updated = payload.new as unknown as NotificationItem;
          const old = payload.old as unknown as Partial<NotificationItem>;
          // If was marked read
          if (updated.read_at && !old.read_at) {
            setUnreadCount((prev) => {
              const next = Math.max(0, prev - 1);
              const cached = notificationSyncCache.get(user.id);
              if (cached?.snapshot) cached.snapshot.unreadCount = next;
              return next;
            });
          }
        }
      )
      .subscribe();

    return () => {
      isMounted = false;
      supabase.removeChannel(channel);
    };
  }, [user?.id]);

  const consumeRealtimeItems = useCallback(() => {
    setRealtimeNewItems([]);
  }, []);

  const value = useMemo<NotificationContextValue>(
    () => ({
      unreadCount,
      setUnreadCount,
      totalCount,
      setTotalCount,
      realtimeNewItems,
      consumeRealtimeItems,
      refreshUnreadCount,
    }),
    [unreadCount, totalCount, realtimeNewItems, consumeRealtimeItems, refreshUnreadCount]
  );

  return (
    <NotificationContext.Provider value={value}>
      {children}
    </NotificationContext.Provider>
  );
}

export function useNotification(): NotificationContextValue {
  const context = useContext(NotificationContext);
  if (!context) {
    // Safe graceful fallback if rendered outside NotificationProvider
    return {
      unreadCount: 0,
      setUnreadCount: () => {},
      totalCount: 0,
      setTotalCount: () => {},
      realtimeNewItems: [],
      consumeRealtimeItems: () => {},
      refreshUnreadCount: async () => {},
    };
  }
  return context;
}
