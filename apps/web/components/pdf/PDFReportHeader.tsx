/**
 * PDFReportHeader — Reusable report header for all PDF/print reports.
 *
 * Renders: Logo (left) | Title + Subtitle (center) | Metadata strip (below)
 * Supports pipe-separated subtitle parts and flexible metadata items.
 */
import React from "react";
import { PDF_BRANDING } from "@/lib/pdf/pdf-config";

export interface PDFReportHeaderProps {
  /** Report title (e.g. "SUPERVISOR MACHINE RUNNING HOURS REPORT") */
  title: string;
  /** Optional subtitle text (plain string, displayed below title) */
  subtitle?: string;
  /** Pipe-separated subtitle parts for single-line display (overrides `subtitle`) */
  subtitleParts?: string[];
  /** Key-value metadata items rendered in a horizontal strip */
  metadataItems: { label: string; value: string }[];
  /** Logo image source (default: /pdf-logo.png) */
  logoSrc?: string;
  /** Optional custom Tailwind height classes for the header logo */
  logoClassName?: string;
  /** Whether to use the centered layout (supervisor-style) vs grid layout */
  centeredLayout?: boolean;
  /** Tighten vertical chrome for dense single-page (23–32 row) A4 reports */
  compact?: boolean;
}

export function PDFReportHeader({
  title,
  subtitle,
  subtitleParts,
  metadataItems,
  logoSrc = PDF_BRANDING.logoSrc,
  logoClassName,
  centeredLayout = false,
  compact = false,
}: PDFReportHeaderProps) {
  if (centeredLayout) {
    // Supervisor-style: Logo absolute-left, title centered spanning full width
    return (
      <div
        className={`pdf-report-header border-b-2 border-neutral-900 ${
          compact ? "pb-1 space-y-0.5" : "pb-1.5 space-y-1"
        }`}
      >
        <div
          className={`relative flex items-center justify-center w-full ${
            compact ? "min-h-[30px] sm:min-h-[34px]" : "min-h-[36px] sm:min-h-[42px]"
          }`}
        >
          {/* Top Left Logo */}
          <div className="absolute left-0 top-1/2 -translate-y-1/2 flex items-center shrink-0">
            <img
              src={logoSrc}
              alt={PDF_BRANDING.logoAlt}
              className={`${logoClassName ?? (compact ? "h-6 sm:h-7.5" : "h-8 sm:h-10")} w-auto object-contain`}
            />
          </div>

          {/* Report Title (center-aligned across full width) */}
          <div className="text-center w-full px-16 sm:px-28">
            <h2
              className={`${
                compact ? "text-[11px] sm:text-[12px]" : "text-[12px] sm:text-[13px]"
              } font-black uppercase text-neutral-900 tracking-wider text-center leading-tight`}
            >
              {title}
            </h2>

            {/* Plain subtitle (if no parts) */}
            {!subtitleParts && subtitle && (
              <p className="text-[9px] sm:text-[10px] text-neutral-600 font-semibold uppercase tracking-tight text-center">
                {subtitle}
              </p>
            )}
          </div>
        </div>

        {/* Pipe-separated subtitle parts span full width so tablet/mobile never clip */}
        {subtitleParts && subtitleParts.length > 0 && (
          <div
            className={`${
              compact ? "text-[8px] sm:text-[8.5px]" : "text-[9px] sm:text-[9.5px]"
            } font-extrabold uppercase text-neutral-900 tracking-tight text-center flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 max-w-full leading-tight`}
          >
            {subtitleParts.map((part, idx) => (
              <React.Fragment key={idx}>
                {idx > 0 && <span className="text-neutral-400 font-normal">|</span>}
                <span className="whitespace-nowrap">{part}</span>
              </React.Fragment>
            ))}
          </div>
        )}

        {/* Metadata Strip */}
        <div
          className={`flex flex-wrap items-center justify-center sm:justify-between gap-x-4 sm:gap-x-5 gap-y-0.5 text-neutral-900 font-semibold leading-tight border-t border-neutral-300 ${
            compact ? "text-[8px] sm:text-[8.5px] pt-0.5" : "text-[9px] sm:text-[9.5px] pt-1"
          }`}
        >
          {metadataItems.map((item, idx) => (
            <div key={idx}>
              <strong className="font-black text-black">{item.label}:</strong>{" "}
              <span className="font-bold text-neutral-800">{item.value}</span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // Grid layout: Logo | Title | Spacer (operator/machine style)
  return (
    <div className="pdf-report-header pb-1.5 border-b-2 border-neutral-900 space-y-1">
      <div className="grid grid-cols-[110px_1fr_110px] sm:grid-cols-[140px_1fr_140px] items-center gap-2">
        {/* Top Left Logo */}
        <div className="flex items-center justify-start shrink-0">
          <img
            src={logoSrc}
            alt={PDF_BRANDING.logoAlt}
            className={`${logoClassName ?? "h-9 sm:h-11"} w-auto object-contain`}
          />
        </div>

        {/* Report Title */}
        <div className="text-center min-w-0">
          <h2 className="text-[12px] sm:text-[13px] font-black uppercase text-neutral-900 tracking-wider text-center">
            {title}
          </h2>
          {subtitle && (
            <p className="text-[9px] sm:text-[10px] text-neutral-600 font-semibold uppercase tracking-tight text-center">
              {subtitle}
            </p>
          )}
        </div>

        {/* Right Spacer for Balance */}
        <div className="hidden sm:block w-[110px] sm:w-[140px] shrink-0"></div>
      </div>

      {/* Metadata Strip */}
      <div className="flex flex-wrap items-center justify-center sm:justify-between gap-x-4 sm:gap-x-5 gap-y-0.5 text-[9px] sm:text-[9.5px] text-neutral-900 font-semibold leading-tight pt-1 border-t border-neutral-300">
        {metadataItems.map((item, idx) => (
          <div key={idx}>
            <strong className="font-black text-black">{item.label}:</strong>{" "}
            <span className="font-bold text-neutral-800">{item.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
