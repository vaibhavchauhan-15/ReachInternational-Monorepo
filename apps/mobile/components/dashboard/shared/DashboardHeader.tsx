import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useThemeColors } from '../../ui/ThemeProvider';
import { Text } from '../../ui/Text';
import { spacingNumeric } from '@reachinternational/design-tokens';

interface DashboardHeaderProps {
  userName: string;
  subtitle?: string;
  actions?: React.ReactNode;
}

function getGreeting(): string {
  try {
    const hourStr = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kolkata',
      hour: 'numeric',
      hour12: false,
    }).format(new Date());
    const hour = Number.parseInt(hourStr, 10) % 24;
    if (hour < 12) return 'Good morning';
    if (hour < 17) return 'Good afternoon';
    return 'Good evening';
  } catch {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good morning';
    if (hour < 17) return 'Good afternoon';
    return 'Good evening';
  }
}

export const DashboardHeader: React.FC<DashboardHeaderProps> = ({
  userName,
  subtitle,
  actions,
}) => {
  const colors = useThemeColors();
  const greeting = getGreeting();

  return (
    <View style={[styles.container, { borderBottomColor: colors.hairline }]}>
      <View style={styles.titleContainer}>
        <Text variant="title" weight="bold" style={[styles.greetingText, { color: colors.ink }]}>
          {greeting}, {userName}
        </Text>
        {subtitle ? (
          <Text variant="caption" style={[styles.subtitleText, { color: colors.mute }]}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {actions ? (
        <View style={styles.actionsContainer}>
          {actions}
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: spacingNumeric.xs,
    paddingBottom: spacingNumeric.sm + 4,
    marginBottom: spacingNumeric.xs,
    borderBottomWidth: 1,
  },
  titleContainer: {
    flex: 1,
    minWidth: 0,
  },
  greetingText: {
  },
  subtitleText: {
    marginTop: 2,
  },
  actionsContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacingNumeric.xs,
    flexShrink: 0,
  },
});

