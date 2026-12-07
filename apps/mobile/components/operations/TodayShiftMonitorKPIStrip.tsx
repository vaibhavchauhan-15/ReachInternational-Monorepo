/**
 * ReachInternational Mobile — Today's Shift Monitor KPI Strip
 * 100% Web Parity with apps/web/components/operations/TodayShiftMonitorKPIStrip.tsx
 *
 * Implements:
 * - 6-card responsive grid via KPIGrid (2 cols mobile, 3 cols tablet, 6 cols desktop)
 * - Shared labels, keys, order, and toggle rules from @reachinternational/utils
 * - Interactive button controls with minHeight 84px (>= 44px target), haptics, and selected tokens
 * - Fixed-height full-card skeletons matching loaded geometry (CLS 0)
 * - Strict token compliance (zero raw typography properties, dark #171717 cards / #262626 borders)
 * - React.memo + explicit displayName to prevent unrelated tab state re-renders
 */

import React, { useCallback } from 'react';
import { View, StyleSheet, Platform } from 'react-native';
import {
  EMPTY_TODAY_SHIFT_SUMMARY,
  TODAY_SHIFT_KPI_LABELS,
  TODAY_SHIFT_KPI_METRICS,
  resolveNextMonitorStatus,
  type TodayShiftKPIStatus,
  type TodayShiftSummary,
} from '@reachinternational/utils';
import {
  colorsDark,
  colorsLight,
  radiusNumeric,
  spacingNumeric,
} from '@reachinternational/design-tokens';
import { KPIGrid } from '../dashboard/shared/KPIGrid';
import { Text } from '../ui/Text';
import { Skeleton } from '../ui/Skeleton';
import { useTheme } from '../ui/ThemeProvider';
import { Pressable } from '../ui/touch/Pressable';
import {
  Layers,
  UserCheck,
  Clock,
  AlertCircle,
  AlertTriangle,
  Wrench,
} from '../ui/icon';

export type { TodayShiftKPIStatus, TodayShiftSummary };
export { TODAY_SHIFT_KPI_LABELS, TODAY_SHIFT_KPI_METRICS, resolveNextMonitorStatus };

export const TODAY_SHIFT_KPI_CARD_MIN_HEIGHT = 84;

export interface TodayShiftMonitorKPIStripProps {
  summary: TodayShiftSummary;
  activeStatus?: TodayShiftKPIStatus;
  onSelectStatus?: (status: TodayShiftKPIStatus) => void;
  isLoading?: boolean;
}

const KPI_ICONS: Record<
  keyof TodayShiftSummary,
  React.ComponentType<{ size?: number; color?: string }>
> = {
  total: Layers,
  entered: UserCheck,
  pending: Clock,
  unassigned: AlertCircle,
  breakdown: AlertTriangle,
  maintenance: Wrench,
};

interface NativeToneStyle {
  borderColor: string;
  selectedBorderColor: string;
  surfaceColor: string;
  selectedSurfaceColor: string;
  iconColor: string;
  dotColor: string;
  labelColor: string;
  valueColor: string;
}

function resolveToneStyle(key: keyof TodayShiftSummary, isDark: boolean): NativeToneStyle {
  const palette = isDark ? colorsDark : colorsLight;
  const baseSurface = palette.canvasElevated; // #ffffff light | #171717 dark
  const baseBorder = palette.hairline; // #ebebeb light | #262626 dark

  switch (key) {
    case 'total':
      return {
        borderColor: baseBorder,
        selectedBorderColor: isDark ? palette.primary : '#0287c7',
        surfaceColor: baseSurface,
        selectedSurfaceColor: isDark ? palette.canvasElevated : 'rgba(2, 135, 199, 0.06)',
        iconColor: isDark ? palette.primary : '#0287c7',
        dotColor: isDark ? palette.primary : '#0287c7',
        labelColor: isDark ? '#a3a3a3' : palette.body,
        valueColor: palette.ink,
      };
    case 'entered':
      return {
        borderColor: baseBorder,
        selectedBorderColor: colorsLight.success,
        surfaceColor: baseSurface,
        selectedSurfaceColor: isDark ? palette.canvasElevated : 'rgba(16, 185, 129, 0.08)',
        iconColor: colorsLight.success,
        dotColor: colorsLight.success,
        labelColor: isDark ? palette.success : '#047857',
        valueColor: isDark ? colorsLight.success : palette.successDeep,
      };
    case 'pending':
      return {
        borderColor: baseBorder,
        selectedBorderColor: colorsLight.warning,
        surfaceColor: baseSurface,
        selectedSurfaceColor: isDark ? palette.canvasElevated : 'rgba(245, 166, 35, 0.09)',
        iconColor: colorsLight.warning,
        dotColor: colorsLight.warning,
        labelColor: isDark ? palette.warning : palette.warningDeep,
        valueColor: isDark ? colorsLight.warning : palette.warningDeep,
      };
    case 'unassigned':
    case 'breakdown':
      return {
        borderColor: baseBorder,
        selectedBorderColor: colorsLight.error,
        surfaceColor: baseSurface,
        selectedSurfaceColor: isDark ? palette.canvasElevated : 'rgba(238, 0, 0, 0.06)',
        iconColor: isDark ? palette.error : colorsLight.error,
        dotColor: colorsLight.error,
        labelColor: isDark ? palette.error : palette.errorDeep,
        valueColor: isDark ? palette.error : palette.errorDeep,
      };
    case 'maintenance':
      return {
        borderColor: baseBorder,
        selectedBorderColor: colorsLight.info,
        surfaceColor: baseSurface,
        selectedSurfaceColor: isDark ? palette.canvasElevated : 'rgba(59, 130, 246, 0.07)',
        iconColor: isDark ? palette.info : colorsLight.info,
        dotColor: colorsLight.info,
        labelColor: isDark ? palette.info : '#1d4ed8',
        valueColor: isDark ? colorsLight.info : '#1d4ed8',
      };
  }
}

