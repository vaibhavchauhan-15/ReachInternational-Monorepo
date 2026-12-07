/**
 * ReachInternational Mobile — Preferences Settings Screen
 * Route: /settings/preferences
 * 
 * Displays persistent app appearance & ergonomics:
 * 1. Theme Mode (Dark, Light, System)
 * 2. Font Size Scaling (/settings/preferences/font-size)
 * 3. Haptic Feedback (Enable/Disable)
 */

import React, { useCallback } from 'react';
import { View, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import {
  Card,
  useTheme,
  Text,
  Button,
  Switch,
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
  { id: 'dark', label: 'Dark' },
  { id: 'light', label: 'Light' },
  { id: 'system', label: 'System' },
];

export default function PreferencesSettingsScreen() {
  const router = useRouter();
  const { theme, isDark, mode, setMode } = useTheme();
  const { hapticsEnabled, setHapticsEnabled } = usePreferences();
  const { preset } = useTypeScale();

  const handleBack = () => {
    router.replace('/settings');
  };

  const handleThemeChange = useCallback((newMode: string, origin?: Parameters<typeof setMode>[1]) => {
    setMode(newMode as 'light' | 'dark' | 'system', origin);
  }, [setMode]);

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
      {/* Section 1: Appearance & Typography */}
      <View style={styles.sectionHeader}>
        <Text
          variant="caption"
          weight="semibold"
          style={[styles.sectionTitle, { color: theme.colors.mute }]}
        >
          APPEARANCE & TYPOGRAPHY
        </Text>
        <Text
          variant="caption"
          style={[styles.sectionSubtitle, { color: theme.colors.mute }]}
        >
          Calibrate visual appearance, theme mode, and reading typography scaling.
        </Text>
      </View>

      {/* 1. Theme Card */}
      <Card
        variant="elevated"
        style={[
          styles.themeCard,
          {
            backgroundColor: theme.colors.canvasElevated,
            borderColor: theme.colors.hairline,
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
              style={[styles.cardTitle, { color: theme.colors.ink }]}
              numberOfLines={1}
            >
              Theme Mode
            </Text>
            <Text
              variant="caption"
              style={[styles.cardSubtitle, { color: theme.colors.mute }]}
              numberOfLines={2}
            >
              Synchronize with device OS or force dark/light appearance
            </Text>
          </View>
        </View>

        <View style={styles.themeSelectorGroup}>
          {THEME_OPTIONS.map((option) => {
            const isSelected = mode === option.id;
            const IconComponent =
              option.id === 'dark'
                ? Moon
                : option.id === 'light'
                ? Sun
                : Monitor;

            return (
              <Button
                key={option.id}
                variant={isSelected ? 'primary' : 'outline'}
                size="md"
                shape="rounded"
                style={styles.themeOptionBtn}
                onPress={(e) => handleThemeChange(option.id, e)}
                accessibilityRole="button"
                accessibilityState={{ selected: isSelected }}
                haptic="select"
                leftIcon={
                  <IconComponent
                    size={16}
                    color={
                      isSelected
                        ? '#ffffff'
                        : isDark
                        ? theme.colors.mute
                        : '#52525b'
                    }
                  />
                }
              >
                {option.label}
              </Button>
            );
          })}
        </View>
      </Card>

      {/* 2. Font Size Card */}
      <Pressable
        variant="card"
        haptic="select"
        onPress={() => router.push('/settings/preferences/font-size' as any)}
        accessibilityRole="button"
        accessibilityLabel="Navigate to Font Size settings"
        style={[
          styles.navCard,
          {
            backgroundColor: theme.colors.canvasElevated,
            borderColor: theme.colors.hairline,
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
            style={[styles.cardTitle, { color: theme.colors.ink }]}
            numberOfLines={1}
          >
            Font Size
          </Text>
          <Text
            variant="caption"
            style={[styles.cardSubtitle, { color: theme.colors.mute }]}
            numberOfLines={1}
          >
            {fontLabel}
          </Text>
        </View>
        <View style={styles.chevronBox}>
          <ChevronRight size={18} color={theme.colors.mute} />
        </View>
      </Pressable>

      {/* Section 2: Tactile & Touch Ergonomics */}
      <View style={styles.sectionHeader}>
        <Text
          variant="caption"
          weight="semibold"
          style={[styles.sectionTitle, { color: theme.colors.mute }]}
        >
          TACTILE & TOUCH ERGONOMICS
        </Text>
        <Text
          variant="caption"
          style={[styles.sectionSubtitle, { color: theme.colors.mute }]}
        >
          Physical vibration feedback during button presses and shift log submissions.
        </Text>
      </View>

      {/* 3. Haptic Feedback Card */}
      <View
        style={[
          styles.navCard,
          {
            backgroundColor: theme.colors.canvasElevated,
            borderColor: theme.colors.hairline,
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
            style={[styles.cardTitle, { color: theme.colors.ink }]}
            numberOfLines={1}
          >
            Haptic Feedback
          </Text>
          <Text
            variant="caption"
            style={[styles.cardSubtitle, { color: theme.colors.mute }]}
            numberOfLines={2}
          >
            Tactile vibration feedback on interactions and confirmations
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
  sectionHeader: {
    marginTop: 10,
    marginBottom: 2,
    paddingHorizontal: 4,
    gap: 2,
  },
  sectionTitle: {
    textTransform: 'uppercase',
  },
  sectionSubtitle: {
    marginTop: 1,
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
  themeSelectorGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    width: '100%',
  },
  themeOptionBtn: {
    flex: 1,
    minHeight: 44,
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
    gap: 2,
  },
  cardTitle: {
    flexShrink: 1,
  },
  cardSubtitle: {
    marginTop: 1,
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
