import React, { useState } from 'react';
import { View, StyleSheet, Platform, type StyleProp, type ViewStyle } from 'react-native';
import { useRouter } from 'expo-router';
import Animated, { FadeIn, ReduceMotion } from 'react-native-reanimated';
import { Card } from '../../ui/Card';
import { Text } from '../../ui/Text';
import { Pressable } from '../../ui/touch/Pressable';
import { useTheme } from '../../ui/ThemeProvider';
import { ArrowUpRight } from '../../ui/icon';
import { spacingNumeric, radiusNumeric } from '@reachinternational/design-tokens';
import type { DashboardChartTone, DashboardTimeframe } from '@reachinternational/types';
import { formatChartHours, formatChartNumber, parseAnimatedMetric } from '@reachinternational/utils';
import { toHref } from '../../../lib/routing/dashboardRoutes';
import { haptics } from '../../../lib/haptics';
import {
  AnalyticsTimeframeContext,
  resolveChartBadgeTokens,
  useAnimatedChartNumber,
} from './chartTheme';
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
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

export const AnalyticsCard: React.FC<AnalyticsCardProps> = ({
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
  style,
  children,
}) => {
  const { theme } = useTheme();
  const router = useRouter();
  const [internalTimeframe, setInternalTimeframe] = useState<DashboardTimeframe>(defaultTimeframe);
  const targetRoute = href ? toHref(href) : null;

  const activeTimeframe = controlledTimeframe ?? internalTimeframe;
  const hasTimeframeSelector =
    showTimeframeSelector ?? Boolean(kpiByTimeframe || onTimeframeChange || controlledTimeframe);

  const handleTimeframeChange = (next: DashboardTimeframe) => {
    if (controlledTimeframe === undefined) {
      setInternalTimeframe(next);
    }
    onTimeframeChange?.(next);
  };

  const activeSlice = kpiByTimeframe?.[activeTimeframe];
  const resolvedKpiValue = activeSlice?.value ?? kpiValue;
  const resolvedKpiUnit = activeSlice?.unit ?? kpiUnit;
  const resolvedBadges = activeSlice?.badges ?? badges;
  const parsedMetric = parseAnimatedMetric(resolvedKpiValue);
  const animatedNumeric = useAnimatedChartNumber(
    parsedMetric?.numericValue ?? 0,
    `${activeTimeframe}-${String(resolvedKpiValue)}`,
    { decimals: parsedMetric?.decimals ?? 0, durationMs: 540 }
  );

  const displayKpiValue = parsedMetric
    ? parsedMetric.isHours
      ? formatChartHours(animatedNumeric)
      : `${formatChartNumber(animatedNumeric, parsedMetric.decimals)}${parsedMetric.suffix}`
    : resolvedKpiValue;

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
        className="rounded-2xl border border-border bg-card p-3.5 sm:p-4"
        style={[styles.card, { borderColor: theme.colors.hairline }, style]}
      >
        <View style={[styles.headerContainer, { borderBottomColor: theme.colors.hairline }]}>
          <View style={styles.titleBlock}>
            <Text
              variant="subheading"
              weight="semibold"
              style={{ color: theme.colors.ink }}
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
                  <Text
                    variant="title"
                    weight="bold"
                    style={[styles.kpiNumber, { color: theme.colors.ink }]}
                  >
                    {displayKpiValue}
                  </Text>
                  {resolvedKpiUnit ? (
                    <Text variant="title" weight="semibold" style={{ color: theme.colors.body }}>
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
                      borderColor: theme.colors.hairline,
                      backgroundColor: theme.colors.canvas,
                    },
                  ]}
                >
                  <ArrowUpRight size={15} color={theme.colors.mute} />
                </Pressable>
              ) : null}
            </View>
          </View>
        </View>

        {resolvedBadges && resolvedBadges.length > 0 ? (
          <View style={styles.badgesRow}>
            {resolvedBadges.map((badge, idx) => {
              const tone = resolveChartBadgeTokens(badge.tone ?? 'neutral', theme.colors);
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
                  <Text variant="micro" style={{ color: theme.colors.mute }}>
                    {badge.label}
                  </Text>
                  <Text
                    variant="micro"
                    weight="semibold"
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
                  onPress={() => router.push(badgeRoute)}
                  accessibilityRole="button"
                >
                  {inner}
                </Pressable>
              ) : (
                <View key={`${badge.label}-${idx}`}>{inner}</View>
              );
            })}
          </View>
        ) : null}

        <View style={styles.chartBody}>{children}</View>
      </Card>
    </AnalyticsTimeframeContext.Provider>
  );
};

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
    gap: 6,
    paddingTop: spacingNumeric.xs + 2,
  },
  badgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radiusNumeric.sm,
    borderWidth: 1,
  },
  tabularText: {
    fontVariant: ['tabular-nums'],
  },
  chartBody: {
    paddingTop: spacingNumeric.sm,
  },
});
