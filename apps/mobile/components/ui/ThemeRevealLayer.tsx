/**
 * ReachInternational Mobile — Non-Blocking GPU Circular Theme Reveal Layer
 *
 * A lightweight translucent GPU-composited radial wave expanding from the theme
 * toggle's origin while theme tokens swap in one single pass underneath.
 *
 * Performance & UX invariants:
 * - One tiny 64px GPU-composited View scaled smoothly on the UI thread (scale + opacity).
 * - Never blocks interaction (`pointerEvents="none"`) and never paints an opaque
 *   black/white curtain over the UI, so content remains 100% readable throughout.
 * - Synchronized with the 280ms Material 3 Emphasized easing curve and OS ReduceMotion.
 * - Unmounts cleanly on completion with a short fail-safe watchdog.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { DARK_THEME, LIGHT_THEME } from '../../lib/theming/palettes';
import {
  clearThemeReveal,
  THEME_REVEAL_BASE_DIAMETER,
  THEME_REVEAL_DURATION_MS,
  useThemeReveal,
} from '../../lib/theming/reveal';

/** `md.sys.motion.easing.emphasized` */
const M3_REVEAL_EASING = Easing.bezier(0.05, 0.7, 0.1, 1.0);
const BASE_RADIUS = THEME_REVEAL_BASE_DIAMETER / 2;

export function ThemeRevealLayer(): React.ReactElement | null {
  const reveal = useThemeReveal();
  const progress = useSharedValue(0);
  const maxScaleSV = useSharedValue(1);
  const revealId = reveal?.id ?? 0;
  // Coverage scale: expands comfortably beyond the farthest viewport corner.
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
            scheduleOnRN(clearThemeReveal, revealId);
          }
        }
      )
    );

    const watchdog = setTimeout(() => {
      clearThemeReveal(revealId);
    }, THEME_REVEAL_DURATION_MS + 120);

    return () => {
      clearTimeout(watchdog);
      cancelAnimation(progress);
    };
  }, [revealId, targetMaxScale, progress, maxScaleSV]);

  const rippleStyle = useAnimatedStyle(() => {
    'worklet';
    const p = progress.get();
    return {
      opacity: interpolate(p, [0, 0.25, 1], [0.22, 0.12, 0]),
      transform: [{ scale: interpolate(p, [0, 1], [0.35, maxScaleSV.get()]) }],
    };
  });

  if (!reveal) return null;

  const waveColor = reveal.isDark ? DARK_THEME.colors.primary : LIGHT_THEME.colors.primary;

  return (
    <View pointerEvents="none" style={styles.root}>
      <Animated.View
        style={[
          styles.ripple,
          {
            left: reveal.x - BASE_RADIUS,
            top: reveal.y - BASE_RADIUS,
            backgroundColor: waveColor,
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
