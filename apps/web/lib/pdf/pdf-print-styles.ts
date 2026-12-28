/**
 * Centralized Print CSS Stylesheet Generator
 *
 * Single source of truth for all @media print and @media screen rules used by
 * PDF/print report components. Each report passes its unique document portal ID.
 *
 * Dark-mode bleed prevention:
 *   When the application shell is in `.dark` mode, `--color-*` CSS custom
 *   properties resolve to near-black surfaces and light text. Both
 *   `.print-document-container` and `@media print` explicitly pin every
 *   semantic token to light values and `color-scheme: light !important`.
 */

import { PDF_PAGE } from "./pdf-config";

export interface PrintStylesheetOptions {
  /** Include screen-mode preview table styles (centered, bordered, bold headers) */
  includePreviewStyles?: boolean;
  /** Include KPI strip print color-adjust rules */
  includeKpiStrip?: boolean;
}

export const PRINT_LIGHT_TOKENS_CSS = `
  color-scheme: light !important;
  --color-ink: #171717;
  --color-canvas: #ffffff;
  --color-canvas-elevated: #ffffff;
  --color-surface: #ffffff;
  --color-body: #374151;
  --color-mute: #6b7280;
  --color-faint: #9ca3af;
  --color-hairline: #d4d4d4;
  --color-hairline-soft: #f3f4f6;
  --color-hairline-soft-surface: #f3f4f6;
  --color-primary: #0284c7;
  --color-on-primary: #ffffff;
  --color-link: #0070f3;
  --color-link-deep: #0761d1;
  --color-link-soft: #e0f2fe;
  --color-error: #ee0000;
  --color-warning: #f5a623;
  --color-success: #10b981;
  background-color: #ffffff !important;
  color: #171717 !important;
`;

/**
 * Generate the complete print stylesheet string for a given document portal ID.
 */
