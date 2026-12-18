/**
 * ReachInternational Mobile — Dashboard Status Card Component
 * Migrated to React Native Reusables Card and Geist tokens for 100% web mobile parity.
 */

import React from 'react';
import { View, StyleSheet, Platform, type StyleProp, type ViewStyle } from 'react-native';
import { useRouter } from 'expo-router';
import { Card } from '../../ui/Card';
import { Text } from '../../ui/Text';
import { useThemeColors } from '../../ui/ThemeProvider';
import { spacingNumeric } from '@reachinternational/design-tokens';
import { CheckCircle2, Clock, AlertTriangle, ArrowRight, Info } from '../../ui/icon';
import { toneColors, type Tone } from '../../../lib/theming/tone';
import { toHref } from '../../../lib/routing/dashboardRoutes';

export type StatusCardStatus = 'success' | 'pending' | 'warning' | 'info' | 'default';

export interface StatusCardProps {
  title: string;
  status?: StatusCardStatus;
  label?: string;
  description?: string;
  icon?: React.ComponentType<{ size?: number; color?: string; style?: object }>;
  href?: string;
  style?: StyleProp<ViewStyle>;
  monoValue?: boolean;
  children?: React.ReactNode;
}

const statusIcons = {
  default: Clock,
  info: Info,
  success: CheckCircle2,
  pending: Clock,
  warning: AlertTriangle,
} as const;

/** Status tone per status value; label text uses the deep tone, chrome the base tone. */
const statusTones: Record<StatusCardStatus, Tone> = {
  default: 'neutral',
  info: 'info',
  success: 'success',
  pending: 'warning',
  warning: 'danger',
};

export const StatusCard: React.FC<StatusCardProps> = ({
  title,
  status = 'default',
  label,
  description,
  icon: customIcon,
  href,
  style,
  monoValue = false,
  children,
}) => {
  const colors = useThemeColors();
  const router = useRouter();
  const tone = toneColors(statusTones[status] ?? 'neutral', colors);
  const Icon = customIcon || statusIcons[status] || statusIcons.default;
  const targetRoute = href ? toHref(href) : null;

  const handlePress = () => {
    if (targetRoute) router.push(targetRoute);
  };

  return (
    <Card
      onPress={targetRoute ? handlePress : undefined}
      className={Platform.OS === 'web' ? 'p-3.5 sm:p-4 rounded-2xl border border-border bg-card flex-col justify-between' : undefined}
      style={[styles.card, style]}
      accessibilityRole={targetRoute ? 'button' : undefined}
    >
      <View style={styles.topRow}>
        <Text variant="micro" weight="semibold" style={[styles.eyebrow, { color: colors.mute }]}>
          {title}
        </Text>
        {targetRoute ? <ArrowRight size={14} color={colors.mute} /> : null}
      </View>

      {label ? (
        <View style={styles.contentRow}>
          <View style={[styles.iconCircle, { backgroundColor: tone.bg }]}>
            <Icon size={18} color={tone.fg} />
          </View>

          <View style={styles.textContainer}>
            <Text
              variant={monoValue ? 'mono' : 'subheading'}
              weight="semibold"
              style={[styles.label, { color: status === 'default' ? colors.ink : tone.fg }]}
              numberOfLines={1}
            >
              {label}
            </Text>
            {description ? (
              <Text
                variant="caption"
                style={[styles.description, { color: colors.mute }]}
                numberOfLines={2}
              >
                {description}
              </Text>
            ) : null}
          </View>
        </View>
      ) : null}

      {children ? (
        <View
          style={[
            label ? styles.childrenWithLabel : styles.childrenOnly,
            { borderTopColor: colors.hairline },
          ]}
        >
          {children}
        </View>
      ) : null}
    </Card>
  );
};

const styles = StyleSheet.create({
  card: {
    width: '100%',
    minHeight: 124,
    justifyContent: 'space-between',
    ...Platform.select({
      web: { height: '100%' },
      default: {},
    }),
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacingNumeric.xs + 2,
    minHeight: 20,
  },
  eyebrow: {
    textTransform: 'uppercase',
  },
  contentRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacingNumeric.sm + 2,
    flex: 1,
    minHeight: 52,
  },
  iconCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    marginTop: 1,
  },
  textContainer: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
  },
  label: {},
  description: {
    marginTop: 2,
    minHeight: 32,
  },
  childrenWithLabel: {
    marginTop: spacingNumeric.sm,
    paddingTop: spacingNumeric.xs + 2,
    borderTopWidth: 1,
  },
  childrenOnly: {
    paddingTop: spacingNumeric.xs,
  },
});
