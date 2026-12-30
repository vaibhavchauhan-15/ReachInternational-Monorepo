"use client";

import React, { useEffect } from "react";
import { Clock, CheckCircle2, AlertTriangle, PauseCircle, Lock } from "lucide-react";
import { CustomDatePicker, CustomTimePicker } from "@/components/ui";
import type { ClientShiftCode } from "@reachinternational/types";
import { formatShiftOverrideWarning, formatTo12Hour, isShiftCodeEqual } from "@reachinternational/utils";
import { ShiftCardSelector, formatShiftSlotName, getShiftDisplayTitle } from "./ShiftCardSelector";
export { ShiftCardSelector, formatCompactTime, formatCompactShiftRange, formatShiftSlotName, getShiftDisplayTitle, getShiftSubtitle } from "./ShiftCardSelector";

import { STANDBY_REASONS, DEFAULT_STANDBY_REASON } from "@reachinternational/utils";
export { STANDBY_REASONS };

export const DEFAULT_CLIENT_SHIFTS: ClientShiftCode[] = [
  {
    id: "default-s1",
    client_id: "",
    code: "S1",
    name: "Shift S1",
    start_time: "06:00 AM",
    end_time: "02:00 PM",
    raw_start_time: "06:00:00",
    raw_end_time: "14:00:00",
    scheduled_minutes: 480,
    normal_minutes: 480,
    crosses_midnight: false,
    display_order: 1,
    is_active: true,
  },
  {
    id: "default-s2",
    client_id: "",
    code: "S2",
    name: "Shift S2",
    start_time: "02:00 PM",
    end_time: "10:00 PM",
    raw_start_time: "14:00:00",
    raw_end_time: "22:00:00",
    scheduled_minutes: 480,
    normal_minutes: 480,
    crosses_midnight: false,
    display_order: 2,
    is_active: true,
  },
  {
    id: "default-s3",
    client_id: "",
    code: "S3",
    name: "Shift S3",
    start_time: "10:00 PM",
    end_time: "06:00 AM",
    raw_start_time: "22:00:00",
    raw_end_time: "06:00:00",
    scheduled_minutes: 480,
    normal_minutes: 480,
    crosses_midnight: true,
    display_order: 3,
    is_active: true,
  },
];

export const DEFAULT_VARIABLE_SHIFTS: ClientShiftCode[] = [
  {
    id: "default-var-s1",
    client_id: "",
    code: "S1",
    name: "Shift S1",
    start_time: "Flexible",
    end_time: "Variable",
    raw_start_time: "Flexible",
    raw_end_time: "Variable",
    scheduled_minutes: 0,
    normal_minutes: 480,
    crosses_midnight: false,
    display_order: 1,
    is_active: true,
  },
  {
    id: "default-var-s2",
    client_id: "",
    code: "S2",
    name: "Shift S2",
    start_time: "Flexible",
    end_time: "Variable",
    raw_start_time: "Flexible",
    raw_end_time: "Variable",
    scheduled_minutes: 0,
    normal_minutes: 480,
    crosses_midnight: false,
    display_order: 2,
    is_active: true,
  },
  {
    id: "default-var-s3",
    client_id: "",
    code: "S3",
    name: "Shift S3",
    start_time: "Flexible",
    end_time: "Variable",
    raw_start_time: "Flexible",
    raw_end_time: "Variable",
    scheduled_minutes: 0,
    normal_minutes: 480,
    crosses_midnight: false,
    display_order: 3,
    is_active: true,
  },
];

