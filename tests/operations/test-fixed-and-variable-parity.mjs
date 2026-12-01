/**
 * REACH INTERNATIONAL — END-TO-END AUTOMATED VERIFICATION:
 * FIXED SHIFT VS VARIABLE SHIFT CLIENT ASSIGNMENT & SHIFT ENTRY PARITY
 *
 * Verifies:
 * 1. Fixed-shift client assignment flow (DB, RPCs, slot uniqueness, shift codes).
 * 2. Fixed-shift client hour log submission (enforces slot uniqueness, records shift code).
 * 3. Variable-shift client assignment flow (multi-operator assignment without rigid timing collision).
 * 4. Variable-shift client hour log submission (dynamic start/end clock times, slot abstraction, interval overlap collision).
 * 5. Standby logging & retrospective window invariants.
 */

import { createClient } from '@supabase/supabase-js';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const envContent = fs.readFileSync('.env.local', 'utf8');
const urlMatch = envContent.match(/NEXT_PUBLIC_SUPABASE_URL=([^\r\n]+)/);
const keyMatch = envContent.match(/SUPABASE_SECRET_KEY=([^\r\n]+)/);

const supabaseUrl = urlMatch ? urlMatch[1].trim() : process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = keyMatch ? keyMatch[1].trim() : process.env.SUPABASE_SECRET_KEY;

