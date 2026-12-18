/**
 * ReachInternational Mobile — Canonical Reanimated Sliding Segmented Control
 * Matches Web SegmentedToggle (Framer Motion layoutId spring) with a true
 * 60fps UI-thread sliding indicator pill, equal or intrinsic option sizing,
 * 44dp touch targets, calm hairline track, and zero layout measurement flicker.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  ScrollView,
  StyleSheet,
  Platform,
  type GestureResponderEvent,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { radiusNumeric, spacingNumeric } from '@reachinternational/design-tokens';
import Animated, {
  ReduceMotion,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { DARK_THEME, useThemeColors } from './ThemeProvider';
import { Text } from './Text';
import { Pressable } from './touch/Pressable';
import { haptics } from '../../lib/haptics';
import { useReducedMotion } from '../../lib/preferences/useReducedMotion';

export interface ToggleSwitchOption<T extends string = string> {
  id: T;
  label: React.ReactNode;
  icon?: React.ReactNode;
  count?: number | string;
  badge?: React.ReactNode;
  disabled?: boolean;
  loading?: boolean;
  accessibilityLabel?: string;
}

export type ToggleSwitchItem<T extends string = string> = ToggleSwitchOption<T>;
export type ToggleSwitchSize = 'xs' | 'sm' | 'md' | 'lg';
export type ToggleSwitchTone = 'brand' | 'ink' | 'surface';

export interface ToggleSwitchProps<T extends string = string> {
  options?: ToggleSwitchOption<T>[];
  items?: ToggleSwitchOption<T>[];
  value: T;
  onChange?: (value: T, event?: GestureResponderEvent) => void;
  onValueChange?: (value: T, event?: GestureResponderEvent) => void;
  size?: ToggleSwitchSize;
  /** Visual style: 'brand' (Sky Blue), 'ink' (Monochrome Web Logs style), or 'surface' (Subtle iOS Card) */
  tone?: ToggleSwitchTone;
  fullWidth?: boolean;
  scrollable?: boolean;
  style?: StyleProp<ViewStyle>;
  optionStyle?: StyleProp<ViewStyle>;
  itemStyle?: StyleProp<ViewStyle>;
  activeColor?: string;
  activeTextColor?: string;
  inactiveTextColor?: string;
  accessibilityLabel?: string;
}

const SIZE_CONFIGS = {
  xs: {
    containerPadding: spacingNumeric.xxs, // 4
    containerRadius: radiusNumeric.sm + 2, // 8
    optionRadius: radiusNumeric.sm, // 6
    minHeight: 36,
    textVariant: 'caption' as const,
    badgeTextVariant: 'micro' as const,
    paddingHorizontal: spacingNumeric.xs, // 8
    gap: spacingNumeric.xxs, // 4
  },
  sm: {
    containerPadding: spacingNumeric.xxs, // 4
    containerRadius: radiusNumeric.md - 2, // 10
    optionRadius: radiusNumeric.sm, // 6
    minHeight: 40,
    textVariant: 'label' as const,
    badgeTextVariant: 'caption' as const,
    paddingHorizontal: spacingNumeric.sm, // 12
    gap: spacingNumeric.xxs, // 4
  },
  md: {
    containerPadding: spacingNumeric.xxs, // 4
    containerRadius: radiusNumeric.md, // 12
    optionRadius: radiusNumeric.sm + 2, // 8
    minHeight: 46, // Strictly >= 44dp minimum hit area
    textVariant: 'label' as const,
    badgeTextVariant: 'caption' as const,
    paddingHorizontal: spacingNumeric.sm, // 12
    gap: spacingNumeric.xs, // 8
  },
  lg: {
    containerPadding: spacingNumeric.xxs, // 4
    containerRadius: radiusNumeric.lg, // 16
    optionRadius: radiusNumeric.md, // 12
    minHeight: 52,
    textVariant: 'subheading' as const,
    badgeTextVariant: 'label' as const,
    paddingHorizontal: spacingNumeric.md, // 16
    gap: spacingNumeric.xs, // 8
  },
} as const;

// Matches Web Framer Motion { stiffness: 450, damping: 32 } crisp spring feel
const PILL_SPRING = {
  stiffness: 420,
  damping: 32,
  mass: 0.78,
};

interface MeasuredSegment {
  x: number;
  width: number;
}

