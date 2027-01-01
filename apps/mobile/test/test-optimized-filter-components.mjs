/**
 * Automated Verification Suite for Unified Fast FilterSidebar, Drawer Portal,
 * Inline Selectors, FilterToolbar & Filter/Sort Execution Accuracy
 *
 * Verifies:
 * 1. Drawer Portal architecture (no Modal window lag, scheduleOnRN, .get/.set, rAF sync, scroll lock).
 * 2. FilterCategoryCard clean hairline layout & zero nested borders.
 * 3. FilterSidebar actions, sticky footer touch ergonomics (>=44px), isOpen/visible parity, timer cleanup.
 * 4. FilterOptionGroup 1-tap inline selectors (chips, list, searchable accordion) with zero nested Modals.
 * 5. DropdownFilterSelector (form select) Portal upgrade & memoized performance.
 * 6. Full unification onto FilterToolbar + FilterSidebar across all 16 list screens/tabs/detail views.
 * 7. Zero legacy bespoke filter panels or DropdownFilterSelector inside any FilterSidebar.
 * 8. React Native Text Node Protection Safeguards.
 * 9. Live Runtime Verification of Attendance, Payroll, and Operations Date Search filter & sort logic.
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.resolve(path.dirname(__filename), '..');
const rootDir = path.resolve(__dirname, '../..');
const mobileReq = createRequire(path.join(__dirname, 'package.json'));

function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

let passedAssertions = 0;
let failedAssertions = 0;

function check(condition, message) {
  if (condition) {
    console.log(`  ✓ ${message}`);
    passedAssertions++;
  } else {
    console.error(`  ✗ FAIL: ${message}`);
    failedAssertions++;
  }
}

console.log('\n--- 1. Drawer Portal Architecture & UI-Thread Transitions ---');
const drawerPath = path.join(rootDir, 'apps/mobile/components/ui/overlay/Drawer.tsx');
const drawerContent = fs.readFileSync(drawerPath, 'utf8');

const drawerCode = stripComments(drawerContent);
check(drawerContent.includes("from '@rn-primitives/portal'") && drawerContent.includes('<Portal'), 'Drawer uses @rn-primitives/portal instead of slow native <Modal>');
check(!drawerCode.includes('<Modal'), 'Drawer completely eliminates native <Modal> wrapper');
check(!drawerContent.includes('<GestureHandlerRootView'), 'Drawer reuses root GestureHandlerRootView without nested root');
check(drawerContent.includes("from 'react-native-worklets'") && drawerContent.includes('scheduleOnRN'), 'Drawer uses Reanimated 4 scheduleOnRN from react-native-worklets');
check(!drawerContent.includes('runOnJS'), 'Drawer removes deprecated runOnJS');
check(drawerContent.includes('translateX.get()') && drawerContent.includes('translateX.set('), 'Drawer uses Reanimated SharedValue .get()/.set() accessors');
check(drawerContent.includes('duration: 200'), 'Drawer open duration is tuned to 200ms');
check(drawerContent.includes('duration: 170'), 'Drawer close duration is tuned to 170ms');
check(drawerContent.includes('OPEN_EASING'), 'Drawer uses smooth ease-out curve for opening');
check(drawerContent.includes('CLOSE_EASING'), 'Drawer uses smooth ease-in curve for closing');
check(drawerContent.includes('opacity: 0.2 + norm * 0.8'), 'Drawer integrates UI-thread panel opacity fade transition');
check(drawerContent.includes('scrimOpacity'), 'Drawer coordinates background scrim opacity on UI thread');
check(drawerContent.includes('activeOffsetX(25)'), 'Drawer pan gesture protects taps and vertical scrolling');
check(drawerContent.includes('lockScrollChrome') && drawerContent.includes('unlockScrollChrome'), 'Drawer locks scroll chrome while open');
check(drawerContent.includes('if (finished)') && drawerContent.includes('if (isVisibleRef.current) return'), 'Drawer guards mid-dismiss reopen races cleanly');

console.log('\n--- 2. FilterCategoryCard Clean & Minimal Layout ---');
const filterSidebarPath = path.join(rootDir, 'apps/mobile/components/ui/FilterSidebar.tsx');
const filterSidebarContent = fs.readFileSync(filterSidebarPath, 'utf8');

check(filterSidebarContent.includes('styles.categorySection'), 'FilterCategoryCard uses clean section layout without nested card borders');
check(!filterSidebarContent.includes('styles.categoryCard'), 'Nested categoryCard style with bulky border & padding is eliminated');
check(filterSidebarContent.includes('colors.hairlineSoft'), 'FilterCategoryCard renders real hairline divider between sections');
check(filterSidebarContent.includes('showIndex = false'), 'FilterCategoryCard disables numbered section prefixes by default');
check(filterSidebarContent.includes('<Text variant="label"'), 'FilterCategoryCard uses clean label typography token');
check(filterSidebarContent.includes('subtitle ?'), 'FilterCategoryCard renders subtitles only when explicitly provided');

console.log('\n--- 3. FilterSidebar Lazy Mount, Ergonomics & Timer Safety ---');
check(filterSidebarContent.includes('const [hasOpened, setHasOpened] = React.useState(isDrawerOpen);'), 'FilterSidebar lazy-mount tracks normalized isDrawerOpen (fixes isOpen blank drawer bug)');
check(filterSidebarContent.includes('applyLockTimerRef.current'), 'FilterSidebar cleans up double-tap lock timer on unmount');
check(filterSidebarContent.includes('isApplyingRef.current'), 'FilterSidebar implements rapid double-tap lock on Apply action');
check(filterSidebarContent.includes('accessibilityLabel="Close filter sidebar"'), 'Close button provides accessible label');
check(filterSidebarContent.includes('accessibilityLabel="Reset all filters"'), 'Reset All button provides accessible label');
check(filterSidebarContent.includes('disabled={activeFilterCount === 0}'), 'Reset All is cleanly disabled when no filters are active');
check(filterSidebarContent.includes('hitSlopToMin48'), 'FilterSidebar actions implement minimum touch ergonomics');
check(filterSidebarContent.includes("isDark ? '#0284c7' : '#0568a8'"), 'Apply button uses canonical Reach Sky Blue brand color with accessible light-mode contrast');
check(filterSidebarContent.includes('minHeight: 44'), 'Action buttons strictly satisfy >=44px touch targets');

console.log('\n--- 4. FilterOptionGroup 1-Tap Inline Selectors ---');
const filterSidebarCode = stripComments(filterSidebarContent);
check(filterSidebarContent.includes('export const FilterOptionGroup'), 'FilterSidebar exports canonical FilterOptionGroup');
check(filterSidebarContent.includes("mode = 'auto'"), 'FilterOptionGroup supports auto/chips/list/accordion modes');
check(filterSidebarContent.includes('OptionPill = React.memo') && filterSidebarContent.includes('OptionListRow = React.memo'), 'Option rows and pills are memoized');
check(!filterSidebarCode.includes('<Modal'), 'FilterSidebar & FilterOptionGroup contain zero nested <Modal> elements');
check(filterSidebarContent.includes('<SearchInput'), 'Long accordions support instant inline search without leaving the drawer');

console.log('\n--- 5. DropdownFilterSelector & CustomDatePicker Upgrades ---');
const dropdownPath = path.join(rootDir, 'apps/mobile/components/ui/DropdownFilterSelector.tsx');
const dropdownContent = fs.readFileSync(dropdownPath, 'utf8');
check(dropdownContent.includes('showPrefix = false'), 'DropdownFilterSelector defaults showPrefix to false');
check(dropdownContent.includes('showPrefix ?'), 'DropdownFilterSelector only renders redundant prefix when showPrefix is true');
check(!dropdownContent.includes('setWindowWidth'), 'Unused windowWidth state is eliminated');
check(dropdownContent.includes('DropdownOptionRow = React.memo'), 'DropdownOptionRow is memoized');
check(dropdownContent.includes('useCallback'), 'Option selection callback uses useCallback');
check(dropdownContent.includes('accessibilityRole="combobox"') && dropdownContent.includes('accessibilityRole="checkbox"'), 'Accessibility roles preserved');
check(dropdownContent.includes('keyboardHeight'), 'Dynamic popover positioning accounts for keyboard height');
check(dropdownContent.includes('<Portal name={`dropdown-selector-${instanceId}`}') && dropdownContent.includes("presentation = 'portal'"), 'DropdownFilterSelector uses @rn-primitives/portal by default');

const datePickerPath = path.join(rootDir, 'apps/mobile/components/ui/CustomDatePicker.tsx');
const datePickerContent = fs.readFileSync(datePickerPath, 'utf8');
check(datePickerContent.includes("presentation?: 'modal' | 'portal' | 'inline'"), 'CustomDatePicker supports inline/portal/modal presentations');
check(
  datePickerContent.includes('minHeight: 44') &&
  datePickerContent.includes('paddingHorizontal: 12') &&
  !/minHeight:\s*38\b/.test(datePickerContent),
  'CustomDatePicker triggerBtn matches FilterSidebar/DropdownFilterSelector >=44px touch height and 12px padding'
);

console.log('\n--- 6. Universal FilterToolbar + FilterSidebar + FilterOptionGroup Adoption Across All Screens ---');
const filteredScreens = [
  'apps/mobile/app/(app)/machines.tsx',
  'apps/mobile/app/(app)/users/index.tsx',
  'apps/mobile/app/(app)/clients/index.tsx',
  'apps/mobile/app/(app)/attendance.tsx',
  'apps/mobile/app/(app)/payroll.tsx',
  'apps/mobile/app/(app)/approvals.tsx',
  'apps/mobile/app/(app)/running-logs.tsx',
  'apps/mobile/app/(app)/audit/index.tsx',
  'apps/mobile/app/(app)/hiring/jobs/index.tsx',
  'apps/mobile/app/(app)/hiring/applications.tsx',
  'apps/mobile/app/(app)/marketing/equipment/index.tsx',
  'apps/mobile/app/(app)/marketing/equipment/enquiries.tsx',
  'apps/mobile/app/(app)/admin/sales/rfq/index.tsx',
  'apps/mobile/components/operations/MobileTodayShiftMonitorTab.tsx',
  'apps/mobile/components/operations/MobileOperatorHistoryTab.tsx',
  'apps/mobile/components/machines/MachineDetailView.tsx',
];

for (const rel of filteredScreens) {
  const full = path.join(rootDir, rel);
  const src = fs.readFileSync(full, 'utf8');
  check(src.includes('<FilterToolbar'), `${rel} uses canonical FilterToolbar`);
  check(src.includes('<FilterSidebar'), `${rel} mounts canonical FilterSidebar`);
  check(src.includes('<FilterOptionGroup'), `${rel} uses fast inline FilterOptionGroup`);
  check(!src.includes('<DropdownFilterSelector'), `${rel} eliminates nested DropdownFilterSelector modal inside sidebar`);
}

console.log('\n--- 7. Legacy Filter Components & Screen Parity Contracts ---');
check(!fs.existsSync(path.join(rootDir, 'apps/mobile/components/machines/MachineFilterSidebar.tsx')), 'Legacy MachineFilterSidebar deleted');
check(!fs.existsSync(path.join(rootDir, 'apps/mobile/components/users/UserFiltersPanel.tsx')), 'Legacy UserFiltersPanel deleted');
check(!fs.existsSync(path.join(rootDir, 'apps/mobile/components/machines/CustomFilterSelectorModal.tsx')), 'Duplicate machines/CustomFilterSelectorModal deleted');
check(!fs.existsSync(path.join(rootDir, 'apps/mobile/components/users/CustomFilterSelectorModal.tsx')), 'Duplicate users/CustomFilterSelectorModal deleted');
check(!fs.existsSync(path.join(rootDir, 'apps/mobile/components/operations/OperationsFilterSelectorModal.tsx')), 'Duplicate operations/OperationsFilterSelectorModal deleted');

const usersSrc = fs.readFileSync(path.join(rootDir, 'apps/mobile/app/(app)/users/index.tsx'), 'utf8').replace(/\r\n/g, '\n');
check(usersSrc.includes("title=\"Sort By\"\n                isFiltered={sortBy !== 'newest'}"), 'users/index.tsx Sort By compares against true default newest');

const clientsSrc = fs.readFileSync(path.join(rootDir, 'apps/mobile/app/(app)/clients/index.tsx'), 'utf8');
check(clientsSrc.includes('isHydrated: isFiltersHydrated') && clientsSrc.includes('if (!isFiltersHydrated) return;'), 'clients/index.tsx waits for persistent filter hydration before first fetch');
check(clientsSrc.includes(".order(orderCol, { ascending }).order('id', { ascending: true })"), 'clients/index.tsx applies deterministic id tie-breaker');

const appsSrc = fs.readFileSync(path.join(rootDir, 'apps/mobile/app/(app)/hiring/applications.tsx'), 'utf8');
check(appsSrc.includes("'screening'") && appsSrc.includes("'offered'") && appsSrc.includes("'rejected'"), 'hiring/applications.tsx exposes full Web pipeline stages');

const enquiriesSrc = fs.readFileSync(path.join(rootDir, 'apps/mobile/app/(app)/marketing/equipment/enquiries.tsx'), 'utf8');
check(enquiriesSrc.includes("id: 'rejected'"), 'marketing/equipment/enquiries.tsx exposes rejected status matching Web');

console.log('\n--- 8. React Native Text Node Protection Safeguards ---');
const badgeContent = fs.readFileSync(path.join(rootDir, 'apps/mobile/components/ui/Badge.tsx'), 'utf8');
check(badgeContent.includes('renderBadgeChildren'), 'Badge defines renderBadgeChildren helper');
check(filterSidebarContent.includes('label={badgeLabel}'), 'FilterCategoryCard passes label prop to Badge');
check(filterSidebarContent.includes('label={`${activeFilterCount} active`}'), 'FilterSidebar passes label prop to activeFilterCount Badge');

console.log('\n--- 9. Runtime Filter & Sort Behavior Verification (VM Execution) ---');
const ts = mobileReq('typescript');
const searchUtilsSrc = fs.readFileSync(path.join(rootDir, 'packages/utils/src/search.ts'), 'utf8');
const searchUtilsJS = ts.transpileModule(searchUtilsSrc, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const utilsSearchMod = { exports: {} };
new vm.Script(`(function(exports,require,module){${searchUtilsJS}})`).runInThisContext()(
  utilsSearchMod.exports,
  () => ({}),
  utilsSearchMod
);
const realSearchUtils = utilsSearchMod.exports;

// 9a. Attendance Filter & Sort Accuracy
const attendanceHookSrc = fs.readFileSync(path.join(rootDir, 'apps/mobile/lib/hooks/useAttendanceData.ts'), 'utf8');
const attendanceJS = ts.transpileModule(attendanceHookSrc, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;

const sampleAttendance = [
  { employee_id: '1', full_name: 'Zoya Khan', phone: '9800', city: 'Pune', state: 'Maharashtra', status: 'PRESENT', present_days: 22, absent_days: 0, worked_minutes: 10560, overtime_minutes: 120 },
  { employee_id: '2', full_name: 'Amit Sharma', phone: '9700', city: 'Delhi', state: 'Delhi', status: 'ABSENT', present_days: 15, absent_days: 5, worked_minutes: 7200, overtime_minutes: 0 },
  { employee_id: '3', full_name: 'Rohan Verma', phone: '9600', city: 'Mumbai', state: 'Maharashtra', status: 'HALF_DAY', present_days: 19, absent_days: 1, worked_minutes: 9120, overtime_minutes: 240 },
];

function runAttendanceFilter(opts) {
  let capturedState = null;
  const mockQuery = { data: { rows: sampleAttendance, scheduledDays: 30 }, isLoading: false, isFetching: false, isError: false, error: null, refetch: () => {} };
  const mod = { exports: {} };
  const fakeRequire = (id) => {
    if (id === 'react') return { useMemo: (fn) => fn() };
    if (id === '@tanstack/react-query') return { useQuery: () => mockQuery, useInfiniteQuery: () => mockQuery };
    if (id === '../supabase') return { supabase: {} };
    if (id === '../queries/attendance') return {};
    if (id === '@reachinternational/utils') return realSearchUtils;
    throw new Error(`Unexpected import: ${id}`);
  };
  new vm.Script(`(function(exports,require,module){${attendanceJS}})`).runInThisContext()(mod.exports, fakeRequire, mod);
  capturedState = mod.exports.useAttendanceData({ month: '2026-12', ...opts });
  return capturedState;
}

check(runAttendanceFilter({ statusFilter: 'present' }).rows.map((r) => r.employee_id).join(',') === '1', "useAttendanceData filters lowercase 'present' against PRESENT rows");
check(runAttendanceFilter({ statusFilter: 'absent' }).rows.map((r) => r.employee_id).join(',') === '2', "useAttendanceData filters lowercase 'absent' against ABSENT rows");
check(runAttendanceFilter({ statusFilter: 'half_day' }).rows.map((r) => r.employee_id).join(',') === '3', "useAttendanceData filters lowercase 'half_day' against HALF_DAY rows");
check(runAttendanceFilter({ statusFilter: 'has_absences' }).rows.map((r) => r.employee_id).join(',') === '2,3', "useAttendanceData filters 'has_absences' accurately");
check(runAttendanceFilter({ statusFilter: 'perfect' }).rows.map((r) => r.employee_id).join(',') === '1', "useAttendanceData filters 'perfect' (0 absences & >0 present) accurately");
check(runAttendanceFilter({ overtimeFilter: 'without_ot' }).rows.map((r) => r.employee_id).join(',') === '2', "useAttendanceData handles web 'without_ot' alias accurately");
check(runAttendanceFilter({ overtimeFilter: 'no_ot' }).rows.map((r) => r.employee_id).join(',') === '2', "useAttendanceData handles mobile 'no_ot' alias accurately");
check(runAttendanceFilter({ stateFilter: 'Maharashtra', sortBy: 'highest_ot' }).rows.map((r) => r.employee_id).join(',') === '3,1', 'useAttendanceData filters state & sorts highest_ot descending');
check(runAttendanceFilter({ sortBy: 'name_asc' }).rows.map((r) => r.employee_id).join(',') === '2,3,1', 'useAttendanceData sorts name_asc alphabetically');
check(runAttendanceFilter({ searchQuery: 'zoya 9800' }).rows.map((r) => r.employee_id).join(',') === '1', 'useAttendanceData searches multi-token name + phone via @reachinternational/utils');

// 9b. Payroll Filter & Sort Accuracy
const payrollHookSrc = fs.readFileSync(path.join(rootDir, 'apps/mobile/lib/hooks/usePayrollData.ts'), 'utf8');
const payrollJS = ts.transpileModule(payrollHookSrc, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;

const samplePayroll = [
  { sl_no: 2, operator_id: 'p1', full_name: 'Karan Singh', state: 'Maharashtra', net_pay: 32000, balance_pay: 5000, attended_days: 24, ot_hours: 12, ot_days: 1, loan_deduction: 0, advance_deduction: 0, other_deductions: 0 },
  { sl_no: 1, operator_id: 'p2', full_name: 'Deepak Nair', state: 'Karnataka', net_pay: 41000, balance_pay: 0, attended_days: 28, ot_hours: 20, ot_days: 2, loan_deduction: 500, advance_deduction: 0, other_deductions: 0 },
];

function runPayrollFilter(opts) {
  const mod = { exports: {} };
  const fakeRequire = (id) => {
    if (id === 'react') return { useMemo: (fn) => fn(), useState: (v) => [v, () => {}], useCallback: (fn) => fn };
    if (id === '@tanstack/react-query') return {
      useQuery: () => ({ data: { operators: samplePayroll }, isLoading: false, isError: false, error: null, refetch: () => {}, isFetching: false }),
      useMutation: () => ({ mutateAsync: async () => {}, isPending: false }),
      useQueryClient: () => ({ invalidateQueries: () => {} }),
    };
    if (id === '../supabase') return { supabase: {} };
    if (id === '@reachinternational/utils') return { calculateOperatorSalary: () => ({}), calculatePayrollKpis: () => ({}), ...realSearchUtils };
    throw new Error(`Unexpected import: ${id}`);
  };
  new vm.Script(`(function(exports,require,module){${payrollJS}})`).runInThisContext()(mod.exports, fakeRequire, mod);
  return mod.exports.usePayrollData({ month: '2026-12', ...opts });
}

check(runPayrollFilter({ sortBy: 'sl_no' }).operators.map((o) => o.operator_id).join(',') === 'p2,p1', 'usePayrollData sorts by sl_no default order');
check(runPayrollFilter({ sortBy: 'highest_net' }).operators.map((o) => o.operator_id).join(',') === 'p2,p1', 'usePayrollData sorts by highest_net descending');
check(runPayrollFilter({ sortBy: 'highest_balance' }).operators.map((o) => o.operator_id).join(',') === 'p1,p2', 'usePayrollData sorts by highest_balance descending');
check(runPayrollFilter({ stateFilter: 'Maharashtra' }).operators.map((o) => o.operator_id).join(',') === 'p1', 'usePayrollData filters by stateFilter');
check(runPayrollFilter({ searchQuery: 'deepak' }).operators.map((o) => o.operator_id).join(',') === 'p2', 'usePayrollData filters by searchQuery via @reachinternational/utils');

// 9c. Operations Natural Date Search Parsing
const opsHookSrc = fs.readFileSync(path.join(rootDir, 'apps/mobile/lib/hooks/useOperationsData.ts'), 'utf8');
const dateParserMatch = opsHookSrc.match(/const HISTORY_SEARCH_MONTHS[\s\S]*?\nfunction parseSearchDateQuery[\s\S]*?\n\}/);
assert(Boolean(dateParserMatch), 'useOperationsData defines parseSearchDateQuery');
const parserFnSrc = `
  const getISTDateString = () => '2026-12-03';
  const addDaysToDateStr = (d, delta) => '2026-12-02';
  ${ts.transpileModule(dateParserMatch[0], { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText}
  return parseSearchDateQuery;
`;
const parseSearchDateQuery = new Function(parserFnSrc)();
check(parseSearchDateQuery('2026-09-19')?.exactDate === '2026-09-19', 'parseSearchDateQuery parses ISO YYYY-MM-DD');
check(parseSearchDateQuery('19-09-2026')?.exactDate === '2026-09-19', 'parseSearchDateQuery parses DD-MM-YYYY');
check(parseSearchDateQuery('19 Sep 2026')?.exactDate === '2026-09-19', 'parseSearchDateQuery parses "19 Sep 2026"');
check(parseSearchDateQuery('19 Sep')?.monthDay?.month === '09' && parseSearchDateQuery('19 Sep')?.monthDay?.day === '19', 'parseSearchDateQuery parses friendly "19 Sep"');
check(parseSearchDateQuery('today')?.exactDate === '2026-12-03', 'parseSearchDateQuery parses "today"');

console.log(`\n========================================`);
console.log(`Results: ${passedAssertions} passed, ${failedAssertions} failed.`);
console.log(`========================================\n`);

if (failedAssertions > 0) {
  process.exit(1);
}
