/**
 * OfflineCollisionModal — Non-Destructive Collision Resolution Bottom Sheet
 * Phase 14: Mobile Offline Sync & Network Resilience
 * Conforms to decisions D-05, D-08, STRIDE mitigation T-14-04, and Vercel Geist design tokens.
 */

import React, { useState, useEffect, useMemo } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  useWindowDimensions,
} from 'react-native';
import { Button, Input, TimeInput, Text, AppModal, Touchable, showToast, ConfirmDialog, FormError, useThemeSelector, LIGHT_THEME, DARK_THEME } from '../ui';
import { haptics } from '../../lib/haptics';
import { spacingNumeric, radiusNumeric } from '@reachinternational/design-tokens';
import { X, AlertTriangle, Clock, Trash2, ShieldAlert } from '../ui/icon';
import { QueuedMutation } from '../../lib/offline/types';
import { offlineQueueManager } from '../../lib/offline/OfflineQueueManager';
import {
  computeShiftTiming,
  formatCompactTiming,
  getISTDateString,
  isZeroRunningHoursEntry,
  parseOperationalErrorMessage,
  parseStrictHmrInput,
} from '@reachinternational/utils';

export interface OfflineCollisionModalProps {
  visible: boolean;
  onClose: () => void;
  queuedMutation: QueuedMutation | null;
  onResubmitSuccess?: () => void;
}

