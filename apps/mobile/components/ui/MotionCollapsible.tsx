/**
 * ReachInternational Mobile — UI-Thread Collapsible Container
 * Smooth 60/120fps expand/collapse container powered by Reanimated 4 & react-native-worklets.
 *
 * Guarantees across iOS, Android (Fabric/New Arch), and Expo Web:
 * - Measures exact natural inner height (grows AND shrinks dynamically on text, font-scale, or rotation changes).
 * - Never interpolates to a hardcoded `maxHeight` ceiling on first open (eliminates overshoot snaps).
 * - Supports interruptible spring physics (`spring` prop) and external `progressValue` sharing.
 * - Uses compiler-safe `.get()` / `.set()` shared values with zero `useAnimatedStyle` deps arrays.
 * - Honors `useReducedMotion` + `ReduceMotion.System`.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  ReduceMotion,
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useReducedMotion } from '../../lib/preferences/useReducedMotion';

/**
 * Retains the last truthy value so error/warning banners keep their exact text,
 * icon, and tone while `MotionCollapsible` smoothly shrinks them to 0px.
 */
export function useRetainedValue<T>(value: T): T {
  const isPresent =
    value !== null && value !== undefined && value !== false && value !== '';
  const [retained, setRetained] = useState<T>(value);

  if (isPresent && !Object.is(retained, value)) {
    setRetained(value);
  }

  return isPresent ? value : retained;
}

export interface MotionCollapsibleSpringConfig {
  openDurationMs: number;
  closeDurationMs: number;
  openDampingRatio: number;
  closeDampingRatio: number;
}

