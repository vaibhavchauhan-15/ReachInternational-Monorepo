import React from 'react';
import { Platform, View, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { useThemeColors } from '../../ui/ThemeProvider';
import { Text } from '../../ui/Text';
import { Card } from '../../ui/Card';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { EmptyState } from '../../ui/EmptyState';
import { Skeleton } from '../../ui/Skeleton';
import { spacingNumeric, radiusNumeric } from '@reachinternational/design-tokens';
import type { OperatorDashboardDTO } from '@reachinternational/types';
import { SectionEyebrow } from '../shared';
import {
  AnalyticsCard,
  AnalyticsGrid,
  AnalyticsGridItem,
  DailyTrendAreaChart,
  CompositionDonutChart,
  DistributionHistogramChart,
  CoverageRadialGauge,
} from '../charts';
import {
  Gauge,
  Clock,
  ArrowRight,
  Timer,
  Moon,
} from '../../ui/icon';
import { withAlpha } from '../../../lib/theming/tone';
import {
  formatChartHours,
  formatTo12Hour,
  getShiftDisplayTitle,
  mapTimeframeEntries,
  pickTimeframeField,
} from '@reachinternational/utils';
import { toHref } from '../../../lib/routing/dashboardRoutes';
import { useDashboardBreakpoints } from '../../../lib/hooks/useDashboardBreakpoints';

export interface OperatorDashboardCardProps {
  data: OperatorDashboardDTO | null;
  isLoading?: boolean;
}

export const OperatorDashboardCard: React.FC<OperatorDashboardCardProps> = React.memo(({
  data,
  isLoading = false,
}) => {
  const colors = useThemeColors();
  const router = useRouter();
  const { isMobile } = useDashboardBreakpoints();
  const isTabletOrDesktop = !isMobile;

  const isSubmitted = data?.today?.entryStatus === 'submitted';
  const isPartial = data?.today?.entryStatus === 'partial';
  const submittedCount = data?.today?.submittedCount ?? 0;
  const hasShifts = Boolean(data?.assigned_shifts && data.assigned_shifts.length > 0);
  const totalAssignedCount =
    data?.today?.totalAssignedCount ?? (data?.assigned_shifts ? data.assigned_shifts.length : 0);
  const totalRunningHoursToday = data?.today?.totalRunningHoursToday ?? 0;
  const lastHmr = data?.today?.lastHmr ?? null;
  const hasMachine = data?.hasMachine ?? Boolean(data?.machine);
  const hasClient = data?.hasClient ?? Boolean(data?.client);
  const hasNoAssignments = !isLoading && !hasShifts && !hasMachine && !hasClient;

  const analytics = data?.analytics;
  const byTf = analytics?.byTimeframe;
  const monthSlice = byTf?.month;
  const dailyTrend = monthSlice?.dailyTrend ?? analytics?.dailyTrend ?? [];
  const shiftHistogram = monthSlice?.shiftDurationHistogram ?? analytics?.shiftDurationHistogram ?? [];
  const shiftMix = monthSlice?.shiftMix ?? analytics?.shiftMix ?? [];
  const pending7d = monthSlice?.summary?.pending7d ?? analytics?.pending7d ?? 0;
  const total30dHours = dailyTrend.reduce((sum, d) => sum + d.runningHours, 0);

  const dailyTrendByTf = pickTimeframeField(byTf, 'dailyTrend');
  const shiftHistByTf = pickTimeframeField(byTf, 'shiftDurationHistogram');
  const shiftMixByTf = pickTimeframeField(byTf, 'shiftMix');

  const coverageGaugeByTf = mapTimeframeEntries(byTf, (s, tf, meta) => ({
    completed: s.coverage.submitted,
    total: s.coverage.total,
    label:
      tf === '1d'
        ? s.coverage.pending === 0 && s.coverage.total > 0
          ? 'All Shifts Logged'
          : 'Shifts Remaining'
        : `${s.coverage.submitted} Shift Logs (${meta.shortLabel})`,
    sublabel:
      tf === '1d'
        ? `${s.coverage.submitted} of ${s.coverage.total} assigned shift(s) recorded`
        : tf === 'week'
        ? `${s.coverage.pending} pending in 7-day rolling window · ${s.coverage.runningHours.toFixed(1)}h logged`
        : `${s.coverage.runningHours.toFixed(1)}h total running hours in ${meta.description.toLowerCase()}`,
    tone:
      s.coverage.total > 0 && s.coverage.submitted >= s.coverage.total
        ? ('success' as const)
        : s.coverage.submitted > 0
        ? ('warning' as const)
        : ('primary' as const),
  }));

  const trendKpiByTf = mapTimeframeEntries(byTf, (s) => {
    const normalH = s.summary.normalHours ?? Math.max(s.summary.runningHours - (s.summary.overtimeHours ?? 0), 0);
    const otH = s.summary.overtimeHours ?? 0;
    const daysLogged = s.summary.daysLogged ?? 0;
    return {
      value: formatChartHours(s.summary.runningHours),
      badges: [
        { label: 'Normal', value: formatChartHours(normalH), tone: 'success' as const },
        { label: 'Overtime', value: formatChartHours(otH), tone: otH > 0 ? ('info' as const) : ('neutral' as const) },
        { label: 'Days Logged', value: daysLogged, tone: 'primary' as const, href: '/attendance' },
      ],
    };
  });

  const coverageKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: formatChartHours(s.coverage.runningHours),
    badges: [
      { label: 'Logged', value: `${s.coverage.submitted}/${s.coverage.total}`, tone: 'success' as const },
      {
        label: 'Pending (7d)',
        value: s.summary.pending7d ?? pending7d,
        tone: (s.summary.pending7d ?? pending7d) > 0 ? ('warning' as const) : ('success' as const),
        href: '/operations',
      },
      ...(lastHmr != null
        ? [{ label: 'Last HMR', value: `${lastHmr.toFixed(1)} h`, tone: 'neutral' as const }]
        : []),
    ],
  }));

  const outcomesKpiByTf = mapTimeframeEntries(byTf, (s) => {
    const bd = s.summary.breakdowns ?? 0;
    const sb = s.summary.standbyEntries ?? 0;
    return {
      value: s.summary.logs,
      unit: 'Entries',
      badges: [
        { label: 'Breakdowns', value: bd, tone: bd > 0 ? ('error' as const) : ('success' as const) },
        { label: 'Standby', value: sb, tone: sb > 0 ? ('warning' as const) : ('neutral' as const) },
      ],
    };
  });

  const shiftMixKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.logs,
    unit: 'Shifts',
  }));

  const histKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.shiftCount,
    unit: 'Entries',
  }));

  const monthSummary = byTf?.month?.summary;
  const daySummary = byTf?.['1d']?.summary;

  const handleNavigate = (route: string) => {
    router.push(toHref(route));
  };

  return (
    <View style={styles.container}>
      {/* 1. Today's Assigned Shifts (Single Unified Card) */}
      <View style={styles.section}>
        <SectionEyebrow>Today&apos;s Assigned Shifts ({submittedCount}/{totalAssignedCount})</SectionEyebrow>
        <Card
          testID="operator-shift-overview-card"
          className={Platform.OS === 'web' ? 'rounded-2xl border border-border bg-card' : undefined}
          style={[
            styles.unifiedCard,
            {
              borderColor: colors.hairline,
              backgroundColor: colors.canvasElevated,
            },
          ]}
        >
          {isLoading && !data ? (
            <View style={isTabletOrDesktop ? styles.shiftRowTablet : styles.shiftRowMobile}>
              <View style={styles.shiftRowInfo}>
                <View style={styles.shiftBadgeRow}>
                  <Skeleton width={68} height={22} borderRadius={radiusNumeric.sm} />
                  <Skeleton width={90} height={22} borderRadius={9999} />
                </View>
                <Skeleton width={170} height={14} borderRadius={radiusNumeric.xs} />
              </View>
              <Skeleton
                width={isTabletOrDesktop ? 132 : '100%'}
                height={44}
                borderRadius={radiusNumeric.md}
              />
            </View>
          ) : hasShifts ? (
            <>
              {(data?.assigned_shifts || []).map((s, index) => {
                const isLogged = s.is_logged_today;
                const shiftCodeName = getShiftDisplayTitle(s);
                const hasTiming = Boolean(s.start_time && s.end_time);
                const shiftQuery = s.code ? `&shift=${encodeURIComponent(s.code)}` : '';
                const displayStartTime = formatTo12Hour(s.start_time) || s.start_time || '';
                const displayEndTime = formatTo12Hour(s.end_time) || s.end_time || '';
                const timingLabel = hasTiming
                  ? `${displayStartTime} – ${displayEndTime}`
                  : 'Flexible timing';

                return (
                  <View
                    key={`${s.code ?? 'variable'}-${index}`}
                    style={[
                      isTabletOrDesktop ? styles.shiftRowTablet : styles.shiftRowMobile,
                      index > 0
                        ? {
                            borderTopWidth: 1,
                            borderTopColor: colors.hairline,
                          }
                        : undefined,
                      isLogged
                        ? {
                            backgroundColor: withAlpha(colors.success, 0.06),
                          }
                        : undefined,
                    ]}
                  >
                    <View style={isTabletOrDesktop ? styles.shiftRowInfoTablet : styles.shiftRowInfo}>
                      <View
                        style={
                          isMobile ? styles.shiftBadgeRowMobile : styles.shiftBadgeRow
                        }
                      >
                        <Badge
                          variant="neutral"
                          shape="rounded"
                          label={shiftCodeName}
                        />
                        <Badge
                          variant={isLogged ? 'success' : 'warning'}
                          label={isLogged ? 'Logged' : 'Ready to Log'}
                        />
                      </View>

                      <View style={styles.shiftMetaInlineRow}>
                        <View style={styles.metaChip}>
                          <Clock size={12} color={colors.mute} />
                          <Text
                            variant="mono"
                            style={{ color: colors.ink }}
                          >
                            {timingLabel}
                          </Text>
                          {hasTiming && s.crosses_midnight && (
                            <Moon size={12} color={colors.mute} />
                          )}
                        </View>

                        {isLogged && (
                          <View style={styles.metaChip}>
                            <Timer size={12} color={colors.mute} />
                            <Text variant="caption" style={{ color: colors.mute }}>
                              RT
                            </Text>
                            <Text
                              variant="mono"
                              style={{ color: colors.successDeep }}
                            >
                              {s.running_hours_today != null
                                ? `${Number(s.running_hours_today.toFixed(1))}h`
                                : '0h'}
                            </Text>
                          </View>
                        )}

                        {isLogged && s.end_meter_today != null && (
                          <View style={styles.metaChip}>
                            <Gauge size={12} color={colors.mute} />
                            <Text variant="caption" style={{ color: colors.mute }}>
                              End
                            </Text>
                            <Text
                              variant="mono"
                              style={{ color: colors.successDeep }}
                            >
                              {s.end_meter_today.toFixed(1)} hrs
                            </Text>
                          </View>
                        )}
                      </View>
                    </View>

                    <View style={isMobile ? styles.shiftActionFull : styles.shiftActionInline}>
                      {isLogged ? (
                        <Button
                          variant="outline"
                          size="default"
                          fullWidth={isMobile}
                          onPress={() =>
                            handleNavigate(`/operations?tab=history${shiftQuery}`)
                          }
                          label="View Shift Log"
                          rightIcon={<ArrowRight size={14} color={colors.link} />}
                        />
                      ) : (
                        <Button
                          variant="default"
                          size="default"
                          fullWidth={isMobile}
                          onPress={() =>
                            handleNavigate(`/operations?tab=entry${shiftQuery}`)
                          }
                          label={`Log ${shiftCodeName}`}
                          rightIcon={<ArrowRight size={15} color={colors.onPrimary} />}
                        />
                      )}
                    </View>
                  </View>
                );
              })}
            </>
          ) : hasNoAssignments ? (
            <View style={styles.emptyBand}>
              <EmptyState
                variant="empty"
                title="No Shifts or Equipment Assigned"
                description="You do not have a pre-assigned machine or shift for today. You can select an operated machine from your worksite directly on the Operations screen."
                actionLabel="Enter Daily Shift Log"
                onAction={() => handleNavigate('/operations?tab=entry')}
                compact
              />
            </View>
          ) : (
            <View style={isTabletOrDesktop ? styles.shiftRowTablet : styles.shiftRowMobile}>
              <View style={isTabletOrDesktop ? styles.shiftRowInfoTablet : styles.shiftRowInfo}>
                <Text
                  variant="subheading"
                  weight="semibold"
                  style={{ color: colors.ink }}
                >
                  {totalAssignedCount === 0 ? 'No Shifts Assigned' : 'No Shift Schedule'}
                </Text>
                <Text
                  variant="caption"
                  style={{ color: colors.mute }}
                >
                  No shift schedule registered for today.
                </Text>
              </View>
              <View style={isMobile ? styles.shiftActionFull : styles.shiftActionInline}>
                <Button
                  variant="default"
                  size="default"
                  fullWidth={isMobile}
                  onPress={() => handleNavigate('/operations?tab=entry')}
                  label="Enter Daily Shift Log"
                  rightIcon={<ArrowRight size={15} color={colors.onPrimary} />}
                />
              </View>
            </View>
          )}
        </Card>
      </View>

      {/* 3. Personal Shift, Hours & Attendance Analytics (1D / Week / Month / Year) */}
      {isLoading && !data ? (
        <View style={styles.section}>
          <SectionEyebrow>My Shift &amp; Attendance Analytics</SectionEyebrow>
          <AnalyticsGrid>
            <AnalyticsGridItem desktopSpan={7} tabletSpan={2}>
              <Skeleton width="100%" height={224} borderRadius={radiusNumeric.md} />
            </AnalyticsGridItem>
            <AnalyticsGridItem desktopSpan={5} tabletSpan={1}>
              <Skeleton width="100%" height={224} borderRadius={radiusNumeric.md} />
            </AnalyticsGridItem>
            <AnalyticsGridItem desktopSpan={4} tabletSpan={1}>
              <Skeleton width="100%" height={224} borderRadius={radiusNumeric.md} />
            </AnalyticsGridItem>
            <AnalyticsGridItem desktopSpan={4} tabletSpan={1}>
              <Skeleton width="100%" height={224} borderRadius={radiusNumeric.md} />
            </AnalyticsGridItem>
            <AnalyticsGridItem desktopSpan={4} tabletSpan={1}>
              <Skeleton width="100%" height={224} borderRadius={radiusNumeric.md} />
            </AnalyticsGridItem>
          </AnalyticsGrid>
        </View>
      ) : (
        <View style={styles.section}>
          <SectionEyebrow>My Shift &amp; Attendance Analytics</SectionEyebrow>
          <AnalyticsGrid>
            <AnalyticsGridItem desktopSpan={7} tabletSpan={2}>
              <AnalyticsCard
                title="My Running & Overtime Hours"
                kpiValue={formatChartHours(monthSummary?.runningHours ?? total30dHours)}
                href="/attendance"
                showTimeframeSelector
                kpiByTimeframe={trendKpiByTf}
                badges={[
                  {
                    label: 'Normal',
                    value: formatChartHours(
                      monthSummary?.normalHours ??
                        Math.max((monthSummary?.runningHours ?? total30dHours) - (monthSummary?.overtimeHours ?? 0), 0)
                    ),
                    tone: 'success',
                  },
                  {
                    label: 'Overtime',
                    value: formatChartHours(monthSummary?.overtimeHours ?? 0),
                    tone: (monthSummary?.overtimeHours ?? 0) > 0 ? 'info' : 'neutral',
                  },
                  {
                    label: 'Days Logged',
                    value: monthSummary?.daysLogged ?? 0,
                    tone: 'primary',
                    href: '/attendance',
                  },
                ]}
              >
                <DailyTrendAreaChart
                  mode="hours"
                  data={dailyTrend}
                  byTimeframe={dailyTrendByTf}
                  height={160}
                />
              </AnalyticsCard>
            </AnalyticsGridItem>

            <AnalyticsGridItem desktopSpan={5} tabletSpan={1}>
              <AnalyticsCard
                title="Shift Coverage & 7-Day Window"
                kpiValue={formatChartHours(daySummary?.runningHours ?? totalRunningHoursToday)}
                href="/operations"
                defaultTimeframe="1d"
                showTimeframeSelector
                kpiByTimeframe={coverageKpiByTf}
                badges={[
                  { label: 'Logged', value: `${submittedCount}/${totalAssignedCount}`, tone: 'success' },
                  {
                    label: 'Pending (7d)',
                    value: pending7d,
                    tone: pending7d > 0 ? 'warning' : 'success',
                    href: '/operations',
                  },
                  ...(lastHmr != null
                    ? [{ label: 'Last HMR', value: `${lastHmr.toFixed(1)} h`, tone: 'neutral' as const }]
                    : []),
                ]}
              >
                <CoverageRadialGauge
                  completed={submittedCount}
                  total={totalAssignedCount}
                  byTimeframe={coverageGaugeByTf}
                  label={isSubmitted ? 'All Shifts Logged' : 'Shifts Remaining'}
                  sublabel={`${submittedCount} of ${totalAssignedCount} assigned shift(s) recorded`}
                  tone={isSubmitted ? 'success' : isPartial ? 'warning' : 'primary'}
                />
              </AnalyticsCard>
            </AnalyticsGridItem>

            <AnalyticsGridItem desktopSpan={4} tabletSpan={1}>
              <AnalyticsCard
                title="My Entries & Breakdown Incidents"
                kpiValue={monthSummary?.logs ?? 0}
                kpiUnit="Entries"
                href="/operations?tab=history"
                showTimeframeSelector
                kpiByTimeframe={outcomesKpiByTf}
                badges={[
                  {
                    label: 'Breakdowns',
                    value: monthSummary?.breakdowns ?? 0,
                    tone: (monthSummary?.breakdowns ?? 0) > 0 ? 'error' : 'success',
                  },
                  {
                    label: 'Standby',
                    value: monthSummary?.standbyEntries ?? 0,
                    tone: (monthSummary?.standbyEntries ?? 0) > 0 ? 'warning' : 'neutral',
                  },
                ]}
              >
                <DailyTrendAreaChart
                  mode="outcomes"
                  data={dailyTrend}
                  byTimeframe={dailyTrendByTf}
                />
              </AnalyticsCard>
            </AnalyticsGridItem>

            <AnalyticsGridItem desktopSpan={4} tabletSpan={1}>
              <AnalyticsCard
                title="My Attendance & Shift Mix"
                kpiValue={monthSummary?.logs ?? 0}
                kpiUnit="Shifts"
                href="/attendance"
                showTimeframeSelector
                kpiByTimeframe={shiftMixKpiByTf}
              >
                <CompositionDonutChart
                  items={shiftMix}
                  byTimeframe={shiftMixByTf}
                  centerValue={monthSummary?.logs ?? 0}
                  centerLabel="SHIFTS"
                />
              </AnalyticsCard>
            </AnalyticsGridItem>

            <AnalyticsGridItem desktopSpan={4} tabletSpan={1}>
              <AnalyticsCard
                title="Operating Hours per Shift"
                kpiValue={monthSummary?.shiftCount ?? 0}
                kpiUnit="Entries"
                href="/operations?tab=history"
                showTimeframeSelector
                kpiByTimeframe={histKpiByTf}
              >
                <DistributionHistogramChart
                  bins={shiftHistogram}
                  byTimeframe={shiftHistByTf}
                  unitLabel="entries"
                />
              </AnalyticsCard>
            </AnalyticsGridItem>
          </AnalyticsGrid>
        </View>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    gap: spacingNumeric.md,
  },
  section: {
    marginBottom: 0,
  },
  unifiedCard: {
    padding: 0,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    overflow: 'hidden',
  },
  shiftRowMobile: {
    padding: spacingNumeric.md,
    flexDirection: 'column',
    gap: spacingNumeric.sm,
  },
  shiftRowTablet: {
    paddingHorizontal: spacingNumeric.md + 2,
    paddingVertical: spacingNumeric.sm + 4,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacingNumeric.md,
  },
  shiftRowInfo: {
    gap: spacingNumeric.xs,
    minWidth: 0,
  },
  shiftRowInfoTablet: {
    flex: 1,
    minWidth: 0,
    gap: spacingNumeric.xs,
  },
  shiftBadgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacingNumeric.xs,
  },
  shiftBadgeRowMobile: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacingNumeric.xs,
  },
  shiftMetaInlineRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: spacingNumeric.md,
    rowGap: 6,
  },
  metaChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  shiftActionFull: {
    width: '100%',
  },
  shiftActionInline: {
    flexShrink: 0,
  },
  emptyBand: {
    padding: spacingNumeric.md,
  },
});
