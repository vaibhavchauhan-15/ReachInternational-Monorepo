"use client";

import React from "react";
import { formatDate, formatTo12Hour } from "@reachinternational/utils";
import type { MachineHmrNextLogSummary, OperatorLastLogSummary } from "@reachinternational/types";
import { UserCheck } from "lucide-react";

interface LastMachineLogCardProps {
  lastLog?: OperatorLastLogSummary | null;
  nextLog?: MachineHmrNextLogSummary | null;
  hasFutureLogsOnly?: boolean;
  machineId?: string;
}

export function LastMachineLogCard({
  lastLog,
  nextLog,
  hasFutureLogsOnly = false,
}: LastMachineLogCardProps) {
  if (!lastLog) {
    return (
      <div className="p-3 sm:p-3.5 rounded-xl bg-emerald-500/[0.08] space-y-2 text-[11px] sm:text-xs text-emerald-900 dark:text-emerald-200">
        <div className="flex items-center justify-between gap-2">
          <span>
            {hasFutureLogsOnly
              ? "No earlier shift recorded before this selected date and shift."
              : "No previous shift log recorded for this machine yet."}
          </span>
          <span className="font-mono text-[10px] font-semibold bg-emerald-500/15 text-emerald-800 dark:text-emerald-200 px-2 py-0.5 rounded-full shrink-0">
            {hasFutureLogsOnly ? "Backfill Slot" : "First Entry"}
          </span>
        </div>
        {nextLog && (
          <div className="pt-2 border-t border-emerald-500/15 flex items-center justify-between gap-2 text-[11px] font-mono text-sky-800 dark:text-sky-300">
            <span>
              Next Shift ({nextLog.shift_code ? `Shift ${nextLog.shift_code}` : formatDate(nextLog.log_date)})
            </span>
            <span className="font-bold tabular-nums">
              Opened at {Number(nextLog.start_meter).toFixed(1)}h
            </span>
          </div>
        )}
      </div>
    );
  }

  const endFormatted = formatTo12Hour(lastLog.end_time) || "—";
  const dateFormatted = formatDate(lastLog.log_date) || "—";
  const submittedUserName = lastLog.entered_by_name || lastLog.operator_name || "Operator";
  const isAssisted = Boolean(lastLog.entry_source && lastLog.entry_source !== "operator");
  const headerLabel = nextLog ? "Previous Shift (Chronological)" : "Last Shift";

  return (
    <div className="p-3 sm:p-3.5 rounded-xl bg-emerald-500/[0.08] dark:bg-emerald-500/[0.11] space-y-2.5">
      <div className="flex items-center justify-between text-[10px] sm:text-[11px] font-bold tracking-wider uppercase text-emerald-800 dark:text-emerald-300 font-mono pb-2 border-b border-emerald-500/15">
        <span>{headerLabel}</span>
        <div className="flex items-center gap-1.5">
          {lastLog.shift_code && (
            <span className="font-mono text-[9px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-800 dark:text-emerald-200">
              Shift {lastLog.shift_code}
            </span>
          )}
          {isAssisted && (
            <span className="inline-flex items-center gap-1 font-mono text-[9px] px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-700 dark:text-sky-300 normal-case">
              <UserCheck size={9} />
              Assisted Entry
            </span>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 sm:gap-4 divide-y sm:divide-y-0 divide-emerald-500/15">
        {/* 1. Closing HMR */}
        <div className="flex sm:flex-col items-center sm:items-start justify-between pt-1 sm:pt-0">
          <span className="text-[11px] text-emerald-800 dark:text-emerald-300 font-medium">Closing HMR</span>
          <span className="font-mono tabular-nums text-xs sm:text-sm font-bold text-emerald-950 dark:text-emerald-100 sm:mt-0.5">
            {Number(lastLog.end_meter).toFixed(1)}h
          </span>
        </div>

        {/* 2. Last Recorded Date */}
        <div className="flex sm:flex-col items-center sm:items-start justify-between pt-2 sm:pt-0">
          <span className="text-[11px] text-emerald-800 dark:text-emerald-300 font-medium">Date</span>
          <span className="font-mono tabular-nums text-xs sm:text-sm font-bold text-emerald-950 dark:text-emerald-100 sm:mt-0.5">
            {dateFormatted}
          </span>
        </div>

        {/* 3. Shift End Time */}
        <div className="flex sm:flex-col items-center sm:items-start justify-between pt-2 sm:pt-0">
          <span className="text-[11px] text-emerald-800 dark:text-emerald-300 font-medium">Shift End Time</span>
          <span className="font-mono tabular-nums text-xs sm:text-sm font-bold text-emerald-950 dark:text-emerald-100 sm:mt-0.5">
            {endFormatted}
          </span>
        </div>

        {/* 4. Last Entry By */}
        <div className="flex sm:flex-col items-center sm:items-start justify-between pt-2 sm:pt-0">
          <span className="text-[11px] text-emerald-800 dark:text-emerald-300 font-medium">Entry By</span>
          <span className="font-mono text-xs sm:text-sm font-bold text-emerald-950 dark:text-emerald-100 truncate sm:mt-0.5">
            {submittedUserName}
          </span>
        </div>
      </div>

      {nextLog && (
        <div className="pt-2 border-t border-emerald-500/15 flex items-center justify-between gap-2 text-[11px] font-mono text-sky-800 dark:text-sky-300">
          <span>
            Next Shift ({nextLog.shift_code ? `Shift ${nextLog.shift_code}` : formatDate(nextLog.log_date)})
          </span>
          <span className="font-bold tabular-nums">
            Opened at {Number(nextLog.start_meter).toFixed(1)}h (Max End HMR)
          </span>
        </div>
      )}
    </div>
  );
}
