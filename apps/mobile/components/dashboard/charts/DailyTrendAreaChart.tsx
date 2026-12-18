import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Platform,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type PointerEvent as RNPointerEvent,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';
import Svg, {
  Circle,
  ClipPath,
  Defs,
  G,
  Line,
  LinearGradient as SvgLinearGradient,
  Path,
  Rect,
  Stop,
} from 'react-native-svg';
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedProps,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { Text } from '../../ui/Text';
import { useThemeColors } from '../../ui/ThemeProvider';
import { spacingNumeric, radiusNumeric } from '@reachinternational/design-tokens';
import type {
  DashboardDailyMetricPoint,
  DashboardAuditTrendPoint,
  DashboardTimeframe,
} from '@reachinternational/types';
import {
  allocatePercentagesTo100,
  formatChartDateTitle,
  formatChartHours,
  formatChartNumber,
} from '@reachinternational/utils';
import { haptics } from '../../../lib/haptics';
import { getTimeframeEmptyHint, useAnalyticsTimeframe } from './chartTheme';
import { ChartTransition } from './ChartTransition';

export type TrendMode = 'hours' | 'attendance' | 'audit' | 'outcomes';

const AnimatedRect = Animated.createAnimatedComponent(Rect);

const StaticTrendPaths = React.memo<{
  uid: string;
  chartWidth: number;
  height: number;
  padTop: number;
  padH: number;
  plotH: number;
  hairlineColor: string;
  primaryColor: string;
  secondaryColor: string;
  primaryLine: string;
  primaryArea: string;
  secondaryLine: string;
  showSecondary: boolean;
  revealProgress: SharedValue<number>;
}>(
  ({
    uid,
    chartWidth,
    height,
    padTop,
    padH,
    plotH,
    hairlineColor,
    primaryColor,
    secondaryColor,
    primaryLine,
    primaryArea,
    secondaryLine,
    showSecondary,
    revealProgress,
  }) => {
    const revealClipProps = useAnimatedProps(() => {
      'worklet';
      return {
        width: chartWidth * revealProgress.value,
      };
    });

    return (
      <>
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
              stroke={hairlineColor}
              strokeDasharray="3 3"
              strokeWidth={1}
            />
          );
        })}

        <G clipPath={`url(#${uid}-reveal)`}>
          <Path d={primaryArea} fill={`url(#${uid}-p)`} />
          <Path d={primaryLine} fill="none" stroke={primaryColor} strokeWidth={2.2} />
          {showSecondary ? (
            <Path d={secondaryLine} fill="none" stroke={secondaryColor} strokeWidth={1.75} />
          ) : null}
        </G>
      </>
    );
  }
);

StaticTrendPaths.displayName = 'StaticTrendPaths';

