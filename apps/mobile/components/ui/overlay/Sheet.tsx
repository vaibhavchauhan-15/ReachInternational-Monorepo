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
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  testID?: string;
}

const CLOSE_EASING = Easing.bezier(0.3, 0, 0.8, 0.15);

export const Sheet: React.FC<SheetProps> = ({
  visible,
  onClose,
  children,
  maxHeightRatio = 0.92,
  showHandle = true,
  persistent = false,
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
  const sheetScale = useSharedValue(visible ? 1 : 0.98);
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

  // Animate open / close transitions on UI thread
  useEffect(() => {
    cancelAnimation(translateY);
    cancelAnimation(sheetScale);

    if (visible) {
      setMounted(true);
      if (isReduced) {
        translateY.set(0);
        sheetScale.set(1);
      } else {
        translateY.set(maxSheetHeight);
        sheetScale.set(0.98);
        const raf = requestAnimationFrame(() => {
          if (!isVisibleRef.current) return;
          translateY.set(
            withSpring(0, {
              stiffness: 360,
              damping: 32,
              mass: 0.85,
              reduceMotion: ReduceMotion.System,
            })
          );
          sheetScale.set(
            withSpring(1, {
              stiffness: 360,
              damping: 32,
              mass: 0.85,
              reduceMotion: ReduceMotion.System,
            })
          );
        });
        return () => cancelAnimationFrame(raf);
      }
    } else if (mounted) {
      if (isReduced) {
        translateY.set(maxSheetHeight);
        sheetScale.set(0.98);
        setMounted(false);
      } else {
        translateY.set(
          withTiming(
            maxSheetHeight,
            {
              duration: 190,
              easing: CLOSE_EASING,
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
        sheetScale.set(
          withTiming(0.98, {
            duration: 180,
            easing: CLOSE_EASING,
            reduceMotion: ReduceMotion.System,
          })
        );
      }
    }
  }, [visible, mounted, isReduced, maxSheetHeight, translateY, sheetScale, handleDismissComplete]);

  // Synchronize backdrop scrim opacity 1:1 with sheet Y position
  const scrimOpacity = useDerivedValue(() => {
    'worklet';
    const h = Math.max(1, sheetHeightSV.get());
    const y = Math.max(0, translateY.get());
    const norm = Math.max(0, Math.min(1, 1 - y / h));
    return norm * 0.48;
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
                duration: 170,
                easing: CLOSE_EASING,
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
      transform: [
        { translateY: translateY.get() },
        { scale: sheetScale.get() },
      ],
    };
  });

  if (!mounted) return null;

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
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    borderBottomWidth: 0,
    overflow: 'hidden',
    ...Platform.select({
      web: {
        boxShadow: '0 -8px 28px rgba(0, 0, 0, 0.22)',
      } as any,
      default: {
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: -4 },
        shadowOpacity: 0.18,
        shadowRadius: 16,
        elevation: 18,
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
