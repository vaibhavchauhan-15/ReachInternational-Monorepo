/**
 * ReachInternational Mobile — Canonical Reusable ShiftCardSelector
 * 100% Visual & Behavioral Parity with apps/web/components/operations/entry/ShiftCardSelector.tsx:
 * - Discrete rounded-xl cards displaying client-created shift name + compact shift time on every card
 * - Clean calm tonal emerald for already-logged shifts, Reach Sky Blue for active unlogged shift
 * - Zero capsule sausage distortion, zero containerWidth === 0 flicker, zero unwanted heavy outlines
 * - >= 44px touch targets conforming to Apple HIG & Material 3
 */

import React, { useEffect, useMemo } from 'react';
import { View, StyleSheet, type ViewStyle } from 'react-native';
import Animated, {
  FadeIn,
  FadeOut,
  ReduceMotion,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { DARK_THEME, useThemeColors } from './ThemeProvider';
import { Moon, Lock } from './icon';
import { formatShiftSlotName, formatTo12Hour, isShiftCodeEqual } from '@reachinternational/utils';
import { Text } from './Text';
import { Pressable } from './touch/Pressable';
import { radiusNumeric } from '@reachinternational/design-tokens';
import { useReducedMotion } from '../../lib/preferences/useReducedMotion';

export interface ShiftCardItem {
  id?: string;
  code: string;
  name?: string | null;
  start_time?: string | null;
  end_time?: string | null;
  crosses_midnight?: boolean | null;
  scheduled_minutes?: number | null;
  [key: string]: any;
}

export interface ShiftCardSelectorProps {
  shiftCodes: ShiftCardItem[];
  selectedCode?: string;
  onSelect: (shift: ShiftCardItem) => void;
  todayLoggedShiftCodes?: string[];
  isConflicting?: (code: string) => boolean;
  disabled?: boolean;
  allowedCodes?: string[];
  isLocked?: boolean;
  containerStyle?: ViewStyle;
}

export function formatCompactTime(timeStr?: string | null): string {
  if (!timeStr) return '';
  const formatted = formatTo12Hour(timeStr) || timeStr;
  return formatted
    .trim()
    .replace(/^0(\d:)/, '$1')
    .replace(/:00\s*(AM|PM)$/i, '$1')
    .replace(/\s+(AM|PM)$/i, '$1');
}

export function formatCompactShiftRange(start?: string | null, end?: string | null): string {
  if (!start && !end) return '';
  const s = formatCompactTime(start);
  const e = formatCompactTime(end);
  if (s && e) return `${s}-${e}`;
  return s || e || '';
}

export function resolveShiftTimeRange(sc?: ShiftCardItem | null): string {
  if (!sc) return '';
  if (sc.start_time === 'Flexible' || sc.raw_start_time === 'Flexible') return 'Flexible';
  const range = formatCompactShiftRange(sc.start_time || sc.raw_start_time, sc.end_time || sc.raw_end_time);
  if (range) return range;
  const c = (sc.code || '').replace(/^shift\s+/i, '').trim().toUpperCase();
  if (c === 'S1' || c === 'A') return '6AM-2PM';
  if (c === 'S2' || c === 'B') return '2PM-10PM';
  if (c === 'S3' || c === 'C') return '10PM-6AM';
  return '';
}

export { formatShiftSlotName, getShiftDisplayTitle } from '@reachinternational/utils';

export function formatShiftBadgeTitle(sc: { code?: string | null; name?: string | null }): string {
  const code = (sc.code || '').trim().toUpperCase();
  if (code === 'S1' || code === 'SHIFT S1' || code === 'SHIFT-S1') return 'Shift S1';
  if (code === 'S2' || code === 'SHIFT S2' || code === 'SHIFT-S2') return 'Shift S2';
  if (code === 'S3' || code === 'SHIFT S3' || code === 'SHIFT-S3') return 'Shift S3';
  if (code === 'A' || code === 'SHIFT A' || code === 'SHIFT-A') return 'Shift A';
  if (code === 'B' || code === 'SHIFT B' || code === 'SHIFT-B') return 'Shift B';
  if (code === 'C' || code === 'SHIFT C' || code === 'SHIFT-C') return 'Shift C';
  if (sc.name) {
    const cleaned = sc.name.replace(/\s*\([^)]*\)/g, '').trim();
    if (/^shift\s+[a-z0-9]/i.test(cleaned)) {
      return cleaned;
    }
  }
  if (sc.code && /^shift\s+/i.test(sc.code)) {
    return sc.code.replace(/\s*\([^)]*\)/g, '').trim();
  }
  return formatShiftSlotName(sc);
}

