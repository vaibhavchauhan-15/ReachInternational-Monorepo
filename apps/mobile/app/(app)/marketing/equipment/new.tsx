import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { useAuth } from '../../../../lib/auth/useAuth';
import { useTheme, MobileHeader, PermissionDeniedView } from '../../../../components/ui';
import { CollapsibleTopChrome, useCollapsibleScrollChrome } from '../../../../components/navigation';
import { EquipmentFormView } from '../../../../components/marketing/EquipmentFormView';

const ALLOWED_MARKETING_ROLES = ['super_admin', 'admin', 'manager', 'marketing'];

export default function NewMarketingEquipmentScreen() {
  const router = useRouter();
  const { theme } = useTheme();
  const { user, role } = useAuth();
  const chrome = useCollapsibleScrollChrome();

  const normalizedRole = (role || '').toLowerCase();
  const canAccessMarketing = ALLOWED_MARKETING_ROLES.includes(normalizedRole);

  if (role && !canAccessMarketing) {
    return (
      <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
        <MobileHeader
          title="Add Equipment Model"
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

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
      <CollapsibleTopChrome chrome={chrome}>
        <MobileHeader
          title="Add Equipment Model"
          showBack={true}
          backRoute="/marketing/equipment"
        />
      </CollapsibleTopChrome>
      <EquipmentFormView
        chrome={chrome}
        actorId={user?.id}
        onSuccess={() => router.replace('/marketing/equipment' as any)}
        onCancel={() => router.replace('/marketing/equipment' as any)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
});
