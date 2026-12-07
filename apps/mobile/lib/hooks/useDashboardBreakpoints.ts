/**
 * Dashboard breakpoints.
 *
 * Mirrors the web dashboard's Tailwind breakpoints (sm 640, md 768, lg 1024) so every grid,
 * skeleton and label in the native dashboard resolves to the same column count the web page
 * renders at the same width. One subscription serves the whole tree instead of one
 * useWindowDimensions per card.
 */
import { useWindowDimensions } from 'react-native';

export type DashboardBreakpoint = 'mobile' | 'tablet' | 'desktop';

export interface DashboardBreakpoints {
  width: number;
  breakpoint: DashboardBreakpoint;
  isMobile: boolean;
  isTablet: boolean;
  isDesktop: boolean;
  /** Column count for a KPI grid authored with `columns` on the web dashboard. */
  columnsFor: (columns: 2 | 3 | 4 | 5 | 6) => number;
}

/** Web parity: grid-cols-* classes per breakpoint. */
const COLUMN_MAP: Record<2 | 3 | 4 | 5 | 6, Record<DashboardBreakpoint, number>> = {
  2: { mobile: 1, tablet: 2, desktop: 2 },
  3: { mobile: 1, tablet: 3, desktop: 3 },
  4: { mobile: 2, tablet: 4, desktop: 4 },
  5: { mobile: 2, tablet: 3, desktop: 5 },
  6: { mobile: 2, tablet: 3, desktop: 6 },
};

const GAP_BY_BREAKPOINT: Record<DashboardBreakpoint, number> = {
  mobile: 12,
  tablet: 14,
  desktop: 16,
};

export function useDashboardBreakpoints(): DashboardBreakpoints {
  const { width } = useWindowDimensions();
  const breakpoint: DashboardBreakpoint =
    width >= 1024 ? 'desktop' : width > 640 ? 'tablet' : 'mobile';

  return {
    width,
    breakpoint,
    isMobile: breakpoint === 'mobile',
    isTablet: breakpoint === 'tablet',
    isDesktop: breakpoint === 'desktop',
    columnsFor: (columns) => COLUMN_MAP[columns][breakpoint],
  };
}

export function dashboardGap(breakpoint: DashboardBreakpoint): number {
  return GAP_BY_BREAKPOINT[breakpoint];
}
