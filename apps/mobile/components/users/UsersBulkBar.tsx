/**
 * Floating bulk-selection action bar for the user directory.
 *
 * Extracted from the screen so the list screen stays a screen (routing, query wiring,
 * modals) and this purely presentational bar re-renders only when the selection changes.
 */
import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from '../ui';
import { Pressable } from '../ui/touch/Pressable';
import { X, Trash2, FileSpreadsheet } from '../ui/icon';
import { spacingNumeric, radiusNumeric } from '@reachinternational/design-tokens';
import type { useTheme } from '../ui';

export interface UsersBulkBarProps {
  theme: ReturnType<typeof useTheme>['theme'];
  isDark: boolean;
  selectedCount: number;
  pageCount: number;
  isDeleting: boolean;
  onCancel: () => void;
  onSelectAll: () => void;
  onExport: () => void;
  onDelete: () => void;
}

export const UsersBulkBar: React.FC<UsersBulkBarProps> = ({
  theme,
  isDark,
  selectedCount,
  pageCount,
  isDeleting,
  onCancel,
  onSelectAll,
  onExport,
  onDelete,
}) => {
  if (selectedCount === 0) return null;

  const secondaryBorder = isDark ? theme.colors.hairline : 'rgba(255,255,255,0.2)';
  const secondaryBg = isDark ? theme.colors.canvas : 'transparent';
  const secondaryText = isDark ? theme.colors.ink : '#ffffff';

  return (
    <View
      style={[
        styles.bar,
        {
          backgroundColor: isDark ? theme.colors.canvasElevated : theme.colors.ink,
          borderColor: isDark ? theme.colors.hairline : 'transparent',
          borderWidth: isDark ? 1 : 0,
        },
      ]}
    >
      <View style={styles.countRow}>
        <Pressable
          variant="iconButton"
          hitSlopToMin48
          onPress={onCancel}
          style={styles.closeBtn}
          accessibilityLabel="Cancel selection mode"
        >
          <X size={15} color={isDark ? theme.colors.ink : '#ffffff'} />
        </Pressable>
        <View style={[styles.badge, { backgroundColor: theme.colors.link }]}>
          <Text variant="micro" weight="bold" style={styles.whiteText}>{selectedCount}</Text>
        </View>
        <Text
          variant="caption"
          weight="medium"
          style={{ color: isDark ? theme.colors.mute : 'rgba(255, 255, 255, 0.8)' }}
        >
          selected
        </Text>
      </View>

      <View style={styles.actionsRow}>
        <Pressable
          variant="buttonSecondary"
          onPress={onSelectAll}
          style={[styles.secondaryBtn, { borderColor: secondaryBorder, backgroundColor: secondaryBg }]}
        >
          <Text variant="caption" weight="semibold" style={{ color: secondaryText }}>
            {selectedCount === pageCount ? 'Deselect' : 'All'}
          </Text>
        </Pressable>

        <Pressable
          variant="buttonSecondary"
          onPress={onExport}
          style={[styles.secondaryBtn, { borderColor: secondaryBorder, backgroundColor: secondaryBg }]}
        >
          <FileSpreadsheet size={13} color="#10b981" />
          <Text variant="caption" weight="semibold" style={{ color: secondaryText }}>
            Export
          </Text>
        </Pressable>

        <Pressable
          variant="buttonDanger"
          onPress={onDelete}
          disabled={isDeleting}
          style={[styles.dangerBtn, { backgroundColor: theme.colors.error }]}
        >
          <Trash2 size={13} color="#ffffff" />
          <Text variant="caption" weight="semibold" style={styles.whiteText}>Delete</Text>
        </Pressable>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  bar: {
    position: 'absolute',
    bottom: 24,
    left: spacingNumeric.md,
    right: spacingNumeric.md,
    borderRadius: radiusNumeric.lg,
    paddingVertical: spacingNumeric.sm,
    paddingHorizontal: spacingNumeric.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    zIndex: 999,
  },
  countRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacingNumeric.xs,
  },
  closeBtn: {
    padding: 4,
    minHeight: 44,
    justifyContent: 'center',
  },
  badge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radiusNumeric.full,
  },
  whiteText: {
    color: '#ffffff',
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacingNumeric.xs,
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radiusNumeric.sm,
    borderWidth: 1,
    minHeight: 44,
  },
  dangerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radiusNumeric.sm,
    minHeight: 44,
  },
});
