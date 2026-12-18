/**
 * ReachInternational Mobile — UI-Thread Collapsible Container
 * Smooth 60fps expand/collapse container powered by Reanimated & react-native-worklets.
 * Replaces abrupt conditional mounts and LayoutAnimation calls with crisp height,
 * opacity, and vertical glide transitions while respecting reduced motion.
 */

import React, { useEffect, useState } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  ReduceMotion,
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useReducedMotion } from '../../lib/preferences/useReducedMotion';

export interface MotionCollapsibleProps {
  expanded: boolean;
  /** Maximum height envelope when full measurement hasn't occurred yet */
  maxHeight?: number;
  /** Open transition duration in ms (default 220ms) */
  openDurationMs?: number;
  /** Close transition duration in ms (default 170ms) */
  closeDurationMs?: number;
  /** Optional subtle vertical enter/exit offset in px (default 4) */
  slideOffset?: number;
  style?: StyleProp<ViewStyle>;
  contentContainerStyle?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

const OPEN_EASING = Easing.bezier(0.16, 1, 0.3, 1);
const CLOSE_EASING = Easing.bezier(0.3, 0, 0.8, 0.15);

export const MotionCollapsible: React.FC<MotionCollapsibleProps> = ({
  expanded,
  maxHeight = 420,
  openDurationMs = 220,
  closeDurationMs = 170,
  slideOffset = 4,
  style,
  contentContainerStyle,
  children,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [shouldRender, setShouldRender] = useState(expanded);
  const progress = useSharedValue(expanded ? 1 : 0);
  const measuredHeight = useSharedValue(0);
  const fallbackMaxHeight = useSharedValue(maxHeight);

  useEffect(() => {
    fallbackMaxHeight.value = maxHeight;
  }, [maxHeight, fallbackMaxHeight]);

  useEffect(() => {
    cancelAnimation(progress);

    if (expanded) {
      setShouldRender(true);
      if (prefersReducedMotion) {
        progress.value = 1;
      } else {
        progress.value = withTiming(1, {
          duration: openDurationMs,
          easing: OPEN_EASING,
          reduceMotion: ReduceMotion.System,
        });
      }
    } else {
      if (prefersReducedMotion) {
        progress.value = 0;
        setShouldRender(false);
      } else {
        progress.value = withTiming(
          0,
          {
            duration: closeDurationMs,
            easing: CLOSE_EASING,
            reduceMotion: ReduceMotion.System,
          },
          (finished) => {
            'worklet';
            if (finished) {
              scheduleOnRN(setShouldRender, false);
            }
          }
        );
      }
    }
  }, [expanded, prefersReducedMotion, openDurationMs, closeDurationMs, progress]);

  const containerAnimatedStyle = useAnimatedStyle(() => {
    'worklet';
    const p = progress.value;
    const cap = measuredHeight.value > 0 ? measuredHeight.value : fallbackMaxHeight.value;
    return {
      opacity: interpolate(p, [0, 0.25, 1], [0, 0.65, 1]),
      maxHeight: interpolate(p, [0, 1], [0, cap]),
      overflow: 'hidden',
      transform: [
        { translateY: interpolate(p, [0, 1], [-slideOffset, 0]) },
      ],
    };
  });

  if (!shouldRender) {
    return null;
  }

  return (
    <Animated.View style={[containerAnimatedStyle, style]}>
      <View
        style={contentContainerStyle}
        onLayout={(e) => {
          const h = Math.ceil(e.nativeEvent.layout.height);
          if (h > 0 && h > measuredHeight.value) {
            measuredHeight.value = h;
          }
        }}
      >
        {children}
      </View>
    </Animated.View>
  );
};

export default MotionCollapsible;
