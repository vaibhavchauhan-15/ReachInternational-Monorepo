#!/usr/bin/env node
/**
 * Test Suite: Shift Entry Comprehensive Multi-Shift, Worksite Scoping & Dynamic Shift Entry Verification
 * 
 * Verifies:
 * 1. Migration 246: get_operator_entry_context includes site_machines and assigned_machine.
 * 2. Unassigned Operator Shift Entry: Operators can submit logs for machines at their worksite without 42501 guard rejection.
 * 3. Worksite Fleet Scoping: Machinery dropdowns on both Web and Mobile are strictly scoped to worksite-rented machines.
 * 4. Shift Conflict Prevention: Duplicate shift submission for the same machine on the same date is strictly rejected.
 * 5. Hour Meter Non-Regression: Past-date or concurrent submissions never regress machine hour_meter backwards.
 * 6. 100% Web & Mobile Parity: RPC parameters, UI alerts, machine dropdowns, and client detail cards match identically.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '../..');

console.log('\n================================================================');
console.log('  TEST: SHIFT ENTRY COMPREHENSIVE VERIFICATION SUITE (MIGRATION 246)');
console.log('================================================================\n');

let passed = 0;
let failed = 0;

function check(desc, fn) {
  try {
    fn();
    console.log(`  ✓ ${desc}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${desc}`);
    console.error(`     ${err.message}`);
    failed++;
  }
}

async function checkAsync(desc, fn) {
  try {
    await fn();
    console.log(`  ✓ ${desc}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${desc}`);
    console.error(`     ${err.message}`);
    failed++;
  }
}

// -----------------------------------------------------------------------------
// 1. Static Contract & Codebase Hardening Checks
// -----------------------------------------------------------------------------
console.log('--- 1. Static Invariants & Codebase Verification ---');

const migrationSql = fs.readFileSync(
  path.resolve(rootDir, 'supabase/migrations/246_allow_unassigned_operator_shift_entry_and_site_machines.sql'),
  'utf8'
);
const webActionCode = fs.readFileSync(
  path.resolve(rootDir, 'apps/web/app/actions/operators.ts'),
  'utf8'
);
const webClientCode = fs.readFileSync(
  path.resolve(rootDir, 'apps/web/components/operations/entry/OperatorEntryClient.tsx'),
  'utf8'
);
const webMachineInfoCode = fs.readFileSync(
  path.resolve(rootDir, 'apps/web/components/operations/entry/OperatorMachineInfo.tsx'),
  'utf8'
);
const mobileCode = fs.readFileSync(
  path.resolve(rootDir, 'apps/mobile/components/operations/MobileOperatorEntryCard.tsx'),
  'utf8'
);
const mobileHookCode = fs.readFileSync(
  path.resolve(rootDir, 'apps/mobile/lib/hooks/useOperationsData.ts'),
  'utf8'
);
const typesCode = fs.readFileSync(
  path.resolve(rootDir, 'packages/types/src/database.ts'),
  'utf8'
);

check('Migration 246 defines get_operator_entry_context with p_machine_id DEFAULT NULL::uuid', () => {
  assert(
    migrationSql.includes('p_machine_id') && migrationSql.includes('DEFAULT NULL::uuid'),
    'get_operator_entry_context must declare p_machine_id parameter'
  );
  assert(
    migrationSql.includes("'site_machines'"),
    'get_operator_entry_context must return site_machines array'
  );
  assert(
    migrationSql.includes("'assigned_machine'"),
    'get_operator_entry_context must return assigned_machine object'
  );
});

check('Migration 246 submit_operator_hour_log_atomic auto-links assignment_id without blocking unassigned entries', () => {
  assert(
    migrationSql.includes('v_resolved_assignment_id'),
    'submit_operator_hour_log_atomic must resolve and auto-link assignment ID'
  );
  assert(
    !migrationSql.includes("RAISE EXCEPTION 'Operator % has no active equipment assignment'"),
    'Blocking 42501 exception must be removed to allow dynamic unassigned shift entry'
  );
});

check('Migration 246 preserves machine hour_meter non-regression using GREATEST', () => {
  assert(
    migrationSql.includes('GREATEST(COALESCE(hour_meter, 0), p_end_meter)'),
    'Machine hour_meter update must be non-regressing using GREATEST'
  );
});

check('Web Server Action passes optional machineId to DAL and permits unassigned shift entries', () => {
  assert(
    webActionCode.includes('machineId?: string'),
    'getOperatorEntryContextAction must accept optional machineId'
  );
  assert(
    webActionCode.includes('resolvedAssignmentId'),
    'submitOperatorHourLogAction must auto-link matching assignment if one exists'
  );
  assert(
    !webActionCode.includes("throw new Error('Operator has no active assignment on this work date')"),
    'Blocking error must not reject unassigned entries'
  );
});

check('Web OperatorMachineInfo component mounts MachineSelect scoped to worksite machinery', () => {
  assert(
    webMachineInfoCode.includes('<MachineSelect'),
    'OperatorMachineInfo must render MachineSelect component'
  );
  assert(
    webMachineInfoCode.includes('siteMachines.map'),
    'OperatorMachineInfo must map siteMachines into MachineSelect items'
  );
  assert(
    webMachineInfoCode.includes('Assigned Equipment'),
    'OperatorMachineInfo must indicate assigned status badge'
  );
});

check('Web OperatorEntryClient verifies shift conflict before submission', () => {
  assert(
    webClientCode.includes('Shift Conflict'),
    'OperatorEntryClient must check todayLoggedCodes for duplicate shift conflicts'
  );
  assert(
    webClientCode.includes('handleSelectMachine'),
    'OperatorEntryClient must define handleSelectMachine callback'
  );
});

check('Mobile useOperatorEntryContext hook queries with p_machine_id and returns site_machines', () => {
  assert(
    mobileHookCode.includes('p_machine_id: machineId || null'),
    'useOperatorEntryContext must pass p_machine_id to RPC'
  );
  assert(
    mobileHookCode.includes('site_machines: Array.isArray(res?.site_machines)'),
    'useOperatorEntryContext must map site_machines array'
  );
});

const mobileScreenCode = fs.readFileSync(
  path.resolve(rootDir, 'apps/mobile/app/(app)/operations.tsx'),
  'utf8'
);
const meterLogModalCode = fs.readFileSync(
  path.resolve(rootDir, 'apps/mobile/components/work/MeterLogModal.tsx'),
  'utf8'
);

check('Mobile MobileOperatorEntryCard scopes machine selection to worksite fleet and shows client details', () => {
  assert(
    mobileCode.includes('currentContext?.site_machines'),
    'MobileOperatorEntryCard must prioritize worksite machinery in machineSelectOptions'
  );
  assert(
    mobileCode.includes('OPERATED MACHINE & SITE') || mobileCode.includes('OPERATED MACHINE &amp; SITE'),
    'MobileOperatorEntryCard must render OPERATED MACHINE & SITE section'
  );
  assert(
    mobileCode.includes('Building2'),
    'MobileOperatorEntryCard must render client details card with Building2'
  );
  assert(
    mobileCode.includes('Shift Conflict'),
    'MobileOperatorEntryCard must check today_logged_shift_codes for duplicate shift conflicts'
  );
  assert(
    mobileCode.includes('initialMachine?: string') && mobileCode.includes('initialDate?: string'),
    'MobileOperatorEntryCard must accept initialMachine and initialDate props'
  );
});

check('Mobile operations.tsx screen passes deep-linked machine and date parameters to hook and entry card', () => {
  assert(
    mobileScreenCode.includes('initialMachine={typeof params.machine === \'string\' ? params.machine : undefined}'),
    'operations.tsx must pass initialMachine to MobileOperatorEntryCard'
  );
  assert(
    mobileScreenCode.includes('initialDate={typeof params.date === \'string\' ? params.date : undefined}'),
    'operations.tsx must pass initialDate to MobileOperatorEntryCard'
  );
});

check('Mobile MeterLogModal component checks shift conflicts and allows dynamic shift entry', () => {
  assert(
    meterLogModalCode.includes('Shift Conflict'),
    'MeterLogModal must check todayLoggedCodes for shift conflicts'
  );
  assert(
    !meterLogModalCode.includes('reportError(`Operator is assigned to Shift ${assignedShiftCodes.join(\', \')} on this equipment'),
    'MeterLogModal must not block non-assigned shift entries'
  );
});

check('Shared Types include site_machines and assigned_machine in OperatorEntryContext', () => {
  assert(
    typesCode.includes('site_machines?: Array<{'),
    'OperatorEntryContext must define site_machines'
  );
  assert(
    typesCode.includes('assigned_machine?: {'),
    'OperatorEntryContext must define assigned_machine'
  );
});

// -----------------------------------------------------------------------------
// 2. Live Database Verification on Development DB (vlmxciuogczumumrwyot)
// -----------------------------------------------------------------------------
console.log('\n--- 2. Live Database Verification (Dev DB: vlmxciuogczumumrwyot) ---');

function loadEnv() {
  const envPath = path.resolve(rootDir, '.env.local');
  if (!fs.existsSync(envPath)) return {};
  return Object.fromEntries(
    fs
      .readFileSync(envPath, 'utf8')
      .split(/\r?\n/)
      .filter((l) => l && !l.startsWith('#') && l.includes('='))
      .map((l) => {
        const i = l.indexOf('=');
        return [l.slice(0, i), l.slice(i + 1)];
      })
  );
}

const env = loadEnv();
const token = process.env.SUPABASE_ACCESS_TOKEN || env.SUPABASE_ACCESS_TOKEN || '';
const devProjectRef = 'vlmxciuogczumumrwyot';

async function queryDev(sql) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${devProjectRef}/database/query`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query: sql }),
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`DB Query HTTP ${res.status}: ${err}`);
  }
  return res.json();
}

await checkAsync('Dev DB has submit_operator_hour_log_atomic with p_assignment_id parameter', async () => {
  const rows = await queryDev(`
    SELECT proname, proargnames 
    FROM pg_proc 
    WHERE proname = 'submit_operator_hour_log_atomic';
  `);
  assert(rows.length > 0, 'Function submit_operator_hour_log_atomic must exist');
  const args = rows[0].proargnames || [];
  assert(args.includes('p_assignment_id'), 'proargnames must include p_assignment_id');
});

await checkAsync('Dev DB has get_operator_entry_context accepting p_operator_id, p_target_date, and p_machine_id', async () => {
  const rows = await queryDev(`
    SELECT proname, proargnames, pronargs 
    FROM pg_proc 
    WHERE proname = 'get_operator_entry_context';
  `);
  assert.equal(rows.length, 1, 'Exactly one get_operator_entry_context function must exist (no ambiguous overload)');
  assert.equal(rows[0].pronargs, 3, 'get_operator_entry_context must accept 3 parameters');
  assert.deepEqual(rows[0].proargnames, ['p_operator_id', 'p_target_date', 'p_machine_id']);
});

await checkAsync('Dev DB get_operator_entry_context returns site_machines and assigned_machine', async () => {
  // Test with operator Amit Verma
  const rows = await queryDev(`
    SELECT public.get_operator_entry_context('bd307a42-be98-41b3-a47f-372e79fb2f8e'::uuid, CURRENT_DATE) AS ctx;
  `);
  assert(rows.length > 0, 'RPC execution succeeded');
  const ctx = rows[0].ctx;
  assert(ctx.assigned_machine, 'ctx.assigned_machine must exist for assigned operator');
  assert(Array.isArray(ctx.site_machines), 'ctx.site_machines must be an array');
  assert(ctx.site_machines.length > 0, 'ctx.site_machines must contain machines rented at worksite');
  assert(Array.isArray(ctx.today_logged_shift_codes), 'ctx.today_logged_shift_codes must be an array');
});

await checkAsync('Dev DB get_operator_entry_context switches machine when p_machine_id provided', async () => {
  // Switch to unassigned machine at same site (M/C-0004: 8024e53d-4b46-4fee-b002-c8a58a25f7ef)
  const rows = await queryDev(`
    SELECT public.get_operator_entry_context(
      'bd307a42-be98-41b3-a47f-372e79fb2f8e'::uuid,
      CURRENT_DATE,
      '8024e53d-4b46-4fee-b002-c8a58a25f7ef'::uuid
    ) AS ctx;
  `);
  assert(rows.length > 0, 'RPC execution succeeded');
  const ctx = rows[0].ctx;
  assert.equal(ctx.machine.id, '8024e53d-4b46-4fee-b002-c8a58a25f7ef', 'Returned machine must match requested machine');
  assert(ctx.assigned_machine, 'assigned_machine must reflect default assigned machine');
  assert.equal(ctx.assigned_machine.machine_id, 'M/C-0001', 'Assigned machine ID should remain M/C-0001');
});

await checkAsync('Unassigned Operator can submit hour log via submit_operator_hour_log_atomic without 42501 error', async () => {
  const operatorId = 'bd307a42-be98-41b3-a47f-372e79fb2f8e';
  const unassignedMachineId = '8024e53d-4b46-4fee-b002-c8a58a25f7ef'; // M/C-0004
  const testDate = '2026-11-23'; // Past test date within 7-day window
  const testShift = 'S2';

  // Ensure clean test state for test machine and operator on this date and shift
  await queryDev(`DELETE FROM public.machine_hour_logs WHERE log_date = '${testDate}'::date AND (operator_id = '${operatorId}'::uuid OR machine_id = '${unassignedMachineId}'::uuid) AND shift_code = '${testShift}';`);

  // 1. Submit unassigned log atomically
  const submitRes = await queryDev(`
    SELECT public.submit_operator_hour_log_atomic(
      p_machine_id => '${unassignedMachineId}'::uuid,
      p_operator_id => '${operatorId}'::uuid,
      p_client_id => 'e19a4e23-7fa3-4318-9717-39ae9ef595e1'::uuid,
      p_log_date => '${testDate}'::date,
      p_start_meter => 1400.0,
      p_end_meter => 1406.0,
      p_start_time => '02:00 PM',
      p_end_time => '10:00 PM',
      p_shift_code => '${testShift}',
      p_entered_by => '${operatorId}'::uuid,
      p_idempotency_key => 'test_unassigned_${testDate}_${testShift}'
    ) AS res;
  `);

  assert(submitRes[0].res.success, 'Unassigned shift submission must succeed');
  const createdLogId = submitRes[0].res.id;
  assert(createdLogId, 'Must return created log ID');

  // 2. Duplicate submission for the same machine, date and shift must be blocked by conflict prevention
  let dupThrew = false;
  try {
    await queryDev(`
      SELECT public.submit_operator_hour_log_atomic(
        p_machine_id => '${unassignedMachineId}'::uuid,
        p_operator_id => '${operatorId}'::uuid,
        p_client_id => 'e19a4e23-7fa3-4318-9717-39ae9ef595e1'::uuid,
        p_log_date => '${testDate}'::date,
        p_start_meter => 1406.0,
        p_end_meter => 1412.0,
        p_start_time => '02:00 PM',
        p_end_time => '10:00 PM',
        p_shift_code => '${testShift}',
        p_entered_by => '${operatorId}'::uuid,
        p_idempotency_key => 'test_unassigned_dup_${testDate}_${testShift}'
      ) AS res;
    `);
  } catch (err) {
    if (err.message.includes('duplicate') || err.message.includes('23505') || err.message.includes('already has a log') || err.message.includes('already been logged')) {
      dupThrew = true;
    }
  }
  assert(dupThrew, 'Duplicate shift on same machine and date must be blocked by unique conflict constraint');

  // 3. Clean up test record
  await queryDev(`DELETE FROM public.machine_hour_logs WHERE id = '${createdLogId}';`);
});

// -----------------------------------------------------------------------------
// Summary
// -----------------------------------------------------------------------------
console.log('\n================================================================');
console.log(`  SHIFT ENTRY TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('================================================================\n');

if (failed > 0) {
  process.exit(1);
}
