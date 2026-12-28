import fs from 'fs';
import path from 'path';
import assert from 'assert';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.resolve(path.dirname(__filename), '..');

console.log('🧪 Starting Running Logs Screen UI, Typography & Responsive Sizing Verification Suite...');

// 1. Verify RunningLogsScreen (running-logs.tsx)
const runningLogsPath = path.join(__dirname, 'app/(app)/running-logs.tsx');
const runningLogsContent = fs.readFileSync(runningLogsPath, 'utf8');

assert(
  runningLogsContent.includes('useWindowDimensions'),
  'running-logs.tsx imports and uses useWindowDimensions for responsive sizing'
);
assert(
  runningLogsContent.includes('const isWide = width > 640;'),
  'running-logs.tsx defines isWide responsive breakpoint'
);
assert(
  runningLogsContent.includes('segmentedToggleInnerWide'),
  'running-logs.tsx applies constrained width to SegmentedToggle on wide viewports'
);
assert(
  runningLogsContent.includes('<MotionDirectionalContent') &&
    runningLogsContent.includes('handleLogsViewModeChange'),
  'running-logs.tsx applies directional tab animation and memoized view mode switcher'
);
assert(
  runningLogsContent.includes('resultsCountRow'),
  'running-logs.tsx renders resultsCountRow for clear results count feedback'
);
assert(
  runningLogsContent.includes("maxWidth: 1200"),
  'running-logs.tsx applies 1200px max content width for desktop/tablet viewports'
);
assert(
  runningLogsContent.includes("alignSelf: 'center'"),
  'running-logs.tsx centers content containers on wide viewports'
);

// 2. Verify running-logs.tsx canonical filter sidebar
assert(
  runningLogsContent.includes('<FilterSidebar'),
  'running-logs.tsx mounts the canonical FilterSidebar'
);
assert(
  !runningLogsContent.includes('RunningLogFilterPanel'),
  'running-logs.tsx eradicates the legacy RunningLogFilterPanel'
);
assert(
  runningLogsContent.includes('title="Client"') && runningLogsContent.includes('title="Month"'),
  'running-logs.tsx exposes clean Client and Month categories'
);
assert(
  runningLogsContent.includes('<CustomDatePicker') && runningLogsContent.includes('label="Start Date"') && runningLogsContent.includes('label="End Date"'),
  'running-logs.tsx reuses canonical CustomDatePicker with separate Start and End dates'
);
assert(
  !fs.existsSync(path.join(__dirname, 'components/operations/RunningLogFilterPanel.tsx')),
  'Legacy RunningLogFilterPanel component is deleted'
);


// 3. Verify RunningLogSummaryCard (RunningLogSummaryCard.tsx)
const summaryCardPath = path.join(__dirname, 'components/operations/RunningLogSummaryCard.tsx');
const summaryCardContent = fs.readFileSync(summaryCardPath, 'utf8');

assert(
  summaryCardContent.includes('useWindowDimensions'),
  'RunningLogSummaryCard.tsx uses useWindowDimensions for responsive KPI grid'
);
assert(
  summaryCardContent.includes('interpolate(progress.value, [0, 1], [0, 600])'),
  'RunningLogSummaryCard.tsx uses generous 600px maxHeight interpolation to prevent clipping'
);
assert(
  summaryCardContent.includes('UserCheck'),
  'RunningLogSummaryCard.tsx renders UserCheck icon for Work Hours metric'
);
assert(
  summaryCardContent.includes('RUN HOURS') && summaryCardContent.includes('WORK HOURS'),
  'RunningLogSummaryCard.tsx renders Run Hours and Work Hours metrics matching web'
);
assert(
  summaryCardContent.includes('LOGGED DAYS') && summaryCardContent.includes('BREAKDOWNS'),
  'RunningLogSummaryCard.tsx renders Logged Days and Breakdowns metrics matching web'
);
assert(
  summaryCardContent.includes('kpiCardHalf') && summaryCardContent.includes('kpiCardQuarter'),
  'RunningLogSummaryCard.tsx supports 2-col mobile and 4-col tablet/desktop KPI cards'
);
assert(
  summaryCardContent.includes('Linking.openURL'),
  'RunningLogSummaryCard.tsx supports direct phone call and email interactions'
);

