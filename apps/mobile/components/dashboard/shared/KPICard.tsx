/**
 * ReachInternational Mobile — Dashboard KPI Card Component
 * Migrated to React Native Reusables Card and Geist design tokens for 100% web mobile parity.
 */

import React from 'react';
import { View, StyleSheet, Platform, type StyleProp, type ViewStyle } from 'react-native';
import { useRouter } from 'expo-router';
import { Card } from '../../ui/Card';
import { Text } from '../../ui/Text';
import { Skeleton } from '../../ui/Skeleton';
import { useThemeColors } from '../../ui/ThemeProvider';
import { spacingNumeric, radiusNumeric, type TypeVariant } from '@reachinternational/design-tokens';
import { haptics } from '../../../lib/haptics';
import { toneColors, type Tone } from '../../../lib/theming/tone';
import { toHref } from '../../../lib/routing/dashboardRoutes';

export type KPIVariant =
  | 'default'
  | 'warning'
  | 'error'
  | 'success'
  | 'info'
  | 'purple'
  | 'indigo';

/** Legacy variant names map onto the shared semantic tone scale. */
const variantTone: Record<KPIVariant, Tone> = {
  default: 'neutral',
  info: 'info',
  success: 'success',
  warning: 'warning',
  error: 'danger',
  purple: 'violet',
  indigo: 'violet',
};

export interface KPICardProps {
  label: string;
  value: number | string;
  isLoading?: boolean;
  icon?: React.ComponentType<{ size?: number; color?: string; style?: object }>;
  variant?: KPIVariant;
  labelVariant?: TypeVariant;
  valueVariant?: TypeVariant;
  labelWeight?: 'normal' | 'medium' | 'semibold' | 'bold';
  valueWeight?: 'normal' | 'medium' | 'semibold' | 'bold';
  labelColor?: string;
  valueColor?: string;
  href?: string;
  onPress?: () => void;
  interactive?: boolean;
  active?: boolean;
  subtitle?: string;
  trend?: {
    value: string | number;
    isUp: boolean;
  };
  style?: StyleProp<ViewStyle>;
  containerStyle?: StyleProp<ViewStyle>;
}

export const KPICard: React.FC<KPICardProps> = React.memo(({
  label,
  value,
  isLoading = false,
  icon: Icon,
  variant = 'default',
  labelVariant,
  valueVariant,
  labelWeight,
  valueWeight,
  labelColor,
  valueColor,
  href,
  onPress,
  interactive = true,
  active = false,
  subtitle,
  trend,
  style,
  containerStyle,
}) => {
  const colors = useThemeColors();
  const router = useRouter();
  const tone = toneColors(variantTone[variant] ?? 'neutral', colors);
  const targetRoute = href ? toHref(href) : null;
  const isInteractive = Boolean(onPress || targetRoute || interactive);

  const handlePress = () => {
    if (!isInteractive) return;
    if (onPress) {
      onPress();
      return;
    }
    if (targetRoute) {
      router.push(targetRoute);
      return;
    }
    haptics.tap();
  };

  const resolvedLabelColor = labelColor || (variant === 'default' ? colors.mute : tone.fg);
  const resolvedValueColor = valueColor || (variant === 'default' ? colors.ink : tone.fg);

  return (
    <View style={[styles.touchWrapper, containerStyle]}>
      <Card
        interactive={isInteractive}
        onPress={isInteractive ? handlePress : undefined}
        className={Platform.OS === 'web' ? 'rounded-2xl border border-border bg-card p-3.5 sm:p-4 flex-col justify-between' : undefined}
        style={[
          styles.kpiCard,
          { borderColor: tone.border },
          active && {
            borderColor: colors.link,
            backgroundColor: tone.bg,
          },
          style,
        ]}
        accessibilityRole={isInteractive ? 'button' : undefined}
        accessibilityLabel={`${label}: ${isLoading ? 'loading' : value}${subtitle ? `, ${subtitle}` : ''}`}
      >
        {/* Header Row: Label & Icon Capsule */}
        <View style={styles.headerRow}>
          <Text
            variant={labelVariant || 'caption'}
            weight={labelWeight || 'medium'}
            style={[styles.label, { color: resolvedLabelColor }]}
            numberOfLines={2}
          >
            {label}
          </Text>

          {Icon ? (
            <View style={[styles.iconCircle, { backgroundColor: tone.bg }]}>
              <Icon size={16} color={tone.fg} />
            </View>
          ) : null}
        </View>

        {/* Metric Value */}
        <View style={styles.valueRow}>
          {isLoading ? (
            <Skeleton width={38} height={26} borderRadius={radiusNumeric.xs} style={styles.valueSkeleton} />
          ) : (
            <View style={styles.valueLine}>
              <Text
                variant={valueVariant || 'title'}
                weight={valueWeight || 'bold'}
                style={[styles.value, { color: resolvedValueColor }]}
              >
                {value}
              </Text>
              {trend ? (
                <View
                  style={[
                    styles.trendPill,
                    { backgroundColor: toneColors(trend.isUp ? 'success' : 'danger', colors).bg },
                  ]}
                >
                  <Text
                    variant="micro"
                    weight="semibold"
                    style={{ color: toneColors(trend.isUp ? 'success' : 'danger', colors).fg }}
                  >
                    {trend.isUp ? '↑' : '↓'} {trend.value}
                  </Text>
                </View>
              ) : null}
            </View>
          )}
          {Boolean(subtitle) && !isLoading ? (
            <Text
              variant="micro"
              weight="medium"
              style={[styles.subtitle, { color: colors.mute }]}
              numberOfLines={1}
            >
              {subtitle}
            </Text>
          ) : null}
        </View>
      </Card>
    </View>
  );
});

const styles = StyleSheet.create({
  touchWrapper: {
    flexGrow: 1,
    flexShrink: 0,
    flexBasis: 'auto',
    minWidth: 0,
    width: '100%',
    minHeight: 84,
    ...Platform.select({
      web: { height: '100%' },
      default: {},
    }),
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacingNumeric.xs,
    minHeight: 36,
  },
  label: {
    flex: 1,
  },
  iconCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  valueRow: {
    marginTop: spacingNumeric.xs + 2,
    justifyContent: 'flex-end',
    minHeight: 32,
  },
  valueLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: spacingNumeric.xs,
    flexWrap: 'wrap',
  },
  value: {
    fontVariant: ['tabular-nums'],
  },
  trendPill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radiusNumeric.xs,
  },
  subtitle: {
    marginTop: 2,
  },
  valueSkeleton: {
    marginVertical: 2,
  },
  kpiCard: {
    borderRadius: radiusNumeric.lg,
    padding: spacingNumeric.sm + 4,
    flexDirection: 'column',
    justifyContent: 'space-between',
    minHeight: 104,
    ...Platform.select({
      web: { height: '100%' },
      default: {},
    }),
  },
});
