/**
 * ReachInternational Mobile — Lightweight High-Speed Menu Overlay
 *
 * Replaces the legacy Modal-backed Drawer with an in-tree, pre-warmed,
 * UI-thread Reanimated overlay for instantaneous (<16ms) response when
 * tapping the Menu icon.
 *
 * Architecture & Performance Invariants:
 * - Zero React Native <Modal> window creation & zero duplicate <GestureHandlerRootView>
 * - Deferred 1-frame pre-warming so cold app boot incurs 0ms overhead
 * - Dormant GPU-ready surface when closed (pointerEvents="none", opacity: 0)
 * - Single Reanimated progress SharedValue driving backdrop + panel transform/opacity
 * - Static Lucide SVG glyphs resolved via getIconDescriptor() (zero per-icon worklet hooks)
 * - Lazy <ConfirmDialog> mount only when Sign Out is actually triggered
 * - Strict Vercel Geist tokens (DESIGN.md) & zero raw typography properties
 */

import React, {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import Animated, {
  Easing,
  ReduceMotion,
  interpolate,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';
import { usePathname, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getNavForRole, labelFor } from '@reachinternational/permissions';
import { radiusNumeric, spacingNumeric } from '@reachinternational/design-tokens';
import type { UserRole } from '@reachinternational/types';

import { useAuth } from '../../lib/auth/useAuth';
import { haptics } from '../../lib/haptics';
import { SPATIAL } from '../../lib/motion/tokens';
import { project, rubberband } from '../../lib/motion/springs';
import { closeMenu, useIsMenuOpen } from '../../lib/navigation/menuStore';
import { useReducedMotion } from '../../lib/preferences/useReducedMotion';
import { LIGHT_THEME, DARK_THEME } from '../../lib/theming/palettes';
import {
  SceneThemeStoreContext,
  createSceneThemeStore,
  useSetThemeMode,
} from '../../lib/theming/store';
import { toneColors, withAlpha } from '../../lib/theming/tone';
import { Badge } from '../ui/Badge';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Text } from '../ui/Text';
import { useThemeMotion } from '../ui/ThemeProvider';

const LIGHT_PANEL_SURFACE = LIGHT_THEME.colors.canvasElevated;
const DARK_PANEL_SURFACE = DARK_THEME.colors.canvasElevated;
const LIGHT_PANEL_BORDER = LIGHT_THEME.colors.hairline;
const DARK_PANEL_BORDER = DARK_THEME.colors.hairline;
const LIGHT_ACTIVE_ROW_BG = withAlpha(LIGHT_THEME.colors.primary, 0.08);
const DARK_ACTIVE_ROW_BG = withAlpha(DARK_THEME.colors.primary, 0.14);
const LIGHT_ACTIVE_ICON_BG = withAlpha(LIGHT_THEME.colors.primary, 0.14);
const DARK_ACTIVE_ICON_BG = withAlpha(DARK_THEME.colors.primary, 0.22);
import { getIconDescriptor } from '../ui/icon';
import { useOverlayHost } from '../ui/overlay/OverlayHost';
import { Pressable } from '../ui/touch/Pressable';

const OPEN_EASING = Easing.bezier(0.16, 1, 0.3, 1);
const CLOSE_EASING = Easing.bezier(0.3, 0, 0.8, 0.15);
const OPEN_DURATION_MS = 165;
const CLOSE_DURATION_MS = 125;
const PANEL_TRAVEL_Y = 18;

// Static zero-hook Lucide glyphs resolved once at module evaluation
const FallbackMenuIcon = getIconDescriptor('menu')!.Static;
const ChevronRightGlyph = getIconDescriptor('chevron-right')!.Static;
const CloseGlyph = getIconDescriptor('x')!.Static;
const LogOutGlyph = getIconDescriptor('log-out')!.Static;
const SunGlyph = getIconDescriptor('sun')!.Static;
const MoonGlyph = getIconDescriptor('moon')!.Static;

interface OverlayNavItem {
  key: string;
  label: string;
  href: string;
  icon: string;
  match: readonly string[] | string[];
}

function normalizeRoutePath(rawPath: string): string {
  return (
    rawPath
      .replace(/^\/\(app\)/, '')
      .replace(/\/index$/, '')
      .replace(/\/$/, '') || '/'
  );
}

function isNavItemActive(item: OverlayNavItem, currentNormalized: string): boolean {
  if (item.match && item.match.length > 0) {
    return item.match.some((prefix) => {
      const normPrefix = normalizeRoutePath(prefix);
      if (normPrefix === '/') return currentNormalized === '/';
      return (
        currentNormalized === normPrefix ||
        currentNormalized.startsWith(`${normPrefix}/`)
      );
    });
  }
  const target = normalizeRoutePath(item.href);
  if (target === '/' || target === '/dashboard') {
    return currentNormalized === '/' || currentNormalized === '/dashboard';
  }
  return (
    currentNormalized === target ||
    currentNormalized.startsWith(`${target}/`)
  );
}

interface MenuOverlayRowProps {
  item: OverlayNavItem;
  isActive: boolean;
  isLast: boolean;
  inkColor: string;
  bodyColor: string;
  muteColor: string;
  primaryColor: string;
  hairlineSoftColor: string;
  activeRowBg: string;
  activeIconBg: string;
  inactiveIconBg: string;
  onSelect: (href: string) => void;
}

const MenuOverlayRow = memo(function MenuOverlayRow({
  item,
  isActive,
  isLast,
  inkColor,
  bodyColor,
  muteColor,
  primaryColor,
  hairlineSoftColor,
  activeRowBg,
  activeIconBg,
  inactiveIconBg,
  onSelect,
}: MenuOverlayRowProps) {
  const IconGlyph = getIconDescriptor(item.icon)?.Static || FallbackMenuIcon;

  return (
    <Pressable
      variant="listRow"
      haptic="select"
      onPress={() => onSelect(item.href)}
      accessibilityRole="button"
      accessibilityState={{ selected: isActive }}
      accessibilityLabel={item.label}
      style={[
        styles.menuRow,
        isActive && { backgroundColor: activeRowBg },
        !isLast && {
          borderBottomWidth: 1,
          borderBottomColor: hairlineSoftColor,
        },
      ]}
    >
      <View
        style={[
          styles.rowIconWrap,
          { backgroundColor: isActive ? activeIconBg : inactiveIconBg },
        ]}
      >
        <IconGlyph
          size={17}
          color={isActive ? primaryColor : bodyColor}
          strokeWidth={isActive ? 2.2 : 1.9}
        />
      </View>

      <Text
        variant="label"
        weight={isActive ? 'semibold' : 'medium'}
        numberOfLines={1}
        style={[
          styles.rowLabel,
          { color: isActive ? primaryColor : inkColor },
        ]}
      >
        {item.label}
      </Text>

      {isActive ? (
        <View style={[styles.activeIndicatorDot, { backgroundColor: primaryColor }]} />
      ) : null}

      <ChevronRightGlyph
        size={15}
        color={isActive ? primaryColor : muteColor}
        strokeWidth={2}
      />
    </Pressable>
  );
});

export const MobileMenuOverlay: React.FC = memo(function MobileMenuOverlay() {
  const isOpen = useIsMenuOpen();
  const [isReady, setIsReady] = useState(isOpen);

  // Defer pre-warming by 1 frame after app shell mounts so initial launch is untouched,
  // or mount immediately if opened during the very first frame.
  useEffect(() => {
    if (isOpen) {
      setIsReady(true);
      return;
    }
    if (isReady) return;
    const raf = requestAnimationFrame(() => {
      setIsReady(true);
    });
    return () => cancelAnimationFrame(raf);
  }, [isOpen, isReady]);

  if (!isReady) {
    return null;
  }

  return <MobileMenuOverlaySurface isOpen={isOpen} />;
});

const MenuPathnameSync = memo(function MenuPathnameSync({
  onPathSync,
  onExternalNavigate,
}: {
  onPathSync: (normalized: string) => void;
  onExternalNavigate: () => void;
}) {
  const pathname = usePathname();
  const normalized = useMemo(() => normalizeRoutePath(pathname), [pathname]);
  const mountedPathRef = useRef(normalized);

  useEffect(() => {
    onPathSync(normalized);
    if (normalized !== mountedPathRef.current) {
      mountedPathRef.current = normalized;
      onExternalNavigate();
    }
  }, [normalized, onPathSync, onExternalNavigate]);

  return null;
});

const MobileMenuOverlaySurface: React.FC<{ isOpen: boolean }> = memo(
  function MobileMenuOverlaySurface({ isOpen }) {
    const instanceId = useId();
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const { width: screenWidth, height: screenHeight } = useWindowDimensions();
    const menuThemeStore = useMemo(() => createSceneThemeStore(), []);
    useLayoutEffect(() => {
      menuThemeStore.setActive(isOpen);
    }, [isOpen, menuThemeStore]);
    useEffect(() => () => menuThemeStore.setActive(false), [menuThemeStore]);

    const isDark = useSyncExternalStore(
      menuThemeStore.subscribe,
      menuThemeStore.getIsDark,
      menuThemeStore.getIsDark
    );
    const colors = useSyncExternalStore(
      menuThemeStore.subscribe,
      menuThemeStore.getColors,
      menuThemeStore.getColors
    );
    const setMode = useSetThemeMode();
    const themeMotion = useThemeMotion();
    const { user, role, signOut, userProfile } = useAuth();
    const { registerOverlay, unregisterOverlay } = useOverlayHost();
    const isReduced = useReducedMotion();

    const [currentNormalizedPath, setCurrentNormalizedPath] = useState('/');
    const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
    const [isLoggingOut, setIsLoggingOut] = useState(false);

    const openProgress = useSharedValue(isOpen ? 1 : 0);
    const dragY = useSharedValue(0);

    // Register with centralized Android hardware BackHandler stack only while open
    useEffect(() => {
      if (isOpen) {
        registerOverlay({ id: instanceId, onDismiss: closeMenu });
      } else {
        unregisterOverlay(instanceId);
      }
      return () => unregisterOverlay(instanceId);
    }, [isOpen, instanceId, registerOverlay, unregisterOverlay]);

    // Web Escape key dismissal
    useEffect(() => {
      if (!isOpen || Platform.OS !== 'web' || typeof window === 'undefined') {
        return;
      }
      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          closeMenu();
        }
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
    }, [isOpen]);

    // Drive GPU-composited open/close transition on UI thread
    useEffect(() => {
      if (isOpen) {
        dragY.value = 0;
        if (isReduced) {
          openProgress.value = 1;
        } else {
          openProgress.value = withTiming(1, {
            duration: OPEN_DURATION_MS,
            easing: OPEN_EASING,
            reduceMotion: ReduceMotion.System,
          });
        }
      } else {
        if (isReduced) {
          dragY.value = 0;
          openProgress.value = 0;
        } else {
          openProgress.value = withTiming(0, {
            duration: CLOSE_DURATION_MS,
            easing: CLOSE_EASING,
            reduceMotion: ReduceMotion.System,
          });
        }
      }
    }, [isOpen, isReduced, openProgress, dragY]);

    const normalizedRole = ((role || 'operator') as string).toLowerCase() as UserRole;

    const menuItems = useMemo<OverlayNavItem[]>(() => {
      const { primary, more } = getNavForRole(normalizedRole);
      const primaryKeySet = new Set(primary.map((p) => p.key));
      return more
        .filter((i) => !primaryKeySet.has(i.key) && i.key !== 'profile')
        .map((i) => ({
          key: i.key,
          label: labelFor(i, normalizedRole),
          href: i.key === 'settings' ? '/settings' : i.href.replace(/^\/\(app\)/, ''),
          icon: i.icon,
          match: i.match,
        }));
    }, [normalizedRole]);

    const userName = userProfile?.full_name || user?.user_metadata?.full_name || 'User';
    const userEmail = user?.email || '';
    const initials = useMemo(() => {
      const parts = userName.trim().split(/\s+/).filter(Boolean);
      if (parts.length === 0) return 'U';
      return parts
        .slice(0, 2)
        .map((w: string) => w[0])
        .join('')
        .toUpperCase();
    }, [userName]);

    const handleNavigate = useCallback(
      (rawHref: string) => {
        const target =
          rawHref === '/settings/index' || rawHref === '/(app)/settings/index'
            ? '/settings'
            : rawHref.replace(/^\/\(app\)/, '');
        const isSameRoute = currentNormalizedPath === normalizeRoutePath(target);

        closeMenu();

        if (!isSameRoute) {
          router.navigate(target as any);
        }
      },
      [currentNormalizedPath, router]
    );

    const handleOpenProfile = useCallback(() => {
      handleNavigate('/profile');
    }, [handleNavigate]);

    const handleToggleTheme = useCallback((event?: unknown) => {
      const nextIsDark = !isDark;
      haptics.toggle(nextIsDark);
      setMode(nextIsDark ? 'dark' : 'light', event as Parameters<typeof setMode>[1]);
    }, [isDark, setMode]);

    const handleOpenLogoutConfirm = useCallback(() => {
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        (document.activeElement as HTMLElement)?.blur?.();
      }
      setShowLogoutConfirm(true);
    }, []);

    const handleConfirmLogout = useCallback(async () => {
      try {
        setIsLoggingOut(true);
        haptics.confirm();
        await signOut();
        setShowLogoutConfirm(false);
        closeMenu();
        router.replace('/(auth)/login' as any);
      } catch {
        haptics.reject();
        setIsLoggingOut(false);
      }
    }, [signOut, router]);

    // Responsive sizing & theme tones
    const isWide = screenWidth >= 640;
    const panelWidth = isWide ? 360 : Math.min(screenWidth - 24, 420);
    const maxListHeight = Math.max(160, Math.min(360, screenHeight - insets.top - insets.bottom - 240));

    const infoTone = toneColors('info', colors);
    const dangerTone = toneColors('danger', colors);
    const activeRowBg = isDark ? DARK_ACTIVE_ROW_BG : LIGHT_ACTIVE_ROW_BG;
    const activeIconBg = isDark ? DARK_ACTIVE_ICON_BG : LIGHT_ACTIVE_ICON_BG;
    const scrimMaxOpacity = isDark ? 0.62 : 0.42;

    // UI-thread swipe-down gesture on handle/header to dismiss
    const panGesture = useMemo(() => {
      return Gesture.Pan()
        .activeOffsetY(12)
        .failOffsetX([-20, 20])
        .cancelsTouchesInView(false)
        .onUpdate((e) => {
          'worklet';
          if (e.translationY >= 0) {
            dragY.value = e.translationY;
          } else {
            dragY.value = rubberband(e.translationY, 160);
          }
        })
        .onEnd((e) => {
          'worklet';
          const projectedY = dragY.value + project(e.velocityY);
          if (projectedY > 72 || e.velocityY > 450) {
            dragY.value = withTiming(dragY.value + 40, {
              duration: CLOSE_DURATION_MS,
              easing: CLOSE_EASING,
              reduceMotion: ReduceMotion.System,
            });
            scheduleOnRN(closeMenu);
          } else {
            dragY.value = withSpring(0, {
              ...SPATIAL.default,
              velocity: e.velocityY,
              reduceMotion: ReduceMotion.System,
            });
          }
        });
    }, [dragY]);

    const scrimAnimatedStyle = useAnimatedStyle(() => {
      'worklet';
      const dragFade = dragY.value > 0 ? Math.max(0, 1 - dragY.value / 240) : 1;
      return {
        opacity: openProgress.value * scrimMaxOpacity * dragFade,
      };
    });

    const panelAnimatedStyle = useAnimatedStyle(() => {
      'worklet';
      const p = openProgress.value;
      const baseTranslateY = isReduced ? 0 : interpolate(p, [0, 1], [PANEL_TRAVEL_Y, 0]);
      const scale = isReduced ? 1 : interpolate(p, [0, 1], [0.97, 1]);
      if (themeMotion) {
        const tp = themeMotion.progressSV.get();
        return {
          opacity: p,
          transform: [{ translateY: baseTranslateY + dragY.value }, { scale }],
          backgroundColor: interpolateColor(tp, [0, 1], [LIGHT_PANEL_SURFACE, DARK_PANEL_SURFACE]),
          borderColor: interpolateColor(tp, [0, 1], [LIGHT_PANEL_BORDER, DARK_PANEL_BORDER]),
        };
      }
      return {
        opacity: p,
        transform: [{ translateY: baseTranslateY + dragY.value }, { scale }],
      };
    });

    const headerBody = (
      <View style={[styles.headerContainer, { borderBottomColor: colors.hairline }]}>
        {/* Grab Pill */}
        <View style={styles.handleRow}>
          <View style={[styles.handlePill, { backgroundColor: colors.hairline }]} />
        </View>

        <View style={styles.headerContentRow}>
          {/* Interactive Profile Card */}
          <Pressable
            variant="listRow"
            haptic="tap"
            pressScale={0.98}
            pressInMs={85}
            pressOutMs={130}
            onPress={handleOpenProfile}
            accessibilityRole="button"
            accessibilityLabel={`Open profile for ${userName}`}
            style={styles.profileTrigger}
          >
            <View
              style={[
                styles.avatarCircle,
                {
                  backgroundColor: infoTone.soft,
                  borderColor: infoTone.border,
                },
              ]}
            >
              <Text variant="label" weight="semibold" style={{ color: infoTone.fg }}>
                {initials}
              </Text>
            </View>

            <View style={styles.profileTextCol}>
              <View style={styles.profileNameRow}>
                <Text
                  variant="subheading"
                  weight="semibold"
                  numberOfLines={1}
                  style={[styles.profileName, { color: colors.ink }]}
                >
                  {userName}
                </Text>
                <Badge role={normalizedRole} size="sm" />
              </View>
              <Text
                variant="caption"
                numberOfLines={1}
                style={{ color: colors.mute }}
              >
                {userEmail || 'View profile & credentials'}
              </Text>
            </View>
          </Pressable>

          {/* Right Quick Actions: Theme Toggle + Close */}
          <View style={styles.headerActions}>
            <Pressable
              variant="iconButton"
              haptic={false}
              pressScale={0.96}
              pressInMs={85}
              pressOutMs={130}
              hitSlopToMin48
              onPress={handleToggleTheme}
              accessibilityRole="button"
              accessibilityLabel={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
              style={[
                styles.headerIconBtn,
                {
                  backgroundColor: colors.canvas,
                  borderColor: colors.hairline,
                },
              ]}
            >
              {isDark ? (
                <SunGlyph size={16} color={colors.warning} strokeWidth={2} />
              ) : (
                <MoonGlyph size={16} color={colors.ink} strokeWidth={2} />
              )}
            </Pressable>

            <Pressable
              variant="iconButton"
              haptic="tap"
              pressScale={0.96}
              pressInMs={85}
              pressOutMs={130}
              hitSlopToMin48
              onPress={closeMenu}
              accessibilityRole="button"
              accessibilityLabel="Close navigation menu"
              style={[
                styles.headerIconBtn,
                {
                  backgroundColor: colors.canvas,
                  borderColor: colors.hairline,
                },
              ]}
            >
              <CloseGlyph size={16} color={colors.ink} strokeWidth={2} />
            </Pressable>
          </View>
        </View>
      </View>
    );

    return (
      <SceneThemeStoreContext.Provider value={menuThemeStore}>
        {isOpen ? (
          <MenuPathnameSync
            onPathSync={setCurrentNormalizedPath}
            onExternalNavigate={closeMenu}
          />
        ) : null}
        <View
          pointerEvents={isOpen ? 'auto' : 'none'}
          accessibilityElementsHidden={!isOpen}
          importantForAccessibility={isOpen ? 'yes' : 'no-hide-descendants'}
          style={[
            styles.overlayRoot,
            Platform.OS === 'android' ? { elevation: isOpen ? 24 : 0 } : null,
          ]}
          testID="mobile-menu-overlay"
        >
          {/* Scrim Backdrop */}
          <Animated.View
            pointerEvents={isOpen ? 'auto' : 'none'}
            style={[styles.scrimLayer, scrimAnimatedStyle]}
          >
            <Pressable
              variant="plain"
              haptic={false}
              hitSlopToMin48={false}
              onPress={closeMenu}
              style={StyleSheet.absoluteFill}
              accessibilityRole="button"
              accessibilityLabel="Dismiss navigation menu"
            />
          </Animated.View>

          {/* Bottom-Anchored Floating Geist Menu Card */}
          <View
            pointerEvents="box-none"
            style={[
              styles.alignWrapper,
              isWide ? styles.alignWrapperWide : styles.alignWrapperCompact,
              {
                paddingTop: Math.max(insets.top + 12, 16),
                paddingBottom: Math.max(insets.bottom, 12),
                paddingHorizontal: isWide ? 16 : 12,
              },
            ]}
          >
            <Animated.View
              accessibilityViewIsModal={isOpen}
              style={[
                styles.panel,
                {
                  width: panelWidth,
                  backgroundColor: colors.canvasElevated,
                  borderColor: colors.hairline,
                },
                panelAnimatedStyle,
              ]}
            >
              {/* Header (swipe down on native to dismiss) */}
              {Platform.OS !== 'web' ? (
                <GestureDetector gesture={panGesture}>{headerBody}</GestureDetector>
              ) : (
                headerBody
              )}

              {/* Grouped Navigation List */}
              <View style={styles.listSection}>
                <ScrollView
                  style={{ maxHeight: maxListHeight, flexGrow: 0, flexShrink: 1 }}
                  contentContainerStyle={styles.listScrollContent}
                  bounces={false}
                  keyboardShouldPersistTaps="handled"
                >
                  <View
                    style={[
                      styles.groupedCard,
                      {
                        backgroundColor: colors.canvas,
                        borderColor: colors.hairline,
                      },
                    ]}
                  >
                    {menuItems.map((item, idx) => (
                      <MenuOverlayRow
                        key={item.key}
                        item={item}
                        isActive={isNavItemActive(item, currentNormalizedPath)}
                        isLast={idx === menuItems.length - 1}
                        inkColor={colors.ink}
                        bodyColor={colors.body}
                        muteColor={colors.mute}
                        primaryColor={colors.primary}
                        hairlineSoftColor={colors.hairlineSoft}
                        activeRowBg={activeRowBg}
                        activeIconBg={activeIconBg}
                        inactiveIconBg={colors.hairlineSoft}
                        onSelect={handleNavigate}
                      />
                    ))}
                  </View>
                </ScrollView>
              </View>

              {/* Footer Sign Out Action */}
              <View style={[styles.footer, { borderTopColor: colors.hairline }]}>
                <Pressable
                  variant="listRow"
                  haptic="warning"
                  pressScale={0.98}
                  pressInMs={85}
                  pressOutMs={130}
                  onPress={handleOpenLogoutConfirm}
                  accessibilityRole="button"
                  accessibilityLabel="Sign out of account"
                  style={[
                    styles.logoutBtn,
                    {
                      backgroundColor: dangerTone.soft,
                      borderColor: dangerTone.border,
                    },
                  ]}
                >
                  <LogOutGlyph size={16} color={colors.error} strokeWidth={2} />
                  <Text variant="label" weight="semibold" style={{ color: colors.error }}>
                    Sign Out
                  </Text>
                </Pressable>
              </View>
            </Animated.View>
          </View>
        </View>

        {/* Lazy Sign Out Confirmation Dialog — mounted only when requested */}
        {showLogoutConfirm ? (
          <ConfirmDialog
            visible={showLogoutConfirm}
            onClose={() => {
              if (!isLoggingOut) setShowLogoutConfirm(false);
            }}
            onConfirm={handleConfirmLogout}
            title="Sign Out"
            message="Are you sure you want to sign out of Reach International on this mobile device?"
            confirmText="Sign Out"
            cancelText="Cancel"
            variant="danger"
            isLoading={isLoggingOut}
          />
        ) : null}
      </SceneThemeStoreContext.Provider>
    );
  }
);

