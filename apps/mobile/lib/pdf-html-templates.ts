/**
 * Centralized Mobile PDF HTML Template Builders
 *
 * Provides standardized, reusable HTML templates and styles for expo-print
 * across mobile features (Operations Logs, Machine Directory, etc.).
 * Guarantees 100% visual, pagination, and density parity with Web PDF reports.
 */

export interface PdfMetaItem {
  label: string;
  value: string;
}

export interface PdfKpiItem {
  label: string;
  value: string;
  color?: string;
}

export interface PdfSignatureColumn {
  title: string;
  name: string;
  subtitle: string;
  dateLabel?: string;
  signLabel?: string;
}

export interface PdfHtmlTemplateOptions {
  orientation?: 'portrait' | 'landscape';
  margin?: string;
}

/**
 * Common print CSS styles for mobile HTML-to-PDF rendering.
 * Pins A4 portrait margins to 5mm top/bottom & 8mm left/right (matching Web
 * `PDF_PAGE.margin`) and drives row height, padding, font size, and line height
 * via CSS custom properties so 2–32 row dynamic density matches Web identically.
 */
export function buildPdfHtmlStyles(options: PdfHtmlTemplateOptions = {}): string {
  const { orientation = 'portrait', margin } = options;
  const effectiveMargin = margin ?? (orientation === 'portrait' ? '5mm 8mm' : '8mm');

  return `
    @page {
      size: A4 ${orientation};
      margin: ${effectiveMargin};
    }
    *, *:before, *:after {
      box-sizing: border-box;
    }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      color: #171717;
      background-color: #ffffff;
      margin: 0;
      padding: ${orientation === 'landscape' ? '6px' : '0'};
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .print-page {
      width: 100%;
      min-height: ${orientation === 'portrait' ? '282mm' : '190mm'};
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      page-break-after: always;
      break-after: page;
      page-break-inside: avoid;
      break-inside: avoid;
      padding: 1mm 0;
      background: #ffffff;
      color: #171717;
    }
    .print-page:last-child {
      page-break-after: auto;
      break-after: auto;
    }
    .print-page-body {
      display: flex;
      flex-direction: column;
      gap: var(--print-section-gap, 2mm);
    }
    .header {
      border-bottom: 2px solid #171717;
      padding-bottom: 6px;
    }
    .header--compact {
      padding-bottom: 4px;
    }
    .header-repeated {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 8px;
    }
    .header-repeated-title {
      font-size: 9.5px;
      font-weight: 900;
      text-transform: uppercase;
      letter-spacing: 0.4px;
      color: #171717;
    }
    .header-repeated-sub {
      font-size: 8px;
      font-weight: 600;
      color: #525252;
    }
    .page-badge {
      font-family: monospace;
      font-size: 8px;
      font-weight: 800;
      padding: 2px 6px;
      border-radius: 4px;
      border: 1px solid #a3a3a3;
      background: #f5f5f5;
      color: #171717;
      white-space: nowrap;
    }
    .title {
      font-size: ${orientation === 'landscape' ? '18px' : '14px'};
      font-weight: 900;
      text-align: center;
      margin: 0 0 2px 0;
      letter-spacing: 0.4px;
      text-transform: uppercase;
      color: #171717;
    }
    .header--compact .title {
      font-size: 12px;
      margin-bottom: 1px;
    }
    .title--prominent {
      font-size: ${orientation === 'landscape' ? '20px' : '17px'};
      font-weight: 900;
      text-transform: none;
      letter-spacing: -0.2px;
      line-height: 1.15;
    }
    .header--compact .title--prominent {
      font-size: 14.5px;
    }
    .subtitle {
      font-size: 9px;
      font-weight: 700;
      text-align: center;
      color: #171717;
      margin-bottom: 4px;
      text-transform: uppercase;
      line-height: 1.25;
      word-break: break-word;
    }
    .subtitle--prominent {
      font-size: 10.5px;
      font-weight: 700;
      text-transform: none;
      color: #404040;
      margin-bottom: 3px;
    }
    .header--compact .subtitle--prominent {
      font-size: 9.5px;
      margin-bottom: 2px;
    }
    .header--compact .subtitle {
      font-size: 8px;
      margin-bottom: 2px;
    }
    .meta-grid {
      display: flex;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 4px 10px;
      font-size: 8.5px;
      background: #f5f5f5;
      padding: 4px 8px;
      border-radius: 5px;
      margin-top: 3px;
      border: 1px solid #e5e5e5;
    }
    .header--compact .meta-grid {
      font-size: 7.5px;
      padding: 2.5px 6px;
      margin-top: 2px;
    }
    .kpi-strip {
      display: grid;
      gap: 4px;
      background: #f5f5f5;
      color: #171717;
      border: 1px solid #d4d4d4;
      padding: 5px 6px;
      border-radius: 6px;
      text-align: center;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .kpi-strip--compact {
      padding: 3px 5px;
      gap: 3px;
    }
    .kpi-label {
      font-size: 7.5px;
      text-transform: uppercase;
      font-weight: 800;
      color: #525252;
      margin-bottom: 1px;
    }
    .kpi-strip--compact .kpi-label {
      font-size: 6.8px;
    }
    .kpi-value {
      font-size: 11px;
      font-weight: 900;
      font-family: monospace;
    }
    .kpi-strip--compact .kpi-value {
      font-size: 9.5px;
    }
    .machine-banner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 4px 6px;
      background: #f3f4f6;
      border-bottom: 1px solid #171717;
      font-size: 8.5px;
      font-weight: 800;
    }
    .machine-banner--compact {
      padding: 2.5px 5px;
      font-size: 7.6px;
    }
    .machine-box {
      border: 1px solid #171717;
      border-radius: 4px;
      overflow: hidden;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin: 0 auto;
      table-layout: fixed;
      border: 1px solid #171717;
      text-align: center;
    }
    .machine-box table {
      border: 0;
    }
    thead {
      display: table-header-group;
    }
    th {
      background-color: #f3f4f6;
      border: 1px solid #171717;
      padding: var(--print-th-py, 3px) var(--print-row-px, 2px);
      font-size: var(--print-th-font, 8pt);
      line-height: 1.1;
      text-transform: uppercase;
      font-weight: 900;
      text-align: center;
      vertical-align: middle;
      color: #000000;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    tbody tr {
      height: var(--print-row-h, auto);
    }
    td {
      border: 1px solid #d4d4d4;
      vertical-align: middle;
      text-align: center;
      padding: var(--print-row-py, 3px) var(--print-row-px, 2px);
      font-size: var(--print-row-font, 8.5pt);
      line-height: var(--print-row-lh, 1.2);
      height: var(--print-row-h, auto);
      word-break: break-word;
      overflow-wrap: break-word;
    }
    tfoot tr {
      height: var(--print-tfoot-h, auto);
    }
    tfoot td {
      background-color: #f3f4f6;
      border: 1px solid #171717;
      font-weight: 900;
      height: var(--print-tfoot-h, auto);
      color: #171717;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    tr {
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .day-group {
      break-inside: avoid !important;
      page-break-inside: avoid !important;
    }
    .signatures {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 12px;
      padding-top: 8px;
      border-top: 1px solid #d4d4d4;
      text-align: center;
      font-size: 9px;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .signatures--compact {
      padding-top: 5px;
      font-size: 8px;
    }
    .sig-col {
      display: flex;
      flex-direction: column;
      align-items: center;
    }
    .sig-title {
      font-weight: 900;
      text-transform: uppercase;
      letter-spacing: 0.4px;
      font-size: 8.5px;
      color: #171717;
    }
    .signatures--compact .sig-title {
      font-size: 7.8px;
    }
    .sig-line {
      width: 145px;
      border-bottom: 1px solid #a3a3a3;
      margin: 3px 0 2px 0;
      min-height: 18px;
      display: flex;
      align-items: flex-end;
      justify-content: center;
      font-weight: 900;
      font-size: 9px;
      text-transform: uppercase;
      color: #171717;
    }
    .signatures--compact .sig-line {
      min-height: 14px;
      font-size: 8px;
    }
    .sig-sub {
      font-weight: 700;
      font-size: 8px;
      color: #525252;
    }
    .signatures--compact .sig-sub {
      font-size: 7.2px;
    }
    .sig-dates {
      display: flex;
      justify-content: space-between;
      width: 130px;
      font-size: 7.5px;
      color: #525252;
      margin-top: 3px;
      font-family: monospace;
    }
    .signatures--compact .sig-dates {
      margin-top: 2px;
      font-size: 7px;
    }
  `;
}

