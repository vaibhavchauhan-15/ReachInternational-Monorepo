import React from "react";
import { getSuperAdminDashboard } from "@/lib/data/dashboard";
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
  HorizontalRankBarChart,
} from "../charts";

interface SuperAdminDashboardViewProps {
  userId: string;
  userName: string;
}

export async function SuperAdminDashboardView({
  userId,
  userName,
}: SuperAdminDashboardViewProps) {
  const data = await getSuperAdminDashboard(userId);
  const totalUsers = data?.totalUsers ?? 0;
  const inactiveUsers = data?.inactiveUsers ?? 0;
  const activeMachines = data?.activeMachines ?? 0;
  const totalClients = data?.totalClients ?? 0;
  const activeAssignments = data?.activeAssignments ?? 0;
  const todayLogs = data?.todayLogs ?? 0;
  const recentAuditActions = data?.recentAuditActions ?? 0;
  const alerts = data?.alerts ?? [];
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

  const dailyTrendByTf = pickTimeframeField(byTf, "dailyTrend");
  const fleetByTf = pickTimeframeField(byTf, "fleetStatus");
  const topClientsByTf = pickTimeframeField(byTf, "topClients");
  const rolesByTf = pickTimeframeField(byTf, "roleDistribution");
  const approvalsByTf = pickTimeframeField(byTf, "approvalsBreakdown");
  const auditTrendByTf = pickTimeframeField(byTf, "auditTrend");

  const monthSummary = byTf?.month?.summary;
  const totalHours30d = dailyTrend.reduce((sum, d) => sum + d.runningHours, 0);
  const topClientsTotalHours = topClients.reduce((sum, c) => sum + c.value, 0);

  const trendKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: formatChartHours(s.summary.runningHours),
    badges: [
      { label: "Entries", value: s.summary.logs, tone: "info" as const, href: "/operations" },
      { label: "Active Shifts", value: activeAssignments, tone: "primary" as const },
      {
        label: "Breakdowns",
        value: s.summary.breakdowns,
        tone: s.summary.breakdowns > 0 ? ("error" as const) : ("success" as const),
      },
      {
        label: "Overtime",
        value: formatChartHours(s.summary.overtimeHours),
        tone: s.summary.overtimeHours > 0 ? ("warning" as const) : ("neutral" as const),
      },
    ],
  }));

  const fleetKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.fleetCount,
    unit: "Active",
  }));

  const clientsKpiByTf = mapTimeframeEntries(byTf, (s) => {
    const sumHours = s.topClients.reduce((acc, c) => acc + c.value, 0);
    return {
      value: formatChartHours(sumHours),
      badges: [
        {
          label: "Active Clients",
          value: `${s.summary.activeClients}/${s.topClients.length || s.summary.totalClients || totalClients || s.summary.activeClients}`,
          tone: s.summary.activeClients > 0 ? ("info" as const) : ("neutral" as const),
          href: "/clients",
        },
      ],
    };
  });

  const usersKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.usersCount,
    unit: "Staff",
    badges:
      (s.summary.inactiveUsers ?? inactiveUsers) > 0
        ? [{ label: "Inactive", value: s.summary.inactiveUsers ?? inactiveUsers, tone: "neutral" as const, href: "/users" }]
        : undefined,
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
      {
        label: "Approval Rate",
        value: `${s.summary.approvalRatePct ?? 100}%`,
        tone: (s.summary.approvalRatePct ?? 100) >= 80 ? ("success" as const) : ("info" as const),
      },
    ],
  }));

  const auditKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.auditEvents,
    unit: "Events",
    badges: [
      {
        label: "Critical",
        value: s.summary.criticalAuditEvents ?? 0,
        tone: (s.summary.criticalAuditEvents ?? 0) > 0 ? ("error" as const) : ("success" as const),
        href: "/audit",
      },
      {
        label: "Warning",
        value: s.summary.warningAuditEvents ?? 0,
        tone: (s.summary.warningAuditEvents ?? 0) > 0 ? ("warning" as const) : ("neutral" as const),
      },
      ...s.auditCategories.slice(0, 3).map((c) => ({
        label: c.label,
        value: c.value,
        tone: c.tone,
      })),
    ],
  }));

  return (
    <div className="space-y-4 sm:space-y-5">
      <DashboardHeader userName={userName} role="super_admin" />

      {/* Critical & Governance Alerts */}
      <AlertWidget alerts={alerts} />

      {/* Executive Platform & Governance Analytics */}
      <div>
        <h2 className="text-xs font-semibold font-mono text-[var(--color-body)] uppercase tracking-wider mb-2.5 sm:mb-3">
          Executive Platform &amp; Governance Analytics
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-3 sm:gap-3.5 lg:gap-4">
          {/* Row 1: Operations & Fleet (7 + 5) */}
          <ChartCard
            title="Global Running & Overtime Hours"
            total={formatChartHours(monthSummary?.runningHours ?? totalHours30d)}
            href="/operations"
            showTimeframeSelector
            kpiByTimeframe={trendKpiByTf}
            badges={[
              { label: "Entries", value: monthSummary?.logs ?? todayLogs, tone: "info", href: "/operations" },
              { label: "Active Shifts", value: activeAssignments, tone: "primary" },
              {
                label: "Breakdowns",
                value: monthSummary?.breakdowns ?? 0,
                tone: (monthSummary?.breakdowns ?? 0) > 0 ? "error" : "success",
              },
              {
                label: "Overtime",
                value: formatChartHours(monthSummary?.overtimeHours ?? 0),
                tone: (monthSummary?.overtimeHours ?? 0) > 0 ? "warning" : "neutral",
              },
            ]}
            className="md:col-span-2 lg:col-span-7"
          >
            <DailyTrendAreaChart mode="hours" data={dailyTrend} byTimeframe={dailyTrendByTf} height={176} />
          </ChartCard>

          <ChartCard
            title="Fleet Deployment & Health"
            total={monthSummary?.fleetCount ?? activeMachines}
            totalUnit="Active"
            href="/machines"
            showTimeframeSelector
            kpiByTimeframe={fleetKpiByTf}
            className="md:col-span-2 lg:col-span-5"
          >
            <CompositionDonutChart
              items={fleetStatus}
              byTimeframe={fleetByTf}
              centerValue={monthSummary?.fleetCount ?? activeMachines}
              centerLabel="MACHINES"
              unit="machines"
              height={176}
            />
          </ChartCard>

          {/* Row 2: Business & People (6 + 6) */}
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
                      value: `${monthSummary?.activeClients ?? totalClients}/${topClients.length || monthSummary?.totalClients || totalClients}`,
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

          <ChartCard
            title="Workforce Composition by Role"
            total={monthSummary?.usersCount ?? totalUsers}
            totalUnit="Staff"
            href="/users"
            showTimeframeSelector
            kpiByTimeframe={usersKpiByTf}
            badges={
              (monthSummary?.inactiveUsers ?? inactiveUsers) > 0
                ? [{ label: "Inactive", value: monthSummary?.inactiveUsers ?? inactiveUsers, tone: "neutral", href: "/users" }]
                : undefined
            }
            className="md:col-span-1 lg:col-span-6"
          >
            <CompositionDonutChart
              items={roleDistribution}
              byTimeframe={rolesByTf}
              centerValue={monthSummary?.usersCount ?? totalUsers}
              centerLabel="STAFF"
              unit="staff"
              height={176}
            />
          </ChartCard>

          {/* Row 3: Governance & Security (5 + 7) */}
          <ChartCard
            title="Approvals & Governance Queue"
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
              {
                label: "Approval Rate",
                value: `${monthSummary?.approvalRatePct ?? 100}%`,
                tone: (monthSummary?.approvalRatePct ?? 100) >= 80 ? "success" : "info",
              },
            ]}
            className="md:col-span-1 lg:col-span-5"
          >
            <CompositionDonutChart
              items={approvalsBreakdown}
              byTimeframe={approvalsByTf}
              centerValue={monthSummary?.approvalsTotal ?? 0}
              centerLabel="REQUESTS"
              unit="requests"
              height={176}
            />
          </ChartCard>

          <ChartCard
            title="Audit & Security Activity"
            total={monthSummary?.auditEvents ?? recentAuditActions}
            totalUnit="Events"
            href="/audit"
            showTimeframeSelector
            kpiByTimeframe={auditKpiByTf}
            badges={[
              {
                label: "Critical",
                value: monthSummary?.criticalAuditEvents ?? 0,
                tone: (monthSummary?.criticalAuditEvents ?? 0) > 0 ? "error" : "success",
                href: "/audit",
              },
              {
                label: "Warning",
                value: monthSummary?.warningAuditEvents ?? 0,
                tone: (monthSummary?.warningAuditEvents ?? 0) > 0 ? "warning" : "neutral",
              },
              ...auditCategories.slice(0, 3).map((c) => ({
                label: c.label,
                value: c.value,
                tone: c.tone,
              })),
            ]}
            className="md:col-span-1 lg:col-span-7"
          >
            <DailyTrendAreaChart
              mode="audit"
              auditData={auditTrend}
              auditByTimeframe={auditTrendByTf}
              height={176}
            />
          </ChartCard>
        </div>
      </div>
    </div>
  );
}