interface ShiftInputsProps {
  logDate: string;
  onLogDateChange: (val: string) => void;
  startTime: string;
  endTime: string;
  onStartTimeChange: (val: string) => void;
  onEndTimeChange: (val: string) => void;
  overtimeHours: string;
  onOvertimeChange: (val: string) => void;
  shiftDurationHours?: number;
  shiftCodes?: ClientShiftCode[];
  selectedShiftCode?: string;
  onSelectShiftCode?: (code: string) => void;
  assignedShiftCodes?: string[];
  todayLoggedShiftCodes?: string[];
  todayLogs?: Array<{
    shift_code: string;
    start_meter: number;
    end_meter: number;
    running_hours: number;
  }>;
  isVariableShift?: boolean;
  isShiftLocked?: boolean;
  allowedShiftCodes?: string[];
  isStandby?: boolean;
  onToggleStandby?: (val: boolean) => void;
  standbyReason?: string;
  onStandbyReasonChange?: (val: string) => void;
  mechanicalWarning?: string | null;
  regularHoursToday?: number;
  allowAnyPast?: boolean;
  allowOvertimeInput?: boolean;
  isLoadingShifts?: boolean;
  emptyShiftsMessage?: string;
  isConflicting?: (code: string) => boolean;
  hideInlineAlerts?: boolean;
}

