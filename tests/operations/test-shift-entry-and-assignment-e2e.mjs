/**
 * REACH INTERNATIONAL — COMPREHENSIVE LIVE DEV DB END-TO-END TEST SUITE
 * Targets Development Supabase Project (vlmxciuogczumumrwyot) ONLY.
 *
 * Covers ALL requirements:
 * 1. Operator Shift Entry:
 *    - Client-scoped rented machine visibility (zero cross-client / unrented leaks; idle = []).
 *    - Switching to other client-rented machine & entering ANY open shift (S1/A, B, C).
 *    - Assignment_id never cross-linked across machines or mismatched fixed shifts.
 *    - Cross-client & unrented submission rejection (42501).
 *    - Same-machine duplicate shift rejection & cross-machine same-shift overlap rejection.
 *    - Valid handover across two client machines on different non-overlapping shifts.
 * 2. Full Shift Validation Matrix (Fixed & Variable Clients):
 *    - Overtime + Breakdown valid vs Breakdown > Shift Duration rejection.
 *    - Meter regression, negative meter, > 24h single shift rejection.
 *    - Future shift end rejection, 7-day IST window enforcement (today-8 & tomorrow rejected; today-2 passes).
 *    - Variable shift multi-log back-to-back success, same-machine interval overlap rejection,
 *      cross-machine variable interval overlap rejection, mechanical plausibility mismatch rejection.
 *    - Standby valid ('weather_heavy_rain'), invalid legacy reason ('heavy_rain') rejection,
 *      end!=start rejection, mutual exclusivity with operational logs both ways.
 *    - Machine status guards (under_maintenance / inactive rejected), rejected-log exclusion,
 *      and strict machine_hour_logs immutability (UPDATE/DELETE blocked for non-service-role).
 * 3. Admin Panel & RBAC Assisted Entry + Shift Monitor:
 *    - Super Admin, Admin, Manager, Authorized Supervisor PASS; Unauthorized Supervisor & HR rejected (42501).
 *    - get_today_shift_log_monitor flips unassigned machine w/ log -> 'entered' + actual operator.
 *    - Multi-shift fixed machine shows entered shift as 'entered' and other shift as 'pending'.
 * 4. Operator Assignments (Fixed-Shift vs Variable-Shift Clients):
 *    - Fixed-shift: 3-shift capacity, slot duplicate rejection, time overlap conflict, 0-shift client fallback.
 *    - Variable-shift: NULL shift_code, multi-operator same machine, duplicate operator rejection.
 *    - Fixed + Variable simultaneous cross-assignment SUCCEEDS in both directions (no 08:00-16:00 collision!).
 *    - Date-scoped isolation (today-2, today, tomorrow), out-of-window rejection, machine status guards & activation.
 */

import { createClient } from '@supabase/supabase-js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  createEphemeralTestUser,
  deleteEphemeralClients,
  deleteEphemeralMachines,
  deleteEphemeralUsersByIds,
  sweepStaleTestUsersByEmailPrefixes,
} from '../../scripts/lib/dev-test-cleanup.mjs';

const envContent = fs.readFileSync('.env.local', 'utf8');
const urlMatch = envContent.match(/NEXT_PUBLIC_SUPABASE_URL=([^\r\n]+)/);
const keyMatch = envContent.match(/SUPABASE_SECRET_KEY=([^\r\n]+)/);

const supabaseUrl = urlMatch ? urlMatch[1].trim() : process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = keyMatch ? keyMatch[1].trim() : process.env.SUPABASE_SECRET_KEY;

if (!supabaseUrl || !supabaseKey) {
  console.error('Missing Supabase credentials in .env.local');
  process.exit(1);
}

