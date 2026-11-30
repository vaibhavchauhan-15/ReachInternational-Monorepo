/**
 * ReachInternational Mobile — Canonical Notification Bell Header Trigger
 * Features:
 * - Subtle bell swinging animation on genuinely new notifications (Reanimated)
 * - Spring-based badge entry and exit
 * - Rolling count transition
 * - Min 44px touch target (hitSlopToMin48), tactile haptic feedback, unread badge (99+).
 * - Respects system reduced motion.
 */

import React, { useEffect, useRef, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
  withSequence,
} from 'react-native-reanimated';
import { Pressable } from '../ui/touch/Pressable';
import { Bell } from '../ui/icon';
import { Text } from '../ui/Text';
import { useTheme } from '../ui/ThemeProvider';
import { useNotificationUnreadCount } from '../../lib/hooks/useNotificationsData';
import { useReducedMotion } from '../../lib/preferences/useReducedMotion';
import { capNotificationCount } from '@reachinternational/utils';
import { haptics } from '../../lib/haptics';

export interface MobileNotificationBellProps {
  style?: object;
  count?: number;
}

export function MobileNotificationBell({ style, count: propCount }: MobileNotificationBellProps) {
  const router = useRouter();
  const { theme } = useTheme();
  const { data: hookUnreadCount = 0 } = useNotificationUnreadCount();
  const isReducedMotion = useReducedMotion();

  // Use explicit prop count if provided, otherwise TanStack Query live count
  const unreadCount = typeof propCount === 'number' ? propCount : hookUnreadCount;

  const hasMountedRef = useRef(false);
  const prevCountRef = useRef(unreadCount);

  // Reanimated shared values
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
      badgeScale.value = unreadCount > 0 ? 1 : 0;
      badgeOpacity.value = unreadCount > 0 ? 1 : 0;
      setDisplayedCount(formatted);
      return;
    }

    const isNewNotification = unreadCount > prevCountRef.current;
    const isMarkedRead = unreadCount === 0 && prevCountRef.current > 0;

    // 1. Bell swinging animation (only on genuinely new incoming notifications)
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

    // 2. Spring-based badge entry / exit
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

    // 3. Rolling count transition when count changes
    if (formatted !== displayedCount) {
      if (isReducedMotion) {
        setDisplayedCount(formatted);
      } else {
        const direction = isNewNotification ? 1 : -1;
        // Slide out
        countOpacity.value = withTiming(0, { duration: 80 }, () => {
          countTranslateY.value = direction * 6;
          // Set new text
          setDisplayedCount(formatted);
          // Slide in to rest position
          countTranslateY.value = withSpring(0, { damping: 15, stiffness: 250 });
          countOpacity.value = withTiming(1, { duration: 80 });
        });
      }
    }

    prevCountRef.current = unreadCount;
  }, [unreadCount, isReducedMotion, displayedCount, badgeOpacity, badgeScale, bellRotation, countOpacity, countTranslateY]);

  const bellAnimatedStyle = useAnimatedStyle(() => {
    return {
      transform: [{ rotate: `${bellRotation.value}deg` }],
    };
  });

  const badgeAnimatedStyle = useAnimatedStyle(() => {
    return {
      transform: [{ scale: badgeScale.value }],
      opacity: badgeOpacity.value,
    };
  });

  const countAnimatedStyle = useAnimatedStyle(() => {
    return {
      transform: [{ translateY: countTranslateY.value }],
      opacity: countOpacity.value,
    };
  });

  const handlePress = () => {
    haptics.select();
    router.push('/(app)/notifications');
  };

  const accessibleLabel = `Notifications, ${
    unreadCount > 0 ? `${unreadCount} unread` : 'no unread'
  }`;

  return (
    <Pressable
      variant="plain"
      haptic={false}
      onPress={handlePress}
      hitSlopToMin48={true}
      accessibilityRole="button"
      accessibilityLabel={accessibleLabel}
      style={[
        styles.iconBtn,
        {
          backgroundColor: theme.colors.canvasElevated,
          borderColor: theme.colors.hairline,
        },
        style,
      ]}
    >
      {/* Animated Swinging Bell */}
      <Animated.View style={[styles.bellContainer, bellAnimatedStyle]}>
        <Bell size={15} color={theme.colors.ink} />
      </Animated.View>

      {/* Spring-based Badge with Rolling Count */}
      <Animated.View
        style={[
          styles.badgeCapsule,
          {
            backgroundColor: theme.colors.link,
            borderColor: theme.colors.canvas,
          },
          badgeAnimatedStyle,
        ]}
        pointerEvents="none"
      >
        <Animated.View style={countAnimatedStyle}>
          <Text
            variant="micro"
            style={[styles.badgeText, { color: '#ffffff' }]}
            numberOfLines={1}
          >
            {displayedCount}
          </Text>
        </Animated.View>
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  iconBtn: {
    height: 32,
    width: 32,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  bellContainer: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeCapsule: {
    position: 'absolute',
    top: -4,
    right: -4,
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
    textAlign: 'center',
    includeFontPadding: false,
  },
});
