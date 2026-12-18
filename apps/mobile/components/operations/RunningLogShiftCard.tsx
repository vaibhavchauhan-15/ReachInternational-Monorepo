import React, { useState, useMemo, useCallback, useEffect } from 'react';
import { View, StyleSheet } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  interpolate,
  Easing,
} from 'react-native-reanimated';
import { Text, HighlightText, DARK_THEME, useThemeColors } from '../ui';
import { Pressable } from '../ui/touch/Pressable';
import { radiusNumeric, spacingNumeric } from '@reachinternational/design-tokens';
import {
  Calendar,
  MessageSquare,
  AlertTriangle,
  Clock,
  ShieldAlert,
  ChevronDown,
} from '../ui/icon';
import type { HourLogRecord } from '../../lib/hooks/useOperationsData';

export interface RunningLogShiftCardProps {
  log: HourLogRecord;
  logsViewMode?: 'machine' | 'client' | 'operator';
  searchTerm?: string;
  onOpenConflictModal?: (log: HourLogRecord) => void;
  isLast?: boolean;
}

const MONTH_ABBR = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

export function formatExcelDate(dateStr?: string | null): string {
  if (!dateStr) return '—';
  try {
    const clean = String(dateStr).split('T')[0];
    const parts = clean.split('-').map(Number);
    if (parts.length >= 3 && !isNaN(parts[0]) && !isNaN(parts[1]) && !isNaN(parts[2])) {
      const day = parts[2] < 10 ? `0${parts[2]}` : `${parts[2]}`;
      const mon = MONTH_ABBR[parts[1] - 1] || '';
      const yearStr = String(parts[0]).slice(-2);
      return `${day}-${mon}-${yearStr}`;
    }
  } catch {}
  return String(dateStr);
}

export function formatEntryTimestamp(timestampStr?: string | null): string | null {
  if (!timestampStr) return null;
  try {
    const d = new Date(timestampStr);
    if (isNaN(d.getTime())) return null;
    const day = d.getDate() < 10 ? `0${d.getDate()}` : `${d.getDate()}`;
    const mon = MONTH_ABBR[d.getMonth()] || '';
    const yearStr = String(d.getFullYear()).slice(-2);
    let hours = d.getHours();
    const minutes = d.getMinutes() < 10 ? `0${d.getMinutes()}` : `${d.getMinutes()}`;
    const ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12;
    hours = hours ? hours : 12;
    const hoursStr = hours < 10 ? `0${hours}` : `${hours}`;
    return `${day}-${mon}-${yearStr} ${hoursStr}:${minutes} ${ampm}`;
  } catch {
    return null;
  }
}

export function resolveShiftCode(log: HourLogRecord): string {
  if (log.shift_code && log.shift_code.trim()) {
    const c = log.shift_code.trim().toUpperCase();
    return c.startsWith('SHIFT') ? c.replace(/^SHIFT\s*/i, '') : c;
  }
  if (log.shift && log.shift.trim()) {
    const s = log.shift.trim();
    if (/^(S\d|[A-D]|\d)$/i.test(s)) return s.toUpperCase();
    if (s.toLowerCase().startsWith('shift')) return s.replace(/^shift\s*/i, '').toUpperCase();
    return s;
  }
  return 'A';
}

export function formatHoursWithUnit(val?: number | null): string {
  if (val == null || isNaN(val)) return '0h';
  const num = Number(val);
  const rounded = Math.abs(num - Math.round(num)) < 0.05 ? Math.round(num) : Math.round(num * 10) / 10;
  return `${rounded}h`;
}

export function calculateWorkingHours(log: HourLogRecord): number {
  if (log.normal_working_hours != null && Number(log.normal_working_hours) > 0) {
    const normal = Number(log.normal_working_hours);
    const ot = Number(log.overtime_hours || 0);
    return normal + ot;
  }
  if (log.start_time && log.end_time) {
    const sParts = log.start_time.split(':').map(Number);
    const eParts = log.end_time.split(':').map(Number);
    if (!isNaN(sParts[0]) && !isNaN(eParts[0])) {
      const sMin = sParts[0] * 60 + (sParts[1] || 0);
      let eMin = eParts[0] * 60 + (eParts[1] || 0);
      if (eMin <= sMin) {
        if (eParts[0] === 23 && (eParts[1] || 0) === 59) {
          eMin = 1440;
        } else {
          eMin += 1440;
        }
      }
      return Math.round(((eMin - sMin) / 60) * 10) / 10;
    }
  }
  if (log.shift_scheduled_minutes != null && Number(log.shift_scheduled_minutes) > 0) {
    return Math.round((Number(log.shift_scheduled_minutes) / 60) * 10) / 10;
  }
  return 8.0;
}

