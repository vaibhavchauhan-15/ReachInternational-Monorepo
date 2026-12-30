"use client";

import React from "react";
import { Lock, Moon } from "lucide-react";
import type { ClientShiftCode } from "@reachinternational/types";
import { cn } from "@/lib/utils";
import {
  formatShiftSlotName,
  formatTo12Hour,
  getShiftDisplayTitle,
  getShiftSubtitle,
  isShiftCodeEqual,
} from "@reachinternational/utils";

export interface ShiftCardSelectorProps {
  shiftCodes: ClientShiftCode[];
  selectedCode?: string;
  onSelect: (sc: ClientShiftCode) => void;
  className?: string;
  getAssignedInfo?: (code: string) => { isAssigned: boolean; label?: string } | undefined;
  todayLoggedShiftCodes?: string[];
  todayLogs?: Array<{
    shift_code: string;
    start_meter: number;
    end_meter: number;
    running_hours: number;
  }>;
  isConflicting?: (code: string) => boolean;
  allowedCodes?: string[];
  isLocked?: boolean;
}

/**
 * Strips leading zero from hours and removes space before AM/PM.
 * e.g. "06:00 AM" -> "6:00AM", "02:00 PM" -> "2:00PM"
 */
export function formatCompactTime(timeStr?: string | null): string {
  if (!timeStr) return "";
  const formatted = formatTo12Hour(timeStr) || timeStr;
  // Remove leading zero on hour, then remove space before AM/PM
  return formatted.trim().replace(/^0(\d:)/, "$1").replace(/\s+(AM|PM)$/i, "$1");
}

/**
 * Formats start–end times as a tight single-string range.
 * Example: "6:00AM-2:00PM"
 */
export function formatCompactShiftRange(start?: string | null, end?: string | null): string {
  if (!start && !end) return "";
  const s = formatCompactTime(start);
  const e = formatCompactTime(end);
  if (s && e) return `${s}-${e}`;
  return s || e || "";
}

export { formatShiftSlotName, getShiftDisplayTitle, getShiftSubtitle, isShiftCodeEqual };

