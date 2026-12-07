import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { spacingNumeric } from '@reachinternational/design-tokens';
import { useAuth } from '../../../../../lib/auth/useAuth';
import {
  useTheme,
  MobileHeader,
  Skeleton,
  ErrorState,
  EmptyState,
  PermissionDeniedView,
} from '../../../../../components/ui';
import {
  CollapsibleTopChrome,
  useCollapsibleScrollChrome,
} from '../../../../../components/navigation';
import { Briefcase } from '../../../../../components/ui/icon';
import { useHiringJobDetail } from '../../../../../lib/hooks/useHiringData';
import { JobFormView } from '../../../../../components/hiring/JobFormView';

const ALLOWED_MANAGE_ROLES = ['super_admin', 'admin', 'hr'];

export default function EditJobScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { theme } = useTheme();
  const { user, role } = useAuth();
  const chrome = useCollapsibleScrollChrome({ hasSubtitle: true });

  const normalizedRole = (role || '').toLowerCase();
  const canManageHiring = ALLOWED_MANAGE_ROLES.includes(normalizedRole);

  const { data: job, isLoading, error, refetch } = useHiringJobDetail(id, canManageHiring);

  if (role && !canManageHiring) {
    return (
      <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
        <MobileHeader title="Edit Job" showBack={true} backRoute={`/hiring/jobs/${id}`} />
        <PermissionDeniedView
          featureName="Job Posting Editor"
          currentRole={role}
          requiredRoles={ALLOWED_MANAGE_ROLES}
        />
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
      <CollapsibleTopChrome chrome={chrome}>
        <MobileHeader
          title="Edit Job Posting"
          subtitle={job?.job_code}
          showBack={true}
          backRoute={`/hiring/jobs/${id}`}
        />
      </CollapsibleTopChrome>

      {isLoading && !job ? (
        <View style={[styles.padded, { paddingTop: chrome.topInset + spacingNumeric.md }]}>
          <Skeleton height={220} />
        </View>
      ) : error ? (
        <View style={[styles.padded, { paddingTop: chrome.topInset + spacingNumeric.md }]}>
          <ErrorState error={error} onRetry={() => { void refetch(); }} />
        </View>
      ) : !job ? (
        <View style={[styles.padded, { paddingTop: chrome.topInset + spacingNumeric.md }]}>
          <EmptyState
            icon={<Briefcase size={28} color={theme.colors.mute} />}
            title="Job not found"
            description="Unable to load the requested job posting for editing."
          />
        </View>
      ) : (
        <JobFormView
          chrome={chrome}
          existingJob={job}
          actorId={user?.id}
          onSuccess={(jobId) => router.replace(`/hiring/jobs/${jobId}` as any)}
          onCancel={() => router.replace(`/hiring/jobs/${id}` as any)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  padded: {
    padding: spacingNumeric.md,
  },
});
