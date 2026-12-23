/**
 * ReachInternational Mobile — Canonical UI-Thread Tab Transition Primitives
 *
 * Provides 60/120fps Reanimated 4 directional shared-axis crossfade & glide
 * transitions across all mobile segmented tab interfaces:
 * - `MotionTabPane` (`mode="fill"` for independent-scroll stages like Operations,
 *   `mode="flow"` for outer-ScrollView stages like Machine Details)
 * - `MotionDirectionalContent` (for single-feed view switches like Daily Running Logs)
 * - `TAB_PILL_SPRING` (unified critically-damped spring matching ToggleSwitch pill motion)
 *
 * Respects OS/app Reduced Motion (`ReduceMotion.System`) and settles inactive
 * kept-alive panes to `display: 'none'` so offscreen GPU layers and touches stay zero.
 */

import React, {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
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

export const TAB_PILL_SPRING = {
  stiffness: 420,
  damping: 34,
  mass: 0.8,
} as const;

export const TAB_ENTER_DURATION_MS = 220;
export const TAB_EXIT_DURATION_MS = 140;

export const TAB_ENTER_EASING = Easing.bezier(0.22, 1, 0.36, 1);
export const TAB_EXIT_EASING = Easing.bezier(0.32, 0.72, 0, 1);

export type MotionTabPaneMode = 'fill' | 'flow';

interface MotionTabGroupContextValue {
  isGroupSwitch: boolean;
  direction: 1 | -1;
}

const MotionTabGroupContext = createContext<MotionTabGroupContextValue | null>(null);

export interface MotionTabGroupProps {
  activeIndex: number;
  children: React.ReactNode;
}

/**
 * Coordinates directional tab transitions across lazily mounted `MotionTabPane`
 * children so first-time tab visits glide in instead of snapping on initial mount.
 */
export const MotionTabGroup: React.FC<MotionTabGroupProps> = ({ activeIndex, children }) => {
  const hasMountedRef = useRef(false);
  const committedIndexRef = useRef(activeIndex);

  const isGroupSwitch = hasMountedRef.current && committedIndexRef.current !== activeIndex;
  const direction: 1 | -1 = activeIndex >= committedIndexRef.current ? 1 : -1;

  useLayoutEffect(() => {
    hasMountedRef.current = true;
    committedIndexRef.current = activeIndex;
  }, [activeIndex]);

  const value = useMemo<MotionTabGroupContextValue>(
    () => ({ isGroupSwitch, direction }),
    [isGroupSwitch, direction]
  );

  return <MotionTabGroupContext.Provider value={value}>{children}</MotionTabGroupContext.Provider>;
};

export interface MotionTabPaneProps {
  active: boolean;
  /** Ordered tab index used to determine left/right glide direction */
  index: number;
  /** Currently selected tab index */
  activeIndex: number;
  /** `'fill'` uses absoluteFill (fixed stage); `'flow'` uses normal flow when active (outer ScrollView) */
  mode?: MotionTabPaneMode;
  /** Horizontal shared-axis travel distance in dp (default 16) */
  distance?: number;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

export const MotionTabPane: React.FC<MotionTabPaneProps> = ({
  active,
  index,
  activeIndex,
  mode = 'fill',
  distance = 16,
  style,
  children,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const groupCtx = useContext(MotionTabGroupContext);

  const enterOnMountRef = useRef(Boolean(active && groupCtx?.isGroupSwitch && !prefersReducedMotion));
  const mountDirectionRef = useRef<1 | -1>(groupCtx?.direction ?? 1);

  const progress = useSharedValue(active ? (enterOnMountRef.current ? 0 : 1) : 0);
  const translateOffset = useSharedValue(
    enterOnMountRef.current ? mountDirectionRef.current * distance : 0
  );

  const isFirstRender = useRef(true);
  const prevActiveRef = useRef(active);
  const prevActiveIndexRef = useRef(activeIndex);
  const [paneState, setPaneState] = useState<'active' | 'exiting' | 'hidden'>(
    active ? 'active' : 'hidden'
  );

  useLayoutEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      prevActiveRef.current = active;
      prevActiveIndexRef.current = activeIndex;

      if (active && enterOnMountRef.current && !prefersReducedMotion) {
        setPaneState('active');
        translateOffset.value = mountDirectionRef.current * distance;
        progress.value = 0;
        progress.value = withTiming(1, {
          duration: TAB_ENTER_DURATION_MS,
          easing: TAB_ENTER_EASING,
          reduceMotion: ReduceMotion.System,
        });
        return;
      }

      progress.value = active ? 1 : 0;
      translateOffset.value = 0;
      setPaneState(active ? 'active' : 'hidden');
      return;
    }

    const wasActive = prevActiveRef.current;
    const prevIdx = prevActiveIndexRef.current;
    prevActiveRef.current = active;
    prevActiveIndexRef.current = activeIndex;

    if (active && !wasActive) {
      const dir = index >= prevIdx ? 1 : -1;
      cancelAnimation(progress);
      setPaneState('active');

      if (prefersReducedMotion) {
        translateOffset.value = 0;
        progress.value = 1;
        return;
      }

      translateOffset.value = dir * distance;
      progress.value = 0;
      progress.value = withTiming(1, {
        duration: TAB_ENTER_DURATION_MS,
        easing: TAB_ENTER_EASING,
        reduceMotion: ReduceMotion.System,
      });
      return;
    }

    if (!active && wasActive) {
      const dir = activeIndex >= index ? 1 : -1;
      cancelAnimation(progress);

      if (prefersReducedMotion) {
        translateOffset.value = 0;
        progress.value = 0;
        setPaneState('hidden');
        return;
      }

      setPaneState('exiting');
      translateOffset.value = -dir * Math.round(distance * 0.65);
      progress.value = withTiming(
        0,
        {
          duration: TAB_EXIT_DURATION_MS,
          easing: TAB_EXIT_EASING,
          reduceMotion: ReduceMotion.System,
        },
        (finished) => {
          'worklet';
          if (finished) {
            scheduleOnRN(setPaneState, 'hidden');
          }
        }
      );
    }
  }, [active, activeIndex, index, distance, prefersReducedMotion, progress, translateOffset]);

  const animStyle = useAnimatedStyle(() => {
    'worklet';
    const p = progress.value;
    const scale = interpolate(p, [0, 1], [0.994, 1]);
    return {
      opacity: interpolate(p, [0, 0.3, 1], [0, 0.85, 1]),
      transform: [
        { translateX: interpolate(p, [0, 1], [translateOffset.value, 0]) },
        { scale },
      ],
    };
  });

  const isFill = mode === 'fill';
  const positionStyle = isFill
    ? StyleSheet.absoluteFill
    : paneState === 'exiting'
    ? styles.flowExiting
    : styles.flowActive;

  return (
    <Animated.View
      collapsable={false}
      pointerEvents={active ? 'auto' : 'none'}
      style={[
        positionStyle,
        { zIndex: active ? 2 : paneState === 'exiting' ? 1 : 0 },
        paneState === 'hidden' ? styles.hiddenPane : undefined,
        animStyle,
      ]}
      accessibilityElementsHidden={!active}
      importantForAccessibility={active ? 'yes' : 'no-hide-descendants'}
    >
      <View style={style}>{children}</View>
    </Animated.View>
  );
};

