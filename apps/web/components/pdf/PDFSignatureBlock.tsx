/**
 * PDFSignatureBlock — Reusable 3-column verification & signature section.
 *
 * Used consistently across all PDF reports for "Prepared By", "Client Sign-off",
 * and "Verified & Approved By" columns.
 */

export interface PDFSignatureColumn {
  /** Column heading (e.g. "Prepared By") */
  heading: string;
  /** Name displayed on the signature line */
  name: string;
  /** Role description below the name (e.g. "(Machine Operator)") */
  role: string;
  /** Optional additional detail text below the role (e.g. site location) */
  detail?: string;
  /** Whether the name should use bold uppercase tracking-wider style */
  nameUppercase?: boolean;
}

export interface PDFSignatureBlockProps {
  /** Array of 3 signature columns */
  columns: PDFSignatureColumn[];
  /** Tighten vertical spacing for dense single-page (23–32 row) A4 reports */
  compact?: boolean;
}

export function PDFSignatureBlock({ columns, compact = false }: PDFSignatureBlockProps) {
  return (
    <div
      className={`grid grid-cols-3 gap-2 sm:gap-3 border-t border-neutral-300 text-center text-[9px] text-neutral-600 print-signature-block ${
        compact ? "pt-1.5" : "pt-2"
      }`}
    >
      {columns.map((col, idx) => (
        <div key={idx} className="flex flex-col items-center space-y-0.5">
          <span
            className={`font-extrabold text-neutral-900 uppercase tracking-wider ${
              compact ? "text-[8.5px]" : "text-[9.5px]"
            }`}
          >
            {col.heading}
          </span>
          <div
            className={`w-full max-w-[190px] border-b border-neutral-400 mb-0.5 flex items-end justify-center text-neutral-900 text-center px-1 leading-tight ${
              compact ? "min-h-4 pb-0" : "min-h-6 pb-0.5"
            } ${
              col.nameUppercase
                ? compact
                  ? "font-sans text-[8.5px] font-extrabold tracking-wider"
                  : "font-sans text-[9.5px] font-extrabold tracking-wider"
                : compact
                ? "font-serif text-[9.5px] italic font-bold"
                : "font-serif text-[10.5px] italic font-bold"
            }`}
          >
            {col.name}
          </div>
          <span
            className={`font-bold text-neutral-800 text-center max-w-[200px] truncate ${
              compact ? "text-[7.5px]" : "text-[8.5px]"
            }`}
          >
            {col.role}
          </span>
          {col.detail && (
            <span
              className={`font-bold text-neutral-800 text-center max-w-[200px] truncate ${
                compact ? "text-[7.5px]" : "text-[8.5px]"
              }`}
            >
              {col.detail}
            </span>
          )}
          <div
            className={`flex items-center justify-between w-full max-w-[135px] text-neutral-700 font-mono ${
              compact ? "text-[7.5px] pt-0.5" : "text-[8px] pt-1"
            }`}
          >
            <span>Sign: _______</span>
            <span>Date: _______</span>
          </div>
        </div>
      ))}
    </div>
  );
}
