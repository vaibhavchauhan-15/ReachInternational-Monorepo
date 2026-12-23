import React from "react";
import { getHRDashboard } from "@/lib/data/dashboard";
import {
  formatChartHours,
  mapTimeframeEntries,
  pickTimeframeField,
} from "@reachinternational/utils";
import {
  DashboardHeader,
  AlertWidget,
} from "../shared";
import {
  ChartCard,
  DailyTrendAreaChart,
  CompositionDonutChart,
  DistributionHistogramChart,
  HorizontalRankBarChart,
} from "../charts";

interface HRDashboardViewProps {
  userId: string;
  userName: string;
}

export async function HRDashboardView({
  userId,
  userName,
}: HRDashboardViewProps) {
  const data = await getHRDashboard(userId);
  const totalEmployees = data?.totalEmployees ?? 0;
  const inactiveUsers = data?.inactiveUsers ?? 0;
  const profileCompletePct = data?.profileCompletePct ?? 0;
  const activeOperators = data?.activeOperators ?? 0;
  const todayLogsCount = data?.todayLogsCount ?? 0;
  const openRoles = data?.openRoles ?? 0;
  const newApplications = data?.newApplications ?? 0;
  const alerts = data?.alerts ?? [];
  const analytics = data?.analytics;

  const byTf = analytics?.byTimeframe;
  const monthSlice = byTf?.month;
  const dailyAttendance = monthSlice?.dailyAttendanceTrend ?? analytics?.dailyAttendanceTrend ?? [];
  const roleDistribution = monthSlice?.roleDistribution ?? analytics?.roleDistribution ?? [];
  const documentVerification = monthSlice?.documentVerification ?? analytics?.documentVerification ?? [];
  const payrollStatus = monthSlice?.payrollStatus ?? analytics?.payrollStatus ?? [];
  const shiftHistogram = monthSlice?.shiftDurationHistogram ?? analytics?.shiftDurationHistogram ?? [];
  const hiringPipeline = monthSlice?.hiringPipeline ?? analytics?.hiringPipeline ?? [];

  const attendanceByTf = pickTimeframeField(byTf, "dailyAttendanceTrend");
  const rolesByTf = pickTimeframeField(byTf, "roleDistribution");
  const docsByTf = pickTimeframeField(byTf, "documentVerification");
  const payrollByTf = pickTimeframeField(byTf, "payrollStatus");
  const shiftHistByTf = pickTimeframeField(byTf, "shiftDurationHistogram");
  const hiringByTf = pickTimeframeField(byTf, "hiringPipeline");

  const monthSummary = byTf?.month?.summary;

  const attendanceKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.logs,
    unit: "Entries",
    badges: [
      { label: "Active Ops", value: s.summary.activeOperators, tone: "info" as const, href: "/users" },
      {
        label: "Attendance",
        value: `${s.summary.attendanceRatePct ?? 0}%`,
        tone: (s.summary.attendanceRatePct ?? 0) >= 75 ? ("success" as const) : ("warning" as const),
        href: "/attendance",
      },
      {
        label: "OT Shifts",
        value: s.summary.overtimeEntries ?? 0,
        tone: (s.summary.overtimeEntries ?? 0) > 0 ? ("primary" as const) : ("neutral" as const),
      },
    ],
  }));

  const rolesKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.usersCount,
    unit: "Staff",
    badges: [
      {
        label: "Profile Complete",
        value: `${s.summary.profileCompletePct ?? profileCompletePct}%`,
        tone: (s.summary.profileCompletePct ?? profileCompletePct) >= 85 ? ("success" as const) : ("warning" as const),
        href: "/users",
      },
      ...((s.summary.inactiveUsers ?? inactiveUsers) > 0
        ? [{ label: "Inactive", value: s.summary.inactiveUsers ?? inactiveUsers, tone: "neutral" as const }]
        : []),
    ],
  }));

  const docsKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.documentsTotal ?? 0,
    unit: "Docs",
    badges: [
      {
        label: "Pending",
        value: s.summary.pendingDocuments ?? 0,
        tone: (s.summary.pendingDocuments ?? 0) > 0 ? ("warning" as const) : ("success" as const),
        href: "/users",
      },
      {
        label: "Rejected",
        value: s.summary.rejectedDocuments ?? 0,
        tone: (s.summary.rejectedDocuments ?? 0) > 0 ? ("error" as const) : ("neutral" as const),
      },
    ],
  }));

  const payrollKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.payrollStatements ?? 0,
    unit: "Payrolls",
    badges: [
      {
        label: "Draft",
        value: s.summary.draftPayrolls ?? 0,
        tone: (s.summary.draftPayrolls ?? 0) > 0 ? ("warning" as const) : ("neutral" as const),
        href: "/payroll",
      },
      {
        label: "Paid",
        value: s.summary.paidPayrolls ?? 0,
        tone: (s.summary.paidPayrolls ?? 0) > 0 ? ("success" as const) : ("neutral" as const),
      },
      {
        label: "OT Hours",
        value: formatChartHours(s.summary.payrollOtHours ?? 0),
        tone: "info" as const,
      },
    ],
  }));

  const shiftHistKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.shiftCount,
    unit: "Entries",
    badges:
      (s.summary.longShifts ?? 0) > 0
        ? [{ label: ">12h Shifts", value: s.summary.longShifts ?? 0, tone: "warning" as const }]
        : undefined,
  }));

  const hiringKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.applicationsTotal ?? 0,
    unit: "Apps",
    badges: [
      { label: "Open Roles", value: s.summary.openRoles ?? openRoles, tone: "primary" as const, href: "/hiring" },
      {
        label: "New Apps",
        value: s.summary.newApplications ?? newApplications,
        tone: (s.summary.newApplications ?? newApplications) > 0 ? ("success" as const) : ("neutral" as const),
        href: "/hiring",
      },
    ],
  }));

  return (
    <div className="space-y-4 sm:space-y-5">
      <DashboardHeader userName={userName} role="hr" />

      {/* Document Verification & Profile Change Alerts */}
      <AlertWidget alerts={alerts} />

      {/* Workforce, Payroll & Compliance Analytics */}
      <div>
        <h2 className="text-xs font-semibold font-mono text-[var(--color-body)] uppercase tracking-wider mb-2.5 sm:mb-3">
          Workforce, Payroll &amp; Compliance Analytics
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-3 sm:gap-3.5 lg:gap-4">
          {/* 1. Area/Line Chart: Daily Attendance & Shift Entries */}
          <ChartCard
            title="Daily Attendance & Shift Entries"
            total={monthSummary?.logs ?? todayLogsCount}
            totalUnit="Entries"
            href="/attendance"
            showTimeframeSelector
            kpiByTimeframe={attendanceKpiByTf}
            badges={[
              { label: "Active Ops", value: monthSummary?.activeOperators ?? activeOperators, tone: "info", href: "/users" },
              {
                label: "Attendance",
                value: `${monthSummary?.attendanceRatePct ?? 0}%`,
                tone: (monthSummary?.attendanceRatePct ?? 0) >= 75 ? "success" : "warning",
                href: "/attendance",
              },
              {
                label: "OT Shifts",
                value: monthSummary?.overtimeEntries ?? 0,
                tone: (monthSummary?.overtimeEntries ?? 0) > 0 ? "primary" : "neutral",
              },
            ]}
            className="md:col-span-2 lg:col-span-7"
          >
            <DailyTrendAreaChart
              mode="attendance"
              data={dailyAttendance}
              byTimeframe={attendanceByTf}
              height={176}
            />
          </ChartCard>

          {/* 2. Donut Chart: Workforce Composition by Role */}
          <ChartCard
            title="Workforce Composition by Role"
            total={monthSummary?.usersCount ?? totalEmployees}
            totalUnit="Staff"
            href="/users"
            showTimeframeSelector
            kpiByTimeframe={rolesKpiByTf}
            badges={[
              {
                label: "Profile Complete",
                value: `${monthSummary?.profileCompletePct ?? profileCompletePct}%`,
                tone: (monthSummary?.profileCompletePct ?? profileCompletePct) >= 85 ? "success" : "warning",
                href: "/users",
              },
              ...((monthSummary?.inactiveUsers ?? inactiveUsers) > 0
                ? [{ label: "Inactive", value: monthSummary?.inactiveUsers ?? inactiveUsers, tone: "neutral" as const }]
                : []),
            ]}
            className="md:col-span-2 lg:col-span-5"
          >
            <CompositionDonutChart
              items={roleDistribution}
              byTimeframe={rolesByTf}
              centerValue={monthSummary?.usersCount ?? totalEmployees}
              centerLabel="STAFF"
              unit="staff"
              height={176}
            />
          </ChartCard>

          {/* 3. Donut Chart: Document Verification Compliance */}
          <ChartCard
            title="Document Verification Compliance"
            total={monthSummary?.documentsTotal ?? 0}
            totalUnit="Docs"
            href="/users"
            showTimeframeSelector
            kpiByTimeframe={docsKpiByTf}
            badges={[
              {
                label: "Pending",
                value: monthSummary?.pendingDocuments ?? 0,
                tone: (monthSummary?.pendingDocuments ?? 0) > 0 ? "warning" : "success",
                href: "/users",
              },
              {
                label: "Rejected",
                value: monthSummary?.rejectedDocuments ?? 0,
                tone: (monthSummary?.rejectedDocuments ?? 0) > 0 ? "error" : "neutral",
              },
            ]}
            className="md:col-span-1 lg:col-span-6"
          >
            <CompositionDonutChart
              items={documentVerification}
              byTimeframe={docsByTf}
              centerValue={monthSummary?.documentsTotal ?? 0}
              centerLabel="DOCS"
              unit="docs"
              height={176}
            />
          </ChartCard>

          {/* 4. Donut Chart: Payroll Cycle Status */}
          <ChartCard
            title="Payroll Cycle Status"
            total={monthSummary?.payrollStatements ?? 0}
            totalUnit="Payrolls"
            href="/payroll"
            showTimeframeSelector
            kpiByTimeframe={payrollKpiByTf}
            badges={[
              {
                label: "Draft",
                value: monthSummary?.draftPayrolls ?? 0,
                tone: (monthSummary?.draftPayrolls ?? 0) > 0 ? "warning" : "neutral",
                href: "/payroll",
              },
              {
                label: "Paid",
                value: monthSummary?.paidPayrolls ?? 0,
                tone: (monthSummary?.paidPayrolls ?? 0) > 0 ? "success" : "neutral",
              },
              {
                label: "OT Hours",
                value: formatChartHours(monthSummary?.payrollOtHours ?? 0),
                tone: "info",
              },
            ]}
            className="md:col-span-1 lg:col-span-6"
          >
            <CompositionDonutChart
              items={payrollStatus}
              byTimeframe={payrollByTf}
              centerValue={monthSummary?.payrollStatements ?? 0}
              centerLabel="CYCLES"
              unit="statements"
              height={176}
            />
          </ChartCard>

          {/* 5. Histogram: Operator Shift Workload & Overtime */}
          <ChartCard
            title="Operator Shift Workload & Overtime"
            total={monthSummary?.shiftCount ?? 0}
            totalUnit="Entries"
            href="/running-logs"
            showTimeframeSelector
            kpiByTimeframe={shiftHistKpiByTf}
            badges={
              (monthSummary?.longShifts ?? 0) > 0
                ? [{ label: ">12h Shifts", value: monthSummary?.longShifts ?? 0, tone: "warning" }]
                : undefined
            }
            className="md:col-span-1 lg:col-span-6"
          >
            <DistributionHistogramChart
              bins={shiftHistogram}
              byTimeframe={shiftHistByTf}
              unitLabel="entries"
              height={172}
            />
          </ChartCard>

          {/* 6. Horizontal Rank Bar: Hiring Pipeline & Applications */}
          <ChartCard
            title="Hiring Pipeline & Applications"
            total={monthSummary?.applicationsTotal ?? 0}
            totalUnit="Apps"
            href="/hiring"
            showTimeframeSelector
            kpiByTimeframe={hiringKpiByTf}
            badges={[
              { label: "Open Roles", value: monthSummary?.openRoles ?? openRoles, tone: "primary", href: "/hiring" },
              {
                label: "New Apps",
                value: monthSummary?.newApplications ?? newApplications,
                tone: (monthSummary?.newApplications ?? newApplications) > 0 ? "success" : "neutral",
                href: "/hiring",
              },
            ]}
            className="md:col-span-1 lg:col-span-6"
          >
            <HorizontalRankBarChart
              items={hiringPipeline}
              byTimeframe={hiringByTf}
              unit="apps"
              height={180}
              scrollAriaLabel="Hiring pipeline and applications"
            />
          </ChartCard>
        </div>
      </div>
    </div>
  );
}
