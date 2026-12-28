"use client";

import React from "react";
import { PDFReportHeader } from "@/components/pdf";

export interface SupervisorPrintHeaderProps {
  reportTitle: string;
  headerSubtitle?: string;
  subtitleParts?: string[];
  metadataItems: { label: string; value: string }[];
  pageNumber: number;
  totalPages: number;
  isFirstPage: boolean;
  /** Tighten chrome spacing for dense (23–32 row) single-page A4 reports */
  compact?: boolean;
}

/**
 * Renders the document header on Page 1 and only a minimal page indicator
 * on continuation pages (Pages 2+) so the full entity header never repeats
 * across every page.
 *
 * Colors remain strictly locked to light-mode tokens regardless of app theme.
 */
export const SupervisorPrintHeader = React.memo(function SupervisorPrintHeader({
  reportTitle,
  headerSubtitle,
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
          subtitle={headerSubtitle || undefined}
          metadataItems={metadataItems}
          centeredLayout
          prominentTitle
          compact={compact}
        />
      ) : (
        <div
          data-print-repeated-header="true"
          className="flex items-center justify-end bg-white text-black"
        >
          <span
            data-print-page-number="true"
            className="shrink-0 font-mono text-[9px] font-bold px-2 py-0.5 rounded bg-neutral-100 border border-neutral-300 text-neutral-800"
          >
            Page {pageNumber} of {totalPages}
          </span>
        </div>
      )}
    </div>
  );
});
SupervisorPrintHeader.displayName = "SupervisorPrintHeader";
