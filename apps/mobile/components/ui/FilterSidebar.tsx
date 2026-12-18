/**
 * ReachInternational Mobile — Canonical Reusable FilterSidebar, FilterCategoryCard & FilterOptionGroup
 *
 * Single source of truth for every filtered list surface in the native app
 * (Machines, Users, Clients, Operations, Running Logs, Attendance, Payroll,
 * Approvals, Hiring, Marketing, Audit, RFQ, MachineDetailView).
 *
 * Strict Invariants:
 * - Vercel Geist design tokens (#171717 ink, hairline borders, muted washes, #0284c7 accent)
 * - 0 raw typography properties in StyleSheet.create (enforced via <Text variant="...">)
 * - Minimum 44px touch targets on action & option controls (hitSlopToMin48, minHeight: 44)
 * - 1-tap inline selectors (chips, compact rows, and searchable inline accordions) — ZERO nested <Modal>s
 * - Drawer presentation via Portal UI-thread animations (200ms open / 170ms close)
 * - Lazy content build on first open (supports both `visible` and `isOpen` props)
 * - Tactile haptic feedback & rapid double-tap lock on Apply actions
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, ScrollView, StyleSheet, View } from 'react-native';
import { radiusNumeric, spacingNumeric } from '@reachinternational/design-tokens';
import { haptics } from '../../lib/haptics';
import { Badge } from './Badge';
import { SearchInput } from './SearchInput';
import { Text } from './Text';
import { DARK_THEME, LIGHT_THEME, useThemeColors, useThemeSelector } from './ThemeProvider';
import { Check, Icon, RotateCcw, X } from './icon';
import { Drawer } from './overlay/Drawer';
import { MotionCollapsible } from './MotionCollapsible';
import { Pressable } from './touch/Pressable';

// ============================================================================
// SHARED FILTER OPTION CONTRACT
// ============================================================================

export interface FilterOption {
  id: string;
  label: string;
  dotColor?: string;
  activeColor?: string;
  description?: string;
}

// ============================================================================
// CANONICAL 1-TAP INLINE FILTER OPTION GROUP (ZERO NESTED MODALS)
// ============================================================================

export interface FilterOptionGroupProps {
  /** Selected option ID */
  value?: string;
  /** Alias for value */
  selectedId?: string;
  /** Available choices */
  options: FilterOption[];
  /** Selection callback */
  onChange?: (id: string) => void;
  /** Alias for onChange */
  onSelect?: (id: string) => void;
  /**
   * Presentation style:
   * - 'auto' (default): 1-tap wrap pills when <= 7 options, collapsible searchable accordion when > 7 options
   * - 'chips': always inline wrap pills
   * - 'list': stacked compact 44px rows (ideal for Sort By with descriptive labels)
   * - 'accordion': collapsible inline searchable list (ideal for large dynamic sets like States/Clients/Supervisors)
   */
  mode?: 'auto' | 'chips' | 'list' | 'accordion';
  /** Force inline search input when expanded */
  searchable?: boolean;
  /** Search placeholder text */
  searchPlaceholder?: string;
  /** Optional label used for accessibility & search placeholder */
  label?: string;
  /** Default option id used to distinguish custom selection highlight in accordion mode */
  defaultValue?: string;
  /** Disable interaction while remote filter options are loading */
  disabled?: boolean;
  /** Optional test ID */
  testID?: string;
}

interface OptionPillProps {
  option: FilterOption;
  isSelected: boolean;
  isDark: boolean;
  inkColor: string;
  canvasColor: string;
  hairlineColor: string;
  onPressOption: (id: string) => void;
}

const OptionPill = React.memo<OptionPillProps>(({
  option,
  isSelected,
  isDark,
  inkColor,
  canvasColor,
  hairlineColor,
  onPressOption,
}) => {
  const handlePress = useCallback(() => {
    onPressOption(option.id);
  }, [onPressOption, option.id]);

  const accentHex = option.activeColor || (isDark ? '#38bdf8' : '#0369a1');
  const activeBg = isDark ? 'rgba(14, 165, 233, 0.16)' : 'rgba(2, 132, 199, 0.10)';
  const activeBorder = option.activeColor || '#0284c7';

  return (
    <Pressable
      variant="chip"
      haptic="select"
      hitSlopToMin48
      onPress={handlePress}
      accessibilityRole="radio"
      accessibilityState={{ selected: isSelected }}
      accessibilityLabel={option.label}
      style={[
        styles.optionPill,
        {
          backgroundColor: isSelected ? activeBg : canvasColor,
          borderColor: isSelected ? activeBorder : hairlineColor,
        },
      ]}
    >
      {option.dotColor ? (
        <View style={[styles.optionDot, { backgroundColor: option.dotColor }]} />
      ) : null}
      <Text
        variant="caption"
        weight={isSelected ? 'semibold' : 'medium'}
        style={[styles.optionPillLabel, { color: isSelected ? accentHex : inkColor }]}
        numberOfLines={1}
      >
        {option.label}
      </Text>
      {isSelected ? (
        <Check size={13} color={accentHex} strokeWidth={2.5} />
      ) : null}
    </Pressable>
  );
});

