import React, { useCallback, useState } from 'react';
import { View, StyleSheet, Platform, type StyleProp, type ViewStyle } from 'react-native';
import { useRouter } from 'expo-router';
import Animated, { FadeIn, ReduceMotion } from 'react-native-reanimated';
import { Card } from '../../ui/Card';
import { Text } from '../../ui/Text';
import { Skeleton } from '../../ui/Skeleton';
import { Button } from '../../ui/Button';
import { Pressable } from '../../ui/touch/Pressable';
import { useThemeColors } from '../../ui/ThemeProvider';
import { AlertTriangle, ArrowUpRight, RotateCcw } from '../../ui/icon';
import { withAlpha } from '../../../lib/theming/tone';
import { spacingNumeric, radiusNumeric } from '@reachinternational/design-tokens';
import type { DashboardChartTone, DashboardTimeframe } from '@reachinternational/types';
import { toHref } from '../../../lib/routing/dashboardRoutes';
import { haptics } from '../../../lib/haptics';
import {
  AnalyticsTimeframeContext,
  resolveChartBadgeTokens,
} from './chartTheme';
import { AnimatedChartText } from './AnimatedChartText';
import { TimeframeDropdown } from './TimeframeDropdown';

export interface AnalyticsKpiBadge {
  label: string;
  value: string | number;
  tone?: DashboardChartTone;
  href?: string;
}

export interface AnalyticsTimeframeKpi {
  value: number | string;
  unit?: string;
  badges?: AnalyticsKpiBadge[];
}

