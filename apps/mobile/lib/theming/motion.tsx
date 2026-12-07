/**
 * ReachInternational Mobile — Google Material Design 3 Theme Transition Driver
 *
 * Implements Google Material Design 3 motion specs for full-surface appearance changes:
 * - Duration: 400ms (`md.sys.motion.duration.long1` window/theme transform standard)
 * - Curve: Emphasized Easing `Easing.bezier(0.05, 0.7, 0.1, 1.0)` (`md.sys.motion.easing.emphasized`)
 * - Zero opaque white/black overlay blankets; zero circular flash blinks
 * - Shared GPU UI-thread progress + subtle root surface dissolve (`0.8 -> 1.0`)
 * - Skipped entirely when the commit already animated (circular reveal) or when the
 *   OS requests reduced motion: one coordinated transition, never two stacked ones.
 */

import React, { createContext, useContext, useLayoutEffect, useMemo, useRef } from 'react';
import {
  Easing,
  ReduceMotion,
  cancelAnimation,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useReducedMotion } from '../preferences/useReducedMotion';
import { getLastCommitInstant, useIsDark } from './store';

export const M3_THEME_DURATION_MS = 400;
export const M3_EMPHASIZED_EASING = Easing.bezier(0.05, 0.7, 0.1, 1.0);
export const M3_SURFACE_DISSOLVE_MIN_OPACITY = 0.8;

export interface ThemeMotionContextValue {
  progressSV: SharedValue<number>;
  dissolveSV: SharedValue<number>;
}

const ThemeMotionContext = createContext<ThemeMotionContextValue | null>(null);

export const ThemeMotionProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const isDark = useIsDark();
  const isReduced = useReducedMotion();

  const progressSV = useSharedValue(isDark ? 1 : 0);
  const dissolveSV = useSharedValue(1);
  const isFirstMount = useRef(true);

  useLayoutEffect(() => {
    const target = isDark ? 1 : 0;

    if (isFirstMount.current) {
      isFirstMount.current = false;
      progressSV.set(target);
      dissolveSV.set(1);
      return;
    }

    if (isReduced || getLastCommitInstant()) {
      cancelAnimation(progressSV);
      cancelAnimation(dissolveSV);
      progressSV.set(target);
      dissolveSV.set(1);
      return;
    }

    progressSV.set(
      withTiming(target, {
        duration: M3_THEME_DURATION_MS,
        easing: M3_EMPHASIZED_EASING,
        reduceMotion: ReduceMotion.System,
      })
    );

    dissolveSV.set(M3_SURFACE_DISSOLVE_MIN_OPACITY);
    dissolveSV.set(
      withTiming(1, {
        duration: M3_THEME_DURATION_MS,
        easing: M3_EMPHASIZED_EASING,
        reduceMotion: ReduceMotion.System,
      })
    );
  }, [isDark, isReduced, progressSV, dissolveSV]);

  const value = useMemo<ThemeMotionContextValue>(
    () => ({ progressSV, dissolveSV }),
    [progressSV, dissolveSV]
  );

  return <ThemeMotionContext.Provider value={value}>{children}</ThemeMotionContext.Provider>;
};

export function useThemeMotion(): ThemeMotionContextValue | null {
  return useContext(ThemeMotionContext);
}
