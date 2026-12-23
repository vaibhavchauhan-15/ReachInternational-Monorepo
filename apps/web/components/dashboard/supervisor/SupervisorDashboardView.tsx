import React from "react";
import { getSupervisorDashboard } from "@/lib/data/dashboard";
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
  CoverageRadialGauge,
} from "../charts";

interface SupervisorDashboardViewProps {
  userId: string;
  userName: string;
}

export async function SupervisorDashboardView({
  userId,
  userName,
}: SupervisorDashboardViewProps) {
  const data = await getSupervisorDashboard(userId);
  const submitted = data?.todayLogs?.submitted ?? 0;
  const pending = data?.todayLogs?.pending ?? 0;
  const assignedMachines = data?.assignedMachines ?? 0;
  const assignedOperators = data?.assignedOperators ?? 0;
  const agedPending = data?.agedPending ?? 0;
  const breakdowns = data?.breakdowns ?? 0;
  const overtimeEntries = data?.overtimeEntries ?? 0;
  const alerts = data?.alerts ?? [];
  const analytics = data?.analytics;

  const byTf = analytics?.byTimeframe;
  const monthSlice = byTf?.month;
  const dailyTrend = monthSlice?.dailyTrend ?? analytics?.dailyTrend ?? [];
  const shiftHistogram = monthSlice?.shiftDurationHistogram ?? analytics?.shiftDurationHistogram ?? [];
  const topMachines = monthSlice?.topMachines ?? analytics?.topMachines ?? [];
  const fleetStatus = monthSlice?.fleetStatus ?? analytics?.fleetStatus ?? [];
  const topOperators = monthSlice?.topOperators ?? analytics?.topOperators ?? [];

  const dailyTrendByTf = pickTimeframeField(byTf, "dailyTrend");
  const shiftHistByTf = pickTimeframeField(byTf, "shiftDurationHistogram");
  const topMachinesByTf = pickTimeframeField(byTf, "topMachines");
  const fleetByTf = pickTimeframeField(byTf, "fleetStatus");
  const topOpsByTf = pickTimeframeField(byTf, "topOperators");

  const monthSummary = byTf?.month?.summary;
  const daySummary = byTf?.["1d"]?.summary;
  const topMachinesTotalHours = topMachines.reduce((sum, m) => sum + m.value, 0);

  const logsKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.logs,
    unit: "Entries",
    badges: [
      { label: "Active Ops", value: assignedOperators, tone: "info" as const, href: "/users" },
      {
        label: "Breakdowns",
        value: s.summary.breakdowns,
        tone: s.summary.breakdowns > 0 ? ("error" as const) : ("success" as const),
      },
      {
        label: "Overtime",
        value: s.summary.overtimeEntries,
        tone: s.summary.overtimeEntries > 0 ? ("warning" as const) : ("neutral" as const),
      },
      {
        label: "Assisted",
        value: s.summary.assistedEntries ?? 0,
        tone: (s.summary.assistedEntries ?? 0) > 0 ? ("primary" as const) : ("neutral" as const),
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
    tone: s.summary.pending > 0 ? ("warning" as const) : ("success" as const),
  }));

  const complianceKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: `${s.summary.submitted}/${s.summary.totalOperators ?? assignedOperators}`,
    unit: "Ops",
    badges: [
      {
        label: "Pending",
        value: s.summary.pending,
        tone: s.summary.pending > 0 ? ("warning" as const) : ("success" as const),
      },
      {
        label: "Conflicts",
        value: s.summary.conflicts ?? 0,
        tone: (s.summary.conflicts ?? 0) > 0 ? ("error" as const) : ("neutral" as const),
      },
      {
        label: "Aged ≥3d",
        value: s.summary.agedPending ?? agedPending,
        tone: (s.summary.agedPending ?? agedPending) > 0 ? ("error" as const) : ("success" as const),
      },
    ],
  }));

  const fleetKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.fleetCount ?? assignedMachines,
    unit: "Active",
  }));

  const machinesKpiByTf = mapTimeframeEntries(byTf, (s) => {
    const sumHours = s.topMachines.reduce((acc, m) => acc + m.value, 0);
    return {
      value: formatChartHours(sumHours),
      badges: [
        {
          label: "Active Units",
          value: `${s.summary.activeMachines}/${s.topMachines.length || assignedMachines}`,
          tone: s.summary.activeMachines > 0 ? ("info" as const) : ("neutral" as const),
          href: "/machines",
        },
      ],
    };
  });

  const opsKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.activeOperatorsCount ?? assignedOperators,
    unit: "Active",
  }));

  const histKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.shiftCount,
    unit: "Entries",
  }));

  return (
    <div className="space-y-4 sm:space-y-5">
      <DashboardHeader userName={userName} role="supervisor" />

      {/* Critical & Team Alerts */}
      <AlertWidget alerts={alerts} />

      {/* Supervised Fleet & Team Live Analytics */}
      <div>
        <h2 className="text-xs font-semibold font-mono text-[var(--color-body)] uppercase tracking-wider mb-2.5 sm:mb-3">
          Supervised Fleet &amp; Team Analytics
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-3 sm:gap-3.5 lg:gap-4">
          {/* 1. Dual-Line Chart: Team Entries & Breakdown Incidents */}
          <ChartCard
            title="Team Entries & Breakdown Incidents"
            total={monthSummary?.logs ?? 0}
            totalUnit="Entries"
            href="/operations"
            showTimeframeSelector
            kpiByTimeframe={logsKpiByTf}
            badges={[
              { label: "Active Ops", value: assignedOperators, tone: "info", href: "/users" },
              {
                label: "Breakdowns",
                value: monthSummary?.breakdowns ?? breakdowns,
                tone: (monthSummary?.breakdowns ?? breakdowns) > 0 ? "error" : "success",
              },
              {
                label: "Overtime",
                value: monthSummary?.overtimeEntries ?? overtimeEntries,
                tone: (monthSummary?.overtimeEntries ?? overtimeEntries) > 0 ? "warning" : "neutral",
              },
              {
                label: "Assisted",
                value: monthSummary?.assistedEntries ?? 0,
                tone: (monthSummary?.assistedEntries ?? 0) > 0 ? "primary" : "neutral",
              },
            ]}
            className="md:col-span-2 lg:col-span-7"
          >
            <DailyTrendAreaChart mode="outcomes" data={dailyTrend} byTimeframe={dailyTrendByTf} height={176} />
          </ChartCard>

          {/* 2. Coverage Ring: Team Log Compliance */}
          <ChartCard
            title="Team Log Compliance"
            total={`${submitted}/${assignedOperators}`}
            totalUnit="Ops"
            href="/operations"
            defaultTimeframe="1d"
            showTimeframeSelector
            kpiByTimeframe={complianceKpiByTf}
            badges={[
              { label: "Pending", value: pending, tone: pending > 0 ? "warning" : "success" },
              {
                label: "Conflicts",
                value: daySummary?.conflicts ?? 0,
                tone: (daySummary?.conflicts ?? 0) > 0 ? "error" : "neutral",
              },
              {
                label: "Aged ≥3d",
                value: daySummary?.agedPending ?? agedPending,
                tone: (daySummary?.agedPending ?? agedPending) > 0 ? "error" : "success",
              },
            ]}
            className="md:col-span-2 lg:col-span-5"
          >
            <CoverageRadialGauge
              completed={submitted}
              total={assignedOperators}
              byTimeframe={complianceGaugeByTf}
              label={pending > 0 ? `${pending} Operator Logs Pending` : "100% Logs Submitted"}
              sublabel={`Monitoring ${assignedMachines} machine(s) and ${assignedOperators} field operator(s).`}
              tone={pending > 0 ? "warning" : "success"}
              size={122}
            />
          </ChartCard>

          {/* 3. Donut Chart: Supervised Fleet Health */}
          <ChartCard
            title="Supervised Fleet Health"
            total={monthSummary?.fleetCount ?? assignedMachines}
            totalUnit="Active"
            href="/machines"
            showTimeframeSelector
            kpiByTimeframe={fleetKpiByTf}
            className="md:col-span-1 lg:col-span-6"
          >
            <CompositionDonutChart
              items={fleetStatus}
              byTimeframe={fleetByTf}
              centerValue={monthSummary?.fleetCount ?? assignedMachines}
              centerLabel="MACHINES"
              unit="machines"
              height={176}
            />
          </ChartCard>

          {/* 4. Horizontal Rank Bar: Supervised Machines by Running Hours */}
          <ChartCard
            title="Supervised Machines by Running Hours"
            total={formatChartHours(topMachinesTotalHours)}
            href="/machines"
            showTimeframeSelector
            kpiByTimeframe={machinesKpiByTf}
            badges={[
              {
                label: "Active Units",
                value: `${monthSummary?.activeMachines ?? assignedMachines}/${topMachines.length || assignedMachines}`,
                tone: (monthSummary?.activeMachines ?? assignedMachines) > 0 ? "info" : "neutral",
                href: "/machines",
              },
            ]}
            className="md:col-span-1 lg:col-span-6"
          >
            <HorizontalRankBarChart
              items={topMachines}
              byTimeframe={topMachinesByTf}
              unit="h"
              secondaryLabel="entries"
              height={180}
              scrollAriaLabel="Supervised machines by running hours"
            />
          </ChartCard>

          {/* 5. Horizontal Rank Bar: Top Team Operators by Hours */}
          <ChartCard
            title="Top Team Operators by Hours"
            total={monthSummary?.activeOperatorsCount ?? assignedOperators}
            totalUnit="Active"
            href="/attendance"
            showTimeframeSelector
            kpiByTimeframe={opsKpiByTf}
            className="md:col-span-1 lg:col-span-6"
          >
            <HorizontalRankBarChart
              items={topOperators}
              byTimeframe={topOpsByTf}
              unit="h"
              secondaryLabel="shifts"
              height={180}
              scrollAriaLabel="Top team operators by hours"
            />
          </ChartCard>

          {/* 6. Histogram: Team Operating Hours per Shift */}
          <ChartCard
            title="Team Operating Hours per Shift"
            total={monthSummary?.shiftCount ?? 0}
            totalUnit="Entries"
            href="/running-logs"
            showTimeframeSelector
            kpiByTimeframe={histKpiByTf}
            className="md:col-span-1 lg:col-span-6"
          >
            <DistributionHistogramChart
              bins={shiftHistogram}
              byTimeframe={shiftHistByTf}
              unitLabel="entries"
              height={172}
            />
          </ChartCard>
        </div>
      </div>
    </div>
  );
}
