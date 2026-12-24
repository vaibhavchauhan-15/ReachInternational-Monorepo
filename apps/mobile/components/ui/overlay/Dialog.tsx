/**
 * ReachInternational Mobile — Motion Centered Dialog Primitive
 * Smooth UI-thread dialog rendered in-tree via @rn-primitives/portal
 * (eliminating native <Modal> window creation flash and Android stutter).
 */

import React, { useEffect, useState, useId, useMemo, useRef, useCallback } from 'react';
import {
  View,
  StyleSheet,
  type StyleProp,
  type ViewStyle,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { Portal } from '@rn-primitives/portal';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
  cancelAnimation,
  ReduceMotion,
  Easing,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { morphMotion } from '@reachinternational/design-tokens';
import {
  computeMorphFlipTransform,
  type MorphOriginRect,
} from '@reachinternational/utils';
import { Scrim } from './Scrim';
import { useOverlayHost } from './OverlayHost';
import { useMotion } from '../../../lib/motion/useMotion';
import { DUR, SCALE } from '../../../lib/motion/tokens';
import { lockScrollChrome, unlockScrollChrome } from '../../../lib/navigation/scrollChromeStore';
import { LIGHT_THEME, useThemeSelector } from '../ThemeProvider';
import {
  extractMorphOriginRect,
  measureViewInWindow,
  resolveNativeMorphOrigin,
  type MorphOriginSource,
} from '../MorphSurface';

export interface DialogProps {
  visible: boolean;
  onClose: () => void;
  origin?: MorphOriginSource | null;
  children: React.ReactNode;
  persistent?: boolean;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  testID?: string;
}

const ENTER_SPRING = { stiffness: 420, damping: 30, mass: 0.8 };
const EXIT_EASING = Easing.bezier(0.3, 0, 0.8, 0.15);
const MORPH_OPEN_EASING = Easing.bezier(
  morphMotion.overlay.openEasing[0],
  morphMotion.overlay.openEasing[1],
  morphMotion.overlay.openEasing[2],
  morphMotion.overlay.openEasing[3]
);
const MORPH_CLOSE_EASING = Easing.bezier(
  morphMotion.overlay.closeEasing[0],
  morphMotion.overlay.closeEasing[1],
  morphMotion.overlay.closeEasing[2],
  morphMotion.overlay.closeEasing[3]
);

export const Dialog: React.FC<DialogProps> = ({
  visible,
  onClose,
  origin,
  children,
  persistent = false,
  style,
  contentStyle,
  testID,
}) => {
  const instanceId = useId();
  const scrollLockId = useMemo(() => `dialog-${instanceId}`, [instanceId]);
  const { registerOverlay, unregisterOverlay } = useOverlayHost();
  const { isReduced } = useMotion();
  const [mounted, setMounted] = useState(visible);
  const colors = useThemeSelector((t) => t.colors, mounted) ?? LIGHT_THEME.colors;
  const opacity = useSharedValue(visible ? 1 : 0);
  const scale = useSharedValue(visible ? 1 : SCALE.dialogFrom);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);

  const hasOrigin = Boolean(origin);
  const cardRef = useRef<React.ComponentRef<typeof Animated.View> | null>(null);
  const restingTargetRectRef = useRef<MorphOriginRect | null>(null);
  const hasAnimatedOpenForMountRef = useRef(false);
  const originRef = useRef<MorphOriginSource | null | undefined>(origin);
  originRef.current = origin;

  const isVisibleRef = useRef(visible);
  isVisibleRef.current = visible;
  const onDismissRef = useRef(onClose);
  onDismissRef.current = onClose;
  const dismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearDismissTimer = useCallback(() => {
    if (dismissTimerRef.current) {
      clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
  }, []);

  // Register in top-level overlay stack for hardware back priority
  useEffect(() => {
    if (visible) {
      registerOverlay({
        id: `dialog-${instanceId}`,
        onDismiss: () => {
          if (!persistent) onDismissRef.current();
        },
      });
    } else {
      unregisterOverlay(`dialog-${instanceId}`);
    }
    return () => unregisterOverlay(`dialog-${instanceId}`);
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

  const handleDismissComplete = useCallback(() => {
    clearDismissTimer();
    if (isVisibleRef.current) return;
    hasAnimatedOpenForMountRef.current = false;
    restingTargetRectRef.current = null;
    setMounted(false);
  }, [clearDismissTimer]);

  const startMorphOpen = useCallback(
    (targetRect: MorphOriginRect | null) => {
      if (!isVisibleRef.current) return;
      const originRect = extractMorphOriginRect(originRef.current);

      cancelAnimation(opacity);
      cancelAnimation(scale);
      cancelAnimation(translateX);
      cancelAnimation(translateY);

      if (isReduced || !originRect || !targetRect) {
        translateX.set(0);
        translateY.set(0);
        scale.set(1);
        opacity.set(
          withTiming(1, {
            duration: morphMotion.reduced.durationMs,
            reduceMotion: ReduceMotion.System,
          })
        );
        return;
      }

      const flip = computeMorphFlipTransform(originRect, targetRect, {
        minScale: morphMotion.overlay.minScale,
        maxScale: morphMotion.overlay.maxScale,
      });
      translateX.set(flip.dx);
      translateY.set(flip.dy);
      scale.set(flip.scale);
      opacity.set(morphMotion.overlay.initialOpacity);

      const dur = morphMotion.overlay.openDurationMs;
      translateX.set(
        withTiming(0, { duration: dur, easing: MORPH_OPEN_EASING, reduceMotion: ReduceMotion.System })
      );
      translateY.set(
        withTiming(0, { duration: dur, easing: MORPH_OPEN_EASING, reduceMotion: ReduceMotion.System })
      );
      scale.set(
        withTiming(1, { duration: dur, easing: MORPH_OPEN_EASING, reduceMotion: ReduceMotion.System })
      );
      opacity.set(
        withTiming(1, {
          duration: Math.min(dur, 180),
          easing: MORPH_OPEN_EASING,
          reduceMotion: ReduceMotion.System,
        })
      );
    },
    [isReduced, opacity, scale, translateX, translateY]
  );

  const handleCardLayout = useCallback(() => {
    if (!hasOrigin || !isVisibleRef.current) return;

    measureViewInWindow(cardRef.current, (rect) => {
      if (!rect) return;
      // Preserve true resting rect while open/idle (not during an active transform mid-close)
      if (!hasAnimatedOpenForMountRef.current || scale.get() >= 0.99) {
        restingTargetRectRef.current = rect;
      }
      if (!hasAnimatedOpenForMountRef.current && isVisibleRef.current) {
        hasAnimatedOpenForMountRef.current = true;
        startMorphOpen(rect);
      }
    });
  }, [hasOrigin, scale, startMorphOpen]);

  useEffect(() => {
    clearDismissTimer();
    cancelAnimation(opacity);
    cancelAnimation(scale);
    cancelAnimation(translateX);
    cancelAnimation(translateY);

    if (visible) {
      setMounted(true);

      if (hasOrigin) {
        if (isReduced) {
          translateX.set(0);
          translateY.set(0);
          scale.set(1);
          opacity.set(1);
        } else if (hasAnimatedOpenForMountRef.current && restingTargetRectRef.current) {
          // Re-opening mid-exit: glide straight back to resting (0, 0, 1)
          const dur = morphMotion.overlay.openDurationMs;
          translateX.set(
            withTiming(0, { duration: dur, easing: MORPH_OPEN_EASING, reduceMotion: ReduceMotion.System })
          );
          translateY.set(
            withTiming(0, { duration: dur, easing: MORPH_OPEN_EASING, reduceMotion: ReduceMotion.System })
          );
          scale.set(
            withTiming(1, { duration: dur, easing: MORPH_OPEN_EASING, reduceMotion: ReduceMotion.System })
          );
          opacity.set(
            withTiming(1, {
              duration: Math.min(dur, 180),
              easing: MORPH_OPEN_EASING,
              reduceMotion: ReduceMotion.System,
            })
          );
        } else {
          // Keep hidden at Frame 0 until onLayout measures resting card rect
          opacity.set(0);
        }
        return clearDismissTimer;
      }

      translateX.set(0);
      translateY.set(0);
      if (isReduced) {
        opacity.set(1);
        scale.set(1);
      } else {
        opacity.set(0);
        scale.set(0.94);
        const raf = requestAnimationFrame(() => {
          if (!isVisibleRef.current) return;
          opacity.set(
            withTiming(1, {
              duration: 180,
              easing: Easing.bezier(0.16, 1, 0.3, 1),
              reduceMotion: ReduceMotion.System,
            })
          );
          scale.set(
            withSpring(1, {
              ...ENTER_SPRING,
              reduceMotion: ReduceMotion.System,
            })
          );
        });
        return () => cancelAnimationFrame(raf);
      }
    } else if (mounted) {
      if (hasOrigin) {
        if (isReduced) {
          dismissTimerRef.current = setTimeout(
            handleDismissComplete,
            morphMotion.reduced.durationMs + 70
          );
          opacity.set(
            withTiming(
              0,
              {
                duration: morphMotion.reduced.durationMs,
                reduceMotion: ReduceMotion.System,
              },
              (finished) => {
                'worklet';
                if (finished) scheduleOnRN(handleDismissComplete);
              }
            )
          );
          return clearDismissTimer;
        }

        const dur = morphMotion.overlay.closeDurationMs;
        dismissTimerRef.current = setTimeout(handleDismissComplete, dur + 110);

        resolveNativeMorphOrigin(originRef.current, (freshOriginRect) => {
          if (isVisibleRef.current) return;
          const targetRect = restingTargetRectRef.current;
          if (!freshOriginRect || !targetRect) {
            scale.set(
              withTiming(
                0.95,
                { duration: dur, easing: MORPH_CLOSE_EASING, reduceMotion: ReduceMotion.System },
                (finished) => {
                  'worklet';
                  if (finished) scheduleOnRN(handleDismissComplete);
                }
              )
            );
            opacity.set(
              withTiming(0, {
                duration: dur,
                easing: MORPH_CLOSE_EASING,
                reduceMotion: ReduceMotion.System,
              })
            );
            return;
          }

          const flip = computeMorphFlipTransform(freshOriginRect, targetRect, {
            minScale: morphMotion.overlay.minScale,
            maxScale: morphMotion.overlay.maxScale,
          });
          translateX.set(
            withTiming(flip.dx, {
              duration: dur,
              easing: MORPH_CLOSE_EASING,
              reduceMotion: ReduceMotion.System,
            })
          );
          translateY.set(
            withTiming(flip.dy, {
              duration: dur,
              easing: MORPH_CLOSE_EASING,
              reduceMotion: ReduceMotion.System,
            })
          );
          scale.set(
            withTiming(
              flip.scale,
              {
                duration: dur,
                easing: MORPH_CLOSE_EASING,
                reduceMotion: ReduceMotion.System,
              },
              (finished) => {
                'worklet';
                if (finished) scheduleOnRN(handleDismissComplete);
              }
            )
          );
          opacity.set(
            withTiming(0, {
              duration: Math.max(140, dur - 25),
              easing: MORPH_CLOSE_EASING,
              reduceMotion: ReduceMotion.System,
            })
          );
        });
        return clearDismissTimer;
      }

      if (isReduced) {
        opacity.set(0);
        scale.set(1);
        setMounted(false);
      } else {
        opacity.set(
          withTiming(0, {
            duration: DUR.sm,
            easing: EXIT_EASING,
            reduceMotion: ReduceMotion.System,
          })
        );
        scale.set(
          withTiming(
            0.96,
            {
              duration: DUR.sm,
              easing: EXIT_EASING,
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
    return clearDismissTimer;
  }, [
    visible,
    mounted,
    hasOrigin,
    isReduced,
    opacity,
    scale,
    translateX,
    translateY,
    handleDismissComplete,
    clearDismissTimer,
  ]);

  const cardAnimatedStyle = useAnimatedStyle(() => {
    'worklet';
    return {
      opacity: opacity.get(),
      transform: [
        { translateX: translateX.get() },
        { translateY: translateY.get() },
        { scale: scale.get() },
      ],
    };
  });

  if (!mounted) return null;

  return (
    <Portal name={`dialog-${instanceId}`}>
      <View
        style={[
          styles.portalLayer,
          Platform.OS === 'web' ? ({ position: 'fixed' } as unknown as ViewStyle) : null,
        ]}
        testID={testID}
        pointerEvents="box-none"
      >
        <Scrim visible={visible} onPress={persistent ? undefined : onClose} persistent={persistent} />
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.centerContainer}
          pointerEvents="box-none"
        >
          <Animated.View
            ref={cardRef}
            collapsable={false}
            onLayout={handleCardLayout}
            accessibilityViewIsModal
            style={[
              styles.dialogCard,
              {
                backgroundColor: colors.canvasElevated,
                borderColor: colors.hairline,
              },
              cardAnimatedStyle,
              contentStyle,
              style,
            ]}
          >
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
    zIndex: 9990,
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  dialogCard: {
    width: '100%',
    maxWidth: 480,
    borderRadius: 16,
    borderWidth: 1,
    padding: 20,
    ...Platform.select({
      web: {
        boxShadow: '0 12px 32px rgba(0, 0, 0, 0.24)',
      },
      default: {
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: 8 },
        shadowOpacity: 0.22,
        shadowRadius: 20,
        elevation: 20,
      },
    }),
  },
});
