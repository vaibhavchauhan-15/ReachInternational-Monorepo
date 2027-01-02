import React, { useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import type { MachineHmrBounds } from '@reachinternational/types';
import {
  HMR_CONTINUITY_TOLERANCE_HOURS,
  isZeroRunningHoursEntry,
  parseStrictHmrInput,
  validateHmrEntryBounds,
} from '@reachinternational/utils';
import { Text, useThemeColors, DARK_THEME } from '../ui';
import { radiusNumeric, spacingNumeric } from '@reachinternational/design-tokens';

export interface MobileHmrValidationBlockProps {
  startMeter: string;
  endMeter: string;
  bounds?: MachineHmrBounds | null;
  isStaffRole?: boolean;
  isStandby?: boolean;
  isBreakdown?: boolean;
  /** @deprecated Inline HMR remarks removed; breakdown remarks live in BreakdownSection. */
  remarks?: string;
  /** @deprecated Inline HMR remarks removed. */
  onRemarksChange?: (val: string) => void;
  /** @deprecated Replaced by Breakdown-only rule for 0.0h HMR. */
  zeroHmrConfirmed?: boolean;
  /** @deprecated Replaced by Breakdown-only rule for 0.0h HMR. */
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
  serverError = null,
}) => {
  const colors = useThemeColors();
  const isDark = colors === DARK_THEME.colors;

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

  const continuityDiff = useMemo(() => {
    if (hasStartIssue || startTrimmed === '' || minStartMeter === null) return 0;
    const diff = Math.round((startParsed - minStartMeter) * 100) / 100;
    return Math.abs(diff) > HMR_CONTINUITY_TOLERANCE_HOURS ? diff : 0;
  }, [hasStartIssue, startTrimmed, startParsed, minStartMeter]);

  const hasContinuityAdvisory = continuityDiff !== 0;

  const boundsValidation = useMemo(() => {
    if (hasStartIssue || hasEndIssue || startTrimmed === '' || (!isStandby && endTrimmed === '')) {
      return null;
    }
    return validateHmrEntryBounds({
      startMeter: startVal,
      endMeter: isStandby ? startVal : endVal,
      isStandby,
      isBreakdown,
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

  const continuityAdvisoryMessage = useMemo(() => {
    if (!hasContinuityAdvisory || minStartMeter === null) return null;
    if (boundsValidation?.continuityWarning) return boundsValidation.continuityWarning;
    const signedDiff = continuityDiff > 0 ? `+${continuityDiff.toFixed(2)}` : continuityDiff.toFixed(2);
    return `Start HMR (${startParsed}) differs from prior Close (${minStartMeter}) by ${signedDiff}h and will be flagged for review.`;
  }, [hasContinuityAdvisory, minStartMeter, boundsValidation?.continuityWarning, continuityDiff, startParsed]);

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
    boundsValidation?.blockingCode === 'HMR_NEXT_SHIFT_OVERLAP' ||
    Boolean(continuityAdvisoryMessage) ||
    isZeroRun;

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
          <Text variant="caption" weight="medium" style={[styles.bannerText, { color: colors.error }]}>
            Start HMR cannot exceed 1,000,000 hrs.
          </Text>
        </View>
      )}

      {continuityAdvisoryMessage && (
        <View
          style={[
            styles.banner,
            { backgroundColor: warnBannerBg, borderColor: warnBannerBorder },
          ]}
        >
          <Text variant="caption" weight="medium" style={[styles.bannerText, { color: warnTextColor }]}>
            {continuityAdvisoryMessage}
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
            <Text variant="caption" weight="medium" style={[styles.bannerText, { color: colors.error }]}>
              {boundsValidation.blockingError}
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
          <Text variant="caption" weight="medium" style={[styles.bannerText, { color: warnTextColor }]}>
            Running hours cannot exceed 24h.
          </Text>
        </View>
      )}

      {isZeroRun && (
        <View
          accessibilityRole="alert"
          style={[
            styles.banner,
            { backgroundColor: warnBannerBg, borderColor: warnBannerBorder },
          ]}
        >
          <Text variant="caption" weight="medium" style={[styles.bannerText, { color: warnTextColor }]}>
            Same Start &amp; End HMR (0.0h) is only allowed for Breakdown. Enable Breakdown toggle below if machine had a breakdown.
          </Text>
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
});
