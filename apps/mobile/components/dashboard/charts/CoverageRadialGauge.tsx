import React, { useEffect } from 'react';
import { View, StyleSheet } from 'react-native';
import Svg, { Circle, G } from 'react-native-svg';
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedProps,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { Text } from '../../ui/Text';
import { useTheme } from '../../ui/ThemeProvider';
import { spacingNumeric } from '@reachinternational/design-tokens';
import type { DashboardChartTone, DashboardTimeframe } from '@reachinternational/types';
import {
  resolveChartToneColor,
  useAnalyticsTimeframe,
  useAnimatedChartNumber,
} from './chartTheme';
import { useDashboardBreakpoints } from '../../../lib/hooks/useDashboardBreakpoints';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

export interface CoverageRadialGaugeSlice {
  completed: number;
  total: number;
  label: string;
  sublabel?: string;
  tone?: DashboardChartTone;
}

export interface CoverageRadialGaugeProps {
  completed: number;
  total: number;
  label: string;
  sublabel?: string;
  tone?: DashboardChartTone;
  byTimeframe?: Partial<Record<DashboardTimeframe, CoverageRadialGaugeSlice>>;
  size?: number;
}

export const CoverageRadialGauge: React.FC<CoverageRadialGaugeProps> = ({
  completed,
  total,
  label,
  sublabel,
  tone = 'primary',
  byTimeframe,
  size = 112,
}) => {
  const { theme } = useTheme();
  const { isMobile } = useDashboardBreakpoints();
  const timeframe = useAnalyticsTimeframe();
  const slice = byTimeframe?.[timeframe];

  const activeCompleted = slice?.completed ?? completed;
  const activeTotal = slice?.total ?? total;
  const activeLabel = slice?.label ?? label;
  const activeSublabel = slice?.sublabel ?? sublabel;
  const activeTone = slice?.tone ?? tone;

  const safeTotal = Math.max(activeTotal, 0);
  const ratio = safeTotal > 0 ? Math.min(Math.max(activeCompleted / safeTotal, 0), 1) : 0;
  const pct = Math.round(ratio * 100);
  const strokeWidth = 10;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const targetOffset = circumference * (1 - ratio);
  const strokeColor = resolveChartToneColor(activeTone, theme.colors);
  const animatedPct = useAnimatedChartNumber(pct, `${timeframe}-${pct}`, { durationMs: 540 });

  const animatedOffset = useSharedValue(circumference);

  useEffect(() => {
    animatedOffset.value = circumference;
    animatedOffset.value = withTiming(targetOffset, {
      duration: 540,
      easing: Easing.out(Easing.cubic),
      reduceMotion: ReduceMotion.System,
    });
  }, [targetOffset, circumference, timeframe, animatedOffset]);

  const animatedCircleProps = useAnimatedProps(() => {
    'worklet';
    return {
      strokeDashoffset: animatedOffset.value,
    };
  });

  return (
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
            <AnimatedCircle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke={strokeColor}
              strokeWidth={strokeWidth}
              strokeLinecap="round"
              strokeDasharray={`${circumference} ${circumference}`}
              animatedProps={animatedCircleProps}
            />
          </G>
        </Svg>
        <View style={styles.centerOverlay}>
          <Text variant="title" weight="bold" style={[styles.tabularText, { color: theme.colors.ink }]}>
            {animatedPct}%
          </Text>
          <Text variant="micro" style={{ color: theme.colors.mute }}>
            {activeCompleted}/{safeTotal}
          </Text>
        </View>
      </View>

      <View style={styles.textCol}>
        <Text
          variant="subheading"
          weight="semibold"
          style={[!isMobile ? styles.textLeft : styles.textCenter, { color: theme.colors.ink }]}
        >
          {activeLabel}
        </Text>
        {activeSublabel ? (
          <Text
            variant="caption"
            style={[!isMobile ? styles.textLeft : styles.textCenter, { color: theme.colors.mute }]}
          >
            {activeSublabel}
          </Text>
        ) : null}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'column',
    alignItems: 'center',
    gap: spacingNumeric.sm,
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
  tabularText: {
    fontVariant: ['tabular-nums'],
  },
  textCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  textCenter: {
    textAlign: 'center',
  },
  textLeft: {
    textAlign: 'left',
  },
});
