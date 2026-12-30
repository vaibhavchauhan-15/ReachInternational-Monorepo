import React, { useEffect, useState } from 'react';
import { Platform, View, StyleSheet, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';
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
import { useIsDark, useThemeColors } from '../../ui/ThemeProvider';
import {
  INTERACTIVE_MOTION,
  INTERACTIVE_RADII,
  spacingNumeric,
  radiusNumeric,
} from '@reachinternational/design-tokens';
import type { DashboardSeriesItem, DashboardTimeframe } from '@reachinternational/types';
import { allocatePercentagesTo100, formatChartNumber } from '@reachinternational/utils';
import {
  getTimeframeEmptyHint,
  resolveChartToneColor,
  useAnalyticsTimeframe,
} from './chartTheme';
import { AnimatedChartText } from './AnimatedChartText';
import { useDashboardBreakpoints } from '../../../lib/hooks/useDashboardBreakpoints';
import { haptics } from '../../../lib/haptics';
import { withAlpha } from '../../../lib/theming/tone';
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
}> = React.memo(({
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
});

export interface CompositionDonutChartProps {
  items: DashboardSeriesItem[];
  byTimeframe?: Partial<Record<DashboardTimeframe, DashboardSeriesItem[]>>;
  centerValue?: string | number;
  centerByTimeframe?: Partial<Record<DashboardTimeframe, string | number>>;
  centerLabel?: string;
  size?: number;
}

export const CompositionDonutChart: React.FC<CompositionDonutChartProps> = React.memo(({
  items,
  byTimeframe,
  centerValue,
  centerByTimeframe,
  centerLabel = 'TOTAL',
  size = 136,
}) => {
  const colors = useThemeColors();
  const isDark = useIsDark();
  const { isMobile, isDesktop } = useDashboardBreakpoints();
  const timeframe = useAnalyticsTimeframe();
  const sweepProgress = useSharedValue(0);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(0);

  const handleContainerLayout = (e: LayoutChangeEvent) => {
    const nextWidth = Math.round(e.nativeEvent.layout.width);
    if (nextWidth > 0 && Math.abs(nextWidth - containerWidth) > 2) {
      setContainerWidth(nextWidth);
    }
  };

  const useRowLayout = containerWidth > 0 ? containerWidth >= 380 : isDesktop;

  const activeItems = byTimeframe?.[timeframe] ?? items;
  const total = activeItems.reduce((sum, item) => sum + item.value, 0);
  const percentages = allocatePercentagesTo100(activeItems.map((i) => i.value), 0);
  const nonZero = activeItems
    .map((item, idx) => ({ ...item, itemIndex: idx }))
    .filter((item) => item.value > 0);
  const resolvedCenter = centerByTimeframe?.[timeframe] ?? (byTimeframe ? total : centerValue ?? total);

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
              borderColor: colors.hairline,
              backgroundColor: colors.canvas,
            },
          ]}
        >
          <Text variant="caption" weight="medium" style={{ color: colors.body }}>
            No distribution records for {getTimeframeEmptyHint(timeframe)}
          </Text>
          <Text variant="micro" style={{ color: colors.mute }}>
            Breakdown slices populate as records become active.
          </Text>
        </View>
      </ChartTransition>
    );
  }

  const activeItem = selectedIdx !== null && selectedIdx < activeItems.length ? activeItems[selectedIdx] : null;
  const activePct = selectedIdx !== null ? percentages[selectedIdx] ?? 0 : 0;

  const strokeWidth = 17;
  const radius = (size - strokeWidth - 14) / 2;
  const circumference = 2 * Math.PI * radius;
  const gapAngle = nonZero.length > 1 ? 2.5 : 0;
  let cumulativeRatio = 0;

  const handleRingPress = (e: GestureResponderEvent) => {
    const native = e.nativeEvent as GestureResponderEvent['nativeEvent'] & {
      offsetX?: number;
      offsetY?: number;
    };
    const locX = native.locationX ?? native.offsetX;
    const locY = native.locationY ?? native.offsetY;
    if (typeof locX !== 'number' || typeof locY !== 'number' || total <= 0) return;
    const dx = locX - size / 2;
    const dy = locY - size / 2;
    const dist = Math.hypot(dx, dy);
    if (dist < radius - strokeWidth) return;
    // Clockwise angle starting from 12 o'clock (-90deg)
    const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
    const clockwiseFromTop = (deg + 90 + 360) % 360;
    const targetRatio = clockwiseFromTop / 360;
    let running = 0;
    for (const slice of nonZero) {
      const r = slice.value / total;
      if (targetRatio >= running && targetRatio <= running + r + 0.0001) {
        setSelectedIdx((prev) => (prev === slice.itemIndex ? null : slice.itemIndex));
        try {
          haptics.tap();
        } catch {
          // ignore
        }
        return;
      }
      running += r;
    }
  };

  return (
    <ChartTransition transitionKey={timeframe}>
      <View
        onLayout={handleContainerLayout}
        style={[styles.container, useRowLayout && styles.containerRow]}
      >
        <Pressable
          variant="ghost"
          activeOpacity={1}
          pressScale={1}
          onPress={handleRingPress}
          accessibilityRole="button"
          accessibilityLabel={`${centerLabel} breakdown chart`}
          style={[styles.ringWrapper, { width: size, height: size }]}
        >
          <Svg width={size} height={size}>
            <G rotation={-90} origin={`${size / 2}, ${size / 2}`}>
              <Circle
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="none"
                stroke={colors.hairlineSoft}
                strokeWidth={strokeWidth}
              />
              {nonZero.map((item) => {
                const ratio = item.value / total;
                const segLen = Math.max(ratio * circumference - gapAngle, 2);
                const dashOffset = -cumulativeRatio * circumference;
                cumulativeRatio += ratio;
                const isSelected = selectedIdx === item.itemIndex;
                const opacity = selectedIdx === null || isSelected ? 1 : 0.34;
                const toneColor = resolveChartToneColor(item.tone, colors);
                return (
                  <React.Fragment key={item.key}>
                    {isSelected ? (
                      <>
                        <AnimatedSegmentCircle
                          cx={size / 2}
                          cy={size / 2}
                          r={radius + strokeWidth / 2 + 4}
                          stroke={toneColor}
                          strokeWidth={3}
                          targetSegLen={segLen * ((radius + strokeWidth / 2 + 4) / radius)}
                          circumference={2 * Math.PI * (radius + strokeWidth / 2 + 4)}
                          dashOffset={dashOffset * ((radius + strokeWidth / 2 + 4) / radius)}
                          opacity={0.35}
                          progress={sweepProgress}
                        />
                        <AnimatedSegmentCircle
                          cx={size / 2}
                          cy={size / 2}
                          r={radius}
                          stroke={colors.canvasElevated}
                          strokeWidth={strokeWidth + 5}
                          targetSegLen={segLen}
                          circumference={circumference}
                          dashOffset={dashOffset}
                          opacity={1}
                          progress={sweepProgress}
                        />
                      </>
                    ) : null}
                    <AnimatedSegmentCircle
                      cx={size / 2}
                      cy={size / 2}
                      r={radius}
                      stroke={toneColor}
                      strokeWidth={isSelected ? strokeWidth + 2 : strokeWidth}
                      targetSegLen={segLen}
                      circumference={circumference}
                      dashOffset={dashOffset}
                      opacity={opacity}
                      progress={sweepProgress}
                    />
                  </React.Fragment>
                );
              })}
            </G>
          </Svg>

          <View style={styles.centerOverlay} pointerEvents="none">
            {activeItem ? (
              <Text variant="title" weight="bold" style={[styles.centerValue, { color: colors.ink }]}>
                {formatChartNumber(activeItem.value, 0)}
              </Text>
            ) : typeof resolvedCenter === 'number' ? (
              <AnimatedChartText
                value={resolvedCenter}
                resetKey={`${timeframe}-${String(resolvedCenter)}`}
                variant="title"
                weight="bold"
                style={[styles.centerValue, { color: colors.ink }]}
              />
            ) : (
              <Text variant="title" weight="bold" style={[styles.centerValue, { color: colors.ink }]}>
                {resolvedCenter}
              </Text>
            )}
            <Text variant="micro" style={[styles.centerLabel, { color: colors.mute }]}>
              {activeItem ? `${activePct}%` : centerLabel}
            </Text>
          </View>
        </Pressable>

        <View
          accessibilityRole="none"
          accessibilityLabel={centerLabel}
          style={[
            styles.legendList,
            useRowLayout && styles.legendListRow,
          ]}
        >
          {activeItems.map((item, idx) => {
            const pct = percentages[idx] ?? 0;
            const isSelected = selectedIdx === idx;
            const isDimmed = selectedIdx !== null && !isSelected;
            const toneColor = resolveChartToneColor(item.tone, colors);
            return (
              <Pressable
                key={item.key}
                variant="selectorOption"
                haptic="select"
                hitSlopToMin48={false}
                pressScale={INTERACTIVE_MOTION.pressScaleRow}
                activeOpacity={INTERACTIVE_MOTION.pressOpacity}
                onPress={() => {
                  setSelectedIdx((prev) => (prev === idx ? null : idx));
                }}
                accessibilityRole="button"
                accessibilityState={{ selected: isSelected }}
                accessibilityLabel={`${item.label}: ${item.value} (${pct}%)`}
                style={[
                  styles.legendRow,
                  isMobile && styles.legendRowMobile,
                  {
                    backgroundColor: isSelected
                      ? withAlpha(toneColor, isDark ? 0.16 : 0.11)
                      : colors.canvas,
                    borderColor: isSelected
                      ? withAlpha(toneColor, 0.58)
                      : withAlpha(colors.ink, isDark ? 0.14 : 0.12),
                    opacity: isDimmed ? 0.6 : 1,
                    shadowColor: colors.ink,
                  },
                ]}
              >
                <View style={styles.legendLeft}>
                  <View
                    style={[
                      styles.legendDotWrap,
                      isSelected && {
                        backgroundColor: withAlpha(toneColor, 0.24),
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.legendDot,
                        { backgroundColor: toneColor },
                      ]}
                    />
                  </View>
                  <Text
                    variant="caption"
                    weight={isSelected ? 'semibold' : 'medium'}
                    style={[styles.legendName, { color: isSelected ? colors.ink : colors.body }]}
                    numberOfLines={1}
                  >
                    {item.label}
                  </Text>
                </View>
                <View style={styles.legendRight}>
                  <Text
                    variant="mono"
                    weight="semibold"
                    style={[styles.tabularText, { color: colors.ink }]}
                  >
                    {formatChartNumber(item.value, 0)}
                  </Text>
                  <Text
                    variant="micro"
                    style={[styles.pctText, { color: isSelected ? colors.body : colors.mute }]}
                  >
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
});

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
    minWidth: 0,
    gap: 6,
  },
  legendListRow: {
    flex: 1,
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacingNumeric.xs,
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: INTERACTIVE_RADII.pill,
    borderWidth: 1,
    ...Platform.select({
      web: {
        boxShadow: '0px 1px 2px rgba(0, 0, 0, 0.04)',
      },
      default: {
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.05,
        shadowRadius: 2,
        elevation: 1,
      },
    }),
  },
  legendRowMobile: {
    minHeight: 44,
  },
  legendLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  legendDotWrap: {
    width: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    marginHorizontal: -3,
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
