"use client";

import React from "react";
import { PDFReportHeader } from "@/components/pdf";

export interface SupervisorPrintHeaderProps {
  reportTitle: string;
  subtitleParts: string[];
  metadataItems: { label: string; value: string }[];
  pageNumber: number;
  totalPages: number;
  isFirstPage: boolean;
  /** Tighten chrome spacing for dense (23–32 row) single-page A4 reports */
  compact?: boolean;
}

/**
 * Renders the document header on EVERY A4 print page.
 *
 * - Page 1 displays the clean institutional header with logo & single metadata strip
 *   (no duplicate subtitle line or Active Filters bar).
 * - Pages 2+ repeat a structured compact header carrying company identity,
 *   report title, scope subtitle, and `Page X of Y`.
 * - Colors remain strictly locked to light-mode tokens regardless of app theme.
 */
export const SupervisorPrintHeader = React.memo(function SupervisorPrintHeader({
  reportTitle,
  subtitleParts,
  metadataItems,
  pageNumber,
  totalPages,
  isFirstPage,
  compact = false,
}: SupervisorPrintHeaderProps) {
  return (
    <div
      className={`print-repeated-header flex flex-col text-black bg-white ${
        compact ? "gap-1" : "gap-1.5"
      }`}
    >
      {isFirstPage ? (
        <PDFReportHeader
          title={reportTitle}
          metadataItems={metadataItems}
          centeredLayout
          compact={compact}
        />
      ) : (
        <div
          data-print-repeated-header="true"
          className="pdf-report-header pb-1.5 border-b-2 border-neutral-900 flex items-center justify-between gap-3 bg-white text-black"
        >
          <div className="min-w-0 flex flex-col gap-0.5">
            <div className="flex items-center gap-2">
              <span className="text-[9px] font-black uppercase tracking-widest text-neutral-600">
                REACH INTERNATIONAL
              </span>
              <span className="text-neutral-400">•</span>
              <span className="text-[10.5px] font-black uppercase tracking-wide text-black truncate">
                {reportTitle}
              </span>
            </div>
            {subtitleParts.length > 0 && (
              <div className="text-[8.5px] font-semibold text-neutral-700 truncate">
                {subtitleParts.join("  |  ")}
              </div>
            )}
          </div>

          <span
            data-print-page-number="true"
            className="shrink-0 font-mono text-[9px] font-bold px-2 py-0.5 rounded bg-neutral-100 border border-neutral-400 text-neutral-900"
          >
            Page {pageNumber} of {totalPages}
          </span>
        </div>
      )}
    </div>
  );
});
SupervisorPrintHeader.displayName = "SupervisorPrintHeader";
