/**
 * Reach International Mobile — Today's Shift Roster Card Component
 * Pure memoized leaf component for rendering an individual shift roster record.
 *
 * Strict Invariants:
 * - React.memo with custom shallow comparator preventing unnecessary re-renders
 * - 0 raw typography properties in StyleSheet (strictly uses <Text variant="..." weight="...">)
 * - 44px+ minimum touch targets on all interactive actions (hitSlopToMin48 on 3-dot trigger)
 * - Tactile haptics on user interaction
 * - 100% design and visual parity with Geist design tokens and web TodayShiftMonitorCard
 */

import React, { useCallback } from 'react';
import { View, StyleSheet } from 'react-native';
import { DARK_THEME, useThemeColors } from '../ui/ThemeProvider';
import { Text } from '../ui/Text';
import { Badge } from '../ui/Badge';
import { HighlightText } from '../ui/HighlightText';
import { ActionDrawerTrigger } from '../ui/ActionDrawer';
import { useMorphOrigin, type MorphOriginHandle } from '../ui/MorphSurface';
import { radiusNumeric, spacingNumeric } from '@reachinternational/design-tokens';
import { Pressable } from '../ui/touch/Pressable';
import { haptics } from '../../lib/haptics';
import {
  UserCheck,
  AlertCircle,
  Wrench,
} from '../ui/icon';
import type { TodayShiftMonitorRow } from '@reachinternational/types';
import {
  formatDate,
  isRosterRowBreakdown,
  isRosterRowMaintenance,
  truncateOperatorName,
} from '@reachinternational/utils';

export interface MobileTodayShiftCardProps {
  row: TodayShiftMonitorRow;
  index: number;
  searchQuery: string;
  canEnterLog: boolean;
  isAdmin?: boolean;
  onInitiateAssign: (row: TodayShiftMonitorRow) => void;
  onEnterLog: (row: TodayShiftMonitorRow) => void;
  onOpenMenu?: (row: TodayShiftMonitorRow, origin?: MorphOriginHandle | null) => void;
  onReviewFlag?: (row: TodayShiftMonitorRow) => void;
  selectedDate?: string;
  showDate?: boolean;
}

function formatTime(t: string | null | undefined): string {
  if (!t) return '—';
  const str = t.trim();
  if (str === '—' || str === '-' || str === '') return '—';
  if (str.includes('AM') || str.includes('PM')) return str;
  try {
    const [hStr, mStr] = str.split(':');
    const h = parseInt(hStr, 10);
    const m = parseInt(mStr, 10) || 0;
    if (isNaN(h)) return str;
    const ampm = h >= 12 ? 'PM' : 'AM';
    const h12 = h % 12 || 12;
    return `${h12}:${String(m).padStart(2, '0')} ${ampm}`;
  } catch {
    return str;
  }
}

function formatMeterText(row: TodayShiftMonitorRow): string {
  const start = row.start_meter;
  const end = row.end_meter;
  if (start != null && end != null) {
    return `${start} → ${end}`;
  }
  if (start != null) {
    return `${start} → —`;
  }
  if (end != null) {
    return `— → ${end}`;
  }
  if (row.current_meter != null) {
    return `${row.current_meter}`;
  }
  return '—';
}

function areShiftCardPropsEqual(
  prevProps: MobileTodayShiftCardProps,
  nextProps: MobileTodayShiftCardProps
): boolean {
  if (prevProps.searchQuery !== nextProps.searchQuery) return false;
  if (prevProps.canEnterLog !== nextProps.canEnterLog) return false;
  if (prevProps.isAdmin !== nextProps.isAdmin) return false;
  if (prevProps.selectedDate !== nextProps.selectedDate) return false;
  if (prevProps.showDate !== nextProps.showDate) return false;
  if (prevProps.onOpenMenu !== nextProps.onOpenMenu) return false;
  if (prevProps.onReviewFlag !== nextProps.onReviewFlag) return false;

  const pr = prevProps.row;
  const nr = nextProps.row;

  return (
    pr.machine_id === nr.machine_id &&
    pr.log_date === nr.log_date &&
    pr.machine_model === nr.machine_model &&
    pr.machine_serial_number === nr.machine_serial_number &&
    pr.operator_id === nr.operator_id &&
    pr.shift_code === nr.shift_code &&
    pr.status === nr.status &&
    pr.log_id === nr.log_id &&
    pr.start_meter === nr.start_meter &&
    pr.end_meter === nr.end_meter &&
    pr.current_meter === nr.current_meter &&
    pr.running_hours === nr.running_hours &&
    pr.machine_health_status === nr.machine_health_status &&
    pr.machine_status === nr.machine_status &&
    pr.operator_name === nr.operator_name &&
    pr.operator_employee_id === nr.operator_employee_id &&
    pr.operator_phone === nr.operator_phone &&
    pr.entered_by === nr.entered_by &&
    pr.entered_by_name === nr.entered_by_name &&
    pr.entry_source === nr.entry_source &&
    pr.is_standby === nr.is_standby &&
    pr.is_flagged_for_review === nr.is_flagged_for_review &&
    pr.review_status === nr.review_status
  );
}