export interface DailyTrendAreaChartProps {
  mode: TrendMode;
  data?: DashboardDailyMetricPoint[];
  byTimeframe?: Partial<Record<DashboardTimeframe, DashboardDailyMetricPoint[]>>;
  auditData?: DashboardAuditTrendPoint[];
  auditByTimeframe?: Partial<Record<DashboardTimeframe, DashboardAuditTrendPoint[]>>;
  height?: number;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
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

export const DailyTrendAreaChart: React.FC<DailyTrendAreaChartProps> = React.memo(({
  mode,
  data = [],
  byTimeframe,
  auditData = [],
  auditByTimeframe,
  height = 170,
}) => {
  const colors = useThemeColors();
  const timeframe = useAnalyticsTimeframe();
  const uid = useId().replace(/:/g, '');
  const [chartWidth, setChartWidth] = useState(280);
  const [tooltipSize, setTooltipSize] = useState<{ width: number; height: number }>({
    width: 162,
    height: mode === 'audit' ? 48 : 64,
  });
  const [selectionState, setSelectionState] = useState<{
    index: number;
    timeframe: DashboardTimeframe;
    focusSeries: 'primary' | 'secondary';
    interaction: 'hover' | 'tap';
  } | null>(null);

  const revealProgress = useSharedValue(0);
  const lastScrubIndexRef = useRef<number | null>(null);
  const lastPointerTypeRef = useRef<string>('mouse');
  const webTouchRef = useRef<{
    startX: number;
    startY: number;
    axis: 'x' | 'y' | null;
    scrubbed: boolean;
  } | null>(null);

  const activeDaily = useMemo(
    () => byTimeframe?.[timeframe] ?? data,
    [byTimeframe, timeframe, data]
  );
  const activeAudit = useMemo(
    () => auditByTimeframe?.[timeframe] ?? auditData,
    [auditByTimeframe, timeframe, auditData]
  );

  const series = useMemo(
    () =>
      mode === 'audit'
        ? activeAudit.map((d) => ({
            date: d.date,
            label: d.label,
            primary: d.events,
            secondary: 0,
          }))
        : mode === 'attendance'
        ? activeDaily.map((d) => ({
            date: d.date,
            label: d.label,
            primary: d.activeOperators ?? 0,
            secondary: d.logs,
          }))
        : mode === 'outcomes'
        ? activeDaily.map((d) => {
            const breakdowns = Math.max(d.breakdowns ?? 0, 0);
            const regular = Math.max((d.logs ?? 0) - breakdowns, 0);
            return {
              date: d.date,
              label: d.label,
              primary: regular,
              secondary: breakdowns,
            };
          })
        : activeDaily.map((d) => ({
            date: d.date,
            label: d.label,
            primary: d.runningHours,
            secondary: d.overtimeHours,
          })),
    [mode, activeAudit, activeDaily]
  );

  const outcomesTotals = useMemo(() => {
    if (mode !== 'outcomes') return null;
    return series.reduce(
      (acc, d) => {
        acc.normal += d.primary;
        acc.breakdowns += d.secondary;
        return acc;
      },
      { normal: 0, breakdowns: 0 }
    );
  }, [series, mode]);

  useEffect(() => {
    lastScrubIndexRef.current = null;
    revealProgress.value = 0;
    revealProgress.value = withTiming(1, {
      duration: 540,
      easing: Easing.out(Easing.cubic),
      reduceMotion: ReduceMotion.System,
    });
  }, [timeframe, series.length, revealProgress]);

  const hasData = series.some((d) => d.primary > 0 || d.secondary > 0);
  const handleLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const w = Math.floor(e.nativeEvent.layout.width);
      if (w > 40 && w !== chartWidth) setChartWidth(w);
    },
    [chartWidth]
  );

  const handleTooltipLayout = useCallback((e: LayoutChangeEvent) => {
    const w = Math.ceil(e.nativeEvent.layout.width);
    const h = Math.ceil(e.nativeEvent.layout.height);
    if (w > 0 && h > 0) {
      setTooltipSize((prev) =>
        Math.abs(prev.width - w) <= 1 && Math.abs(prev.height - h) <= 1
          ? prev
          : { width: w, height: h }
      );
    }
  }, []);

  const padTop = 10;
  const padBottom = 10;
  const padH = 6;
  const plotW = Math.max(chartWidth - padH * 2, 60);
  const plotH = Math.max(height - padTop - padBottom, 60);

  const maxVal = useMemo(
    () =>
      Math.max(
        ...series.map((s) => Math.max(s.primary, mode !== 'audit' ? s.secondary : 0)),
        1
      ),
    [series, mode]
  );

  const primaryPts = useMemo(
    () =>
      series.map((d, i) => ({
        x: padH + (series.length === 1 ? plotW / 2 : (i / (series.length - 1)) * plotW),
        y: padTop + plotH - (d.primary / maxVal) * plotH,
      })),
    [series, plotW, plotH, maxVal]
  );

  const secondaryPts = useMemo(
    () =>
      mode !== 'audit'
        ? series.map((d, i) => ({
            x: padH + (series.length === 1 ? plotW / 2 : (i / (series.length - 1)) * plotW),
            y: padTop + plotH - (d.secondary / maxVal) * plotH,
          }))
        : [],
    [mode, series, plotW, plotH, maxVal]
  );