export function ShiftCardSelector({
  shiftCodes,
  selectedCode,
  onSelect,
  className,
  todayLoggedShiftCodes = [],
  todayLogs = [],
  isConflicting,
  allowedCodes,
  isLocked = false,
}: ShiftCardSelectorProps) {
  if (!shiftCodes || shiftCodes.length === 0) {
    return null;
  }

  const singleRowFlex = shiftCodes.length <= 3;

  return (
    <div
      role="radiogroup"
      aria-label="Select Shift Schedule"
      className={cn(
        "flex w-full gap-1.5 sm:gap-2 items-stretch",
        singleRowFlex ? "flex-row flex-nowrap" : "flex-row flex-wrap",
        className
      )}
    >
      {shiftCodes.map((sc) => {
        const isSelected = isShiftCodeEqual(selectedCode, sc.code);
        const shiftDisplayName = formatShiftSlotName(sc);
        const compactRange = formatCompactShiftRange(
          sc.start_time || sc.raw_start_time,
          sc.end_time || sc.raw_end_time
        );
        const hasLogData = todayLogs.some((l) => isShiftCodeEqual(l.shift_code, sc.code));
        const isLoggedToday =
          hasLogData || todayLoggedShiftCodes.some((c) => isShiftCodeEqual(c, sc.code));
        const hasConflict = Boolean(isConflicting?.(sc.code));
        const isDisallowed = Boolean(
          isLocked &&
            allowedCodes &&
            allowedCodes.length > 0 &&
            !allowedCodes.some((c) => isShiftCodeEqual(c, sc.code))
        );

        const flexStyle: React.CSSProperties = singleRowFlex
          ? {
              flexGrow: isSelected ? 1.55 : 0.72,
              flexShrink: 1,
              flexBasis: 0,
            }
          : {
              flexGrow: isSelected ? 1.35 : 0.9,
              flexShrink: 1,
              flexBasis: "calc(50% - 4px)",
            };

        return (
          <button
            key={sc.id || sc.code}
            type="button"
            role="radio"
            aria-checked={isSelected}
            disabled={isDisallowed}
            onClick={() => {
              if (!isDisallowed) onSelect(sc);
            }}
            style={flexStyle}
            data-shift-selected={isSelected ? "true" : "false"}
            className={cn(
              "relative flex flex-col justify-center rounded-xl border text-left select-none overflow-hidden",
              "transition-[flex-grow,flex-basis,background-color,border-color,color,box-shadow] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none",
              "outline-none min-h-[54px] px-2 sm:px-3 py-1.5 min-w-0",
              isDisallowed ? "cursor-not-allowed opacity-45" : "cursor-pointer",
              isSelected
                ? "shadow-xs"
                : isDisallowed
                ? "bg-[var(--color-canvas)]"
                : "hover:bg-[var(--color-hairline-soft-surface)]",
              hasConflict && isSelected
                ? "bg-rose-600 dark:bg-rose-600 text-white border-rose-600 dark:border-rose-500 ring-1 ring-rose-500/35"
                : isLoggedToday
                ? isSelected
                  ? "bg-emerald-600 dark:bg-emerald-600 text-white border-emerald-600 dark:border-emerald-500 ring-1 ring-emerald-500/40"
                  : "bg-emerald-500/10 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-500/40 dark:border-emerald-500/50 hover:bg-emerald-500/20"
                : isSelected
                ? "bg-sky-600 dark:bg-sky-500 text-white border-sky-600 dark:border-sky-500 ring-1 ring-sky-500/30"
                : "bg-[var(--color-canvas-elevated)] text-[var(--color-ink)] border-[var(--color-hairline)] hover:border-sky-500/40"
            )}
            title={
              isDisallowed
                ? `Locked: assigned to Shift ${allowedCodes?.join(", ")}`
                : `${shiftDisplayName}${compactRange ? `: ${compactRange}` : ""}${isLoggedToday ? " (Logged Today)" : ""}`
            }
          >
            <div className="flex flex-col justify-center items-start leading-tight min-w-0 w-full select-none">
              <div className="flex items-center justify-between gap-1 min-w-0 w-full">
                <span
                  className={cn(
                    "text-[11px] sm:text-xs leading-snug truncate inline-flex items-center gap-1 min-w-0",
                    isSelected
                      ? "font-extrabold text-white"
                      : isDisallowed
                      ? "font-semibold text-[var(--color-mute)]"
                      : isLoggedToday
                      ? "font-bold text-emerald-800 dark:text-emerald-300"
                      : "font-bold text-[var(--color-ink)]"
                  )}
                >
                  {isDisallowed && !isSelected && (
                    <Lock size={10} className="h-2.5 w-2.5 shrink-0 text-[var(--color-mute)]" />
                  )}
                  <span className="truncate">{isLoggedToday ? `✓ ${shiftDisplayName}` : shiftDisplayName}</span>
                </span>
                <span className="flex items-center gap-0.5 shrink-0" aria-hidden="true">
                  {sc.crosses_midnight && (
                    <Moon
                      size={10}
                      className={cn(
                        "h-2.5 w-2.5 shrink-0",
                        isSelected ? "text-white/85" : "text-[var(--color-mute)]"
                      )}
                    />
                  )}
                  {isLocked && isSelected && (
                    <Lock
                      size={10}
                      className="h-2.5 w-2.5 shrink-0 text-white/80"
                    />
                  )}
                </span>
              </div>
              {compactRange ? (
                <div
                  className={cn(
                    "grid w-full transition-[grid-template-rows,opacity,margin-top] duration-250 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none",
                    isSelected ? "grid-rows-[1fr] opacity-100 mt-0.5" : "grid-rows-[0fr] opacity-0 mt-0"
                  )}
                >
                  <div className="overflow-hidden min-w-0">
                    {isSelected && (
                      <span
                        data-testid="selected-shift-time"
                        className="block text-[9px] sm:text-[10px] font-mono tabular-nums tracking-tighter sm:tracking-tight whitespace-nowrap truncate max-w-full font-semibold text-white/90"
                      >
                        {compactRange}
                      </span>
                    )}
                  </div>
                </div>
              ) : null}
            </div>
          </button>
        );
      })}
    </div>
  );
}