export const RunningLogShiftCard = React.memo<RunningLogShiftCardProps>(function RunningLogShiftCard({
  log,
  logsViewMode = 'client',
  searchTerm,
  onOpenConflictModal,
  isLast = false,
}) {
  const colors = useThemeColors();
  const isDark = colors === DARK_THEME.colors;
  const [isRemarksOpen, setIsRemarksOpen] = useState(false);

  const remarksProgress = useSharedValue(isRemarksOpen ? 1 : 0);

  useEffect(() => {
    remarksProgress.value = withTiming(isRemarksOpen ? 1 : 0, {
      duration: 220,
      easing: Easing.bezier(0.25, 0.1, 0.25, 1),
    });
  }, [isRemarksOpen, remarksProgress]);

  const remarksChevronAnimatedStyle = useAnimatedStyle(() => {
    return {
      transform: [{ rotate: `${remarksProgress.value * 180}deg` }],
    };
  });

  const remarksAnimatedStyle = useAnimatedStyle(() => {
    return {
      opacity: remarksProgress.value,
      maxHeight: interpolate(remarksProgress.value, [0, 1], [0, 360]),
      overflow: 'hidden' as const,
    };
  });

  const formattedDate = useMemo(() => formatExcelDate(log.log_date), [log.log_date]);
  const entryTimestamp = useMemo(() => formatEntryTimestamp(log.created_at), [log.created_at]);
  const shiftCode = useMemo(() => resolveShiftCode(log), [log]);
  const runningHoursFormatted = useMemo(() => formatHoursWithUnit(log.running_hours), [log.running_hours]);
  const workingHoursFormatted = useMemo(() => formatHoursWithUnit(calculateWorkingHours(log)), [log]);

  const breakdownHours = useMemo(() => {
    if (!log.is_breakdown) return 0;
    return Number(log.breakdown_hours) || 0;
  }, [log.is_breakdown, log.breakdown_hours]);

  const breakdownHoursFormatted = useMemo(() => formatHoursWithUnit(breakdownHours), [breakdownHours]);

  // Secondary text shown on the top-right of the card:
  // - Client view: Machine Model
  // - Machine view: Client Company Name
  // - Operator view: Machine Model
  const secondaryTitle = useMemo(() => {
    if (logsViewMode === 'client') {
      return log.machine?.model || log.machine_code || 'Equipment';
    }
    if (logsViewMode === 'machine') {
      return log.client?.company_name || log.client?.name || log.location || 'Client';
    }
    return log.machine?.model || log.machine_code || 'Equipment';
  }, [logsViewMode, log]);

  // Secondary entity displayed in metadata row:
  // - In operator view, show Client so operator sees which client they worked for
  // - In client and machine view, show Operator who operated the machine
  const secondaryEntityLabel = useMemo(() => {
    if (logsViewMode === 'operator') return 'Client: ';
    return 'Operator: ';
  }, [logsViewMode]);

  const secondaryEntityValue = useMemo(() => {
    if (logsViewMode === 'operator') {
      return log.client?.company_name || log.client?.name || log.location || 'Client Site';
    }
    return log.operator?.full_name || 'Unassigned Operator';
  }, [logsViewMode, log]);

  const hasConflict = Boolean(log.conflict_flag && log.conflict_status !== 'resolved');
  const hasRemarks = Boolean(log.remarks && log.remarks.trim());
  const hasStoppage = Boolean(log.is_breakdown || breakdownHours > 0);

  const handleToggleRemarks = useCallback(() => {
    setIsRemarksOpen((prev) => !prev);
  }, []);

  const handleConflictPress = useCallback(() => {
    if (onOpenConflictModal) {
      onOpenConflictModal(log);
    }
  }, [onOpenConflictModal, log]);

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: colors.canvasElevated,
          borderColor: hasConflict
            ? isDark ? 'rgba(245, 158, 11, 0.35)' : '#f59e0b'
            : colors.hairline,
        },
        hasConflict && styles.conflictCardHighlight,
        isLast && styles.lastCard,
      ]}
    >
      {/* Row 1: Header (Date, Remark/Conflict Icon, Secondary Entity) */}
      <View style={[styles.headerRow, { borderBottomColor: colors.hairlineSoft }]}>
        <View style={styles.headerLeft}>
          <Calendar size={14} color={colors.link} />
          <Text variant="subheading" weight="bold" style={[styles.dateText, styles.tabularNums, { color: colors.ink }]}>
            {formattedDate}
          </Text>
          {hasRemarks && (
            <Pressable
              variant="icon"
              haptic="select"
              hitSlopToMin48
              onPress={handleToggleRemarks}
              style={styles.inlineIconBtn}
              accessibilityLabel="Toggle remarks"
            >
              <MessageSquare size={13} color={colors.link} />
            </Pressable>
          )}
          {hasConflict && (
            <Pressable
              variant="icon"
              haptic="select"
              hitSlopToMin48
              onPress={handleConflictPress}
              style={styles.inlineIconBtn}
              accessibilityLabel="Conflict detected in shift"
            >
              <ShieldAlert size={14} color="#d97706" />
            </Pressable>
          )}
        </View>

        <View style={styles.headerRight}>
          <Text
            variant="subheading"
            weight="bold"
            style={[styles.secondaryTitleText, { color: colors.ink }]}
            numberOfLines={1}
          >
            {secondaryTitle}
          </Text>
        </View>
      </View>

      {/* Row 2: Shift & Secondary Entity (Operator or Client) */}
      <View style={styles.metadataRow}>
        <View style={styles.shiftTagWrapper}>
          <Text variant="caption" weight="medium" style={{ color: colors.mute }}>
            Shift:{' '}
          </Text>
          <Text variant="mono" weight="bold" style={{ color: colors.link }}>
            {shiftCode}
          </Text>
        </View>

        <View style={styles.operatorWrapper}>
          <Text variant="caption" weight="medium" style={{ color: colors.mute }}>
            {secondaryEntityLabel}
          </Text>
          <HighlightText
            variant="caption"
            weight="semibold"
            text={secondaryEntityValue}
            query={searchTerm}
            style={{ color: colors.ink }}
            numberOfLines={1}
          />
        </View>
      </View>

      {/* Shift Entry Timestamp */}
      {Boolean(entryTimestamp) && (
        <View style={styles.timestampRow}>
          <Clock size={11} color={colors.mute} />
          <Text variant="micro" style={[styles.tabularNums, { color: colors.mute }]}>
            Entered: {entryTimestamp}
          </Text>
        </View>
      )}

      {/* Row 3: 3 Tonal Metric Stat Boxes (M/C RT, WH, B/D) — Borderless Wells */}
      <View style={styles.metricsGrid}>
        {/* Box 1: Machine Run Time */}
        <View
          style={[
            styles.metricBox,
            {
              backgroundColor: colors.hairlineSoft,
            },
          ]}
        >
          <Text variant="micro" weight="bold" style={[styles.metricLabel, { color: colors.mute }]}>
            M/C RT
          </Text>
          <Text variant="mono" weight="bold" style={[styles.tabularNums, { color: colors.link }]}>
            {runningHoursFormatted}
          </Text>
        </View>

        {/* Box 2: Working Hours */}
        <View
          style={[
            styles.metricBox,
            {
              backgroundColor: colors.hairlineSoft,
            },
          ]}
        >
          <Text variant="micro" weight="bold" style={[styles.metricLabel, { color: colors.mute }]}>
            WH
          </Text>
          <Text variant="mono" weight="bold" style={[styles.tabularNums, { color: colors.ink }]}>
            {workingHoursFormatted}
          </Text>
        </View>

        {/* Box 3: Breakdown */}
        <View
          style={[
            styles.metricBox,
            {
              backgroundColor: breakdownHours > 0
                ? isDark ? 'rgba(244, 63, 94, 0.12)' : 'rgba(244, 63, 94, 0.08)'
                : colors.hairlineSoft,
            },
          ]}
        >
          <Text
            variant="micro"
            weight="bold"
            style={[
              styles.metricLabel,
              { color: breakdownHours > 0 ? (isDark ? '#f87171' : '#ee0000') : colors.mute },
            ]}
          >
            B/D
          </Text>
          <Text
            variant="mono"
            weight="bold"
            style={[
              styles.tabularNums,
              {
                color: breakdownHours > 0 ? (isDark ? '#f87171' : '#ee0000') : colors.mute,
              },
            ]}
          >
            {breakdownHoursFormatted}
          </Text>
        </View>
      </View>

      {/* Row 4: Remarks / Stoppage expandable toggle */}
      {(hasRemarks || hasStoppage) && (
        <View style={[styles.remarksToggleSection, { borderTopColor: colors.hairlineSoft }]}>
          <Pressable
            variant="ghost"
            haptic="select"
            onPress={handleToggleRemarks}
            style={styles.remarksToggleBtn}
            accessibilityLabel={isRemarksOpen ? 'Hide remarks details' : 'View remarks details'}
          >
            <MessageSquare size={12} color={colors.link} />
            <Text variant="caption" weight="semibold" style={{ color: colors.link }}>
              {isRemarksOpen
                ? 'Hide Details'
                : hasStoppage
                ? 'View Remarks & Stoppage'
                : 'View Remark'}
            </Text>
            <Animated.View style={remarksChevronAnimatedStyle}>
              <ChevronDown size={11} color={colors.link} />
            </Animated.View>
          </Pressable>

          <Animated.View style={[styles.collapsibleWrapper, remarksAnimatedStyle]}>
            <View style={styles.expandedDetailsContainer}>
              {hasRemarks && (
                <View
                  style={[
                    styles.remarkCallout,
                    {
                      backgroundColor: colors.hairlineSoft,
                    },
                  ]}
                >
                  <HighlightText
                    variant="caption"
                    text={log.remarks || ''}
                    query={searchTerm}
                    style={{ color: colors.ink, fontStyle: 'italic' }}
                  />
                </View>
              )}

              {hasStoppage && (
                <View
                  style={[
                    styles.stoppageCallout,
                    {
                      backgroundColor: colors.hairlineSoft,
                    },
                  ]}
                >
                  <View style={styles.stoppageHeader}>
                    <AlertTriangle size={12} color="#f59e0b" />
                    <Text variant="caption" weight="medium" style={{ color: colors.mute }}>
                      Total Stoppage:{' '}
                      <Text variant="mono" weight="bold" style={{ color: colors.ink }}>
                        {breakdownHoursFormatted}
                      </Text>
                    </Text>
                  </View>

                  {Boolean(log.breakdown_start_time || log.breakdown_end_time) && (
                    <View style={styles.stoppageTimingRow}>
                      <Clock size={11} color={colors.link} />
                      <Text variant="caption" weight="medium" style={{ color: colors.mute }}>
                        {log.breakdown_start_time || '00:00'} → {log.breakdown_end_time || '00:00'}
                      </Text>
                    </View>
                  )}
                </View>
              )}
            </View>
          </Animated.View>
        </View>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
    padding: spacingNumeric.md,
    marginBottom: spacingNumeric.sm,
    overflow: 'hidden',
  },
  collapsibleWrapper: {
    overflow: 'hidden',
  },
  conflictCardHighlight: {
    borderLeftWidth: 3,
  },
  lastCard: {
    marginBottom: 0,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: 1,
    paddingBottom: spacingNumeric.xs + 2,
    gap: spacingNumeric.xs,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  dateText: {},
  inlineIconBtn: {
    padding: 4,
    minWidth: 32,
    minHeight: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerRight: {
    flex: 1,
    alignItems: 'flex-end',
    justifyContent: 'center',
    paddingLeft: spacingNumeric.xs,
  },
  secondaryTitleText: {
    textAlign: 'right',
  },
  metadataRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: spacingNumeric.xs + 2,
    paddingBottom: spacingNumeric.xs,
    gap: spacingNumeric.sm,
    flexWrap: 'wrap',
  },
  shiftTagWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
  },
  operatorWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
    maxWidth: '75%',
  },
  timestampRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingTop: 2,
    paddingBottom: spacingNumeric.xs,
  },
  metricsGrid: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacingNumeric.xs,
    marginTop: spacingNumeric.xs,
  },
  metricBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacingNumeric.xs + 2,
    paddingHorizontal: 4,
    borderRadius: radiusNumeric.sm,
  },
  tabularNums: {
    fontVariant: ['tabular-nums'],
  },
  metricLabel: {
    marginBottom: 2,
  },
  remarksToggleSection: {
    borderTopWidth: 1,
    paddingTop: spacingNumeric.xs,
    marginTop: spacingNumeric.xs + 2,
  },
  remarksToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    alignSelf: 'flex-start',
    minHeight: 44,
  },
  expandedDetailsContainer: {
    marginTop: spacingNumeric.xs,
    gap: spacingNumeric.xs,
  },
  remarkCallout: {
    padding: spacingNumeric.sm + 2,
    borderRadius: radiusNumeric.sm,
  },
  stoppageCallout: {
    padding: spacingNumeric.sm + 2,
    borderRadius: radiusNumeric.sm,
    gap: 4,
  },
  stoppageHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  stoppageTimingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
});
