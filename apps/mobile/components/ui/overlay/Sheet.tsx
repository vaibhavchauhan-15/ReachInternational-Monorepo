/**
 * ReachInternational Mobile — Motion Bottom Sheet Primitive
 * Lightweight UI-thread bottom sheet rendered in-tree via @rn-primitives/portal
 * (eliminating native <Modal> OS window latency and z-order toast occlusion).
 *
 * Features:
 * - 1:1 gesture tracking on UI thread with Reanimated 4 & GestureHandler
 * - Synchronized backdrop scrim opacity on UI thread during drag & transitions
 * - Upward drag rubber-band resistance & flick-to-dismiss velocity projection
 * - Reuses root GestureHandlerRootView (no nested root wrapper)
 * - OverlayHost BackHandler + Web Escape + scroll-chrome lock
 * - Reduced-motion accessibility compliance
 */

import React, { useEffect, useState, useMemo, useId, useCallback, useRef } from 'react';
import {
  View,
  StyleSheet,
  useWindowDimensions,
  type StyleProp,
  type ViewStyle,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { Portal } from '@rn-primitives/portal';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  useDerivedValue,
  withSpring,
  withTiming,
  cancelAnimation,
  ReduceMotion,
  Easing,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Scrim } from './Scrim';
import { useOverlayHost } from './OverlayHost';
import { haptics } from '../../../lib/haptics';
import { useMotion } from '../../../lib/motion/useMotion';
import { SPATIAL } from '../../../lib/motion/tokens';
import { project, rubberband } from '../../../lib/motion/springs';
import { lockScrollChrome, unlockScrollChrome } from '../../../lib/navigation/scrollChromeStore';
import { DARK_THEME, LIGHT_THEME, useThemeSelector } from '../ThemeProvider';

export interface SheetProps {
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
  maxHeightRatio?: number;
  showHandle?: boolean;
  persistent?: boolean;
  suspended?: boolean;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  testID?: string;
}

const SHEET_EASE = Easing.bezier(0.32, 0.72, 0, 1);

