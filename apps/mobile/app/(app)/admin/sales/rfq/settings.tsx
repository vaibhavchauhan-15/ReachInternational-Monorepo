import React, { useEffect, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { spacingNumeric } from '@reachinternational/design-tokens';
import { useAuth } from '../../../../../lib/auth/useAuth';
import {
  useTheme,
  MobileHeader,
  ScrollArea,
  Card,
  Input,
  Textarea,
  Button,
  Text,
  Skeleton,
  ErrorState,
  PermissionDeniedView,
} from '../../../../../components/ui';
import {
  CollapsibleTopChrome,
  useCollapsibleScrollChrome,
} from '../../../../../components/navigation';
import { useRfqBusinessProfile, useRfqMutations } from '../../../../../lib/hooks/useRfqData';
import { useToast } from '../../../../../components/ui/overlay';
import { haptics } from '../../../../../lib/haptics';

const ALLOWED_SETTINGS_ROLES = ['super_admin', 'admin'];

export default function RfqSettingsScreen() {
  const { theme } = useTheme();
  const { role } = useAuth();
  const { toast } = useToast();
  const chrome = useCollapsibleScrollChrome();

  const normalizedRole = (role || '').toLowerCase();
  const canManageSettings = ALLOWED_SETTINGS_ROLES.includes(normalizedRole);

  const { data: profile, isLoading, error, refetch } = useRfqBusinessProfile(canManageSettings);
  const { updateBusinessProfile } = useRfqMutations();

  const [legalName, setLegalName] = useState('');
  const [gstin, setGstin] = useState('');
  const [address, setAddress] = useState('');
  const [stateCode, setStateCode] = useState('MH');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [validityDays, setValidityDays] = useState('15');
  const [gstRate, setGstRate] = useState('18');
  const [termsMd, setTermsMd] = useState('');

  useEffect(() => {
    if (!profile) return;
    setLegalName(profile.legal_name || '');
    setGstin(profile.gstin || '');
    setAddress(profile.address || '');
    setStateCode(profile.state_code || 'MH');
    setPhone(profile.phone || '');
    setEmail(profile.email || '');
    setValidityDays(String(profile.default_validity_days ?? 15));
    setGstRate(String(profile.default_gst_rate ?? 18));
    setTermsMd(profile.default_terms_md || '');
  }, [profile]);

  if (role && !canManageSettings) {
    return (
      <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
        <MobileHeader title="RFQ Settings" showBack={true} backRoute="/admin/sales/rfq" />
        <PermissionDeniedView
          featureName="RFQ Business Settings"
          currentRole={role}
          requiredRoles={ALLOWED_SETTINGS_ROLES}
        />
      </View>
    );
  }

  const handleSave = async () => {
    try {
      await updateBusinessProfile.mutateAsync({
        legal_name: legalName.trim(),
        gstin: gstin.trim().toUpperCase(),
        address: address.trim(),
        state_code: stateCode.trim().toUpperCase(),
        phone: phone.trim(),
        email: email.trim(),
        default_validity_days: Math.max(1, Number(validityDays || 15)),
        default_gst_rate: Math.max(0, Number(gstRate || 18)),
        default_terms_md: termsMd.trim(),
      });
      haptics.confirm();
      toast('success', 'Settings Saved', 'Quotation defaults updated.');
    } catch (err: any) {
      haptics.reject();
      toast('error', 'Save Failed', err?.message || 'Unable to save business settings.');
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
      <CollapsibleTopChrome chrome={chrome}>
        <MobileHeader title="RFQ Business Settings" showBack={true} backRoute="/admin/sales/rfq" />
      </CollapsibleTopChrome>

      {isLoading && !profile ? (
        <View style={[styles.content, { paddingTop: chrome.topInset + spacingNumeric.md }]}>
          <Skeleton height={240} />
        </View>
      ) : error ? (
        <View style={[styles.content, { paddingTop: chrome.topInset + spacingNumeric.md }]}>
          <ErrorState error={error} onRetry={() => { void refetch(); }} />
        </View>
      ) : (
        <ScrollArea
          chrome={chrome}
          contentContainerStyle={[
            styles.content,
            { paddingTop: chrome.topInset + spacingNumeric.md },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          <Card style={styles.sectionCard}>
            <Text variant="label" weight="semibold" style={{ color: theme.colors.ink }}>
              Legal Entity & Tax Defaults
            </Text>
            <Input label="Legal Company Name" value={legalName} onChangeText={setLegalName} />
            <View style={styles.rowTwo}>
              <View style={styles.halfCol}>
                <Input
                  label="GSTIN"
                  value={gstin}
                  onChangeText={(t) => setGstin(t.toUpperCase())}
                />
              </View>
              <View style={styles.halfCol}>
                <Input
                  label="Origin State Code"
                  value={stateCode}
                  onChangeText={(t) => setStateCode(t.toUpperCase())}
                />
              </View>
            </View>
            <Input label="Registered Address" value={address} onChangeText={setAddress} />
            <View style={styles.rowTwo}>
              <View style={styles.halfCol}>
                <Input label="Sales Phone" value={phone} onChangeText={setPhone} />
              </View>
              <View style={styles.halfCol}>
                <Input label="Sales Email" value={email} onChangeText={setEmail} />
              </View>
            </View>
            <View style={styles.rowTwo}>
              <View style={styles.halfCol}>
                <Input
                  label="Default Validity (days)"
                  keyboardType="number-pad"
                  value={validityDays}
                  onChangeText={setValidityDays}
                />
              </View>
              <View style={styles.halfCol}>
                <Input
                  label="Default GST (%)"
                  keyboardType="decimal-pad"
                  value={gstRate}
                  onChangeText={setGstRate}
                />
              </View>
            </View>
            <Textarea
              label="Default Terms & Conditions"
              value={termsMd}
              onChangeText={setTermsMd}
              numberOfLines={5}
            />
          </Card>

          <Button
            variant="primary"
            onPress={() => void handleSave()}
            loading={updateBusinessProfile.isPending}
            style={styles.saveBtn}
          >
            Save Business Settings
          </Button>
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
    gap: spacingNumeric.sm,
  },
  rowTwo: {
    flexDirection: 'row',
    gap: spacingNumeric.sm,
  },
  halfCol: {
    flex: 1,
    minWidth: 0,
  },
  saveBtn: {
    minHeight: 44,
  },
});
