import React, { useState, useEffect } from 'react';
import { View, StyleSheet, type LayoutChangeEvent } from 'react-native';
import Svg, { Rect, Line } from 'react-native-svg';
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
import type { DashboardDailyMetricPoint, DashboardTimeframe } from '@reachinternational/types';
import { getTimeframeEmptyHint, useAnalyticsTimeframe } from './chartTheme';
import { ChartTransition } from './ChartTransition';

const AnimatedRect = Animated.createAnimatedComponent(Rect);

const AnimatedBarRect: React.FC<{
  x: number;
  baseY: number;
  width: number;
  targetHeight: number;
  rx: number;
  fill: string;
  opacity: number;
  progress: SharedValue<number>;
}> = ({ x, baseY, width, targetHeight, rx, fill, opacity, progress }) => {
  const animatedProps = useAnimatedProps(() => {
    'worklet';
    const h = targetHeight * progress.value;
    return {
      y: baseY - h,
      height: h,
    };
  });

  return (
    <AnimatedRect
      x={x}
      width={width}
      rx={rx}
      fill={fill}
      opacity={opacity}
      animatedProps={animatedProps}
    />
  );
};

export interface ShiftOutcomesBarChartProps {
  data: DashboardDailyMetricPoint[];
  byTimeframe?: Partial<Record<DashboardTimeframe, DashboardDailyMetricPoint[]>>;
  height?: number;
}

