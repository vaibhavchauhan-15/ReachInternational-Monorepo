import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

import { resolveMigrationPath } from "../../scripts/lib/migration-path.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");

console.log("================================================================");
console.log("  DASHBOARD LIVE ANALYTICS & WEB/MOBILE PARITY VERIFICATION");
console.log("================================================================");

let passed = 0;
function check(name, fn) {
  fn();
  console.log(`  ✓ ${name}`);
  passed++;
}

const read = (rel) =>
  fs
    .readFileSync(rel.startsWith("supabase/") ? resolveMigrationPath(rel, repoRoot) : path.join(repoRoot, rel), "utf8")
    .replace(/\r\n/g, "\n");

// 1. Shared Types Contract
check("packages/types: exports all live analytics DTOs", () => {
  const src = read("packages/types/src/dashboard.ts");
  for (const sym of [
    "DashboardTimeframe",
    "DashboardChartTone",
    "DashboardDailyMetricPoint",
    "DashboardSeriesItem",
    "DashboardHistogramBin",
    "DashboardAuditTrendPoint",
    "SuperAdminTimeframeSlice",
    "AdminTimeframeSlice",
    "ManagerTimeframeSlice",
    "SupervisorTimeframeSlice",
    "HRTimeframeSlice",
    "OperatorTimeframeSlice",
    "SuperAdminAnalyticsDTO",
    "AdminAnalyticsDTO",
    "ManagerAnalyticsDTO",
    "SupervisorAnalyticsDTO",
    "HRAnalyticsDTO",
    "OperatorAnalyticsDTO",
  ]) {
    assert(src.includes(sym), `Missing shared type ${sym}`);
  }
});

// 2b. Timeframe Migration 287 Security & Coverage
check("supabase/migrations/287: defines timeframe helpers, revokes REST access, and extends all 6 RPCs", () => {
  const sql = read("supabase/migrations/287_dashboard_timeframe_analytics.sql");
  for (const fn of [
    "_dash_tf_days",
    "_dash_trend_by_timeframe",
    "_dash_fleet_status_by_timeframe",
    "_dash_meter_age_histogram_by_timeframe",
    "_dash_role_distribution_by_timeframe",
    "_dash_audit_trend_by_timeframe",
    "_dash_audit_categories_by_timeframe",
    "_dash_profile_requests_by_timeframe",
    "_dash_top_machines_by_timeframe",
  ]) {
    assert(sql.includes(`CREATE OR REPLACE FUNCTION public.${fn}`), `Missing helper ${fn}`);
    assert(sql.includes(`REVOKE ALL ON FUNCTION public.${fn}`), `Missing REVOKE on ${fn}`);
  }
  for (const tf of ["'1d'", "'week'", "'month'", "'year'"]) {
    assert(sql.includes(tf), `Migration 287 must handle timeframe ${tf}`);
  }
  for (const rpc of [
    "get_super_admin_dashboard",
    "get_admin_dashboard",
    "get_manager_dashboard",
    "get_supervisor_dashboard",
    "get_hr_dashboard",
    "get_operator_dashboard",
  ]) {
    assert(sql.includes(`CREATE OR REPLACE FUNCTION public.${rpc}`), `Missing RPC ${rpc}`);
  }
});

// 2c. Role Analytics Migrations 288-293 Security & Coverage
check("supabase/migrations/288-293: define per-role helpers with REVOKE ALL and updated RPCs", () => {
  const migrationChecks = [
    ["supabase/migrations/288_dashboard_operator_analytics.sql", ["_dash_operator_7d_pending", "_dash_operator_shift_mix_by_timeframe"], "get_operator_dashboard"],
    ["supabase/migrations/289_dashboard_supervisor_analytics.sql", ["_dash_supervisor_fleet_status_by_timeframe", "_dash_supervisor_top_operators_by_timeframe", "_dash_supervisor_aged_pending"], "get_supervisor_dashboard"],
    ["supabase/migrations/290_dashboard_hr_analytics.sql", ["_dash_hr_documents_by_timeframe", "_dash_hr_payroll_status_by_timeframe", "_dash_hr_hiring_pipeline_by_timeframe"], "get_hr_dashboard"],
    ["supabase/migrations/291_dashboard_manager_analytics.sql", [], "get_manager_dashboard"],
    ["supabase/migrations/292_dashboard_admin_analytics.sql", ["_dash_approvals_breakdown_by_timeframe"], "get_admin_dashboard"],
    ["supabase/migrations/293_dashboard_super_admin_analytics.sql", ["_dash_audit_severity_by_timeframe"], "get_super_admin_dashboard"],
  ];
  for (const [rel, fns, rpc] of migrationChecks) {
    const sql = read(rel);
    for (const fn of fns) {
      assert(sql.includes(`CREATE OR REPLACE FUNCTION public.${fn}`), `${rel} missing helper ${fn}`);
      assert(sql.includes(`REVOKE ALL ON FUNCTION public.${fn}`), `${rel} missing REVOKE on ${fn}`);
    }
    assert(sql.includes(`CREATE OR REPLACE FUNCTION public.${rpc}`), `${rel} missing RPC ${rpc}`);
  }
});

