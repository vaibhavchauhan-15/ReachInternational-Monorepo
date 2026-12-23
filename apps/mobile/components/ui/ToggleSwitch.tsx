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
  useWindowDimensions,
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
import { useIsDark, useThemeColors } from './ThemeProvider';
import { Text } from './Text';
import { Pressable } from './touch/Pressable';
import { haptics } from '../../lib/haptics';
import { useReducedMotion } from '../../lib/preferences/useReducedMotion';
import { TAB_PILL_SPRING } from './MotionTabStage';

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
    badgeTextVariant: 'micro' as const,
    paddingHorizontal: 10,
    gap: spacingNumeric.xxs, // 4
  },
  md: {
    containerPadding: spacingNumeric.xxs, // 4
    containerRadius: radiusNumeric.md, // 12
    optionRadius: radiusNumeric.sm + 2, // 8
    minHeight: 46, // Strictly >= 44dp minimum hit area
    textVariant: 'label' as const,
    badgeTextVariant: 'micro' as const,
    paddingHorizontal: 10,
    gap: 6,
  },
  lg: {
    containerPadding: spacingNumeric.xxs, // 4
    containerRadius: radiusNumeric.lg, // 16
    optionRadius: radiusNumeric.md, // 12
    minHeight: 52,
    textVariant: 'subheading' as const,
    badgeTextVariant: 'caption' as const,
    paddingHorizontal: 14,
    gap: spacingNumeric.xs, // 8
  },
} as const;

