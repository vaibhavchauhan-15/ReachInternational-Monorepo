import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { EmptyState } from '../../ui/EmptyState';
import { spacingNumeric } from '@reachinternational/design-tokens';
import type { HRDashboardDTO } from '@reachinternational/types';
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

export interface HRDashboardCardProps {
  data: HRDashboardDTO | null;
}

export const HRDashboardCard: React.FC<HRDashboardCardProps> = React.memo(({ data }) => {
  const router = useRouter();

  const totalEmployees = data?.totalEmployees ?? 0;
  const inactiveUsers = data?.inactiveUsers ?? 0;
  const profileCompletePct = data?.profileCompletePct ?? 0;
  const activeOperators = data?.activeOperators ?? 0;
  const todayLogsCount = data?.todayLogsCount ?? 0;
  const openRoles = data?.openRoles ?? 0;
  const newApplications = data?.newApplications ?? 0;
  const analytics = data?.analytics;

  const byTf = analytics?.byTimeframe;
  const monthSlice = byTf?.month;
  const dailyAttendance = monthSlice?.dailyAttendanceTrend ?? analytics?.dailyAttendanceTrend ?? [];
  const roleDistribution = monthSlice?.roleDistribution ?? analytics?.roleDistribution ?? [];
  const documentVerification = monthSlice?.documentVerification ?? analytics?.documentVerification ?? [];
  const payrollStatus = monthSlice?.payrollStatus ?? analytics?.payrollStatus ?? [];
  const shiftHistogram = monthSlice?.shiftDurationHistogram ?? analytics?.shiftDurationHistogram ?? [];
  const hiringPipeline = monthSlice?.hiringPipeline ?? analytics?.hiringPipeline ?? [];

  const attendanceByTf = pickTimeframeField(byTf, 'dailyAttendanceTrend');
  const rolesByTf = pickTimeframeField(byTf, 'roleDistribution');
  const docsByTf = pickTimeframeField(byTf, 'documentVerification');
  const payrollByTf = pickTimeframeField(byTf, 'payrollStatus');
  const shiftHistByTf = pickTimeframeField(byTf, 'shiftDurationHistogram');
  const hiringByTf = pickTimeframeField(byTf, 'hiringPipeline');

  const monthSummary = byTf?.month?.summary;

  const attendanceKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.logs,
    unit: 'Entries',
    badges: [
      { label: 'Active Ops', value: s.summary.activeOperators, tone: 'info' as const, href: '/users' },
      {
        label: 'Attendance',
        value: `${s.summary.attendanceRatePct ?? 0}%`,
        tone: (s.summary.attendanceRatePct ?? 0) >= 75 ? ('success' as const) : ('warning' as const),
        href: '/attendance',
      },
      {
        label: 'OT Shifts',
        value: s.summary.overtimeEntries ?? 0,
        tone: (s.summary.overtimeEntries ?? 0) > 0 ? ('primary' as const) : ('neutral' as const),
      },
    ],
  }));

  const rolesKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.usersCount,
    unit: 'Staff',
    badges: [
      {
        label: 'Profile Complete',
        value: `${s.summary.profileCompletePct ?? profileCompletePct}%`,
        tone: (s.summary.profileCompletePct ?? profileCompletePct) >= 85 ? ('success' as const) : ('warning' as const),
        href: '/users',
      },
      ...((s.summary.inactiveUsers ?? inactiveUsers) > 0
        ? [{ label: 'Inactive', value: s.summary.inactiveUsers ?? inactiveUsers, tone: 'neutral' as const }]
        : []),
    ],
  }));

  const docsKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.documentsTotal ?? 0,
    unit: 'Docs',
    badges: [
      {
        label: 'Pending',
        value: s.summary.pendingDocuments ?? 0,
        tone: (s.summary.pendingDocuments ?? 0) > 0 ? ('warning' as const) : ('success' as const),
        href: '/users',
      },
      {
        label: 'Rejected',
        value: s.summary.rejectedDocuments ?? 0,
        tone: (s.summary.rejectedDocuments ?? 0) > 0 ? ('error' as const) : ('neutral' as const),
      },
    ],
  }));

  const payrollKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.payrollStatements ?? 0,
    unit: 'Payrolls',
    badges: [
      {
        label: 'Draft',
        value: s.summary.draftPayrolls ?? 0,
        tone: (s.summary.draftPayrolls ?? 0) > 0 ? ('warning' as const) : ('neutral' as const),
        href: '/payroll',
      },
      {
        label: 'Paid',
        value: s.summary.paidPayrolls ?? 0,
        tone: (s.summary.paidPayrolls ?? 0) > 0 ? ('success' as const) : ('neutral' as const),
      },
      {
        label: 'OT Hours',
        value: formatChartHours(s.summary.payrollOtHours ?? 0),
        tone: 'info' as const,
      },
    ],
  }));

  const shiftHistKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.shiftCount,
    unit: 'Entries',
    badges:
      (s.summary.longShifts ?? 0) > 0
        ? [{ label: '>12h Shifts', value: s.summary.longShifts ?? 0, tone: 'warning' as const }]
        : undefined,
  }));

  const hiringKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.applicationsTotal ?? 0,
    unit: 'Apps',
    badges: [
      { label: 'Open Roles', value: s.summary.openRoles ?? openRoles, tone: 'primary' as const, href: '/hiring' },
      {
        label: 'New Apps',
        value: s.summary.newApplications ?? newApplications,
        tone: (s.summary.newApplications ?? newApplications) > 0 ? ('success' as const) : ('neutral' as const),
        href: '/hiring',
      },
    ],
  }));

  const hasNoStaffData = totalEmployees === 0 && activeOperators === 0;

  return (
    <View style={styles.container}>
      {hasNoStaffData && (
        <View style={styles.section}>
          <EmptyState
            variant="empty"
            title="No Staff Records"
            description="No employee directory records found. Add employees or wait for team members to register."
            actionLabel="Manage Personnel"
            onAction={() => router.push('/users')}
            compact
          />
        </View>
      )}

      {/* Workforce, Payroll & Compliance Analytics */}
      <View style={styles.section}>
        <SectionEyebrow>Workforce, Payroll &amp; Compliance Analytics</SectionEyebrow>
        <AnalyticsGrid>
          <AnalyticsGridItem desktopSpan={7} tabletSpan={2}>
            <AnalyticsCard
              title="Daily Attendance & Shift Entries"
              kpiValue={monthSummary?.logs ?? todayLogsCount}
              kpiUnit="Entries"
              href="/attendance"
              showTimeframeSelector
              kpiByTimeframe={attendanceKpiByTf}
              badges={[
                { label: 'Active Ops', value: monthSummary?.activeOperators ?? activeOperators, tone: 'info', href: '/users' },
                {
                  label: 'Attendance',
                  value: `${monthSummary?.attendanceRatePct ?? 0}%`,
                  tone: (monthSummary?.attendanceRatePct ?? 0) >= 75 ? 'success' : 'warning',
                  href: '/attendance',
                },
                {
                  label: 'OT Shifts',
                  value: monthSummary?.overtimeEntries ?? 0,
                  tone: (monthSummary?.overtimeEntries ?? 0) > 0 ? 'primary' : 'neutral',
                },
              ]}
            >
              <DailyTrendAreaChart
                mode="attendance"
                data={dailyAttendance}
                byTimeframe={attendanceByTf}
              />
            </AnalyticsCard>
          </AnalyticsGridItem>

          <AnalyticsGridItem desktopSpan={5} tabletSpan={2}>
            <AnalyticsCard
              title="Workforce Composition by Role"
              kpiValue={monthSummary?.usersCount ?? totalEmployees}
              kpiUnit="Staff"
              href="/users"
              showTimeframeSelector
              kpiByTimeframe={rolesKpiByTf}
              badges={[
                {
                  label: 'Profile Complete',
                  value: `${monthSummary?.profileCompletePct ?? profileCompletePct}%`,
                  tone: (monthSummary?.profileCompletePct ?? profileCompletePct) >= 85 ? 'success' : 'warning',
                  href: '/users',
                },
                ...((monthSummary?.inactiveUsers ?? inactiveUsers) > 0
                  ? [{ label: 'Inactive', value: monthSummary?.inactiveUsers ?? inactiveUsers, tone: 'neutral' as const }]
                  : []),
              ]}
            >
              <CompositionDonutChart
                items={roleDistribution}
                byTimeframe={rolesByTf}
                centerValue={monthSummary?.usersCount ?? totalEmployees}
                centerLabel="STAFF"
              />
            </AnalyticsCard>
          </AnalyticsGridItem>

          <AnalyticsGridItem desktopSpan={6} tabletSpan={1}>
            <AnalyticsCard
              title="Document Verification Compliance"
              kpiValue={monthSummary?.documentsTotal ?? 0}
              kpiUnit="Docs"
              href="/users"
              showTimeframeSelector
              kpiByTimeframe={docsKpiByTf}
              badges={[
                {
                  label: 'Pending',
                  value: monthSummary?.pendingDocuments ?? 0,
                  tone: (monthSummary?.pendingDocuments ?? 0) > 0 ? 'warning' : 'success',
                  href: '/users',
                },
                {
                  label: 'Rejected',
                  value: monthSummary?.rejectedDocuments ?? 0,
                  tone: (monthSummary?.rejectedDocuments ?? 0) > 0 ? 'error' : 'neutral',
                },
              ]}
            >
              <CompositionDonutChart
                items={documentVerification}
                byTimeframe={docsByTf}
                centerValue={monthSummary?.documentsTotal ?? 0}
                centerLabel="DOCS"
              />
            </AnalyticsCard>
          </AnalyticsGridItem>

          <AnalyticsGridItem desktopSpan={6} tabletSpan={1}>
            <AnalyticsCard
              title="Payroll Cycle Status"
              kpiValue={monthSummary?.payrollStatements ?? 0}
              kpiUnit="Payrolls"
              href="/payroll"
              showTimeframeSelector
              kpiByTimeframe={payrollKpiByTf}
              badges={[
                {
                  label: 'Draft',
                  value: monthSummary?.draftPayrolls ?? 0,
                  tone: (monthSummary?.draftPayrolls ?? 0) > 0 ? 'warning' : 'neutral',
                  href: '/payroll',
                },
                {
                  label: 'Paid',
                  value: monthSummary?.paidPayrolls ?? 0,
                  tone: (monthSummary?.paidPayrolls ?? 0) > 0 ? 'success' : 'neutral',
                },
                {
                  label: 'OT Hours',
                  value: formatChartHours(monthSummary?.payrollOtHours ?? 0),
                  tone: 'info',
                },
              ]}
            >
              <CompositionDonutChart
                items={payrollStatus}
                byTimeframe={payrollByTf}
                centerValue={monthSummary?.payrollStatements ?? 0}
                centerLabel="CYCLES"
              />
            </AnalyticsCard>
          </AnalyticsGridItem>

          <AnalyticsGridItem desktopSpan={6} tabletSpan={1}>
            <AnalyticsCard
              title="Operator Shift Workload & Overtime"
              kpiValue={monthSummary?.shiftCount ?? 0}
              kpiUnit="Entries"
              href="/running-logs"
              showTimeframeSelector
              kpiByTimeframe={shiftHistKpiByTf}
              badges={
                (monthSummary?.longShifts ?? 0) > 0
                  ? [{ label: '>12h Shifts', value: monthSummary?.longShifts ?? 0, tone: 'warning' }]
                  : undefined
              }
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
              title="Hiring Pipeline & Applications"
              kpiValue={monthSummary?.applicationsTotal ?? 0}
              kpiUnit="Apps"
              href="/hiring"
              showTimeframeSelector
              kpiByTimeframe={hiringKpiByTf}
              badges={[
                { label: 'Open Roles', value: monthSummary?.openRoles ?? openRoles, tone: 'primary', href: '/hiring' },
                {
                  label: 'New Apps',
                  value: monthSummary?.newApplications ?? newApplications,
                  tone: (monthSummary?.newApplications ?? newApplications) > 0 ? 'success' : 'neutral',
                  href: '/hiring',
                },
              ]}
            >
              <HorizontalRankBarChart
                items={hiringPipeline}
                byTimeframe={hiringByTf}
                unit="apps"
                scrollAriaLabel="Hiring pipeline and applications"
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