OptionPill.displayName = 'OptionPill';

interface OptionListRowProps {
  option: FilterOption;
  isSelected: boolean;
  isDark: boolean;
  inkColor: string;
  muteColor: string;
  onPressOption: (id: string) => void;
}

const OptionListRow = React.memo<OptionListRowProps>(({
  option,
  isSelected,
  isDark,
  inkColor,
  muteColor,
  onPressOption,
}) => {
  const handlePress = useCallback(() => {
    onPressOption(option.id);
  }, [onPressOption, option.id]);

  const accentHex = option.activeColor || (isDark ? '#38bdf8' : '#0369a1');
  const activeBg = isDark ? 'rgba(14, 165, 233, 0.16)' : 'rgba(2, 132, 199, 0.10)';

  return (
    <Pressable
      variant="listRow"
      haptic="select"
      onPress={handlePress}
      accessibilityRole="radio"
      accessibilityState={{ selected: isSelected }}
      accessibilityLabel={option.label}
      style={[
        styles.optionRow,
        {
          backgroundColor: isSelected ? activeBg : 'transparent',
          borderColor: isSelected ? 'rgba(2, 132, 199, 0.35)' : 'transparent',
        },
      ]}
    >
      <View style={styles.optionRowLeft}>
        {option.dotColor ? (
          <View style={[styles.optionDot, { backgroundColor: option.dotColor }]} />
        ) : (
          <View
            style={[
              styles.radioRing,
              {
                borderColor: isSelected ? '#0284c7' : muteColor,
                backgroundColor: isSelected ? '#0284c7' : 'transparent',
              },
            ]}
          />
        )}
        <View style={styles.optionRowTextWrap}>
          <Text
            variant="caption"
            weight={isSelected ? 'semibold' : 'normal'}
            style={{ color: isSelected ? accentHex : inkColor }}
            numberOfLines={1}
          >
            {option.label}
          </Text>
          {option.description ? (
            <Text variant="micro" style={{ color: muteColor }} numberOfLines={1}>
              {option.description}
            </Text>
          ) : null}
        </View>
      </View>
      {isSelected ? <Check size={14} color={accentHex} strokeWidth={2.5} /> : null}
    </Pressable>
  );
});

OptionListRow.displayName = 'OptionListRow';

