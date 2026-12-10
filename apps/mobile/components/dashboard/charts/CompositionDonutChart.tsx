import React, { useEffect, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import Svg, { Circle, G } from 'react-native-svg';
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedProps,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { Text } from '../../ui/Text';
import { Pressable } from '../../ui/touch/Pressable';
import { useTheme } from '../../ui/ThemeProvider';
import { spacingNumeric, radiusNumeric } from '@reachinternational/design-tokens';
import type { DashboardSeriesItem, DashboardTimeframe } from '@reachinternational/types';
import { allocatePercentagesTo100, formatChartNumber } from '@reachinternational/utils';
import {
  getTimeframeEmptyHint,
  resolveChartToneColor,
  useAnalyticsTimeframe,
  useAnimatedChartNumber,
} from './chartTheme';
import { useDashboardBreakpoints } from '../../../lib/hooks/useDashboardBreakpoints';
import { haptics } from '../../../lib/haptics';
import { ChartTransition } from './ChartTransition';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

const AnimatedSegmentCircle: React.FC<{
  cx: number;
  cy: number;
  r: number;
  stroke: string;
  strokeWidth: number;
  targetSegLen: number;
  circumference: number;
  dashOffset: number;
  opacity: number;
  progress: SharedValue<number>;
}> = ({
  cx,
  cy,
  r,
  stroke,
  strokeWidth,
  targetSegLen,
  circumference,
  dashOffset,
  opacity,
  progress,
}) => {
  const animatedProps = useAnimatedProps(() => {
    'worklet';
    const len = targetSegLen * progress.value;
    return {
      strokeDasharray: `${len} ${circumference}`,
      strokeDashoffset: dashOffset * progress.value,
    };
  });

  return (
    <AnimatedCircle
      cx={cx}
      cy={cy}
      r={r}
      fill="none"
      stroke={stroke}
      strokeWidth={strokeWidth}
      strokeLinecap="butt"
      opacity={opacity}
      animatedProps={animatedProps}
    />
  );
};

export interface CompositionDonutChartProps {
  items: DashboardSeriesItem[];
  byTimeframe?: Partial<Record<DashboardTimeframe, DashboardSeriesItem[]>>;
  centerValue?: string | number;
  centerByTimeframe?: Partial<Record<DashboardTimeframe, string | number>>;
  centerLabel?: string;
  size?: number;
}

export const CompositionDonutChart: React.FC<CompositionDonutChartProps> = ({
  items,
  byTimeframe,
  centerValue,
  centerByTimeframe,
  centerLabel = 'TOTAL',
  size = 136,
}) => {
  const { theme } = useTheme();
  const { isMobile } = useDashboardBreakpoints();
  const timeframe = useAnalyticsTimeframe();
  const sweepProgress = useSharedValue(0);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);

  const activeItems = byTimeframe?.[timeframe] ?? items;
  const total = activeItems.reduce((sum, item) => sum + item.value, 0);
  const percentages = allocatePercentagesTo100(activeItems.map((i) => i.value), 0);
  const nonZero = activeItems
    .map((item, idx) => ({ ...item, itemIndex: idx }))
    .filter((item) => item.value > 0);
  const resolvedCenter = centerByTimeframe?.[timeframe] ?? (byTimeframe ? total : centerValue ?? total);
  const animatedCenter = useAnimatedChartNumber(
    typeof resolvedCenter === 'number' ? resolvedCenter : 0,
    `${timeframe}-${String(resolvedCenter)}`,
    { durationMs: 540 }
  );

  useEffect(() => {
    setSelectedIdx(null);
    sweepProgress.value = 0;
    sweepProgress.value = withTiming(1, {
      duration: 540,
      easing: Easing.out(Easing.cubic),
      reduceMotion: ReduceMotion.System,
    });
  }, [timeframe, total, sweepProgress]);

  if (total === 0 || nonZero.length === 0) {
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
            No distribution records for {getTimeframeEmptyHint(timeframe)}
          </Text>
          <Text variant="micro" style={{ color: theme.colors.mute }}>
            Breakdown slices populate as records become active.
          </Text>
        </View>
      </ChartTransition>
    );
  }

  const activeItem = selectedIdx !== null && selectedIdx < activeItems.length ? activeItems[selectedIdx] : null;
  const activePct = selectedIdx !== null ? percentages[selectedIdx] ?? 0 : 0;

  const strokeWidth = 18;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const gapAngle = nonZero.length > 1 ? 2.5 : 0;
  let cumulativeRatio = 0;

  return (
    <ChartTransition transitionKey={timeframe}>
      <View style={[styles.container, !isMobile && styles.containerRow]}>
        <View style={[styles.ringWrapper, { width: size, height: size }]}>
          <Svg width={size} height={size}>
            <G rotation={-90} origin={`${size / 2}, ${size / 2}`}>
              <Circle
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="none"
                stroke={theme.colors.hairlineSoft}
                strokeWidth={strokeWidth}
              />
              {nonZero.map((item) => {
                const ratio = item.value / total;
                const segLen = Math.max(ratio * circumference - gapAngle, 2);
                const dashOffset = -cumulativeRatio * circumference;
                cumulativeRatio += ratio;
                const isSelected = selectedIdx === item.itemIndex;
                const opacity = selectedIdx === null || isSelected ? 1 : 0.35;
                return (
                  <AnimatedSegmentCircle
                    key={item.key}
                    cx={size / 2}
                    cy={size / 2}
                    r={radius}
                    stroke={resolveChartToneColor(item.tone, theme.colors)}
                    strokeWidth={isSelected ? strokeWidth + 2 : strokeWidth}
                    targetSegLen={segLen}
                    circumference={circumference}
                    dashOffset={dashOffset}
                    opacity={opacity}
                    progress={sweepProgress}
                  />
                );
              })}
            </G>
          </Svg>

          <View style={styles.centerOverlay}>
            <Text variant="title" weight="bold" style={[styles.centerValue, { color: theme.colors.ink }]}>
              {activeItem
                ? formatChartNumber(activeItem.value, 0)
                : typeof resolvedCenter === 'number'
                ? formatChartNumber(animatedCenter, 0)
                : resolvedCenter}
            </Text>
            <Text variant="micro" style={[styles.centerLabel, { color: theme.colors.mute }]}>
              {activeItem ? `${activePct}%` : centerLabel}
            </Text>
          </View>
        </View>

        <View style={styles.legendList}>
          {activeItems.map((item, idx) => {
            const pct = percentages[idx] ?? 0;
            const isSelected = selectedIdx === idx;
            return (
              <Pressable
                key={item.key}
                variant="ghost"
                onPress={() => {
                  setSelectedIdx((prev) => (prev === idx ? null : idx));
                  try {
                    haptics.tap();
                  } catch {
                    // ignore
                  }
                }}
                accessibilityRole="button"
                accessibilityState={{ selected: isSelected }}
                accessibilityLabel={`${item.label}: ${item.value} (${pct}%)`}
                style={[
                  styles.legendRow,
                  isSelected && {
                    backgroundColor: theme.colors.hairlineSoft,
                    borderColor: theme.colors.hairline,
                  },
                ]}
              >
                <View style={styles.legendLeft}>
                  <View
                    style={[
                      styles.legendDot,
                      { backgroundColor: resolveChartToneColor(item.tone, theme.colors) },
                    ]}
                  />
                  <Text
                    variant="caption"
                    weight={isSelected ? 'semibold' : 'normal'}
                    style={[styles.legendName, { color: isSelected ? theme.colors.ink : theme.colors.body }]}
                    numberOfLines={1}
                  >
                    {item.label}
                  </Text>
                </View>
                <View style={styles.legendRight}>
                  <Text
                    variant="mono"
                    weight="semibold"
                    style={[styles.tabularText, { color: theme.colors.ink }]}
                  >
                    {formatChartNumber(item.value, 0)}
                  </Text>
                  <Text variant="micro" style={[styles.pctText, { color: theme.colors.mute }]}>
                    {pct}%
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      </View>
    </ChartTransition>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'column',
    alignItems: 'center',
    gap: spacingNumeric.md,
  },
  containerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  ringWrapper: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  centerOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerValue: {
    fontVariant: ['tabular-nums'],
  },
  centerLabel: {
    textTransform: 'uppercase',
    marginTop: 1,
  },
  legendList: {
    width: '100%',
    flex: 1,
    gap: 4,
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacingNumeric.xs,
    minHeight: 36,
    paddingHorizontal: 6,
    paddingVertical: 4,
    borderRadius: radiusNumeric.sm,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  legendLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  legendDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    flexShrink: 0,
  },
  legendName: {
    flex: 1,
  },
  legendRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  tabularText: {
    fontVariant: ['tabular-nums'],
  },
  pctText: {
    minWidth: 32,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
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