  const { primaryLine, primaryArea, secondaryLine } = useMemo(() => {
    if (primaryPts.length === 0) {
      return { primaryLine: '', primaryArea: '', secondaryLine: '' };
    }
    const pLine = buildSmoothPath(primaryPts);
    const pArea = `${pLine} L ${primaryPts[primaryPts.length - 1].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${primaryPts[0].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`;
    const sLine = mode !== 'audit' ? buildSmoothPath(secondaryPts) : '';
    return { primaryLine: pLine, primaryArea: pArea, secondaryLine: sLine };
  }, [primaryPts, secondaryPts, mode, plotH]);

  const snapFromPoint = useCallback(
    (relX: number, relY: number) => {
      if (series.length === 0) return null;
      const ratio = clamp((relX - padH) / Math.max(plotW, 1), 0, 1);
      const index =
        series.length <= 1 ? 0 : Math.round(ratio * (series.length - 1));
      const pY = primaryPts[index]?.y ?? padTop + plotH;
      const sY = secondaryPts[index]?.y ?? pY;
      const focusSeries: 'primary' | 'secondary' =
        mode !== 'audit' && Math.abs(relY - sY) < Math.abs(relY - pY)
          ? 'secondary'
          : 'primary';
      return { index, focusSeries };
    },
    [series.length, plotW, plotH, primaryPts, secondaryPts, mode]
  );

  const handleScrubMove = useCallback(
    (relX: number, relY: number) => {
      const snapped = snapFromPoint(relX, relY);
      if (!snapped) return;
      if (lastScrubIndexRef.current !== snapped.index) {
        lastScrubIndexRef.current = snapped.index;
        try {
          haptics.select();
        } catch {
          // ignore
        }
      }
      setSelectionState({
        index: snapped.index,
        timeframe,
        focusSeries: snapped.focusSeries,
        interaction: 'tap',
      });
    },
    [snapFromPoint, timeframe]
  );

  const handleTapAt = useCallback(
    (relX: number, relY: number) => {
      const snapped = snapFromPoint(relX, relY);
      if (!snapped) return;
      try {
        haptics.select();
      } catch {
        // ignore
      }
      setSelectionState((prev) => {
        if (
          prev &&
          prev.timeframe === timeframe &&
          prev.interaction === 'tap' &&
          prev.index === snapped.index
        ) {
          return null;
        }
        return {
          index: snapped.index,
          timeframe,
          focusSeries: snapped.focusSeries,
          interaction: 'tap',
        };
      });
    },
    [snapFromPoint, timeframe]
  );

  const handleHoverMove = useCallback(
    (relX: number, relY: number) => {
      const snapped = snapFromPoint(relX, relY);
      if (!snapped) return;
      setSelectionState((prev) => {
        if (
          prev &&
          prev.timeframe === timeframe &&
          prev.interaction === 'tap' &&
          prev.index !== snapped.index
        ) {
          return prev;
        }
        if (
          prev &&
          prev.timeframe === timeframe &&
          prev.interaction === 'hover' &&
          prev.index === snapped.index &&
          prev.focusSeries === snapped.focusSeries
        ) {
          return prev;
        }
        return {
          index: snapped.index,
          timeframe,
          focusSeries: snapped.focusSeries,
          interaction: 'hover',
        };
      });
    },
    [snapFromPoint, timeframe]
  );

  const handleHoverLeave = useCallback(() => {
    setSelectionState((prev) => (prev?.interaction === 'hover' ? null : prev));
  }, []);

  const composedGesture = useMemo(() => {
    const pan = Gesture.Pan()
      .activeOffsetX([-8, 8])
      .failOffsetY([-8, 8])
      .cancelsTouchesInView(false)
      .onStart((e) => {
        'worklet';
        scheduleOnRN(handleScrubMove, e.x, e.y);
      })
      .onUpdate((e) => {
        'worklet';
        scheduleOnRN(handleScrubMove, e.x, e.y);
      });

    const tap = Gesture.Tap()
      .maxDistance(10)
      .onEnd((e, success) => {
        'worklet';
        if (success) {
          scheduleOnRN(handleTapAt, e.x, e.y);
        }
      });

    return Gesture.Race(pan, tap);
  }, [handleScrubMove, handleTapAt]);

