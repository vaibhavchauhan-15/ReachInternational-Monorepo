"use client";

import React from "react";
import {
  OPERATIONS_EXPORT_COPY,
  OPERATIONS_EXPORT_MAX_ROWS,
  formatOperationsExportCountLabel,
  formatOperationsExportPreviewNotice,
  formatOperationsExportProgressLabel,
  formatOperationsExportTooManyRowsMessage,
  type OperationsExportFilterBadge,
} from "@reachinternational/utils";
import { DateRangePicker } from "@/components/ui/DateRangePicker";
import { MONTH_NAMES } from "@/lib/pdf/pdf-config";
import { AlertTriangle, Calendar, Filter, Loader2, X } from "lucide-react";

export interface SupervisorPrintControlsProps {
  activeMonth: string;
  onSelectMonth: (month: string) => void;
  customStartDate: string;
  customEndDate: string;
  onChangeCustomDates: (range: { startDate: string; endDate: string }) => void;
  activeCondition: "all" | "normal" | "breakdown";
  onChangeCondition: (condition: "all" | "normal" | "breakdown") => void;
  filterBadges: OperationsExportFilterBadge[];
  matchingCount: number | null;
  countError: string | null;
  countsExceedMaximum: boolean;
  previewTruncated: boolean;
  previewCount: number;
  isStreamingCsv: boolean;
  streamedRowsCount: number;
  onCancelCsv: () => void;
}

const CONDITION_OPTIONS: Array<{
  value: "all" | "normal" | "breakdown";
  label: string;
}> = [
  { value: "all", label: "All Shifts" },
  { value: "normal", label: "Normal" },
  { value: "breakdown", label: "Breakdown" },
];

