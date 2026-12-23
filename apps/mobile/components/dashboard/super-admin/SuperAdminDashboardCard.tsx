import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { EmptyState } from '../../ui/EmptyState';
import { spacingNumeric } from '@reachinternational/design-tokens';
import type { SuperAdminDashboardDTO } from '@reachinternational/types';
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
  HorizontalRankBarChart,
} from '../charts';

export interface SuperAdminDashboardCardProps {
  data: SuperAdminDashboardDTO | null;
}

export const SuperAdminDashboardCard: React.FC<SuperAdminDashboardCardProps> = React.memo(({ data }) => {
  const router = useRouter();

  const totalUsers = data?.totalUsers ?? 0;
  const inactiveUsers = data?.inactiveUsers ?? 0;
  const activeMachines = data?.activeMachines ?? 0;
  const totalClients = data?.totalClients ?? 0;
  const activeAssignments = data?.activeAssignments ?? 0;
  const todayLogs = data?.todayLogs ?? 0;
  const recentAuditActions = data?.recentAuditActions ?? 0;
  const analytics = data?.analytics;

  const byTf = analytics?.byTimeframe;
  const monthSlice = byTf?.month;
  const dailyTrend = monthSlice?.dailyTrend ?? analytics?.dailyTrend ?? [];
  const fleetStatus = monthSlice?.fleetStatus ?? analytics?.fleetStatus ?? [];
  const topClients = monthSlice?.topClients ?? analytics?.topClients ?? [];
  const roleDistribution = monthSlice?.roleDistribution ?? analytics?.roleDistribution ?? [];
  const approvalsBreakdown = monthSlice?.approvalsBreakdown ?? analytics?.approvalsBreakdown ?? [];
  const auditTrend = monthSlice?.auditTrend ?? analytics?.auditTrend ?? [];
  const auditCategories = monthSlice?.auditCategories ?? analytics?.auditCategories ?? [];

  const dailyTrendByTf = pickTimeframeField(byTf, 'dailyTrend');
  const fleetByTf = pickTimeframeField(byTf, 'fleetStatus');
  const topClientsByTf = pickTimeframeField(byTf, 'topClients');
  const rolesByTf = pickTimeframeField(byTf, 'roleDistribution');
  const approvalsByTf = pickTimeframeField(byTf, 'approvalsBreakdown');
  const auditTrendByTf = pickTimeframeField(byTf, 'auditTrend');

  const monthSummary = byTf?.month?.summary;
  const totalHours30d = dailyTrend.reduce((sum, d) => sum + d.runningHours, 0);
  const topClientsTotalHours = topClients.reduce((sum, c) => sum + c.value, 0);

  const trendKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: formatChartHours(s.summary.runningHours),
    badges: [
      { label: 'Entries', value: s.summary.logs, tone: 'info' as const, href: '/operations' },
      { label: 'Active Shifts', value: activeAssignments, tone: 'primary' as const },
      {
        label: 'Breakdowns',
        value: s.summary.breakdowns,
        tone: s.summary.breakdowns > 0 ? ('error' as const) : ('success' as const),
      },
      {
        label: 'Overtime',
        value: formatChartHours(s.summary.overtimeHours),
        tone: s.summary.overtimeHours > 0 ? ('warning' as const) : ('neutral' as const),
      },
    ],
  }));

  const fleetKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.fleetCount,
    unit: 'Active',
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

  const usersKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.usersCount,
    unit: 'Staff',
    badges:
      (s.summary.inactiveUsers ?? inactiveUsers) > 0
        ? [{ label: 'Inactive', value: s.summary.inactiveUsers ?? inactiveUsers, tone: 'neutral' as const, href: '/users' }]
        : undefined,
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
      {
        label: 'Approval Rate',
        value: `${s.summary.approvalRatePct ?? 100}%`,
        tone: (s.summary.approvalRatePct ?? 100) >= 80 ? ('success' as const) : ('info' as const),
      },
    ],
  }));

  const auditKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.auditEvents,
    unit: 'Events',
    badges: [
      {
        label: 'Critical',
        value: s.summary.criticalAuditEvents ?? 0,
        tone: (s.summary.criticalAuditEvents ?? 0) > 0 ? ('error' as const) : ('success' as const),
        href: '/audit',
      },
      {
        label: 'Warning',
        value: s.summary.warningAuditEvents ?? 0,
        tone: (s.summary.warningAuditEvents ?? 0) > 0 ? ('warning' as const) : ('neutral' as const),
      },
      ...s.auditCategories.slice(0, 3).map((c) => ({
        label: c.label,
        value: c.value,
        tone: c.tone,
      })),
    ],
  }));

  const hasNoPlatformData = totalUsers === 0 && activeMachines === 0 && totalClients === 0;

  return (
    <View style={styles.container}>
      {hasNoPlatformData && (
        <View style={styles.section}>
          <SectionEyebrow>Platform Status</SectionEyebrow>
          <EmptyState
            variant="empty"
            title="Platform Fleet & Directory Empty"
            description="No system records discovered. Initialize users and fleet assets to view global telemetry."
            actionLabel="Users Directory"
            onAction={() => router.push('/users')}
            compact
          />
        </View>
      )}

      <View style={styles.section}>
        <SectionEyebrow>Executive Platform &amp; Governance Analytics</SectionEyebrow>
        <AnalyticsGrid>
          <AnalyticsGridItem desktopSpan={7} tabletSpan={2}>
            <AnalyticsCard
              title="Global Running & Overtime Hours"
              kpiValue={formatChartHours(monthSummary?.runningHours ?? totalHours30d)}
              href="/operations"
              showTimeframeSelector
              kpiByTimeframe={trendKpiByTf}
              badges={[
                { label: 'Entries', value: monthSummary?.logs ?? todayLogs, tone: 'info', href: '/operations' },
                { label: 'Active Shifts', value: activeAssignments, tone: 'primary' },
                {
                  label: 'Breakdowns',
                  value: monthSummary?.breakdowns ?? 0,
                  tone: (monthSummary?.breakdowns ?? 0) > 0 ? 'error' : 'success',
                },
                {
                  label: 'Overtime',
                  value: formatChartHours(monthSummary?.overtimeHours ?? 0),
                  tone: (monthSummary?.overtimeHours ?? 0) > 0 ? 'warning' : 'neutral',
                },
              ]}
            >
              <DailyTrendAreaChart mode="hours" data={dailyTrend} byTimeframe={dailyTrendByTf} />
            </AnalyticsCard>
          </AnalyticsGridItem>

          <AnalyticsGridItem desktopSpan={5} tabletSpan={2}>
            <AnalyticsCard
              title="Fleet Deployment & Health"
              kpiValue={monthSummary?.fleetCount ?? activeMachines}
              kpiUnit="Active"
              href="/machines"
              showTimeframeSelector
              kpiByTimeframe={fleetKpiByTf}
            >
              <CompositionDonutChart
                items={fleetStatus}
                byTimeframe={fleetByTf}
                centerValue={monthSummary?.fleetCount ?? activeMachines}
                centerLabel="MACHINES"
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
                        value: `${monthSummary?.activeClients ?? totalClients}/${topClients.length || monthSummary?.totalClients || totalClients}`,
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
              title="Workforce Composition by Role"
              kpiValue={monthSummary?.usersCount ?? totalUsers}
              kpiUnit="Staff"
              href="/users"
              showTimeframeSelector
              kpiByTimeframe={usersKpiByTf}
              badges={
                (monthSummary?.inactiveUsers ?? inactiveUsers) > 0
                  ? [{ label: 'Inactive', value: monthSummary?.inactiveUsers ?? inactiveUsers, tone: 'neutral', href: '/users' }]
                  : undefined
              }
            >
              <CompositionDonutChart
                items={roleDistribution}
                byTimeframe={rolesByTf}
                centerValue={monthSummary?.usersCount ?? totalUsers}
                centerLabel="STAFF"
              />
            </AnalyticsCard>
          </AnalyticsGridItem>

          <AnalyticsGridItem desktopSpan={5} tabletSpan={1}>
            <AnalyticsCard
              title="Approvals & Governance Queue"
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
                {
                  label: 'Approval Rate',
                  value: `${monthSummary?.approvalRatePct ?? 100}%`,
                  tone: (monthSummary?.approvalRatePct ?? 100) >= 80 ? 'success' : 'info',
                },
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

          <AnalyticsGridItem desktopSpan={7} tabletSpan={1}>
            <AnalyticsCard
              title="Audit & Security Activity"
              kpiValue={monthSummary?.auditEvents ?? recentAuditActions}
              kpiUnit="Events"
              href="/audit"
              showTimeframeSelector
              kpiByTimeframe={auditKpiByTf}
              badges={[
                {
                  label: 'Critical',
                  value: monthSummary?.criticalAuditEvents ?? 0,
                  tone: (monthSummary?.criticalAuditEvents ?? 0) > 0 ? 'error' : 'success',
                  href: '/audit',
                },
                {
                  label: 'Warning',
                  value: monthSummary?.warningAuditEvents ?? 0,
                  tone: (monthSummary?.warningAuditEvents ?? 0) > 0 ? 'warning' : 'neutral',
                },
                ...auditCategories.slice(0, 3).map((c) => ({
                  label: c.label,
                  value: c.value,
                  tone: c.tone,
                })),
              ]}
            >
              <DailyTrendAreaChart
                mode="audit"
                auditData={auditTrend}
                auditByTimeframe={auditTrendByTf}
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
