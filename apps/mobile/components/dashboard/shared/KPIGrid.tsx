import React from 'react';
import { View, StyleSheet } from 'react-native';
import { dashboardGap, useDashboardBreakpoints } from '../../../lib/hooks/useDashboardBreakpoints';

interface KPIGridProps {
  children: React.ReactNode;
  /** Column count authored on the web dashboard; resolved per breakpoint like Tailwind classes. */
  columns?: 2 | 3 | 4 | 5 | 6;
  style?: object;
}

/**
 * KPIGrid — the single KPI layout primitive for every role dashboard.
 *
 * Web parity: `grid-cols-2 sm:grid-cols-3 md:grid-cols-3 lg:grid-cols-5` style classes resolve to
 * the same column counts here through useDashboardBreakpoints, and the web rule
 * `[&>*:last-child:nth-child(odd)]:col-span-2` (a lone last card filling the row) is reproduced
 * for the 5-column layout on phones.
 *
 * Gutters are produced by half-gap padding inside each cell over a negative-margin container, so
 * widths stay exact percentages and the gap never overflows the row (RN percentage widths ignore
 * the flex `gap`).
 */
export const KPIGrid: React.FC<KPIGridProps> = ({ children, columns = 4, style }) => {
  const { breakpoint, columnsFor } = useDashboardBreakpoints();
  const cols = columnsFor(columns);
  const gap = dashboardGap(breakpoint);
  const items = React.Children.toArray(children);
  const fillLoneLastCard = columns === 5 && breakpoint === 'mobile' && items.length % 2 === 1;

  return (
    <View style={[styles.grid, { marginHorizontal: -gap / 2 }, style]}>
      {items.map((child, index) => {
        const isLoneLast = fillLoneLastCard && index === items.length - 1;
        return (
          <View
            key={index}
            style={{
              width: isLoneLast ? '100%' : `${100 / cols}%`,
              paddingHorizontal: gap / 2,
              paddingBottom: gap,
            }}
          >
            {child}
          </View>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    width: '100%',
  },
});