  const extractWebCoords = (e: RNPointerEvent): { x: number; y: number } => {
    const native = e.nativeEvent as unknown as {
      offsetX?: number;
      offsetY?: number;
      locationX?: number;
      locationY?: number;
      clientX?: number;
      clientY?: number;
      target?: { getBoundingClientRect?: () => DOMRect };
      currentTarget?: { getBoundingClientRect?: () => DOMRect };
    };
    const rectEl = native.currentTarget ?? native.target;
    if (
      rectEl &&
      typeof rectEl.getBoundingClientRect === 'function' &&
      typeof native.clientX === 'number' &&
      typeof native.clientY === 'number'
    ) {
      const rect = rectEl.getBoundingClientRect();
      return {
        x: native.clientX - rect.left,
        y: native.clientY - rect.top,
      };
    }
    return {
      x: native.locationX ?? native.offsetX ?? 0,
      y: native.locationY ?? native.offsetY ?? 0,
    };
  };

  if (series.length === 0 || !hasData) {
    return (
      <ChartTransition transitionKey={timeframe}>
        <View
          style={[
            styles.emptyBox,
            {
              height,
              borderColor: colors.hairline,
              backgroundColor: colors.canvas,
            },
          ]}
        >
          <Text variant="caption" weight="medium" style={{ color: colors.body }}>
            No activity recorded for {getTimeframeEmptyHint(timeframe)}
          </Text>
          <Text variant="micro" style={{ color: colors.mute }}>
            Trend line populates automatically as entries arrive.
          </Text>
        </View>
      </ChartTransition>
    );
  }

  const primaryLabel =
    mode === 'audit'
      ? 'Audit Events'
      : mode === 'attendance'
      ? 'Active Operators'
      : mode === 'outcomes'
      ? 'Normal Shifts'
      : 'Running Hours';
  const secondaryLabel =
    mode === 'attendance'
      ? 'Shift Logs'
      : mode === 'outcomes'
      ? 'Breakdowns'
      : 'Overtime Hours';
  const primaryColor = mode === 'audit' ? colors.violet : colors.primary;
  const secondaryColor =
    mode === 'attendance'
      ? colors.success
      : mode === 'outcomes'
      ? colors.error
      : colors.warning;
  const unit = mode === 'hours' ? 'h' : '';

  const fmtPrimary = (v: number) =>
    mode === 'hours'
      ? formatChartHours(v)
      : mode === 'outcomes'
      ? `${formatChartNumber(v, 0)} ${v === 1 ? 'entry' : 'entries'}`
      : formatChartNumber(v, 0);
  const fmtSecondary = (v: number) =>
    mode === 'hours'
      ? formatChartHours(v)
      : mode === 'outcomes'
      ? `${formatChartNumber(v, 0)} ${v === 1 ? 'entry' : 'entries'}`
      : `${formatChartNumber(v, 0)} ${v === 1 ? 'log' : 'logs'}`;

  const activeSelection =
    selectionState &&
    selectionState.timeframe === timeframe &&
    selectionState.index >= 0 &&
    selectionState.index < series.length
      ? selectionState
      : null;

  const hasSelection = activeSelection !== null;
  const activeIdx = activeSelection ? activeSelection.index : series.length - 1;
  const activePoint = series[activeIdx];
  const activeOutcomesShares =
    mode === 'outcomes'
      ? (() => {
          const total = activePoint.primary + activePoint.secondary;
          if (total <= 0) return { normalPct: 0, breakdownPct: 0, total: 0 };
          const [normalPct, breakdownPct] = allocatePercentagesTo100(
            [activePoint.primary, activePoint.secondary],
            0
          );
          return { normalPct, breakdownPct, total };
        })()
      : null;
  const ptX = primaryPts[activeIdx].x;
  const ptPrimaryY = primaryPts[activeIdx].y;
  const ptSecondaryY = mode !== 'audit' ? secondaryPts[activeIdx]?.y : undefined;
  const overlappingDots =
    ptSecondaryY !== undefined && Math.abs(ptPrimaryY - ptSecondaryY) < 6;

