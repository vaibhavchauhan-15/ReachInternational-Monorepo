"use client";

import { memo, useCallback, useEffect, useMemo, useState } from "react";
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { getNavForRole, labelFor } from "@reachinternational/permissions";
import type { UserRole } from "@reachinternational/types";
import { logout } from "@/app/actions/auth";
import { ConfirmationDialog } from "@/components/ui/ConfirmationDialog";
import { haptics } from "@/lib/haptics";
import {
  closeMenu,
  getMenuOpenSnapshot,
  toggleMenu,
  useIsMenuOpen,
  useIsMobileViewport,
} from "@/lib/navigation/menuStore";
import { markMobileNavIntent } from "@/lib/navigation/mobileTransitionStore";
import { showMobileScrollChrome } from "@/lib/navigation/mobileScrollChromeStore";
import { isRedirectError } from "@/lib/utils";
import { resolveWebCanonicalHref } from "@/lib/navigation";
import { MobileMenuOverlay } from "./MobileMenuOverlay";
import { NAV_ICONS } from "./navIcons";

// CSS selector for focusable text fields (hide bar when keyboard is open)
const TEXT_FIELD =
  "input:not([type=checkbox],[type=radio],[type=button],[type=submit],[type=hidden]), textarea, select";

interface BottomNavTabDescriptor {
  key: string;
  label: string;
  href: string;
  icon: string;
  match: readonly string[] | string[];
}

const TAB_ITEM_CLASS =
  "group group/nav interactive-parent relative flex flex-col items-center justify-center w-full max-w-[76px] h-full min-h-[44px] py-1 rounded-xl transition-colors duration-150 touch-manipulation [-webkit-tap-highlight-color:transparent] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40 cursor-pointer";

function LinkTabPill({
  active,
  children,
}: {
  active: boolean;
  children: React.ReactNode;
}) {
  const { pending } = useLinkStatus();
  const isPending = pending && !active;

  return (
    <span
      className={`flex items-center justify-center h-[28px] w-[48px] rounded-full transition-[transform,background-color] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] group-active/nav:scale-95 ${
        active
          ? "bg-[#0284c7]/10 dark:bg-[#0ea5e9]/16"
          : isPending
            ? "bg-[#0284c7]/8 dark:bg-[#0ea5e9]/12 animate-pulse"
            : "bg-transparent group-hover/nav:bg-[var(--color-canvas)]/70 dark:group-hover/nav:bg-white/[0.04]"
      }`}
    >
      {children}
    </span>
  );
}

const BottomNavTab = memo(function BottomNavTab({
  tab,
  active,
  isMenuTab,
  isMenuExpanded,
  onPrepareTab,
  onNavigateTab,
  onToggleMenu,
}: {
  tab: BottomNavTabDescriptor;
  active: boolean;
  isMenuTab: boolean;
  isMenuExpanded: boolean;
  onPrepareTab: (href: string, active: boolean) => void;
  onNavigateTab: (href: string, active: boolean) => void;
  onToggleMenu: () => void;
}) {
  const Icon = NAV_ICONS[tab.icon] ?? NAV_ICONS.menu;

  const iconEl = (
    <Icon
      size={18}
      strokeWidth={active ? 2.15 : 1.75}
      className={`shrink-0 transition-colors duration-150 ${
        active
          ? "text-[#0284c7] dark:text-[#0ea5e9]"
          : "text-[var(--color-mute)] group-hover/nav:text-[var(--color-ink)]"
      }`}
      aria-hidden
    />
  );

  const labelEl = (
    <span
      className={`truncate max-w-full text-center leading-none mt-0.5 text-[10.5px] sm:text-[11px] tracking-tight transition-colors duration-150 ${
        active
          ? "text-[#0284c7] dark:text-[#0ea5e9] font-semibold"
          : "text-[var(--color-mute)] font-medium group-hover/nav:text-[var(--color-ink)]"
      }`}
    >
      {tab.label}
    </span>
  );

  const stateClass = active
    ? "text-[#0284c7] dark:text-[#0ea5e9]"
    : "text-[var(--color-mute)] hover:text-[var(--color-ink)]";

  return (
    <li
      role="presentation"
      className="flex-1 min-w-0 h-full flex items-center justify-center"
    >
      {isMenuTab ? (
        <button
          type="button"
          role="tab"
          aria-selected={active}
          aria-expanded={isMenuExpanded}
          aria-label={tab.label}
          data-menu-trigger="true"
          data-analytics-click="Menu Open"
          onClick={onToggleMenu}
          className={`${TAB_ITEM_CLASS} ${stateClass}`}
        >
          <span
            className={`flex items-center justify-center h-[28px] w-[48px] rounded-full transition-[transform,background-color] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] group-active/nav:scale-95 ${
              active
                ? "bg-[#0284c7]/10 dark:bg-[#0ea5e9]/16"
                : "bg-transparent group-hover/nav:bg-[var(--color-canvas)]/70 dark:group-hover/nav:bg-white/[0.04]"
            }`}
          >
            {iconEl}
          </span>
          {labelEl}
        </button>
      ) : (
        <Link
          href={tab.href}
          prefetch={true}
          role="tab"
          aria-selected={active}
          aria-current={active ? "page" : undefined}
          aria-label={tab.label}
          onPointerDown={() => onPrepareTab(tab.href, active)}
          onClick={() => onNavigateTab(tab.href, active)}
          className={`${TAB_ITEM_CLASS} ${stateClass}`}
        >
          <LinkTabPill active={active}>{iconEl}</LinkTabPill>
          {labelEl}
        </Link>
      )}
    </li>
  );
});

