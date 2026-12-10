import React, { useEffect } from 'react';
import { View, StyleSheet } from 'react-native';
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import { Text } from '../../ui/Text';
import { useTheme } from '../../ui/ThemeProvider';
import { spacingNumeric, radiusNumeric } from '@reachinternational/design-tokens';
import type { DashboardSeriesItem, DashboardTimeframe } from '@reachinternational/types';
import { formatChartHours, formatChartNumber } from '@reachinternational/utils';
import {
  getTimeframeEmptyHint,
  resolveChartToneColor,
  useAnalyticsTimeframe,
  useAnimatedChartNumber,
} from './chartTheme';
import { ChartTransition } from './ChartTransition';

const AnimatedFillBar: React.FC<{
  pct: number;
  color: string;
  opacity: number;
  timeframe: DashboardTimeframe;
  delayMs: number;
}> = ({ pct, color, opacity, timeframe, delayMs }) => {
  const widthPct = useSharedValue(0);

  useEffect(() => {
    widthPct.value = 0;
    widthPct.value = withDelay(
      delayMs,
      withTiming(pct, {
        duration: 540,
        easing: Easing.out(Easing.cubic),
        reduceMotion: ReduceMotion.System,
      })
    );
  }, [pct, timeframe, delayMs, widthPct]);

  const animStyle = useAnimatedStyle(() => ({
    width: `${widthPct.value}%`,
  }));

  return (
    <Animated.View
      style={[
        styles.fill,
        {
          backgroundColor: color,
          opacity,
        },
        animStyle,
      ]}
    />
  );
};

const AnimatedRankRowValue: React.FC<{
  value: number;
  isHoursUnit: boolean;
  unit: string;
  timeframe: DashboardTimeframe;
  delayMs: number;
  color: string;
}> = ({ value, isHoursUnit, unit, timeframe, delayMs, color }) => {
  const decimals = isHoursUnit ? (Number.isInteger(value) ? 0 : 1) : 0;
  const animatedVal = useAnimatedChartNumber(value, `${timeframe}-${value}`, {
    decimals,
    durationMs: 540,
    delayMs,
  });
  const formattedVal = isHoursUnit
    ? formatChartHours(animatedVal)
    : `${formatChartNumber(animatedVal, 0)}${unit ? ` ${unit}` : ''}`;

  return (
    <Text
      variant="mono"
      weight="semibold"
      style={[styles.tabularText, { color }]}
    >
      {formattedVal}
    </Text>
  );
};

export interface HorizontalRankBarChartProps {
  items: DashboardSeriesItem[];
  byTimeframe?: Partial<Record<DashboardTimeframe, DashboardSeriesItem[]>>;
  unit?: string;
  secondaryLabel?: string;
}

export const HorizontalRankBarChart: React.FC<HorizontalRankBarChartProps> = ({
  items,
  byTimeframe,
  unit = 'h',
  secondaryLabel,
}) => {
  const { theme } = useTheme();
  const timeframe = useAnalyticsTimeframe();

  const activeItems = byTimeframe?.[timeframe] ?? items;
  const hasAny = activeItems.some((i) => i.value > 0 || (i.secondaryValue ?? 0) > 0);

  if (activeItems.length === 0 || !hasAny) {
    return (
      <ChartTransition transitionKey={timeframe}>
        <View
          style={[
            styles.emptyBox,
            {
              borderColor: theme.colors.hairline,
              backgroundColor: theme.colors.canvas,
            },
          ]}
        >
          <Text variant="caption" weight="medium" style={{ color: theme.colors.body }}>
            No ranking data for {getTimeframeEmptyHint(timeframe)}
          </Text>
          <Text variant="micro" style={{ color: theme.colors.mute }}>
            Top contributors appear once operational activity is logged.
          </Text>
        </View>
      </ChartTransition>
    );
  }

  const maxVal = Math.max(...activeItems.map((i) => i.value), 1);
  const isHoursUnit = unit === 'h' || unit === 'hrs';

  return (
    <ChartTransition transitionKey={timeframe}>
      <View style={styles.list}>
        {activeItems.map((item, idx) => {
          const pct = Math.max((item.value / maxVal) * 100, item.value > 0 ? 6 : 0);
          const barColor = resolveChartToneColor(item.tone, theme.colors);
          const delayMs = idx * 40;

          return (
            <View key={item.key} style={styles.rowBlock}>
              <View style={styles.labelRow}>
                <Text
                  variant="caption"
                  weight="medium"
                  style={[styles.entityLabel, { color: theme.colors.ink }]}
                  numberOfLines={2}
                >
                  {item.label}
                </Text>
                <View style={styles.valueGroup}>
                  {secondaryLabel && item.secondaryValue != null ? (
                    <Text variant="micro" style={{ color: theme.colors.mute }}>
                      {item.secondaryValue} {secondaryLabel} ·
                    </Text>
                  ) : null}
                  <AnimatedRankRowValue
                    value={item.value}
                    isHoursUnit={isHoursUnit}
                    unit={unit}
                    timeframe={timeframe}
                    delayMs={delayMs}
                    color={item.value > 0 ? theme.colors.ink : theme.colors.mute}
                  />
                </View>
              </View>

              <View style={[styles.track, { backgroundColor: theme.colors.hairlineSoft }]}>
                <AnimatedFillBar
                  pct={pct}
                  color={barColor}
                  opacity={item.value > 0 ? 0.92 : 0.35}
                  timeframe={timeframe}
                  delayMs={delayMs}
                />
              </View>
            </View>
          );
        })}
      </View>
    </ChartTransition>
  );
};

const styles = StyleSheet.create({
  list: {
    gap: spacingNumeric.sm,
  },
  rowBlock: {
    gap: 5,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacingNumeric.xs,
  },
  entityLabel: {
    flex: 1,
    minWidth: 0,
  },
  valueGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
  },
  tabularText: {
    fontVariant: ['tabular-nums'],
  },
  track: {
    height: 8,
    width: '100%',
    borderRadius: 4,
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: 4,
  },
  emptyBox: {
    height: 150,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: radiusNumeric.sm,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: spacingNumeric.md,
  },
});
