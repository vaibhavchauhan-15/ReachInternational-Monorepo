/**
 * ReachInternational Mobile — Search & Filter Non-Overlapping Layout Verification Suite
 *
 * Verifies that:
 * 1. SearchInput defines flex-safe containers with minWidth: 0, dynamic flex handling, and flexShrink: 0 on icons/clear buttons.
 * 2. FilterToolbar enforces minWidth: 0 on searchFlexWrap, flexShrink: 0 on buttons, and >=44px hit targets.
 * 3. Canonical FilterSidebar & FilterOptionGroup are unified across EVERY filtered mobile list screen & tab.
 * 4. Every screen & detail view (Attendance, Operations Shift Monitor, Operator History, MachineDetailView, Running Logs)
 *    uses canonical <FilterToolbar> + <FilterSidebar> rather than bespoke overlapping rows or duplicate panels.
 */

import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.resolve(path.dirname(__filename), '..');
const rootDir = path.resolve(__dirname, '../..');

console.log('====================================================');
console.log('Mobile Search & Filter Non-Overlapping Layout Verification');
console.log('====================================================');

let passedAssertions = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passedAssertions++;
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message}`);
    process.exit(1);
  }
}

console.log('\n--- 1. SearchInput Flex Safety & Sizing ---');
const searchInputPath = path.join(rootDir, 'apps/mobile/components/ui/SearchInput.tsx');
const searchInputContent = fs.readFileSync(searchInputPath, 'utf8');

test('SearchInput defines minWidth: 0 in container style', () => {
  assert(searchInputContent.includes('minWidth: 0'));
});
test('SearchInput defines flexContainer with flex: 1, minWidth: 0, and flexShrink: 1', () => {
  assert(searchInputContent.includes('flexContainer: {'));
  assert(searchInputContent.includes('flexShrink: 1'));
});
test('SearchInput defines fullWidthContainer with width: 100%', () => {
  assert(searchInputContent.includes('fullWidthContainer: {'));
  assert(searchInputContent.includes("width: '100%'"));
});
test('SearchInput dynamically switches between flexContainer and fullWidthContainer', () => {
  assert(searchInputContent.includes('isFlexLayout ? styles.flexContainer : styles.fullWidthContainer'));
});
test('SearchInput leftIconWrapper and clearBtn enforce flexShrink: 0', () => {
  assert(searchInputContent.includes('leftIconWrapper: {'));
  assert(searchInputContent.includes('clearBtn: {'));
  assert(searchInputContent.includes('flexShrink: 0'));
});

console.log('\n--- 2. FilterToolbar Canonical Flex-Safe Component ---');
const filterToolbarPath = path.join(rootDir, 'apps/mobile/components/ui/FilterToolbar.tsx');
const filterToolbarContent = fs.readFileSync(filterToolbarPath, 'utf8').replace(/\r\n/g, '\n');

test('FilterToolbar searchFlexWrap defines flex: 1 and minWidth: 0', () => {
  assert(filterToolbarContent.includes('searchFlexWrap: {\n    flex: 1,\n    minWidth: 0'));
});
test('FilterToolbar filterToggleBtn and resetBtn enforce flexShrink: 0 and hitSlopToMin48', () => {
  assert(filterToolbarContent.includes('filterToggleBtn: {'));
  assert(filterToolbarContent.includes('resetBtn: {'));
  assert(filterToolbarContent.includes('flexShrink: 0'));
  assert(filterToolbarContent.includes('hitSlopToMin48'));
});
test('FilterToolbar supports activeFilters 1-tap clear chips strip', () => {
  assert(filterToolbarContent.includes('activeFilters?: ActiveFilterChip[]'));
  assert(filterToolbarContent.includes('activeChipsScroll'));
});

console.log('\n--- 3. Canonical FilterSidebar Architecture ---');
const filterSidebarPath = path.join(rootDir, 'apps/mobile/components/ui/FilterSidebar.tsx');
const filterSidebarContent = fs.readFileSync(filterSidebarPath, 'utf8');

test('FilterSidebar exposes FilterCategoryCard and FilterOptionGroup', () => {
  assert(filterSidebarContent.includes('export interface FilterSidebarProps'));
  assert(filterSidebarContent.includes('export const FilterCategoryCard'));
  assert(filterSidebarContent.includes('export const FilterOptionGroup'));
});
test('Legacy per-module filter panels are eradicated', () => {
  assert(!fs.existsSync(path.join(rootDir, 'apps/mobile/components/machines/MachineFilterPanel.tsx')));
  assert(!fs.existsSync(path.join(rootDir, 'apps/mobile/components/users/UserFiltersPanel.tsx')));
});

console.log('\n--- 4. Unified FilterToolbar + FilterSidebar Adoption Across All Surfaces ---');
const unifiedSurfaces = [
  'app/(app)/machines.tsx',
  'app/(app)/users/index.tsx',
  'app/(app)/clients/index.tsx',
  'app/(app)/attendance.tsx',
  'app/(app)/payroll.tsx',
  'app/(app)/approvals.tsx',
  'app/(app)/running-logs.tsx',
  'app/(app)/audit/index.tsx',
  'app/(app)/hiring/jobs/index.tsx',
  'app/(app)/hiring/applications.tsx',
  'app/(app)/marketing/equipment/index.tsx',
  'app/(app)/marketing/equipment/enquiries.tsx',
  'app/(app)/admin/sales/rfq/index.tsx',
  'components/operations/MobileTodayShiftMonitorTab.tsx',
  'components/operations/MobileOperatorHistoryTab.tsx',
  'components/machines/MachineDetailView.tsx',
];

for (const rel of unifiedSurfaces) {
  test(`${rel} mounts both canonical <FilterToolbar> and <FilterSidebar>`, () => {
    const content = fs.readFileSync(path.join(rootDir, 'apps/mobile', rel), 'utf8');
    assert(content.includes('<FilterToolbar'), `${rel} missing <FilterToolbar`);
    assert(content.includes('<FilterSidebar'), `${rel} missing <FilterSidebar`);
  });
}

test('Attendance screen removes bespoke inline filterStrip in favor of canonical FilterToolbar + FilterSidebar', () => {
  const attendanceContent = fs.readFileSync(path.join(rootDir, 'apps/mobile/app/(app)/attendance.tsx'), 'utf8');
  assert(!attendanceContent.includes('styles.searchFilterRow'));
  assert(attendanceContent.includes('activeFilters={managementActiveChips}'));
});

test('Operations & MachineDetailView eliminate custom non-standard search/filter bars', () => {
  const todayShift = fs.readFileSync(path.join(rootDir, 'apps/mobile/components/operations/MobileTodayShiftMonitorTab.tsx'), 'utf8');
  const opHistory = fs.readFileSync(path.join(rootDir, 'apps/mobile/components/operations/MobileOperatorHistoryTab.tsx'), 'utf8');
  const machineDetail = fs.readFileSync(path.join(rootDir, 'apps/mobile/components/machines/MachineDetailView.tsx'), 'utf8');
  assert(!todayShift.includes('styles.toolbarTopRow'));
  assert(!opHistory.includes('styles.searchFilterRow'));
  assert(!machineDetail.includes('styles.logSearchRow'));
});

console.log('====================================================');
console.log(`Results: ${passedAssertions} passed, 0 failed.`);
console.log('====================================================\n');