export function getPrintStylesheet(
  documentId: string,
  previewId?: string,
  options: PrintStylesheetOptions = {}
): string {
  const { includePreviewStyles = false, includeKpiStrip = false } = options;

  const screenPreviewStyles =
    includePreviewStyles && previewId
      ? `
          #${previewId},
          #${previewId} .print-document-container {
            ${PRINT_LIGHT_TOKENS_CSS}
          }
          #${previewId} .print-table {
            table-layout: fixed !important;
            width: 100% !important;
            margin-left: auto !important;
            margin-right: auto !important;
            text-align: center !important;
          }
          #${previewId} .print-table thead th {
            color: #000000 !important;
            font-weight: 900 !important;
            text-align: center !important;
            vertical-align: middle !important;
            background-color: #f3f4f6 !important;
            border: 1px solid #171717 !important;
            padding: var(--print-th-py, 3px) var(--print-row-px, 2px) !important;
            font-size: var(--print-th-font, 8.2pt) !important;
            line-height: 1.1 !important;
          }
          #${previewId} .print-table tbody tr {
            height: var(--print-row-h, auto);
          }
          #${previewId} .print-table tbody td {
            background-color: #ffffff !important;
            color: #171717 !important;
            text-align: center !important;
            vertical-align: middle !important;
            border: 1px solid #d4d4d4 !important;
            padding: var(--print-row-py, 3px) var(--print-row-px, 2px) !important;
            font-size: var(--print-row-font, 8.5pt) !important;
            line-height: var(--print-row-lh, 1.2) !important;
            height: var(--print-row-h, auto);
            word-break: break-word !important;
            overflow-wrap: break-word !important;
          }
          #${previewId} .print-table tbody td * {
            text-align: center !important;
          }
          #${previewId} .print-table tfoot tr {
            height: var(--print-tfoot-h, auto);
          }
          #${previewId} .print-table tfoot td {
            background-color: #f3f4f6 !important;
            color: #171717 !important;
            text-align: center !important;
            vertical-align: middle !important;
            padding: var(--print-row-py, 3px) var(--print-row-px, 2px) !important;
            font-size: var(--print-row-font, 8.5pt) !important;
            line-height: var(--print-row-lh, 1.15) !important;
            height: var(--print-tfoot-h, auto);
          }
          #${previewId} .day-group {
            break-inside: avoid !important;
            page-break-inside: avoid !important;
          }
          @media screen and (max-width: 639px) {
            #${previewId} .print-document-container {
              width: max-content !important;
              min-width: 100% !important;
            }
            #${previewId} .print-page {
              min-width: 640px !important;
            }
          }`
      : "";

  const kpiStripPrintStyles = includeKpiStrip
    ? `
          .kpi-strip {
            background-color: #f3f4f6 !important;
            color: #171717 !important;
            border: 1px solid #d4d4d4 !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }`
    : "";

  return `
        @media screen {
          #${documentId} {
            display: none !important;
          }
          .print-document-container {
            ${PRINT_LIGHT_TOKENS_CSS}
          }${screenPreviewStyles}
        }
        @media print {
          @page {
            size: ${PDF_PAGE.size};
            margin: ${PDF_PAGE.margin.top} ${PDF_PAGE.margin.right} ${PDF_PAGE.margin.bottom} ${PDF_PAGE.margin.left};
          }
          html,
          html.dark,
          body,
          .dark body {
            ${PRINT_LIGHT_TOKENS_CSS}
            height: auto !important;
            min-height: 0 !important;
            overflow: visible !important;
            position: static !important;
            margin: 0 !important;
            padding: 0 !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          body > *:not(#${documentId}) {
            display: none !important;
          }
          #${documentId},
          #${documentId} * {
            visibility: visible !important;
          }
          #${documentId} {
            ${PRINT_LIGHT_TOKENS_CSS}
            display: block !important;
            position: absolute !important;
            left: 0 !important;
            right: 0 !important;
            top: 0 !important;
            width: 100% !important;
            max-width: 100% !important;
            height: auto !important;
            min-height: 0 !important;
            overflow: visible !important;
            margin: 0 auto !important;
            padding: 0 !important;
            border: none !important;
            box-shadow: none !important;
            z-index: 999999 !important;
          }
          .print-document-container,
          .dark .print-document-container {
            ${PRINT_LIGHT_TOKENS_CSS}
            border: none !important;
            box-shadow: none !important;
            padding: 0 !important;
            max-width: 100% !important;
            width: 100% !important;
            margin: 0 auto !important;
          }
          .print-page {
            width: 100% !important;
            max-width: 100% !important;
            min-height: 282mm !important;
            height: auto !important;
            page-break-after: always !important;
            break-after: page !important;
            page-break-inside: avoid !important;
            break-inside: avoid !important;
            box-sizing: border-box !important;
            display: flex !important;
            flex-direction: column !important;
            justify-content: space-between !important;
            padding: 2mm 0 !important;
            margin: 0 !important;
            border: none !important;
            border-radius: 0 !important;
            box-shadow: none !important;
            background: #ffffff !important;
            color: #171717 !important;
          }
          .print-page:last-child {
            page-break-after: auto !important;
            break-after: auto !important;
          }
          .print-table-wrap {
            overflow: visible !important;
            width: 100% !important;
            display: flex !important;
            justify-content: center !important;
          }
          .print-table {
            min-width: 0 !important;
            width: 100% !important;
            table-layout: fixed !important;
            margin-left: auto !important;
            margin-right: auto !important;
            text-align: center !important;
            background-color: #ffffff !important;
            color: #171717 !important;
          }
          .print-table thead th {
            color: #000000 !important;
            font-weight: 900 !important;
            text-align: center !important;
            vertical-align: middle !important;
            background-color: #f3f4f6 !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
            border: 1px solid #171717 !important;
            padding: var(--print-th-py, 2.5px) var(--print-row-px, 2px) !important;
            font-size: var(--print-th-font, 8pt) !important;
            line-height: 1.1 !important;
          }
          .print-table tbody tr {
            height: var(--print-row-h, auto);
          }
          .print-table tbody td {
            background-color: #ffffff !important;
            color: #171717 !important;
            text-align: center !important;
            vertical-align: middle !important;
            border: 1px solid #d4d4d4 !important;
            padding: var(--print-row-py, 3px) var(--print-row-px, 2px) !important;
            font-size: var(--print-row-font, 8.5pt) !important;
            line-height: var(--print-row-lh, 1.2) !important;
            height: var(--print-row-h, auto);
            word-break: break-word !important;
            overflow-wrap: break-word !important;
          }
          .print-table tbody td * {
            text-align: center !important;
          }
          .print-table tfoot tr {
            height: var(--print-tfoot-h, auto);
          }
          .print-table tfoot td {
            background-color: #f3f4f6 !important;
            color: #171717 !important;
            text-align: center !important;
            vertical-align: middle !important;
            padding: var(--print-row-py, 3px) var(--print-row-px, 2px) !important;
            font-size: var(--print-row-font, 8.5pt) !important;
            line-height: var(--print-row-lh, 1.15) !important;
            height: var(--print-tfoot-h, auto);
          }${kpiStripPrintStyles}
          .day-group {
            page-break-inside: avoid !important;
            break-inside: avoid !important;
          }
          tr {
            page-break-inside: avoid !important;
            break-inside: avoid !important;
          }
          thead {
            display: table-header-group !important;
          }
          .print-signature-block {
            page-break-inside: avoid !important;
            break-inside: avoid !important;
          }
          .no-print {
            display: none !important;
          }
        }
      `;
}