function BaseToggleSwitch<T extends string = string>({
  options: rawOptions,
  items: rawItems,
  value,
  onChange,
  onValueChange,
  size = 'md',
  tone = 'brand',
  fullWidth = true,
  scrollable = false,
  style,
  optionStyle,
  itemStyle,
  activeColor,
  activeTextColor,
  inactiveTextColor,
  accessibilityLabel = 'Toggle switch',
}: ToggleSwitchProps<T>) {
  const colors = useThemeColors();
  const isDark = colors === DARK_THEME.colors;
  const prefersReducedMotion = useReducedMotion();
  const options = useMemo(() => rawOptions || rawItems || [], [rawOptions, rawItems]);
  const config = SIZE_CONFIGS[size] || SIZE_CONFIGS.md;

  const activeIndex = useMemo(() => {
    const idx = options.findIndex((o) => o.id === value);
    return idx >= 0 ? idx : 0;
  }, [options, value]);

  // Resolve visual tokens aligned with Web & Geist theme
  const resolvedPillBg = useMemo(() => {
    if (activeColor) return activeColor;
    if (tone === 'ink') return colors.ink;
    if (tone === 'surface') return isDark ? '#262626' : '#ffffff';
    return isDark ? '#0ea5e9' : '#0284c7';
  }, [activeColor, tone, colors.ink, isDark]);

  const resolvedActiveText = useMemo(() => {
    if (activeTextColor) return activeTextColor;
    if (tone === 'ink') return colors.canvas;
    if (tone === 'surface') return colors.ink;
    return '#ffffff';
  }, [activeTextColor, tone, colors.canvas, colors.ink]);

  const resolvedInactiveText = inactiveTextColor || colors.mute;

  // Geometry measurement for fluid UI-thread sliding pill
  const [trackWidth, setTrackWidth] = useState(0);
  const segmentsRef = useRef<Record<number, MeasuredSegment>>({});
  const [segmentLayoutVersion, setSegmentLayoutVersion] = useState(0);
  const pillX = useSharedValue(0);
  const pillW = useSharedValue(0);
  const hasInitialized = useRef(false);

  const resolveSegmentRect = useCallback(
    (index: number): MeasuredSegment | null => {
      if (index < 0 || index >= options.length) return null;
      const measured = segmentsRef.current[index];
      if (!fullWidth && measured && measured.width > 0) {
        return measured;
      }
      if (trackWidth > 0 && options.length > 0) {
        const innerWidth = Math.max(0, trackWidth - config.containerPadding * 2);
        const segW = innerWidth / options.length;
        return {
          x: config.containerPadding + index * segW,
          width: segW,
        };
      }
      if (measured && measured.width > 0) {
        return measured;
      }
      return null;
    },
    [options.length, fullWidth, trackWidth, config.containerPadding]
  );

  const movePillToIndex = useCallback(
    (index: number, animate: boolean) => {
      const rect = resolveSegmentRect(index);
      if (!rect || rect.width <= 0) return;

      cancelAnimation(pillX);
      cancelAnimation(pillW);

      if (!animate || !hasInitialized.current || prefersReducedMotion) {
        pillX.set(rect.x);
        pillW.set(rect.width);
        hasInitialized.current = true;
        return;
      }

      pillX.set(
        withSpring(rect.x, {
          ...PILL_SPRING,
          reduceMotion: ReduceMotion.System,
        })
      );
      pillW.set(
        withSpring(rect.width, {
          ...PILL_SPRING,
          reduceMotion: ReduceMotion.System,
        })
      );
    },
    [resolveSegmentRect, prefersReducedMotion, pillX, pillW]
  );

  useEffect(() => {
    movePillToIndex(activeIndex, hasInitialized.current);
  }, [activeIndex, trackWidth, segmentLayoutVersion, movePillToIndex]);

  const handleTrackLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const nextW = e.nativeEvent.layout.width;
      if (nextW > 0 && Math.abs(nextW - trackWidth) > 0.5) {
        setTrackWidth(nextW);
      }
    },
    [trackWidth]
  );

  const handleSegmentLayout = useCallback((index: number, e: LayoutChangeEvent) => {
    const { x, width } = e.nativeEvent.layout;
    const prev = segmentsRef.current[index];
    if (!prev || Math.abs(prev.x - x) > 0.5 || Math.abs(prev.width - width) > 0.5) {
      segmentsRef.current[index] = { x, width };
      setSegmentLayoutVersion((v) => v + 1);
    }
  }, []);

  const handleSelect = useCallback(
    (optionId: T, index: number, disabled?: boolean, event?: GestureResponderEvent) => {
      if (disabled || optionId === value) return;

      try {
        haptics.select();
      } catch {
        // Safe fallback for platforms without haptics
      }

      // Trigger UI-thread spring immediately before parent re-render completes
      movePillToIndex(index, true);

      onChange?.(optionId, event);
      onValueChange?.(optionId, event);
    },
    [value, movePillToIndex, onChange, onValueChange]
  );

  const pillAnimatedStyle = useAnimatedStyle(() => {
    'worklet';
    const w = pillW.get();
    return {
      opacity: w > 0 ? 1 : 0,
      width: Math.max(0, w),
      transform: [{ translateX: pillX.get() }],
    };
  });

  if (!options || options.length === 0) return null;

  const isPillReady = (resolveSegmentRect(activeIndex)?.width ?? 0) > 0;

  const trackNode = (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={accessibilityLabel}
      onLayout={handleTrackLayout}
      style={[
        styles.container,
        {
          padding: config.containerPadding,
          borderRadius: config.containerRadius,
          minHeight: config.minHeight,
          backgroundColor: isDark ? '#141414' : '#f4f4f5',
          borderColor: colors.hairline,
        },
        !scrollable && fullWidth ? styles.fullWidth : styles.inline,
        style,
      ]}
    >
      {/* 60fps UI-Thread Sliding Active Pill */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.slidingPill,
          {
            top: config.containerPadding,
            bottom: config.containerPadding,
            borderRadius: config.optionRadius,
            backgroundColor: resolvedPillBg,
          },
          tone === 'surface' && (isDark ? styles.surfacePillDark : styles.surfacePillLight),
          pillAnimatedStyle,
        ]}
      />

      {options.map((option, idx) => {
        const isActive = option.id === value;
        const rawCount = typeof option.count === 'string' ? parseInt(option.count, 10) : option.count;
        const hasCount = typeof rawCount === 'number' && !isNaN(rawCount) && rawCount > 0 && !option.loading;
        const displayCount = hasCount ? (rawCount > 99 ? '99+' : String(rawCount)) : null;

        // Instant fallback background only on the rare frame before onLayout resolves
        const fallbackActiveBg = !isPillReady && isActive ? resolvedPillBg : 'transparent';

        return (
          <View
            key={option.id}
            onLayout={(e) => handleSegmentLayout(idx, e)}
            style={!scrollable && fullWidth ? styles.optionWrapperFull : styles.optionWrapperInline}
          >
            <Pressable
              variant="segmentedOption"
              haptic={false}
              hitSlopToMin48={config.minHeight < 44}
              onPress={(e) => handleSelect(option.id, idx, option.disabled, e)}
              disabled={option.disabled}
              accessibilityRole="tab"
              accessibilityState={{ selected: isActive, disabled: Boolean(option.disabled) }}
              accessibilityLabel={
                option.accessibilityLabel || (typeof option.label === 'string' ? option.label : undefined)
              }
              style={[
                styles.option,
                !scrollable && fullWidth ? styles.optionFullWidth : styles.optionInline,
                {
                  minHeight: config.minHeight - config.containerPadding * 2,
                  borderRadius: config.optionRadius,
                  paddingHorizontal: config.paddingHorizontal,
                  gap: config.gap,
                  backgroundColor: fallbackActiveBg,
                  opacity: option.disabled ? 0.38 : 1,
                },
                optionStyle || itemStyle,
              ]}
            >
              {option.icon && <View style={styles.iconWrap}>{option.icon}</View>}

              {typeof option.label === 'string' ? (
                <Text
                  variant={config.textVariant}
                  weight={isActive ? 'semibold' : 'medium'}
                  style={[
                    styles.optionText,
                    {
                      color: isActive ? resolvedActiveText : resolvedInactiveText,
                    },
                  ]}
                  numberOfLines={1}
                  ellipsizeMode="tail"
                >
                  {option.label}
                </Text>
              ) : (
                option.label
              )}

              {option.badge}

              {hasCount && displayCount && (
                <View
                  style={[
                    styles.countBadge,
                    {
                      backgroundColor: isActive
                        ? tone === 'ink'
                          ? isDark
                            ? 'rgba(23, 23, 23, 0.14)'
                            : 'rgba(255, 255, 255, 0.20)'
                          : tone === 'surface'
                          ? isDark
                            ? 'rgba(255, 255, 255, 0.12)'
                            : 'rgba(0, 0, 0, 0.07)'
                          : 'rgba(255, 255, 255, 0.24)'
                        : isDark
                        ? 'rgba(255, 255, 255, 0.08)'
                        : 'rgba(0, 0, 0, 0.06)',
                    },
                  ]}
                >
                  <Text
                    variant={config.badgeTextVariant}
                    weight={isActive ? 'semibold' : 'medium'}
                    style={[
                      styles.countText,
                      {
                        color: isActive ? resolvedActiveText : colors.ink,
                      },
                    ]}
                    numberOfLines={1}
                  >
                    {displayCount}
                  </Text>
                </View>
              )}
            </Pressable>
          </View>
        );
      })}
    </View>
  );

  if (scrollable) {
    return (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        bounces={false}
        contentContainerStyle={styles.scrollContent}
      >
        {trackNode}
      </ScrollView>
    );
  }

  return trackNode;
}

