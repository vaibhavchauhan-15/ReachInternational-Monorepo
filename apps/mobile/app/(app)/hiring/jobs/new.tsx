import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { useAuth } from '../../../../lib/auth/useAuth';
import { useTheme, MobileHeader, PermissionDeniedView } from '../../../../components/ui';
import { CollapsibleTopChrome, useCollapsibleScrollChrome } from '../../../../components/navigation';
import { JobFormView } from '../../../../components/hiring/JobFormView';

const ALLOWED_MANAGE_ROLES = ['super_admin', 'admin', 'hr'];

export default function NewJobScreen() {
  const router = useRouter();
  const { theme } = useTheme();
  const { user, role } = useAuth();
  const chrome = useCollapsibleScrollChrome();

  const normalizedRole = (role || '').toLowerCase();
  const canManageHiring = ALLOWED_MANAGE_ROLES.includes(normalizedRole);

  if (role && !canManageHiring) {
    return (
      <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
        <MobileHeader title="New Job Posting" showBack={true} backRoute="/hiring/jobs" />
        <PermissionDeniedView
          featureName="Job Posting Creation"
          currentRole={role}
          requiredRoles={ALLOWED_MANAGE_ROLES}
        />
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
      <CollapsibleTopChrome chrome={chrome}>
        <MobileHeader title="New Job Posting" showBack={true} backRoute="/hiring/jobs" />
      </CollapsibleTopChrome>
      <JobFormView
        chrome={chrome}
        actorId={user?.id}
        onSuccess={(jobId) => router.replace(`/hiring/jobs/${jobId}` as any)}
        onCancel={() => router.replace('/hiring/jobs' as any)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
});
