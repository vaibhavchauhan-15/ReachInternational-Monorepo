import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { spacingNumeric } from '@reachinternational/design-tokens';
import { getAuditActionLabel } from '@reachinternational/utils';
import { deriveAuditCategory, AUDIT_CATEGORY_LABELS } from '@reachinternational/types';
import { useAuth } from '../../../lib/auth/useAuth';
import {
  useTheme,
  MobileHeader,
  ScrollArea,
  Card,
  Badge,
  EmptyState,
  ErrorState,
  PermissionDeniedView,
  Skeleton,
  AppRefreshControl,
} from '../../../components/ui';
import {
  CollapsibleTopChrome,
  useCollapsibleScrollChrome,
} from '../../../components/navigation';
import { ShieldCheck } from '../../../components/ui/icon';
import { AuditDetailContent } from '../../../components/audit/AuditDetailContent';
import { useAuditDetail } from '../../../lib/hooks/useAuditData';

const ALLOWED_AUDIT_ROLES = ['super_admin', 'admin', 'manager', 'supervisor', 'hr'];

export default function AuditDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { theme } = useTheme();
  const { role } = useAuth();
  const chrome = useCollapsibleScrollChrome({ hasSubtitle: true });

  const normalizedRole = (role || '').toLowerCase();
  const canAccessAudit = ALLOWED_AUDIT_ROLES.includes(normalizedRole);

  const { data: log, isLoading, isFetching, error, refetch } = useAuditDetail(
    id,
    canAccessAudit
  );

  if (role && !canAccessAudit) {
    return (
      <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
        <MobileHeader title="Audit Event" showBack={true} backRoute="/audit" />
        <PermissionDeniedView
          featureName="Audit Event Detail"
          currentRole={role}
          requiredRoles={ALLOWED_AUDIT_ROLES}
        />
      </View>
    );
  }

  const headerTitle = log ? getAuditActionLabel(log.action, log.entity_type) : 'Audit Event';

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
      <CollapsibleTopChrome chrome={chrome}>
        <MobileHeader
          title={headerTitle}
          showBack={true}
          backRoute="/audit"
        />
      </CollapsibleTopChrome>

      {isLoading && !log ? (
        <View style={[styles.content, { paddingTop: chrome.topInset + spacingNumeric.md }]}>
          <Skeleton height={120} />
          <Skeleton height={180} />
        </View>
      ) : error ? (
        <View style={[styles.content, { paddingTop: chrome.topInset + spacingNumeric.md }]}>
          <ErrorState error={error} onRetry={() => { void refetch(); }} />
        </View>
      ) : !log ? (
        <View style={[styles.content, { paddingTop: chrome.topInset + spacingNumeric.md }]}>
          <EmptyState
            icon={<ShieldCheck size={28} color={theme.colors.mute} />}
            title="Audit record not found"
            description="This audit entry does not exist or is restricted for your role."
          />
        </View>
      ) : (
        <ScrollArea
          chrome={chrome}
          contentContainerStyle={[
            styles.content,
            { paddingTop: chrome.topInset + spacingNumeric.md },
          ]}
          refreshControl={
            <AppRefreshControl
              refreshing={isFetching && !isLoading}
              onRefresh={() => { void refetch(); }}
              progressViewOffset={chrome.topInset}
            />
          }
        >
          <Card style={styles.headerBadgesCard}>
            <View style={styles.badgeHeaderRow}>
              <Badge
                variant={
                  log.severity === 'critical'
                    ? 'error'
                    : log.severity === 'warning'
                    ? 'warning'
                    : 'info'
                }
                label={(log.severity || 'info').toUpperCase()}
                dot
              />
              <Badge
                variant="neutral"
                label={
                  AUDIT_CATEGORY_LABELS[
                    (log.category || deriveAuditCategory(log.action)) as keyof typeof AUDIT_CATEGORY_LABELS
                  ] ||
                  log.category ||
                  deriveAuditCategory(log.action)
                }
                shape="rounded"
              />
            </View>
          </Card>

          <AuditDetailContent log={log} />
        </ScrollArea>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    padding: spacingNumeric.md,
    paddingBottom: 120,
    gap: spacingNumeric.md,
    maxWidth: 760,
    width: '100%',
    alignSelf: 'center',
  },
  headerBadgesCard: {
    padding: spacingNumeric.md,
  },
  badgeHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacingNumeric.xs,
    flexWrap: 'wrap',
  },
});