export const FilterOptionGroup: React.FC<FilterOptionGroupProps> = React.memo(({
  value: valueProp,
  selectedId,
  options,
  onChange: onChangeProp,
  onSelect,
  mode = 'auto',
  searchable = false,
  searchPlaceholder,
  label = 'options',
  defaultValue,
  disabled = false,
  testID,
}) => {
  const colors = useThemeColors();
  const isDark = colors === DARK_THEME.colors;
  const value = valueProp !== undefined ? valueProp : (selectedId ?? '');
  const onChange = onChangeProp || onSelect;

  const [expanded, setExpanded] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const resolvedMode = useMemo(() => {
    if (mode !== 'auto') return mode;
    if (searchable || options.length > 7) return 'accordion';
    return 'chips';
  }, [mode, searchable, options.length]);

  const selectedOption = useMemo(
    () => options.find((opt) => opt.id === value) || options[0],
    [options, value],
  );

  const inferredDefault = defaultValue ?? (options[0]?.id ?? 'all');
  const isCustomSelection = Boolean(value && value !== inferredDefault);

  const filteredOptions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        (opt.description && opt.description.toLowerCase().includes(q)),
    );
  }, [options, searchQuery]);

  const handleSelectOption = useCallback(
    (id: string) => {
      if (disabled) return;
      onChange?.(id);
      if (resolvedMode === 'accordion') {
        setExpanded(false);
        setSearchQuery('');
      }
    },
    [disabled, onChange, resolvedMode],
  );

  const handleToggleAccordion = useCallback(() => {
    if (disabled) return;
    setExpanded((prev) => {
      const next = !prev;
      if (!next) setSearchQuery('');
      return next;
    });
  }, [disabled]);

  if (resolvedMode === 'chips') {
    return (
      <View style={[styles.chipsWrap, disabled && styles.groupDisabled]} pointerEvents={disabled ? 'none' : 'auto'} testID={testID}>
        {options.map((opt) => (
          <OptionPill
            key={opt.id}
            option={opt}
            isSelected={opt.id === value}
            isDark={isDark}
            inkColor={colors.ink}
            canvasColor={colors.canvas}
            hairlineColor={colors.hairline}
            onPressOption={handleSelectOption}
          />
        ))}
      </View>
    );
  }

  if (resolvedMode === 'list') {
    return (
      <View style={[styles.listStack, disabled && styles.groupDisabled]} pointerEvents={disabled ? 'none' : 'auto'} testID={testID}>
        {options.map((opt) => (
          <OptionListRow
            key={opt.id}
            option={opt}
            isSelected={opt.id === value}
            isDark={isDark}
            inkColor={colors.ink}
            muteColor={colors.mute}
            onPressOption={handleSelectOption}
          />
        ))}
      </View>
    );
  }

  // Accordion inline mode (zero nested modal; expands smoothly inline inside the drawer ScrollView)
  const showInlineSearch = searchable || options.length > 7;
  const activeBorderColor =
    expanded || isCustomSelection
      ? isDark
        ? 'rgba(56, 189, 248, 0.42)'
        : 'rgba(2, 132, 199, 0.35)'
      : colors.hairline;
  const activeBgColor =
    expanded || isCustomSelection
      ? isDark
        ? 'rgba(14, 165, 233, 0.14)'
        : 'rgba(2, 132, 199, 0.08)'
      : colors.canvas;
  const activeTextColor = isCustomSelection
    ? isDark
      ? '#38bdf8'
      : '#0369a1'
    : colors.ink;

  return (
    <View style={[styles.accordionWrap, disabled && styles.groupDisabled]} pointerEvents={disabled ? 'none' : 'auto'} testID={testID}>
      <Pressable
        variant="outline"
        haptic="select"
        hitSlopToMin48
        disabled={disabled}
        onPress={handleToggleAccordion}
        accessibilityRole="combobox"
        accessibilityState={{ expanded }}
        accessibilityLabel={`${label}: ${selectedOption?.label || ''}`}
        style={[
          styles.accordionTrigger,
          {
            backgroundColor: activeBgColor,
            borderColor: activeBorderColor,
          },
        ]}
      >
        <View style={styles.accordionTriggerLeft}>
          {selectedOption?.dotColor ? (
            <View style={[styles.optionDot, { backgroundColor: selectedOption.dotColor }]} />
          ) : null}
          <Text
            variant="caption"
            weight={isCustomSelection ? 'semibold' : 'medium'}
            style={[styles.accordionTriggerLabel, { color: activeTextColor }]}
            numberOfLines={1}
          >
            {selectedOption?.label || label}
          </Text>
        </View>
        <View style={styles.accordionTriggerRight}>
          {options.length > 1 ? (
            <Text variant="micro" style={{ color: colors.mute }}>
              {options.length}
            </Text>
          ) : null}
          <Icon
            name="chevron-down"
            size={14}
            color={expanded || isCustomSelection ? '#0284c7' : colors.mute}
            state={expanded ? 'open' : 'closed'}
          />
        </View>
      </Pressable>

      <MotionCollapsible expanded={expanded} maxHeight={280}>
        <View
          style={[
            styles.accordionPanel,
            {
              backgroundColor: colors.canvas,
              borderColor: colors.hairline,
            },
          ]}
        >
          {showInlineSearch ? (
            <View style={[styles.accordionSearchBox, { borderBottomColor: colors.hairline }]}>
              <SearchInput
                value={searchQuery}
                onChangeText={setSearchQuery}
                onClear={() => setSearchQuery('')}
                placeholder={searchPlaceholder || `Search ${label.toLowerCase()}...`}
                autoFocus={Platform.OS === 'web'}
              />
            </View>
          ) : null}

          <ScrollView
            style={styles.accordionScroll}
            contentContainerStyle={styles.accordionScrollContent}
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
            showsVerticalScrollIndicator
          >
            {filteredOptions.length === 0 ? (
              <View style={styles.emptySearchRow}>
                <Text variant="caption" style={{ color: colors.mute }}>
                  No matching options
                </Text>
              </View>
            ) : (
              filteredOptions.slice(0, 120).map((opt) => (
                <OptionListRow
                  key={opt.id}
                  option={opt}
                  isSelected={opt.id === value}
                  isDark={isDark}
                  inkColor={colors.ink}
                  muteColor={colors.mute}
                  onPressOption={handleSelectOption}
                />
              ))
            )}
          </ScrollView>
        </View>
      </MotionCollapsible>
    </View>
  );
});

