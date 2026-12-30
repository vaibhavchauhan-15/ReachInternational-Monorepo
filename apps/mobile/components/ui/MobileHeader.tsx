/**
 * ReachInternational Mobile — Standardized Lightweight App Header
 *
 * Performance & UI/UX optimizations:
 * - Static Lucide SVG glyphs via getIconDescriptor() (zero per-icon Theme/TypeScale hooks)
 * - Subscribes only to lightweight `useIsOfflineBannerVisible` store (zero queue array subscriptions)
 * - In-tree `@rn-primitives/portal` + Reanimated 3-dot action popover (eliminates native <Modal> creation)
 * - Integrated `OverlayHostProvider` hardware BackHandler & Web Escape dismissal
 * - Automatic scroll-chrome locking while search input or action popover is active
 * - Consistent 34x34 circular Geist hairline action buttons with 48dp hitSlop
 */

import React, { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  ScrollView,
  StatusBar as RNStatusBar,
  StyleSheet,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import Animated, {
  interpolateColor,
  useAnimatedStyle,
} from 'react-native-reanimated';
import { LIGHT_THEME, DARK_THEME } from '../../lib/theming/palettes';
import { Portal } from '@rn-primitives/portal';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { radiusNumeric, spacingNumeric } from '@reachinternational/design-tokens';
import type { MorphOriginRect } from '@reachinternational/utils';
import { haptics } from '../../lib/haptics';
import { openCommandPalette } from '../../lib/navigation/commandPaletteStore';
import {
  lockScrollChrome,
  unlockScrollChrome,
  useIsOfflineBannerVisible,
} from '../../lib/navigation/scrollChromeStore';
import { MobileNotificationBell } from '../notifications/MobileNotificationBell';
import {
  MorphPopoverSurface,
  measureViewInWindow,
  useMorphOrigin,
  useMorphPopoverMotion,
  type MeasurableMorphNode,
  type MorphOriginHandle,
} from './MorphSurface';
import { Text, useTypeStyle } from './Text';
import {
  useIsDark,
  useSetThemeMode,
  useThemeColors,
  useThemeMotion,
  type ThemeTransitionOrigin,
} from './ThemeProvider';

const LIGHT_HEADER_CANVAS = LIGHT_THEME.colors.canvas;
const DARK_HEADER_CANVAS = DARK_THEME.colors.canvas;
const LIGHT_HEADER_BORDER = LIGHT_THEME.colors.hairline;
const DARK_HEADER_BORDER = DARK_THEME.colors.hairline;
import { getIconDescriptor } from './icon';
import { useOverlayHost } from './overlay/OverlayHost';
import { Pressable } from './touch/Pressable';

const IS_MAC_WEB =
  Platform.OS === 'web' &&
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);

const ChevronLeftGlyph = getIconDescriptor('chevron-left')!.Static;
const SearchGlyph = getIconDescriptor('search')!.Static;
const MoreVerticalGlyph = getIconDescriptor('more-vertical')!.Static;
const CloseGlyph = getIconDescriptor('x')!.Static;
const SunGlyph = getIconDescriptor('sun')!.Static;
const MoonGlyph = getIconDescriptor('moon')!.Static;
const ArrowLeftGlyph = getIconDescriptor('arrow-left')!.Static;

export type HeaderActionOrigin = ThemeTransitionOrigin & MorphOriginHandle;

export interface HeaderActionItem {
  id: string;
  label: string;
  icon?: React.ReactNode;
  onPress: (origin?: HeaderActionOrigin) => void;
  destructive?: boolean;
  disabled?: boolean;
  badge?: string | number;
}

export interface HeaderSearchConfig {
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  onClear?: () => void;
  isSearching?: boolean;
  autoFocus?: boolean;
}

export interface MobileHeaderProps {
  title?: string;
  subtitle?: string;
  eyebrow?: string;
  showBack?: boolean;
  backRoute?: string;
  showQuickAccess?: boolean;
  showQuickAccessCapsule?: boolean;
  showMoreMenu?: boolean;
  onQuickAccessPress?: () => void;
  onPressBack?: () => void;
  rightAction?: React.ReactNode;

