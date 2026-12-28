"use client";

import { haptics } from "@/lib/haptics";

import { useState, useRef, useEffect, useMemo, useCallback, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import {
  AnimatedCheck,
  AnimatedX,
} from "./animated-icons";
import { Search, ChevronDown, Clock } from "lucide-react";
import { filterItemsBySearch, formatEmployeeId } from "@reachinternational/utils";
import { useDynamicDropdownPosition } from "@/lib/hooks/useDynamicDropdownPosition";
import { Skeleton } from "./Skeleton";
import { cn } from "@/lib/utils";

const INITIAL_VISIBLE_USERS = 60;
const USER_SKELETON_NAME_WIDTHS = [
  "w-28 max-w-[48%]",
  "w-36 max-w-[56%]",
  "w-24 max-w-[42%]",
  "w-32 max-w-[52%]",
];

function computeUserSkeletonCount(
  isLoading: boolean,
  loadedCount: number,
  expectedCount?: number
): number {
  if (!isLoading) return 0;
  if (typeof expectedCount === "number" && expectedCount >= 0) {
    const remaining = expectedCount - loadedCount;
    if (remaining <= 0) return loadedCount === 0 ? 3 : 0;
    return Math.min(remaining, 4);
  }
  return loadedCount === 0 ? 3 : 2;
}

function UserOptionSkeletonRows({
  count,
  compactMetaRow,
  label,
}: {
  count: number;
  compactMetaRow: boolean;
  label: string;
}) {
  if (count <= 0) return null;
  return (
    <div
      className="space-y-1.5"
      aria-busy="true"
      aria-label={label}
      data-dropdown-skeleton="true"
    >
      <span className="sr-only" role="status">
        {label}
      </span>
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={`user-skeleton-${idx}`}
          className="w-full p-2.5 sm:p-2 rounded-lg min-h-[48px] sm:min-h-[44px] border border-neutral-200/70 dark:border-neutral-800/70 bg-[var(--color-canvas)]/40 flex flex-col justify-center gap-1.5"
          aria-hidden="true"
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <Skeleton
              className={`h-3.5 rounded ${USER_SKELETON_NAME_WIDTHS[idx % USER_SKELETON_NAME_WIDTHS.length]} motion-reduce:animate-none`}
            />
            <Skeleton className="h-3 w-16 max-w-[26%] rounded motion-reduce:animate-none" />
            {compactMetaRow && idx % 2 === 0 && (
              <Skeleton className="h-3 w-7 rounded motion-reduce:animate-none" />
            )}
          </div>
          {!compactMetaRow && (
            <Skeleton className="h-2.5 w-40 max-w-[68%] rounded motion-reduce:animate-none" />
          )}
        </div>
      ))}
    </div>
  );
}

export interface UserSelectItem {
  id: string;
  full_name?: string | null;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  role?: string | null;
  employee_id?: string | null;
  city?: string | null;
  state?: string | null;
  status?: string | null;
  disabled?: boolean;
  disabledReason?: string | null;
  subtitle?: string | null;
  assigned_shift?: string | null;
  badge?: string | null;
  badgeVariant?: "default" | "info" | "warning" | "success" | "neutral";
  badgeTitle?: string | null;
  [key: string]: any;
}

export interface UserSelectProps {
  users: UserSelectItem[];
  value?: string;
  onChange: (userId: string, user?: UserSelectItem | null) => void;
  label?: ReactNode;
  count?: number | string;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  clearable?: boolean;
  allowAll?: boolean;
  allLabel?: string;
  compact?: boolean;
  compactMetaRow?: boolean;
  roleFilter?: string[];
  isLoading?: boolean;
  expectedCount?: number;
  onOpenChange?: (open: boolean) => void;
  onSearchChange?: (query: string) => void;
  hasMore?: boolean;
  onLoadMore?: () => void;
  isLoadingMore?: boolean;
  totalCount?: number;
  error?: string;
  className?: string;
  triggerClassName?: string;
}

