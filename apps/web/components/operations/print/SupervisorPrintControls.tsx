"use client";

import React from "react";
import {
  OPERATIONS_EXPORT_COPY,
  OPERATIONS_EXPORT_MAX_ROWS,
  formatOperationsExportPreviewNotice,
  formatOperationsExportProgressLabel,
  formatOperationsExportTooManyRowsMessage,
} from "@reachinternational/utils";
import { MotionCollapse, useRetainedValue } from "@/components/ui/Motion";
import { AlertTriangle, Loader2, X } from "lucide-react";

export interface SupervisorPrintControlsProps {
  matchingCount: number | null;
  countsExceedMaximum: boolean;
  previewTruncated: boolean;
  previewCount: number;
  /** True when the modal renders directly from already-loaded page logs without re-fetching. */
  isPreloadedMode?: boolean;
  isStreamingCsv: boolean;
  streamedRowsCount: number;
  onCancelCsv: () => void;
}

/**
 * Runtime status/alert strips for the Running Logs Export Modal.
 *
 * Redundant Active Filters and Period/Condition filter controls were removed
 * because filters are already applied directly on `/running-logs` before opening
 * the export preview. When everything fits cleanly in memory, this renders nothing.
 */
export const SupervisorPrintControls = React.memo(
  function SupervisorPrintControls({
    matchingCount,
    countsExceedMaximum,
    previewTruncated,
    previewCount,
    isPreloadedMode = false,
    isStreamingCsv,
    streamedRowsCount,
    onCancelCsv,
  }: SupervisorPrintControlsProps) {
    const progressPct =
      matchingCount && matchingCount > 0
        ? Math.min(100, Math.round((streamedRowsCount / matchingCount) * 100))
        : null;

    const tooManyRowsMessage =
      countsExceedMaximum && matchingCount !== null
        ? formatOperationsExportTooManyRowsMessage(
            matchingCount,
            OPERATIONS_EXPORT_MAX_ROWS
          )
        : null;
    const retainedTooManyRowsMessage = useRetainedValue(tooManyRowsMessage);

    const previewNoticeMessage =
      previewTruncated && !countsExceedMaximum && matchingCount !== null
        ? isPreloadedMode
          ? `Showing and exporting ${previewCount.toLocaleString(
              "en-IN"
            )} loaded rows of ${matchingCount.toLocaleString(
              "en-IN"
            )} total matching rows.`
          : formatOperationsExportPreviewNotice(
              previewCount,
              matchingCount,
              OPERATIONS_EXPORT_MAX_ROWS
            )
        : null;
    const retainedPreviewNoticeMessage = useRetainedValue(previewNoticeMessage);

    const hasAnyVisibleStrip =
      Boolean(retainedTooManyRowsMessage) ||
      Boolean(retainedPreviewNoticeMessage) ||
      isStreamingCsv;

    if (!hasAnyVisibleStrip && !tooManyRowsMessage && !previewNoticeMessage) {
      return null;
    }

    return (
      <div className="no-print space-y-2.5 max-w-[210mm] mx-auto w-full">
        {/* Cap Exceeded Alert (>50,000 rows — loud failure, never silent truncation) */}
        <MotionCollapse open={Boolean(tooManyRowsMessage)}>
          {retainedTooManyRowsMessage && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs font-semibold text-rose-700 dark:text-rose-300"
            >
              <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
              <span>{retainedTooManyRowsMessage}</span>
            </div>
          )}
        </MotionCollapse>

        {/* Loaded-Data / Preview Bound Notice */}
        <MotionCollapse open={Boolean(previewNoticeMessage)}>
          {retainedPreviewNoticeMessage && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs font-semibold text-amber-700 dark:text-amber-300"
            >
              <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
              <span>{retainedPreviewNoticeMessage}</span>
            </div>
          )}
        </MotionCollapse>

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
      </div>
    );
  }
);
SupervisorPrintControls.displayName = "SupervisorPrintControls";
