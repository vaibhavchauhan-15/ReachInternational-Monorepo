"use client";

import { memo, useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { AnimatePresence, motion } from "framer-motion";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowLeft,
  Check,
  Download,
  Edit,
  FileSpreadsheet,
  FileText,
  Key,
  Mail,
  MessageSquare,
  MoreVertical,
  Phone,
  Plus,
  Power,
  Printer,
  Search,
  Table2,
  Trash2,
  UserCheck,
  UserPlus,
  Wrench,
} from "lucide-react";

import { ScrollCloud } from "@/components/ui/ScrollCloud";
import {
  MorphPopoverSurface,
  captureMorphOrigin,
  type MorphOriginSource,
} from "@/components/ui/MorphSurface";
import { NotificationBell } from "@/components/notifications/NotificationBell";
import { recordAppNavigation, popPreviousAppRoute } from "@/lib/navigation";
import { haptics } from "@/lib/haptics";
import { useIsMobileViewport } from "@/lib/navigation/menuStore";
import {
  markMobileNavIntent,
  useMobileNavState,
} from "@/lib/navigation/mobileTransitionStore";
import {
  lockMobileScrollChrome,
  showMobileScrollChrome,
  unlockMobileScrollChrome,
} from "@/lib/navigation/mobileScrollChromeStore";
import { usePageActions } from "@/components/layout/PageActionContext";
import {
  isAdminRole,
  MACHINE_CAPABILITIES,
  hasMachineCapability,
} from "@reachinternational/permissions";

const LazyCommandPalette = dynamic(
  () => import("@/components/ui/CommandPalette").then((m) => m.CommandPalette),
  { ssr: false }
);

const PAGE_TITLES: Record<string, string> = {
  "/dashboard": "Home",
  "/dashboard/logs": "Home Logs",
  "/machines": "Machines",
  "/operations": "Operations",
  "/operations/logsheeteditor": "Logsheet Editor",
  "/users": "Users",
  "/payroll": "Payroll",
  "/hr": "Payroll",
  "/attendance": "Attendance",
  "/clients": "Clients",
  "/audit": "Audit Trail",
  "/audit-logs": "Audit Logs",
  "/branches": "Branches",
  "/challans": "Challans",
  "/documents": "Documents",
  "/purchase-orders": "Purchase Orders",
  "/reports": "Reports",
  "/profile": "Profile",
  "/settings": "Settings",
  "/settings/account": "Account",
  "/settings/account/change-password": "Change Password",
  "/settings/account/forgot-password": "Forgot Password",
  "/settings/account/change-email": "Change Email",
  "/settings/notification": "Notifications",
  "/settings/preference": "Preferences",
  "/settings/preference/font-size": "Font Size",
  "/settings/aboutapp": "About App",
  "/settings/aboutapp/whats-new": "What's New",
  "/settings/aboutapp/about-us": "About Us",
  "/settings/aboutapp/app-info": "App Info",
  "/settings/aboutapp/cookies": "Cookies & Storage",
  "/settings/aboutapp/support": "Support & Contact",
  "/privacy": "Privacy Policy",
  "/terms": "Terms of Service",
  "/account-deletion": "Account Deletion Guide",
  "/account-deletion-guide": "Account Deletion Guide",
  "/delete-account": "Delete Account",
  "/vendors": "Vendors",
  "/administration": "Administration",
  "/approvals": "Approvals",
};

const DETAIL_TITLES: Record<string, string> = {
  machines: "Machine Details",
  clients: "Client Details",
  approvals: "Approval Details",
  vendors: "Vendor Details",
  "purchase-orders": "Purchase Order",
  audit: "Audit Details",
  attendance: "Attendance Details",
  users: "User Details",
};

const ROOT_PAGES = new Set(["/dashboard"]);

// Pages where the 3-dot More menu is excluded (e.g. Home, Profile, Settings, Legal/Deletion pages)
const HIDE_MORE_MENU_PAGES = new Set([
  "/",
  "/dashboard",
  "/profile",
  "/settings",
  "/privacy",
  "/terms",
  "/account-deletion",
  "/account-deletion-guide",
  "/delete-account",
]);

