import React from "react";
import { getAdminDashboard } from "@/lib/data/dashboard";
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

interface AdminDashboardViewProps {
  userId: string;
  userName: string;
}

export async function AdminDashboardView({
  userId,
  userName,
}: AdminDashboardViewProps) {
  const data = await getAdminDashboard(userId);
  const totalMachines = data?.totalMachines ?? 0;
  const activeUsers = data?.activeUsers ?? 0;
  const totalClients = data?.totalClients ?? 0;
  const activeAssignments = data?.activeAssignments ?? 0;
  const todayLogs = data?.todayLogs ?? 0;
  const breakdowns = data?.operationalKpis?.breakdowns ?? 0;
  const overtimeEntries = data?.operationalKpis?.overtimeEntries ?? 0;
  const alerts = data?.alerts ?? [];
  const analytics = data?.analytics;

  const byTf = analytics?.byTimeframe;
  const monthSlice = byTf?.month;
  const dailyTrend = monthSlice?.dailyTrend ?? analytics?.dailyTrend ?? [];
  const fleetStatus = monthSlice?.fleetStatus ?? analytics?.fleetStatus ?? [];
  const shiftHistogram = monthSlice?.shiftDurationHistogram ?? analytics?.shiftDurationHistogram ?? [];
  const topClients = monthSlice?.topClients ?? analytics?.topClients ?? [];
  const roleDistribution = monthSlice?.roleDistribution ?? analytics?.roleDistribution ?? [];
  const approvalsBreakdown = monthSlice?.approvalsBreakdown ?? analytics?.approvalsBreakdown ?? [];

  const dailyTrendByTf = pickTimeframeField(byTf, "dailyTrend");
  const fleetByTf = pickTimeframeField(byTf, "fleetStatus");
  const shiftHistByTf = pickTimeframeField(byTf, "shiftDurationHistogram");
  const topClientsByTf = pickTimeframeField(byTf, "topClients");
  const rolesByTf = pickTimeframeField(byTf, "roleDistribution");
  const approvalsByTf = pickTimeframeField(byTf, "approvalsBreakdown");

  const monthSummary = byTf?.month?.summary;
  const topClientsTotalHours = topClients.reduce((sum, c) => sum + c.value, 0);

  const logsKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.logs,
    unit: "Entries",
    badges: [
      { label: "Active Shifts", value: activeAssignments, tone: "info" as const, href: "/operations" },
      { label: "Breakdowns", value: s.summary.breakdowns, tone: s.summary.breakdowns > 0 ? ("error" as const) : ("success" as const) },
      { label: "Overtime", value: s.summary.overtimeEntries, tone: s.summary.overtimeEntries > 0 ? ("warning" as const) : ("neutral" as const) },
    ],
  }));

  const fleetKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.fleetCount,
    unit: "Active",
  }));

  const shiftHistKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.shiftCount,
    unit: "Entries",
  }));

  const clientsKpiByTf = mapTimeframeEntries(byTf, (s) => {
    const sumHours = s.topClients.reduce((acc, c) => acc + c.value, 0);
    return {
      value: formatChartHours(sumHours),
      badges: [
        {
          label: "Active Clients",
          value: `${s.summary.activeClients}/${s.topClients.length}`,
          tone: s.summary.activeClients > 0 ? ("info" as const) : ("neutral" as const),
          href: "/clients",
        },
      ],
    };
  });

  const usersKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.usersCount,
    unit: "Active",
  }));

  const approvalsKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.approvalsTotal ?? 0,
    unit: "Requests",
    badges: [
      {
        label: "Pending",
        value: s.summary.pendingApprovals ?? 0,
        tone: (s.summary.pendingApprovals ?? 0) > 0 ? ("warning" as const) : ("success" as const),
        href: "/approvals",
      },
      { label: "Docs", value: s.summary.docApprovals ?? 0, tone: "info" as const },
      { label: "Registrations", value: s.summary.registrationApprovals ?? 0, tone: "primary" as const },
      { label: "Conflicts", value: s.summary.conflictApprovals ?? 0, tone: "neutral" as const },
    ],
  }));

  return (
    <div className="space-y-4 sm:space-y-5">
      <DashboardHeader userName={userName} role="admin" />

      {/* Critical & Operational Alerts */}
      <AlertWidget alerts={alerts} />

      {/* Live Fleet, Personnel & Approvals Analytics */}
      <div>
        <h2 className="text-xs font-semibold font-mono text-[var(--color-body)] uppercase tracking-wider mb-2.5 sm:mb-3">
          Fleet, Personnel &amp; Approvals Analytics
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-3 sm:gap-3.5 lg:gap-4">
          {/* 1. Dual-Line Chart: Daily Shift Volume & Breakdowns */}
          <ChartCard
            title="Daily Entries & Breakdown Incidents"
            total={monthSummary?.logs ?? todayLogs}
            totalUnit="Entries"
            href="/operations"
            showTimeframeSelector
            kpiByTimeframe={logsKpiByTf}
            badges={[
              { label: "Active Shifts", value: activeAssignments, tone: "info", href: "/operations" },
              { label: "Breakdowns", value: breakdowns, tone: breakdowns > 0 ? "error" : "success" },
              { label: "Overtime", value: overtimeEntries, tone: overtimeEntries > 0 ? "warning" : "neutral" },
            ]}
            className="md:col-span-2 lg:col-span-7"
          >
            <DailyTrendAreaChart mode="outcomes" data={dailyTrend} byTimeframe={dailyTrendByTf} height={176} />
          </ChartCard>

          {/* 2. Donut Chart: Fleet Health & Deployment */}
          <ChartCard
            title="Fleet Deployment Breakdown"
            total={monthSummary?.fleetCount ?? totalMachines}
            totalUnit="Active"
            href="/machines"
            showTimeframeSelector
            kpiByTimeframe={fleetKpiByTf}
            className="md:col-span-2 lg:col-span-5"
          >
            <CompositionDonutChart
              items={fleetStatus}
              byTimeframe={fleetByTf}
              centerValue={totalMachines}
              centerLabel="MACHINES"
              unit="machines"
              height={176}
            />
          </ChartCard>

          {/* 3. Histogram: Shift Running-Hour Distribution */}
          <ChartCard
            title="Operating Hours per Shift"
            total={monthSummary?.shiftCount ?? activeAssignments}
            totalUnit="Entries"
            href="/operations"
            showTimeframeSelector
            kpiByTimeframe={shiftHistKpiByTf}
            className="md:col-span-1 lg:col-span-6"
          >
            <DistributionHistogramChart
              bins={shiftHistogram}
              byTimeframe={shiftHistByTf}
              unitLabel="entries"
              height={172}
            />
          </ChartCard>

          {/* 4. Horizontal Bar Chart: All Active Clients by Running Hours */}
          <ChartCard
            title="Clients by Running Hours"
            total={byTf ? formatChartHours(topClientsTotalHours) : totalClients}
            totalUnit={byTf ? undefined : "Clients"}
            href="/clients"
            showTimeframeSelector
            kpiByTimeframe={clientsKpiByTf}
            badges={
              byTf
                ? [
                    {
                      label: "Active Clients",
                      value: `${monthSummary?.activeClients ?? totalClients}/${topClients.length || totalClients}`,
                      tone: (monthSummary?.activeClients ?? totalClients) > 0 ? "info" : "neutral",
                      href: "/clients",
                    },
                  ]
                : undefined
            }
            className="md:col-span-1 lg:col-span-6"
          >
            <HorizontalRankBarChart
              items={topClients}
              byTimeframe={topClientsByTf}
              unit="h"
              secondaryLabel="machines"
              height={180}
              scrollAriaLabel="Clients by running hours"
            />
          </ChartCard>

          {/* 5. Donut Chart: Active Users by Role */}
          <ChartCard
            title="Active Users by Role"
            total={monthSummary?.usersCount ?? activeUsers}
            totalUnit="Active"
            href="/users"
            showTimeframeSelector
            kpiByTimeframe={usersKpiByTf}
            className="md:col-span-1 lg:col-span-6"
          >
            <CompositionDonutChart
              items={roleDistribution}
              byTimeframe={rolesByTf}
              centerValue={activeUsers}
              centerLabel="USERS"
              unit="users"
              height={172}
            />
          </ChartCard>

          {/* 6. Donut Chart: Approvals Queue & Decisions */}
          <ChartCard
            title="Approvals Queue & Decisions"
            total={monthSummary?.approvalsTotal ?? 0}
            totalUnit="Requests"
            href="/approvals"
            showTimeframeSelector
            kpiByTimeframe={approvalsKpiByTf}
            badges={[
              {
                label: "Pending",
                value: monthSummary?.pendingApprovals ?? 0,
                tone: (monthSummary?.pendingApprovals ?? 0) > 0 ? "warning" : "success",
                href: "/approvals",
              },
              { label: "Docs", value: monthSummary?.docApprovals ?? 0, tone: "info" },
              { label: "Registrations", value: monthSummary?.registrationApprovals ?? 0, tone: "primary" },
              { label: "Conflicts", value: monthSummary?.conflictApprovals ?? 0, tone: "neutral" },
            ]}
            className="md:col-span-1 lg:col-span-6"
          >
            <CompositionDonutChart
              items={approvalsBreakdown}
              byTimeframe={approvalsByTf}
              centerValue={monthSummary?.approvalsTotal ?? 0}
              centerLabel="REQUESTS"
              unit="requests"
              height={172}
            />
          </ChartCard>
        </div>
      </div>
    </div>
  );
}
