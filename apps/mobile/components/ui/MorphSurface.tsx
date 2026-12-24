/**
 * ReachInternational Mobile — UI-Thread Origin-Morph / Container-Transform Primitives
 * Reusable Reanimated 4 components for smooth 60/120fps same-element expand/shrink UX
 * across iOS, Android (Fabric/New Arch), and Expo Web.
 *
 * Includes:
 * - `measureMorphOrigin` / `useMorphOrigin`: window-coordinate trigger capture + live re-measure on close
 * - `useMorphPopoverMotion` / `MorphPopoverSurface`: pivot-compensated trigger-anchored popover expand/shrink
 * - `MorphExpandable`: single-container inline card expand/shrink with synchronized color/border/height transitions
 *
 * Strict Invariants:
 * - Zero raw typography properties in StyleSheet.create
 * - Compiler-safe Reanimated 4 `.get()` / `.set()` (never `.value`)
 * - `scheduleOnRN` from `react-native-worklets` (never `runOnJS`)
 * - Honors `useReducedMotion` + `ReduceMotion.System`
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Platform,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  ReduceMotion,
  cancelAnimation,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { morphMotion, radiusNumeric } from '@reachinternational/design-tokens';
import {
  computePopoverMorphOrigin,
  isValidMorphRect,
  type MorphOriginRect,
} from '@reachinternational/utils';
import { useReducedMotion } from '../../lib/preferences/useReducedMotion';
import { MotionCollapsible } from './MotionCollapsible';

export interface MeasurableMorphNode {
  measureInWindow?: (
    callback: (x: number, y: number, width: number, height: number) => void
  ) => void;
  getBoundingClientRect?: () => { left: number; top: number; width: number; height: number };
}

export interface MorphPressEvent {
  currentTarget?: unknown;
  nativeEvent?: { pageX?: number; pageY?: number };
  clientX?: number;
  clientY?: number;
}

function isMeasurableMorphNode(value: unknown): value is MeasurableMorphNode {
  return Boolean(
    value &&
      typeof value === 'object' &&
      ('measureInWindow' in value || 'getBoundingClientRect' in value)
  );
}

export interface MorphOriginHandle {
  /** Snapshot rect at capture time */
  rect: MorphOriginRect;
  /** Optional x/y center coordinates for ThemeTransitionOrigin compatibility */
  x?: number;
  y?: number;
  /** Optional live trigger ref so closing re-measures scrolled/rotated elements */
  triggerRef?: React.RefObject<MeasurableMorphNode | null>;
  /** Optional persistent fallback ref when primary trigger unmounts (e.g., menu item -> header 3-dot button) */
  fallbackRef?: React.RefObject<MeasurableMorphNode | null>;
}

export type MorphOriginSource = MorphOriginHandle | MorphOriginRect;

export function isMorphOriginHandle(
  source: MorphOriginSource | null | undefined
): source is MorphOriginHandle {
  return Boolean(source && typeof source === 'object' && 'rect' in source);
}

export function extractMorphOriginRect(
  source: MorphOriginSource | null | undefined
): MorphOriginRect | null {
  if (!source) return null;
  if (isMorphOriginHandle(source)) {
    return isValidMorphRect(source.rect) ? source.rect : null;
  }
  return isValidMorphRect(source) ? source : null;
}

/**
 * Measures a React Native view (or Expo Web DOM node) in window coordinates.
 * Resolves synchronously on Web and via `measureInWindow` on native iOS/Android.
 */
