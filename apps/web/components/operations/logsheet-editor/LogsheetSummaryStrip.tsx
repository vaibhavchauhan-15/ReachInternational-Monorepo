"use client";

import { Clock } from "lucide-react";
import {
  formatDate,
  type LogsheetEditorPayload,
  type LogsheetGridStats,
} from "@reachinternational/utils";

export interface LogsheetSummaryStripProps {
  stats: LogsheetGridStats;
}

export function LogsheetSummaryStrip({ stats }: LogsheetSummaryStripProps) {
  return (
    <div
      data-testid="logsheet-summary-strip"
      className="rounded-xl border border-border bg-card px-4 py-3 shadow-xs transition-colors"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-md bg-muted/60 px-2 py-0.5 text-muted-foreground">
            <span className="font-medium text-foreground tabular-nums">
              {stats.totalDays}
            </span>
            days
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-md bg-muted/60 px-2 py-0.5 text-muted-foreground">
            <span className="font-medium text-foreground tabular-nums">
              {stats.totalRows}
            </span>
            total rows
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500/10 px-2 py-0.5 text-emerald-700 dark:text-emerald-300">
            <span className="font-semibold tabular-nums">
              {stats.enteredCount}
            </span>
            entered
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-md bg-amber-500/12 px-2 py-0.5 text-amber-800 dark:text-amber-300">
            <span className="font-semibold tabular-nums">
              {stats.pendingCount}
            </span>
            pending
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-md bg-sky-500/10 px-2 py-0.5 text-sky-700 dark:text-sky-300">
            <span className="font-semibold tabular-nums">
              {stats.unassignedCount}
            </span>
            unassigned
          </span>
          {stats.standbyCount > 0 && (
            <span className="inline-flex items-center gap-1.5 rounded-md bg-cyan-500/10 px-2 py-0.5 text-cyan-700 dark:text-cyan-300">
              <span className="font-semibold tabular-nums">
                {stats.standbyCount}
              </span>
              standby
            </span>
          )}
        </div>

        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <Clock size={12} className="text-sky-600 dark:text-sky-400" />
            Total Run:{" "}
            <strong className="font-mono tabular-nums text-foreground">
              {stats.totalRunningHours.toFixed(2)} hrs
            </strong>
          </span>
          <span>
            OT:{" "}
            <strong className="font-mono tabular-nums text-foreground">
              {stats.totalOvertimeHours.toFixed(2)} hrs
            </strong>
          </span>
        </div>
      </div>
    </div>
  );
}

export interface LogsheetMeterSummaryBarProps {
  payload: LogsheetEditorPayload;
}

export function LogsheetMeterSummaryBar({
  payload,
}: LogsheetMeterSummaryBarProps) {
  const { machine, previous_closing } = payload;

  return (
    <div
      data-testid="logsheet-bottom-meter-strip"
      className="ml-auto w-fit rounded-xl border border-border bg-card px-4 py-3 shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-end gap-2">
        <div className="rounded-lg border border-border bg-background px-2.5 py-1 text-right">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
            DB Meter
          </div>
          <div className="font-mono text-xs font-semibold tabular-nums text-foreground">
            {machine.hour_meter.toLocaleString("en-IN", {
              maximumFractionDigits: 2,
            })}{" "}
            hrs
          </div>
        </div>

        {previous_closing && (
          <div className="rounded-lg border border-border bg-background px-2.5 py-1 text-right">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
              Prev Closing ({formatDate(previous_closing.log_date)})
            </div>
            <div className="font-mono text-xs font-semibold tabular-nums text-foreground">
              {previous_closing.end_meter} hrs
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
