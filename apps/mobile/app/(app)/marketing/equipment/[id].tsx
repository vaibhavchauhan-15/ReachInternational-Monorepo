import React, { useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { spacingNumeric } from '@reachinternational/design-tokens';
import { useAuth } from '../../../../lib/auth/useAuth';
import {
  useTheme,
  MobileHeader,
  Skeleton,
  ErrorState,
  EmptyState,
  ConfirmDialog,
  PermissionDeniedView,
} from '../../../../components/ui';
import {
  CollapsibleTopChrome,
  useCollapsibleScrollChrome,
} from '../../../../components/navigation';
import { Globe, Trash2 } from '../../../../components/ui/icon';
import {
  useMarketingEquipmentDetail,
  useMarketingMutations,
} from '../../../../lib/hooks/useMarketingData';
import { EquipmentFormView } from '../../../../components/marketing/EquipmentFormView';
import { useToast } from '../../../../components/ui/overlay';
import { haptics } from '../../../../lib/haptics';

const ALLOWED_MARKETING_ROLES = ['super_admin', 'admin', 'manager', 'marketing'];

export default function EditMarketingEquipmentScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { theme } = useTheme();
  const { user, role } = useAuth();
  const { toast } = useToast();
  const chrome = useCollapsibleScrollChrome({ hasSubtitle: true });

  const normalizedRole = (role || '').toLowerCase();
  const canAccessMarketing = ALLOWED_MARKETING_ROLES.includes(normalizedRole);

  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const { data: model, isLoading, error, refetch } = useMarketingEquipmentDetail(
    id,
    canAccessMarketing
  );
  const { deleteModel } = useMarketingMutations();

  if (role && !canAccessMarketing) {
    return (
      <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
        <MobileHeader
          title="Edit Equipment Model"
          showBack={true}
          backRoute="/marketing/equipment"
        />
        <PermissionDeniedView
          featureName="Marketing Equipment Catalog"
          currentRole={role}
          requiredRoles={ALLOWED_MARKETING_ROLES}
        />
      </View>
    );
  }

  const handleConfirmDelete = async () => {
    if (!model) return;
    try {
      await deleteModel.mutateAsync({ id: model.id, actorId: user?.id });
      setConfirmDeleteOpen(false);
      haptics.confirm();
      toast('success', 'Model Archived', `"${model.model_name}" removed from public catalog.`);
      router.replace('/marketing/equipment' as any);
    } catch (err: any) {
      haptics.reject();
      toast('error', 'Delete Failed', err?.message || 'Unable to archive equipment model.');
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
      <CollapsibleTopChrome chrome={chrome}>
        <MobileHeader
          title={model?.model_name || 'Edit Equipment Model'}
          subtitle={model?.model_number}
          showBack={true}
          backRoute="/marketing/equipment"
          actions={
            model
              ? [
                  {
                    id: 'delete-model',
                    label: 'Archive Model',
                    icon: <Trash2 size={15} color={theme.colors.error} />,
                    onPress: () => setConfirmDeleteOpen(true),
                    destructive: true,
                  },
                ]
              : undefined
          }
        />
      </CollapsibleTopChrome>

      {isLoading && !model ? (
        <View style={[styles.padded, { paddingTop: chrome.topInset + spacingNumeric.md }]}>
          <Skeleton height={220} />
        </View>
      ) : error ? (
        <View style={[styles.padded, { paddingTop: chrome.topInset + spacingNumeric.md }]}>
          <ErrorState error={error} onRetry={() => { void refetch(); }} />
        </View>
      ) : !model ? (
        <View style={[styles.padded, { paddingTop: chrome.topInset + spacingNumeric.md }]}>
          <EmptyState
            icon={<Globe size={28} color={theme.colors.mute} />}
            title="Equipment model not found"
            description="This model may have been archived or deleted."
          />
        </View>
      ) : (
        <EquipmentFormView
          chrome={chrome}
          existingModel={model}
          actorId={user?.id}
          onSuccess={() => router.replace('/marketing/equipment' as any)}
          onCancel={() => router.replace('/marketing/equipment' as any)}
        />
      )}

      <ConfirmDialog
        visible={confirmDeleteOpen}
        onClose={() => setConfirmDeleteOpen(false)}
        onConfirm={handleConfirmDelete}
        title="Archive Equipment Model"
        message={`Archive "${model?.model_name || 'this model'}" and remove it from the public website?`}
        confirmText="Archive Model"
        variant="danger"
        isLoading={deleteModel.isPending}
      />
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
