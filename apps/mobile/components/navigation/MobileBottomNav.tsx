/**
 * ReachInternational Mobile — Floating Bottom Navigation Bar
 * Manifest-driven: reads from @reachinternational/permissions getNavForRole().
 * Last slot is Menu (if overflow exists) or Account (if no overflow).
 * Optimized for zero press-frame JS re-renders, synchronized GPU scroll collapse,
 * and instant Menu Overlay triggers.
 * Hides while keyboard is open or when content scrolls upward.
 */

import React, { useState, useEffect, useMemo, useCallback, memo } from 'react';
import {
  View,
  StyleSheet,
  Keyboard,
  Platform,
  type LayoutChangeEvent,
} from 'react-native';
import { Pressable, usePressProgress } from '../ui/touch/Pressable';
import Animated, {
  interpolate,
  interpolateColor,
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  ReduceMotion,
} from 'react-native-reanimated';
import { EFFECTS } from '../../lib/motion/tokens';
import { LIGHT_THEME, DARK_THEME } from '../../lib/theming/palettes';
import { withAlpha } from '../../lib/theming/tone';
import { useRouter, usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsDark, useThemeColors, useThemeMotion } from '../ui/ThemeProvider';

const LIGHT_NAV_SURFACE = LIGHT_THEME.colors.canvasElevated;
const DARK_NAV_SURFACE = DARK_THEME.colors.canvasElevated;
const LIGHT_NAV_BORDER = LIGHT_THEME.colors.hairline;
const DARK_NAV_BORDER = DARK_THEME.colors.hairline;
const LIGHT_ACTIVE_PILL_BG = withAlpha(LIGHT_THEME.colors.primary, 0.1);
const DARK_ACTIVE_PILL_BG = withAlpha(DARK_THEME.colors.primary, 0.16);
const LIGHT_PRESSED_BG = withAlpha(LIGHT_THEME.colors.primary, 0.14);
const DARK_PRESSED_BG = withAlpha(DARK_THEME.colors.primary, 0.2);
import { Text } from '../ui/Text';
import { getIconDescriptor } from '../ui/icon';
import { useAuth } from '../../lib/auth/useAuth';
import type { HapticKind } from '../../lib/haptics';
import {
  closeMenu,
  getMenuOpenSnapshot,
  toggleMenu,
  useIsMenuOpen,
} from '../../lib/navigation/menuStore';
import { useScrollChromeProgress } from './ScrollChromeContext';
import { useIsScrollChromeVisible } from '../../lib/navigation/scrollChromeStore';
import {
  getNavForRole,
  labelFor,
} from '@reachinternational/permissions';
import type { UserRole } from '@reachinternational/types';

const FallbackNavIcon = getIconDescriptor('menu')!.Static;

interface TabItemDescriptor {
  key: string;
  label: string;
  href: string;
  icon: string;
  match: readonly string[] | string[];
}

interface BottomNavTabItemProps {
  item: TabItemDescriptor;
  isActive: boolean;
  isMenuTab: boolean;
  isMenuExpanded: boolean;
  primaryColor: string;
  muteColor: string;
  activePillBg: string;
  pressedBg: string;
  onSelect: (item: TabItemDescriptor, isActive: boolean, isMenuTab: boolean) => void;
}

const TabPressFill: React.FC<{ pressedBg: string }> = ({ pressedBg }) => {
  const progress = usePressProgress();
  const fillStyle = useAnimatedStyle(() => {
    'worklet';
    return {
      opacity: progress ? progress.value : 0,
    };
  });

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.iconPressFill,
        { backgroundColor: pressedBg },
        fillStyle,
      ]}
    />
  );
};