interface ShiftOptionCardProps {
  sc: ShiftCardItem;
  totalCount: number;
  isSelected: boolean;
  isLogged: boolean;
  hasConflict: boolean;
  isDisallowed: boolean;
  disabled: boolean;
  isLocked: boolean;
  onSelect: (sc: ShiftCardItem) => void;
}

const FLEX_SPRING = { stiffness: 320, damping: 26, mass: 0.75 };

const ShiftOptionCard: React.FC<ShiftOptionCardProps> = React.memo(
  ({
    sc,
    totalCount,
    isSelected,
    isLogged,
    hasConflict,
    isDisallowed,
    disabled,
    isLocked,
    onSelect,
  }) => {
    const colors = useThemeColors();
    const isDark = colors === DARK_THEME.colors;
    const prefersReducedMotion = useReducedMotion();

    // Smooth expand/shrink emphasis on UI thread: selected slot expands while unselected slots shrink cleanly
    const flexGrowSV = useSharedValue(isSelected ? 1.55 : 0.75);

    useEffect(() => {
      const target = isSelected ? 1.55 : 0.75;
      cancelAnimation(flexGrowSV);
      if (prefersReducedMotion) {
        flexGrowSV.set(target);
      } else {
        flexGrowSV.set(
          withSpring(target, {
            ...FLEX_SPRING,
            reduceMotion: ReduceMotion.System,
          })
        );
      }
    }, [isSelected, prefersReducedMotion, flexGrowSV]);

    const animatedFlexStyle = useAnimatedStyle(() => {
      'worklet';
      return {
        flexGrow: flexGrowSV.get(),
      };
    });

    const displayTitle = formatShiftSlotName(sc);
    const timeRange = resolveShiftTimeRange(sc);

    // Web-exact visual surface mapping without harsh outline clutter
    let backgroundColor = colors.canvasElevated;
    let borderColor: string = colors.hairline;
    let borderWidth = 1;
    let titleColor: string = colors.ink;
    let timeColor: string = colors.mute;
    const subtitleColor = isDark ? 'rgba(255, 255, 255, 0.82)' : 'rgba(255, 255, 255, 0.88)';

    if (isDisallowed) {
      backgroundColor = colors.canvas;
      borderColor = colors.hairlineSoft;
      titleColor = colors.mute;
      timeColor = colors.mute;
    } else if (hasConflict && isSelected) {
      backgroundColor = '#e11d48';
      borderColor = 'transparent';
      borderWidth = 0;
      titleColor = '#ffffff';
      timeColor = subtitleColor;
    } else if (isLogged) {
      if (isSelected) {
        backgroundColor = '#059669';
        borderColor = 'transparent';
        borderWidth = 0;
        titleColor = '#ffffff';
        timeColor = subtitleColor;
      } else {
        backgroundColor = isDark ? 'rgba(16, 185, 129, 0.14)' : '#ecfdf5';
        borderColor = isDark ? 'rgba(16, 185, 129, 0.25)' : 'rgba(5, 150, 105, 0.22)';
        titleColor = isDark ? '#6ee7b7' : '#047857';
        timeColor = isDark ? 'rgba(110, 231, 183, 0.85)' : '#059669';
      }
    } else if (isSelected) {
      backgroundColor = isDark ? '#0ea5e9' : '#0284c7';
      borderColor = 'transparent';
      borderWidth = 0;
      titleColor = '#ffffff';
      timeColor = subtitleColor;
    }

    return (
      <Animated.View
        style={[
          styles.cardSlot,
          totalCount > 3 && styles.cardSlotWrapped,
          totalCount <= 3 ? animatedFlexStyle : undefined,
        ]}
      >
        <Pressable
          variant="cardSelect"
          haptic="select"
          onPress={() => onSelect(sc)}
          disabled={disabled || isDisallowed}
          accessibilityRole="radio"
          accessibilityState={{ selected: isSelected, disabled: disabled || isDisallowed }}
          accessibilityLabel={`${displayTitle}${timeRange ? ` (${timeRange})` : ''}${isDisallowed ? ' (Locked)' : ''}`}
          style={[
            styles.cardBtn,
            {
              backgroundColor,
              borderColor,
              borderWidth,
              opacity: disabled || isDisallowed ? 0.45 : 1,
            },
          ]}
        >
          <View style={styles.selectedContent}>
            <View style={styles.titleRow}>
              {isDisallowed ? (
                <Lock size={10} color={titleColor} />
              ) : null}
              <Text
                variant="caption"
                weight="semibold"
                numberOfLines={1}
                style={{ color: titleColor, flexShrink: 1 }}
              >
                {isLogged ? `✓ ${displayTitle}` : displayTitle}
              </Text>
              {sc.crosses_midnight ? (
                <Moon size={10} color={titleColor} style={styles.trailingLock} />
              ) : null}
              {isLocked && !isDisallowed && !sc.crosses_midnight ? (
                <Lock size={10} color={timeColor} style={styles.trailingLock} />
              ) : null}
            </View>
            {isSelected && timeRange ? (
              <Animated.View
                entering={prefersReducedMotion ? undefined : FadeIn.duration(180)}
                exiting={prefersReducedMotion ? undefined : FadeOut.duration(120)}
              >
                <Text
                  variant="micro"
                  numberOfLines={1}
                  style={{ color: timeColor, marginTop: 2 }}
                >
                  {timeRange}
                </Text>
              </Animated.View>
            ) : null}
          </View>
        </Pressable>
      </Animated.View>
    );
  }
);