export const Sheet: React.FC<SheetProps> = ({
  visible,
  onClose,
  children,
  maxHeightRatio = 0.92,
  showHandle = true,
  persistent = false,
  suspended = false,
  style,
  contentStyle,
  testID,
}) => {
  const instanceId = useId();
  const scrollLockId = useMemo(() => `sheet-${instanceId}`, [instanceId]);
  const { registerOverlay, unregisterOverlay } = useOverlayHost();
  const { height: screenHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { isReduced } = useMotion();
  const maxSheetHeight = Math.max(240, screenHeight * maxHeightRatio);
  const [mounted, setMounted] = useState(visible);
  const colors = useThemeSelector((t) => t.colors, mounted) ?? LIGHT_THEME.colors;
  const isDark = colors === DARK_THEME.colors;

  const translateY = useSharedValue(visible ? 0 : screenHeight);
  const contextY = useSharedValue(0);
  const sheetHeightSV = useSharedValue(maxSheetHeight);

  const isVisibleRef = useRef(visible);
  isVisibleRef.current = visible;
  const onDismissRef = useRef(onClose);
  onDismissRef.current = onClose;

  useEffect(() => {
    sheetHeightSV.value = maxSheetHeight;
  }, [maxSheetHeight, sheetHeightSV]);

  // Register in top-level overlay stack for hardware back priority
  useEffect(() => {
    if (visible) {
      registerOverlay({
        id: `sheet-${instanceId}`,
        onDismiss: () => {
          if (!persistent) onDismissRef.current();
        },
      });
    } else {
      unregisterOverlay(`sheet-${instanceId}`);
    }
    return () => unregisterOverlay(`sheet-${instanceId}`);
  }, [visible, persistent, instanceId, registerOverlay, unregisterOverlay]);

  // Lock background scroll chrome while mounted
  useEffect(() => {
    if (mounted) {
      lockScrollChrome(scrollLockId);
    } else {
      unlockScrollChrome(scrollLockId);
    }
    return () => unlockScrollChrome(scrollLockId);
  }, [mounted, scrollLockId]);

  // Web Escape key support
  useEffect(() => {
    if (!visible || persistent || Platform.OS !== 'web' || typeof document === 'undefined') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onDismissRef.current();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [visible, persistent]);

  const triggerHapticSnap = useCallback(() => {
    haptics.dragEnd();
  }, []);

  const handleCloseFromWorklet = useCallback(() => {
    onDismissRef.current();
  }, []);

  const handleDismissComplete = useCallback(() => {
    if (isVisibleRef.current) return;
    setMounted(false);
  }, []);

  // Animate open / close transitions on a single lightweight UI-thread translateY layer
  useEffect(() => {
    cancelAnimation(translateY);

    if (visible) {
      setMounted(true);
      if (isReduced) {
        translateY.set(0);
      } else {
        translateY.set(maxSheetHeight);
        translateY.set(
          withTiming(0, {
            duration: 220,
            easing: SHEET_EASE,
            reduceMotion: ReduceMotion.System,
          })
        );
      }
    } else if (mounted) {
      if (isReduced) {
        translateY.set(maxSheetHeight);
        setMounted(false);
      } else {
        translateY.set(
          withTiming(
            maxSheetHeight,
            {
              duration: 170,
              easing: SHEET_EASE,
              reduceMotion: ReduceMotion.System,
            },
            (finished) => {
              'worklet';
              if (finished) {
                scheduleOnRN(handleDismissComplete);
              }
            }
          )
        );
      }
    }
  }, [visible, mounted, isReduced, maxSheetHeight, translateY, handleDismissComplete]);

  // Synchronize backdrop scrim opacity 1:1 with sheet Y position
  const scrimOpacity = useDerivedValue(() => {
    'worklet';
    const h = Math.max(1, sheetHeightSV.get());
    const y = Math.max(0, translateY.get());
    const norm = Math.max(0, Math.min(1, 1 - y / h));
    return norm * 0.45;
  });

  // UI-thread Pan gesture for smooth 120fps dragging
  const panGesture = useMemo(() => {
    return Gesture.Pan()
      .activeOffsetY([-10, 10])
      .onStart(() => {
        'worklet';
        contextY.set(translateY.get());
      })
      .onUpdate((e) => {
        'worklet';
        const next = contextY.get() + e.translationY;
        if (next >= 0) {
          translateY.set(next);
        } else {
          translateY.set(rubberband(next, sheetHeightSV.get()));
        }
      })
      .onEnd((e) => {
        'worklet';
        const currentH = sheetHeightSV.get();
        const projectedY = translateY.get() + project(e.velocityY);
        const dismissThreshold = currentH * 0.32;

        if (!persistent && (projectedY > dismissThreshold || e.velocityY > 550)) {
          translateY.set(
            withTiming(
              currentH,
              {
                duration: 165,
                easing: SHEET_EASE,
                reduceMotion: ReduceMotion.System,
              },
              (finished) => {
                'worklet';
                if (finished) {
                  scheduleOnRN(handleCloseFromWorklet);
                  scheduleOnRN(handleDismissComplete);
                }
              }
            )
          );
        } else {
          translateY.set(
            withSpring(
              0,
              {
                ...SPATIAL.default,
                velocity: e.velocityY,
                reduceMotion: ReduceMotion.System,
              },
              (finished) => {
                'worklet';
                if (finished) {
                  scheduleOnRN(triggerHapticSnap);
                }
              }
            )
          );
        }
      });
  }, [persistent, translateY, contextY, sheetHeightSV, handleCloseFromWorklet, handleDismissComplete, triggerHapticSnap]);

  const sheetAnimatedStyle = useAnimatedStyle(() => {
    'worklet';
    return {
      transform: [{ translateY: translateY.get() }],
    };
  });

  if (!mounted || suspended) return null;

  return (
    <Portal name={`sheet-${instanceId}`}>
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
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.sheetWrapper}
          pointerEvents="box-none"
        >
          <Animated.View
            accessibilityViewIsModal
            style={[
              styles.sheetPanel,
              {
                backgroundColor: colors.canvasElevated,
                borderColor: colors.hairline,
                maxHeight: maxSheetHeight,
                paddingBottom: Math.max(insets.bottom, 16),
              },
              sheetAnimatedStyle,
              contentStyle,
              style,
            ]}
          >
            {showHandle && (
              Platform.OS !== 'web' ? (
                <GestureDetector gesture={panGesture}>
                  <View style={styles.handleWrapper}>
                    <View
                      style={[
                        styles.dragHandle,
                        {
                          backgroundColor: isDark
                            ? 'rgba(255, 255, 255, 0.22)'
                            : 'rgba(0, 0, 0, 0.16)',
                        },
                      ]}
                    />
                  </View>
                </GestureDetector>
              ) : (
                <View style={styles.handleWrapper}>
                  <View
                    style={[
                      styles.dragHandle,
                      {
                        backgroundColor: isDark
                          ? 'rgba(255, 255, 255, 0.22)'
                          : 'rgba(0, 0, 0, 0.16)',
                      },
                    ]}
                  />
                </View>
              )
            )}
            {children}
          </Animated.View>
        </KeyboardAvoidingView>
      </View>
    </Portal>
  );
};

const styles = StyleSheet.create({
  portalLayer: {
    ...StyleSheet.absoluteFill,
    zIndex: 9980,
  },
  sheetWrapper: {
    flex: 1,
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  sheetPanel: {
    width: '100%',
    maxWidth: 640,
    minHeight: 220,
    alignSelf: 'center',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    borderBottomWidth: 0,
    overflow: 'hidden',
    ...Platform.select({
      web: {
        boxShadow: '0 -6px 20px rgba(0, 0, 0, 0.14)',
      } as any,
      default: {
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: -3 },
        shadowOpacity: 0.14,
        shadowRadius: 12,
        elevation: 10,
      },
    }),
  },
  handleWrapper: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    minHeight: 30,
  },
  dragHandle: {
    width: 38,
    height: 4,
    borderRadius: 9999,
  },
});
