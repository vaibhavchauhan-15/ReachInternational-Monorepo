/**
 * ReachInternational Mobile — Animated Popover Surface & Hook
 * Shared Reanimated 4 UI-thread enter/exit (opacity, scale, vertical glide)
 * with deferred unmount until closing transition settles.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  ReduceMotion,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useMotion } from '../../../lib/motion/useMotion';

const OPEN_SPRING = { stiffness: 460, damping: 32, mass: 0.75 };
const CLOSE_EASING = Easing.bezier(0.3, 0, 0.8, 0.15);

/**
 * Coordinates mount lifecycle + smooth open/close shared values for floating menus/popovers.
 */
export function usePopoverSurfaceMotion(visible: boolean, slideOffset = -6) {
  const { isReduced } = useMotion();
  const [mounted, setMounted] = useState(visible);

  const opacity = useSharedValue(visible ? 1 : 0);
  const scale = useSharedValue(visible ? 1 : 0.96);
  const translateY = useSharedValue(visible ? 0 : slideOffset);

  const isVisibleRef = useRef(visible);
  isVisibleRef.current = visible;

  const handleCloseSettled = useCallback(() => {
    if (isVisibleRef.current) return;
    setMounted(false);
  }, []);

  useEffect(() => {
    cancelAnimation(opacity);
    cancelAnimation(scale);
    cancelAnimation(translateY);

    if (visible) {
      setMounted(true);
      if (isReduced) {
        opacity.set(1);
        scale.set(1);
        translateY.set(0);
      } else {
        opacity.set(0);
        scale.set(0.96);
        translateY.set(slideOffset);
        const raf = requestAnimationFrame(() => {
          if (!isVisibleRef.current) return;
          opacity.set(
            withTiming(1, {
              duration: 145,
              easing: Easing.bezier(0.16, 1, 0.3, 1),
              reduceMotion: ReduceMotion.System,
            })
          );
          scale.set(
            withSpring(1, {
              ...OPEN_SPRING,
              reduceMotion: ReduceMotion.System,
            })
          );
          translateY.set(
            withSpring(0, {
              ...OPEN_SPRING,
              reduceMotion: ReduceMotion.System,
            })
          );
        });
        return () => cancelAnimationFrame(raf);
      }
    } else if (mounted) {
      if (isReduced) {
        opacity.set(0);
        scale.set(1);
        translateY.set(0);
        setMounted(false);
      } else {
        opacity.set(
          withTiming(0, {
            duration: 110,
            easing: CLOSE_EASING,
            reduceMotion: ReduceMotion.System,
          })
        );
        scale.set(
          withTiming(0.96, {
            duration: 110,
            easing: CLOSE_EASING,
            reduceMotion: ReduceMotion.System,
          })
        );
        translateY.set(
          withTiming(
            slideOffset,
            {
              duration: 110,
              easing: CLOSE_EASING,
              reduceMotion: ReduceMotion.System,
            },
            (finished) => {
              'worklet';
              if (finished) {
                scheduleOnRN(handleCloseSettled);
              }
            }
          )
        );
      }
    }
  }, [visible, mounted, isReduced, slideOffset, opacity, scale, translateY, handleCloseSettled]);

  const animatedStyle = useAnimatedStyle(() => {
    'worklet';
    return {
      opacity: opacity.get(),
      transform: [
        { translateY: translateY.get() },
        { scale: scale.get() },
      ],
    };
  });

  return { mounted, animatedStyle };
}

export interface MotionPopoverSurfaceProps {
  style?: StyleProp<ViewStyle>;
  animatedStyle: React.ComponentProps<typeof Animated.View>['style'];
  children: React.ReactNode;
}

export const MotionPopoverSurface: React.FC<MotionPopoverSurfaceProps> = ({
  style,
  animatedStyle,
  children,
}) => {
  return <Animated.View style={[style, animatedStyle]}>{children}</Animated.View>;
};
