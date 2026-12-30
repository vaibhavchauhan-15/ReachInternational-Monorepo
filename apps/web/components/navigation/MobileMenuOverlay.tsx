"use client";

import {
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronRight, LogOut, Moon, Sun, X } from "lucide-react";
import { getNavForRole, labelFor } from "@reachinternational/permissions";
import type { UserRole } from "@reachinternational/types";
import { useTheme } from "@/components/theme/ThemeProvider";
import { haptics } from "@/lib/haptics";
import {
  closeMenu,
  useIsMenuOpen,
  useIsMobileViewport,
} from "@/lib/navigation/menuStore";
import { markMobileNavIntent } from "@/lib/navigation/mobileTransitionStore";
import {
  lockMobileScrollChrome,
  unlockMobileScrollChrome,
} from "@/lib/navigation/mobileScrollChromeStore";
import { getNavIcon } from "./navIcons";
import { resolveWebCanonicalHref } from "@/lib/navigation";

interface OverlayNavItem {
  key: string;
  label: string;
  href: string;
  icon: string;
  match: readonly string[] | string[];
}

export interface MobileMenuOverlayProps {
  role: UserRole;
  user?: {
    full_name?: string | null;
    email?: string | null;
  };
  onRequestLogout: () => void;
}

const ROLE_BADGE_MAP: Record<
  string,
  { label: string; className: string }
> = {
  super_admin: {
    label: "Super Admin",
    className:
      "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/20",
  },
  admin: {
    label: "Admin",
    className:
      "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/20",
  },
  manager: {
    label: "Manager",
    className:
      "bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/20",
  },
  supervisor: {
    label: "Supervisor",
    className:
      "bg-teal-500/10 text-teal-700 dark:text-teal-300 border-teal-500/20",
  },
  hr: {
    label: "HR",
    className:
      "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20",
  },
  operator: {
    label: "Operator",
    className:
      "bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/20",
  },
  sales: {
    label: "Sales",
    className:
      "bg-violet-500/10 text-violet-700 dark:text-violet-300 border-violet-500/20",
  },
  marketing: {
    label: "Marketing",
    className:
      "bg-pink-500/10 text-pink-700 dark:text-pink-300 border-pink-500/20",
  },
};