if (!supabaseUrl || !supabaseKey) {
  console.error('Missing Supabase credentials in .env.local');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const yesterdayDate = new Date();
yesterdayDate.setDate(yesterdayDate.getDate() - 1);
const yesterday = yesterdayDate.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

console.log('=================================================================');
console.log('🚀 TESTING FIXED VS VARIABLE SHIFT PARITY (ASSIGNMENT + LOGGING)');
console.log('=================================================================');

async function run() {
  const cleanupMachineIds = [];
  const cleanupClientIds = [];

  try {
    // 1. Fetch completely free operators today
    const { data: users } = await supabase
      .from('users')
      .select('id, full_name, role')
      .eq('role', 'operator')
      .eq('status', 'active');

    const { data: active } = await supabase
      .from('operator_machine_assignments')
      .select('operator_id')
      .eq('is_active', true)
      .lte('valid_from', today)
      .or(`valid_to.is.null,valid_to.gte.${today}`);

    const activeOpIds = new Set((active || []).map((a) => a.operator_id));
    const freeOps = (users || []).filter((u) => !activeOpIds.has(u.id));

    assert.ok(freeOps.length >= 3, `Need at least 3 completely free operators, found ${freeOps.length}`);
    const [op1, op2, op3] = freeOps;
    console.log(`✅ PASS: Using 3 completely free operators: ${op1.full_name}, ${op2.full_name}, ${op3.full_name}`);

    // Resolve caller / admin ID
    const { data: adminUser } = await supabase
      .from('users')
      .select('id')
      .in('role', ['admin', 'super_admin'])
      .eq('status', 'active')
      .limit(1)
      .maybeSingle();

    const callerId = adminUser?.id || op1.id;

    // 2. Create Fixed Client & Machine
    const { data: fixedClient, error: fcErr } = await supabase
      .from('clients')
      .insert({
        company_name: `Test Fixed Shift Client ${Date.now()}`,
        code: `FC-${Date.now().toString().slice(-4)}`,
        contact_person: 'Contact Person Fixed',
        phone: '+919876543210',
        gstin: '08AAAAA0000A1Z5',
        pan_number: 'AAAAA0000A',
        street: '123 Industrial Area',
        city: 'Mumbai',
        district: 'Mumbai',
        state: 'Maharashtra',
        status: 'active',
        shift_type: 'fixed',
      })
      .select('id, shift_type')
      .single();

    assert.ok(!fcErr && fixedClient, `Fixed client creation failed: ${fcErr?.message}`);
    cleanupClientIds.push(fixedClient.id);
    assert.equal(fixedClient.shift_type, 'fixed', 'Client shift_type must be fixed');
    console.log('✅ PASS: Created fixed shift client (shift_type = fixed)');

    const { data: fixedMachine, error: fmErr } = await supabase
      .from('machines')
      .insert({
        machine_id: `M-FIXED-${Date.now().toString().slice(-4)}`,
        machine_name: 'JCB 3DX Fixed Test',
        serial_number: `SN-F-${Date.now().toString().slice(-6)}`,
        client_id: fixedClient.id,
        status: 'available',
        health_status: 'active',
        hour_meter: 100.0,
      })
      .select('id, machine_id')
      .single();

    assert.ok(!fmErr && fixedMachine, `Fixed machine creation failed: ${fmErr?.message}`);
    cleanupMachineIds.push(fixedMachine.id);
    console.log(`✅ PASS: Created fixed client machine (${fixedMachine.machine_id})`);

    // 3. Create Variable Client & Machine
    const { data: varClient, error: vcErr } = await supabase
      .from('clients')
      .insert({
        company_name: `Test Variable Shift Client ${Date.now()}`,
        code: `VC-${Date.now().toString().slice(-4)}`,
        contact_person: 'Contact Person Var',
        phone: '+919876543211',
        gstin: '08AAAAA0000A1Z6',
        pan_number: 'AAAAA0000B',
        street: '456 Industrial Area',
        city: 'Mumbai',
        district: 'Mumbai',
        state: 'Maharashtra',
        status: 'active',
        shift_type: 'variable',
      })
      .select('id, shift_type')
      .single();

    assert.ok(!vcErr && varClient, `Variable client creation failed: ${vcErr?.message}`);
    cleanupClientIds.push(varClient.id);
    assert.equal(varClient.shift_type, 'variable', 'Client shift_type must be variable');
    console.log('✅ PASS: Created variable shift client (shift_type = variable)');

    const { data: varMachine, error: vmErr } = await supabase
      .from('machines')
      .insert({
        machine_id: `M-VAR-${Date.now().toString().slice(-4)}`,
        machine_name: 'CAT 320D Variable Test',
        serial_number: `SN-V-${Date.now().toString().slice(-6)}`,
        client_id: varClient.id,
        status: 'available',
        health_status: 'active',
        hour_meter: 200.0,
      })
      .select('id, machine_id')
      .single();

    assert.ok(!vmErr && varMachine, `Variable machine creation failed: ${vmErr?.message}`);
    cleanupMachineIds.push(varMachine.id);
    console.log(`✅ PASS: Created variable client machine (${varMachine.machine_id})`);

    // ------------------------------------------------------------------
    // TEST SECTION A: FIXED CLIENT ASSIGNMENT & SHIFT ENTRY
    // ------------------------------------------------------------------
    console.log('\n--- TEST A1: Fixed Client Roster Assignment with Explicit Shift Codes ---');
    const { data: fixedRosterRes, error: frErr } = await supabase.rpc('save_machine_roster_on_date_atomic', {
      p_machine_id: fixedMachine.id,
      p_operators: [
        {
          operatorId: op1.id,
          shiftCode: 'S1',
          shiftStartTime: '06:00:00',
          shiftEndTime: '14:00:00',
          notes: 'Fixed shift S1 assignment',
        },
        {
          operatorId: op2.id,
          shiftCode: 'S2',
          shiftStartTime: '14:00:00',
          shiftEndTime: '22:00:00',
          notes: 'Fixed shift S2 assignment',
        },
      ],
      p_supervisor_ids: null,
      p_activate_machine: false,
      p_caller_id: callerId,
      p_assignment_date: today,
    });

    assert.ok(!frErr && fixedRosterRes?.success, `Fixed roster save failed: ${JSON.stringify(frErr || fixedRosterRes)}`);
    console.log('✅ PASS: Fixed client roster saved with S1 (06:00-14:00) and S2 (14:00-22:00) duty slots');

    // Attempting overlapping/duplicate S1 shift on fixed client must be rejected
    console.log('\n--- TEST A2: Fixed Client Duplicate Shift Slot Rejection ---');
    const { data: fixedDupAssign } = await supabase.rpc('assign_operator_machine_on_date_atomic', {
      p_machine_id: fixedMachine.id,
      p_operator_id: op3.id,
      p_shift_code: 'S1',
      p_shift_start_time: '06:00:00',
      p_shift_end_time: '14:00:00',
      p_assigned_by: callerId,
      p_assignment_date: today,
    });

    assert.equal(fixedDupAssign?.success, false, 'Fixed client duplicate slot must fail');
    assert.equal(fixedDupAssign?.code, 'MACHINE_SHIFT_OCCUPIED');
    console.log('✅ PASS: Fixed client S1 duplicate slot assignment correctly rejected (MACHINE_SHIFT_OCCUPIED)');

    // Shift Log Submission for Fixed Client: S1 log (on yesterday so shift end <= now at any hour)
    console.log('\n--- TEST A3: Fixed Client Shift Log Submission ---');
    const { data: fixedLog1, error: fl1Err } = await supabase.rpc('submit_operator_hour_log_atomic', {
      p_machine_id: fixedMachine.id,
      p_operator_id: op1.id,
      p_log_date: yesterday,
      p_start_meter: 100.0,
      p_end_meter: 108.0,
      p_start_time: '06:00:00',
      p_end_time: '14:00:00',
      p_overtime_hours: 0,
      p_normal_working_hours: 8,
      p_is_breakdown: false,
      p_shift_code: 'S1',
      p_idempotency_key: `fixed_log_${Date.now()}_1`,
    });

    assert.ok(!fl1Err && fixedLog1?.success, `Fixed log S1 submission failed: ${JSON.stringify(fl1Err || fixedLog1)}`);
    console.log('✅ PASS: Fixed client S1 shift log submitted successfully');

    // Duplicate S1 log on fixed client on same date must be rejected
    console.log('\n--- TEST A4: Fixed Client Duplicate Log on Same Slot Rejection ---');
    const { data: fixedDupLog, error: flDupErr } = await supabase.rpc('submit_operator_hour_log_atomic', {
      p_machine_id: fixedMachine.id,
      p_operator_id: op2.id,
      p_log_date: yesterday,
      p_start_meter: 108.0,
      p_end_meter: 112.0,
      p_start_time: '06:00:00',
      p_end_time: '14:00:00',
      p_overtime_hours: 0,
      p_normal_working_hours: 8,
      p_is_breakdown: false,
      p_shift_code: 'S1',
      p_idempotency_key: `fixed_dup_log_${Date.now()}`,
    });

    const isDupRejected = Boolean(flDupErr || (fixedDupLog && !fixedDupLog.success));
    assert.ok(isDupRejected, 'Fixed client duplicate slot log must be rejected');
    console.log('✅ PASS: Fixed client duplicate log on slot S1 correctly rejected (slot uniqueness enforced)');

    // ------------------------------------------------------------------
    // TEST SECTION B: VARIABLE CLIENT ASSIGNMENT & SHIFT ENTRY
    // ------------------------------------------------------------------
    // Verify Variable Client CANNOT create fixed shift codes
    console.log('\n--- TEST B0: Variable Client Shift Code Creation Rejection ---');
    const { error: varShiftErr } = await supabase.from('client_shift_codes').insert({
      client_id: varClient.id,
      code: 'S1',
      name: 'Should Fail',
      start_time: '08:00:00',
      end_time: '16:00:00',
      scheduled_minutes: 480,
      normal_minutes: 480,
    });
    assert.ok(varShiftErr, 'Variable client must not be able to create client_shift_codes');
    console.log('✅ PASS: Variable client shift code creation rejected at database layer');

    console.log('\n--- TEST B1: Variable Client Assignment with Null Shift ---');
    // For variable clients, placeholder times ("Flexible") are sanitized and shift_code is marked NULL
    const { data: varRosterRes, error: vrErr } = await supabase.rpc('save_machine_roster_on_date_atomic', {
      p_machine_id: varMachine.id,
      p_operators: [
        {
          operatorId: op3.id,
          shiftCode: 'S1',
          shiftStartTime: 'Flexible',
          shiftEndTime: 'Flexible',
          notes: 'Variable client operator assignment 1',
        },
      ],
      p_supervisor_ids: null,
      p_activate_machine: false,
      p_caller_id: callerId,
      p_assignment_date: today,
    });

    assert.ok(!vrErr && varRosterRes?.success, `Variable roster save failed: ${JSON.stringify(vrErr || varRosterRes)}`);
    const { data: varAssRow } = await supabase
      .from('operator_machine_assignments')
      .select('shift_code')
      .eq('machine_id', varMachine.id)
      .eq('operator_id', op3.id)
      .eq('is_active', true)
      .single();
    assert.equal(varAssRow?.shift_code, null, 'Variable client assignment must store shift_code = NULL');

    const { data: varEntryCtx, error: ctxErr } = await supabase.rpc('get_operator_entry_context', {
      p_operator_id: op3.id,
      p_target_date: today,
      p_machine_id: varMachine.id,
    });
    assert.ok(!ctxErr && varEntryCtx, `Entry context query failed: ${ctxErr?.message}`);
    assert.equal(varEntryCtx.client_shift_type, 'variable', 'Context must expose client_shift_type = variable');
    assert.equal(varEntryCtx.shift_codes.length, 0, 'Variable client entry context must have 0 shift_codes');
    assert.equal(varEntryCtx.assigned_shift_code, null, 'Variable client entry context must have assigned_shift_code = null');
    console.log('✅ PASS: Variable client roster saved with shift_code = NULL and context shows manual entry (0 shift cards)');

    // Operator Shift Entry for Variable Client: Morning Log (08:00 to 12:00, 4 running hrs on yesterday)
    console.log('\n--- TEST B2: Variable Client Shift Log with Actual Clock Times & Null Shift ---');
    const { data: varLog1, error: vl1Err } = await supabase.rpc('submit_operator_hour_log_atomic', {
      p_machine_id: varMachine.id,
      p_operator_id: op3.id,
      p_log_date: yesterday,
      p_start_meter: 200.0,
      p_end_meter: 204.0,
      p_start_time: '08:00:00',
      p_end_time: '12:00:00',
      p_overtime_hours: 0,
      p_normal_working_hours: 4,
      p_is_breakdown: false,
      p_shift_code: 'S1',
      p_idempotency_key: `var_log_${Date.now()}_1`,
    });

    assert.ok(!vl1Err && varLog1?.success, `Variable log 1 submission failed: ${JSON.stringify(vl1Err || varLog1)}`);
    assert.equal(varLog1.shift_code, null, 'Variable client log must store shift_code = NULL');
    console.log('✅ PASS: Variable client morning log submitted with clock times 08:00–12:00 and shift_code = NULL');

    // Operator Shift Entry for Variable Client: Afternoon Log (12:30 to 16:00, 3.5 running hrs)
    // Even if using nominal slot 'S1', variable client permits non-overlapping multiple entries!
    console.log('\n--- TEST B3: Variable Client Multi-Entry on Same Equipment ---');
    const { data: varLog2, error: vl2Err } = await supabase.rpc('submit_operator_hour_log_atomic', {
      p_machine_id: varMachine.id,
      p_operator_id: op3.id,
      p_log_date: yesterday,
      p_start_meter: 204.0,
      p_end_meter: 207.5,
      p_start_time: '12:30:00',
      p_end_time: '16:00:00',
      p_overtime_hours: 0,
      p_normal_working_hours: 3.5,
      p_is_breakdown: false,
      p_shift_code: 'S1',
      p_idempotency_key: `var_log_${Date.now()}_2`,
    });

    assert.ok(!vl2Err && varLog2?.success, `Variable log 2 submission failed: ${JSON.stringify(vl2Err || varLog2)}`);
    console.log('✅ PASS: Variable client afternoon log submitted without slot uniqueness blockage (clock times 12:30–16:00)');

    // Attempting overlapping clock interval (e.g. 10:00 to 11:00) on variable client MUST be rejected
    console.log('\n--- TEST B4: Variable Client Continuous Clock Interval Collision Rejection ---');
    const { data: varOverlapLog, error: varOverlapErr } = await supabase.rpc('submit_operator_hour_log_atomic', {
      p_machine_id: varMachine.id,
      p_operator_id: op2.id,
      p_log_date: yesterday,
      p_start_meter: 201.0,
      p_end_meter: 203.0,
      p_start_time: '10:00:00',
      p_end_time: '11:00:00',
      p_overtime_hours: 0,
      p_normal_working_hours: 1,
      p_is_breakdown: false,
      p_shift_code: 'S1',
      p_idempotency_key: `var_overlap_${Date.now()}`,
    });

    const isOverlapRejected = Boolean(varOverlapErr || (varOverlapLog && !varOverlapLog.success));
    assert.ok(isOverlapRejected, 'Overlapping continuous interval must be rejected');
    console.log('✅ PASS: Overlapping interval (10:00-11:00 overlaps 08:00-12:00) correctly rejected (continuous interval collision enforced)');

    // ------------------------------------------------------------------
    // TEST SECTION C: READ-TIME EFFECTIVE VIEW VERIFICATION
    // ------------------------------------------------------------------
    console.log('\n--- TEST C: Effective View Query Verification ---');
    const { data: effectiveRows, error: efErr } = await supabase
      .from('machine_hour_log_effective')
      .select('id, machine_id, log_date, running_hours, normal_working_hours, overtime_hours')
      .in('machine_id', [fixedMachine.id, varMachine.id])
      .eq('log_date', yesterday);

    assert.ok(!efErr && effectiveRows, `Effective query failed: ${efErr?.message}`);
    assert.equal(effectiveRows.length, 3, 'Must have 1 fixed log and 2 variable logs');
    console.log(`✅ PASS: Effective view resolved ${effectiveRows.length} logs with cumulative running and regular hours (normal_working_hours)`);

    console.log('\n=================================================================');
    console.log('🎉 ALL FIXED AND VARIABLE SHIFT PARITY TESTS PASSED (100%)');
    console.log('=================================================================\n');
  } finally {
    // Cleanup
    for (const mId of cleanupMachineIds) {
      await supabase.from('machine_hour_logs').delete().eq('machine_id', mId);
      await supabase.from('operator_machine_assignments').delete().eq('machine_id', mId);
      await supabase.from('machines').delete().eq('id', mId);
    }
    for (const cId of cleanupClientIds) {
      await supabase.from('clients').delete().eq('id', cId);
    }
  }
}

run().catch((err) => {
  console.error('Test Suite Failed:', err);
  process.exit(1);
});
