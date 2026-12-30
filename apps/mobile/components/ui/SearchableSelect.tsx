/**
 * ReachInternational Mobile — Canonical Reusable SearchableSelect
 * Reusable dropdown/bottom-sheet picker matching web SearchableSelect.
 * Supports:
 * - Dropdown presentation (default): sleek anchored dropdown popover menu
 * - Modal presentation: bottom-sheet picker for full-screen dialogs
 * - Searchable filtering
 * - Icons, labels, descriptions, badges, status dots
 * - 44px min touch targets
 * - Native haptic feedback
 * - Light and Dark theme adaptation.
 */

import React, { useState, useMemo, useRef, useEffect, useCallback, useId } from 'react';
import {
  View,
  StyleSheet,
  FlatList,
  ScrollView,
  TextInput,
  Platform,
  useWindowDimensions,
  Dimensions,
  Keyboard,
  type ViewStyle,
  type TextStyle,
} from 'react-native';
import { Portal } from '@rn-primitives/portal';
import { haptics } from '../../lib/haptics';
import { DARK_THEME, useThemeColors } from './ThemeProvider';
import { Text, useTypeStyle } from './Text';
import { Icon } from './icon';
import { Touchable } from './Touchable';
import { AppModal } from './AppModal';
import { useOverlayHost } from './overlay/OverlayHost';
import { MotionPopoverSurface, usePopoverSurfaceMotion } from './overlay/MotionPopoverSurface';
import { ChevronDown, Search, X, Check } from './icon';
import { Badge } from './Badge';
import { Skeleton } from './Skeleton';
import { filterItemsBySearch } from '@reachinternational/utils';

const OPTION_SKELETON_WIDTHS: ReadonlyArray<`${number}%`> = ['58%', '46%', '64%', '50%'];

function computeOptionSkeletonCount(
  isLoading: boolean,
  loadedCount: number,
  expectedCount?: number
): number {
  if (!isLoading) return 0;
  if (typeof expectedCount === 'number' && expectedCount >= 0) {
    const remaining = expectedCount - loadedCount;
    if (remaining <= 0) return loadedCount === 0 ? 3 : 0;
    return Math.min(remaining, 4);
  }
  return 3;
}

const SelectOptionSkeletonRows: React.FC<{
  count: number;
  compactText: boolean;
  borderColor: string;
  isModal?: boolean;
}> = ({ count, compactText, borderColor, isModal = false }) => {
  if (count <= 0) return null;
  return (
    <View
      accessibilityState={{ busy: true }}
      accessibilityLabel="Loading options"
    >
      {Array.from({ length: count }).map((_, idx) => (
        <View
          key={`select-opt-skeleton-${idx}`}
          style={[
            isModal ? styles.itemRow : styles.dropdownItemRow,
            { borderBottomColor: borderColor },
          ]}
        >
          <View style={styles.skeletonCol}>
            <View style={styles.skeletonTitleRow}>
              <Skeleton
                width={OPTION_SKELETON_WIDTHS[idx % OPTION_SKELETON_WIDTHS.length]}
                height={compactText ? 12 : 14}
                borderRadius={4}
              />
              <Skeleton width={56} height={16} borderRadius={9999} />
            </View>
            <Skeleton width="38%" height={compactText ? 9 : 10} borderRadius={4} />
          </View>
        </View>
      ))}
    </View>
  );
};

function extractSelectOptionFields(opt: SelectOption) {
  return [opt.label, opt.description, opt.code, opt.badge, opt.value];
}

export interface SelectOption {
  value: string;
  label: string;
  description?: string;
  icon?: React.ReactNode;
  badge?: string;
  badgeVariant?: 'neutral' | 'success' | 'warning' | 'info';
  code?: string;
  dotColor?: string;
}