export interface MotionDirectionalContentProps {
  /** Changing this key triggers a smooth directional slide + fade entry */
  activeKey: string;
  /** Ordered tab index used to determine slide direction */
  index: number;
  /** Horizontal travel distance in dp (default 16) */
  distance?: number;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

export const MotionDirectionalContent: React.FC<MotionDirectionalContentProps> = ({
  activeKey,
  index,
  distance = 16,
  style,
  children,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const progress = useSharedValue(1);
  const translateOffset = useSharedValue(0);
  const isFirstRender = useRef(true);
  const prevKeyRef = useRef(activeKey);
  const prevIndexRef = useRef(index);

  useLayoutEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      prevKeyRef.current = activeKey;
      prevIndexRef.current = index;
      progress.value = 1;
      translateOffset.value = 0;
      return;
    }

    if (prevKeyRef.current === activeKey) return;

    const dir = index >= prevIndexRef.current ? 1 : -1;
    prevKeyRef.current = activeKey;
    prevIndexRef.current = index;

    cancelAnimation(progress);

    if (prefersReducedMotion) {
      translateOffset.value = 0;
      progress.value = 1;
      return;
    }

    translateOffset.value = dir * distance;
    progress.value = 0;
    progress.value = withTiming(1, {
      duration: TAB_ENTER_DURATION_MS,
      easing: TAB_ENTER_EASING,
      reduceMotion: ReduceMotion.System,
    });
  }, [activeKey, index, distance, prefersReducedMotion, progress, translateOffset]);

  const animStyle = useAnimatedStyle(() => {
    'worklet';
    const p = progress.value;
    return {
      opacity: interpolate(p, [0, 0.3, 1], [0, 0.85, 1]),
      transform: [
        { translateX: interpolate(p, [0, 1], [translateOffset.value, 0]) },
        { scale: interpolate(p, [0, 1], [0.994, 1]) },
      ],
    };
  });

  return (
    <Animated.View style={[styles.directionalWrap, style, animStyle]}>
      {children}
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  flowActive: {
    position: 'relative',
    width: '100%',
  },
  flowExiting: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
  hiddenPane: {
    display: 'none',
  },
  directionalWrap: {
    width: '100%',
  },
});
