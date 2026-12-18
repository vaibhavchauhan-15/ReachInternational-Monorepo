import React from "react";
import Link from "next/link";
import { getOperatorDashboard } from "@/lib/data/dashboard";
import {
  formatChartHours,
  formatTo12Hour,
  getShiftDisplayTitle,
  mapTimeframeEntries,
  pickTimeframeField,
} from "@reachinternational/utils";
import { Card } from "@/components/ui/Card";
import { DashboardHeader } from "../shared";
import {
  ChartCard,
  DailyTrendAreaChart,
  CompositionDonutChart,
  DistributionHistogramChart,
  CoverageRadialGauge,
} from "../charts";
import {
  Gauge,
  Clock,
  ArrowRight,
  Timer,
  Moon,
} from "lucide-react";
import { cn } from "@/lib/utils";

interface OperatorDashboardViewProps {
  userId: string;
  userName: string;
}

export async function OperatorDashboardView({
  userId,
  userName,
}: OperatorDashboardViewProps) {
  const data = await getOperatorDashboard(userId);
  const isSubmitted = data?.today?.entryStatus === "submitted";
  const isPartial = data?.today?.entryStatus === "partial";
  const submittedCount = data?.today?.submittedCount ?? 0;
  const hasShifts = Boolean(data?.assigned_shifts && data.assigned_shifts.length > 0);
  const totalAssignedCount =
    data?.today?.totalAssignedCount ?? (data?.assigned_shifts ? data.assigned_shifts.length : 0);
  const totalRunningHoursToday = data?.today?.totalRunningHoursToday ?? 0;
  const lastHmr = data?.today?.lastHmr ?? null;
  const hasMachine = data?.hasMachine ?? Boolean(data?.machine);
  const hasClient = data?.hasClient ?? Boolean(data?.client);
  const hasNoAssignments = !hasShifts && !hasMachine && !hasClient;
  const analytics = data?.analytics;
  const byTf = analytics?.byTimeframe;
  const monthSlice = byTf?.month;
  const dailyTrend = monthSlice?.dailyTrend ?? analytics?.dailyTrend ?? [];
  const shiftHistogram = monthSlice?.shiftDurationHistogram ?? analytics?.shiftDurationHistogram ?? [];
  const shiftMix = monthSlice?.shiftMix ?? analytics?.shiftMix ?? [];
  const pending7d = monthSlice?.summary?.pending7d ?? analytics?.pending7d ?? 0;
  const total30dHours = dailyTrend.reduce((sum, d) => sum + d.runningHours, 0);

  const dailyTrendByTf = pickTimeframeField(byTf, "dailyTrend");
  const shiftHistByTf = pickTimeframeField(byTf, "shiftDurationHistogram");
  const shiftMixByTf = pickTimeframeField(byTf, "shiftMix");

  const coverageGaugeByTf = mapTimeframeEntries(byTf, (s, tf, meta) => ({
    completed: s.coverage.submitted,
    total: s.coverage.total,
    label:
      tf === "1d"
        ? s.coverage.pending === 0 && s.coverage.total > 0
          ? "All Shifts Logged"
          : "Shifts Remaining"
        : `${s.coverage.submitted} Shift Logs (${meta.shortLabel})`,
    sublabel:
      tf === "1d"
        ? `${s.coverage.submitted} of ${s.coverage.total} assigned shift(s) recorded`
        : tf === "week"
        ? `${s.coverage.pending} pending in 7-day rolling window · ${s.coverage.runningHours.toFixed(1)}h logged`
        : `${s.coverage.runningHours.toFixed(1)}h total running hours in ${meta.description.toLowerCase()}`,
    tone:
      s.coverage.total > 0 && s.coverage.submitted >= s.coverage.total
        ? ("success" as const)
        : s.coverage.submitted > 0
        ? ("warning" as const)
        : ("primary" as const),
  }));

  const trendKpiByTf = mapTimeframeEntries(byTf, (s) => {
    const normalH = s.summary.normalHours ?? Math.max(s.summary.runningHours - (s.summary.overtimeHours ?? 0), 0);
    const otH = s.summary.overtimeHours ?? 0;
    const daysLogged = s.summary.daysLogged ?? 0;
    return {
      value: formatChartHours(s.summary.runningHours),
      badges: [
        { label: "Normal", value: formatChartHours(normalH), tone: "success" as const },
        { label: "Overtime", value: formatChartHours(otH), tone: otH > 0 ? ("info" as const) : ("neutral" as const) },
        { label: "Days Logged", value: daysLogged, tone: "primary" as const, href: "/attendance" },
      ],
    };
  });

  const coverageKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: formatChartHours(s.coverage.runningHours),
    badges: [
      { label: "Logged", value: `${s.coverage.submitted}/${s.coverage.total}`, tone: "success" as const },
      {
        label: "Pending (7d)",
        value: s.summary.pending7d ?? pending7d,
        tone: (s.summary.pending7d ?? pending7d) > 0 ? ("warning" as const) : ("success" as const),
        href: "/operations",
      },
      ...(lastHmr != null
        ? [{ label: "Last HMR", value: `${lastHmr.toFixed(1)} h`, tone: "neutral" as const }]
        : []),
    ],
  }));

  const outcomesKpiByTf = mapTimeframeEntries(byTf, (s) => {
    const bd = s.summary.breakdowns ?? 0;
    const sb = s.summary.standbyEntries ?? 0;
    return {
      value: s.summary.logs,
      unit: "Entries",
      badges: [
        { label: "Breakdowns", value: bd, tone: bd > 0 ? ("error" as const) : ("success" as const) },
        { label: "Standby", value: sb, tone: sb > 0 ? ("warning" as const) : ("neutral" as const) },
      ],
    };
  });

  const shiftMixKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.logs,
    unit: "Shifts",
  }));

  const histKpiByTf = mapTimeframeEntries(byTf, (s) => ({
    value: s.summary.shiftCount,
    unit: "Entries",
  }));

  const monthSummary = byTf?.month?.summary;
  const daySummary = byTf?.["1d"]?.summary;

  return (
    <div className="space-y-4 sm:space-y-5">
      <DashboardHeader
        userName={userName}
        role="operator"
      />

      {/* Today's Assigned Shifts (Single Unified Card) */}
      <div>
        <h2 className="text-xs font-semibold font-mono text-[var(--color-body)] uppercase tracking-wider mb-2.5 sm:mb-3">
          Today&apos;s Assigned Shifts ({submittedCount}/{totalAssignedCount})
        </h2>
        <Card
          padding="none"
          data-testid="operator-shift-overview-card"
          className="overflow-hidden rounded-[var(--radius-md)] border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)]"
        >
          {hasShifts ? (
            <div className="divide-y divide-[var(--color-hairline)]">
              {(data?.assigned_shifts || []).map((s, index) => {
                const isLogged = s.is_logged_today;
                const shiftCodeName = getShiftDisplayTitle(s);
                const shiftQuery = s.code
                  ? `&shift=${encodeURIComponent(s.code)}`
                  : "";
                const hasTiming = Boolean(s.start_time && s.end_time);
                const displayStart =
                  formatTo12Hour(s.start_time) || s.start_time || "";
                const displayEnd =
                  formatTo12Hour(s.end_time) || s.end_time || "";
                const timingLabel = hasTiming
                  ? `${displayStart} – ${displayEnd}`
                  : "Flexible timing";

                return (
                  <div
                    key={`${s.code ?? "variable"}-${index}`}
                    className={cn(
                      "px-3.5 sm:px-4 lg:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 transition-colors",
                      isLogged && "bg-emerald-500/[0.04]"
                    )}
                  >
                    <div className="flex flex-col gap-2 sm:gap-1.5 min-w-0 flex-1">
                      <div className="flex items-center justify-between sm:justify-start flex-wrap gap-2">
                        <span className="font-bold text-xs font-mono px-2.5 py-0.5 rounded bg-[var(--color-hairline-soft-surface)] text-[var(--color-ink)] border border-[var(--color-hairline)]">
                          {shiftCodeName}
                        </span>
                        {isLogged ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded-full font-mono shrink-0">
                            Logged
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-400 bg-amber-500/10 border border-amber-500/20 px-2 py-0.5 rounded-full font-mono shrink-0">
                            Ready to Log
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[var(--color-mute)]">
                        <span className="inline-flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5 shrink-0" />
                          <span className="font-mono font-medium text-[var(--color-ink)]">
                            {timingLabel}
                          </span>
                          {hasTiming && s.crosses_midnight && (
                            <Moon
                              className="w-3.5 h-3.5 text-[var(--color-mute)]"
                              aria-label="Overnight shift"
                            />
                          )}
                        </span>

                        {isLogged && (
                          <span className="inline-flex items-center gap-1">
                            <Timer className="w-3.5 h-3.5 shrink-0" />
                            <span>RT</span>
                            <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                              {s.running_hours_today != null
                                ? `${Number(s.running_hours_today.toFixed(1))}h`
                                : "0h"}
                            </span>
                          </span>
                        )}

                        {isLogged && s.end_meter_today != null && (
                          <span className="inline-flex items-center gap-1">
                            <Gauge className="w-3.5 h-3.5 shrink-0" />
                            <span>End</span>
                            <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                              {s.end_meter_today.toFixed(1)} hrs
                            </span>
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="shrink-0 w-full sm:w-auto">
                      {isLogged ? (
                        <Link
                          href={`/operations?tab=history${shiftQuery}`}
                          className="w-full sm:w-auto inline-flex items-center justify-center sm:justify-end gap-1.5 px-3.5 py-2 min-h-[44px] rounded-[var(--radius-sm)] border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] hover:border-[var(--color-ink)]/30 text-xs font-semibold text-[var(--color-link)] hover:text-[var(--color-link-deep)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-link)]"
                        >
                          View Shift Log <ArrowRight className="w-3.5 h-3.5" />
                        </Link>
                      ) : (
                        <Link
                          href={`/operations?tab=entry${shiftQuery}`}
                          className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 min-h-[44px] rounded-[var(--radius-sm)] bg-[var(--color-primary)] text-white hover:bg-[var(--color-primary)]/90 active:scale-[0.98] text-xs font-semibold transition-all shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-link)]"
                        >
                          Log {shiftCodeName} <ArrowRight className="w-3.5 h-3.5" />
                        </Link>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : hasNoAssignments ? (
            <div className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[var(--color-ink)]">
                  No Shifts or Equipment Assigned
                </p>
                <p className="text-xs text-[var(--color-mute)] mt-1 leading-relaxed">
                  You do not have a pre-assigned machine or shift for today. You can select an operated machine from your worksite directly on Operations.
                </p>
              </div>
              <Link
                href="/operations?tab=entry"
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 min-h-[44px] rounded-[var(--radius-sm)] bg-[var(--color-primary)] text-white hover:bg-[var(--color-primary)]/90 active:scale-[0.98] text-xs font-semibold shrink-0 transition-all shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-link)]"
              >
                Enter Daily Shift Log <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          ) : (
            <div className="px-3.5 sm:px-4 lg:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[var(--color-ink)]">
                  No Shifts Assigned
                </p>
                <p className="text-xs text-[var(--color-mute)] mt-0.5">
                  No shift schedule registered for today.
                </p>
              </div>
              <Link
                href="/operations?tab=entry"
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 min-h-[44px] rounded-[var(--radius-sm)] bg-[var(--color-primary)] text-white hover:bg-[var(--color-primary)]/90 active:scale-[0.98] text-xs font-semibold shrink-0 transition-all shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-link)]"
              >
                Enter Daily Shift Log <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          )}
        </Card>
      </div>

      {/* Personal Shift, Hours & Attendance Analytics Bento */}
      <div>
        <h2 className="text-xs font-semibold font-mono text-[var(--color-body)] uppercase tracking-wider mb-2.5 sm:mb-3">
          My Shift &amp; Attendance Analytics
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-3 sm:gap-3.5 lg:gap-4">
          {/* 1. Area/Line Chart: Personal Running & Overtime Hours */}
          <ChartCard
            title="My Running & Overtime Hours"
            total={formatChartHours(monthSummary?.runningHours ?? total30dHours)}
            href="/attendance"
            showTimeframeSelector
            kpiByTimeframe={trendKpiByTf}
            badges={[
              {
                label: "Normal",
                value: formatChartHours(
                  monthSummary?.normalHours ??
                    Math.max((monthSummary?.runningHours ?? total30dHours) - (monthSummary?.overtimeHours ?? 0), 0)
                ),
                tone: "success",
              },
              {
                label: "Overtime",
                value: formatChartHours(monthSummary?.overtimeHours ?? 0),
                tone: (monthSummary?.overtimeHours ?? 0) > 0 ? "info" : "neutral",
              },
              {
                label: "Days Logged",
                value: monthSummary?.daysLogged ?? 0,
                tone: "primary",
                href: "/attendance",
              },
            ]}
            className="md:col-span-2 lg:col-span-7"
          >
            <DailyTrendAreaChart
              mode="hours"
              data={dailyTrend}
              byTimeframe={dailyTrendByTf}
              height={176}
            />
          </ChartCard>

          {/* 2. Radial Gauge: Shift Coverage & 7-Day Rolling Window */}
          <ChartCard
            title="Shift Coverage & 7-Day Window"
            total={formatChartHours(daySummary?.runningHours ?? totalRunningHoursToday)}
            href="/operations"
            defaultTimeframe="1d"
            showTimeframeSelector
            kpiByTimeframe={coverageKpiByTf}
            badges={[
              { label: "Logged", value: `${submittedCount}/${totalAssignedCount}`, tone: "success" },
              {
                label: "Pending (7d)",
                value: pending7d,
                tone: pending7d > 0 ? "warning" : "success",
                href: "/operations",
              },
              ...(lastHmr != null
                ? [{ label: "Last HMR", value: `${lastHmr.toFixed(1)} h`, tone: "neutral" as const }]
                : []),
            ]}
            className="md:col-span-1 lg:col-span-5"
          >
            <CoverageRadialGauge
              completed={submittedCount}
              total={totalAssignedCount}
              byTimeframe={coverageGaugeByTf}
              label={isSubmitted ? "All Shifts Logged" : "Shifts Remaining"}
              sublabel={`${submittedCount} of ${totalAssignedCount} assigned shift(s) recorded`}
              tone={isSubmitted ? "success" : isPartial ? "warning" : "primary"}
              size={116}
            />
          </ChartCard>

          {/* 3. Dual-Line Chart: Personal Entries & Breakdown Incidents */}
          <ChartCard
            title="My Entries & Breakdown Incidents"
            total={monthSummary?.logs ?? 0}
            totalUnit="Entries"
            href="/operations?tab=history"
            showTimeframeSelector
            kpiByTimeframe={outcomesKpiByTf}
            badges={[
              {
                label: "Breakdowns",
                value: monthSummary?.breakdowns ?? 0,
                tone: (monthSummary?.breakdowns ?? 0) > 0 ? "error" : "success",
              },
              {
                label: "Standby",
                value: monthSummary?.standbyEntries ?? 0,
                tone: (monthSummary?.standbyEntries ?? 0) > 0 ? "warning" : "neutral",
              },
            ]}
            className="md:col-span-1 lg:col-span-6 xl:col-span-4"
          >
            <DailyTrendAreaChart
              mode="outcomes"
              data={dailyTrend}
              byTimeframe={dailyTrendByTf}
              height={172}
            />
          </ChartCard>

          {/* 4. Donut Chart: Attendance & Shift Outcome Mix */}
          <ChartCard
            title="My Attendance & Shift Mix"
            total={monthSummary?.logs ?? 0}
            totalUnit="Shifts"
            href="/attendance"
            showTimeframeSelector
            kpiByTimeframe={shiftMixKpiByTf}
            className="md:col-span-1 lg:col-span-6 xl:col-span-4"
          >
            <CompositionDonutChart
              items={shiftMix}
              byTimeframe={shiftMixByTf}
              centerValue={monthSummary?.logs ?? 0}
              centerLabel="SHIFTS"
              unit="shifts"
              height={172}
            />
          </ChartCard>

          {/* 5. Histogram: Operating Hours per Shift */}
          <ChartCard
            title="Operating Hours per Shift"
            total={monthSummary?.shiftCount ?? 0}
            totalUnit="Entries"
            href="/operations?tab=history"
            showTimeframeSelector
            kpiByTimeframe={histKpiByTf}
            className="md:col-span-1 lg:col-span-12 xl:col-span-4"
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
