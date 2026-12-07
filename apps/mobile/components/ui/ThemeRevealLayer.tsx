/**
 * ReachInternational Mobile — Material Design 3 Circular Theme Reveal Layer
 *
 * A single GPU-composited ripple that expands from the theme toggle's origin and
 * covers the viewport before colors swap, so the switch reads as a deliberate
 * Material 3 "reveal" instead of a global repaint flash.
 *
 * Performance invariants:
 * - One animated View for the whole app lifetime window (mounted only while
 *   rippling); every frame runs on the UI thread via Reanimated.
 * - Only `transform: scale` is animated: no layout, no re-render per frame,
 *   no giant bitmaps — a fixed 64px circle is scaled up.
 * - The theme commit and the ripple unmount happen inside one synchronous batch,
 *   so the swap is hidden under an opaque circle (zero flash, single commit).
 * - Respects OS reduced-motion and a watchdog that can never leave a stuck theme.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { DARK_THEME, LIGHT_THEME } from '../../lib/theming/palettes';
import {
  THEME_REVEAL_BASE_DIAMETER,
  THEME_REVEAL_DURATION_MS,
  useThemeReveal,
} from '../../lib/theming/reveal';
import { finishThemeReveal } from '../../lib/theming/store';

/** `md.sys.motion.easing.emphasized` */
const M3_REVEAL_EASING = Easing.bezier(0.05, 0.7, 0.1, 1.0);
const BASE_RADIUS = THEME_REVEAL_BASE_DIAMETER / 2;

export function ThemeRevealLayer(): React.ReactElement | null {
  const reveal = useThemeReveal();
  const progress = useSharedValue(0);
  const maxScaleSV = useSharedValue(1);
  const revealId = reveal?.id ?? 0;
  // Coverage scale: the final circle must reach the farthest viewport corner.
  const targetMaxScale = reveal
    ? (reveal.radius * 2 + THEME_REVEAL_BASE_DIAMETER) / THEME_REVEAL_BASE_DIAMETER
    : 1;

  React.useLayoutEffect(() => {
    cancelAnimation(progress);
    if (!revealId) {
      progress.set(0);
      maxScaleSV.set(1);
      return;
    }

    progress.set(0);
    maxScaleSV.set(targetMaxScale);
    progress.set(
      withTiming(
        1,
        {
          duration: THEME_REVEAL_DURATION_MS,
          easing: M3_REVEAL_EASING,
          reduceMotion: ReduceMotion.System,
        },
        (finished) => {
          'worklet';
          if (finished) {
            scheduleOnRN(finishThemeReveal, revealId);
          }
        }
      )
    );

    const watchdog = setTimeout(() => {
      finishThemeReveal(revealId);
    }, THEME_REVEAL_DURATION_MS * 4);

    return () => {
      clearTimeout(watchdog);
      cancelAnimation(progress);
    };
  }, [revealId, targetMaxScale, progress, maxScaleSV]);

  const rippleStyle = useAnimatedStyle(() => {
    'worklet';
    return {
      transform: [{ scale: progress.get() * maxScaleSV.get() }],
    };
  });

  if (!reveal) return null;

  const surface = reveal.isDark ? DARK_THEME.colors.canvas : LIGHT_THEME.colors.canvas;

  return (
    <View pointerEvents="none" style={styles.root}>
      <Animated.View
        style={[
          styles.ripple,
          {
            left: reveal.x - BASE_RADIUS,
            top: reveal.y - BASE_RADIUS,
            backgroundColor: surface,
          },
          rippleStyle,
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    overflow: 'hidden',
    // Last sibling + high zIndex: above nav chrome, overlays and portals, with a
    // single composited layer (no elevation/shadow layer, no extra rasterisation).
    zIndex: 100000,
  },
  ripple: {
    position: 'absolute',
    width: THEME_REVEAL_BASE_DIAMETER,
    height: THEME_REVEAL_BASE_DIAMETER,
    borderRadius: BASE_RADIUS,
  },
});
