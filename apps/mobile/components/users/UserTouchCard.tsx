/**
 * ReachInternational Mobile — Geist Design System User Card
 * Clean, high-contrast hairline list card engineered for fast scannability
 * and zero UI-thread re-render overhead across Android, iOS, and Web.
 */

import React, { useCallback, useMemo } from 'react';
import { View, StyleSheet, type GestureResponderEvent } from 'react-native';
import { Badge, Text, HighlightText, useTheme } from '../ui';
import { Pressable } from '../ui/touch/Pressable';
import { spacingNumeric, radiusNumeric } from '@reachinternational/design-tokens';
import { formatUserLocation, getUserInitials } from '@reachinternational/utils';
import { Check, Mail, MapPin, MoreVertical, Phone } from '../ui/icon';
import type { UserRecord } from './UserDetailModal';

export function formatRoleName(role: string): string {
  switch (role?.toLowerCase()) {
    case 'super_admin':
      return 'Super Admin';
    case 'admin':
      return 'Admin';
    case 'manager':
      return 'Manager';
    case 'supervisor':
      return 'Supervisor';
    case 'hr':
      return 'HR';
    case 'operator':
      return 'Operator';
    default:
      return role || 'Operator';
  }
}

export interface UserTouchCardProps {
  user: UserRecord;
  isSelected: boolean;
  isSelectMode: boolean;
  searchTerm?: string;
  onPress: (user: UserRecord) => void;
  onLongPress: (user: UserRecord) => void;
  onViewDetails: (user: UserRecord) => void;
  onOpenMoreActions?: (user: UserRecord) => void;
  canEdit?: boolean;
  canDelete?: boolean;
  canAssignSupervisor?: boolean;
  canAssignMachine?: boolean;
  canResetPwd?: boolean;
  theme?: any;
}

function areUserTouchCardPropsEqual(prev: UserTouchCardProps, next: UserTouchCardProps): boolean {
  return (
    prev.user.id === next.user.id &&
    prev.user.status === next.user.status &&
    prev.user.role === next.user.role &&
    prev.user.full_name === next.user.full_name &&
    prev.user.email === next.user.email &&
    prev.user.phone === next.user.phone &&
    prev.user.employee_id === next.user.employee_id &&
    prev.user.city === next.user.city &&
    prev.user.district === next.user.district &&
    prev.user.state === next.user.state &&
    prev.user.complete_profile === next.user.complete_profile &&
    prev.isSelected === next.isSelected &&
    prev.isSelectMode === next.isSelectMode &&
    prev.searchTerm === next.searchTerm &&
    prev.onPress === next.onPress &&
    prev.onLongPress === next.onLongPress &&
    prev.onViewDetails === next.onViewDetails &&
    prev.onOpenMoreActions === next.onOpenMoreActions &&
    prev.canEdit === next.canEdit &&
    prev.canDelete === next.canDelete &&
    prev.canAssignSupervisor === next.canAssignSupervisor &&
    prev.canAssignMachine === next.canAssignMachine &&
    prev.canResetPwd === next.canResetPwd &&
    prev.theme === next.theme &&
    prev.theme?.isDark === next.theme?.isDark
  );
}

