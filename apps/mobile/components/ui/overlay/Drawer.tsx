/**
 * ReachInternational Mobile — Motion Right Drawer Primitive
 * Lightweight UI-thread slide-in drawer rendered in-tree via @rn-primitives/portal
 * (eliminating native <Modal> OS window instantiation latency).
 *
 * Features:
 * - Zero-Modal Portal mounting with rAF frame-synced opening animation (200ms ease-out / 170ms ease-in)
 * - Reanimated 4 UI-thread slide + opacity transition & synchronized backdrop scrim
 * - Swipe-right Pan gesture with flick velocity handoff (activeOffsetX(25) protects child taps/scrolls)
 * - OverlayHost hardware BackHandler + Web Escape dismissal priority
 * - Scroll-chrome locking while open
 * - Reduced-motion accessibility compliance
 */

import React, { useEffect, useState, useMemo, useId, useCallback, useRef } from 'react';
import {
  View,
  StyleSheet,
  useWindowDimensions,
  type StyleProp,
  type ViewStyle,
  Platform,
} from 'react-native';
import { Portal } from '@rn-primitives/portal';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  useDerivedValue,
  withTiming,
  cancelAnimation,
  Easing,
  ReduceMotion,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Scrim } from './Scrim';
import { useOverlayHost } from './OverlayHost';
import { useMotion } from '../../../lib/motion/useMotion';
import { project } from '../../../lib/motion/springs';
import { lockScrollChrome, unlockScrollChrome } from '../../../lib/navigation/scrollChromeStore';
import { LIGHT_THEME, useThemeSelector } from '../ThemeProvider';

export interface DrawerProps {
  visible: boolean;
  onClose: () => void;
  onDismissComplete?: () => void;
  children: React.ReactNode;
  overlay?: React.ReactNode;
  widthRatio?: number;
  maxPixelWidth?: number;
  persistent?: boolean;
  suspended?: boolean;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  testID?: string;
}

// Tuned 60/120fps fluid curves matching web 200ms/170ms cubic-bezier for silky smooth, lightweight drawer motion
const OPEN_EASING = Easing.bezier(0.16, 1, 0.3, 1);
const CLOSE_EASING = Easing.bezier(0.3, 0, 0.8, 0.15);

