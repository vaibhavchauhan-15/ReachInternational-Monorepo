/**
 * ReachInternational Mobile — Flagged HMR Reviews Sheet
 * 100% Web Parity with apps/web/components/operations/modals/FlaggedLogReviewsModal.tsx
 *
 * Strict Invariants:
 * - Zero raw typography properties in StyleSheet.create (<Text variant="..." weight="..."> only)
 * - >= 44px minimum touch targets on every button/tab/action
 * - Tactile haptic feedback on tab switches and review actions
 * - Chronological Prev Close / This Shift / Next Open comparison + Approve / Reject / Edit Shift
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  RefreshControl,
} from 'react-native';
import { AppModal } from '../ui/AppModal';
import {
  Badge,
  Button,
  Input,
  Skeleton,
  Text,
  showToast,
  useTheme,
} from '../ui';
import { Pressable } from '../ui/touch/Pressable';
import { haptics } from '../../lib/haptics';
import { radiusNumeric, spacingNumeric } from '@reachinternational/design-tokens';
import {
  AlertTriangle,
  CheckCircle2,
  Edit2,
  RefreshCw,
  ShieldAlert,
  X,
  XCircle,
} from '../ui/icon';
import type {
  FlaggedMachineLogReviewItem,
  FlaggedMachineLogReviewStatus,
  TodayShiftMonitorRow,
} from '@reachinternational/types';
import {
  formatDate,
  formatMachineLogReviewDelta,
  formatMachineLogReviewReason,
} from '@reachinternational/utils';
import {
  useFlaggedMachineLogReviews,
  useReviewMachineLogMutation,
} from '../../lib/hooks/useOperationsData';
import type { MorphOriginSource } from '../ui/MorphSurface';

export type MobileFlaggedReviewTab = FlaggedMachineLogReviewStatus | 'all';

export interface MobileFlaggedReviewsSheetProps {
  visible: boolean;
  onClose: () => void;
  origin?: MorphOriginSource | null;
  actorId?: string;
  machineIdFilter?: string | null;
  machineCodeLabel?: string | null;
  onClearMachineFilter?: () => void;
  highlightLogId?: string | null;
  canEditEntry?: boolean;
  onEditShift?: (row: TodayShiftMonitorRow) => void;
  onReviewed?: () => void;
}

function toMonitorRow(item: FlaggedMachineLogReviewItem): TodayShiftMonitorRow {
  return {
    machine_id: item.machine_id,
    machine_code: item.machine_code,
    machine_model: item.machine_model,
    machine_serial_number: item.machine_serial_number,
    client_id: item.client_id,
    client_name: item.client_name,
    client_shift_type: item.client_shift_type,
    operator_id: item.operator_id,
    operator_name: item.operator_name,
    operator_employee_id: item.operator_employee_id,
    shift_code: item.shift_code,
    shift_name: item.shift,
    shift_start: item.start_time,
    shift_end: item.end_time,
    status: 'entered',
    log_id: item.log_id,
    entered_by: null,
    entered_by_name: item.entered_by_name,
    entry_source: item.entry_source,
    log_date: item.log_date,
    start_meter: item.start_meter,
    end_meter: item.end_meter,
    running_hours: item.running_hours,
    remarks: null,
    is_standby: item.is_standby,
    standby_reason: item.standby_reason,
    is_flagged_for_review: item.status === 'flagged',
    review_status: item.status,
    review_reasons: item.flagged_reasons,
    review_notes: item.review_notes,
  };
}

function formatNeighborSummary(
  neighbor: FlaggedMachineLogReviewItem['prev_log'] | FlaggedMachineLogReviewItem['next_log'],
  kind: 'prev' | 'next'
): string {
  if (!neighbor) return 'None';
  const meter = kind === 'prev' ? neighbor.end_meter : neighbor.start_meter;
  const meterLabel = meter != null ? String(meter) : '—';
  const shiftLabel = neighbor.shift_code ? `Shift ${neighbor.shift_code}` : 'Variable';
  return `${meterLabel} (${formatDate(neighbor.log_date)} · ${shiftLabel})`;
}

const MobileFlaggedReviewsSheetBase: React.FC<MobileFlaggedReviewsSheetProps> = ({
  visible,
  onClose,
  origin,
  actorId,
  machineIdFilter = null,
  machineCodeLabel = null,
  onClearMachineFilter,
  highlightLogId = null,
  canEditEntry = false,
  onEditShift,
  onReviewed,
}) => {
  const { theme, isDark } = useTheme();
  const [activeTab, setActiveTab] = useState<MobileFlaggedReviewTab>('flagged');
  const [noteByLogId, setNoteByLogId] = useState<Record<string, string>>({});
  const [actingLogId, setActingLogId] = useState<string | null>(null);

  useEffect(() => {
    if (visible) {
      setActiveTab('flagged');
    }
  }, [visible, machineIdFilter]);

  const {
    data,
    isLoading,
    isFetching,
    isError,
    error,
    refetch,
  } = useFlaggedMachineLogReviews(
    actorId,
    activeTab,
    machineIdFilter,
    visible && Boolean(actorId)
  );

  const reviewMutation = useReviewMachineLogMutation();
  const counts = data?.counts ?? { flagged: 0, approved: 0, rejected: 0, all: 0 };
  const rows = data?.rows ?? [];

  const handleDecision = useCallback(
    async (item: FlaggedMachineLogReviewItem, decision: 'approved' | 'rejected') => {
      haptics.select();
      setActingLogId(item.log_id);
      try {
        await reviewMutation.mutateAsync({
          logId: item.log_id,
          status: decision,
          notes: noteByLogId[item.log_id]?.trim() || null,
          reviewerId: actorId || null,
        });
        haptics.confirm();
        showToast(
          'success',
          decision === 'approved' ? 'Shift Approved' : 'Shift Rejected',
          decision === 'approved'
            ? `${item.machine_code} (${formatDate(item.log_date)}) marked as approved.`
            : `${item.machine_code} (${formatDate(item.log_date)}) rejected and neighbors reconciled.`
        );
        onReviewed?.();
        void refetch();
      } catch (err: any) {
        showToast('error', 'Review Failed', err?.message || 'Unable to save review decision.');
      } finally {
        setActingLogId(null);
      }
    },
    [actorId, noteByLogId, onReviewed, refetch, reviewMutation]
  );

  const tabs: Array<{ key: MobileFlaggedReviewTab; label: string; count: number }> = [
    { key: 'flagged', label: 'Pending', count: counts.flagged },
    { key: 'approved', label: 'Approved', count: counts.approved },
    { key: 'rejected', label: 'Rejected', count: counts.rejected },
    { key: 'all', label: 'All', count: counts.all },
  ];

  return (
    <AppModal
      visible={visible}
      onClose={onClose}
      origin={origin}
      variant="bottom"
      testID="mobile-flagged-reviews-sheet"
    >
      <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
        {/* Header */}
        <View style={[styles.header, { borderBottomColor: theme.colors.hairline }]}>
          <View style={styles.headerTitleGroup}>
            <View style={[styles.iconBadge, { backgroundColor: isDark ? 'rgba(245, 158, 11, 0.16)' : '#fef3c7' }]}>
              <ShieldAlert size={18} color={isDark ? '#fbbf24' : '#b45309'} />
            </View>
            <View style={styles.headerTextCol}>
              <Text variant="heading" weight="bold" style={{ color: theme.colors.ink }}>
                Flagged HMR Reviews
              </Text>
              <Text variant="caption" style={{ color: theme.colors.mute }}>
                Cross-date audit queue for meter gaps & anomalies
              </Text>
            </View>
          </View>

          <View style={styles.headerActions}>
            <Pressable
              variant="ghost"
              haptic="tap"
              hitSlopToMin48
              onPress={() => void refetch()}
              style={styles.iconBtn}
              accessibilityLabel="Refresh flagged reviews"
            >
              <RefreshCw size={17} color={theme.colors.mute} />
            </Pressable>
            <Pressable
              variant="ghost"
              haptic="tap"
              hitSlopToMin48
              onPress={onClose}
              style={styles.iconBtn}
              accessibilityLabel="Close flagged reviews"
            >
              <X size={20} color={theme.colors.mute} />
            </Pressable>
          </View>
        </View>

        {/* Scope Pill + Status Tabs */}
        <View style={[styles.controlsBar, { borderBottomColor: theme.colors.hairline }]}>
          {machineIdFilter ? (
            <Pressable
              variant="ghost"
              haptic="select"
              onPress={onClearMachineFilter}
              style={[
                styles.machineScopeChip,
                {
                  backgroundColor: isDark ? 'rgba(14, 165, 233, 0.15)' : '#e0f2fe',
                  borderColor: isDark ? 'rgba(56, 189, 248, 0.35)' : '#bae6fd',
                },
              ]}
              accessibilityLabel="Clear machine filter and show all machines"
            >
              <Text variant="caption" weight="semibold" style={{ color: isDark ? '#7dd3fc' : '#0369a1' }}>
                Machine: {machineCodeLabel || machineIdFilter.slice(0, 8)} ×
              </Text>
            </Pressable>
          ) : null}

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.tabRow}
          >
            {tabs.map((tab) => {
              const active = activeTab === tab.key;
              return (
                <Pressable
                  key={tab.key}
                  variant="ghost"
                  haptic="select"
                  onPress={() => setActiveTab(tab.key)}
                  style={[
                    styles.tabBtn,
                    {
                      backgroundColor: active ? theme.colors.ink : theme.colors.canvasElevated,
                      borderColor: active ? theme.colors.ink : theme.colors.hairline,
                    },
                  ]}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                >
                  <Text
                    variant="caption"
                    weight="semibold"
                    style={{ color: active ? theme.colors.canvas : theme.colors.ink }}
                  >
                    {tab.label}
                  </Text>
                  <View
                    style={[
                      styles.tabCountBadge,
                      {
                        backgroundColor: active
                          ? isDark ? 'rgba(0,0,0,0.22)' : 'rgba(255,255,255,0.22)'
                          : theme.colors.hairlineSoft,
                      },
                    ]}
                  >
                    <Text
                      variant="micro"
                      weight="bold"
                      style={{ color: active ? theme.colors.canvas : theme.colors.mute }}
                    >
                      {tab.count}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>

        {/* Scrollable Review Items */}
        <ScrollView
          style={styles.scrollBody}
          contentContainerStyle={styles.scrollContent}
          refreshControl={
            <RefreshControl
              refreshing={isFetching && !isLoading}
              onRefresh={() => void refetch()}
              tintColor={theme.colors.link}
            />
          }
          keyboardShouldPersistTaps="handled"
        >
          {isError ? (
            <View
              style={[
                styles.errorBox,
                {
                  backgroundColor: isDark ? 'rgba(239, 68, 68, 0.14)' : '#fef2f2',
                  borderColor: isDark ? 'rgba(248, 113, 113, 0.3)' : '#fecaca',
                },
              ]}
            >
              <AlertTriangle size={16} color={isDark ? '#f87171' : '#dc2626'} />
              <Text variant="caption" style={{ color: isDark ? '#fca5a5' : '#b91c1c', flex: 1 }}>
                {(error as Error)?.message || 'Failed to load flagged reviews.'}
              </Text>
            </View>
          ) : null}

          {isLoading ? (
            <View style={styles.skeletonCol}>
              <Skeleton width="100%" height={132} borderRadius={radiusNumeric.lg} />
              <Skeleton width="100%" height={132} borderRadius={radiusNumeric.lg} />
            </View>
          ) : rows.length === 0 ? (
            <View
              style={[
                styles.emptyCard,
                {
                  backgroundColor: theme.colors.canvasElevated,
                  borderColor: theme.colors.hairline,
                },
              ]}
            >
              <CheckCircle2 size={28} color={isDark ? '#34d399' : '#10b981'} />
              <Text variant="subheading" weight="bold" style={{ color: theme.colors.ink }}>
                {activeTab === 'flagged'
                  ? 'No pending HMR review flags'
                  : `No ${activeTab} reviews found`}
              </Text>
              <Text
                variant="caption"
                style={{ color: theme.colors.mute, textAlign: 'center' }}
              >
                Continuity gaps and out-of-order shift flags automatically appear here and auto-clear when missing shifts are filled.
              </Text>
            </View>
          ) : (
            rows.map((item) => {
              const prevDelta = formatMachineLogReviewDelta(item.prev_gap_hours);
              const nextDelta = formatMachineLogReviewDelta(item.next_gap_hours);
              const isHighlighted = Boolean(highlightLogId && highlightLogId === item.log_id);
              const isActing = actingLogId === item.log_id;
              const isPending = item.status === 'flagged';

              return (
                <View
                  key={item.review_id}
                  style={[
                    styles.itemCard,
                    {
                      backgroundColor: theme.colors.canvasElevated,
                      borderColor: isHighlighted
                        ? isDark ? '#fbbf24' : '#d97706'
                        : theme.colors.hairline,
                    },
                  ]}
                >
                  {/* Item Header */}
                  <View style={styles.itemHeaderRow}>
                    <View style={styles.itemHeaderLeft}>
                      <Text variant="mono" weight="bold" style={{ color: theme.colors.ink }}>
                        {item.machine_code}
                        {item.machine_model ? ` · ${item.machine_model}` : ''}
                      </Text>
                      <Text variant="caption" style={{ color: theme.colors.mute }}>
                        {formatDate(item.log_date)} ·{' '}
                        {item.shift_code ? `Shift ${item.shift_code}` : 'Variable Shift'} ·{' '}
                        {item.operator_name}
                      </Text>
                    </View>
                    <Badge
                      variant={
                        item.status === 'flagged'
                          ? 'warning'
                          : item.status === 'approved'
                            ? 'success'
                            : 'error'
                      }
                      size="sm"
                      dot
                      label={
                        item.status === 'flagged'
                          ? 'Pending'
                          : item.status === 'approved'
                            ? 'Approved'
                            : 'Rejected'
                      }
                    />
                  </View>

                  {/* Reasons */}
                  {item.flagged_reasons.length > 0 ? (
                    <View style={styles.reasonsRow}>
                      {item.flagged_reasons.map((reason) => (
                        <Badge
                          key={reason}
                          variant="warning"
                          size="sm"
                          label={formatMachineLogReviewReason(reason)}
                        />
                      ))}
                    </View>
                  ) : null}

                  {/* Chronological Comparison */}
                  <View
                    style={[
                      styles.chainBox,
                      {
                        backgroundColor: theme.colors.canvas,
                        borderColor: theme.colors.hairline,
                      },
                    ]}
                  >
                    <View style={styles.chainRow}>
                      <Text variant="micro" weight="semibold" style={{ color: theme.colors.mute }}>
                        PREV CLOSE
                      </Text>
                      <Text variant="mono" style={{ color: theme.colors.ink }}>
                        {formatNeighborSummary(item.prev_log, 'prev')}
                        {prevDelta ? ` · ${prevDelta}` : ''}
                      </Text>
                    </View>
                    <View style={styles.chainRow}>
                      <Text variant="micro" weight="semibold" style={{ color: theme.colors.mute }}>
                        THIS SHIFT
                      </Text>
                      <Text variant="mono" weight="bold" style={{ color: theme.colors.ink }}>
                        {item.start_meter ?? '—'} → {item.end_meter ?? '—'} ({item.running_hours}h)
                      </Text>
                    </View>
                    <View style={styles.chainRow}>
                      <Text variant="micro" weight="semibold" style={{ color: theme.colors.mute }}>
                        NEXT OPEN
                      </Text>
                      <Text variant="mono" style={{ color: theme.colors.ink }}>
                        {formatNeighborSummary(item.next_log, 'next')}
                        {nextDelta ? ` · ${nextDelta}` : ''}
                      </Text>
                    </View>
                  </View>

                  {/* Controls */}
                  {isPending ? (
                    <View style={styles.controlsSection}>
                      <Input
                        value={noteByLogId[item.log_id] ?? ''}
                        onChangeText={(txt) =>
                          setNoteByLogId((prev) => ({ ...prev, [item.log_id]: txt }))
                        }
                        placeholder="Optional review note..."
                        maxLength={300}
                      />
                      <View style={styles.actionRow}>
                        {canEditEntry && onEditShift ? (
                          <Button
                            variant="outline"
                            size="md"
                            disabled={isActing}
                            onPress={() => onEditShift(toMonitorRow(item))}
                            style={styles.actionBtn}
                            leftIcon={<Edit2 size={14} color={theme.colors.ink} />}
                            label="Edit"
                          />
                        ) : null}
                        <Button
                          variant="danger"
                          size="md"
                          disabled={isActing}
                          isLoading={isActing}
                          onPress={() => void handleDecision(item, 'rejected')}
                          style={styles.actionBtn}
                          leftIcon={<XCircle size={14} color="#ffffff" />}
                          label="Reject"
                        />
                        <Button
                          variant="primary"
                          size="md"
                          disabled={isActing}
                          isLoading={isActing}
                          onPress={() => void handleDecision(item, 'approved')}
                          style={styles.actionBtn}
                          leftIcon={<CheckCircle2 size={14} color="#ffffff" />}
                          label="Approve"
                        />
                      </View>
                    </View>
                  ) : (
                    <View style={styles.reviewedFooter}>
                      <Text variant="caption" style={{ color: theme.colors.mute, flex: 1 }}>
                        Reviewed by {item.reviewed_by_name || 'Reviewer'}
                        {item.review_notes ? ` — "${item.review_notes}"` : ''}
                      </Text>
                      {canEditEntry && onEditShift && item.status !== 'rejected' ? (
                        <Button
                          variant="outline"
                          size="md"
                          onPress={() => onEditShift(toMonitorRow(item))}
                          label="Edit Shift"
                        />
                      ) : null}
                    </View>
                  )}
                </View>
              );
            })
          )}
        </ScrollView>
      </View>
    </AppModal>
  );
};

export const MobileFlaggedReviewsSheet = React.memo(MobileFlaggedReviewsSheetBase);

const styles = StyleSheet.create({
  container: {
    maxHeight: '100%',
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacingNumeric.md,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 10,
  },
  headerTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    minWidth: 0,
  },
  iconBadge: {
    width: 36,
    height: 36,
    borderRadius: radiusNumeric.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTextCol: {
    flex: 1,
    gap: 2,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  iconBtn: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  controlsBar: {
    paddingHorizontal: spacingNumeric.md,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  machineScopeChip: {
    alignSelf: 'flex-start',
    paddingHorizontal: 12,
    minHeight: 44,
    borderRadius: radiusNumeric.full,
    borderWidth: 1,
    justifyContent: 'center',
  },
  tabRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  tabBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    minHeight: 44,
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
  },
  tabCountBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radiusNumeric.full,
  },
  scrollBody: {
    flex: 1,
  },
  scrollContent: {
    padding: spacingNumeric.md,
    gap: spacingNumeric.sm,
    paddingBottom: 32,
  },
  skeletonCol: {
    gap: spacingNumeric.sm,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: spacingNumeric.sm,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
  },
  emptyCard: {
    padding: spacingNumeric.lg,
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
    alignItems: 'center',
    gap: 8,
  },
  itemCard: {
    padding: spacingNumeric.md,
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
    gap: 10,
  },
  itemHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  itemHeaderLeft: {
    flex: 1,
    gap: 2,
  },
  reasonsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  chainBox: {
    padding: spacingNumeric.sm,
    borderRadius: radiusNumeric.md,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 6,
  },
  chainRow: {
    gap: 2,
  },
  controlsSection: {
    gap: 8,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  actionBtn: {
    flex: 1,
    minHeight: 44,
    gap: 4,
  },
  reviewedFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
});
