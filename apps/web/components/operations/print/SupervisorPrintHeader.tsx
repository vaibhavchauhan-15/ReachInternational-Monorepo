"use client";

import React from "react";
import { PDFReportHeader } from "@/components/pdf";

export interface SupervisorPrintHeaderProps {
  reportTitle: string;
  subtitleParts: string[];
  metadataItems: { label: string; value: string }[];
  filterSummaryText: string;
  pageNumber: number;
  totalPages: number;
  isFirstPage: boolean;
}

/**
 * Renders the document header on EVERY A4 print page.
 *
 * - Page 1 displays the complete institutional header with logo & metadata grid.
 * - Pages 2+ repeat a structured compact header carrying company identity,
 *   report title, scope subtitle, active filter summary, and `Page X of Y`.
 * - Colors remain strictly locked to light-mode tokens regardless of app theme.
 */
export const SupervisorPrintHeader = React.memo(function SupervisorPrintHeader({
  reportTitle,
  subtitleParts,
  metadataItems,
  filterSummaryText,
  pageNumber,
  totalPages,
  isFirstPage,
}: SupervisorPrintHeaderProps) {
  return (
    <div className="print-repeated-header flex flex-col gap-1.5 text-black bg-white">
      {isFirstPage ? (
        <PDFReportHeader
          title={reportTitle}
          subtitleParts={subtitleParts}
          metadataItems={metadataItems}
          centeredLayout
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

      {/* Active Filter Summary + Page indicator bar rendered on every printed page */}
      <div
        data-print-filter-summary="true"
        className="flex items-center justify-between gap-2 px-2 py-1 bg-neutral-100 border border-neutral-300 rounded text-[8.5px] leading-tight text-neutral-800"
      >
        <div className="min-w-0 truncate">
          <span className="font-black uppercase tracking-wider text-neutral-900 mr-1.5">
            Active Filters:
          </span>
          <span className="font-medium text-neutral-800">
            {filterSummaryText}
          </span>
        </div>
        {isFirstPage && (
          <span
            data-print-page-number="true"
            className="shrink-0 font-mono font-bold text-neutral-900 bg-white border border-neutral-300 px-1.5 py-0.5 rounded text-[8px]"
          >
            Page {pageNumber} of {totalPages}
          </span>
        )}
      </div>
    </div>
  );
});
SupervisorPrintHeader.displayName = "SupervisorPrintHeader";
