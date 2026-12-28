/**
 * ReachInternational Mobile — FormError Primitive
 * 
 * Standardized inline field validation message with warning/error icon,
 * Geist Design System token coloring, and 0 raw typography property adherence.
 */

import React from 'react';
import { View, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { useThemeColor } from './ThemeProvider';
import { Text } from './Text';
import { AlertCircle } from './icon';
import { MotionCollapsible, useRetainedValue } from './MotionCollapsible';

export interface FormErrorProps {
  message?: string | null;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export const FormError: React.FC<FormErrorProps> = ({
  message,
  style,
  testID = 'form-field-error',
}) => {
  const errorColor = useThemeColor('error');
  const retainedMessage = useRetainedValue(message);

  return (
    <MotionCollapsible
      expanded={Boolean(message)}
      openDurationMs={200}
      closeDurationMs={160}
      slideOffset={3}
      spacingTop={4}
    >
      {retainedMessage ? (
        <View
          style={[styles.errorRow, style]}
          accessibilityRole="alert"
          accessibilityLabel={retainedMessage}
          testID={testID}
        >
          <AlertCircle size={12} color={errorColor} style={styles.errorIcon} />
          <Text
            variant="caption"
            style={[styles.errorText, { color: errorColor }]}
            numberOfLines={2}
          >
            {retainedMessage}
          </Text>
        </View>
      ) : null}
    </MotionCollapsible>
  );
};

const styles = StyleSheet.create({
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  errorIcon: {
    flexShrink: 0,
  },
  errorText: {
    flex: 1,
  },
});

export default FormError;