const BottomNavTabItem = memo(function BottomNavTabItem({
  item,
  isActive,
  isMenuTab,
  isMenuExpanded,
  primaryColor,
  muteColor,
  activePillBg,
  pressedBg,
  onSelect,
}: BottomNavTabItemProps) {
  const itemColor = isActive ? primaryColor : muteColor;
  const IconGlyph = getIconDescriptor(item.icon)?.Static || FallbackNavIcon;

  // Preserve haptic matrix contract: fire 'tap' on inactive tab selection or menu trigger
  let tabHaptic: HapticKind | false = false;
  if (!isActive || isMenuTab) {
    tabHaptic = 'tap';
  }

  const handlePress = useCallback(() => {
    onSelect(item, isActive, isMenuTab);
  }, [onSelect, item, isActive, isMenuTab]);

  return (
    <Pressable
      variant="navTab"
      haptic={tabHaptic}
      onPress={handlePress}
      style={styles.navItemBtn}
      accessibilityRole="tab"
      accessibilityState={
        isMenuTab ? { selected: isActive, expanded: isMenuExpanded } : { selected: isActive }
      }
      accessibilityLabel={item.label}
    >
      <View style={styles.tabPill}>
        <View
          style={[
            styles.iconContainer,
            isActive && { backgroundColor: activePillBg },
          ]}
        >
          <TabPressFill pressedBg={pressedBg} />
          <IconGlyph size={18} color={itemColor} strokeWidth={isActive ? 2.2 : 1.85} />
        </View>
        <Text
          variant="caption"
          weight={isActive ? 'semibold' : 'medium'}
          numberOfLines={1}
          style={[
            styles.itemLabel,
            { color: itemColor },
          ]}
        >
          {item.label}
        </Text>
      </View>
    </Pressable>
  );
});

export interface MobileBottomNavProps {}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = memo(
  function MobileBottomNav() {
    const colors = useThemeColors();
    const isDark = useIsDark();
    const { role } = useAuth();
    const router = useRouter();
    const pathname = usePathname();
    const insets = useSafeAreaInsets();
    const menuOpen = useIsMenuOpen();
    const chromeProgress = useScrollChromeProgress();
    const isChromeVisible = useIsScrollChromeVisible();

    const [keyboardVisible, setKeyboardVisible] = useState(false);
    const navTranslateY = useSharedValue(0);
    const navHeightSV = useSharedValue(84);

    // Smoothly animate bar down when keyboard opens and back up when it closes
    useEffect(() => {
      const showSub = Keyboard.addListener('keyboardDidShow', () => {
        setKeyboardVisible(true);
        navTranslateY.value = withSpring(140, {
          ...EFFECTS.fast,
          reduceMotion: ReduceMotion.System,
        });
      });
      const hideSub = Keyboard.addListener('keyboardDidHide', () => {
        setKeyboardVisible(false);
        navTranslateY.value = withSpring(0, {
          ...EFFECTS.fast,
          reduceMotion: ReduceMotion.System,
        });
      });
      return () => {
        showSub.remove();
        hideSub.remove();
      };
    }, [navTranslateY]);

    const handleNavLayout = useCallback(
      (e: LayoutChangeEvent) => {
        const nextH = Math.round(e.nativeEvent.layout.height);
        if (nextH > 0) {
          navHeightSV.set(nextH);
        }
      },
      [navHeightSV]
    );

    const themeMotion = useThemeMotion();

    const navAnimatedStyle = useAnimatedStyle(() => {
      'worklet';
      const kbY = navTranslateY.get();
      const p = chromeProgress ? chromeProgress.get() : 1;
      const navH = Math.max(56, navHeightSV.get());
      const chromeY = (1 - p) * navH;
      const isKbActive = kbY > 1;
      if (themeMotion) {
        const tp = themeMotion.progressSV.get();
        return {
          transform: [{ translateY: Math.max(kbY, chromeY) }],
          opacity: isKbActive ? 0 : interpolate(p, [0, 0.25, 1], [0, 0.85, 1]),
          backgroundColor: interpolateColor(tp, [0, 1], [LIGHT_NAV_SURFACE, DARK_NAV_SURFACE]),
          borderTopColor: interpolateColor(tp, [0, 1], [LIGHT_NAV_BORDER, DARK_NAV_BORDER]),
        };
      }
      return {
        transform: [{ translateY: Math.max(kbY, chromeY) }],
        opacity: isKbActive ? 0 : interpolate(p, [0, 0.25, 1], [0, 0.85, 1]),
      };
    });

    const normalizedRole = ((role || 'operator') as string).toLowerCase() as UserRole;

    const { hasMore, tabs } = useMemo(() => {
      const nav = getNavForRole(normalizedRole);
      const list: TabItemDescriptor[] = [
        ...nav.primary.map((i) => ({
          key: i.key,
          label: labelFor(i, normalizedRole),
          href: i.href.replace(/^\/\(app\)/, ''),
          icon: i.icon,
          match: i.match,
        })),
        {
          key: 'more',
          label: nav.hasMore ? 'Menu' : 'Account',
          href: nav.hasMore ? '' : '/profile',
          icon: nav.hasMore ? 'menu' : 'user',
          match: nav.hasMore
            ? nav.more.flatMap((i) => i.match)
            : ['/profile'],
        },
      ];
      return { hasMore: nav.hasMore, tabs: list };
    }, [normalizedRole]);

    const primaryColor = colors.primary || (isDark ? '#0ea5e9' : '#0284c7');
    const muteColor = colors.mute;
    const activePillBg = isDark ? DARK_ACTIVE_PILL_BG : LIGHT_ACTIVE_PILL_BG;
    const pressedBg = isDark ? DARK_PRESSED_BG : LIGHT_PRESSED_BG;

    const handleSelectTab = useCallback(
      (item: TabItemDescriptor, isActive: boolean, isMenuTab: boolean) => {
        if (isMenuTab) {
          toggleMenu();
          return;
        }
        if (getMenuOpenSnapshot()) {
          closeMenu();
        }
        if (!isActive) {
          router.navigate(item.href as any);
        }
      },
      [router]
    );

    const isInteractiveVisible = !keyboardVisible && isChromeVisible;

    return (
      <Animated.View
        onLayout={handleNavLayout}
        pointerEvents={isInteractiveVisible ? 'auto' : 'none'}
        accessibilityElementsHidden={!isInteractiveVisible}
        importantForAccessibility={isInteractiveVisible ? 'auto' : 'no-hide-descendants'}
        style={[
          styles.navBarContainer,
          {
            backgroundColor: colors.canvasElevated,
            borderTopColor: colors.hairline,
            paddingBottom: Math.max(insets.bottom, 6),
          },
          navAnimatedStyle,
        ]}
      >
        <View style={styles.tabsRow}>
          {tabs.map((item) => {
            const isMenuTab = item.key === 'more' && hasMore;
            let isActive = item.match.some((p) => {
              const cleanP = p.replace('/', '');
              return cleanP ? pathname.includes(cleanP) : false;
            });
            if (
              item.key === 'home' &&
              (pathname === '/' ||
                pathname === '/(app)' ||
                pathname === '/(app)/dashboard' ||
                pathname === '/dashboard')
            ) {
              isActive = true;
            }
            if (isMenuTab && menuOpen) {
              isActive = true;
            }

            return (
              <BottomNavTabItem
                key={item.key}
                item={item}
                isActive={isActive}
                isMenuTab={isMenuTab}
                isMenuExpanded={isMenuTab ? menuOpen : false}
                primaryColor={primaryColor}
                muteColor={muteColor}
                activePillBg={activePillBg}
                pressedBg={pressedBg}
                onSelect={handleSelectTab}
              />
            );
          })}
        </View>
      </Animated.View>
    );
  }
);