export const BottomNav = memo(function BottomNav({
  role,
  user,
}: {
  role: UserRole;
  user?: { full_name?: string; email?: string };
}) {
  const pathname = usePathname();
  const menuOpen = useIsMenuOpen();
  const isMobileViewport = useIsMobileViewport();
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const normalizedRole = ((role || "operator") as string).toLowerCase() as UserRole;

  const { hasMore, tabs } = useMemo(() => {
    const nav = getNavForRole(normalizedRole);
    const list: BottomNavTabDescriptor[] = [
      ...nav.primary.map((i) => ({
        key: i.key,
        label: labelFor(i, normalizedRole),
        href: resolveWebCanonicalHref(i.href),
        icon: i.icon,
        match: i.match,
      })),
      {
        key: "more",
        label: nav.hasMore ? "Menu" : "Account",
        href: nav.hasMore ? "#" : "/profile",
        icon: nav.hasMore ? "menu" : "user",
        match: nav.hasMore
          ? nav.more.flatMap((i) => i.match)
          : ["/profile"],
      },
    ];
    return { hasMore: nav.hasMore, tabs: list };
  }, [normalizedRole]);

  // Hide bar while a text field is focused on mobile viewports (keyboard collision fix)
  useEffect(() => {
    const el = document.documentElement;
    if (!isMobileViewport) {
      el.removeAttribute("data-nav-hidden");
      return;
    }
    const handler = (e: FocusEvent) => {
      const isFocusIn = e.type === "focusin";
      const isTextField =
        isFocusIn && (e.target as HTMLElement)?.matches?.(TEXT_FIELD);
      el.toggleAttribute("data-nav-hidden", !!isTextField);
      if (isTextField) {
        showMobileScrollChrome();
      }
    };
    document.addEventListener("focusin", handler);
    document.addEventListener("focusout", handler);
    return () => {
      document.removeEventListener("focusin", handler);
      document.removeEventListener("focusout", handler);
      el.removeAttribute("data-nav-hidden");
    };
  }, [isMobileViewport]);

  const handleToggleMenu = useCallback(() => {
    haptics.tap();
    toggleMenu();
  }, []);

  const handlePrepareTab = useCallback((href: string, isAlreadyActive: boolean) => {
    if (!isAlreadyActive) {
      markMobileNavIntent(href);
      showMobileScrollChrome();
    }
  }, []);

  const handleNavigateTab = useCallback((href: string, isAlreadyActive: boolean) => {
    if (!isAlreadyActive) {
      haptics.tap();
      markMobileNavIntent(href);
      showMobileScrollChrome();
    }
    if (getMenuOpenSnapshot()) {
      closeMenu();
    }
  }, []);

  const handleRequestLogout = useCallback(() => {
    setLogoutConfirmOpen(true);
  }, []);

  return (
    <>
      <nav
        aria-label="Primary"
        data-mobile-chrome-nav="true"
        className="fixed inset-x-0 bottom-0 z-40 md:hidden print:hidden rounded-t-2xl border-t border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)]/95 backdrop-blur-md shadow-none will-change-transform transition-[transform,opacity] duration-[220ms] ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none"
        style={{
          paddingBottom: "env(safe-area-inset-bottom, 0px)",
        }}
      >
        <ul
          className="flex items-center justify-around min-h-14 py-0.5 max-w-md mx-auto px-2"
          role="tablist"
        >
          {tabs.map((tab) => {
            const isMenuTab = tab.key === "more" && hasMore;
            const active =
              tab.match.some((p) => pathname.startsWith(p)) ||
              (isMenuTab && menuOpen);

            return (
              <BottomNavTab
                key={tab.key}
                tab={tab}
                active={active}
                isMenuTab={isMenuTab}
                isMenuExpanded={isMenuTab ? menuOpen : false}
                onPrepareTab={handlePrepareTab}
                onNavigateTab={handleNavigateTab}
                onToggleMenu={handleToggleMenu}
              />
            );
          })}
        </ul>
      </nav>

      {/* Pre-warmed, lightweight Menu Overlay — rendered strictly on mobile viewports (< 768px) */}
      <MobileMenuOverlay
        role={normalizedRole}
        user={user}
        onRequestLogout={handleRequestLogout}
      />

      {logoutConfirmOpen && (
        <ConfirmationDialog
          isOpen={logoutConfirmOpen}
          onClose={() => {
            if (!isLoggingOut) setLogoutConfirmOpen(false);
          }}
          title="Sign Out"
          description="Are you sure you want to sign out?"
          confirmLabel={isLoggingOut ? "Signing Out..." : "Sign Out"}
          cancelLabel="Cancel"
          variant="danger"
          loading={isLoggingOut}
          onConfirm={async () => {
            try {
              setIsLoggingOut(true);
              haptics.confirm();
              await logout();
            } catch (err) {
              if (isRedirectError(err)) {
                return;
              }
              haptics.reject();
              console.error("[BottomNav] Logout error:", err);
              setIsLoggingOut(false);
            }
          }}
        />
      )}
    </>
  );
});
