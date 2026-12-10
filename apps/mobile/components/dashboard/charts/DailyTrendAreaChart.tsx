import React, { useState, useId, useEffect } from 'react';
import { View, StyleSheet, type LayoutChangeEvent } from 'react-native';
import Svg, {
  Path,
  Defs,
  LinearGradient as SvgLinearGradient,
  Stop,
  Line,
  Circle,
  ClipPath,
  G,
  Rect,
} from 'react-native-svg';
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedProps,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { Text } from '../../ui/Text';
import { Pressable } from '../../ui/touch/Pressable';
import { useTheme } from '../../ui/ThemeProvider';
import { spacingNumeric, radiusNumeric } from '@reachinternational/design-tokens';
import type {
  DashboardDailyMetricPoint,
  DashboardAuditTrendPoint,
  DashboardTimeframe,
} from '@reachinternational/types';
import { getTimeframeEmptyHint, useAnalyticsTimeframe } from './chartTheme';
import { ChartTransition } from './ChartTransition';

export type TrendMode = 'hours' | 'attendance' | 'audit';

const AnimatedRect = Animated.createAnimatedComponent(Rect);

export interface DailyTrendAreaChartProps {
  mode: TrendMode;
  data?: DashboardDailyMetricPoint[];
  byTimeframe?: Partial<Record<DashboardTimeframe, DashboardDailyMetricPoint[]>>;
  auditData?: DashboardAuditTrendPoint[];
  auditByTimeframe?: Partial<Record<DashboardTimeframe, DashboardAuditTrendPoint[]>>;
  height?: number;
}