export interface MotionCollapsibleProps {
  expanded: boolean;
  /** Optional legacy hint retained for backwards compatibility; exact layout height is always measured. */
  maxHeight?: number;
  /** Open transition duration in ms (default 260ms, matches Web MotionCollapse). */
  openDurationMs?: number;
  /** Close transition duration in ms (default 200ms, matches Web MotionCollapse). */
  closeDurationMs?: number;
  /** Optional spring physics matching MorphMotion inline/container transforms */
  spring?: MotionCollapsibleSpringConfig;
  /** Optional externally owned shared progress (0..1) so parent surfaces stay frame-locked */
  sharedProgress?: SharedValue<number>;
  /** Subtle vertical enter/exit offset in px (default 4). */
  slideOffset?: number;
  /** Padding applied inside the clipped track so gaps collapse seamlessly to 0px. */
  spacingTop?: number;
  /** Padding applied inside the clipped track so gaps collapse seamlessly to 0px. */
  spacingBottom?: number;
  /** Allow overflow once settled open (useful for focus rings or nested menus). */
  allowOverflowWhenOpen?: boolean;
  style?: StyleProp<ViewStyle>;
  contentContainerStyle?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

const OPEN_EASING = Easing.bezier(0.32, 0.72, 0, 1);
const CLOSE_EASING = Easing.bezier(0.4, 0, 0.2, 1);
const RESIZE_DURATION_MS = 190;

export const MotionCollapsible: React.FC<MotionCollapsibleProps> = ({
  expanded,
  openDurationMs = 260,
  closeDurationMs = 200,
  spring,
  sharedProgress,
  slideOffset = 4,
  spacingTop = 0,
  spacingBottom = 0,
  allowOverflowWhenOpen = false,
  style,
  contentContainerStyle,
  children,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [shouldRender, setShouldRender] = useState(expanded);
  const [prevExpanded, setPrevExpanded] = useState(expanded);

  const internalProgress = useSharedValue(expanded ? 1 : 0);
  const progress = sharedProgress ?? internalProgress;
  const measuredHeight = useSharedValue(0);
  const hasMeasured = useSharedValue(0);
  const pendingOpen = useSharedValue(0);
  const isAnimating = useSharedValue(0);
  const isOpenSV = useSharedValue(expanded ? 1 : 0);
  const slideOffsetSV = useSharedValue(slideOffset);
  const reducedSV = useSharedValue(prefersReducedMotion ? 1 : 0);
  const overflowSV = useSharedValue(allowOverflowWhenOpen ? 1 : 0);

  useEffect(() => {
    slideOffsetSV.set(slideOffset);
    reducedSV.set(prefersReducedMotion ? 1 : 0);
    overflowSV.set(allowOverflowWhenOpen ? 1 : 0);
  }, [
    slideOffset,
    prefersReducedMotion,
    allowOverflowWhenOpen,
    slideOffsetSV,
    reducedSV,
    overflowSV,
  ]);

  if (expanded !== prevExpanded) {
    setPrevExpanded(expanded);
    if (expanded && !shouldRender) {
      setShouldRender(true);
    }
  }

  useEffect(() => {
    isOpenSV.set(expanded ? 1 : 0);
    cancelAnimation(progress);
    cancelAnimation(measuredHeight);

    const finishOpen = (finished?: boolean) => {
      'worklet';
      if (finished && isOpenSV.get() === 1) {
        isAnimating.set(0);
      }
    };

    const finishClose = (finished?: boolean) => {
      'worklet';
      if (finished && isOpenSV.get() === 0) {
        isAnimating.set(0);
        scheduleOnRN(setShouldRender, false);
      }
    };

    if (expanded) {
      if (prefersReducedMotion) {
        pendingOpen.set(0);
        isAnimating.set(0);
        progress.set(1);
        return;
      }

      if (hasMeasured.get() === 1 && measuredHeight.get() > 0) {
        pendingOpen.set(0);
        isAnimating.set(1);
        progress.set(
          spring
            ? withSpring(
                1,
                {
                  duration: spring.openDurationMs,
                  dampingRatio: spring.openDampingRatio,
                  overshootClamping: true,
                  reduceMotion: ReduceMotion.System,
                },
                finishOpen
              )
            : withTiming(
                1,
                {
                  duration: openDurationMs,
                  easing: OPEN_EASING,
                  reduceMotion: ReduceMotion.System,
                },
                finishOpen
              )
        );
      } else {
        // Measure exact natural height first before animating from 0 -> exact h.
        pendingOpen.set(1);
        isAnimating.set(1);
        progress.set(0);
      }
      return;
    }

    pendingOpen.set(0);
    if (prefersReducedMotion) {
      isAnimating.set(0);
      progress.set(0);
      setShouldRender(false);
      return;
    }

    if (hasMeasured.get() === 0 || measuredHeight.get() <= 0) {
      isAnimating.set(0);
      progress.set(0);
      setShouldRender(false);
      return;
    }

    isAnimating.set(1);
    progress.set(
      spring
        ? withSpring(
            0,
            {
              duration: spring.closeDurationMs,
              dampingRatio: spring.closeDampingRatio,
              overshootClamping: true,
              reduceMotion: ReduceMotion.System,
            },
            finishClose
          )
        : withTiming(
            0,
            {
              duration: closeDurationMs,
              easing: CLOSE_EASING,
              reduceMotion: ReduceMotion.System,
            },
            finishClose
          )
    );
  }, [
    expanded,
    prefersReducedMotion,
    openDurationMs,
    closeDurationMs,
    spring,
    progress,
    measuredHeight,
    hasMeasured,
    pendingOpen,
    isAnimating,
    isOpenSV,
  ]);

  const handleContentLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const h = Math.ceil(e.nativeEvent.layout.height);
      if (h <= 0) return;

      const prevH = measuredHeight.get();
      const alreadyMeasured = hasMeasured.get() === 1;
      hasMeasured.set(1);

      if (pendingOpen.get() === 1 && isOpenSV.get() === 1) {
        measuredHeight.set(h);
        pendingOpen.set(0);
        if (prefersReducedMotion) {
          isAnimating.set(0);
          progress.set(1);
        } else {
          isAnimating.set(1);
          const onDone = (finished?: boolean) => {
            'worklet';
            if (finished && isOpenSV.get() === 1) {
              isAnimating.set(0);
            }
          };
          progress.set(
            spring
              ? withSpring(
                  1,
                  {
                    duration: spring.openDurationMs,
                    dampingRatio: spring.openDampingRatio,
                    overshootClamping: true,
                    reduceMotion: ReduceMotion.System,
                  },
                  onDone
                )
              : withTiming(
                  1,
                  {
                    duration: openDurationMs,
                    easing: OPEN_EASING,
                    reduceMotion: ReduceMotion.System,
                  },
                  onDone
                )
          );
        }
        return;
      }

      if (!alreadyMeasured || Math.abs(h - prevH) <= 1) {
        if (!alreadyMeasured) measuredHeight.set(h);
        return;
      }

      if (isOpenSV.get() === 1) {
        if (prefersReducedMotion || progress.get() < 1) {
          measuredHeight.set(h);
        } else {
          // Dynamically grow OR shrink height smoothly when open content changes.
          isAnimating.set(1);
          measuredHeight.set(
            withTiming(
              h,
              {
                duration: RESIZE_DURATION_MS,
                easing: OPEN_EASING,
                reduceMotion: ReduceMotion.System,
              },
              (finished) => {
                'worklet';
                if (finished && isOpenSV.get() === 1) {
                  isAnimating.set(0);
                }
              }
            )
          );
        }
      } else {
        measuredHeight.set(h);
      }
    },
    [
      measuredHeight,
      hasMeasured,
      pendingOpen,
      isOpenSV,
      isAnimating,
      progress,
      prefersReducedMotion,
      openDurationMs,
      spring,
    ]
  );

