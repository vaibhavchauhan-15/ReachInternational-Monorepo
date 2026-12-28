/**
 * Shared A4 portrait pagination, dynamic shrink/expand density, and cell-formatting
 * helpers for operational log print/PDF reports across Web (`apps/web`) and Native
 * Mobile (`apps/mobile`).
 *
 * Pure & platform-independent: zero DOM, React, or React Native dependencies.
 *
 * Key invariants:
 * - Up to 32 rows (enough for a full 31-day single-machine monthly report + buffer)
 *   fit on ONE A4 portrait page (210mm × 297mm, 5mm top/bottom margins = 287mm printable)
 *   together with full header, filter summary, KPI strip, compact total row, and
 *   3-column signature block.
 * - Low row counts (e.g. 2, 3, 5, up to `PRINT_MIN_SHRINK_THRESHOLD_ROWS`) are clamped
 *   at a comfortable ceiling (`PRINT_MAX_EXPANDED_ROW_MM`) and NEVER expanded/stretched
 *   to fill the page.
 * - Increasing row counts above the threshold smoothly compact row height, font size,
 *   vertical padding, line height, and section spacing down to `PRINT_MIN_COMPACT_ROW_MM`.
 */

// ─── Authoritative A4 Capacity & Threshold Constants ─────────────────────────

export const PRINT_SINGLE_PAGE_MAX_ROWS = 32;
export const PRINT_FIRST_PAGE_MAX_ROWS = 32;
export const PRINT_MIDDLE_PAGE_MAX_ROWS = 36;
export const PRINT_LAST_PAGE_MAX_ROWS = 32;

/** Rows at or below this count stay at comfortable normal height (never stretched). */
export const PRINT_MIN_SHRINK_THRESHOLD_ROWS = 12;

/** Hard upper ceiling (mm) so 2, 3, 5 row reports remain compact instead of stretching. */
export const PRINT_MAX_EXPANDED_ROW_MM = 7.4;

/** Hard lower floor (mm) keeping dense 32-row reports crisp and legible on A4. */
export const PRINT_MIN_COMPACT_ROW_MM = 4.9;

/** Safe printable A4 portrait target height (297mm - 10mm margins - safety buffer). */
export const PRINT_TARGET_PAGE_HEIGHT_MM = 278;

export type PrintDensityTier = "normal" | "compact" | "dense";

// ─── Shared Report Types ─────────────────────────────────────────────────────

export interface PrintableDailyGroup {
  date: string;
  formattedDate: string;
  shiftsDisplay: string;
  operatorsDisplay: string;
  clientName?: string;
  machineModel?: string;
  machineSerial?: string;
  totalRunningHours: number;
  totalWorkingHours: number;
  totalBreakdownHours: number;
  totalMaintenanceMinutes: number;
}

export interface PaginatedSlice<T> {
  rows: T[];
  pageIndex: number;
  pageNumber: number;
  totalPages: number;
  isFirstPage: boolean;
  isLastPage: boolean;
}

export interface PrintableMachineInfo {
  id?: string;
  machine_id?: string | null;
  machine_code?: string | null;
  machine_name?: string | null;
  model?: string | null;
  manufacturer?: string | null;
  serial_number?: string | null;
  client_id?: string | null;
}

export interface ClientMachineInputGroup<T = PrintableDailyGroup> {
  machineId: string;
  machineObj: PrintableMachineInfo;
  dailyGroups: T[];
  sumDayRT: number;
  sumWorkingHours: number;
  sumBreakdownHours: number;
}

export interface PaginatedClientMachinePage<T = PrintableDailyGroup> {
  machineId: string;
  machineObj: PrintableMachineInfo;
  dailyGroups: T[];
  sumDayRT: number;
  sumWorkingHours: number;
  sumBreakdownHours: number;
  pageIndex: number;
  pageNumber: number;
  totalPages: number;
  isFirstPage: boolean;
  isLastPage: boolean;
  isFirstChunkOfMachine: boolean;
  isLastChunkOfMachine: boolean;
}

