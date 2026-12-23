"use client";

import {
  memo,
  useState,
  useCallback,
  useRef,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Search,
  ShieldCheck,
  UserCheck,
  X,
} from "lucide-react";
import {
  AnimatedKey,
  AnimatedUser,
  AnimatedTrash2,
  AnimatedMoreVertical,
  AnimatedPower,
  AnimatedEdit,
} from "@/components/ui/animated-icons";
import { Button, TooltipWrapper } from "@/components/ui";
import { isSupervisedRole } from "@reachinternational/permissions";
import { useIsMobileViewport } from "@/lib/navigation/menuStore";
import { haptics } from "@/lib/haptics";
import { getInitials, getRoleAvatarStyle } from "./users-helpers";
import type { User, UserRole } from "@/lib/types/database";

const ALL_ROLE_OPTIONS: Array<{ value: UserRole; label: string; dotClass: string }> = [
  { value: "super_admin", label: "Super Admin", dotClass: "bg-rose-500" },
  { value: "admin", label: "Admin", dotClass: "bg-amber-500" },
  { value: "manager", label: "Manager", dotClass: "bg-indigo-500" },
  { value: "supervisor", label: "Supervisor", dotClass: "bg-teal-500" },
  { value: "hr", label: "HR", dotClass: "bg-emerald-500" },
  { value: "operator", label: "Operator", dotClass: "bg-amber-500" },
];

const ROLE_BADGE_TONE: Record<string, string> = {
  super_admin:
    "bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/80",
  admin:
    "bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800/80",
  manager:
    "bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800/80",
  supervisor:
    "bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 border-teal-200 dark:border-teal-800/80",
  hr: "bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/80",
  operator:
    "bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/80",
};

const STATUS_BADGE_TONE: Record<string, string> = {
  active:
    "bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60",
  inactive:
    "bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-800",
  pending:
    "bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800/60",
};