/**
 * Builds the HTML report header with title, subtitle, and metadata grid
 */
export function buildPdfHtmlHeader(params: {
  title: string;
  subtitle?: string;
  metaItems: PdfMetaItem[];
  compact?: boolean;
  prominentTitle?: boolean;
}): string {
  const { title, subtitle, metaItems, compact = false, prominentTitle = false } = params;

  const metaItemsHtml = metaItems
    .map((item) => `<div><strong>${item.label}:</strong> ${item.value}</div>`)
    .join('\n');

  return `
    <div class="header${compact ? ' header--compact' : ''}">
      <h1 class="title${prominentTitle ? ' title--prominent' : ''}">${title}</h1>
      ${subtitle ? `<div class="subtitle${prominentTitle ? ' subtitle--prominent' : ''}">${subtitle}</div>` : ''}
      <div class="meta-grid">
        ${metaItemsHtml}
      </div>
    </div>
  `;
}

/**
 * Builds the HTML KPI metrics strip
 */
export function buildPdfHtmlKpiStrip(
  items: PdfKpiItem[],
  options: { compact?: boolean } = {}
): string {
  const { compact = false } = options;
  const columnsCount = items.length;
  const itemsHtml = items
    .map(
      (item) => `
        <div>
          <div class="kpi-label">${item.label}</div>
          <div class="kpi-value"${item.color ? ` style="color: ${item.color};"` : ''}>${item.value}</div>
        </div>
      `
    )
    .join('\n');

  return `
    <div class="kpi-strip${compact ? ' kpi-strip--compact' : ''}" style="grid-template-columns: repeat(${columnsCount}, 1fr);">
      ${itemsHtml}
    </div>
  `;
}