function formatRoleLabel(role?: string | null): string {
  if (!role) return "User";
  return role
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function getRoleBadgeStyle(role?: string | null): string {
  switch (role) {
    case "super_admin":
    case "admin":
      return "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20";
    case "manager":
      return "bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/20";
    case "supervisor":
      return "bg-teal-500/10 text-teal-600 dark:text-teal-400 border-teal-500/20";
    case "hr":
      return "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/20";
    case "operator":
      return "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20";
    default:
      return "bg-zinc-500/10 text-zinc-600 dark:text-zinc-400 border-zinc-500/20";
  }
}

function extractUserOptionFields(u: UserSelectItem) {
  return [
    u.full_name || u.name,
    u.role,
    formatRoleLabel(u.role),
    u.email,
    u.employee_id,
    u.phone,
    u.city,
    u.subtitle,
  ];
}

export function UserSelect({
  users = [],
  value = "",
  onChange,
  label,
  count,
  placeholder = "Search or select user / employee...",
  disabled = false,
  required = false,
  clearable = false,
  allowAll = false,
  allLabel = "All Users",
  compact = false,
  compactMetaRow = false,
  roleFilter,
  isLoading = false,
  expectedCount,
  onOpenChange,
  onSearchChange,
  hasMore = false,
  onLoadMore,
  isLoadingMore = false,
  totalCount,
  error,
  className = "",
  triggerClassName = "",
}: UserSelectProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_VISIBLE_USERS);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const shouldReduceMotion = useReducedMotion();

  const onOpenChangeRef = useRef(onOpenChange);
  useEffect(() => {
    onOpenChangeRef.current = onOpenChange;
  }, [onOpenChange]);
  const wasOpenRef = useRef(false);

  const setOpenState = useCallback((next: boolean) => {
    setIsOpen(next);
    if (!next) {
      setVisibleLimit(INITIAL_VISIBLE_USERS);
    }
    if (wasOpenRef.current !== next) {
      wasOpenRef.current = next;
      onOpenChangeRef.current?.(next);
    }
  }, []);

  const { mounted, position, isPositioned, portalTarget, updatePosition } = useDynamicDropdownPosition({
    isOpen,
    triggerRef,
    popoverRef,
    onClose: () => {
      setOpenState(false);
    },
    minWidth: 260,
    maxHeightCap: 320,
  });

  const isAllSelected = allowAll && (value === "all" || value === "");

  // Optional role & strict status filtering (lazy: only computed when dropdown is open)
  const eligibleUsers = useMemo(() => {
    if (!isOpen) return [];
    let filtered = users;
    const isOperatorFiltered = Boolean(roleFilter && roleFilter.includes("operator"));
    if (roleFilter && roleFilter.length > 0) {
      filtered = filtered.filter((u) => u.role && roleFilter.includes(u.role));
    }
    return filtered.filter((u) => {
      if (isOperatorFiltered) {
        return u.status === "active";
      }
      return !u.status || u.status === "active";
    });
  }, [users, roleFilter, isOpen]);

  const selectedUser = useMemo(() => {
    if (isAllSelected || !value) return null;
    return eligibleUsers.find((u) => u.id === value) || users.find((u) => u.id === value) || null;
  }, [eligibleUsers, users, value, isAllSelected]);

  // Search filter matching full name, role, emp ID, email, phone, city (lazy: only when open)
  const filteredUsers = useMemo(() => {
    if (!isOpen) return [];
    if (!searchQuery.trim()) return eligibleUsers;
    return filterItemsBySearch(eligibleUsers, searchQuery, extractUserOptionFields);
  }, [eligibleUsers, searchQuery, isOpen]);

  const visibleUsers = useMemo(() => {
    if (filteredUsers.length <= visibleLimit) return filteredUsers;
    return filteredUsers.slice(0, visibleLimit);
  }, [filteredUsers, visibleLimit]);

  const effectiveExpectedCount = expectedCount ?? totalCount;
  // Server-backed search replaces stale rows with skeletons while loading so users never tap outdated matches.
  const replaceWithSkeleton = isLoading && (filteredUsers.length === 0 || Boolean(onSearchChange));
  const inlineSkeletonCount =
    isOpen && !replaceWithSkeleton
      ? computeUserSkeletonCount(isLoading, filteredUsers.length, effectiveExpectedCount)
      : 0;

  const handleOpenToggle = () => {
    if (disabled) return;
    haptics.tap();
    const nextState = !isOpen;
    if (nextState) {
      updatePosition();
    }
    setOpenState(nextState);
    if (nextState) {
      // Only autofocus search input on desktop viewports to prevent the mobile virtual keyboard from obscuring options
      if (typeof window !== "undefined" && window.innerWidth >= 640) {
        setTimeout(() => searchInputRef.current?.focus(), 50);
      }
    }
  };

  const handleSelect = (userId: string) => {
    haptics.select();
    const activeEl =
      typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;
    if (activeEl && popoverRef.current?.contains(activeEl)) {
      activeEl.blur();
    }
    if (userId === "all") {
      onChange("all", null);
    } else {
      const target = users.find((u) => u.id === userId) || null;
      onChange(userId, target);
    }
    setOpenState(false);
    setSearchQuery("");
  };

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation();
    haptics.tap();
    onChange(allowAll ? "all" : "", null);
    setSearchQuery("");
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (e.key === "Escape") {
      setOpenState(false);
      setSearchQuery("");
    }
  };

  const userDisplayName = selectedUser?.full_name || selectedUser?.name || "User";

  return (
    <div
      className={`relative flex flex-col gap-1 w-full ${className}`}
      ref={containerRef}
      onKeyDown={handleKeyDown}
    >
      {label && (
        <label className="text-[12px] sm:text-[13px] min-h-[22px] font-semibold leading-snug text-[var(--color-ink)] mb-1 flex items-center justify-between select-none">
          <span className="flex items-center gap-1.5">
            {label} {required && <span className="text-rose-500 font-semibold">*</span>}
          </span>
          {count !== undefined && (
            <span className="text-[10px] font-mono leading-none px-1.5 py-0.5 rounded-md bg-[var(--color-canvas)] text-[var(--color-mute)] border border-[var(--color-hairline)] font-medium">
              {count} Total
            </span>
          )}
        </label>
      )}

      {/* Trigger Button — Minimum 44px on mobile, touch-manipulation & smooth active feedback */}
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        onClick={handleOpenToggle}
        className={cn(
          "w-full px-3 sm:px-3.5 rounded-lg border text-xs sm:text-[13px] font-medium text-[var(--color-ink)] flex items-center justify-between motion-press shadow-2xs select-none",
          compact ? "h-[40px] min-h-[40px] sm:h-[38px] sm:min-h-[38px] py-1.5" : "h-[46px] min-h-[46px] sm:h-[44px] sm:min-h-[44px]",
          error
            ? "border-rose-500 dark:border-rose-400 bg-rose-500/5 dark:bg-rose-500/10 focus:border-rose-500"
            : isOpen
            ? "border-sky-500 dark:border-sky-400 bg-[var(--color-canvas)] ring-2 ring-sky-500/15"
            : "border border-neutral-300 dark:border-neutral-700 [html:not(.dark)_&]:border-neutral-300 bg-[var(--color-canvas)] hover:border-neutral-400 dark:hover:border-neutral-600",
          disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer",
          triggerClassName
        )}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
      >
        <span className="truncate flex items-center gap-2 pr-1 min-w-0 flex-1">
          {isAllSelected ? (
            <span className="font-bold text-[var(--color-ink)] flex items-center gap-2 truncate">
              <span className="truncate">{allLabel}</span>
              <span className="px-1.5 py-0.5 rounded bg-[var(--color-hairline-soft-surface)] text-[var(--color-mute)] font-mono text-[10px] shrink-0">
                {eligibleUsers.length} Total
              </span>
            </span>
          ) : selectedUser ? (
            compactMetaRow ? (
              <span className="flex items-center gap-1.5 truncate min-w-0 text-xs">
                <span className="truncate font-medium text-[var(--color-ink)]">
                  {userDisplayName}
                </span>
                {(selectedUser.employee_id || selectedUser.emp_id) && (
                  <>
                    <span className="text-[var(--color-mute)] shrink-0">·</span>
                    <span className="font-mono text-[11px] text-[var(--color-mute)] shrink-0">
                      {formatEmployeeId(selectedUser.employee_id || selectedUser.emp_id || selectedUser.id)}
                    </span>
                  </>
                )}
                {selectedUser.badge && (
                  <>
                    <span className="text-[var(--color-mute)] shrink-0">·</span>
                    <span
                      title={selectedUser.badgeTitle || selectedUser.badge}
                      className={`font-mono text-[11px] font-semibold shrink-0 ${
                        selectedUser.badgeVariant === "warning"
                          ? "text-amber-600 dark:text-amber-400"
                          : "text-[var(--color-mute)]"
                      }`}
                    >
                      {selectedUser.badge}
                    </span>
                  </>
                )}
              </span>
            ) : (
            <div className="flex items-center gap-1.5 truncate min-w-0">
              <span className="truncate text-xs font-medium text-[var(--color-ink)]">
                {userDisplayName}
              </span>
              {(selectedUser.employee_id || selectedUser.emp_id) && (
                <span className="px-1 py-0.2 rounded text-[9px] font-mono font-medium text-[var(--color-mute)] bg-[var(--color-canvas)] border border-neutral-200 dark:border-neutral-800 shrink-0 leading-tight">
                  {formatEmployeeId(selectedUser.employee_id || selectedUser.emp_id || selectedUser.id)}
                </span>
              )}
              {selectedUser.badge && (
                <span
                  title={selectedUser.badgeTitle || selectedUser.badge}
                  className={`px-1 py-0.2 rounded text-[9px] font-mono font-medium shrink-0 border leading-tight ${
                    selectedUser.badgeVariant === "info"
                      ? "bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800"
                      : selectedUser.badgeVariant === "warning"
                      ? "bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800"
                      : "bg-zinc-100 dark:bg-zinc-800 text-[var(--color-mute)] border-[var(--color-hairline)]"
                  }`}
                >
                  {selectedUser.badge}
                </span>
              )}
            </div>
            )
          ) : (
            <span className="text-[var(--color-mute)] font-normal truncate">{placeholder}</span>
          )}
        </span>

        <span className="flex items-center gap-1.5 shrink-0 ml-1">
          {clearable && selectedUser && (
            <span
              role="button"
              tabIndex={0}
              onClick={handleClear}
              className="p-1 min-h-[32px] min-w-[32px] flex items-center justify-center rounded-full hover:bg-[var(--color-hairline-soft-surface)] text-[var(--color-mute)] hover:text-[var(--color-ink)] cursor-pointer touch-manipulation"
            >
              <AnimatedX size={14} />
            </span>
          )}
          <ChevronDown
            size={16}
            className={`text-[var(--color-mute)] shrink-0 transition-transform duration-[240ms] ease-[cubic-bezier(0.32,0.72,0,1)] ${
              isOpen ? "rotate-180 text-sky-500" : ""
            }`}
          />
        </span>
      </button>

      {error && (
        <p className="text-xs font-semibold text-rose-600 dark:text-rose-400 mt-1 flex items-center gap-1">
          {error}
        </p>
      )}

      {/* Popover Menu rendered via Portal with Dynamic Viewport Positioning & Smooth Transitions */}
      {mounted && portalTarget && createPortal(
        <AnimatePresence
          onExitComplete={() => {
            if (searchQuery) {
              setSearchQuery("");
              onSearchChange?.("");
            }
          }}
        >
          {isOpen && isPositioned && (
            <motion.div
              ref={popoverRef}
              key="user-select-popover"
              data-portal-dropdown="true"
              data-portal-select="true"
              initial={
                shouldReduceMotion
                  ? { opacity: 0 }
                  : {
                      opacity: 0,
                      scale: 0.96,
                      y: position.placement === "top" ? 8 : -8,
                    }
              }
              animate={{
                opacity: 1,
                scale: 1,
                y: 0,
              }}
              exit={
                shouldReduceMotion
                  ? { opacity: 0 }
                  : {
                      opacity: 0,
                      scale: 0.96,
                      y: position.placement === "top" ? 6 : -6,
                      transition: { duration: shouldReduceMotion ? 0.08 : 0.16, ease: [0.4, 0, 1, 1] },
                    }
              }
              transition={{
                duration: shouldReduceMotion ? 0.08 : 0.22,
                ease: [0.32, 0.72, 0, 1],
              }}
              style={{
                position: "fixed",
                top: position.top !== undefined ? `${position.top}px` : "auto",
                bottom: position.bottom !== undefined ? `${position.bottom}px` : "auto",
                left: `${position.left}px`,
                width: `${position.width}px`,
                maxHeight: `${position.maxHeight}px`,
                zIndex: 99999,
                pointerEvents: "auto",
                transformOrigin: position.placement === "top" ? "bottom center" : "top center",
              }}
              className="rounded-xl border border-neutral-300 dark:border-neutral-700 [html:not(.dark)_&]:border-neutral-300 bg-[var(--color-canvas-elevated)] shadow-2xl overflow-hidden flex flex-col backdrop-blur-md"
            >
              {/* Search Header */}
              <div className="p-2 sm:p-2.5 border-b border-[var(--color-hairline)] flex items-center gap-2 bg-[var(--color-canvas)] shrink-0">
                <Search className="h-4 w-4 text-[var(--color-mute)] shrink-0 ml-1" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => {
                    const nextQuery = e.target.value;
                    setSearchQuery(nextQuery);
                    setVisibleLimit(INITIAL_VISIBLE_USERS);
                    onSearchChange?.(nextQuery);
                  }}
                  placeholder="Search by name, ID, role..."
                  className="w-full bg-transparent text-base sm:text-xs text-[var(--color-ink)] focus:outline-none placeholder:text-[var(--color-mute)] py-1"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      setVisibleLimit(INITIAL_VISIBLE_USERS);
                      onSearchChange?.("");
                    }}
                    className="text-[var(--color-mute)] hover:text-[var(--color-ink)] p-1.5 rounded-md hover:bg-[var(--color-hairline-soft-surface)] cursor-pointer touch-manipulation"
                  >
                    <AnimatedX size={14} />
                  </button>
                )}
              </div>

              {/* Listbox — Touch-optimized scrolling with hardware acceleration & zero dialog scroll chaining */}
              <div
                aria-busy={isLoading || isLoadingMore || undefined}
                className="overflow-y-auto overscroll-contain p-1.5 space-y-1.5 flex-1 min-h-0 touch-pan-y"
                style={{ WebkitOverflowScrolling: "touch" }}
              >
                {allowAll && !searchQuery.trim() && (
                  <button
                    type="button"
                    onClick={() => handleSelect("all")}
                    className={`w-full flex items-center justify-between p-2.5 sm:p-2 rounded-lg text-xs text-left transition-all cursor-pointer min-h-[48px] sm:min-h-[44px] touch-manipulation active:scale-[0.99] border ${
                      isAllSelected
                        ? "border-sky-500/50 bg-sky-500/10 text-sky-600 dark:text-sky-400 font-medium"
                        : "border-neutral-200 dark:border-neutral-800 [html:not(.dark)_&]:border-neutral-200 hover:border-neutral-300 dark:hover:border-neutral-700 bg-[var(--color-canvas)]/40 hover:bg-[var(--color-canvas)] text-[var(--color-ink)]"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-xs text-[var(--color-ink)]">{allLabel}</span>
                      <span className="text-[10px] text-[var(--color-mute)] font-mono">
                        ({eligibleUsers.length} staff)
                      </span>
                    </div>
                    {isAllSelected && (
                      <AnimatedCheck size={16} className="text-sky-600 dark:text-sky-400 shrink-0" />
                    )}
                  </button>
                )}

                {replaceWithSkeleton ? (
                  <UserOptionSkeletonRows
                    count={
                      computeUserSkeletonCount(true, 0, effectiveExpectedCount) || 3
                    }
                    compactMetaRow={compactMetaRow}
                    label="Loading users"
                  />
                ) : filteredUsers.length === 0 ? (
                  <div className="py-5 px-3 text-center text-xs text-[var(--color-mute)] space-y-1.5">
                    <p>
                      {searchQuery.trim()
                        ? `No active matching users for "${searchQuery.trim()}"`
                        : "No eligible active users available"}
                    </p>
                    {searchQuery.trim() && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery("")}
                        className="text-[11px] font-semibold text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
                      >
                        Clear search
                      </button>
                    )}
                  </div>
                ) : (
                  <>
                    {visibleUsers.map((u) => {
                    const isSelected = u.id === value;
                    const isDisabled = Boolean(u.disabled);
                    const name = u.full_name || u.name || "User";
                    return (
                      <button
                        key={u.id}
                        type="button"
                        disabled={isDisabled}
                        onClick={isDisabled ? undefined : () => handleSelect(u.id)}
                        className={`w-full flex items-center justify-between p-2.5 sm:p-2 rounded-lg text-xs text-left transition-all min-h-[48px] sm:min-h-[44px] touch-manipulation active:scale-[0.99] border ${
                          isDisabled
                            ? "opacity-50 cursor-not-allowed border-neutral-200/50 dark:border-neutral-800/50 bg-transparent"
                            : isSelected
                            ? "border-sky-500/50 bg-sky-500/10 text-sky-600 dark:text-sky-400 font-medium cursor-pointer"
                            : "border-neutral-200 dark:border-neutral-800 [html:not(.dark)_&]:border-neutral-200 hover:border-neutral-300 dark:hover:border-neutral-700 bg-[var(--color-canvas)]/40 hover:bg-[var(--color-canvas)] text-[var(--color-ink)] cursor-pointer"
                        }`}
                      >
                        <div className="min-w-0 pr-2 flex-1">
                          {compactMetaRow ? (
                            <div
                              className="flex items-center gap-1.5 truncate min-w-0"
                              title={u.badgeTitle || u.disabledReason || undefined}
                            >
                              <span className="text-xs font-medium text-[var(--color-ink)] truncate">
                                {name}
                              </span>
                              {(u.employee_id || u.emp_id) && (
                                <>
                                  <span className="text-[var(--color-mute)] shrink-0">·</span>
                                  <span className="font-mono text-[11px] text-[var(--color-mute)] shrink-0">
                                    {formatEmployeeId(u.employee_id || u.emp_id)}
                                  </span>
                                </>
                              )}
                              {u.badge && (
                                <>
                                  <span className="text-[var(--color-mute)] shrink-0">·</span>
                                  <span
                                    className={`font-mono text-[11px] font-semibold shrink-0 ${
                                      u.disabled || u.badgeVariant === "warning"
                                        ? "text-amber-600 dark:text-amber-400"
                                        : "text-[var(--color-mute)]"
                                    }`}
                                  >
                                    {u.badge}
                                  </span>
                                </>
                              )}
                            </div>
                          ) : (
                            <>
                              <div className="flex items-center gap-1.5 truncate">
                                <span className="text-xs font-medium text-[var(--color-ink)] truncate">{name}</span>
                                <span className="px-1 py-0.2 rounded text-[9px] font-mono font-medium text-[var(--color-mute)] bg-[var(--color-canvas)] border border-neutral-200 dark:border-neutral-800 shrink-0 leading-tight">
                                  {u.employee_id ? formatEmployeeId(u.employee_id) : (u.emp_id ? formatEmployeeId(u.emp_id) : "EMP-001")}
                                </span>
                                {u.badge && (
                                  <span
                                    title={u.badgeTitle || u.badge}
                                    className={`px-1 py-0.2 rounded text-[9px] font-mono font-medium shrink-0 border leading-tight ${
                                      u.badgeVariant === "info"
                                        ? "bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800"
                                        : u.badgeVariant === "warning"
                                        ? "bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800"
                                        : "bg-zinc-100 dark:bg-zinc-800 text-[var(--color-mute)] border-[var(--color-hairline)]"
                                    }`}
                                  >
                                    {u.badge}
                                  </span>
                                )}
                              </div>
                              {u.subtitle && (
                                <div
                                  className={`text-[10px] truncate mt-0.5 flex items-center gap-1 ${
                                    u.disabled
                                      ? "text-amber-600 dark:text-amber-400 font-medium"
                                      : "text-[var(--color-mute)]"
                                  }`}
                                >
                                  <Clock className="h-2.5 w-2.5 shrink-0 text-sky-500" />
                                  <span className="truncate">{u.subtitle}</span>
                                </div>
                              )}
                              {u.disabledReason && !u.subtitle?.includes(u.disabledReason) && (
                                <div className="text-[10px] text-amber-600 dark:text-amber-400 font-medium truncate mt-0.5">
                                  {u.disabledReason}
                                </div>
                              )}
                            </>
                          )}
                        </div>
                        {isSelected && (
                          <AnimatedCheck size={16} className="text-sky-600 dark:text-sky-400 shrink-0" />
                        )}
                      </button>
                    );
                  })}
                    {inlineSkeletonCount > 0 && (
                      <UserOptionSkeletonRows
                        count={inlineSkeletonCount}
                        compactMetaRow={compactMetaRow}
                        label="Loading remaining users"
                      />
                    )}
                    {isLoadingMore && (
                      <UserOptionSkeletonRows
                        count={2}
                        compactMetaRow={compactMetaRow}
                        label="Loading more users"
                      />
                    )}
                    {(filteredUsers.length > visibleUsers.length || hasMore) && (
                      <button
                        type="button"
                        disabled={Boolean(isLoadingMore)}
                        onClick={() => {
                          if (filteredUsers.length > visibleUsers.length) {
                            setVisibleLimit((prev) => prev + INITIAL_VISIBLE_USERS);
                          } else if (hasMore && onLoadMore) {
                            onLoadMore();
                          }
                        }}
                        className="w-full py-2 px-2.5 text-[11px] font-semibold text-sky-600 dark:text-sky-400 hover:bg-[var(--color-canvas)] rounded-lg text-center transition-colors cursor-pointer touch-manipulation disabled:opacity-60"
                      >
                        {isLoadingMore
                          ? "Loading more operators..."
                          : filteredUsers.length > visibleUsers.length
                          ? `Show more operators (${filteredUsers.length - visibleUsers.length} remaining)`
                          : typeof totalCount === "number" && totalCount > eligibleUsers.length
                          ? `Load more operators (${eligibleUsers.length} of ${totalCount})`
                          : "Load more operators"}
                      </button>
                    )}
                  </>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>,
        portalTarget
      )}
    </div>
  );
}
