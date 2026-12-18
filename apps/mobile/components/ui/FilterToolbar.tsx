/**
 * ReachInternational Mobile — Canonical Reusable FilterToolbar
 * Matches Web FilterToolbar (apps/web/components/ui/FilterToolbar.tsx)
 * Geist Design Tokens, 3-Tier Viewport Responsiveness, 44px+ Touch Targets, Zero-Overflow Flex Safety
 */

import React, { useCallback } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  FadeIn,
  FadeOut,
  LinearTransition,
} from 'react-native-reanimated';
import { radiusNumeric } from '@reachinternational/design-tokens';
import { haptics } from '../../lib/haptics';
import { useMotion } from '../../lib/motion/useMotion';
import { SearchInput } from './SearchInput';
import { Text } from './Text';
import { DARK_THEME, useThemeColors } from './ThemeProvider';
import { RotateCcw, SlidersHorizontal, X } from './icon';
import { Pressable } from './touch/Pressable';

// ============================================================================
// CANONICAL FILTER TOOLBAR
// ============================================================================

export interface ActiveFilterChip {
  id: string;
  label: string;
  dotColor?: string;
  onClear?: () => void;
}

export interface FilterToolbarProps {
  /** Search query value */
  searchQuery?: string;
  /** Function to update search query */
  onSearchChange?: (value: string) => void;
  /** Optional callback fired when clear button is tapped */
  onClearSearch?: () => void;
  /** Search input placeholder text */
  placeholder?: string;
  /** Compact padding variant for secondary/nested toolbars */
  variant?: 'default' | 'compact';
  /** Number of active filters (excluding default state) */
  activeFilterCount?: number;
  /** Callback when "Reset / Clear filters" is clicked */
  onResetFilters?: () => void;
  /** Custom actions slot on the top search row (e.g. Refresh, Export, etc.) */
  actions?: React.ReactNode;
  /** Optional quick-clear chips for active filters */
  activeFilters?: ActiveFilterChip[];
  /** Filter options/pills/dropdowns content rendered below search */
  children?: React.ReactNode;
  /** Whether search query or filter is actively loading */
  isLoading?: boolean;
  /** Search input variant */
  searchVariant?: 'pill' | 'rounded';
  /** Optional submit handler */
  onSubmitSearch?: () => void;
  /** Optional outer container style */
  style?: StyleProp<ViewStyle>;
  /** Optional search box container style */
  searchContainerStyle?: StyleProp<ViewStyle>;
  /** Optional toggle button for expandable filter sidebar */
  showFilterToggle?: boolean;
  /** Filter sidebar open state */
  isFilterOpen?: boolean;
  /** Toggle callback for filter sidebar */
  onToggleFilter?: () => void;
  /** Optional smooth animated collapse/expand for children filter drawer */
  collapsibleChildren?: boolean;
}