  const containerAnimatedStyle = useAnimatedStyle(() => {
    'worklet';
    const p = progress.get();
    const h = measuredHeight.get();
    const animating = isAnimating.get() === 1;
    const waitingMeasure = pendingOpen.get() === 1 && hasMeasured.get() === 0;
    const isOpen = isOpenSV.get() === 1;
    const offset = slideOffsetSV.get();
    const reduced = reducedSV.get() === 1;

    if (waitingMeasure) {
      return {
        height: 0,
        opacity: 0,
        overflow: 'hidden',
        transform: [{ translateY: -offset }],
      };
    }

    if (!animating && isOpen && p >= 0.999) {
      return {
        opacity: 1,
        overflow: overflowSV.get() === 1 ? 'visible' : 'hidden',
        transform: [{ translateY: 0 }],
      };
    }

    return {
      height: Math.max(0, h * p),
      opacity: interpolate(p, [0, 0.25, 1], [0, 0.7, 1]),
      overflow: 'hidden',
      transform: [
        {
          translateY: reduced ? 0 : interpolate(p, [0, 1], [-offset, 0]),
        },
      ],
    };
  });

  const innerAnimatedStyle = useAnimatedStyle(() => {
    'worklet';
    const detachForMeasure =
      isAnimating.get() === 1 ||
      (pendingOpen.get() === 1 && hasMeasured.get() === 0);

    if (detachForMeasure) {
      return {
        position: 'absolute',
        left: 0,
        right: 0,
        top: 0,
      };
    }

    return {
      position: 'relative',
    };
  });

  if (!shouldRender) {
    return null;
  }

  return (
    <Animated.View style={[containerAnimatedStyle, style]}>
      <Animated.View
        onLayout={handleContentLayout}
        style={[
          innerAnimatedStyle,
          spacingTop > 0 || spacingBottom > 0
            ? { paddingTop: spacingTop, paddingBottom: spacingBottom }
            : null,
          contentContainerStyle,
        ]}
      >
        {children}
      </Animated.View>
    </Animated.View>
  );
};

export default MotionCollapsible;
