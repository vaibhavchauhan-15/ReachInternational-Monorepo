import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Skeleton } from '../../ui/Skeleton';
import { useThemeColors } from '../../ui/ThemeProvider';
import { spacingNumeric, radiusNumeric } from '@reachinternational/design-tokens';
import type { DashboardRole } from '@reachinternational/types';
import { OperatorDashboardSkeleton } from '../operator/OperatorDashboardSkeleton';
import { AnalyticsGrid, AnalyticsGridItem } from '../charts';

export interface DashboardSkeletonProps {
  role?: DashboardRole;
  kpiCount?: number;
  showActions?: boolean;
}

export const DashboardSkeleton: React.FC<DashboardSkeletonProps> = ({
  role,
  kpiCount = 6,
}) => {
  const colors = useThemeColors();

  if (role === 'operator') {
    return <OperatorDashboardSkeleton />;
  }

  const isTwoCardCompact = kpiCount <= 2;
  const secondaryCount = isTwoCardCompact ? 0 : Math.max(2, Math.min(kpiCount - 2, 4));

  return (
    <View style={styles.container}>
      {/* Greeting Title */}
      <View style={[styles.header, { borderBottomColor: colors.hairline }]}>
        <Skeleton width={220} height={26} borderRadius={radiusNumeric.sm} />
      </View>

      {/* Eyebrow Label */}
      <Skeleton
        width={180}
        height={12}
        borderRadius={radiusNumeric.sm}
        style={styles.eyebrow}
      />

      {/* Chart Card Bento Skeleton */}
      <AnalyticsGrid>
        <AnalyticsGridItem desktopSpan={isTwoCardCompact ? 6 : 7} tabletSpan={isTwoCardCompact ? 1 : 2}>
          <View
            style={[
              styles.chartCardShell,
              {
                backgroundColor: colors.canvasElevated,
                borderColor: colors.hairline,
              },
            ]}
          >
            <View style={[styles.chartHeader, { borderBottomColor: colors.hairline }]}>
              <Skeleton width={160} height={16} borderRadius={radiusNumeric.xs} />
              <View style={styles.chartControls}>
                <Skeleton width={76} height={28} borderRadius={radiusNumeric.full} />
                <Skeleton width={68} height={24} borderRadius={radiusNumeric.full} />
              </View>
            </View>
            <Skeleton width="100%" height={176} borderRadius={radiusNumeric.sm} />
          </View>
        </AnalyticsGridItem>

        <AnalyticsGridItem desktopSpan={isTwoCardCompact ? 6 : 5} tabletSpan={isTwoCardCompact ? 1 : 2}>
          <View
            style={[
              styles.chartCardShell,
              {
                backgroundColor: colors.canvasElevated,
                borderColor: colors.hairline,
              },
            ]}
          >
            <View style={[styles.chartHeader, { borderBottomColor: colors.hairline }]}>
              <Skeleton width={140} height={16} borderRadius={radiusNumeric.xs} />
              <View style={styles.chartControls}>
                <Skeleton width={76} height={28} borderRadius={radiusNumeric.full} />
                <Skeleton width={56} height={24} borderRadius={radiusNumeric.full} />
              </View>
            </View>
            <Skeleton width="100%" height={176} borderRadius={radiusNumeric.sm} />
          </View>
        </AnalyticsGridItem>

        {Array.from({ length: secondaryCount }).map((_, idx) => (
          <AnalyticsGridItem key={idx} desktopSpan={6} tabletSpan={1}>
            <View
              style={[
                styles.chartCardShell,
                {
                  backgroundColor: colors.canvasElevated,
                  borderColor: colors.hairline,
                },
              ]}
            >
              <View style={[styles.chartHeader, { borderBottomColor: colors.hairline }]}>
                <Skeleton width={150} height={16} borderRadius={radiusNumeric.xs} />
                <View style={styles.chartControls}>
                  <Skeleton width={76} height={28} borderRadius={radiusNumeric.full} />
                  <Skeleton width={60} height={24} borderRadius={radiusNumeric.full} />
                </View>
              </View>
              <Skeleton width="100%" height={176} borderRadius={radiusNumeric.sm} />
            </View>
          </AnalyticsGridItem>
        ))}
      </AnalyticsGrid>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    width: '100%',
    maxWidth: 960,
    alignSelf: 'center',
    padding: spacingNumeric.md,
    gap: spacingNumeric.xs,
  },
  header: {
    paddingBottom: spacingNumeric.sm + 4,
    marginBottom: spacingNumeric.sm,
    marginTop: spacingNumeric.xs,
    borderBottomWidth: 1,
  },
  eyebrow: {
    marginBottom: spacingNumeric.xs,
  },
  chartCardShell: {
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    padding: spacingNumeric.md,
    gap: spacingNumeric.sm,
  },
  chartHeader: {
    gap: spacingNumeric.xs,
    paddingBottom: spacingNumeric.sm,
    borderBottomWidth: 1,
  },
  chartControls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacingNumeric.xs,
  },
});
