/**
 * ReachInternational Mobile — Canonical Select Dropdown Component
 * (Powered by @rn-primitives/portal + OverlayHost for zero native Modal lag;
 * supports optional presentation="modal" only when rendered inside a parent native Modal.)
 *
 * Strict Invariants:
 * - Vercel Geist design tokens (#171717 ink, hairline borders, muted washes)
 * - 0 raw typography properties in StyleSheet.create (enforced via <Text variant="...">)
 * - Minimum 44px touch targets on trigger button (hitSlopToMin48, minHeight: 44)
 * - Dynamic viewport measurement and keyboard awareness
 * - Tactile haptic feedback on selection
 */

import React, { useState, useRef, useMemo, useEffect, useCallback, useId } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  Platform,
  Dimensions,
  Keyboard,
  Modal,
} from 'react-native';
import { Portal } from '@rn-primitives/portal';
import { radiusNumeric } from '@reachinternational/design-tokens';
import { filterItemsBySearch } from '@reachinternational/utils';
import { DARK_THEME, useThemeColors } from './ThemeProvider';
import { Text } from './Text';
import { Pressable } from './touch/Pressable';
import { SearchInput } from './SearchInput';
import { Check, Icon } from './icon';
import { useOverlayHost } from './overlay/OverlayHost';
import { MotionPopoverSurface, usePopoverSurfaceMotion } from './overlay/MotionPopoverSurface';
import type { FilterOption } from './FilterSidebar';

export type { FilterOption };

function extractDropdownFilterOptionFields(opt: FilterOption) {
  return [opt.label, opt.id];
}

export interface DropdownFilterSelectorProps {
  label: string;
  value?: string;
  /** Alias for value */
  selectedId?: string;
  options: FilterOption[];
  onChange?: (value: string) => void;
  /** Alias for onChange */
  onSelect?: (value: string) => void;
  align?: 'left' | 'right';
  minMenuWidth?: number;
  showSearch?: boolean;
  /** Alias for showSearch */
  searchable?: boolean;
  searchPlaceholder?: string;
  placeholder?: string;
  disabled?: boolean;
  showPrefix?: boolean;
  /** Use 'modal' only if this control is mounted inside another native <Modal> */
  presentation?: 'portal' | 'modal';
  testID?: string;
}

interface DropdownOptionRowProps {
  option: FilterOption;
  isSelected: boolean;
  isDark: boolean;
  onSelect: (id: string) => void;
}

const DropdownOptionRow = React.memo<DropdownOptionRowProps>(({
  option,
  isSelected,
  isDark,
  onSelect,
}) => {
  const handlePress = useCallback(() => {
    onSelect(option.id);
  }, [onSelect, option.id]);

  return (
    <Pressable
      variant="listRow"
      haptic="select"
      onPress={handlePress}
      style={[
        styles.optionItem,
        {
          backgroundColor: isSelected
            ? isDark
              ? 'rgba(2, 132, 199, 0.2)'
              : 'rgba(2, 132, 199, 0.12)'
            : 'transparent',
        },
      ]}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: isSelected }}
      accessibilityLabel={option.label}
    >
      <View style={styles.optionLeft}>
        {option.dotColor ? (
          <View style={[styles.optionDot, { backgroundColor: option.dotColor }]} />
        ) : null}
        <Text
          variant="caption"
          weight={isSelected ? 'semibold' : 'normal'}
          style={{
            color: isSelected ? '#0284c7' : undefined,
          }}
          numberOfLines={1}
        >
          {option.label}
        </Text>
      </View>
      {isSelected ? (
        <Check size={14} color="#0284c7" strokeWidth={2.5} animate="mount" />
      ) : null}
    </Pressable>
  );
});

DropdownOptionRow.displayName = 'DropdownOptionRow';