export const OfflineCollisionModal: React.FC<OfflineCollisionModalProps> = ({
  visible,
  onClose,
  queuedMutation,
  onResubmitSuccess,
}) => {
  const colors = useThemeSelector((t) => t.colors, visible) ?? LIGHT_THEME.colors;
  const isDark = useThemeSelector((t) => t.colors === DARK_THEME.colors, visible) ?? false;
  const { width: windowWidth } = useWindowDimensions();
  const isNarrowLayout = windowWidth < 360;

  const payload = (queuedMutation?.payload || {}) as Record<string, any>;
  const conflict = queuedMutation?.server_conflict;

  const parsedConflict = useMemo(() => {
    const rawMsg = conflict?.server_message || queuedMutation?.last_error;
    if (!rawMsg) {
      return {
        title: 'Shift Overlap Detected',
        message: 'A conflicting shift exists in this time range.',
        code: 'SHIFT_OVERLAP',
      };
    }
    return parseOperationalErrorMessage(
      { message: rawMsg, code: '23514' },
      {
        logDate: payload.log_date,
        startTime: payload.start_time,
        endTime: payload.end_time,
        shiftCode: payload.shift_code,
        startMeter: typeof payload.start_meter === 'number' ? payload.start_meter : undefined,
        endMeter: typeof payload.end_meter === 'number' ? payload.end_meter : undefined,
      }
    );
  }, [
    conflict?.server_message,
    queuedMutation?.last_error,
    payload.log_date,
    payload.start_time,
    payload.end_time,
    payload.shift_code,
    payload.start_meter,
    payload.end_meter,
  ]);

  const isHmrConflict = Boolean(
    parsedConflict.code &&
      [
        'HMR_NEXT_SHIFT_OVERLAP',
        'ZERO_HMR_BREAKDOWN_REQUIRED',
        'ZERO_HMR_REMARKS_REQUIRED',
        'ZERO_HMR_REMARKS_TOO_SHORT',
        'METER_REGRESSION',
        'EXCESS_HOURS',
        'INVALID_METER',
        'METER_LIMIT_EXCEEDED',
        'STANDBY_METER_MISMATCH',
      ].includes(parsedConflict.code)
  );

  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [startMeter, setStartMeter] = useState('');
  const [endMeter, setEndMeter] = useState('');
  const [remarks, setRemarks] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);
  const [isDiscarding, setIsDiscarding] = useState(false);

  useEffect(() => {
    if (queuedMutation) {
      setStartTime(payload.start_time || '06:00 AM');
      setEndTime(payload.end_time || '02:00 PM');
      setStartMeter(String(payload.start_meter ?? '0'));
      setEndMeter(String(payload.end_meter ?? '0'));
      setRemarks(String(payload.remarks ?? ''));
      setError('');
    }
  }, [queuedMutation]);

  if (!queuedMutation) return null;

  const startState = parseStrictHmrInput(startMeter);
  const endState = parseStrictHmrInput(endMeter);
  const isStandbyPayload = Boolean(payload.is_standby);
  const hasStartFieldErr = startState.isInvalid || startState.isNegative || startState.isOverMax;
  const hasEndFieldErr =
    endState.isInvalid ||
    endState.isNegative ||
    endState.isOverMax ||
    (!startState.isInvalid && !endState.isInvalid && !startState.isEmpty && !endState.isEmpty && endState.value < startState.value);

  const handleResubmit = async () => {
    setError('');

    if (startState.isEmpty || startState.isInvalid || startState.isNegative || startState.isOverMax) {
      setError(startState.isOverMax ? 'Start HMR cannot exceed 1,000,000 hrs.' : 'Start HMR must be 0 or greater.');
      return;
    }
    if (endState.isEmpty || endState.isInvalid || endState.isNegative || endState.isOverMax) {
      setError(endState.isOverMax ? 'End HMR cannot exceed 1,000,000 hrs.' : 'End HMR must be 0 or greater.');
      return;
    }

    const startVal = startState.value;
    const endVal = endState.value;

    if (isStandbyPayload && Math.abs(endVal - startVal) >= 0.0001) {
      setError('Standby keeps Start & End HMR equal.');
      return;
    }

    if (endVal < startVal) {
      setError(`End meter must be ≥ ${startVal.toFixed(1)}.`);
      return;
    }

    if (!isStandbyPayload && endVal - startVal > 24) {
      setError('Running hours cannot exceed 24h.');
      return;
    }

    const isBreakdownPayload = Boolean(payload.is_breakdown);
    if (
      isZeroRunningHoursEntry({
        startMeter: startVal,
        endMeter: isStandbyPayload ? startVal : endVal,
        isStandby: isStandbyPayload,
        isBreakdown: isBreakdownPayload,
      })
    ) {
      setError('Start & End HMR match (0.0h), which is only allowed for Breakdown.');
      return;
    }

    const shiftCalc = computeShiftTiming({
      logDate: payload.log_date || getISTDateString(),
      startTime,
      endTime,
      manualOvertime: payload.overtime_hours,
      disallowFutureEnd: true,
    });

    if (!shiftCalc.isValid) {
      setError(shiftCalc.errorMessage || 'Invalid shift start and end times.');
      return;
    }

    setIsSubmitting(true);

    try {
      // Update payload with adjusted shift parameters (T-14-04)
      const updatedPayload: Record<string, unknown> = {
        ...payload,
        start_meter: startVal,
        end_meter: endVal,
        running_hours: endVal - startVal,
        start_time: startTime.trim(),
        end_time: endTime.trim(),
        log_date: shiftCalc.resolvedStartDate,
        end_date: shiftCalc.resolvedEndDate,
        start_datetime: shiftCalc.startDateTime?.toISOString(),
        end_datetime: shiftCalc.endDateTime?.toISOString(),
        normal_working_hours: shiftCalc.normalWorkingHours,
        overtime_hours: shiftCalc.overtimeHours,
        remarks: Boolean(payload.is_breakdown) && !isStandbyPayload ? (remarks.trim() || null) : null,
      };

      // Reset status to pending and clear conflict details
      await offlineQueueManager.updateMutation(queuedMutation.id, {
        payload: updatedPayload,
        status: 'pending',
        last_error: undefined,
        server_conflict: undefined,
        retry_count: 0,
      });

      // Trigger queue drain in background
      offlineQueueManager.drainQueue().catch(() => {});

      haptics.confirm();
      showToast('success', 'Draft Updated', 'Queued draft updated and scheduled for background sync.');
      if (onResubmitSuccess) {
        onResubmitSuccess();
      }
      onClose();
    } catch (err: any) {
      haptics.reject();
      setError(err?.message || 'Failed to update queued draft.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDiscard = () => {
    haptics.warning();
    setShowDiscardConfirm(true);
  };

  const handleConfirmDiscard = async () => {
    setIsDiscarding(true);
    try {
      await offlineQueueManager.removeMutation(queuedMutation.id);
      haptics.confirm();
      showToast('success', 'Draft Discarded', 'Offline draft has been discarded.');
      setShowDiscardConfirm(false);
      onClose();
    } catch (err) {
      haptics.reject();
      console.warn('[OfflineCollisionModal] Discard error:', err);
    } finally {
      setIsDiscarding(false);
    }
  };

  const alertBg = isDark ? '#450a0a' : '#fef2f2';
  const alertBorder = isDark ? '#991b1b' : '#fee2e2';
  const alertText = isDark ? '#f87171' : '#dc2626';

  return (
    <AppModal
      visible={visible}
      onClose={onClose}
      variant="bottom"
      persistent={isSubmitting}
      testID="offline-collision-modal"
    >
      <View style={[styles.sheetContainer, { backgroundColor: colors.canvas, borderTopColor: colors.hairline }]}>
          {/* Top Notch Drag Indicator */}
          <View style={styles.notchWrap}>
            <View style={[styles.notch, { backgroundColor: colors.hairline }]} />
          </View>

          {/* Sheet Header */}
          <View style={[styles.headerRow, { borderBottomColor: colors.hairline }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 }}>
              <View style={[styles.iconCircle, { backgroundColor: alertBg, borderColor: alertBorder }]}>
                <AlertTriangle size={18} color={alertText} />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text variant="heading" style={{ color: colors.ink }} numberOfLines={2}>
                  {parsedConflict.title}
                </Text>
                <Text variant="caption" style={{ color: colors.mute }} numberOfLines={2}>
                  {isHmrConflict ? 'Fix meter values and resubmit' : 'Resolve schedule conflict and resubmit'}
                </Text>
              </View>
            </View>
            <Touchable preset="icon" onPress={onClose} style={[styles.closeBtn, { backgroundColor: colors.canvasElevated }]}>
              <X size={18} color={colors.mute} />
            </Touchable>
          </View>

          <ScrollView style={styles.bodyScroll} contentContainerStyle={styles.bodyContent}>
            {/* Conflict Context Banner */}
            <View style={[styles.conflictBanner, { backgroundColor: alertBg, borderColor: alertBorder }]}>
              <ShieldAlert size={16} color={alertText} style={{ marginTop: 2, flexShrink: 0 }} />
              <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                <Text variant="label" style={{ color: alertText }}>
                  Server Rejected Submission
                </Text>
                <Text variant="caption" style={{ color: isDark ? '#fca5a5' : '#991b1b' }}>
                  {parsedConflict.message}
                </Text>
                {conflict?.conflicting_operator ? (
                  <Text variant="caption" style={[styles.conflictMeta, { color: isDark ? '#fca5a5' : '#991b1b' }]}>
                    Conflicting Operator: <Text variant="label">{conflict.conflicting_operator}</Text>
                  </Text>
                ) : null}
                {conflict?.conflicting_start_time && conflict?.conflicting_end_time ? (
                  <Text variant="caption" style={[styles.conflictMeta, { color: isDark ? '#fca5a5' : '#991b1b' }]}>
                    Occupied Window: {formatCompactTiming(conflict.conflicting_start_time, conflict.conflicting_end_time)}
                  </Text>
                ) : null}
              </View>
            </View>

            {/* Error Message if local validation fails */}
            <FormError message={error || null} style={{ marginBottom: 8 }} />

            {/* Shift Timing Adjustment Section */}
            <View style={styles.sectionHeader}>
              <Clock size={14} color={colors.mute} />
              <Text variant="label" style={{ color: colors.ink }}>
                Adjust Shift Timings
              </Text>
            </View>

            <View style={[styles.twoColGrid, isNarrowLayout && styles.twoColGridStacked]}>
              <View style={isNarrowLayout ? { width: '100%' } : { flex: 1, minWidth: 0 }}>
                <TimeInput
                  label="Start Time"
                  value={startTime}
                  onChange={setStartTime}
                />
              </View>
              <View style={isNarrowLayout ? { width: '100%' } : { flex: 1, minWidth: 0 }}>
                <TimeInput
                  label="End Time"
                  value={endTime}
                  onChange={setEndTime}
                />
              </View>
            </View>

            {/* Meter Readings Adjustment Section */}
            <View style={[styles.sectionHeader, { marginTop: spacingNumeric.md }]}>
              <Text variant="label" style={{ color: colors.ink }}>
                Hour Meter Readings
              </Text>
            </View>

            <View style={[styles.twoColGrid, isNarrowLayout && styles.twoColGridStacked]}>
              <View style={isNarrowLayout ? { width: '100%' } : { flex: 1, minWidth: 0 }}>
                <Input
                  label="Start Meter"
                  value={startMeter}
                  onChangeText={(val) => {
                    setStartMeter(val);
                    if (error) setError('');
                  }}
                  keyboardType="decimal-pad"
                  error={hasStartFieldErr}
                />
              </View>
              <View style={isNarrowLayout ? { width: '100%' } : { flex: 1, minWidth: 0 }}>
                <Input
                  label="End Meter"
                  value={endMeter}
                  onChangeText={(val) => {
                    setEndMeter(val);
                    if (error) setError('');
                  }}
                  keyboardType="decimal-pad"
                  error={hasEndFieldErr}
                />
              </View>
            </View>

            {Boolean(queuedMutation?.payload?.is_breakdown) && !Boolean(queuedMutation?.payload?.is_standby) ? (
              <View style={{ marginTop: spacingNumeric.sm }}>
                <Input
                  label="Breakdown Remarks (Optional)"
                  value={remarks}
                  onChangeText={(val) => {
                    setRemarks(val);
                    if (error) setError('');
                  }}
                  placeholder="Add any breakdown details or site note..."
                  multiline
                />
              </View>
            ) : null}

            {/* Actions Strip */}
            <View style={styles.actionsStrip}>
              <Button
                label={isSubmitting ? 'Resubmitting...' : 'Resubmit Log'}
                onPress={handleResubmit}
                disabled={isSubmitting}
                style={{ flex: 1, minHeight: 44 }}
              />

              <Touchable
                preset="button"
                onPress={handleDiscard}
                style={[styles.discardBtn, { borderColor: alertBorder, backgroundColor: alertBg }]}
                disabled={isSubmitting}
              >
                <Trash2 size={16} color={alertText} />
                <Text variant="label" style={{ color: alertText }}>Discard</Text>
              </Touchable>
            </View>
          </ScrollView>
      </View>

      <ConfirmDialog
        visible={showDiscardConfirm}
        onClose={() => setShowDiscardConfirm(false)}
        onConfirm={handleConfirmDiscard}
        title="Discard Offline Draft?"
        message="Are you sure you want to discard this shift submission? This action cannot be undone."
        confirmText="Discard"
        cancelText="Cancel"
        variant="danger"
        isLoading={isDiscarding}
      />
    </AppModal>
  );
};

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'flex-end',
  },
  sheetContainer: {
    borderTopLeftRadius: radiusNumeric.lg,
    borderTopRightRadius: radiusNumeric.lg,
    borderTopWidth: 1,
    maxHeight: '90%',
    paddingBottom: 24,
  },
  notchWrap: {
    alignItems: 'center',
    paddingVertical: 8,
  },
  notch: {
    width: 36,
    height: 4,
    borderRadius: 2,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacingNumeric.md,
    paddingBottom: spacingNumeric.sm,
    borderBottomWidth: 1,
  },
  iconCircle: {
    width: 36,
    height: 36,
    borderRadius: radiusNumeric.full,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: radiusNumeric.full,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  bodyScroll: {
    paddingHorizontal: spacingNumeric.md,
  },
  bodyContent: {
    paddingVertical: spacingNumeric.md,
    gap: spacingNumeric.xs,
  },
  conflictBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    padding: spacingNumeric.sm,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    marginBottom: spacingNumeric.sm,
  },
  conflictMeta: {
    marginTop: 2,
  },
  errorBox: {
    padding: 8,
    borderRadius: radiusNumeric.sm,
    borderWidth: 1,
    marginBottom: 8,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  twoColGrid: {
    flexDirection: 'row',
    gap: 10,
  },
  twoColGridStacked: {
    flexDirection: 'column',
  },
  actionsStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: spacingNumeric.lg,
  },
  discardBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    minHeight: 44,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    justifyContent: 'center',
  },
});