export interface A4PrintLayoutInput {
  rowCount: number;
  isFirstPage: boolean;
  isLastPage: boolean;
  hasKpiStrip?: boolean;
  hasMachineBanner?: boolean;
  hasTfoot?: boolean;
}

export interface A4PrintLayoutMetrics {
  /** Computed table body row height in mm, clamped within [MIN, MAX]. */
  rowHeightMm: number;
  /** Single compact Total footer row height in mm. */
  footerRowHeightMm: number;
  /** Body cell font size in pt. */
  fontSizePt: number;
  /** Table header cell font size in pt. */
  headerFontSizePt: number;
  /** Body cell vertical padding in px. */
  cellPaddingYPx: number;
  /** Body cell horizontal padding in px. */
  cellPaddingXPx: number;
  /** Table header vertical padding in px. */
  headerPaddingYPx: number;
  /** Body cell unitless line-height multiplier. */
  lineHeight: number;
  /** Vertical gap between report sections in mm. */
  sectionGapMm: number;
  /** Normalized shrink ratio in [0, 1] (0 at <=12 rows, 1 at >=32 rows). */
  shrinkFactor: number;
  /** Coarse density tier for compacting header/KPI/footer chrome. */
  density: PrintDensityTier;
  /** True when dense enough to tighten header/KPI/signature vertical padding. */
  isCompactChrome: boolean;
  /** Remaining height budget (mm) reserved for tbody rows. */
  availableHeightMm: number;
}

// ─── Pagination Helpers ──────────────────────────────────────────────────────

/**
 * Slices a sequence of daily groups across fixed-budget A4 pages so:
 * - Up to 32 rows fit cleanly on a single page (header + KPI + total + signature).
 * - Multi-page reports avoid 1-row orphan trailing pages where possible.
 * - Middle pages without header/KPI/signature carry up to 36 rows safely.
 */
export function chunkRowsForA4Pages<T>(
  items: readonly T[],
  options: {
    firstPageMax?: number;
    middlePageMax?: number;
    lastPageMax?: number;
  } = {}
): T[][] {
  const firstPageMax = options.firstPageMax ?? PRINT_FIRST_PAGE_MAX_ROWS;
  const middlePageMax = options.middlePageMax ?? PRINT_MIDDLE_PAGE_MAX_ROWS;
  const lastPageMax = options.lastPageMax ?? PRINT_LAST_PAGE_MAX_ROWS;

  if (items.length === 0) return [[]];

  const singlePageMax = Math.min(firstPageMax, lastPageMax);
  if (items.length <= singlePageMax) {
    return [items.slice()];
  }

  const pages: T[][] = [];
  let offset = 0;

  while (offset < items.length) {
    const isFirst = pages.length === 0;
    const remaining = items.length - offset;
    const maxForThisPage = isFirst ? firstPageMax : middlePageMax;

    // If remaining rows fit on the final signature page, finish here.
    if (remaining <= Math.min(maxForThisPage, lastPageMax)) {
      pages.push(items.slice(offset));
      break;
    }

    // Determine batch size while avoiding awkward 1-row orphan trailing pages
    // when just slightly above a single-page boundary (e.g., 33 rows -> 17 + 16).
    let take: number;
    if (remaining <= maxForThisPage) {
      take = Math.max(1, lastPageMax - 1);
    } else if (remaining - maxForThisPage === 1 && maxForThisPage >= 2) {
      take = Math.ceil(remaining / 2);
    } else {
      take = maxForThisPage;
    }

    pages.push(items.slice(offset, offset + take));
    offset += take;
  }

  return pages;
}

export function paginateSupervisorLogGroups<T>(
  groups: readonly T[],
  options: {
    firstPageMax?: number;
    middlePageMax?: number;
    lastPageMax?: number;
  } = {}
): PaginatedSlice<T>[] {
  const chunks = chunkRowsForA4Pages(groups, options);
  const totalPages = chunks.length;

  return chunks.map((rows, idx) => ({
    rows,
    pageIndex: idx,
    pageNumber: idx + 1,
    totalPages,
    isFirstPage: idx === 0,
    isLastPage: idx === totalPages - 1,
  }));
}

