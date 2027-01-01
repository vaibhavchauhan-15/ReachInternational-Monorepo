/**
 * Runtime Verification Suite for Offline Shift Log Deduplication & Native App Flow
 * Imports the REAL `OfflineQueueManager`, `normalizeShiftCode`, and `buildShiftLogIdempotencyKey`
 * modules instead of duplicating logic.
 */

import '../scripts/register-test-loader.mjs';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.resolve(path.dirname(__filename), '..');

const {
  OfflineQueueManager,
  normalizeShiftCode,
  buildShiftLogIdempotencyKey,
} = await import('../lib/offline/OfflineQueueManager.ts');
const { getISTDateString, addDaysToDateStr } = await import('@reachinternational/utils');

console.log('================================================================');
console.log('  OFFLINE SHIFT LOG DEDUPLICATION & RESILIENCE TEST SUITE');
console.log('================================================================\n');

let passed = 0;
let total = 0;

async function check(title, assertion) {
  total++;
  try {
    await assertion();
    console.log(`  ✓ ${title}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ ${title}`);
    console.error(`     Error: ${err?.message || err}`);
    process.exitCode = 1;
  }
}

function resetRuntimeState() {
  const st = globalThis.__MOBILE_TEST_STATE__;
  st.storageMap.clear();
  st.isConnected = false;
  st.isInternetReachable = false;
  st.rpcCalls = [];
  st.rpcError = null;
  st.insertError = null;
}

const manager = OfflineQueueManager.getInstance();

// -----------------------------------------------------------------------------
// [1/4] Real normalizeShiftCode & buildShiftLogIdempotencyKey
// -----------------------------------------------------------------------------
console.log('[1/4] Verifying Real Shift Code Normalization & Key Computation...');

await check('normalizeShiftCode strips "Shift" prefix, trims, and uppercases cleanly', () => {
  assert.equal(normalizeShiftCode('Shift A'), 'A');
  assert.equal(normalizeShiftCode('  shift   s1 '), 'S1');
  assert.equal(normalizeShiftCode('b'), 'B');
  assert.equal(normalizeShiftCode(null), '');
  assert.equal(normalizeShiftCode(undefined), '');
});

await check('buildShiftLogIdempotencyKey computes identical deterministic keys for equivalent inputs', () => {
  const key1 = buildShiftLogIdempotencyKey({
    operatorId: 'user-001',
    machineId: 'm-555',
    logDate: '2026-10-13',
    shiftCode: 'Shift A',
  });
  const key2 = buildShiftLogIdempotencyKey({
    operatorId: ' user-001 ',
    machineId: ' m-555 ',
    logDate: '2026-10-13',
    shiftCode: 'a',
  });
  assert.equal(key1, key2);
  assert.equal(key1, 'ihl_m-555_user-001_2026-10-13_A');
});

// -----------------------------------------------------------------------------
// [2/4] Real Runtime Enqueue Deduplication & Pre-Queue Validation
// -----------------------------------------------------------------------------
console.log('\n[2/4] Verifying Runtime OfflineQueueManager Deduplication & Collision Checks...');

await check('enqueue merges duplicate (machine, date, shift) into one entry instead of duplicating', async () => {
  resetRuntimeState();
  await manager.clearQueue();
  const today = getISTDateString();

  const first = await manager.enqueue('SUBMIT_HOUR_LOG', {
    machine_id: 'mc-1',
    operator_id: 'op-1',
    log_date: today,
    shift_code: 'A',
    start_meter: 100,
    end_meter: 105,
  });

  const second = await manager.enqueue('SUBMIT_HOUR_LOG', {
    machine_id: 'mc-1',
    operator_id: 'op-1',
    log_date: today,
    shift_code: 'Shift A',
    start_meter: 100,
    end_meter: 108,
  });

  const queue = await manager.getQueue();
  assert.equal(queue.length, 1, 'Duplicate shift submission must merge in place');
  assert.equal(queue[0].id, first.id);
  assert.equal(second.payload.end_meter, 108);
});

await check('findDuplicateMutation detects operator collision across different machines on same shift/date', async () => {
  const today = getISTDateString();
  const dup = manager.findDuplicateMutation('SUBMIT_HOUR_LOG', {
    machine_id: 'mc-2',
    operator_id: 'op-1',
    log_date: today,
    shift_code: 'A',
  });
  assert.ok(dup, 'Must detect operator duplicate across equipment on same date & shift');

  const safeOtherShift = manager.findDuplicateMutation('SUBMIT_HOUR_LOG', {
    machine_id: 'mc-2',
    operator_id: 'op-1',
    log_date: today,
    shift_code: 'B',
  });
  assert.equal(safeOtherShift, null, 'Different shift code must not collide');
});

