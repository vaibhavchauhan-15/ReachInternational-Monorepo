/**
 * ReachInternational Mobile — High-Performance Theme Provider & Context
 * Powered by module-level store and useSyncExternalStore.
 * Zero context re-render overhead; 0ms pointer swaps.
 */

import React from 'react';
import {
  ThemeMotionProvider,
  type RNThemeType,
  type ThemeMode,
  type ThemeTransitionOrigin,
} from '../../lib/theming';

export type { RNThemeType, ThemeMode, ThemeTransitionOrigin };

export interface ThemeContextType {
  theme: RNThemeType;
  colors: RNThemeType['colors'];
  isDark: boolean;
  setMode: (mode: ThemeMode, origin?: ThemeTransitionOrigin) => void;
  toggleTheme: (origin?: ThemeTransitionOrigin) => void;
  mode: ThemeMode;
  ready: boolean;
}

/**
 * Lightweight Zero-Overhead ThemeProvider
 * Theme state is powered by the module-level store (useSyncExternalStore) + ThemeMotionProvider.
 */
export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  return <ThemeMotionProvider>{children}</ThemeMotionProvider>;
};

export {
  LIGHT_THEME,
  DARK_THEME,
  getFrozenTheme,
  useTheme,
  useIsDark,
  useThemeMode,
  useThemeReady,
  useThemeColors,
  useThemeColor,
  useThemeSelector,
  useSetThemeMode,
  useToggleTheme,
  useThemeMotion,
  M3_THEME_DURATION_MS,
  M3_EMPHASIZED_EASING,
  setThemeMode,
  toggleThemeMode,
  triggerThemeWithOrigin,
} from '../../lib/theming';
