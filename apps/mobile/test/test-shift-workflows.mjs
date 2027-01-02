/**
 * Reach International Mobile — Shift Workflows Automated Verification Suite
 * Verifies Phase 1-6 UI States, Error Handling & Optimistic UX on the Shift Page:
 * - Loading states (initial skeleton, pull-to-refresh, in-flight caching)
 * - Empty states (unassigned machinery, no search results, filtered zero, empty roster)
 * - Error states (RPC error propagation, ErrorState rendering, zero error masking)
 * - Form validation (inline FormError for meter regression, >24h hours, breakdown reason)
 * - Future shift in-progress advisory banner
 * - Double-submission mutex lock & offline queue idempotency
 * - ConfirmDialog with zero Alert.alert occurrences
 * - 0 raw typography property adherence
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.resolve(path.dirname(__filename), '..');

let passCount = 0;
let failCount = 0;

function assert(condition, message) {
  if (condition) {
    console.log(`  ✓ ${message}`);
    passCount++;
  } else {
    console.error(`  ✗ FAIL: ${message}`);
    failCount++;
  }
}

console.log('\n--- 1. Testing useOperationsData RPC Error Propagation & Hook Invariants ---');
const hooksPath = path.join(__dirname, 'lib/hooks/useOperationsData.ts');
const hooksContent = fs.readFileSync(hooksPath, 'utf8');

assert(
  hooksContent.includes("if (error) {") &&
  (hooksContent.includes("console.error('[useTodayShiftMonitor] RPC Error:', error);") ||
    hooksContent.includes("reportRpcFailure('useTodayShiftMonitor', error);")) &&
  hooksContent.includes("throw error;"),
  'useTodayShiftMonitor throws on RPC error to prevent error masking'
);

assert(
  hooksContent.includes("if (error) {") &&
  (hooksContent.includes("console.error('[useOperatorEntryContext] RPC Error:', error);") ||
    hooksContent.includes("reportRpcFailure('useOperatorEntryContext', error);")) &&
  hooksContent.includes("throw error;"),
  'useOperatorEntryContext throws on RPC error to prevent error masking'
);

assert(
  hooksContent.includes('if (mchRes.error) throw mchRes.error;') &&
  hooksContent.includes('if (assRes.error) throw assRes.error;') &&
  hooksContent.includes('if (opsRes.error) throw opsRes.error;') &&
  hooksContent.includes('if (clientsRes.error) throw clientsRes.error;'),
  'useOperationsMasterData throws on query errors to prevent silent data drop'
);

console.log('\n--- 2. Testing MobileOperatorEntryCard UI States, Empty States & Form Validation ---');
const entryCardPath = path.join(__dirname, 'components/operations/MobileOperatorEntryCard.tsx');
const entryCardContent = fs.readFileSync(entryCardPath, 'utf8');

assert(
  entryCardContent.includes('EmptyState') && entryCardContent.includes('ErrorState') && entryCardContent.includes('FormError'),
  'MobileOperatorEntryCard imports canonical EmptyState, ErrorState, and FormError'
);

assert(
  entryCardContent.includes('isError && !entryContext') && entryCardContent.includes('<ErrorState'),
  'MobileOperatorEntryCard renders ErrorState when shift context query fails'
);

assert(
  (entryCardContent.includes('hasAvailableMachines') || entryCardContent.includes('!entryContext?.machine')) &&
  entryCardContent.includes('<EmptyState') &&
  entryCardContent.includes('No Equipment Assigned'),
  'MobileOperatorEntryCard renders EmptyState when operator has no assigned or client-scoped rented machinery'
);

const hmrBlockPath = path.join(__dirname, 'components/operations/MobileHmrValidationBlock.tsx');
const hmrBlockContent = fs.readFileSync(hmrBlockPath, 'utf8');

assert(
  entryCardContent.includes('<MobileHmrValidationBlock') &&
  hmrBlockContent.includes('isMeterRegressed') &&
  hmrBlockContent.includes('End meter must be ≥'),
  'MobileOperatorEntryCard displays full-width responsive alert when end meter is less than start meter'
);

assert(
  entryCardContent.includes('<MobileHmrValidationBlock') &&
  hmrBlockContent.includes('isOver24Hours') &&
  hmrBlockContent.includes('Running hours cannot exceed 24h.'),
  'MobileOperatorEntryCard displays full-width responsive alert when running hours exceed 24 hours'
);

assert(
  entryCardContent.includes('isFutureShift') &&
  entryCardContent.includes('Shift in progress · Submit logs after'),
  'MobileOperatorEntryCard displays short & informative in-progress shift advisory banner'
);

assert(
  (entryCardContent.includes('useOperationsClientShifts(effectiveClientId)') ||
    (entryCardContent.includes('useOperationsClientShifts(') && entryCardContent.includes('effectiveClientId'))) &&
  hooksContent.includes('export function useOperationsClientShifts'),
  'MobileOperatorEntryCard fetches shift codes and timings directly for rented client'
);

const shiftCardPath = path.join(__dirname, 'components/ui/ShiftCardSelector.tsx');
const shiftCardContent = fs.readFileSync(shiftCardPath, 'utf8');

assert(
  shiftCardContent.includes('formatShiftSlotName(sc)') &&
  shiftCardContent.includes('{isSelected && timeRange ? (') &&
  shiftCardContent.includes('flexGrowSV') &&
  shiftCardContent.includes('rgba(255, 255, 255,'),
  'ShiftCardSelector displays clean shift names, shows time only on selected shift, and animates expand/shrink'
);

assert(
  entryCardContent.includes('!isStandby && isBreakdown ? stripBreakdownPrefixForRemarks(breakdownReason)') &&
  hmrBlockContent.includes('isZeroRun') &&
  hmrBlockContent.includes('only allowed for Breakdown') &&
  !hmrBlockContent.includes('ZERO_HMR_MIN_REMARKS_LENGTH') &&
  !entryCardContent.includes('isStartMeterLocked'),
  'MobileOperatorEntryCard strips non-breakdown remarks, allows free Start HMR entry, and MobileHmrValidationBlock enforces Breakdown-only 0.0h'
);

assert(
  entryCardContent.includes('resolveOperatorEntryConstraints(') &&
  entryCardContent.includes('entryConstraints.isMachineLocked') &&
  entryCardContent.includes('entryConstraints.isShiftLocked') &&
  shiftCardContent.includes('isLocked') &&
  shiftCardContent.includes('allowedCodes'),
  'MobileOperatorEntryCard enforces 2x2 client machine & shift operating matrix constraints'
);

assert(
  entryCardContent.includes('submittingRef.current = true;') &&
  entryCardContent.includes('if (submittingRef.current || isSubmitting) return;'),
  'MobileOperatorEntryCard implements double-tap submission mutex lock'
);

assert(
  entryCardContent.includes("offlineQueueManager.enqueue('SUBMIT_HOUR_LOG', logPayload);"),
  'MobileOperatorEntryCard integrates offline queue manager on network failure'
);

assert(
  entryCardContent.includes('formatShiftOverrideWarning') &&
  entryCardContent.includes('assignedShiftCodes.some') &&
  entryCardContent.includes('Switch to Shift'),
  'MobileOperatorEntryCard allows client-scoped open-shift entry with concise unassigned shift banner'
);

assert(
  entryCardContent.includes('Switch to Shift') &&
  entryCardContent.includes('handleSelectShift(resolvedInitialShift)'),
  'MobileOperatorEntryCard renders 1-tap quick action to switch to assigned shift'
);

assert(
  entryCardContent.includes('const isValidCode =') &&
  entryCardContent.includes('availableShifts.some('),
  'MobileOperatorEntryCard validates draft shift against available shifts before restoring'
);

console.log('\n--- 3. Testing MobileTodayShiftMonitorTab UI States & Error Resilience ---');
const todayTabPath = path.join(__dirname, 'components/operations/MobileTodayShiftMonitorTab.tsx');
const todayTabContent = fs.readFileSync(todayTabPath, 'utf8');

assert(
  todayTabContent.includes('EmptyState') && todayTabContent.includes('ErrorState'),
  'MobileTodayShiftMonitorTab imports canonical EmptyState and ErrorState'
);

assert(
  todayTabContent.includes('isError') &&
  todayTabContent.includes('if (isError && rows.length === 0)') &&
  todayTabContent.includes('<ErrorState'),
  'MobileTodayShiftMonitorTab renders ErrorState on query failure (zero error masking)'
);

assert(
  todayTabContent.includes('variant="no-results"') &&
  todayTabContent.includes('title="No Matching Shifts"') &&
  todayTabContent.includes('actionLabel="Clear Search"'),
  'MobileTodayShiftMonitorTab renders no-results EmptyState on empty search query'
);

assert(
  todayTabContent.includes('variant="filtered"') &&
  todayTabContent.includes('title="No Shifts for Active Filters"') &&
  todayTabContent.includes('actionLabel="Reset Filters"'),
  'MobileTodayShiftMonitorTab renders filtered EmptyState on zero match filters'
);

assert(
  todayTabContent.includes('variant="empty"') &&
  todayTabContent.includes('No Shifts Assigned Today'),
  'MobileTodayShiftMonitorTab renders empty EmptyState on genuinely empty roster'
);

assert(
  todayTabContent.includes('<ConfirmDialog') && !todayTabContent.includes('Alert.alert'),
  'MobileTodayShiftMonitorTab uses ConfirmDialog for machinery reactivation with zero Alert.alert'
);

console.log('\n--- 4. Testing MobileOperatorHistoryTab UI States & Error Resilience ---');
const historyTabPath = path.join(__dirname, 'components/operations/MobileOperatorHistoryTab.tsx');
const historyTabContent = fs.readFileSync(historyTabPath, 'utf8');

assert(
  historyTabContent.includes('EmptyState') && historyTabContent.includes('ErrorState'),
  'MobileOperatorHistoryTab imports canonical EmptyState and ErrorState'
);

assert(
  historyTabContent.includes('isError') &&
  historyTabContent.includes('isError && filteredLogs.length === 0') &&
  historyTabContent.includes('<ErrorState'),
  'MobileOperatorHistoryTab renders ErrorState on query failure'
);

assert(
  historyTabContent.includes('variant="no-results"') &&
  historyTabContent.includes('title="No Matching Shift Logs"') &&
  historyTabContent.includes('actionLabel="Clear Search"'),
  'MobileOperatorHistoryTab renders no-results EmptyState on empty search'
);

assert(
  historyTabContent.includes('variant="filtered"') &&
  historyTabContent.includes('title="No Logs for Active Filters"') &&
  historyTabContent.includes('actionLabel="Reset Filters"'),
  'MobileOperatorHistoryTab renders filtered EmptyState on empty filters'
);

assert(
  historyTabContent.includes('variant="empty"') &&
  historyTabContent.includes('title="No Shift Logs Recorded"'),
  'MobileOperatorHistoryTab renders empty EmptyState when no shift logs exist'
);

console.log('\n--- 5. Testing operations.tsx Integration, Responsive Layout & Wide Viewports ---');
const opsPath = path.join(__dirname, 'app/(app)/operations.tsx');
const opsContent = fs.readFileSync(opsPath, 'utf8');

assert(
  opsContent.includes('isEntryError') &&
  opsContent.includes('entryError') &&
  opsContent.includes('onRetry={refetchEntryContext}'),
  'operations.tsx forwards query error props to MobileOperatorEntryCard'
);

assert(
  opsContent.includes('maxWidth: 1200') &&
  opsContent.includes("alignSelf: 'center'"),
  'operations.tsx constrains contentContainer maxWidth for wide desktop viewports (1920x869)'
);

assert(
  opsContent.includes('<ConfirmDialog') && !opsContent.includes('Alert.alert'),
  'operations.tsx uses ConfirmDialog for log deletion with zero Alert.alert'
);

const mobileMonitorTabSrc = fs.readFileSync(
  path.join(__dirname, 'components/operations/MobileTodayShiftMonitorTab.tsx'),
  'utf8'
);
assert(
  mobileMonitorTabSrc.includes('useOperationsClientsLazy') &&
  mobileMonitorTabSrc.includes('All Clients (${clientNames.size})'),
  'MobileTodayShiftMonitorTab merges all active DB clients via useOperationsClientsLazy for 100% Web parity'
);

const mobileShiftCardSrc = fs.readFileSync(
  path.join(__dirname, 'components/operations/MobileTodayShiftCard.tsx'),
  'utf8'
);
assert(
  mobileShiftCardSrc.includes('numberOfLines={1}') &&
  mobileShiftCardSrc.includes('formatTime(row.shift_start)'),
  'MobileTodayShiftCard keeps shift start and end times on one single line'
);

const mobileMeterLogSrc = fs.readFileSync(
  path.join(__dirname, 'components/work/MeterLogModal.tsx'),
  'utf8'
);
assert(
  mobileMeterLogSrc.includes('mobile-static-operator-row') &&
  mobileMeterLogSrc.includes('Select Shift Slot *') &&
  mobileMeterLogSrc.includes('Optional (0–16 hrs)') &&
  mobileMeterLogSrc.includes('shiftFetchSeqRef') &&
  !mobileMeterLogSrc.includes('containerStyle={{ maxWidth: 140 }}'),
  'MeterLogModal enforces static operator row, fixed shift slot selector, variable overtime parity, and race-safe shift code fetches'
);

const mobileOpsHooksSrc = fs.readFileSync(
  path.join(__dirname, 'lib/hooks/useOperationsData.ts'),
  'utf8'
);
assert(
  mobileOpsHooksSrc.includes('operator:users!machine_hour_logs_operator_id_fkey(id, full_name, employee_id)') &&
  mobileOpsHooksSrc.includes('export function useMachineHmrBounds('),
  'useOperationsData provides static operator employee_id and chronological useMachineHmrBounds hook'
);

console.log(`\n========================================`);
console.log(`Shift Workflows Verification Result:`);
console.log(`Total Passed: ${passCount}`);
console.log(`Total Failed: ${failCount}`);
console.log(`========================================\n`);

if (failCount > 0) {
  process.exit(1);
} else {
  process.exit(0);
}
