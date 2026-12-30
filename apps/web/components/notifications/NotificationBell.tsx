"use client";

import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
  useSyncExternalStore,
} from "react";
import dynamic from "next/dynamic";
import { createPortal } from "react-dom";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import { Bell } from "lucide-react";
import { useCurrentUser } from "@/components/auth/CurrentUserContext";
import { useNotification } from "./NotificationContext";
import { capNotificationCount } from "@reachinternational/utils";
import { Drawer } from "@/components/ui/Drawer";
import { haptics } from "@/lib/haptics";
import {
  lockMobileScrollChrome,
  unlockMobileScrollChrome,
} from "@/lib/navigation/mobileScrollChromeStore";
import { cn } from "@/lib/utils";

const loadNotificationPanel = () =>
  import("./NotificationPanel").then((m) => m.NotificationPanel);

const NotificationPanel = dynamic(loadNotificationPanel, {
  ssr: false,
  loading: () => (
    <div
      role="dialog"
      aria-label="Loading notifications"
      className="flex flex-col w-full h-[360px] bg-[var(--color-canvas)] p-4 space-y-3"
    >
      <div className="h-5 w-28 rounded bg-[var(--color-hairline-soft-surface)] animate-pulse" />
      <div className="h-14 w-full rounded-lg bg-[var(--color-hairline-soft-surface)] animate-pulse" />
      <div className="h-14 w-full rounded-lg bg-[var(--color-hairline-soft-surface)] animate-pulse" />
      <div className="h-14 w-full rounded-lg bg-[var(--color-hairline-soft-surface)] animate-pulse" />
    </div>
  ),
});

export interface NotificationBellProps {
  className?: string;
  count?: number;
  initialUnreadCount?: number;
  placement?: "header" | "sidebar";
  /** Renders a 44x44 hit target wrapping a crisp 34x34 circular hairline surface for the mobile top header */
  mobileCompact?: boolean;
}

const subscribeDesktopQuery = (callback: () => void) => {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  const mq = window.matchMedia("(min-width: 1024px)");
  mq.addEventListener("change", callback);
  return () => mq.removeEventListener("change", callback);
};

const getDesktopSnapshot = () => {
  if (typeof window === "undefined") return false;
  if (typeof window.matchMedia === "function") {
    return window.matchMedia("(min-width: 1024px)").matches;
  }
  return window.innerWidth >= 1024;
};