export function paginateClientMachineGroups<T>(
  machineGroups: readonly ClientMachineInputGroup<T>[],
  options: {
    firstPageMax?: number;
    middlePageMax?: number;
    lastPageMax?: number;
  } = {}
): PaginatedClientMachinePage<T>[] {
  if (machineGroups.length === 0) return [];

  const firstPageMax = options.firstPageMax ?? PRINT_FIRST_PAGE_MAX_ROWS;
  const middlePageMax = options.middlePageMax ?? PRINT_MIDDLE_PAGE_MAX_ROWS;
  const lastPageMax = options.lastPageMax ?? PRINT_LAST_PAGE_MAX_ROWS;

  const intermediate: Array<{
    machineId: string;
    machineObj: PrintableMachineInfo;
    dailyGroups: T[];
    sumDayRT: number;
    sumWorkingHours: number;
    sumBreakdownHours: number;
    isFirstChunkOfMachine: boolean;
    isLastChunkOfMachine: boolean;
  }> = [];

  for (let mIdx = 0; mIdx < machineGroups.length; mIdx++) {
    const mGroup = machineGroups[mIdx];
    const isVeryFirstGlobal = mIdx === 0;
    const isVeryLastMachine = mIdx === machineGroups.length - 1;

    const chunks = chunkRowsForA4Pages(mGroup.dailyGroups, {
      firstPageMax: isVeryFirstGlobal ? firstPageMax : middlePageMax,
      middlePageMax,
      lastPageMax: isVeryLastMachine ? lastPageMax : middlePageMax,
    });

    chunks.forEach((chunk, cIdx) => {
      intermediate.push({
        machineId: mGroup.machineId,
        machineObj: mGroup.machineObj,
        dailyGroups: chunk,
        sumDayRT: mGroup.sumDayRT,
        sumWorkingHours: mGroup.sumWorkingHours,
        sumBreakdownHours: mGroup.sumBreakdownHours,
        isFirstChunkOfMachine: cIdx === 0,
        isLastChunkOfMachine: cIdx === chunks.length - 1,
      });
    });
  }

  const totalPages = intermediate.length;
  return intermediate.map((entry, idx) => ({
    ...entry,
    pageIndex: idx,
    pageNumber: idx + 1,
    totalPages,
    isFirstPage: idx === 0,
    isLastPage: idx === totalPages - 1,
  }));
}

// ─── Dynamic Shrink / Expand Density Engine ──────────────────────────────────

function roundTo(val: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(val * factor) / factor;
}

function lerp(start: number, end: number, t: number): number {
  return start + (end - start) * t;
}

/**
 * Computes complete A4 portrait row height & typographic density metrics.
 *
 * Behavior across row counts:
 * - `<= 12` rows (e.g. 2, 3, 5, 10): `shrinkFactor = 0`, `density = "normal"`,
 *   rows clamped at `7.4mm` so sparse reports NEVER stretch/expand to fill the page.
 * - `13..22` rows: `density = "compact"`, smooth progressive tightening.
 * - `23..36` rows: `density = "dense"`, compact header/KPI/footer chrome + tight rows
 *   ensuring up to 32 rows (plus totals & signatures) fit cleanly on one A4 page.
 */