export interface SearchableSelectProps {
  label?: string;
  required?: boolean;
  options: SelectOption[];
  value: string;
  onChange: (value: string, option?: SelectOption | null) => void;
  placeholder?: string;
  leftIcon?: React.ReactNode;
  error?: string;
  disabled?: boolean;
  searchable?: boolean;
  modalTitle?: string;
  searchPlaceholder?: string;
  rightElement?: React.ReactNode;
  containerStyle?: ViewStyle;
  triggerStyle?: ViewStyle;
  labelStyle?: TextStyle;
  presentation?: 'dropdown' | 'modal';
  onDropdownOpen?: () => void;
  inlineDescription?: boolean;
  compactText?: boolean;
  surface?: 'canvas' | 'elevated';
  isLoading?: boolean;
  expectedCount?: number;
}

export const SearchableSelect: React.FC<SearchableSelectProps> = ({
  label,
  required = false,
  options = [],
  value = '',
  onChange,
  placeholder = 'Select option...',
  leftIcon,
  error,
  disabled = false,
  searchable = true,
  modalTitle,
  searchPlaceholder = 'Search...',
  rightElement,
  containerStyle,
  triggerStyle,
  labelStyle,
  presentation = 'dropdown',
  onDropdownOpen,
  inlineDescription = false,
  compactText = false,
  surface = 'canvas',
  isLoading = false,
  expectedCount,
}) => {
  const instanceId = useId();
  const { registerOverlay, unregisterOverlay } = useOverlayHost();
  const colors = useThemeColors();
  const isDark = colors === DARK_THEME.colors;
  const windowDim = useWindowDimensions();
  const [modalVisible, setModalVisible] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [dropdownPosition, setDropdownPosition] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
  }>({ top: 0, left: 0, width: 300, maxHeight: 260 });

  const isDropdownActive = presentation === 'dropdown' && isOpen;
  const { mounted: dropdownMounted, animatedStyle: dropdownAnimStyle } =
    usePopoverSurfaceMotion(isDropdownActive, -6);

  useEffect(() => {
    if (isDropdownActive) {
      registerOverlay({
        id: `searchable-select-${instanceId}`,
        onDismiss: () => {
          setIsOpen(false);
          setSearchQuery('');
        },
      });
    } else {
      unregisterOverlay(`searchable-select-${instanceId}`);
    }
    return () => unregisterOverlay(`searchable-select-${instanceId}`);
  }, [isDropdownActive, instanceId, registerOverlay, unregisterOverlay]);

  const containerRef = useRef<any>(null);
  const triggerRef = useRef<any>(null);
  const bodyTypeStyle = useTypeStyle('body');

  const selectedOption = useMemo(() => {
    return options.find((opt) => opt.value === value) || null;
  }, [options, value]);

  const filteredOptions = useMemo(() => {
    if (!searchQuery.trim()) return options;
    return filterItemsBySearch(options, searchQuery, extractSelectOptionFields);
  }, [options, searchQuery]);

  const showSearch =
    searchable &&
    (options.length > 4 ||
      (isLoading && typeof expectedCount === 'number' && expectedCount > 4) ||
      Boolean(searchQuery));

  const skeletonCount = computeOptionSkeletonCount(
    isLoading,
    searchQuery.trim() ? options.length : filteredOptions.length,
    expectedCount
  );

  // Track keyboard height on native
  useEffect(() => {
    const showSub = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      (e) => {
        setKeyboardHeight(e.endCoordinates.height);
      }
    );
    const hideSub = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => {
        setKeyboardHeight(0);
      }
    );

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  // Compute dynamic dropdown position relative to visible viewport and soft keyboard
  const computeDropdownPosition = useCallback(() => {
    const anchor = triggerRef.current || containerRef.current;
    if (!anchor) return;

    const calculate = (x: number, y: number, width: number, height: number) => {
      const currentWindowW =
        Platform.OS === 'web' && typeof window !== 'undefined'
          ? window.innerWidth
          : Dimensions.get('window').width;

      const currentWindowH =
        Platform.OS === 'web' && typeof window !== 'undefined'
          ? ((window as any).visualViewport?.height || window.innerHeight)
          : Dimensions.get('window').height;

      const effectiveWindowH = Math.max(240, currentWindowH - keyboardHeight);
      const menuWidth = Math.min(width, currentWindowW - 16);

      let left = Math.max(8, Math.min(x, currentWindowW - menuWidth - 8));

      // Calculate space below and above relative to the effective visible window
      const spaceBelow = effectiveWindowH - (y + height) - 8;
      const spaceAbove = y - 8;

      const shouldOpenUpwards = spaceBelow < 180 && spaceAbove > spaceBelow;
      const availableSpace = shouldOpenUpwards ? spaceAbove : spaceBelow;
      const maxHeight = Math.min(260, Math.max(120, availableSpace));

      const top = shouldOpenUpwards
        ? Math.max(8, y - maxHeight - 4)
        : y + height + 4;

      setDropdownPosition({
        top: Math.round(top),
        left: Math.round(left),
        width: Math.round(menuWidth),
        maxHeight: Math.round(maxHeight),
      });
    };

    if (Platform.OS === 'web' && (anchor as any).getBoundingClientRect) {
      const rect = (anchor as any).getBoundingClientRect();
      calculate(rect.left, rect.top, rect.width, rect.height);
    } else if (typeof anchor.measureInWindow === 'function') {
      anchor.measureInWindow((x: any, y: any, width: any, height: any) => {
        calculate(x, y, width, height);
      });
    }
  }, [keyboardHeight]);

  // Recalculate dropdown position whenever keyboard height changes or window resizes
  useEffect(() => {
    if (isOpen && presentation === 'dropdown') {
      computeDropdownPosition();
    }
  }, [isOpen, presentation, keyboardHeight, computeDropdownPosition]);

  // Web listeners for visualViewport resize and scroll
  useEffect(() => {
    if (Platform.OS !== 'web' || !isOpen || presentation !== 'dropdown' || typeof window === 'undefined') return;

    const handleResize = () => {
      computeDropdownPosition();
    };

    window.addEventListener('resize', handleResize);
    window.addEventListener('scroll', handleResize, true);
    if ((window as any).visualViewport) {
      (window as any).visualViewport.addEventListener('resize', handleResize);
      (window as any).visualViewport.addEventListener('scroll', handleResize);
    }

    return () => {
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('scroll', handleResize, true);
      if ((window as any).visualViewport) {
        (window as any).visualViewport.removeEventListener('resize', handleResize);
        (window as any).visualViewport.removeEventListener('scroll', handleResize);
      }
    };
  }, [isOpen, presentation, computeDropdownPosition]);

  // Click-outside and keyboard escape dismissal on Web
  useEffect(() => {
    if (Platform.OS !== 'web' || !isOpen || presentation !== 'dropdown') return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
        setSearchQuery('');
      }
    };

    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, presentation]);

  const handleToggle = () => {
    if (disabled) return;
    haptics.select();
    setSearchQuery('');

    if (presentation === 'modal') {
      if (!modalVisible) {
        onDropdownOpen?.();
      }
      setModalVisible((prev) => !prev);
      return;
    }

    if (isOpen) {
      setIsOpen(false);
      return;
    }

    onDropdownOpen?.();
    computeDropdownPosition();
    setIsOpen(true);
  };

  const handleSelect = (option: SelectOption) => {
    haptics.select();
    onChange(option.value, option);
    setModalVisible(false);
    setIsOpen(false);
    setSearchQuery('');
  };

  const cardBorder = colors.hairline;
  const triggerBg = surface === 'elevated' ? colors.canvasElevated : colors.canvas;
  const iconColor = colors.mute;

  const isDropdownActiveNow = presentation === 'dropdown' && isOpen;
  const hasSelectedSubtitle = Boolean(selectedOption?.description);

  return (
    <View
      ref={containerRef}
      style={[
        styles.container,
        containerStyle,
      ]}
    >
      {label && (
        <View style={styles.labelRow}>
          <View style={styles.labelLeft}>
            <Text variant="label" style={[{ color: colors.ink }, labelStyle]}>
              {label}
              {required && <Text variant="label" style={{ color: colors.error }}> *</Text>}
            </Text>
          </View>
          {rightElement && (
            <View style={styles.labelRight}>
              {rightElement}
            </View>
          )}
        </View>
      )}

      {/* Trigger Area */}
      <View ref={triggerRef} style={styles.triggerWrapper} collapsable={false}>
        {/* Trigger Button */}
        <Touchable
          preset="card"
          onPress={handleToggle}
          disabled={disabled}
          style={[
            styles.trigger,
            hasSelectedSubtitle && styles.triggerWithSubtitle,
            {
              backgroundColor: triggerBg,
              borderColor: error
                ? colors.error
                : isDropdownActiveNow
                ? (isDark ? 'rgba(56, 189, 248, 0.55)' : 'rgba(2, 132, 199, 0.45)')
                : cardBorder,
              opacity: disabled ? 0.6 : 1,
            },
            triggerStyle,
          ]}
        >
          <View style={styles.triggerLeft}>
            {leftIcon && <View style={styles.leftIconWrapper}>{leftIcon}</View>}
            {selectedOption?.dotColor && (
              <View style={[styles.statusDot, { backgroundColor: selectedOption.dotColor }]} />
            )}
            <View style={{ flex: 1, justifyContent: 'center' }}>
              <View style={styles.triggerTitleRow}>
                <Text
                  variant={compactText ? 'label' : 'body'}
                  weight={compactText ? 'semibold' : undefined}
                  style={[
                    styles.triggerText,
                    {
                      color: selectedOption
                        ? colors.ink
                        : colors.mute,
                    },
                  ]}
                  numberOfLines={1}
                >
                  {selectedOption ? selectedOption.label : placeholder}
                </Text>
                {selectedOption?.code && (
                  <Badge
                    variant="info"
                    solid
                    size="sm"
                    shape="pill"
                    label={selectedOption.code}
                  />
                )}
                {selectedOption?.badge && (
                  <Badge
                    variant={selectedOption.badgeVariant || 'neutral'}
                    solid
                    size="sm"
                    shape="pill"
                    label={selectedOption.badge}
                  />
                )}
                {selectedOption?.description && inlineDescription && (
                  <Text
                    variant={compactText ? 'micro' : 'caption'}
                    style={[
                      styles.triggerDesc,
                      { color: isDark ? '#a1a1aa' : '#71717a', flexShrink: 1 },
                    ]}
                    numberOfLines={1}
                  >
                    {' · '}{selectedOption.description}
                  </Text>
                )}
              </View>
              {selectedOption?.description && !inlineDescription ? (
                <Text
                  variant={compactText ? 'micro' : 'caption'}
                  style={[
                    styles.triggerDesc,
                    { color: isDark ? '#71717a' : '#888888', marginTop: 2 },
                  ]}
                  numberOfLines={1}
                >
                  {selectedOption.description}
                </Text>
              ) : null}
            </View>
          </View>
          <Icon
            name="chevron-down"
            state={isDropdownActiveNow ? 'open' : 'closed'}
            variant="body"
            color={iconColor}
          />
        </Touchable>

        {/* Anchored Zero-Modal Portal Popover Menu with 60fps Reanimated Glide */}
        {dropdownMounted && presentation === 'dropdown' && (
          <Portal name={`searchable-select-${instanceId}`}>
            <View
              style={[
                styles.portalOverlayRoot,
                Platform.OS === 'web' ? ({ position: 'fixed' } as any) : null,
              ]}
              pointerEvents="box-none"
            >
              <Touchable
                variant="card"
                haptic={false}
                style={StyleSheet.absoluteFill}
                onPress={() => {
                  setIsOpen(false);
                  setSearchQuery('');
                }}
                accessibilityLabel="Close dropdown menu"
              >
                <View style={StyleSheet.absoluteFill} />
              </Touchable>

              <MotionPopoverSurface
                style={[
                  styles.dropdownMenu,
                  {
                    position: 'absolute',
                    top: dropdownPosition.top,
                    left: dropdownPosition.left,
                    width: dropdownPosition.width,
                    maxHeight: dropdownPosition.maxHeight,
                    backgroundColor: colors.canvasElevated,
                    borderColor: colors.hairline,
                    zIndex: 99999,
                    ...Platform.select({
                      web: {
                        boxShadow: isDark
                          ? '0 10px 25px -5px rgba(0, 0, 0, 0.65), 0 8px 10px -6px rgba(0, 0, 0, 0.6)'
                          : '0 10px 25px -5px rgba(0, 0, 0, 0.12), 0 8px 10px -6px rgba(0, 0, 0, 0.08)',
                      } as any,
                      ios: {
                        shadowColor: '#000000',
                        shadowOffset: { width: 0, height: 6 },
                        shadowOpacity: 0.18,
                        shadowRadius: 12,
                      },
                      android: {
                        elevation: 16,
                      },
                    }),
                  },
                ]}
                animatedStyle={dropdownAnimStyle}
              >
              {/* Optional Search Bar */}
              {showSearch && (
                <View style={styles.dropdownSearchRow}>
                  <View
                    style={[
                      styles.dropdownSearchBox,
                      {
                        backgroundColor: colors.canvas,
                        borderColor: colors.hairline,
                      },
                    ]}
                  >
                    <Icon name={Search} variant="body" color={iconColor} />
                    <TextInput
                      style={[styles.dropdownSearchInput, bodyTypeStyle, { color: colors.ink }]}
                      placeholder={searchPlaceholder}
                      placeholderTextColor={iconColor}
                      value={searchQuery}
                      onChangeText={setSearchQuery}
                      autoFocus={Platform.OS === 'web'}
                    />
                    {searchQuery ? (
                      <Touchable preset="icon" onPress={() => setSearchQuery('')} accessibilityLabel="Clear Search">
                        <Icon name={X} variant="caption" color={iconColor} />
                      </Touchable>
                    ) : null}
                  </View>
                </View>
              )}

              {/* Scrollable Options List */}
              <ScrollView
                style={[
                  styles.dropdownScroll,
                  { maxHeight: Math.max(80, dropdownPosition.maxHeight - (showSearch ? 52 : 0)) }
                ]}
                nestedScrollEnabled={true}
                keyboardShouldPersistTaps="handled"
              >
                {filteredOptions.length === 0 ? (
                  isLoading ? (
                    <SelectOptionSkeletonRows
                      count={skeletonCount > 0 ? skeletonCount : 3}
                      compactText={compactText}
                      borderColor={colors.hairlineSoft}
                    />
                  ) : (
                    <View style={styles.emptyContainer}>
                      <Text variant="body" style={[styles.emptyText, { color: colors.mute }]}>
                        No options found
                      </Text>
                    </View>
                  )
                ) : (
                  <>
                  {filteredOptions.map((item) => {
                    const isSelected = item.value === value;
                    return (
                      <Touchable
                        key={item.value}
                        preset="row"
                        onPress={() => handleSelect(item)}
                        style={[
                          styles.dropdownItemRow,
                          { borderBottomColor: colors.hairlineSoft },
                          isSelected && {
                            backgroundColor: isDark
                              ? 'rgba(2, 132, 199, 0.14)'
                              : '#f0f9ff',
                          },
                        ]}
                      >
                        <View style={styles.itemLeft}>
                          {item.icon && <View style={styles.itemIcon}>{item.icon}</View>}
                          {item.dotColor && (
                            <View style={[styles.statusDot, { backgroundColor: item.dotColor }]} />
                          )}
                          <View style={{ flex: 1 }}>
                            <View style={styles.itemTitleRow}>
                              <Text
                                variant={compactText ? 'label' : isSelected ? 'subheading' : 'body'}
                                weight={compactText ? 'semibold' : undefined}
                                style={[
                                  styles.itemTitle,
                                  {
                                    color: isSelected ? '#0284c7' : colors.ink,
                                  },
                                ]}
                              >
                                {item.label}
                              </Text>
                              {item.code && (
                                <Badge
                                  variant="info"
                                  solid
                                  size="sm"
                                  shape="pill"
                                  label={item.code}
                                />
                              )}
                              {item.badge && (
                                <Badge
                                  variant={item.badgeVariant || 'neutral'}
                                  solid
                                  size="sm"
                                  shape="pill"
                                  label={item.badge}
                                />
                              )}
                            </View>
                            {item.description ? (
                              <Text
                                variant={compactText ? 'micro' : 'caption'}
                                style={[
                                  styles.itemDesc,
                                  { color: isDark ? '#71717a' : '#888888' },
                                ]}
                              >
                                {item.description}
                              </Text>
                            ) : null}
                          </View>
                        </View>
                        {isSelected && <Icon name={Check} variant="body" color="#0284c7" strokeWidth={2.5} />}
                      </Touchable>
                    );
                  })}
                  {skeletonCount > 0 ? (
                    <SelectOptionSkeletonRows
                      count={skeletonCount}
                      compactText={compactText}
                      borderColor={colors.hairlineSoft}
                    />
                  ) : null}
                  </>
                )}
              </ScrollView>
              </MotionPopoverSurface>
            </View>
          </Portal>
        )}
      </View>

      {error ? <Text variant="caption" style={styles.errorText}>{error}</Text> : null}

      {/* Modal Bottom Sheet (only when presentation="modal") */}
      {presentation === 'modal' && (
        <AppModal
          visible={modalVisible}
          onClose={() => setModalVisible(false)}
          variant="bottom"
        >
          <View
            style={[
              styles.modalSheet,
              {
                backgroundColor: isDark ? '#171717' : '#ffffff',
                borderColor: cardBorder,
              },
            ]}
          >
            {/* Sheet Header */}
            <View
              style={[
                styles.modalHeader,
                { borderBottomColor: isDark ? '#262626' : '#f0f0f0' },
              ]}
            >
              <Text variant="heading" style={[styles.modalTitle, { color: colors.ink }]}>
                {modalTitle || label || 'Select Option'}
              </Text>
              <Touchable
                preset="icon"
                onPress={() => setModalVisible(false)}
                style={styles.closeBtn}
                accessibilityLabel="Close"
              >
                <Icon name={X} variant="subheading" color={colors.ink} />
              </Touchable>
            </View>

              {/* Optional Search Bar */}
              {showSearch && (
                <View style={styles.searchRow}>
                  <View
                    style={[
                      styles.searchBox,
                      {
                        backgroundColor: isDark ? '#121212' : '#f4f4f5',
                        borderColor: cardBorder,
                      },
                    ]}
                  >
                    <Icon name={Search} variant="body" color={iconColor} />
                    <TextInput
                      style={[styles.searchInput, bodyTypeStyle, { color: colors.ink }]}
                      placeholder={searchPlaceholder}
                      placeholderTextColor={iconColor}
                      value={searchQuery}
                      onChangeText={setSearchQuery}
                    />
                    {searchQuery ? (
                      <Touchable preset="icon" onPress={() => setSearchQuery('')} accessibilityLabel="Clear Search">
                        <Icon name={X} variant="caption" color={iconColor} />
                      </Touchable>
                    ) : null}
                  </View>
                </View>
              )}

              {/* Options List */}
              <FlatList
                data={filteredOptions}
                keyExtractor={(item) => item.value}
                keyboardShouldPersistTaps="handled"
                style={styles.list}
                renderItem={({ item }) => {
                  const isSelected = item.value === value;
                  return (
                    <Touchable
                      preset="row"
                      onPress={() => handleSelect(item)}
                      style={[
                        styles.itemRow,
                        { borderBottomColor: isDark ? '#262626' : '#f0f0f0' },
                        isSelected && {
                          backgroundColor: isDark
                            ? 'rgba(2, 132, 199, 0.15)'
                            : '#f0f9ff',
                        },
                      ]}
                    >
                      <View style={styles.itemLeft}>
                        {item.icon && <View style={styles.itemIcon}>{item.icon}</View>}
                        {item.dotColor && (
                          <View style={[styles.statusDot, { backgroundColor: item.dotColor }]} />
                        )}
                        <View style={{ flex: 1 }}>
                          <View style={styles.itemTitleRow}>
                            <Text
                              variant={isSelected ? "subheading" : "body"}
                              style={[
                                styles.itemTitle,
                                {
                                  color: isSelected ? '#0284c7' : colors.ink,
                                },
                              ]}
                            >
                              {item.label}
                            </Text>
                            {item.code && (
                              <Badge
                                variant="info"
                                solid
                                size="sm"
                                shape="pill"
                                label={item.code}
                              />
                            )}
                            {item.badge && (
                              <Badge
                                variant={item.badgeVariant || 'neutral'}
                                solid
                                size="sm"
                                shape="pill"
                                label={item.badge}
                              />
                            )}
                          </View>
                          {item.description ? (
                            <Text
                              variant="caption"
                              style={[
                                styles.itemDesc,
                                { color: isDark ? '#71717a' : '#888888' },
                              ]}
                            >
                              {item.description}
                            </Text>
                          ) : null}
                        </View>
                      </View>
                      {isSelected && <Icon name={Check} variant="body" color="#0284c7" strokeWidth={2.5} />}
                    </Touchable>
                  );
                }}
                ListEmptyComponent={
                  isLoading ? (
                    <SelectOptionSkeletonRows
                      count={skeletonCount > 0 ? skeletonCount : 3}
                      compactText={compactText}
                      borderColor={isDark ? '#262626' : '#f0f0f0'}
                      isModal
                    />
                  ) : (
                    <View style={styles.emptyContainer}>
                      <Text variant="body" style={[styles.emptyText, { color: colors.mute }]}>
                        No options found
                      </Text>
                    </View>
                  )
                }
                ListFooterComponent={
                  isLoading && filteredOptions.length > 0 && skeletonCount > 0 ? (
                    <SelectOptionSkeletonRows
                      count={skeletonCount}
                      compactText={compactText}
                      borderColor={isDark ? '#262626' : '#f0f0f0'}
                      isModal
                    />
                  ) : undefined
                }
              />
            </View>
        </AppModal>
      )}
    </View>
  );
};

