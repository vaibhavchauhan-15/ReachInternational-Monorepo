import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { EmptyState } from '../../ui/EmptyState';
import { spacingNumeric } from '@reachinternational/design-tokens';
import type { ManagerDashboardDTO } from '@reachinternational/types';
import {
  formatChartHours,
  mapTimeframeEntries,
  pickTimeframeField,
} from '@reachinternational/utils';
import { SectionEyebrow } from '../shared';
import {
  AnalyticsCard,
  AnalyticsGrid,
  AnalyticsGridItem,
  DailyTrendAreaChart,
  CompositionDonutChart,
  DistributionHistogramChart,
  HorizontalRankBarChart,
} from '../charts';

export interface ManagerDashboardCardProps {
  data: ManagerDashboardDTO | null;
}

export const ManagerDashboardCard: React.FC<ManagerDashboardCardProps> = React.memo(({
  data,
}) => {
  const router = useRouter();

  const totalFleet = data?.machineUtilization?.total ?? 0;
  const rentedFleet = data?.machineUtilization?.rented ?? 0;
  const spareFleet = data?.machineUtilization?.spare ?? 0;
  const breakdownFleet = data?.machineUtilization?.breakdown ?? 0;
  const activeAssignments = data?.activeAssignments ?? 0;
  const todayLogs = data?.operationsToday?.totalLogs ?? 0;
  const todayHours = data?.operationsToday?.totalHours ?? 0;
  const totalClients = data?.totalClients ?? 0;
  const analytics = data?.analytics;

  const byTf = analytics?.byTimeframe;
  const monthSlice = byTf?.month;
  const dailyTrend = monthSlice?.dailyTrend ?? analytics?.dailyTrend ?? [];
  const fleetStatus = monthSlice?.fleetStatus ?? analytics?.fleetStatus ?? [];
  const meterAgeHistogram = monthSlice?.meterAgeHistogram ?? analytics?.meterAgeHistogram ?? [];
  const shiftHistogram = monthSlice?.shiftDurationHistogram ?? analytics?.shiftDurationHistogram ?? [];
  const topClients = monthSlice?.topClients ?? analytics?.topClients ?? [];

  const dailyTrendByTf = pickTimeframeField(byTf, 'dailyTrend');
  const fleetByTf = pickTimeframeField(byTf, 'fleetStatus');
  const meterAgeByTf = pickTimeframeField(byTf, 'meterAgeHistogram');
  const shiftHistByTf = pickTimeframeField(byTf, 'shiftDurationHistogram');
  const topClientsByTf = pickTimeframeField(byTf, 'topClients');

  const monthSummary = byTf?.month?.summary;
  const topClientsTotalHours = topClients.reduce((sum, c) => sum + c.value, 0);
  const rentPct = totalFleet > 0 ? Math.round((rentedFleet / totalFleet) * 100) : 0;

  const trendKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: formatChartHours(s.summary.runningHours),
    badges: [
      { label: 'Entries', value: s.summary.logs, tone: 'info' as const, href: '/running-logs' },
      {
        label: 'Overtime',
        value: formatChartHours(s.summary.overtimeHours ?? 0),
        tone: (s.summary.overtimeHours ?? 0) > 0 ? ('warning' as const) : ('neutral' as const),
      },
      { label: 'Active Shifts', value: activeAssignments, tone: 'primary' as const, href: '/operations' },
    ],
  }));

  const fleetKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: `${s.summary.rentPct}%`,
    unit: 'Rented',
    badges: [
      { label: 'Spare', value: s.summary.spareMachines, tone: 'warning' as const },
      { label: 'Available', value: s.summary.availableMachines ?? 0, tone: 'info' as const },
      {
        label: 'Breakdowns',
        value: s.summary.breakdownMachines,
        tone: s.summary.breakdownMachines > 0 ? ('error' as const) : ('success' as const),
      },
    ],
  }));

  const outcomesKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.logs,
    unit: 'Entries',
    badges: [
      {
        label: 'Breakdowns',
        value: s.summary.breakdowns ?? 0,
        tone: (s.summary.breakdowns ?? 0) > 0 ? ('error' as const) : ('success' as const),
      },
      {
        label: 'Overtime',
        value: s.summary.overtimeEntries ?? 0,
        tone: (s.summary.overtimeEntries ?? 0) > 0 ? ('warning' as const) : ('neutral' as const),
      },
      {
        label: 'Standby',
        value: s.summary.standbyEntries ?? 0,
        tone: (s.summary.standbyEntries ?? 0) > 0 ? ('info' as const) : ('neutral' as const),
      },
    ],
  }));

  const clientsKpiByTf = mapTimeframeEntries(byTf, (s) => {
    const sumHours = s.topClients.reduce((acc, c) => acc + c.value, 0);
    return {
      value: formatChartHours(sumHours),
      badges: [
        {
          label: 'Active Clients',
          value: `${s.summary.activeClients}/${s.topClients.length || s.summary.totalClients || totalClients || s.summary.activeClients}`,
          tone: s.summary.activeClients > 0 ? ('info' as const) : ('neutral' as const),
          href: '/clients',
        },
      ],
    };
  });

  const shiftHistKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.shiftCount,
    unit: 'Entries',
  }));

  const meterKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.fleetCount,
    unit: 'Units',
    badges:
      (s.summary.highWearMachines ?? 0) > 0
        ? [{ label: '≥6k h Wear', value: s.summary.highWearMachines ?? 0, tone: 'warning' as const, href: '/machines' }]
        : undefined,
  }));

  const hasNoFleetData = totalFleet === 0 && activeAssignments === 0;

  return (
    <View style={styles.container}>
      {hasNoFleetData && (
        <View style={styles.section}>
          <EmptyState
            variant="empty"
            title="Fleet Directory Empty"
            description="No machinery fleet records found in your fleet roster. Add machines or contact your administrator."
            actionLabel="View Fleet"
            onAction={() => router.push('/machines')}
            compact
          />
        </View>
      )}

      <View style={styles.section}>
        <SectionEyebrow>Fleet Utilization &amp; Production Analytics</SectionEyebrow>
        <AnalyticsGrid>
          <AnalyticsGridItem desktopSpan={7} tabletSpan={2}>
            <AnalyticsCard
              title="Daily Running & Overtime Hours"
              kpiValue={formatChartHours(monthSummary?.runningHours ?? todayHours)}
              href="/running-logs"
              showTimeframeSelector
              kpiByTimeframe={trendKpiByTf}
              badges={[
                { label: 'Entries', value: monthSummary?.logs ?? todayLogs, tone: 'info', href: '/running-logs' },
                {
                  label: 'Overtime',
                  value: formatChartHours(monthSummary?.overtimeHours ?? 0),
                  tone: (monthSummary?.overtimeHours ?? 0) > 0 ? 'warning' : 'neutral',
                },
                { label: 'Active Shifts', value: activeAssignments, tone: 'primary', href: '/operations' },
              ]}
            >
              <DailyTrendAreaChart mode="hours" data={dailyTrend} byTimeframe={dailyTrendByTf} />
            </AnalyticsCard>
          </AnalyticsGridItem>

          <AnalyticsGridItem desktopSpan={5} tabletSpan={2}>
            <AnalyticsCard
              title="Fleet Commercial Utilization"
              kpiValue={`${monthSummary?.rentPct ?? rentPct}%`}
              kpiUnit="Rented"
              href="/machines"
              showTimeframeSelector
              kpiByTimeframe={fleetKpiByTf}
              badges={[
                { label: 'Spare', value: monthSummary?.spareMachines ?? spareFleet, tone: 'warning' },
                { label: 'Available', value: monthSummary?.availableMachines ?? 0, tone: 'info' },
                {
                  label: 'Breakdowns',
                  value: monthSummary?.breakdownMachines ?? breakdownFleet,
                  tone: (monthSummary?.breakdownMachines ?? breakdownFleet) > 0 ? 'error' : 'success',
                },
              ]}
            >
              <CompositionDonutChart
                items={fleetStatus}
                byTimeframe={fleetByTf}
                centerValue={monthSummary?.fleetCount ?? totalFleet}
                centerLabel="FLEET"
              />
            </AnalyticsCard>
          </AnalyticsGridItem>

          <AnalyticsGridItem desktopSpan={6} tabletSpan={1}>
            <AnalyticsCard
              title="Daily Entries & Breakdown Incidents"
              kpiValue={monthSummary?.logs ?? todayLogs}
              kpiUnit="Entries"
              href="/operations"
              showTimeframeSelector
              kpiByTimeframe={outcomesKpiByTf}
              badges={[
                {
                  label: 'Breakdowns',
                  value: monthSummary?.breakdowns ?? breakdownFleet,
                  tone: (monthSummary?.breakdowns ?? breakdownFleet) > 0 ? 'error' : 'success',
                },
                {
                  label: 'Overtime',
                  value: monthSummary?.overtimeEntries ?? 0,
                  tone: (monthSummary?.overtimeEntries ?? 0) > 0 ? 'warning' : 'neutral',
                },
                {
                  label: 'Standby',
                  value: monthSummary?.standbyEntries ?? 0,
                  tone: (monthSummary?.standbyEntries ?? 0) > 0 ? 'info' : 'neutral',
                },
              ]}
            >
              <DailyTrendAreaChart mode="outcomes" data={dailyTrend} byTimeframe={dailyTrendByTf} />
            </AnalyticsCard>
          </AnalyticsGridItem>

          <AnalyticsGridItem desktopSpan={6} tabletSpan={1}>
            <AnalyticsCard
              title="Running Hours by Client Worksite"
              kpiValue={formatChartHours(topClientsTotalHours)}
              href="/clients"
              showTimeframeSelector
              kpiByTimeframe={clientsKpiByTf}
              badges={
                byTf
                  ? [
                      {
                        label: 'Active Clients',
                        value: `${monthSummary?.activeClients ?? topClients.length}/${topClients.length || monthSummary?.totalClients || totalClients || topClients.length}`,
                        tone: (monthSummary?.activeClients ?? topClients.length) > 0 ? 'info' : 'neutral',
                        href: '/clients',
                      },
                    ]
                  : undefined
              }
            >
              <HorizontalRankBarChart
                items={topClients}
                byTimeframe={topClientsByTf}
                unit="h"
                secondaryLabel="machines"
                scrollAriaLabel="Running hours by client worksite"
              />
            </AnalyticsCard>
          </AnalyticsGridItem>

          <AnalyticsGridItem desktopSpan={6} tabletSpan={1}>
            <AnalyticsCard
              title="Operating Hours per Shift"
              kpiValue={monthSummary?.shiftCount ?? activeAssignments}
              kpiUnit="Entries"
              href="/operations"
              showTimeframeSelector
              kpiByTimeframe={shiftHistKpiByTf}
            >
              <DistributionHistogramChart
                bins={shiftHistogram}
                byTimeframe={shiftHistByTf}
                unitLabel="entries"
              />
            </AnalyticsCard>
          </AnalyticsGridItem>

          <AnalyticsGridItem desktopSpan={6} tabletSpan={1}>
            <AnalyticsCard
              title="Machine Hour-Meter Wear Distribution"
              kpiValue={monthSummary?.fleetCount ?? totalFleet}
              kpiUnit="Units"
              href="/machines"
              showTimeframeSelector
              kpiByTimeframe={meterKpiByTf}
              badges={
                (monthSummary?.highWearMachines ?? 0) > 0
                  ? [{ label: '≥6k h Wear', value: monthSummary?.highWearMachines ?? 0, tone: 'warning', href: '/machines' }]
                  : undefined
              }
            >
              <DistributionHistogramChart
                bins={meterAgeHistogram}
                byTimeframe={meterAgeByTf}
                unitLabel="machines"
              />
            </AnalyticsCard>
          </AnalyticsGridItem>
        </AnalyticsGrid>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    gap: spacingNumeric.md,
  },
  section: {
    marginBottom: spacingNumeric.xs,
  },
});