export const MobileTodayShiftCard: React.FC<MobileTodayShiftCardProps> = React.memo(({
  row,
  searchQuery,
  onOpenMenu,
  onReviewFlag,
  showDate = false,
}) => {
  const colors = useThemeColors();
  const isDark = colors === DARK_THEME.colors;

  const isUnassigned = row.status === 'unassigned' || !row.operator_id;
  const isEntered = row.status === 'entered';
  const isBreakdown = isRosterRowBreakdown(row);
  const isMaintenance = isRosterRowMaintenance(row);

  const fullOperatorName = row.operator_name || 'Operator';
  const displayOperatorName = truncateOperatorName(fullOperatorName);
  const machineLabel = row.machine_model || row.machine_code || 'Machine';
  const unassignedTitle = isBreakdown
    ? 'Breakdown Machine'
    : isMaintenance
      ? 'Under Maintenance'
      : 'Unassigned Machine';
  const menuTargetLabel = isUnassigned
    ? `${unassignedTitle} (${machineLabel})`
    : fullOperatorName;

  const menuMorph = useMorphOrigin({ borderRadius: radiusNumeric.md });
  const handleOpenMenu = useCallback(() => {
    const handle = menuMorph.captureOrigin();
    onOpenMenu?.(row, handle);
  }, [onOpenMenu, row, menuMorph.captureOrigin]);

  const authorRoleBadge =
    row.entry_source && row.entry_source !== 'operator'
      ? row.entry_source === 'super_admin'
        ? 'Super Admin'
        : row.entry_source === 'admin'
        ? 'Admin'
        : row.entry_source === 'manager'
        ? 'Manager'
        : row.entry_source === 'supervisor'
        ? 'Supervisor'
        : row.entry_source
      : null;

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: colors.canvasElevated,
          borderColor: colors.hairline,
          borderLeftColor: isEntered
            ? row.is_standby
              ? isDark ? '#fbbf24' : '#f59e0b'
              : isDark ? '#34d399' : '#10b981'
            : isBreakdown
            ? isDark ? '#fb7185' : '#e11d48'
            : isDark ? '#fbbf24' : '#f59e0b',
        },
      ]}
      accessibilityLabel={`${row.operator_name || 'Unassigned Machine'}, ${row.shift_name || row.shift_code}, Status: ${row.status}`}
    >
      {/* 1. CARD HEADER: Truncated Operator Name / Alert Heading (Left) + Status Badge & 3-Dot Menu (Right) */}
      <View style={styles.cardHeader}>
        <View style={styles.headerLeftCol}>
          {isUnassigned ? (
            isBreakdown ? (
              <View style={styles.unassignedHeaderGroup}>
                <AlertCircle size={15} color={isDark ? '#f87171' : '#dc2626'} />
                <Text variant="subheading" weight="bold" numberOfLines={1} style={[styles.unassignedTitleText, { color: isDark ? '#f87171' : '#dc2626' }]}>
                  Breakdown Machine
                </Text>
              </View>
            ) : isMaintenance ? (
              <View style={styles.unassignedHeaderGroup}>
                <Wrench size={15} color={isDark ? '#fbbf24' : '#ab570a'} />
                <Text variant="subheading" weight="bold" numberOfLines={1} style={[styles.unassignedTitleText, { color: isDark ? '#fbbf24' : '#ab570a' }]}>
                  Under Maintenance
                </Text>
              </View>
            ) : (
              <View style={styles.unassignedHeaderGroup}>
                <AlertCircle size={15} color={isDark ? '#fbbf24' : '#ab570a'} />
                <Text variant="subheading" weight="bold" numberOfLines={1} style={[styles.unassignedTitleText, { color: isDark ? '#fbbf24' : '#ab570a' }]}>
                  Unassigned Machine
                </Text>
              </View>
            )
          ) : (
            <HighlightText
              variant="subheading"
              weight="bold"
              text={displayOperatorName}
              query={searchQuery}
              style={{ color: colors.ink, flexShrink: 1 }}
              numberOfLines={1}
            />
          )}
        </View>

        {/* Right Header: Shift Log Status Badge + 3-Dot More Actions Menu */}
        <View style={styles.cardHeaderRight}>
          {row.is_flagged_for_review ? (
            onReviewFlag ? (
              <Pressable
                variant="ghost"
                haptic="select"
                hitSlopToMin48
                onPress={() => {
                  haptics.select();
                  onReviewFlag(row);
                }}
                accessibilityRole="button"
                accessibilityLabel={`Review flagged log for ${row.machine_code}`}
              >
                <Badge
                  variant="warning"
                  size="sm"
                  label="Review"
                />
              </Pressable>
            ) : (
              <Badge
                variant="warning"
                size="sm"
                label="Review"
              />
            )
          ) : null}
          <Badge
            status={
              isEntered
                ? (row.is_standby ? 'warning' : 'entered')
                : isBreakdown
                ? 'breakdown'
                : isMaintenance
                ? 'maintenance'
                : isUnassigned
                ? 'unassigned'
                : 'pending'
            }
            dot
            label={
              isEntered
                ? (row.is_standby ? 'Standby' : 'Entered')
                : isBreakdown
                ? 'Breakdown'
                : isMaintenance
                ? 'Maintenance'
                : isUnassigned
                ? 'Unassigned'
                : 'Pending'
            }
            size="md"
          />
          {onOpenMenu ? (
            <ActionDrawerTrigger
              accessibilityLabel={`More actions for ${menuTargetLabel}`}
              onPress={handleOpenMenu}
              morph={menuMorph}
            />
          ) : null}
        </View>
      </View>

      {/* 2. OPERATOR SUBTITLE ROW (EMP ID - 100% Web Parity) */}
      {!isUnassigned && row.operator_employee_id ? (
        <View style={styles.operatorSubtitleRow}>
          <HighlightText
            variant="caption"
            weight="semibold"
            text={row.operator_employee_id}
            query={searchQuery}
            style={{ color: isDark ? '#7dd3fc' : '#075985' }}
          />
        </View>
      ) : null}

      {/* 3. DETAILS LIST: Clean borderless key-value rows aligned left */}
      <View style={[styles.detailsGrid, { borderTopColor: colors.hairlineSoft }]}>
        {showDate && row.log_date ? (
          <View style={styles.detailRow}>
            <View style={styles.labelCol}>
              <Text variant="caption" weight="medium" style={{ color: colors.mute }}>
                Date:
              </Text>
            </View>
            <View style={styles.valueCol}>
              <Text variant="mono" weight="semibold" style={{ color: colors.ink }}>
                {formatDate(row.log_date)}
              </Text>
            </View>
          </View>
        ) : null}

        {/* Row 1: Machine (Model + Serial No) */}
        <View style={styles.detailRow}>
          <View style={styles.labelCol}>
            <Text variant="caption" weight="medium" style={{ color: colors.mute }}>
              Machine:
            </Text>
          </View>
          <View style={styles.valueCol}>
            <HighlightText
              variant="caption"
              weight="semibold"
              text={row.machine_model || row.machine_code || '—'}
              query={searchQuery}
              style={{ color: colors.ink }}
              numberOfLines={1}
            />
            {(() => {
              const serialText =
                row.machine_serial_number ||
                (row.machine_model && row.machine_code !== row.machine_model ? row.machine_code : null);
              if (!serialText) return null;
              const hasPrefix =
                serialText.trim().toUpperCase().startsWith('SN') ||
                serialText.trim().toUpperCase().startsWith('S/N');
              return (
                <Text variant="micro" style={{ color: colors.mute }}>
                  ({hasPrefix ? '' : 'SN: '}
                  <HighlightText
                    variant="mono"
                    weight="medium"
                    text={serialText}
                    query={searchQuery}
                    style={{ color: colors.mute }}
                  />
                  )
                </Text>
              );
            })()}
            {isEntered && (isBreakdown || isMaintenance) ? (
              <Badge
                status={isBreakdown ? 'breakdown' : 'maintenance'}
                label={isBreakdown ? 'Breakdown' : 'Maintenance'}
                size="sm"
              />
            ) : null}
          </View>
        </View>

        {/* Row 2: Shift */}
        <View style={styles.detailRow}>
          <View style={styles.labelCol}>
            <Text variant="caption" weight="medium" style={{ color: colors.mute }}>
              Shift:
            </Text>
          </View>
          <View style={styles.valueCol}>
            <Text variant="mono" weight="bold" style={{ color: colors.ink }}>
              {row.client_shift_type === 'variable' || !row.shift_code
                ? (row.client_shift_type === 'variable' ? 'Variable' : '—')
                : row.shift_code.trim().toUpperCase().startsWith('SHIFT')
                  ? row.shift_code.trim()
                  : `Shift ${row.shift_code.trim()}`}
            </Text>
            {row.shift_start || row.shift_end ? (
              <Text variant="micro" numberOfLines={1} style={[styles.tabularNums, { color: colors.mute }]}>
                {' '}({formatTime(row.shift_start)} – {formatTime(row.shift_end)})
              </Text>
            ) : null}
          </View>
        </View>

        {/* Row 3: HMR (Hours) */}
        <View style={styles.detailRow}>
          <View style={styles.labelCol}>
            <Text variant="caption" weight="medium" style={{ color: colors.mute }}>
              HMR (Hours):
            </Text>
          </View>
          <View style={styles.valueCol}>
            <Text variant="mono" weight="bold" style={[styles.tabularNums, { color: colors.ink }]}>
              {formatMeterText(row)}
            </Text>
          </View>
        </View>

        {/* Row 4: Client */}
        <View style={styles.detailRow}>
          <View style={styles.labelCol}>
            <Text variant="caption" weight="medium" style={{ color: colors.mute }}>
              Client:
            </Text>
          </View>
          <View style={styles.valueCol}>
            <HighlightText
              variant="caption"
              weight="medium"
              text={row.client_name || '—'}
              query={searchQuery}
              style={{ color: colors.ink }}
              numberOfLines={1}
            />
          </View>
        </View>

        {/* Row 5: Site */}
        <View style={styles.detailRow}>
          <View style={styles.labelCol}>
            <Text variant="caption" weight="medium" style={{ color: colors.mute }}>
              Site:
            </Text>
          </View>
          <View style={styles.valueCol}>
            <HighlightText
              variant="caption"
              weight="medium"
              text={row.client_city || row.site_name || '—'}
              query={searchQuery}
              style={{ color: colors.ink }}
              numberOfLines={1}
            />
          </View>
        </View>
      </View>

      {/* 4. ENTERED BY ATTRIBUTION ROW */}
      {isEntered && row.entered_by_name ? (
        <View style={styles.attributionRow}>
          <UserCheck size={13} color={isDark ? '#34d399' : '#059669'} />
          <Text variant="caption" style={{ color: colors.mute }}>
            Entered by{' '}
            <Text variant="caption" weight="medium" style={{ color: colors.ink }}>
              {row.entered_by_name}
            </Text>
          </Text>
          {row.entry_source && row.entry_source !== 'operator' ? (
            <Badge
              variant="info"
              size="sm"
              solid={false}
              label={authorRoleBadge || row.entry_source}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}, areShiftCardPropsEqual);

MobileTodayShiftCard.displayName = 'MobileTodayShiftCard';

const styles = StyleSheet.create({
  card: {
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
    borderLeftWidth: 3,
    padding: spacingNumeric.md - 2,
    gap: 8,
    marginBottom: spacingNumeric.sm,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  unassignedHeaderGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
    minWidth: 0,
  },
  unassignedTitleText: {
    flexShrink: 1,
  },
  headerLeftCol: {
    flex: 1,
    minWidth: 0,
  },
  operatorSubtitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 2,
    marginTop: -4,
    marginBottom: 2,
  },
  detailsGrid: {
    borderTopWidth: 1,
    paddingTop: 8,
    gap: 4,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    paddingVertical: 2,
    gap: 8,
  },
  labelCol: {
    width: 90,
    flexShrink: 0,
  },
  valueCol: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'baseline',
    flexWrap: 'wrap',
    gap: 4,
  },
  tabularNums: {
    fontVariant: ['tabular-nums'],
  },
  attributionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingTop: 2,
    paddingHorizontal: 2,
  },
});
