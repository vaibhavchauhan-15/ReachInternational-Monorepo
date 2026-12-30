/**
 * ReachInternational Mobile — ConfirmDialog Primitive
 * Material 3 Expressive motion dialog with canonical design tokens,
 * high-contrast icons, tactile haptic feedback, and loading state spinner.
 */

import React from 'react';
import { View, StyleSheet, ActivityIndicator, Platform, useWindowDimensions } from 'react-native';
import { DARK_THEME, LIGHT_THEME, useThemeSelector } from '../../lib/theming';
import { radiusNumeric, spacingNumeric } from '@reachinternational/design-tokens';
import { AlertTriangle, Info, LogOut } from './icon';
import { Text } from './Text';
import { Dialog } from './overlay/Dialog';
import type { MorphOriginSource } from './MorphSurface';
import { Touchable } from './Touchable';
import { haptics } from '../../lib/haptics';

export interface ConfirmDialogProps {
  visible: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  origin?: MorphOriginSource | null;
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  variant?: 'danger' | 'warning' | 'primary';
  icon?: React.ReactNode;
  isLoading?: boolean;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  visible,
  onClose,
  onConfirm,
  origin,
  title,
  message,
  confirmText = 'Confirm',
  cancelText = 'Cancel',
  variant = 'danger',
  icon,
  isLoading = false,
}) => {
  const { width: windowWidth } = useWindowDimensions();
  const isTablet = windowWidth >= 640;
  const colors = useThemeSelector((t) => t.colors, visible) ?? LIGHT_THEME.colors;
  const isDark = colors === DARK_THEME.colors;

  const variantColors = {
    danger: {
      accent: colors.error,
      bg: isDark ? 'rgba(239, 68, 68, 0.16)' : 'rgba(239, 68, 68, 0.1)',
      border: isDark ? 'rgba(239, 68, 68, 0.35)' : 'rgba(239, 68, 68, 0.25)',
      defaultIcon: <LogOut size={22} color={colors.error} animate="mount" />,
      confirmBtnBg: colors.error,
      confirmTextColor: '#ffffff',
    },
    warning: {
      accent: '#f59e0b',
      bg: isDark ? 'rgba(245, 158, 11, 0.16)' : 'rgba(245, 158, 11, 0.1)',
      border: isDark ? 'rgba(245, 158, 11, 0.35)' : 'rgba(245, 158, 11, 0.25)',
      defaultIcon: <AlertTriangle size={22} color="#f59e0b" animate="mount" />,
      confirmBtnBg: '#f59e0b',
      confirmTextColor: '#ffffff',
    },
    primary: {
      accent: colors.link,
      bg: isDark ? 'rgba(0, 112, 243, 0.16)' : 'rgba(0, 112, 243, 0.1)',
      border: isDark ? 'rgba(0, 112, 243, 0.35)' : 'rgba(0, 112, 243, 0.25)',
      defaultIcon: <Info size={22} color={colors.link} animate="mount" />,
      confirmBtnBg: colors.link,
      confirmTextColor: '#ffffff',
    },
  };

  const currentVariant = variantColors[variant] || variantColors.danger;

  const handleConfirm = () => {
    onConfirm();
  };

  return (
    <Dialog
      visible={visible}
      onClose={onClose}
      origin={origin}
      persistent={isLoading}
      contentStyle={[
        styles.dialogCardOverride,
        { maxWidth: isTablet ? 440 : 380 },
      ]}
      testID="confirm-dialog-modal"
    >
      <View
        style={styles.innerContent}
        accessibilityRole="alert"
        accessibilityLabel={title}
      >
        {/* Icon Orb */}
        <View
          style={[
            styles.iconWrap,
            {
              backgroundColor: currentVariant.bg,
              borderColor: currentVariant.border,
            },
          ]}
        >
          {icon || currentVariant.defaultIcon}
        </View>

        {/* Title & Description */}
        <Text variant="heading" style={[styles.title, { color: colors.ink }]}>
          {title}
        </Text>
        <Text variant="body" style={[styles.message, { color: colors.mute }]}>
          {message}
        </Text>

        {/* Action Buttons */}
        <View style={styles.buttonRow}>
          <Touchable
            preset="button"
            onPress={onClose}
            disabled={isLoading}
            style={[
              styles.cancelBtn,
              {
                backgroundColor: colors.canvas,
                borderColor: colors.hairline,
              },
            ]}
            accessibilityRole="button"
            accessibilityLabel={cancelText}
          >
            <Text variant="label" style={[styles.cancelBtnText, { color: colors.ink }]}>
              {cancelText}
            </Text>
          </Touchable>

          <Touchable
            preset="button"
            onPress={handleConfirm}
            disabled={isLoading}
            style={[
              styles.confirmBtn,
              {
                backgroundColor: currentVariant.confirmBtnBg,
                opacity: isLoading ? 0.8 : 1,
              },
            ]}
            accessibilityRole="button"
            accessibilityLabel={confirmText}
          >
            {isLoading ? (
              <View style={styles.loadingRow}>
                <ActivityIndicator size="small" color={currentVariant.confirmTextColor} />
                <Text
                  variant="label"
                  style={[
                    styles.confirmBtnText,
                    { color: currentVariant.confirmTextColor },
                  ]}
                >
                  {title.toLowerCase().includes('sign out') || confirmText.toLowerCase().includes('sign out')
                    ? 'Signing out...'
                    : 'Please wait...'}
                </Text>
              </View>
            ) : (
              <Text
                variant="label"
                style={[
                  styles.confirmBtnText,
                  { color: currentVariant.confirmTextColor },
                ]}
              >
                {confirmText}
              </Text>
            )}
          </Touchable>
        </View>
      </View>
    </Dialog>
  );
};

const styles = StyleSheet.create({
  dialogCardOverride: {
    width: '100%',
    maxWidth: 380,
    borderRadius: 20,
    padding: spacingNumeric.lg,
    alignItems: 'center',
    ...Platform.select({
      web: {
        boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.45), 0 8px 10px -6px rgba(0, 0, 0, 0.35)',
      },
      default: {
        elevation: 32,
      },
    }),
  },
  innerContent: {
    width: '100%',
    alignItems: 'center',
  },
  iconWrap: {
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacingNumeric.md,
  },
  title: {
    textAlign: 'center',
    marginBottom: spacingNumeric.xs,
  },
  message: {
    textAlign: 'center',
    marginBottom: spacingNumeric.lg,
    paddingHorizontal: 8,
  },
  buttonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacingNumeric.sm,
    width: '100%',
  },
  cancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 46, // 46px comfortable touch target
  },
  cancelBtnText: {
    textAlign: 'center',
  },
  confirmBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: radiusNumeric.md,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 46, // 46px comfortable touch target
  },
  confirmBtnText: {
    textAlign: 'center',
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
});

export default ConfirmDialog;