export const ShiftOutcomesBarChart: React.FC<ShiftOutcomesBarChartProps> = ({
  data,
  byTimeframe,
  height = 170,
}) => {
  const { theme } = useTheme();
  const timeframe = useAnalyticsTimeframe();
  const [chartWidth, setChartWidth] = useState(280);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const growProgress = useSharedValue(0);

  const activeData = byTimeframe?.[timeframe] ?? data;
  const hasData = activeData.some((d) => d.logs > 0 || d.breakdowns > 0);

  useEffect(() => {
    setSelectedIdx(null);
    growProgress.value = 0;
    growProgress.value = withTiming(1, {
      duration: 540,
      easing: Easing.out(Easing.cubic),
      reduceMotion: ReduceMotion.System,
    });
  }, [timeframe, activeData.length, growProgress]);

  const handleLayout = (e: LayoutChangeEvent) => {
    const w = Math.floor(e.nativeEvent.layout.width);
    if (w > 40 && w !== chartWidth) setChartWidth(w);
  };

  if (activeData.length === 0 || !hasData) {
    return (
      <ChartTransition transitionKey={timeframe}>
        <View
          style={[
            styles.emptyBox,
            {
              height,
              borderColor: theme.colors.hairline,
              backgroundColor: theme.colors.canvas,
            },
          ]}
        >
          <Text variant="caption" weight="medium" style={{ color: theme.colors.body }}>
            No shift entries submitted for {getTimeframeEmptyHint(timeframe)}
          </Text>
          <Text variant="micro" style={{ color: theme.colors.mute }}>
            Stacked entry volume and breakdowns will display here.
          </Text>
        </View>
      </ChartTransition>
    );
  }

  const bars = activeData.map((d) => ({
    label: d.label,
    regular: Math.max(d.logs - d.breakdowns, 0),
    breakdowns: d.breakdowns,
    total: d.logs,
  }));

  const totalNormal = bars.reduce((sum, b) => sum + b.regular, 0);
  const totalBreakdowns = bars.reduce((sum, b) => sum + b.breakdowns, 0);
  const hasSelection = selectedIdx !== null && selectedIdx >= 0 && selectedIdx < bars.length;
  const lastNonZeroIdx = bars.reduce((last, b, idx) => (b.total > 0 ? idx : last), bars.length - 1);
  const activeIdx = hasSelection ? selectedIdx : lastNonZeroIdx;
  const active = bars[activeIdx];

  const padTop = 8;
  const padBottom = 6;
  const plotH = Math.max(height - padTop - padBottom, 60);
  const maxVal = Math.max(...bars.map((b) => b.regular + b.breakdowns), 1);
  const step = chartWidth / bars.length;
  const barW = Math.max(Math.min(step * 0.62, 18), 5);
  const selectedBarAccentColor =
    hasSelection && bars[selectedIdx].regular === 0 && bars[selectedIdx].breakdowns > 0
      ? theme.colors.error
      : theme.colors.primary;

  return (
    <ChartTransition transitionKey={timeframe}>
      <View style={styles.wrapper} onLayout={handleLayout}>
        <View style={styles.topRow}>
          <View style={styles.legendGroup}>
            <View style={styles.legendItem}>
              <View style={[styles.dot, { backgroundColor: theme.colors.primary }]} />
              <Text variant="micro" style={{ color: theme.colors.mute }}>
                Normal ({totalNormal})
              </Text>
            </View>
            <View style={styles.legendItem}>
              <View style={[styles.dot, { backgroundColor: theme.colors.error }]} />
              <Text variant="micro" style={{ color: theme.colors.mute }}>
                Breakdowns ({totalBreakdowns})
              </Text>
            </View>
          </View>

          <View
            style={[
              styles.readoutPill,
              {
                backgroundColor: theme.colors.hairlineSoft,
                borderColor: hasSelection ? theme.colors.primary : theme.colors.hairline,
              },
            ]}
          >
            <Text variant="mono" style={{ color: theme.colors.mute }}>
              {active.label}:
            </Text>
            <Text variant="mono" weight="semibold" style={{ color: theme.colors.ink }}>
              {active.regular}N
            </Text>
            <Text variant="mono" style={{ color: active.breakdowns > 0 ? theme.colors.error : theme.colors.mute }}>
              +{active.breakdowns}BD
            </Text>
            <Text variant="mono" weight="semibold" style={{ color: theme.colors.ink }}>
              ={active.total}
            </Text>
          </View>
        </View>

        <View style={[styles.svgContainer, { height }]}>
          <Svg width={chartWidth} height={height}>
            {[0.33, 0.66, 1].map((frac, idx) => {
              const y = padTop + plotH * (1 - frac);
              return (
                <Line
                  key={idx}
                  x1={0}
                  y1={y}
                  x2={chartWidth}
                  y2={y}
                  stroke={theme.colors.hairline}
                  strokeDasharray="3 3"
                  strokeWidth={1}
                />
              );
            })}

            {hasSelection ? (
              <>
                <Rect
                  x={selectedIdx * step + 1}
                  y={padTop}
                  width={Math.max(step - 2, 4)}
                  height={plotH}
                  rx={4}
                  fill={theme.colors.hairlineSoft}
                  stroke={theme.colors.hairline}
                  strokeWidth={1}
                />
                <Rect
                  x={selectedIdx * step + 2}
                  y={padTop + plotH - 2}
                  width={Math.max(step - 4, 2)}
                  height={2}
                  rx={1}
                  fill={selectedBarAccentColor}
                />
              </>
            ) : null}

            {bars.map((b, i) => {
              const x = i * step + (step - barW) / 2;
              const regH = (b.regular / maxVal) * plotH;
              const bdH = (b.breakdowns / maxVal) * plotH;
              const baseline = padTop + plotH;
              const isSelected = hasSelection && i === selectedIdx;
              const barOpacity = !hasSelection || isSelected ? 1 : 0.28;

              return (
                <React.Fragment key={`${b.label}-${i}`}>
                  {regH > 0 ? (
                    <AnimatedBarRect
                      x={x}
                      baseY={baseline}
                      width={barW}
                      targetHeight={regH}
                      rx={bdH > 0 ? 0 : 3}
                      fill={theme.colors.primary}
                      opacity={barOpacity}
                      progress={growProgress}
                    />
                  ) : null}
                  {bdH > 0 ? (
                    <AnimatedBarRect
                      x={x}
                      baseY={baseline - regH}
                      width={barW}
                      targetHeight={bdH}
                      rx={3}
                      fill={theme.colors.error}
                      opacity={barOpacity}
                      progress={growProgress}
                    />
                  ) : null}
                </React.Fragment>
              );
            })}
          </Svg>

          <View style={styles.touchLayer}>
            {bars.map((b, i) => {
              const isSelected = hasSelection && i === selectedIdx;
              return (
                <Pressable
                  key={`${b.label}-${i}`}
                  variant="ghost"
                  activeOpacity={1}
                  pressScale={1}
                  haptic="select"
                  onPress={() => {
                    setSelectedIdx((prev) => (prev === i ? null : i));
                  }}
                  style={styles.touchSlot}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isSelected }}
                  accessibilityLabel={`${b.label}: ${b.total} entries`}
                />
              );
            })}
          </View>
        </View>

        <View style={styles.axisRow}>
          <Text variant="micro" style={{ color: theme.colors.mute }}>
            {bars[0]?.label ?? ''}
          </Text>
          <Text variant="micro" style={{ color: theme.colors.mute }}>
            {bars[Math.floor(bars.length / 2)]?.label ?? ''}
          </Text>
          <Text variant="micro" style={{ color: theme.colors.mute }}>
            {bars[bars.length - 1]?.label ?? ''}
          </Text>
        </View>
      </View>
    </ChartTransition>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    width: '100%',
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacingNumeric.xs,
    flexWrap: 'wrap',
    marginBottom: spacingNumeric.xs,
  },
  legendGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacingNumeric.sm,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 2,
  },
  readoutPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radiusNumeric.sm,
    borderWidth: 1,
  },
  svgContainer: {
    position: 'relative',
    width: '100%',
  },
  touchLayer: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    flexDirection: 'row',
  },
  touchSlot: {
    flex: 1,
    height: '100%',
    minHeight: 44,
  },
  axisRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  emptyBox: {
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: radiusNumeric.sm,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: spacingNumeric.md,
  },
});