export function calculateA4PrintLayout({
  rowCount,
  isFirstPage,
  isLastPage,
  hasKpiStrip = false,
  hasMachineBanner = false,
  hasTfoot = false,
}: A4PrintLayoutInput): A4PrintLayoutMetrics {
  const safeCount = Math.max(1, Math.floor(rowCount || 0));

  const shrinkSpan = Math.max(
    1,
    PRINT_SINGLE_PAGE_MAX_ROWS - PRINT_MIN_SHRINK_THRESHOLD_ROWS
  );
  const shrinkFactor = Math.min(
    1,
    Math.max(0, (safeCount - PRINT_MIN_SHRINK_THRESHOLD_ROWS) / shrinkSpan)
  );

  const density: PrintDensityTier =
    safeCount <= PRINT_MIN_SHRINK_THRESHOLD_ROWS
      ? "normal"
      : safeCount <= 22
      ? "compact"
      : "dense";
  const isCompactChrome = density === "dense";

  // Measured vertical chrome budgets (mm) inside 278mm safe A4 portrait target.
  let fixedH = isCompactChrome ? 6.5 : 8; // Active-filter summary / subtle top bar
  if (isFirstPage) {
    fixedH += isCompactChrome ? 23 : 27; // Full PDFReportHeader
    if (hasKpiStrip) fixedH += isCompactChrome ? 9.5 : 11; // PDFKPIStrip (thin)
  } else {
    fixedH += 11.5; // Compact repeated header
  }
  if (hasMachineBanner) {
    fixedH += isCompactChrome ? 7 : 8.5;
  }
  fixedH += isCompactChrome ? 5.8 : 7.0; // thead
  if (hasTfoot) {
    fixedH += isCompactChrome ? 6.0 : 7.5; // single compact Total row
  }
  if (isLastPage) {
    fixedH += isCompactChrome ? 23 : 26; // 3-col PDFSignatureBlock
  }
  fixedH += isCompactChrome ? 4.5 : 7.0; // section gaps & border cushion

  const availableHeightMm = Math.max(48, PRINT_TARGET_PAGE_HEIGHT_MM - fixedH);
  const maxFitRowMm = availableHeightMm / safeCount;

  // Smoothly interpolate preferred height from 7.4mm (at <=12 rows) down toward
  // the 32-row floor, AND always cap against maxFitRowMm so pages never spill.
  const targetAtMaxRowsMm = Math.min(
    PRINT_MAX_EXPANDED_ROW_MM,
    Math.max(PRINT_MIN_COMPACT_ROW_MM, availableHeightMm / PRINT_SINGLE_PAGE_MAX_ROWS)
  );
  const interpolatedMm = lerp(
    PRINT_MAX_EXPANDED_ROW_MM,
    targetAtMaxRowsMm,
    shrinkFactor
  );
  const rawRowMm = Math.min(
    PRINT_MAX_EXPANDED_ROW_MM,
    interpolatedMm,
    maxFitRowMm
  );
  const rowHeightMm = roundTo(
    Math.max(PRINT_MIN_COMPACT_ROW_MM, rawRowMm),
    2
  );

  const footerRowHeightMm = roundTo(
    Math.min(7.2, Math.max(5.0, rowHeightMm * 0.96)),
    2
  );

  return {
    rowHeightMm,
    footerRowHeightMm,
    fontSizePt: roundTo(lerp(8.5, 6.9, shrinkFactor), 2),
    headerFontSizePt: roundTo(lerp(8.2, 6.8, shrinkFactor), 2),
    cellPaddingYPx: roundTo(lerp(3.5, 1.0, shrinkFactor), 1),
    cellPaddingXPx: roundTo(lerp(4.0, 2.0, shrinkFactor), 1),
    headerPaddingYPx: roundTo(lerp(3.5, 1.6, shrinkFactor), 1),
    lineHeight: roundTo(lerp(1.22, 1.06, shrinkFactor), 2),
    sectionGapMm: roundTo(lerp(2.0, 1.0, shrinkFactor), 2),
    shrinkFactor: roundTo(shrinkFactor, 3),
    density,
    isCompactChrome,
    availableHeightMm: roundTo(availableHeightMm, 1),
  };
}

/**
 * Backward-compatible helper returning row + footer heights (in mm).
 */
export function calculateA4RowHeight(input: A4PrintLayoutInput): {
  rowHeightMm: number;
  footerRowHeightMm: number;
} {
  const { rowHeightMm, footerRowHeightMm } = calculateA4PrintLayout(input);
  return { rowHeightMm, footerRowHeightMm };
}