export function measureViewInWindow(
  view: unknown,
  callback: (rect: MorphOriginRect | null) => void,
  borderRadius = 12
): void {
  if (!view || !isMeasurableMorphNode(view)) {
    callback(null);
    return;
  }

  if (Platform.OS === 'web' && typeof view.getBoundingClientRect === 'function') {
    const r = view.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      callback({
        x: r.left,
        y: r.top,
        width: r.width,
        height: r.height,
        borderRadius,
      });
      return;
    }
  }

  if (typeof view.measureInWindow === 'function') {
    try {
      view.measureInWindow((x: number, y: number, width: number, height: number) => {
        if (
          typeof x === 'number' &&
          typeof y === 'number' &&
          typeof width === 'number' &&
          typeof height === 'number' &&
          width > 0 &&
          height > 0
        ) {
          callback({ x, y, width, height, borderRadius });
        } else {
          callback(null);
        }
      });
      return;
    } catch {
      // Fallback below
    }
  }

  callback(null);
}

/**
 * Resolves the freshest available `MorphOriginRect` for a trigger (preferring live `triggerRef`,
 * then live `fallbackRef`, then initial snapshot `rect`).
 */
export function resolveNativeMorphOrigin(
  source: MorphOriginSource | null | undefined,
  callback: (rect: MorphOriginRect | null) => void
): void {
  if (!source) {
    callback(null);
    return;
  }
  if (!isMorphOriginHandle(source)) {
    callback(isValidMorphRect(source) ? source : null);
    return;
  }

  const snapshot = isValidMorphRect(source.rect) ? source.rect : null;
  const radius = snapshot?.borderRadius ?? 12;

  if (source.triggerRef?.current) {
    measureViewInWindow(
      source.triggerRef.current,
      (liveRect) => {
        if (liveRect) {
          callback(liveRect);
          return;
        }
        if (source.fallbackRef?.current) {
          measureViewInWindow(
            source.fallbackRef.current,
            (fbRect) => callback(fbRect ?? snapshot),
            radius
          );
          return;
        }
        callback(snapshot);
      },
      radius
    );
    return;
  }

  if (source.fallbackRef?.current) {
    measureViewInWindow(
      source.fallbackRef.current,
      (fbRect) => callback(fbRect ?? snapshot),
      radius
    );
    return;
  }

  callback(snapshot);
}

/**
 * Reusable trigger-origin hook for Native buttons, cards, and menu items.
 * Pre-captures trigger coordinates on `onPressIn` so `onPress` can launch
 * the expanding dialog immediately with zero Frame-0 delay.
 */
export function useMorphOrigin(options?: {
  borderRadius?: number;
  fallbackRef?: React.RefObject<MeasurableMorphNode | null>;
}) {
  const triggerRef = useRef<React.ComponentRef<typeof View> | null>(null);
  const cachedRectRef = useRef<MorphOriginRect | null>(null);
  const [origin, setOrigin] = useState<MorphOriginHandle | null>(null);
  const radius = options?.borderRadius ?? 12;

  const refreshMeasurement = useCallback(() => {
    measureViewInWindow(
      triggerRef.current,
      (rect) => {
        if (rect) {
          cachedRectRef.current = rect;
        }
      },
      radius
    );
  }, [radius]);

  const buildOriginFromEvent = useCallback(
    (event?: MorphPressEvent): MorphOriginHandle | null => {
      const target = event?.currentTarget;
      const evtX = event?.nativeEvent?.pageX ?? event?.clientX;
      const evtY = event?.nativeEvent?.pageY ?? event?.clientY;

      let rect = cachedRectRef.current;
      if (
        !rect &&
        Platform.OS === 'web' &&
        isMeasurableMorphNode(target) &&
        typeof target.getBoundingClientRect === 'function'
      ) {
        const r = target.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          rect = { x: r.left, y: r.top, width: r.width, height: r.height, borderRadius: radius };
        }
      }
      if (!rect && typeof evtX === 'number' && typeof evtY === 'number') {
        rect = {
          x: Math.max(0, evtX - 22),
          y: Math.max(0, evtY - 22),
          width: 44,
          height: 44,
          borderRadius: radius,
        };
      }
      if (!rect) return null;

      return {
        rect,
        x: rect.x + rect.width / 2,
        y: rect.y + rect.height / 2,
        triggerRef,
        fallbackRef: options?.fallbackRef,
      };
    },
    [radius, options?.fallbackRef]
  );

  const captureOrigin = useCallback(
    (event?: MorphPressEvent): MorphOriginHandle | null => {
      const handle = buildOriginFromEvent(event);
      if (handle) {
        setOrigin(handle);
      }
      // Refresh live coordinates asynchronously on native in case scroll occurred since pressIn
      measureViewInWindow(
        triggerRef.current,
        (liveRect) => {
          if (liveRect) {
            cachedRectRef.current = liveRect;
            setOrigin({
              rect: liveRect,
              x: liveRect.x + liveRect.width / 2,
              y: liveRect.y + liveRect.height / 2,
              triggerRef,
              fallbackRef: options?.fallbackRef,
            });
          }
        },
        radius
      );
      return handle;
    },
    [buildOriginFromEvent, radius, options?.fallbackRef]
  );

  return {
    triggerRef,
    origin,
    setOrigin,
    onPressIn: refreshMeasurement,
    captureOrigin,
  };
}

