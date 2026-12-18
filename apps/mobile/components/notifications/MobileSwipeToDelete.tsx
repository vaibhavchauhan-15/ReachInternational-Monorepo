/**
 * ReachInternational Mobile — MobileSwipeToDelete
 *
 * iOS/Android-style swipeable list-item wrapper that reveals a delete action on
 * horizontal drag, snaps open on commit threshold/fling, and collapses the row.
 * Powered by Gesture Handler (UI-thread worklets), Reanimated spring/timing,
 * and haptics. The delete layer is completely invisible at rest (opacity 0
 * until the card has moved ≥ 4dp) so zero delete colour can bleed through
 * behind the card, and it shares one clipping wrapper with the card so no
 * colour peeks at rounded corners during motion.
 *
 * The exit/collapse timing comes from the single shared token table
 * (`deleteMotion` from @reachinternational/design-tokens) — identical to Web.
 * Swipe: exit 200ms + collapse starting at 120ms (total ≤ 340ms).
 * Pointer: exit 160ms + collapse starting at 80ms (total ≤ 280ms).
 * Reduced motion: transform 0ms, opacity 120ms linear, collapse instant.
 * Repeat deletes are idempotent (phase machine) and pointer events are
 * disabled during exit.
 */

import React, { useState, useCallback, useMemo, createContext, useContext } from 'react';
import { View, StyleSheet, Pressable, type LayoutChangeEvent } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
  withDelay,
  interpolate,
  Extrapolation,
  Easing,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { Trash2 } from '../ui/icon';
import { haptics } from '../../lib/haptics';
import { useThemeColors } from '../ui/ThemeProvider';
import { useReducedMotion } from '../../lib/preferences/useReducedMotion';
import { deleteMotion, DELETE_ZONE_REVEAL_DP } from '@reachinternational/design-tokens';

export interface MobileSwipeToDeleteProps {
  onDelete: () => void;
  children: React.ReactNode;
  /** Minimum width of the revealed delete zone. Default 64; grows to 40% of the row width. */
  actionWidth?: number;
  disabled?: boolean;
  /** Corner radius (dp) shared by the card surface and the delete layer. Rows use 0. */
  radius?: number;
}

export interface MobileSwipeContextValue {
  triggerDelete: () => void;
  isDeleting: boolean;
}

export const MobileSwipeContext = createContext<MobileSwipeContextValue | null>(null);

export function useMobileSwipeToDelete() {
  return useContext(MobileSwipeContext);
}

type DeleteSource = 'swipe' | 'pointer';

const MIN_ACTION_WIDTH = 64;