  // Unified Header Search & 3-Dot Menu Capabilities
  search?: HeaderSearchConfig;
  onSearchPress?: () => void;
  searchPlaceholder?: string;
  actions?: HeaderActionItem[];
}

export const MobileHeader: React.FC<MobileHeaderProps> = memo(function MobileHeader({
  title,
  subtitle,
  eyebrow,
  showBack = false,
  backRoute,
  showQuickAccess = true,
  showQuickAccessCapsule = false,
  showMoreMenu = true,
  onQuickAccessPress,
  onPressBack,
  rightAction,
  search,
  onSearchPress,
  searchPlaceholder,
  actions,
}) {
  const instanceId = useId();
  const colors = useThemeColors();
  const isDark = useIsDark();
  const setMode = useSetThemeMode();
  const themeMotion = useThemeMotion();

  const headerThemeAnimatedStyle = useAnimatedStyle(() => {
    'worklet';
    if (!themeMotion) return {};
    const tp = themeMotion.progressSV.get();
    return {
      backgroundColor: interpolateColor(tp, [0, 1], [LIGHT_HEADER_CANVAS, DARK_HEADER_CANVAS]),
      borderBottomColor: interpolateColor(tp, [0, 1], [LIGHT_HEADER_BORDER, DARK_HEADER_BORDER]),
    };
  });
  const isBannerVisible = useIsOfflineBannerVisible();
  const router = useRouter();
  const searchTypeStyle = useTypeStyle('body');
  const insets = useSafeAreaInsets();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const { registerOverlay, unregisterOverlay } = useOverlayHost();

  const isWide = screenWidth >= 640;

  const [isMobileSearchExpanded, setIsMobileSearchExpanded] = useState(false);
  const [isSearchFocused, setIsSearchFocused] = useState(false);
  const searchInputRef = useRef<React.ElementRef<typeof TextInput> | null>(null);

  const [menuOpen, setMenuOpen] = useState(false);
  const menuOrigin = useMorphOrigin({ borderRadius: 17 });
  const menuItemRefs = useRef<Record<string, MeasurableMorphNode | null>>({});

  const popoverDesiredW = Math.min(248, Math.max(180, screenWidth - 16));
  const estimatedActionRows = actions?.length ?? 2;
  const popoverEstimatedH = Math.min(380, estimatedActionRows * 46 + 40);

  const {
    mounted: menuMounted,
    portalRootRef,
    popoverRef: menuPopoverRef,
    onPopoverLayout: handlePopoverLayout,
    containerAnimatedStyle,
    contentAnimatedStyle,
    ghostAnimatedStyle,
    backdropAnimatedStyle,
    maxContentHeight,
  } = useMorphPopoverMotion(menuOpen, {
    anchorAnimatedRef: menuOrigin.animatedRef,
    anchorSourceOpacitySV: menuOrigin.sourceOpacitySV,
    desiredWidth: popoverDesiredW,
    estimatedHeight: popoverEstimatedH,
    preferredPlacement: 'bottom-right',
    offsetPx: 6,
    backgroundColor: colors.canvasElevated,
    borderColor: colors.hairline,
  });

  // Keep scroll chrome locked visible while action popover or search is active
  const shouldLockChrome = menuOpen || menuMounted || isMobileSearchExpanded || isSearchFocused;
  useEffect(() => {
    const lockKey = `header:${instanceId}`;
    if (shouldLockChrome) {
      lockScrollChrome(lockKey);
    } else {
      unlockScrollChrome(lockKey);
    }
    return () => unlockScrollChrome(lockKey);
  }, [shouldLockChrome, instanceId]);

  const closeActionMenu = useCallback(() => {
    setMenuOpen(false);
  }, []);

  // Register anchored action menu with Android hardware BackHandler while open
  useEffect(() => {
    const overlayId = `header-menu:${instanceId}`;
    if (menuOpen) {
      registerOverlay({ id: overlayId, onDismiss: closeActionMenu });
    } else {
      unregisterOverlay(overlayId);
    }
    return () => unregisterOverlay(overlayId);
  }, [menuOpen, instanceId, registerOverlay, unregisterOverlay, closeActionMenu]);

  // Close 3-Dot Menu on Escape or Scroll on Web
  useEffect(() => {
    if (!menuOpen || Platform.OS !== 'web' || typeof document === 'undefined') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    const handleScroll = () => setMenuOpen(false);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [menuOpen]);

  const handleBackPress = useCallback(() => {
    if (onPressBack) {
      onPressBack();
      return;
    }
    haptics.select();
    if (typeof router.canGoBack === 'function' && router.canGoBack()) {
      router.back();
    } else if (backRoute) {
      router.replace(backRoute as any);
    } else {
      router.replace('/dashboard');
    }
  }, [onPressBack, router, backRoute]);

  const androidStatusBar = Platform.OS === 'android' ? RNStatusBar.currentHeight ?? 24 : 0;
  const safeTop = Math.max(insets.top, androidStatusBar, Platform.OS === 'ios' ? 44 : 0);

  const topPadding =
    Platform.OS === 'web'
      ? spacingNumeric.xs
      : isBannerVisible
      ? 6
      : safeTop + 5;

  const handleActionPress = useCallback(
    (action: HeaderActionItem, itemKey: string, event?: unknown) => {
      if (action.disabled) return;
      haptics.select();

      const evt = event as
        | {
            nativeEvent?: { pageX?: number; pageY?: number };
            clientX?: number;
            clientY?: number;
          }
        | null
        | undefined;
      const pageX = evt?.nativeEvent?.pageX;
      const pageY = evt?.nativeEvent?.pageY;

      let centerX = Math.max(0, screenWidth - 40);
      let centerY = topPadding + 68;

      if (typeof pageX === 'number' && typeof pageY === 'number' && (pageX > 0 || pageY > 0)) {
        centerX = pageX;
        centerY = pageY;
      } else if (
        typeof evt?.clientX === 'number' &&
        typeof evt?.clientY === 'number' &&
        (evt.clientX > 0 || evt.clientY > 0)
      ) {
        centerX = evt.clientX;
        centerY = evt.clientY;
      }

      const fallbackRect: MorphOriginRect = {
        x: Math.max(0, centerX - 22),
        y: Math.max(0, centerY - 22),
        width: 44,
        height: 44,
        borderRadius: radiusNumeric.md,
        ghostLabel: action.label,
      };

      let didDispatch = false;
      let fallbackTimer: ReturnType<typeof setTimeout> | null = null;

      const dispatchOrigin = (measuredRect: MorphOriginRect | null) => {
        if (didDispatch) return;
        didDispatch = true;
        if (fallbackTimer) {
          clearTimeout(fallbackTimer);
          fallbackTimer = null;
        }
        const rect = measuredRect
          ? { ...measuredRect, ghostLabel: action.label }
          : fallbackRect;
        const resolvedOrigin: HeaderActionOrigin = {
          x: rect.x + rect.width / 2,
          y: rect.y + rect.height / 2,
          rect,
          fallbackAnimatedRef: menuOrigin.animatedRef,
          fallbackSourceOpacitySV: menuOrigin.sourceOpacitySV,
        };
        action.onPress(resolvedOrigin);
      };

      const itemNode =
        menuItemRefs.current[itemKey] ??
        (menuOrigin.animatedRef.current as unknown as MeasurableMorphNode | null);
      fallbackTimer = setTimeout(() => dispatchOrigin(null), 16);
      measureViewInWindow(itemNode, dispatchOrigin, radiusNumeric.md);
      setMenuOpen(false);
    },
    [menuOrigin.animatedRef, menuOrigin.sourceOpacitySV, screenWidth, topPadding]
  );

  const openActionMenu = useCallback(() => {
    haptics.select();
    setMenuOpen((prev) => !prev);
  }, []);

  const handleQuickAccessPress = useCallback(() => {
    if (onQuickAccessPress) {
      onQuickAccessPress();
      return;
    }
    openCommandPalette();
  }, [onQuickAccessPress]);

  const menuActions = useMemo<HeaderActionItem[]>(() => {
    if (actions && actions.length > 0) return actions;
    return [
      {
        id: 'theme-toggle',
        label: isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode',
        icon: isDark ? (
          <SunGlyph size={15} color={colors.ink} strokeWidth={2} />
        ) : (
          <MoonGlyph size={15} color={colors.ink} strokeWidth={2} />
        ),
        onPress: (origin) => setMode(isDark ? 'light' : 'dark', origin),
      },
      {
        id: 'command-palette',
        label: 'Global Quick Access Palette',
        icon: <SearchGlyph size={15} color={colors.ink} strokeWidth={2} />,
        onPress: handleQuickAccessPress,
      },
    ];
  }, [actions, isDark, colors.ink, setMode, handleQuickAccessPress]);

  const handleSearchTriggerClick = useCallback(() => {
    if (search) {
      setIsMobileSearchExpanded(true);
      requestAnimationFrame(() => {
        searchInputRef.current?.focus();
      });
      return;
    }
    if (onSearchPress) {
      onSearchPress();
      return;
    }
    handleQuickAccessPress();
  }, [search, onSearchPress, handleQuickAccessPress]);

  const activePlaceholder = search?.placeholder || searchPlaceholder || 'Search...';
  const showExpandedSearch = !isWide && isMobileSearchExpanded && Boolean(search);

  return (
    <Animated.View
      style={[
        styles.headerContainer,
        {
          backgroundColor: colors.canvas,
          borderBottomColor: colors.hairline,
          paddingTop: topPadding,
        },
        headerThemeAnimatedStyle,
      ]}
    >
      {showExpandedSearch && search ? (
        <View style={styles.expandedSearchRow}>
          <Pressable
            variant="iconButton"
            haptic={false}
            pressScale={0.96}
            pressInMs={85}
            pressOutMs={130}
            onPress={() => {
              setIsMobileSearchExpanded(false);
              search.onClear?.();
            }}
            hitSlopToMin48={true}
            style={[
              styles.iconBtn,
              {
                backgroundColor: colors.canvasElevated,
                borderColor: colors.hairline,
              },
            ]}
            accessibilityLabel="Close Search"
          >
            <ArrowLeftGlyph size={16} color={colors.ink} strokeWidth={2} />
          </Pressable>

          <View
            style={[
              styles.searchCapsule,
              styles.expandedSearchCapsule,
              {
                backgroundColor: colors.canvasElevated,
                borderColor: isSearchFocused ? colors.primary : colors.hairline,
              },
              Platform.OS === 'web' && isSearchFocused
                ? ({ boxShadow: `0 0 0 1px ${colors.primary}` } as any)
                : undefined,
            ]}
          >
            {search.isSearching ? (
              <ActivityIndicator
                size="small"
                color={colors.link}
                style={styles.searchLoader}
              />
            ) : (
              <SearchGlyph
                size={14}
                color={isSearchFocused ? colors.primary : colors.mute}
                strokeWidth={2}
              />
            )}

            <TextInput
              ref={searchInputRef}
              value={search.value}
              onChangeText={search.onChangeText}
              placeholder={activePlaceholder}
              placeholderTextColor={colors.mute}
              style={[
                styles.searchInput,
                searchTypeStyle,
                { color: colors.ink },
                Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : undefined,
              ]}
              autoFocus
              onFocus={() => setIsSearchFocused(true)}
              onBlur={() => setIsSearchFocused(false)}
            />

            {search.value.length > 0 && (
              <Pressable
                variant="plain"
                haptic={false}
                onPress={() => {
                  if (search.onClear) {
                    search.onClear();
                  } else {
                    search.onChangeText('');
                  }
                }}
                hitSlopToMin48={true}
                accessibilityLabel="Clear Search"
              >
                <CloseGlyph size={13} color={colors.mute} strokeWidth={2} />
              </Pressable>
            )}
          </View>

          {showMoreMenu !== false && (
            <Animated.View
              ref={menuOrigin.animatedRef}
              collapsable={false}
              style={menuOrigin.sourceAnimatedStyle}
            >
              <Pressable
                variant="iconButton"
                haptic={false}
                pressScale={0.96}
                pressInMs={85}
                pressOutMs={130}
                onPressIn={menuOrigin.onPressIn}
                onPress={openActionMenu}
                hitSlopToMin48={true}
                style={[
                  styles.iconBtn,
                  {
                    backgroundColor: colors.canvasElevated,
                    borderColor: colors.hairline,
                  },
                ]}
                accessibilityLabel="Other Actions"
              >
                <MoreVerticalGlyph size={16} color={colors.ink} strokeWidth={2} />
              </Pressable>
            </Animated.View>
          )}
        </View>
      ) : (
        <View style={styles.contentRow}>
          <View style={styles.leftSection}>
            {showBack && (
              <Pressable
                variant="iconButton"
                haptic={false}
                pressScale={0.96}
                pressInMs={85}
                pressOutMs={130}
                onPress={handleBackPress}
                hitSlopToMin48={true}
                style={[
                  styles.backBtn,
                  {
                    backgroundColor: colors.canvasElevated,
                    borderColor: colors.hairline,
                  },
                ]}
                accessibilityLabel="Go Back"
              >
                <ChevronLeftGlyph size={17} color={colors.ink} strokeWidth={2.1} />
              </Pressable>
            )}

            <View style={styles.titleTextContainer}>
              {eyebrow ? (
                <Text
                  variant="micro"
                  style={[styles.eyebrowText, { color: colors.mute }]}
                  numberOfLines={1}
                >
                  {eyebrow}
                </Text>
              ) : null}
              {Boolean(title) && (
                <Text
                  variant="heading"
                  weight="semibold"
                  style={{ color: colors.ink }}
                  numberOfLines={1}
                >
                  {title}
                </Text>
              )}
              {subtitle ? (
                <Text
                  variant="caption"
                  style={[styles.subtitleText, { color: colors.mute }]}
                  numberOfLines={1}
                >
                  {subtitle}
                </Text>
              ) : null}
            </View>
          </View>

          <View style={styles.rightSection}>
            {rightAction}

            {search ? (
              isWide ? (
                <View
                  style={[
                    styles.searchCapsule,
                    {
                      backgroundColor: colors.canvasElevated,
                      borderColor: isSearchFocused ? colors.primary : colors.hairline,
                    },
                    Platform.OS === 'web' && isSearchFocused
                      ? ({ boxShadow: `0 0 0 1px ${colors.primary}` } as any)
                      : undefined,
                  ]}
                >
                  {search.isSearching ? (
                    <ActivityIndicator
                      size="small"
                      color={colors.link}
                      style={styles.searchLoader}
                    />
                  ) : (
                    <SearchGlyph
                      size={14}
                      color={isSearchFocused ? colors.primary : colors.mute}
                      strokeWidth={2}
                    />
                  )}

                  <TextInput
                    ref={searchInputRef}
                    value={search.value}
                    onChangeText={search.onChangeText}
                    placeholder={activePlaceholder}
                    placeholderTextColor={colors.mute}
                    style={[
                      styles.searchInput,
                      searchTypeStyle,
                      { color: colors.ink },
                      Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : undefined,
                    ]}
                    onFocus={() => setIsSearchFocused(true)}
                    onBlur={() => setIsSearchFocused(false)}
                  />

                  {search.value.length > 0 && (
                    <Pressable
                      variant="plain"
                      haptic={false}
                      onPress={() => {
                        if (search.onClear) {
                          search.onClear();
                        } else {
                          search.onChangeText('');
                        }
                      }}
                      hitSlopToMin48={true}
                      accessibilityLabel="Clear Search"
                    >
                      <CloseGlyph size={13} color={colors.mute} strokeWidth={2} />
                    </Pressable>
                  )}
                </View>
              ) : (
                <Pressable
                  variant="iconButton"
                  haptic={false}
                  pressScale={0.96}
                  pressInMs={85}
                  pressOutMs={130}
                  onPress={handleSearchTriggerClick}
                  hitSlopToMin48={true}
                  style={[
                    styles.iconBtn,
                    {
                      backgroundColor: colors.canvasElevated,
                      borderColor: colors.hairline,
                    },
                  ]}
                  accessibilityLabel="Search"
                >
                  <SearchGlyph size={15} color={colors.ink} strokeWidth={2} />
                </Pressable>
              )
            ) : showQuickAccess ? (
              isWide && showQuickAccessCapsule ? (
                <Pressable
                  variant="card"
                  pressScale={0.98}
                  pressInMs={85}
                  pressOutMs={130}
                  onPress={handleQuickAccessPress}
                  hitSlopToMin48={true}
                  style={[
                    styles.quickAccessCapsule,
                    {
                      backgroundColor: colors.canvasElevated,
                      borderColor: colors.hairline,
                    },
                  ]}
                  accessibilityLabel="Quick Access (⌘K)"
                >
                  <SearchGlyph size={13} color={colors.mute} strokeWidth={2} />
                  <Text variant="label" style={{ color: colors.mute }}>
                    Quick Access
                  </Text>
                  <View
                    style={[
                      styles.quickAccessKbd,
                      {
                        backgroundColor: colors.canvas,
                        borderColor: colors.hairline,
                      },
                    ]}
                  >
                    <Text variant="micro" style={{ color: colors.mute }}>
                      {IS_MAC_WEB ? '⌘K' : 'Ctrl K'}
                    </Text>
                  </View>
                </Pressable>
              ) : (
                <Pressable
                  variant="iconButton"
                  haptic={false}
                  pressScale={0.96}
                  pressInMs={85}
                  pressOutMs={130}
                  onPress={handleQuickAccessPress}
                  hitSlopToMin48={true}
                  style={[
                    styles.iconBtn,
                    {
                      backgroundColor: colors.canvasElevated,
                      borderColor: colors.hairline,
                    },
                  ]}
                  accessibilityLabel="Quick Access"
                >
                  <SearchGlyph size={15} color={colors.ink} strokeWidth={2} />
                </Pressable>
              )
            ) : null}

            {title !== 'Notifications' && <MobileNotificationBell />}

            {showMoreMenu !== false && (
              <Animated.View
                ref={menuOrigin.animatedRef}
                collapsable={false}
                style={menuOrigin.sourceAnimatedStyle}
              >
                <Pressable
                  variant="iconButton"
                  haptic={false}
                  pressScale={0.96}
                  pressInMs={85}
                  pressOutMs={130}
                  onPressIn={menuOrigin.onPressIn}
                  onPress={openActionMenu}
                  hitSlopToMin48={true}
                  style={[
                    styles.iconBtn,
                    {
                      backgroundColor: colors.canvasElevated,
                      borderColor: colors.hairline,
                    },
                  ]}
                  accessibilityLabel="Other Actions"
                >
                  <MoreVerticalGlyph size={16} color={colors.ink} strokeWidth={2} />
                </Pressable>
              </Animated.View>
            )}
          </View>
        </View>
      )}

      {/* ANCHORED 3-DOT ACTION MENU (LAZY PORTALED OVERLAY — CONTAINER TRANSFORM) */}
      {menuMounted ? (
        <Portal name={`mobile-header-menu-${instanceId}`}>
          <Animated.View
            ref={portalRootRef}
            collapsable={false}
            style={styles.portalOverlayRoot}
            pointerEvents="box-none"
          >
            <Pressable
              variant="plain"
              haptic={false}
              hitSlopToMin48={false}
              onPress={closeActionMenu}
              style={StyleSheet.absoluteFill}
              accessibilityRole="button"
              accessibilityLabel="Close action menu"
            >
              <Animated.View style={[styles.menuBackdrop, backdropAnimatedStyle]} />
            </Pressable>

            <MorphPopoverSurface
              popoverRef={menuPopoverRef}
              onLayout={handlePopoverLayout}
              animatedStyle={containerAnimatedStyle}
              contentAnimatedStyle={contentAnimatedStyle}
              ghostAnimatedStyle={ghostAnimatedStyle}
              ghostIcon={<MoreVerticalGlyph size={16} color={colors.ink} strokeWidth={2} />}
              style={[
                styles.popoverMenu,
                {
                  backgroundColor: colors.canvasElevated,
                  borderColor: colors.hairline,
                },
              ]}
            >
              <View style={styles.popoverMenuInner}>
                <View style={styles.menuHeader}>
                  <Text variant="micro" weight="medium" style={{ color: colors.mute }}>
                    ACTIONS
                  </Text>
                </View>

                <ScrollView
                  style={[styles.menuScrollView, { maxHeight: maxContentHeight }]}
                  bounces={false}
                >
                {menuActions.map((action, idx) => {
                  const itemKey = action.id || String(idx);
                  return (
                    <View
                      key={itemKey}
                      ref={(node) => {
                        menuItemRefs.current[itemKey] = node;
                      }}
                      collapsable={false}
                      style={
                        idx < menuActions.length - 1
                          ? {
                              borderBottomWidth: 1,
                              borderBottomColor: colors.hairlineSoft,
                            }
                          : undefined
                      }
                    >
                      <Pressable
                        variant="listRow"
                        haptic={false}
                        disabled={action.disabled}
                        onPress={(e) => handleActionPress(action, itemKey, e)}
                        style={styles.menuItem}
                      >
                        {action.icon && <View style={styles.menuItemIcon}>{action.icon}</View>}

                        <Text
                          variant="label"
                          style={[
                            styles.menuItemLabel,
                            { color: action.destructive ? colors.error : colors.ink },
                          ]}
                          numberOfLines={1}
                        >
                          {action.label}
                        </Text>

                        {action.badge !== undefined && (
                          <View style={[styles.menuItemBadge, { backgroundColor: colors.hairline }]}>
                            <Text variant="micro" style={{ color: colors.body }}>
                              {action.badge}
                            </Text>
                          </View>
                        )}
                      </Pressable>
                    </View>
                  );
                })}
                </ScrollView>
              </View>
            </MorphPopoverSurface>
          </Animated.View>
        </Portal>
      ) : null}
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  headerContainer: {
    paddingHorizontal: spacingNumeric.md,
    paddingBottom: 7,
    borderBottomWidth: 1,
    position: 'relative',
    zIndex: 40,
  },
  contentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 42,
    gap: 10,
  },
  expandedSearchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 42,
    gap: 8,
  },
  leftSection: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    minWidth: 0,
  },
  backBtn: {
    width: 34,
    height: 34,
    borderRadius: radiusNumeric.full,
    borderWidth: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  titleTextContainer: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
  },
  subtitleText: {
    marginTop: 1,
  },
  eyebrowText: {
    textTransform: 'uppercase',
    marginBottom: 1,
  },
  rightSection: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  searchCapsule: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 34,
    width: 200,
    maxWidth: 280,
    borderRadius: radiusNumeric.full,
    borderWidth: 1,
    paddingHorizontal: 10,
    gap: 6,
  },
  expandedSearchCapsule: {
    flex: 1,
    maxWidth: undefined,
  },
  searchLoader: {
    width: 14,
    height: 14,
  },
  searchInput: {
    flex: 1,
    height: '100%',
    padding: 0,
    margin: 0,
    backgroundColor: 'transparent',
    borderWidth: 0,
    ...Platform.select({
      web: {
        outlineStyle: 'none',
      } as any,
    }),
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: radiusNumeric.full,
    borderWidth: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  quickAccessCapsule: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 34,
    borderRadius: radiusNumeric.full,
    borderWidth: 1,
    overflow: 'hidden',
    paddingHorizontal: 10,
    gap: 6,
  },
  quickAccessKbd: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radiusNumeric.sm,
    borderWidth: 1,
  },
  portalOverlayRoot: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 120,
  },
  menuBackdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.10)',
  },
  popoverMenu: {
    position: 'absolute',
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    overflow: 'hidden',
    zIndex: 130,
    ...Platform.select({
      web: {
        boxShadow: '0 6px 20px -2px rgba(0, 0, 0, 0.12)',
      },
      default: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.12,
        shadowRadius: 12,
        elevation: 12,
      },
    }),
  },
  popoverMenuInner: {
    paddingVertical: 4,
  },
  menuScrollView: {
    maxHeight: 380,
  },
  menuHeader: {
    paddingHorizontal: 14,
    paddingTop: 8,
    paddingBottom: 4,
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    paddingVertical: 10,
    paddingHorizontal: 14,
    gap: 10,
  },
  menuItemIcon: {
    width: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuItemLabel: {
    flex: 1,
  },
  menuItemBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radiusNumeric.full,
  },
});
