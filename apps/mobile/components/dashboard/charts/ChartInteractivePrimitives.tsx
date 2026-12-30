import React from 'react';
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import {
  INTERACTIVE_MOTION,
  INTERACTIVE_RADII,
} from '@reachinternational/design-tokens';
import type { DashboardChartTone } from '@reachinternational/types';
import { Text } from '../../ui/Text';
import { Pressable } from '../../ui/touch/Pressable';
import { useThemeColors } from '../../ui/ThemeProvider';
import { ArrowUpRight } from '../../ui/icon';
import { resolveChartBadgeTokens } from './chartTheme';

/**
 * Shared interactive web-hover polish for native-web parity (compositor-safe,
 * zero effect on iOS/Android). Mirrors globals.css `.surface-interactive-*`.
 */
export const MOBILE_CHART_PILL_WEB_STYLE: ViewStyle = Platform.select({
  web: {
    transitionProperty: 'transform, opacity, background-color, border-color',
    transitionDuration: `${INTERACTIVE_MOTION.pressOutMs}ms`,
  } as ViewStyle,
  default: {},
});

export interface ChartMetricPillProps {
  label: string;
  value: string | number;
  tone?: DashboardChartTone;
  onPress?: () => void;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * Canonical KPI context pill shared across all Mobile AnalyticsCard headers.
 * Matches Web `ChartMetricPill` (full capsule radius, dot indicator, tabular value,
 * uniform press/hover feedback, and 48dp hitSlop when interactive).
 */
export const ChartMetricPill: React.FC<ChartMetricPillProps> = React.memo(({
  label,
  value,
  tone = 'neutral',
  onPress,
  accessibilityLabel,
  style,
}) => {
  const colors = useThemeColors();
  const tokens = resolveChartBadgeTokens(tone, colors);

  const pill = (
    <View
      style={[
        styles.metricPill,
        {
          backgroundColor: tokens.bg,
          borderColor: tokens.border,
        },
        style,
      ]}
    >
      <View style={[styles.metricDot, { backgroundColor: tokens.fg }]} />
      <Text variant="micro" weight="medium" style={{ color: colors.ink }}>
        {label}
      </Text>
      <Text variant="micro" weight="bold" style={[styles.tabularText, { color: tokens.fg }]}>
        {value}
      </Text>
    </View>
  );

  if (onPress) {
    return (
      <Pressable
        variant="chip"
        haptic="select"
        hitSlopToMin48
        pressScale={INTERACTIVE_MOTION.pressScalePill}
        activeOpacity={INTERACTIVE_MOTION.pressOpacity}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? `${label}: ${value}`}
        style={[styles.metricPressable, MOBILE_CHART_PILL_WEB_STYLE]}
      >
        {pill}
      </Pressable>
    );
  }

  return <View style={styles.metricWrapper}>{pill}</View>;
});

export interface ChartActionButtonProps {
  onPress: () => void;
  accessibilityLabel: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * Canonical circular drill-down icon button shown in Mobile AnalyticsCard headers.
 * Matches Web `ChartActionLink` (full capsule radius, 44dp minimum native touch target,
 * crisp press scale & opacity feedback).
 */
export const ChartActionButton: React.FC<ChartActionButtonProps> = React.memo(({
  onPress,
  accessibilityLabel,
  style,
}) => {
  const colors = useThemeColors();

  return (
    <Pressable
      variant="iconButton"
      haptic="tap"
      pressScale={INTERACTIVE_MOTION.pressScalePill}
      activeOpacity={INTERACTIVE_MOTION.pressOpacity}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={[
        styles.actionBtn,
        MOBILE_CHART_PILL_WEB_STYLE,
        {
          borderColor: colors.hairline,
          backgroundColor: colors.canvas,
        },
        style,
      ]}
    >
      <ArrowUpRight size={15} color={colors.body} />
    </Pressable>
  );
});

const styles = StyleSheet.create({
  metricWrapper: {
    alignSelf: 'flex-start',
  },
  metricPressable: {
    alignSelf: 'flex-start',
    borderRadius: INTERACTIVE_RADII.pill,
  },
  metricPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 28,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: INTERACTIVE_RADII.pill,
    borderWidth: 1,
  },
  metricDot: {
    width: 6,
    height: 6,
    borderRadius: INTERACTIVE_RADII.pill,
    flexShrink: 0,
  },
  tabularText: {
    fontVariant: ['tabular-nums'],
  },
  actionBtn: {
    width: 44,
    height: 44,
    minWidth: 44,
    minHeight: 44,
    borderRadius: INTERACTIVE_RADII.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: -4,
  },
});
