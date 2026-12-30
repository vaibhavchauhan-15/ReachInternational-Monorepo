"use client";

import React from "react";
import { AlertTriangle } from "lucide-react";

interface HMRInputsProps {
  startMeter: string;
  endMeter: string;
  onStartMeterChange: (val: string) => void;
  onEndMeterChange: (val: string) => void;
  runningHours: number;
  isStartMeterLocked?: boolean;
  onToggleLock?: () => void;
}

export function HMRInputs({
  startMeter,
  endMeter,
  onStartMeterChange,
  onEndMeterChange,
  runningHours,
  isStartMeterLocked = false,
  onToggleLock,
}: HMRInputsProps) {
  const startTrimmed = startMeter.trim();
  const endTrimmed = endMeter.trim();
  const startParsed = startTrimmed === "" ? NaN : parseFloat(startTrimmed);
  const endParsed = endTrimmed === "" ? NaN : parseFloat(endTrimmed);

  const isStartNegative = !Number.isNaN(startParsed) && startParsed < 0;
  const isStartInvalid = startTrimmed !== "" && Number.isNaN(startParsed);
  const isEndNegative = !Number.isNaN(endParsed) && endParsed < 0;
  const isEndInvalid = endTrimmed !== "" && Number.isNaN(endParsed);

  const startNum = !Number.isNaN(startParsed) ? startParsed : 0;
  const endNum = !Number.isNaN(endParsed) ? endParsed : 0;

  const hasStartIssue = isStartNegative || isStartInvalid;
  const isMeterRegressed =
    endTrimmed !== "" && !hasStartIssue && !isEndNegative && !isEndInvalid && endNum < startNum;
  const hasEndIssue = isEndNegative || isEndInvalid || isMeterRegressed;
  const isOver24Hours = !hasStartIssue && !hasEndIssue && runningHours > 24;
  const hasInvalidMeter = hasStartIssue || hasEndIssue;

  return (
    <div className="p-3.5 sm:p-4 rounded-xl border border-transparent bg-[var(--color-canvas)] space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] sm:text-[11px] font-bold tracking-wider uppercase text-[var(--color-mute)] font-mono">
          HMR
        </span>

        {/* Dynamic Running Hours Pill */}
        <div
          className={`inline-flex items-center shrink-0 whitespace-nowrap px-1.5 sm:px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold tabular-nums leading-none transition-colors ${
            hasInvalidMeter
              ? "bg-rose-500/10 text-rose-600 dark:text-rose-400 gap-1"
              : isOver24Hours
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

      <div className="grid grid-cols-2 gap-2.5 sm:gap-4 items-end">
        {/* Start Meter */}
        <div className="min-w-0">
          <div className="flex items-center justify-between mb-1.5 gap-1">
            <label className="text-xs font-semibold text-[var(--color-ink)] flex items-center gap-1">
              Start
              <span className="text-rose-500">*</span>
            </label>
          </div>
          <div className="relative">
            <input
              type="number"
              step="0.1"
              min="0"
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
                  : "border-[var(--color-hairline)] focus:ring-2 focus:ring-[var(--color-link)]"
              }`}
              placeholder="0.0"
            />
          </div>
        </div>

        {/* End Meter */}
        <div className="min-w-0">
          <div className="flex items-center justify-between mb-1.5 gap-1">
            <label className="text-xs font-semibold text-[var(--color-ink)] flex items-center gap-1">
              End
              <span className="text-rose-500">*</span>
            </label>
            <span className="text-[10px] text-[var(--color-mute)] font-mono truncate">
              Min: {startNum.toFixed(1)}
            </span>
          </div>
          <div className="relative">
            <input
              type="number"
              step="0.1"
              min={startNum}
              name="end_meter_hmr"
              id="end_meter_hmr"
              autoComplete="off"
              data-lpignore="true"
              data-1p-ignore="true"
              value={endMeter}
              onChange={(e) => onEndMeterChange(e.target.value)}
              required
              aria-invalid={hasEndIssue || undefined}
              className={`w-full min-h-[44px] h-[44px] sm:h-10 px-3 rounded-lg border font-mono text-base sm:text-sm font-bold transition-colors bg-[var(--color-canvas-elevated)] text-[var(--color-ink)] focus:outline-none ${
                hasEndIssue
                  ? "border-rose-500 focus:ring-2 focus:ring-rose-500"
                  : isOver24Hours
                  ? "border-amber-500 focus:ring-2 focus:ring-amber-500/40"
                  : "border-[var(--color-hairline)] focus:ring-2 focus:ring-[var(--color-link)]"
              }`}
              placeholder={(startNum + 6.0).toFixed(1)}
            />
          </div>
        </div>
      </div>

      {/* Full-width responsive HMR validation feedback below both Start & End inputs */}
      {(hasStartIssue || hasEndIssue || isOver24Hours) && (
        <div className="space-y-1.5 w-full" aria-live="polite">
          {hasStartIssue && (
            <div
              role="alert"
              className="w-full p-2 sm:p-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300 flex items-start gap-2 text-[11px] sm:text-xs leading-snug font-medium"
            >
              <AlertTriangle size={14} className="h-3.5 w-3.5 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
              <span className="flex-1 min-w-0 break-words">
                Start meter must be 0 or greater.
              </span>
            </div>
          )}
          {(isEndNegative || isEndInvalid) && (
            <div
              role="alert"
              className="w-full p-2 sm:p-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300 flex items-start gap-2 text-[11px] sm:text-xs leading-snug font-medium"
            >
              <AlertTriangle size={14} className="h-3.5 w-3.5 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
              <span className="flex-1 min-w-0 break-words">
                End meter must be 0 or greater.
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
        </div>
      )}
    </div>
  );
}
