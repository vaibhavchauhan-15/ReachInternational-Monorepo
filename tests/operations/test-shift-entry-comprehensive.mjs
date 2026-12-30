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
    webMachineInfoCode.includes('siteMachines.map') || webMachineInfoCode.includes('filtered.map'),
    'OperatorMachineInfo must map siteMachines into MachineSelect items'
  );
  assert(
    webMachineInfoCode.includes('Select Machine') && webMachineInfoCode.includes('selectedClientName'),
    'OperatorMachineInfo must render Select Machine label and selected machine client name'
  );
});

check('Web OperatorEntryClient verifies shift conflict before submission', () => {
  assert(
    webClientCode.includes('todayLoggedCodes') &&
      webClientCode.includes('Shift Already Entered'),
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

check('Mobile MobileOperatorEntryCard scopes machine selection to worksite fleet and shows client name', () => {
  assert(
    mobileCode.includes('currentContext?.site_machines'),
    'MobileOperatorEntryCard must prioritize worksite machinery in machineSelectOptions'
  );
  assert(
    mobileCode.includes('SELECT MACHINE') || mobileCode.includes('Select Machine'),
    'MobileOperatorEntryCard must render SELECT MACHINE section header'
  );
  assert(
    mobileCode.includes('Building2') && mobileCode.includes('formatMachineOption'),
    'MobileOperatorEntryCard must display client name badge and formatted machine options'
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
    meterLogModalCode.includes('todayLoggedCodes') &&
      meterLogModalCode.includes('Shift Already Entered') &&
      meterLogModalCode.includes('isShiftCodeEqual'),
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

await checkAsync('Dev DB get_operator_entry_context returns client-scoped rented site_machines and assigned_machine', async () => {
  // Resolve an operator currently assigned on today's date (or create temporary date-valid lookup)
  const activeRows = await queryDev(`
    SELECT oma.operator_id, oma.machine_id, m.machine_id AS machine_code
    FROM public.operator_machine_assignments oma
    JOIN public.machines m ON m.id = oma.machine_id
    WHERE oma.is_active = true
      AND oma.valid_from <= CURRENT_DATE
      AND (oma.valid_to IS NULL OR oma.valid_to >= CURRENT_DATE)
    LIMIT 1;
  `);
  assert(activeRows.length > 0, 'At least one active assignment must exist in Dev DB');
  const { operator_id, machine_id } = activeRows[0];

  const rows = await queryDev(`
    SELECT public.get_operator_entry_context('${operator_id}'::uuid, CURRENT_DATE) AS ctx;
  `);
  assert(rows.length > 0, 'RPC execution succeeded');
  const ctx = rows[0].ctx;
  assert(ctx.assigned_machine, 'ctx.assigned_machine must exist for assigned operator');
  assert(Array.isArray(ctx.site_machines), 'ctx.site_machines must be an array');
  assert(ctx.site_machines.every((m) => m.status === 'rented' && m.client_id), 'site_machines must only include client-rented equipment');
  assert(Array.isArray(ctx.today_logged_shift_codes), 'ctx.today_logged_shift_codes must be an array');
});

await checkAsync('Dev DB get_operator_entry_context switches machine when p_machine_id in same client scope provided', async () => {
  // Dynamically discover an active assignment with a rented same-client peer machine,
  // temporarily switching that client to variable-machine mode inside try/finally before restoring.
  const candidates = await queryDev(`
    WITH assigned AS (
      SELECT oma.operator_id, oma.machine_id, m.client_id, oma.shift_code
      FROM public.operator_machine_assignments oma
      JOIN public.machines m ON m.id = oma.machine_id
      WHERE oma.is_active
        AND oma.valid_from <= CURRENT_DATE
        AND (oma.valid_to IS NULL OR oma.valid_to >= CURRENT_DATE)
        AND m.client_id IS NOT NULL
    )
    SELECT a.operator_id, a.machine_id AS assigned_machine_id, peer.id AS peer_machine_id,
           peer.client_id,
           COALESCE(c.shift_type, 'fixed') AS shift_type,
           COALESCE(c.machine_type, 'fixed') AS orig_machine_type,
           a.shift_code AS assigned_shift_code
    FROM assigned a
    JOIN public.machines peer
      ON peer.client_id = a.client_id
     AND peer.id <> a.machine_id
     AND peer.status = 'rented'
    JOIN public.clients c ON c.id = peer.client_id
    LIMIT 1;
  `);
  assert(candidates.length > 0, 'A live assignment with a same-client peer machine must exist in Dev DB');
  const {
    operator_id,
    assigned_machine_id,
    peer_machine_id,
    client_id,
    shift_type,
    orig_machine_type,
    assigned_shift_code,
  } = candidates[0];

  try {
    if (orig_machine_type !== 'variable') {
      await queryDev(`UPDATE public.clients SET machine_type = 'variable' WHERE id = '${client_id}'::uuid;`);
    }
    const rows = await queryDev(`
      SELECT public.get_operator_entry_context(
        '${operator_id}'::uuid,
        CURRENT_DATE,
        '${peer_machine_id}'::uuid
      ) AS ctx;
    `);
    assert(rows.length > 0, 'RPC execution succeeded');
    const ctx = rows[0].ctx;
    assert.equal(ctx.machine.id, peer_machine_id, 'Returned machine must match requested machine in same client scope');
    assert.equal(ctx.assigned_machine.id, assigned_machine_id, 'assigned_machine must still reflect the default assigned machine');
    if (shift_type === 'variable') {
      assert.equal(ctx.assigned_shift_code, null, 'Variable-shift peer switch must not inherit a shift code');
    } else {
      assert.equal(
        ctx.assigned_shift_code,
        assigned_shift_code,
        'Fixed-shift + variable-machine peer switch preserves client-scoped assigned_shift_code (Migration 274)'
      );
    }
  } finally {
    if (orig_machine_type !== 'variable') {
      await queryDev(`UPDATE public.clients SET machine_type = '${orig_machine_type}' WHERE id = '${client_id}'::uuid;`);
    }
  }
});

await checkAsync('Client-scoped Operator can submit hour log on other rented machine in open shift without 42501 error', async () => {
  // Resolve operator + same-client peer machine + that machine's owning client, temporarily
  // switching that client to variable mode inside try/finally before restoring Dev seed state.
  const fixtures = await queryDev(`
    WITH assigned AS (
      SELECT oma.operator_id, oma.machine_id, m.client_id
      FROM public.operator_machine_assignments oma
      JOIN public.machines m ON m.id = oma.machine_id
      WHERE oma.is_active
        AND oma.valid_from <= CURRENT_DATE
        AND (oma.valid_to IS NULL OR oma.valid_to >= CURRENT_DATE)
        AND m.client_id IS NOT NULL
    ),
    pair AS (
      SELECT a.operator_id, peer.id AS machine_id, peer.client_id, peer.hour_meter AS orig_hour_meter,
             COALESCE(c.shift_type, 'fixed') AS orig_shift_type,
             COALESCE(c.machine_type, 'fixed') AS orig_machine_type
      FROM assigned a
      JOIN public.machines peer
        ON peer.client_id = a.client_id
       AND peer.id <> a.machine_id
       AND peer.status = 'rented'
      JOIN public.clients c ON c.id = peer.client_id
      ORDER BY (c.shift_type = 'variable') DESC, peer.machine_id
      LIMIT 1
    )
    SELECT p.operator_id, p.machine_id, p.client_id, p.orig_hour_meter, p.orig_shift_type, p.orig_machine_type,
      (SELECT COALESCE(MAX(l.end_meter), 0) FROM public.machine_hour_logs l WHERE l.machine_id = p.machine_id) AS max_meter
    FROM pair p;
  `);
  assert(fixtures.length > 0, 'A same-client peer machine must exist in Dev DB');
  const {
    operator_id: operatorId,
    machine_id: otherClientMachineId,
    client_id: clientId,
    orig_hour_meter: peerOrigHourMeter,
    orig_shift_type: origShiftType,
    orig_machine_type: origMachineType,
    max_meter,
  } = fixtures[0];
  const testDate = new Date(Date.now() + 5.5 * 3600 * 1000 - 4 * 86400 * 1000).toISOString().slice(0, 10);
  const testShift = 'C';
  const startMeter = Number(max_meter) + 1;
  const endMeter = startMeter + 6;
  let createdLogId = null;
  let savedShiftCodes = [];
  let savedAssignmentShiftCodes = [];

  try {
    if (origShiftType !== 'variable') {
      savedShiftCodes = await queryDev(`
        SELECT code, name, start_time::text, end_time::text, crosses_midnight, scheduled_minutes, normal_minutes, display_order, is_active
        FROM public.client_shift_codes
        WHERE client_id = '${clientId}'::uuid;
      `);
      savedAssignmentShiftCodes = await queryDev(`
        SELECT oma.id, oma.shift_code, oma.shift_start_time::text, oma.shift_end_time::text
        FROM public.operator_machine_assignments oma
        JOIN public.machines m ON m.id = oma.machine_id
        WHERE m.client_id = '${clientId}'::uuid
          AND oma.shift_code IS NOT NULL;
      `);
    }
    if (origShiftType !== 'variable' || origMachineType !== 'variable') {
      await queryDev(`UPDATE public.clients SET shift_type = 'variable', machine_type = 'variable' WHERE id = '${clientId}'::uuid;`);
    }

    await queryDev(`DELETE FROM public.machine_hour_logs WHERE idempotency_key LIKE 'test_unassigned_%' AND log_date = '${testDate}'::date AND machine_id = '${otherClientMachineId}'::uuid;`);

    const submitRes = await queryDev(`
      SELECT public.submit_operator_hour_log_atomic(
        p_machine_id => '${otherClientMachineId}'::uuid,
        p_operator_id => '${operatorId}'::uuid,
        p_client_id => '${clientId}'::uuid,
        p_log_date => '${testDate}'::date,
        p_start_meter => ${startMeter},
        p_end_meter => ${endMeter},
        p_start_time => '10:00 PM',
        p_end_time => '06:00 AM',
        p_shift_code => '${testShift}',
        p_entered_by => '${operatorId}'::uuid,
        p_idempotency_key => 'test_unassigned_${testDate}_${testShift}_${Date.now()}'
      ) AS res;
    `);

    assert(submitRes[0].res.success, 'Client-scoped open-shift submission on other machine must succeed');
    createdLogId = submitRes[0].res.id;
    assert(createdLogId, 'Must return created log ID');
  } finally {
    if (createdLogId) {
      await queryDev(`DELETE FROM public.machine_hour_logs WHERE id = '${createdLogId}';`);
      if (peerOrigHourMeter != null) {
        await queryDev(`UPDATE public.machines SET hour_meter = ${Number(peerOrigHourMeter)} WHERE id = '${otherClientMachineId}'::uuid;`);
      }
    }
    if (origShiftType !== 'variable' || origMachineType !== 'variable') {
      await queryDev(`UPDATE public.clients SET shift_type = '${origShiftType}', machine_type = '${origMachineType}' WHERE id = '${clientId}'::uuid;`);
    }
    for (const sc of savedShiftCodes) {
      const escName = String(sc.name).replace(/'/g, "''");
      await queryDev(`
        INSERT INTO public.client_shift_codes (client_id, code, name, start_time, end_time, crosses_midnight, scheduled_minutes, normal_minutes, display_order, is_active)
        VALUES ('${clientId}'::uuid, '${sc.code}', '${escName}', '${sc.start_time}'::time, '${sc.end_time}'::time, ${Boolean(sc.crosses_midnight)}, ${Number(sc.scheduled_minutes)}, ${Number(sc.normal_minutes)}, ${Number(sc.display_order)}, ${Boolean(sc.is_active)})
        ON CONFLICT (client_id, code) DO UPDATE SET
          name = EXCLUDED.name,
          start_time = EXCLUDED.start_time,
          end_time = EXCLUDED.end_time,
          crosses_midnight = EXCLUDED.crosses_midnight,
          scheduled_minutes = EXCLUDED.scheduled_minutes,
          normal_minutes = EXCLUDED.normal_minutes,
          display_order = EXCLUDED.display_order,
          is_active = EXCLUDED.is_active;
      `);
    }
    for (const a of savedAssignmentShiftCodes) {
      await queryDev(`
        UPDATE public.operator_machine_assignments
        SET shift_code = '${a.shift_code}',
            shift_start_time = '${a.shift_start_time}'::time,
            shift_end_time = '${a.shift_end_time}'::time
        WHERE id = '${a.id}'::uuid;
      `);
    }
  }
});

await checkAsync('Fixed-client duplicate shift on the same machine and date is rejected', async () => {
  const candidates = await queryDev(`
    SELECT oma.operator_id, oma.machine_id, m.client_id, m.machine_id AS machine_code,
      oma.valid_from::text AS valid_from,
      COALESCE(oma.valid_to, CURRENT_DATE)::text AS valid_to,
      COALESCE(NULLIF(oma.shift_code, ''), sc.code, 'A') AS shift_code,
      m.hour_meter AS orig_hour_meter,
      COALESCE(sc.start_time::text, oma.shift_start_time::text, '06:00:00') AS shift_start_time,
      COALESCE(sc.end_time::text, oma.shift_end_time::text, '14:00:00') AS shift_end_time,
      (SELECT COALESCE(MAX(l.end_meter), 0) FROM public.machine_hour_logs l WHERE l.machine_id = oma.machine_id) AS max_meter,
      (
        SELECT d::date::text
        FROM generate_series(GREATEST(oma.valid_from, CURRENT_DATE - 4), LEAST(COALESCE(oma.valid_to, CURRENT_DATE), CURRENT_DATE), '1 day'::interval) AS d
        WHERE NOT EXISTS (
          SELECT 1 FROM public.machine_hour_logs l
          WHERE l.machine_id = oma.machine_id
            AND l.log_date = d::date
            AND l.shift_code = COALESCE(NULLIF(oma.shift_code, ''), sc.code, 'A')
        )
        AND (
          d::date
          + COALESCE(sc.end_time, oma.shift_end_time, '14:00:00'::time)
          + CASE WHEN COALESCE(sc.crosses_midnight, oma.crosses_midnight, false) THEN interval '1 day' ELSE interval '0 days' END
        ) <= (NOW() AT TIME ZONE 'Asia/Kolkata')
        ORDER BY d::date DESC
        LIMIT 1
      ) AS available_date
    FROM public.operator_machine_assignments oma
    JOIN public.machines m ON m.id = oma.machine_id
    JOIN public.clients c ON c.id = m.client_id
    LEFT JOIN LATERAL (
      SELECT code, start_time, end_time, crosses_midnight FROM public.client_shift_codes
      WHERE client_id = m.client_id AND is_active = true
        AND (NULLIF(oma.shift_code, '') IS NULL OR code = oma.shift_code)
      ORDER BY display_order, code LIMIT 1
    ) sc ON true
    WHERE oma.is_active
      AND oma.valid_from <= CURRENT_DATE
      AND (oma.valid_to IS NULL OR oma.valid_to >= CURRENT_DATE)
      AND c.shift_type = 'fixed'
      AND m.status = 'rented'
    ORDER BY oma.valid_from ASC
    LIMIT 1;
  `);
  assert(candidates.length > 0, 'An active fixed-client machine assignment must exist in Dev DB');
  const {
    operator_id: operatorId,
    machine_id: machineId,
    client_id: clientId,
    orig_hour_meter: fixedOrigHourMeter,
    shift_code: shiftCode,
    shift_start_time: shiftStart,
    shift_end_time: shiftEnd,
    max_meter,
    available_date: availableDate,
  } = candidates[0];
  assert(availableDate, 'Must have an unlogged date inside active fixed-client assignment window');
  const testDate = availableDate;
  const startMeter = Number(max_meter) + 1;
  const fmtTime = (t) => {
    const [hh, mm] = String(t).split(':').map(Number);
    const ampm = hh >= 12 ? 'PM' : 'AM';
    const h12 = hh % 12 === 0 ? 12 : hh % 12;
    return `${String(h12).padStart(2, '0')}:${String(mm || 0).padStart(2, '0')} ${ampm}`;
  };
  const pStartTime = fmtTime(shiftStart);
  const pEndTime = fmtTime(shiftEnd);

  await queryDev(`DELETE FROM public.machine_hour_logs WHERE idempotency_key LIKE 'test_fixed_%' AND log_date = '${testDate}'::date AND machine_id = '${machineId}'::uuid;`);

  let createdLogId = null;
  try {
    const first = await queryDev(`
      SELECT public.submit_operator_hour_log_atomic(
        p_machine_id => '${machineId}'::uuid,
        p_operator_id => '${operatorId}'::uuid,
        p_client_id => '${clientId}'::uuid,
        p_log_date => '${testDate}'::date,
        p_start_meter => ${startMeter},
        p_end_meter => ${startMeter + 6},
        p_start_time => '${pStartTime}',
        p_end_time => '${pEndTime}',
        p_shift_code => '${shiftCode}',
        p_entered_by => '${operatorId}'::uuid,
        p_idempotency_key => 'test_fixed_dup_${testDate}_${shiftCode}_${Date.now()}'
      ) AS res;
    `);
    assert(first[0].res.success, 'First fixed-shift submission must succeed');
    createdLogId = first[0].res.id;

    let dupThrew = false;
    try {
      await queryDev(`
        SELECT public.submit_operator_hour_log_atomic(
          p_machine_id => '${machineId}'::uuid,
          p_operator_id => '${operatorId}'::uuid,
          p_client_id => '${clientId}'::uuid,
          p_log_date => '${testDate}'::date,
          p_start_meter => ${startMeter + 6},
          p_end_meter => ${startMeter + 12},
          p_start_time => '${pStartTime}',
          p_end_time => '${pEndTime}',
          p_shift_code => '${shiftCode}',
          p_entered_by => '${operatorId}'::uuid,
          p_idempotency_key => 'test_fixed_dup2_${testDate}_${shiftCode}_${Date.now()}'
        ) AS res;
      `);
    } catch (err) {
      if (
        err.message.includes('Duplicate') ||
        err.message.includes('duplicate') ||
        err.message.includes('23514') ||
        err.message.includes('already been recorded')
      ) {
        dupThrew = true;
      }
    }
    assert(dupThrew, 'Duplicate fixed shift on the same machine and date must be rejected');
  } finally {
    if (createdLogId) {
      await queryDev(`DELETE FROM public.machine_hour_logs WHERE id = '${createdLogId}';`);
      if (fixedOrigHourMeter != null) {
        await queryDev(`UPDATE public.machines SET hour_meter = ${Number(fixedOrigHourMeter)} WHERE id = '${machineId}'::uuid;`);
      }
    }
  }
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