const POPOVER_OPEN_EASING = Easing.bezier(
  morphMotion.popover.openEasing[0],
  morphMotion.popover.openEasing[1],
  morphMotion.popover.openEasing[2],
  morphMotion.popover.openEasing[3]
);
const POPOVER_CLOSE_EASING = Easing.bezier(
  morphMotion.popover.closeEasing[0],
  morphMotion.popover.closeEasing[1],
  morphMotion.popover.closeEasing[2],
  morphMotion.popover.closeEasing[3]
);

export interface UseMorphPopoverMotionOptions {
  anchorRef?: React.RefObject<MeasurableMorphNode | null>;
  origin?: MorphOriginSource | null;
  /** Optional known screen position `(left, top)` of the popover when `measureInWindow` is unavailable */
  popoverPosition?: { x: number; y: number } | null;
  scaleFrom?: number;
}

/**
 * UI-thread Reanimated 4 popover motion controller with deferred unmount
 * and pivot-compensated transform so anchored menus expand out of and shrink
 * straight back into their exact trigger icon/button.
 */
export function useMorphPopoverMotion(
  visible: boolean,
  options: UseMorphPopoverMotionOptions = {}
) {
  const {
    anchorRef,
    origin,
    popoverPosition,
    scaleFrom = morphMotion.popover.scaleFrom,
  } = options;

  const isReduced = useReducedMotion();
  const [mounted, setMounted] = useState(visible);

  const scaleSV = useSharedValue(visible ? 1 : scaleFrom);
  const opacitySV = useSharedValue(visible ? 1 : 0);
  const backdropOpacitySV = useSharedValue(visible ? 1 : 0);
  const pivotOffsetX = useSharedValue(0);
  const pivotOffsetY = useSharedValue(0);
  const hasMeasuredPopoverRef = useRef(false);
  const popoverSizeRef = useRef<{ width: number; height: number } | null>(null);
  const isVisibleRef = useRef(visible);
  isVisibleRef.current = visible;
  const dismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearDismissTimer = useCallback(() => {
    if (dismissTimerRef.current) {
      clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
  }, []);

  const handleCloseSettled = useCallback(() => {
    clearDismissTimer();
    if (isVisibleRef.current) return;
    hasMeasuredPopoverRef.current = false;
    setMounted(false);
  }, [clearDismissTimer]);

  const applyPivotFromRects = useCallback(
    (triggerRect: MorphOriginRect | null, popoverRect: MorphOriginRect | null) => {
      if (!triggerRect || !popoverRect) return;
      const pivot = computePopoverMorphOrigin(triggerRect, popoverRect);
      pivotOffsetX.set(pivot.offsetFromCenterX);
      pivotOffsetY.set(pivot.offsetFromCenterY);
    },
    [pivotOffsetX, pivotOffsetY]
  );

  const resolveTriggerAndApplyPivot = useCallback(
    (
      popoverWidth: number,
      popoverHeight: number,
      popoverNode?: unknown,
      onPivotReady?: () => void
    ) => {
      const computeWithPopoverRect = (popRect: MorphOriginRect) => {
        if (anchorRef?.current) {
          measureViewInWindow(anchorRef.current, (trigRect) => {
            if (trigRect) {
              applyPivotFromRects(trigRect, popRect);
            } else if (origin) {
              applyPivotFromRects(extractMorphOriginRect(origin), popRect);
            }
            onPivotReady?.();
          });
        } else if (origin) {
          resolveNativeMorphOrigin(origin, (trigRect) => {
            applyPivotFromRects(trigRect, popRect);
            onPivotReady?.();
          });
        } else {
          onPivotReady?.();
        }
      };

      if (popoverPosition) {
        computeWithPopoverRect({
          x: popoverPosition.x,
          y: popoverPosition.y,
          width: popoverWidth,
          height: popoverHeight,
        });
        return;
      }

      if (popoverNode) {
        measureViewInWindow(popoverNode, (measuredPop) => {
          if (measuredPop) {
            computeWithPopoverRect(measuredPop);
          } else {
            onPivotReady?.();
          }
        });
        return;
      }

      onPivotReady?.();
    },
    [anchorRef, origin, popoverPosition, applyPivotFromRects]
  );

  const runOpenAnimation = useCallback(() => {
    cancelAnimation(scaleSV);
    cancelAnimation(opacitySV);
    cancelAnimation(backdropOpacitySV);

    if (isReduced) {
      scaleSV.set(1);
      opacitySV.set(
        withTiming(1, {
          duration: morphMotion.reduced.durationMs,
          reduceMotion: ReduceMotion.System,
        })
      );
      backdropOpacitySV.set(
        withTiming(1, {
          duration: morphMotion.reduced.durationMs,
          reduceMotion: ReduceMotion.System,
        })
      );
      return;
    }

    scaleSV.set(scaleFrom);
    opacitySV.set(morphMotion.popover.initialOpacity);
    backdropOpacitySV.set(0);

    scaleSV.set(
      withTiming(1, {
        duration: morphMotion.popover.openDurationMs,
        easing: POPOVER_OPEN_EASING,
        reduceMotion: ReduceMotion.System,
      })
    );
    opacitySV.set(
      withTiming(1, {
        duration: Math.min(morphMotion.popover.openDurationMs, 140),
        easing: POPOVER_OPEN_EASING,
        reduceMotion: ReduceMotion.System,
      })
    );
    backdropOpacitySV.set(
      withTiming(1, {
        duration: 150,
        easing: POPOVER_OPEN_EASING,
        reduceMotion: ReduceMotion.System,
      })
    );
  }, [isReduced, scaleFrom, scaleSV, opacitySV, backdropOpacitySV]);

  useEffect(() => {
    clearDismissTimer();

    if (visible) {
      setMounted(true);
      if (hasMeasuredPopoverRef.current) {
        runOpenAnimation();
      } else {
        // Wait for popover layout before painting Frame 1 so pivot is already pinned
        opacitySV.set(0);
        backdropOpacitySV.set(0);
      }
    } else if (mounted) {
      cancelAnimation(scaleSV);
      cancelAnimation(opacitySV);
      cancelAnimation(backdropOpacitySV);

      if (isReduced) {
        scaleSV.set(1);
        opacitySV.set(
          withTiming(
            0,
            {
              duration: morphMotion.reduced.durationMs,
              reduceMotion: ReduceMotion.System,
            },
            (finished) => {
              'worklet';
              if (finished) scheduleOnRN(handleCloseSettled);
            }
          )
        );
        backdropOpacitySV.set(
          withTiming(0, {
            duration: morphMotion.reduced.durationMs,
            reduceMotion: ReduceMotion.System,
          })
        );
        dismissTimerRef.current = setTimeout(
          handleCloseSettled,
          morphMotion.reduced.durationMs + 70
        );
      } else {
        dismissTimerRef.current = setTimeout(
          handleCloseSettled,
          morphMotion.popover.closeDurationMs + 80
        );
        scaleSV.set(
          withTiming(
            scaleFrom,
            {
              duration: morphMotion.popover.closeDurationMs,
              easing: POPOVER_CLOSE_EASING,
              reduceMotion: ReduceMotion.System,
            },
            (finished) => {
              'worklet';
              if (finished) scheduleOnRN(handleCloseSettled);
            }
          )
        );
        opacitySV.set(
          withTiming(0, {
            duration: Math.max(100, morphMotion.popover.closeDurationMs - 20),
            easing: POPOVER_CLOSE_EASING,
            reduceMotion: ReduceMotion.System,
          })
        );
        backdropOpacitySV.set(
          withTiming(0, {
            duration: morphMotion.popover.closeDurationMs,
            easing: POPOVER_CLOSE_EASING,
            reduceMotion: ReduceMotion.System,
          })
        );
      }
    }

    return clearDismissTimer;
  }, [
    visible,
    mounted,
    isReduced,
    scaleFrom,
    scaleSV,
    opacitySV,
    backdropOpacitySV,
    runOpenAnimation,
    handleCloseSettled,
    clearDismissTimer,
  ]);

  const popoverRef = useRef<React.ComponentRef<typeof Animated.View> | null>(null);

  const handlePopoverLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const { width, height } = e.nativeEvent.layout;
      if (width <= 0 || height <= 0) return;
      popoverSizeRef.current = { width, height };
      resolveTriggerAndApplyPivot(width, height, popoverRef.current, () => {
        if (!hasMeasuredPopoverRef.current && isVisibleRef.current) {
          hasMeasuredPopoverRef.current = true;
          runOpenAnimation();
        }
      });
    },
    [resolveTriggerAndApplyPivot, runOpenAnimation]
  );

  const animatedStyle = useAnimatedStyle(() => {
    'worklet';
    const s = scaleSV.get();
    const factor = 1 - s;
    const tx = factor * pivotOffsetX.get();
    const ty = factor * pivotOffsetY.get();
    return {
      opacity: opacitySV.get(),
      transform: [{ translateX: tx }, { translateY: ty }, { scale: s }],
    };
  });

  const backdropAnimatedStyle = useAnimatedStyle(() => {
    'worklet';
    return {
      opacity: backdropOpacitySV.get(),
    };
  });

  return {
    mounted,
    popoverRef,
    onPopoverLayout: handlePopoverLayout,
    animatedStyle,
    backdropAnimatedStyle,
  };
}

