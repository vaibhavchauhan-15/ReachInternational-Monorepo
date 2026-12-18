/**
 * ReachInternational Mobile — Preferences Settings Screen
 * Route: /settings/preferences
 * 
 * Displays persistent app appearance & ergonomics:
 * 1. Theme Mode (Dark, Light, System)
 * 2. Font Size Scaling (/settings/preferences/font-size)
 * 3. Haptic Feedback (Enable/Disable)
 */

import React, { useCallback, useMemo } from 'react';
import { View, StyleSheet, useWindowDimensions } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import {
  Card,
  DARK_THEME,
  useThemeColors,
  useThemeMode,
  useSetThemeMode,
  Text,
  Switch,
  ToggleSwitch,
  type ToggleSwitchOption,
} from '../../../../components/ui';
import { Pressable } from '../../../../components/ui/touch/Pressable';
import { SettingsScreenContainer } from '../../../../components/settings';
import { radiusNumeric } from '@reachinternational/design-tokens';
import {
  Palette,
  Type,
  Vibrate,
  ChevronRight,
  Sun,
  Moon,
  Monitor,
} from '../../../../components/ui/icon';
import { haptics } from '../../../../lib/haptics';
import { usePreferences } from '../../../../lib/preferences/store';
import { useTypeScale } from '../../../../lib/typography/TypeScaleProvider';

const THEME_OPTIONS = [
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
  { id: 'system', label: 'System' },
];

