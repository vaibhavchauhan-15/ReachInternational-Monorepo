/**
 * ReachInternational Mobile — Dashboard Primary Action Card Component
 * Migrated to React Native Reusables Card and Geist tokens for 100% web mobile parity.
 */

import React from 'react';
import { View, StyleSheet, Platform, type StyleProp, type ViewStyle } from 'react-native';
import { useRouter } from 'expo-router';
import { Card } from '../../ui/Card';
import { Text } from '../../ui/Text';
import { Badge } from '../../ui/Badge';
import { useThemeColors } from '../../ui/ThemeProvider';
import { toneColors, withAlpha, type Tone } from '../../../lib/theming/tone';
import { toHref } from '../../../lib/routing/dashboardRoutes';
import { radiusNumeric, spacingNumeric } from '@reachinternational/design-tokens';
import { ArrowRight } from '../../ui/icon';

export interface PrimaryActionProps {
  title: string;
  description: string;
  href: string;
  icon: React.ComponentType<{ size?: number; color?: string; style?: object }>;
  variant?: 'primary' | 'secondary' | 'warning';
  badgeText?: string;
  style?: StyleProp<ViewStyle>;
}

const resolveRoute = (href?: string): string => {
  if (!href) return '/dashboard';
  const cleanRoute = href.replace(/^\/\(app\)/, '');
  // Audit routes open directly on mobile
  return cleanRoute;
};

/** Action tone: primary uses information blue, warnings amber, the rest neutral. */
const variantTone: Record<'primary' | 'secondary' | 'warning', Tone> = {
 primary: 'info',
 secondary: 'neutral',
 warning: 'warning',
};

export const PrimaryAction: React.FC<PrimaryActionProps> = ({
  title,
  description,
  href,
  icon: Icon,
  variant = 'primary',
  badgeText,
  style,
}) => {
  const colors = useThemeColors();
  const router = useRouter();

  const handlePress = () => {
    router.push(toHref(resolveRoute(href)));
  };

  const isPrimary = variant === 'primary';
  const isWarning = variant === 'warning';
  const tone = toneColors(variantTone[variant], colors);
  const iconBg = withAlpha(tone.fg, 0.16);
  const iconColor = tone.fg;
  return (
    <Card
      onPress={handlePress}
      className={Platform.OS === 'web' ? 'p-3.5 sm:p-4 rounded-2xl border border-border bg-card flex-row items-center justify-between' : undefined}
      style={[styles.card, style]}
    >
      <View style={styles.leftRow}>
        <View style={[styles.iconCircle, { backgroundColor: iconBg }]}>
          <Icon size={18} color={iconColor} />
        </View>

        <View style={styles.textContainer}>
          <View style={styles.titleRow}>
            <Text
              variant="subheading"
              weight="semibold"
              style={[
                styles.title,
 { color: colors.ink },
              ]}
              numberOfLines={1}
            >
              {title}
            </Text>
            {badgeText ? (
              <Badge
                variant={isWarning ? 'warning' : 'default'}
                label={badgeText}
                className={Platform.OS === 'web' ? 'ml-2 py-0 px-2' : undefined}
                style={Platform.OS !== 'web' ? { marginLeft: 8, paddingVertical: 0, paddingHorizontal: 8 } : undefined}
              />
            ) : null}
          </View>
          <Text
            variant="caption"
            style={[
              styles.description,
 { color: colors.mute },
            ]}
            numberOfLines={2}
          >
            {description}
          </Text>
        </View>
      </View>

      <View style={styles.arrowContainer}>
        <ArrowRight size={16} color={colors.mute} />
      </View>
    </Card>
  );
};

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: spacingNumeric.md,
    borderRadius: radiusNumeric.lg,
    minHeight: 82,
    width: '100%',
    ...Platform.select({
      web: { height: '100%' },
      default: {},
    }),
  },
  leftRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: spacingNumeric.sm + 4,
    minWidth: 0,
  },
  iconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  textContainer: {
    flex: 1,
    minWidth: 0,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 22,
  },
  title: {},
  description: {
    marginTop: 2,
    minHeight: 34,
  },
  arrowContainer: {
    paddingLeft: spacingNumeric.sm,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