export function NotificationBell({
  className = "",
  count: propCount,
  placement,
  mobileCompact = false,
}: NotificationBellProps) {
  const { role } = useCurrentUser();
  const {
    unreadCount: contextUnreadCount,
    setUnreadCount,
    totalCount,
    setTotalCount,
    realtimeNewItems,
    consumeRealtimeItems,
  } = useNotification();

  // Use prop count if explicitly provided, otherwise live context count
  const unreadCount = typeof propCount === "number" ? propCount : contextUnreadCount;

  const [isOpen, setIsOpen] = useState(false);
  const [isSwinging, setIsSwinging] = useState(false);
  const [direction, setDirection] = useState<"up" | "down">("up");
  const hasMountedRef = useRef(false);
  const prevCountRef = useRef(unreadCount);

  // Desktop vs Mobile/Tablet detection via matchMedia external store (fires only across 1024px boundary)
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false
  );

  const isDesktop = useSyncExternalStore(
    subscribeDesktopQuery,
    getDesktopSnapshot,
    () => false
  );

  const buttonRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const shouldReduceMotion = useReducedMotion();

  // Trigger bell swing and rolling direction only on genuinely new notifications
  useEffect(() => {
    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      prevCountRef.current = unreadCount;
      return;
    }

    if (unreadCount > prevCountRef.current) {
      setDirection("up");
      if (!shouldReduceMotion) {
        setIsSwinging(true);
        const timer = setTimeout(() => setIsSwinging(false), 700);
        return () => clearTimeout(timer);
      }
    } else if (unreadCount < prevCountRef.current) {
      setDirection("down");
    }

    prevCountRef.current = unreadCount;
  }, [unreadCount, shouldReduceMotion]);

  // Dynamic Popover Coordinates for Desktop (adaptive to sidebar or header placement)
  const [popoverPos, setPopoverPos] = useState<{
    top: number;
    left?: number;
    right?: number;
  }>({
    top: 64,
    left: 292,
  });

  // Update popover coordinates when opening on desktop
  const updatePosition = useCallback(() => {
    if (!buttonRef.current) return;
    const rect = buttonRef.current.getBoundingClientRect();
    const popoverWidth = 420;
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;

    // Detect if button is on the left half of screen (sidebar) vs right half (header)
    const isLeftSide = placement === "sidebar" || rect.left < viewportWidth / 2;

    if (isLeftSide) {
      // Sidebar placement: anchor to the left, opening cleanly beside the sidebar
      const leftOffset = Math.max(
        16,
        Math.min(rect.right + 12, viewportWidth - popoverWidth - 16)
      );
      const topOffset = Math.max(
        16,
        Math.min(rect.top, viewportHeight - 560)
      );
      setPopoverPos({ top: topOffset, left: leftOffset, right: undefined });
    } else {
      // Header placement: anchor from the right edge
      const rightOffset = Math.max(16, viewportWidth - rect.right);
      const topOffset = rect.bottom + 8;
      setPopoverPos({ top: topOffset, right: rightOffset, left: undefined });
    }
  }, [placement]);

  useEffect(() => {
    if (isOpen && isDesktop) {
      updatePosition();
      window.addEventListener("resize", updatePosition);
      window.addEventListener("scroll", updatePosition, true);
      return () => {
        window.removeEventListener("resize", updatePosition);
        window.removeEventListener("scroll", updatePosition, true);
      };
    }
  }, [isOpen, isDesktop, updatePosition]);

  // Click outside listener for desktop popover
  useEffect(() => {
    if (!isOpen || !isDesktop) return;

    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        popoverRef.current &&
        !popoverRef.current.contains(target) &&
        buttonRef.current &&
        !buttonRef.current.contains(target)
      ) {
        setIsOpen(false);
      }
    };

    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsOpen(false);
        buttonRef.current?.focus();
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [isOpen, isDesktop]);

  // Lock mobile header/nav visibility while the mobile notification drawer is open
  useEffect(() => {
    if (!mobileCompact || !isOpen) return;
    lockMobileScrollChrome("mobile-notification-drawer");
    return () => unlockMobileScrollChrome("mobile-notification-drawer");
  }, [mobileCompact, isOpen]);

  const toggleOpen = () => {
    if (mobileCompact) {
      haptics.tap();
    }
    setIsOpen((prev) => !prev);
  };

  const badgeText = capNotificationCount(unreadCount);
  const accessibleLabel = useMemo(() => {
    if (unreadCount <= 0) return "Notifications, no unread";
    return badgeText !== String(unreadCount)
      ? `Notifications, ${badgeText} unread (${unreadCount} total)`
      : `Notifications, ${unreadCount} unread`;
  }, [unreadCount, badgeText]);

  const bellIconAndBadge = (
    <>
      {/* Swinging Bell Container */}
      <motion.div
        animate={
          isSwinging && !shouldReduceMotion
            ? {
                rotate: [0, 18, -14, 10, -6, 2, 0],
              }
            : { rotate: 0 }
        }
        transition={{
          duration: 0.65,
          ease: "easeOut",
        }}
        style={{ transformOrigin: "top center" }}
        className="flex items-center justify-center shrink-0"
      >
        <Bell
          className={mobileCompact ? "h-[15px] w-[15px]" : "h-4.5 w-4.5"}
          strokeWidth={mobileCompact ? 1.9 : 2}
          aria-hidden
        />
      </motion.div>

      {/* Spring-based Unread Badge with Rolling Count */}
      <AnimatePresence mode="wait">
        {unreadCount > 0 && (
          <motion.span
            key="unread-badge"
            initial={
              shouldReduceMotion
                ? { opacity: 0 }
                : { scale: 0, opacity: 0 }
            }
            animate={{ scale: 1, opacity: 1 }}
            exit={
              shouldReduceMotion
                ? { opacity: 0 }
                : { scale: 0, opacity: 0 }
            }
            transition={{
              type: "spring",
              stiffness: 500,
              damping: 25,
            }}
            className={cn(
              "absolute flex items-center justify-center min-w-[17px] h-[17px] px-1 rounded-full bg-[#0369a1] text-[9.5px] font-bold text-white font-mono ring-2 leading-none select-none pointer-events-none",
              placement === "sidebar"
                ? "-top-1 -right-1 ring-[var(--color-canvas-elevated)]"
                : mobileCompact
                  ? "-top-1 -right-1 ring-[var(--color-canvas)]"
                  : "-top-0.5 -right-0.5 ring-[var(--color-canvas)] shadow-xs"
            )}
          >
            {/* Rolling Count Animation */}
            <span className="relative overflow-hidden h-[12px] flex items-center justify-center">
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.span
                  key={badgeText}
                  initial={
                    shouldReduceMotion
                      ? { opacity: 0 }
                      : { y: direction === "up" ? 8 : -8, opacity: 0 }
                  }
                  animate={{ y: 0, opacity: 1 }}
                  exit={
                    shouldReduceMotion
                      ? { opacity: 0 }
                      : { y: direction === "up" ? -8 : 8, opacity: 0 }
                  }
                  transition={{
                    type: "spring",
                    stiffness: 450,
                    damping: 26,
                  }}
                  className="inline-block leading-none"
                >
                  {badgeText}
                </motion.span>
              </AnimatePresence>
            </span>
          </motion.span>
        )}
      </AnimatePresence>
    </>
  );

  return (
    <>
      {/* Bell Button */}
      <button
        ref={buttonRef}
        type="button"
        onClick={toggleOpen}
        onMouseEnter={() => {
          void loadNotificationPanel();
        }}
        onFocus={() => {
          void loadNotificationPanel();
        }}
        aria-label={accessibleLabel}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        title={accessibleLabel}
        className={cn(
          mobileCompact
            ? "group relative flex items-center justify-center h-11 w-11 min-h-[44px] min-w-[44px] rounded-full touch-manipulation [-webkit-tap-highlight-color:transparent] transition-[transform,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.96] active:duration-[85ms] motion-reduce:transition-none motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-primary)] cursor-pointer shrink-0 select-none"
            : cn(
                "relative flex items-center justify-center h-8.5 w-8.5 rounded-sm touch-manipulation [-webkit-tap-highlight-color:transparent] transition-[background-color,border-color,color,box-shadow,scale] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none motion-reduce:active:scale-100 cursor-pointer shrink-0 select-none",
                isOpen
                  ? "bg-[var(--color-hairline-soft-surface)] text-[var(--color-ink)] shadow-[inset_0_0_0_1px_var(--color-hairline)]"
                  : "text-[var(--color-mute)] hover:text-[var(--color-ink)] hover:bg-[var(--color-hairline-soft-surface)]",
                "active:scale-[0.98] active:bg-[var(--color-hairline)]/70 active:duration-[85ms] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-primary)]"
              ),
          className
        )}
      >
        {mobileCompact ? (
          <span
            className={cn(
              "relative flex items-center justify-center h-[34px] w-[34px] rounded-full border border-[var(--color-hairline)] transition-colors duration-150",
              isOpen
                ? "bg-[var(--color-hairline-soft-surface)] text-[var(--color-ink)]"
                : "bg-[var(--color-canvas-elevated)] text-[var(--color-ink)]/85 group-hover:text-[var(--color-ink)] group-hover:bg-[var(--color-hairline-soft-surface)]"
            )}
          >
            {bellIconAndBadge}
          </span>
        ) : (
          bellIconAndBadge
        )}

        {/* Screen Reader Live Count Announcement */}
        <span className="sr-only" aria-live="polite">
          {accessibleLabel}
        </span>
      </button>

      {/* Render Panel: Desktop Popover vs Mobile/Tablet Drawer */}
      {mounted &&
        (isDesktop ? (
          // Desktop Floating Popover
          createPortal(
            <AnimatePresence>
              {isOpen && (
                <div
                  ref={popoverRef}
                  style={{
                    position: "fixed",
                    top: popoverPos.top,
                    left: popoverPos.left,
                    right: popoverPos.right,
                    width: 420,
                    maxWidth: "calc(100vw - 32px)",
                    zIndex: 60,
                  }}
                >
                  <motion.div
                    initial={
                      shouldReduceMotion
                        ? { opacity: 0 }
                        : { opacity: 0, scale: 0.96, y: -8 }
                    }
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={
                      shouldReduceMotion
                        ? { opacity: 0 }
                        : { opacity: 0, scale: 0.96, y: -8 }
                    }
                    transition={{ duration: 0.15, ease: "easeOut" }}
                    className="rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)] shadow-2xl overflow-hidden"
                  >
                    <NotificationPanel
                      isOpen={isOpen}
                      onClose={() => setIsOpen(false)}
                      userRole={role || undefined}
                      unreadCount={unreadCount}
                      onUnreadCountChange={setUnreadCount}
                      totalCount={totalCount}
                      onTotalCountChange={setTotalCount}
                      realtimeNewItems={realtimeNewItems}
                      onConsumeRealtimeItems={consumeRealtimeItems}
                      isMobile={false}
                    />
                  </motion.div>
                </div>
              )}
            </AnimatePresence>,
            document.body
          )
        ) : (
          // Mobile & Tablet Slide-over Drawer
          <Drawer
            open={isOpen}
            onClose={() => setIsOpen(false)}
            position="right"
            size="md"
            hideHeader={true}
            bodyClassName="p-0 flex-1 flex flex-col h-full overflow-hidden"
            className="p-0 sm:max-w-md w-full"
          >
            <div className="h-full w-full flex flex-col bg-[var(--color-canvas)]">
              {isOpen ? (
                <NotificationPanel
                  isOpen={isOpen}
                  onClose={() => setIsOpen(false)}
                  userRole={role || undefined}
                  unreadCount={unreadCount}
                  onUnreadCountChange={setUnreadCount}
                  totalCount={totalCount}
                  onTotalCountChange={setTotalCount}
                  realtimeNewItems={realtimeNewItems}
                  onConsumeRealtimeItems={consumeRealtimeItems}
                  isMobile={true}
                />
              ) : null}
            </div>
          </Drawer>
        ))}
    </>
  );
}
