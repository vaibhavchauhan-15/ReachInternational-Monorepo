import React, { useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { spacingNumeric } from '@reachinternational/design-tokens';
import type { RfqSource } from '@reachinternational/types';
import { useAuth } from '../../../../../lib/auth/useAuth';
import {
  useTheme,
  MobileHeader,
  ScrollArea,
  Card,
  Input,
  Textarea,
  DropdownFilterSelector,
  Button,
  FormError,
  Text,
  PermissionDeniedView,
} from '../../../../../components/ui';
import {
  CollapsibleTopChrome,
  useCollapsibleScrollChrome,
} from '../../../../../components/navigation';
import { useRfqCatalogOptions, useRfqMutations } from '../../../../../lib/hooks/useRfqData';
import { useToast } from '../../../../../components/ui/overlay';
import { haptics } from '../../../../../lib/haptics';

const ALLOWED_RFQ_ROLES = ['super_admin', 'admin', 'sales'];

export default function NewManualRfqScreen() {
  const router = useRouter();
  const { theme } = useTheme();
  const { role } = useAuth();
  const { toast } = useToast();
  const chrome = useCollapsibleScrollChrome();

  const normalizedRole = (role || '').toLowerCase();
  const canAccessRfq = ALLOWED_RFQ_ROLES.includes(normalizedRole);

  const { data: catalog } = useRfqCatalogOptions(canAccessRfq);
  const { submitManualRfq } = useRfqMutations();

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [projectCity, setProjectCity] = useState('');
  const [projectStateCode, setProjectStateCode] = useState('MH');
  const [source, setSource] = useState<RfqSource>('phone');
  const [requirementType, setRequirementType] = useState<'rental' | 'purchase'>('rental');
  const [equipmentId, setEquipmentId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [customDesc, setCustomDesc] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [durationVal, setDurationVal] = useState('1');
  const [durationUnit, setDurationUnit] = useState<'day' | 'week' | 'month'>('month');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  if (role && !canAccessRfq) {
    return (
      <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
        <MobileHeader title="New Manual RFQ" showBack={true} backRoute="/admin/sales/rfq" />
        <PermissionDeniedView
          featureName="Manual RFQ Creation"
          currentRole={role}
          requiredRoles={ALLOWED_RFQ_ROLES}
        />
      </View>
    );
  }

  const handleSubmit = async () => {
    setFormError(null);
    try {
      const res = await submitManualRfq.mutateAsync({
        full_name: fullName.trim(),
        phone: phone.trim(),
        email: email.trim(),
        company_name: companyName.trim() || fullName.trim(),
        project_city: projectCity.trim(),
        project_state_code: projectStateCode.trim().toUpperCase(),
        source,
        client_notes: notes.trim() || undefined,
        consent: true,
        attachments: [],
        items: [
          {
            requirement_type: requirementType,
            equipment_id: equipmentId || undefined,
            category_id: !equipmentId && categoryId ? categoryId : undefined,
            custom_description:
              !equipmentId && !categoryId ? customDesc.trim() || undefined : undefined,
            quantity: Math.max(1, Number(quantity || 1)),
            duration_value:
              requirementType === 'rental' ? Math.max(1, Number(durationVal || 1)) : undefined,
            duration_unit: requirementType === 'rental' ? durationUnit : undefined,
            sort_order: 0,
          },
        ],
      });
      haptics.confirm();
      toast('success', 'RFQ Created', `${res?.rfq_number || 'Quote request'} saved.`);
      if (res?.rfq_id) {
        router.replace(`/admin/sales/rfq/${res.rfq_id}` as any);
      } else {
        router.replace('/admin/sales/rfq' as any);
      }
    } catch (err: any) {
      haptics.reject();
      setFormError(err?.message || 'Unable to save manual quote request.');
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
      <CollapsibleTopChrome chrome={chrome}>
        <MobileHeader title="New Manual RFQ" showBack={true} backRoute="/admin/sales/rfq" />
      </CollapsibleTopChrome>

      <ScrollArea
        chrome={chrome}
        contentContainerStyle={[
          styles.content,
          { paddingTop: chrome.topInset + spacingNumeric.md },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        {formError ? <FormError message={formError} /> : null}

        <Card style={styles.sectionCard}>
          <Text variant="label" weight="semibold" style={{ color: theme.colors.ink }}>
            Customer & Site Information
          </Text>
          <Input
            label="Contact Name"
            required
            value={fullName}
            onChangeText={setFullName}
            placeholder="e.g. Rajesh Sharma"
          />
          <View style={styles.rowTwo}>
            <View style={styles.halfCol}>
              <Input
                label="Phone"
                required
                keyboardType="phone-pad"
                value={phone}
                onChangeText={setPhone}
                placeholder="9876543210"
              />
            </View>
            <View style={styles.halfCol}>
              <Input
                label="Email"
                required
                keyboardType="email-address"
                autoCapitalize="none"
                value={email}
                onChangeText={setEmail}
                placeholder="name@company.com"
              />
            </View>
          </View>
          <Input
            label="Company Name"
            value={companyName}
            onChangeText={setCompanyName}
            placeholder="Optional company or contractor"
          />
          <View style={styles.rowTwo}>
            <View style={styles.halfCol}>
              <Input
                label="Project City"
                required
                value={projectCity}
                onChangeText={setProjectCity}
                placeholder="Pune"
              />
            </View>
            <View style={styles.halfCol}>
              <Input
                label="State Code"
                required
                value={projectStateCode}
                onChangeText={(t) => setProjectStateCode(t.toUpperCase())}
                placeholder="MH"
              />
            </View>
          </View>
          <DropdownFilterSelector
            label="Enquiry Source"
            selectedId={source}
            options={[
              { id: 'phone', label: 'Phone Call' },
              { id: 'whatsapp', label: 'WhatsApp' },
              { id: 'email', label: 'Direct Email' },
              { id: 'walk_in', label: 'Walk-in' },
              { id: 'referral', label: 'Referral' },
            ]}
            onSelect={(v) => setSource(v as RfqSource)}
          />
        </Card>

        <Card style={styles.sectionCard}>
          <Text variant="label" weight="semibold" style={{ color: theme.colors.ink }}>
            Equipment Requirement
          </Text>

          <DropdownFilterSelector
            label="Requirement Type"
            selectedId={requirementType}
            options={[
              { id: 'rental', label: 'Rental' },
              { id: 'purchase', label: 'Purchase' },
            ]}
            onSelect={(v) => setRequirementType(v as 'rental' | 'purchase')}
          />

          <DropdownFilterSelector
            label="Catalog Equipment Model (Optional)"
            selectedId={equipmentId}
            options={[
              { id: '', label: 'None — select category or describe below' },
              ...(catalog?.equipment || []).map((e) => ({
                id: e.id,
                label: `${e.model_name} (${e.model_number})`,
              })),
            ]}
            onSelect={(v) => {
              setEquipmentId(v);
              if (v) {
                setCategoryId('');
                setCustomDesc('');
              }
            }}
          />

          {!equipmentId ? (
            <>
              <DropdownFilterSelector
                label="Equipment Category (Optional)"
                selectedId={categoryId}
                options={[
                  { id: '', label: 'Any / Custom' },
                  ...(catalog?.categories || []).map((c) => ({ id: c.id, label: c.name })),
                ]}
                onSelect={setCategoryId}
              />
              {!categoryId ? (
                <Input
                  label="Custom Equipment Description"
                  value={customDesc}
                  onChangeText={setCustomDesc}
                  placeholder="e.g. 20m articulated boom lift"
                />
              ) : null}
            </>
          ) : null}

          <View style={styles.rowTwo}>
            <View style={styles.halfCol}>
              <Input
                label="Quantity"
                keyboardType="number-pad"
                value={quantity}
                onChangeText={setQuantity}
              />
            </View>
            {requirementType === 'rental' ? (
              <View style={styles.halfCol}>
                <Input
                  label="Duration"
                  keyboardType="number-pad"
                  value={durationVal}
                  onChangeText={setDurationVal}
                />
              </View>
            ) : null}
          </View>

          {requirementType === 'rental' ? (
            <DropdownFilterSelector
              label="Duration Unit"
              selectedId={durationUnit}
              options={[
                { id: 'day', label: 'Days' },
                { id: 'week', label: 'Weeks' },
                { id: 'month', label: 'Months' },
              ]}
              onSelect={(v) => setDurationUnit(v as 'day' | 'week' | 'month')}
            />
          ) : null}

          <Textarea
            label="Client Notes"
            value={notes}
            onChangeText={setNotes}
            placeholder="Delivery constraints, site access notes..."
            numberOfLines={3}
          />
        </Card>

        <View style={styles.actionsRow}>
          <Button
            variant="outline"
            onPress={() => router.replace('/admin/sales/rfq' as any)}
            style={styles.flexBtn}
            disabled={submitManualRfq.isPending}
          >
            Cancel
          </Button>
          <Button
            variant="primary"
            onPress={() => void handleSubmit()}
            loading={submitManualRfq.isPending}
            style={styles.flexBtn}
          >
            Create RFQ
          </Button>
        </View>
      </ScrollArea>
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
  actionsRow: {
    flexDirection: 'row',
    gap: spacingNumeric.sm,
  },
  flexBtn: {
    flex: 1,
    minHeight: 44,
  },
});
