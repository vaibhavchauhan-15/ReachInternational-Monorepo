/**
 * ReachInternational Mobile — Assign Client Operator Modal
 *
 * Bottom-sheet modal to assign an active operator directly to a client account.
 * Implements the strict one-client-at-a-time rule: an operator rostered to a
 * client can log shifts on EVERY machine rented by that client, and cannot be
 * rostered to a second client without an explicit unassign first.
 *
 * Adheres to monorepo mobile invariants:
 * - Minimum 44px touch targets (minHeight: 44 / hitSlopToMin48)
 * - Zero raw typography properties in StyleSheet.create (strictly <Text variant=...>)
 * - Vercel Geist design tokens and Light/Dark theme synchronization
 * - TanStack Query cache invalidation and atomic RPC backend execution
 */

import React, { useState, useMemo, useCallback, useEffect } from 'react';
import { View, StyleSheet, ScrollView } from 'react-native';
import {
  AppModal,
  Text,
  useTheme,
  Button,
  SearchInput,
  Textarea,
  useToast,
  Badge,
} from '../ui';
import { Pressable } from '../ui/touch/Pressable';
import { radiusNumeric, spacingNumeric } from '@reachinternational/design-tokens';
import { getUserInitials } from '@reachinternational/utils';
import { haptics } from '../../lib/haptics';
import {
  UserCheck,
  UserPlus,
  X,
  Check,
  AlertCircle,
  Phone,
  ShieldCheck,
  Clock,
} from '../ui/icon';
import {
  useEligibleClientOperators,
  useClientDetailData,
  type CandidateOperatorItem,
} from '../../lib/hooks/useClientDetailData';
import {
  useClientShiftCodes,
  type ClientShiftOption,
} from '../../lib/hooks/useAssignPersonnelModalData';

const ALL_SHIFTS = '__all__';

export interface AssignClientOperatorModalProps {
  visible: boolean;
  clientId: string;
  clientName: string;
  onClose: () => void;
  onSuccess?: (assignedOperator: CandidateOperatorItem) => void;
}

