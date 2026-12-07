import React, { useState } from 'react';
import { View, StyleSheet, Linking } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { spacingNumeric } from '@reachinternational/design-tokens';
import type { RfqStatus } from '@reachinternational/types';
import { formatDate, formatDateTime } from '@reachinternational/utils';
import { useAuth } from '../../../../../lib/auth/useAuth';
import {
  useTheme,
  MobileHeader,
  ScrollArea,
  Card,
  Badge,
  Text,
  Button,
  Input,
  Textarea,
  DropdownFilterSelector,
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
import {
  FileText,
  Phone,
  Mail,
  Send,
  Plus,
} from '../../../../../components/ui/icon';
import {
  useRfqDetail,
  useRfqSalesUsers,
  useRfqMutations,
} from '../../../../../lib/hooks/useRfqData';
import { useToast } from '../../../../../components/ui/overlay';
import { haptics } from '../../../../../lib/haptics';

const ALLOWED_RFQ_ROLES = ['super_admin', 'admin', 'sales'];

const STATUS_OPTIONS: Array<{ id: RfqStatus; label: string }> = [
  { id: 'new', label: 'New' },
  { id: 'under_review', label: 'Under Review' },
  { id: 'contacted', label: 'Contacted' },
  { id: 'quotation_prepared', label: 'Quotation Prepared' },
  { id: 'quotation_sent', label: 'Quotation Sent' },
  { id: 'on_hold', label: 'On Hold' },
  { id: 'converted', label: 'Converted (Won)' },
  { id: 'lost', label: 'Lost' },
  { id: 'spam', label: 'Spam' },
];

export default function RfqDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { theme } = useTheme();
  const { role } = useAuth();
  const { toast } = useToast();
  const chrome = useCollapsibleScrollChrome({ hasSubtitle: true });

  const normalizedRole = (role || '').toLowerCase();
  const canAccessRfq = ALLOWED_RFQ_ROLES.includes(normalizedRole);
  const canReopen = ['super_admin', 'admin'].includes(normalizedRole);

  const { data: rfq, isLoading, isFetching, error, refetch } = useRfqDetail(id, canAccessRfq);
  const { data: salesUsers = [] } = useRfqSalesUsers(canAccessRfq);
  const mutations = useRfqMutations();

  const [noteText, setNoteText] = useState('');
  const [contactSummary, setContactSummary] = useState('');
  const [contactChannel, setContactChannel] = useState('phone');

  if (role && !canAccessRfq) {
    return (
      <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
        <MobileHeader title="RFQ Detail" showBack={true} backRoute="/admin/sales/rfq" />
        <PermissionDeniedView
          featureName="Quote Request Detail"
          currentRole={role}
          requiredRoles={ALLOWED_RFQ_ROLES}
        />
      </View>
    );
  }

  const handleStatusChange = async (nextStatus: string) => {
    if (!rfq || nextStatus === rfq.status) return;
    try {
      await mutations.setStatus.mutateAsync({
        id: rfq.id,
        toStatus: nextStatus as RfqStatus,
        expectedVersion: rfq.version,
        lostReason: nextStatus === 'lost' ? 'other' : null,
      });
      haptics.confirm();
      toast('success', 'Status Updated', `RFQ moved to ${nextStatus.replace(/_/g, ' ')}.`);
    } catch (err: any) {
      haptics.reject();
      toast('error', 'Update Failed', err?.message || 'Unable to change status.');
    }
  };

  const handleAssign = async (ownerId: string) => {
    if (!rfq) return;
    try {
      await mutations.assignRfq.mutateAsync({
        id: rfq.id,
        userId: ownerId || null,
        expectedVersion: rfq.version,
      });
      haptics.confirm();
      toast('success', 'Owner Updated', ownerId ? 'RFQ assigned cleanly.' : 'RFQ unassigned.');
    } catch (err: any) {
      haptics.reject();
      toast('error', 'Assign Failed', err?.message || 'Unable to assign RFQ.');
    }
  };

  const handleAddNote = async () => {
    if (!rfq || !noteText.trim()) return;
    try {
      await mutations.addNote.mutateAsync({ id: rfq.id, text: noteText });
      setNoteText('');
      haptics.confirm();
      toast('success', 'Note Added', 'Internal sales note saved.');
    } catch (err: any) {
      haptics.reject();
      toast('error', 'Failed', err?.message || 'Could not save note.');
    }
  };

  const handleLogContact = async () => {
    if (!rfq || !contactSummary.trim()) return;
    try {
      await mutations.logContact.mutateAsync({
        id: rfq.id,
        channel: contactChannel,
        summary: contactSummary,
      });
      setContactSummary('');
      haptics.confirm();
      toast('success', 'Contact Logged', 'Timeline updated.');
    } catch (err: any) {
      haptics.reject();
      toast('error', 'Failed', err?.message || 'Could not log contact.');
    }
  };

  const handleCreateQuotation = async () => {
    if (!rfq) return;
    try {
      await mutations.createQuotationVersion.mutateAsync(rfq.id);
      haptics.confirm();
      toast('success', 'Draft Created', 'New quotation version created.');
    } catch (err: any) {
      haptics.reject();
      toast('error', 'Error', err?.message || 'Failed to create quotation.');
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
      <CollapsibleTopChrome chrome={chrome}>
        <MobileHeader
          title={rfq?.rfq_number || 'RFQ Detail'}
          subtitle={rfq?.company?.name || rfq?.contact?.full_name}
          showBack={true}
          backRoute="/admin/sales/rfq"
        />
      </CollapsibleTopChrome>

      {isLoading && !rfq ? (
        <View style={[styles.content, { paddingTop: chrome.topInset + spacingNumeric.md }]}>
          <Skeleton height={150} />
          <Skeleton height={180} />
        </View>
      ) : error ? (
        <View style={[styles.content, { paddingTop: chrome.topInset + spacingNumeric.md }]}>
          <ErrorState error={error} onRetry={() => { void refetch(); }} />
        </View>
      ) : !rfq ? (
        <View style={[styles.content, { paddingTop: chrome.topInset + spacingNumeric.md }]}>
          <EmptyState
            icon={<FileText size={28} color={theme.colors.mute} />}
            title="RFQ Not Found"
            description="The quote request could not be found or was archived."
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
            <View style={styles.rowBetween}>
              <Text variant="mono" weight="bold" style={{ color: theme.colors.link }}>
                {rfq.rfq_number}
              </Text>
              <Badge status={rfq.status} dot />
            </View>

            <Text variant="title" weight="bold" style={{ color: theme.colors.ink }}>
              {rfq.company?.name || rfq.contact?.full_name}
            </Text>

            <Text variant="body" style={{ color: theme.colors.mute }}>
              Contact: {rfq.contact?.full_name} • {rfq.project_city}, {rfq.project_state_code}
            </Text>

            <View style={styles.contactButtonsRow}>
              <Button
                variant="outline"
                size="sm"
                leftIcon={<Phone size={14} color={theme.colors.ink} />}
                onPress={() => void Linking.openURL(`tel:${rfq.contact.phone}`)}
                style={styles.flexBtn}
              >
                {rfq.contact.phone}
              </Button>
              <Button
                variant="outline"
                size="sm"
                leftIcon={<Mail size={14} color={theme.colors.ink} />}
                onPress={() => void Linking.openURL(`mailto:${rfq.contact.email}`)}
                style={styles.flexBtn}
              >
                Email
              </Button>
            </View>

            <DropdownFilterSelector
              label="Pipeline Status"
              selectedId={rfq.status}
              options={STATUS_OPTIONS}
              onSelect={handleStatusChange}
            />

            <DropdownFilterSelector
              label="Assigned Sales Owner"
              selectedId={rfq.assigned_to || ''}
              options={[
                { id: '', label: 'Unassigned' },
                ...salesUsers.map((u) => ({ id: u.id, label: u.full_name })),
              ]}
              onSelect={handleAssign}
            />

            {canReopen && ['converted', 'lost', 'spam'].includes(rfq.status) ? (
              <Button
                variant="outline"
                size="sm"
                onPress={() => void mutations.reopenRfq.mutateAsync(rfq.id)}
                loading={mutations.reopenRfq.isPending}
                style={styles.actionBtn}
              >
                Reopen Closed RFQ
              </Button>
            ) : null}
          </Card>

          <Card style={styles.sectionCard}>
            <Text variant="label" weight="semibold" style={{ color: theme.colors.ink }}>
              Requested Equipment ({rfq.items.length})
            </Text>
            {rfq.items.map((item, idx) => (
              <View
                key={item.id}
                style={[styles.itemRow, { borderTopColor: theme.colors.hairline }]}
              >
                <Text variant="body" weight="semibold" style={{ color: theme.colors.ink }}>
                  {idx + 1}.{' '}
                  {item.equipment
                    ? `${item.equipment.model_name} (${item.equipment.model_number})`
                    : item.category?.name || item.custom_description || 'Custom Requirement'}
                </Text>
                <Text variant="caption" style={{ color: theme.colors.mute }}>
                  {item.requirement_type.toUpperCase()} • Qty: {item.quantity}
                  {item.duration_value ? ` • ${item.duration_value} ${item.duration_unit || 'month'}` : ''}
                </Text>
              </View>
            ))}
          </Card>

          <Card style={styles.sectionCard}>
            <View style={styles.rowBetween}>
              <Text variant="label" weight="semibold" style={{ color: theme.colors.ink }}>
                Quotations ({rfq.quotations.length})
              </Text>
              <Button
                variant="primary"
                size="sm"
                leftIcon={<Plus size={14} color="#ffffff" />}
                onPress={handleCreateQuotation}
                loading={mutations.createQuotationVersion.isPending}
                style={styles.smallBtn}
              >
                New Draft
              </Button>
            </View>

            {rfq.quotations.length === 0 ? (
              <Text variant="caption" style={{ color: theme.colors.mute }}>
                No quotation versions generated yet.
              </Text>
            ) : (
              rfq.quotations.map((q) => (
                <View
                  key={q.id}
                  style={[styles.itemRow, { borderTopColor: theme.colors.hairline }]}
                >
                  <View style={styles.rowBetween}>
                    <Text variant="body" weight="semibold" style={{ color: theme.colors.ink }}>
                      Version {q.version}
                    </Text>
                    <Badge status={q.status} size="sm" />
                  </View>
                  <Text variant="caption" style={{ color: theme.colors.mute }}>
                    Total: INR {(q.total_paise / 100).toLocaleString('en-IN')} • Valid until{' '}
                    {formatDate(q.valid_until)}
                  </Text>
                  {q.status === 'draft' ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      leftIcon={<Send size={13} color={theme.colors.ink} />}
                      onPress={() =>
                        void mutations.sendQuotation.mutateAsync({
                          quotationId: q.id,
                          rfqId: rfq.id,
                        })
                      }
                      style={styles.smallBtn}
                    >
                      Mark Sent
                    </Button>
                  ) : null}
                </View>
              ))
            )}
          </Card>

          <Card style={styles.sectionCard}>
            <Text variant="label" weight="semibold" style={{ color: theme.colors.ink }}>
              Log Outreach / Add Note
            </Text>

            <DropdownFilterSelector
              label="Contact Channel"
              selectedId={contactChannel}
              options={[
                { id: 'phone', label: 'Phone Call' },
                { id: 'whatsapp', label: 'WhatsApp' },
                { id: 'email', label: 'Email' },
              ]}
              onSelect={setContactChannel}
            />

            <Input
              label="Call / Message Summary"
              value={contactSummary}
              onChangeText={setContactSummary}
              placeholder="Spoke with site engineer regarding rental dates..."
            />
            <Button
              variant="secondary"
              size="sm"
              onPress={handleLogContact}
              loading={mutations.logContact.isPending}
              style={styles.actionBtn}
            >
              Log Outreach
            </Button>

            <Textarea
              label="Internal Note"
              value={noteText}
              onChangeText={setNoteText}
              placeholder="Add pricing note or delivery constraint..."
              numberOfLines={3}
            />
            <Button
              variant="primary"
              size="sm"
              onPress={handleAddNote}
              loading={mutations.addNote.isPending}
              style={styles.actionBtn}
            >
              Save Note
            </Button>
          </Card>

          {rfq.events.length > 0 ? (
            <Card style={styles.sectionCard}>
              <Text variant="label" weight="semibold" style={{ color: theme.colors.ink }}>
                Activity Timeline ({rfq.events.length})
              </Text>
              {rfq.events.slice(0, 15).map((ev) => (
                <View
                  key={ev.id}
                  style={[styles.itemRow, { borderTopColor: theme.colors.hairline }]}
                >
                  <Text variant="caption" weight="semibold" style={{ color: theme.colors.ink }}>
                    {ev.type.replace(/_/g, ' ').toUpperCase()}
                  </Text>
                  <Text variant="caption" style={{ color: theme.colors.mute }}>
                    {formatDateTime(ev.created_at)}
                  </Text>
                </View>
              ))}
            </Card>
          ) : null}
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
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacingNumeric.sm,
  },
  contactButtonsRow: {
    flexDirection: 'row',
    gap: spacingNumeric.xs,
  },
  flexBtn: {
    flex: 1,
    minHeight: 44,
  },
  actionBtn: {
    minHeight: 44,
  },
  smallBtn: {
    minHeight: 44,
  },
  itemRow: {
    borderTopWidth: 1,
    paddingTop: spacingNumeric.xs,
    gap: 2,
  },
});