export function ShiftInputs({
  logDate,
  onLogDateChange,
  startTime,
  endTime,
  onStartTimeChange,
  onEndTimeChange,
  overtimeHours,
  onOvertimeChange,
  shiftDurationHours,
  shiftCodes = [],
  selectedShiftCode,
  onSelectShiftCode,
  assignedShiftCodes = [],
  todayLoggedShiftCodes = [],
  todayLogs = [],
  isVariableShift = false,
  isShiftLocked = false,
  allowedShiftCodes,
  isStandby = false,
  onToggleStandby,
  standbyReason = DEFAULT_STANDBY_REASON,
  onStandbyReasonChange,
  mechanicalWarning,
  regularHoursToday,
  allowAnyPast = false,
  allowOvertimeInput = false,
  isLoadingShifts = false,
  emptyShiftsMessage,
  isConflicting,
  hideInlineAlerts = false,
}: ShiftInputsProps) {
  const effectiveShiftCodes = isVariableShift
    ? []
    : shiftCodes !== undefined
    ? shiftCodes
    : DEFAULT_CLIENT_SHIFTS;

  const activeShift = isVariableShift
    ? undefined
    : effectiveShiftCodes.find((s) => isShiftCodeEqual(s.code, selectedShiftCode));

  const handlePickShift = (sc: ClientShiftCode) => {
    if (isVariableShift) return;
    if (
      isShiftLocked &&
      allowedShiftCodes &&
      allowedShiftCodes.length > 0 &&
      !allowedShiftCodes.some((c) => isShiftCodeEqual(c, sc.code))
    ) {
      return;
    }
    if (onSelectShiftCode) {
      onSelectShiftCode(sc.code);
    }
    const s = formatTo12Hour(sc.start_time || sc.raw_start_time);
    if (s) onStartTimeChange(s);
    const e = formatTo12Hour(sc.end_time || sc.raw_end_time);
    if (e) onEndTimeChange(e);

    const defaultOtHours = sc.default_ot_minutes && sc.default_ot_minutes > 0
      ? (sc.default_ot_minutes / 60).toString()
      : "0";
    onOvertimeChange(defaultOtHours);
  };

  // Ensure an operational shift is selected by default without entry conflict.
  // 1. By default, select assigned shift if not yet logged.
  // 2. If assigned shift is already recorded today, pick the first available unlogged shift.
  useEffect(() => {
    if (isVariableShift || !effectiveShiftCodes || effectiveShiftCodes.length === 0 || !onSelectShiftCode) return;

    const hasMatch = selectedShiftCode && effectiveShiftCodes.some((s) => isShiftCodeEqual(s.code, selectedShiftCode));

    if (!selectedShiftCode || !hasMatch) {
      // 1. Find operator assigned shift
      const preferred = assignedShiftCodes && assignedShiftCodes.length > 0
        ? effectiveShiftCodes.find((s) => assignedShiftCodes.some((c) => isShiftCodeEqual(c, s.code)))
        : null;

      // 2. If assigned shift is not yet logged today, select it
      if (preferred) {
        const isAssignedLogged = todayLoggedShiftCodes.some((c) => isShiftCodeEqual(c, preferred.code));
        if (!isAssignedLogged) {
          handlePickShift(preferred);
          return;
        }
      }

      // 3. If assigned shift is already logged today (or unassigned), pick the first UNLOGGED shift
      const firstUnlogged = effectiveShiftCodes.find(
        (s) => !todayLoggedShiftCodes.some((c) => isShiftCodeEqual(c, s.code))
      );

      handlePickShift(firstUnlogged || preferred || effectiveShiftCodes[0]);
    }
  }, [isVariableShift, selectedShiftCode, effectiveShiftCodes, onSelectShiftCode, assignedShiftCodes, todayLoggedShiftCodes]);

  const isCurrentShiftUnassigned = Boolean(
    activeShift &&
    assignedShiftCodes &&
    assignedShiftCodes.length > 0 &&
    !assignedShiftCodes.some((c) => isShiftCodeEqual(c, activeShift.code))
  );

  const isCurrentShiftLogged = Boolean(
    activeShift &&
    todayLoggedShiftCodes.some((c) => isShiftCodeEqual(c, activeShift.code))
  );

  return (
    <div className={`p-3.5 sm:p-4 rounded-xl border transition-all ${
      isStandby
        ? "border-amber-500/30 bg-amber-500/[0.07] dark:bg-amber-500/10"
        : "border-transparent bg-[var(--color-canvas)]"
    } space-y-3`}>
      {/* Top Section Header */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <span className="text-[10px] sm:text-[11px] font-bold tracking-wider uppercase text-[var(--color-mute)] font-mono">
            {isStandby ? "Standby Mode" : "Shift"}
          </span>
          {isStandby ? (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold font-mono bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20 whitespace-nowrap">
              Machine Idle Today
            </span>
          ) : isVariableShift ? (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold font-mono bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-500/20 whitespace-nowrap">
              Variable Shift
            </span>
          ) : (
            activeShift && (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold font-mono bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-500/20 whitespace-nowrap">
                {formatShiftSlotName(activeShift)}
              </span>
            )
          )}
        </div>

        <div className="flex items-center gap-2">
          {isStandby && onToggleStandby && (
            <button
              type="button"
              onClick={() => onToggleStandby(false)}
              className="text-[11px] font-semibold text-sky-700 dark:text-sky-300 hover:text-sky-800 bg-sky-500/10 hover:bg-sky-500/20 px-2.5 py-1 rounded-lg border border-sky-500/30 transition-colors cursor-pointer"
            >
              Switch to Regular Shift
            </button>
          )}

          {!isStandby && shiftDurationHours !== undefined && shiftDurationHours > 0 && (
            <span className="inline-flex items-center gap-1 text-[10px] sm:text-[11px] font-mono text-[var(--color-mute)]">
              <span className="hidden sm:inline">Duration: </span>
              <strong className="text-[var(--color-ink)]">{shiftDurationHours.toFixed(1)} hrs</strong>
            </span>
          )}
        </div>
      </div>

      {/* Main Content Layout */}
      {isStandby ? (
        <div className="space-y-3 pt-1 animate-in fade-in duration-200">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4 items-start">
            <div className="sm:col-span-1 min-w-0">
              <CustomDatePicker
                label="Standby Date"
                value={logDate}
                onChange={onLogDateChange}
                maxDaysOld={7}
                allowFutureDays={0}
                required
                showWindowBadge={false}
              />
            </div>

            <div className="sm:col-span-2 min-w-0 space-y-2">
              <label className="block text-[13px] sm:text-[13.5px] font-semibold text-[var(--color-ink)] flex items-center gap-1.5 min-w-0">
                <PauseCircle size={15} className="h-[15px] w-[15px] text-amber-600 dark:text-amber-400 shrink-0" />
                <span>Select Standby Reason</span>
                <span className="text-rose-500 font-semibold ml-0.5 shrink-0 select-none leading-none">*</span>
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {STANDBY_REASONS.map((r) => {
                  const isSelected = standbyReason === r.id;
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => onStandbyReasonChange?.(r.id)}
                      className={`text-left p-2.5 rounded-lg border text-xs font-medium transition-all cursor-pointer flex items-center justify-between ${
                        isSelected
                          ? "border-amber-500 bg-amber-500/10 text-amber-900 dark:text-amber-200 font-semibold ring-1 ring-amber-500/30"
                          : "border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] text-[var(--color-ink)] hover:border-amber-500/40"
                      }`}
                    >
                      <span>{r.label}</span>
                      {isSelected ? (
                        <CheckCircle2 size={14} className="text-amber-600 dark:text-amber-400 shrink-0 ml-1.5" />
                      ) : (
                        <span className="w-3.5 h-3.5 rounded-full border border-[var(--color-hairline)] shrink-0 ml-1.5" />
                      )}
                    </button>
                  );
                })}
              </div>

              <p className="text-[11px] text-[var(--color-mute)] leading-relaxed pt-1">
                Machine idle log preserves operator attendance and customer contract availability. Operating meters remain unchanged (0.0 running hours). This entry will be submitted for supervisor review.
              </p>
            </div>
          </div>
        </div>
      ) : isVariableShift ? (
        <div className="space-y-3.5">
          {/* Row 1: Select Date */}
          <div className="min-w-0">
            <CustomDatePicker
              label="Select Date"
              value={logDate}
              onChange={onLogDateChange}
              maxDaysOld={allowAnyPast ? undefined : 7}
              allowAnyPast={allowAnyPast}
              allowFutureDays={0}
              required
              showWindowBadge={false}
            />
          </div>

          {/* Row 2: Shift Start & End Timings (Variable client shift only) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 items-start">
            <div className="min-w-0">
              <CustomTimePicker
                label="Shift Start Time"
                value={startTime}
                onChange={onStartTimeChange}
                required
              />
            </div>

            <div className="min-w-0">
              <CustomTimePicker
                label="Shift End Time"
                value={endTime}
                onChange={onEndTimeChange}
                required
              />
            </div>
          </div>

          {/* Row 3: Overtime Hours (SuperAdmin/Admin/Manager on Variable machine shifts only) */}
          {allowOvertimeInput && (
            <div className="min-w-0">
              <label
                htmlFor="shift-overtime-hours-input"
                className="block text-[13px] sm:text-[13.5px] font-semibold text-[var(--color-ink)] mb-1 flex items-center justify-between gap-2"
              >
                <span className="flex items-center gap-1.5 min-w-0">
                  <Clock size={14} className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                  <span className="truncate">Overtime Hours</span>
                </span>
                <span className="text-[11px] font-mono text-[var(--color-mute)] font-normal shrink-0">
                  Optional (0–16 hrs)
                </span>
              </label>
              <input
                id="shift-overtime-hours-input"
                type="number"
                inputMode="decimal"
                min={0}
                max={16}
                step={0.5}
                value={overtimeHours}
                onChange={(e) => onOvertimeChange(e.target.value)}
                placeholder="0"
                className="w-full min-h-[44px] h-[44px] sm:h-10 px-3.5 rounded-lg border border-neutral-300 dark:border-neutral-700 [html:not(.dark)_&]:border-neutral-300 bg-[var(--color-canvas)] text-[14px] font-mono font-semibold text-[var(--color-ink)] tabular-nums focus:outline-none focus:border-sky-500 dark:focus:border-sky-400 focus:ring-2 focus:ring-sky-500/15"
              />
            </div>
          )}

          {/* Mechanical Plausibility Warning */}
          {!hideInlineAlerts && mechanicalWarning && (
            <div className="mt-2 text-xs font-medium text-amber-800 dark:text-amber-300 bg-amber-500/10 border border-amber-500/30 p-2.5 rounded-lg flex items-start gap-2 animate-in fade-in duration-150">
              <AlertTriangle size={15} className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <span className="leading-snug">{mechanicalWarning}</span>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3.5">
          {/* Row 1: Select Date */}
          <div className="min-w-0">
            <CustomDatePicker
              label="Select Date"
              value={logDate}
              onChange={onLogDateChange}
              maxDaysOld={allowAnyPast ? undefined : 7}
              allowAnyPast={allowAnyPast}
              allowFutureDays={0}
              required
              showWindowBadge={false}
            />
          </div>

          {/* Row 2: Dynamic Shift Selector Slot */}
          <div className="min-w-0">
            <div className="flex flex-col">
                <label className="block text-[13px] sm:text-[13.5px] font-semibold text-[var(--color-ink)] mb-1 flex items-center gap-1.5 min-w-0">
                  {isShiftLocked ? (
                    <Lock size={15} className="h-[15px] w-[15px] text-sky-600 dark:text-sky-400 shrink-0" />
                  ) : (
                    <Clock size={15} className="h-[15px] w-[15px] text-sky-600 dark:text-sky-400 shrink-0" />
                  )}
                  <span className="truncate">
                    {isShiftLocked ? "Assigned Shift Slot" : "Select Shift Slot"}
                  </span>
                  <span className="text-rose-500 font-semibold ml-0.5 shrink-0 select-none leading-none">*</span>
                </label>
                {isLoadingShifts && effectiveShiftCodes.length === 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2" aria-busy="true" aria-label="Loading shift slots">
                    {[0, 1, 2].map((idx) => (
                      <div
                        key={`shift-slot-skeleton-${idx}`}
                        className="h-[62px] rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] animate-pulse"
                      />
                    ))}
                  </div>
                ) : effectiveShiftCodes.length > 0 ? (
                  <ShiftCardSelector
                    shiftCodes={effectiveShiftCodes}
                    selectedCode={selectedShiftCode}
                    onSelect={handlePickShift}
                    todayLoggedShiftCodes={todayLoggedShiftCodes}
                    todayLogs={todayLogs}
                    isConflicting={isConflicting}
                    allowedCodes={allowedShiftCodes}
                    isLocked={isShiftLocked}
                  />
                ) : (
                  <div className="rounded-lg border border-dashed border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] px-3 py-2.5 text-xs text-muted-foreground">
                    {emptyShiftsMessage || "No fixed shifts have been created for this client yet. Create shifts in Client \u2192 Shifts."}
                  </div>
                )}
                {!hideInlineAlerts && isShiftLocked && allowedShiftCodes && allowedShiftCodes.length > 0 && (
                  <p className="mt-1.5 text-[11px] font-medium text-[var(--color-mute)] flex items-center gap-1.5">
                    <Lock size={12} className="h-3 w-3 shrink-0" />
                    <span>
                      Locked to assigned shift ({allowedShiftCodes.join(", ")}). Switch shifts only via your supervisor.
                    </span>
                  </p>
                )}
                {!hideInlineAlerts && !isVariableShift && isCurrentShiftLogged && (
                  <div className="mt-2 text-xs font-medium text-amber-800 dark:text-amber-300 bg-amber-500/10 border border-amber-500/30 p-2.5 rounded-lg flex items-start gap-2 animate-in fade-in duration-150">
                    <AlertTriangle size={15} className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    <div className="min-w-0 flex-1 leading-snug">
                      <span className="font-semibold">Shift {selectedShiftCode} already logged for {logDate}.</span> Choose an open shift or another machine.
                    </div>
                  </div>
                )}
                {!hideInlineAlerts && !isShiftLocked && isCurrentShiftUnassigned && (
                  <p className="mt-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-400 bg-amber-500/10 px-2.5 py-1.5 rounded-lg flex items-center gap-1.5">
                    <AlertTriangle size={13} className="h-3.5 w-3.5 shrink-0" />
                    <span className="min-w-0 break-words">
                      {formatShiftOverrideWarning({
                        selectedShiftCode,
                        assignedShiftCodes,
                        logDate,
                      })}
                    </span>
                  </p>
                )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