export const Drawer: React.FC<DrawerProps> = ({
  visible,
  onClose,
  onDismissComplete,
  children,
  overlay,
  widthRatio = 0.86,
  maxPixelWidth = 348,
  persistent = false,
  suspended = false,
  style,
  contentStyle,
  testID,
}) => {
  const instanceId = useId();
  const scrollLockId = useMemo(() => `drawer-${instanceId}`, [instanceId]);
  const { registerOverlay, unregisterOverlay } = useOverlayHost();
  const { width: screenWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { isReduced } = useMotion();
  const drawerWidth = Math.max(240, Math.min(screenWidth * widthRatio, maxPixelWidth));
  const [mounted, setMounted] = useState(visible);
  const colors = useThemeSelector((t) => t.colors, mounted) ?? LIGHT_THEME.colors;

  const translateX = useSharedValue(visible ? 0 : drawerWidth);
  const contextX = useSharedValue(0);
  const drawerWidthSV = useSharedValue(drawerWidth);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const onDismissCompleteRef = useRef(onDismissComplete);
  onDismissCompleteRef.current = onDismissComplete;

  const isVisibleRef = useRef(visible);
  isVisibleRef.current = visible;

  const wasMountedRef = useRef(visible);
  const rafRef = useRef<number | null>(null);
  const dismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    drawerWidthSV.set(drawerWidth);
  }, [drawerWidth, drawerWidthSV]);

  // Synchronized scrim opacity linked directly to drawer position on UI thread
  const scrimOpacity = useDerivedValue(() => {
    'worklet';
    const widthVal = Math.max(1, drawerWidthSV.get());
    const norm = Math.max(0, Math.min(1, 1 - translateX.get() / widthVal));
    return norm * 0.45;
  });

  const handleDismissComplete = useCallback(() => {
    // Ignore stale close completion if user re-opened the drawer mid-dismiss.
    if (isVisibleRef.current) return;
    wasMountedRef.current = false;
    setMounted(false);
    unlockScrollChrome(scrollLockId);
    onDismissCompleteRef.current?.();
  }, [scrollLockId]);

  const handleGestureClose = useCallback(() => {
    onCloseRef.current();
  }, []);

  useEffect(() => {
    if (visible) {
      lockScrollChrome(scrollLockId);
      registerOverlay({ id: instanceId, onDismiss: () => onCloseRef.current() });
    } else {
      unregisterOverlay(instanceId);
    }
    return () => {
      unregisterOverlay(instanceId);
    };
  }, [visible, instanceId, scrollLockId, registerOverlay, unregisterOverlay]);

  // Web Escape key dismissal support
  useEffect(() => {
    if (!visible || persistent || Platform.OS !== 'web' || typeof document === 'undefined') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [visible, persistent]);

  // Ensure scroll-chrome lock & scheduled callbacks never leak on unmount
  useEffect(() => {
    return () => {
      if (rafRef.current !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (dismissTimerRef.current) {
        clearTimeout(dismissTimerRef.current);
        dismissTimerRef.current = null;
      }
      cancelAnimation(translateX);
      unlockScrollChrome(scrollLockId);
    };
  }, [scrollLockId, translateX]);

  // Drive frame-synchronized open & close transitions on UI thread
  useEffect(() => {
    if (rafRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (dismissTimerRef.current) {
      clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }

    if (visible) {
      const openingFromUnmounted = !wasMountedRef.current;
      wasMountedRef.current = true;
      setMounted(true);

      if (isReduced) {
        cancelAnimation(translateX);
        translateX.set(0);
        return;
      }

      if (openingFromUnmounted) {
        translateX.set(drawerWidth);
      }

      const startOpen = () => {
        rafRef.current = null;
        if (!isVisibleRef.current) return;
        translateX.set(
          withTiming(0, {
            duration: 200,
            easing: OPEN_EASING,
            reduceMotion: ReduceMotion.System,
          }),
        );
      };

      if (openingFromUnmounted && typeof requestAnimationFrame === 'function') {
        rafRef.current = requestAnimationFrame(startOpen);
      } else {
        startOpen();
      }
      return;
    }

    // Closing flow when mounted
    if (!wasMountedRef.current) {
      setMounted(false);
      return;
    }

    if (isReduced) {
      cancelAnimation(translateX);
      translateX.set(drawerWidth);
      handleDismissComplete();
      return;
    }

    translateX.set(
      withTiming(
        drawerWidth,
        {
          duration: 170,
          easing: CLOSE_EASING,
          reduceMotion: ReduceMotion.System,
        },
        (finished) => {
          'worklet';
          if (finished) {
            scheduleOnRN(handleDismissComplete);
          }
        },
      ),
    );

    // Deterministic fallback in case an animation frame callback is dropped during backgrounding
    dismissTimerRef.current = setTimeout(() => {
      dismissTimerRef.current = null;
      handleDismissComplete();
    }, 230);
  }, [visible, isReduced, drawerWidth, translateX, handleDismissComplete]);

  // Gesture to swipe right to close drawer.
  // CRITICAL: activeOffsetX(25) ensures normal taps (translationX = 0) NEVER activate the Pan gesture,
  // preventing child Pressable / Touchable touch cancellation and stuck ripple artifacts.
  const panGesture = useMemo(() => {
    return Gesture.Pan()
      .activeOffsetX(25)
      .failOffsetX(-15)
      .failOffsetY([-25, 25])
      .cancelsTouchesInView(false)
      .onStart(() => {
        'worklet';
        cancelAnimation(translateX);
        contextX.set(translateX.get());
      })
      .onUpdate((e) => {
        'worklet';
        const next = contextX.get() + e.translationX;
        // Only allow dragging to the right (closing)
        if (next >= 0) {
          translateX.set(next);
        } else {
          translateX.set(0);
        }
      })
      .onEnd((e) => {
        'worklet';
        const widthVal = Math.max(1, drawerWidthSV.get());
        const currentX = translateX.get();
        const projectedX = currentX + project(e.velocityX);
        const dismissThreshold = widthVal * 0.3;

        if (projectedX > dismissThreshold || e.velocityX > 350) {
          translateX.set(
            withTiming(
              widthVal,
              {
                duration: 170,
                easing: CLOSE_EASING,
                reduceMotion: ReduceMotion.System,
              },
              (finished) => {
                'worklet';
                if (finished) {
                  scheduleOnRN(handleGestureClose);
                  scheduleOnRN(handleDismissComplete);
                }
              },
            ),
          );
        } else {
          translateX.set(
            withTiming(0, {
              duration: 180,
              easing: OPEN_EASING,
              reduceMotion: ReduceMotion.System,
            }),
          );
        }
      });
  }, [drawerWidthSV, translateX, contextX, handleGestureClose, handleDismissComplete]);

  const drawerAnimatedStyle = useAnimatedStyle(() => {
    'worklet';
    const widthVal = Math.max(1, drawerWidthSV.get());
    const x = translateX.get();
    const norm = Math.max(0, Math.min(1, 1 - x / widthVal));
    return {
      transform: [{ translateX: x }],
      opacity: 0.2 + norm * 0.8,
    };
  });

  if (!mounted || suspended) return null;

  const panelElement = (
    <Animated.View
      accessibilityViewIsModal
      style={[
        styles.drawerPanel,
        {
          width: drawerWidth,
          backgroundColor: colors.canvasElevated,
          borderColor: colors.hairline,
          paddingTop: insets.top,
          paddingBottom: insets.bottom,
        },
        drawerAnimatedStyle,
        contentStyle,
        style,
      ]}
    >
      {children}
    </Animated.View>
  );

  return (
    <Portal name={`drawer-${instanceId}`}>
      <View
        style={[
          styles.portalLayer,
          Platform.OS === 'web' ? ({ position: 'fixed' } as any) : null,
        ]}
        testID={testID}
        pointerEvents="box-none"
      >
        <Scrim
          visible={visible}
          animatedOpacity={scrimOpacity}
          onPress={persistent ? undefined : onClose}
          persistent={persistent}
        />
        <View style={styles.rightAlignWrapper} pointerEvents="box-none">
          {Platform.OS !== 'web' ? (
            <GestureDetector gesture={panGesture}>
              {panelElement}
            </GestureDetector>
          ) : (
            panelElement
          )}
        </View>
        {overlay}
      </View>
    </Portal>
  );
};

const styles = StyleSheet.create({
  portalLayer: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 9985,
  },
  rightAlignWrapper: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  drawerPanel: {
    height: '100%',
    borderLeftWidth: 1,
    borderTopLeftRadius: 24,
    borderBottomLeftRadius: 24,
    overflow: 'hidden',
    ...Platform.select({
      web: {
        boxShadow: '-8px 0 32px rgba(0, 0, 0, 0.25)',
      },
      default: {
        shadowColor: '#000000',
        shadowOffset: { width: -6, height: 0 },
        shadowOpacity: 0.24,
        shadowRadius: 20,
        elevation: 24,
      },
    }),
  },
});
