"use client";

import React, { useMemo } from "react";
import { AlertTriangle, CheckCircle2, Info, Lock, Unlock } from "lucide-react";
import type { MachineHmrBounds } from "@reachinternational/types";
import {
  HMR_CONTINUITY_TOLERANCE_HOURS,
  ZERO_HMR_MIN_REMARKS_LENGTH,
  isZeroRunningHoursEntry,
  parseStrictHmrInput,
  stripBreakdownPrefixForRemarks,
  validateHmrEntryBounds,
} from "@reachinternational/utils";

export interface HMRInputsProps {
  startMeter: string;
  endMeter: string;
  onStartMeterChange: (val: string) => void;
  onEndMeterChange: (val: string) => void;
  runningHours: number;
  isStartMeterLocked?: boolean;
  canUnlockStartMeter?: boolean;
  onToggleLock?: () => void;
  bounds?: MachineHmrBounds | null;
  isLoadingBounds?: boolean;
  isStaffRole?: boolean;
  isStandby?: boolean;
  isBreakdown?: boolean;
  remarks?: string;
  onRemarksChange?: (val: string) => void;
  zeroHmrConfirmed?: boolean;
  onZeroHmrConfirmChange?: (confirmed: boolean) => void;
  serverError?: { title?: string; message: string } | null;
}