/**
 * Builds the 3-column verification and signature block
 */
export function buildPdfHtmlSignatureBlock(
  columns: PdfSignatureColumn[],
  options: { compact?: boolean } = {}
): string {
  const { compact = false } = options;
  const colsHtml = columns
    .map(
      (col) => `
        <div class="sig-col">
          <span class="sig-title">${col.title}</span>
          <div class="sig-line">
            ${col.name}
          </div>
          <span class="sig-sub">${col.subtitle}</span>
          <div class="sig-dates">
            <span>${col.signLabel || 'Sign: _______'}</span>
            <span>${col.dateLabel || 'Date: _______'}</span>
          </div>
        </div>
      `
    )
    .join('\n');

  return `
    <div class="signatures${compact ? ' signatures--compact' : ''}">
      ${colsHtml}
    </div>
  `;
}

/**
 * Wraps generated HTML inside a full <!DOCTYPE html> document with centralized styles
 */
export function buildPdfHtmlWrapper(params: {
  title: string;
  bodyContent: string;
  customStyles?: string;
  orientation?: 'portrait' | 'landscape';
  margin?: string;
}): string {
  const {
    title,
    bodyContent,
    customStyles = '',
    orientation = 'portrait',
    margin,
  } = params;

  return `
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>${title}</title>
        <style>
          ${buildPdfHtmlStyles({ orientation, margin })}
          ${customStyles}
        </style>
      </head>
      <body>
        ${bodyContent}
      </body>
    </html>
  `;
}