function formatRoleLabel(role: string): string {
  if (!role) return "User";
  if (role === "hr") return "HR";
  return role.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

const emptySubscribe = () => () => {};

type MenuSubView = "main" | "role" | "supervisor";

export interface UserRowActionsMenuProps {
  user: User;
  currentUser: User;
  isSuperAdmin: boolean;
  loadingId: { type: string; id: string } | null;
  supervisors?: Array<{ value: string; label: string; description?: string }>;
  onResetPassword: (userId: string) => void;
  onToggleStatus: (userId: string) => void;
  onEdit: (user: User) => void;
  onUpdateRole: (userId: string, newRole: UserRole) => void;
  onUpdateSupervisor?: (userId: string, supervisorIds: string[] | string | null) => void;
  onDelete: (userId: string) => void;
  /** "card" uses a >=44px touch-optimized trigger for MobileUserCard; "table" matches dense desktop table rows while staying touch-safe on <lg. */
  variant?: "table" | "card";
}

export const UserRowActionsMenu = memo(function UserRowActionsMenu({
  user,
  currentUser,
  isSuperAdmin,
  loadingId,
  supervisors = [],
  onResetPassword,
  onToggleStatus,
  onEdit,
  onUpdateRole,
  onUpdateSupervisor,
  onDelete,
  variant = "table",
}: UserRowActionsMenuProps) {
  const router = useRouter();
  const isMobileViewport = useIsMobileViewport();
  const shouldReduceMotion = useReducedMotion();
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [subView, setSubView] = useState<MenuSubView>("main");
  const [supervisorQuery, setSupervisorQuery] = useState("");
  const [coords, setCoords] = useState<{ top: number; left: number; maxHeight: number }>({
    top: 0,
    left: 0,
    maxHeight: 380,
  });

  const canManageUser =
    currentUser.role === "super_admin" ||
    (currentUser.role === "admin" && user.role !== "super_admin");
  const canToggleStatus =
    (canManageUser || (currentUser.role === "hr" && user.role !== "super_admin")) &&
    user.id !== currentUser.id;
  const hasMenuActions = canManageUser || canToggleStatus;

  const isSelf = user.id === currentUser.id;
  const isLoading = loadingId?.id === user.id;
  const userDetailUrl = `/users/${user.employee_id || user.id}`;

  const currentSupervisorId =
    user.supervisor_id || (user.supervisor_ids && user.supervisor_ids[0]) || "";
  const assignedSupervisors =
    user.supervisors && user.supervisors.length > 0
      ? user.supervisors
      : user.supervisor
      ? [user.supervisor]
      : [];
  const currentSupervisorLabel =
    assignedSupervisors.length > 0
      ? assignedSupervisors.map((s) => s.full_name).join(", ")
      : "Unassigned";

  const roleOptions = useMemo(
    () =>
      isSuperAdmin
        ? ALL_ROLE_OPTIONS
        : ALL_ROLE_OPTIONS.filter((r) => r.value !== "super_admin"),
    [isSuperAdmin]
  );

  const filteredSupervisors = useMemo(() => {
    const q = supervisorQuery.trim().toLowerCase();
    if (!q) return supervisors;
    return supervisors.filter(
      (s) =>
        s.label.toLowerCase().includes(q) ||
        (s.description && s.description.toLowerCase().includes(q))
    );
  }, [supervisors, supervisorQuery]);

  const updatePosition = useCallback(() => {
    if (!triggerRef.current || typeof window === "undefined") return;
    const rect = triggerRef.current.getBoundingClientRect();
    const menuWidth = 264;
    const estimatedMenuHeight = isSupervisedRole(user.role) ? 330 : 285;
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;

    const shouldOpenUpwards =
      spaceBelow < estimatedMenuHeight + 16 && spaceAbove > spaceBelow;

    let left = rect.right - menuWidth;
    if (left < 12) left = 12;
    if (left + menuWidth > window.innerWidth - 12) {
      left = Math.max(12, window.innerWidth - menuWidth - 12);
    }

    let top = 0;
    let maxHeight = 380;

    if (shouldOpenUpwards) {
      maxHeight = Math.max(160, Math.min(spaceAbove - 16, 420));
      top = Math.max(12, rect.top - Math.min(estimatedMenuHeight, maxHeight) - 6);
    } else {
      maxHeight = Math.max(160, Math.min(spaceBelow - 16, 420));
      top = rect.bottom + 6;
    }

    setCoords({ top, left, maxHeight });
  }, [user.role]);

  const closeMenu = useCallback((restoreFocus = false) => {
    setDropdownOpen(false);
    setSubView("main");
    setSupervisorQuery("");
    if (restoreFocus) {
      requestAnimationFrame(() => {
        triggerRef.current?.focus();
      });
    }
  }, []);

  const toggleDropdown = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      e.preventDefault();
      haptics.tap();
      if (!dropdownOpen) {
        setSubView("main");
        setSupervisorQuery("");
        updatePosition();
        setDropdownOpen(true);
      } else {
        closeMenu(false);
      }
    },
    [dropdownOpen, updatePosition, closeMenu]
  );

  // Scroll/Resize, Escape, and Focus-Trap management while menu/sheet is open
  useEffect(() => {
    if (!dropdownOpen) return;

    const handleScrollOrResize = () => {
      if (!isMobileViewport) {
        updatePosition();
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (subView !== "main") {
          setSubView("main");
          setSupervisorQuery("");
          return;
        }
        closeMenu(true);
        return;
      }

      if (e.key === "Tab" && menuRef.current) {
        const focusable = Array.from(
          menuRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.offsetParent !== null);
        if (focusable.length === 0) return;

        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener("scroll", handleScrollOrResize, true);
    window.addEventListener("resize", handleScrollOrResize);
    window.addEventListener("keydown", handleKeyDown, true);

    return () => {
      window.removeEventListener("scroll", handleScrollOrResize, true);
      window.removeEventListener("resize", handleScrollOrResize);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [dropdownOpen, isMobileViewport, subView, updatePosition, closeMenu]);

  // Body scroll lock for mobile bottom sheet + initial focus move
  useEffect(() => {
    if (!dropdownOpen) return;

    const focusTimer = requestAnimationFrame(() => {
      if (isMobileViewport && closeBtnRef.current) {
        closeBtnRef.current.focus();
      } else {
        const firstBtn = menuRef.current?.querySelector<HTMLElement>("button:not([disabled])");
        firstBtn?.focus();
      }
    });

    if (!isMobileViewport) {
      return () => cancelAnimationFrame(focusTimer);
    }

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      cancelAnimationFrame(focusTimer);
      document.body.style.overflow = prevOverflow;
    };
  }, [dropdownOpen, isMobileViewport]);

  if (!hasMenuActions) {
    return null;
  }

  const rowClasses = isMobileViewport
    ? "w-full min-h-[48px] flex items-center gap-3 px-3 py-2 rounded-xl text-left transition-all cursor-pointer touch-manipulation [-webkit-tap-highlight-color:transparent] active:scale-[0.985] disabled:opacity-45 disabled:cursor-not-allowed disabled:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-link)]/50"
    : "w-full min-h-[44px] lg:min-h-[38px] [@media(pointer:coarse)]:min-h-[44px] flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-left transition-all cursor-pointer touch-manipulation [-webkit-tap-highlight-color:transparent] active:scale-[0.985] disabled:opacity-45 disabled:cursor-not-allowed disabled:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-link)]/50";

  const renderMainActions = () => (
    <div className={isMobileViewport ? "space-y-4" : "space-y-1"}>
      {/* Account Group */}
      <div className={isMobileViewport ? "space-y-1.5" : "space-y-0.5"}>
        {isMobileViewport && (
          <p className="px-1 text-[10px] font-mono font-semibold uppercase tracking-wider text-[var(--color-mute)]">
            Account
          </p>
        )}
        <div
          className={
            isMobileViewport
              ? "rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)]/50 divide-y divide-[var(--color-hairline)] overflow-hidden"
              : "space-y-0.5"
          }
        >
          <button
            type="button"
            role={isMobileViewport ? undefined : "menuitem"}
            onClick={() => {
              haptics.select();
              closeMenu(false);
              router.push(userDetailUrl);
            }}
            className={`${rowClasses} hover:bg-[var(--color-hairline-soft-surface)] text-[var(--color-ink)]`}
          >
            <span
              className={`flex items-center justify-center shrink-0 rounded-lg ${
                isMobileViewport
                  ? "h-9 w-9 bg-[var(--color-canvas-elevated)] border border-[var(--color-hairline)] text-[var(--color-ink)]"
                  : ""
              }`}
            >
              <AnimatedUser size={isMobileViewport ? 16 : 14} className="text-[var(--color-link)] shrink-0" />
            </span>
            <span className="flex-1 min-w-0">
              <span className="block text-[13px] sm:text-xs font-semibold leading-tight">
                View Profile Details
              </span>
            </span>
            {isMobileViewport && <ChevronRight size={15} className="text-[var(--color-mute)] shrink-0" />}
          </button>

          {canManageUser && (
            <button
              type="button"
              role={isMobileViewport ? undefined : "menuitem"}
              disabled={isLoading}
              onClick={() => {
                haptics.select();
                closeMenu(false);
                onEdit(user);
              }}
              className={`${rowClasses} hover:bg-[var(--color-hairline-soft-surface)] text-[var(--color-ink)]`}
            >
              <span
                className={`flex items-center justify-center shrink-0 rounded-lg ${
                  isMobileViewport
                    ? "h-9 w-9 bg-sky-500/10 border border-sky-500/20 text-sky-600 dark:text-sky-400"
                    : ""
                }`}
              >
                <AnimatedEdit size={isMobileViewport ? 16 : 14} className="text-[var(--color-link)] shrink-0" />
              </span>
              <span className="flex-1 min-w-0">
                <span className="block text-[13px] sm:text-xs font-semibold leading-tight">
                  Edit User Account
                </span>
              </span>
              {isMobileViewport && <ChevronRight size={15} className="text-[var(--color-mute)] shrink-0" />}
            </button>
          )}

          {canManageUser && (
            <button
              type="button"
              role={isMobileViewport ? undefined : "menuitem"}
              disabled={isLoading || isSelf}
              title={isSelf ? "Use Settings to update your own password" : undefined}
              onClick={() => {
                haptics.select();
                closeMenu(false);
                onResetPassword(user.id);
              }}
              className={`${rowClasses} hover:bg-[var(--color-hairline-soft-surface)] text-[var(--color-ink)]`}
            >
              <span
                className={`flex items-center justify-center shrink-0 rounded-lg ${
                  isMobileViewport
                    ? "h-9 w-9 bg-amber-500/10 border border-amber-500/20 text-amber-600 dark:text-amber-400"
                    : ""
                }`}
              >
                <AnimatedKey size={isMobileViewport ? 16 : 14} className="text-amber-500 shrink-0" />
              </span>
              <span className="flex-1 min-w-0">
                <span className="block text-[13px] sm:text-xs font-semibold leading-tight">
                  Reset Password
                </span>
              </span>
              {isMobileViewport && <ChevronRight size={15} className="text-[var(--color-mute)] shrink-0" />}
            </button>
          )}
        </div>
      </div>

      {/* Role & Assignments Group */}
      {canManageUser && (
        <div className={isMobileViewport ? "space-y-1.5" : "pt-1 border-t border-[var(--color-hairline)] space-y-0.5"}>
          {isMobileViewport && (
            <p className="px-1 text-[10px] font-mono font-semibold uppercase tracking-wider text-[var(--color-mute)]">
              Role &amp; Supervision
            </p>
          )}
          <div
            className={
              isMobileViewport
                ? "rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)]/50 divide-y divide-[var(--color-hairline)] overflow-hidden"
                : "space-y-0.5"
            }
          >
            <button
              type="button"
              role={isMobileViewport ? undefined : "menuitem"}
              disabled={isLoading || isSelf}
              title={isSelf ? "Own role cannot be changed" : undefined}
              onClick={() => {
                haptics.select();
                setSubView("role");
              }}
              className={`${rowClasses} hover:bg-[var(--color-hairline-soft-surface)] text-[var(--color-ink)]`}
            >
              <span
                className={`flex items-center justify-center shrink-0 rounded-lg ${
                  isMobileViewport
                    ? "h-9 w-9 bg-indigo-500/10 border border-indigo-500/20 text-indigo-600 dark:text-indigo-400"
                    : ""
                }`}
              >
                <ShieldCheck size={isMobileViewport ? 16 : 14} className="text-indigo-500 shrink-0" />
              </span>
              <span className="flex-1 min-w-0">
                <span className="block text-[13px] sm:text-xs font-semibold leading-tight">
                  Change Access Role
                </span>
              </span>
              <ChevronRight size={15} className="text-[var(--color-mute)] shrink-0" />
            </button>

            {isSupervisedRole(user.role) && onUpdateSupervisor && (
              <button
                type="button"
                role={isMobileViewport ? undefined : "menuitem"}
                disabled={isLoading}
                onClick={() => {
                  haptics.select();
                  setSupervisorQuery("");
                  setSubView("supervisor");
                }}
                className={`${rowClasses} hover:bg-[var(--color-hairline-soft-surface)] text-[var(--color-ink)]`}
              >
                <span
                  className={`flex items-center justify-center shrink-0 rounded-lg ${
                    isMobileViewport
                      ? "h-9 w-9 bg-teal-500/10 border border-teal-500/20 text-teal-600 dark:text-teal-400"
                      : ""
                  }`}
                >
                  <UserCheck size={isMobileViewport ? 16 : 14} className="text-teal-600 dark:text-teal-400 shrink-0" />
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-[13px] sm:text-xs font-semibold leading-tight">
                    Assign Supervisor
                  </span>
                  <span className="block text-[11px] text-[var(--color-mute)] mt-0.5 truncate">
                    {currentSupervisorLabel}
                  </span>
                </span>
                <ChevronRight size={15} className="text-[var(--color-mute)] shrink-0" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Access & Danger Zone */}
      {(canToggleStatus || canManageUser) && (
        <div className={isMobileViewport ? "space-y-1.5" : "pt-1 border-t border-[var(--color-hairline)] space-y-0.5"}>
          {isMobileViewport && (
            <p className="px-1 text-[10px] font-mono font-semibold uppercase tracking-wider text-[var(--color-mute)]">
              Access &amp; Danger Zone
            </p>
          )}
          <div
            className={
              isMobileViewport
                ? "rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)]/50 divide-y divide-[var(--color-hairline)] overflow-hidden"
                : "space-y-0.5"
            }
          >
            {(canToggleStatus || canManageUser) && (
              <button
                type="button"
                role={isMobileViewport ? undefined : "menuitem"}
                disabled={isLoading || isSelf}
                title={isSelf ? "You cannot deactivate your own account" : undefined}
                onClick={() => {
                  haptics.select();
                  closeMenu(false);
                  onToggleStatus(user.id);
                }}
                className={`${rowClasses} hover:bg-[var(--color-hairline-soft-surface)] ${
                  user.status === "active"
                    ? "text-amber-700 dark:text-amber-400"
                    : "text-emerald-700 dark:text-emerald-400"
                }`}
              >
                <span
                  className={`flex items-center justify-center shrink-0 rounded-lg ${
                    isMobileViewport
                      ? user.status === "active"
                        ? "h-9 w-9 bg-amber-500/10 border border-amber-500/20 text-amber-600 dark:text-amber-400"
                        : "h-9 w-9 bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400"
                      : ""
                  }`}
                >
                  <AnimatedPower size={isMobileViewport ? 16 : 14} className="shrink-0" />
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-[13px] sm:text-xs font-semibold leading-tight">
                    {user.status === "active" ? "Deactivate User" : "Activate User"}
                  </span>
                </span>
                {isMobileViewport && <ChevronRight size={15} className="text-[var(--color-mute)] shrink-0" />}
              </button>
            )}

            {canManageUser && (
              <button
                type="button"
                role={isMobileViewport ? undefined : "menuitem"}
                disabled={isLoading || isSelf}
                title={isSelf ? "Own active account cannot be deleted" : undefined}
                onClick={() => {
                  haptics.warning();
                  closeMenu(false);
                  onDelete(user.id);
                }}
                className={`${rowClasses} text-rose-600 dark:text-rose-400 hover:bg-rose-500/10`}
              >
                <span
                  className={`flex items-center justify-center shrink-0 rounded-lg ${
                    isMobileViewport
                      ? "h-9 w-9 bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400"
                      : ""
                  }`}
                >
                  <AnimatedTrash2 size={isMobileViewport ? 16 : 14} className="text-rose-600 dark:text-rose-400 shrink-0" />
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-[13px] sm:text-xs font-semibold leading-tight">
                    Delete User
                  </span>
                </span>
                {isMobileViewport && <ChevronRight size={15} className="text-rose-500 shrink-0" />}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );

  const renderRolePicker = () => (
    <div className="space-y-1.5">
      {!isMobileViewport && (
        <div className="flex items-center gap-1.5 pb-1.5 mb-1 border-b border-[var(--color-hairline)]">
          <button
            type="button"
            onClick={() => setSubView("main")}
            aria-label="Back to actions"
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-[var(--color-hairline-soft-surface)] text-[var(--color-ink)] cursor-pointer touch-manipulation"
          >
            <ArrowLeft size={14} />
          </button>
          <span className="text-xs font-semibold text-[var(--color-ink)] truncate">
            Change Access Role
          </span>
        </div>
      )}
      <div
        className={
          isMobileViewport
            ? "rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)]/50 divide-y divide-[var(--color-hairline)] overflow-hidden"
            : "space-y-0.5"
        }
      >
        {roleOptions.map((opt) => {
          const isCurrent = opt.value === user.role;
          return (
            <button
              key={opt.value}
              type="button"
              disabled={isLoading || isSelf}
              onClick={() => {
                haptics.select();
                if (!isCurrent) {
                  onUpdateRole(user.id, opt.value);
                }
                closeMenu(false);
              }}
              className={`${rowClasses} ${
                isCurrent
                  ? "bg-sky-500/10 text-sky-700 dark:text-sky-300 font-semibold"
                  : "text-[var(--color-ink)] hover:bg-[var(--color-hairline-soft-surface)]"
              }`}
            >
              <span className={`h-2.5 w-2.5 rounded-full shrink-0 ${opt.dotClass}`} />
              <span className="flex-1 text-[13px] sm:text-xs font-medium truncate">
                {opt.label}
              </span>
              {isCurrent && (
                <Check size={15} className="text-sky-600 dark:text-sky-400 shrink-0" />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );

  const renderSupervisorPicker = () => (
    <div className="space-y-2">
      {!isMobileViewport && (
        <div className="flex items-center gap-1.5 pb-1.5 border-b border-[var(--color-hairline)]">
          <button
            type="button"
            onClick={() => {
              setSupervisorQuery("");
              setSubView("main");
            }}
            aria-label="Back to actions"
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-[var(--color-hairline-soft-surface)] text-[var(--color-ink)] cursor-pointer touch-manipulation"
          >
            <ArrowLeft size={14} />
          </button>
          <span className="text-xs font-semibold text-[var(--color-ink)] truncate">
            Assign Supervisor
          </span>
        </div>
      )}

      {supervisors.length > 5 && (
        <div className="relative">
          <Search
            size={14}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--color-mute)] pointer-events-none"
          />
          <input
            type="text"
            value={supervisorQuery}
            onChange={(e) => setSupervisorQuery(e.target.value)}
            placeholder="Search supervisor..."
            aria-label="Search supervisor"
            className="w-full h-11 sm:h-9 pl-8 pr-8 text-[16px] sm:text-xs rounded-lg border border-[var(--color-hairline)] bg-[var(--color-canvas)] text-[var(--color-ink)] placeholder:text-[var(--color-mute)] focus:outline-none focus:border-sky-500"
          />
          {supervisorQuery && (
            <button
              type="button"
              onClick={() => setSupervisorQuery("")}
              aria-label="Clear supervisor search"
              className="absolute right-1 top-1/2 -translate-y-1/2 h-9 w-9 flex items-center justify-center text-[var(--color-mute)] hover:text-[var(--color-ink)] cursor-pointer"
            >
              <X size={14} />
            </button>
          )}
        </div>
      )}

      <div
        className={
          isMobileViewport
            ? "rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)]/50 divide-y divide-[var(--color-hairline)] overflow-hidden"
            : "space-y-0.5 max-h-60 overflow-y-auto overscroll-contain"
        }
      >
        <button
          type="button"
          disabled={isLoading}
          onClick={() => {
            haptics.select();
            onUpdateSupervisor?.(user.id, []);
            closeMenu(false);
          }}
          className={`${rowClasses} ${
            !currentSupervisorId
              ? "bg-sky-500/10 text-sky-700 dark:text-sky-300 font-semibold"
              : "text-[var(--color-mute)] hover:bg-[var(--color-hairline-soft-surface)] hover:text-[var(--color-ink)]"
          }`}
        >
          <span className="flex-1 text-[13px] sm:text-xs truncate">No Supervisor</span>
          {!currentSupervisorId && (
            <Check size={15} className="text-sky-600 dark:text-sky-400 shrink-0" />
          )}
        </button>

        {filteredSupervisors.length === 0 ? (
          <div className="py-4 px-3 text-center text-xs text-[var(--color-mute)]">
            No matching supervisors
          </div>
        ) : (
          filteredSupervisors.map((sup) => {
            const isCurrent = sup.value === currentSupervisorId;
            return (
              <button
                key={sup.value}
                type="button"
                disabled={isLoading}
                onClick={() => {
                  haptics.select();
                  onUpdateSupervisor?.(user.id, [sup.value]);
                  closeMenu(false);
                }}
                className={`${rowClasses} ${
                  isCurrent
                    ? "bg-sky-500/10 text-sky-700 dark:text-sky-300 font-semibold"
                    : "text-[var(--color-ink)] hover:bg-[var(--color-hairline-soft-surface)]"
                }`}
              >
                <span className="flex-1 min-w-0">
                  <span className="block text-[13px] sm:text-xs font-medium truncate">
                    {sup.label}
                  </span>
                  {sup.description && isMobileViewport && (
                    <span className="block text-[11px] text-[var(--color-mute)] truncate">
                      {sup.description}
                    </span>
                  )}
                </span>
                {isCurrent && (
                  <Check size={15} className="text-sky-600 dark:text-sky-400 shrink-0" />
                )}
              </button>
            );
          })
        )}
      </div>
    </div>
  );

  const renderBody = () => {
    if (subView === "role") return renderRolePicker();
    if (subView === "supervisor") return renderSupervisorPicker();
    return renderMainActions();
  };

  const triggerButton =
    variant === "card" ? (
      <button
        ref={triggerRef}
        type="button"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={toggleDropdown}
        aria-label={`More actions for ${user.full_name}`}
        aria-haspopup={isMobileViewport ? "dialog" : "menu"}
        aria-expanded={dropdownOpen}
        title="More actions"
        className="h-11 w-11 min-h-[44px] min-w-[44px] -mr-1.5 -my-1.5 flex items-center justify-center rounded-xl touch-manipulation [-webkit-tap-highlight-color:transparent] cursor-pointer group/more focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-link)]/60 shrink-0"
      >
        <span
          className={`flex h-9 w-9 items-center justify-center rounded-lg border transition-all duration-150 group-active/more:scale-95 ${
            dropdownOpen
              ? "border-[var(--color-ink)] bg-[var(--color-hairline-soft-surface)] text-[var(--color-ink)]"
              : "border-[var(--color-hairline)] bg-[var(--color-canvas)] text-[var(--color-mute)] group-hover/more:text-[var(--color-ink)] group-hover/more:border-[var(--color-ink)]/30 group-hover/more:bg-[var(--color-hairline-soft-surface)]"
          }`}
        >
          <AnimatedMoreVertical size={16} />
        </span>
      </button>
    ) : (
      <TooltipWrapper content="More actions" side="left">
        <Button
          ref={triggerRef}
          variant="ghost-sm"
          onClick={toggleDropdown}
          aria-label="More actions"
          aria-haspopup={isMobileViewport ? "dialog" : "menu"}
          aria-expanded={dropdownOpen}
          className="min-h-[44px] min-w-[44px] lg:min-h-0 lg:min-w-0 lg:h-8 lg:w-8 [@media(pointer:coarse)]:min-h-[44px] [@media(pointer:coarse)]:min-w-[44px] p-0 flex items-center justify-center rounded-sm hover:bg-[var(--color-hairline-soft-surface)] text-[var(--color-ink)] cursor-pointer active:scale-[0.98] touch-manipulation transition-all"
        >
          <AnimatedMoreVertical size={16} />
        </Button>
      </TooltipWrapper>
    );

  return (
    <div
      className="flex items-center justify-end relative shrink-0"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {triggerButton}

      {mounted &&
        dropdownOpen &&
        createPortal(
          isMobileViewport ? (
            <AnimatePresence>
              <div
                className="fixed inset-0 z-[60] flex items-end justify-center"
                onClick={(e) => e.stopPropagation()}
              >
                {/* Backdrop Scrim */}
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: shouldReduceMotion ? 0 : 0.18 }}
                  className="fixed inset-0 bg-black/45 backdrop-blur-[2px]"
                  onClick={() => closeMenu(true)}
                  aria-hidden="true"
                />

                {/* Mobile Bottom Sheet */}
                <motion.div
                  ref={menuRef}
                  role="dialog"
                  aria-modal="true"
                  aria-label={`Actions for ${user.full_name}`}
                  initial={shouldReduceMotion ? { opacity: 0 } : { y: "100%" }}
                  animate={shouldReduceMotion ? { opacity: 1 } : { y: 0 }}
                  exit={shouldReduceMotion ? { opacity: 0 } : { y: "100%" }}
                  transition={
                    shouldReduceMotion
                      ? { duration: 0.12 }
                      : { type: "spring", stiffness: 400, damping: 36 }
                  }
                  onClick={(e) => e.stopPropagation()}
                  className="relative z-10 w-full max-w-lg rounded-t-2xl border-t border-x border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] text-[var(--color-ink)] shadow-2xl flex flex-col max-h-[85dvh] pb-[max(0.75rem,env(safe-area-inset-bottom))]"
                >
                  {/* Sheet Handle */}
                  <div className="pt-2.5 pb-1.5 flex justify-center shrink-0" aria-hidden="true">
                    <span className="h-1 w-10 rounded-full bg-[var(--color-hairline)]" />
                  </div>

                  {/* Sheet Header */}
                  <div className="px-4 pb-3 border-b border-[var(--color-hairline)] flex items-center justify-between gap-2.5 shrink-0">
                    {subView === "main" ? (
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div
                          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br ${getRoleAvatarStyle(
                            user.role
                          )} font-bold text-xs border shadow-xs select-none`}
                        >
                          {getInitials(user.full_name)}
                        </div>
                        <div className="min-w-0 flex-1">
                          <h4 className="text-sm font-bold text-[var(--color-ink)] truncate">
                            {user.full_name}
                          </h4>
                          <div className="flex items-center justify-between flex-wrap gap-x-2 gap-y-1 mt-1 min-w-0">
                            {user.employee_id ? (
                              <span
                                data-sheet-employee-id="true"
                                className="font-mono text-[10px] leading-snug text-[var(--color-mute)] whitespace-nowrap"
                              >
                                {user.employee_id}
                              </span>
                            ) : (
                              <span />
                            )}
                            <div
                              data-sheet-badges="true"
                              className="flex items-center gap-1.5 shrink-0 ml-auto"
                            >
                              <span
                                className={`inline-flex items-center rounded-full border px-1.5 py-[1px] text-[10px] font-semibold leading-snug ${
                                  ROLE_BADGE_TONE[user.role] ??
                                  "bg-[var(--color-hairline-soft-surface)] text-[var(--color-ink)] border-[var(--color-hairline)]"
                                }`}
                              >
                                {formatRoleLabel(user.role)}
                              </span>
                              <span
                                className={`inline-flex items-center rounded-full border px-1.5 py-[1px] text-[10px] font-semibold leading-snug capitalize ${
                                  STATUS_BADGE_TONE[user.status] ??
                                  "bg-[var(--color-hairline-soft-surface)] text-[var(--color-ink)] border-[var(--color-hairline)]"
                                }`}
                              >
                                {user.status}
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => {
                            haptics.tap();
                            setSupervisorQuery("");
                            setSubView("main");
                          }}
                          aria-label="Back to actions"
                          className="h-11 w-11 min-h-[44px] min-w-[44px] -ml-1.5 flex items-center justify-center rounded-full border border-[var(--color-hairline)] bg-[var(--color-canvas)] text-[var(--color-ink)] hover:bg-[var(--color-hairline-soft-surface)] active:scale-95 transition-all cursor-pointer touch-manipulation shrink-0"
                        >
                          <ArrowLeft size={16} />
                        </button>
                        <div className="min-w-0">
                          <h4 className="text-sm font-bold text-[var(--color-ink)] truncate">
                            {subView === "role" ? "Change Access Role" : "Assign Supervisor"}
                          </h4>
                          <p className="text-[11px] text-[var(--color-mute)] truncate">
                            {user.full_name}
                          </p>
                        </div>
                      </div>
                    )}

                    <button
                      ref={closeBtnRef}
                      type="button"
                      onClick={() => {
                        haptics.tap();
                        closeMenu(true);
                      }}
                      aria-label="Close actions"
                      className="h-11 w-11 min-h-[44px] min-w-[44px] -mr-1.5 -my-1 flex items-center justify-center rounded-full border border-[var(--color-hairline)] bg-[var(--color-canvas)] text-[var(--color-mute)] hover:text-[var(--color-ink)] hover:bg-[var(--color-hairline-soft-surface)] active:scale-95 transition-all cursor-pointer touch-manipulation shrink-0"
                    >
                      <X size={16} />
                    </button>
                  </div>

                  {/* Sheet Body */}
                  <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-3">
                    {renderBody()}
                  </div>
                </motion.div>
              </div>
            </AnimatePresence>
          ) : (
            <div className="fixed inset-0 z-50 pointer-events-none">
              <div
                className="fixed inset-0 pointer-events-auto"
                onClick={(e) => {
                  e.stopPropagation();
                  closeMenu(false);
                }}
              />
              <div
                ref={menuRef}
                role="menu"
                aria-label={`Actions for ${user.full_name}`}
                onClick={(e) => e.stopPropagation()}
                style={{
                  position: "fixed",
                  top: `${coords.top}px`,
                  left: `${coords.left}px`,
                  width: "264px",
                  maxHeight: `${coords.maxHeight}px`,
                }}
                className="pointer-events-auto z-50 overflow-y-auto overscroll-contain bg-[var(--color-canvas-elevated)] border border-[var(--color-hairline)] rounded-xl shadow-xl p-1.5 text-left text-[var(--color-ink)] animate-in fade-in zoom-in-95 duration-100"
              >
                {renderBody()}
              </div>
            </div>
          ),
          document.body
        )}
    </div>
  );
});