export function areToggleSwitchPropsEqual<T extends string = string>(
  prev: ToggleSwitchProps<T>,
  next: ToggleSwitchProps<T>
): boolean {
  if (prev.value !== next.value) return false;
  if (prev.size !== next.size) return false;
  if (prev.tone !== next.tone) return false;
  if (prev.fullWidth !== next.fullWidth) return false;
  if (prev.scrollable !== next.scrollable) return false;
  if (prev.activeColor !== next.activeColor) return false;
  if (prev.activeTextColor !== next.activeTextColor) return false;
  if (prev.inactiveTextColor !== next.inactiveTextColor) return false;
  if (prev.accessibilityLabel !== next.accessibilityLabel) return false;
  if (prev.onChange !== next.onChange) return false;
  if (prev.onValueChange !== next.onValueChange) return false;
  if (prev.style !== next.style) return false;
  if (prev.optionStyle !== next.optionStyle) return false;
  if (prev.itemStyle !== next.itemStyle) return false;

  const prevOpts = prev.options || prev.items || [];
  const nextOpts = next.options || next.items || [];

  if (prevOpts.length !== nextOpts.length) return false;

  for (let i = 0; i < prevOpts.length; i++) {
    const p = prevOpts[i];
    const n = nextOpts[i];
    if (
      p.id !== n.id ||
      p.label !== n.label ||
      p.count !== n.count ||
      p.disabled !== n.disabled ||
      p.loading !== n.loading ||
      p.icon !== n.icon ||
      p.badge !== n.badge
    ) {
      return false;
    }
  }

  return true;
}

