import React, { useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { spacingNumeric } from '@reachinternational/design-tokens';
import type { JobStatus } from '@reachinternational/types';
import { useAuth } from '../../../../../lib/auth/useAuth';
import {
  useTheme,
  MobileHeader,
  ScrollArea,
  Card,
  Badge,
  Text,
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  PermissionDeniedView,
  Skeleton,
  AppRefreshControl,
} from '../../../../../components/ui';
import {
  CollapsibleTopChrome,
  useCollapsibleScrollChrome,
} from '../../../../../components/navigation';
import { Briefcase, Edit2, Trash2, Users } from '../../../../../components/ui/icon';
import {
  useHiringJobDetail,
  useJobStatusMutation,
  useDeleteJobMutation,
  JOB_TRANSITIONS,
} from '../../../../../lib/hooks/useHiringData';
import { useToast } from '../../../../../components/ui/overlay';
import { haptics } from '../../../../../lib/haptics';

const ALLOWED_HIRING_ROLES = ['super_admin', 'admin', 'hr', 'manager'];

export default function HiringJobDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { theme } = useTheme();
  const { user, role } = useAuth();
  const { toast } = useToast();
  const chrome = useCollapsibleScrollChrome({ hasSubtitle: true });

  const normalizedRole = (role || '').toLowerCase();
  const canViewHiring = ALLOWED_HIRING_ROLES.includes(normalizedRole);
  const canManageHiring = ['super_admin', 'admin', 'hr'].includes(normalizedRole);

  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const { data: job, isLoading, isFetching, error, refetch } = useHiringJobDetail(
    id,
    canViewHiring
  );
  const statusMutation = useJobStatusMutation();
  const deleteMutation = useDeleteJobMutation();

  if (role && !canViewHiring) {
    return (
      <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
        <MobileHeader title="Job Detail" showBack={true} backRoute="/hiring/jobs" />
        <PermissionDeniedView
          featureName="Job Posting Detail"
          currentRole={role}
          requiredRoles={ALLOWED_HIRING_ROLES}
        />
      </View>
    );
  }

  const handleStatusChange = async (nextStatus: JobStatus) => {
    if (!job) return;
    try {
      await statusMutation.mutateAsync({
        id: job.id,
        currentStatus: job.status,
        nextStatus,
        actorId: user?.id,
      });
      haptics.confirm();
      toast('success', 'Status Updated', `Job is now ${nextStatus}.`);
    } catch (err: any) {
      haptics.reject();
      toast('error', 'Update Failed', err?.message || 'Could not transition status.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!job) return;
    try {
      await deleteMutation.mutateAsync({ id: job.id, actorId: user?.id });
      setConfirmDeleteOpen(false);
      haptics.confirm();
      toast('success', 'Job Archived', `"${job.title}" moved to archive.`);
      router.replace('/hiring/jobs' as any);
    } catch (err: any) {
      haptics.reject();
      toast('error', 'Delete Failed', err?.message || 'Unable to delete job posting.');
    }
  };

  const nextStatuses = job ? JOB_TRANSITIONS[job.status] || [] : [];

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
      <CollapsibleTopChrome chrome={chrome}>
        <MobileHeader
          title={job?.title || 'Job Posting'}
          subtitle={job?.job_code}
          showBack={true}
          backRoute="/hiring/jobs"
          actions={
            canManageHiring && job
              ? [
                  {
                    id: 'edit-job',
                    label: 'Edit Posting',
                    icon: <Edit2 size={15} color={theme.colors.ink} />,
                    onPress: () => router.push(`/hiring/jobs/${job.id}/edit` as any),
                  },
                  {
                    id: 'delete-job',
                    label: 'Delete Posting',
                    icon: <Trash2 size={15} color={theme.colors.error} />,
                    onPress: () => setConfirmDeleteOpen(true),
                    destructive: true,
                  },
                ]
              : undefined
          }
        />
      </CollapsibleTopChrome>

      {isLoading && !job ? (
        <View style={[styles.content, { paddingTop: chrome.topInset + spacingNumeric.md }]}>
          <Skeleton height={160} />
          <Skeleton height={220} />
        </View>
      ) : error ? (
        <View style={[styles.content, { paddingTop: chrome.topInset + spacingNumeric.md }]}>
          <ErrorState error={error} onRetry={() => { void refetch(); }} />
        </View>
      ) : !job ? (
        <View style={[styles.content, { paddingTop: chrome.topInset + spacingNumeric.md }]}>
          <EmptyState
            icon={<Briefcase size={28} color={theme.colors.mute} />}
            title="Job posting not found"
            description="This job posting may have been deleted or removed."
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
            <View style={styles.headerMetaRow}>
              <Badge status={job.status} dot />
              {job.is_featured ? <Badge variant="info" label="Featured" shape="rounded" /> : null}
              <Text variant="mono" style={{ color: theme.colors.mute }}>
                {job.job_code}
              </Text>
            </View>

            <Text variant="title" weight="bold" style={{ color: theme.colors.ink }}>
              {job.title}
            </Text>

            <Text variant="body" style={{ color: theme.colors.mute }}>
              {job.department?.name || 'Department'} • {job.city}
              {job.state_name ? `, ${job.state_name}` : ''} • {job.workplace_type.toUpperCase()}
            </Text>

            <View style={styles.pillRow}>
              <Badge
                variant="outline"
                label={`${job.min_experience_years}${job.max_experience_years ? `-${job.max_experience_years}` : '+'} yrs exp`}
                shape="rounded"
              />
              <Badge variant="outline" label={`${job.openings} openings`} shape="rounded" />
              <Badge
                variant="outline"
                label={job.employment_type.replace(/_/g, ' ')}
                shape="rounded"
              />
            </View>

            {canManageHiring ? (
              <View style={styles.actionBtnRow}>
                <Button
                  variant="outline"
                  size="sm"
                  leftIcon={<Edit2 size={14} color={theme.colors.ink} />}
                  onPress={() => router.push(`/hiring/jobs/${job.id}/edit` as any)}
                  style={styles.flexBtn}
                >
                  Edit
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={<Users size={14} color={theme.colors.ink} />}
                  onPress={() =>
                    router.push(`/hiring/applications?job_id=${job.id}` as any)
                  }
                  style={styles.flexBtn}
                >
                  Applicants ({job.application_count ?? 0})
                </Button>
              </View>
            ) : null}

            {canManageHiring && nextStatuses.length > 0 ? (
              <View style={styles.transitionRow}>
                {nextStatuses.map((next) => (
                  <Button
                    key={next}
                    variant={next === 'published' ? 'primary' : 'outline'}
                    size="sm"
                    onPress={() => void handleStatusChange(next)}
                    loading={statusMutation.isPending}
                    style={styles.transitionBtn}
                  >
                    {next === 'published'
                      ? 'Publish'
                      : next === 'draft'
                      ? 'Move to Draft'
                      : next === 'closed'
                      ? 'Close Role'
                      : 'Archive'}
                  </Button>
                ))}
              </View>
            ) : null}
          </Card>

          <Card style={styles.sectionCard}>
            <Text variant="label" weight="semibold" style={{ color: theme.colors.ink }}>
              Summary
            </Text>
            <Text variant="body" style={{ color: theme.colors.ink }}>
              {job.summary}
            </Text>

            <Text
              variant="label"
              weight="semibold"
              style={{ color: theme.colors.ink, marginTop: spacingNumeric.sm }}
            >
              Description
            </Text>
            <Text variant="body" style={{ color: theme.colors.mute }}>
              {job.description_md}
            </Text>
          </Card>

          {job.responsibilities?.length ? (
            <Card style={styles.sectionCard}>
              <Text variant="label" weight="semibold" style={{ color: theme.colors.ink }}>
                Responsibilities
              </Text>
              {job.responsibilities.map((item, idx) => (
                <Text key={idx} variant="body" style={{ color: theme.colors.mute }}>
                  • {item}
                </Text>
              ))}
            </Card>
          ) : null}

          {job.requirements?.length ? (
            <Card style={styles.sectionCard}>
              <Text variant="label" weight="semibold" style={{ color: theme.colors.ink }}>
                Requirements
              </Text>
              {job.requirements.map((item, idx) => (
                <Text key={idx} variant="body" style={{ color: theme.colors.mute }}>
                  • {item}
                </Text>
              ))}
            </Card>
          ) : null}
        </ScrollArea>
      )}

      <ConfirmDialog
        visible={confirmDeleteOpen}
        onClose={() => setConfirmDeleteOpen(false)}
        onConfirm={handleConfirmDelete}
        title="Delete Job Posting"
        message={`Archive "${job?.title || 'this posting'}"? It will immediately be removed from public career listings.`}
        confirmText="Archive Job"
        variant="danger"
        isLoading={deleteMutation.isPending}
      />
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
    gap: spacingNumeric.xs,
  },
  headerMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacingNumeric.xs,
    flexWrap: 'wrap',
  },
  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: spacingNumeric.xs,
  },
  actionBtnRow: {
    flexDirection: 'row',
    gap: spacingNumeric.sm,
    marginTop: spacingNumeric.sm,
  },
  flexBtn: {
    flex: 1,
    minHeight: 44,
  },
  transitionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacingNumeric.xs,
    marginTop: spacingNumeric.xs,
  },
  transitionBtn: {
    minHeight: 44,
  },
});