function BaseUserTouchCard({
  user: u,
  isSelected,
  isSelectMode,
  searchTerm,
  onPress,
  onLongPress,
  onViewDetails,
  onOpenMoreActions,
  theme: propTheme,
}: UserTouchCardProps) {
  const { theme: ctxTheme, isDark } = useTheme();
  const theme = propTheme && propTheme.isDark === isDark ? propTheme : ctxTheme;

  const initials = useMemo(() => getUserInitials(u.full_name), [u.full_name]);
  const hasPhone = Boolean(u.phone && u.phone.trim());
  const contactLine = u.phone?.trim() || u.email?.trim() || '';
  const locationLine = useMemo(
    () => formatUserLocation(u.city, u.district, u.state),
    [u.city, u.district, u.state]
  );

  const handleCardPress = useCallback(() => {
    if (isSelectMode) {
      onPress(u);
    } else {
      onViewDetails(u);
    }
  }, [isSelectMode, onPress, onViewDetails, u]);

  const handleCardLongPress = useCallback(() => {
    onLongPress(u);
  }, [onLongPress, u]);

  const handleOpenMore = useCallback(
    (e?: GestureResponderEvent) => {
      e?.stopPropagation?.();
      onOpenMoreActions?.(u);
    },
    [onOpenMoreActions, u]
  );

  const avatarSurface =
    isSelectMode && isSelected
      ? { backgroundColor: theme.colors.link, borderColor: theme.colors.link }
      : isSelectMode
      ? { backgroundColor: theme.colors.canvas, borderColor: theme.colors.ink }
      : { backgroundColor: theme.colors.canvas, borderColor: theme.colors.hairline };

  const cardSurface = isSelected && isSelectMode
    ? {
        backgroundColor: isDark ? '#082f49' : '#f0f9ff',
        borderColor: theme.colors.link,
      }
    : {
        backgroundColor: theme.colors.canvasElevated,
        borderColor: theme.colors.hairline,
      };

  const incompletePillColors = isDark
    ? { backgroundColor: '#451a03', borderColor: '#78350f', text: '#fbbf24' }
    : { backgroundColor: '#fffbeb', borderColor: '#fde68a', text: '#b45309' };

  return (
    <Pressable
      variant="card"
      haptic={false}
      onPress={handleCardPress}
      onLongPress={handleCardLongPress}
      accessibilityRole="button"
      accessibilityLabel={`${u.full_name || 'User'}, ${formatRoleName(u.role)}, ${u.status}`}
      accessibilityState={{ selected: isSelected }}
      style={[styles.card, cardSurface]}
    >
      {/* Left: Crisp tonal Geist avatar or multi-select check */}
      <View style={[styles.avatar, avatarSurface]}>
        {isSelectMode && isSelected ? (
          <Check size={16} color="#ffffff" />
        ) : (
          <Text variant="caption" weight="semibold" style={{ color: theme.colors.ink }}>
            {initials}
          </Text>
        )}
      </View>

      {/* Main Content */}
      <View style={styles.content}>
        {/* Row 1: Name + incomplete indicator + compact overflow trigger */}
        <View style={styles.topRow}>
          <View style={styles.nameCluster}>
            <HighlightText
              text={u.full_name || 'Unnamed User'}
              query={searchTerm}
              variant="small"
              weight="semibold"
              numberOfLines={1}
              style={{ color: theme.colors.ink, flexShrink: 1 }}
            />
            {u.complete_profile === false ? (
              <View
                style={[
                  styles.incompleteTag,
                  {
                    backgroundColor: incompletePillColors.backgroundColor,
                    borderColor: incompletePillColors.borderColor,
                  },
                ]}
              >
                <Text variant="micro" weight="medium" style={{ color: incompletePillColors.text }}>
                  Incomplete
                </Text>
              </View>
            ) : null}
          </View>

          {isSelectMode ? null : (
            <Pressable
              variant="iconButton"
              hitSlopToMin48
              onPress={handleOpenMore}
              accessibilityRole="button"
              accessibilityLabel={`More actions for ${u.full_name || 'user'}`}
              style={[
                styles.moreBtn,
                {
                  backgroundColor: theme.colors.canvas,
                  borderColor: theme.colors.hairline,
                },
              ]}
            >
              <MoreVertical size={16} color={theme.colors.mute} />
            </Pressable>
          )}
        </View>

        {/* Row 2: Role pill + non-active status badge + Employee ID */}
        <View style={styles.badgeRow}>
          <Badge role={u.role} size="sm" />
          {u.status !== 'active' ? (
            <Badge status={u.status} dot size="sm" />
          ) : null}
          {u.employee_id ? (
            <HighlightText
              text={u.employee_id}
              query={searchTerm}
              variant="mono"
              numberOfLines={1}
              style={{ color: theme.colors.mute }}
            />
          ) : null}
        </View>

        {/* Row 3: Concise single-line contact & deduplicated location metadata */}
        {contactLine || locationLine ? (
          <View style={styles.metaRow}>
            {contactLine ? (
              <View style={styles.metaItemContact}>
                {hasPhone ? (
                  <Phone size={12} color={theme.colors.mute} />
                ) : (
                  <Mail size={12} color={theme.colors.mute} />
                )}
                <HighlightText
                  text={contactLine}
                  query={searchTerm}
                  variant="caption"
                  numberOfLines={1}
                  style={{ color: theme.colors.body }}
                />
              </View>
            ) : null}

            {locationLine ? (
              <View style={styles.metaItemLocation}>
                <MapPin size={12} color={theme.colors.mute} />
                <HighlightText
                  text={locationLine}
                  query={searchTerm}
                  variant="caption"
                  numberOfLines={1}
                  style={{ color: theme.colors.mute, flexShrink: 1 }}
                />
              </View>
            ) : null}
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

export const UserTouchCard = React.memo(BaseUserTouchCard, areUserTouchCardPropsEqual);

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
    paddingHorizontal: spacingNumeric.md + 2,
    paddingVertical: spacingNumeric.md,
    gap: spacingNumeric.md,
  },
  avatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    marginTop: 2,
  },
  content: {
    flex: 1,
    minWidth: 0,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacingNumeric.sm,
  },
  nameCluster: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  incompleteTag: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: radiusNumeric.full,
    borderWidth: 1,
    flexShrink: 0,
  },
  moreBtn: {
    width: 36,
    height: 36,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 7,
    minWidth: 0,
  },
  metaItemContact: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 0,
  },
  metaItemLocation: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flex: 1,
    minWidth: 0,
  },
});
