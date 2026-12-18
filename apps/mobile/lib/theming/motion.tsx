/**
 * ReachInternational Mobile — Material Design 3 Theme Transition Driver
 *
 * Implements coordinated UI-thread motion for appearance transitions:
 * - Duration: 280ms (`THEME_REVEAL_DURATION_MS` synchronized with the circular wave)
 * - Curve: Emphasized Easing `Easing.bezier(0.05, 0.7, 0.1, 1.0)` (`md.sys.motion.easing.emphasized`)
 * - Zero full-screen opacity dip (keeps all surfaces crisp without extra alpha overdraw)
 * - Respects OS reduced motion and instant boot commits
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

export const M3_THEME_DURATION_MS = 280;
export const M3_EMPHASIZED_EASING = Easing.bezier(0.05, 0.7, 0.1, 1.0);
export const M3_SURFACE_DISSOLVE_MIN_OPACITY = 1;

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
    dissolveSV.set(1);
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