export const ToggleSwitch = React.memo(
  BaseToggleSwitch,
  areToggleSwitchPropsEqual
) as typeof BaseToggleSwitch;

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    position: 'relative',
    borderWidth: 1,
    overflow: 'hidden',
  },
  fullWidth: {
    width: '100%',
  },
  inline: {
    alignSelf: 'flex-start',
  },
  slidingPill: {
    position: 'absolute',
    left: 0,
    zIndex: 0,
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.1,
        shadowRadius: 2,
      },
      android: {
        elevation: 1,
      },
      web: {
        boxShadow: '0 1px 2px rgba(0, 0, 0, 0.08)',
      } as any,
      default: {},
    }),
  },
  scrollContent: {
    flexGrow: 0,
    alignItems: 'center',
  },
  surfacePillLight: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(0, 0, 0, 0.06)',
  },
  surfacePillDark: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  optionWrapperFull: {
    flex: 1,
    minWidth: 0,
    zIndex: 1,
  },
  optionWrapperInline: {
    flexShrink: 0,
    zIndex: 1,
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'nowrap',
    zIndex: 1,
  },
  optionFullWidth: {
    width: '100%',
  },
  optionInline: {
    minWidth: 64,
  },
  iconWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  optionText: {
    textAlign: 'center',
    flexShrink: 1,
  },
  countBadge: {
    borderRadius: 9999,
    paddingHorizontal: spacingNumeric.xs,
    paddingVertical: 0,
    minWidth: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  countText: {
    textAlign: 'center',
  },
});
