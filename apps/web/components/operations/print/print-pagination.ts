/**
 * Canonical re-export of shared A4 portrait pagination, dynamic shrink/expand
 * density, and breakdown cell-formatting helpers from `@reachinternational/utils`.
 *
 * Single source of truth shared between Web (`apps/web`) and Native Mobile (`apps/mobile`).
 */
export {
  PRINT_SINGLE_PAGE_MAX_ROWS,
  PRINT_FIRST_PAGE_MAX_ROWS,
  PRINT_MIDDLE_PAGE_MAX_ROWS,
  PRINT_LAST_PAGE_MAX_ROWS,
  PRINT_MIN_SHRINK_THRESHOLD_ROWS,
  PRINT_MAX_EXPANDED_ROW_MM,
  PRINT_MIN_COMPACT_ROW_MM,
  PRINT_TARGET_PAGE_HEIGHT_MM,
  chunkRowsForA4Pages,
  paginateSupervisorLogGroups,
  paginateClientMachineGroups,
  calculateA4PrintLayout,
  calculateA4RowHeight,
  formatBreakdownCellModel,
  type PrintDensityTier,
  type PrintableDailyGroup,
  type PaginatedSlice,
  type PrintableMachineInfo,
  type ClientMachineInputGroup,
  type PaginatedClientMachinePage,
  type A4PrintLayoutInput,
  type A4PrintLayoutMetrics,
  type BreakdownCellDisplay,
} from "@reachinternational/utils";