export const SupervisorPrintControls = React.memo(
  function SupervisorPrintControls({
    activeMonth,
    onSelectMonth,
    customStartDate,
    customEndDate,
    onChangeCustomDates,
    activeCondition,
    onChangeCondition,
    filterBadges,
    matchingCount,
    countError,
    countsExceedMaximum,
    previewTruncated,
    previewCount,
    isStreamingCsv,
    streamedRowsCount,
    onCancelCsv,
  }: SupervisorPrintControlsProps) {
    const progressPct =
      matchingCount && matchingCount > 0
        ? Math.min(100, Math.round((streamedRowsCount / matchingCount) * 100))
        : null;

    return (
      <div className="no-print space-y-3 max-w-[210mm] mx-auto w-full">
        {/* Active Filter Summary + Live Pre-Export Count */}
        <div className="flex flex-col gap-2 p-3 rounded-lg bg-[var(--color-canvas)] border border-[var(--color-hairline)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--color-ink)]">
              <Filter className="h-3.5 w-3.5 text-[var(--color-primary)]" />
              <span>{OPERATIONS_EXPORT_COPY.activeFiltersTitle}</span>
            </div>
            <span
              className={`font-mono text-[11px] font-semibold px-2 py-0.5 rounded-full border ${
                countError
                  ? "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                  : countsExceedMaximum
                  ? "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                  : "border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] text-[var(--color-ink)]"
              }`}
            >
              {countError ?? formatOperationsExportCountLabel(matchingCount)}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {filterBadges.map((badge) => (
              <span
                key={badge.key}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[var(--color-canvas-elevated)] border border-[var(--color-hairline)] text-[11px]"
              >
                <span className="font-semibold text-[var(--color-mute)]">
                  {badge.label}:
                </span>
                <span className="font-semibold text-[var(--color-ink)]">
                  {badge.value}
                </span>
              </span>
            ))}
          </div>
        </div>

        {/* Cap Exceeded Alert (>50,000 rows — loud failure, never silent truncation) */}
        {countsExceedMaximum && matchingCount !== null && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs font-semibold text-rose-700 dark:text-rose-300"
          >
            <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
            <span>
              {formatOperationsExportTooManyRowsMessage(
                matchingCount,
                OPERATIONS_EXPORT_MAX_ROWS
              )}
            </span>
          </div>
        )}

        {/* Print Preview Bound Notice (>5,000 rows — CSV still streams full set) */}
        {previewTruncated && !countsExceedMaximum && matchingCount !== null && (
          <div
            role="status"
            className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs font-semibold text-amber-700 dark:text-amber-300"
          >
            <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
            <span>
              {formatOperationsExportPreviewNotice(
                previewCount,
                matchingCount,
                OPERATIONS_EXPORT_MAX_ROWS
              )}
            </span>
          </div>
        )}

        {/* Streaming Progress + Cancel Banner */}
        {isStreamingCsv && (
          <div
            role="status"
            aria-live="polite"
            className="flex flex-col gap-2 rounded-lg border border-sky-500/30 bg-sky-500/10 p-3 text-xs"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 font-semibold text-sky-700 dark:text-sky-300">
                <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                <span>
                  {formatOperationsExportProgressLabel(
                    streamedRowsCount,
                    matchingCount
                  )}
                </span>
              </div>
              <button
                type="button"
                onClick={onCancelCsv}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-rose-500/40 bg-[var(--color-canvas-elevated)] text-rose-700 dark:text-rose-300 font-semibold text-[11px] hover:bg-rose-500/10 transition-colors cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
                {OPERATIONS_EXPORT_COPY.cancelExportLabel}
              </button>
            </div>
            <div className="h-1.5 w-full rounded-full bg-[var(--color-hairline)] overflow-hidden">
              <div
                className="h-full bg-[var(--color-primary)] transition-[width] duration-150"
                style={{ width: `${progressPct ?? 35}%` }}
              />
            </div>
          </div>
        )}

        {/* Period & Condition Filter Controls */}
        <div className="flex flex-col gap-2.5 p-2.5 sm:p-3.5 rounded-lg bg-[var(--color-canvas)] border border-[var(--color-hairline)]">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--color-ink)] shrink-0">
              <Calendar className="h-4 w-4 text-[var(--color-primary)]" />
              <span>Export Period:</span>
            </div>
            <div className="flex items-center gap-1 overflow-x-auto flex-nowrap w-full sm:w-auto p-1 bg-[var(--color-canvas-elevated)] rounded-lg border border-[var(--color-hairline)]">
              {MONTH_NAMES.map((m) => (
                <button
                  key={m.value}
                  type="button"
                  onClick={() => onSelectMonth(m.value)}
                  className={`px-2 py-1 rounded-md text-[11px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                    activeMonth === m.value
                      ? "bg-[var(--color-primary)] text-[var(--color-on-primary)] shadow-2xs"
                      : "text-[var(--color-mute)] hover:text-[var(--color-ink)] hover:bg-[var(--color-hairline-soft-surface)]"
                  }`}
                >
                  {m.short}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--color-hairline)]">
            <span className="text-[11px] font-semibold text-[var(--color-mute)]">
              Shift Condition
            </span>
            <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-[var(--color-canvas-elevated)] border border-[var(--color-hairline)]">
              {CONDITION_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onChangeCondition(opt.value)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-all cursor-pointer ${
                    activeCondition === opt.value
                      ? "bg-[var(--color-primary)] text-[var(--color-on-primary)]"
                      : "text-[var(--color-mute)] hover:text-[var(--color-ink)]"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {activeMonth === "custom" && (
            <div className="pt-2 border-t border-[var(--color-hairline)]">
              <DateRangePicker
                label="Select Date Range"
                value={{
                  startDate: customStartDate,
                  endDate: customEndDate,
                }}
                onChange={onChangeCustomDates}
                allowAnyPast
                allowAnyFuture
                className="w-full"
              />
            </div>
          )}
        </div>
      </div>
    );
  }
);
SupervisorPrintControls.displayName = "SupervisorPrintControls";
