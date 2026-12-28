"use client";

import React from "react";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import { MotionCollapse, useRetainedValue } from "@/components/ui/Motion";
import { Users, Trash2, AlertCircle } from "lucide-react";
import { cn } from "@/lib/utils";

export interface SelectedAssignmentSummaryItem {
  id: string; // unique item key or assignment ID
  title: string; // Operator name or Machine code
  subtitle?: string | null;
  employeeId?: string | null;
  shiftCode?: string;
  shiftName?: string | null;
  shiftTiming?: string | null;
  avatarInitials?: string | null;
  avatarUrl?: string | null;
  phone?: string | null;
  notes?: string | null;
  isInherited?: boolean;
  conflict?: string | null;
}

export interface AssignmentSelectionSummaryProps {
  items: SelectedAssignmentSummaryItem[];
  onRemoveItem: (id: string, shiftCode?: string) => void;
  maxCapacity?: number;
  capacityLabel?: string;
  showCapacityBadge?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  conflictMessage?: string | null;
  disabled?: boolean;
  className?: string;
  isLoading?: boolean;
}

export function formatShiftBadge(shiftCode?: string | null, shiftName?: string | null): string {
  const code = (shiftCode || "").trim();
  if (!code) return "";
  if (shiftName) {
    const cleaned = shiftName.replace(/\s*\([^)]*\)/g, "").trim();
    if (cleaned.toLowerCase().startsWith("shift")) {
      return cleaned;
    }
  }
  if (code.toLowerCase().startsWith("shift")) {
    return code;
  }
  return `Shift ${code}`;
}