// Unified critically-damped sliding pill spring synchronized with MotionTabStage
const PILL_SPRING = TAB_PILL_SPRING;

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
  const isDark = useIsDark();
  const prefersReducedMotion = useReducedMotion();
  const { width: windowWidth } = useWindowDimensions();
  const scrollViewRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const options = useMemo(() => rawOptions || rawItems || [], [rawOptions, rawItems]);
  const config = SIZE_CONFIGS[size] || SIZE_CONFIGS.md;
  const isEqualTrack = !scrollable && fullWidth;
  const isCompactViewport =
    windowWidth < 360 || (isEqualTrack && options.length >= 3 && windowWidth < 390);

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

  // Use colors.body (>7:1 contrast on #f4f4f5 / #141414) for WCAG 2.2 AA compliance
  const resolvedInactiveText = inactiveTextColor || colors.body;

  // Geometry measurement inside the borderless inner stage (zero border-box offset drift)
  const stageWidthRef = useRef(0);
  const [stageWidth, setStageWidth] = useState(0);
  const segmentsRef = useRef<Record<number, MeasuredSegment>>({});
  const [segmentLayoutVersion, setSegmentLayoutVersion] = useState(0);
  const [pillReady, setPillReady] = useState(false);
  const pillX = useSharedValue(0);
  const pillW = useSharedValue(0);
  const hasInitialized = useRef(false);
  const lastCommittedIndexRef = useRef(activeIndex);
  const lastTargetRectRef = useRef<MeasuredSegment | null>(null);
  const lastSpringStartAtRef = useRef(0);
  const lastLayoutSignatureRef = useRef('');

  const resolveSegmentRect = useCallback(
    (index: number): MeasuredSegment | null => {
      if (index < 0 || index >= options.length) return null;
      const measured = segmentsRef.current[index];
      if (measured && measured.width > 0) {
        return measured;
      }
      const w = stageWidthRef.current;
      if (isEqualTrack && w > 0 && options.length > 0) {
        const segW = w / options.length;
        return {
          x: index * segW,
          width: segW,
        };
      }
      return null;
    },
    [options.length, isEqualTrack]
  );

  const commitPillRect = useCallback(
    (rect: MeasuredSegment, animate: boolean) => {
      const prevTarget = lastTargetRectRef.current;
      if (
        hasInitialized.current &&
        prevTarget &&
        Math.abs(prevTarget.x - rect.x) < 0.5 &&
        Math.abs(prevTarget.width - rect.width) < 0.5
      ) {
        return;
      }

      lastTargetRectRef.current = rect;

      if (!animate || !hasInitialized.current || prefersReducedMotion) {
        cancelAnimation(pillX);
        cancelAnimation(pillW);
        pillX.set(rect.x);
        pillW.set(rect.width);
        hasInitialized.current = true;
        return;
      }

      lastSpringStartAtRef.current = Date.now();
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
    [prefersReducedMotion, pillX, pillW]
  );

  const movePillToIndex = useCallback(
    (index: number, animate: boolean): boolean => {
      const rect = resolveSegmentRect(index);
      if (!rect || rect.width <= 0) return false;
      commitPillRect(rect, animate);
      return true;
    },
    [resolveSegmentRect, commitPillRect]
  );

  useEffect(() => {
    // Only reset cached segments when layout mode flips between equal-flex and intrinsic sizing
    const modeSignature = `${isEqualTrack}`;
    if (lastLayoutSignatureRef.current && lastLayoutSignatureRef.current !== modeSignature) {
      segmentsRef.current = {};
      hasInitialized.current = false;
      lastTargetRectRef.current = null;
    }
    lastLayoutSignatureRef.current = modeSignature;

    Object.keys(segmentsRef.current).forEach((k) => {
      const idx = Number(k);
      if (Number.isNaN(idx) || idx >= options.length) {
        delete segmentsRef.current[idx];
      }
    });

    const rect = resolveSegmentRect(activeIndex);
    if (!rect || rect.width <= 0) return;

    const didActiveIndexChange = lastCommittedIndexRef.current !== activeIndex;
    lastCommittedIndexRef.current = activeIndex;

    const isMidSpringRetarget =
      hasInitialized.current && Date.now() - lastSpringStartAtRef.current < 320;
    const shouldAnimate =
      hasInitialized.current && (didActiveIndexChange || isMidSpringRetarget);

    commitPillRect(rect, shouldAnimate);
    setPillReady(true);

    if (scrollable && scrollViewRef.current) {
      scrollViewRef.current.scrollTo({
        x: Math.max(0, rect.x - 12),
        animated: !prefersReducedMotion && didActiveIndexChange,
      });
    }
  }, [
    activeIndex,
    stageWidth,
    segmentLayoutVersion,
    options.length,
    isEqualTrack,
    size,
    isCompactViewport,
    scrollable,
    prefersReducedMotion,
    resolveSegmentRect,
    commitPillRect,
  ]);

  const handleStageLayout = useCallback((e: LayoutChangeEvent) => {
    const nextW = e.nativeEvent.layout.width;
    if (nextW > 0 && Math.abs(nextW - stageWidthRef.current) > 0.5) {
      stageWidthRef.current = nextW;
      setStageWidth(nextW);
    }
  }, []);

  const handleSegmentLayout = useCallback(
    (index: number, e: LayoutChangeEvent) => {
      const { x, width } = e.nativeEvent.layout;
      if (width <= 0) return;
      const prev = segmentsRef.current[index];
      if (!prev || Math.abs(prev.x - x) > 0.5 || Math.abs(prev.width - width) > 0.5) {
        segmentsRef.current[index] = { x, width };
        if (!hasInitialized.current && index === activeIndex) {
          lastTargetRectRef.current = { x, width };
          pillX.set(x);
          pillW.set(width);
          hasInitialized.current = true;
          setPillReady(true);
        }
        setSegmentLayoutVersion((v) => v + 1);
      }
    },
    [activeIndex, pillX, pillW]
  );

  const handleSelect = useCallback(
    (optionId: T, index: number, disabled?: boolean, event?: GestureResponderEvent) => {
      if (disabled || optionId === value) return;

      try {
        haptics.select();
      } catch {
        // Safe fallback for platforms without haptics
      }

      // Trigger UI-thread spring immediately without restarting it on the subsequent parent re-render
      lastCommittedIndexRef.current = index;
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

  const isPillReady = pillReady && (resolveSegmentRect(activeIndex)?.width ?? 0) > 0;
  const effectivePaddingH = isCompactViewport ? spacingNumeric.xs : config.paddingHorizontal;
  const effectiveGap = isCompactViewport ? spacingNumeric.xxs : config.gap;
  const effectiveTextVariant =
    isCompactViewport && (size === 'md' || size === 'sm') ? 'caption' : config.textVariant;
  const innerMinHeight = Math.max(28, config.minHeight - config.containerPadding * 2 - 2);
  const verticalTouchSlop = Math.max(0, Math.ceil((44 - innerMinHeight) / 2));
  const segmentHitSlop =
    verticalTouchSlop > 0 ? { top: verticalTouchSlop, bottom: verticalTouchSlop, left: 0, right: 0 } : undefined;

  const trackNode = (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={accessibilityLabel}
      style={[
        styles.container,
        {
          padding: config.containerPadding,
          borderRadius: config.containerRadius,
          minHeight: config.minHeight,
          backgroundColor: isDark ? '#141414' : '#f4f4f5',
          borderColor: colors.hairline,
        },
        isEqualTrack ? styles.fullWidth : styles.inline,
        style,
      ]}
    >
      {/* Borderless, paddingless inner stage keeps pill coordinates 100% identical across Android, iOS & Web */}
      <View
        onLayout={handleStageLayout}
        style={[
          styles.trackStage,
          isEqualTrack ? styles.trackStageFull : styles.trackStageInline,
        ]}
      >
        {/* 60fps UI-Thread Sliding Active Pill (zero Android elevation so labels always render above) */}
        <Animated.View
          pointerEvents="none"
          style={[
            styles.slidingPill,
            {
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

          // Instant fallback background only before first stage/segment measurement commits
          const fallbackActiveBg = !isPillReady && isActive ? resolvedPillBg : 'transparent';

          return (
            <View
              key={option.id}
              onLayout={(e) => handleSegmentLayout(idx, e)}
              style={isEqualTrack ? styles.optionWrapperFull : styles.optionWrapperInline}
            >
              <Pressable
                variant="segmentedOption"
                haptic={false}
                hitSlopToMin48={false}
                hitSlop={segmentHitSlop}
                pressScale={isActive ? 1 : undefined}
                activeOpacity={isActive ? 1 : undefined}
                onPress={(e) => handleSelect(option.id, idx, option.disabled, e)}
                disabled={option.disabled}
                accessibilityRole="tab"
                accessibilityState={{ selected: isActive, disabled: Boolean(option.disabled) }}
                accessibilityLabel={
                  option.accessibilityLabel || (typeof option.label === 'string' ? option.label : undefined)
                }
                style={[
                  styles.option,
                  isEqualTrack ? styles.optionFullWidth : styles.optionInline,
                  {
                    minHeight: innerMinHeight,
                    borderRadius: config.optionRadius,
                    paddingHorizontal: effectivePaddingH,
                    gap: effectiveGap,
                    backgroundColor: fallbackActiveBg,
                  },
                  optionStyle || itemStyle,
                ]}
              >
                {option.icon && <View style={styles.iconWrap}>{option.icon}</View>}

                {typeof option.label === 'string' ? (
                  <Text
                    variant={effectiveTextVariant}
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
                              : 'rgba(255, 255, 255, 0.22)'
                            : tone === 'surface'
                            ? isDark
                              ? 'rgba(255, 255, 255, 0.12)'
                              : 'rgba(0, 0, 0, 0.07)'
                            : 'rgba(255, 255, 255, 0.24)'
                          : isDark
                          ? 'rgba(255, 255, 255, 0.08)'
                          : 'rgba(0, 0, 0, 0.06)',
                        borderColor: isActive
                          ? tone === 'ink'
                            ? isDark
                              ? 'rgba(23, 23, 23, 0.22)'
                              : 'rgba(255, 255, 255, 0.30)'
                            : tone === 'surface'
                            ? colors.hairline
                            : 'rgba(255, 255, 255, 0.32)'
                          : colors.hairline,
                      },
                    ]}
                  >
                    <Text
                      variant={config.badgeTextVariant}
                      weight={isActive ? 'semibold' : 'medium'}
                      style={[
                        styles.countText,
                        {
                          color: isActive ? resolvedActiveText : colors.body,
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
    </View>
  );

  if (scrollable) {
    return (
      <ScrollView
        ref={scrollViewRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        bounces={false}
        style={styles.scrollView}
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
      p.badge !== n.badge ||
      p.accessibilityLabel !== n.accessibilityLabel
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
    alignItems: 'stretch',
    borderWidth: 1,
    overflow: 'hidden',
  },
  fullWidth: {
    width: '100%',
  },
  inline: {
    alignSelf: 'flex-start',
  },
  trackStage: {
    flexDirection: 'row',
    alignItems: 'stretch',
    position: 'relative',
  },
  trackStageFull: {
    flex: 1,
    width: '100%',
  },
  trackStageInline: {
    flexGrow: 0,
  },
  slidingPill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    zIndex: 0,
    // Android elevation is intentionally omitted: elevation > 0 lifts the solid pill above elevation=0 labels
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.1,
        shadowRadius: 2,
      },
      web: {
        boxShadow: '0 1px 2px rgba(0, 0, 0, 0.08)',
      } as ViewStyle,
      default: {},
    }),
  },
  scrollView: {
    flexGrow: 0,
  },
  scrollContent: {
    flexGrow: 0,
    alignItems: 'center',
  },
  surfacePillLight: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(0, 0, 0, 0.08)',
  },
  surfacePillDark: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.10)',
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
    flex: 1,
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
    borderWidth: 1,
    paddingHorizontal: 6,
    paddingVertical: 1,
    minWidth: 20,
    minHeight: 18,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  countText: {
    textAlign: 'center',
  },
});
