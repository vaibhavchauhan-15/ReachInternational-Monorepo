/**
 * ReachInternational Mobile — CollapsibleTopChrome
 *
 * Floating GPU-composited top chrome wrapper for `MobileHeader` (+ optional sub-toolbars).
 * Slides smoothly offscreen upward behind the OS status-bar shield when scrolling content upward,
 * and glides back into place when scrolling content downward.
 */

import React, { memo } from 'react';
import { StyleSheet } from 'react-native';
import Animated, { interpolate, interpolateColor, useAnimatedStyle } from 'react-native-reanimated';
import { useThemeColor, useThemeMotion } from '../ui/ThemeProvider';
import { LIGHT_THEME, DARK_THEME } from '../../lib/theming/palettes';
import { useIsScrollChromeVisible } from '../../lib/navigation/scrollChromeStore';
import type { CollapsibleScrollChrome } from './ScrollChromeContext';

const SHIELD_LIGHT_CANVAS = LIGHT_THEME.colors.canvas;
const SHIELD_DARK_CANVAS = DARK_THEME.colors.canvas;

export interface CollapsibleTopChromeProps {
  chrome: CollapsibleScrollChrome;
  children: React.ReactNode;
}

export const CollapsibleTopChrome: React.FC<CollapsibleTopChromeProps> = memo(
  function CollapsibleTopChrome({ chrome, children }) {
    const canvasColor = useThemeColor('canvas');
    const themeMotion = useThemeMotion();
    const isChromeVisible = useIsScrollChromeVisible();

    const { chromeProgress, chromeHeightSV, safeTopSV, safeTopInset, onChromeLayout } = chrome;

    const animatedShieldStyle = useAnimatedStyle(() => {
      'worklet';
      if (!themeMotion) return {};
      const tp = themeMotion.progressSV.get();
      return {
        backgroundColor: interpolateColor(tp, [0, 1], [SHIELD_LIGHT_CANVAS, SHIELD_DARK_CANVAS]),
      };
    });

    const animatedChromeStyle = useAnimatedStyle(() => {
      'worklet';
      const p = chromeProgress.get();
      const totalH = chromeHeightSV.get();
      const safeH = safeTopSV.get();
      const slideDistance = Math.max(48, totalH - safeH);

      return {
        transform: [{ translateY: interpolate(p, [0, 1], [-slideDistance, 0]) }],
        opacity: interpolate(p, [0, 0.25, 1], [0, 0.85, 1]),
      };
    });

    return (
      <>
        {safeTopInset > 0 ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.statusBarShield,
              {
                height: safeTopInset,
                backgroundColor: canvasColor,
              },
              animatedShieldStyle,
            ]}
          />
        ) : null}

        <Animated.View
          pointerEvents={isChromeVisible ? 'box-none' : 'none'}
          accessibilityElementsHidden={!isChromeVisible}
          importantForAccessibility={isChromeVisible ? 'auto' : 'no-hide-descendants'}
          onLayout={onChromeLayout}
          style={[styles.chromeOverlay, animatedChromeStyle]}
        >
          {children}
        </Animated.View>
      </>
    );
  }
);

const styles = StyleSheet.create({
  statusBarShield: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 42,
  },
  chromeOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 40,
  },
});
