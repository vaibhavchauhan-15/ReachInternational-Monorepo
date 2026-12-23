import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { EmptyState } from '../../ui/EmptyState';
import { spacingNumeric } from '@reachinternational/design-tokens';
import type { SupervisorDashboardDTO } from '@reachinternational/types';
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
  CoverageRadialGauge,
} from '../charts';

export interface SupervisorDashboardCardProps {
  data: SupervisorDashboardDTO | null;
}

export const SupervisorDashboardCard: React.FC<SupervisorDashboardCardProps> = React.memo(({
  data,
}) => {
  const router = useRouter();

  const submitted = data?.todayLogs?.submitted ?? 0;
  const pending = data?.todayLogs?.pending ?? 0;
  const assignedMachines = data?.assignedMachines ?? 0;
  const assignedOperators = data?.assignedOperators ?? 0;
  const agedPending = data?.agedPending ?? 0;
  const breakdowns = data?.breakdowns ?? 0;
  const overtimeEntries = data?.overtimeEntries ?? 0;
  const analytics = data?.analytics;

  const byTf = analytics?.byTimeframe;
  const monthSlice = byTf?.month;
  const dailyTrend = monthSlice?.dailyTrend ?? analytics?.dailyTrend ?? [];
  const shiftHistogram = monthSlice?.shiftDurationHistogram ?? analytics?.shiftDurationHistogram ?? [];
  const topMachines = monthSlice?.topMachines ?? analytics?.topMachines ?? [];
  const fleetStatus = monthSlice?.fleetStatus ?? analytics?.fleetStatus ?? [];
  const topOperators = monthSlice?.topOperators ?? analytics?.topOperators ?? [];

  const dailyTrendByTf = pickTimeframeField(byTf, 'dailyTrend');
  const shiftHistByTf = pickTimeframeField(byTf, 'shiftDurationHistogram');
  const topMachinesByTf = pickTimeframeField(byTf, 'topMachines');
  const fleetByTf = pickTimeframeField(byTf, 'fleetStatus');
  const topOpsByTf = pickTimeframeField(byTf, 'topOperators');

  const monthSummary = byTf?.month?.summary;
  const daySummary = byTf?.['1d']?.summary;
  const topMachinesTotalHours = topMachines.reduce((sum, m) => sum + m.value, 0);

  const logsKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.logs,
    unit: 'Entries',
    badges: [
      { label: 'Active Ops', value: assignedOperators, tone: 'info' as const, href: '/users' },
      {
        label: 'Breakdowns',
        value: s.summary.breakdowns,
        tone: s.summary.breakdowns > 0 ? ('error' as const) : ('success' as const),
      },
      {
        label: 'Overtime',
        value: s.summary.overtimeEntries,
        tone: s.summary.overtimeEntries > 0 ? ('warning' as const) : ('neutral' as const),
      },
      {
        label: 'Assisted',
        value: s.summary.assistedEntries ?? 0,
        tone: (s.summary.assistedEntries ?? 0) > 0 ? ('primary' as const) : ('neutral' as const),
      },
    ],
  }));

  const complianceGaugeByTf = mapTimeframeEntries(byTf, (s, _tf, meta) => ({
    completed: s.summary.submitted,
    total: s.summary.totalOperators ?? assignedOperators,
    label:
      s.summary.pending > 0
        ? `${s.summary.pending} Operator(s) Inactive (${meta.shortLabel})`
        : `100% Active (${meta.shortLabel})`,
    sublabel: `Monitoring ${assignedMachines} machine(s) and ${s.summary.totalOperators ?? assignedOperators} field operator(s).`,
    tone: s.summary.pending > 0 ? ('warning' as const) : ('success' as const),
  }));

  const complianceKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: `${s.summary.submitted}/${s.summary.totalOperators ?? assignedOperators}`,
    unit: 'Ops',
    badges: [
      {
        label: 'Pending',
        value: s.summary.pending,
        tone: s.summary.pending > 0 ? ('warning' as const) : ('success' as const),
      },
      {
        label: 'Conflicts',
        value: s.summary.conflicts ?? 0,
        tone: (s.summary.conflicts ?? 0) > 0 ? ('error' as const) : ('neutral' as const),
      },
      {
        label: 'Aged ≥3d',
        value: s.summary.agedPending ?? agedPending,
        tone: (s.summary.agedPending ?? agedPending) > 0 ? ('error' as const) : ('success' as const),
      },
    ],
  }));

  const fleetKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.fleetCount ?? assignedMachines,
    unit: 'Active',
  }));

  const machinesKpiByTf = mapTimeframeEntries(byTf, (s) => {
    const sumHours = s.topMachines.reduce((acc, m) => acc + m.value, 0);
    return {
      value: formatChartHours(sumHours),
      badges: [
        {
          label: 'Active Units',
          value: `${s.summary.activeMachines}/${s.topMachines.length || assignedMachines}`,
          tone: s.summary.activeMachines > 0 ? ('info' as const) : ('neutral' as const),
          href: '/machines',
        },
      ],
    };
  });

  const opsKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.activeOperatorsCount ?? assignedOperators,
    unit: 'Active',
  }));

  const histKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.shiftCount,
    unit: 'Entries',
  }));

  const hasNoSupervisedFleet = assignedMachines === 0 && assignedOperators === 0;

  return (
    <View style={styles.container}>
      {hasNoSupervisedFleet && (
        <View style={styles.section}>
          <EmptyState
            variant="empty"
            title="No Supervised Fleet or Team Assigned"
            description="You have not been assigned any machinery or field operators yet. Please contact your operations manager to configure your site fleet."
            actionLabel="View Fleet"
            onAction={() => router.push('/machines')}
            compact
          />
        </View>
      )}

      <View style={styles.section}>
        <SectionEyebrow>Supervised Fleet &amp; Team Analytics</SectionEyebrow>
        <AnalyticsGrid>
          <AnalyticsGridItem desktopSpan={7} tabletSpan={2}>
            <AnalyticsCard
              title="Team Entries & Breakdown Incidents"
              kpiValue={monthSummary?.logs ?? 0}
              kpiUnit="Entries"
              href="/operations"
              showTimeframeSelector
              kpiByTimeframe={logsKpiByTf}
              badges={[
                { label: 'Active Ops', value: assignedOperators, tone: 'info', href: '/users' },
                {
                  label: 'Breakdowns',
                  value: monthSummary?.breakdowns ?? breakdowns,
                  tone: (monthSummary?.breakdowns ?? breakdowns) > 0 ? 'error' : 'success',
                },
                {
                  label: 'Overtime',
                  value: monthSummary?.overtimeEntries ?? overtimeEntries,
                  tone: (monthSummary?.overtimeEntries ?? overtimeEntries) > 0 ? 'warning' : 'neutral',
                },
                {
                  label: 'Assisted',
                  value: monthSummary?.assistedEntries ?? 0,
                  tone: (monthSummary?.assistedEntries ?? 0) > 0 ? 'primary' : 'neutral',
                },
              ]}
            >
              <DailyTrendAreaChart mode="outcomes" data={dailyTrend} byTimeframe={dailyTrendByTf} />
            </AnalyticsCard>
          </AnalyticsGridItem>

          <AnalyticsGridItem desktopSpan={5} tabletSpan={2}>
            <AnalyticsCard
              title="Team Log Compliance"
              kpiValue={`${submitted}/${assignedOperators}`}
              kpiUnit="Ops"
              href="/operations"
              defaultTimeframe="1d"
              showTimeframeSelector
              kpiByTimeframe={complianceKpiByTf}
              badges={[
                { label: 'Pending', value: pending, tone: pending > 0 ? 'warning' : 'success' },
                {
                  label: 'Conflicts',
                  value: daySummary?.conflicts ?? 0,
                  tone: (daySummary?.conflicts ?? 0) > 0 ? 'error' : 'neutral',
                },
                {
                  label: 'Aged ≥3d',
                  value: daySummary?.agedPending ?? agedPending,
                  tone: (daySummary?.agedPending ?? agedPending) > 0 ? 'error' : 'success',
                },
              ]}
            >
              <CoverageRadialGauge
                completed={submitted}
                total={assignedOperators}
                byTimeframe={complianceGaugeByTf}
                label={pending > 0 ? `${pending} Operator Logs Pending` : '100% Logs Submitted'}
                sublabel={`Monitoring ${assignedMachines} machine(s) and ${assignedOperators} field operator(s).`}
                tone={pending > 0 ? 'warning' : 'success'}
              />
            </AnalyticsCard>
          </AnalyticsGridItem>

          <AnalyticsGridItem desktopSpan={6} tabletSpan={1}>
            <AnalyticsCard
              title="Supervised Fleet Health"
              kpiValue={monthSummary?.fleetCount ?? assignedMachines}
              kpiUnit="Active"
              href="/machines"
              showTimeframeSelector
              kpiByTimeframe={fleetKpiByTf}
            >
              <CompositionDonutChart
                items={fleetStatus}
                byTimeframe={fleetByTf}
                centerValue={monthSummary?.fleetCount ?? assignedMachines}
                centerLabel="MACHINES"
              />
            </AnalyticsCard>
          </AnalyticsGridItem>

          <AnalyticsGridItem desktopSpan={6} tabletSpan={1}>
            <AnalyticsCard
              title="Supervised Machines by Running Hours"
              kpiValue={formatChartHours(topMachinesTotalHours)}
              href="/machines"
              showTimeframeSelector
              kpiByTimeframe={machinesKpiByTf}
              badges={[
                {
                  label: 'Active Units',
                  value: `${monthSummary?.activeMachines ?? assignedMachines}/${topMachines.length || assignedMachines}`,
                  tone: (monthSummary?.activeMachines ?? assignedMachines) > 0 ? 'info' : 'neutral',
                  href: '/machines',
                },
              ]}
            >
              <HorizontalRankBarChart
                items={topMachines}
                byTimeframe={topMachinesByTf}
                unit="h"
                secondaryLabel="entries"
                scrollAriaLabel="Supervised machines by running hours"
              />
            </AnalyticsCard>
          </AnalyticsGridItem>

          <AnalyticsGridItem desktopSpan={6} tabletSpan={1}>
            <AnalyticsCard
              title="Top Team Operators by Hours"
              kpiValue={monthSummary?.activeOperatorsCount ?? assignedOperators}
              kpiUnit="Active"
              href="/attendance"
              showTimeframeSelector
              kpiByTimeframe={opsKpiByTf}
            >
              <HorizontalRankBarChart
                items={topOperators}
                byTimeframe={topOpsByTf}
                unit="h"
                secondaryLabel="shifts"
                scrollAriaLabel="Top team operators by hours"
              />
            </AnalyticsCard>
          </AnalyticsGridItem>

          <AnalyticsGridItem desktopSpan={6} tabletSpan={1}>
            <AnalyticsCard
              title="Team Operating Hours per Shift"
              kpiValue={monthSummary?.shiftCount ?? 0}
              kpiUnit="Entries"
              href="/running-logs"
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
