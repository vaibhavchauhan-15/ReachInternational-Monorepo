"use client";

import React, { useMemo } from "react";
import type { MachineHmrBounds } from "@reachinternational/types";
import {
  HMR_CONTINUITY_TOLERANCE_HOURS,
  isZeroRunningHoursEntry,
  parseStrictHmrInput,
  validateHmrEntryBounds,
} from "@reachinternational/utils";

export interface HMRInputsProps {
  startMeter: string;
  endMeter: string;
  onStartMeterChange: (val: string) => void;
  onEndMeterChange: (val: string) => void;
  runningHours: number;
  /** @deprecated Start HMR is now freely editable by all roles. Kept optional for caller compatibility. */
  isStartMeterLocked?: boolean;
  /** @deprecated Start HMR is now freely editable by all roles. */
  canUnlockStartMeter?: boolean;
  /** @deprecated Start HMR is now freely editable by all roles. */
  onToggleLock?: () => void;
  bounds?: MachineHmrBounds | null;
  isLoadingBounds?: boolean;
  isStaffRole?: boolean;
  isStandby?: boolean;
  isBreakdown?: boolean;
  /** @deprecated Inline HMR remarks removed; breakdown remarks live in BreakdownSection. */
  remarks?: string;
  /** @deprecated Inline HMR remarks removed. */
  onRemarksChange?: (val: string) => void;
  /** @deprecated Replaced by Breakdown-only rule for 0.0h HMR. */
  zeroHmrConfirmed?: boolean;
  /** @deprecated Replaced by Breakdown-only rule for 0.0h HMR. */
  onZeroHmrConfirmChange?: (confirmed: boolean) => void;
  serverError?: { title?: string; message: string } | null;
}