export const DropdownFilterSelector: React.FC<DropdownFilterSelectorProps> = React.memo(({
  label,
  value: valueProp,
  selectedId,
  options,
  onChange: onChangeProp,
  onSelect,
  align = 'left',
  minMenuWidth = 200,
  showSearch: showSearchProp = false,
  searchable,
  searchPlaceholder,
  placeholder,
  disabled = false,
  showPrefix = false,
  presentation = 'portal',
  testID,
}) => {
  const instanceId = useId();
  const { registerOverlay, unregisterOverlay } = useOverlayHost();
  const value = valueProp !== undefined ? valueProp : (selectedId ?? '');
  const onChange = onChangeProp || onSelect || (() => {});
  const showSearch = showSearchProp || Boolean(searchable);
  const colors = useThemeColors();
  const isDark = colors === DARK_THEME.colors;
  const [open, setOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const { mounted: menuMounted, animatedStyle: menuAnimStyle } = usePopoverSurfaceMotion(open, -6);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
  }>({
    top: 0,
    left: 0,
    width: minMenuWidth,
    maxHeight: 280,
  });

  const buttonRef = useRef<any>(null);

  useEffect(() => {
    const showSub = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      (e) => {
        setKeyboardHeight(e.endCoordinates.height);
      },
    );
    const hideSub = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => {
        setKeyboardHeight(0);
      },
    );
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  useEffect(() => {
    if (open && presentation === 'portal') {
      registerOverlay({ id: `dropdown-${instanceId}`, onDismiss: () => setOpen(false) });
    } else {
      unregisterOverlay(`dropdown-${instanceId}`);
    }
    return () => unregisterOverlay(`dropdown-${instanceId}`);
  }, [open, presentation, instanceId, registerOverlay, unregisterOverlay]);

  const selectedOption = useMemo(() => {
    return options.find((opt) => opt.id === value) || (placeholder ? undefined : options[0]);
  }, [options, value, placeholder]);

  const hasSearch = Boolean(showSearch || options.length > 7);

  const filteredOptions = useMemo(() => {
    if (!searchQuery.trim()) return options;
    return filterItemsBySearch(options, searchQuery, extractDropdownFilterOptionFields);
  }, [options, searchQuery]);

  const computeViewportPosition = useCallback(
    (triggerX: number, triggerY: number, triggerW: number, triggerH: number) => {
      const currentWindowW =
        Platform.OS === 'web' && typeof window !== 'undefined'
          ? window.innerWidth
          : Dimensions.get('window').width;

      const currentWindowH =
        Platform.OS === 'web' && typeof window !== 'undefined'
          ? window.innerHeight
          : Dimensions.get('window').height;

      const effectiveWindowH = Math.max(300, currentWindowH - keyboardHeight);
      const desiredMenuWidth = Math.max(triggerW, minMenuWidth);
      const menuWidth = Math.min(desiredMenuWidth, currentWindowW - 16);

      let left = align === 'right' ? triggerX + triggerW - menuWidth : triggerX;
      if (left < 8) left = 8;
      if (left + menuWidth > currentWindowW - 8) {
        left = Math.max(8, currentWindowW - menuWidth - 8);
      }

      const itemHeight = 38;
      const searchHeight = hasSearch ? 48 : 0;
      const desiredMenuHeight = Math.min(
        options.length * itemHeight + searchHeight + 16,
        280,
      );

      const spaceBelow = effectiveWindowH - (triggerY + triggerH) - 12;
      const spaceAbove = triggerY - 12;
      const shouldOpenUpwards = spaceBelow < desiredMenuHeight && spaceAbove > spaceBelow;
      const availableSpace = shouldOpenUpwards ? spaceAbove : spaceBelow;
      const maxHeight = Math.min(300, Math.max(140, availableSpace));
      const top = shouldOpenUpwards
        ? Math.max(8, triggerY - Math.min(desiredMenuHeight, maxHeight) - 4)
        : triggerY + triggerH + 4;

      setCoords({
        top: Math.round(top),
        left: Math.round(left),
        width: Math.round(menuWidth),
        maxHeight: Math.round(maxHeight),
      });
      setOpen(true);
    },
    [align, hasSearch, keyboardHeight, minMenuWidth, options.length],
  );

  const measureAndOpen = useCallback(() => {
    if (disabled) return;
    if (open) {
      setOpen(false);
      return;
    }

    setSearchQuery('');

    if (!buttonRef.current) {
      setOpen(true);
      return;
    }

    if (Platform.OS === 'web' && (buttonRef.current as any).getBoundingClientRect) {
      const rect = (buttonRef.current as any).getBoundingClientRect();
      computeViewportPosition(rect.left, rect.top, rect.width, rect.height);
      return;
    }

    buttonRef.current.measureInWindow((x: number, y: number, width: number, height: number) => {
      computeViewportPosition(x, y, width, height);
    });
  }, [disabled, open, computeViewportPosition]);

  useEffect(() => {
    if (!open || Platform.OS !== 'web' || typeof document === 'undefined') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open]);

  const handleSelectOption = useCallback(
    (optId: string) => {
      onChange(optId);
      setOpen(false);
    },
    [onChange],
  );

  const isFiltered = value !== '' && value !== 'all' && value !== 'default' && value !== 'machine_id_asc' && value !== 'newest';

  const overlayContent = (
    <View
      style={[
        styles.portalRoot,
        Platform.OS === 'web' ? ({ position: 'fixed' } as any) : null,
      ]}
      pointerEvents="box-none"
    >
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={() => setOpen(false)}
        accessibilityLabel="Close dropdown menu"
      >
        <View style={StyleSheet.absoluteFill} />
      </Pressable>

      <MotionPopoverSurface
        style={[
          styles.dropdownMenu,
          {
            top: coords.top,
            left: coords.left,
            width: coords.width,
            maxHeight: coords.maxHeight,
            backgroundColor: colors.canvasElevated,
            borderColor: colors.hairline,
          },
        ]}
        animatedStyle={menuAnimStyle}
      >
        {hasSearch ? (
          <View style={[styles.menuSearchWrapper, { borderBottomColor: colors.hairline }]}>
            <SearchInput
              placeholder={searchPlaceholder || `Search ${label.toLowerCase()}...`}
              placeholderTextColor={colors.mute}
              value={searchQuery}
              onChangeText={setSearchQuery}
              onClear={() => setSearchQuery('')}
              autoFocus={Platform.OS === 'web'}
            />
          </View>
        ) : null}

        <ScrollView
          style={styles.menuScroll}
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
        >
          {filteredOptions.length === 0 ? (
            <View style={styles.noOptions}>
              <Text variant="caption" style={{ color: colors.mute }}>
                No matching options
              </Text>
            </View>
          ) : (
            filteredOptions.map((opt) => (
              <DropdownOptionRow
                key={opt.id}
                option={opt}
                isSelected={opt.id === value}
                isDark={isDark}
                onSelect={handleSelectOption}
              />
            ))
          )}
        </ScrollView>
      </MotionPopoverSurface>
    </View>
  );

  const activeFocusBorder = isDark ? 'rgba(56, 189, 248, 0.45)' : 'rgba(2, 132, 199, 0.38)';

  return (
    <View style={styles.container} testID={testID}>
      <View ref={buttonRef} collapsable={false}>
        <Pressable
          variant="outline"
          hitSlopToMin48
          disabled={disabled}
          onPress={measureAndOpen}
          style={[
            styles.triggerBtn,
            {
              backgroundColor:
                open || isFiltered
                  ? isDark
                    ? 'rgba(2, 132, 199, 0.12)'
                    : 'rgba(2, 132, 199, 0.08)'
                  : colors.canvas,
              borderColor: open || isFiltered ? activeFocusBorder : colors.hairline,
              opacity: disabled ? 0.5 : 1,
            },
          ]}
          accessibilityRole="combobox"
          accessibilityState={{ expanded: open }}
          accessibilityLabel={`${label}: ${selectedOption?.label || placeholder || ''}`}
        >
          <View style={styles.triggerLeft}>
            {showPrefix ? (
              <Text variant="caption" style={{ color: colors.mute }}>
                {label}:
              </Text>
            ) : null}
            {selectedOption?.dotColor ? (
              <View style={[styles.statusDot, { backgroundColor: selectedOption.dotColor }]} />
            ) : null}
            <Text
              variant="caption"
              style={[
                styles.triggerValue,
                {
                  color: isFiltered
                    ? isDark ? '#38bdf8' : '#0284c7'
                    : selectedOption
                      ? colors.ink
                      : colors.mute,
                },
              ]}
              numberOfLines={1}
            >
              {selectedOption?.label || placeholder || label}
            </Text>
          </View>
          <Icon
            name="chevron-down"
            size={13}
            color={open || isFiltered ? (isDark ? '#38bdf8' : '#0284c7') : colors.mute}
            state={open ? 'open' : 'closed'}
          />
        </Pressable>
      </View>

      {menuMounted ? (
        presentation === 'modal' ? (
          <Modal
            visible
            transparent
            animationType="fade"
            onRequestClose={() => setOpen(false)}
            statusBarTranslucent
          >
            {overlayContent}
          </Modal>
        ) : (
          <Portal name={`dropdown-selector-${instanceId}`}>{overlayContent}</Portal>
        )
      ) : null}
    </View>
  );
});

DropdownFilterSelector.displayName = 'DropdownFilterSelector';

const styles = StyleSheet.create({
  container: {
    flex: 1,
    width: '100%',
  },
  triggerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
  },
  triggerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
    marginRight: 4,
  },
  triggerValue: {
    flexShrink: 1,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  portalRoot: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 9995,
  },
  dropdownMenu: {
    position: 'absolute',
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    padding: 4,
    zIndex: 99999,
    ...Platform.select({
      web: {
        boxShadow: '0 8px 24px rgba(0, 0, 0, 0.14)',
      },
      default: {
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: 6 },
        shadowOpacity: 0.18,
        shadowRadius: 14,
        elevation: 16,
      },
    }),
  },
  menuSearchWrapper: {
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderBottomWidth: 1,
  },
  menuScroll: {
    flexGrow: 0,
  },
  optionItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: radiusNumeric.sm,
    minHeight: 38,
  },
  optionLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flex: 1,
    marginRight: 6,
  },
  optionDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  noOptions: {
    padding: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