export interface MorphPopoverSurfaceProps {
  popoverRef?: React.RefObject<React.ComponentRef<typeof Animated.View> | null>;
  onLayout?: (e: LayoutChangeEvent) => void;
  animatedStyle: React.ComponentProps<typeof Animated.View>['style'];
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

/**
 * UI-thread trigger-anchored popover container surface.
 */
export const MorphPopoverSurface: React.FC<MorphPopoverSurfaceProps> = ({
  popoverRef,
  onLayout,
  animatedStyle,
  style,
  children,
}) => {
  return (
    <Animated.View
      ref={popoverRef}
      collapsable={false}
      onLayout={onLayout}
      style={[style, animatedStyle]}
    >
      {children}
    </Animated.View>
  );
};

const INLINE_OPEN_EASING = Easing.bezier(
  morphMotion.inline.openEasing[0],
  morphMotion.inline.openEasing[1],
  morphMotion.inline.openEasing[2],
  morphMotion.inline.openEasing[3]
);
const INLINE_CLOSE_EASING = Easing.bezier(
  morphMotion.inline.closeEasing[0],
  morphMotion.inline.closeEasing[1],
  morphMotion.inline.closeEasing[2],
  morphMotion.inline.closeEasing[3]
);

export interface MorphExpandableProps {
  expanded: boolean;
  /** Always-mounted header / trigger row rendered inside the unified card */
  header: React.ReactNode;
  /** Expandable inner content rendered inside the exact same card container */
  children: React.ReactNode;
  collapsedBackgroundColor: string;
  expandedBackgroundColor: string;
  collapsedBorderColor?: string;
  expandedBorderColor?: string;
  openDurationMs?: number;
  closeDurationMs?: number;
  maxHeight?: number;
  style?: StyleProp<ViewStyle>;
  headerStyle?: StyleProp<ViewStyle>;
  contentContainerStyle?: StyleProp<ViewStyle>;
}

/**
 * Single-container UI-thread inline expand/shrink card component.
 * Smoothly interpolates the card's own background color and border tint in lockstep
 * with Reanimated height expansion/shrink via `MotionCollapsible`.
 */
export const MorphExpandable: React.FC<MorphExpandableProps> = ({
  expanded,
  header,
  children,
  collapsedBackgroundColor,
  expandedBackgroundColor,
  collapsedBorderColor = 'transparent',
  expandedBorderColor = collapsedBorderColor,
  openDurationMs = morphMotion.inline.openDurationMs,
  closeDurationMs = morphMotion.inline.closeDurationMs,
  maxHeight,
  style,
  headerStyle,
  contentContainerStyle,
}) => {
  const isReduced = useReducedMotion();
  const surfaceProgress = useSharedValue(expanded ? 1 : 0);
  const collapsedBgSV = useSharedValue(collapsedBackgroundColor);
  const expandedBgSV = useSharedValue(expandedBackgroundColor);
  const collapsedBorderSV = useSharedValue(collapsedBorderColor);
  const expandedBorderSV = useSharedValue(expandedBorderColor);

  useEffect(() => {
    collapsedBgSV.set(collapsedBackgroundColor);
    expandedBgSV.set(expandedBackgroundColor);
    collapsedBorderSV.set(collapsedBorderColor);
    expandedBorderSV.set(expandedBorderColor);
  }, [
    collapsedBackgroundColor,
    expandedBackgroundColor,
    collapsedBorderColor,
    expandedBorderColor,
    collapsedBgSV,
    expandedBgSV,
    collapsedBorderSV,
    expandedBorderSV,
  ]);

  useEffect(() => {
    cancelAnimation(surfaceProgress);
    const target = expanded ? 1 : 0;
    if (isReduced) {
      surfaceProgress.set(target);
      return;
    }
    surfaceProgress.set(
      withTiming(target, {
        duration: expanded ? openDurationMs : closeDurationMs,
        easing: expanded ? INLINE_OPEN_EASING : INLINE_CLOSE_EASING,
        reduceMotion: ReduceMotion.System,
      })
    );
  }, [expanded, isReduced, openDurationMs, closeDurationMs, surfaceProgress]);

  const containerSurfaceStyle = useAnimatedStyle(() => {
    'worklet';
    const p = surfaceProgress.get();
    return {
      backgroundColor: interpolateColor(
        p,
        [0, 1],
        [collapsedBgSV.get(), expandedBgSV.get()]
      ),
      borderColor: interpolateColor(
        p,
        [0, 1],
        [collapsedBorderSV.get(), expandedBorderSV.get()]
      ),
    };
  });

  return (
    <Animated.View style={[styles.expandableCard, containerSurfaceStyle, style]}>
      <View style={headerStyle}>{header}</View>
      <MotionCollapsible
        expanded={expanded}
        maxHeight={maxHeight}
        openDurationMs={openDurationMs}
        closeDurationMs={closeDurationMs}
        contentContainerStyle={contentContainerStyle}
      >
        {children}
      </MotionCollapsible>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  expandableCard: {
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
    overflow: 'hidden',
  },
});
