/**
 * ReachInternational Mobile — Dashboard Alert Widget
 * Migrated to React Native Reusables Card and Geist tokens for 100% web mobile parity.
 */

import React from 'react';
import { View, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { useRouter } from 'expo-router';
import { Card } from '../../ui/Card';
import { Text } from '../../ui/Text';
import { useTheme } from '../../ui/ThemeProvider';
import { radiusNumeric, spacingNumeric } from '@reachinternational/design-tokens';
import { toneColors, withAlpha, type Tone } from '../../../lib/theming/tone';
import { toHref } from '../../../lib/routing/dashboardRoutes';
import type { DashboardAlert } from '@reachinternational/types';
import {
  AlertCircle,
  AlertTriangle,
  Info,
  CheckCircle2,
  ArrowUpRight,
} from '../../ui/icon';

interface AlertWidgetProps {
  alerts: DashboardAlert[];
  title?: string;
  showCount?: boolean;
  style?: StyleProp<ViewStyle>;
}

/** Severity tone ladder — critical/danger, warning, success, info. */
const severityTones: Record<DashboardAlert['severity'], Tone> = {
  critical: 'danger',
  warning: 'warning',
  success: 'success',
  info: 'info',
};

const severityIcons = {
  critical: AlertCircle,
  warning: AlertTriangle,
  success: CheckCircle2,
  info: Info,
};

const resolveAppRoute = (url?: string): string | null => {
  if (!url) return null;
  const cleanUrl = url.replace(/^\/\(app\)/, '');
  return cleanUrl;
};

export const AlertItem: React.FC<{ alert: DashboardAlert }> = ({ alert }) => {
  const { theme } = useTheme();
  const router = useRouter();
  const severity = severityTones[alert.severity] ? alert.severity : 'info';
  const tone = toneColors(severityTones[severity], theme.colors);
  const Icon = severityIcons[severity];

  const targetRoute = resolveAppRoute(alert.actionUrl);

  const handlePress = () => {
    if (targetRoute) {
      router.push(toHref(targetRoute));
    }
  };

  return (
    <Card
      onPress={targetRoute ? handlePress : undefined}
      className="p-3.5 rounded-2xl flex-row items-start justify-between"
      style={[styles.card, { backgroundColor: tone.soft, borderColor: withAlpha(tone.fg, 0.3) }]}
    >
      <View style={styles.leftRow}>
 <View style={[styles.iconContainer, { backgroundColor: tone.bg }]}>
 <Icon size={18} color={tone.fg} />
 </View>
        <View style={styles.textContainer}>
          <Text
            variant="subheading"
            weight="semibold"
 style={[styles.alertTitle, { color: theme.colors.ink }]}
          >
            {alert.title}
          </Text>
          {alert.description ? (
            <Text
              variant="caption"
 style={[styles.alertDesc, { color: theme.colors.body }]}
              numberOfLines={2}
            >
              {alert.description}
            </Text>
          ) : null}
        </View>
      </View>

      {targetRoute ? (
        <View style={styles.arrowContainer}>
          <ArrowUpRight size={16} color={tone.fg} />
        </View>
      ) : null}
    </Card>
  );
};

export const AlertWidget: React.FC<AlertWidgetProps> = ({
  alerts,
  title = 'ALERT',
  showCount = false,
  style,
}) => {
  const { theme } = useTheme();

  if (!alerts || alerts.length === 0) return null;

  return (
    <View style={[styles.container, style]}>
      {title ? (
        <Text variant="caption" weight="semibold" style={[styles.eyebrowHeader, { color: theme.colors.mute }]}>
          {title}
          {showCount ? ` (${alerts.length})` : ''}
        </Text>
      ) : null}
      <View style={styles.list}>
        {alerts.map((alert) => (
          <AlertItem key={alert.id} alert={alert} />
        ))}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    marginBottom: spacingNumeric.md,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    padding: spacingNumeric.sm + 4,
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
  },
  eyebrowHeader: {
    textTransform: 'uppercase',
    marginBottom: spacingNumeric.xs,
  },
  list: {
    gap: spacingNumeric.xs,
  },
  leftRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    flex: 1,
    gap: spacingNumeric.sm,
  },
  iconContainer: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    marginTop: 1,
  },
  textContainer: {
    flex: 1,
    minWidth: 0,
  },
  alertTitle: {},
  alertDesc: {
    marginTop: 2,
  },
  arrowContainer: {
    paddingTop: 2,
    paddingLeft: spacingNumeric.xs,
    flexShrink: 0,
  },
});
