import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Skeleton } from '../../ui/Skeleton';
import { useThemeColors } from '../../ui/ThemeProvider';
import { radiusNumeric, spacingNumeric } from '@reachinternational/design-tokens';
import { useDashboardBreakpoints } from '../../../lib/hooks/useDashboardBreakpoints';
import { AnalyticsGrid, AnalyticsGridItem } from '../charts';

export interface OperatorDashboardSkeletonProps {
  animate?: boolean;
}

export const OperatorDashboardSkeleton: React.FC<OperatorDashboardSkeletonProps> = ({
  animate = true,
}) => {
  const colors = useThemeColors();
  const { isMobile } = useDashboardBreakpoints();
  const isTabletOrDesktop = !isMobile;

  return (
    <View style={styles.container}>
      {/* 1. Greeting Header */}
      <View style={[styles.greetingHeader, { borderBottomColor: colors.hairline }]}>
        <Skeleton width={230} height={26} borderRadius={radiusNumeric.sm} animate={animate} />
      </View>

      {/* 2. Today's Assigned Shifts Single Card Skeleton */}
      <View style={styles.section}>
        <Skeleton
          width={190}
          height={12}
          borderRadius={radiusNumeric.xs}
          animate={animate}
          style={styles.eyebrowMargin}
        />

        <View
          style={[
            styles.unifiedCardShell,
            {
              backgroundColor: colors.canvasElevated,
              borderColor: colors.hairline,
            },
          ]}
        >
          <View style={isTabletOrDesktop ? styles.shiftRowTablet : styles.shiftRowMobile}>
            <View style={styles.shiftRowInfo}>
              <View style={styles.shiftBadgeRow}>
                <Skeleton width={68} height={22} borderRadius={radiusNumeric.sm} animate={animate} />
                <Skeleton width={90} height={22} borderRadius={9999} animate={animate} />
              </View>
              <Skeleton width={165} height={14} borderRadius={radiusNumeric.xs} animate={animate} />
            </View>
            <Skeleton
              width={isTabletOrDesktop ? 132 : '100%'}
              height={44}
              borderRadius={radiusNumeric.md}
              animate={animate}
            />
          </View>
        </View>
      </View>

      {/* 3. Personal Shift & Attendance Analytics Skeleton */}
      <View style={styles.section}>
        <Skeleton
          width={210}
          height={12}
          borderRadius={radiusNumeric.xs}
          animate={animate}
          style={styles.eyebrowMargin}
        />
        <AnalyticsGrid>
          <AnalyticsGridItem desktopSpan={7} tabletSpan={2}>
            <Skeleton width="100%" height={224} borderRadius={radiusNumeric.md} animate={animate} />
          </AnalyticsGridItem>
          <AnalyticsGridItem desktopSpan={5} tabletSpan={1}>
            <Skeleton width="100%" height={224} borderRadius={radiusNumeric.md} animate={animate} />
          </AnalyticsGridItem>
          <AnalyticsGridItem desktopSpan={4} tabletSpan={1}>
            <Skeleton width="100%" height={224} borderRadius={radiusNumeric.md} animate={animate} />
          </AnalyticsGridItem>
          <AnalyticsGridItem desktopSpan={4} tabletSpan={1}>
            <Skeleton width="100%" height={224} borderRadius={radiusNumeric.md} animate={animate} />
          </AnalyticsGridItem>
          <AnalyticsGridItem desktopSpan={4} tabletSpan={1}>
            <Skeleton width="100%" height={224} borderRadius={radiusNumeric.md} animate={animate} />
          </AnalyticsGridItem>
        </AnalyticsGrid>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    gap: spacingNumeric.md,
  },
  greetingHeader: {
    paddingBottom: spacingNumeric.sm + 4,
    marginBottom: spacingNumeric.xs,
    borderBottomWidth: 1,
  },
  section: {
    gap: spacingNumeric.xs,
  },
  eyebrowMargin: {
    marginBottom: 4,
  },
  unifiedCardShell: {
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    minHeight: 112,
    overflow: 'hidden',
    justifyContent: 'center',
  },
  shiftRowMobile: {
    padding: spacingNumeric.md,
    flexDirection: 'column',
    gap: spacingNumeric.sm,
  },
  shiftRowTablet: {
    paddingHorizontal: spacingNumeric.md + 2,
    paddingVertical: spacingNumeric.sm + 4,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacingNumeric.md,
  },
  shiftRowInfo: {
    flex: 1,
    gap: spacingNumeric.xs,
  },
  shiftBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacingNumeric.xs,
  },
});