  // Compute non-covering floating tooltip position anchored directly beside the active line point
  const anchorY =
    activeSelection?.focusSeries === 'secondary' && ptSecondaryY !== undefined
      ? ptSecondaryY
      : ptSecondaryY !== undefined
      ? Math.min(ptPrimaryY, ptSecondaryY)
      : ptPrimaryY;

  const tipW = tooltipSize.width;
  const tipH = tooltipSize.height;
  const tipGap = 12;
  const edgePad = 4;
  const preferLeft = ptX > chartWidth * 0.55;
  const canPlaceRight = ptX + tipGap + tipW <= chartWidth - edgePad;
  const canPlaceLeft = ptX - tipGap - tipW >= edgePad;

  let tipLeft: number;
  let tipTop: number;
  if ((preferLeft && canPlaceLeft) || (!canPlaceRight && canPlaceLeft)) {
    tipLeft = ptX - tipGap - tipW;
    tipTop = clamp(anchorY - tipH / 2, 2, Math.max(2, height - tipH - 2));
  } else if (canPlaceRight) {
    tipLeft = ptX + tipGap;
    tipTop = clamp(anchorY - tipH / 2, 2, Math.max(2, height - tipH - 2));
  } else {
    tipLeft = clamp(ptX - tipW / 2, edgePad, Math.max(edgePad, chartWidth - tipW - edgePad));
    const aboveTop = anchorY - tipH - 12;
    const belowTop = anchorY + 12;
    if (aboveTop >= 2) {
      tipTop = aboveTop;
    } else if (belowTop + tipH <= height - 2) {
      tipTop = belowTop;
    } else {
      const spaceAbove = anchorY;
      const spaceBelow = height - anchorY;
      tipTop =
        spaceAbove >= spaceBelow
          ? 2
          : Math.max(2, height - tipH - 2);
    }
  }

  const firstLabel = series[0]?.label ?? '';
  const midLabel = series[Math.floor(series.length / 2)]?.label ?? '';
  const lastLabel = series[series.length - 1]?.label ?? '';

  const touchOverlay = (
    <View
      style={styles.touchLayer}
      accessibilityRole="adjustable"
      accessibilityLabel={`${primaryLabel} trend chart. ${
        hasSelection
          ? `${formatChartDateTitle(activePoint.date, activePoint.label)}: ${primaryLabel} ${fmtPrimary(
              activePoint.primary
            )}${mode !== 'audit' ? `, ${secondaryLabel} ${fmtSecondary(activePoint.secondary)}` : ''}`
          : 'Tap or drag across the line to inspect daily values'
      }`}
      onPointerEnter={
        Platform.OS === 'web'
          ? (e) => {
              const pType = (e.nativeEvent as unknown as { pointerType?: string }).pointerType ?? 'mouse';
              lastPointerTypeRef.current = pType;
              if (pType !== 'touch') {
                const { x, y } = extractWebCoords(e);
                handleHoverMove(x, y);
              }
            }
          : undefined
      }
      onPointerDown={
        Platform.OS === 'web'
          ? (e) => {
              const pType = (e.nativeEvent as unknown as { pointerType?: string }).pointerType ?? 'mouse';
              lastPointerTypeRef.current = pType;
              if (pType === 'touch') {
                const { x, y } = extractWebCoords(e);
                webTouchRef.current = { startX: x, startY: y, axis: null, scrubbed: false };
              }
            }
          : undefined
      }
      onPointerMove={
        Platform.OS === 'web'
          ? (e) => {
              const pType = (e.nativeEvent as unknown as { pointerType?: string }).pointerType ?? 'mouse';
              lastPointerTypeRef.current = pType;
              const { x, y } = extractWebCoords(e);
              if (pType === 'touch') {
                const st = webTouchRef.current;
                if (!st || st.axis === 'y') return;
                const dx = Math.abs(x - st.startX);
                const dy = Math.abs(y - st.startY);
                if (st.axis === null) {
                  if (dx < 6 && dy < 6) return;
                  if (dy > dx) {
                    st.axis = 'y';
                    return;
                  }
                  st.axis = 'x';
                }
                st.scrubbed = true;
                handleScrubMove(x, y);
              } else {
                handleHoverMove(x, y);
              }
            }
          : undefined
      }
      onPointerLeave={
        Platform.OS === 'web'
          ? (e) => {
              const pType = (e.nativeEvent as unknown as { pointerType?: string }).pointerType ?? 'mouse';
              if (pType !== 'touch') {
                handleHoverLeave();
              }
            }
          : undefined
      }
      onPointerUp={
        Platform.OS === 'web'
          ? (e) => {
              const { x, y } = extractWebCoords(e);
              if (lastPointerTypeRef.current === 'touch') {
                const wasScrub = Boolean(webTouchRef.current?.scrubbed);
                webTouchRef.current = null;
                if (!wasScrub) {
                  handleTapAt(x, y);
                }
              } else {
                handleHoverMove(x, y);
              }
            }
          : undefined
      }
    />
  );

