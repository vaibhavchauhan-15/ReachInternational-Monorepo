import React, { useEffect, useMemo, useState } from 'react';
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
import { Pressable } from '../../ui/touch/Pressable';
import { useThemeColors } from '../../ui/ThemeProvider';
import { spacingNumeric, radiusNumeric } from '@reachinternational/design-tokens';
import type { DashboardSeriesItem, DashboardTimeframe } from '@reachinternational/types';
import {
  allocatePercentagesTo100,
  formatChartHours,
  formatChartNumber,
} from '@reachinternational/utils';
import { haptics } from '../../../lib/haptics';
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
}> = React.memo(({ pct, color, opacity, timeframe, delayMs }) => {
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
});

const AnimatedRankRowValue: React.FC<{
  value: number;
  isHoursUnit: boolean;
  unit: string;
  timeframe: DashboardTimeframe;
  delayMs: number;
  color: string;
}> = React.memo(({ value, isHoursUnit, unit, timeframe, delayMs, color }) => {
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
});

export interface HorizontalRankBarChartProps {
  items: DashboardSeriesItem[];
  byTimeframe?: Partial<Record<DashboardTimeframe, DashboardSeriesItem[]>>;
  unit?: string;
  secondaryLabel?: string;
}

export const HorizontalRankBarChart: React.FC<HorizontalRankBarChartProps> = React.memo(({
  items,
  byTimeframe,
  unit = 'h',
  secondaryLabel,
}) => {
  const colors = useThemeColors();
  const timeframe = useAnalyticsTimeframe();
  const [selectionState, setSelectionState] = useState<{
    index: number;
    timeframe: DashboardTimeframe;
  } | null>(null);

  const activeItems = useMemo(
    () => byTimeframe?.[timeframe] ?? items,
    [byTimeframe, timeframe, items]
  );
  const hasAny = activeItems.some((i) => i.value > 0 || (i.secondaryValue ?? 0) > 0);
  const sharePcts = useMemo(
    () => allocatePercentagesTo100(activeItems.map((i) => i.value), 0),
    [activeItems]
  );

  if (activeItems.length === 0 || !hasAny) {
    return (
      <ChartTransition transitionKey={timeframe}>
        <View
          style={[
            styles.emptyBox,
            {
              borderColor: colors.hairline,
              backgroundColor: colors.canvas,
            },
          ]}
        >
          <Text variant="caption" weight="medium" style={{ color: colors.body }}>
            No ranking data for {getTimeframeEmptyHint(timeframe)}
          </Text>
          <Text variant="micro" style={{ color: colors.mute }}>
            Top contributors appear once operational activity is logged.
          </Text>
        </View>
      </ChartTransition>
    );
  }

  const maxVal = Math.max(...activeItems.map((i) => i.value), 1);
  const isHoursUnit = unit === 'h' || unit === 'hrs';
  const selectedIdx =
    selectionState && selectionState.timeframe === timeframe && selectionState.index < activeItems.length
      ? selectionState.index
      : null;
  const activeItem = selectedIdx !== null ? activeItems[selectedIdx] : null;
  const activePct = selectedIdx !== null ? sharePcts[selectedIdx] ?? 0 : 0;
  const scaleTicks = [0, Math.round(maxVal * 0.5), Math.ceil(maxVal)];

  const formatVal = (val: number) =>
    isHoursUnit ? formatChartHours(val) : `${formatChartNumber(val, 0)}${unit ? ` ${unit}` : ''}`;

  return (
    <ChartTransition transitionKey={timeframe}>
      <View style={styles.list}>
        {activeItem ? (
          <View
            style={[
              styles.readoutPill,
              {
                backgroundColor: colors.hairlineSoft,
                borderColor: colors.primary,
              },
            ]}
          >
            <Text variant="micro" weight="semibold" style={{ color: colors.ink }} numberOfLines={1}>
              {activeItem.label}
            </Text>
            <View style={styles.readoutRight}>
              {secondaryLabel && activeItem.secondaryValue != null ? (
                <Text variant="micro" style={{ color: colors.mute }}>
                  {activeItem.secondaryValue} {secondaryLabel} ·
                </Text>
              ) : null}
              <Text variant="mono" weight="semibold" style={{ color: colors.ink }}>
                {formatVal(activeItem.value)} ({activePct}%)
              </Text>
            </View>
          </View>
        ) : null}

        {activeItems.map((item, idx) => {
          const pct = Math.max((item.value / maxVal) * 100, item.value > 0 ? 6 : 0);
          const barColor = resolveChartToneColor(item.tone, colors);
          const delayMs = idx * 40;
          const isSelected = selectedIdx === idx;
          const isDimmed = selectedIdx !== null && !isSelected;

          return (
            <Pressable
              key={item.key}
              variant="ghost"
              activeOpacity={0.92}
              pressScale={0.99}
              onPress={() => {
                setSelectionState((prev) =>
                  prev && prev.timeframe === timeframe && prev.index === idx
                    ? null
                    : { index: idx, timeframe }
                );
                try {
                  haptics.select();
                } catch {
                  // ignore
                }
              }}
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
              accessibilityLabel={`${item.label}: ${formatVal(item.value)} (${sharePcts[idx] ?? 0}%)`}
              style={[
                styles.rowBlock,
                isSelected && {
                  backgroundColor: colors.hairlineSoft,
                  borderColor: colors.hairline,
                },
                isDimmed && styles.rowDimmed,
              ]}
            >
              <View style={styles.labelRow}>
                <Text
                  variant="caption"
                  weight={isSelected ? 'semibold' : 'medium'}
                  style={[styles.entityLabel, { color: colors.ink }]}
                  numberOfLines={2}
                >
                  {item.label}
                </Text>
                <View style={styles.valueGroup}>
                  {secondaryLabel && item.secondaryValue != null ? (
                    <Text variant="micro" style={{ color: colors.mute }}>
                      {item.secondaryValue} {secondaryLabel} ·
                    </Text>
                  ) : null}
                  <AnimatedRankRowValue
                    value={item.value}
                    isHoursUnit={isHoursUnit}
                    unit={unit}
                    timeframe={timeframe}
                    delayMs={delayMs}
                    color={item.value > 0 ? colors.ink : colors.mute}
                  />
                </View>
              </View>

              <View style={[styles.track, { backgroundColor: colors.hairlineSoft }]}>
                <AnimatedFillBar
                  pct={pct}
                  color={barColor}
                  opacity={item.value > 0 ? 0.92 : 0.35}
                  timeframe={timeframe}
                  delayMs={delayMs}
                />
              </View>
            </Pressable>
          );
        })}

        <View style={styles.scaleRow}>
          {scaleTicks.map((tick, idx) => (
            <Text key={`${tick}-${idx}`} variant="micro" style={[styles.tabularText, { color: colors.mute }]}>
              {isHoursUnit ? formatChartHours(tick) : formatChartNumber(tick, 0)}
            </Text>
          ))}
        </View>
      </View>
    </ChartTransition>
  );
});

const styles = StyleSheet.create({
  list: {
    gap: spacingNumeric.xs + 2,
  },
  readoutPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacingNumeric.xs,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radiusNumeric.sm,
    borderWidth: 1,
  },
  readoutRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
  },
  rowBlock: {
    gap: 5,
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 6,
    paddingVertical: 4,
    borderRadius: radiusNumeric.sm,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  rowDimmed: {
    opacity: 0.45,
  },
  scaleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 6,
    marginTop: 2,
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