export function TodayShiftMonitorKPISkeleton() {
  const { theme } = useTheme();

  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel="Loading shift monitor metrics"
      testID="shift-kpi-skeleton"
    >
      <KPIGrid columns={6}>
        {TODAY_SHIFT_KPI_METRICS.map((metric) => (
          <View
            key={metric.key}
            testID={`shift-kpi-skeleton-card-${metric.status}`}
            style={[
              styles.kpiCard,
              {
                backgroundColor: theme.colors.canvasElevated,
                borderColor: theme.colors.hairline,
              },
            ]}
          >
            <View style={styles.labelRow}>
              <View style={styles.labelWithIcon}>
                <Skeleton width={14} height={14} variant="circle" />
                <Skeleton width={64} height={12} borderRadius={radiusNumeric.xs} />
              </View>
            </View>
            <View style={styles.valueRow}>
              <Skeleton width={42} height={24} borderRadius={radiusNumeric.xs} />
            </View>
          </View>
        ))}
      </KPIGrid>
    </View>
  );
}

function TodayShiftMonitorKPIStripBase({
  summary = EMPTY_TODAY_SHIFT_SUMMARY,
  activeStatus = 'all',
  onSelectStatus,
  isLoading = false,
}: TodayShiftMonitorKPIStripProps) {
  const { isDark } = useTheme();

  const handleCardPress = useCallback(
    (clickedStatus: TodayShiftKPIStatus) => {
      if (!onSelectStatus) return;
      onSelectStatus(resolveNextMonitorStatus(activeStatus, clickedStatus));
    },
    [activeStatus, onSelectStatus]
  );

  if (isLoading) {
    return <TodayShiftMonitorKPISkeleton />;
  }

  return (
    <View accessible={false} testID="shift-kpi-strip">
      <KPIGrid columns={6}>
        {TODAY_SHIFT_KPI_METRICS.map((metric) => {
          const IconComponent = KPI_ICONS[metric.key];
          const tone = resolveToneStyle(metric.key, isDark);
          const isSelected = activeStatus === metric.status;
          const count = summary[metric.key] ?? 0;

          return (
            <Pressable
              key={metric.key}
              variant="cardSelect"
              haptic="select"
              testID={`shift-kpi-card-${metric.status}`}
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
              accessibilityLabel={`${metric.label}: ${count}`}
              {...(Platform.OS === 'web'
                ? ({
                    'aria-pressed': isSelected,
                    'data-selected': isSelected ? 'true' : 'false',
                  } as Record<string, unknown>)
                : {})}
              onPress={() => handleCardPress(metric.status)}
              style={[
                styles.kpiCard,
                {
                  backgroundColor: isSelected ? tone.selectedSurfaceColor : tone.surfaceColor,
                  borderColor: isSelected ? tone.selectedBorderColor : tone.borderColor,
                  borderWidth: isSelected ? 1.5 : 1,
                },
              ]}
            >
              <View style={styles.labelRow}>
                <View style={styles.labelWithIcon}>
                  <IconComponent size={13} color={tone.iconColor} />
                  <Text
                    variant="caption"
                    weight="medium"
                    numberOfLines={1}
                    style={[styles.labelText, { color: tone.labelColor }]}
                  >
                    {metric.label}
                  </Text>
                </View>
                {isSelected && (
                  <View
                    style={[styles.selectedDot, { backgroundColor: tone.dotColor }]}
                  />
                )}
              </View>
              <View style={styles.valueRow}>
                <Text
                  variant="title"
                  weight="bold"
                  numberOfLines={1}
                  style={[styles.valueText, { color: tone.valueColor }]}
                >
                  {count}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </KPIGrid>
    </View>
  );
}

export const TodayShiftMonitorKPIStrip = React.memo(TodayShiftMonitorKPIStripBase);
TodayShiftMonitorKPIStrip.displayName = 'TodayShiftMonitorKPIStrip';

const styles = StyleSheet.create({
  kpiCard: {
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
    paddingHorizontal: spacingNumeric.sm,
    paddingVertical: spacingNumeric.sm,
    justifyContent: 'space-between',
    minHeight: TODAY_SHIFT_KPI_CARD_MIN_HEIGHT,
    height: TODAY_SHIFT_KPI_CARD_MIN_HEIGHT,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  labelWithIcon: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minWidth: 0,
  },
  labelText: {
    flexShrink: 1,
  },
  selectedDot: {
    width: 6,
    height: 6,
    borderRadius: 9999,
  },
  valueRow: {
    marginTop: spacingNumeric.xs,
  },
  valueText: {
    fontVariant: ['tabular-nums'],
  },
});
