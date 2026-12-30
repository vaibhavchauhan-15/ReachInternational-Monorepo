import React, { useState, useRef, useEffect, useCallback, useId } from 'react';
import {
  View,
  StyleSheet,
  Platform,
  Dimensions,
} from 'react-native';
import { Portal } from '@rn-primitives/portal';
import Animated, { FadeIn, FadeOut, ReduceMotion } from 'react-native-reanimated';
import {
  INTERACTIVE_MOTION,
  INTERACTIVE_RADII,
  spacingNumeric,
} from '@reachinternational/design-tokens';
import type { DashboardTimeframe } from '@reachinternational/types';
import { DASHBOARD_TIMEFRAMES, DASHBOARD_TIMEFRAME_META } from '@reachinternational/utils';
import { useThemeColors } from '../../ui/ThemeProvider';
import { Text } from '../../ui/Text';
import { Pressable } from '../../ui/touch/Pressable';
import { Calendar, Check, Icon } from '../../ui/icon';
import { useOverlayHost } from '../../ui/overlay/OverlayHost';
import { haptics } from '../../../lib/haptics';
import { resolveChartBadgeTokens } from './chartTheme';

export interface TimeframeDropdownProps {
  value: DashboardTimeframe;
  onChange: (value: DashboardTimeframe) => void;
  ariaLabel?: string;
}

const OPTIONS = DASHBOARD_TIMEFRAMES.map((tf) => DASHBOARD_TIMEFRAME_META[tf]);

