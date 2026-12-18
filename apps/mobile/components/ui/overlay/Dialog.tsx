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
import { Scrim } from './Scrim';
import { useOverlayHost } from './OverlayHost';
import { useMotion } from '../../../lib/motion/useMotion';
import { DUR, SCALE } from '../../../lib/motion/tokens';
import { lockScrollChrome, unlockScrollChrome } from '../../../lib/navigation/scrollChromeStore';
import { LIGHT_THEME, useThemeSelector } from '../ThemeProvider';

export interface DialogProps {
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
  persistent?: boolean;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  testID?: string;
}

const ENTER_SPRING = { stiffness: 420, damping: 30, mass: 0.8 };
const EXIT_EASING = Easing.bezier(0.3, 0, 0.8, 0.15);

export const Dialog: React.FC<DialogProps> = ({
  visible,
  onClose,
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

  const isVisibleRef = useRef(visible);
  isVisibleRef.current = visible;
  const onDismissRef = useRef(onClose);
  onDismissRef.current = onClose;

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
    if (isVisibleRef.current) return;
    setMounted(false);
  }, []);

  useEffect(() => {
    cancelAnimation(opacity);
    cancelAnimation(scale);

    if (visible) {
      setMounted(true);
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
  }, [visible, mounted, isReduced, opacity, scale, handleDismissComplete]);

  const cardAnimatedStyle = useAnimatedStyle(() => {
    'worklet';
    return {
      opacity: opacity.get(),
      transform: [{ scale: scale.get() }],
    };
  });

  if (!mounted) return null;

  return (
    <Portal name={`dialog-${instanceId}`}>
      <View
        style={[
          styles.portalLayer,
          Platform.OS === 'web' ? ({ position: 'fixed' } as any) : null,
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
      } as any,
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
