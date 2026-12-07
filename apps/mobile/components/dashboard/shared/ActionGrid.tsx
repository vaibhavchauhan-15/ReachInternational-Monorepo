import React from 'react';
import { View, StyleSheet, Platform } from 'react-native';
import { spacingNumeric } from '@reachinternational/design-tokens';
import { useDashboardBreakpoints } from '../../../lib/hooks/useDashboardBreakpoints';

export interface ActionGridProps {
  children: React.ReactNode;
  /** Columns on tablet/desktop; phones always stack. */
  columns?: 2 | 3;
  style?: object;
}

/**
 * ActionGrid — equal-width action cards on tablet/desktop, stacked touch cards on phones.
 *
 * Replaces the per-role `actionList` / `actionGrid` / `actionGridItem` triple that six dashboards
 * each duplicated, and uses the shared breakpoint hook instead of one useWindowDimensions per card.
 */
export const ActionGrid: React.FC<ActionGridProps> = ({ children, columns = 2, style }) => {
  const { isMobile } = useDashboardBreakpoints();
  const stacked = isMobile;

  return (
    <View style={[stacked ? styles.list : styles.grid, style]}>
      {React.Children.toArray(children).map((child, index) => (
        <View key={index} style={stacked ? styles.stackItem : styles.gridItem}>
          {child}
        </View>
      ))}
    </View>
  );
};

const styles = StyleSheet.create({
  list: {
    flexDirection: 'column',
    gap: spacingNumeric.sm,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacingNumeric.sm,
    width: '100%',
  },
  stackItem: {
    width: '100%',
  },
  gridItem: {
    flexGrow: 1,
    flexBasis: '45%',
    minWidth: 0,
    ...Platform.select({
      web: { height: '100%' },
      default: {},
    }),
  },
});