function resolveTitle(pathname: string): string {
  if (PAGE_TITLES[pathname]) return PAGE_TITLES[pathname];
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length >= 2 && DETAIL_TITLES[segments[0]]) return DETAIL_TITLES[segments[0]];
  if (segments[0]) {
    return segments[0].charAt(0).toUpperCase() + segments[0].slice(1).replace(/-/g, " ");
  }
  return "Home";
}

const MENU_ROW_CLASS =
  "w-full flex items-center gap-2.5 px-3.5 min-h-[44px] text-sm font-medium text-[var(--color-ink)] hover:bg-[var(--color-canvas)] active:bg-[var(--color-hairline-soft-surface)] transition-colors touch-manipulation [-webkit-tap-highlight-color:transparent] cursor-pointer";

/**
 * Standard solid mobile top header (< 768px only):
 * Edge-to-edge layout: Back arrow + title + quick search + notification bell + 3-dot More menu,
 * synchronized with GPU-composited ScrollChrome collapse/reveal and route navigation indicator.
 */
export const MobilePageHeader = memo(function MobilePageHeader({
  userRole,
}: {
  userRole?: string;
}) {
  const isMobileViewport = useIsMobileViewport();
  const pathname = usePathname();
  const router = useRouter();
  const { showProgressBar } = useMobileNavState();
  const [cmdOpen, setCmdOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [popoverHandoff, setPopoverHandoff] = useState(false);
  const headerChromeRef = useRef<HTMLDivElement | null>(null);
  const moreTriggerRef = useRef<HTMLButtonElement | null>(null);
  const moreVisualRef = useRef<HTMLSpanElement | null>(null);
  const unifiedExportVisualRef = useRef<HTMLSpanElement | null>(null);
  const { actions } = usePageActions();
  const title = actions?.pageTitle || resolveTitle(pathname);
  const showBack = !ROOT_PAGES.has(pathname);
  const normalizedPath =
    pathname.endsWith("/") && pathname.length > 1 ? pathname.slice(0, -1) : pathname;
  const showUnifiedExport = Boolean(actions?.unifiedExportAction && actions?.onPrint);
  const showMoreMenu =
    !showUnifiedExport &&
    !HIDE_MORE_MENU_PAGES.has(normalizedPath) &&
    !normalizedPath.startsWith("/settings/");

  // Machine controls derive from the shared capability matrix, never from hardcoded roles.
  const canAddMachine =
    pathname === "/machines" &&
    hasMachineCapability(userRole, MACHINE_CAPABILITIES.CREATE);
  const canCreateUser =
    userRole !== "supervisor" && userRole !== "operator" && userRole !== "client";
  const canAddClient = pathname === "/clients" && canCreateUser;
  const isMachineDetail = pathname.startsWith("/machines/") && pathname !== "/machines";
  const canEditMachineInfo =
    isMachineDetail &&
    hasMachineCapability(userRole, MACHINE_CAPABILITIES.EDIT_SPECS);
  const canAssignMachineSupervisor =
    isMachineDetail &&
    hasMachineCapability(userRole, MACHINE_CAPABILITIES.ASSIGN_SUPERVISOR);
  const canAssignMachineOperator =
    isMachineDetail &&
    hasMachineCapability(userRole, MACHINE_CAPABILITIES.ASSIGN_OPERATOR);
  const canAssignMachineClient =
    isMachineDetail &&
    hasMachineCapability(userRole, MACHINE_CAPABILITIES.ASSIGN_CLIENT);
  const canDeleteMachine =
    isMachineDetail &&
    hasMachineCapability(userRole, MACHINE_CAPABILITIES.DELETE);
  const isUserDetail =
    pathname.startsWith("/users/") && pathname.split("/").filter(Boolean).length === 2;
  const canManageUserDetail =
    isUserDetail && userRole !== "operator" && userRole !== "client";
  const isClientDetail =
    pathname.startsWith("/clients/") && pathname.split("/").filter(Boolean).length === 2;
  const canManageClientDetail =
    isClientDetail && userRole !== "operator" && userRole !== "client";

  useEffect(() => {
    queueMicrotask(() => {
      setMoreOpen(false);
    });
    const search =
      typeof window !== "undefined" ? window.location.search.replace(/^\?/, "") : "";
    recordAppNavigation(pathname, search);
    showMobileScrollChrome();
  }, [pathname]);

  // Global Ctrl+K / Cmd+K Quick Access shortcut on narrow/mobile web viewports
  useEffect(() => {
    if (!isMobileViewport) return;
    const handleShortcut = (e: KeyboardEvent) => {
      if (
        (e.metaKey || e.ctrlKey) &&
        !e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === "k"
      ) {
        const target = e.target as HTMLElement | null;
        if (target?.isContentEditable) return;
        e.preventDefault();
        setCmdOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [isMobileViewport]);

  // Lock scroll chrome & wire Escape key while overflow menu or command palette is open
  useEffect(() => {
    if (!moreOpen && !cmdOpen) {
      unlockMobileScrollChrome("mobile-header-popover");
      return;
    }

    lockMobileScrollChrome("mobile-header-popover");

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && moreOpen) {
        e.preventDefault();
        setMoreOpen(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      unlockMobileScrollChrome("mobile-header-popover");
    };
  }, [moreOpen, cmdOpen]);

  const handleBack = useCallback(() => {
    haptics.tap();
    const prev = popPreviousAppRoute(pathname);
    markMobileNavIntent(prev, "back");
    showMobileScrollChrome();
    router.push(prev);
  }, [pathname, router]);

  const handleAdd = useCallback(() => {
    if (actions?.onAdd) {
      actions.onAdd();
      return;
    }
    if (pathname === "/machines") {
      window.dispatchEvent(new CustomEvent("reach:quick-add"));
    }
  }, [actions, pathname]);

  const handleAddUser = useCallback(() => {
    if (actions?.onAdd) {
      actions.onAdd();
      return;
    }
    window.dispatchEvent(new CustomEvent("reach:quick-add-user"));
    markMobileNavIntent("/users?action=create", "forward");
    router.push("/users?action=create");
  }, [actions, router]);

  const handleAddClient = useCallback(() => {
    if (actions?.onAdd) {
      actions.onAdd();
      return;
    }
    window.dispatchEvent(new CustomEvent("reach:quick-add-client"));
    window.dispatchEvent(new CustomEvent("reach:quick-add"));
  }, [actions]);

  const handleAssign = useCallback(
    (e?: React.MouseEvent<HTMLButtonElement>) => {
      const origin: MorphOriginSource | null = captureMorphOrigin(e, {
        fallbackElement: moreVisualRef.current ?? moreTriggerRef.current,
      });
      setPopoverHandoff(true);
      setMoreOpen(false);
      if (actions?.onQuickAssign) {
        actions.onQuickAssign(origin);
        return;
      }
      window.dispatchEvent(
        new CustomEvent("reach:quick-assign", { detail: { origin } })
      );
    },
    [actions]
  );

  const handleExport = useCallback(
    (format: "excel" | "csv", e?: React.MouseEvent<HTMLButtonElement>) => {
      const origin: MorphOriginSource | null = captureMorphOrigin(e, {
        fallbackElement: moreVisualRef.current ?? moreTriggerRef.current,
      });
      setPopoverHandoff(true);
      setMoreOpen(false);
      if (format === "excel") {
        if (actions?.onExportExcel) {
          actions.onExportExcel(origin);
          return;
        }
        window.dispatchEvent(
          new CustomEvent("reach:quick-export-excel", {
            cancelable: true,
            detail: { origin },
          })
        );
        window.dispatchEvent(
          new CustomEvent("reach:quick-export", {
            cancelable: true,
            detail: { format: "excel", origin },
          })
        );
      } else {
        if (actions?.onExportCSV) {
          actions.onExportCSV(origin);
          return;
        }
        window.dispatchEvent(
          new CustomEvent("reach:quick-export-csv", {
            cancelable: true,
            detail: { origin },
          })
        );
        window.dispatchEvent(
          new CustomEvent("reach:quick-export", {
            cancelable: true,
            detail: { format: "csv", origin },
          })
        );
      }
    },
    [actions]
  );

  const handlePrint = useCallback(
    (e?: React.MouseEvent<HTMLButtonElement>) => {
      const isDirectExportBtn = showUnifiedExport && !moreOpen;
      const origin: MorphOriginSource | null = isDirectExportBtn
        ? captureMorphOrigin(unifiedExportVisualRef.current ?? e, {
            fallbackElement:
              unifiedExportVisualRef.current ??
              (e?.currentTarget instanceof HTMLElement ? e.currentTarget : null),
          })
        : captureMorphOrigin(e, {
            fallbackElement: moreVisualRef.current ?? moreTriggerRef.current,
          });
      if (moreOpen) {
        setPopoverHandoff(true);
      }
      setMoreOpen(false);
      if (actions?.onPrint) {
        actions.onPrint(origin);
        return;
      }
      const event = new CustomEvent("reach:quick-print", {
        cancelable: true,
        detail: { origin },
      });
      window.dispatchEvent(event);
      if (!event.defaultPrevented) {
        window.print();
      }
    },
    [actions, showUnifiedExport, moreOpen]
  );

  return (
    <>
      {/* Standard Solid Flush Mobile Header with Synchronized ScrollChrome & ScrollCloud (Mobile Only) */}
      <div
        ref={headerChromeRef}
        data-mobile-chrome-header="true"
        className="sticky top-0 z-40 md:hidden w-full print:hidden will-change-transform transition-[transform,opacity] duration-[220ms] ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none"
      >
        <header className="relative z-10 w-full min-h-12 py-1 bg-[var(--color-canvas)]/95 backdrop-blur-md border-b border-[var(--color-hairline)] flex items-center px-1.5 select-none">
          {showBack ? (
            <button
              type="button"
              aria-label="Go back to previous page"
              title="Go back to previous page"
              onClick={handleBack}
              className="group flex items-center justify-center h-11 w-11 min-h-[44px] min-w-[44px] rounded-full touch-manipulation [-webkit-tap-highlight-color:transparent] transition-[transform,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.96] active:duration-[85ms] motion-reduce:transition-none motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-primary)] cursor-pointer shrink-0"
            >
              <span className="flex items-center justify-center h-[34px] w-[34px] rounded-full overflow-hidden border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] text-[var(--color-ink)] transition-colors duration-150 group-hover:bg-[var(--color-hairline-soft-surface)] group-active:bg-[var(--color-hairline)]/70">
                <ArrowLeft size={16} strokeWidth={2} aria-hidden />
              </span>
            </button>
          ) : null}

          <h1
            className={`flex-1 min-w-0 truncate text-[17px] font-bold text-[var(--color-ink)] tracking-tight ${
              showBack ? "px-1" : "px-2"
            }`}
          >
            {title}
          </h1>

          <button
            type="button"
            aria-label="Quick Search"
            title="Quick Search"
            onClick={() => {
              haptics.tap();
              setCmdOpen(true);
            }}
            className="group flex items-center justify-center h-11 w-11 min-h-[44px] min-w-[44px] rounded-full touch-manipulation [-webkit-tap-highlight-color:transparent] transition-[transform,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.96] active:duration-[85ms] motion-reduce:transition-none motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-primary)] cursor-pointer shrink-0"
          >
            <span className="flex items-center justify-center h-[34px] w-[34px] rounded-full overflow-hidden border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] text-[var(--color-ink)]/85 group-hover:text-[var(--color-ink)] group-hover:bg-[var(--color-hairline-soft-surface)] group-active:bg-[var(--color-hairline)]/70 transition-colors duration-150">
              <Search size={15} strokeWidth={1.9} aria-hidden />
            </span>
          </button>

          {isMobileViewport ? <NotificationBell mobileCompact /> : null}

          {showUnifiedExport && (
            <button
              type="button"
              aria-label="Export Report"
              title="Export Report"
              onTouchStart={() => {
                if (typeof window !== "undefined" && window.location.pathname.startsWith("/running-logs")) {
                  void import("@/lib/operations/prefetch-export-modal").then((m) =>
                    m.prefetchRunningLogsExportModal()
                  );
                }
              }}
              onFocus={() => {
                if (typeof window !== "undefined" && window.location.pathname.startsWith("/running-logs")) {
                  void import("@/lib/operations/prefetch-export-modal").then((m) =>
                    m.prefetchRunningLogsExportModal()
                  );
                }
              }}
              onClick={handlePrint}
              className="group flex items-center justify-center h-11 w-11 min-h-[44px] min-w-[44px] rounded-full touch-manipulation [-webkit-tap-highlight-color:transparent] transition-[transform,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.96] active:duration-[85ms] motion-reduce:transition-none motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-primary)] cursor-pointer shrink-0"
            >
              <span
                ref={unifiedExportVisualRef}
                className="flex items-center justify-center h-[34px] w-[34px] rounded-full overflow-hidden border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] text-sky-600 dark:text-sky-400 group-hover:bg-[var(--color-hairline-soft-surface)] group-active:bg-[var(--color-hairline)]/70 transition-colors duration-150"
              >
                <Download size={15} strokeWidth={2} aria-hidden />
              </span>
            </button>
          )}

          {showMoreMenu && (
            <button
              ref={moreTriggerRef}
              type="button"
              aria-label="More options"
              title="More options"
              aria-expanded={moreOpen}
              aria-haspopup="menu"
              onTouchStart={() => {
                if (typeof window !== "undefined" && window.location.pathname.startsWith("/operations")) {
                  void import("@/lib/operations/prefetch-assign-drawer").then((m) =>
                    m.prefetchAssignDrawer()
                  );
                  void import("@/lib/operations/prefetch-export-modal").then((m) =>
                    m.prefetchTodayShiftExportModal()
                  );
                }
              }}
              onFocus={() => {
                if (typeof window !== "undefined" && window.location.pathname.startsWith("/operations")) {
                  void import("@/lib/operations/prefetch-assign-drawer").then((m) =>
                    m.prefetchAssignDrawer()
                  );
                  void import("@/lib/operations/prefetch-export-modal").then((m) =>
                    m.prefetchTodayShiftExportModal()
                  );
                }
              }}
              onClick={() => {
                haptics.tap();
                if (!moreOpen) {
                  setPopoverHandoff(false);
                  lockMobileScrollChrome("mobile-header-popover");
                  const chromeEl = headerChromeRef.current;
                  if (chromeEl && window.getComputedStyle(chromeEl).transform !== "none") {
                    const prevTransition = chromeEl.style.transition;
                    chromeEl.style.transition = "none";
                    void chromeEl.offsetHeight;
                    chromeEl.style.transition = prevTransition;
                  }
                } else {
                  setPopoverHandoff(false);
                }
                setMoreOpen((prev) => !prev);
              }}
              className="group flex items-center justify-center h-11 w-11 min-h-[44px] min-w-[44px] rounded-full touch-manipulation [-webkit-tap-highlight-color:transparent] transition-[transform,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.96] active:duration-[85ms] motion-reduce:transition-none motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-primary)] cursor-pointer shrink-0"
            >
              <span
                ref={moreVisualRef}
                className={`flex items-center justify-center h-[34px] w-[34px] rounded-full overflow-hidden border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] transition-colors duration-150 ${
                  moreOpen
                    ? "text-[var(--color-ink)]"
                    : "text-[var(--color-ink)]/85 group-hover:text-[var(--color-ink)]"
                }`}
              >
                <MoreVertical size={15} strokeWidth={1.9} aria-hidden />
              </span>
            </button>
          )}

          {/* Slim GPU-composited indeterminate progress strip during uncached mobile navigations */}
          {isMobileViewport && showProgressBar ? (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] overflow-hidden bg-[#0284c7]/15 dark:bg-[#0ea5e9]/20"
            >
              <div className="h-full w-1/2 rounded-full bg-[#0284c7] dark:bg-[#0ea5e9] mobile-nav-progress-bar" />
            </div>
          ) : null}
        </header>

        {/* Zero-rerender direct-DOM ScrollCloud Dissolve Effect */}
        <ScrollCloud height={24} intensity="subtle" mobileOnly />
      </div>

      {/* 3-Dot More Menu Backdrop */}
      <AnimatePresence>
        {isMobileViewport && showMoreMenu && moreOpen && (
          <motion.div
            key="mobile-more-menu-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14, ease: [0.32, 0.72, 0, 1] }}
            className="md:hidden fixed inset-0 z-50 bg-black/15"
            onClick={() => setMoreOpen(false)}
            aria-hidden
          />
        )}
      </AnimatePresence>

      {/* 3-Dot More Menu Dropdown Card (GPU clip-path + transform morph from 34x34 ⋮ pill, >=44px rows) */}
      <AnimatePresence>
        {isMobileViewport && showMoreMenu && moreOpen && (
          <MorphPopoverSurface
            key="mobile-more-menu-popover"
            anchorRef={moreVisualRef}
            desiredWidth={224}
            preferredPlacement="bottom-right"
            ghostIcon={<MoreVertical size={15} strokeWidth={1.9} aria-hidden />}
            suppressExitMorph={popoverHandoff}
            role="menu"
            data-mobile-more-menu="true"
            className="md:hidden fixed right-3 top-[52px] z-50 w-56 rounded-[14px] border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] shadow-xl overflow-hidden py-1 divide-y divide-[var(--color-hairline)]"
          >
          {/* Contextual Action */}
          {(canAddMachine ||
            canAddClient ||
            (pathname === "/users" && canCreateUser) ||
            ((pathname === "/operations" || normalizedPath === "/operations") &&
              userRole !== "operator")) && (
            <div className="py-0.5">
              {(pathname === "/operations" || normalizedPath === "/operations") &&
                userRole !== "operator" && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleAssign}
                    className={MENU_ROW_CLASS}
                  >
                    <UserPlus size={16} className="text-sky-500 shrink-0" aria-hidden />
                    <span>Assign Operator</span>
                  </button>
                )}

              {(pathname === "/operations" || normalizedPath === "/operations") &&
                isAdminRole(userRole) && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      haptics.tap();
                      setMoreOpen(false);
                      markMobileNavIntent("/operations/logsheeteditor", "forward");
                      router.push("/operations/logsheeteditor");
                    }}
                    className={MENU_ROW_CLASS}
                  >
                    <Table2 size={16} className="text-sky-500 shrink-0" aria-hidden />
                    <span>Logsheet Editor</span>
                  </button>
                )}

              {canAddMachine && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreOpen(false);
                    handleAdd();
                  }}
                  className={MENU_ROW_CLASS}
                >
                  <Plus size={16} className="text-emerald-500 shrink-0" aria-hidden />
                  <span>Add Machine</span>
                </button>
              )}

              {canAddClient && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreOpen(false);
                    handleAddClient();
                  }}
                  className={MENU_ROW_CLASS}
                >
                  <UserPlus size={16} className="text-emerald-500 shrink-0" aria-hidden />
                  <span>Add Client</span>
                </button>
              )}

              {pathname === "/users" && canCreateUser && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreOpen(false);
                    handleAddUser();
                  }}
                  className={MENU_ROW_CLASS}
                >
                  <UserPlus size={16} className="text-emerald-500 shrink-0" aria-hidden />
                  <span>Add User</span>
                </button>
              )}
            </div>
          )}

          {/* Machine Detail Dedicated Separate Edit Actions for Mobile Users */}
          {(canEditMachineInfo ||
            canAssignMachineSupervisor ||
            canAssignMachineOperator ||
            canAssignMachineClient ||
            canDeleteMachine) && (
            <div className="py-0.5">
              {canEditMachineInfo && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreOpen(false);
                    window.dispatchEvent(new CustomEvent("reach:edit-machine-info"));
                  }}
                  className={MENU_ROW_CLASS}
                >
                  <Wrench size={16} className="text-amber-500 shrink-0" aria-hidden />
                  <span>Edit Machine Info</span>
                </button>
              )}

              {canAssignMachineSupervisor && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreOpen(false);
                    window.dispatchEvent(new CustomEvent("reach:edit-machine-supervisor"));
                  }}
                  className={MENU_ROW_CLASS}
                >
                  <UserCheck
                    size={16}
                    className="text-teal-600 dark:text-teal-400 shrink-0"
                    aria-hidden
                  />
                  <span>Edit Supervisor</span>
                </button>
              )}

              {canAssignMachineOperator && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreOpen(false);
                    window.dispatchEvent(new CustomEvent("reach:edit-machine-operator"));
                  }}
                  className={MENU_ROW_CLASS}
                >
                  <UserPlus size={16} className="text-amber-500 shrink-0" aria-hidden />
                  <span>Edit Operator</span>
                </button>
              )}

              {canAssignMachineClient && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreOpen(false);
                    window.dispatchEvent(new CustomEvent("reach:edit-machine-client"));
                  }}
                  className={MENU_ROW_CLASS}
                >
                  <Check size={16} className="text-sky-500 shrink-0" aria-hidden />
                  <span>Edit Client Assignment</span>
                </button>
              )}

              {canDeleteMachine && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreOpen(false);
                    window.dispatchEvent(new CustomEvent("reach:delete-machine"));
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 min-h-[44px] text-sm font-medium text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors touch-manipulation [-webkit-tap-highlight-color:transparent] cursor-pointer"
                >
                  <Trash2 size={16} className="text-red-600 shrink-0" aria-hidden />
                  <span>Delete Machine</span>
                </button>
              )}
            </div>
          )}

          {/* User Detail Dedicated Contextual Actions */}
          {isUserDetail && (
            <div className="py-0.5">
              {Array.isArray(actions?.customActions) ? (
                actions.customActions.map((act) => (
                  <button
                    key={act.id}
                    type="button"
                    role="menuitem"
                    disabled={act.disabled}
                    onClick={() => {
                      haptics.select();
                      setMoreOpen(false);
                      void act.run();
                    }}
                    className={
                      act.variant === "danger"
                        ? "w-full flex items-center gap-2.5 px-3.5 min-h-[44px] text-sm font-medium text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors touch-manipulation [-webkit-tap-highlight-color:transparent] cursor-pointer"
                        : MENU_ROW_CLASS
                    }
                  >
                    {act.icon}
                    <span>{act.label}</span>
                  </button>
                ))
              ) : (
                <>
                  {canManageUserDetail && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreOpen(false);
                        window.dispatchEvent(new CustomEvent("reach:user-edit-profile"));
                      }}
                      className={MENU_ROW_CLASS}
                    >
                      <Edit size={16} className="text-sky-500 shrink-0" aria-hidden />
                      <span>Edit Profile</span>
                    </button>
                  )}

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreOpen(false);
                      window.dispatchEvent(new CustomEvent("reach:user-email"));
                    }}
                    className={MENU_ROW_CLASS}
                  >
                    <Mail size={16} className="text-sky-500 shrink-0" aria-hidden />
                    <span>Send Email</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreOpen(false);
                      window.dispatchEvent(new CustomEvent("reach:user-whatsapp"));
                    }}
                    className={MENU_ROW_CLASS}
                  >
                    <MessageSquare
                      size={16}
                      className="text-emerald-500 shrink-0"
                      aria-hidden
                    />
                    <span>Chat on WhatsApp</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreOpen(false);
                      window.dispatchEvent(new CustomEvent("reach:user-call"));
                    }}
                    className={MENU_ROW_CLASS}
                  >
                    <Phone
                      size={16}
                      className="text-emerald-600 dark:text-emerald-400 shrink-0"
                      aria-hidden
                    />
                    <span>Call Phone</span>
                  </button>

                  {canManageUserDetail && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreOpen(false);
                        window.dispatchEvent(new CustomEvent("reach:user-reset-password"));
                      }}
                      className={MENU_ROW_CLASS}
                    >
                      <Key size={16} className="text-amber-500 shrink-0" aria-hidden />
                      <span>Reset Password</span>
                    </button>
                  )}

                  {canManageUserDetail && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreOpen(false);
                        window.dispatchEvent(new CustomEvent("reach:user-toggle-status"));
                      }}
                      className={MENU_ROW_CLASS}
                    >
                      <Power size={16} className="text-amber-600 shrink-0" aria-hidden />
                      <span>Activate / Deactivate</span>
                    </button>
                  )}

                  {userRole === "super_admin" && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreOpen(false);
                        window.dispatchEvent(new CustomEvent("reach:user-delete"));
                      }}
                      className="w-full flex items-center gap-2.5 px-3.5 min-h-[44px] text-sm font-medium text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors touch-manipulation [-webkit-tap-highlight-color:transparent] cursor-pointer"
                    >
                      <Trash2 size={16} className="text-red-600 shrink-0" aria-hidden />
                      <span>Delete Account</span>
                    </button>
                  )}
                </>
              )}
            </div>
          )}

          {/* Client Detail Dedicated Contextual Actions */}
          {isClientDetail && (
            <div className="py-0.5">
              {canManageClientDetail && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreOpen(false);
                    if (actions?.customActions) {
                      const editAct = actions.customActions.find(
                        (a) => a.id === "edit-client"
                      );
                      if (editAct) {
                        editAct.run();
                        return;
                      }
                    }
                    window.dispatchEvent(new CustomEvent("reach:client-edit"));
                  }}
                  className={MENU_ROW_CLASS}
                >
                  <Edit size={16} className="text-sky-500 shrink-0" aria-hidden />
                  <span>Edit Profile</span>
                </button>
              )}

              {canManageClientDetail && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreOpen(false);
                    if (actions?.customActions) {
                      const assignAct = actions.customActions.find(
                        (a) => a.id === "assign-supervisor"
                      );
                      if (assignAct) {
                        assignAct.run();
                        return;
                      }
                    }
                    window.dispatchEvent(
                      new CustomEvent("reach:client-assign-supervisor")
                    );
                  }}
                  className={MENU_ROW_CLASS}
                >
                  <UserPlus
                    size={16}
                    className="text-teal-600 dark:text-teal-400 shrink-0"
                    aria-hidden
                  />
                  <span>Assign Supervisor</span>
                </button>
              )}

              {canManageClientDetail && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreOpen(false);
                    if (actions?.customActions) {
                      const toggleAct = actions.customActions.find(
                        (a) => a.id === "toggle-status"
                      );
                      if (toggleAct) {
                        toggleAct.run();
                        return;
                      }
                    }
                    window.dispatchEvent(new CustomEvent("reach:client-toggle-status"));
                  }}
                  className={MENU_ROW_CLASS}
                >
                  <Power size={16} className="text-amber-600 shrink-0" aria-hidden />
                  <span>Activate / Deactivate</span>
                </button>
              )}

              {userRole === "super_admin" && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreOpen(false);
                    if (actions?.customActions) {
                      const delAct = actions.customActions.find(
                        (a) => a.id === "delete-client"
                      );
                      if (delAct) {
                        delAct.run();
                        return;
                      }
                    }
                    window.dispatchEvent(new CustomEvent("reach:client-delete"));
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 min-h-[44px] text-sm font-medium text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors touch-manipulation [-webkit-tap-highlight-color:transparent] cursor-pointer"
                >
                  <Trash2 size={16} className="text-red-600 shrink-0" aria-hidden />
                  <span>Delete Client</span>
                </button>
              )}
            </div>
          )}

          {/* Export Actions */}
          <div className="py-0.5">
            <button
              type="button"
              role="menuitem"
              onClick={(e) => handleExport("excel", e)}
              className={MENU_ROW_CLASS}
            >
              <FileSpreadsheet
                size={16}
                className="text-emerald-600 dark:text-emerald-400 shrink-0"
                aria-hidden
              />
              <span>Export Excel</span>
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={(e) => handleExport("csv", e)}
              className={MENU_ROW_CLASS}
            >
              <FileText
                size={16}
                className="text-sky-600 dark:text-sky-400 shrink-0"
                aria-hidden
              />
              <span>Export CSV</span>
            </button>
          </div>

          {/* Print / Report Action */}
          <div className="py-0.5">
            <button
              type="button"
              role="menuitem"
              onClick={handlePrint}
              className={MENU_ROW_CLASS}
            >
              <Printer
                size={16}
                className="text-purple-600 dark:text-purple-400 shrink-0"
                aria-hidden
              />
              <span>Print / PDF Report</span>
            </button>
          </div>
        </MorphPopoverSurface>
        )}
      </AnimatePresence>

      {/* Lazy Mobile Quick Access Search Modal */}
      {isMobileViewport && cmdOpen && (
        <LazyCommandPalette
          isOpen={cmdOpen}
          onClose={() => setCmdOpen(false)}
          userRole={userRole}
        />
      )}
    </>
  );
});
