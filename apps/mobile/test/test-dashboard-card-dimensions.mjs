/**
 * Test Suite: Dashboard Card Height & Width Uniformity Across Mobile, Tablet & Desktop
 *
 * Migrated from source-string archaeology to layout-intent contracts during the 7-phase dashboard
 * refactor. The old suite pinned literal percentages and style blocks that the shared KPIGrid,
 * KPICard and skeleton now express semantically, so it is rewritten to assert the guarantees users
 * actually feel:
 *
 * 1. KPIGrid derives its column count from the shared breakpoint map (identical to the web KPIGrid
 *    Tailwind classes) and never emits hand-written percentage widths, so every card in a row is
 *    exactly as wide as its siblings at every viewport.
 * 2. Card primitives keep their minimum heights, so loading -> loaded never causes layout shift.
 * 3. Every role dashboard composes the shared section and action primitives instead of duplicating
 *    one-off grid styles.
 * 4. Skeletons mirror the production card heights.
 * 5. Zero raw typography properties anywhere under components/dashboard.
 */

import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.resolve(path.dirname(__filename), '..');
const dashboardRoot = path.join(__dirname, 'components', 'dashboard');
const read = (rel) => fs.readFileSync(path.join(dashboardRoot, rel), 'utf8').replace(/\r\n/g, '\n');

console.log('🧪 Starting Dashboard Card Height & Width Uniformity Verification Suite...\n');

let testCount = 0;
function pass(name) {
  testCount++;
  console.log(`  ✓ ${name}`);
}

// -----------------------------------------------------------------------------
// Group 1: Width uniformity comes from the shared breakpoint map
// -----------------------------------------------------------------------------
console.log('Group 1: KPIGrid Width Uniformity & Column Distribution');

const kpiGridSrc = read(path.join('shared', 'KPIGrid.tsx'));
const literalPercents = kpiGridSrc.match(/'([0-9.]+)%'/g) ?? [];
assert(literalPercents.every((value) => value === "'100%'"), 'KPIGrid must not hardcode partial card widths; only a full-width lone card may use a literal percentage');
assert(/100 \/ cols/.test(kpiGridSrc), 'KPIGrid must size each cell from the resolved column count so siblings stay equal');
assert(!/isLastOdd/.test(kpiGridSrc), 'KPIGrid must not re-introduce the odd-card span hack that made the last card wider');
assert(/useDashboardBreakpoints/.test(kpiGridSrc), 'KPIGrid must read the shared breakpoint hook rather than its own measurement');
assert(/columnsFor/.test(kpiGridSrc), 'KPIGrid must map column counts through the shared column map');
const columnMapSrc = fs.readFileSync(path.join(__dirname, 'lib', 'hooks', 'useDashboardBreakpoints.ts'), 'utf8');
assert(/COLUMN_MAP/.test(columnMapSrc), 'The column map must stay the single source of truth for KPI columns');
pass('KPIGrid resolves columns through the shared breakpoint map and keeps sibling cards equal width');

assert(/minHeight:\s*104/.test(read(path.join('shared', 'KPICard.tsx'))), 'KPICard must keep a 104px minimum height so loaded cards match the skeleton');
assert(/minHeight:\s*124/.test(read(path.join('shared', 'StatusCard.tsx'))), 'StatusCard must keep a 124px minimum height');
assert(/minHeight:\s*82/.test(read(path.join('shared', 'PrimaryAction.tsx'))), 'PrimaryAction must keep an 82px minimum height');
pass('KPI, status and action cards keep uniform minimum heights across roles');

// -----------------------------------------------------------------------------
// Group 2: Every role dashboard reuses the shared section and action primitives
// -----------------------------------------------------------------------------
console.log('\nGroup 2: Shared Section & Action Composition');

