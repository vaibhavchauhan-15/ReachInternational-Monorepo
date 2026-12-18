/**
 * ReachInternational Mobile — React Native Reusables Progress Component
 * Official RNR Progress primitive powered by @rn-primitives/progress.
 */

import { cn } from '@/lib/utils';
import * as ProgressPrimitive from '@rn-primitives/progress';
import { Platform, StyleSheet, View } from 'react-native';
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useDerivedValue,
  withSpring,
} from 'react-native-reanimated';
import { DARK_THEME, LIGHT_THEME, useIsDark } from '../../lib/theming';
import { withAlpha } from '../../lib/theming/tone';

const LIGHT_TRACK_BG = withAlpha(LIGHT_THEME.colors.primary, 0.2);
const DARK_TRACK_BG = withAlpha(DARK_THEME.colors.primary, 0.2);

function Progress({
  className,
  value,
  indicatorClassName,
  style,
  ...props
}: React.ComponentProps<typeof ProgressPrimitive.Root> & {
  indicatorClassName?: string;
}) {
  const isDark = useIsDark();

  return (
    <ProgressPrimitive.Root
      className={
        Platform.OS === 'web'
          ? cn('bg-primary/20 relative h-2 w-full overflow-hidden rounded-full', className)
          : className
      }
      style={
        Platform.OS !== 'web'
          ? [
              nativeStyles.track,
              { backgroundColor: isDark ? DARK_TRACK_BG : LIGHT_TRACK_BG },
              style,
            ]
          : style
      }
      {...props}
    >
      <Indicator value={value} className={indicatorClassName} />
    </ProgressPrimitive.Root>
  );
}

function WebIndicator({ value, className }: { value: number | undefined | null; className?: string }) {
  if (Platform.OS !== 'web') {
    return null;
  }

  return (
    <View
      className={cn('bg-primary h-full w-full flex-1 transition-all', className)}
      style={{ transform: `translateX(-${100 - (value ?? 0)}%)` }}
    >
      <ProgressPrimitive.Indicator className={cn('h-full w-full', className)} />
    </View>
  );
}

function NativeIndicator({ value, className }: { value: number | undefined | null; className?: string }) {
  const isDark = useIsDark();
  const progress = useDerivedValue(() => value ?? 0);

  const indicator = useAnimatedStyle(() => {
    'worklet';
    return {
      width: withSpring(
        `${interpolate(progress.value, [0, 100], [1, 100], Extrapolation.CLAMP)}%`,
        { overshootClamping: true }
      ),
    };
  });

  if (Platform.OS === 'web') {
    return null;
  }

  return (
    <ProgressPrimitive.Indicator asChild>
      <Animated.View
        className={className}
        style={[
          nativeStyles.indicator,
          { backgroundColor: isDark ? DARK_THEME.colors.primary : LIGHT_THEME.colors.primary },
          indicator,
        ]}
      />
    </ProgressPrimitive.Indicator>
  );
}

const nativeStyles = StyleSheet.create({
  track: {
    position: 'relative',
    height: 8,
    width: '100%',
    overflow: 'hidden',
    borderRadius: 9999,
  },
  indicator: {
    height: '100%',
  },
});

const Indicator = Platform.select({
  web: WebIndicator,
  native: NativeIndicator,
  default: () => null,
});

export { Progress };