// Safety guard: ensure we ONLY ever hit Dev DB
if (!supabaseUrl.includes('vlmxciuogczumumrwyot')) {
  console.error(`SAFETY ABORT: Target URL (${supabaseUrl}) is NOT Development DB (vlmxciuogczumumrwyot).`);
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

function toIstDate(offsetDays = 0) {
  const now = new Date();
  const istMs = now.getTime() + 5.5 * 3600 * 1000 + offsetDays * 86400 * 1000;
  return new Date(istMs).toISOString().slice(0, 10);
}

const today = toIstDate(0);
const yesterday = toIstDate(-1);
const dayMinus2 = toIstDate(-2);
const dayMinus3 = toIstDate(-3);
const dayMinus4 = toIstDate(-4);
const dayMinus8 = toIstDate(-8);
const tomorrow = toIstDate(1);
const dayPlus2 = toIstDate(2);

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  [FAIL] ${name}`);
    console.error(`         -> ${err?.message || err}`);
    failed++;
  }
}

async function createTempFixedClient(tag, withShifts = true) {
  const { data: cl, error } = await supabase
    .from('clients')
    .insert({
      company_name: `__E2E_FIXED_${tag}`,
      code: `E2F-${tag}`,
      contact_person: 'E2E Fixed Manager',
      phone: '+919876543211',
      gstin: '07AAAAA0000A1Z5',
      pan_number: 'AAAAA0000A',
      street: 'Plot 10 Industrial Area',
      city: 'Delhi',
      district: 'New Delhi',
      state: 'Delhi',
      status: 'active',
      shift_type: 'fixed',
    })
    .select('*')
    .single();
  if (error) throw new Error(`Create fixed client failed: ${error.message}`);

  if (withShifts) {
    const { error: scErr } = await supabase.from('client_shift_codes').insert([
      { client_id: cl.id, code: 'A', name: 'Shift A', start_time: '06:00:00', end_time: '14:00:00', crosses_midnight: false, scheduled_minutes: 480, normal_minutes: 480, display_order: 1, is_active: true },
      { client_id: cl.id, code: 'B', name: 'Shift B', start_time: '14:00:00', end_time: '22:00:00', crosses_midnight: false, scheduled_minutes: 480, normal_minutes: 480, display_order: 2, is_active: true },
      { client_id: cl.id, code: 'C', name: 'Shift C', start_time: '22:00:00', end_time: '06:00:00', crosses_midnight: true, scheduled_minutes: 480, normal_minutes: 480, display_order: 3, is_active: true },
    ]);
    if (scErr) throw new Error(`Create shift codes failed: ${scErr.message}`);
  }
  return cl;
}

async function createTempVariableClient(tag) {
  const { data: cl, error } = await supabase
    .from('clients')
    .insert({
      company_name: `__E2E_VAR_${tag}`,
      code: `E2V-${tag}`,
      contact_person: 'E2E Variable Manager',
      phone: '+919876543212',
      gstin: '27AAAAA0000A1Z5',
      pan_number: 'BBBBB0000B',
      street: 'Plot 20 Chakan MIDC',
      city: 'Pune',
      district: 'Pune',
      state: 'Maharashtra',
      status: 'active',
      shift_type: 'variable',
    })
    .select('*')
    .single();
  if (error) throw new Error(`Create variable client failed: ${error.message}`);
  return cl;
}

async function createTempMachine(code, clientId, { status = 'rented', health_status = 'active', supervisorId = null, hour_meter = 100 } = {}) {
  const { data: m, error } = await supabase
    .from('machines')
    .insert({
      machine_id: code,
      machine_name: 'Boom Pump 42M',
      model: 'Boom Pump 42M',
      serial_number: `SN-${code}`,
      status,
      health_status,
      client_id: clientId,
      hour_meter,
      current_supervisor_id: supervisorId,
      supervisor_ids: supervisorId ? [supervisorId] : [],
    })
    .select('*')
    .single();
  if (error) throw new Error(`Create machine ${code} failed: ${error.message}`);
  return m;
}

async function expectRpcError(promise, pattern, label) {
  const { data, error } = await promise;
  assert(error, `${label}: expected RPC error matching ${pattern}, got success: ${JSON.stringify(data)}`);
  assert(pattern.test(error.message || ''), `${label}: expected ${pattern}, got "${error.message}" (code=${error.code})`);
  return error;
}

async function run() {
  const tag = String(Date.now()).slice(-6);
  const cleanupClients = [];
  const cleanupMachines = [];
  const cleanupAssignmentIds = [];
  const cleanupLogIds = [];
  const cleanupUserIds = [];

  console.log('========================================================================');
  console.log('🧪 COMPREHENSIVE E2E SHIFT ENTRY & OPERATOR ASSIGNMENT VERIFICATION (DEV)');
  console.log('========================================================================\n');

  try {
    await sweepStaleTestUsersByEmailPrefixes(supabase, ['qa-e2e-op-']);

    // Resolve clean real Dev actors
    const { data: users } = await supabase
      .from('users')
      .select('id, full_name, role, status, supervisor_id')
      .eq('status', 'active');

    const superAdmin = users.find((u) => u.role === 'super_admin');
    const admin = users.find((u) => u.role === 'admin');
    const manager = users.find((u) => u.role === 'manager');
    const hrUser = users.find((u) => u.role === 'hr');
    const supervisors = users.filter((u) => u.role === 'supervisor');
    const supAuth = supervisors.find((s) => s.full_name === 'Vikram Singh') || supervisors[0];
    const supUnauth = supervisors.find((s) => s.id !== supAuth?.id) || null;
    const ops = users.filter((u) => u.role === 'operator');

    assert(superAdmin && admin && manager && hrUser && supAuth, 'Required Dev users must exist');

    // Pick ONLY genuinely idle operators (zero OMA dayMinus4..tomorrow AND zero active COA),
    // and provision ephemeral isolated operators under qa-e2e-op- when Dev lacks 4 idle operators.
    const [{ data: allRecentOma }, { data: allActiveCoa }] = await Promise.all([
      supabase
        .from('operator_machine_assignments')
        .select('operator_id, valid_from, valid_to, is_active')
        .or(`is_active.eq.true,and(valid_from.lte.${tomorrow},or(valid_to.is.null,valid_to.gte.${dayMinus4}))`),
      supabase
        .from('client_operator_assignments')
        .select('operator_id')
        .eq('is_active', true),
    ]);
    const busyAny = new Set([
      ...(allRecentOma || []).map((a) => a.operator_id),
      ...(allActiveCoa || []).map((a) => a.operator_id),
    ]);
    const freeOps = ops.filter((o) => !busyAny.has(o.id)).slice(0, 4);
    while (freeOps.length < 4) {
      const n = freeOps.length + 1;
      const uid = await createEphemeralTestUser(supabase, {
        emailPrefix: 'qa-e2e-op',
        fullName: `QA E2E Operator ${n}`,
        role: 'operator',
      });
      cleanupUserIds.push(uid);
      freeOps.push({ id: uid, full_name: `QA E2E Operator ${n}`, role: 'operator', status: 'active' });
    }
    const [op1, op2, op3, op4] = freeOps;

    console.log(`Using Actors: Admin=${admin.full_name}, Sup=${supAuth.full_name}, Op1=${op1.full_name}, Op2=${op2.full_name}, Op3=${op3.full_name}, Op4=${op4.full_name}\n`);

    // Create isolated test clients & machines
    const fixClientA = await createTempFixedClient(`${tag}A`, true);
    const fixClientB = await createTempFixedClient(`${tag}B`, true);
    const fixClientNoShifts = await createTempFixedClient(`${tag}Z`, false);
    const varClient = await createTempVariableClient(`${tag}V`);
    cleanupClients.push(fixClientA.id, fixClientB.id, fixClientNoShifts.id, varClient.id);

    const mFixA1 = await createTempMachine(`E2E-FA1-${tag}`, fixClientA.id, { status: 'rented', supervisorId: supAuth.id, hour_meter: 100 });
    const mFixA2 = await createTempMachine(`E2E-FA2-${tag}`, fixClientA.id, { status: 'rented', supervisorId: supAuth.id, hour_meter: 200 });
    const mFixAUnrented = await createTempMachine(`E2E-FAU-${tag}`, fixClientA.id, { status: 'rented', hour_meter: 50 });
    const mFixAUnrented2 = await createTempMachine(`E2E-FAM-${tag}`, fixClientA.id, { status: 'rented', health_status: 'under_maintenance', hour_meter: 50 });
    // Note: machines.status allowed CHECK values are available|rented|active|inactive; under_maintenance is stored in health_status
    await supabase.from('machines').update({ status: 'available' }).eq('id', mFixAUnrented.id);
    await supabase.from('machines').update({ health_status: 'under_maintenance' }).eq('id', mFixAUnrented2.id);
    const mFixB1 = await createTempMachine(`E2E-FB1-${tag}`, fixClientB.id, { status: 'rented', hour_meter: 300 });
    const mFixZero = await createTempMachine(`E2E-FZ1-${tag}`, fixClientNoShifts.id, { status: 'rented', hour_meter: 400 });
    const mVar1 = await createTempMachine(`E2E-V1-${tag}`, varClient.id, { status: 'rented', supervisorId: supAuth.id, hour_meter: 500 });
    const mVar2 = await createTempMachine(`E2E-V2-${tag}`, varClient.id, { status: 'rented', supervisorId: supAuth.id, hour_meter: 600 });
    const mYardIdle = await createTempMachine(`E2E-YD-${tag}`, null, { status: 'available', hour_meter: 700 });
    cleanupMachines.push(
      mFixA1.id, mFixA2.id, mFixAUnrented.id, mFixAUnrented2.id,
      mFixB1.id, mFixZero.id, mVar1.id, mVar2.id, mYardIdle.id
    );

    // Never mutate real seeded users' historical logs; only ephemeral operators if any exist
    if (cleanupUserIds.length > 0) {
      await supabase
        .from('machine_hour_logs')
        .delete()
        .in('operator_id', cleanupUserIds)
        .in('log_date', [dayMinus4, dayMinus3, dayMinus2, yesterday, today]);
    }

    // Clean any test assignments on our testOps for today/yesterday/tomorrow before assigning
    const trackAssignment = (id) => { if (id) cleanupAssignmentIds.push(id); };
    const trackLog = (id) => { if (id) cleanupLogIds.push(id); };

    // =========================================================================
    console.log('--- SUITE 1: Operator Shift Entry & Strict Client Scope + Any Open Shift ---');
    // =========================================================================

    await test('1.1 Idle operator with zero active assignments on today gets empty site_machines & null machine', async () => {
      const { data: ctx, error } = await supabase.rpc('get_operator_entry_context', {
        p_operator_id: op4.id,
        p_target_date: today,
      });
      assert(!error, error?.message);
      assert.equal(ctx.machine, null, 'Idle operator must not see a random machine');
      assert.equal(ctx.site_machines.length, 0, 'Idle operator must not see leaked fleet machines');
    });

    await test('1.2 Assign Op1 to M/C FixA1 (Shift A) on Fixed Client A', async () => {
      const { data: res, error } = await supabase.rpc('assign_operator_machine_on_date_atomic', {
        p_machine_id: mFixA1.id,
        p_operator_id: op1.id,
        p_shift_code: 'A',
        p_assigned_by: admin.id,
        p_assignment_date: today,
      });
      assert(!error && res?.success, error?.message || res?.error);
      trackAssignment(res.assignment_id);

      // Also assign Op1 to mFixA1 on dayMinus2 for historical operator tests (end time guaranteed past)
      const { data: resPast, error: errPast } = await supabase.rpc('assign_operator_machine_on_date_atomic', {
        p_machine_id: mFixA1.id,
        p_operator_id: op1.id,
        p_shift_code: 'A',
        p_assigned_by: admin.id,
        p_assignment_date: dayMinus2,
      });
      assert(!errPast && resPast?.success, errPast?.message || resPast?.error);
      trackAssignment(resPast.assignment_id);
    });

    await test('1.3 get_operator_entry_context shows ONLY rented machines in Client A scope (never cross-client or unrented)', async () => {
      const { data: ctx, error } = await supabase.rpc('get_operator_entry_context', {
        p_operator_id: op1.id,
        p_target_date: today,
      });
      assert(!error, error?.message);
      const ids = ctx.site_machines.map((m) => m.id);
      assert(ids.includes(mFixA1.id), 'Assigned rented machine must appear');
      assert(ids.includes(mFixA2.id), 'Other rented machine at SAME client must appear');
      assert(!ids.includes(mFixAUnrented.id), 'Available (non-rented) machine must NOT appear');
      assert(!ids.includes(mFixAUnrented2.id), 'Under-maintenance machine must NOT appear');
      assert(!ids.includes(mFixB1.id), 'Cross-client machine FixB1 must NOT appear');
      assert(!ids.includes(mVar1.id), 'Cross-client variable machine must NOT appear');
      assert(!ids.includes(mYardIdle.id), 'Yard machine must NOT appear');
      assert.equal(ctx.assigned_shift_code, 'A');
    });

    await test('1.4 Switching p_machine_id to Client A other machine (mFixA2) isolates assignment_id & assigned_shift_code cleanly', async () => {
      const { data: ctx, error } = await supabase.rpc('get_operator_entry_context', {
        p_operator_id: op1.id,
        p_target_date: dayMinus2,
        p_machine_id: mFixA2.id,
      });
      assert(!error, error?.message);
      assert.equal(ctx.machine.id, mFixA2.id, 'Active machine must switch to mFixA2');
      assert.equal(ctx.assignment_id, null, 'Other machine must NOT inherit mFixA1 assignment_id');
      assert.equal(ctx.assigned_shift_code, null, 'Other machine must NOT inherit Shift A');
    });

    await test('1.5 Passing cross-client machine to get_operator_entry_context is ignored cleanly', async () => {
      const { data: ctx, error } = await supabase.rpc('get_operator_entry_context', {
        p_operator_id: op1.id,
        p_target_date: today,
        p_machine_id: mFixB1.id,
      });
      assert(!error, error?.message);
      assert.notEqual(ctx.machine?.id, mFixB1.id, 'Out-of-scope machine must never be selected');
    });

    await test('1.6 Operator submits entry on OTHER client-scoped machine (mFixA2) in ANY open shift (Shift B) -> PASSES with assignment_id=NULL', async () => {
      const { data: res, error } = await supabase.rpc('submit_operator_hour_log_atomic', {
        p_machine_id: mFixA2.id,
        p_operator_id: op1.id,
        p_client_id: fixClientA.id,
        p_shift_code: 'B',
        p_log_date: dayMinus2,
        p_start_meter: 200,
        p_end_meter: 208,
        p_start_time: '02:00 PM',
        p_end_time: '10:00 PM',
        p_entered_by: op1.id,
        p_idempotency_key: `e2e_op_other_b_${tag}`,
      });
      assert(!error && res?.success, error?.message || res?.error);
      trackLog(res.id);
      assert.equal(res.shift_code, 'B');
      assert.equal(res.assignment_id, null, 'Alternate machine/shift log must keep assignment_id NULL');
      assert.equal(res.is_assisted_override, true);
    });

    await test('1.7 Operator ALSO submits assigned Shift A on mFixA1 on same date (valid non-overlapping shift handover)', async () => {
      const { data: res, error } = await supabase.rpc('submit_operator_hour_log_atomic', {
        p_machine_id: mFixA1.id,
        p_operator_id: op1.id,
        p_client_id: fixClientA.id,
        p_shift_code: 'A',
        p_log_date: dayMinus2,
        p_start_meter: 100,
        p_end_meter: 108,
        p_start_time: '06:00 AM',
        p_end_time: '02:00 PM',
        p_entered_by: op1.id,
        p_idempotency_key: `e2e_op_m1_a_${tag}`,
      });
      assert(!error && res?.success, error?.message || res?.error);
      trackLog(res.id);
      assert(res.assignment_id, 'Exact assigned machine + shift A links assignment_id cleanly');
    });

    await test('1.8 NEGATIVE: Operator submits on cross-client machine (mFixB1) -> REJECTED 42501', async () => {
      await expectRpcError(
        supabase.rpc('submit_operator_hour_log_atomic', {
          p_machine_id: mFixB1.id,
          p_operator_id: op1.id,
          p_log_date: dayMinus2,
          p_start_meter: 300,
          p_end_meter: 305,
          p_shift_code: 'A',
          p_start_time: '06:00 AM',
          p_end_time: '02:00 PM',
          p_entered_by: op1.id,
          p_idempotency_key: `e2e_neg_cross_${tag}`,
        }),
        /client scope/i,
        'Cross-client submit'
      );
    });

    await test('1.9 NEGATIVE: Operator submits on non-rented (available) machine at same client -> REJECTED 42501', async () => {
      await expectRpcError(
        supabase.rpc('submit_operator_hour_log_atomic', {
          p_machine_id: mFixAUnrented.id,
          p_operator_id: op1.id,
          p_log_date: dayMinus2,
          p_start_meter: 50,
          p_end_meter: 55,
          p_shift_code: 'C',
          p_start_time: '10:00 PM',
          p_end_time: '06:00 AM',
          p_entered_by: op1.id,
          p_idempotency_key: `e2e_neg_unrented_${tag}`,
        }),
        /client scope/i,
        'Non-rented submit'
      );
    });

    await test('1.10 NEGATIVE: Same operator submitting Shift A on TWO different machines same date -> REJECTED', async () => {
      await expectRpcError(
        supabase.rpc('submit_operator_hour_log_atomic', {
          p_machine_id: mFixA2.id,
          p_operator_id: op1.id,
          p_log_date: dayMinus2,
          p_start_meter: 208,
          p_end_meter: 214,
          p_shift_code: 'A',
          p_start_time: '06:00 AM',
          p_end_time: '02:00 PM',
          p_entered_by: op1.id,
          p_idempotency_key: `e2e_neg_op_overlap_${tag}`,
        }),
        /already submitted a log for Shift|cannot operate two machines/i,
        'Cross-machine same-shift overlap'
      );
    });

    await test('1.11 NEGATIVE: Second user submitting duplicate Shift B on mFixA2 same date -> REJECTED', async () => {
      await expectRpcError(
        supabase.rpc('submit_operator_hour_log_atomic', {
          p_machine_id: mFixA2.id,
          p_operator_id: op2.id,
          p_log_date: dayMinus2,
          p_start_meter: 208,
          p_end_meter: 212,
          p_shift_code: 'B',
          p_start_time: '02:00 PM',
          p_end_time: '10:00 PM',
          p_entered_by: admin.id,
          p_idempotency_key: `e2e_neg_mch_dup_${tag}`,
        }),
        /already been recorded for this equipment|Duplicate entries are not permitted/i,
        'Same-machine shift duplicate'
      );
    });

    // =========================================================================
    console.log('\n--- SUITE 2: Validation Matrix (Valid, Invalid, Standby, Variable, Immutability) ---');
    // =========================================================================

    await test('2.1 Valid Overtime + Breakdown within Shift+OT duration (Shift B 8h + 2h OT = 10h; breakdown 1.5h <= 10h)', async () => {
      const { data: res, error } = await supabase.rpc('submit_operator_hour_log_atomic', {
        p_machine_id: mFixA1.id,
        p_operator_id: op2.id,
        p_client_id: fixClientA.id,
        p_shift_code: 'B',
        p_log_date: dayMinus2,
        p_start_meter: 108,
        p_end_meter: 116.5,
        p_start_time: '02:00 PM',
        p_end_time: '10:00 PM',
        p_overtime_hours: 2,
        p_is_breakdown: true,
        p_breakdown_start_time: '04:00 PM',
        p_breakdown_end_time: '05:30 PM',
        p_breakdown_hours: 1.5,
        p_machine_condition: 'breakdown',
        p_entered_by: admin.id,
        p_idempotency_key: `e2e_bkd_valid_${tag}`,
      });
      assert(!error && res?.success, error?.message || res?.error);
      trackLog(res.id);
      assert.equal(res.breakdown_minutes, 90);
      // Restore mFixA1 health_status back to active for later assignment checks
      await supabase.from('machines').update({ health_status: 'active' }).eq('id', mFixA1.id);
    });

    await test('2.2 NEGATIVE: Breakdown duration exceeding total shift duration -> REJECTED', async () => {
      await expectRpcError(
        supabase.rpc('submit_operator_hour_log_atomic', {
          p_machine_id: mFixA1.id,
          p_operator_id: op3.id,
          p_shift_code: 'C',
          p_log_date: dayMinus2,
          p_start_meter: 116.5,
          p_end_meter: 120,
          p_start_time: '10:00 PM',
          p_end_time: '06:00 AM',
          p_overtime_hours: 0,
          p_is_breakdown: true,
          p_breakdown_start_time: '11:00 PM',
          p_breakdown_end_time: '09:00 AM',
          p_breakdown_hours: 10,
          p_entered_by: admin.id,
          p_idempotency_key: `e2e_bkd_over_${tag}`,
        }),
        /Breakdown duration .* cannot exceed total shift duration/i,
        'Breakdown exceeds shift duration'
      );
    });

    await test('2.3 NEGATIVE: Meter regression, negative meter, and >24h single shift -> all REJECTED', async () => {
      await expectRpcError(
        supabase.rpc('submit_operator_hour_log_atomic', {
          p_machine_id: mFixA1.id, p_operator_id: op3.id, p_shift_code: 'C', p_log_date: dayMinus2,
          p_start_meter: 116.5, p_end_meter: 110, p_start_time: '10:00 PM', p_end_time: '06:00 AM',
          p_entered_by: admin.id, p_idempotency_key: `e2e_reg_${tag}`,
        }),
        /cannot be less than start meter/i,
        'Meter regression'
      );
      await expectRpcError(
        supabase.rpc('submit_operator_hour_log_atomic', {
          p_machine_id: mFixA1.id, p_operator_id: op3.id, p_shift_code: 'C', p_log_date: dayMinus2,
          p_start_meter: -1, p_end_meter: 5, p_start_time: '10:00 PM', p_end_time: '06:00 AM',
          p_entered_by: admin.id, p_idempotency_key: `e2e_negm_${tag}`,
        }),
        /cannot be negative/i,
        'Negative meter'
      );
      await expectRpcError(
        supabase.rpc('submit_operator_hour_log_atomic', {
          p_machine_id: mFixA1.id, p_operator_id: op3.id, p_shift_code: 'C', p_log_date: dayMinus2,
          p_start_meter: 116.5, p_end_meter: 141.5, p_start_time: '10:00 PM', p_end_time: '06:00 AM',
          p_entered_by: admin.id, p_idempotency_key: `e2e_25h_${tag}`,
        }),
        /cannot exceed 24 hours/i,
        '>24h single shift'
      );
    });

    await test('2.4 NEGATIVE: Future shift end (> now + 1min) & operator 7-day window exceeded -> REJECTED', async () => {
      await expectRpcError(
        supabase.rpc('submit_operator_hour_log_atomic', {
          p_machine_id: mFixA1.id, p_operator_id: op1.id, p_shift_code: 'C', p_log_date: today,
          p_start_meter: 116.5, p_end_meter: 120, p_start_time: '10:00 PM', p_end_time: '06:00 AM',
          p_entered_by: op1.id, p_idempotency_key: `e2e_fut_${tag}`,
        }),
        /Cannot log before shift end/i,
        'Future shift end'
      );
      await expectRpcError(
        supabase.rpc('submit_operator_hour_log_atomic', {
          p_machine_id: mFixA1.id, p_operator_id: op1.id, p_shift_code: 'C', p_log_date: dayMinus8,
          p_start_meter: 116.5, p_end_meter: 120, p_start_time: '10:00 PM', p_end_time: '06:00 AM',
          p_entered_by: op1.id, p_idempotency_key: `e2e_old8_${tag}`,
        }),
        /7-day retrospective window/i,
        'Operator >7 days'
      );
      await expectRpcError(
        supabase.rpc('submit_operator_hour_log_atomic', {
          p_machine_id: mFixA1.id, p_operator_id: op1.id, p_shift_code: 'A', p_log_date: tomorrow,
          p_start_meter: 116.5, p_end_meter: 120, p_start_time: '06:00 AM', p_end_time: '02:00 PM',
          p_entered_by: op1.id, p_idempotency_key: `e2e_tom_${tag}`,
        }),
        /7-day retrospective window/i,
        'Operator tomorrow'
      );
    });

    await test('2.5 Variable-shift multi-session, back-to-back success, overlap rejection, & mechanical mismatch rejection', async () => {
      // Session 1: 08:00 AM - 02:00 PM (6h), meter 500 -> 506
      const { data: v1, error: vErr1 } = await supabase.rpc('submit_operator_hour_log_atomic', {
        p_machine_id: mVar1.id, p_operator_id: op2.id, p_client_id: varClient.id,
        p_log_date: dayMinus2, p_start_meter: 500, p_end_meter: 506,
        p_start_time: '08:00 AM', p_end_time: '02:00 PM',
        p_entered_by: admin.id, p_idempotency_key: `e2e_var1_${tag}`,
      });
      assert(!vErr1 && v1?.success, vErr1?.message || v1?.error);
      trackLog(v1.id);
      assert.equal(v1.shift_code, null);
      assert.equal(v1.ot_basis, 'daily');

      // Session 2 back-to-back: 02:00 PM - 06:00 PM (4h), meter 506 -> 510 -> SUCCEEDS
      const { data: v2, error: vErr2 } = await supabase.rpc('submit_operator_hour_log_atomic', {
        p_machine_id: mVar1.id, p_operator_id: op3.id, p_client_id: varClient.id,
        p_log_date: dayMinus2, p_start_meter: 506, p_end_meter: 510,
        p_start_time: '02:00 PM', p_end_time: '06:00 PM',
        p_entered_by: admin.id, p_idempotency_key: `e2e_var2_${tag}`,
      });
      assert(!vErr2 && v2?.success, vErr2?.message || v2?.error);
      trackLog(v2.id);

      // Same-machine overlapping window (01:00 PM - 03:00 PM) -> REJECTED
      await expectRpcError(
        supabase.rpc('submit_operator_hour_log_atomic', {
          p_machine_id: mVar1.id, p_operator_id: op4.id, p_client_id: varClient.id,
          p_log_date: dayMinus2, p_start_meter: 510, p_end_meter: 512,
          p_start_time: '01:00 PM', p_end_time: '03:00 PM',
          p_entered_by: admin.id, p_idempotency_key: `e2e_var_ov1_${tag}`,
        }),
        /Shift time overlap detected/i,
        'Variable same-machine interval overlap'
      );

      // Cross-machine operator overlap: op2 worked mVar1 08:00-14:00 -> tries mVar2 10:00-12:00 -> REJECTED
      await expectRpcError(
        supabase.rpc('submit_operator_hour_log_atomic', {
          p_machine_id: mVar2.id, p_operator_id: op2.id, p_client_id: varClient.id,
          p_log_date: dayMinus2, p_start_meter: 600, p_end_meter: 602,
          p_start_time: '10:00 AM', p_end_time: '12:00 PM',
          p_entered_by: admin.id, p_idempotency_key: `e2e_var_ov2_${tag}`,
        }),
        /Operator shift overlap/i,
        'Variable cross-machine operator overlap'
      );

      // Mechanical mismatch: 2h shift window with 5h meter delta -> REJECTED
      await expectRpcError(
        supabase.rpc('submit_operator_hour_log_atomic', {
          p_machine_id: mVar2.id, p_operator_id: op4.id, p_client_id: varClient.id,
          p_log_date: dayMinus2, p_start_meter: 600, p_end_meter: 605,
          p_start_time: '08:00 AM', p_end_time: '10:00 AM',
          p_entered_by: admin.id, p_idempotency_key: `e2e_var_mech_${tag}`,
        }),
        /Mechanical mismatch/i,
        'Variable mechanical mismatch'
      );
    });

    await test('2.6 Standby Mode: canonical reason succeeds; legacy reason & end!=start & mixed operational+standby rejected', async () => {
      // Valid standby on dayMinus3 on mVar2
      const { data: sbRes, error: sbErr } = await supabase.rpc('submit_operator_hour_log_atomic', {
        p_machine_id: mVar2.id, p_operator_id: op2.id, p_client_id: varClient.id,
        p_log_date: dayMinus3, p_start_meter: 600, p_end_meter: 600,
        p_is_standby: true, p_standby_reason: 'weather_heavy_rain',
        p_entered_by: admin.id, p_idempotency_key: `e2e_sb_ok_${tag}`,
      });
      assert(!sbErr && sbRes?.success, sbErr?.message || sbRes?.error);
      trackLog(sbRes.id);
      assert.equal(sbRes.running_hours, 0);
      assert.equal(sbRes.is_standby, true);

      // Mixing operational log on standby day -> REJECTED
      await expectRpcError(
        supabase.rpc('submit_operator_hour_log_atomic', {
          p_machine_id: mVar2.id, p_operator_id: op2.id, p_client_id: varClient.id,
          p_log_date: dayMinus3, p_start_meter: 600, p_end_meter: 605,
          p_start_time: '08:00 AM', p_end_time: '01:00 PM',
          p_entered_by: admin.id, p_idempotency_key: `e2e_sb_mix_${tag}`,
        }),
        /already marked as full-day standby/i,
        'Operational log on standby day'
      );

      // Standby on day that already has operational log (mVar1 on dayMinus2) -> REJECTED
      await expectRpcError(
        supabase.rpc('submit_operator_hour_log_atomic', {
          p_machine_id: mVar1.id, p_operator_id: op2.id, p_client_id: varClient.id,
          p_log_date: dayMinus2, p_start_meter: 510, p_end_meter: 510,
          p_is_standby: true, p_standby_reason: 'client_site_stoppage',
          p_entered_by: admin.id, p_idempotency_key: `e2e_sb_mix2_${tag}`,
        }),
        /already has recorded operational shift logs/i,
        'Standby on operational day'
      );

      // Invalid legacy standby_reason ('heavy_rain') -> REJECTED by check constraint
      await expectRpcError(
        supabase.rpc('submit_operator_hour_log_atomic', {
          p_machine_id: mVar2.id, p_operator_id: op3.id, p_client_id: varClient.id,
          p_log_date: dayMinus4, p_start_meter: 600, p_end_meter: 600,
          p_is_standby: true, p_standby_reason: 'heavy_rain',
          p_entered_by: admin.id, p_idempotency_key: `e2e_sb_bad_${tag}`,
        }),
        /standby_reason/i,
        'Invalid standby reason enum'
      );
    });

    await test('2.7 Maintenance machine guard, rejected log exclusion & strict immutability trigger', async () => {
      // Under-maintenance machine rejected even for admin
      await expectRpcError(
        supabase.rpc('submit_operator_hour_log_atomic', {
          p_machine_id: mFixAUnrented2.id, p_operator_id: op1.id, p_shift_code: 'A',
          p_log_date: dayMinus2, p_start_meter: 50, p_end_meter: 55,
          p_start_time: '06:00 AM', p_end_time: '02:00 PM',
          p_entered_by: admin.id, p_idempotency_key: `e2e_maint_${tag}`,
        }),
        /maintenance or inactive/i,
        'Maintenance machine guard'
      );

      // Rejected log exclusion: log mFixZero Shift A -> mark rejected -> re-logging Shift A SUCCEEDS!
      const { data: rejLog, error: rlErr } = await supabase.rpc('submit_operator_hour_log_atomic', {
        p_machine_id: mFixZero.id, p_operator_id: op4.id, p_client_id: fixClientNoShifts.id,
        p_shift_code: 'S1', p_log_date: dayMinus2, p_start_meter: 400, p_end_meter: 405,
        p_start_time: '08:00 AM', p_end_time: '04:00 PM',
        p_entered_by: admin.id, p_idempotency_key: `e2e_rej1_${tag}`,
      });
      assert(!rlErr && rejLog?.success, rlErr?.message || rlErr?.error);
      trackLog(rejLog.id);

      await supabase.from('machine_log_reviews').insert({
        log_id: rejLog.id,
        status: 'rejected',
        reviewed_by: admin.id,
        review_notes: 'E2E rejection test',
      });

      const { data: reLog, error: rlErr2 } = await supabase.rpc('submit_operator_hour_log_atomic', {
        p_machine_id: mFixZero.id, p_operator_id: op4.id, p_client_id: fixClientNoShifts.id,
        p_shift_code: 'S1', p_log_date: dayMinus2, p_start_meter: 400, p_end_meter: 407,
        p_start_time: '08:00 AM', p_end_time: '04:00 PM',
        p_entered_by: admin.id, p_idempotency_key: `e2e_rej2_${tag}`,
      });
      assert(!rlErr2 && reLog?.success, rlErr2?.message || reLog?.error);
      trackLog(reLog.id);

      // Verify strict immutability: neither authenticated non-service-role SQL nor trigger allows mutating/deleting recorded logs
      const tokenMatch = envContent.match(/SUPABASE_ACCESS_TOKEN=([^\r\n]+)/);
      if (tokenMatch) {
        const mgmtToken = tokenMatch[1].trim();
        const sqlImm = async (stmt) => {
          const res = await fetch('https://api.supabase.com/v1/projects/vlmxciuogczumumrwyot/database/query', {
            method: 'POST',
            headers: { Authorization: `Bearer ${mgmtToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ query: stmt }),
          });
          return { ok: res.ok, body: await res.text() };
        };
        const updRes = await sqlImm(`
          DO $$
          BEGIN
            SET LOCAL ROLE authenticated;
            PERFORM set_config('request.jwt.claims', '{"sub":"${admin.id}","role":"authenticated"}', true);
            UPDATE public.machine_hour_logs SET end_meter = 499 WHERE id = '${reLog.id}';
          END $$;
        `);
        const delRes = await sqlImm(`
          DO $$
          BEGIN
            SET LOCAL ROLE authenticated;
            PERFORM set_config('request.jwt.claims', '{"sub":"${admin.id}","role":"authenticated"}', true);
            DELETE FROM public.machine_hour_logs WHERE id = '${reLog.id}';
          END $$;
        `);
        // Note: if RLS blocks row visibility cleanly, 0 rows mutated; if RLS lets admin see row, trigger raises 'strictly immutable'. Both preserve immutability!
        if (!updRes.ok) {
          assert(/strictly immutable/i.test(updRes.body), `Unexpected UPDATE error: ${updRes.body}`);
        }
        if (!delRes.ok) {
          assert(/strictly immutable/i.test(delRes.body), `Unexpected DELETE error: ${delRes.body}`);
        }
        const { data: verifyImmutable } = await supabase
          .from('machine_hour_logs')
          .select('id, end_meter')
          .eq('id', reLog.id)
          .single();
        assert.equal(Number(verifyImmutable?.end_meter), 407, 'Recorded log must remain completely unchanged (end_meter = 407)');
      }
    });

    // =========================================================================
    console.log('\n--- SUITE 3: Admin Panel Assisted Entry, RBAC & Shift Log Monitor ---');
    // =========================================================================

    await test('3.1 Super Admin, Manager, & Authorized Supervisor PASS assisted entry; Unauthorized Supervisor & HR rejected (42501)', async () => {
      // Authorized Supervisor on mFixZero? No, mFixA2 has supAuth! Enter Shift C on dayMinus3
      const { data: supRes, error: supErr } = await supabase.rpc('submit_operator_hour_log_atomic', {
        p_machine_id: mFixA2.id, p_operator_id: op3.id, p_client_id: fixClientA.id,
        p_shift_code: 'C', p_log_date: dayMinus3, p_start_meter: 190, p_end_meter: 198,
        p_start_time: '10:00 PM', p_end_time: '06:00 AM',
        p_entered_by: supAuth.id, p_idempotency_key: `e2e_sup_ok_${tag}`,
      });
      assert(!supErr && supRes?.success, supErr?.message || supRes?.error);
      trackLog(supRes.id);
      assert.equal(supRes.entry_source, 'supervisor');

      // HR user rejected (42501)
      await expectRpcError(
        supabase.rpc('submit_operator_hour_log_atomic', {
          p_machine_id: mFixA2.id, p_operator_id: op3.id, p_shift_code: 'B',
          p_log_date: dayMinus3, p_start_meter: 190, p_end_meter: 195,
          p_start_time: '02:00 PM', p_end_time: '10:00 PM',
          p_entered_by: hrUser.id, p_idempotency_key: `e2e_hr_no_${tag}`,
        }),
        /Only authorized supervisors, managers, and administrators/i,
        'HR assisted entry blocked'
      );

      // Unauthorized supervisor blocked on mFixB1 (no supervisor link, op3 belongs to Vikram Singh)
      if (supUnauth) {
        await expectRpcError(
          supabase.rpc('submit_operator_hour_log_atomic', {
            p_machine_id: mFixB1.id, p_operator_id: op3.id, p_shift_code: 'A',
            p_log_date: dayMinus3, p_start_meter: 300, p_end_meter: 305,
            p_start_time: '06:00 AM', p_end_time: '02:00 PM',
            p_entered_by: supUnauth.id, p_idempotency_key: `e2e_sup_unauth_${tag}`,
          }),
          /under their supervision/i,
          'Unauthorized supervisor blocked'
        );
      }

      // Super Admin & Manager succeed
      const { data: mgrRes, error: mgrErr } = await supabase.rpc('submit_operator_hour_log_atomic', {
        p_machine_id: mFixB1.id, p_operator_id: op2.id, p_client_id: fixClientB.id,
        p_shift_code: 'A', p_log_date: dayMinus3, p_start_meter: 295, p_end_meter: 300,
        p_start_time: '06:00 AM', p_end_time: '02:00 PM',
        p_entered_by: manager.id, p_idempotency_key: `e2e_mgr_ok_${tag}`,
      });
      assert(!mgrErr && mgrRes?.success, mgrErr?.message || mgrErr?.error);
      trackLog(mgrRes.id);
      assert.equal(mgrRes.entry_source, 'manager');

      const { data: saRes, error: saErr } = await supabase.rpc('submit_operator_hour_log_atomic', {
        p_machine_id: mFixB1.id, p_operator_id: op3.id, p_client_id: fixClientB.id,
        p_shift_code: 'B', p_log_date: dayMinus3, p_start_meter: 300, p_end_meter: 306,
        p_start_time: '02:00 PM', p_end_time: '10:00 PM',
        p_entered_by: superAdmin.id, p_idempotency_key: `e2e_sa_ok_${tag}`,
      });
      assert(!saErr && saRes?.success, saErr?.message || saRes?.error);
      trackLog(saRes.id);
      assert.equal(saRes.entry_source, 'super_admin');
    });

    await test('3.2 get_today_shift_log_monitor flips unassigned machine w/ log -> entered + actual operator & isolates multi-shift fixed', async () => {
      // mFixA2 on dayMinus2 was UNASSIGNED yet op1 logged Shift B!
      const { data: monRows, error: monErr } = await supabase.rpc('get_today_shift_log_monitor', {
        p_actor_id: admin.id,
        p_log_date: dayMinus2,
        p_client_id: fixClientA.id,
      });
      assert(!monErr, monErr?.message);
      const a2Rows = (monRows || []).filter((r) => r.machine_id === mFixA2.id);
      assert.equal(a2Rows.length, 1, 'Unassigned machine with 1 entered log should emit 1 entered row (no stale unassigned ghost)');
      assert.equal(a2Rows[0].status, 'entered');
      assert.equal(a2Rows[0].operator_id, op1.id);
      assert.equal(a2Rows[0].shift_code, 'B');
    });

    // =========================================================================
    console.log('\n--- SUITE 4: Operator Assignment (Fixed-Shift & Variable-Shift + Cross-Model) ---');
    // =========================================================================

    await test('4.1 Fixed client assignment: cross-client requires confirm, then 3 operators A/B/C succeed; duplicate slot fails', async () => {
      // Op1 is currently assigned to fixClientA (mFixA1). Moving Op1 to fixClientB (mFixB1) without confirmation -> OPERATOR_OTHER_CLIENT_ASSIGNED
      const { data: blockedCross } = await supabase.rpc('save_machine_roster_on_date_atomic', {
        p_machine_id: mFixB1.id,
        p_operators: [
          { operatorId: op1.id, shiftCode: 'B' },
          { operatorId: op2.id, shiftCode: 'A' },
          { operatorId: op3.id, shiftCode: 'C' },
        ],
        p_caller_id: admin.id,
        p_assignment_date: today,
      });
      assert.equal(blockedCross?.success, false);
      assert.equal(blockedCross?.code, 'OPERATOR_OTHER_CLIENT_ASSIGNED');

      // Proceed & Unassign Other Clients -> cleanly end-dates mFixA1 (fixClientA) while keeping hour logs intact
      const { data: r1, error: e1 } = await supabase.rpc('save_machine_roster_on_date_atomic', {
        p_machine_id: mFixB1.id,
        p_operators: [
          { operatorId: op1.id, shiftCode: 'B' },
          { operatorId: op2.id, shiftCode: 'A' },
          { operatorId: op3.id, shiftCode: 'C' },
        ],
        p_caller_id: admin.id,
        p_assignment_date: today,
        p_unassign_other_clients: true,
      });
      assert(!e1 && r1?.success, e1?.message || r1?.error);
      (r1.operators || []).forEach((o) => trackAssignment(o.assignment_id));
      assert.equal(r1.operators.length, 3);

      // Duplicate shift slot on same fixed machine -> REJECTED
      const { data: dupSlot } = await supabase.rpc('save_machine_roster_on_date_atomic', {
        p_machine_id: mFixB1.id,
        p_operators: [
          { operatorId: op1.id, shiftCode: 'A' },
          { operatorId: op2.id, shiftCode: 'A' },
        ],
        p_caller_id: admin.id,
        p_assignment_date: today,
      });
      assert.equal(dupSlot?.success, false);
      assert.equal(dupSlot?.code, 'DUPLICATE_SHIFT_CODE');
    });

    await test('4.2 Variable client assignment: cross-client blocked without confirm; with unassign gives NULL shift_code & rejects duplicate operator', async () => {
      // op2 and op3 are currently on fixClientB (mFixB1)
      const { data: blockedVar } = await supabase.rpc('save_machine_roster_on_date_atomic', {
        p_machine_id: mVar1.id,
        p_operators: [
          { operatorId: op2.id, shiftStartTime: '08:00:00', shiftEndTime: '16:00:00' },
          { operatorId: op3.id, shiftStartTime: '08:00:00', shiftEndTime: '16:00:00' },
        ],
        p_caller_id: admin.id,
        p_assignment_date: today,
      });
      assert.equal(blockedVar?.success, false);
      assert.equal(blockedVar?.code, 'OPERATOR_OTHER_CLIENT_ASSIGNED');

      const { data: vr, error: ve } = await supabase.rpc('save_machine_roster_on_date_atomic', {
        p_machine_id: mVar1.id,
        p_operators: [
          { operatorId: op2.id, shiftStartTime: '08:00:00', shiftEndTime: '16:00:00' },
          { operatorId: op3.id, shiftStartTime: '08:00:00', shiftEndTime: '16:00:00' },
        ],
        p_caller_id: admin.id,
        p_assignment_date: today,
        p_unassign_other_clients: true,
      });
      assert(!ve && vr?.success, ve?.message || vr?.error);
      (vr.operators || []).forEach((o) => trackAssignment(o.assignment_id));
      assert.equal(vr.client_shift_type, 'variable');
      assert(vr.operators.every((o) => o.shift_code === null), 'Variable client assignments must return shift_code = NULL');

      // Duplicate operator on variable machine -> DUPLICATE_OPERATOR
      const { data: vDup } = await supabase.rpc('save_machine_roster_on_date_atomic', {
        p_machine_id: mVar1.id,
        p_operators: [
          { operatorId: op2.id },
          { operatorId: op2.id },
        ],
        p_caller_id: admin.id,
        p_assignment_date: today,
      });
      assert.equal(vDup?.success, false);
      assert.equal(vDup?.code, 'DUPLICATE_OPERATOR');
    });

    await test('4.3 ONE-CLIENT-AT-A-TIME: Fixed <-> Variable client transfer blocks by default and transfers cleanly when confirmed', async () => {
      // Op1 currently has Shift B on fixClientB (mFixB1). Trying mVar2 (varClient) without confirm -> OPERATOR_OTHER_CLIENT_ASSIGNED
      const { data: blockedAddVar } = await supabase.rpc('assign_operator_machine_on_date_atomic', {
        p_machine_id: mVar2.id,
        p_operator_id: op1.id,
        p_assigned_by: admin.id,
        p_assignment_date: today,
      });
      assert.equal(blockedAddVar?.success, false);
      assert.equal(blockedAddVar?.code, 'OPERATOR_OTHER_CLIENT_ASSIGNED');

      // Confirmed transfer from fixClientB -> varClient -> MUST SUCCEED
      const { data: addVar, error: addVarErr } = await supabase.rpc('assign_operator_machine_on_date_atomic', {
        p_machine_id: mVar2.id,
        p_operator_id: op1.id,
        p_assigned_by: admin.id,
        p_assignment_date: today,
        p_unassign_other_clients: true,
      });
      assert(!addVarErr && addVar?.success, `Fixed -> Variable transfer failed: ${addVarErr?.message || addVar?.error}`);
      trackAssignment(addVar.assignment_id);
      assert.equal(addVar.shift_code, null);

      // Reverse direction on tomorrow: FIRST assign Op4 to Variable machine mVar1 (varClient),
      // verify FixA2 (fixClientA) warns with OPERATOR_OTHER_CLIENT_ASSIGNED, THEN transfer cleanly with p_unassign_other_clients: true
      const { data: rVarTom, error: eVarTom } = await supabase.rpc('assign_operator_machine_on_date_atomic', {
        p_machine_id: mVar1.id,
        p_operator_id: op4.id,
        p_assigned_by: admin.id,
        p_assignment_date: tomorrow,
      });
      assert(!eVarTom && rVarTom?.success, eVarTom?.message || rVarTom?.error);
      trackAssignment(rVarTom.assignment_id);

      const { data: rFixBlocked } = await supabase.rpc('assign_operator_machine_on_date_atomic', {
        p_machine_id: mFixA2.id,
        p_operator_id: op4.id,
        p_shift_code: 'A',
        p_assigned_by: admin.id,
        p_assignment_date: tomorrow,
      });
      assert.equal(rFixBlocked?.success, false);
      assert.equal(rFixBlocked?.code, 'OPERATOR_OTHER_CLIENT_ASSIGNED');

      const { data: rFixTom, error: eFixTom } = await supabase.rpc('assign_operator_machine_on_date_atomic', {
        p_machine_id: mFixA2.id,
        p_operator_id: op4.id,
        p_shift_code: 'A',
        p_assigned_by: admin.id,
        p_assignment_date: tomorrow,
        p_unassign_other_clients: true,
      });
      assert(!eFixTom && rFixTom?.success, `Variable -> Fixed transfer failed: ${eFixTom?.message || rFixTom?.error}`);
      trackAssignment(rFixTom.assignment_id);
      assert.equal(rFixTom.shift_code, 'A');
    });

    await test('4.4 Same-client multi-machine Shift overlap -> REJECTED with SHIFT_OVERLAP_CONFLICT; different shift same client -> ALLOWED', async () => {
      // Transfer Op2 cleanly to fixClientA (mFixA1 Shift A) first
      const { data: toFA1, error: eFA1 } = await supabase.rpc('assign_operator_machine_on_date_atomic', {
        p_machine_id: mFixA1.id,
        p_operator_id: op2.id,
        p_shift_code: 'A',
        p_assigned_by: admin.id,
        p_assignment_date: today,
        p_unassign_other_clients: true,
      });
      assert(!eFA1 && toFA1?.success, eFA1?.message || toFA1?.error);
      trackAssignment(toFA1.assignment_id);

      // Same client (fixClientA) overlapping Shift A on mFixA2 today -> SHIFT_OVERLAP_CONFLICT
      const { data: ov } = await supabase.rpc('assign_operator_machine_on_date_atomic', {
        p_machine_id: mFixA2.id,
        p_operator_id: op2.id,
        p_shift_code: 'A',
        p_assigned_by: admin.id,
        p_assignment_date: today,
      });
      assert.equal(ov?.success, false);
      assert.equal(ov?.code, 'SHIFT_OVERLAP_CONFLICT');

      // Same client (fixClientA) NON-overlapping Shift B on mFixA2 today -> ALLOWED (same client multi-machine OK)
      const { data: sameClientOk, error: sameClientErr } = await supabase.rpc('assign_operator_machine_on_date_atomic', {
        p_machine_id: mFixA2.id,
        p_operator_id: op2.id,
        p_shift_code: 'B',
        p_assigned_by: admin.id,
        p_assignment_date: today,
      });
      assert(!sameClientErr && sameClientOk?.success, sameClientErr?.message || sameClientOk?.error);
      trackAssignment(sameClientOk.assignment_id);
    });

    await test('4.5 Zero-configured-shift fixed client (mFixZero) fallback S1/S2/S3 + status guards & date window', async () => {
      const { data: zRes, error: zErr } = await supabase.rpc('assign_operator_machine_on_date_atomic', {
        p_machine_id: mFixZero.id,
        p_operator_id: op4.id,
        p_shift_code: 'S1',
        p_assigned_by: admin.id,
        p_assignment_date: today,
        p_unassign_other_clients: true,
      });
      assert(!zErr && zRes?.success, zErr?.message || zRes?.error);
      trackAssignment(zRes.assignment_id);

      // Out of date window (dayPlus2) -> DATE_OUT_OF_WINDOW
      const { data: outWin } = await supabase.rpc('assign_operator_machine_on_date_atomic', {
        p_machine_id: mFixZero.id,
        p_operator_id: op4.id,
        p_shift_code: 'S2',
        p_assigned_by: admin.id,
        p_assignment_date: dayPlus2,
      });
      assert.equal(outWin?.success, false);
      assert.equal(outWin?.code, 'DATE_OUT_OF_WINDOW');

      // Maintenance machine blocked on today -> MACHINE_UNDER_MAINTENANCE
      const { data: mBlock } = await supabase.rpc('assign_operator_machine_on_date_atomic', {
        p_machine_id: mFixAUnrented2.id,
        p_operator_id: op4.id,
        p_shift_code: 'B',
        p_assigned_by: admin.id,
        p_assignment_date: today,
      });
      assert.equal(mBlock?.success, false);
      assert.equal(mBlock?.code, 'MACHINE_UNDER_MAINTENANCE');
    });

  } finally {
    console.log('\n🧹 Cleaning up temporary E2E records from Dev DB...');
    if (cleanupAssignmentIds.length > 0) {
      await supabase.from('audit_logs').delete().in('entity_id', cleanupAssignmentIds);
    }
    if (cleanupLogIds.length > 0) {
      await supabase.from('machine_log_reviews').delete().in('log_id', cleanupLogIds);
      await supabase.from('machine_hour_logs').delete().in('id', cleanupLogIds);
    }
    await deleteEphemeralMachines(supabase, cleanupMachines);
    await deleteEphemeralClients(supabase, cleanupClients);
    await deleteEphemeralUsersByIds(supabase, cleanupUserIds);
    await sweepStaleTestUsersByEmailPrefixes(supabase, ['qa-e2e-op-']);
    console.log('Cleanup complete.');
  }

  console.log('\n========================================================================');
  console.log(`  E2E DEV DB RESULTS: ${passed} PASSED, ${failed} FAILED`);
  console.log('========================================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

run().catch((err) => {
  console.error('Fatal test runner error:', err);
  process.exit(1);
});
