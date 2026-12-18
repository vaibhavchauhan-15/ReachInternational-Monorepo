/**
 * ReachInternational Mobile — Motion Popover / Dropdown Primitive
 * Anchored popover rendered via @rn-primitives/portal with crisp proportional
 * scale + vertical glide transitions (replacing vertical scaleY squashing).
 */

import React, { useEffect, useState, useId, useRef, useCallback } from 'react';
import {
  View,
  StyleSheet,
  useWindowDimensions,
  type StyleProp,
  type ViewStyle,
  Pressable,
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
import { useOverlayHost } from './OverlayHost';
import { useMotion } from '../../../lib/motion/useMotion';
import { LIGHT_THEME, useThemeSelector } from '../ThemeProvider';

export interface PopoverAnchor {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PopoverProps {
  visible: boolean;
  onClose: () => void;
  anchor?: PopoverAnchor | null;
  children: React.ReactNode;
  offsetY?: number;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  testID?: string;
}

const ENTER_SPRING = { stiffness: 460, damping: 32, mass: 0.75 };
const EXIT_EASING = Easing.bezier(0.3, 0, 0.8, 0.15);

export const Popover: React.FC<PopoverProps> = ({
  visible,
  onClose,
  anchor,
  children,
  offsetY = 6,
  style,
  contentStyle,
  testID,
}) => {
  const instanceId = useId();
  const { registerOverlay, unregisterOverlay } = useOverlayHost();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const { isReduced } = useMotion();
  const [mounted, setMounted] = useState(visible);
  const colors = useThemeSelector((t) => t.colors, mounted) ?? LIGHT_THEME.colors;
  const opacity = useSharedValue(visible ? 1 : 0);
  const scale = useSharedValue(visible ? 1 : 0.94);
  const offsetSlide = useSharedValue(visible ? 0 : -6);

  const isVisibleRef = useRef(visible);
  isVisibleRef.current = visible;
  const onDismissRef = useRef(onClose);
  onDismissRef.current = onClose;

  const anchorY = anchor?.y ?? 0;
  const anchorH = anchor?.height ?? 0;
  const shouldFlipAbove = anchor ? anchorY + anchorH + 240 > screenHeight : false;
  const startSlide = shouldFlipAbove ? 6 : -6;

  useEffect(() => {
    if (visible) {
      registerOverlay({ id: `popover-${instanceId}`, onDismiss: () => onDismissRef.current() });
    } else {
      unregisterOverlay(`popover-${instanceId}`);
    }
    return () => unregisterOverlay(`popover-${instanceId}`);
  }, [visible, instanceId, registerOverlay, unregisterOverlay]);

  useEffect(() => {
    if (!visible || Platform.OS !== 'web' || typeof document === 'undefined') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDismissRef.current();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [visible]);

  const handleDismissComplete = useCallback(() => {
    if (isVisibleRef.current) return;
    setMounted(false);
  }, []);

  useEffect(() => {
    cancelAnimation(opacity);
    cancelAnimation(scale);
    cancelAnimation(offsetSlide);

    if (visible) {
      setMounted(true);
      if (isReduced) {
        opacity.set(1);
        scale.set(1);
        offsetSlide.set(0);
      } else {
        opacity.set(0);
        scale.set(0.94);
        offsetSlide.set(startSlide);
        const raf = requestAnimationFrame(() => {
          if (!isVisibleRef.current) return;
          opacity.set(
            withTiming(1, {
              duration: 150,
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
          offsetSlide.set(
            withSpring(0, {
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
        offsetSlide.set(0);
        setMounted(false);
      } else {
        opacity.set(
          withTiming(0, {
            duration: 110,
            easing: EXIT_EASING,
            reduceMotion: ReduceMotion.System,
          })
        );
        scale.set(
          withTiming(0.95, {
            duration: 110,
            easing: EXIT_EASING,
            reduceMotion: ReduceMotion.System,
          })
        );
        offsetSlide.set(
          withTiming(
            startSlide,
            {
              duration: 110,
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
  }, [visible, mounted, isReduced, startSlide, opacity, scale, offsetSlide, handleDismissComplete]);

  const topPosition = anchor
    ? shouldFlipAbove
      ? Math.max(12, anchorY - offsetY - 220)
      : anchorY + anchorH + offsetY
    : 80;

  const leftPosition = anchor ? Math.max(12, Math.min(anchor.x, screenWidth - 280)) : 16;
  const popoverWidth = anchor ? Math.max(anchor.width, 220) : screenWidth - 32;

  const animatedStyle = useAnimatedStyle(() => {
    'worklet';
    return {
      opacity: opacity.get(),
      transform: [
        { translateY: offsetSlide.get() },
        { scale: scale.get() },
      ],
    };
  });

  if (!mounted) return null;

  return (
    <Portal name={`popover-${instanceId}`}>
      <View
        style={[
          styles.portalLayer,
          Platform.OS === 'web' ? ({ position: 'fixed' } as any) : null,
        ]}
        testID={testID}
        pointerEvents="box-none"
      >
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close menu" />

        <Animated.View
          style={[
            styles.popoverCard,
            {
              top: topPosition,
              left: leftPosition,
              width: popoverWidth,
              backgroundColor: colors.canvasElevated,
              borderColor: colors.hairline,
            },
            animatedStyle,
            contentStyle,
            style,
          ]}
        >
          {children}
        </Animated.View>
      </View>
    </Portal>
  );
};

const styles = StyleSheet.create({
  portalLayer: {
    ...StyleSheet.absoluteFill,
    zIndex: 9995,
  },
  popoverCard: {
    position: 'absolute',
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
    ...Platform.select({
      web: {
        boxShadow: '0 10px 28px rgba(0, 0, 0, 0.16)',
      } as any,
      default: {
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: 6 },
        shadowOpacity: 0.16,
        shadowRadius: 14,
        elevation: 16,
      },
    }),
  },
});
