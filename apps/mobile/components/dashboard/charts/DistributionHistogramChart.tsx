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
import type { DashboardHistogramBin, DashboardTimeframe } from '@reachinternational/types';
import {
  allocatePercentagesTo100,
  describeHistogramBin,
} from '@reachinternational/utils';
import { getTimeframeEmptyHint, resolveChartToneColor, useAnalyticsTimeframe } from './chartTheme';
import { ChartTransition } from './ChartTransition';

const AnimatedRect = Animated.createAnimatedComponent(Rect);

const AnimatedHistRect: React.FC<{
  x: number;
  baseY: number;
  width: number;
  targetHeight: number;
  fill: string;
  opacity: number;
  stroke?: string;
  strokeWidth?: number;
  progress: SharedValue<number>;
}> = ({ x, baseY, width, targetHeight, fill, opacity, stroke, strokeWidth, progress }) => {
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
      rx={3}
      fill={fill}
      opacity={opacity}
      stroke={stroke ?? 'transparent'}
      strokeWidth={strokeWidth ?? 0}
      animatedProps={animatedProps}
    />
  );
};

export interface DistributionHistogramChartProps {
  bins: DashboardHistogramBin[];
  byTimeframe?: Partial<Record<DashboardTimeframe, DashboardHistogramBin[]>>;
  unitLabel?: string;
  height?: number;
}

export const DistributionHistogramChart: React.FC<DistributionHistogramChartProps> = ({
  bins,
  byTimeframe,
  unitLabel = 'entries',
  height = 154,
}) => {
  const { theme } = useTheme();
  const timeframe = useAnalyticsTimeframe();
  const [chartWidth, setChartWidth] = useState(280);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const growProgress = useSharedValue(0);

  const activeBins = byTimeframe?.[timeframe] ?? bins;
  const totalCount = activeBins.reduce((sum, b) => sum + b.count, 0);
  const sharePcts = allocatePercentagesTo100(activeBins.map((b) => b.count), 1);
  const maxBin = Math.max(...activeBins.map((b) => b.count), 1);
  const peakIdx =
    activeBins.length > 0
      ? activeBins.reduce((best, b, i) => (b.count > activeBins[best].count ? i : best), 0)
      : 0;

  useEffect(() => {
    setSelectedIdx(null);
    growProgress.value = 0;
    growProgress.value = withTiming(1, {
      duration: 540,
      easing: Easing.out(Easing.cubic),
      reduceMotion: ReduceMotion.System,
    });
  }, [timeframe, totalCount, growProgress]);

  const handleLayout = (e: LayoutChangeEvent) => {
    const w = Math.floor(e.nativeEvent.layout.width);
    if (w > 40 && w !== chartWidth) setChartWidth(w);
  };

  if (activeBins.length === 0 || totalCount === 0) {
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
            No distribution data for {getTimeframeEmptyHint(timeframe)}
          </Text>
          <Text variant="micro" style={{ color: theme.colors.mute }}>
            Histogram bins appear once {unitLabel} are recorded.
          </Text>
        </View>
      </ChartTransition>
    );
  }

  const hasSelection = selectedIdx !== null && selectedIdx >= 0 && selectedIdx < activeBins.length;
  const activeIdx = hasSelection ? selectedIdx : peakIdx;
  const activeBin = activeBins[activeIdx];
  const activeDesc = describeHistogramBin(activeBin.bucket);
  const activePct = sharePcts[activeIdx] ?? activeBin.percentage ?? 0;

  const padTop = 8;
  const padBottom = 4;
  const plotH = Math.max(height - padTop - padBottom, 60);
  const step = chartWidth / activeBins.length;
  const barW = Math.max(step - 2, 10);
  const selectedAccentColor = hasSelection
    ? activeBins[selectedIdx].tone
      ? resolveChartToneColor(activeBins[selectedIdx].tone!, theme.colors)
      : theme.colors.primary
    : theme.colors.primary;

  return (
    <ChartTransition transitionKey={timeframe}>
      <View style={styles.wrapper} onLayout={handleLayout}>
        <View style={styles.topRow}>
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
              {activeDesc.shortLabel}:
            </Text>
            <Text variant="mono" weight="semibold" style={{ color: theme.colors.ink }}>
              {activeBin.count} ({activePct}%)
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
                  fill={selectedAccentColor}
                />
              </>
            ) : null}

            {activeBins.map((bin, i) => {
              const x = i * step + 1;
              const barH = bin.count > 0 ? Math.max((bin.count / maxBin) * plotH, 4) : 2;
              const fill = bin.tone
                ? resolveChartToneColor(bin.tone, theme.colors)
                : theme.colors.primary;
              const isPeak = i === peakIdx;
              const isSelected = hasSelection && i === selectedIdx;
              const barOpacity =
                bin.count === 0
                  ? 0.25
                  : !hasSelection
                  ? isPeak
                    ? 1
                    : 0.86
                  : isSelected
                  ? 1
                  : 0.28;

              return (
                <AnimatedHistRect
                  key={`${bin.bucket}-${i}`}
                  x={x}
                  baseY={padTop + plotH}
                  width={barW}
                  targetHeight={barH}
                  fill={fill}
                  opacity={barOpacity}
                  stroke={isSelected || (!hasSelection && isPeak) ? theme.colors.ink : 'transparent'}
                  strokeWidth={isSelected ? 1.25 : !hasSelection && isPeak ? 0.75 : 0}
                  progress={growProgress}
                />
              );
            })}
          </Svg>

          <View style={styles.touchLayer}>
            {activeBins.map((bin, i) => {
              const isSelected = hasSelection && i === selectedIdx;
              return (
                <Pressable
                  key={`${bin.bucket}-${i}`}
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
                  accessibilityLabel={`${bin.bucket}: ${bin.count} ${unitLabel}`}
                />
              );
            })}
          </View>
        </View>

        <View style={styles.binsLabelsRow}>
          {activeBins.map((bin, i) => {
            const desc = describeHistogramBin(bin.bucket);
            return (
              <View key={`${bin.bucket}-lbl-${i}`} style={styles.binLabelCell}>
                <Text
                  variant="mono"
                  weight={i === activeIdx ? 'bold' : 'normal'}
                  style={{ color: i === activeIdx ? theme.colors.ink : theme.colors.mute }}
                  numberOfLines={1}
                >
                  {desc.shortLabel}
                </Text>
              </View>
            );
          })}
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
    justifyContent: 'flex-end',
    gap: spacingNumeric.xs,
    marginBottom: spacingNumeric.xs,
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
  binsLabelsRow: {
    flexDirection: 'row',
    marginTop: 4,
  },
  binLabelCell: {
    flex: 1,
    alignItems: 'center',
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
