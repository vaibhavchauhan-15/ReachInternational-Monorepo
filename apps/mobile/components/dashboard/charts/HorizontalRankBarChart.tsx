import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet, ScrollView, type LayoutChangeEvent } from 'react-native';
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import { Text } from '../../ui/Text';
import { ScrollArea } from '../../ui/ScrollArea';
import { Pressable } from '../../ui/touch/Pressable';
import { useThemeColors } from '../../ui/ThemeProvider';
import {
  INTERACTIVE_MOTION,
  INTERACTIVE_RADII,
  RANK_BAR_METRICS,
  spacingNumeric,
  radiusNumeric,
} from '@reachinternational/design-tokens';
import type { DashboardSeriesItem, DashboardTimeframe } from '@reachinternational/types';
import {
  allocatePercentagesTo100,
  formatChartHours,
  formatChartNumber,
} from '@reachinternational/utils';
import {
  getTimeframeEmptyHint,
  resolveChartToneColor,
  useAnalyticsTimeframe,
  useAnimatedChartNumber,
} from './chartTheme';
import { ChartTransition } from './ChartTransition';

const ANIMATED_ROW_LIMIT = 8;
const DEFAULT_SCROLL_MAX_HEIGHT = 184;
const OVERFLOW_SLOP = 2;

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

interface MobileRankBarRowProps {
  item: DashboardSeriesItem;
  idx: number;
  pct: number;
  sharePct: number;
  formattedVal: string;
  barColor: string;
  isHoursUnit: boolean;
  unit: string;
  secondaryLabel?: string;
  timeframe: DashboardTimeframe;
  isSelected: boolean;
  isDimmed: boolean;
  animateRow: boolean;
  inkColor: string;
  muteColor: string;
  hairlineColor: string;
  hairlineSoftColor: string;
  onSelect: (idx: number) => void;
}

const MobileRankBarRow: React.FC<MobileRankBarRowProps> = React.memo(({
  item,
  idx,
  pct,
  sharePct,
  formattedVal,
  barColor,
  isHoursUnit,
  unit,
  secondaryLabel,
  timeframe,
  isSelected,
  isDimmed,
  animateRow,
  inkColor,
  muteColor,
  hairlineColor,
  hairlineSoftColor,
  onSelect,
}) => {
  const delayMs = Math.min(idx, 6) * 35;

  return (
    <Pressable
      variant="selectorOption"
      haptic="select"
      activeOpacity={INTERACTIVE_MOTION.pressOpacity}
      pressScale={INTERACTIVE_MOTION.pressScaleRow}
      hitSlopToMin48={false}
      onPress={() => onSelect(idx)}
      accessibilityRole="button"
      accessibilityState={{ selected: isSelected }}
      accessibilityLabel={`${item.label}: ${formattedVal} (${sharePct}%)`}
      style={[
        styles.rowBlock,
        isSelected && {
          backgroundColor: hairlineSoftColor,
          borderColor: hairlineColor,
        },
        isDimmed && styles.rowDimmed,
      ]}
    >
      <View style={styles.labelRow}>
        <Text
          variant="caption"
          weight={isSelected ? 'semibold' : 'medium'}
          style={[styles.entityLabel, { color: inkColor }]}
          numberOfLines={2}
        >
          {item.label}
        </Text>
        <View style={styles.valueGroup}>
          {secondaryLabel && item.secondaryValue != null ? (
            <Text variant="micro" style={{ color: muteColor }}>
              {item.secondaryValue} {secondaryLabel} ·
            </Text>
          ) : null}
          {animateRow && item.value > 0 ? (
            <AnimatedRankRowValue
              value={item.value}
              isHoursUnit={isHoursUnit}
              unit={unit}
              timeframe={timeframe}
              delayMs={delayMs}
              color={inkColor}
            />
          ) : (
            <Text
              variant="mono"
              weight="semibold"
              style={[styles.tabularText, { color: item.value > 0 ? inkColor : muteColor }]}
            >
              {formattedVal}
            </Text>
          )}
        </View>
      </View>

      <View style={[styles.track, { backgroundColor: hairlineSoftColor }]}>
        {animateRow ? (
          <AnimatedFillBar
            pct={pct}
            color={barColor}
            opacity={item.value > 0 ? 0.92 : 0.35}
            timeframe={timeframe}
            delayMs={delayMs}
          />
        ) : (
          <View
            style={[
              styles.fill,
              {
                width: `${pct}%`,
                backgroundColor: barColor,
                opacity: item.value > 0 ? 0.92 : 0.35,
              },
            ]}
          />
        )}
      </View>
    </Pressable>
  );
});

export interface HorizontalRankBarChartProps {
  items: DashboardSeriesItem[];
  byTimeframe?: Partial<Record<DashboardTimeframe, DashboardSeriesItem[]>>;
  unit?: string;
  secondaryLabel?: string;
  maxHeight?: number;
  scrollable?: boolean;
  scrollAriaLabel?: string;
}

