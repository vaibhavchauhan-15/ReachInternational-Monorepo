import React from 'react';
import { StyleSheet } from 'react-native';
import { Text } from '../../ui/Text';
import { useThemeColor } from '../../ui/ThemeProvider';
import { spacingNumeric } from '@reachinternational/design-tokens';

export interface SectionEyebrowProps {
  children: React.ReactNode;
}

/**
 * SectionEyebrow — the single section heading used by all six role dashboards.
 *
 * Web parity: the web dashboard renders section headings as
 * `text-xs font-mono uppercase tracking-wider text-[var(--color-mute)]`; this reproduces that
 * ramp through the caption Text variant, so both platforms share one eyebrow style instead of six
 * near-identical local StyleSheet entries.
 */
export const SectionEyebrow: React.FC<SectionEyebrowProps> = ({ children }) => {
  const muteColor = useThemeColor('mute');

  return (
    <Text
      variant="caption"
      weight="semibold"
      style={[styles.eyebrow, { color: muteColor }]}
      accessibilityRole="header"
    >
      {children}
    </Text>
  );
};

const styles = StyleSheet.create({
  eyebrow: {
    textTransform: 'uppercase',
    marginBottom: spacingNumeric.sm,
  },
});
