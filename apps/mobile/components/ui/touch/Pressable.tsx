/**
 * ReachInternational Mobile — Canonical Touch Wrapper
 * Lightweight, zero-re-render UI-thread Reanimated press feedback (scale + opacity)
 * with Geist ease-out cubic curves, semantic soft haptics, disabled/loading states,
 * and 48dp minimum touch targets.
 *
 * Intentionally omits Android circular ripples for clean, unified Vercel Geist /
 * Apple HIG press physics across Android, iOS, and Web.
 */

import React, { createContext, memo, useContext, useEffect, useRef, useState, forwardRef, type ReactNode } from 'react';
import {
  Pressable as RNPressable,
  Platform,
  StyleSheet,
  type GestureResponderEvent,
  type Insets,
  type PressableProps as RNPressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  ReduceMotion,
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { haptics, type HapticKind } from '../../../lib/haptics';
import { PRESS } from '../../../lib/motion/tokens';
import { useReducedMotion } from '../../../lib/preferences/useReducedMotion';
import { useIsDark } from '../ThemeProvider';
import { getTouchFeedback, type TouchVariant } from './feedback';

const AnimatedRNPressable = Animated.createAnimatedComponent(RNPressable);

const PressProgressContext = createContext<SharedValue<number> | null>(null);

/**
 * Hook to access current press progress (0 to 1) for child animations
 */
export const usePressProgress = () => useContext(PressProgressContext);

export interface PressableProps extends Omit<RNPressableProps, 'style' | 'children' | 'android_ripple'> {
  className?: string;
  variant?: TouchVariant;
  /** Explicit haptic override. false = completely silent */
  haptic?: HapticKind | false;
  /** Enforce minimum 48dp target via hitSlop on small buttons */
  hitSlopToMin48?: boolean;
  /** Visual & interaction loading state */
  loading?: boolean;
  /**
   * Opt-in UI-thread press scale override (e.g. PRESS.scale = 0.98).
   * Leave undefined to inherit the variant's matrix scale from feedback.ts.
   */
  pressScale?: number;
  /** Opt-in press-in duration in ms (defaults to variant matrix). */
  pressInMs?: number;
  /** Opt-in press-out duration in ms (defaults to variant matrix). */
  pressOutMs?: number;
  /** Legacy compatibility for components migrated from TouchableOpacity */
  activeOpacity?: number;
  style?: StyleProp<ViewStyle> | ((state: { pressed: boolean }) => StyleProp<ViewStyle>);
  children?: ReactNode | ((state: { pressed: boolean }) => ReactNode);
}

/** Pre-allocated static insets & styles (zero render allocations) */
const HIT_SLOP_MIN_48: Insets = { top: 8, bottom: 8, left: 8, right: 8 };
const PRESS_RETENTION: Insets = { top: 16, bottom: 16, left: 16, right: 16 };
const DISABLED_OPACITY_STYLE: ViewStyle = { opacity: 0.38 };

// Geist easeOutCubic — instant initial velocity on touch-down, smooth settle on release
const PRESS_EASING = Easing.bezier(PRESS.easing[0], PRESS.easing[1], PRESS.easing[2], PRESS.easing[3]);

const WEB_TOUCH_INTERACTIVE: ViewStyle = Platform.select({
  web: {
    outlineStyle: 'none',
    WebkitTapHighlightColor: 'transparent',
    userSelect: 'none',
    touchAction: 'manipulation',
    cursor: 'pointer',
  } as any,
  default: {},
});

const WEB_TOUCH_DISABLED: ViewStyle = Platform.select({
  web: {
    outlineStyle: 'none',
    WebkitTapHighlightColor: 'transparent',
    userSelect: 'none',
    touchAction: 'manipulation',
    cursor: 'not-allowed',
  } as any,
  default: {},
});

export const Pressable = memo(
  forwardRef<React.ElementRef<typeof RNPressable>, PressableProps>(function Pressable(
    {
      variant = 'card',
      haptic,
      hitSlopToMin48 = true,
      loading = false,
      pressScale,
      pressInMs,
      pressOutMs,
      disabled = false,
      activeOpacity: _activeOpacity,
      style,
      children,
      onPress,
      onPressIn: onPressInProp,
      onPressOut: onPressOutProp,
      onLongPress,
      accessibilityRole,
      accessibilityState,
      hitSlop,
      pressRetentionOffset,
      ...rest
    }: PressableProps,
    ref
  ) {
    const isDark = useIsDark();
    const reduceMotion = useReducedMotion();
    const config = getTouchFeedback(variant, isDark);

    const isInteractive = !disabled && !loading;
    const progress = useSharedValue(0);
    const pressedRef = useRef(false);

    const hasPressedCallback = typeof style === 'function' || typeof children === 'function';
    const [isPressed, setIsPressed] = useState(false);

    // Resolved micro-scale, opacity, and subtle surface tint targets (UI thread only)
    const scaleTarget = pressScale ?? config.scale;
    const opacityTarget = _activeOpacity ?? config.activeOpacity;
    const overlayOpacityTarget = config.surfaceOverlayOpacity ?? 0;
    const resolvedInMs = pressInMs ?? config.inMs;
    const resolvedOutMs = pressOutMs ?? config.outMs;

    const hasScaleFeedback = !reduceMotion && scaleTarget !== 1.0;
    const hasOpacityFeedback = opacityTarget < 1.0;
    const hasOverlayFeedback = overlayOpacityTarget > 0;
    const hasVisualFeedback = hasScaleFeedback || hasOpacityFeedback || hasOverlayFeedback;

    // Reset progress and pressed state when interaction state changes or on unmount
    useEffect(() => {
      pressedRef.current = false;
      progress.value = 0;
      if (hasPressedCallback) {
        setIsPressed(false);
      }
      return () => {
        pressedRef.current = false;
        progress.value = 0;
      };
    }, [disabled, loading, hasPressedCallback, progress]);

    // Single UI-thread worklet driving compositor-only scale + opacity (0 JS re-renders)
    const animStyle = useAnimatedStyle(() => {
      'worklet';
      const p = progress.value;
      if (p <= 0.0001 || !hasVisualFeedback) {
        return {};
      }
      if (hasScaleFeedback && hasOpacityFeedback) {
        return {
          transform: [{ scale: 1 - (1 - scaleTarget) * p }],
          opacity: 1 - (1 - opacityTarget) * p,
        };
      }
      if (hasScaleFeedback) {
        return {
          transform: [{ scale: 1 - (1 - scaleTarget) * p }],
        };
      }
      return {
        opacity: 1 - (1 - opacityTarget) * p,
      };
    });

    const overlayAnimStyle = useAnimatedStyle(() => {
      'worklet';
      const p = progress.value;
      if (!hasOverlayFeedback || p <= 0.0001) {
        return { opacity: 0 };
      }
      return {
        opacity: overlayOpacityTarget * p,
      };
    });

    // Material 3 disabled opacity: 38%
    const opacityStyle = !isInteractive ? DISABLED_OPACITY_STYLE : undefined;

    // Resolve 48dp hitSlop for small variants
    const resolvedHitSlop =
      hitSlop ??
      (hitSlopToMin48 && (variant === 'iconButton' || variant === 'icon' || variant === 'navTab' || variant === 'toggle')
        ? HIT_SLOP_MIN_48
        : undefined);

    // Determine accessibility role
    // Containers like 'card', 'listRow', and 'plain' frequently host interactive child elements.
    // On Web, rendering them as <button> causes fatal nested-<button> DOM violations.
    const isContainerVariant =
      variant === 'card' || variant === 'listRow' || variant === 'plain' || variant === 'kpiCard';
    const resolvedRole =
      isContainerVariant
        ? (accessibilityRole === 'button' ? undefined : accessibilityRole)
        : (accessibilityRole ?? 'button');

    const handlePressIn = (e: GestureResponderEvent) => {
      if (!isInteractive || pressedRef.current) return;
      pressedRef.current = true;
      onPressInProp?.(e);
      if (hasPressedCallback) {
        setIsPressed(true);
      }
      if (hasVisualFeedback) {
        progress.value = withTiming(1, {
          duration: resolvedInMs,
          easing: PRESS_EASING,
          reduceMotion: ReduceMotion.System,
        });
      }
    };

    const releasePress = () => {
      if (!pressedRef.current) return;
      pressedRef.current = false;
      if (hasPressedCallback) {
        setIsPressed(false);
      }
      if (hasVisualFeedback) {
        progress.value = withTiming(0, {
          duration: resolvedOutMs,
          easing: PRESS_EASING,
          reduceMotion: ReduceMotion.System,
        });
      }
    };

    const handlePressOut = (e: GestureResponderEvent) => {
      onPressOutProp?.(e);
      releasePress();
    };

    const handleResponderTerminate = () => {
      releasePress();
    };

    const handlePress = (e: GestureResponderEvent) => {
      if (!isInteractive) return;

      releasePress();

      // Resolve semantic haptic trigger
      const targetHaptic = haptic !== undefined ? haptic : config.defaultHaptic;
      if (targetHaptic && targetHaptic !== 'none' && targetHaptic in haptics) {
        (haptics as any)[targetHaptic]();
      }

      onPress?.(e);
    };

    const handleLongPress = (e: GestureResponderEvent) => {
      if (!isInteractive) return;
      if (variant === 'longPressRow') {
        haptics.longPress();
      }
      onLongPress?.(e);
    };

    const webTouchStyle = isInteractive ? WEB_TOUCH_INTERACTIVE : WEB_TOUCH_DISABLED;
    const resolvedUserStyle =
      typeof style === 'function' ? style({ pressed: isPressed }) : style;

    const finalStyle = opacityStyle
      ? [webTouchStyle, resolvedUserStyle, animStyle, opacityStyle]
      : [webTouchStyle, resolvedUserStyle, animStyle];

    const resolvedChildren =
      typeof children === 'function' ? (children as any)({ pressed: isPressed }) : children;

    const sanitizedChildren =
      resolvedChildren === '' || resolvedChildren === false
        ? null
        : Array.isArray(resolvedChildren)
        ? resolvedChildren.map((child) => (child === '' || child === false ? null : child))
        : resolvedChildren;

    const pressTintColor = isDark ? '#ffffff' : '#000000';
    let overlayRadiusStyle: ViewStyle | undefined;
    if (hasOverlayFeedback && resolvedUserStyle) {
      const flat = StyleSheet.flatten(resolvedUserStyle);
      if (flat) {
        const radiusObj = {
          ...(typeof flat.borderRadius === 'number' ? { borderRadius: flat.borderRadius } : {}),
          ...(typeof flat.borderTopLeftRadius === 'number'
            ? { borderTopLeftRadius: flat.borderTopLeftRadius }
            : {}),
          ...(typeof flat.borderTopRightRadius === 'number'
            ? { borderTopRightRadius: flat.borderTopRightRadius }
            : {}),
          ...(typeof flat.borderBottomLeftRadius === 'number'
            ? { borderBottomLeftRadius: flat.borderBottomLeftRadius }
            : {}),
          ...(typeof flat.borderBottomRightRadius === 'number'
            ? { borderBottomRightRadius: flat.borderBottomRightRadius }
            : {}),
        };
        if (Object.keys(radiusObj).length > 0) {
          overlayRadiusStyle = radiusObj;
        }
      }
    }

    return (
      <PressProgressContext.Provider value={progress}>
        <AnimatedRNPressable
          ref={ref as any}
          {...(rest as any)}
          accessibilityRole={resolvedRole}
          accessibilityState={{
            disabled: !isInteractive,
            busy: loading,
            ...accessibilityState,
          }}
          hitSlop={resolvedHitSlop}
          pressRetentionOffset={pressRetentionOffset ?? PRESS_RETENTION}
          android_ripple={undefined}
          disabled={!isInteractive}
          onPressIn={handlePressIn}
          onPressOut={handlePressOut}
          onResponderTerminate={handleResponderTerminate}
          onResponderTerminationRequest={() => true}
          onPress={handlePress}
          onLongPress={handleLongPress}
          style={finalStyle}
        >
          {hasOverlayFeedback ? (
            <Animated.View
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFill,
                { backgroundColor: pressTintColor },
                overlayRadiusStyle,
                overlayAnimStyle,
              ]}
            />
          ) : null}
          {sanitizedChildren}
        </AnimatedRNPressable>
      </PressProgressContext.Provider>
    );
  })
);

export default Pressable;