FilterOptionGroup.displayName = 'FilterOptionGroup';

// ============================================================================
// CANONICAL FILTER CATEGORY CARD
// ============================================================================

export interface FilterCategoryCardProps {
  /** Optional index number (1, 2, 3...) */
  index?: number;
  /** Section title (e.g. "Rental Status", "Health Status", "Client Allocation") */
  title: string;
  /** Explanatory subtitle below the title */
  subtitle?: string;
  /** Alias for subtitle */
  description?: string;
  /** Whether this filter currently deviates from default */
  isFiltered?: boolean;
  /** Badge label when filtered (defaults to "Filtered") */
  badgeLabel?: string;
  /** Badge color variant */
  badgeVariant?: 'info' | 'success' | 'warning' | 'error' | 'outline' | 'neutral';
  /** Category filter controls (e.g. FilterOptionGroup, CustomDatePicker) */
  children: React.ReactNode;
  /** Optional container style */
  style?: React.ComponentProps<typeof View>['style'];
  /** Test ID for automated tests */
  testID?: string;
  /** Whether to display index prefix (defaults to false for clean minimal UX) */
  showIndex?: boolean;
  /** Render the section as the last child (no bottom hairline) */
  last?: boolean;
}

export const FilterCategoryCard: React.FC<FilterCategoryCardProps> = React.memo(({
  index,
  title,
  subtitle,
  description,
  isFiltered = false,
  badgeLabel = 'Filtered',
  badgeVariant = 'info',
  children,
  style,
  testID,
  showIndex = false,
  last = false,
}) => {
  const colors = useThemeColors();
  const effectiveSubtitle = subtitle || description;

  return (
    <View
      style={[
        styles.categorySection,
        { borderBottomColor: last ? 'transparent' : colors.hairlineSoft },
        last && styles.categorySectionLast,
        style,
      ]}
      testID={testID}
    >
      <View style={styles.categoryTitleRow}>
        <Text variant="label" weight="semibold" style={[styles.categoryTitleText, { color: colors.ink }]} numberOfLines={1}>
          {showIndex && index !== undefined ? `${index}. ` : ''}{title}
        </Text>
        {isFiltered ? (
          <Badge variant={badgeVariant} label={badgeLabel} size="sm" />
        ) : null}
      </View>
      {effectiveSubtitle ? (
        <Text variant="caption" style={[styles.categorySubtitle, { color: colors.mute }]}>
          {effectiveSubtitle}
        </Text>
      ) : null}
      <View style={styles.categoryBody}>{children}</View>
    </View>
  );
});

FilterCategoryCard.displayName = 'FilterCategoryCard';

// ============================================================================
// CANONICAL FILTER SIDEBAR (RIGHT DRAWER)
// ============================================================================

export interface FilterSidebarProps {
  /** Whether the right slide-in drawer is open */
  visible?: boolean;
  /** Alias for `visible` (kept for pre-existing call sites) */
  isOpen?: boolean;
  /** Close handler (scrim tap, back gesture, X button, or Apply) */
  onClose: () => void;
  /** Optional dismiss-complete callback fired after the closing animation settles */
  onDismissComplete?: () => void;
  /** Drawer heading */
  title?: string;
  /** Explanatory subheading below the heading */
  subtitle?: string;
  /** Number of currently applied (non-default) filters */
  activeFilterCount?: number;
  /** Alias for `activeFilterCount` (kept for pre-existing call sites) */
  badgeCount?: number;
  /** Reset every filter category to its default value */
  onResetAll?: () => void;
  /** Alias for `onResetAll` (kept for pre-existing call sites) */
  onReset?: () => void;
  /** Apply handler — defaults to onClose */
  onApply?: () => void;
  /** Label for the sticky primary apply button */
  applyText?: string;
  /** Alias for `applyText` (kept for pre-existing call sites) */
  applyLabel?: string;
  /** Label for the sticky secondary reset button */
  resetText?: string;
  /** Whether the apply action is currently disabled (e.g. no data yet) */
  applyDisabled?: boolean;
  /** Filter category cards */
  children: React.ReactNode;
  /** Test ID for automated tests */
  testID?: string;
}

