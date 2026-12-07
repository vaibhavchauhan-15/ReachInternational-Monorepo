import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { spacingNumeric } from '@reachinternational/design-tokens';
import { formatDateTime } from '@reachinternational/utils';
import { useAuth } from '../../../lib/auth/useAuth';
import {
  useTheme,
  MobileHeader,
  ScrollArea,
  Card,
  Badge,
  Text,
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
import { useAuditDetail } from '../../../lib/hooks/useAuditData';

const ALLOWED_AUDIT_ROLES = ['super_admin', 'admin', 'manager', 'supervisor', 'hr'];

function JsonBlock({
  title,
  value,
  textColor,
  muteColor,
  borderColor,
}: {
  title: string;
  value: Record<string, unknown> | null | undefined;
  textColor: string;
  muteColor: string;
  borderColor: string;
}) {
  if (!value || Object.keys(value).length === 0) return null;

  return (
    <Card style={styles.sectionCard}>
      <Text variant="label" weight="semibold" style={{ color: textColor, marginBottom: spacingNumeric.xs }}>
        {title}
      </Text>
      <View style={[styles.jsonContainer, { borderColor }]}>
        <Text variant="mono" style={{ color: muteColor }}>
          {JSON.stringify(value, null, 2)}
        </Text>
      </View>
    </Card>
  );
}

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

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
      <CollapsibleTopChrome chrome={chrome}>
        <MobileHeader
          title="Audit Event"
          subtitle={log?.action || undefined}
          showBack={true}
          backRoute="/audit"
        />
      </CollapsibleTopChrome>

      {isLoading && !log ? (
        <View style={[styles.content, { paddingTop: chrome.topInset + spacingNumeric.md }]}>
          <Skeleton height={140} />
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
          <Card style={styles.sectionCard}>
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
              {log.category ? <Badge variant="neutral" label={log.category} shape="rounded" /> : null}
            </View>

            <Text
              variant="title"
              weight="bold"
              style={{ color: theme.colors.ink, marginTop: spacingNumeric.sm }}
            >
              {log.action}
            </Text>

            <Text variant="caption" style={{ color: theme.colors.mute, marginTop: 4 }}>
              Recorded {formatDateTime(log.created_at)}
            </Text>

            <View style={[styles.metaGrid, { borderTopColor: theme.colors.hairline }]}>
              <View style={styles.metaRow}>
                <Text variant="caption" style={{ color: theme.colors.mute }}>
                  Actor
                </Text>
                <Text variant="body" weight="medium" style={{ color: theme.colors.ink }}>
                  {log.actor_name || 'System'}
                  {log.actor_role ? ` (${log.actor_role})` : ''}
                </Text>
              </View>

              <View style={styles.metaRow}>
                <Text variant="caption" style={{ color: theme.colors.mute }}>
                  Entity Type
                </Text>
                <Text variant="mono" style={{ color: theme.colors.ink }}>
                  {log.entity_type || '—'}
                </Text>
              </View>

              <View style={styles.metaRow}>
                <Text variant="caption" style={{ color: theme.colors.mute }}>
                  Entity Name / ID
                </Text>
                <Text variant="mono" style={{ color: theme.colors.ink }}>
                  {log.entity_name || log.entity_id || '—'}
                </Text>
              </View>

              {log.ip_address ? (
                <View style={styles.metaRow}>
                  <Text variant="caption" style={{ color: theme.colors.mute }}>
                    IP Address
                  </Text>
                  <Text variant="mono" style={{ color: theme.colors.ink }}>
                    {log.ip_address}
                  </Text>
                </View>
              ) : null}
            </View>
          </Card>

          <JsonBlock
            title="Before State"
            value={log.before_state}
            textColor={theme.colors.ink}
            muteColor={theme.colors.mute}
            borderColor={theme.colors.hairline}
          />
          <JsonBlock
            title="After State"
            value={log.after_state}
            textColor={theme.colors.ink}
            muteColor={theme.colors.mute}
            borderColor={theme.colors.hairline}
          />
          <JsonBlock
            title="Details"
            value={log.details}
            textColor={theme.colors.ink}
            muteColor={theme.colors.mute}
            borderColor={theme.colors.hairline}
          />
          <JsonBlock
            title="Metadata"
            value={log.metadata}
            textColor={theme.colors.ink}
            muteColor={theme.colors.mute}
            borderColor={theme.colors.hairline}
          />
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
    maxWidth: 820,
    width: '100%',
    alignSelf: 'center',
  },
  sectionCard: {
    padding: spacingNumeric.md,
  },
  badgeHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacingNumeric.xs,
    flexWrap: 'wrap',
  },
  metaGrid: {
    marginTop: spacingNumeric.md,
    paddingTop: spacingNumeric.md,
    borderTopWidth: 1,
    gap: spacingNumeric.sm,
  },
  metaRow: {
    gap: 2,
  },
  jsonContainer: {
    borderWidth: 1,
    borderRadius: 8,
    padding: spacingNumeric.sm,
  },
});