  return (
    <ChartTransition transitionKey={timeframe}>
      <View style={styles.wrapper} onLayout={handleLayout}>
        <View style={styles.topRow}>
          <View style={styles.legendGroup}>
            <View style={styles.legendItem}>
              <View style={[styles.dot, { backgroundColor: primaryColor }]} />
              <Text variant="micro" style={{ color: colors.mute }}>
                {outcomesTotals ? `Normal (${outcomesTotals.normal})` : primaryLabel}
              </Text>
            </View>
            {mode !== 'audit' ? (
              <View style={styles.legendItem}>
                <View style={[styles.dot, { backgroundColor: secondaryColor }]} />
                <Text variant="micro" style={{ color: colors.mute }}>
                  {outcomesTotals ? `Breakdowns (${outcomesTotals.breakdowns})` : secondaryLabel}
                </Text>
              </View>
            ) : null}
          </View>

          <View
            style={[
              styles.readoutPill,
              {
                backgroundColor: colors.hairlineSoft,
                borderColor: hasSelection ? colors.primary : colors.hairline,
              },
            ]}
          >
            <Text variant="mono" style={{ color: colors.mute }}>
              {activePoint.label}:
            </Text>
            <Text variant="mono" weight="semibold" style={{ color: colors.ink }}>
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
            <StaticTrendPaths
              uid={uid}
              chartWidth={chartWidth}
              height={height}
              padTop={padTop}
              padH={padH}
              plotH={plotH}
              hairlineColor={colors.hairline}
              primaryColor={primaryColor}
              secondaryColor={secondaryColor}
              primaryLine={primaryLine}
              primaryArea={primaryArea}
              secondaryLine={secondaryLine}
              showSecondary={mode !== 'audit'}
              revealProgress={revealProgress}
            />

            {hasSelection ? (
              <G>
                <Line
                  x1={ptX}
                  y1={padTop}
                  x2={ptX}
                  y2={padTop + plotH}
                  stroke={colors.mute}
                  strokeOpacity={0.65}
                  strokeDasharray="3 3"
                  strokeWidth={1}
                />
                <Circle
                  cx={ptX}
                  cy={ptPrimaryY}
                  r={8.5}
                  fill={primaryColor}
                  fillOpacity={0.18}
                />
                <Circle
                  cx={ptX}
                  cy={ptPrimaryY}
                  r={4.5}
                  fill={primaryColor}
                  stroke={colors.canvasElevated}
                  strokeWidth={2}
                />
                {ptSecondaryY !== undefined ? (
                  <>
                    <Circle
                      cx={ptX}
                      cy={ptSecondaryY}
                      r={8}
                      fill={secondaryColor}
                      fillOpacity={0.18}
                    />
                    <Circle
                      cx={ptX}
                      cy={ptSecondaryY}
                      r={overlappingDots ? 3 : 4.25}
                      fill={secondaryColor}
                      stroke={colors.canvasElevated}
                      strokeWidth={overlappingDots ? 1.5 : 2}
                    />
                  </>
                ) : null}
              </G>
            ) : null}
          </Svg>

          {Platform.OS !== 'web' ? (
            <GestureDetector gesture={composedGesture}>{touchOverlay}</GestureDetector>
          ) : (
            touchOverlay
          )}

          {hasSelection ? (
            <View
              pointerEvents="none"
              testID="trend-line-tooltip"
              onLayout={handleTooltipLayout}
              style={[
                styles.floatingTooltip,
                {
                  left: tipLeft,
                  top: tipTop,
                  backgroundColor: colors.canvasElevated,
                  borderColor: colors.hairline,
                  shadowColor: colors.ink,
                },
              ]}
            >
              <View
                style={[
                  styles.tooltipHeader,
                  { borderBottomColor: colors.hairline },
                ]}
              >
                <Text variant="micro" weight="semibold" style={{ color: colors.ink }}>
                  {formatChartDateTitle(activePoint.date, activePoint.label)}
                </Text>
              </View>

              <View style={styles.tooltipRows}>
                <View style={styles.tooltipRow}>
                  <View style={[styles.tooltipDot, { backgroundColor: primaryColor }]} />
                  <Text
                    variant="micro"
                    numberOfLines={1}
                    style={[styles.tooltipLabel, { color: colors.body }]}
                  >
                    {primaryLabel}
                  </Text>
                  <Text
                    variant="mono"
                    weight="semibold"
                    style={[styles.tabularText, { color: colors.ink }]}
                  >
                    {fmtPrimary(activePoint.primary)}
                  </Text>
                </View>

                {mode !== 'audit' ? (
                  <View style={styles.tooltipRow}>
                    <View style={[styles.tooltipDot, { backgroundColor: secondaryColor }]} />
                    <Text
                      variant="micro"
                      numberOfLines={1}
                      style={[styles.tooltipLabel, { color: colors.body }]}
                    >
                      {secondaryLabel}
                    </Text>
                    <Text
                      variant="mono"
                      weight="semibold"
                      style={[styles.tabularText, { color: colors.ink }]}
                    >
                      {fmtSecondary(activePoint.secondary)}
                      {activeOutcomesShares ? ` (${activeOutcomesShares.breakdownPct}%)` : ''}
                    </Text>
                  </View>
                ) : null}
                {activeOutcomesShares ? (
                  <View
                    style={[
                      styles.tooltipRow,
                      styles.tooltipTotalRow,
                      { borderTopColor: colors.hairline },
                    ]}
                  >
                    <Text
                      variant="micro"
                      weight="semibold"
                      numberOfLines={1}
                      style={[styles.tooltipLabel, { color: colors.ink }]}
                    >
                      Total
                    </Text>
                    <Text
                      variant="mono"
                      weight="bold"
                      style={[styles.tabularText, { color: colors.ink }]}
                    >
                      {formatChartNumber(activeOutcomesShares.total, 0)}{' '}
                      {activeOutcomesShares.total === 1 ? 'entry' : 'entries'}
                    </Text>
                  </View>
                ) : null}
              </View>
            </View>
          ) : null}
        </View>

        <View style={styles.axisRow}>
          <Text variant="micro" style={{ color: colors.mute }}>
            {firstLabel}
          </Text>
          <Text variant="micro" style={{ color: colors.mute }}>
            {midLabel}
          </Text>
          <Text variant="micro" style={{ color: colors.mute }}>
            {lastLabel}
          </Text>
        </View>
      </View>
    </ChartTransition>
  );
});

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
    minHeight: 44,
    ...Platform.select({
      web: {
        touchAction: 'pan-y',
        userSelect: 'none',
      } as object,
      default: {},
    }),
  },
  floatingTooltip: {
    position: 'absolute',
    zIndex: 30,
    borderRadius: radiusNumeric.sm,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 5,
    minWidth: 144,
    maxWidth: 210,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 10,
    elevation: 4,
  },
  tooltipHeader: {
    paddingBottom: 3,
    marginBottom: 3,
    borderBottomWidth: 1,
  },
  tooltipRows: {
    gap: 2,
  },
  tooltipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  tooltipTotalRow: {
    marginTop: 2,
    paddingTop: 3,
    borderTopWidth: 1,
  },
  tooltipDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  tooltipLabel: {
    flex: 1,
  },
  tabularText: {
    fontVariant: ['tabular-nums'],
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