export const FilterSidebar: React.FC<FilterSidebarProps> = React.memo(({
  visible,
  isOpen,
  onClose,
  onDismissComplete,
  title = 'Filters & Sorting',
  subtitle,
  activeFilterCount: activeFilterCountProp,
  badgeCount,
  onResetAll: onResetAllProp,
  onReset,
  onApply,
  applyText: applyTextProp,
  applyLabel,
  resetText = 'Reset All',
  applyDisabled = false,
  children,
  testID = 'filter-sidebar',
}) => {
  const isDrawerOpen = visible !== undefined ? visible : Boolean(isOpen);
  const colors = useThemeSelector((t) => t.colors, isDrawerOpen) ?? LIGHT_THEME.colors;
  const isDark = colors === DARK_THEME.colors;
  const activeFilterCount = activeFilterCountProp !== undefined ? activeFilterCountProp : badgeCount ?? 0;
  const onResetAll = onResetAllProp ?? onReset;
  const applyText = applyTextProp ?? applyLabel ?? 'Apply Filters';

  // Rapid double-tap lock: prevents Apply/Reset from double-committing during dismissal.
  const isApplyingRef = React.useRef(false);
  const applyLockTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  // Lazy mount: controls stay unmounted until first open via EITHER `visible` or `isOpen`.
  const [hasOpened, setHasOpened] = React.useState(isDrawerOpen);
  React.useEffect(() => {
    if (isDrawerOpen && !hasOpened) {
      setHasOpened(true);
    }
  }, [isDrawerOpen, hasOpened]);

  React.useEffect(() => {
    return () => {
      if (applyLockTimerRef.current) {
        clearTimeout(applyLockTimerRef.current);
        applyLockTimerRef.current = null;
      }
    };
  }, []);

  const runGuarded = React.useCallback((action: () => void) => {
    if (isApplyingRef.current) return;
    isApplyingRef.current = true;
    action();
    if (applyLockTimerRef.current) clearTimeout(applyLockTimerRef.current);
    applyLockTimerRef.current = setTimeout(() => {
      applyLockTimerRef.current = null;
      isApplyingRef.current = false;
    }, 240);
  }, []);

  const handleApply = React.useCallback(() => {
    runGuarded(() => {
      haptics.select();
      if (onApply) onApply();
      else onClose();
    });
  }, [runGuarded, onApply, onClose]);

  const handleResetAll = React.useCallback(() => {
    if (activeFilterCount === 0 || !onResetAll) return;
    haptics.select();
    onResetAll();
  }, [activeFilterCount, onResetAll]);

  const handleClose = React.useCallback(() => {
    isApplyingRef.current = false;
    onClose();
  }, [onClose]);

  return (
    <Drawer
      visible={isDrawerOpen}
      onClose={handleClose}
      onDismissComplete={onDismissComplete}
      testID={testID}
    >
      <View
        style={[
          styles.sheet,
          {
            backgroundColor: colors.canvasElevated,
            borderLeftColor: colors.hairline,
          },
        ]}
      >
        {/* ── Sticky Header ── */}
        <View style={[styles.header, { borderBottomColor: colors.hairline }]}>
          <View style={styles.headerTextWrap}>
            <View style={styles.titleRow}>
              <Text variant="title" weight="bold" style={{ color: colors.ink }} numberOfLines={1}>
                {title}
              </Text>
              {activeFilterCount > 0 ? (
                <Badge variant="info" label={`${activeFilterCount} active`} size="sm" />
              ) : null}
            </View>
            {subtitle ? (
              <Text variant="caption" style={{ color: colors.mute }} numberOfLines={2}>
                {subtitle}
              </Text>
            ) : null}
          </View>

          <Pressable
            variant="ghost"
            haptic="select"
            hitSlopToMin48
            onPress={handleClose}
            accessibilityLabel="Close filter sidebar"
            accessibilityRole="button"
            style={[styles.closeBtn, { borderColor: colors.hairline }]}
          >
            <X size={16} color={colors.mute} />
          </Pressable>
        </View>

        {/* ── Scrollable Filter Categories ── */}
        <ScrollView
          style={styles.body}
          contentContainerStyle={styles.bodyContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          nestedScrollEnabled
          removeClippedSubviews={Platform.OS === 'android'}
        >
          {hasOpened ? children : null}
        </ScrollView>

        {/* ── Sticky Footer Actions ── */}
        <View
          style={[
            styles.footer,
            {
              borderTopColor: colors.hairline,
              backgroundColor: colors.canvasElevated,
            },
          ]}
        >
          <Pressable
            variant="ghost"
            haptic={false}
            hitSlopToMin48
            onPress={handleResetAll}
            disabled={activeFilterCount === 0}
            accessibilityLabel="Reset all filters"
            accessibilityRole="button"
            style={[
              styles.resetBtn,
              {
                borderColor: colors.hairline,
                opacity: activeFilterCount === 0 ? 0.45 : 1,
              },
            ]}
          >
            <RotateCcw size={13} color={activeFilterCount === 0 ? colors.mute : colors.primary} />
            <Text
              variant="caption"
              weight="semibold"
              style={{
                color: activeFilterCount === 0 ? colors.mute : colors.primary,
                marginLeft: 5,
              }}
            >
              {resetText}
            </Text>
          </Pressable>

          <Pressable
            variant="primary"
            haptic="select"
            hitSlopToMin48
            onPress={handleApply}
            disabled={applyDisabled}
            accessibilityLabel={applyText}
            accessibilityRole="button"
            style={[
              styles.applyBtn,
              {
                backgroundColor: isDark ? '#0284c7' : '#0568a8',
                opacity: applyDisabled ? 0.6 : 1,
              },
            ]}
          >
            <Check size={14} color="#ffffff" />
            <Text
              variant="caption"
              weight="bold"
              style={{ color: '#ffffff', marginLeft: 6 }}
              numberOfLines={1}
            >
              {applyText}
            </Text>
          </Pressable>
        </View>
      </View>
    </Drawer>
  );
});

FilterSidebar.displayName = 'FilterSidebar';

const styles = StyleSheet.create({
  sheet: {
    flex: 1,
    height: '100%',
    borderLeftWidth: 1,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacingNumeric.sm,
    paddingHorizontal: spacingNumeric.md,
    paddingTop: spacingNumeric.md,
    paddingBottom: spacingNumeric.sm + 4,
    borderBottomWidth: 1,
  },
  headerTextWrap: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  closeBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radiusNumeric.full ?? 999,
    borderWidth: 1,
    flexShrink: 0,
  },
  body: {
    flex: 1,
  },
  bodyContent: {
    paddingHorizontal: spacingNumeric.md,
    paddingTop: spacingNumeric.md,
    paddingBottom: spacingNumeric.xl,
  },
  groupDisabled: {
    opacity: 0.55,
  },
  categorySection: {
    paddingBottom: spacingNumeric.md,
    marginBottom: spacingNumeric.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'transparent',
    gap: spacingNumeric.sm,
  },
  categorySectionLast: {
    borderBottomWidth: 0,
    marginBottom: 0,
  },
  categoryTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    minHeight: 20,
  },
  categoryTitleText: {
    flex: 1,
    minWidth: 0,
  },
  categorySubtitle: {
    marginTop: -2,
  },
  categoryBody: {
    width: '100%',
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  optionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 38,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: radiusNumeric.full ?? 999,
    borderWidth: 1,
    maxWidth: '100%',
  },
  optionPillLabel: {
    flexShrink: 1,
  },
  optionDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    flexShrink: 0,
  },
  listStack: {
    gap: 4,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 42,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    gap: 8,
  },
  optionRowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  optionRowTextWrap: {
    flex: 1,
    minWidth: 0,
  },
  radioRing: {
    width: 8,
    height: 8,
    borderRadius: 4,
    borderWidth: 1.5,
    flexShrink: 0,
  },
  accordionWrap: {
    width: '100%',
    gap: 6,
  },
  accordionTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    gap: 8,
  },
  accordionTriggerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flex: 1,
    minWidth: 0,
  },
  accordionTriggerLabel: {
    flexShrink: 1,
  },
  accordionTriggerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  accordionPanel: {
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    overflow: 'hidden',
  },
  accordionSearchBox: {
    padding: 8,
    borderBottomWidth: 1,
  },
  accordionScroll: {
    maxHeight: 220,
  },
  accordionScrollContent: {
    padding: 6,
    gap: 2,
  },
  emptySearchRow: {
    padding: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacingNumeric.sm,
    paddingHorizontal: spacingNumeric.md,
    paddingTop: spacingNumeric.sm + 4,
    paddingBottom: spacingNumeric.md + 6,
    borderTopWidth: 1,
  },
  resetBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: spacingNumeric.md,
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
    flexShrink: 0,
  },
  applyBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: spacingNumeric.md,
    borderRadius: radiusNumeric.lg,
  },
});