ShiftOptionCard.displayName = 'ShiftOptionCard';

export const ShiftCardSelector: React.FC<ShiftCardSelectorProps> = ({
  shiftCodes,
  selectedCode,
  onSelect,
  todayLoggedShiftCodes = [],
  isConflicting,
  disabled = false,
  allowedCodes,
  isLocked = false,
  containerStyle,
}) => {
  const activeIndex = useMemo(() => {
    if (!shiftCodes || shiftCodes.length === 0) return 0;
    const selNorm = (selectedCode || '').replace(/^shift\s+/i, '').trim().toUpperCase();
    const idx = shiftCodes.findIndex((sc) => {
      const scNorm = sc.code.replace(/^shift\s+/i, '').trim().toUpperCase();
      return (
        (selectedCode || '').toUpperCase() === sc.code.toUpperCase() ||
        (selNorm !== '' && selNorm === scNorm)
      );
    });
    return idx >= 0 ? idx : 0;
  }, [shiftCodes, selectedCode]);

  if (!shiftCodes || shiftCodes.length === 0) {
    return null;
  }

  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel="Select Shift Schedule"
      style={[
        styles.rowContainer,
        shiftCodes.length > 3 && styles.rowContainerWrap,
        containerStyle,
      ]}
    >
      {shiftCodes.map((sc, idx) => {
        const isSelected = idx === activeIndex;
        const itemIsLogged = todayLoggedShiftCodes.some((c) => isShiftCodeEqual(c, sc.code));
        const hasConflict = Boolean(isConflicting?.(sc.code));
        const itemIsDisallowed = Boolean(
          isLocked &&
            allowedCodes &&
            allowedCodes.length > 0 &&
            !allowedCodes.some((c) => isShiftCodeEqual(c, sc.code))
        );

        return (
          <ShiftOptionCard
            key={sc.id || sc.code}
            sc={sc}
            totalCount={shiftCodes.length}
            isSelected={isSelected}
            isLogged={itemIsLogged}
            hasConflict={hasConflict}
            isDisallowed={itemIsDisallowed}
            disabled={disabled}
            isLocked={isLocked}
            onSelect={onSelect}
          />
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  rowContainer: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 6,
    width: '100%',
  },
  rowContainerWrap: {
    flexWrap: 'wrap',
  },
  cardSlot: {
    flex: 1,
    minWidth: 0,
  },
  cardSlotWrapped: {
    flexGrow: 1,
    flexBasis: '47%',
    minWidth: 130,
  },
  cardBtn: {
    width: '100%',
    minHeight: 54,
    borderRadius: radiusNumeric.md,
    paddingHorizontal: 8,
    paddingVertical: 7,
    justifyContent: 'center',
  },
  selectedContent: {
    width: '100%',
    minWidth: 0,
    alignItems: 'flex-start',
    justifyContent: 'center',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    width: '100%',
    minWidth: 0,
  },
  trailingLock: {
    marginLeft: 'auto',
  },
});