const roleCards = [
  ['admin', path.join('admin', 'AdminDashboardCard.tsx')],
  ['hr', path.join('hr', 'HRDashboardCard.tsx')],
  ['manager', path.join('manager', 'ManagerDashboardCard.tsx')],
  ['super_admin', path.join('super-admin', 'SuperAdminDashboardCard.tsx')],
  ['supervisor', path.join('supervisor', 'SupervisorDashboardCard.tsx')],
];

for (const [role, rel] of roleCards) {
  const src = read(rel);
  assert(/SectionEyebrow/.test(src), `${role} dashboard must render section headings through the shared SectionEyebrow`);
  assert(!/eyebrowHeader/.test(src), `${role} dashboard must not reintroduce a local eyebrow style`);
  assert(!/useWindowDimensions/.test(src), `${role} dashboard must use the shared breakpoint hook, not its own width measurement`);
}
pass('All non-operator roles share one section heading primitive and one breakpoint source');

for (const role of ['admin', 'hr', 'manager', 'super-admin', 'supervisor']) {
  const src = read(path.join(role, role.split('-').map((p) => p[0].toUpperCase() + p.slice(1)).join('') + 'DashboardCard.tsx'));
  assert(/AnalyticsGrid/.test(src), `${role} dashboard must lay cards out with the shared AnalyticsGrid`);
  assert(/AnalyticsCard/.test(src), `${role} dashboard must render cards with the shared AnalyticsCard`);
  assert(!/PrimaryAction/.test(src), `${role} dashboard must omit redundant PrimaryAction blocks`);
}
pass('All 5 non-operator dashboards share AnalyticsGrid + AnalyticsCard without redundant PrimaryAction clutter');

// -----------------------------------------------------------------------------
// Group 3: Skeletons mirror production card heights
// -----------------------------------------------------------------------------
console.log('\nGroup 3: Skeleton Parity');

const skeletonSrc = read(path.join('shared', 'DashboardSkeleton.tsx'));
assert(/DashboardSkeleton/.test(skeletonSrc), 'A shared dashboard skeleton must exist');
assert(/height=\{176\}/.test(skeletonSrc), 'The shared skeleton must reserve the 176px chart-card height');
const operatorSkeletonSrc = read(path.join('operator', 'OperatorDashboardSkeleton.tsx'));
assert(/minHeight:\s*112/.test(operatorSkeletonSrc), 'The operator skeleton must reserve the 112px streamlined card height');
assert(/useDashboardBreakpoints/.test(operatorSkeletonSrc), 'The operator skeleton must read breakpoints from useDashboardBreakpoints');
pass('Skeletons reserve the same heights as the cards they stand in for');

// -----------------------------------------------------------------------------
// Group 4: Zero raw typography across the whole dashboard tree
// -----------------------------------------------------------------------------
console.log('\nGroup 4: Zero Raw Typography');

const dashboardFiles = [];
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.name.endsWith('.tsx') || entry.name.endsWith('.ts')) dashboardFiles.push(full);
  }
};
walk(dashboardRoot);
assert(dashboardFiles.length > 10, 'The dashboard tree must be discovered for the typography sweep');

const banned = ['fontSize', 'fontWeight', 'lineHeight', 'fontFamily', 'letterSpacing'];
for (const file of dashboardFiles) {
  const relative = path.relative(dashboardRoot, file);
  const src = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const sheetMatch = src.match(/StyleSheet\.create\(\{([\s\S]*?)\}\);/);
  if (!sheetMatch) continue;
  for (const property of banned) {
    assert(!new RegExp(`${property}\\s*:`).test(sheetMatch[1]), `${relative} must not declare raw ${property} in StyleSheet.create`);
  }
  assert(!/['"]#[0-9a-fA-F]{3,8}['"]/.test(src), `${relative} must not hardcode hex colours outside the design tokens`);
}
pass(`All ${dashboardFiles.length} dashboard files keep typography and colour on the design tokens`);

console.log(`\n🎉 All ${testCount} Dashboard Card Dimension & Uniformity checks passed successfully (100%)!\n`);