// 2. Database Migration 285 Security & Coverage
check("supabase/migrations/285: defines analytics helpers & revokes direct REST access", () => {
  const sql = read("supabase/migrations/285_dashboard_live_analytics_rpcs.sql");
  for (const fn of [
    "_dash_daily_trend",
    "_dash_fleet_status",
    "_dash_shift_duration_histogram",
    "_dash_meter_age_histogram",
    "_dash_top_clients",
    "_dash_role_distribution",
    "_dash_audit_trend",
    "_dash_audit_categories",
    "_dash_profile_requests_breakdown",
  ]) {
    assert(sql.includes(`CREATE OR REPLACE FUNCTION public.${fn}`), `Missing helper ${fn}`);
    assert(sql.includes(`REVOKE ALL ON FUNCTION public.${fn}`), `Missing REVOKE on ${fn}`);
  }
  for (const rpc of [
    "get_super_admin_dashboard",
    "get_admin_dashboard",
    "get_manager_dashboard",
    "get_supervisor_dashboard",
    "get_hr_dashboard",
    "get_operator_dashboard",
  ]) {
    assert(sql.includes(`CREATE OR REPLACE FUNCTION public.${rpc}`), `Missing RPC ${rpc}`);
  }
});

// 3. Web Recharts Components Token & Hydration Guard
check("apps/web: all 6 chart primitives exist, use Geist CSS vars, and guard SSR mount", () => {
  const chartFiles = [
    "apps/web/components/dashboard/charts/chart-theme.tsx",
    "apps/web/components/dashboard/charts/ChartTooltip.tsx",
    "apps/web/components/dashboard/charts/TimeframeDropdown.tsx",
    "apps/web/components/dashboard/charts/ChartCard.tsx",
    "apps/web/components/dashboard/charts/DailyTrendAreaChart.tsx",
    "apps/web/components/dashboard/charts/DistributionHistogramChart.tsx",
    "apps/web/components/dashboard/charts/CompositionDonutChart.tsx",
    "apps/web/components/dashboard/charts/HorizontalRankBarChart.tsx",
    "apps/web/components/dashboard/charts/CoverageRadialGauge.tsx",
  ];
  for (const rel of chartFiles) {
    const src = read(rel);
    assert(!/['"]#[0-9a-fA-F]{3,8}['"]/.test(src), `${rel} must not hardcode hex colors`);
    assert(src.includes("var(--color-"), `${rel} must use Geist CSS color variables`);
  }
  const shimSrc = read("apps/web/components/dashboard/charts/ShiftOutcomesBarChart.tsx");
  assert(
    shimSrc.includes("DailyTrendAreaChart") && shimSrc.includes('mode="outcomes"'),
    "ShiftOutcomesBarChart.tsx must delegate directly to DailyTrendAreaChart mode=\"outcomes\""
  );
  const themeSrc = read("apps/web/components/dashboard/charts/chart-theme.tsx");
  assert(themeSrc.includes("useSyncExternalStore"), "useChartMounted must use hydration-safe useSyncExternalStore");
});

// 4. Web Role Views Analytics Coverage
check("apps/web: all 6 canonical role dashboard views render line-graph DailyTrendAreaChart & role-specific ChartCard analytics", () => {
  const expectations = [
    ["apps/web/components/dashboard/super-admin/SuperAdminDashboardView.tsx", ["DailyTrendAreaChart", "CompositionDonutChart", "HorizontalRankBarChart"]],
    ["apps/web/components/dashboard/admin/AdminDashboardView.tsx", ["DailyTrendAreaChart", "CompositionDonutChart", "DistributionHistogramChart", "HorizontalRankBarChart"]],
    ["apps/web/components/dashboard/manager/ManagerDashboardView.tsx", ["DailyTrendAreaChart", "CompositionDonutChart", "HorizontalRankBarChart", "DistributionHistogramChart"]],
    ["apps/web/components/dashboard/supervisor/SupervisorDashboardView.tsx", ["CoverageRadialGauge", "CompositionDonutChart", "DailyTrendAreaChart", "DistributionHistogramChart", "HorizontalRankBarChart"]],
    ["apps/web/components/dashboard/hr/HRDashboardView.tsx", ["DailyTrendAreaChart", "CompositionDonutChart", "HorizontalRankBarChart", "DistributionHistogramChart"]],
    ["apps/web/components/dashboard/operator/OperatorDashboardView.tsx", ["CoverageRadialGauge", "DailyTrendAreaChart", "CompositionDonutChart", "DistributionHistogramChart"]],
  ];
  for (const [rel, comps] of expectations) {
    const src = read(rel);
    assert(src.includes("ChartCard"), `${rel} must use ChartCard`);
    assert(!src.includes("ShiftOutcomesBarChart"), `${rel} must render DailyTrendAreaChart line graph instead of bar graph`);
    for (const c of comps) {
      assert(src.includes(c), `${rel} must render ${c}`);
    }
  }
});

// 5. Mobile SVG Chart Primitives Token & Typography Safety
check("apps/mobile: all chart primitives use theme.colors tokens and zero raw typography", () => {
  const mobileChartFiles = [
    "apps/mobile/components/dashboard/charts/chartTheme.ts",
    "apps/mobile/components/dashboard/charts/ChartTransition.tsx",
    "apps/mobile/components/dashboard/charts/TimeframeDropdown.tsx",
    "apps/mobile/components/dashboard/charts/AnalyticsCard.tsx",
    "apps/mobile/components/dashboard/charts/AnalyticsGrid.tsx",
    "apps/mobile/components/dashboard/charts/DailyTrendAreaChart.tsx",
    "apps/mobile/components/dashboard/charts/ShiftOutcomesBarChart.tsx",
    "apps/mobile/components/dashboard/charts/DistributionHistogramChart.tsx",
    "apps/mobile/components/dashboard/charts/CompositionDonutChart.tsx",
    "apps/mobile/components/dashboard/charts/HorizontalRankBarChart.tsx",
    "apps/mobile/components/dashboard/charts/CoverageRadialGauge.tsx",
  ];
  const banned = ["fontSize", "fontWeight", "lineHeight", "fontFamily", "letterSpacing"];
  for (const rel of mobileChartFiles) {
    const src = read(rel);
    assert(!/['"]#[0-9a-fA-F]{3,8}['"]/.test(src), `${rel} must not hardcode hex colors`);
    const sheetMatch = src.match(/StyleSheet\.create\(\{([\s\S]*?)\}\);/);
    if (sheetMatch) {
      for (const prop of banned) {
        assert(!new RegExp(`${prop}\\s*:`).test(sheetMatch[1]), `${rel} must not declare raw ${prop}`);
      }
    }
  }
});

// 6. Mobile Role Cards Parity Coverage
check("apps/mobile: all 8 role dashboard cards render visual analytics matching Web", () => {
  const expectations = [
    ["apps/mobile/components/dashboard/super-admin/SuperAdminDashboardCard.tsx", ["DailyTrendAreaChart", "CompositionDonutChart", "HorizontalRankBarChart"]],
    ["apps/mobile/components/dashboard/admin/AdminDashboardCard.tsx", ["DailyTrendAreaChart", "CompositionDonutChart", "DistributionHistogramChart", "HorizontalRankBarChart"]],
    ["apps/mobile/components/dashboard/manager/ManagerDashboardCard.tsx", ["DailyTrendAreaChart", "CompositionDonutChart", "HorizontalRankBarChart", "DistributionHistogramChart"]],
    ["apps/mobile/components/dashboard/supervisor/SupervisorDashboardCard.tsx", ["CoverageRadialGauge", "CompositionDonutChart", "DailyTrendAreaChart", "DistributionHistogramChart", "HorizontalRankBarChart"]],
    ["apps/mobile/components/dashboard/hr/HRDashboardCard.tsx", ["DailyTrendAreaChart", "CompositionDonutChart", "HorizontalRankBarChart", "DistributionHistogramChart"]],
    ["apps/mobile/components/dashboard/operator/OperatorDashboardCard.tsx", ["CoverageRadialGauge", "DailyTrendAreaChart", "CompositionDonutChart", "DistributionHistogramChart"]],
    ["apps/mobile/components/dashboard/SalesMarketingDashboardCard.tsx", ["CompositionDonutChart", "HorizontalRankBarChart"]],
  ];
  for (const [rel, comps] of expectations) {
    const src = read(rel);
    assert(!src.includes("ShiftOutcomesBarChart"), `${rel} must render DailyTrendAreaChart line graph instead of bar graph`);
    for (const c of comps) {
      assert(src.includes(c), `${rel} must render ${c}`);
    }
  }
});

// 7. Clean Card Headers & Zero Redundant PrimaryAction Clutter Across All 5 Non-Operator Roles
check("Web & Mobile: AnalyticsCard omits eyebrow/kpiSubtitle and all 5 non-operator roles omit PrimaryAction", () => {
  const webCard = read("apps/web/components/dashboard/charts/ChartCard.tsx");
  const webBarrel = read("apps/web/components/dashboard/charts/AnalyticsCard.tsx");
  const mobileCard = read("apps/mobile/components/dashboard/charts/AnalyticsCard.tsx");
  for (const src of [webCard, webBarrel, mobileCard]) {
    assert(!src.includes("eyebrow"), "AnalyticsCard must not render eyebrow rows");
    assert(!src.includes("kpiSubtitle"), "AnalyticsCard must not render kpiSubtitle");
  }
  const nonOperatorDashboards = [
    "apps/web/components/dashboard/admin/AdminDashboardView.tsx",
    "apps/web/components/dashboard/super-admin/SuperAdminDashboardView.tsx",
    "apps/web/components/dashboard/manager/ManagerDashboardView.tsx",
    "apps/web/components/dashboard/supervisor/SupervisorDashboardView.tsx",
    "apps/web/components/dashboard/hr/HRDashboardView.tsx",
    "apps/mobile/components/dashboard/admin/AdminDashboardCard.tsx",
    "apps/mobile/components/dashboard/super-admin/SuperAdminDashboardCard.tsx",
    "apps/mobile/components/dashboard/manager/ManagerDashboardCard.tsx",
    "apps/mobile/components/dashboard/supervisor/SupervisorDashboardCard.tsx",
    "apps/mobile/components/dashboard/hr/HRDashboardCard.tsx",
  ];
  for (const rel of nonOperatorDashboards) {
    const src = read(rel);
    assert(!src.includes("PrimaryAction"), `${rel} must not import/render redundant PrimaryAction cards`);
  }
});

// 8. Timeframe Dropdown & Smooth Data-Changing Animations Parity
check("Web & Mobile: AnalyticsCard wires TimeframeDropdown (1D/Week/Month/Year) and animated transitions across all 6 role views", () => {
  const webCard = read("apps/web/components/dashboard/charts/ChartCard.tsx");
  const mobileCard = read("apps/mobile/components/dashboard/charts/AnalyticsCard.tsx");
  const webDropdown = read("apps/web/components/dashboard/charts/TimeframeDropdown.tsx");
  const mobileDropdown = read("apps/mobile/components/dashboard/charts/TimeframeDropdown.tsx");

  assert(webCard.includes("TimeframeDropdown"), "Web ChartCard/AnalyticsCard must render TimeframeDropdown");
  assert(mobileCard.includes("TimeframeDropdown"), "Mobile AnalyticsCard must render TimeframeDropdown");
  assert(webDropdown.includes("createPortal"), "Web TimeframeDropdown must portal its popover");
  assert(mobileDropdown.includes("Portal"), "Mobile TimeframeDropdown must portal its popover");
  assert(/minHeight:\s*44/.test(mobileDropdown), "Mobile TimeframeDropdown must enforce 44px touch targets");

  const roleViews = [
    "apps/web/components/dashboard/admin/AdminDashboardView.tsx",
    "apps/web/components/dashboard/super-admin/SuperAdminDashboardView.tsx",
    "apps/web/components/dashboard/manager/ManagerDashboardView.tsx",
    "apps/web/components/dashboard/supervisor/SupervisorDashboardView.tsx",
    "apps/web/components/dashboard/hr/HRDashboardView.tsx",
    "apps/web/components/dashboard/operator/OperatorDashboardView.tsx",
    "apps/mobile/components/dashboard/admin/AdminDashboardCard.tsx",
    "apps/mobile/components/dashboard/super-admin/SuperAdminDashboardCard.tsx",
    "apps/mobile/components/dashboard/manager/ManagerDashboardCard.tsx",
    "apps/mobile/components/dashboard/supervisor/SupervisorDashboardCard.tsx",
    "apps/mobile/components/dashboard/hr/HRDashboardCard.tsx",
    "apps/mobile/components/dashboard/operator/OperatorDashboardCard.tsx",
  ];
  for (const rel of roleViews) {
    const src = read(rel);
    assert(src.includes("showTimeframeSelector"), `${rel} must enable showTimeframeSelector`);
    assert(src.includes("kpiByTimeframe"), `${rel} must pass kpiByTimeframe`);
  }
});

// 9. Clean Chart Copy, Matching KPI Unit Size & 0 -> Actual Animations Parity
check("Web & Mobile: clean chart copy, matching KPI unit size, and 0 -> actual animations", () => {
  const webHist = read("apps/web/components/dashboard/charts/DistributionHistogramChart.tsx");
  assert(!webHist.includes("Edges:"), "Web DistributionHistogramChart must not render Edges legend");
  assert(!webHist.includes("across "), "Web DistributionHistogramChart must not render duplicate bin count subheader");
  assert(!webHist.includes("Bars ="), "Web DistributionHistogramChart must not render Bars = Share % formula");

  const webOutcomes = read("apps/web/components/dashboard/charts/ShiftOutcomesBarChart.tsx");
  assert(webOutcomes.includes("DailyTrendAreaChart") && webOutcomes.includes('mode="outcomes"'), "Web ShiftOutcomesBarChart compatibility wrapper must delegate to DailyTrendAreaChart mode=\"outcomes\"");

  const webAdmin = read("apps/web/components/dashboard/admin/AdminDashboardView.tsx");
  const mobileAdmin = read("apps/mobile/components/dashboard/admin/AdminDashboardCard.tsx");
  for (const [label, src] of [
    ["Web AdminDashboardView", webAdmin],
    ["Mobile AdminDashboardCard", mobileAdmin],
  ]) {
    assert(src.includes("Daily Entries & Breakdown Incidents"), `${label} must title card Daily Entries & Breakdown Incidents`);
    assert(!src.includes("Daily Logs & Breakdown Incidents"), `${label} must not use Daily Logs title`);
    assert(src.includes('"Entries"') || src.includes("'Entries'"), `${label} must use Entries unit`);
    assert(src.includes('"Active"') || src.includes("'Active'"), `${label} must use Active unit`);
    assert(!src.includes("logs (30d)"), `${label} must not include logs (30d)`);
    assert(!src.includes("active (30d)"), `${label} must not include active (30d)`);
  }

  const webCard = read("apps/web/components/dashboard/charts/ChartCard.tsx");
  const mobileCard = read("apps/mobile/components/dashboard/charts/AnalyticsCard.tsx");
  assert(
    /text-xl sm:text-2xl[^"]*\{resolvedKpiUnit\}|text-xl sm:text-2xl[\s\S]{0,120}\{resolvedKpiUnit\}/.test(webCard),
    "Web ChartCard resolvedKpiUnit must match total KPI font size (text-xl sm:text-2xl)"
  );
  assert(
    /<Text variant="title"[^>]*>\s*\{resolvedKpiUnit\}\s*<\/Text>/.test(mobileCard),
    "Mobile AnalyticsCard resolvedKpiUnit must match total KPI font size (variant=\"title\")"
  );

  const webRank = read("apps/web/components/dashboard/charts/HorizontalRankBarChart.tsx");
  assert(webRank.includes("useMotionValue") && webRank.includes("animate("), "Web HorizontalRankBarChart must animate bars via useMotionValue + animate");
  assert(webRank.includes("AnimatedChartNumber"), "Web HorizontalRankBarChart must animate row numbers from 0");

  const webGauge = read("apps/web/components/dashboard/charts/CoverageRadialGauge.tsx");
  assert(webGauge.includes("useMotionValue") && webGauge.includes("animate("), "Web CoverageRadialGauge must animate arc via useMotionValue + animate");

  const mobileRank = read("apps/mobile/components/dashboard/charts/HorizontalRankBarChart.tsx");
  assert(mobileRank.includes("useSharedValue(0)"), "Mobile HorizontalRankBarChart must start fill width at 0");
  const mobileGauge = read("apps/mobile/components/dashboard/charts/CoverageRadialGauge.tsx");
  assert(mobileGauge.includes("useSharedValue(circumference)"), "Mobile CoverageRadialGauge must start offset at circumference");
  const mobileOutcomes = read("apps/mobile/components/dashboard/charts/ShiftOutcomesBarChart.tsx");
  assert(mobileOutcomes.includes("DailyTrendAreaChart") && mobileOutcomes.includes("mode=\"outcomes\""), "Mobile ShiftOutcomesBarChart compatibility wrapper must delegate to DailyTrendAreaChart mode='outcomes'");
  const mobileHist = read("apps/mobile/components/dashboard/charts/DistributionHistogramChart.tsx");
  assert(mobileHist.includes("useSharedValue(0)"), "Mobile DistributionHistogramChart must start growProgress at 0");
  const mobileDonut = read("apps/mobile/components/dashboard/charts/CompositionDonutChart.tsx");
  assert(mobileDonut.includes("useSharedValue(0)"), "Mobile CompositionDonutChart must start sweepProgress at 0");
  const mobileTrend = read("apps/mobile/components/dashboard/charts/DailyTrendAreaChart.tsx");
  assert(mobileTrend.includes("useSharedValue(0)"), "Mobile DailyTrendAreaChart must start revealProgress at 0");
});

// 10. Unified Dual-Line Outcomes, High-Contrast Chips & Accented Selected Donut Sectors Parity
check("Web & Mobile: unified dual-line outcomes chart, high-contrast chips, and accented selected donut sectors", () => {
  const webOutcomes = read("apps/web/components/dashboard/charts/ShiftOutcomesBarChart.tsx");
  assert(webOutcomes.includes('mode="outcomes"'), "Web ShiftOutcomesBarChart must render DailyTrendAreaChart outcomes line graph");

  const webHist = read("apps/web/components/dashboard/charts/DistributionHistogramChart.tsx");
  assert(webHist.includes("data-chart-col-backdrop"), "DistributionHistogramChart must render z-0 behind-chart column backdrop");
  assert(webHist.includes("relative z-10 w-full h-full"), "DistributionHistogramChart must layer chart SVG at z-10 above backdrop");
  assert(webHist.includes("absolute z-20 flex items-stretch"), "DistributionHistogramChart must layer transparent hit buttons at z-20");
  assert(
    webHist.includes("const xAxisHeight = Math.ceil(30 * Math.max(fontScale, 1))") &&
      webHist.includes("bottom: xAxisHeight") &&
      webHist.includes("height={xAxisHeight}"),
    "DistributionHistogramChart XAxis height must match plotInset bottom (30px scaled)"
  );
  assert(
    webHist.includes("const yAxisWidth = Math.ceil(36 * Math.max(fontScale, 1))") &&
      webHist.includes("left: 4 + yAxisWidth") &&
      webHist.includes("width={yAxisWidth}"),
    "DistributionHistogramChart YAxis width must match plotInset left (4 + 36px scaled)"
  );
  assert(webHist.includes("useInteractiveChartTooltip(timeframe)"), "DistributionHistogramChart must scope tooltip state to timeframe");
  assert(
    !/<button[\s\S]*?bg-\[var\(--color-hairline-soft\)\]/.test(webHist),
    "DistributionHistogramChart foreground overlay must stay bg-transparent"
  );

  // DailyTrendAreaChart must behave as a dual-line graph across all modes (hours, attendance, audit, outcomes)
  const webTrend = read("apps/web/components/dashboard/charts/DailyTrendAreaChart.tsx");
  assert(!webTrend.includes("data-chart-col-backdrop"), "Web DailyTrendAreaChart must NOT render bar-column backdrop boxes");
  assert(webTrend.includes('"outcomes"'), "Web DailyTrendAreaChart must support outcomes mode");
  assert(webTrend.includes("usePlotArea") && webTrend.includes("useXAxisScale") && webTrend.includes("useYAxisScale"), "Web DailyTrendAreaChart must align crosshair & dots using Recharts plot/axis scales");
  assert(webTrend.includes('data-testid="trend-crosshair"'), "Web DailyTrendAreaChart must render vertical crosshair line");
  assert(webTrend.includes('data-testid="trend-active-dot-primary"'), "Web DailyTrendAreaChart must render active dot on primary line");
  assert(webTrend.includes('data-testid="trend-active-dot-secondary"'), "Web DailyTrendAreaChart must render active dot on secondary line");
  assert(webTrend.includes("useInteractiveChartTooltip(timeframe)"), "Web DailyTrendAreaChart must scope tooltip state to timeframe");
  assert(webTrend.includes("boundsRect={activeBoundsRect}"), "Web DailyTrendAreaChart must anchor tooltip beside the active point inside chart bounds");

  // Web & Mobile Donut selected category must use semantic halo + expanded sector instead of plain ink outline
  const webDonut = read("apps/web/components/dashboard/charts/CompositionDonutChart.tsx");
  assert(webDonut.includes("<Sector") && webDonut.includes('data-pie-sector-state="selected"'), "Web CompositionDonutChart must render expanded Sector + semantic accent halo for selected slice");
  assert(!webDonut.includes('stroke={isSelected ? "var(--color-ink)"'), "Web CompositionDonutChart must not fall back to plain black/white ink outline");

  const mobileDonut = read("apps/mobile/components/dashboard/charts/CompositionDonutChart.tsx");
  assert(mobileDonut.includes("handleRingPress"), "Mobile CompositionDonutChart must support direct slice tap selection");
  assert(mobileDonut.includes("colors.canvasElevated"), "Mobile CompositionDonutChart must render crisp surface separator + semantic accent halo on selected slice");

  // Web globals.css & ChartCard chips must ensure borders and Light/Dark visibility
  const globalsCss = read("apps/web/app/globals.css");
  assert(/@layer base\s*\{[\s\S]*?\*\s*\{\s*border-color:\s*var\(--color-hairline\);/.test(globalsCss), "globals.css must wrap base * border-color inside @layer base so Tailwind chip borders apply");
  const webCard = read("apps/web/components/dashboard/charts/ChartCard.tsx");
  const webPrimitives = read("apps/web/components/dashboard/charts/ChartInteractivePrimitives.tsx");
  assert(webCard.includes("<ChartMetricPill"), "Web ChartCard chips must render canonical ChartMetricPill");
  assert(webPrimitives.includes("CHART_TONE_DOT_CLASS"), "Web ChartMetricPill chips must render semantic indicator dots");
  assert(!webCard.includes("text-[var(--color-body)] font-normal") && !webPrimitives.includes("text-[var(--color-body)] font-normal"), "Web ChartCard chip labels must not use low-contrast muted body text");

  const mobileHist = read("apps/mobile/components/dashboard/charts/DistributionHistogramChart.tsx");
  assert((mobileHist.includes("theme.colors.hairlineSoft") || mobileHist.includes("colors.hairlineSoft")) && mobileHist.includes("<Rect"), "Mobile DistributionHistogramChart must render behind-bar highlight Rect");
  assert(mobileHist.includes("prev === i ? null : i"), "Mobile DistributionHistogramChart must toggle tap selection");
  assert(mobileHist.includes("0.28"), "Mobile DistributionHistogramChart must dim unselected bars to 0.28 opacity");

  const mobileTrend = read("apps/mobile/components/dashboard/charts/DailyTrendAreaChart.tsx");
  assert((!mobileTrend.includes("theme.colors.hairlineSoft") && !mobileTrend.includes("colors.hairlineSoft")) || !/<Rect[^>]*hairlineSoft/.test(mobileTrend), "Mobile DailyTrendAreaChart must NOT render a bar-style Rect column backdrop");
  assert(mobileTrend.includes("'outcomes'"), "Mobile DailyTrendAreaChart must support outcomes mode");
  assert(mobileTrend.includes("ptPrimaryY") && mobileTrend.includes("ptSecondaryY"), "Mobile DailyTrendAreaChart must compute active dots for BOTH primary and secondary lines");
  assert(mobileTrend.includes('testID="trend-line-tooltip"'), "Mobile DailyTrendAreaChart must render a floating tooltip card anchored on the line");
  assert(mobileTrend.includes("GestureDetector") && mobileTrend.includes("scheduleOnRN"), "Mobile DailyTrendAreaChart must support conflict-free pan scrubbing & tap via GestureDetector + scheduleOnRN");
  assert(mobileTrend.includes("onPointerMove") && mobileTrend.includes("onPointerLeave"), "Mobile DailyTrendAreaChart must support desktop/web pointer hover");
});

// 11. Operator Dashboard Single Assigned-Shifts Card & Zero AlertWidget Parity
check("Web & Mobile: Operator Dashboard renders one Today's Assigned Shifts card with zero AlertWidget/StatusCard/machine/client strip", () => {
  const webOp = read("apps/web/components/dashboard/operator/OperatorDashboardView.tsx");
  const mobileOp = read("apps/mobile/components/dashboard/operator/OperatorDashboardCard.tsx");
  const mobileDash = read("apps/mobile/app/(app)/dashboard.tsx");

  assert(!webOp.includes("AlertWidget"), "Web OperatorDashboardView must not import or render AlertWidget");
  assert(!webOp.includes("StatusCard"), "Web OperatorDashboardView must not render separate StatusCard grids");
  assert(!webOp.includes("ASSIGNED MACHINE"), "Web OperatorDashboardView must not render Assigned Machine strip");
  assert(!webOp.includes("CLIENT &amp; WORKSITE"), "Web OperatorDashboardView must not render Client & Worksite strip");
  assert(!webOp.includes("Pending Submission"), "Web OperatorDashboardView must not render Pending Submission header band");
  assert(webOp.includes("operator-shift-overview-card"), "Web OperatorDashboardView must render operator-shift-overview-card");
  assert(webOp.includes("Today&apos;s Assigned Shifts"), "Web OperatorDashboardView must render Today's Assigned Shifts heading");

  assert(!mobileOp.includes("StatusCard"), "Mobile OperatorDashboardCard must not render separate StatusCard blocks");
  assert(!mobileOp.includes("Equipment &amp; Worksite Assignment"), "Mobile OperatorDashboardCard must not render separate bottom assignment cards");
  assert(!mobileOp.includes("ASSIGNED MACHINE"), "Mobile OperatorDashboardCard must not render Assigned Machine strip");
  assert(!mobileOp.includes("CLIENT &amp; WORKSITE"), "Mobile OperatorDashboardCard must not render Client & Worksite strip");
  assert(!mobileOp.includes("Pending Submission"), "Mobile OperatorDashboardCard must not render Pending Submission header band");
  assert(mobileOp.includes("operator-shift-overview-card"), "Mobile OperatorDashboardCard must render operator-shift-overview-card");
  assert(mobileOp.includes("Today&apos;s Assigned Shifts"), "Mobile OperatorDashboardCard must render Today's Assigned Shifts heading");
  assert(mobileDash.includes("if (activeRole === 'operator')"), "Mobile dashboard.tsx must suppress alerts for operator role");
});

// 12. All Clients by Running Hours RPCs & Smooth Vertical Scroll Parity (Web + Mobile)
check("Web, Mobile & DB: Clients by Running Hours returns all active clients and scrolls vertically inside bounded container", () => {
  const m309 = read("supabase/migrations/309_dashboard_all_clients_running_hours.sql");
  const m309Code = m309.replace(/--[^\n]*/g, "");
  assert(!/WHERE\s+rn\s*<=\s*6/i.test(m309Code), "Migration 309 must remove the artificial WHERE rn <= 6 cap");
  for (const rpc of [
    "get_super_admin_dashboard",
    "get_admin_dashboard",
    "get_manager_dashboard",
  ]) {
    assert(m309.includes(`CREATE OR REPLACE FUNCTION public.${rpc}`), `Migration 309 must update ${rpc}`);
    assert(
      m309.includes(`REVOKE ALL ON FUNCTION public.${rpc}() FROM PUBLIC, anon`),
      `Migration 309 must retain REVOKE on ${rpc}`
    );
    assert(
      m309.includes(`GRANT EXECUTE ON FUNCTION public.${rpc}() TO authenticated, service_role`),
      `Migration 309 must retain GRANT on ${rpc}`
    );
  }

  for (const rel of [
    "apps/web/components/dashboard/super-admin/SuperAdminDashboardView.tsx",
    "apps/web/components/dashboard/admin/AdminDashboardView.tsx",
    "apps/mobile/components/dashboard/super-admin/SuperAdminDashboardCard.tsx",
    "apps/mobile/components/dashboard/admin/AdminDashboardCard.tsx",
  ]) {
    const src = read(rel);
    assert(src.includes('"Clients by Running Hours"') || src.includes("'Clients by Running Hours'"), `${rel} must title the card Clients by Running Hours`);
    assert(!src.includes("Top Clients by Running Hours"), `${rel} must not use legacy Top Clients title`);
  }

  const webRank = read("apps/web/components/dashboard/charts/HorizontalRankBarChart.tsx");
  assert(webRank.includes("ScrollArea"), "Web HorizontalRankBarChart must use canonical ScrollArea");
  assert(webRank.includes('orientation="vertical"'), "Web HorizontalRankBarChart ScrollArea must use vertical orientation");
  assert(webRank.includes("ANIMATED_ROW_LIMIT"), "Web HorizontalRankBarChart must cap row animations for large lists");
  assert(webRank.includes("RankBarRow = React.memo"), "Web HorizontalRankBarChart must memoize rows");
  assert(webRank.includes("handleViewportScroll"), "Web HorizontalRankBarChart must handle tooltip dismissal/re-sync on inner vertical scroll");

  const mobileScrollArea = read("apps/mobile/components/ui/ScrollArea.tsx");
  assert(mobileScrollArea.includes("maxHeight?: number"), "Mobile ScrollArea must support bounded maxHeight");
  assert(mobileScrollArea.includes("autoScroll"), "Mobile ScrollArea must avoid flex: 1 collapse when maxHeight is set");

  const mobileRank = read("apps/mobile/components/dashboard/charts/HorizontalRankBarChart.tsx");
  assert(mobileRank.includes("ScrollArea"), "Mobile HorizontalRankBarChart must use canonical ScrollArea");
  assert(mobileRank.includes("nestedScrollEnabled"), "Mobile HorizontalRankBarChart must enable nestedScrollEnabled for Android");
  assert(mobileRank.includes("bounces={false}"), "Mobile HorizontalRankBarChart must disable edge bounce trapping inside parent ScrollArea");
  assert(mobileRank.includes("ANIMATED_ROW_LIMIT"), "Mobile HorizontalRankBarChart must cap row animations for large lists");
  assert(mobileRank.includes("MobileRankBarRow"), "Mobile HorizontalRankBarChart must memoize rows");
  assert(mobileRank.includes("hitSlopToMin48={false}") && /minHeight:\s*44/.test(mobileRank), "Mobile HorizontalRankBarChart must keep 44px touch rows without cross-row hitSlop bleed");
});

console.log("================================================================");
console.log(`  ALL ${passed} DASHBOARD ANALYTICS & PARITY CHECKS PASSED! (100%)`);
console.log("================================================================");