export const AssignClientOperatorModal: React.FC<AssignClientOperatorModalProps> = ({
  visible,
  clientId,
  clientName,
  onClose,
  onSuccess,
}) => {
  const { theme, isDark } = useTheme();
  const { toast } = useToast();

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedOperatorId, setSelectedOperatorId] = useState<string>('');
  const [selectedShiftCode, setSelectedShiftCode] = useState<string>(ALL_SHIFTS);
  const [notes, setNotes] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const {
    data: candidates = [],
    isLoading: isLoadingCandidates,
    isError: isCandidateError,
    error: candidateError,
    refetch: refetchCandidates,
  } = useEligibleClientOperators(visible ? clientId : undefined);

  const { assignClientOperator } = useClientDetailData(clientId);

  const { data: shiftOptions = [] } = useClientShiftCodes(clientId, visible);

  const availableShifts = useMemo<ClientShiftOption[]>(() => shiftOptions, [shiftOptions]);

  useEffect(() => {
    if (visible) {
      setSearchQuery('');
      setSelectedOperatorId('');
      setSelectedShiftCode(ALL_SHIFTS);
      setNotes('');
      setIsSubmitting(false);
      refetchCandidates();
    }
  }, [visible, refetchCandidates]);

  const filteredCandidates = useMemo(() => {
    if (!searchQuery.trim()) return candidates;
    const q = searchQuery.toLowerCase().trim();
    return candidates.filter((candidate) => {
      const matchName = candidate.full_name?.toLowerCase().includes(q);
      const matchEmployeeId = candidate.employee_id?.toLowerCase().includes(q);
      const matchPhone = candidate.phone?.toLowerCase().includes(q);
      return Boolean(matchName || matchEmployeeId || matchPhone);
    });
  }, [candidates, searchQuery]);

  const selectedCandidate = useMemo(
    () => candidates.find((candidate) => candidate.id === selectedOperatorId) || null,
    [candidates, selectedOperatorId]
  );

  const selectedShift = useMemo(
    () => availableShifts.find((shift) => shift.code === selectedShiftCode) || null,
    [availableShifts, selectedShiftCode]
  );

  const handleSelectOperator = useCallback((operatorId: string) => {
    haptics.select();
    setSelectedOperatorId((prev) => (prev === operatorId ? '' : operatorId));
  }, []);

  const handleSelectShift = useCallback((code: string) => {
    haptics.select();
    setSelectedShiftCode(code);
  }, []);

  const handleConfirmAssignment = useCallback(async () => {
    if (!selectedOperatorId || !clientId || isSubmitting) return;

    try {
      setIsSubmitting(true);
      await assignClientOperator({
        operatorId: selectedOperatorId,
        shiftCode: selectedShiftCode === ALL_SHIFTS ? null : selectedShiftCode,
        notes: notes.trim() ? notes.trim() : null,
      });

      haptics.confirm();
      toast(
        'success',
        'Operator Assigned',
        `${selectedCandidate?.full_name || 'Operator'} can now log shifts on every machine rented by ${clientName}.`
      );

      if (selectedCandidate && onSuccess) {
        onSuccess(selectedCandidate);
      }
      onClose();
    } catch (err: any) {
      haptics.reject();
      toast('error', 'Assignment Failed', err.message || 'Unable to assign operator to client account.');
    } finally {
      setIsSubmitting(false);
    }
  }, [
    selectedOperatorId,
    clientId,
    isSubmitting,
    assignClientOperator,
    selectedShiftCode,
    notes,
    selectedCandidate,
    clientName,
    onSuccess,
    onClose,
    toast,
  ]);

  if (!visible) return null;

  return (
    <AppModal visible={visible} onClose={isSubmitting ? () => {} : onClose} variant="bottom">
      <View style={[styles.modalHeader, { borderBottomColor: theme.colors.hairline }]}>
        <View style={styles.headerLeftRow}>
          <View
            style={[
              styles.iconBox,
              {
                backgroundColor: isDark ? 'rgba(2, 132, 199, 0.18)' : '#e0f2fe',
                borderColor: isDark ? 'rgba(2, 132, 199, 0.4)' : '#bae6fd',
              },
            ]}
          >
            <UserCheck size={18} color={theme.colors.primary} />
          </View>
          <View style={styles.headerTextCol}>
            <Text variant="subheading" weight="bold" style={{ color: theme.colors.ink }} numberOfLines={1}>
              Assign Client Operator
            </Text>
            <Text variant="caption" style={{ color: theme.colors.mute }} numberOfLines={1}>
              {clientName || 'Client Profile'}
            </Text>
          </View>
        </View>

        <Pressable
          variant="buttonGhost"
          hitSlopToMin48
          disabled={isSubmitting}
          onPress={onClose}
          style={styles.closeBtn}
          accessibilityLabel="Close client operator assignment modal"
        >
          <X size={18} color={theme.colors.mute} />
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        <View
          style={[
            styles.infoCallout,
            {
              backgroundColor: isDark ? 'rgba(2, 132, 199, 0.12)' : '#f0f9ff',
              borderColor: isDark ? 'rgba(2, 132, 199, 0.35)' : '#bae6fd',
            },
          ]}
        >
          <View style={styles.infoTitleRow}>
            <ShieldCheck size={14} color={theme.colors.primary} />
            <Text variant="caption" weight="bold" style={{ color: theme.colors.primary }}>
              One client at a time
            </Text>
          </View>
          <Text variant="caption" style={{ color: theme.colors.mute, marginTop: 4 }}>
            A client-assigned operator can enter shifts for every machine rented to this client.
            Operators already rostered to another client are excluded until they are unassigned.
          </Text>
        </View>

        <View>
          <Text variant="micro" weight="bold" style={styles.sectionLabel}>
            SELECT OPERATOR *
          </Text>
          <SearchInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Search operator name, employee ID or phone"
          />
        </View>

        {isLoadingCandidates ? (
          <View style={styles.stateCard}>
            <Text variant="caption" style={{ color: theme.colors.mute }}>
              Loading eligible operators...
            </Text>
          </View>
        ) : isCandidateError ? (
          <View style={styles.stateCard}>
            <AlertCircle size={18} color="#ef4444" />
            <Text variant="caption" style={{ color: theme.colors.ink, flex: 1, marginLeft: 8 }}>
              {candidateError?.message || 'Failed to load eligible operators.'}
            </Text>
          </View>
        ) : candidates.length === 0 ? (
          <View style={[styles.emptyCard, { backgroundColor: theme.colors.canvas, borderColor: theme.colors.hairline }]}>
            <UserPlus size={28} color={theme.colors.mute} />
            <Text variant="body" weight="semibold" style={{ color: theme.colors.ink, marginTop: 8 }}>
              All Operators Already Rostered
            </Text>
            <Text variant="caption" style={{ color: theme.colors.mute, textAlign: 'center', marginTop: 4 }}>
              Every active operator is currently assigned to a client. Unassign one first to move them here.
            </Text>
          </View>
        ) : filteredCandidates.length === 0 ? (
          <View style={[styles.emptyCard, { backgroundColor: theme.colors.canvas, borderColor: theme.colors.hairline }]}>
            <Text variant="body" weight="semibold" style={{ color: theme.colors.ink }}>
              No Operators Found
            </Text>
            <Text variant="caption" style={{ color: theme.colors.mute, textAlign: 'center', marginTop: 4 }}>
              No active operator matches &quot;{searchQuery}&quot;.
            </Text>
          </View>
        ) : (
          <View style={styles.candidateList}>
            {filteredCandidates.map((candidate) => {
              const isSelected = candidate.id === selectedOperatorId;
              return (
                <Pressable
                  key={candidate.id}
                  variant="card"
                  hitSlopToMin48
                  disabled={isSubmitting}
                  onPress={() => handleSelectOperator(candidate.id)}
                  style={[
                    styles.candidateRow,
                    {
                      backgroundColor: isSelected
                        ? isDark
                          ? 'rgba(2, 132, 199, 0.16)'
                          : '#f0f9ff'
                        : theme.colors.canvasElevated,
                      borderColor: isSelected ? theme.colors.primary : theme.colors.hairline,
                    },
                  ]}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: isSelected }}
                  accessibilityLabel={`Select operator ${candidate.full_name}`}
                >
                  <View
                    style={[
                      styles.avatarBox,
                      {
                        backgroundColor: isSelected ? theme.colors.primary : isDark ? '#ffffff' : '#171717',
                        borderColor: theme.colors.hairline,
                      },
                    ]}
                  >
                    <Text
                      variant="caption"
                      weight="bold"
                      style={{ color: isSelected || isDark ? '#171717' : '#ffffff' }}
                    >
                      {getUserInitials(candidate.full_name)}
                    </Text>
                  </View>

                  <View style={styles.candidateInfoCol}>
                    <View style={styles.candidateNameRow}>
                      <Text variant="body" weight="semibold" style={{ color: theme.colors.ink }} numberOfLines={1}>
                        {candidate.full_name}
                      </Text>
                      {Boolean(candidate.employee_id) && (
                        <Badge
                          variant="outline"
                          customLabel={candidate.employee_id || ''}
                          style={styles.empBadge}
                        />
                      )}
                    </View>
                    {Boolean(candidate.phone) && (
                      <View style={styles.contactRow}>
                        <Phone size={11} color={theme.colors.mute} />
                        <Text variant="caption" style={{ color: theme.colors.mute, marginLeft: 3 }}>
                          {candidate.phone}
                        </Text>
                      </View>
                    )}
                  </View>

                  <View
                    style={[
                      styles.radioCircle,
                      {
                        borderColor: isSelected ? theme.colors.primary : theme.colors.hairline,
                        backgroundColor: isSelected ? theme.colors.primary : 'transparent',
                      },
                    ]}
                  >
                    {isSelected && <Check size={12} color="#ffffff" strokeWidth={3} />}
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}

        <View>
          <View style={styles.shiftHeaderRow}>
            <Text variant="micro" weight="bold" style={styles.sectionLabel}>
              DEFAULT SHIFT
            </Text>
            <Clock size={12} color={theme.colors.mute} />
          </View>
          <View style={styles.shiftChipRow}>
            <Pressable
              variant="buttonGhost"
              hitSlopToMin48
              disabled={isSubmitting}
              onPress={() => handleSelectShift(ALL_SHIFTS)}
              style={[
                styles.shiftChip,
                {
                  borderColor: selectedShiftCode === ALL_SHIFTS ? theme.colors.primary : theme.colors.hairline,
                  backgroundColor:
                    selectedShiftCode === ALL_SHIFTS
                      ? isDark
                        ? 'rgba(2, 132, 199, 0.16)'
                        : '#f0f9ff'
                      : 'transparent',
                },
              ]}
              accessibilityRole="radio"
              accessibilityState={{ selected: selectedShiftCode === ALL_SHIFTS }}
              accessibilityLabel="Allow all shifts"
            >
              <Text
                variant="caption"
                weight="semibold"
                style={{ color: selectedShiftCode === ALL_SHIFTS ? theme.colors.primary : theme.colors.mute }}
              >
                All shifts
              </Text>
            </Pressable>
            {availableShifts.map((shift) => {
              const isSelected = selectedShiftCode === shift.code;
              return (
                <Pressable
                  key={shift.code}
                  variant="buttonGhost"
                  hitSlopToMin48
                  disabled={isSubmitting}
                  onPress={() => handleSelectShift(shift.code)}
                  style={[
                    styles.shiftChip,
                    {
                      borderColor: isSelected ? theme.colors.primary : theme.colors.hairline,
                      backgroundColor: isSelected
                        ? isDark
                          ? 'rgba(2, 132, 199, 0.16)'
                          : '#f0f9ff'
                        : 'transparent',
                    },
                  ]}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: isSelected }}
                  accessibilityLabel={`Assign default shift ${shift.code}`}
                >
                  <Text
                    variant="caption"
                    weight="semibold"
                    style={{ color: isSelected ? theme.colors.primary : theme.colors.mute }}
                  >
                    {shift.code}
                  </Text>
                  <Text variant="micro" style={{ color: theme.colors.mute, marginLeft: 4 }}>
                    {shift.start_time} – {shift.end_time}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Text variant="caption" style={{ color: theme.colors.mute, marginTop: 6 }}>
            {selectedShift
              ? `Shifts default to ${selectedShift.code} (${selectedShift.start_time} – ${selectedShift.end_time}). The operator can still pick another shift when logging.`
              : 'The operator can choose the shift code for each machine when logging hours.'}
          </Text>
        </View>

        <View>
          <Text variant="micro" weight="bold" style={styles.sectionLabel}>
            NOTES (OPTIONAL)
          </Text>
          <Textarea
            value={notes}
            onChangeText={setNotes}
            editable={!isSubmitting}
            placeholder="Reason or context for this client-level assignment..."
            accessibilityLabel="Assignment notes"
          />
        </View>

        {selectedCandidate && (
          <View
            style={[styles.previewCard, { backgroundColor: theme.colors.canvas, borderColor: theme.colors.hairline }]}
          >
            <View style={styles.previewHeader}>
              <UserCheck size={13} color={theme.colors.primary} />
              <Text variant="micro" weight="bold" style={{ color: theme.colors.primary }}>
                PENDING ASSIGNMENT
              </Text>
            </View>
            <View style={styles.previewRow}>
              <Text variant="caption" style={{ color: theme.colors.mute }}>
                Operator:
              </Text>
              <Text variant="caption" weight="bold" style={{ color: theme.colors.ink }}>
                {selectedCandidate.full_name}
              </Text>
            </View>
            <View style={styles.previewRow}>
              <Text variant="caption" style={{ color: theme.colors.mute }}>
                Default shift:
              </Text>
              <Text variant="caption" weight="semibold" style={{ color: theme.colors.ink }}>
                {selectedShift ? `${selectedShift.code} (${selectedShift.start_time} – ${selectedShift.end_time})` : 'All shifts'}
              </Text>
            </View>
            <View style={styles.previewRow}>
              <Text variant="caption" style={{ color: theme.colors.mute }}>
                Machine scope:
              </Text>
              <Text variant="caption" weight="semibold" style={{ color: theme.colors.ink }}>
                All rented machines
              </Text>
            </View>
          </View>
        )}
      </ScrollView>

      <View style={[styles.footerRow, { borderTopColor: theme.colors.hairline }]}>
        <Button
          variant="outline"
          label="Cancel"
          onPress={onClose}
          disabled={isSubmitting}
          style={styles.cancelBtn}
        />
        <Button
          variant="primary"
          label={isSubmitting ? 'Assigning...' : 'Assign Operator'}
          loading={isSubmitting}
          disabled={isSubmitting || !selectedOperatorId}
          onPress={handleConfirmAssignment}
          style={styles.confirmBtn}
        />
      </View>
    </AppModal>
  );
};

const styles = StyleSheet.create({
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacingNumeric.md,
    paddingVertical: spacingNumeric.sm + 2,
    borderBottomWidth: 1,
  },
  headerLeftRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacingNumeric.sm,
    flex: 1,
  },
  iconBox: {
    width: 36,
    height: 36,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTextCol: {
    flex: 1,
  },
  closeBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radiusNumeric.sm,
  },
  scrollContent: {
    paddingHorizontal: spacingNumeric.md,
    paddingTop: spacingNumeric.md,
    paddingBottom: spacingNumeric.lg,
    gap: spacingNumeric.md,
  },
  infoCallout: {
    padding: spacingNumeric.md - 2,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
  },
  infoTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sectionLabel: {
    color: '#737373',
    marginBottom: 6,
  },
  stateCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacingNumeric.md,
    minHeight: 66,
  },
  emptyCard: {
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: radiusNumeric.md,
    padding: spacingNumeric.lg,
    alignItems: 'center',
  },
  candidateList: {
    gap: spacingNumeric.sm,
  },
  candidateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: spacingNumeric.sm + 2,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    minHeight: 56,
  },
  avatarBox: {
    width: 32,
    height: 32,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  candidateInfoCol: {
    flex: 1,
    marginLeft: spacingNumeric.sm,
  },
  candidateNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  empBadge: {
    marginLeft: 2,
  },
  contactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 2,
  },
  radioCircle: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: spacingNumeric.sm,
  },
  shiftHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  shiftChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacingNumeric.xs + 2,
  },
  shiftChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacingNumeric.sm + 2,
    paddingVertical: spacingNumeric.xs + 2,
    borderRadius: radiusNumeric.full,
    borderWidth: 1,
    minHeight: 36,
  },
  previewCard: {
    padding: spacingNumeric.sm + 2,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    gap: 4,
  },
  previewHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginBottom: 4,
  },
  previewRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingHorizontal: spacingNumeric.md,
    paddingVertical: spacingNumeric.sm + 2,
    borderTopWidth: 1,
    gap: spacingNumeric.sm,
  },
  cancelBtn: {
    minHeight: 44,
    minWidth: 90,
  },
  confirmBtn: {
    minHeight: 44,
    minWidth: 160,
  },
});