function isNavItemActive(item: OverlayNavItem, pathname: string): boolean {
  if (item.match && item.match.length > 0) {
    return item.match.some((prefix) => pathname.startsWith(prefix));
  }
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

function formatRoleFallback(role: string): string {
  return role
    .replace(/_/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

const MenuOverlayRow = memo(function MenuOverlayRow({
  item,
  isActive,
  onSelect,
}: {
  item: OverlayNavItem;
  isActive: boolean;
  onSelect: (href: string) => void;
}) {
  const Icon = getNavIcon(item.icon);

  return (
    <Link
      href={item.href}
      onClick={() => onSelect(item.href)}
      aria-current={isActive ? "page" : undefined}
      className={`group flex items-center gap-3 min-h-[46px] px-3 py-2 transition-[background-color,scale] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] active:duration-[85ms] motion-reduce:transition-none motion-reduce:active:scale-100 touch-manipulation [-webkit-tap-highlight-color:transparent] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-primary)] ${
        isActive
          ? "bg-[#0284c7]/[0.08] dark:bg-[#0ea5e9]/[0.14] active:bg-[#0284c7]/[0.14] dark:active:bg-[#0ea5e9]/[0.22]"
          : "hover:bg-[var(--color-hairline-soft-surface)] active:bg-[var(--color-hairline)]/70"
      }`}
    >
      <span
        className={`flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[6px] transition-colors duration-150 ${
          isActive
            ? "bg-[#0284c7]/[0.14] dark:bg-[#0ea5e9]/[0.22] text-[#0284c7] dark:text-[#0ea5e9]"
            : "bg-[var(--color-hairline-soft)] text-[var(--color-body)]"
        }`}
      >
        <Icon size={16} strokeWidth={isActive ? 2.15 : 1.9} aria-hidden />
      </span>

      <span
        className={`flex-1 min-w-0 truncate text-sm leading-snug ${
          isActive
            ? "font-semibold text-[#0284c7] dark:text-[#0ea5e9]"
            : "font-medium text-[var(--color-ink)]"
        }`}
      >
        {item.label}
      </span>

      {isActive ? (
        <span
          aria-hidden
          className="h-1.5 w-1.5 rounded-full bg-[#0284c7] dark:bg-[#0ea5e9] shrink-0"
        />
      ) : null}

      <ChevronRight
        size={15}
        className={`shrink-0 ${
          isActive
            ? "text-[#0284c7] dark:text-[#0ea5e9]"
            : "text-[var(--color-mute)]"
        }`}
        aria-hidden
      />
    </Link>
  );
});

/**
 * High-speed, pre-warmed mobile-only menu overlay for the Web app (< 768px).
 * Desktop users receive `null` with zero extra DOM nodes or event listeners.
 */
export const MobileMenuOverlay = memo(function MobileMenuOverlay({
  role,
  user,
  onRequestLogout,
}: MobileMenuOverlayProps) {
  const isMobileViewport = useIsMobileViewport();
  const isOpen = useIsMenuOpen();
  const pathname = usePathname();
  const { resolvedTheme, setTheme } = useTheme();
  const headingId = useId();

  // Defer warming the dormant overlay tree by 1 frame after landing on mobile web.
  const [warmMounted, setWarmMounted] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const prevPathRef = useRef(pathname);
  const dragRef = useRef<{
    startY: number;
    lastY: number;
    lastTime: number;
    offsetY: number;
    active: boolean;
  }>({
    startY: 0,
    lastY: 0,
    lastTime: 0,
    offsetY: 0,
    active: false,
  });

  useEffect(() => {
    if (!isMobileViewport) return;
    const raf = requestAnimationFrame(() => setWarmMounted(true));
    return () => cancelAnimationFrame(raf);
  }, [isMobileViewport]);

  // Close automatically on client route navigation
  useEffect(() => {
    if (pathname !== prevPathRef.current) {
      prevPathRef.current = pathname;
      if (isOpen) {
        closeMenu();
      }
    }
  }, [pathname, isOpen]);

  // Lock scroll chrome while menu overlay is open, clear focus, and support Escape dismissal
  useEffect(() => {
    if (!isMobileViewport) {
      unlockMobileScrollChrome("mobile-menu-overlay");
      return;
    }

    if (!isOpen) {
      unlockMobileScrollChrome("mobile-menu-overlay");
      if (
        typeof document !== "undefined" &&
        rootRef.current &&
        document.activeElement instanceof HTMLElement &&
        rootRef.current.contains(document.activeElement)
      ) {
        document.activeElement.blur();
      }
      return;
    }

    lockMobileScrollChrome("mobile-menu-overlay");

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeMenu();
        const trigger = document.querySelector<HTMLButtonElement>(
          '[data-menu-trigger="true"]'
        );
        trigger?.focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      unlockMobileScrollChrome("mobile-menu-overlay");
    };
  }, [isOpen, isMobileViewport]);

  const normalizedRole = ((role || "operator") as string).toLowerCase() as UserRole;
  const isDark = resolvedTheme === "dark";

  const menuItems = useMemo<OverlayNavItem[]>(() => {
    const { primary, more } = getNavForRole(normalizedRole);
    const primaryKeys = new Set(primary.map((item) => item.key));
    return more
      .filter((item) => !primaryKeys.has(item.key) && item.key !== "profile")
      .map((item) => ({
        key: item.key,
        label: labelFor(item, normalizedRole),
        href: resolveWebCanonicalHref(item.href),
        icon: item.icon,
        match: item.match,
      }));
  }, [normalizedRole]);

  const userName = user?.full_name?.trim() || "User";
  const userEmail = user?.email?.trim() || "";
  const initials = useMemo(() => {
    const parts = userName.split(/\s+/).filter(Boolean);
    if (parts.length === 0) return "U";
    return parts
      .slice(0, 2)
      .map((part) => part[0])
      .join("")
      .toUpperCase();
  }, [userName]);

  const roleBadge = ROLE_BADGE_MAP[normalizedRole] ?? {
    label: formatRoleFallback(normalizedRole),
    className:
      "bg-[var(--color-hairline-soft-surface)] text-[var(--color-ink)] border-[var(--color-hairline)]",
  };

  const handleClose = useCallback(() => {
    haptics.tap();
    closeMenu();
  }, []);

  const handleNavigate = useCallback((href: string) => {
    haptics.tap();
    markMobileNavIntent(href);
    closeMenu();
  }, []);

  const handleToggleTheme = useCallback(
    (e?: React.MouseEvent<HTMLButtonElement>) => {
      const nextIsDark = !isDark;
      haptics.toggle(nextIsDark);
      setTheme(nextIsDark ? "dark" : "light", e);
    },
    [isDark, setTheme]
  );

  const handleLogoutClick = useCallback(() => {
    haptics.warning();
    closeMenu();
    onRequestLogout();
  }, [onRequestLogout]);

  // Lightweight direct-DOM header swipe-down dismissal (0 React state re-renders during drag)
  const resetInlineDragStyles = useCallback(() => {
    if (panelRef.current) {
      panelRef.current.style.transition = "";
      panelRef.current.style.transform = "";
    }
    if (scrimRef.current) {
      scrimRef.current.style.transition = "";
      scrimRef.current.style.opacity = "";
    }
  }, []);

  const handleHeaderTouchStart = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      if (!isOpen || e.touches.length !== 1) return;
      const y = e.touches[0].clientY;
      dragRef.current = {
        startY: y,
        lastY: y,
        lastTime: performance.now(),
        offsetY: 0,
        active: true,
      };
    },
    [isOpen]
  );

  const handleHeaderTouchMove = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      const state = dragRef.current;
      if (!state.active || e.touches.length !== 1) return;
      const y = e.touches[0].clientY;
      const deltaY = y - state.startY;
      state.lastY = y;
      state.lastTime = performance.now();

      const offsetY = deltaY >= 0 ? deltaY : Math.max(-12, deltaY * 0.16);
      state.offsetY = offsetY;

      if (panelRef.current) {
        panelRef.current.style.transition = "none";
        panelRef.current.style.transform = `translate3d(0, ${offsetY}px, 0)`;
      }
      if (scrimRef.current && offsetY > 0) {
        scrimRef.current.style.transition = "none";
        scrimRef.current.style.opacity = String(Math.max(0, 1 - offsetY / 240));
      }
    },
    []
  );

  const handleHeaderTouchEnd = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      const state = dragRef.current;
      if (!state.active) return;
      state.active = false;

      const touch = e.changedTouches[0];
      const finalY = touch ? touch.clientY : state.lastY;
      const dt = Math.max(1, performance.now() - state.lastTime);
      const velocity = (finalY - state.lastY) / dt;
      const finalOffset = finalY - state.startY;

      resetInlineDragStyles();

      if (finalOffset + velocity * 140 > 64 || velocity > 0.45) {
        haptics.dragEnd();
        closeMenu();
      }
    },
    [resetInlineDragStyles]
  );

  // Strictly mobile web users (< 768px) only — desktop returns null completely
  if (!isMobileViewport || (!warmMounted && !isOpen)) {
    return null;
  }

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal={isOpen ? "true" : undefined}
      aria-hidden={!isOpen}
      aria-labelledby={headingId}
      inert={!isOpen ? true : undefined}
      data-open={isOpen ? "true" : "false"}
      data-testid="mobile-menu-overlay"
      className={`fixed inset-0 z-[80] md:hidden print:hidden ${
        isOpen ? "pointer-events-auto" : "pointer-events-none"
      }`}
    >
      {/* Dimmed Scrim */}
      <div
        ref={scrimRef}
        onClick={handleClose}
        aria-hidden
        className={`fixed inset-0 bg-black/45 dark:bg-black/62 transition-opacity motion-reduce:transition-none ${
          isOpen
            ? "opacity-100 duration-[165ms] ease-[cubic-bezier(0.16,1,0.3,1)] pointer-events-auto"
            : "opacity-0 duration-[125ms] ease-[cubic-bezier(0.3,0,0.8,0.15)] pointer-events-none"
        }`}
      />

      {/* Bottom-Anchored Floating Geist Overlay Card */}
      <div
        className="fixed inset-0 flex flex-col justify-end items-center sm:items-end px-3 sm:px-4 pt-4 pointer-events-none"
        style={{
          paddingBottom: "max(env(safe-area-inset-bottom, 0px), 12px)",
        }}
      >
        <div
          ref={panelRef}
          className={`w-full max-w-[420px] sm:w-[360px] rounded-2xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] overflow-hidden shadow-[0_8px_30px_rgba(0,0,0,0.14)] dark:shadow-[0_12px_36px_rgba(0,0,0,0.55)] origin-bottom transition-[opacity,transform] motion-reduce:transition-none ${
            isOpen
              ? "opacity-100 translate-y-0 scale-100 duration-[165ms] ease-[cubic-bezier(0.16,1,0.3,1)] will-change-[transform,opacity] pointer-events-auto"
              : "opacity-0 translate-y-[18px] scale-[0.97] duration-[125ms] ease-[cubic-bezier(0.3,0,0.8,0.15)] pointer-events-none"
          }`}
        >
          {/* Header + Swipe-Down Handle */}
          <div
            onTouchStart={handleHeaderTouchStart}
            onTouchMove={handleHeaderTouchMove}
            onTouchEnd={handleHeaderTouchEnd}
            onTouchCancel={handleHeaderTouchEnd}
            className="border-b border-[var(--color-hairline)] pb-2.5 select-none"
          >
            <div className="flex justify-center pt-2 pb-1">
              <span
                aria-hidden
                className="h-1 w-9 rounded-full bg-[var(--color-hairline)]"
              />
            </div>

            <div className="flex items-center gap-2 px-3">
              <Link
                href="/profile"
                onClick={() => handleNavigate("/profile")}
                aria-label={`Open profile for ${userName}`}
                className="flex-1 min-w-0 min-h-[48px] flex items-center gap-3 px-1.5 py-1 rounded-md hover:bg-[var(--color-canvas)] hover:shadow-[inset_0_0_0_1px_var(--color-hairline)] active:scale-[0.98] active:bg-[var(--color-hairline)]/70 active:duration-[85ms] transition-[background-color,box-shadow,scale] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none motion-reduce:active:scale-100 touch-manipulation [-webkit-tap-highlight-color:transparent] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-primary)]"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#0284c7]/25 dark:border-[#0ea5e9]/30 bg-[#0284c7]/[0.1] dark:bg-[#0ea5e9]/[0.15] text-[13px] font-semibold text-[#0284c7] dark:text-[#0ea5e9]">
                  {initials}
                </span>

                <span className="flex-1 min-w-0 flex flex-col gap-0.5">
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span
                      id={headingId}
                      className="text-[15px] font-semibold leading-snug tracking-tight text-[var(--color-ink)] truncate"
                    >
                      {userName}
                    </span>
                    <span
                      className={`inline-flex items-center rounded-full border px-2 py-[1px] text-[11px] font-semibold leading-snug whitespace-nowrap shrink-0 ${roleBadge.className}`}
                    >
                      {roleBadge.label}
                    </span>
                  </span>
                  <span className="text-xs leading-snug text-[var(--color-mute)] truncate">
                    {userEmail || "View profile & credentials"}
                  </span>
                </span>
              </Link>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  data-theme-toggle="true"
                  onClick={handleToggleTheme}
                  aria-label={isDark ? "Switch to light theme" : "Switch to dark theme"}
                  className="flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-[var(--color-hairline)] bg-[var(--color-canvas)] hover:bg-[var(--color-hairline-soft-surface)] active:scale-[0.96] active:bg-[var(--color-hairline)]/70 active:duration-[85ms] transition-[background-color,scale] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none motion-reduce:active:scale-100 touch-manipulation [-webkit-tap-highlight-color:transparent] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-primary)] cursor-pointer"
                >
                  {isDark ? (
                    <Sun size={16} className="text-amber-500" aria-hidden />
                  ) : (
                    <Moon size={16} className="text-[var(--color-ink)]" aria-hidden />
                  )}
                </button>

                <button
                  ref={closeBtnRef}
                  type="button"
                  onClick={handleClose}
                  aria-label="Close navigation menu"
                  className="flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-[var(--color-hairline)] bg-[var(--color-canvas)] text-[var(--color-ink)] hover:bg-[var(--color-hairline-soft-surface)] active:scale-[0.96] active:bg-[var(--color-hairline)]/70 active:duration-[85ms] transition-[background-color,scale] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none motion-reduce:active:scale-100 touch-manipulation [-webkit-tap-highlight-color:transparent] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-primary)] cursor-pointer"
                >
                  <X size={16} aria-hidden />
                </button>
              </div>
            </div>
          </div>

          {/* Grouped Role Navigation Destinations */}
          <div className="p-3">
            <div className="max-h-[min(360px,calc(100dvh-230px))] overflow-y-auto overscroll-contain">
              <div className="rounded-md border border-[var(--color-hairline)] bg-[var(--color-canvas)] overflow-hidden divide-y divide-[var(--color-hairline-soft)]">
                {menuItems.map((item) => (
                  <MenuOverlayRow
                    key={item.key}
                    item={item}
                    isActive={isNavItemActive(item, pathname)}
                    onSelect={handleNavigate}
                  />
                ))}
              </div>
            </div>
          </div>

          {/* Footer Sign Out */}
          <div className="px-3 pb-3 pt-2 border-t border-[var(--color-hairline)]">
            <button
              type="button"
              onClick={handleLogoutClick}
              aria-label="Sign out of account"
              className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-md border border-[#ee0000]/25 dark:border-[#f87171]/30 bg-[#ee0000]/[0.08] dark:bg-[#f87171]/[0.12] hover:bg-[#ee0000]/[0.14] dark:hover:bg-[#f87171]/[0.18] active:scale-[0.98] active:bg-[#ee0000]/[0.20] dark:active:bg-[#f87171]/[0.24] active:duration-[85ms] text-sm font-semibold text-[#ee0000] dark:text-[#f87171] transition-[background-color,scale] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none motion-reduce:active:scale-100 touch-manipulation [-webkit-tap-highlight-color:transparent] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-error)] cursor-pointer"
            >
              <LogOut size={16} aria-hidden />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});

export default MobileMenuOverlay;