export function MobileSwipeToDelete({
  onDelete,
  children,
  actionWidth: actionWidthProp = MIN_ACTION_WIDTH,
  disabled = false,
  radius = 0,
}: MobileSwipeToDeleteProps) {
  const colors = useThemeColors();
  const reduced = useReducedMotion();

  const translateX = useSharedValue(0);
  const rowHeight = useSharedValue<number | null>(null);
  const opacity = useSharedValue(1);
  const rowWidth = useSharedValue(0);
  const committed = useSharedValue(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [measuredWidth, setMeasuredWidth] = useState(0);

  const sharedRadius = Math.max(0, Math.round(radius));
  const actionWidth = Math.max(
    actionWidthProp,
    Math.round(Math.max(measuredWidth, 0) * deleteMotion.commit.distanceFraction)
  );

  // ─── Exit animation (UI-thread; config decided once from JS) ───────────────
  const runExit = useCallback(
    (source: DeleteSource) => {
      if (disabled || committed.value) return;
      committed.value = true;
      setIsDeleting(true);

      // Keep the existing haptic contract unchanged.
      haptics.dragEnd();

      const width = rowWidth.value || actionWidth;

      if (reduced) {
        // Reduced motion: transform 0ms, opacity 120ms linear, collapse instant.
        opacity.value = withTiming(0, {
          duration: deleteMotion.reduced.opacityDurationMs,
          easing: Easing.linear,
        });
        rowHeight.value = 0;
        onDelete();
        return;
      }

      if (source === 'swipe') {
        // Exit: translateX → ±container width (200ms, cubic-bezier(0.4,0,1,1));
        // opacity 1→0 over the final 140ms (delayed 60ms).
        translateX.value = withTiming(-Math.max(width, 1), {
          duration: deleteMotion.exit.swipe.durationMs,
          easing: Easing.bezier(
            deleteMotion.exit.swipe.easing[0],
            deleteMotion.exit.swipe.easing[1],
            deleteMotion.exit.swipe.easing[2],
            deleteMotion.exit.swipe.easing[3]
          ),
        });
        opacity.value = withDelay(
          deleteMotion.exit.swipe.opacityDelayMs,
          withTiming(0, {
            duration: deleteMotion.exit.swipe.opacityDurationMs,
            easing: Easing.linear,
          })
        );
        // Collapse (height → 0, siblings reflow): 220ms cubic-bezier(0.2,0,0,1),
        // starting 120ms after the exit start → total ≤ 340ms.
        rowHeight.value = withDelay(
          deleteMotion.collapse.swipe.delayMs,
          withTiming(
            0,
            {
              duration: deleteMotion.collapse.swipe.durationMs,
              easing: Easing.bezier(
                deleteMotion.collapse.swipe.easing[0],
                deleteMotion.collapse.swipe.easing[1],
                deleteMotion.collapse.swipe.easing[2],
                deleteMotion.collapse.swipe.easing[3]
              ),
            },
            (finished) => {
              'worklet';
              if (finished) scheduleOnRN(onDelete);
            }
          )
        );
      } else {
        // Pointer/keyboard: opacity 1→0 + translateX 16px, 160ms, same easing.
        translateX.value = withTiming(-deleteMotion.exit.pointer.translateXPx, {
          duration: deleteMotion.exit.pointer.durationMs,
          easing: Easing.bezier(
            deleteMotion.exit.pointer.easing[0],
            deleteMotion.exit.pointer.easing[1],
            deleteMotion.exit.pointer.easing[2],
            deleteMotion.exit.pointer.easing[3]
          ),
        });
        opacity.value = withTiming(0, {
          duration: deleteMotion.exit.pointer.durationMs,
          easing: Easing.bezier(
            deleteMotion.exit.pointer.easing[0],
            deleteMotion.exit.pointer.easing[1],
            deleteMotion.exit.pointer.easing[2],
            deleteMotion.exit.pointer.easing[3]
          ),
        });
        // Collapse: 200ms, same easing, starting 80ms after the exit start → total ≤ 280ms.
        rowHeight.value = withDelay(
          deleteMotion.collapse.pointer.delayMs,
          withTiming(
            0,
            {
              duration: deleteMotion.collapse.pointer.durationMs,
              easing: Easing.bezier(
                deleteMotion.collapse.pointer.easing[0],
                deleteMotion.collapse.pointer.easing[1],
                deleteMotion.collapse.pointer.easing[2],
                deleteMotion.collapse.pointer.easing[3]
              ),
            },
            (finished) => {
              'worklet';
              if (finished) scheduleOnRN(onDelete);
            }
          )
        );
      }
    },
    [disabled, committed, rowWidth, actionWidth, reduced, opacity, rowHeight, translateX, onDelete]
  );

  const snapBack = useCallback(() => {
    'worklet';
    translateX.value = withSpring(0, {
      mass: deleteMotion.cancel.spring.mass,
      stiffness: deleteMotion.cancel.spring.stiffness,
      damping: deleteMotion.cancel.spring.damping,
    });
  }, [translateX]);

  const panGesture = useMemo(() => {
    return (
      Gesture.Pan()
        // Active only once the finger has moved left ≥ 10dp; fails on strong
        // vertical movement so the FlatList scroll always wins.
        .enabled(!disabled && !isDeleting)
        .activeOffsetX(-10)
        .failOffsetY([-16, 16])
        .maxPointers(1)
        .onUpdate((e) => {
          'worklet';
          if (committed.value) return;
          // 1:1 leftward finger tracking (UI thread); no rightward overdrag.
          translateX.value = Math.max(-Math.max(rowWidth.value * 1.25, 1), Math.min(0, e.translationX));
        })
        .onEnd((e) => {
          'worklet';
          if (committed.value) return;
          const width = rowWidth.value || 1;
          const commitDistance = width * deleteMotion.commit.distanceFraction;
          const passed = translateX.value <= -commitDistance;
          const flung = e.velocityX <= -deleteMotion.commit.velocityXPerSecond;
          if (passed || flung) {
            scheduleOnRN(runExit, 'swipe');
          } else {
            snapBack();
          }
        })
    );
  }, [disabled, isDeleting, runExit, snapBack, committed, translateX, rowWidth]);

  // ─── Animated styles (UI thread) ────────────────────────────────────────────
  const containerAnimatedStyle = useAnimatedStyle(() => {
    const style: { height?: number; opacity: number } = {
      opacity: opacity.value,
    };
    if (rowHeight.value !== null) {
      style.height = rowHeight.value;
    }
    return style;
  });

  // Draggable foreground surface (only the foreground translates)
  const surfaceAnimatedStyle = useAnimatedStyle(() => {
    return {
      transform: [{ translateX: translateX.value }],
    };
  });

  // Background delete action zone: COMPLETELY INVISIBLE AT REST (opacity 0)
  // until the card has moved ≥ 4dp — zero red bleed-through when idle.
  const actionZoneAnimatedStyle = useAnimatedStyle(() => {
    if (committed.value) {
      return { opacity: opacity.value };
    }
    if (translateX.value >= -DELETE_ZONE_REVEAL_DP) {
      return { opacity: 0 };
    }
    const fade = interpolate(translateX.value, [0, -20], [0, 1], Extrapolation.CLAMP);
    return { opacity: fade };
  });

  // Subtle icon pop scale as drag nears or crosses commit point
  const iconAnimatedStyle = useAnimatedStyle(() => {
    const scale = interpolate(
      translateX.value,
      [-20, -Math.max(rowWidth.value * 0.4, 1)],
      [0.85, 1.1],
      Extrapolation.CLAMP
    );
    return { transform: [{ scale }] };
  });

  const contextValue = useMemo(
    () => ({
      triggerDelete: () => runExit('pointer'),
      isDeleting,
    }),
    [runExit, isDeleting]
  );

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    rowWidth.value = width;
    setMeasuredWidth(width);
    if (!isDeleting && rowHeight.value === null) {
      rowHeight.value = height;
    }
  };

  return (
    <MobileSwipeContext.Provider value={contextValue}>
      <Animated.View
        style={[styles.container, { borderRadius: sharedRadius }, containerAnimatedStyle]}
        onLayout={onLayout}
        pointerEvents={isDeleting ? 'none' : 'auto'}
      >
        {/* Background delete action zone (hidden at rest, fades in on swipe;
            layer radius = card radius, clipped by the shared wrapper) */}
        <Animated.View
          style={[
            styles.actionZone,
            {
              width: actionWidth,
              borderRadius: sharedRadius,
              backgroundColor: colors.error,
            },
            actionZoneAnimatedStyle,
          ]}
        >
          <Pressable
            onPress={() => runExit('pointer')}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Delete notification"
            style={styles.actionButton}
          >
            <Animated.View style={iconAnimatedStyle}>
              <Trash2 size={18} color="#ffffff" />
            </Animated.View>
          </Pressable>
        </Animated.View>

        {/* ONE shared clipping wrapper for card + delete layer */}
        <View
          style={[styles.shareWrapper, { borderRadius: sharedRadius }]}
          pointerEvents={disabled ? 'none' : 'auto'}
        >
          <GestureDetector gesture={panGesture}>
            {/* Foreground Draggable Surface (fully opaque card surface) */}
            <Animated.View
              style={[
                styles.surface,
                { backgroundColor: colors.canvas },
                surfaceAnimatedStyle,
              ]}
            >
              {children}
            </Animated.View>
          </GestureDetector>
        </View>
      </Animated.View>
    </MobileSwipeContext.Provider>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'relative',
    overflow: 'hidden',
    width: '100%',
  },
  actionZone: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: 0,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1,
  },
  actionButton: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  shareWrapper: {
    position: 'relative',
    overflow: 'hidden',
    width: '100%',
  },
  surface: {
    width: '100%',
    zIndex: 2,
  },
});