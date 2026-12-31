"use client";

import type { ReactNode } from "react";
import { CalendarDays, Clock, History, Layers } from "lucide-react";
import {
  formatDate,
  type LogsheetGridStats,
  type LogsheetPreviousClosing,
} from "@reachinternational/utils";
import { cn } from "@/lib/utils";

export interface LogsheetSummaryStripProps {
  stats: LogsheetGridStats;
  shiftType: "fixed" | "variable";
  previousClosing: LogsheetPreviousClosing | null;
}

type MetricTone = "neutral" | "success" | "warning" | "info" | "spare" | "brand";

interface SummaryMetricItem {
  key: string;
  label: string;
  value: string;
  tone: MetricTone;
  icon?: ReactNode;
  dotClassName?: string;
  testId?: string;
}

const TONE_CARD_CLASSES: Record<MetricTone, string> = {
  neutral:
    "border-[var(--color-hairline)] bg-[var(--color-canvas)] text-[var(--color-ink)]",
  success:
    "border-emerald-500/25 bg-emerald-500/[0.06] text-emerald-800 dark:text-emerald-300",
  warning:
    "border-amber-500/30 bg-amber-500/[0.07] text-amber-900 dark:text-amber-300",
  info:
    "border-sky-500/25 bg-sky-500/[0.06] text-sky-800 dark:text-sky-300",
  spare:
    "border-cyan-500/25 bg-cyan-500/[0.06] text-cyan-800 dark:text-cyan-300",
  brand:
    "border-sky-500/30 bg-sky-500/[0.07] text-[var(--color-ink)]",
};

const TONE_LABEL_CLASSES: Record<MetricTone, string> = {
  neutral: "text-neutral-600 dark:text-neutral-400",
  success: "text-emerald-800 dark:text-emerald-300",
  warning: "text-amber-900 dark:text-amber-300",
  info: "text-sky-800 dark:text-sky-300",
  spare: "text-cyan-800 dark:text-cyan-300",
  brand: "text-sky-800 dark:text-sky-300",
};

export function LogsheetSummaryStrip({
  stats,
  shiftType,
  previousClosing,
}: LogsheetSummaryStripProps) {
  const items: SummaryMetricItem[] = [
    {
      key: "days",
      label: "Days",
      value: String(stats.totalDays),
      tone: "neutral",
      icon: (
        <CalendarDays
          size={12}
          className="text-[var(--color-mute)] shrink-0"
          aria-hidden="true"
        />
      ),
    },
    {
      key: "total-rows",
      label: "Total Rows",
      value: String(stats.totalRows),
      tone: "neutral",
      icon: (
        <Layers
          size={12}
          className="text-[var(--color-mute)] shrink-0"
          aria-hidden="true"
        />
      ),
    },
    {
      key: "entered",
      label: "Entered",
      value: String(stats.enteredCount),
      tone: "success",
      dotClassName: "bg-emerald-500",
    },
    {
      key: "pending",
      label: "Pending",
      value: String(stats.pendingCount),
      tone: "warning",
      dotClassName: "bg-amber-500",
    },
    {
      key: "unassigned",
      label: "Unassigned",
      value: String(stats.unassignedCount),
      tone: "info",
      dotClassName: "bg-sky-500",
    },
  ];

  if (stats.standbyCount > 0) {
    items.push({
      key: "standby",
      label: "Standby",
      value: String(stats.standbyCount),
      tone: "spare",
      dotClassName: "bg-cyan-500",
    });
  }

  items.push({
    key: "total-run",
    label: "Total Run",
    value: `${stats.totalRunningHours.toFixed(2)} hrs`,
    tone: "brand",
    icon: (
      <Clock
        size={12}
        className="text-sky-600 dark:text-sky-400 shrink-0"
        aria-hidden="true"
      />
    ),
  });

  if (shiftType === "variable") {
    items.push({
      key: "ot",
      label: "OT",
      value: `${stats.totalOvertimeHours.toFixed(2)} hrs`,
      tone: "neutral",
      icon: (
        <Clock
          size={12}
          className="text-[var(--color-mute)] shrink-0"
          aria-hidden="true"
        />
      ),
    });
  }

  if (previousClosing) {
    items.push({
      key: "prev-closing",
      label: `Prev Closing (${formatDate(previousClosing.log_date)})`,
      value: `${previousClosing.end_meter} hrs`,
      tone: "neutral",
      icon: (
        <History
          size={12}
          className="text-[var(--color-mute)] shrink-0"
          aria-hidden="true"
        />
      ),
      testId: "logsheet-header-prev-closing",
    });
  }

  const isOddCount = items.length % 2 === 1;

  return (
    <div
      data-testid="logsheet-summary-strip"
      className="rounded-xl border border-border bg-card p-3 sm:p-4 shadow-xs transition-colors"
    >
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-flow-col xl:auto-cols-fr gap-2 sm:gap-2.5">
        {items.map((item, idx) => {
          const spanFullOnOddMobileTail = isOddCount && idx === items.length - 1;
          return (
            <div
              key={item.key}
              data-testid={item.testId}
              className={cn(
                "flex flex-col justify-between gap-1.5 rounded-lg border px-3 py-2 min-w-0",
                TONE_CARD_CLASSES[item.tone],
                spanFullOnOddMobileTail && "col-span-2 sm:col-span-1"
              )}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                {item.dotClassName ? (
                  <span
                    className={cn(
                      "h-1.5 w-1.5 rounded-full shrink-0",
                      item.dotClassName
                    )}
                    aria-hidden="true"
                  />
                ) : (
                  item.icon
                )}
                <span
                  className={cn(
                    "text-[10px] sm:text-[11px] font-medium leading-tight truncate",
                    TONE_LABEL_CLASSES[item.tone]
                  )}
                  title={item.label}
                >
                  {item.label}
                </span>
              </div>
              <span className="font-mono text-xs sm:text-[13px] font-semibold leading-tight tabular-nums truncate">
                {item.value}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
