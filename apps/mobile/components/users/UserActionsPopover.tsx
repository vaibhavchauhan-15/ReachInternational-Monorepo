/**
 * ReachInternational Mobile — Geist Design System User Actions Bottom Sheet
 * Clean, role-aware, grouped bottom sheet with contextual visibility,
 * multi-word initials, subtitle clarity, and zero dangling borders.
 */

import React, { useMemo } from 'react';
import { View, StyleSheet, ScrollView } from 'react-native';
import { Badge, Text, useTheme } from '../ui';
import { Sheet } from '../ui/overlay/Sheet';
import { Pressable } from '../ui/touch/Pressable';
import { spacingNumeric, radiusNumeric } from '@reachinternational/design-tokens';
import { formatUserLocation, getUserInitials } from '@reachinternational/utils';
import { isSupervisedRole } from '@reachinternational/permissions';
import {
  ChevronRight,
  Edit2,
  Eye,
  KeyRound,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserX,
  Wrench,
  X,
} from '../ui/icon';
import type { UserRecord } from './UserDetailModal';

export interface UserActionsPopoverProps {
  user: UserRecord | null;
  onClose: () => void;
  onViewDetails?: (user: UserRecord) => void;
  onEdit: (user: UserRecord) => void;
  onResetPassword: (user: UserRecord) => void;
  onToggleStatus: (user: UserRecord) => void;
  onDelete: (user: UserRecord) => void;
  onAssignSupervisor?: (user: UserRecord) => void;
  onAssignMachine?: (user: UserRecord) => void;
  canEdit?: boolean;
  canResetPassword?: boolean;
  canToggleStatus?: boolean;
  canDelete?: boolean;
  canAssignSupervisor?: boolean;
  canAssignMachine?: boolean;
  currentAuthUserId?: string;
  currentUserRole?: string;
}

interface ActionItemConfig {
  key: string;
  label: string;
  subtitle: string;
  icon: React.ReactNode;
  iconBg: string;
  onPress: () => void;
  danger?: boolean;
  success?: boolean;
  warning?: boolean;
}

function ActionRow({
  item,
  isLast,
}: {
  item: ActionItemConfig;
  isLast: boolean;
}) {
  const { theme } = useTheme();
  const labelColor = item.danger
    ? theme.colors.error
    : item.success
    ? '#059669'
    : item.warning
    ? '#b45309'
    : theme.colors.ink;

  return (
    <Pressable
      variant="plain"
      hitSlopToMin48
      onPress={item.onPress}
      accessibilityRole="button"
      accessibilityLabel={item.label}
      style={[
        styles.actionRow,
        {
          borderBottomColor: theme.colors.hairline,
          borderBottomWidth: isLast ? 0 : 1,
        },
      ]}
    >
      <View style={[styles.iconBox, { backgroundColor: item.iconBg }]}>
        {item.icon}
      </View>
      <View style={styles.actionTextWrap}>
        <Text variant="small" weight="semibold" style={{ color: labelColor }} numberOfLines={1}>
          {item.label}
        </Text>
        <Text variant="caption" style={{ color: theme.colors.mute }} numberOfLines={1}>
          {item.subtitle}
        </Text>
      </View>
      <ChevronRight
        size={15}
        color={item.danger ? theme.colors.error : theme.colors.mute}
      />
    </Pressable>
  );
}