export const FilterToolbar: React.FC<FilterToolbarProps> = React.memo(({
  searchQuery,
  onSearchChange,
  onClearSearch,
  placeholder = 'Search...',
  variant = 'default',
  activeFilterCount = 0,
  onResetFilters,
  actions,
  activeFilters,
  children,
  isLoading = false,
  searchVariant = 'rounded',
  onSubmitSearch,
  style,
  searchContainerStyle,
  showFilterToggle = false,
  isFilterOpen = false,
  onToggleFilter,
  collapsibleChildren = false,
}) => {
  const colors = useThemeColors();
  const isDark = colors === DARK_THEME.colors;
  const { isReduced } = useMotion();

  const handleToggle = useCallback(() => {
    haptics.select();
    onToggleFilter?.();
  }, [onToggleFilter]);

  const handleReset = useCallback(() => {
    haptics.select();
    onResetFilters?.();
  }, [onResetFilters]);

  const isHighlighted = isFilterOpen || activeFilterCount > 0;
  const visibleActiveChips = activeFilters && activeFilters.length > 0 ? activeFilters : null;

  return (
    <View
      style={[
        styles.cardContainer,
        variant === 'compact' ? styles.cardContainerCompact : null,
        {
          backgroundColor: colors.canvasElevated,
          borderColor: colors.hairline,
        },
        style,
      ]}
    >
      {/* Top Search & Action Row */}
      <View style={styles.topRow}>
        {onSearchChange !== undefined && searchQuery !== undefined ? (
          <View style={styles.searchFlexWrap}>
            <SearchInput
              value={searchQuery}
              onChangeText={onSearchChange}
              onClear={onClearSearch}
              placeholder={placeholder}
              isLoading={isLoading}
              onSubmitEditing={onSubmitSearch}
              variant={searchVariant}
              containerStyle={searchContainerStyle}
            />
          </View>
        ) : null}

        {/* Canonical Filter Sidebar Toggle Button */}
        {showFilterToggle && onToggleFilter ? (
          <Pressable
            variant="chip"
            haptic="select"
            hitSlopToMin48
            onPress={handleToggle}
            style={[
              styles.filterToggleBtn,
              {
                backgroundColor: isHighlighted ? '#0369a1' : colors.canvas,
                borderColor: isHighlighted ? 'transparent' : colors.hairline,
              },
            ]}
            accessibilityLabel="Toggle filters"
            accessibilityRole="button"
            accessibilityState={{ expanded: isFilterOpen }}
          >
            <SlidersHorizontal
              size={13}
              color={isHighlighted ? '#ffffff' : colors.ink}
            />
            <Text
              variant="label"
              weight="medium"
              style={{ color: isHighlighted ? '#ffffff' : colors.ink }}
            >
              Filter
            </Text>
            {activeFilterCount > 0 ? (
              <View
                style={[
                  styles.activeBadge,
                  {
                    backgroundColor: isHighlighted ? '#ffffff' : '#0369a1',
                  },
                ]}
              >
                <Text
                  variant="micro"
                  weight="bold"
                  style={{
                    color: isHighlighted ? '#0369a1' : '#ffffff',
                  }}
                >
                  {activeFilterCount}
                </Text>
              </View>
            ) : null}
          </Pressable>
        ) : null}

        {/* Custom Actions (e.g. Refresh button) */}
        {actions}

        {/* Quick Reset Button */}
        {activeFilterCount > 0 && onResetFilters ? (
          <Pressable
            variant="chip"
            haptic="select"
            hitSlopToMin48
            onPress={handleReset}
            style={[
              styles.resetBtn,
              {
                backgroundColor: colors.canvas,
                borderColor: colors.hairline,
              },
            ]}
            accessibilityLabel="Reset filters"
            accessibilityRole="button"
          >
            <RotateCcw size={13} color={colors.mute} />
            <Text variant="label" style={{ color: colors.mute }}>
              Reset
            </Text>
          </Pressable>
        ) : null}
      </View>

      {/* Active Filter Summary Chips (1-tap clear without reopening drawer) */}
      {visibleActiveChips ? (
        <Animated.View
          entering={isReduced ? undefined : FadeIn.duration(180)}
          exiting={isReduced ? undefined : FadeOut.duration(140)}
          layout={isReduced ? undefined : LinearTransition.duration(180)}
        >
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.activeChipsScroll}
          >
            {visibleActiveChips.map((chip) => {
              const chipBg = isDark ? 'rgba(14, 165, 233, 0.14)' : 'rgba(2, 132, 199, 0.08)';
              const chipText = isDark ? '#38bdf8' : '#0369a1';
              if (chip.onClear) {
                return (
                  <Pressable
                    key={chip.id}
                    variant="chip"
                    haptic="select"
                    hitSlopToMin48
                    onPress={chip.onClear}
                    accessibilityLabel={`Clear filter ${chip.label}`}
                    accessibilityRole="button"
                    style={[
                      styles.activeChip,
                      {
                        backgroundColor: chipBg,
                        borderColor: 'transparent',
                        borderWidth: 0,
                      },
                    ]}
                  >
                    {chip.dotColor ? (
                      <View style={[styles.chipDot, { backgroundColor: chip.dotColor }]} />
                    ) : null}
                    <Text variant="caption" weight="medium" style={{ color: chipText }} numberOfLines={1}>
                      {chip.label}
                    </Text>
                    <X size={11} color={chipText} />
                  </Pressable>
                );
              }
              return (
                <View
                  key={chip.id}
                  style={[
                    styles.activeChip,
                    {
                      backgroundColor: chipBg,
                      borderColor: 'transparent',
                      borderWidth: 0,
                    },
                  ]}
                >
                  {chip.dotColor ? (
                    <View style={[styles.chipDot, { backgroundColor: chip.dotColor }]} />
                  ) : null}
                  <Text variant="caption" weight="medium" style={{ color: chipText }} numberOfLines={1}>
                    {chip.label}
                  </Text>
                </View>
              );
            })}
          </ScrollView>
        </Animated.View>
      ) : null}

      {/* Children Section (e.g. Sub-controls rendered inside toolbar card with lightweight UI-thread transition) */}
      {children && (!collapsibleChildren || isFilterOpen) ? (
        <Animated.View
          entering={isReduced || !collapsibleChildren ? undefined : FadeIn.duration(200)}
          exiting={isReduced || !collapsibleChildren ? undefined : FadeOut.duration(150)}
          layout={isReduced ? undefined : LinearTransition.duration(200)}
          style={styles.childrenContainer}
        >
          {children}
        </Animated.View>
      ) : null}
    </View>
  );
});

FilterToolbar.displayName = 'FilterToolbar';

// ============================================================================
// STYLES
// ============================================================================

const styles = StyleSheet.create({
  cardContainer: {
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
    padding: 10,
    gap: 8,
    ...Platform.select({
      web: {
        boxShadow: '0 1px 2px rgba(0, 0, 0, 0.04)',
      },
      default: {
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.04,
        shadowRadius: 2,
        elevation: 1,
      },
    }),
  },
  cardContainerCompact: {
    padding: 8,
    gap: 6,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchFlexWrap: {
    flex: 1,
    minWidth: 0,
  },
  filterToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 40,
    paddingHorizontal: 11,
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
    flexShrink: 0,
  },
  activeBadge: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  resetBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 40,
    paddingHorizontal: 10,
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
    flexShrink: 0,
  },
  activeChipsScroll: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingTop: 2,
  },
  activeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 28,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radiusNumeric.full ?? 999,
    borderWidth: 1,
  },
  chipDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  childrenContainer: {
    width: '100%',
  },
});
