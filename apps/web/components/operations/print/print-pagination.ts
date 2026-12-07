/**
 * Pure A4 pagination & layout helpers for operational log print reports.
 *
 * Extracted from `PrintableSupervisorLogsModal.tsx` so pagination over large
 * datasets (e.g. 500+ rows) is deterministic and directly unit-tested in Node.
 */

export const PRINT_FIRST_PAGE_MAX_ROWS = 22;
export const PRINT_MIDDLE_PAGE_MAX_ROWS = 26;
export const PRINT_LAST_PAGE_MAX_ROWS = 21;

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

/**
 * Slices a sequence of daily groups across fixed-budget A4 pages so every page
 * leaves room for the repeated header + filter summary + table header, and the
 * final page always preserves space for totals + signature block without
 * clipping or spilling onto orphan trailing pages.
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
  if (items.length <= Math.min(firstPageMax, lastPageMax)) {
    return [items.slice()];
  }

  const pages: T[][] = [];
  let offset = 0;

  while (offset < items.length) {
    const isFirst = pages.length === 0;
    const remaining = items.length - offset;
    const maxForThisPage = isFirst ? firstPageMax : middlePageMax;

    // If remaining rows fit comfortably along with the signature block, finish on this page.
    if (remaining <= Math.min(maxForThisPage, lastPageMax)) {
      pages.push(items.slice(offset));
      break;
    }

    // If taking a full middle/first batch leaves > 0 rows, take up to maxForThisPage.
    // Even if remaining <= maxForThisPage but > lastPageMax, reserve at least 1 row
    // (or split cleanly) so the final signature page always fits cleanly on A4.
    const take =
      remaining <= maxForThisPage
        ? Math.max(1, lastPageMax - 1)
        : maxForThisPage;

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

/**
 * Calculates optimal row height (in mm) for an A4 portrait page so rows stay
 * readable without overflowing vertically across page breaks.
 */
export function calculateA4RowHeight({
  rowCount,
  isFirstPage,
  isLastPage,
  hasKpiStrip = false,
  hasMachineBanner = false,
  hasTfoot = false,
}: {
  rowCount: number;
  isFirstPage: boolean;
  isLastPage: boolean;
  hasKpiStrip?: boolean;
  hasMachineBanner?: boolean;
  hasTfoot?: boolean;
}): { rowHeightMm: number; footerRowHeightMm: number } {
  const TARGET_PAGE_H_MM = 274;

  let fixedH = 10; // Filter summary + page footer margin budget
  if (isFirstPage) {
    fixedH += 34; // Full PDFReportHeader
    if (hasKpiStrip) fixedH += 11; // PDFKPIStrip
  } else {
    fixedH += 14; // Repeated compact report header + filter summary
  }
  if (hasMachineBanner) {
    fixedH += 9;
  }
  fixedH += 8; // thead
  if (hasTfoot) {
    fixedH += 9;
  }
  if (isLastPage) {
    fixedH += 28; // 3-col PDFSignatureBlock
  }

  const availableHeightMm = Math.max(48, TARGET_PAGE_H_MM - fixedH);
  const count = Math.max(1, rowCount);
  const rawRowH = availableHeightMm / count;

  const MIN_ROW_MM = 5.6;
  const MAX_ROW_MM = 9.0;

  const rowHeightMm = Math.min(MAX_ROW_MM, Math.max(MIN_ROW_MM, rawRowH));
  const footerRowHeightMm = Math.min(8.5, Math.max(5.5, rowHeightMm * 0.9));

  return {
    rowHeightMm: Math.round(rowHeightMm * 10) / 10,
    footerRowHeightMm: Math.round(footerRowHeightMm * 10) / 10,
  };
}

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