await check('checkDuplicateShiftLog detects both queued logs and cached server logs, and skips check for variable shifts', () => {
  const today = getISTDateString();

  const queuedCheck = manager.checkDuplicateShiftLog({
    machineId: 'mc-1',
    operatorId: 'op-99',
    logDate: today,
    shiftCode: 'Shift A',
  });
  assert.equal(queuedCheck.isDuplicate, true);
  assert.ok(queuedCheck.reason?.includes('queued locally'));

  const serverCheck = manager.checkDuplicateShiftLog({
    machineId: 'mc-9',
    operatorId: 'op-2',
    logDate: today,
    shiftCode: 'B',
    existingLogs: [
      { machine_id: 'mc-9', operator_id: 'op-other', log_date: today, shift_code: 'Shift B' },
    ],
  });
  assert.equal(serverCheck.isDuplicate, true);
  assert.ok(serverCheck.reason?.includes('already been recorded on the server'));

  const variableCheck = manager.checkDuplicateShiftLog({
    machineId: 'mc-1',
    operatorId: 'op-1',
    logDate: today,
    shiftCode: 'A',
    isVariableShift: true,
  });
  assert.equal(variableCheck.isDuplicate, false);
});

// -----------------------------------------------------------------------------
// [3/4] Real Runtime Drain Behavior: PG 23505 Replay & 7-Day Window Expiry
// -----------------------------------------------------------------------------
console.log('\n[3/4] Verifying Runtime drainQueue() PG 23505 Replay & 7-Day Window Expiry...');

await check('drainQueue treats PostgreSQL 23505 unique replay as synced and prunes item cleanly', async () => {
  resetRuntimeState();
  await manager.clearQueue();
  const st = globalThis.__MOBILE_TEST_STATE__;
  const today = getISTDateString();

  await manager.enqueue('SUBMIT_HOUR_LOG', {
    machine_id: 'mc-1',
    operator_id: 'op-1',
    log_date: today,
    shift_code: 'A',
    start_meter: 100,
    end_meter: 108,
  });

  st.isConnected = true;
  st.isInternetReachable = true;
  st.rpcError = { code: '23505', message: 'duplicate key value violates unique constraint "uq_machine_hour_logs_machine_date_shift"' };

  await manager.drainQueue();
  assert.equal((await manager.getQueue()).length, 0, 'Synced 23505 replay item must be pruned');
});

await check('drainQueue permanently flags >7-day expired entries as failed instead of calling RPC', async () => {
  resetRuntimeState();
  await manager.clearQueue();
  const st = globalThis.__MOBILE_TEST_STATE__;
  const expiredDate = addDaysToDateStr(getISTDateString(), -10);

  await manager.enqueue('SUBMIT_HOUR_LOG', {
    machine_id: 'mc-1',
    operator_id: 'op-1',
    log_date: expiredDate,
    shift_code: 'A',
    start_meter: 100,
    end_meter: 108,
  });

  st.isConnected = true;
  st.isInternetReachable = true;

  await manager.drainQueue();
  const queue = await manager.getQueue();
  assert.equal(st.rpcCalls.length, 0, 'Expired entry must fail locally before RPC');
  assert.equal(queue.length, 1);
  assert.equal(queue[0].status, 'failed');
  assert.ok(queue[0].last_error?.includes('7 days') || queue[0].last_error?.includes('outside the 7-day'));
});

manager.teardown();

// -----------------------------------------------------------------------------
// [4/4] UI Screen/Component Integrations & Alert.alert Elimination
// -----------------------------------------------------------------------------
console.log('\n[4/4] Verifying UI Modal Parity (Zero Alert.alert & ConfirmDialog/SyncStatusBadge Integration)...');

await check('OfflineCollisionModal, operations.tsx, MobileTodayShiftMonitorTab, MobileOperatorHistoryTab use ConfirmDialog & zero Alert.alert', () => {
  const collisionSrc = fs.readFileSync(path.join(__dirname, 'components', 'offline', 'OfflineCollisionModal.tsx'), 'utf8');
  assert.equal(collisionSrc.includes('Alert.alert'), false);
  assert.ok(collisionSrc.includes('<ConfirmDialog'));

  const opsSrc = fs.readFileSync(path.join(__dirname, 'app', '(app)', 'operations.tsx'), 'utf8');
  assert.equal(opsSrc.includes('Alert.alert'), false);
  assert.ok(opsSrc.includes('<ConfirmDialog'));

  const monitorSrc = fs.readFileSync(path.join(__dirname, 'components', 'operations', 'MobileTodayShiftMonitorTab.tsx'), 'utf8');
  assert.equal(monitorSrc.includes('Alert.alert'), false);
  assert.ok(monitorSrc.includes('<ConfirmDialog'));

  const historySrc = fs.readFileSync(path.join(__dirname, 'components', 'operations', 'MobileOperatorHistoryTab.tsx'), 'utf8');
  assert.equal(historySrc.includes('Alert.alert'), false);
  assert.ok(historySrc.includes('<SyncStatusBadge'));
});

console.log('\n------------------------------------------------------------');
console.log(`Results: ${passed} / ${total} checks passed successfully.`);
console.log('------------------------------------------------------------\n');

if (passed === total) {
  console.log('🎉 ALL OFFLINE DUPLICATION PREVENTION & APP FLOW TESTS PASSED!\n');
} else {
  console.error('❌ Some tests failed. Please review the output above.\n');
  process.exit(1);
}