export const HorizontalRankBarChart: React.FC<HorizontalRankBarChartProps> = React.memo(({
  items,
  byTimeframe,
  unit = 'h',
  secondaryLabel,
  maxHeight = DEFAULT_SCROLL_MAX_HEIGHT,
  scrollable = true,
  scrollAriaLabel = 'Ranked items',
}) => {
  const colors = useThemeColors();
  const timeframe = useAnalyticsTimeframe();
  const scrollRef = useRef<React.ElementRef<typeof ScrollView> | null>(null);
  const containerHeightRef = useRef(0);
  const contentHeightRef = useRef(0);
  const [hasOverflow, setHasOverflow] = useState(false);
  const [selectionState, setSelectionState] = useState<{
    index: number;
    timeframe: DashboardTimeframe;
  } | null>(null);

  const activeItems = useMemo(
    () => byTimeframe?.[timeframe] ?? items,
    [byTimeframe, timeframe, items]
  );
  const hasAny = activeItems.some((i) => i.value > 0 || (i.secondaryValue ?? 0) > 0);
  const isHoursUnit = unit === 'h' || unit === 'hrs';

  const sharePcts = useMemo(
    () => allocatePercentagesTo100(activeItems.map((i) => i.value), 0),
    [activeItems]
  );
  const maxVal = useMemo(
    () => Math.max(...activeItems.map((i) => i.value), 1),
    [activeItems]
  );
  const scaleTicks = useMemo(
    () => [0, Math.round(maxVal * 0.5), Math.ceil(maxVal)],
    [maxVal]
  );

  const formatVal = useCallback(
    (val: number) =>
      isHoursUnit ? formatChartHours(val) : `${formatChartNumber(val, 0)}${unit ? ` ${unit}` : ''}`,
    [isHoursUnit, unit]
  );

  const handleSelectRow = useCallback(
    (idx: number) => {
      setSelectionState((prev) =>
        prev && prev.timeframe === timeframe && prev.index === idx
          ? null
          : { index: idx, timeframe }
      );
    },
    [timeframe]
  );

  const syncOverflow = useCallback(() => {
    if (!scrollable) {
      setHasOverflow(false);
      return;
    }
    const next =
      containerHeightRef.current > 0 &&
      contentHeightRef.current > containerHeightRef.current + OVERFLOW_SLOP;
    setHasOverflow((prev) => (prev === next ? prev : next));
  }, [scrollable]);

  const handleScrollLayout = useCallback(
    (e: LayoutChangeEvent) => {
      containerHeightRef.current = e.nativeEvent.layout.height;
      syncOverflow();
    },
    [syncOverflow]
  );

  const handleScrollContentSizeChange = useCallback(
    (_w: number, h: number) => {
      contentHeightRef.current = h;
      syncOverflow();
    },
    [syncOverflow]
  );

  useEffect(() => {
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [timeframe]);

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
            Contributors appear once operational activity is logged.
          </Text>
        </View>
      </ChartTransition>
    );
  }

  const selectedIdx =
    selectionState && selectionState.timeframe === timeframe && selectionState.index < activeItems.length
      ? selectionState.index
      : null;
  const activeItem = selectedIdx !== null ? activeItems[selectedIdx] : null;
  const activePct = selectedIdx !== null ? sharePcts[selectedIdx] ?? 0 : 0;
  const showScrollChrome = scrollable && hasOverflow;

  const rowList = activeItems.map((item, idx) => {
    const pct = Math.max((item.value / maxVal) * 100, item.value > 0 ? 6 : 0);
    const barColor = resolveChartToneColor(item.tone, colors);
    const isSelected = selectedIdx === idx;
    const isDimmed = selectedIdx !== null && !isSelected;

    return (
      <MobileRankBarRow
        key={item.key}
        item={item}
        idx={idx}
        pct={pct}
        sharePct={sharePcts[idx] ?? 0}
        formattedVal={formatVal(item.value)}
        barColor={barColor}
        isHoursUnit={isHoursUnit}
        unit={unit}
        secondaryLabel={secondaryLabel}
        timeframe={timeframe}
        isSelected={isSelected}
        isDimmed={isDimmed}
        animateRow={idx < ANIMATED_ROW_LIMIT}
        inkColor={colors.ink}
        muteColor={colors.mute}
        hairlineColor={colors.hairline}
        hairlineSoftColor={colors.hairlineSoft}
        onSelect={handleSelectRow}
      />
    );
  });

  return (
    <ChartTransition transitionKey={timeframe}>
      <View style={styles.container}>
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

        {scrollable ? (
          <ScrollArea
            ref={scrollRef}
            testID="rank-bar-scroll-area"
            accessibilityLabel={scrollAriaLabel}
            orientation="vertical"
            visibility="always"
            maxHeight={maxHeight}
            nestedScrollEnabled
            bounces={false}
            onLayout={handleScrollLayout}
            onContentSizeChange={handleScrollContentSizeChange}
            contentContainerStyle={[
              styles.list,
              showScrollChrome && styles.listWithThumb,
            ]}
          >
            {rowList}
          </ScrollArea>
        ) : (
          <View style={styles.list}>{rowList}</View>
        )}

        <View
          style={[
            styles.scaleRow,
            showScrollChrome && [
              styles.scaleRowScrollable,
              { borderTopColor: colors.hairline },
            ],
          ]}
        >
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
  container: {
    gap: spacingNumeric.xs + 2,
  },
  list: {
    gap: spacingNumeric.xs + 2,
  },
  listWithThumb: {
    paddingRight: 10,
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
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: INTERACTIVE_RADII.row,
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
  scaleRowScrollable: {
    borderTopWidth: 1,
    paddingTop: 6,
    paddingRight: 16,
    marginTop: 0,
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
    height: RANK_BAR_METRICS.heightPx,
    width: '100%',
    borderRadius: RANK_BAR_METRICS.radiusPx,
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: RANK_BAR_METRICS.radiusPx,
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
