import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { EmptyState } from '../../ui/EmptyState';
import { spacingNumeric } from '@reachinternational/design-tokens';
import type { AdminDashboardDTO } from '@reachinternational/types';
import { formatChartHours, mapTimeframeEntries, pickTimeframeField } from '@reachinternational/utils';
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

export interface AdminDashboardCardProps {
  data: AdminDashboardDTO | null;
}

export const AdminDashboardCard: React.FC<AdminDashboardCardProps> = React.memo(({ data }) => {
  const router = useRouter();

  const totalMachines = data?.totalMachines ?? 0;
  const activeUsers = data?.activeUsers ?? 0;
  const totalClients = data?.totalClients ?? 0;
  const activeAssignments = data?.activeAssignments ?? 0;
  const todayLogs = data?.todayLogs ?? 0;
  const breakdowns = data?.operationalKpis?.breakdowns ?? 0;
  const overtimeEntries = data?.operationalKpis?.overtimeEntries ?? 0;
  const analytics = data?.analytics;

  const byTf = analytics?.byTimeframe;
  const monthSlice = byTf?.month;
  const dailyTrend = monthSlice?.dailyTrend ?? analytics?.dailyTrend ?? [];
  const fleetStatus = monthSlice?.fleetStatus ?? analytics?.fleetStatus ?? [];
  const shiftHistogram = monthSlice?.shiftDurationHistogram ?? analytics?.shiftDurationHistogram ?? [];
  const topClients = monthSlice?.topClients ?? analytics?.topClients ?? [];
  const roleDistribution = monthSlice?.roleDistribution ?? analytics?.roleDistribution ?? [];
  const approvalsBreakdown = monthSlice?.approvalsBreakdown ?? analytics?.approvalsBreakdown ?? [];

  const dailyTrendByTf = pickTimeframeField(byTf, 'dailyTrend');
  const fleetByTf = pickTimeframeField(byTf, 'fleetStatus');
  const shiftHistByTf = pickTimeframeField(byTf, 'shiftDurationHistogram');
  const topClientsByTf = pickTimeframeField(byTf, 'topClients');
  const rolesByTf = pickTimeframeField(byTf, 'roleDistribution');
  const approvalsByTf = pickTimeframeField(byTf, 'approvalsBreakdown');

  const monthSummary = byTf?.month?.summary;
  const topClientsTotalHours = topClients.reduce((sum, c) => sum + c.value, 0);

  const logsKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.logs,
    unit: 'Entries',
    badges: [
      { label: 'Active Shifts', value: activeAssignments, tone: 'info' as const, href: '/operations' },
      { label: 'Breakdowns', value: s.summary.breakdowns, tone: s.summary.breakdowns > 0 ? ('error' as const) : ('success' as const) },
      { label: 'Overtime', value: s.summary.overtimeEntries, tone: s.summary.overtimeEntries > 0 ? ('warning' as const) : ('neutral' as const) },
    ],
  }));

  const fleetKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.fleetCount,
    unit: 'Active',
  }));

  const shiftHistKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.shiftCount,
    unit: 'Entries',
  }));

  const clientsKpiByTf = mapTimeframeEntries(byTf, (s) => {
    const sumHours = s.topClients.reduce((acc, c) => acc + c.value, 0);
    return {
      value: formatChartHours(sumHours),
      badges: [
        {
          label: 'Active Clients',
          value: `${s.summary.activeClients}/${s.topClients.length}`,
          tone: s.summary.activeClients > 0 ? ('info' as const) : ('neutral' as const),
          href: '/clients',
        },
      ],
    };
  });

  const usersKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.usersCount,
    unit: 'Active',
  }));

  const approvalsKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.approvalsTotal ?? 0,
    unit: 'Requests',
    badges: [
      {
        label: 'Pending',
        value: s.summary.pendingApprovals ?? 0,
        tone: (s.summary.pendingApprovals ?? 0) > 0 ? ('warning' as const) : ('success' as const),
        href: '/approvals',
      },
      { label: 'Docs', value: s.summary.docApprovals ?? 0, tone: 'info' as const },
      { label: 'Registrations', value: s.summary.registrationApprovals ?? 0, tone: 'primary' as const },
      { label: 'Conflicts', value: s.summary.conflictApprovals ?? 0, tone: 'neutral' as const },
    ],
  }));

  const hasNoOrgData = totalMachines === 0 && activeUsers === 0 && totalClients === 0;

  return (
    <View style={styles.container}>
      {hasNoOrgData && (
        <View style={styles.section}>
          <EmptyState
            variant="empty"
            title="Organization Fleet & Users Empty"
            description="Platform setup in progress. Start by adding equipment or inviting team members."
            actionLabel="Manage Personnel"
            onAction={() => router.push('/users')}
            compact
          />
        </View>
      )}

      <View style={styles.section}>
        <SectionEyebrow>Fleet, Personnel &amp; Approvals Analytics</SectionEyebrow>
        <AnalyticsGrid>
          <AnalyticsGridItem desktopSpan={7} tabletSpan={2}>
            <AnalyticsCard
              title="Daily Entries & Breakdown Incidents"
              kpiValue={monthSummary?.logs ?? todayLogs}
              kpiUnit="Entries"
              href="/operations"
              showTimeframeSelector
              kpiByTimeframe={logsKpiByTf}
              badges={[
                { label: 'Active Shifts', value: activeAssignments, tone: 'info', href: '/operations' },
                { label: 'Breakdowns', value: breakdowns, tone: breakdowns > 0 ? 'error' : 'success' },
                { label: 'Overtime', value: overtimeEntries, tone: overtimeEntries > 0 ? 'warning' : 'neutral' },
              ]}
            >
              <DailyTrendAreaChart mode="outcomes" data={dailyTrend} byTimeframe={dailyTrendByTf} />
            </AnalyticsCard>
          </AnalyticsGridItem>

          <AnalyticsGridItem desktopSpan={5} tabletSpan={2}>
            <AnalyticsCard
              title="Fleet Deployment Breakdown"
              kpiValue={monthSummary?.fleetCount ?? totalMachines}
              kpiUnit="Active"
              href="/machines"
              showTimeframeSelector
              kpiByTimeframe={fleetKpiByTf}
            >
              <CompositionDonutChart
                items={fleetStatus}
                byTimeframe={fleetByTf}
                centerValue={totalMachines}
                centerLabel="MACHINES"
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
              title="Clients by Running Hours"
              kpiValue={byTf ? formatChartHours(topClientsTotalHours) : totalClients}
              kpiUnit={byTf ? undefined : 'Clients'}
              href="/clients"
              showTimeframeSelector
              kpiByTimeframe={clientsKpiByTf}
              badges={
                byTf
                  ? [
                      {
                        label: 'Active Clients',
                        value: `${monthSummary?.activeClients ?? totalClients}/${topClients.length || totalClients}`,
                        tone: (monthSummary?.activeClients ?? totalClients) > 0 ? 'info' : 'neutral',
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
                scrollAriaLabel="Clients by running hours"
              />
            </AnalyticsCard>
          </AnalyticsGridItem>

          <AnalyticsGridItem desktopSpan={6} tabletSpan={1}>
            <AnalyticsCard
              title="Active Users by Role"
              kpiValue={monthSummary?.usersCount ?? activeUsers}
              kpiUnit="Active"
              href="/users"
              showTimeframeSelector
              kpiByTimeframe={usersKpiByTf}
            >
              <CompositionDonutChart
                items={roleDistribution}
                byTimeframe={rolesByTf}
                centerValue={activeUsers}
                centerLabel="USERS"
              />
            </AnalyticsCard>
          </AnalyticsGridItem>

          <AnalyticsGridItem desktopSpan={6} tabletSpan={1}>
            <AnalyticsCard
              title="Approvals Queue & Decisions"
              kpiValue={monthSummary?.approvalsTotal ?? 0}
              kpiUnit="Requests"
              href="/approvals"
              showTimeframeSelector
              kpiByTimeframe={approvalsKpiByTf}
              badges={[
                {
                  label: 'Pending',
                  value: monthSummary?.pendingApprovals ?? 0,
                  tone: (monthSummary?.pendingApprovals ?? 0) > 0 ? 'warning' : 'success',
                  href: '/approvals',
                },
                { label: 'Docs', value: monthSummary?.docApprovals ?? 0, tone: 'info' },
                { label: 'Registrations', value: monthSummary?.registrationApprovals ?? 0, tone: 'primary' },
                { label: 'Conflicts', value: monthSummary?.conflictApprovals ?? 0, tone: 'neutral' },
              ]}
            >
              <CompositionDonutChart
                items={approvalsBreakdown}
                byTimeframe={approvalsByTf}
                centerValue={monthSummary?.approvalsTotal ?? 0}
                centerLabel="REQUESTS"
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
