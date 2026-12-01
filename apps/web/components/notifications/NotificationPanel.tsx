"use client";

import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useTransition,
  useMemo,
} from "react";
import { useRouter } from "next/navigation";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import type { NotificationItem, NotificationCursor } from "@reachinternational/types";
import {
  getNotificationsAction,
  markNotificationsReadAction,
  markAllNotificationsReadAction,
  deleteNotificationAction,
} from "@/app/actions/notifications";
import { NotificationItemRow } from "./NotificationItemRow";
import { SwipeToDelete } from "@/components/spectrumui/swipe-to-delete";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import {
  CheckCheck,
  X,
  RefreshCw,
  ArrowUp,
  AlertCircle,
  ArrowLeft,
  ChevronDown,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { capNotificationCount } from "@reachinternational/utils";

export interface NotificationPanelProps {
  isOpen: boolean;
  onClose: () => void;
  userRole?: string;
  unreadCount: number;
  onUnreadCountChange: (count: number | ((prev: number) => number)) => void;
  totalCount?: number;
  onTotalCountChange?: (count: number | ((prev: number) => number)) => void;
  realtimeNewItems: NotificationItem[];
  onConsumeRealtimeItems: () => void;
  isMobile?: boolean;
}

interface TabData {
  items: NotificationItem[];
  nextCursor: NotificationCursor | null;
  hasMore: boolean;
  isLoaded: boolean;
}

const PAGE_SIZE = 25;

export function NotificationPanel({
  isOpen,
  onClose,
  userRole,
  unreadCount,
  onUnreadCountChange,
  totalCount: initialTotalCount,
  onTotalCountChange,
  realtimeNewItems,
  onConsumeRealtimeItems,
  isMobile = false,
}: NotificationPanelProps) {
  const router = useRouter();
  const shouldReduceMotion = useReducedMotion();

  // Tab Filter: Unread is default selected per UX specification
  const [filter, setFilter] = useState<"all" | "unread">("unread");
  const [totalCount, setTotalCount] = useState<number>(initialTotalCount ?? 0);

  // Synchronize totalCount when parent changes
  useEffect(() => {
    if (typeof initialTotalCount === "number") {
      setTotalCount(initialTotalCount);
    }
  }, [initialTotalCount]);

  // Dual-cache state: holds memoized lists for both "unread" and "all" tabs
  const [tabsData, setTabsData] = useState<Record<"all" | "unread", TabData>>({
    unread: { items: [], nextCursor: null, hasMore: false, isLoaded: false },
    all: { items: [], nextCursor: null, hasMore: false, isLoaded: false },
  });

  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // Set when a row is optimistically removed so the next layout pass can move
  // focus to the list container (never dropping focus to <body>).
  const justDeletedRef = useRef(false);

  // Synchronized ref to tabsData to prevent stale closures without re-triggering callbacks.
  // Updated after commit: writing a ref during render is unsafe under concurrent rendering.
  const tabsDataRef = useRef(tabsData);
  useEffect(() => {
    tabsDataRef.current = tabsData;
  }, [tabsData]);

  // Memoized individual collections for zero-cost reactive selectors
  const memoizedUnreadItems = useMemo(
    () => tabsData.unread.items,
    [tabsData.unread.items]
  );

  const memoizedAllItems = useMemo(
    () => tabsData.all.items,
    [tabsData.all.items]
  );

  // Active items memoized directly from the selected tab's memoized collection
  const activeItems = useMemo(
    () => (filter === "unread" ? memoizedUnreadItems : memoizedAllItems),
    [filter, memoizedUnreadItems, memoizedAllItems]
  );

  const activeHasMore = useMemo(
    () => tabsData[filter].hasMore,
    [tabsData, filter]
  );

  // Initial load or tab fetch with memoized cache preservation
  const loadTabInitialItems = useCallback(
    async (targetFilter: "all" | "unread", forceRefresh = false) => {
      if (!forceRefresh && tabsDataRef.current[targetFilter].isLoaded) {
        return;
      }

      setIsLoading(true);
      setError(null);
      try {
        const res = await getNotificationsAction({
          limit: PAGE_SIZE,
          filter: targetFilter,
        });

        if (res.success && res.data) {
          if (typeof res.data.unread_count === "number") {
            onUnreadCountChange(res.data.unread_count);
          }
          if (typeof res.data.total_count === "number") {
            setTotalCount(res.data.total_count);
            onTotalCountChange?.(res.data.total_count);
          } else {
            setTotalCount((prev) =>
              Math.max(prev, res.data!.items.length, res.data!.unread_count || 0)
            );
          }

          setTabsData((prev) => ({
            ...prev,
            [targetFilter]: {
              items: res.data!.items,
              nextCursor: res.data!.next_cursor,
              hasMore: res.data!.has_more,
              isLoaded: true,
            },
          }));
        } else {
          setError(res.error || "Failed to load notifications");
        }
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "Error fetching notifications");
      } finally {
        setIsLoading(false);
      }
    },
    [onUnreadCountChange, onTotalCountChange]
  );

  // Trigger load when opened or when switching to an unpopulated tab
  useEffect(() => {
    if (isOpen) {
      loadTabInitialItems(filter);
    }
  }, [isOpen, filter, loadTabInitialItems]);

  // Keyset cursor pagination (infinite scroll for active tab)
  const handleLoadMore = useCallback(async () => {
    const currentTab = tabsDataRef.current[filter];
    if (!currentTab.hasMore || isLoadingMore || !currentTab.nextCursor) return;

    setIsLoadingMore(true);
    try {
      const res = await getNotificationsAction({
        limit: PAGE_SIZE,
        filter,
        cursor_created_at: currentTab.nextCursor.created_at,
        cursor_id: currentTab.nextCursor.id,
      });

      if (res.success && res.data) {
        setTabsData((prev) => {
          const tab = prev[filter];
          const existingIds = new Set(tab.items.map((i) => i.id));
          const newUnique = res.data!.items.filter((i) => !existingIds.has(i.id));
          return {
            ...prev,
            [filter]: {
              ...tab,
              items: [...tab.items, ...newUnique],
              nextCursor: res.data!.next_cursor,
              hasMore: res.data!.has_more,
            },
          };
        });

        if (typeof res.data.total_count === "number") {
          setTotalCount(res.data.total_count);
          onTotalCountChange?.(res.data.total_count);
        }
      }
    } catch {
      // ignore pagination fetch failure
    } finally {
      setIsLoadingMore(false);
    }
  }, [filter, isLoadingMore, onTotalCountChange]);

  // Setup intersection observer on bottom sentinel
  useEffect(() => {
    if (!isOpen || !activeHasMore || isLoadingMore) return;

    const sentinel = sentinelRef.current;
    const container = scrollContainerRef.current;
    if (!sentinel || !container) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) {
          handleLoadMore();
        }
      },
      {
        root: container,
        rootMargin: "350px",
        threshold: 0,
      }
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [isOpen, activeHasMore, isLoadingMore, handleLoadMore]);

  // Complementary scroll-to-load listener for maximum browser resilience
  const handleScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      if (!activeHasMore || isLoadingMore) return;
      const target = e.currentTarget;
      const scrollBottom = target.scrollHeight - target.scrollTop - target.clientHeight;
      if (scrollBottom < 350) {
        handleLoadMore();
      }
    },
    [activeHasMore, isLoadingMore, handleLoadMore]
  );

  // Focus handoff after a delete: if focus was lost to <body> (the removed row
  // was focused), move it to the list container so keyboard users never drop
  // out of the list.
  useEffect(() => {
    if (!justDeletedRef.current) return;
    justDeletedRef.current = false;
    const active = document.activeElement;
    if (!active || active === document.body || !document.body.contains(active)) {
      scrollContainerRef.current?.focus();
    }
  }, [activeItems]);

  // Optimistic Item Deletion (Single row removal via swipe or hover trash icon)
  const handleDeleteItem = useCallback(
    async (itemOrId: string | NotificationItem) => {
      const itemId = typeof itemOrId === "string" ? itemOrId : itemOrId.id;
      const currentTab = tabsDataRef.current[filter];
      const targetItem =
        currentTab.items.find((i) => i.id === itemId) ||
        tabsDataRef.current.all.items.find((i) => i.id === itemId) ||
        tabsDataRef.current.unread.items.find((i) => i.id === itemId);

      const wasUnread = targetItem ? !targetItem.read_at : false;

      // Request focus handoff on the next items change (only when a row actually disappears)
      if (targetItem) {
        justDeletedRef.current = true;
      }

      // Optimistic state removal from both memoized tab caches
      setTabsData((prev) => ({
        all: {
          ...prev.all,
          items: prev.all.items.filter((i) => i.id !== itemId),
        },
        unread: {
          ...prev.unread,
          items: prev.unread.items.filter((i) => i.id !== itemId),
        },
      }));

      if (wasUnread) {
        onUnreadCountChange((prev) => Math.max(0, prev - 1));
      }
      setTotalCount((prev) => Math.max(0, prev - 1));
      onTotalCountChange?.((prev) => Math.max(0, prev - 1));

      // Background Server Action deletion
      startTransition(async () => {
        try {
          await deleteNotificationAction({ notification_ids: [itemId] });
        } catch {
          // ignore background sync error
        }
      });
    },
    [filter, onUnreadCountChange, onTotalCountChange]
  );

  // Optimistic Mark Read on Item Click (updates both unread and all memoized caches)
  const handleItemClick = useCallback(
    async (item: NotificationItem, targetUrl?: string) => {
      if (!item.read_at) {
        const nowIso = new Date().toISOString();

        // Optimistically update both memoized caches
        setTabsData((prev) => ({
          all: {
            ...prev.all,
            items: prev.all.items.map((i) =>
              i.id === item.id ? { ...i, read_at: nowIso } : i
            ),
          },
          unread: {
            ...prev.unread,
            items: prev.unread.items.map((i) =>
              i.id === item.id ? { ...i, read_at: nowIso } : i
            ),
          },
        }));

        onUnreadCountChange((prev) => Math.max(0, prev - 1));

        // Background Server Action
        startTransition(async () => {
          try {
            await markNotificationsReadAction({ notification_ids: [item.id] });
          } catch {
            // Background sync error handled gracefully
          }
        });
      }

      // Navigate if route is available
      if (targetUrl) {
        onClose();
        router.push(targetUrl);
      }
    },
    [onUnreadCountChange, onClose, router]
  );

  // Mark all as read (updates both memoized caches optimistically)
  const handleMarkAllRead = useCallback(async () => {
    if (unreadCount === 0) return;

    const prevTabs = tabsDataRef.current;
    const prevCount = unreadCount;
    const nowIso = new Date().toISOString();

    setTabsData((prev) => ({
      all: {
        ...prev.all,
        items: prev.all.items.map((i) => ({ ...i, read_at: nowIso })),
      },
      unread: {
        ...prev.unread,
        items: prev.unread.items.map((i) => ({ ...i, read_at: nowIso })),
      },
    }));
    onUnreadCountChange(0);

    startTransition(async () => {
      try {
        const res = await markAllNotificationsReadAction({});
        if (!res.success) {
          // Rollback on failure
          setTabsData(prevTabs);
          onUnreadCountChange(prevCount);
        }
      } catch {
        setTabsData(prevTabs);
        onUnreadCountChange(prevCount);
      }
    });
  }, [unreadCount, onUnreadCountChange]);

  // Insert realtime items smoothly into memoized collections
  const handleApplyRealtimeItems = useCallback(() => {
    if (realtimeNewItems.length === 0) return;

    setTotalCount((prev) => prev + realtimeNewItems.length);

    setTabsData((prev) => {
      const updateTab = (tab: TabData) => {
        const existingIds = new Set(tab.items.map((i) => i.id));
        const fresh = realtimeNewItems.filter((i) => !existingIds.has(i.id));
        return {
          ...tab,
          items: [...fresh, ...tab.items],
        };
      };

      return {
        all: updateTab(prev.all),
        unread: updateTab(prev.unread),
      };
    });

    onConsumeRealtimeItems();

    if (panelRef.current) {
      panelRef.current.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, [realtimeNewItems, onConsumeRealtimeItems]);

  if (!isOpen) return null;

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label="Notifications inbox"
      aria-modal="true"
      className={cn(
        "flex flex-col w-full bg-[var(--color-canvas)] overflow-hidden",
        isMobile
          ? "h-full rounded-none"
          : "h-full max-h-[85vh] sm:max-h-[600px] rounded-xl"
      )}
    >
      {/* Header Bar */}
      <div className="shrink-0 flex items-center justify-between px-3 sm:px-4 py-2.5 sm:py-3 border-b border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] select-none">
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
          {/* Mobile Back button (Arrow only) */}
          {isMobile && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Back to dashboard"
              className="flex items-center justify-center h-8 w-8 -ml-1 text-[var(--color-ink)] hover:bg-[var(--color-hairline-soft-surface)] rounded-lg transition-colors cursor-pointer select-none active:scale-95 shrink-0"
            >
              <ArrowLeft className="h-4.5 w-4.5 text-[var(--color-ink)]" />
            </button>
          )}

          <h3 className="text-sm sm:text-base font-semibold text-[var(--color-ink)] tracking-tight truncate">
            Notifications
          </h3>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {/* Mark all as read action */}
          <button
            type="button"
            onClick={handleMarkAllRead}
            disabled={unreadCount === 0 || isPending}
            className={cn(
              "flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer select-none",
              unreadCount > 0
                ? "text-sky-600 dark:text-sky-400 hover:bg-sky-500/10 active:scale-95"
                : "text-[var(--color-mute)] opacity-50 cursor-not-allowed"
            )}
            title="Mark all as read"
          >
            <CheckCheck className="h-3.5 w-3.5" />
            <span className="text-xs font-medium">Mark all read</span>
          </button>

          {/* Desktop Close button */}
          {!isMobile && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close notification panel"
              className="flex items-center justify-center h-7.5 w-7.5 rounded-lg text-[var(--color-mute)] hover:text-[var(--color-ink)] hover:bg-[var(--color-hairline-soft-surface)] transition-colors cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Filter Tabs Strip (Unread is default selected) */}
      <div className="shrink-0 flex items-center gap-1.5 px-3 py-2 border-b border-[var(--color-hairline)] bg-[var(--color-canvas)]">
        <button
          type="button"
          onClick={() => setFilter("unread")}
          className={cn(
            "flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-all cursor-pointer select-none",
            filter === "unread"
              ? "bg-[var(--color-ink)] text-[var(--color-canvas)] shadow-2xs font-semibold"
              : "text-[var(--color-mute)] hover:text-[var(--color-ink)] hover:bg-[var(--color-hairline-soft-surface)]"
          )}
        >
          <span>Unread</span>
          <span
            className={cn(
              "inline-flex items-center justify-center min-w-[18px] h-4.5 px-1.5 rounded-full text-[10px] font-bold font-mono leading-none transition-colors",
              filter === "unread"
                ? "bg-sky-400 text-sky-950"
                : unreadCount > 0
                  ? "bg-sky-500/20 text-sky-600 dark:text-sky-400"
                  : "bg-[var(--color-hairline-soft-surface)] text-[var(--color-mute)]"
            )}
          >
            {capNotificationCount(unreadCount)}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setFilter("all")}
          className={cn(
            "flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-all cursor-pointer select-none",
            filter === "all"
              ? "bg-[var(--color-ink)] text-[var(--color-canvas)] shadow-2xs font-semibold"
              : "text-[var(--color-mute)] hover:text-[var(--color-ink)] hover:bg-[var(--color-hairline-soft-surface)]"
          )}
        >
          <span>All</span>
          <span
            className={cn(
              "inline-flex items-center justify-center min-w-[18px] h-4.5 px-1.5 rounded-full text-[10px] font-bold font-mono leading-none transition-colors",
              filter === "all"
                ? "bg-[var(--color-canvas)] text-[var(--color-ink)] opacity-95"
                : "bg-[var(--color-hairline-soft-surface)] text-[var(--color-mute)]"
            )}
          >
            {capNotificationCount(totalCount)}
          </span>
        </button>
      </div>

      {/* Floating "N new notifications" pill */}
      <AnimatePresence>
        {realtimeNewItems.length > 0 && (
          <motion.div
            initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -10 }}
            transition={{ duration: 0.15 }}
            className="absolute top-24 left-1/2 -translate-x-1/2 z-20"
          >
            <button
              type="button"
              onClick={handleApplyRealtimeItems}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium shadow-md transition-transform active:scale-95 cursor-pointer"
            >
              <ArrowUp className="h-3.5 w-3.5" />
              <span>
                {realtimeNewItems.length}{" "}
                {realtimeNewItems.length === 1 ? "new alert" : "new alerts"} • Click to load
              </span>
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Scrollable Notification List */}
      <div
        ref={scrollContainerRef}
        tabIndex={-1}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto overscroll-contain divide-y divide-[var(--color-hairline)] focus:outline-none"
      >
        {isLoading && activeItems.length === 0 ? (
          // Initial Skeleton Loading
          <div className="p-3 space-y-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="flex flex-col gap-2 p-3 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)]">
                <div className="flex items-center justify-between">
                  <Skeleton className="h-3.5 w-1/2" />
                  <Skeleton className="h-3 w-14" />
                </div>
                <Skeleton className="h-3 w-4/5" />
                <Skeleton className="h-2.5 w-1/3" />
              </div>
            ))}
          </div>
        ) : error && activeItems.length === 0 ? (
          // Error State
          <div className="flex flex-col items-center justify-center p-8 text-center space-y-3">
            <div className="flex items-center justify-center h-10 w-10 rounded-full bg-rose-500/10 text-rose-600 dark:text-rose-400">
              <AlertCircle className="h-5 w-5" />
            </div>
            <p className="text-xs font-medium text-[var(--color-ink)] max-w-xs">
              {error}
            </p>
            <button
              type="button"
              onClick={() => loadTabInitialItems(filter, true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-canvas)] text-xs font-medium text-[var(--color-ink)] hover:bg-[var(--color-hairline-soft-surface)] transition-colors cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Retry</span>
            </button>
          </div>
        ) : activeItems.length === 0 ? (
          // Empty State
          <div className="py-12 px-4">
            <EmptyState
              variant="empty"
              compact
              title={filter === "unread" ? "All caught up" : "No notifications"}
              description={
                filter === "unread"
                  ? "You have no unread notifications right now."
                  : "Important shift, machine, and approval updates will appear here."
              }
            />
          </div>
        ) : (
          // Notification Rows with iOS-style SwipeToDelete & Desktop Hover Actions.
          // AnimatePresence + keyed children + layout: rows that fully collapse
          // are removed and remaining siblings reflow (FLIP).
          <>
            <AnimatePresence initial={false} mode="popLayout">
              {activeItems.map((item) => (
                <motion.div
                  key={item.id}
                  layout
                  exit={{ opacity: 0, transition: { duration: 0 } }}
                  className="relative"
                >
                  <SwipeToDelete
                    label={`notification: ${item.title}`}
                    onDelete={() => handleDeleteItem(item.id)}
                    revealOnHover={false}
                    className="w-full border-b border-[var(--color-hairline)] last:border-b-0"
                  >
                    <NotificationItemRow
                      item={item}
                      userRole={userRole}
                      onItemClick={handleItemClick}
                      onDelete={() => handleDeleteItem(item.id)}
                    />
                  </SwipeToDelete>
                </motion.div>
              ))}
            </AnimatePresence>

            {/* Pagination Sentinel & Skeleton Loader during infinite pagination */}
            <div ref={sentinelRef} className="w-full flex flex-col items-center justify-center p-2 min-h-[32px]">
              {isLoadingMore && (
                <div className="w-full p-2 space-y-2 animate-in fade-in duration-200">
                  {Array.from({ length: 2 }).map((_, i) => (
                    <div
                      key={i}
                      className="flex flex-col gap-1.5 p-3 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)]/60"
                    >
                      <div className="flex items-center justify-between">
                        <Skeleton className="h-3.5 w-2/5" />
                        <Skeleton className="h-3 w-12" />
                      </div>
                      <Skeleton className="h-3 w-3/4" />
                    </div>
                  ))}
                </div>
              )}

              {/* Load More Fallback Button for immediate accessibility */}
              {activeHasMore && !isLoadingMore && (
                <button
                  type="button"
                  onClick={handleLoadMore}
                  className="flex items-center gap-1.5 my-2 px-3 py-1.5 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] hover:bg-[var(--color-hairline-soft-surface)] text-[11px] font-mono font-medium text-[var(--color-mute)] hover:text-[var(--color-ink)] transition-colors cursor-pointer select-none"
                >
                  <ChevronDown className="h-3 w-3" />
                  <span>Load more notifications</span>
                </button>
              )}

              {!activeHasMore && activeItems.length > 5 && (
                <p className="py-2.5 text-[11px] text-[var(--color-mute)] font-mono opacity-60">
                  All notifications loaded
                </p>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