export const UserActionsPopover: React.FC<UserActionsPopoverProps> = ({
  user,
  onClose,
  onViewDetails,
  onEdit,
  onResetPassword,
  onToggleStatus,
  onDelete,
  onAssignSupervisor,
  onAssignMachine,
  canEdit = true,
  canResetPassword = true,
  canToggleStatus = false,
  canDelete = false,
  canAssignSupervisor = false,
  canAssignMachine = false,
  currentAuthUserId,
  currentUserRole,
}) => {
  const { theme, isDark } = useTheme();

  const initials = useMemo(
    () => (user ? getUserInitials(user.full_name) : 'U'),
    [user]
  );
  const locationLine = useMemo(
    () => (user ? formatUserLocation(user.city, user.district, user.state) : ''),
    [user]
  );

  if (!user) return null;

  const normalizedCallerRole = currentUserRole?.toLowerCase() || '';
  const normalizedTargetRole = user.role?.toLowerCase() || '';

  const isSelf = currentAuthUserId === user.id;
  // Canonical supervisor projection: hydrated records use `supervisor`, leandirectory rows use `supervisors`.
  const supervisorName =
    user.supervisor?.full_name || user.supervisors?.[0]?.full_name || null;
  const isAdminTargetingSuperAdmin =
    normalizedCallerRole === 'admin' && normalizedTargetRole === 'super_admin';
  const isManagementRestricted =
    (normalizedCallerRole === 'manager' || normalizedCallerRole === 'hr') &&
    (normalizedTargetRole === 'admin' || normalizedTargetRole === 'super_admin');

  const canMutateTarget = !isAdminTargetingSuperAdmin && !isManagementRestricted;
  const canMutatePrivileged = !isSelf && canMutateTarget;

  // Domain rules:
  // - Reporting supervisors apply strictly to Operator accounts (`isSupervisedRole`)
  // - Equipment assignment applies to field operational roles (Operators & Supervisors)
  const targetSupportsSupervisor = isSupervisedRole(normalizedTargetRole);
  const targetSupportsMachine =
    normalizedTargetRole === 'operator' || normalizedTargetRole === 'supervisor';

  const tints = {
    blue: isDark ? '#0c4a6e' : '#f0f9ff',
    amber: isDark ? '#451a03' : '#fffbeb',
    emerald: isDark ? '#064e3b' : '#ecfdf5',
    teal: isDark ? '#134e4a' : '#f0fdfa',
    neutral: theme.colors.canvas,
    red: isDark ? '#450a0a' : '#fef2f2',
  };

  const accountActions: ActionItemConfig[] = [];

  if (onViewDetails) {
    accountActions.push({
      key: 'view',
      label: 'View full profile',
      subtitle: 'Details, KYC verification & activity trail',
      icon: <Eye size={16} color={theme.colors.ink} />,
      iconBg: tints.neutral,
      onPress: () => {
        onClose();
        onViewDetails(user);
      },
    });
  }

  if (canEdit && canMutateTarget) {
    accountActions.push({
      key: 'edit',
      label: 'Edit user details',
      subtitle: 'Update contact info, address, salary & profile',
      icon: <Edit2 size={16} color={theme.colors.link} />,
      iconBg: tints.blue,
      onPress: () => {
        onClose();
        onEdit(user);
      },
    });
  }

  if (canResetPassword && canMutatePrivileged) {
    accountActions.push({
      key: 'reset_pwd',
      label: 'Reset password',
      subtitle: 'Set a temporary password for next sign-in',
      icon: <KeyRound size={16} color="#d97706" />,
      iconBg: tints.amber,
      onPress: () => {
        onClose();
        onResetPassword(user);
      },
    });
  }

  const assignmentActions: ActionItemConfig[] = [];

  if (canAssignSupervisor && targetSupportsSupervisor && !isSelf && onAssignSupervisor) {
    assignmentActions.push({
      key: 'assign_supervisor',
      label: 'Assign supervisor',
      subtitle: supervisorName
        ? `Current: ${supervisorName}`
        : 'Assign a reporting field supervisor',
      icon: <ShieldCheck size={16} color={theme.colors.link} />,
      iconBg: tints.blue,
      onPress: () => {
        onClose();
        onAssignSupervisor(user);
      },
    });
  }

  if (canAssignMachine && targetSupportsMachine && onAssignMachine) {
    assignmentActions.push({
      key: 'assign_machine',
      label: 'Assign machine',
      subtitle:
        normalizedTargetRole === 'operator'
          ? 'Manage active machinery & shift schedule'
          : 'Assign supervised machines & sites',
      icon: <Wrench size={16} color="#0d9488" />,
      iconBg: tints.teal,
      onPress: () => {
        onClose();
        onAssignMachine(user);
      },
    });
  }

  const accessControlActions: ActionItemConfig[] = [];

  if (canToggleStatus && canMutatePrivileged) {
    const isActive = user.status === 'active';
    accessControlActions.push({
      key: 'toggle_status',
      label: isActive ? 'Deactivate user' : 'Activate user',
      subtitle: isActive
        ? 'Pause login access & detach active shifts'
        : 'Restore account sign-in access',
      icon: isActive ? (
        <UserX size={16} color="#d97706" />
      ) : (
        <UserCheck size={16} color="#059669" />
      ),
      iconBg: isActive ? tints.amber : tints.emerald,
      success: !isActive,
      warning: isActive,
      onPress: () => {
        onClose();
        onToggleStatus(user);
      },
    });
  }

  if (canDelete && canMutatePrivileged) {
    accessControlActions.push({
      key: 'delete',
      label: 'Delete user',
      subtitle: 'Deactivate or remove unused account record',
      icon: <Trash2 size={16} color={theme.colors.error} />,
      iconBg: tints.red,
      danger: true,
      onPress: () => {
        onClose();
        onDelete(user);
      },
    });
  }

  const sections = [
    { id: 'account', title: 'ACCOUNT', items: accountActions },
    { id: 'assignments', title: 'ASSIGNMENTS', items: assignmentActions },
    { id: 'access', title: 'ACCESS & DANGER ZONE', items: accessControlActions },
  ].filter((sec) => sec.items.length > 0);

  return (
    <Sheet visible onClose={onClose} maxHeightRatio={0.78}>
      <View style={styles.sheetInner}>
        {/* Header */}
        <View style={[styles.header, { borderBottomColor: theme.colors.hairline }]}>
          <View style={styles.headerInfo}>
            <View
              style={[
                styles.avatar,
                {
                  backgroundColor: theme.colors.canvas,
                  borderColor: theme.colors.hairline,
                },
              ]}
            >
              <Text variant="small" weight="semibold" style={{ color: theme.colors.ink }}>
                {initials}
              </Text>
            </View>
            <View style={styles.headerText}>
              <Text variant="body" weight="semibold" numberOfLines={1} style={{ color: theme.colors.ink }}>
                {user.full_name || 'Unnamed User'}
              </Text>
              <View style={styles.headerMetaRow}>
                <Badge role={user.role} size="sm" />
                <Badge status={user.status} dot size="sm" />
                {user.employee_id ? (
                  <Text variant="mono" numberOfLines={1} style={{ color: theme.colors.mute }}>
                    {user.employee_id}
                  </Text>
                ) : null}
              </View>
              {user.phone || locationLine ? (
                <Text variant="caption" numberOfLines={1} style={{ color: theme.colors.mute, marginTop: 3 }}>
                  {[user.phone?.trim(), locationLine].filter(Boolean).join(' · ')}
                </Text>
              ) : null}
            </View>
          </View>
          <Pressable
            variant="plain"
            hitSlopToMin48
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Close actions"
            style={[
              styles.closeBtn,
              {
                backgroundColor: theme.colors.canvas,
                borderColor: theme.colors.hairline,
              },
            ]}
          >
            <X size={16} color={theme.colors.mute} />
          </Pressable>
        </View>

        {/* Scrollable Grouped Action Cards */}
        <ScrollView
          bounces={false}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.scrollContent}
        >
          {sections.map((section) => (
            <View key={section.id} style={styles.sectionBlock}>
              <Text variant="micro" weight="semibold" style={{ color: theme.colors.mute, marginLeft: 4 }}>
                {section.title}
              </Text>
              <View
                style={[
                  styles.groupCard,
                  {
                    backgroundColor: theme.colors.canvasElevated,
                    borderColor: theme.colors.hairline,
                  },
                ]}
              >
                {section.items.map((item, idx) => (
                  <ActionRow
                    key={item.key}
                    item={item}
                    isLast={idx === section.items.length - 1}
                  />
                ))}
              </View>
            </View>
          ))}
        </ScrollView>
      </View>
    </Sheet>
  );
};

const styles = StyleSheet.create({
  sheetInner: {
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    paddingHorizontal: spacingNumeric.lg,
    paddingTop: spacingNumeric.sm,
    paddingBottom: spacingNumeric.md,
    borderBottomWidth: 1,
    gap: spacingNumeric.sm,
  },
  headerInfo: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacingNumeric.md,
    flex: 1,
    minWidth: 0,
  },
  avatar: {
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    marginTop: 2,
  },
  headerText: {
    flex: 1,
    minWidth: 0,
  },
  headerMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  scrollContent: {
    paddingHorizontal: spacingNumeric.lg,
    paddingTop: spacingNumeric.md,
    paddingBottom: spacingNumeric.lg,
    gap: spacingNumeric.md,
  },
  sectionBlock: {
    gap: 6,
  },
  groupCard: {
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
    overflow: 'hidden',
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacingNumeric.md,
    paddingHorizontal: spacingNumeric.md,
    paddingVertical: spacingNumeric.md - 2,
    minHeight: 54,
  },
  iconBox: {
    width: 34,
    height: 34,
    borderRadius: radiusNumeric.md,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  actionTextWrap: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
});