function buildSmoothPath(points: Array<{ x: number; y: number }>): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const cx = ((p0.x + p1.x) / 2).toFixed(1);
    d += ` C ${cx} ${p0.y.toFixed(1)}, ${cx} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }
  return d;
}

export const DailyTrendAreaChart: React.FC<DailyTrendAreaChartProps> = ({
  mode,
  data = [],
  byTimeframe,
  auditData = [],
  auditByTimeframe,
  height = 170,
}) => {
  const { theme } = useTheme();
  const timeframe = useAnalyticsTimeframe();
  const uid = useId().replace(/:/g, '');
  const [chartWidth, setChartWidth] = useState(280);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const revealProgress = useSharedValue(0);

  const activeDaily = byTimeframe?.[timeframe] ?? data;
  const activeAudit = auditByTimeframe?.[timeframe] ?? auditData;

  const series =
    mode === 'audit'
      ? activeAudit.map((d) => ({
          label: d.label,
          primary: d.events,
          secondary: 0,
        }))
      : mode === 'attendance'
      ? activeDaily.map((d) => ({
          label: d.label,
          primary: d.activeOperators ?? 0,
          secondary: d.logs,
        }))
      : activeDaily.map((d) => ({
          label: d.label,
          primary: d.runningHours,
          secondary: d.overtimeHours,
        }));

  useEffect(() => {
    setSelectedIndex(null);
    revealProgress.value = 0;
    revealProgress.value = withTiming(1, {
      duration: 540,
      easing: Easing.out(Easing.cubic),
      reduceMotion: ReduceMotion.System,
    });
  }, [timeframe, series.length, revealProgress]);

  const revealClipProps = useAnimatedProps(() => {
    'worklet';
    return {
      width: chartWidth * revealProgress.value,
    };
  });

  const hasData = series.some((d) => d.primary > 0 || d.secondary > 0);
  const handleLayout = (e: LayoutChangeEvent) => {
    const w = Math.floor(e.nativeEvent.layout.width);
    if (w > 40 && w !== chartWidth) setChartWidth(w);
  };

  if (series.length === 0 || !hasData) {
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
            No activity recorded for {getTimeframeEmptyHint(timeframe)}
          </Text>
          <Text variant="micro" style={{ color: theme.colors.mute }}>
            Trend line populates automatically as entries arrive.
          </Text>
        </View>
      </ChartTransition>
    );
  }

  const primaryLabel =
    mode === 'audit' ? 'Audit Events' : mode === 'attendance' ? 'Active Ops' : 'Running Hrs';
  const secondaryLabel = mode === 'attendance' ? 'Shift Logs' : 'Overtime Hrs';
  const primaryColor = mode === 'audit' ? theme.colors.violet : theme.colors.primary;
  const secondaryColor = mode === 'attendance' ? theme.colors.success : theme.colors.warning;
  const unit = mode === 'hours' ? 'h' : '';

  const hasSelection = selectedIndex !== null && selectedIndex >= 0 && selectedIndex < series.length;
  const activeIdx = hasSelection ? selectedIndex : series.length - 1;
  const activePoint = series[activeIdx];

  const padTop = 10;
  const padBottom = 10;
  const padH = 6;
  const plotW = Math.max(chartWidth - padH * 2, 60);
  const plotH = Math.max(height - padTop - padBottom, 60);
  const maxVal = Math.max(
    ...series.map((s) => Math.max(s.primary, mode !== 'audit' ? s.secondary : 0)),
    1
  );

  const primaryPts = series.map((d, i) => ({
    x: padH + (series.length === 1 ? plotW / 2 : (i / (series.length - 1)) * plotW),
    y: padTop + plotH - (d.primary / maxVal) * plotH,
  }));

  const secondaryPts =
    mode !== 'audit'
      ? series.map((d, i) => ({
          x: padH + (series.length === 1 ? plotW / 2 : (i / (series.length - 1)) * plotW),
          y: padTop + plotH - (d.secondary / maxVal) * plotH,
        }))
      : [];

  const primaryLine = buildSmoothPath(primaryPts);
  const primaryArea = `${primaryLine} L ${primaryPts[primaryPts.length - 1].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${primaryPts[0].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`;
  const secondaryLine = mode !== 'audit' ? buildSmoothPath(secondaryPts) : '';

  const firstLabel = series[0]?.label ?? '';
  const midLabel = series[Math.floor(series.length / 2)]?.label ?? '';
  const lastLabel = series[series.length - 1]?.label ?? '';

  return (
    <ChartTransition transitionKey={timeframe}>
      <View style={styles.wrapper} onLayout={handleLayout}>
        <View style={styles.topRow}>
          <View style={styles.legendGroup}>
            <View style={styles.legendItem}>
              <View style={[styles.dot, { backgroundColor: primaryColor }]} />
              <Text variant="micro" style={{ color: theme.colors.mute }}>
                {primaryLabel}
              </Text>
            </View>
            {mode !== 'audit' ? (
              <View style={styles.legendItem}>
                <View style={[styles.dot, { backgroundColor: secondaryColor }]} />
                <Text variant="micro" style={{ color: theme.colors.mute }}>
                  {secondaryLabel}
                </Text>
              </View>
            ) : null}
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
              {activePoint.label}:
            </Text>
            <Text variant="mono" weight="semibold" style={{ color: theme.colors.ink }}>
              {activePoint.primary}
              {unit}
            </Text>
            {mode !== 'audit' ? (
              <Text variant="mono" style={{ color: secondaryColor }}>
                /{activePoint.secondary}
                {unit}
              </Text>
            ) : null}
          </View>
        </View>

        <View style={[styles.svgContainer, { height }]}>
          <Svg width={chartWidth} height={height}>
            <Defs>
              <SvgLinearGradient id={`${uid}-p`} x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0%" stopColor={primaryColor} stopOpacity={0.28} />
                <Stop offset="100%" stopColor={primaryColor} stopOpacity={0.01} />
              </SvgLinearGradient>
              <ClipPath id={`${uid}-reveal`}>
                <AnimatedRect x={0} y={0} height={height} animatedProps={revealClipProps} />
              </ClipPath>
            </Defs>

            {[0.25, 0.5, 0.75, 1].map((frac, idx) => {
              const y = padTop + plotH * (1 - frac);
              return (
                <Line
                  key={idx}
                  x1={padH}
                  y1={y}
                  x2={chartWidth - padH}
                  y2={y}
                  stroke={theme.colors.hairline}
                  strokeDasharray="3 3"
                  strokeWidth={1}
                />
              );
            })}

            {hasSelection ? (
              <Rect
                x={Math.max(
                  primaryPts[activeIdx].x - Math.max(plotW / Math.max(series.length, 1), 10) / 2,
                  padH
                )}
                y={padTop}
                width={Math.max(plotW / Math.max(series.length, 1), 10)}
                height={plotH}
                rx={4}
                fill={theme.colors.hairlineSoft}
              />
            ) : null}

            <G clipPath={`url(#${uid}-reveal)`}>
              <Path d={primaryArea} fill={`url(#${uid}-p)`} />
              <Path d={primaryLine} fill="none" stroke={primaryColor} strokeWidth={2.2} />
              {mode !== 'audit' ? (
                <Path d={secondaryLine} fill="none" stroke={secondaryColor} strokeWidth={1.7} />
              ) : null}
            </G>

            <Line
              x1={primaryPts[activeIdx].x}
              y1={padTop}
              x2={primaryPts[activeIdx].x}
              y2={padTop + plotH}
              stroke={theme.colors.hairline}
              strokeWidth={1}
            />
            <Circle
              cx={primaryPts[activeIdx].x}
              cy={primaryPts[activeIdx].y}
              r={4}
              fill={primaryColor}
            />
          </Svg>

          <View style={styles.touchLayer}>
            {series.map((pt, i) => {
              const isSelected = hasSelection && i === selectedIndex;
              return (
                <Pressable
                  key={`${pt.label}-${i}`}
                  variant="ghost"
                  activeOpacity={1}
                  pressScale={1}
                  haptic="select"
                  onPress={() => {
                    setSelectedIndex((prev) => (prev === i ? null : i));
                  }}
                  style={styles.touchSlot}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isSelected }}
                  accessibilityLabel={`${pt.label}: ${pt.primary}${unit}`}
                />
              );
            })}
          </View>
        </View>

        <View style={styles.axisRow}>
          <Text variant="micro" style={{ color: theme.colors.mute }}>
            {firstLabel}
          </Text>
          <Text variant="micro" style={{ color: theme.colors.mute }}>
            {midLabel}
          </Text>
          <Text variant="micro" style={{ color: theme.colors.mute }}>
            {lastLabel}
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
    width: 8,
    height: 8,
    borderRadius: 4,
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