export interface AnalyticsCardProps {
  title: string;
  kpiValue: number | string;
  kpiUnit?: string;
  href?: string;
  badges?: AnalyticsKpiBadge[];
  defaultTimeframe?: DashboardTimeframe;
  timeframe?: DashboardTimeframe;
  onTimeframeChange?: (timeframe: DashboardTimeframe) => void;
  showTimeframeSelector?: boolean;
  kpiByTimeframe?: Partial<Record<DashboardTimeframe, AnalyticsTimeframeKpi>>;
  loading?: boolean;
  empty?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  error?: string | Error | null;
  onRetry?: () => void;
  skeletonHeight?: number;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

export const AnalyticsCard: React.FC<AnalyticsCardProps> = React.memo(({
  title,
  kpiValue,
  kpiUnit,
  href,
  badges,
  defaultTimeframe = 'month',
  timeframe: controlledTimeframe,
  onTimeframeChange,
  showTimeframeSelector,
  kpiByTimeframe,
  loading = false,
  empty = false,
  emptyTitle = 'No records available',
  emptyDescription = 'Analytics populate automatically once activity is logged.',
  error = null,
  onRetry,
  skeletonHeight = 176,
  style,
  children,
}) => {
  const colors = useThemeColors();
  const router = useRouter();
  const [internalTimeframe, setInternalTimeframe] = useState<DashboardTimeframe>(defaultTimeframe);
  const targetRoute = href ? toHref(href) : null;

  const activeTimeframe = controlledTimeframe ?? internalTimeframe;
  const hasTimeframeSelector =
    showTimeframeSelector ?? Boolean(kpiByTimeframe || onTimeframeChange || controlledTimeframe);

  const handleTimeframeChange = useCallback(
    (next: DashboardTimeframe) => {
      if (controlledTimeframe === undefined) {
        setInternalTimeframe(next);
      }
      onTimeframeChange?.(next);
    },
    [controlledTimeframe, onTimeframeChange]
  );

  const activeSlice = kpiByTimeframe?.[activeTimeframe];
  const resolvedKpiValue = activeSlice?.value ?? kpiValue;
  const resolvedKpiUnit = activeSlice?.unit ?? kpiUnit;
  const resolvedBadges = activeSlice?.badges ?? badges;
  const errorMessage =
    error instanceof Error ? error.message : typeof error === 'string' ? error : null;

  const handleOpen = () => {
    if (!targetRoute) return;
    try {
      haptics.tap();
    } catch {
      // ignore
    }
    router.push(targetRoute);
  };

  return (
    <AnalyticsTimeframeContext.Provider value={activeTimeframe}>
      <Card
        className={Platform.OS === 'web' ? 'rounded-2xl border border-border bg-card p-3.5 sm:p-4' : undefined}
        style={[styles.card, { borderColor: colors.hairline }, style]}
      >
        <View style={[styles.headerContainer, { borderBottomColor: colors.hairline }]}>
          <View style={styles.titleBlock}>
            <Text
              variant="subheading"
              weight="semibold"
              style={{ color: colors.ink }}
              numberOfLines={2}
            >
              {title}
            </Text>
          </View>

          <View style={styles.controlsRow}>
            {hasTimeframeSelector ? (
              <TimeframeDropdown
                value={activeTimeframe}
                onChange={handleTimeframeChange}
                ariaLabel={`${title} timeframe`}
              />
            ) : null}

            <View style={styles.kpiRight}>
              <Animated.View
                key={`kpi-${activeTimeframe}-${String(resolvedKpiValue)}`}
                entering={FadeIn.duration(200).reduceMotion(ReduceMotion.System)}
                style={styles.kpiValueGroup}
              >
                <View style={styles.kpiNumberRow}>
                  <AnimatedChartText
                    rawValue={resolvedKpiValue}
                    resetKey={`${activeTimeframe}-${String(resolvedKpiValue)}`}
                    variant="title"
                    weight="bold"
                    style={[styles.kpiNumber, { color: colors.ink }]}
                  />
                  {resolvedKpiUnit ? (
                    <Text variant="title" weight="semibold" style={{ color: colors.body }}>
                      {resolvedKpiUnit}
                    </Text>
                  ) : null}
                </View>
              </Animated.View>

              {targetRoute ? (
                <Pressable
                  variant="ghost"
                  onPress={handleOpen}
                  accessibilityRole="button"
                  accessibilityLabel={`Open ${title}`}
                  style={[
                    styles.openBtn,
                    {
                      borderColor: colors.hairline,
                      backgroundColor: colors.canvas,
                    },
                  ]}
                >
                  <ArrowUpRight size={15} color={colors.mute} />
                </Pressable>
              ) : null}
            </View>
          </View>
        </View>

        {resolvedBadges && resolvedBadges.length > 0 ? (
          <View style={styles.badgesRow}>
            {resolvedBadges.map((badge, idx) => {
              const tone = resolveChartBadgeTokens(badge.tone ?? 'neutral', colors);
              const badgeRoute = badge.href ? toHref(badge.href) : null;
              const inner = (
                <View
                  style={[
                    styles.badgePill,
                    {
                      backgroundColor: tone.bg,
                      borderColor: tone.border,
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.badgeDot,
                      { backgroundColor: tone.fg },
                    ]}
                  />
                  <Text variant="micro" weight="medium" style={{ color: colors.ink }}>
                    {badge.label}
                  </Text>
                  <Text
                    variant="micro"
                    weight="bold"
                    style={[styles.tabularText, { color: tone.fg }]}
                  >
                    {badge.value}
                  </Text>
                </View>
              );

              return badgeRoute ? (
                <Pressable
                  key={`${badge.label}-${idx}`}
                  variant="ghost"
                  hitSlopToMin48
                  onPress={() => router.push(badgeRoute)}
                  accessibilityRole="button"
                  style={styles.badgePressable}
                >
                  {inner}
                </Pressable>
              ) : (
                <View key={`${badge.label}-${idx}`} style={styles.badgeWrapper}>
                  {inner}
                </View>
              );
            })}
          </View>
        ) : null}

        <View style={styles.chartBody}>
          {loading ? (
            <Skeleton width="100%" height={skeletonHeight} borderRadius={radiusNumeric.sm} />
          ) : errorMessage ? (
            <View
              style={[
                styles.stateBox,
                {
                  minHeight: skeletonHeight,
                  borderColor: withAlpha(colors.error, 0.25),
                  backgroundColor: withAlpha(colors.error, 0.05),
                },
              ]}
            >
              <AlertTriangle size={18} color={colors.error} />
              <Text variant="caption" weight="semibold" style={{ color: colors.ink }}>
                Unable to render {title}
              </Text>
              <Text variant="micro" style={[styles.stateMsg, { color: colors.body }]}>
                {errorMessage}
              </Text>
              {onRetry ? (
                <Button
                  variant="outline"
                  size="sm"
                  onPress={onRetry}
                  label="Retry"
                  leftIcon={<RotateCcw size={13} color={colors.ink} />}
                />
              ) : null}
            </View>
          ) : empty ? (
            <View
              style={[
                styles.emptyBox,
                {
                  minHeight: skeletonHeight,
                  borderColor: colors.hairline,
                  backgroundColor: colors.canvas,
                },
              ]}
            >
              <Text variant="caption" weight="medium" style={{ color: colors.ink }}>
                {emptyTitle}
              </Text>
              <Text variant="micro" style={[styles.stateMsg, { color: colors.body }]}>
                {emptyDescription}
              </Text>
            </View>
          ) : (
            children
          )}
        </View>
      </Card>
    </AnalyticsTimeframeContext.Provider>
  );
});

const styles = StyleSheet.create({
  card: {
    borderRadius: radiusNumeric.md,
    padding: spacingNumeric.md,
    ...Platform.select({
      web: { height: '100%' },
      default: {},
    }),
  },
  headerContainer: {
    flexDirection: 'column',
    gap: spacingNumeric.xs,
    paddingBottom: spacingNumeric.sm,
    borderBottomWidth: 1,
  },
  titleBlock: {
    width: '100%',
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacingNumeric.xs,
    flexWrap: 'wrap',
  },
  kpiRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacingNumeric.xs,
    marginLeft: 'auto',
    flexShrink: 0,
  },
  kpiValueGroup: {
    alignItems: 'flex-end',
  },
  kpiNumberRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
  },
  kpiNumber: {
    fontVariant: ['tabular-nums'],
  },
  openBtn: {
    width: 44,
    height: 44,
    minWidth: 44,
    minHeight: 44,
    borderRadius: radiusNumeric.sm,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: -4,
  },
  badgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    paddingTop: spacingNumeric.sm,
  },
  badgeWrapper: {
    alignSelf: 'flex-start',
  },
  badgePressable: {
    alignSelf: 'flex-start',
    borderRadius: radiusNumeric.sm,
  },
  badgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 28,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radiusNumeric.sm,
    borderWidth: 1,
  },
  badgeDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    flexShrink: 0,
  },
  tabularText: {
    fontVariant: ['tabular-nums'],
  },
  chartBody: {
    paddingTop: spacingNumeric.sm,
  },
  stateBox: {
    borderWidth: 1,
    borderRadius: radiusNumeric.sm,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacingNumeric.md,
    paddingVertical: spacingNumeric.md,
    gap: spacingNumeric.xs,
  },
  emptyBox: {
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: radiusNumeric.sm,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacingNumeric.md,
    paddingVertical: spacingNumeric.md,
    gap: 4,
  },
  stateMsg: {
    textAlign: 'center',
  },
});
