import React from 'react';
import { View, StyleSheet } from 'react-native';
import { dashboardGap, useDashboardBreakpoints } from '../../../lib/hooks/useDashboardBreakpoints';

export interface AnalyticsGridItemProps {
  /** Desktop 12-col span (e.g. 3, 4, 5, 6, 7, 8, 12). Defaults to 6. */
  desktopSpan?: 3 | 4 | 5 | 6 | 7 | 8 | 12;
  /** Tablet 2-col span (1 or 2). Defaults to 1. */
  tabletSpan?: 1 | 2;
  children: React.ReactNode;
}

export const AnalyticsGridItem: React.FC<AnalyticsGridItemProps> = ({ children }) => {
  return <>{children}</>;
};

export interface AnalyticsGridProps {
  children: React.ReactNode;
}

export const AnalyticsGrid: React.FC<AnalyticsGridProps> = ({ children }) => {
  const { breakpoint } = useDashboardBreakpoints();
  const gap = dashboardGap(breakpoint);
  const items = React.Children.toArray(children);

  return (
    <View style={[styles.grid, { marginHorizontal: -gap / 2 }]}>
      {items.map((child, idx) => {
        const props = React.isValidElement(child)
          ? (child.props as Partial<AnalyticsGridItemProps>)
          : {};
        const desktopSpan = props.desktopSpan ?? 6;
        const tabletSpan = props.tabletSpan ?? 1;

        let widthPercent:
          | '100%'
          | '50%'
          | '66.6667%'
          | '58.3333%'
          | '41.6667%'
          | '33.3333%'
          | '25%' = '100%';
        if (breakpoint === 'tablet') {
          widthPercent = tabletSpan === 2 ? '100%' : '50%';
        } else if (breakpoint === 'desktop') {
          if (desktopSpan === 12) widthPercent = '100%';
          else if (desktopSpan === 8) widthPercent = '66.6667%';
          else if (desktopSpan === 7) widthPercent = '58.3333%';
          else if (desktopSpan === 6) widthPercent = '50%';
          else if (desktopSpan === 5) widthPercent = '41.6667%';
          else if (desktopSpan === 4) widthPercent = '33.3333%';
          else widthPercent = '25%';
        }

        return (
          <View
            key={idx}
            style={{
              width: widthPercent,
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
