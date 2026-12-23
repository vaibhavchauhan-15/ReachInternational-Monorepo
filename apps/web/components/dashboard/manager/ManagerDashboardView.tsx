import React from "react";
import { getManagerDashboard } from "@/lib/data/dashboard";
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

interface ManagerDashboardViewProps {
  userId: string;
  userName: string;
}

export async function ManagerDashboardView({
  userId,
  userName,
}: ManagerDashboardViewProps) {
  const data = await getManagerDashboard(userId);
  const totalFleet = data?.machineUtilization?.total ?? 0;
  const rentedFleet = data?.machineUtilization?.rented ?? 0;
  const spareFleet = data?.machineUtilization?.spare ?? 0;
  const breakdownFleet = data?.machineUtilization?.breakdown ?? 0;
  const activeAssignments = data?.activeAssignments ?? 0;
  const todayLogs = data?.operationsToday?.totalLogs ?? 0;
  const todayHours = data?.operationsToday?.totalHours ?? 0;
  const totalClients = data?.totalClients ?? 0;
  const alerts = data?.alerts ?? [];
  const analytics = data?.analytics;

  const byTf = analytics?.byTimeframe;
  const monthSlice = byTf?.month;
  const dailyTrend = monthSlice?.dailyTrend ?? analytics?.dailyTrend ?? [];
  const fleetStatus = monthSlice?.fleetStatus ?? analytics?.fleetStatus ?? [];
  const meterAgeHistogram = monthSlice?.meterAgeHistogram ?? analytics?.meterAgeHistogram ?? [];
  const shiftHistogram = monthSlice?.shiftDurationHistogram ?? analytics?.shiftDurationHistogram ?? [];
  const topClients = monthSlice?.topClients ?? analytics?.topClients ?? [];

  const dailyTrendByTf = pickTimeframeField(byTf, "dailyTrend");
  const fleetByTf = pickTimeframeField(byTf, "fleetStatus");
  const meterAgeByTf = pickTimeframeField(byTf, "meterAgeHistogram");
  const shiftHistByTf = pickTimeframeField(byTf, "shiftDurationHistogram");
  const topClientsByTf = pickTimeframeField(byTf, "topClients");

  const monthSummary = byTf?.month?.summary;
  const topClientsTotalHours = topClients.reduce((sum, c) => sum + c.value, 0);
  const rentPct = totalFleet > 0 ? Math.round((rentedFleet / totalFleet) * 100) : 0;

  const trendKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: formatChartHours(s.summary.runningHours),
    badges: [
      { label: "Entries", value: s.summary.logs, tone: "info" as const, href: "/running-logs" },
      {
        label: "Overtime",
        value: formatChartHours(s.summary.overtimeHours ?? 0),
        tone: (s.summary.overtimeHours ?? 0) > 0 ? ("warning" as const) : ("neutral" as const),
      },
      { label: "Active Shifts", value: activeAssignments, tone: "primary" as const, href: "/operations" },
    ],
  }));

  const fleetKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: `${s.summary.rentPct}%`,
    unit: "Rented",
    badges: [
      { label: "Spare", value: s.summary.spareMachines, tone: "warning" as const },
      { label: "Available", value: s.summary.availableMachines ?? 0, tone: "info" as const },
      {
        label: "Breakdowns",
        value: s.summary.breakdownMachines,
        tone: s.summary.breakdownMachines > 0 ? ("error" as const) : ("success" as const),
      },
    ],
  }));

  const outcomesKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.logs,
    unit: "Entries",
    badges: [
      {
        label: "Breakdowns",
        value: s.summary.breakdowns ?? 0,
        tone: (s.summary.breakdowns ?? 0) > 0 ? ("error" as const) : ("success" as const),
      },
      {
        label: "Overtime",
        value: s.summary.overtimeEntries ?? 0,
        tone: (s.summary.overtimeEntries ?? 0) > 0 ? ("warning" as const) : ("neutral" as const),
      },
      {
        label: "Standby",
        value: s.summary.standbyEntries ?? 0,
        tone: (s.summary.standbyEntries ?? 0) > 0 ? ("info" as const) : ("neutral" as const),
      },
    ],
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

  const shiftHistKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.shiftCount,
    unit: "Entries",
  }));

  const meterKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.fleetCount,
    unit: "Units",
    badges:
      (s.summary.highWearMachines ?? 0) > 0
        ? [{ label: "≥6k h Wear", value: s.summary.highWearMachines ?? 0, tone: "warning" as const, href: "/machines" }]
        : undefined,
  }));

  return (
    <div className="space-y-4 sm:space-y-5">
      <DashboardHeader userName={userName} role="manager" />

      {/* Critical & Operational Alerts */}
      <AlertWidget alerts={alerts} />

      {/* Fleet Utilization & Production Analytics */}
      <div>
        <h2 className="text-xs font-semibold font-mono text-[var(--color-body)] uppercase tracking-wider mb-2.5 sm:mb-3">
          Fleet Utilization &amp; Production Analytics
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-3 sm:gap-3.5 lg:gap-4">
          {/* 1. Area/Line Chart: Daily Running & Overtime Hours */}
          <ChartCard
            title="Daily Running & Overtime Hours"
            total={formatChartHours(monthSummary?.runningHours ?? todayHours)}
            href="/running-logs"
            showTimeframeSelector
            kpiByTimeframe={trendKpiByTf}
            badges={[
              { label: "Entries", value: monthSummary?.logs ?? todayLogs, tone: "info", href: "/running-logs" },
              {
                label: "Overtime",
                value: formatChartHours(monthSummary?.overtimeHours ?? 0),
                tone: (monthSummary?.overtimeHours ?? 0) > 0 ? "warning" : "neutral",
              },
              { label: "Active Shifts", value: activeAssignments, tone: "primary", href: "/operations" },
            ]}
            className="md:col-span-2 lg:col-span-7"
          >
            <DailyTrendAreaChart mode="hours" data={dailyTrend} byTimeframe={dailyTrendByTf} height={176} />
          </ChartCard>

          {/* 2. Donut Chart: Fleet Commercial Utilization */}
          <ChartCard
            title="Fleet Commercial Utilization"
            total={`${monthSummary?.rentPct ?? rentPct}%`}
            totalUnit="Rented"
            href="/machines"
            showTimeframeSelector
            kpiByTimeframe={fleetKpiByTf}
            badges={[
              { label: "Spare", value: monthSummary?.spareMachines ?? spareFleet, tone: "warning" },
              { label: "Available", value: monthSummary?.availableMachines ?? 0, tone: "info" },
              {
                label: "Breakdowns",
                value: monthSummary?.breakdownMachines ?? breakdownFleet,
                tone: (monthSummary?.breakdownMachines ?? breakdownFleet) > 0 ? "error" : "success",
              },
            ]}
            className="md:col-span-2 lg:col-span-5"
          >
            <CompositionDonutChart
              items={fleetStatus}
              byTimeframe={fleetByTf}
              centerValue={monthSummary?.fleetCount ?? totalFleet}
              centerLabel="FLEET"
              unit="machines"
              height={176}
            />
          </ChartCard>

          {/* 3. Dual-Line Chart: Daily Entries & Breakdown Incidents */}
          <ChartCard
            title="Daily Entries & Breakdown Incidents"
            total={monthSummary?.logs ?? todayLogs}
            totalUnit="Entries"
            href="/operations"
            showTimeframeSelector
            kpiByTimeframe={outcomesKpiByTf}
            badges={[
              {
                label: "Breakdowns",
                value: monthSummary?.breakdowns ?? breakdownFleet,
                tone: (monthSummary?.breakdowns ?? breakdownFleet) > 0 ? "error" : "success",
              },
              {
                label: "Overtime",
                value: monthSummary?.overtimeEntries ?? 0,
                tone: (monthSummary?.overtimeEntries ?? 0) > 0 ? "warning" : "neutral",
              },
              {
                label: "Standby",
                value: monthSummary?.standbyEntries ?? 0,
                tone: (monthSummary?.standbyEntries ?? 0) > 0 ? "info" : "neutral",
              },
            ]}
            className="md:col-span-1 lg:col-span-6"
          >
            <DailyTrendAreaChart mode="outcomes" data={dailyTrend} byTimeframe={dailyTrendByTf} height={176} />
          </ChartCard>

          {/* 4. Horizontal Bar Chart: Running Hours by Client Worksite */}
          <ChartCard
            title="Running Hours by Client Worksite"
            total={formatChartHours(topClientsTotalHours)}
            href="/clients"
            showTimeframeSelector
            kpiByTimeframe={clientsKpiByTf}
            badges={
              byTf
                ? [
                    {
                      label: "Active Clients",
                      value: `${monthSummary?.activeClients ?? topClients.length}/${topClients.length || monthSummary?.totalClients || totalClients || topClients.length}`,
                      tone: (monthSummary?.activeClients ?? topClients.length) > 0 ? "info" : "neutral",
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
              scrollAriaLabel="Running hours by client worksite"
            />
          </ChartCard>

          {/* 5. Histogram: Operating Hours per Shift */}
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

          {/* 6. Histogram: Machine Hour-Meter Wear Distribution */}
          <ChartCard
            title="Machine Hour-Meter Wear Distribution"
            total={monthSummary?.fleetCount ?? totalFleet}
            totalUnit="Units"
            href="/machines"
            showTimeframeSelector
            kpiByTimeframe={meterKpiByTf}
            badges={
              (monthSummary?.highWearMachines ?? 0) > 0
                ? [{ label: "≥6k h Wear", value: monthSummary?.highWearMachines ?? 0, tone: "warning", href: "/machines" }]
                : undefined
            }
            className="md:col-span-1 lg:col-span-6"
          >
            <DistributionHistogramChart
              bins={meterAgeHistogram}
              byTimeframe={meterAgeByTf}
              unitLabel="machines"
              height={172}
            />
          </ChartCard>
        </div>
      </div>
    </div>
  );
}