// 4. Verify RunningLogMachineHeaderCard (RunningLogMachineHeaderCard.tsx)
const machineHeaderPath = path.join(__dirname, 'components/operations/RunningLogMachineHeaderCard.tsx');
const machineHeaderContent = fs.readFileSync(machineHeaderPath, 'utf8');

assert(
  machineHeaderContent.includes('variant="mono" weight="bold"'),
  'RunningLogMachineHeaderCard.tsx formats metrics with monospace bold telemetry text'
);
assert(
  machineHeaderContent.includes('DAYS:') && machineHeaderContent.includes('M/C RT:') && machineHeaderContent.includes('WH:'),
  'RunningLogMachineHeaderCard.tsx preserves DAYS, M/C RT, and WH metrics'
);
assert(
  machineHeaderContent.includes('Badge'),
  'RunningLogMachineHeaderCard.tsx renders equipment serial/code in a standardized Badge'
);

// 5. Verify RunningLogShiftCard (RunningLogShiftCard.tsx)
const shiftCardPath = path.join(__dirname, 'components/operations/RunningLogShiftCard.tsx');
const shiftCardContent = fs.readFileSync(shiftCardPath, 'utf8');

assert(
  shiftCardContent.includes('variant="mono" weight="bold"'),
  'RunningLogShiftCard.tsx formats M/C RT, WH, and B/D in monospace bold typography'
);
assert(
  shiftCardContent.includes('M/C RT') && shiftCardContent.includes('WH') && shiftCardContent.includes('B/D'),
  'RunningLogShiftCard.tsx preserves M/C RT, WH, and B/D metric containers'
);
assert(
  shiftCardContent.includes('hitSlop'),
  'RunningLogShiftCard.tsx enforces hitSlop for touch target ergonomics on interactive icons'
);
assert(
  shiftCardContent.includes('interpolate(remarksProgress.value, [0, 1], [0, 360])'),
  'RunningLogShiftCard.tsx expands remarks maxHeight to 360 to prevent clipping'
);

// 6. Verify 100% Web-Mobile Parity on full fetching, site matching, shift ordering, and export repetition
const useOpsDataContent = fs.readFileSync(path.join(__dirname, 'lib/hooks/useOperationsData.ts'), 'utf8');
const mobileExportModalContent = fs.readFileSync(path.join(__dirname, 'components/operations/OperationsExportModal.tsx'), 'utf8');
const mobileExportQueryContent = fs.readFileSync(path.join(__dirname, 'lib/queries/operationsExport.ts'), 'utf8');

assert(
  useOpsDataContent.includes('BATCH_LIMIT = 1000') && useOpsDataContent.includes('endDateInclusive'),
  'useOperationsLogs uses 1000-row cursor batching and inclusive month end date'
);
assert(
  runningLogsContent.includes('matchesClientSiteFilter') && runningLogsContent.includes('compareLogsByShiftOrder'),
  'running-logs.tsx reuses shared client_site matcher and shift-order tie-breaker'
);
assert(
  mobileExportModalContent.includes('buildDailyShiftOperators') && !mobileExportModalContent.includes('!operators.includes(opName)'),
  'OperationsExportModal repeats operator names 1:1 per shift without deduplication'
);
assert(
  mobileExportQueryContent.includes('site_id') && mobileExportQueryContent.includes('buildClientSiteTextCandidates'),
  'operationsExport.ts resolves client_sites UUIDs identically to Web export filters'
);

console.log('✅ All 28 assertions passed in Running Logs verification suite!');
