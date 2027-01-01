import React, { useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import type { MachineHmrBounds } from '@reachinternational/types';
import {
  HMR_CONTINUITY_TOLERANCE_HOURS,
  ZERO_HMR_MIN_REMARKS_LENGTH,
  isZeroRunningHoursEntry,
  parseStrictHmrInput,
  stripBreakdownPrefixForRemarks,
  validateHmrEntryBounds,
} from '@reachinternational/utils';
import { spacingNumeric, radiusNumeric } from '@reachinternational/design-tokens';
import { haptics } from '../../lib/haptics';
import { Text, Textarea, Touchable, useThemeColors, DARK_THEME } from '../ui';
import { useTypeStyle } from '../ui/Text';
import { AlertTriangle, Check, CheckCircle2, Info } from '../ui/icon';

export interface MobileHmrValidationBlockProps {
  startMeter: string;
  endMeter: string;
  bounds?: MachineHmrBounds | null;
  isStaffRole?: boolean;
  isStandby?: boolean;
  isBreakdown?: boolean;
  remarks?: string;
  onRemarksChange?: (val: string) => void;
  zeroHmrConfirmed?: boolean;
  onZeroHmrConfirmChange?: (confirmed: boolean) => void;
  serverError?: { title?: string; message: string } | null;
}

export const MobileHmrValidationBlock: React.FC<MobileHmrValidationBlockProps> = ({
  startMeter,
  endMeter,
  bounds,
  isStaffRole = false,
  isStandby = false,
  isBreakdown = false,
  remarks,
  onRemarksChange,
  zeroHmrConfirmed = false,
  onZeroHmrConfirmChange,
  serverError = null,
}) => {
  const colors = useThemeColors();
  const isDark = colors === DARK_THEME.colors;
  const microTypeStyle = useTypeStyle('micro');

  const startState = parseStrictHmrInput(startMeter);
  const endState = parseStrictHmrInput(endMeter);
  const startTrimmed = startState.trimmed;
  const endTrimmed = endState.trimmed;
  const startParsed = startState.value;
  const endParsed = endState.value;

  const isStartNegative = startState.isNegative;
  const isStartInvalid = startState.isInvalid;
  const isStartOverMax = startState.isOverMax;
  const isEndNegative = !isStandby && endState.isNegative;
  const isEndInvalid = !isStandby && endState.isInvalid;
  const isEndOverMax = !isStandby && endState.isOverMax;

  const startVal = !Number.isNaN(startParsed) ? startParsed : 0;
  const endVal = isStandby ? startVal : !Number.isNaN(endParsed) ? endParsed : 0;
  const hasStartIssue = isStartNegative || isStartInvalid || isStartOverMax;
  const isStandbyMismatch =
    isStandby &&
    !hasStartIssue &&
    !endState.isEmpty &&
    !endState.isInvalid &&
    Math.abs(endParsed - startVal) >= 0.0001;
  const isMeterRegressed =
    !isStandby &&
    endTrimmed !== '' &&
    !hasStartIssue &&
    !isEndNegative &&
    !isEndInvalid &&
    endVal < startVal;
  const hasEndIssue = isEndNegative || isEndInvalid || isEndOverMax || isMeterRegressed || isStandbyMismatch;
  const runningHours = isStandby
    ? 0
    : Math.max(0, Math.round((endVal - startVal) * 10) / 10);
  const isOver24Hours =
    !isStandby && !hasStartIssue && !hasEndIssue && runningHours > 24;

  const minStartMeter = bounds?.min_start_meter ?? null;
  const maxEndMeter =
    bounds && !bounds.has_legacy_chain_inversion
      ? bounds.max_end_meter ?? null
      : null;

  const startFloorStatus = useMemo(() => {
    if (hasStartIssue || startTrimmed === '' || minStartMeter === null) {
      return { kind: 'ok' as const, diff: 0 };
    }
    const diff = Math.round((startParsed - minStartMeter) * 100) / 100;
    if (diff < -HMR_CONTINUITY_TOLERANCE_HOURS) {
      return { kind: 'regression' as const, diff };
    }
    if (diff > HMR_CONTINUITY_TOLERANCE_HOURS) {
      return {
        kind: isStaffRole ? ('staff_gap' as const) : ('mismatch' as const),
        diff,
      };
    }
    return { kind: 'ok' as const, diff };
  }, [hasStartIssue, startTrimmed, startParsed, minStartMeter, isStaffRole]);

  const boundsValidation = useMemo(() => {
    if (hasStartIssue || hasEndIssue || startTrimmed === '' || (!isStandby && endTrimmed === '')) {
      return null;
    }
    return validateHmrEntryBounds({
      startMeter: startVal,
      endMeter: isStandby ? startVal : endVal,
      isStandby,
      isBreakdown,
      remarks,
      isStaffRole,
      bounds,
    });
  }, [
    hasStartIssue,
    hasEndIssue,
    startTrimmed,
    endTrimmed,
    startVal,
    endVal,
    isStandby,
    isBreakdown,
    remarks,
    isStaffRole,
    bounds,
  ]);

  const isZeroRun =
    startTrimmed !== '' &&
    endTrimmed !== '' &&
    !hasStartIssue &&
    !hasEndIssue &&
    isZeroRunningHoursEntry({
      startMeter: startVal,
      endMeter: endVal,
      isStandby,
      isBreakdown,
    });

  const cleanRemarkLen = stripBreakdownPrefixForRemarks(remarks).length;
  const isStaffGapActive = startFloorStatus.kind === 'staff_gap';
  const needsRemark = !isBreakdown && !isStandby && (isZeroRun || isStaffGapActive);
  const showNonBreakdownRemarks =
    !isBreakdown &&
    !isStandby &&
    Boolean(onRemarksChange) &&
    (isZeroRun || isStaffGapActive || cleanRemarkLen > 0);

  const errorBannerBg = 'rgba(239, 68, 68, 0.10)';
  const errorBannerBorder = 'rgba(239, 68, 68, 0.35)';
  const warnBannerBg = isDark ? 'rgba(245, 158, 11, 0.12)' : 'rgba(245, 158, 11, 0.10)';
  const warnBannerBorder = 'rgba(245, 158, 11, 0.35)';
  const warnTextColor = isDark ? '#fbbf24' : '#92400e';
  const infoBannerBg = isDark ? 'rgba(14, 165, 233, 0.12)' : 'rgba(14, 165, 233, 0.08)';
  const infoBannerBorder = 'rgba(14, 165, 233, 0.30)';
  const infoTextColor = isDark ? '#7dd3fc' : '#0369a1';

  const hasAnyBanner =
    Boolean(serverError) ||
    (bounds?.has_future_logs_only && maxEndMeter !== null) ||
    hasStartIssue ||
    hasEndIssue ||
    isOver24Hours ||
    startFloorStatus.kind !== 'ok' ||
    boundsValidation?.blockingCode === 'HMR_NEXT_SHIFT_OVERLAP' ||
    Boolean(boundsValidation?.continuityWarning) ||
    isZeroRun ||
    showNonBreakdownRemarks;

  if (!hasAnyBanner) return null;

  return (
    <View style={styles.container} accessibilityLiveRegion="polite">
      {serverError && (
        <View
          accessibilityRole="alert"
          style={[
            styles.banner,
            { backgroundColor: errorBannerBg, borderColor: errorBannerBorder },
          ]}
        >
          <AlertTriangle size={14} color={colors.error} style={styles.iconAlign} />
          <Text variant="caption" weight="medium" style={[styles.bannerText, { color: colors.error }]}>
            {serverError.title ? `${serverError.title}: ` : ''}
            {serverError.message}
          </Text>
        </View>
      )}

      {bounds?.has_future_logs_only && maxEndMeter !== null && (
        <View
          style={[
            styles.banner,
            { backgroundColor: infoBannerBg, borderColor: infoBannerBorder },
          ]}
        >
          <Info size={14} color={colors.link} style={styles.iconAlign} />
          <Text variant="caption" weight="medium" style={[styles.bannerText, { color: infoTextColor }]}>
            First earlier entry: Close HMR must stay &le; next shift&apos;s Start ({maxEndMeter.toFixed(1)}).
          </Text>
        </View>
      )}

      {(isStartInvalid || isStartNegative) && (
        <View
          accessibilityRole="alert"
          style={[
            styles.banner,
            { backgroundColor: errorBannerBg, borderColor: errorBannerBorder },
          ]}
        >
          <AlertTriangle size={14} color={colors.error} style={styles.iconAlign} />
          <Text variant="caption" weight="medium" style={[styles.bannerText, { color: colors.error }]}>
            {isStartInvalid ? 'Enter a valid numeric Start HMR.' : 'Start HMR must be 0 or greater.'}
          </Text>
        </View>
      )}

      {isStartOverMax && (
        <View
          accessibilityRole="alert"
          style={[
            styles.banner,
            { backgroundColor: errorBannerBg, borderColor: errorBannerBorder },
          ]}
        >
          <AlertTriangle size={14} color={colors.error} style={styles.iconAlign} />
          <Text variant="caption" weight="medium" style={[styles.bannerText, { color: colors.error }]}>
            Start HMR cannot exceed 1,000,000 hrs.
          </Text>
        </View>
      )}

      {startFloorStatus.kind === 'regression' && minStartMeter !== null && (
        <View
          accessibilityRole="alert"
          style={[
            styles.banner,
            { backgroundColor: errorBannerBg, borderColor: errorBannerBorder },
          ]}
        >
          <AlertTriangle size={14} color={colors.error} style={styles.iconAlign} />
          <Text variant="caption" weight="medium" style={[styles.bannerText, { color: colors.error }]}>
            Start HMR ({startParsed}) cannot be below prior Close ({minStartMeter}).
          </Text>
        </View>
      )}

      {startFloorStatus.kind === 'mismatch' && minStartMeter !== null && (
        <View
          accessibilityRole="alert"
          style={[
            styles.banner,
            { backgroundColor: errorBannerBg, borderColor: errorBannerBorder },
          ]}
        >
          <AlertTriangle size={14} color={colors.error} style={styles.iconAlign} />
          <Text variant="caption" weight="medium" style={[styles.bannerText, { color: colors.error }]}>
            Start HMR ({startParsed}) must match prior Close ({minStartMeter}). Ask supervisor to adjust.
          </Text>
        </View>
      )}

      {isStaffGapActive && minStartMeter !== null && (
        <View
          style={[
            styles.banner,
            { backgroundColor: warnBannerBg, borderColor: warnBannerBorder },
          ]}
        >
          <AlertTriangle size={14} color={colors.warning} style={styles.iconAlign} />
          <Text variant="caption" weight="medium" style={[styles.bannerText, { color: warnTextColor }]}>
            +{startFloorStatus.diff.toFixed(2)}h gap vs prior Close ({minStartMeter}). Add {ZERO_HMR_MIN_REMARKS_LENGTH}+ char remark (flagged).
          </Text>
        </View>
      )}

      {(isEndInvalid || isEndNegative) && (
        <View
          accessibilityRole="alert"
          style={[
            styles.banner,
            { backgroundColor: errorBannerBg, borderColor: errorBannerBorder },
          ]}
        >
          <AlertTriangle size={14} color={colors.error} style={styles.iconAlign} />
          <Text variant="caption" weight="medium" style={[styles.bannerText, { color: colors.error }]}>
            {isEndInvalid ? 'Enter a valid numeric End HMR.' : 'End HMR must be 0 or greater.'}
          </Text>
        </View>
      )}

      {isEndOverMax && (
        <View
          accessibilityRole="alert"
          style={[
            styles.banner,
            { backgroundColor: errorBannerBg, borderColor: errorBannerBorder },
          ]}
        >
          <AlertTriangle size={14} color={colors.error} style={styles.iconAlign} />
          <Text variant="caption" weight="medium" style={[styles.bannerText, { color: colors.error }]}>
            End HMR cannot exceed 1,000,000 hrs.
          </Text>
        </View>
      )}

      {isStandbyMismatch && (
        <View
          accessibilityRole="alert"
          style={[
            styles.banner,
            { backgroundColor: errorBannerBg, borderColor: errorBannerBorder },
          ]}
        >
          <AlertTriangle size={14} color={colors.error} style={styles.iconAlign} />
          <Text variant="caption" weight="medium" style={[styles.bannerText, { color: colors.error }]}>
            Standby keeps Start &amp; End HMR equal.
          </Text>
        </View>
      )}

      {isMeterRegressed && (
        <View
          accessibilityRole="alert"
          style={[
            styles.banner,
            { backgroundColor: errorBannerBg, borderColor: errorBannerBorder },
          ]}
        >
          <AlertTriangle size={14} color={colors.error} style={styles.iconAlign} />
          <Text variant="caption" weight="medium" style={[styles.bannerText, { color: colors.error }]}>
            End meter must be ≥ {startVal.toFixed(1)}.
          </Text>
        </View>
      )}

      {boundsValidation?.blockingCode === 'HMR_NEXT_SHIFT_OVERLAP' &&
        boundsValidation.blockingError && (
          <View
            accessibilityRole="alert"
            style={[
              styles.banner,
              { backgroundColor: errorBannerBg, borderColor: errorBannerBorder },
            ]}
          >
            <AlertTriangle size={14} color={colors.error} style={styles.iconAlign} />
            <Text variant="caption" weight="medium" style={[styles.bannerText, { color: colors.error }]}>
              {boundsValidation.blockingError}
            </Text>
          </View>
        )}

      {boundsValidation?.isValid &&
        boundsValidation.continuityWarning &&
        !isStaffGapActive && (
          <View
            style={[
              styles.banner,
              { backgroundColor: warnBannerBg, borderColor: warnBannerBorder },
            ]}
          >
            <AlertTriangle size={14} color={colors.warning} style={styles.iconAlign} />
            <Text variant="caption" weight="medium" style={[styles.bannerText, { color: warnTextColor }]}>
              {boundsValidation.continuityWarning}
            </Text>
          </View>
        )}

      {isOver24Hours && (
        <View
          accessibilityRole="alert"
          style={[
            styles.banner,
            { backgroundColor: warnBannerBg, borderColor: warnBannerBorder },
          ]}
        >
          <AlertTriangle size={14} color={colors.warning} style={styles.iconAlign} />
          <Text variant="caption" weight="medium" style={[styles.bannerText, { color: warnTextColor }]}>
            Running hours cannot exceed 24h.
          </Text>
        </View>
      )}

      {isZeroRun && (
        <View
          style={[
            styles.zeroCard,
            { backgroundColor: warnBannerBg, borderColor: warnBannerBorder },
          ]}
        >
          <View style={styles.zeroHeaderRow}>
            <AlertTriangle size={14} color={colors.warning} style={styles.iconAlign} />
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text variant="label" style={{ color: warnTextColor }}>
                Same Start &amp; End HMR (0.0h)
              </Text>
              <Text variant="caption" style={{ color: warnTextColor }}>
                Explain below (min {ZERO_HMR_MIN_REMARKS_LENGTH} chars) or enable Standby/Breakdown. Flagged for review.
              </Text>
            </View>
          </View>

          {onZeroHmrConfirmChange && (
            <Touchable
              preset="row"
              onPress={() => {
                haptics.select();
                onZeroHmrConfirmChange(!zeroHmrConfirmed);
              }}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: zeroHmrConfirmed }}
              style={[
                styles.confirmTouch,
                {
                  backgroundColor: colors.canvasElevated,
                  borderColor: zeroHmrConfirmed ? colors.success : warnBannerBorder,
                },
              ]}
            >
              <View
                style={[
                  styles.checkboxBox,
                  {
                    backgroundColor: zeroHmrConfirmed ? colors.warning : 'transparent',
                    borderColor: zeroHmrConfirmed ? colors.warning : colors.mute,
                  },
                ]}
              >
                {zeroHmrConfirmed && <Check size={12} color="#ffffff" />}
              </View>
              <Text variant="caption" weight="medium" style={{ color: colors.ink, flex: 1, flexShrink: 1 }}>
                Confirm Start &amp; End HMR are intentionally identical (0.0h)
              </Text>
              {zeroHmrConfirmed && <CheckCircle2 size={15} color={colors.success} />}
            </Touchable>
          )}
        </View>
      )}

      {showNonBreakdownRemarks && (
        <View style={styles.remarksWrap}>
          <View style={styles.remarksLabelRow}>
            <Text variant="label" style={{ color: colors.ink }}>
              Shift Remarks{needsRemark ? ' *' : ''}
            </Text>
            <Text
              variant="mono"
              style={{
                color:
                  needsRemark && cleanRemarkLen < ZERO_HMR_MIN_REMARKS_LENGTH
                    ? warnTextColor
                    : colors.mute,
              }}
            >
              {needsRemark
                ? `${cleanRemarkLen}/${ZERO_HMR_MIN_REMARKS_LENGTH} min chars`
                : 'Optional'}
            </Text>
          </View>
          <Textarea
            numberOfLines={2}
            value={remarks ?? ''}
            onChangeText={onRemarksChange}
            placeholder={
              isZeroRun
                ? 'Why did meter stay unchanged? (e.g., site power outage)...'
                : 'Why does Start HMR differ from prior Close?...'
            }
            placeholderTextColor={colors.mute}
            style={[
              styles.remarksInput,
              microTypeStyle,
              {
                backgroundColor: colors.canvasElevated,
                borderColor:
                  needsRemark && cleanRemarkLen < ZERO_HMR_MIN_REMARKS_LENGTH
                    ? colors.warning
                    : colors.hairline,
                color: colors.ink,
              },
            ]}
          />
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    gap: 6,
    width: '100%',
    marginTop: 8,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    paddingHorizontal: spacingNumeric.sm + 2,
    paddingVertical: spacingNumeric.sm,
    borderRadius: radiusNumeric.sm,
    borderWidth: 1,
    width: '100%',
  },
  bannerText: {
    flex: 1,
    flexShrink: 1,
    minWidth: 0,
  },
  iconAlign: {
    marginTop: 2,
    flexShrink: 0,
  },
  zeroCard: {
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    padding: spacingNumeric.sm + 2,
    gap: 8,
    width: '100%',
  },
  zeroHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  confirmTouch: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 44,
    paddingHorizontal: spacingNumeric.sm + 2,
    paddingVertical: 8,
    borderRadius: radiusNumeric.sm,
    borderWidth: 1,
  },
  checkboxBox: {
    width: 18,
    height: 18,
    borderRadius: 4,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  remarksWrap: {
    gap: 4,
    marginTop: 2,
  },
  remarksLabelRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  remarksInput: {
    minHeight: 68,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
});