export function HMRInputs({
  startMeter,
  endMeter,
  onStartMeterChange,
  onEndMeterChange,
  runningHours,
  isStartMeterLocked = false,
  canUnlockStartMeter = false,
  onToggleLock,
  bounds,
  isLoadingBounds = false,
  isStaffRole = false,
  isStandby = false,
  isBreakdown = false,
  remarks,
  onRemarksChange,
  zeroHmrConfirmed = false,
  onZeroHmrConfirmChange,
  serverError = null,
}: HMRInputsProps) {
  const startState = parseStrictHmrInput(startMeter);
  const endState = parseStrictHmrInput(endMeter);

  const startTrimmed = startState.trimmed;
  const endTrimmed = endState.trimmed;
  const startParsed = startState.value;
  const endParsed = endState.value;

  const isStartNegative = startState.isNegative;
  const isStartInvalid = startState.isInvalid;
  const isStartOverMax = startState.isOverMax;
  const isEndNegative = !isStandby && endState.isNegative;
  const isEndInvalid = !isStandby && endState.isInvalid;
  const isEndOverMax = !isStandby && endState.isOverMax;

  const startNum = !Number.isNaN(startParsed) ? startParsed : 0;
  const endNum = isStandby ? startNum : (!Number.isNaN(endParsed) ? endParsed : 0);

  const hasStartIssue = isStartNegative || isStartInvalid || isStartOverMax;
  const isStandbyMismatch =
    isStandby &&
    !hasStartIssue &&
    !endState.isEmpty &&
    !endState.isInvalid &&
    Math.abs(endParsed - startNum) >= 0.0001;
  const isMeterRegressed =
    !isStandby &&
    endTrimmed !== "" &&
    !hasStartIssue &&
    !isEndNegative &&
    !isEndInvalid &&
    endNum < startNum;
  const hasEndIssue = isEndNegative || isEndInvalid || isEndOverMax || isMeterRegressed || isStandbyMismatch;
  const isOver24Hours = !isStandby && !hasStartIssue && !hasEndIssue && runningHours > 24;
  const hasInvalidMeter = hasStartIssue || hasEndIssue;

  const minStartMeter = bounds?.min_start_meter ?? null;
  const maxEndMeter =
    bounds && !bounds.has_legacy_chain_inversion ? bounds.max_end_meter ?? null : null;

  const startFloorStatus = useMemo(() => {
    if (hasStartIssue || startTrimmed === "" || minStartMeter === null) {
      return { kind: "ok" as const, diff: 0 };
    }
    const diff = Math.round((startParsed - minStartMeter) * 100) / 100;
    if (diff < -HMR_CONTINUITY_TOLERANCE_HOURS) {
      return { kind: "regression" as const, diff };
    }
    if (diff > HMR_CONTINUITY_TOLERANCE_HOURS) {
      return { kind: isStaffRole ? ("staff_gap" as const) : ("mismatch" as const), diff };
    }
    return { kind: "ok" as const, diff };
  }, [hasStartIssue, startTrimmed, startParsed, minStartMeter, isStaffRole]);

  const boundsValidation = useMemo(() => {
    if (hasInvalidMeter || startTrimmed === "" || (!isStandby && endTrimmed === "")) return null;
    return validateHmrEntryBounds({
      startMeter: startParsed,
      endMeter: isStandby ? startParsed : endParsed,
      isStandby,
      isBreakdown,
      remarks,
      isStaffRole,
      bounds,
    });
  }, [
    hasInvalidMeter,
    startTrimmed,
    endTrimmed,
    startParsed,
    endParsed,
    isStandby,
    isBreakdown,
    remarks,
    isStaffRole,
    bounds,
  ]);

  const isZeroRun =
    startTrimmed !== "" &&
    endTrimmed !== "" &&
    !hasInvalidMeter &&
    isZeroRunningHoursEntry({
      startMeter: startParsed,
      endMeter: endParsed,
      isStandby,
      isBreakdown,
    });

  const cleanRemarkLength = stripBreakdownPrefixForRemarks(remarks).length;
  const isStaffGapActive = startFloorStatus.kind === "staff_gap";
  const needsRemarkWhenNotBreakdown =
    !isBreakdown && !isStandby && (isZeroRun || isStaffGapActive);
  const showNonBreakdownRemarks =
    !isBreakdown &&
    !isStandby &&
    Boolean(onRemarksChange) &&
    (isZeroRun || isStaffGapActive || cleanRemarkLength > 0);

  return (
    <div className="p-3 sm:p-4 rounded-xl border border-transparent bg-[var(--color-canvas)] space-y-3 min-w-0">
      <div className="flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[10px] sm:text-[11px] font-bold tracking-wider uppercase text-[var(--color-mute)] font-mono">
            HMR
          </span>
          {isLoadingBounds && (
            <span className="text-[10px] font-mono text-[var(--color-mute)] animate-pulse truncate">
              Syncing bounds...
            </span>
          )}
        </div>

        {/* Dynamic Running Hours Pill */}
        <div
          className={`inline-flex items-center shrink-0 whitespace-nowrap px-1.5 sm:px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold tabular-nums leading-none transition-colors ${
            hasInvalidMeter || startFloorStatus.kind === "regression" || startFloorStatus.kind === "mismatch" || boundsValidation?.blockingCode === "HMR_NEXT_SHIFT_OVERLAP"
              ? "bg-rose-500/10 text-rose-600 dark:text-rose-400 gap-1"
              : isOver24Hours || isZeroRun || isStaffGapActive
              ? "bg-amber-500/10 text-amber-600 dark:text-amber-400 gap-1"
              : runningHours > 0
              ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
              : "bg-[var(--color-canvas-elevated)] text-[var(--color-mute)]"
          }`}
        >
          {hasInvalidMeter ? (
            <>
              <AlertTriangle className="h-2.5 w-2.5 shrink-0" />
              <span>Invalid Meter</span>
            </>
          ) : isOver24Hours ? (
            <>
              <AlertTriangle className="h-2.5 w-2.5 shrink-0" />
              <span>&gt;24 hrs</span>
            </>
          ) : (
            <span>{runningHours.toFixed(1)} hrs</span>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-2.5 sm:gap-4 items-end">
        {/* Start Meter */}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center justify-between mb-1.5 gap-1">
            <label
              htmlFor="start_meter_hmr"
              className="text-xs font-semibold text-[var(--color-ink)] flex items-center gap-1"
            >
              Start
              <span className="text-rose-500">*</span>
            </label>

            {minStartMeter !== null && (
              canUnlockStartMeter && onToggleLock ? (
                <button
                  type="button"
                  onClick={onToggleLock}
                  aria-label={isStartMeterLocked ? "Unlock Starting HMR for correction" : "Lock Starting HMR to previous shift"}
                  title={isStartMeterLocked ? "Click to unlock Start HMR (requires remark)" : "Click to lock Start HMR"}
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-mono font-semibold border transition-colors cursor-pointer shrink-0 ${
                    isStartMeterLocked
                      ? "bg-[var(--color-canvas-elevated)] border-[var(--color-hairline)] text-[var(--color-mute)] hover:text-[var(--color-ink)]"
                      : "bg-amber-500/10 border-amber-500/35 text-amber-700 dark:text-amber-300"
                  }`}
                >
                  {isStartMeterLocked ? <Lock size={10} /> : <Unlock size={10} />}
                  <span>{isStartMeterLocked ? "Locked" : "Unlocked"}</span>
                </button>
              ) : (
                isStartMeterLocked && (
                  <span
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-mono font-medium bg-[var(--color-canvas-elevated)] border border-[var(--color-hairline)] text-[var(--color-mute)] shrink-0"
                    title={`Anchored to previous Closing HMR (${minStartMeter.toFixed(1)})`}
                  >
                    <Lock size={10} />
                    <span>Prev {minStartMeter.toFixed(1)}</span>
                  </span>
                )
              )
            )}
          </div>
          <div className="relative">
            <input
              type="number"
              step="0.1"
              min={minStartMeter ?? 0}
              name="start_meter_hmr"
              id="start_meter_hmr"
              autoComplete="off"
              data-lpignore="true"
              data-1p-ignore="true"
              readOnly={isStartMeterLocked}
              aria-readonly={isStartMeterLocked || undefined}
              value={startMeter}
              onChange={(e) => {
                if (!isStartMeterLocked) onStartMeterChange(e.target.value);
              }}
              onWheel={(e) => {
                if (isStartMeterLocked) e.currentTarget.blur();
              }}
              required
              aria-invalid={
                hasStartIssue ||
                startFloorStatus.kind === "regression" ||
                startFloorStatus.kind === "mismatch" ||
                undefined
              }
              className={`w-full min-h-[44px] h-[44px] sm:h-10 px-3 rounded-lg border font-mono text-base sm:text-sm font-semibold transition-colors focus:outline-none ${
                isStartMeterLocked
                  ? "bg-[var(--color-canvas)]/70 text-[var(--color-ink)]/80 cursor-not-allowed border-[var(--color-hairline)]"
                  : "bg-[var(--color-canvas-elevated)] text-[var(--color-ink)]"
              } ${
                hasStartIssue ||
                startFloorStatus.kind === "regression" ||
                startFloorStatus.kind === "mismatch"
                  ? "border-rose-500 focus:ring-2 focus:ring-rose-500"
                  : isStaffGapActive
                  ? "border-amber-500 focus:ring-2 focus:ring-amber-500/40"
                  : !isStartMeterLocked
                  ? "border-[var(--color-hairline)] focus:ring-2 focus:ring-[var(--color-link)]"
                  : ""
              }`}
              placeholder={minStartMeter !== null ? minStartMeter.toFixed(1) : "0.0"}
            />
          </div>
        </div>

        {/* End Meter */}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center justify-between mb-1.5 gap-1">
            <label
              htmlFor="end_meter_hmr"
              className="text-xs font-semibold text-[var(--color-ink)] flex items-center gap-1"
            >
              End
              <span className="text-rose-500">*</span>
            </label>
            <span className="text-[10px] text-[var(--color-mute)] font-mono tabular-nums">
              Min {startNum.toFixed(1)}
              {maxEndMeter !== null ? ` · Max ${maxEndMeter.toFixed(1)}` : ""}
            </span>
          </div>
          <div className="relative">
            <input
              type="number"
              step="0.1"
              min={startNum}
              max={maxEndMeter !== null ? maxEndMeter : undefined}
              name="end_meter_hmr"
              id="end_meter_hmr"
              autoComplete="off"
              data-lpignore="true"
              data-1p-ignore="true"
              value={endMeter}
              onChange={(e) => onEndMeterChange(e.target.value)}
              required
              aria-invalid={
                hasEndIssue ||
                boundsValidation?.blockingCode === "HMR_NEXT_SHIFT_OVERLAP" ||
                undefined
              }
              className={`w-full min-h-[44px] h-[44px] sm:h-10 px-3 rounded-lg border font-mono text-base sm:text-sm font-bold transition-colors bg-[var(--color-canvas-elevated)] text-[var(--color-ink)] focus:outline-none ${
                hasEndIssue || boundsValidation?.blockingCode === "HMR_NEXT_SHIFT_OVERLAP"
                  ? "border-rose-500 focus:ring-2 focus:ring-rose-500"
                  : isOver24Hours || isZeroRun
                  ? "border-amber-500 focus:ring-2 focus:ring-amber-500/40"
                  : "border-[var(--color-hairline)] focus:ring-2 focus:ring-[var(--color-link)]"
              }`}
              placeholder={startTrimmed !== "" ? `> ${startNum.toFixed(1)}` : "Enter End HMR"}
            />
          </div>
        </div>
      </div>

      {/* Future-logs-only historical backfill hint */}
      {bounds?.has_future_logs_only && maxEndMeter !== null && (
        <div className="w-full p-2 sm:p-2.5 rounded-lg border border-sky-500/30 bg-sky-500/10 text-sky-800 dark:text-sky-200 flex items-start gap-2 text-[11px] sm:text-xs leading-snug">
          <Info size={14} className="h-3.5 w-3.5 shrink-0 mt-0.5 text-sky-600 dark:text-sky-400" />
          <span className="flex-1 min-w-0 break-words">
            First earlier entry: Close HMR must stay &le; next shift&apos;s Start ({maxEndMeter.toFixed(1)}).
          </span>
        </div>
      )}

      {/* Full-width responsive HMR validation feedback below both Start & End inputs */}
      {(hasStartIssue ||
        hasEndIssue ||
        isOver24Hours ||
        startFloorStatus.kind !== "ok" ||
        boundsValidation?.blockingCode === "HMR_NEXT_SHIFT_OVERLAP" ||
        Boolean(boundsValidation?.continuityWarning) ||
        isZeroRun ||
        Boolean(serverError)) && (
        <div className="space-y-1.5 w-full" aria-live="polite">
          {serverError && (
            <div
              role="alert"
              className="w-full p-2 sm:p-2.5 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300 flex items-start gap-2 text-[11px] sm:text-xs leading-snug font-medium"
            >
              <AlertTriangle size={14} className="h-3.5 w-3.5 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
              <div className="flex-1 min-w-0 break-words">
                {serverError.title && <span className="font-semibold">{serverError.title}: </span>}
                <span>{serverError.message}</span>
              </div>
            </div>
          )}
          {(isStartInvalid || isStartNegative) && (
            <div
              role="alert"
              className="w-full p-2 sm:p-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300 flex items-start gap-2 text-[11px] sm:text-xs leading-snug font-medium"
            >
              <AlertTriangle size={14} className="h-3.5 w-3.5 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
              <span className="flex-1 min-w-0 break-words">
                {isStartInvalid ? "Enter a valid numeric Start HMR." : "Start HMR must be 0 or greater."}
              </span>
            </div>
          )}
          {isStartOverMax && (
            <div
              role="alert"
              className="w-full p-2 sm:p-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300 flex items-start gap-2 text-[11px] sm:text-xs leading-snug font-medium"
            >
              <AlertTriangle size={14} className="h-3.5 w-3.5 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
              <span className="flex-1 min-w-0 break-words">
                Start HMR cannot exceed 1,000,000 hrs.
              </span>
            </div>
          )}
          {startFloorStatus.kind === "regression" && minStartMeter !== null && (
            <div
              role="alert"
              className="w-full p-2 sm:p-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300 flex items-start gap-2 text-[11px] sm:text-xs leading-snug font-medium"
            >
              <AlertTriangle size={14} className="h-3.5 w-3.5 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
              <span className="flex-1 min-w-0 break-words">
                Start HMR ({startParsed}) cannot be below prior Close ({minStartMeter}).
              </span>
            </div>
          )}
          {startFloorStatus.kind === "mismatch" && minStartMeter !== null && (
            <div
              role="alert"
              className="w-full p-2 sm:p-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300 flex items-start gap-2 text-[11px] sm:text-xs leading-snug font-medium"
            >
              <AlertTriangle size={14} className="h-3.5 w-3.5 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
              <span className="flex-1 min-w-0 break-words">
                Start HMR ({startParsed}) must match prior Close ({minStartMeter}). Ask supervisor to adjust.
              </span>
            </div>
          )}
          {isStaffGapActive && minStartMeter !== null && (
            <div className="w-full p-2 sm:p-2.5 rounded-lg border border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300 flex items-start gap-2 text-[11px] sm:text-xs leading-snug font-medium">
              <AlertTriangle size={14} className="h-3.5 w-3.5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
              <span className="flex-1 min-w-0 break-words">
                +{startFloorStatus.diff.toFixed(2)}h gap vs prior Close ({minStartMeter}). Add 5+ char remark (flagged).
              </span>
            </div>
          )}
          {(isEndInvalid || isEndNegative) && (
            <div
              role="alert"
              className="w-full p-2 sm:p-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300 flex items-start gap-2 text-[11px] sm:text-xs leading-snug font-medium"
            >
              <AlertTriangle size={14} className="h-3.5 w-3.5 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
              <span className="flex-1 min-w-0 break-words">
                {isEndInvalid ? "Enter a valid numeric End HMR." : "End HMR must be 0 or greater."}
              </span>
            </div>
          )}
          {isEndOverMax && (
            <div
              role="alert"
              className="w-full p-2 sm:p-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300 flex items-start gap-2 text-[11px] sm:text-xs leading-snug font-medium"
            >
              <AlertTriangle size={14} className="h-3.5 w-3.5 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
              <span className="flex-1 min-w-0 break-words">
                End HMR cannot exceed 1,000,000 hrs.
              </span>
            </div>
          )}
          {isStandbyMismatch && (
            <div
              role="alert"
              className="w-full p-2 sm:p-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300 flex items-start gap-2 text-[11px] sm:text-xs leading-snug font-medium"
            >
              <AlertTriangle size={14} className="h-3.5 w-3.5 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
              <span className="flex-1 min-w-0 break-words">
                Standby keeps Start &amp; End HMR equal.
              </span>
            </div>
          )}
          {isMeterRegressed && (
            <div
              role="alert"
              className="w-full p-2 sm:p-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300 flex items-start gap-2 text-[11px] sm:text-xs leading-snug font-medium"
            >
              <AlertTriangle size={14} className="h-3.5 w-3.5 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
              <span className="flex-1 min-w-0 break-words">
                End meter must be ≥ {startNum.toFixed(1)}.
              </span>
            </div>
          )}
          {boundsValidation?.blockingCode === "HMR_NEXT_SHIFT_OVERLAP" && boundsValidation.blockingError && (
            <div
              role="alert"
              className="w-full p-2 sm:p-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300 flex items-start gap-2 text-[11px] sm:text-xs leading-snug font-medium"
            >
              <AlertTriangle size={14} className="h-3.5 w-3.5 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
              <span className="flex-1 min-w-0 break-words">
                {boundsValidation.blockingError}
              </span>
            </div>
          )}
          {boundsValidation?.isValid &&
            boundsValidation.continuityWarning &&
            !isStaffGapActive && (
              <div className="w-full p-2 sm:p-2.5 rounded-lg border border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300 flex items-start gap-2 text-[11px] sm:text-xs leading-snug font-medium">
                <AlertTriangle size={14} className="h-3.5 w-3.5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                <span className="flex-1 min-w-0 break-words">
                  {boundsValidation.continuityWarning}
                </span>
              </div>
            )}
          {isOver24Hours && (
            <div
              role="alert"
              className="w-full p-2 sm:p-2.5 rounded-lg border border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300 flex items-start gap-2 text-[11px] sm:text-xs leading-snug font-medium"
            >
              <AlertTriangle size={14} className="h-3.5 w-3.5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
              <span className="flex-1 min-w-0 break-words">
                Running hours cannot exceed 24h.
              </span>
            </div>
          )}

          {/* Zero running hours confirmation card (non-breakdown, non-standby) */}
          {isZeroRun && (
            <div className="w-full p-2.5 sm:p-3 rounded-xl border border-amber-500/35 bg-amber-500/10 space-y-2">
              <div className="flex items-start gap-2 text-[11px] sm:text-xs text-amber-900 dark:text-amber-200 leading-snug">
                <AlertTriangle size={14} className="h-3.5 w-3.5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                <div className="flex-1 min-w-0 break-words">
                  <span className="font-semibold block">
                    Same Start &amp; End HMR (0.0h)
                  </span>
                  <span className="text-amber-800/90 dark:text-amber-300/90">
                    Explain below (min {ZERO_HMR_MIN_REMARKS_LENGTH} chars) or enable Standby/Breakdown. Flagged for review.
                  </span>
                </div>
              </div>

              {onZeroHmrConfirmChange && (
                <label className="flex items-center gap-2.5 min-h-[44px] sm:min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[var(--color-canvas-elevated)] border border-amber-500/30 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={Boolean(zeroHmrConfirmed)}
                    onChange={(e) => onZeroHmrConfirmChange(e.target.checked)}
                    className="h-4 w-4 rounded border-[var(--color-hairline)] accent-amber-600 cursor-pointer shrink-0"
                  />
                  <span className="text-[11px] sm:text-xs font-medium text-[var(--color-ink)] flex-1 min-w-0 break-words">
                    Confirm Start &amp; End HMR are intentionally identical (0.0h)
                  </span>
                  {zeroHmrConfirmed && (
                    <CheckCircle2 size={14} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                  )}
                </label>
              )}
            </div>
          )}
        </div>
      )}

      {/* Non-breakdown Remarks field whenever 0.0h run, staff gap, or existing remarks apply */}
      {showNonBreakdownRemarks && (
        <div className="pt-1 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <label
              htmlFor="operational_hmr_remarks"
              className="text-xs font-semibold text-[var(--color-ink)] flex items-center gap-1"
            >
              <span>Shift Remarks</span>
              {needsRemarkWhenNotBreakdown && (
                <span className="text-rose-500 font-bold">*</span>
              )}
            </label>
            <span
              className={`text-[10px] font-mono tabular-nums ${
                needsRemarkWhenNotBreakdown && cleanRemarkLength < ZERO_HMR_MIN_REMARKS_LENGTH
                  ? "text-amber-700 dark:text-amber-400 font-semibold"
                  : "text-[var(--color-mute)]"
              }`}
            >
              {needsRemarkWhenNotBreakdown
                ? `${cleanRemarkLength}/${ZERO_HMR_MIN_REMARKS_LENGTH} min chars`
                : "Optional"}
            </span>
          </div>
          <textarea
            id="operational_hmr_remarks"
            rows={2}
            maxLength={500}
            value={remarks ?? ""}
            onChange={(e) => onRemarksChange?.(e.target.value)}
            required={needsRemarkWhenNotBreakdown}
            placeholder={
              isZeroRun
                ? "Why did meter stay unchanged? (e.g., site power outage)..."
                : "Why does Start HMR differ from prior Close?..."
            }
            className={`w-full px-3 py-2 rounded-xl border bg-[var(--color-canvas-elevated)] text-xs sm:text-[13px] text-[var(--color-ink)] placeholder:text-xs sm:placeholder:text-[13px] placeholder:text-[var(--color-mute)] focus:outline-none focus:ring-2 resize-none transition-all ${
              needsRemarkWhenNotBreakdown && cleanRemarkLength < ZERO_HMR_MIN_REMARKS_LENGTH
                ? "border-amber-500/60 focus:ring-amber-500/25 focus:border-amber-500"
                : "border-[var(--color-hairline)] focus:ring-amber-500/25 focus:border-amber-500"
            }`}
          />
        </div>
      )}
    </div>
  );
}
