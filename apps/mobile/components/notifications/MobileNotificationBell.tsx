/**
 * ReachInternational Mobile — Canonical Notification Bell Header Trigger
 * Features:
 * - Subtle bell swinging animation on genuinely new notifications (Reanimated)
 * - Spring-based badge entry and exit
 * - Rolling count transition with worklet-safe scheduleOnRN
 * - Consistent 34x34 circular Geist hairline button matching MobileHeader actions
 * - Min 48dp touch target (hitSlopToMin48), tactile haptic feedback, unread badge (99+)
 */

import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
  withSequence,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { radiusNumeric } from '@reachinternational/design-tokens';
import { capNotificationCount } from '@reachinternational/utils';
import { Pressable } from '../ui/touch/Pressable';
import { getIconDescriptor } from '../ui/icon';
import { Text } from '../ui/Text';
import { useThemeColors } from '../ui/ThemeProvider';
import { useNotificationUnreadCount } from '../../lib/hooks/useNotificationsData';
import { useReducedMotion } from '../../lib/preferences/useReducedMotion';
import { haptics } from '../../lib/haptics';

const BellGlyph = getIconDescriptor('bell')!.Static;

export interface MobileNotificationBellProps {
  style?: object;
  count?: number;
}

export const MobileNotificationBell = React.memo(function MobileNotificationBell({
  style,
  count: propCount,
}: MobileNotificationBellProps) {
  const router = useRouter();
  const colors = useThemeColors();
  const { data: hookUnreadCount = 0 } = useNotificationUnreadCount();
  const isReducedMotion = useReducedMotion();

  const unreadCount = typeof propCount === 'number' ? propCount : hookUnreadCount;

  const hasMountedRef = useRef(false);
  const prevCountRef = useRef(unreadCount);
  const displayedCountRef = useRef(capNotificationCount(unreadCount));

  const bellRotation = useSharedValue(0);
  const badgeScale = useSharedValue(unreadCount > 0 ? 1 : 0);
  const badgeOpacity = useSharedValue(unreadCount > 0 ? 1 : 0);
  const countTranslateY = useSharedValue(0);
  const countOpacity = useSharedValue(1);

  const [displayedCount, setDisplayedCount] = useState(capNotificationCount(unreadCount));

  useEffect(() => {
    const formatted = capNotificationCount(unreadCount);

    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      prevCountRef.current = unreadCount;
      displayedCountRef.current = formatted;
      badgeScale.value = unreadCount > 0 ? 1 : 0;
      badgeOpacity.value = unreadCount > 0 ? 1 : 0;
      return;
    }

    const isNewNotification = unreadCount > prevCountRef.current;
    const isMarkedRead = unreadCount === 0 && prevCountRef.current > 0;

    if (isNewNotification && !isReducedMotion) {
      bellRotation.value = withSequence(
        withTiming(18, { duration: 90 }),
        withTiming(-14, { duration: 90 }),
        withTiming(10, { duration: 90 }),
        withTiming(-6, { duration: 90 }),
        withTiming(2, { duration: 90 }),
        withTiming(0, { duration: 110 })
      );
    }

    if (unreadCount > 0) {
      if (isReducedMotion) {
        badgeScale.value = 1;
        badgeOpacity.value = 1;
      } else {
        badgeScale.value = withSpring(1, { damping: 14, stiffness: 220 });
        badgeOpacity.value = withTiming(1, { duration: 150 });
      }
    } else if (isMarkedRead || unreadCount === 0) {
      if (isReducedMotion) {
        badgeScale.value = 0;
        badgeOpacity.value = 0;
      } else {
        badgeScale.value = withSpring(0, { damping: 16, stiffness: 220 });
        badgeOpacity.value = withTiming(0, { duration: 150 });
      }
    }

    if (formatted !== displayedCountRef.current) {
      displayedCountRef.current = formatted;
      if (isReducedMotion) {
        countTranslateY.value = 0;
        countOpacity.value = 1;
        setDisplayedCount(formatted);
      } else {
        const direction = isNewNotification ? 1 : -1;
        countOpacity.value = withTiming(0, { duration: 80 }, (finished) => {
          'worklet';
          if (!finished) return;
          countTranslateY.value = direction * 6;
          // Schedule React state update on the RN JS runtime
          scheduleOnRN(setDisplayedCount, formatted);
          countTranslateY.value = withSpring(0, { damping: 15, stiffness: 250 });
          countOpacity.value = withTiming(1, { duration: 80 });
        });
      }
    }

    prevCountRef.current = unreadCount;
  }, [
    unreadCount,
    isReducedMotion,
    badgeOpacity,
    badgeScale,
    bellRotation,
    countOpacity,
    countTranslateY,
  ]);

  const bellAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${bellRotation.value}deg` }],
  }));

  const badgeAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: badgeScale.value }],
    opacity: badgeOpacity.value,
  }));

  const countAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: countTranslateY.value }],
    opacity: countOpacity.value,
  }));

  const handlePress = () => {
    haptics.select();
    router.push('/(app)/notifications');
  };

  const accessibleLabel = `Notifications, ${
    unreadCount > 0 ? `${unreadCount} unread` : 'no unread'
  }`;

  return (
    <Pressable
      variant="iconButton"
      haptic={false}
      pressScale={0.96}
      pressInMs={85}
      pressOutMs={130}
      onPress={handlePress}
      hitSlopToMin48={true}
      accessibilityRole="button"
      accessibilityLabel={accessibleLabel}
      style={[
        styles.iconBtn,
        {
          backgroundColor: colors.canvasElevated,
          borderColor: colors.hairline,
        },
        style,
      ]}
    >
      <Animated.View style={[styles.bellContainer, bellAnimatedStyle]}>
        <BellGlyph size={15} color={colors.ink} strokeWidth={2} />
      </Animated.View>

      <Animated.View
        style={[
          styles.badgeCapsule,
          {
            backgroundColor: '#0369a1',
            borderColor: colors.canvas,
          },
          badgeAnimatedStyle,
        ]}
        pointerEvents="none"
      >
        <Animated.View style={countAnimatedStyle}>
          <Text variant="micro" style={styles.badgeText} numberOfLines={1}>
            {displayedCount}
          </Text>
        </Animated.View>
      </Animated.View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  iconBtn: {
    height: 34,
    width: 34,
    borderRadius: radiusNumeric.full,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    flexShrink: 0,
  },
  bellContainer: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeCapsule: {
    position: 'absolute',
    top: -3,
    right: -3,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 1.5,
    paddingHorizontal: 3,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  badgeText: {
    color: '#ffffff',
    textAlign: 'center',
    includeFontPadding: false,
  },
});