const styles = StyleSheet.create({
  navBarContainer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    width: '100%',
    zIndex: 40,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
    borderTopWidth: 1,
    borderLeftWidth: 0,
    borderRightWidth: 0,
    borderBottomWidth: 0,
    ...Platform.select({
      web: {
        position: 'fixed' as any,
        bottom: 0,
        left: 0,
        right: 0,
        boxShadow: 'none',
      },
      default: {
        elevation: 0,
        shadowOpacity: 0,
      },
    }),
  },
  tabsRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    height: 58,
    paddingHorizontal: 6,
  },
  navItemBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
    paddingVertical: 2,
    paddingHorizontal: 1,
    ...Platform.select({
      web: {
        outlineStyle: 'none',
        userSelect: 'none',
        WebkitTapHighlightColor: 'transparent',
      } as any,
      default: {},
    }),
  },
  tabPill: {
    width: '100%',
    maxWidth: 72,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 2,
    paddingHorizontal: 2,
    borderRadius: 12,
    ...Platform.select({
      web: {
        outlineStyle: 'none',
        userSelect: 'none',
        WebkitTapHighlightColor: 'transparent',
      } as any,
      default: {},
    }),
  },
  itemLabel: {
    marginTop: 2,
  },
  iconContainer: {
    width: 50,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  iconPressFill: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 15,
  },
});
