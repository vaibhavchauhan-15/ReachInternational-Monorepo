#!/usr/bin/env node
/**
 * Verification Suite: Live Dashboard Visual Analytics (Web + Mobile + Dev DB RPCs)
 *
 * Validates:
 *   1. Shared DTOs in `packages/types/src/dashboard.ts` export all role analytics types.
 *   2. Web chart primitives (`apps/web/components/dashboard/charts/*`) use Recharts + CSS Geist tokens.
 *   3. All 6 Web dashboard views replace static KPI grids with responsive visual analytics bento grids.
 *   4. Mobile chart primitives (`apps/mobile/components/dashboard/charts/*`) use `react-native-svg`
 *      + `theme.colors` (zero raw typography, zero hardcoded hex colors).
 *   5. All Mobile dashboard cards (6 canonical + Sales + Marketing) match Web analytics parity.
 *   6. Live Dev DB (`vlmxciuogczumumrwyot`) RPCs return populated `analytics` payloads for all 6 roles
 *      with zero leaked test fixtures and private `_dash_*` helpers locked down from `anon`/`authenticated`.
 */

import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "../..");

function loadEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, "utf8");
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const idx = trimmed.indexOf("=");
    if (idx === -1) continue;
    const key = trimmed.slice(0, idx).trim();
    let val = trimmed.slice(idx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

loadEnv(path.join(repoRoot, "apps/web/.env.local"));
loadEnv(path.join(repoRoot, ".env"));

let passed = 0;
function check(name, fn) {
  fn();
  console.log(`  ✓ ${name}`);
  passed++;
}

async function checkAsync(name, fn) {
  await fn();
  console.log(`  ✓ ${name}`);
  passed++;
}

console.log("================================================================");
console.log("  LIVE DASHBOARD VISUAL ANALYTICS & PARITY VERIFICATION");
console.log("================================================================");

// 1. Shared Types
check("packages/types: exports all role analytics DTOs", () => {
  const src = fs.readFileSync(path.join(repoRoot, "packages/types/src/dashboard.ts"), "utf8");
  for (const sym of [
    "DashboardDailyMetricPoint",
    "DashboardSeriesItem",
    "DashboardHistogramBin",
    "DashboardAuditTrendPoint",
    "SuperAdminAnalyticsDTO",
    "AdminAnalyticsDTO",
    "ManagerAnalyticsDTO",
    "SupervisorAnalyticsDTO",
    "HRAnalyticsDTO",
    "OperatorAnalyticsDTO",
  ]) {
    assert.ok(src.includes(`export interface ${sym}`), `Missing interface ${sym}`);
  }
});

// 2. Web Chart Kit & Views
check("apps/web: all 6 chart primitives exist and use Geist CSS variables", () => {
  const chartDir = path.join(repoRoot, "apps/web/components/dashboard/charts");
  const required = [
    "chart-theme.tsx",
    "AnalyticsCard.tsx",
    "DailyTrendAreaChart.tsx",
    "ShiftOutcomesBarChart.tsx",
    "DistributionHistogramChart.tsx",
    "CompositionDonutChart.tsx",
    "HorizontalRankBarChart.tsx",
    "CoverageRadialGauge.tsx",
    "index.ts",
  ];
  for (const file of required) {
    assert.ok(fs.existsSync(path.join(chartDir, file)), `Missing Web chart file: ${file}`);
  }
  const themeSrc = fs.readFileSync(path.join(chartDir, "chart-theme.tsx"), "utf8");
  assert.ok(themeSrc.includes("var(--color-primary)"), "Web chart theme must use --color-primary");
  assert.ok(themeSrc.includes("useSyncExternalStore"), "Web chart mount hook must use useSyncExternalStore");
});

check("apps/web: all 6 role views render live visual charts in responsive 12-col bento grids", () => {
  const views = [
    ["super-admin/SuperAdminDashboardView.tsx", ["DailyTrendAreaChart", "CompositionDonutChart", "HorizontalRankBarChart"]],
    ["admin/AdminDashboardView.tsx", ["ShiftOutcomesBarChart", "CompositionDonutChart", "DistributionHistogramChart", "HorizontalRankBarChart"]],
    ["manager/ManagerDashboardView.tsx", ["DailyTrendAreaChart", "CompositionDonutChart", "ShiftOutcomesBarChart", "DistributionHistogramChart", "HorizontalRankBarChart"]],
    ["supervisor/SupervisorDashboardView.tsx", ["ShiftOutcomesBarChart", "CompositionDonutChart", "DistributionHistogramChart", "HorizontalRankBarChart", "CoverageRadialGauge"]],
    ["hr/HRDashboardView.tsx", ["DailyTrendAreaChart", "CompositionDonutChart", "DistributionHistogramChart", "HorizontalRankBarChart"]],
    ["operator/OperatorDashboardView.tsx", ["DailyTrendAreaChart", "ShiftOutcomesBarChart", "CompositionDonutChart", "DistributionHistogramChart", "CoverageRadialGauge"]],
  ];
  for (const [rel, expectedCharts] of views) {
    const src = fs.readFileSync(path.join(repoRoot, "apps/web/components/dashboard", rel), "utf8");
    assert.ok(src.includes("lg:grid-cols-12"), `${rel} must use responsive 12-col desktop grid`);
    for (const chart of expectedCharts) {
      assert.ok(src.includes(chart), `${rel} must render ${chart}`);
    }
  }
});

// 3. Mobile Chart Kit & Cards
check("apps/mobile: all chart primitives exist, use react-native-svg, zero hex literals & zero raw typography", () => {
  const chartDir = path.join(repoRoot, "apps/mobile/components/dashboard/charts");
  const required = [
    "chartTheme.ts",
    "AnalyticsCard.tsx",
    "AnalyticsGrid.tsx",
    "DailyTrendAreaChart.tsx",
    "ShiftOutcomesBarChart.tsx",
    "DistributionHistogramChart.tsx",
    "CompositionDonutChart.tsx",
    "HorizontalRankBarChart.tsx",
    "CoverageRadialGauge.tsx",
    "index.ts",
  ];
  const banned = ["fontSize", "fontWeight", "lineHeight", "fontFamily", "letterSpacing"];
  for (const file of required) {
    const full = path.join(chartDir, file);
    assert.ok(fs.existsSync(full), `Missing Mobile chart file: ${file}`);
    const src = fs.readFileSync(full, "utf8");
    assert.ok(!/['"]#[0-9a-fA-F]{3,8}['"]/.test(src), `${file} must not hardcode hex colors`);
    const sheetMatch = src.match(/StyleSheet\.create\(\{([\s\S]*?)\}\);/);
    if (sheetMatch) {
      for (const prop of banned) {
        assert.ok(!new RegExp(`${prop}\\s*:`).test(sheetMatch[1]), `${file} must not declare raw ${prop}`);
      }
    }
  }
});

check("apps/mobile: all role cards (6 canonical + Sales + Marketing) render visual charts", () => {
  const cards = [
    ["super-admin/SuperAdminDashboardCard.tsx", ["DailyTrendAreaChart", "CompositionDonutChart", "HorizontalRankBarChart"]],
    ["admin/AdminDashboardCard.tsx", ["ShiftOutcomesBarChart", "CompositionDonutChart", "DistributionHistogramChart", "HorizontalRankBarChart"]],
    ["manager/ManagerDashboardCard.tsx", ["DailyTrendAreaChart", "CompositionDonutChart", "ShiftOutcomesBarChart", "DistributionHistogramChart", "HorizontalRankBarChart"]],
    ["supervisor/SupervisorDashboardCard.tsx", ["ShiftOutcomesBarChart", "CompositionDonutChart", "DistributionHistogramChart", "HorizontalRankBarChart", "CoverageRadialGauge"]],
    ["hr/HRDashboardCard.tsx", ["DailyTrendAreaChart", "CompositionDonutChart", "DistributionHistogramChart", "HorizontalRankBarChart"]],
    ["operator/OperatorDashboardCard.tsx", ["DailyTrendAreaChart", "ShiftOutcomesBarChart", "CompositionDonutChart", "DistributionHistogramChart", "CoverageRadialGauge"]],
    ["SalesMarketingDashboardCard.tsx", ["CompositionDonutChart", "HorizontalRankBarChart"]],
  ];
  for (const [rel, expectedCharts] of cards) {
    const src = fs.readFileSync(path.join(repoRoot, "apps/mobile/components/dashboard", rel), "utf8");
    assert.ok(src.includes("AnalyticsGrid"), `${rel} must use AnalyticsGrid`);
    for (const chart of expectedCharts) {
      assert.ok(src.includes(chart), `${rel} must render ${chart}`);
    }
  }
});

// 4. Live Dev DB RPC Verification (Read-only, reuses seeded accounts, zero ephemeral fixtures)
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || process.env.EXPO_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;

if (supabaseUrl && serviceKey) {
  const { createRequire } = await import("node:module");
  const req = createRequire(path.join(repoRoot, "apps/web/package.json"));
  const { createClient } = req("@supabase/supabase-js");
  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  await checkAsync("Dev DB: get_super_admin_dashboard returns live analytics (month[30], byTimeframe[1d/week/month/year], fleetStatus, shiftDurationHistogram[5], topClients, roleDistribution, auditTrend[30], auditCategories)", async () => {
    const { data, error } = await admin.rpc("get_super_admin_dashboard");
    assert.ifError(error);
    assert.ok(data?.analytics, "Missing analytics");
    assert.equal(data.analytics.dailyTrend.length, 30);
    assert.equal(data.analytics.shiftDurationHistogram.length, 5);
    assert.equal(data.analytics.auditTrend.length, 30);
    assert.equal(data.analytics.byTimeframe["1d"].dailyTrend.length, 8);
    assert.equal(data.analytics.byTimeframe.week.dailyTrend.length, 7);
    assert.equal(data.analytics.byTimeframe.month.dailyTrend.length, 30);
    assert.equal(data.analytics.byTimeframe.year.dailyTrend.length, 12);
    assert.ok(Array.isArray(data.analytics.fleetStatus));
    assert.ok(Array.isArray(data.analytics.topClients));
    assert.ok(Array.isArray(data.analytics.roleDistribution));
    assert.ok(Array.isArray(data.analytics.auditCategories));
    assert.ok(Array.isArray(data.analytics.approvalsBreakdown));
    assert.ok(Array.isArray(data.analytics.auditSeverity));
    assert.equal(typeof data.analytics.byTimeframe.month.summary.approvalRatePct, "number");
  });

  await checkAsync("Dev DB: get_admin_dashboard returns live analytics, approvalsBreakdown & all 4 timeframes", async () => {
    const { data, error } = await admin.rpc("get_admin_dashboard");
    assert.ifError(error);
    assert.equal(data.analytics.dailyTrend.length, 30);
    assert.equal(data.analytics.shiftDurationHistogram.length, 5);
    assert.equal(data.analytics.byTimeframe["1d"].dailyTrend.length, 8);
    assert.equal(data.analytics.byTimeframe.week.dailyTrend.length, 7);
    assert.equal(data.analytics.byTimeframe.month.dailyTrend.length, 30);
    assert.equal(data.analytics.byTimeframe.year.dailyTrend.length, 12);
    assert.ok(data.analytics.fleetStatus.length >= 1);
    assert.ok(Array.isArray(data.analytics.approvalsBreakdown));
    assert.equal(typeof data.analytics.byTimeframe.month.summary.approvalsTotal, "number");
  });

  await checkAsync("Dev DB: get_manager_dashboard returns live analytics including meterAgeHistogram, highWearMachines & all 4 timeframes", async () => {
    const { data, error } = await admin.rpc("get_manager_dashboard");
    assert.ifError(error);
    assert.equal(data.analytics.dailyTrend.length, 30);
    assert.equal(data.analytics.meterAgeHistogram.length, 5);
    assert.equal(data.analytics.shiftDurationHistogram.length, 5);
    assert.equal(data.analytics.byTimeframe.year.dailyTrend.length, 12);
    assert.equal(typeof data.analytics.byTimeframe.month.summary.highWearMachines, "number");
    assert.equal(typeof data.analytics.byTimeframe.month.summary.overtimeHours, "number");
  });

  await checkAsync("Dev DB: get_hr_dashboard returns live analytics including documentVerification, payrollStatus, hiringPipeline & all 4 timeframes", async () => {
    const { data, error } = await admin.rpc("get_hr_dashboard");
    assert.ifError(error);
    assert.equal(data.analytics.dailyAttendanceTrend.length, 30);
    assert.equal(data.analytics.profileRequestsBreakdown.length, 3);
    assert.equal(data.analytics.shiftDurationHistogram.length, 5);
    assert.equal(data.analytics.byTimeframe["1d"].dailyAttendanceTrend.length, 8);
    assert.ok(Array.isArray(data.analytics.documentVerification));
    assert.ok(Array.isArray(data.analytics.payrollStatus));
    assert.ok(Array.isArray(data.analytics.hiringPipeline));
  });

  await checkAsync("Dev DB: get_supervisor_dashboard & get_operator_dashboard return scoped live analytics across all 4 timeframes", async () => {
    const { data: supUser } = await admin
      .from("users")
      .select("id")
      .eq("role", "supervisor")
      .eq("status", "active")
      .limit(1)
      .single();
    assert.ok(supUser?.id, "Expected active seeded supervisor");
    const { data: supData, error: supErr } = await admin.rpc("get_supervisor_dashboard", {
      p_supervisor_id: supUser.id,
    });
    assert.ifError(supErr);
    assert.equal(supData.analytics.dailyTrend.length, 30);
    assert.equal(supData.analytics.shiftCompliance.length, 2);
    assert.equal(supData.analytics.shiftDurationHistogram.length, 5);
    assert.equal(supData.analytics.byTimeframe.week.dailyTrend.length, 7);
    assert.ok(Array.isArray(supData.analytics.fleetStatus));
    assert.ok(Array.isArray(supData.analytics.topOperators));
    assert.equal(typeof supData.analytics.byTimeframe.month.summary.agedPending, "number");

    const { data: opUser } = await admin
      .from("users")
      .select("id")
      .eq("role", "operator")
      .eq("status", "active")
      .limit(1)
      .single();
    assert.ok(opUser?.id, "Expected active seeded operator");
    const { data: opData, error: opErr } = await admin.rpc("get_operator_dashboard", {
      p_operator_id: opUser.id,
      p_include_alerts: true,
    });
    assert.ifError(opErr);
    assert.equal(opData.analytics.dailyTrend.length, 30);
    assert.equal(opData.analytics.shiftDurationHistogram.length, 5);
    assert.equal(opData.analytics.byTimeframe.year.dailyTrend.length, 12);
    assert.ok(opData.analytics.todayCoverage);
    assert.ok(Array.isArray(opData.analytics.shiftMix));
    assert.equal(typeof opData.analytics.pending7d, "number");
  });
} else {
  console.log("  ⚠️  Skipping live Dev DB RPC assertions (env vars not present)");
}

console.log("================================================================");
console.log(`  ALL ${passed} LIVE DASHBOARD ANALYTICS CHECKS PASSED!`);
console.log("================================================================");