const styles: any = StyleSheet.create({
  container: {
    marginBottom: 10,
    width: '100%',
    position: 'relative',
  },
  triggerWrapper: {
    width: '100%',
    position: 'relative',
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
    marginBottom: 6,
    gap: 8,
  },
  labelLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
  },
  labelRight: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    flexShrink: 1,
    minWidth: 0,
    maxWidth: '68%',
  },
  label: {},
  trigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 46,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
  },
  triggerWithSubtitle: {
    minHeight: 54,
    paddingVertical: 6,
  },
  triggerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    minWidth: 0,
  },
  triggerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
    flexShrink: 1,
  },
  triggerDesc: {},
  leftIconWrapper: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  triggerText: {},
  errorText: {
    color: '#ef4444',
    marginTop: 4,
  },
  modalBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'transparent',
    zIndex: 9999,
  },
  portalOverlayRoot: {
    ...StyleSheet.absoluteFill,
    zIndex: 9995,
  },
  dropdownMenu: {
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
  },
  dropdownSearchRow: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(150, 150, 150, 0.15)',
  },
  dropdownSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 36,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 8,
    gap: 6,
  },
  dropdownSearchInput: {
    flex: 1,
    height: '100%',
    padding: 0,
    backgroundColor: 'transparent',
    borderWidth: 0,
    ...Platform.select({
      web: {
        outlineStyle: 'none',
      } as any,
    }),
  },
  dropdownScroll: {
    maxHeight: 200,
  },
  dropdownItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderBottomWidth: StyleSheet.hairlineWidth,
    minHeight: 44,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    maxHeight: '75%',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    paddingBottom: 24,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  modalTitle: {},
  closeBtn: {
    padding: 4,
  },
  searchRow: {
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 40,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 10,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    height: '100%',
    padding: 0,
    backgroundColor: 'transparent',
    borderWidth: 0,
    ...Platform.select({
      web: {
        outlineStyle: 'none',
      } as any,
    }),
  },
  list: {
    maxHeight: 380,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  itemLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  itemIcon: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemTitle: {},
  itemDesc: {
    marginTop: 2,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  itemTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  codeBadge: {
    paddingHorizontal: 7,
    paddingVertical: 1,
    borderRadius: 9999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  codeText: {},
  badgePill: {
    paddingHorizontal: 7,
    paddingVertical: 1,
    borderRadius: 9999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    textTransform: 'uppercase',
  },
  emptyContainer: {
    padding: 20,
    alignItems: 'center',
  },
  emptyText: {},
  skeletonCol: {
    flex: 1,
    gap: 6,
  },
  skeletonTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
});