export function AssignmentSelectionSummary({
  items,
  onRemoveItem,
  maxCapacity = 3,
  capacityLabel = "24h Shift Coverage Roster",
  showCapacityBadge = false,
  emptyTitle = "No Active Roster Assignments",
  emptyDescription = "Select a candidate from the list above and assign them to a shift schedule.",
  conflictMessage,
  disabled = false,
  className,
  isLoading = false,
}: AssignmentSelectionSummaryProps) {
  const currentCount = items.length;
  const isFull = currentCount >= maxCapacity;
  const shouldReduceMotion = useReducedMotion();
  const retainedConflictMessage = useRetainedValue(conflictMessage);

  return (
    <div className={cn("space-y-3", className)}>
      <div>
        {/* Header with Capacity Badge & Progress Indicator */}
        <div className="flex items-center justify-between text-xs">
          <div className="flex items-center gap-2">
            <span className="font-bold text-[var(--color-ink)]">{capacityLabel}</span>
            {showCapacityBadge && (
              <span
                className={cn(
                  "font-mono text-[10px] px-2 py-0.5 rounded-full font-bold border",
                  isFull
                    ? "bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800"
                    : "bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800"
                )}
              >
                {currentCount} / {maxCapacity} shifts
              </span>
            )}
          </div>

          {/* Mini progress dots */}
          <div className="flex items-center gap-1.5" aria-hidden="true">
            {Array.from({ length: maxCapacity }).map((_, idx) => (
              <span
                key={idx}
                className={cn(
                  "h-2 w-2 rounded-full transition-colors",
                  idx < currentCount
                    ? "bg-[var(--color-primary)]"
                    : "bg-[var(--color-hairline)]"
                )}
              />
            ))}
          </div>
        </div>

        {/* Global Conflict Warning — smooth 0fr ↔ 1fr grow/shrink (zero gap snap) */}
        <MotionCollapse
          open={Boolean(conflictMessage)}
          innerClassName="pt-3"
        >
          {retainedConflictMessage && (
            <div
              role="alert"
              className="flex items-center gap-2 p-3 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300 font-medium"
            >
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
              <span>{retainedConflictMessage}</span>
            </div>
          )}
        </MotionCollapse>
      </div>

      {/* Loading Skeleton */}
      {isLoading ? (
        <div className="divide-y divide-[var(--color-hairline)] rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] overflow-hidden text-xs">
          {[1, 2].map((idx) => (
            <div key={idx} className="flex items-center justify-between gap-3 p-3 animate-pulse">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <div className="h-8 w-8 rounded-lg bg-[var(--color-hairline-soft-surface)] shrink-0" />
                <div className="space-y-1.5 flex-1 min-w-0">
                  <div className="h-3 w-32 rounded bg-[var(--color-hairline-soft-surface)]" />
                  <div className="h-2.5 w-20 rounded bg-[var(--color-hairline-soft-surface)]" />
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="py-6 px-4 text-center rounded-xl border border-dashed border-[var(--color-hairline)] bg-[var(--color-hairline-soft-surface)]/30 space-y-1">
          <Users className="h-6 w-6 mx-auto text-[var(--color-mute)] mb-1" />
          <p className="text-xs font-semibold text-[var(--color-ink)]">{emptyTitle}</p>
          <p className="text-[11px] text-[var(--color-mute)]">{emptyDescription}</p>
        </div>
      ) : (
        /* List of Assigned Roster Cards */
        <div className="divide-y divide-[var(--color-hairline)] rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] overflow-hidden text-xs">
          <AnimatePresence initial={false}>
            {items.map((item, idx) => {
              const shiftBadgeText = formatShiftBadge(item.shiftCode, item.shiftName);
              const empId = item.employeeId || item.subtitle;
              const fallbackSubtitle = !shiftBadgeText && item.shiftName ? item.shiftName : null;
              const initials = item.avatarInitials || (item.title ? item.title.slice(0, 2).toUpperCase() : "OP");
              const itemKey = item.id ? `${item.id}-${item.shiftCode || "noshift"}-${idx}` : `assignment-${idx}`;

              return (
                <motion.div
                  key={itemKey}
                  layout={!shouldReduceMotion}
                  initial={shouldReduceMotion ? false : { opacity: 0, height: 0 }}
                  animate={
                    shouldReduceMotion
                      ? { opacity: 1 }
                      : { opacity: 1, height: "auto" }
                  }
                  exit={
                    shouldReduceMotion
                      ? { opacity: 0 }
                      : { opacity: 0, height: 0 }
                  }
                  transition={{ duration: 0.2, ease: [0.32, 0.72, 0, 1] }}
                  className="overflow-hidden"
                >
                  <div
                    className={cn(
                      "flex items-center justify-between gap-3 p-3 transition-colors hover:bg-[var(--color-hairline-soft-surface)]/30",
                      item.conflict && "bg-rose-50/60 dark:bg-rose-950/30"
                    )}
                  >
                  {/* Left Identity + Shift info */}
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    {/* Current Avatar */}
                    {item.avatarUrl ? (
                      <img
                        src={item.avatarUrl}
                        alt={item.title}
                        className="h-8 w-8 shrink-0 rounded-lg object-cover border border-[var(--color-hairline)] select-none"
                      />
                    ) : (
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--color-hairline)] bg-[var(--color-ink)] text-white dark:bg-white dark:text-[#171717] text-xs font-mono font-bold shadow-2xs select-none">
                        {initials}
                      </div>
                    )}

                    <div className="min-w-0 flex-1 space-y-0.5">
                      {/* Operator Name & Assign Shift Name Chip/Badge */}
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-xs text-[var(--color-ink)] truncate max-w-[200px] sm:max-w-none">
                          {item.title}
                        </span>
                        {shiftBadgeText ? (
                          <span className="inline-flex items-center font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800 shrink-0 leading-none">
                            {shiftBadgeText}
                          </span>
                        ) : null}
                      </div>

                      {/* Details: Emp ID and Shift Timing (duplicate shift name omitted when shift badge is visible) */}
                      {(empId || fallbackSubtitle || item.shiftTiming) && (
                        <div className="flex items-center gap-1.5 text-[11px] text-[var(--color-mute)] flex-wrap">
                          {empId && (
                            <span className="font-mono truncate">{empId}</span>
                          )}
                          {fallbackSubtitle && (
                            <span className="truncate">
                              {empId ? "• " : ""}
                              {fallbackSubtitle}
                            </span>
                          )}
                          {item.shiftTiming && (
                            <span className="font-mono text-[10.5px] text-[var(--color-ink)] font-medium shrink-0">
                              {empId || fallbackSubtitle ? "• " : ""}
                              {item.shiftTiming}
                            </span>
                          )}
                        </div>
                      )}

                      {item.conflict && (
                        <div className="flex items-center gap-1 text-[10px] text-rose-600 dark:text-rose-400 font-semibold mt-0.5">
                          <AlertCircle className="h-2.5 w-2.5 shrink-0" />
                          <span>{item.conflict}</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Right Action: Remove Button */}
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onRemoveItem(item.id, item.shiftCode)}
                    className="p-2 min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[var(--color-mute)] hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 active:scale-95 transition-all disabled:opacity-50 cursor-pointer shrink-0 touch-manipulation"
                    title={shiftBadgeText ? `Remove ${item.title} from ${shiftBadgeText}` : `Remove ${item.title}`}
                    aria-label={shiftBadgeText ? `Remove ${item.title} from ${shiftBadgeText}` : `Remove ${item.title}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}