const styles = StyleSheet.create({
  overlayRoot: {
    ...Platform.select({
      web: {
        position: 'fixed' as any,
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 80,
      },
      default: {
        position: 'absolute',
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        zIndex: 80,
      },
    }),
  },
  scrimLayer: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: '#000000',
  },
  alignWrapper: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  alignWrapperCompact: {
    alignItems: 'center',
  },
  alignWrapperWide: {
    alignItems: 'flex-end',
  },
  panel: {
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
    overflow: 'hidden',
    ...Platform.select({
      web: {
        boxShadow: '0 8px 30px rgba(0, 0, 0, 0.14)',
      },
      default: {
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: 6 },
        shadowOpacity: 0.16,
        shadowRadius: 16,
        elevation: 16,
      },
    }),
  },
  headerContainer: {
    borderBottomWidth: 1,
    paddingBottom: spacingNumeric.sm,
  },
  handleRow: {
    alignItems: 'center',
    paddingTop: spacingNumeric.xs,
    paddingBottom: spacingNumeric.xxs,
  },
  handlePill: {
    width: 36,
    height: 4,
    borderRadius: radiusNumeric.full,
  },
  headerContentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacingNumeric.sm,
    gap: spacingNumeric.xs,
  },
  profileTrigger: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    minWidth: 0,
    paddingHorizontal: spacingNumeric.xxs,
    paddingVertical: spacingNumeric.xxs,
    borderRadius: radiusNumeric.md,
    overflow: 'hidden',
    gap: spacingNumeric.sm,
  },
  avatarCircle: {
    width: 36,
    height: 36,
    borderRadius: radiusNumeric.full,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  profileTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  profileNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minWidth: 0,
  },
  profileName: {
    flexShrink: 1,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacingNumeric.xs,
    flexShrink: 0,
  },
  headerIconBtn: {
    width: 44,
    height: 44,
    minWidth: 44,
    minHeight: 44,
    borderRadius: radiusNumeric.full,
    borderWidth: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  listSection: {
    padding: spacingNumeric.sm,
  },
  listScrollContent: {
    flexGrow: 0,
  },
  groupedCard: {
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    overflow: 'hidden',
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 46,
    paddingHorizontal: spacingNumeric.sm,
    paddingVertical: 9,
    gap: spacingNumeric.sm,
  },
  rowIconWrap: {
    width: 30,
    height: 30,
    borderRadius: radiusNumeric.sm,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  rowLabel: {
    flex: 1,
  },
  activeIndicatorDot: {
    width: 6,
    height: 6,
    borderRadius: radiusNumeric.full,
  },
  footer: {
    paddingHorizontal: spacingNumeric.sm,
    paddingVertical: spacingNumeric.sm,
    borderTopWidth: 1,
  },
  logoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    overflow: 'hidden',
    gap: spacingNumeric.xs,
  },
});

export default MobileMenuOverlay;
