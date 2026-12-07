/**
 * ReachInternational Mobile — Navigation Motion Presets
 *
 * UI-thread Reanimated 4 & Native Stack screenOptions presets for Expo Router.
 * JS-thread core RN Animated tab interpolators were removed to eliminate frame drops.
 */

import { useMemo } from 'react';
import { DUR } from './tokens';
import { isReducedMotionActive, useReducedMotion } from '../preferences/useReducedMotion';

export type FastTransitionKind = 'tab' | 'push' | 'none';

/**
 * UI-thread transition parameters consumed by `FastAppNavigator`.
 */
export const FAST_TRANSITION_SPEC = Object.freeze({
  tab: Object.freeze({
    durationMs: 145,
    slideDistance: 16,
    enterOpacity: 0.35,
  }),
  push: Object.freeze({
    durationMs: 210,
    enterRatio: 0.28,
    parallaxRatio: 0.1,
    backdropOpacity: 0.92,
  }),
  // Geist cubic-bezier(0.16, 1, 0.3, 1) — immediate velocity, clean deceleration
  easing: [0.16, 1, 0.3, 1] as const,
  gesturePopVelocityThreshold: 550,
  gesturePopDistanceRatio: 0.32,
  edgeHitWidth: 24,
  maxWarmScenes: 8,
});

/**
 * Builds dynamic navigation presets respecting the reduced-motion preference.
 */
export function getNavigationPresets(isReduced: boolean = isReducedMotionActive()) {
  const appTab = {
    transition: (isReduced ? 'none' : 'tab') as FastTransitionKind,
    durationMs: isReduced ? 0 : FAST_TRANSITION_SPEC.tab.durationMs,
    animation: isReduced ? ('none' as const) : ('fade' as const),
    animationDuration: isReduced ? 0 : FAST_TRANSITION_SPEC.tab.durationMs,
    lazy: true,
    freezeOnBlur: true,
  };

  const appPush = {
    transition: (isReduced ? 'none' : 'push') as FastTransitionKind,
    durationMs: isReduced ? 0 : FAST_TRANSITION_SPEC.push.durationMs,
    animation: isReduced ? ('none' as const) : ('shift' as const),
    animationDuration: isReduced ? 0 : FAST_TRANSITION_SPEC.push.durationMs,
    gestureEnabled: !isReduced,
    lazy: true,
    freezeOnBlur: true,
  };

  const appNone = {
    transition: 'none' as FastTransitionKind,
    durationMs: 0,
    animation: 'none' as const,
    animationDuration: 0,
    gestureEnabled: false,
    lazy: true,
    freezeOnBlur: true,
  };

  return {
    /**
     * Native-stack push/pop screen preset for root & auth stacks:
     * - Forward navigation: native horizontal slide from right
     * - Back navigation: native reverse slide + interactive swipe gesture
     */
    stackDefault: {
      animation: isReduced ? ('none' as const) : ('slide_from_right' as const),
      animationDuration: isReduced ? 0 : DUR.md,
      gestureEnabled: true,
    },

    /**
     * Detail screens on native stacks
     */
    stackDetailScreen: {
      animation: isReduced ? ('none' as const) : ('slide_from_right' as const),
      animationDuration: isReduced ? 0 : DUR.md,
      gestureEnabled: true,
    },

    /**
     * Full modal sheet route (vertical presentation)
     */
    stackModalSheet: {
      presentation: 'modal' as const,
      animation: isReduced ? ('none' as const) : ('slide_from_bottom' as const),
      animationDuration: isReduced ? 0 : DUR.md,
      gestureEnabled: true,
    },

    /**
     * Transparent modal route (cross-fade)
     */
    stackModalTransparent: {
      presentation: 'transparentModal' as const,
      animation: isReduced ? ('none' as const) : ('fade' as const),
      animationDuration: isReduced ? 0 : DUR.sm,
    },

    /**
     * Canonical UI-thread peer tab / top-level module transition
     */
    appTab,

    /**
     * Canonical UI-thread hierarchical drill-down push/pop with swipe-back
     */
    appPush,

    /**
     * Instant zero-motion transition
     */
    appNone,

    // Canonical semantic aliases kept aligned to UI-thread presets
    tabsSlide: appTab,
    tabsFade: appTab,
    tabsShift: appPush,
    tabsNone: appNone,
  } as const;
}

/**
 * Static navigation presets for non-hook configuration blocks.
 */
export const navigationPresets = getNavigationPresets(isReducedMotionActive());

/**
 * Canonical screen animation presets for Expo Router screens.
 */
export const screenAnim = {
  tab: navigationPresets.appTab,
  slide: navigationPresets.appTab,
  shift: navigationPresets.appPush,
  detail: navigationPresets.appPush,
  modal: navigationPresets.stackModalSheet,
  stack: navigationPresets.stackDefault,
  fade: navigationPresets.appTab,
} as const;

/**
 * Reactive hook for layouts that dynamically update screenOptions
 * when system accessibility reduced-motion changes at runtime.
 */
export function useNavigationMotion() {
  const isReduced = useReducedMotion();
  return useMemo(() => getNavigationPresets(isReduced), [isReduced]);
}