export const TimeframeDropdown: React.FC<TimeframeDropdownProps> = React.memo(({
  value,
  onChange,
  ariaLabel = 'Select timeframe',
}) => {
  const instanceId = useId();
  const { registerOverlay, unregisterOverlay } = useOverlayHost();
  const colors = useThemeColors();
  const primaryBadgeTokens = resolveChartBadgeTokens('primary', colors);
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState({ top: 0, left: 0, width: 176 });
  const buttonRef = useRef<any>(null);

  const selected = DASHBOARD_TIMEFRAME_META[value] ?? DASHBOARD_TIMEFRAME_META.month;

  useEffect(() => {
    const id = `dash-tf-${instanceId}`;
    if (open) {
      registerOverlay({ id, onDismiss: () => setOpen(false) });
    } else {
      unregisterOverlay(id);
    }
    return () => unregisterOverlay(id);
  }, [open, instanceId, registerOverlay, unregisterOverlay]);

  useEffect(() => {
    if (!open || Platform.OS !== 'web' || typeof document === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const computePosition = useCallback((x: number, y: number, w: number, h: number) => {
    const winW =
      Platform.OS === 'web' && typeof window !== 'undefined'
        ? window.innerWidth
        : Dimensions.get('window').width;
    const winH =
      Platform.OS === 'web' && typeof window !== 'undefined'
        ? window.innerHeight
        : Dimensions.get('window').height;

    const menuW = Math.min(188, winW - 16);
    let left = x + w - menuW;
    if (left < 8) left = 8;
    if (left + menuW > winW - 8) left = Math.max(8, winW - menuW - 8);

    const estH = 216;
    const spaceBelow = winH - (y + h) - 12;
    const top = spaceBelow < estH && y > estH + 12 ? Math.max(8, y - estH - 4) : y + h + 4;

    setCoords({ top: Math.round(top), left: Math.round(left), width: Math.round(menuW) });
    setOpen(true);
  }, []);

  const handleToggle = useCallback(() => {
    if (open) {
      setOpen(false);
      return;
    }
    try {
      haptics.tap();
    } catch {
      // ignore
    }
    if (!buttonRef.current) {
      setOpen(true);
      return;
    }
    if (Platform.OS === 'web' && typeof (buttonRef.current as any).getBoundingClientRect === 'function') {
      const rect = (buttonRef.current as any).getBoundingClientRect();
      computePosition(rect.left, rect.top, rect.width, rect.height);
      return;
    }
    buttonRef.current.measureInWindow((x: number, y: number, width: number, height: number) => {
      computePosition(x, y, width, height);
    });
  }, [open, computePosition]);

  const handleSelect = useCallback(
    (tf: DashboardTimeframe) => {
      try {
        haptics.select();
      } catch {
        // ignore
      }
      onChange(tf);
      setOpen(false);
    },
    [onChange]
  );

  return (
    <View style={styles.container}>
      <View ref={buttonRef} collapsable={false}>
        <Pressable
          variant="outline"
          hitSlopToMin48
          pressScale={INTERACTIVE_MOTION.pressScalePill}
          activeOpacity={INTERACTIVE_MOTION.pressOpacity}
          onPress={handleToggle}
          accessibilityRole="combobox"
          accessibilityState={{ expanded: open }}
          accessibilityLabel={`${ariaLabel}: ${selected.label}`}
          style={[
            styles.triggerBtn,
            {
              backgroundColor: open ? primaryBadgeTokens.bg : colors.canvas,
              borderColor: open ? colors.primary : colors.hairline,
            },
          ]}
        >
          <Calendar size={12} color={open ? colors.primary : colors.mute} />
          <Text
            variant="mono"
            weight="semibold"
            style={{ color: open ? colors.primary : colors.ink }}
          >
            {selected.shortLabel}
          </Text>
          <Icon
            name="chevron-down"
            size={12}
            color={open ? colors.primary : colors.mute}
            state={open ? 'open' : 'closed'}
          />
        </Pressable>
      </View>

      {open ? (
        <Portal name={`dashboard-timeframe-${instanceId}`}>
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
              accessibilityLabel="Close timeframe menu"
            >
              <View style={StyleSheet.absoluteFill} />
            </Pressable>

            <Animated.View
              entering={FadeIn.duration(180).reduceMotion(ReduceMotion.System)}
              exiting={FadeOut.duration(140).reduceMotion(ReduceMotion.System)}
              style={[
                styles.menu,
                {
                  top: coords.top,
                  left: coords.left,
                  width: coords.width,
                  backgroundColor: colors.canvasElevated,
                  borderColor: colors.hairline,
                  shadowColor: colors.ink,
                },
              ]}
            >
              <View style={[styles.menuHeader, { borderBottomColor: colors.hairline }]}>
                <Text variant="micro" weight="semibold" style={[styles.uppercase, { color: colors.mute }]}>
                  Timeframe
                </Text>
              </View>

              <View style={styles.menuList}>
                {OPTIONS.map((opt) => {
                  const isSelected = opt.value === value;
                  return (
                    <Pressable
                      key={opt.value}
                      variant="selectorOption"
                      haptic="select"
                      pressScale={INTERACTIVE_MOTION.pressScaleRow}
                      activeOpacity={INTERACTIVE_MOTION.pressOpacity}
                      onPress={() => handleSelect(opt.value)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: isSelected }}
                      accessibilityLabel={`${opt.label} (${opt.description})`}
                      style={[
                        styles.optionRow,
                        {
                          backgroundColor: isSelected ? primaryBadgeTokens.bg : 'transparent',
                        },
                      ]}
                    >
                      <View style={styles.optionTextGroup}>
                        <Text
                          variant="mono"
                          weight="semibold"
                          style={[
                            styles.optionCode,
                            { color: isSelected ? colors.primary : colors.ink },
                          ]}
                        >
                          {opt.label}
                        </Text>
                        <Text variant="micro" style={{ color: colors.mute }} numberOfLines={1}>
                          {opt.description}
                        </Text>
                      </View>
                      {isSelected ? (
                        <Check size={14} color={colors.primary} strokeWidth={2.5} animate="mount" />
                      ) : null}
                    </Pressable>
                  );
                })}
              </View>
            </Animated.View>
          </View>
        </Portal>
      ) : null}
    </View>
  );
});

TimeframeDropdown.displayName = 'TimeframeDropdown';

const styles = StyleSheet.create({
  container: {
    flexShrink: 0,
  },
  triggerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: INTERACTIVE_RADII.pill,
    borderWidth: 1,
  },
  portalRoot: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 9996,
  },
  menu: {
    position: 'absolute',
    borderRadius: INTERACTIVE_RADII.popover,
    borderWidth: 1,
    padding: 4,
    zIndex: 99999,
    ...Platform.select({
      web: {
        boxShadow: '0 8px 24px rgba(0, 0, 0, 0.14)',
      },
      default: {
        shadowOffset: { width: 0, height: 6 },
        shadowOpacity: 0.18,
        shadowRadius: 14,
        elevation: 16,
      },
    }),
  },
  menuHeader: {
    paddingHorizontal: spacingNumeric.xs,
    paddingVertical: 5,
    borderBottomWidth: 1,
    marginBottom: 4,
  },
  uppercase: {
    textTransform: 'uppercase',
  },
  menuList: {
    gap: 2,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    minHeight: 44,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: INTERACTIVE_RADII.popoverOption,
  },
  optionTextGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  optionCode: {
    minWidth: 38,
  },
});