export function HMRInputs({
  startMeter,
  endMeter,
  onStartMeterChange,
  onEndMeterChange,
  runningHours,
  bounds,
  isLoadingBounds = false,
  isStandby = false,
  isBreakdown = false,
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

  const continuityDiff = useMemo(() => {
    if (hasStartIssue || startTrimmed === "" || minStartMeter === null) return 0;
    const diff = Math.round((startParsed - minStartMeter) * 100) / 100;
    return Math.abs(diff) > HMR_CONTINUITY_TOLERANCE_HOURS ? diff : 0;
  }, [hasStartIssue, startTrimmed, startParsed, minStartMeter]);

  const hasContinuityAdvisory = continuityDiff !== 0;

  const boundsValidation = useMemo(() => {
    if (hasInvalidMeter || startTrimmed === "" || (!isStandby && endTrimmed === "")) return null;
    return validateHmrEntryBounds({
      startMeter: startParsed,
      endMeter: isStandby ? startParsed : endParsed,
      isStandby,
      isBreakdown,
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

  const continuityAdvisoryMessage = useMemo(() => {
    if (!hasContinuityAdvisory || minStartMeter === null) return null;
    if (boundsValidation?.continuityWarning) return boundsValidation.continuityWarning;
    const signedDiff = continuityDiff > 0 ? `+${continuityDiff.toFixed(2)}` : continuityDiff.toFixed(2);
    return `Start HMR (${startParsed}) differs from prior Close (${minStartMeter}) by ${signedDiff}h and will be flagged for review.`;
  }, [hasContinuityAdvisory, minStartMeter, boundsValidation?.continuityWarning, continuityDiff, startParsed]);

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
            hasInvalidMeter || boundsValidation?.blockingCode === "HMR_NEXT_SHIFT_OVERLAP"
              ? "bg-rose-500/10 text-rose-600 dark:text-rose-400"
              : isOver24Hours || isZeroRun || hasContinuityAdvisory
              ? "bg-amber-500/10 text-amber-600 dark:text-amber-400"
              : runningHours > 0
              ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
              : "bg-[var(--color-canvas-elevated)] text-[var(--color-mute)]"
          }`}
        >
          {hasInvalidMeter ? (
            <span>Invalid Meter</span>
          ) : isOver24Hours ? (
            <span>&gt;24 hrs</span>
          ) : (
            <span>{runningHours.toFixed(1)} hrs</span>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-2.5 sm:gap-4 items-end">
        {/* Start Meter (Freely editable by all users) */}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center justify-between mb-1.5 gap-1">
            <label
              htmlFor="start_meter_hmr"
              className="text-xs font-semibold text-[var(--color-ink)] flex items-center gap-1"
            >
              Start
              <span className="text-rose-500">*</span>
            </label>
          </div>
          <div className="relative">
            <input
              type="number"
              step="0.1"
              min={0}
              max={1000000}
              name="start_meter_hmr"
              id="start_meter_hmr"
              autoComplete="off"
              data-lpignore="true"
              data-1p-ignore="true"
              value={startMeter}
              onChange={(e) => onStartMeterChange(e.target.value)}
              required
              aria-invalid={hasStartIssue || undefined}
              className={`w-full min-h-[44px] h-[44px] sm:h-10 px-3 rounded-lg border font-mono text-base sm:text-sm font-semibold transition-colors bg-[var(--color-canvas-elevated)] text-[var(--color-ink)] focus:outline-none ${
                hasStartIssue
                  ? "border-rose-500 focus:ring-2 focus:ring-rose-500"
                  : hasContinuityAdvisory
                  ? "border-amber-500 focus:ring-2 focus:ring-amber-500/40"
                  : "border-[var(--color-hairline)] focus:ring-2 focus:ring-[var(--color-link)]"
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
          </div>
          <div className="relative">
            <input
              type="number"
              step="0.1"
              min={Math.max(0, startNum)}
              max={maxEndMeter !== null ? maxEndMeter : 1000000}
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
                isZeroRun ||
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
        <div className="w-full p-2 sm:p-2.5 rounded-lg border border-sky-500/30 bg-sky-500/10 text-sky-800 dark:text-sky-200 text-[11px] sm:text-xs leading-snug break-words">
          First earlier entry: Close HMR must stay &le; next shift&apos;s Start ({maxEndMeter.toFixed(1)}).
        </div>
      )}

      {/* Full-width responsive HMR validation feedback below both Start & End inputs (zero icons) */}
      {(hasStartIssue ||
        hasEndIssue ||
        isOver24Hours ||
        boundsValidation?.blockingCode === "HMR_NEXT_SHIFT_OVERLAP" ||
        Boolean(continuityAdvisoryMessage) ||
        isZeroRun ||
        Boolean(serverError)) && (
        <div className="space-y-1.5 w-full" aria-live="polite">
          {serverError && (
            <div
              role="alert"
              className="w-full p-2 sm:p-2.5 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-[11px] sm:text-xs leading-snug font-medium break-words"
            >
              {serverError.title && <span className="font-semibold">{serverError.title}: </span>}
              <span>{serverError.message}</span>
            </div>
          )}
          {(isStartInvalid || isStartNegative) && (
            <div
              role="alert"
              className="w-full p-2 sm:p-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-[11px] sm:text-xs leading-snug font-medium break-words"
            >
              {isStartInvalid ? "Enter a valid numeric Start HMR." : "Start HMR must be 0 or greater."}
            </div>
          )}
          {isStartOverMax && (
            <div
              role="alert"
              className="w-full p-2 sm:p-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-[11px] sm:text-xs leading-snug font-medium break-words"
            >
              Start HMR cannot exceed 1,000,000 hrs.
            </div>
          )}
          {continuityAdvisoryMessage && (
            <div className="w-full p-2 sm:p-2.5 rounded-lg border border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300 text-[11px] sm:text-xs leading-snug font-medium break-words">
              {continuityAdvisoryMessage}
            </div>
          )}
          {(isEndInvalid || isEndNegative) && (
            <div
              role="alert"
              className="w-full p-2 sm:p-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-[11px] sm:text-xs leading-snug font-medium break-words"
            >
              {isEndInvalid ? "Enter a valid numeric End HMR." : "End HMR must be 0 or greater."}
            </div>
          )}
          {isEndOverMax && (
            <div
              role="alert"
              className="w-full p-2 sm:p-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-[11px] sm:text-xs leading-snug font-medium break-words"
            >
              End HMR cannot exceed 1,000,000 hrs.
            </div>
          )}
          {isStandbyMismatch && (
            <div
              role="alert"
              className="w-full p-2 sm:p-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-[11px] sm:text-xs leading-snug font-medium break-words"
            >
              Standby keeps Start &amp; End HMR equal.
            </div>
          )}
          {isMeterRegressed && (
            <div
              role="alert"
              className="w-full p-2 sm:p-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-[11px] sm:text-xs leading-snug font-medium break-words"
            >
              End meter must be &ge; {startNum.toFixed(1)}.
            </div>
          )}
          {boundsValidation?.blockingCode === "HMR_NEXT_SHIFT_OVERLAP" && boundsValidation.blockingError && (
            <div
              role="alert"
              className="w-full p-2 sm:p-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-[11px] sm:text-xs leading-snug font-medium break-words"
            >
              {boundsValidation.blockingError}
            </div>
          )}
          {isOver24Hours && (
            <div
              role="alert"
              className="w-full p-2 sm:p-2.5 rounded-lg border border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300 text-[11px] sm:text-xs leading-snug font-medium break-words"
            >
              Running hours cannot exceed 24h.
            </div>
          )}

          {/* Zero running hours Breakdown-only warning (non-breakdown, non-standby) */}
          {isZeroRun && (
            <div
              role="alert"
              className="w-full p-2 sm:p-2.5 rounded-lg border border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300 text-[11px] sm:text-xs leading-snug font-medium break-words"
            >
              Same Start &amp; End HMR (0.0h) is only allowed for Breakdown. Enable Breakdown toggle below if machine had a breakdown.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