export default function PreferencesSettingsScreen() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const isCompactPhone = width < 360;
  const isTabletOrDesktop = width >= 640;
  const colors = useThemeColors();
  const isDark = colors === DARK_THEME.colors;
  const mode = useThemeMode();
  const setMode = useSetThemeMode();
  const { hapticsEnabled, setHapticsEnabled } = usePreferences();
  const { preset } = useTypeScale();

  const handleBack = () => {
    router.replace('/settings');
  };

  const handleThemeChange = useCallback((newMode: string, origin?: Parameters<typeof setMode>[1]) => {
    setMode(newMode as 'light' | 'dark' | 'system', origin);
  }, [setMode]);

  const themeToggleOptions = useMemo<ToggleSwitchOption<'light' | 'dark' | 'system'>[]>(
    () =>
      THEME_OPTIONS.map((option) => {
        const isSelected = mode === option.id;
        const IconComponent =
          option.id === 'dark' ? Moon : option.id === 'light' ? Sun : Monitor;

        return {
          id: option.id as 'light' | 'dark' | 'system',
          label: option.label,
          icon: (
            <IconComponent
              size={isCompactPhone ? 14 : 16}
              color={isSelected ? '#ffffff' : isDark ? colors.mute : '#52525b'}
            />
          ),
          accessibilityLabel: `${option.label} theme`,
        };
      }),
    [mode, isCompactPhone, isDark, colors.mute]
  );

  const handleToggleHaptics = useCallback((val: boolean) => {
    setHapticsEnabled(val);
    if (val) {
      haptics.confirm();
    }
  }, [setHapticsEnabled]);

  const fontLabel = {
    small: 'Small (92%)',
    medium: 'Default (100%)',
    large: 'Large (120%)',
  }[preset] || 'Default (100%)';

  return (
    <SettingsScreenContainer
      title="Preferences"
      showBack={true}
      backRoute="/settings"
      onPressBack={handleBack}
      contentContainerStyle={styles.containerContent}
    >
      {/* 1. Theme Card */}
      <Card
        variant="elevated"
        style={[
          styles.themeCard,
          {
            backgroundColor: colors.canvasElevated,
            borderColor: colors.hairline,
          },
        ]}
      >
        <View style={styles.themeHeaderRow}>
          <View
            style={[
              styles.iconBox,
              {
                backgroundColor: isDark
                  ? 'rgba(245, 158, 11, 0.15)'
                  : '#fef3c7',
              },
            ]}
          >
            <Palette size={20} color={isDark ? '#fbbf24' : '#d97706'} />
          </View>
          <View style={styles.textColumn}>
            <Text
              variant="subheading"
              weight="semibold"
              style={[styles.cardTitle, { color: colors.ink }]}
              numberOfLines={1}
            >
              Theme Mode
            </Text>
            <Text
              variant="caption"
              style={[styles.cardSubtitle, { color: colors.mute }]}
              numberOfLines={2}
            >
              Choose Light, Dark, or System
            </Text>
          </View>
        </View>

        <ToggleSwitch<'light' | 'dark' | 'system'>
          options={themeToggleOptions}
          value={mode}
          onChange={handleThemeChange}
          size={isCompactPhone ? 'sm' : 'md'}
          tone="brand"
          fullWidth
          optionStyle={isCompactPhone ? styles.themeToggleOptionCompact : undefined}
          accessibilityLabel="Theme mode"
        />
      </Card>

      {/* 2. Font Size Card */}
      <Pressable
        variant="card"
        haptic="select"
        onPress={() => router.push('/settings/preferences/font-size' as Href)}
        accessibilityRole="button"
        accessibilityLabel={`Navigate to Font Size settings (${fontLabel})`}
        style={[
          styles.navCard,
          {
            backgroundColor: colors.canvasElevated,
            borderColor: colors.hairline,
          },
        ]}
      >
        <View
          style={[
            styles.iconBox,
            {
              backgroundColor: isDark
                ? 'rgba(2, 132, 199, 0.15)'
                : '#e0f2fe',
            },
          ]}
        >
          <Type size={20} color={isDark ? '#38bdf8' : '#0284c7'} />
        </View>
        <View style={styles.textColumn}>
          <Text
            variant="subheading"
            weight="semibold"
            style={[styles.cardTitle, { color: colors.ink }]}
            numberOfLines={1}
          >
            Font Size
          </Text>
          <Text
            variant="caption"
            style={[styles.cardSubtitle, { color: colors.mute }]}
            numberOfLines={2}
          >
            Adjust display text size
          </Text>
        </View>
        {isTabletOrDesktop ? (
          <Text
            variant="mono"
            style={[styles.valueLabel, { color: colors.mute }]}
            numberOfLines={1}
          >
            {fontLabel}
          </Text>
        ) : null}
        <View style={styles.chevronBox}>
          <ChevronRight size={18} color={colors.mute} />
        </View>
      </Pressable>

      {/* 3. Haptic Feedback Card */}
      <View
        style={[
          styles.navCard,
          {
            backgroundColor: colors.canvasElevated,
            borderColor: colors.hairline,
          },
        ]}
      >
        <View
          style={[
            styles.iconBox,
            {
              backgroundColor: isDark
                ? 'rgba(236, 72, 153, 0.15)'
                : '#fce7f3',
            },
          ]}
        >
          <Vibrate size={20} color={isDark ? '#f472b6' : '#db2777'} />
        </View>
        <View style={styles.textColumn}>
          <Text
            variant="subheading"
            weight="semibold"
            style={[styles.cardTitle, { color: colors.ink }]}
            numberOfLines={1}
          >
            Haptic Feedback
          </Text>
          <Text
            variant="caption"
            style={[styles.cardSubtitle, { color: colors.mute }]}
            numberOfLines={2}
          >
            Tactile vibration on taps
          </Text>
        </View>
        <View style={styles.switchWrapper}>
          <Switch
            value={hapticsEnabled}
            onValueChange={handleToggleHaptics}
            haptic={false}
            accessibilityLabel="Toggle Haptic Feedback"
          />
        </View>
      </View>
    </SettingsScreenContainer>
  );
}

const styles = StyleSheet.create({
  containerContent: {
    gap: 12,
  },
  themeCard: {
    padding: 16,
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
    gap: 14,
  },
  themeHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  themeToggleOptionCompact: {
    paddingHorizontal: 6,
  },
  navCard: {
    minHeight: 64,
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 14,
  },
  iconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textColumn: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  cardTitle: {
    flexShrink: 1,
  },
  cardSubtitle: {
    marginTop: 1,
  },
  valueLabel: {
    flexShrink: 0,
  },
  switchWrapper: {
    marginLeft: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  chevronBox: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