/**
 * Shared CSS custom-property map driving dynamic A4 row density identically
 * on Web preview/print tables and Mobile HTML-to-PDF templates.
 */
export function buildA4PrintCssVars(
  layout: A4PrintLayoutMetrics
): Record<string, string> {
  return {
    "--print-row-h": `${layout.rowHeightMm}mm`,
    "--print-tfoot-h": `${layout.footerRowHeightMm}mm`,
    "--print-row-font": `${layout.fontSizePt}pt`,
    "--print-th-font": `${layout.headerFontSizePt}pt`,
    "--print-row-py": `${layout.cellPaddingYPx}px`,
    "--print-row-px": `${layout.cellPaddingXPx}px`,
    "--print-th-py": `${layout.headerPaddingYPx}px`,
    "--print-row-lh": `${layout.lineHeight}`,
    "--print-section-gap": `${layout.sectionGapMm}mm`,
  };
}

export function buildA4PrintCssVarsString(layout: A4PrintLayoutMetrics): string {
  const vars = buildA4PrintCssVars(layout);
  return Object.entries(vars)
    .map(([k, v]) => `${k}:${v};`)
    .join("");
}

// ─── Header & Supervisor Display Formatters ──────────────────────────────────

/**
 * Formats ONLY city and state name (e.g. "Thane, Maharashtra").
 * Never includes street, district, site name, or pincode.
 */
export function formatReportCityState(
  city?: string | null,
  state?: string | null
): string {
  const cleanCity = (city ?? "").trim();
  const cleanState = (state ?? "").trim();
  if (cleanCity && cleanState) {
    if (cleanCity.toLowerCase() === cleanState.toLowerCase()) {
      return cleanCity;
    }
    return `${cleanCity}, ${cleanState}`;
  }
  return cleanCity || cleanState || "";
}

/**
 * Formats assigned client supervisor full name(s) cleanly for headers/signatures.
 * Never falls back to the exporting admin's name.
 */
export function formatAssignedSupervisorDisplay(
  names: readonly string[] | undefined,
  isLoading: boolean = false
): string {
  if (isLoading && (!names || names.length === 0)) {
    return "Loading…";
  }
  const cleanNames = Array.from(
    new Set((names ?? []).map((n) => n.trim()).filter(Boolean))
  );
  if (cleanNames.length === 0) return "—";
  if (cleanNames.length <= 2) return cleanNames.join(", ");
  return `${cleanNames[0]} +${cleanNames.length - 1}`;
}

// ─── Breakdown Cell Display Model ────────────────────────────────────────────

export type BreakdownCellDisplay =
  | { kind: "zero"; text: "0h" }
  | { kind: "maintenance"; text: string }
  | { kind: "mixed"; maintText: string; bdText: string }
  | { kind: "breakdown"; text: string };

function formatMinutesCompact(m: number): string {
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r > 0 ? `${h}h ${r}m` : `${h}h`;
}

export function formatBreakdownCellModel(
  totalBreakdownHours: number,
  totalMaintenanceMinutes: number
): BreakdownCellDisplay {
  const totalBdMin = Math.round((totalBreakdownHours || 0) * 60);
  const maintMin = Math.max(0, totalMaintenanceMinutes || 0);
  const netBdMin = Math.max(0, totalBdMin - maintMin);

  if (totalBdMin === 0) {
    return { kind: "zero", text: "0h" };
  }
  if (maintMin >= totalBdMin && maintMin > 0) {
    return { kind: "maintenance", text: `MT ${formatMinutesCompact(maintMin)}` };
  }
  if (maintMin > 0 && netBdMin > 0) {
    return {
      kind: "mixed",
      maintText: `MT ${formatMinutesCompact(maintMin)}`,
      bdText: formatMinutesCompact(netBdMin),
    };
  }
  return { kind: "breakdown", text: formatMinutesCompact(totalBdMin) };
}
