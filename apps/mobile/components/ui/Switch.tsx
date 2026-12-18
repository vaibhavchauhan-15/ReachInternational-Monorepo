/**
 * ReachInternational Mobile — Canonical Switch Component
 * Smooth iOS HIG / Geist enable-disable toggle switch with Reanimated 4
 * spring physics, interpolateColor track fill, subtle thumb press elongation,
 * zero border clutter, and calibrated tactile haptics.
 */

import React, { useEffect, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Platform,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  ReduceMotion,
  cancelAnimation,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useIsDark } from './ThemeProvider';
import { haptics } from '../../lib/haptics';
import { useReducedMotion } from '../../lib/preferences/useReducedMotion';

export interface SwitchProps {
  value?: boolean;
  checked?: boolean;
  onValueChange?: (value: boolean) => void;
  onCheckedChange?: (checked: boolean) => void;
  disabled?: boolean;
  size?: 'sm' | 'md';
  trackColor?: { false?: string; true?: string };
  thumbColor?: string;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  className?: string;
  testID?: string;
  haptic?: boolean;
}

const SPRING_CONFIG = {
  damping: 24,
  stiffness: 420,
  mass: 0.65,
};

const PRESS_SPRING = {
  damping: 22,
  stiffness: 480,
  mass: 0.6,
};

export const Switch = React.forwardRef<any, SwitchProps>(function Switch(
  {
    value,
    checked,
    onValueChange,
    onCheckedChange,
    disabled = false,
    size = 'md',
    trackColor,
    thumbColor,
    accessibilityLabel,
    style,
    className: _className,
    testID,
    haptic = true,
  },
  ref
) {
  const isDark = useIsDark();
  const prefersReducedMotion = useReducedMotion();

  const isControlled = checked !== undefined || value !== undefined;
  const [uncontrolledChecked, setUncontrolledChecked] = useState(Boolean(checked ?? value ?? false));
  const isChecked = isControlled ? Boolean(checked ?? value) : uncontrolledChecked;

  const isSmall = size === 'sm';
  const trackWidth = isSmall ? 40 : 48;
  const trackHeight = isSmall ? 24 : 28;
  const trackRadius = trackHeight / 2;
  const thumbSize = isSmall ? 20 : 24;
  const thumbRadius = thumbSize / 2;
  const padding = 2;
  const travelDistance = trackWidth - thumbSize - padding * 2;
  const thumbExpandPx = isSmall ? 3 : 4;

  // Canonical Reach Sky Blue active track with calm Apple/Geist inactive track
  const activeTrackColor = trackColor?.true || (isDark ? '#0ea5e9' : '#0284c7');
  const inactiveTrackColor = trackColor?.false || (isDark ? '#27272a' : '#e4e4e7');
  const resolvedThumbColor = thumbColor || '#ffffff';

  const progress = useSharedValue(isChecked ? 1 : 0);
  const pressProgress = useSharedValue(0);

  useEffect(() => {
    const target = isChecked ? 1 : 0;
    cancelAnimation(progress);
    if (prefersReducedMotion) {
      progress.set(withTiming(target, { duration: 80, reduceMotion: ReduceMotion.System }));
    } else {
      progress.set(withSpring(target, { ...SPRING_CONFIG, reduceMotion: ReduceMotion.System }));
    }
  }, [isChecked, prefersReducedMotion, progress]);

  const trackAnimatedStyle = useAnimatedStyle(() => {
    'worklet';
    return {
      backgroundColor: interpolateColor(
        progress.get(),
        [0, 1],
        [inactiveTrackColor, activeTrackColor]
      ),
    };
  });

  const thumbAnimatedStyle = useAnimatedStyle(() => {
    'worklet';
    const p = progress.get();
    const press = pressProgress.get();
    const stretch = prefersReducedMotion ? 0 : press * thumbExpandPx;
    // Anchor right edge when checked so thumb stretches inward cleanly on press
    const shiftX = p * travelDistance - p * stretch;
    return {
      width: thumbSize + stretch,
      transform: [{ translateX: shiftX }],
    };
  });

  const handlePressIn = () => {
    if (disabled || prefersReducedMotion) return;
    pressProgress.set(
      withSpring(1, { ...PRESS_SPRING, reduceMotion: ReduceMotion.System })
    );
  };

  const handlePressOut = () => {
    if (prefersReducedMotion) {
      pressProgress.set(0);
      return;
    }
    pressProgress.set(
      withSpring(0, { ...PRESS_SPRING, reduceMotion: ReduceMotion.System })
    );
  };

  const handlePress = () => {
    if (disabled) return;
    const nextVal = !isChecked;

    if (!isControlled) {
      setUncontrolledChecked(nextVal);
    }

    const target = nextVal ? 1 : 0;
    cancelAnimation(progress);
    if (prefersReducedMotion) {
      progress.set(withTiming(target, { duration: 80, reduceMotion: ReduceMotion.System }));
    } else {
      progress.set(withSpring(target, { ...SPRING_CONFIG, reduceMotion: ReduceMotion.System }));
    }

    if (haptic) {
      haptics.toggle(nextVal);
    }
    onValueChange?.(nextVal);
    onCheckedChange?.(nextVal);
  };

  return (
    <Pressable
      ref={ref}
      role="switch"
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: isChecked, disabled }}
      aria-checked={isChecked}
      android_ripple={undefined}
      disabled={disabled}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      onPress={handlePress}
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      style={[
        styles.pressable,
        {
          width: trackWidth,
          height: trackHeight,
          opacity: disabled ? 0.42 : 1,
        },
        Platform.OS === 'web' &&
          ({
            cursor: disabled ? 'not-allowed' : 'pointer',
            outlineStyle: 'none',
            WebkitTapHighlightColor: 'transparent',
            userSelect: 'none',
            touchAction: 'manipulation',
          } as any),
        style,
      ]}
      testID={testID}
    >
      <Animated.View
        style={[
          styles.track,
          {
            width: trackWidth,
            height: trackHeight,
            borderRadius: trackRadius,
            backgroundColor: inactiveTrackColor,
          },
          trackAnimatedStyle,
        ]}
      >
        <Animated.View
          pointerEvents="none"
          style={[
            styles.thumb,
            {
              width: thumbSize,
              height: thumbSize,
              borderRadius: thumbRadius,
              backgroundColor: resolvedThumbColor,
              top: padding,
              left: padding,
            },
            thumbAnimatedStyle,
          ]}
        />
      </Animated.View>
    </Pressable>
  );
});

Switch.displayName = 'Switch';

const styles = StyleSheet.create({
  pressable: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  track: {
    overflow: 'hidden',
    position: 'relative',
    justifyContent: 'center',
  },
  thumb: {
    position: 'absolute',
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 1.5 },
        shadowOpacity: 0.16,
        shadowRadius: 2,
      },
      android: {
        elevation: 2,
      },
      web: {
        boxShadow: '0 1px 3px rgba(0, 0, 0, 0.18)',
      } as any,
      default: {},
    }),
  },
});

export default Switch;
