"use client";

import { haptics } from "@/lib/haptics";

import { useState, useRef, useMemo, useEffect, useCallback, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import {
  AnimatedCheck,
  AnimatedX,
} from "./animated-icons";
import { Search, ChevronDown } from "lucide-react";
import { filterItemsBySearch } from "@reachinternational/utils";
import { useDynamicDropdownPosition } from "@/lib/hooks/useDynamicDropdownPosition";
import { Skeleton } from "./Skeleton";
import { cn } from "@/lib/utils";

const INITIAL_VISIBLE_MACHINES = 60;
const SKELETON_TITLE_WIDTHS = [
  "w-32 max-w-[55%]",
  "w-28 max-w-[48%]",
  "w-36 max-w-[60%]",
  "w-24 max-w-[42%]",
];

function computeMachineSkeletonCount(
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
  return 3;
}

function MachineOptionSkeletonRows({
  count,
  showClientMeta,
  label,
}: {
  count: number;
  showClientMeta: boolean;
  label: string;
}) {
  if (count <= 0) return null;
  return (
    <div
      className="space-y-0.5"
      aria-busy="true"
      aria-label={label}
      data-dropdown-skeleton="true"
    >
      <span className="sr-only" role="status">
        {label}
      </span>
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={`machine-skeleton-${idx}`}
          className="w-full px-2.5 py-2 min-h-[42px] sm:min-h-[40px] rounded-lg flex flex-col justify-center gap-1.5"
          aria-hidden="true"
        >
          <div className="flex items-center gap-1.5 min-w-0 w-full">
            <Skeleton
              className={`h-3.5 rounded ${SKELETON_TITLE_WIDTHS[idx % SKELETON_TITLE_WIDTHS.length]} motion-reduce:animate-none`}
            />
            <Skeleton className="h-3 w-16 max-w-[26%] rounded motion-reduce:animate-none" />
          </div>
          <div className="flex items-center gap-1.5 min-w-0">
            <Skeleton className="h-4 w-16 rounded-full motion-reduce:animate-none" />
            {showClientMeta && (
              <Skeleton className="h-2.5 w-24 max-w-[40%] rounded motion-reduce:animate-none" />
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

function extractMachineOptionFields(m: MachineSelectItem) {
  return [
    m.machine_name,
    m.machine_code || m.machine_id,
    m.model,
    m.serial_number,
    m.engine_serial_no,
    m.manufacturer,
    m.city,
    m.state,
  ];
}

function getMachineOperationalBadge(m?: { status?: string | null; health_status?: string | null } | null): {
  label: string;
  className: string;
} | null {
  if (!m) return null;
  if (m.status === "decommissioned" || m.status === "scrapped") {
    return {
      label: "Decommissioned",
      className: "bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/25",
    };
  }
  if (m.status === "inactive") {
    return {
      label: "Inactive",
      className: "bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/25",
    };
  }
  if (m.health_status === "breakdown") {
    return {
      label: "Breakdown",
      className: "bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/25",
    };
  }
  if (m.health_status === "under_maintenance" || m.status === "under_maintenance" || m.status === "maintenance") {
    return {
      label: "Maintenance",
      className: "bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/25",
    };
  }
  if (m.health_status === "spare") {
    return {
      label: "Spare",
      className: "bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border border-cyan-500/25",
    };
  }
  return null;
}

export interface MachineSelectItem {
  id: string;
  machine_name?: string | null;
  machine_code?: string | null;
  machine_id?: string | null;
  model?: string | null;
  serial_number?: string | null;
  engine_serial_no?: string | null;
  manufacturer?: string | null;
  city?: string | null;
  state?: string | null;
  status?: string | null;
  health_status?: string | null;
  [key: string]: any;
}

export interface MachineSelectProps {
  machines: MachineSelectItem[];
  value?: string;
  onChange: (machineId: string, machine?: MachineSelectItem | null) => void;
  label?: ReactNode;
  labelRight?: ReactNode;
  count?: number | string;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  clearable?: boolean;
  allowAll?: boolean;
  allLabel?: string;
  compact?: boolean;
  showClientMeta?: boolean;
  showStatusBadge?: boolean;
  isLoading?: boolean;
  expectedCount?: number;
  onOpenChange?: (open: boolean) => void;
  error?: string;
  className?: string;
  triggerClassName?: string;
}

export function MachineSelect({
  machines = [],
  value = "",
  onChange,
  label,
  labelRight,
  count,
  placeholder = "Search or select machine...",
  disabled = false,
  required = false,
  clearable = false,
  allowAll = false,
  allLabel = "All Machines",
  compact = false,
  showClientMeta = true,
  showStatusBadge,
  isLoading = false,
  expectedCount,
  onOpenChange,
  error,
  className = "",
  triggerClassName = "",
}: MachineSelectProps) {
  const shouldShowStatusBadge = showStatusBadge ?? showClientMeta;
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_VISIBLE_MACHINES);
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
      setVisibleLimit(INITIAL_VISIBLE_MACHINES);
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
    minWidth: 240,
    maxHeightCap: 280,
  });

  const isAllSelected = allowAll && (value === "all" || value === "");

  const selectedMachine = useMemo(() => {
    if (isAllSelected) return null;
    return machines.find((m) => m.id === value) || null;
  }, [machines, value, isAllSelected]);

  // Search filter matching machine name, serial no, model, machine code, engine serial, manufacturer (lazy: only when open)
  const filteredMachines = useMemo(() => {
    if (!isOpen) return [];
    if (!searchQuery.trim()) return machines;
    return filterItemsBySearch(machines, searchQuery, extractMachineOptionFields);
  }, [machines, searchQuery, isOpen]);

  const visibleMachines = useMemo(() => {
    if (filteredMachines.length <= visibleLimit) return filteredMachines;
    return filteredMachines.slice(0, visibleLimit);
  }, [filteredMachines, visibleLimit]);

  const showSearchHeader =
    machines.length > 3 ||
    (isLoading && typeof expectedCount === "number" && expectedCount > 3) ||
    Boolean(searchQuery);

  const skeletonRowCount = isOpen
    ? computeMachineSkeletonCount(
        isLoading,
        searchQuery.trim() ? machines.length : filteredMachines.length,
        expectedCount
      )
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
      if (typeof window !== "undefined" && window.innerWidth >= 640) {
        setTimeout(() => searchInputRef.current?.focus(), 50);
      }
    }
  };

  const handleSelect = (machineId: string) => {
    haptics.select();
    const activeEl =
      typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;
    if (activeEl && popoverRef.current?.contains(activeEl)) {
      activeEl.blur();
    }
    if (machineId === "all") {
      onChange("all", null);
    } else {
      const target = machines.find((m) => m.id === machineId) || null;
      onChange(machineId, target);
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

  return (
    <div
      className={`relative flex flex-col gap-1 w-full ${className}`}
      ref={containerRef}
      onKeyDown={handleKeyDown}
    >
      {label && (
        <label className="text-[12px] sm:text-[13px] min-h-[22px] font-semibold leading-snug text-[var(--color-ink)] mb-1 flex items-center justify-between gap-2 min-w-0 select-none">
          <span className="flex items-center gap-1.5 shrink-0">
            {label} {required && <span className="text-rose-500 font-semibold">*</span>}
          </span>
          {labelRight ? (
            <span className="min-w-0 max-w-[68%] flex items-center justify-end">{labelRight}</span>
          ) : count !== undefined ? (
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={String(count)}
                initial={shouldReduceMotion ? false : { opacity: 0, scale: 0.94 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94 }}
                transition={{ duration: shouldReduceMotion ? 0.05 : 0.14 }}
                className="text-[10px] font-mono leading-none px-1.5 py-0.5 rounded-md bg-[var(--color-canvas)] text-[var(--color-mute)] border border-[var(--color-hairline)] font-medium"
              >
                {count} Total
              </motion.span>
            </AnimatePresence>
          ) : null}
        </label>
      )}

      {/* Trigger Button — Minimum 44px on mobile, touch-manipulation & smooth active feedback */}
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        onClick={handleOpenToggle}
        className={cn(
          "w-full px-3 sm:px-3.5 rounded-lg border text-left text-xs sm:text-[13px] font-medium text-[var(--color-ink)] flex items-center justify-between motion-press shadow-2xs select-none",
          compact ? "min-h-[40px] sm:min-h-[38px] py-1.5" : "min-h-[44px] py-1.5",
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
        <span className="flex items-center gap-2 pr-1 min-w-0 flex-1 overflow-hidden">
          <AnimatePresence mode="wait" initial={false}>
            {isAllSelected ? (
              <motion.span
                key="all"
                initial={shouldReduceMotion ? false : { opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                transition={{ duration: shouldReduceMotion ? 0.05 : 0.16, ease: [0.22, 1, 0.36, 1] }}
                className="font-bold text-[var(--color-ink)] flex items-center gap-2 truncate"
              >
                <span className="truncate">{allLabel}</span>
                <span className="px-1.5 py-0.5 rounded bg-[var(--color-hairline-soft-surface)] text-[var(--color-mute)] font-mono text-[10px] shrink-0">
                  {machines.length} Total
                </span>
              </motion.span>
            ) : selectedMachine ? (
              (() => {
                const selectedBadge = shouldShowStatusBadge ? getMachineOperationalBadge(selectedMachine) : null;
                const selectedCode = selectedMachine.machine_code || selectedMachine.machine_id;
                return (
                  <motion.span
                    key={selectedMachine.id}
                    initial={shouldReduceMotion ? false : { opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                    transition={{ duration: shouldReduceMotion ? 0.05 : 0.16, ease: [0.22, 1, 0.36, 1] }}
                    className="flex flex-col items-start justify-center min-w-0 flex-1 gap-1"
                  >
                    <span className="flex items-center gap-1.5 min-w-0 w-full">
                      <span className="truncate font-semibold text-[11px] sm:text-xs text-[var(--color-ink)] leading-tight">
                        {selectedMachine.model || selectedMachine.machine_name || "Equipment"}
                      </span>
                      <span className="text-[var(--color-mute)] shrink-0 leading-tight">·</span>
                      <span className="truncate font-mono text-[10.5px] sm:text-[11px] text-[var(--color-mute)] leading-tight">
                        {selectedMachine.serial_number || "—"}
                      </span>
                      {selectedBadge && (
                        <span className={`px-1.5 py-[1px] rounded-full text-[9px] font-semibold uppercase tracking-wide shrink-0 whitespace-nowrap leading-tight ${selectedBadge.className}`}>
                          {selectedBadge.label}
                        </span>
                      )}
                    </span>
                    {!compact && selectedCode && (
                      <span className="px-2 py-[1.5px] rounded-full border border-[var(--color-hairline)] bg-[var(--color-hairline-soft-surface)] text-[#525252] dark:text-[#d4d4d4] font-mono text-[9.5px] shrink-0 font-medium whitespace-nowrap leading-tight">
                        {selectedCode}
                      </span>
                    )}
                  </motion.span>
                );
              })()
            ) : (
              <motion.span
                key={`empty:${placeholder}`}
                initial={shouldReduceMotion ? false : { opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                transition={{ duration: shouldReduceMotion ? 0.05 : 0.14, ease: [0.22, 1, 0.36, 1] }}
                className="text-[var(--color-mute)] font-normal truncate"
              >
                {placeholder}
              </motion.span>
            )}
          </AnimatePresence>
        </span>

        <span className="flex items-center gap-1.5 shrink-0 ml-1">
          {clearable && selectedMachine && (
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
        <AnimatePresence onExitComplete={() => setSearchQuery("")}>
          {isOpen && isPositioned && (
            <motion.div
              ref={popoverRef}
              key="machine-select-popover"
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
                      transition: { duration: 0.16, ease: [0.4, 0, 1, 1] },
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
              {/* Search Header (shown when > 3 machines, expected > 3 while loading, or search active) */}
              {showSearchHeader && (
                <div className="px-2.5 py-2 border-b border-[var(--color-hairline)] flex items-center gap-2 bg-[var(--color-canvas)] shrink-0">
                  <Search className="h-3.5 w-3.5 text-[var(--color-mute)] shrink-0" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setVisibleLimit(INITIAL_VISIBLE_MACHINES);
                    }}
                    placeholder="Search model, ID, S/N..."
                    className="w-full bg-transparent text-[13px] sm:text-xs text-[var(--color-ink)] focus:outline-none placeholder:text-[11px] placeholder:text-[var(--color-mute)] py-0.5"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      className="text-[var(--color-mute)] hover:text-[var(--color-ink)] p-1 rounded-md hover:bg-[var(--color-hairline-soft-surface)] cursor-pointer touch-manipulation"
                    >
                      <AnimatedX size={13} />
                    </button>
                  )}
                </div>
              )}

              {/* Listbox — Touch-optimized scrolling with hardware acceleration & zero dialog scroll chaining */}
              <div
                aria-busy={isLoading || undefined}
                className="overflow-y-auto overscroll-contain p-1 sm:p-1.5 space-y-0.5 flex-1 min-h-0 touch-pan-y"
                style={{ WebkitOverflowScrolling: "touch" }}
              >
                {allowAll && !searchQuery.trim() && (
                  <button
                    type="button"
                    onClick={() => handleSelect("all")}
                    className={`w-full flex items-center justify-between px-2.5 py-2 min-h-[40px] rounded-lg text-[11px] sm:text-xs text-left transition-colors cursor-pointer touch-manipulation ${
                      isAllSelected
                        ? "bg-sky-500/10 text-sky-600 dark:text-sky-400 font-semibold"
                        : "hover:bg-[var(--color-canvas)] text-[var(--color-ink)]"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span className="font-bold">{allLabel}</span>
                      <span className="text-[10px] text-[var(--color-mute)] font-mono">
                        ({machines.length} units)
                      </span>
                    </div>
                    {isAllSelected && (
                      <AnimatedCheck size={14} className="text-sky-600 dark:text-sky-400 shrink-0" />
                    )}
                  </button>
                )}

                {filteredMachines.length === 0 ? (
                  isLoading ? (
                    <MachineOptionSkeletonRows
                      count={skeletonRowCount > 0 ? skeletonRowCount : 3}
                      showClientMeta={showClientMeta}
                      label="Loading equipment"
                    />
                  ) : (
                    <div className="py-4 px-3 text-center text-[11px] text-[var(--color-mute)] space-y-1">
                      <p>
                        {searchQuery.trim()
                          ? `No equipment matching "${searchQuery.trim()}"`
                          : "No machinery available"}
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
                  )
                ) : (
                  <>
                    {visibleMachines.map((m) => {
                    const isSelected = m.id === value;
                    const modelTitle = m.model || m.machine_name || "Machine Unit";
                    const machineBadge = shouldShowStatusBadge ? getMachineOperationalBadge(m) : null;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => handleSelect(m.id)}
                        className={`w-full flex items-center justify-between px-2.5 py-2 min-h-[42px] sm:min-h-[40px] rounded-lg text-left transition-colors cursor-pointer touch-manipulation ${
                          isSelected
                            ? "bg-sky-500/10 text-sky-600 dark:text-sky-400 font-semibold"
                            : "hover:bg-[var(--color-canvas)] text-[var(--color-ink)]"
                        }`}
                      >
                        <div className="min-w-0 pr-2 flex-1 flex flex-col gap-1">
                          <div className="flex items-center gap-1.5 min-w-0 w-full">
                            <span className="truncate text-[11px] sm:text-xs font-semibold leading-tight">
                              {modelTitle}
                            </span>
                            <span className="text-[var(--color-mute)] shrink-0 leading-tight">·</span>
                            <span className="truncate font-mono text-[10.5px] sm:text-[11px] text-[var(--color-mute)] leading-tight">
                              {m.serial_number || "—"}
                            </span>
                            {machineBadge && (
                              <span
                                className={`text-[9px] font-semibold px-1.5 py-[1px] rounded-full shrink-0 uppercase tracking-wider leading-tight ${machineBadge.className}`}
                              >
                                {machineBadge.label}
                              </span>
                            )}
                          </div>
                          {((m.machine_code || m.machine_id) ||
                            (showClientMeta && ((m.client?.company_name || m.client_name) || m.city))) && (
                            <div className="flex items-center gap-1.5 min-w-0">
                              {(m.machine_code || m.machine_id) && (
                                <span className="font-mono text-[9.5px] text-[#525252] dark:text-[#d4d4d4] bg-[var(--color-hairline-soft-surface)] px-2 py-[1.5px] rounded-full shrink-0 border border-[var(--color-hairline)] font-medium whitespace-nowrap leading-tight">
                                  {m.machine_code || m.machine_id}
                                </span>
                              )}
                              {showClientMeta && (m.client?.company_name || m.client_name) && (
                                <span className="text-[10px] text-[var(--color-mute)] truncate leading-tight">
                                  · {m.client?.company_name || m.client_name}
                                </span>
                              )}
                              {showClientMeta && m.city && (
                                <span className="text-[10px] text-[var(--color-mute)] truncate leading-tight">
                                  · {m.city}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                        {isSelected && (
                          <AnimatedCheck size={14} className="text-sky-600 dark:text-sky-400 shrink-0" />
                        )}
                      </button>
                    );
                  })}
                    {skeletonRowCount > 0 && (
                      <MachineOptionSkeletonRows
                        count={skeletonRowCount}
                        showClientMeta={showClientMeta}
                        label="Loading remaining equipment"
                      />
                    )}
                    {filteredMachines.length > visibleMachines.length && (
                      <button
                        type="button"
                        onClick={() => setVisibleLimit((prev) => prev + INITIAL_VISIBLE_MACHINES)}
                        className="w-full py-2 px-2.5 text-[11px] font-semibold text-sky-600 dark:text-sky-400 hover:bg-[var(--color-canvas)] rounded-lg text-center transition-colors cursor-pointer touch-manipulation"
                      >
                        Show more equipment ({filteredMachines.length - visibleMachines.length} remaining)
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
