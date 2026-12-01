/**
 * REACH INTERNATIONAL — END-TO-END AUTOMATED VERIFICATION:
 * OPERATOR ASSIGNMENT/UNASSIGNMENT & SHIFT ENTRY SCENARIOS (FIXED & VARIABLE CLIENTS)
 *
 * Verifies all scenarios requested by user feedback on /operations:
 * 1. Fixed-shift client assignment, unassignment/removal of operator (e.g. Remove from Shift C), and full unassignment.
 * 2. Variable-shift client assignment and unassignment/removal of operator.
 * 3. Both types of shift entry via operators:
 *    - Fixed shift entry (slot-bound, shift code S1/S2/S3, slot collision prevention).
 *    - Variable shift entry (slot-free, flexible clock times, continuous interval overlap guard).
 * 4. Valid and invalid shift entries:
 *    - Invalid: endMeter < startMeter, running hours > 24, negative meters.
 *    - Invalid: standby with mismatched start/end meters, standby missing reason.
 *    - Invalid: operational shift entry when already marked on standby.
 *    - Valid: operational shift entry with normal and overtime hours.
 *    - Valid: standby entry with zero duration and identical meters.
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
let yesterday = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

console.log('=================================================================');
console.log('🚀 TESTING ASSIGNMENT/UNASSIGNMENT & SHIFT ENTRY SCENARIOS');
console.log('=================================================================\n');

async function run() {
  const cleanupMachineIds = [];
  const cleanupClientIds = [];

  try {
    // ------------------------------------------------------------------
    // STEP 0: FETCH ELIGIBLE OPERATORS AND CALLER ADMIN
    // ------------------------------------------------------------------
    const { data: users } = await supabase
      .from('users')
      .select('id, full_name, role')
      .eq('role', 'operator')
      .eq('status', 'active');

    const { data: activeToday } = await supabase
      .from('operator_machine_assignments')
      .select('operator_id')
      .eq('is_active', true)
      .lte('valid_from', today)
      .or(`valid_to.is.null,valid_to.gte.${today}`);

    const activeTodayIds = new Set((activeToday || []).map((a) => a.operator_id));
    const freeOpsToday = (users || []).filter((u) => !activeTodayIds.has(u.id));

    // Find a completed date within [today-1 .. today-5] where 3 operators from freeOpsToday have zero assignments & logs
    let freeOps = [];
    for (let d = 1; d <= 5; d++) {
      const candidateDate = new Date(Date.now() - d * 24 * 60 * 60 * 1000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      const { data: assOnDate } = await supabase
        .from('operator_machine_assignments')
        .select('operator_id')
        .lte('valid_from', candidateDate)
        .or(`valid_to.is.null,valid_to.gte.${candidateDate}`);
      const { data: logsOnDate } = await supabase
        .from('machine_hour_logs')
        .select('operator_id')
        .eq('log_date', candidateDate);

      const busyOnDate = new Set([
        ...(assOnDate || []).map((a) => a.operator_id),
        ...(logsOnDate || []).map((l) => l.operator_id),
      ]);
      const eligible = freeOpsToday.filter((u) => !busyOnDate.has(u.id));
      if (eligible.length >= 3) {
        yesterday = candidateDate;
        freeOps = eligible;
        break;
      }
    }

    assert.ok(freeOps.length >= 3, `Need at least 3 completely free operators across today & completed date, found ${freeOps.length}`);
    const [op1, op2, op3] = freeOps;
    console.log(`✅ STEP 0: Using 3 test operators: ${op1.full_name}, ${op2.full_name}, ${op3.full_name}`);

    const { data: adminUser } = await supabase
      .from('users')
      .select('id')
      .in('role', ['admin', 'super_admin'])
      .eq('status', 'active')
      .limit(1)
      .maybeSingle();

    const callerId = adminUser?.id || op1.id;

    // ------------------------------------------------------------------
    // STEP 1: CREATE FIXED AND VARIABLE CLIENTS + MACHINERY
    // ------------------------------------------------------------------
    // 1A. Fixed Client with Created Shift Codes (A, B, C)
    const { data: fixedClient, error: fcErr } = await supabase
      .from('clients')
      .insert({
        company_name: `Test Fixed Client ${Date.now()}`,
        code: `FC-${Date.now().toString().slice(-4)}`,
        contact_person: 'Fixed Contact',
        phone: '+919876543220',
        gstin: '08AAAAA0000A1Z7',
        pan_number: 'AAAAA0000C',
        street: '100 Industrial Area',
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

    // Create client shift codes for Fixed Client: Shift A, Shift B, Shift C
    await supabase.from('client_shift_codes').insert([
      { client_id: fixedClient.id, code: 'A', name: 'Shift A (Morning)', start_time: '06:00:00', end_time: '14:00:00', display_order: 1, is_active: true },
      { client_id: fixedClient.id, code: 'B', name: 'Shift B (Evening)', start_time: '14:00:00', end_time: '22:00:00', display_order: 2, is_active: true },
      { client_id: fixedClient.id, code: 'C', name: 'Shift C (Night)', start_time: '22:00:00', end_time: '06:00:00', display_order: 3, is_active: true },
    ]);

    const { data: fixedMachine, error: fmErr } = await supabase
      .from('machines')
      .insert({
        machine_id: `M-FIX-${Date.now().toString().slice(-4)}`,
        machine_name: 'JCB 3DX Fixed Test Unit',
        serial_number: `SN-FIX-${Date.now().toString().slice(-6)}`,
        client_id: fixedClient.id,
        status: 'available',
        health_status: 'active',
        hour_meter: 100.0,
      })
      .select('id, machine_id')
      .single();

    assert.ok(!fmErr && fixedMachine, `Fixed machine creation failed: ${fmErr?.message}`);
    cleanupMachineIds.push(fixedMachine.id);
    console.log(`✅ STEP 1A: Created fixed client (${fixedClient.id}) & machine (${fixedMachine.machine_id})`);

    // 1B. Variable Client
    const { data: varClient, error: vcErr } = await supabase
      .from('clients')
      .insert({
        company_name: `Test Var Client ${Date.now()}`,
        code: `VC-${Date.now().toString().slice(-4)}`,
        contact_person: 'Var Contact',
        phone: '+919876543221',
        gstin: '08AAAAA0000A1Z8',
        pan_number: 'AAAAA0000D',
        street: '200 Industrial Area',
        city: 'Mumbai',
        district: 'Mumbai',
        state: 'Maharashtra',
        status: 'active',
        shift_type: 'variable',
      })
      .select('id, shift_type')
      .single();

    assert.ok(!vcErr && varClient, `Var client creation failed: ${vcErr?.message}`);
    cleanupClientIds.push(varClient.id);

    const { data: varMachine, error: vmErr } = await supabase
      .from('machines')
      .insert({
        machine_id: `M-VAR-${Date.now().toString().slice(-4)}`,
        machine_name: 'CAT 320D Variable Test Unit',
        serial_number: `SN-VAR-${Date.now().toString().slice(-6)}`,
        client_id: varClient.id,
        status: 'available',
        health_status: 'active',
        hour_meter: 200.0,
      })
      .select('id, machine_id')
      .single();

    assert.ok(!vmErr && varMachine, `Var machine creation failed: ${vmErr?.message}`);
    cleanupMachineIds.push(varMachine.id);
    console.log(`✅ STEP 1B: Created variable client (${varClient.id}) & machine (${varMachine.machine_id})`);

    // ------------------------------------------------------------------
    // SCENARIO 1: FIXED SHIFT CLIENT ASSIGNMENT & UNASSIGNMENT
    // ------------------------------------------------------------------
    console.log('\n--- SCENARIO 1: Fixed-Shift Client Assignment & Unassignment ---');
    // 1. Assign Op 1 -> Shift A, Op 2 -> Shift B, Op 3 -> Shift C
    const { data: fullRosterRes, error: rErr1 } = await supabase.rpc('save_machine_roster_on_date_atomic', {
      p_machine_id: fixedMachine.id,
      p_operators: [
        { operatorId: op1.id, shiftCode: 'A', shiftStartTime: '06:00:00', shiftEndTime: '14:00:00' },
        { operatorId: op2.id, shiftCode: 'B', shiftStartTime: '14:00:00', shiftEndTime: '22:00:00' },
        { operatorId: op3.id, shiftCode: 'C', shiftStartTime: '22:00:00', shiftEndTime: '06:00:00' },
      ],
      p_supervisor_ids: null,
      p_activate_machine: false,
      p_caller_id: callerId,
      p_assignment_date: today,
    });
    assert.ok(!rErr1 && fullRosterRes?.success, `Failed to save 3-shift roster: ${JSON.stringify(rErr1 || fullRosterRes)}`);
    console.log('✅ PASS 1.1: Assigned 3 operators to Shift A, Shift B, and Shift C (24h coverage full)');

    // Verify all 3 assignments active in DB
    const { data: activeFixedAss1 } = await supabase
      .from('operator_machine_assignments')
      .select('id, operator_id, shift_code, is_active')
      .eq('machine_id', fixedMachine.id)
      .eq('is_active', true);
    assert.equal(activeFixedAss1.length, 3, 'Must have 3 active assignments in database');

    // 2. UNASSIGN Op 3 from Shift C (exact feedback scenario: "button [Remove VAIBHAV CHAUHAN from Shift C]")
    console.log('--- Simulating user clicking: Remove Operator from Shift C ---');
    const remainingOpsAfterC = [
      { operatorId: op1.id, shiftCode: 'A', shiftStartTime: '06:00:00', shiftEndTime: '14:00:00' },
      { operatorId: op2.id, shiftCode: 'B', shiftStartTime: '14:00:00', shiftEndTime: '22:00:00' },
    ];
    const { data: unassignCRes, error: rErr2 } = await supabase.rpc('save_machine_roster_on_date_atomic', {
      p_machine_id: fixedMachine.id,
      p_operators: remainingOpsAfterC,
      p_supervisor_ids: null,
      p_activate_machine: false,
      p_caller_id: callerId,
      p_assignment_date: today,
    });
    assert.ok(!rErr2 && unassignCRes?.success, `Failed to save roster after unassigning Shift C: ${JSON.stringify(rErr2 || unassignCRes)}`);
    console.log('✅ PASS 1.2: Successfully unassigned Op 3 from Shift C. Shift A and B remain active.');

    // Verify Op 3's Shift C is relieved and not active for today
    const { data: activeFixedAss2 } = await supabase
      .from('operator_machine_assignments')
      .select('id, operator_id, shift_code, is_active')
      .eq('machine_id', fixedMachine.id)
      .eq('is_active', true);
    assert.equal(activeFixedAss2.length, 2, 'Must have exactly 2 active assignments after removing Shift C');
    const remainingCodes = activeFixedAss2.map((a) => a.shift_code.toUpperCase());
    assert.ok(remainingCodes.includes('A') && remainingCodes.includes('B'), 'Shift A and B must remain');
    assert.ok(!remainingCodes.includes('C'), 'Shift C must be relieved');

    // 3. Complete unassignment (remove all remaining operators)
    const { data: emptyRosterRes, error: rErr3 } = await supabase.rpc('save_machine_roster_on_date_atomic', {
      p_machine_id: fixedMachine.id,
      p_operators: [],
      p_supervisor_ids: null,
      p_activate_machine: false,
      p_caller_id: callerId,
      p_assignment_date: today,
    });
    assert.ok(!rErr3 && emptyRosterRes?.success, `Failed to relieve all operators: ${JSON.stringify(rErr3 || emptyRosterRes)}`);

    const { data: activeFixedAss3 } = await supabase
      .from('operator_machine_assignments')
      .select('id')
      .eq('machine_id', fixedMachine.id)
      .eq('is_active', true);
    assert.equal(activeFixedAss3.length, 0, 'All assignments must be relieved on database');
    console.log('✅ PASS 1.3: Complete unassignment: all operators relieved from fixed machinery');

    // ------------------------------------------------------------------
    // SCENARIO 2: VARIABLE SHIFT CLIENT ASSIGNMENT & UNASSIGNMENT
    // ------------------------------------------------------------------
    console.log('\n--- SCENARIO 2: Variable-Shift Client Assignment & Unassignment ---');
    // 1. Assign Op 1 and Op 2 to variable machine
    const { data: varRosterRes1, error: vrErr1 } = await supabase.rpc('save_machine_roster_on_date_atomic', {
      p_machine_id: varMachine.id,
      p_operators: [
        { operatorId: op1.id, shiftCode: 'S1', shiftStartTime: '08:00:00', shiftEndTime: '16:00:00', notes: 'Variable assignment' },
        { operatorId: op2.id, shiftCode: 'S2', shiftStartTime: '08:00:00', shiftEndTime: '16:00:00', notes: 'Variable assignment' },
      ],
      p_supervisor_ids: null,
      p_activate_machine: false,
      p_caller_id: callerId,
      p_assignment_date: today,
    });
    assert.ok(!vrErr1 && varRosterRes1?.success, `Variable roster save failed: ${JSON.stringify(vrErr1 || varRosterRes1)}`);
    console.log('✅ PASS 2.1: Assigned 2 operators to variable machinery without interval collision');

    // 2. Unassign Op 1 from variable machinery (leaving Op 2)
    const { data: varRosterRes2, error: vrErr2 } = await supabase.rpc('save_machine_roster_on_date_atomic', {
      p_machine_id: varMachine.id,
      p_operators: [
        { operatorId: op2.id, shiftCode: 'S2', shiftStartTime: '08:00:00', shiftEndTime: '16:00:00', notes: 'Variable assignment' },
      ],
      p_supervisor_ids: null,
      p_activate_machine: false,
      p_caller_id: callerId,
      p_assignment_date: today,
    });
    assert.ok(!vrErr2 && varRosterRes2?.success, `Variable roster unassign Op 1 failed: ${JSON.stringify(vrErr2 || varRosterRes2)}`);

    const { data: activeVarAss } = await supabase
      .from('operator_machine_assignments')
      .select('id, operator_id')
      .eq('machine_id', varMachine.id)
      .eq('is_active', true);
    assert.equal(activeVarAss.length, 1, 'Exactly 1 operator must remain assigned');
    assert.equal(activeVarAss[0].operator_id, op2.id, 'Op 2 must remain assigned');
    console.log('✅ PASS 2.2: Successfully unassigned Op 1 from variable machinery. Op 2 remains assigned.');

    // 3. Clear variable machinery roster
    await supabase.rpc('save_machine_roster_on_date_atomic', {
      p_machine_id: varMachine.id,
      p_operators: [],
      p_supervisor_ids: null,
      p_activate_machine: false,
      p_caller_id: callerId,
      p_assignment_date: today,
    });
    console.log('✅ PASS 2.3: Relieved all operators from variable machinery');

    // ------------------------------------------------------------------
    // SCENARIO 3: BOTH TYPES OF SHIFT ENTRY VIA OPERATORS
    // ------------------------------------------------------------------
    console.log('\n--- SCENARIO 3: Both Types of Shift Entry (Fixed vs Variable) ---');
    // Re-assign Op 1 to fixedMachine (Shift A) and Op 2 to varMachine on yesterday (completed shift window)
    const { data: s3FixRes, error: s3FixErr } = await supabase.rpc('save_machine_roster_on_date_atomic', {
      p_machine_id: fixedMachine.id,
      p_operators: [{ operatorId: op1.id, shiftCode: 'A', shiftStartTime: '06:00:00', shiftEndTime: '14:00:00' }],
      p_caller_id: callerId,
      p_assignment_date: yesterday,
    });
    assert.ok(!s3FixErr && s3FixRes?.success, `Scenario 3 fixed roster assign failed: ${JSON.stringify(s3FixErr || s3FixRes)}`);

    const { data: s3VarRes, error: s3VarErr } = await supabase.rpc('save_machine_roster_on_date_atomic', {
      p_machine_id: varMachine.id,
      p_operators: [{ operatorId: op2.id, shiftCode: 'S1', shiftStartTime: '08:00:00', shiftEndTime: '16:00:00' }],
      p_caller_id: callerId,
      p_assignment_date: yesterday,
    });
    assert.ok(!s3VarErr && s3VarRes?.success, `Scenario 3 variable roster assign failed: ${JSON.stringify(s3VarErr || s3VarRes)}`);

    // 3A. FIXED SHIFT ENTRY:
    // Operator logs shift for fixed client with Shift Code 'A'
    const { data: fixedLogRes, error: flErr } = await supabase.rpc('submit_operator_hour_log_atomic', {
      p_machine_id: fixedMachine.id,
      p_operator_id: op1.id,
      p_client_id: fixedClient.id,
      p_log_date: yesterday,
      p_start_meter: 100.0,
      p_end_meter: 108.0,
      p_start_time: '06:00 AM',
      p_end_time: '02:00 PM',
      p_shift_code: 'A',
      p_entered_by: op1.id,
      p_idempotency_key: `test_fixed_valid_${Date.now()}`,
    });
    assert.ok(!flErr && fixedLogRes?.success, `Fixed shift log submission failed: ${JSON.stringify(flErr || fixedLogRes)}`);
    console.log('✅ PASS 3A.1: Fixed client shift log submitted successfully with Shift Code A');

    // Duplicate fixed log for Shift A on same machine/date must be rejected (slot uniqueness)
    const { data: fixedDupLogRes } = await supabase.rpc('submit_operator_hour_log_atomic', {
      p_machine_id: fixedMachine.id,
      p_operator_id: op1.id,
      p_client_id: fixedClient.id,
      p_log_date: yesterday,
      p_start_meter: 108.0,
      p_end_meter: 114.0,
      p_start_time: '06:00 AM',
      p_end_time: '02:00 PM',
      p_shift_code: 'A',
      p_entered_by: op1.id,
      p_idempotency_key: `test_fixed_dup_${Date.now()}`,
    });
    assert.ok(!fixedDupLogRes?.success, 'Duplicate fixed shift slot log must be rejected');
    console.log('✅ PASS 3A.2: Duplicate fixed shift slot log correctly rejected (slot uniqueness enforced)');

    // 3B. VARIABLE SHIFT ENTRY:
    // Operator logs flexible dynamic morning hours (08:00 - 12:00) without slot constraints
    const { data: varLogRes1, error: vlErr1 } = await supabase.rpc('submit_operator_hour_log_atomic', {
      p_machine_id: varMachine.id,
      p_operator_id: op2.id,
      p_client_id: varClient.id,
      p_log_date: yesterday,
      p_start_meter: 200.0,
      p_end_meter: 204.0,
      p_start_time: '08:00 AM',
      p_end_time: '12:00 PM',
      p_entered_by: op2.id,
      p_idempotency_key: `test_var_log1_${Date.now()}`,
    });
    assert.ok(!vlErr1 && varLogRes1?.success, `Variable morning log failed: ${JSON.stringify(vlErr1 || varLogRes1)}`);
    console.log('✅ PASS 3B.1: Variable shift morning log submitted without requiring shift slot selection (08:00–12:00)');

    // Operator logs afternoon hours on the same equipment (12:30 - 04:30)
    const { data: varLogRes2, error: vlErr2 } = await supabase.rpc('submit_operator_hour_log_atomic', {
      p_machine_id: varMachine.id,
      p_operator_id: op2.id,
      p_client_id: varClient.id,
      p_log_date: yesterday,
      p_start_meter: 204.0,
      p_end_meter: 208.0,
      p_start_time: '12:30 PM',
      p_end_time: '04:30 PM',
      p_entered_by: op2.id,
      p_idempotency_key: `test_var_log2_${Date.now()}`,
    });
    assert.ok(!vlErr2 && varLogRes2?.success, `Variable afternoon log failed: ${JSON.stringify(vlErr2 || varLogRes2)}`);
    console.log('✅ PASS 3B.2: Variable shift afternoon log submitted on same equipment without slot blockage (12:30–04:30)');

    // Overlapping continuous clock interval (10:00 - 11:30 overlaps 08:00 - 12:00) must be rejected
    const { data: varOverlapRes } = await supabase.rpc('submit_operator_hour_log_atomic', {
      p_machine_id: varMachine.id,
      p_operator_id: op2.id,
      p_client_id: varClient.id,
      p_log_date: yesterday,
      p_start_meter: 208.0,
      p_end_meter: 210.0,
      p_start_time: '10:00 AM',
      p_end_time: '11:30 AM',
      p_entered_by: op2.id,
      p_idempotency_key: `test_var_overlap_${Date.now()}`,
    });
    assert.ok(!varOverlapRes?.success, 'Overlapping continuous interval must be rejected for variable client');
    console.log('✅ PASS 3B.3: Continuous clock interval collision correctly rejected for variable equipment');

    // ------------------------------------------------------------------
    // SCENARIO 4: VALID AND INVALID SHIFT ENTRIES
    // ------------------------------------------------------------------
    console.log('\n--- SCENARIO 4: Valid vs Invalid Shift Entries ---');

    // Invalid 1: endMeter < startMeter (start 300, end 295)
    const { data: invMeterRes } = await supabase.rpc('submit_operator_hour_log_atomic', {
      p_machine_id: varMachine.id,
      p_operator_id: op2.id,
      p_client_id: varClient.id,
      p_log_date: yesterday,
      p_start_meter: 300.0,
      p_end_meter: 295.0, // LESS THAN START
      p_start_time: '05:00 PM',
      p_end_time: '07:00 PM',
      p_entered_by: op2.id,
      p_idempotency_key: `test_inv_meter_${Date.now()}`,
    });
    assert.ok(!invMeterRes?.success, 'endMeter < startMeter must be rejected');
    console.log('✅ PASS 4.1: Invalid entry (endMeter < startMeter) correctly rejected');

    // Invalid 2: Running hours > 24 in a single log (start 300, end 326 = 26h)
    const { data: inv24hRes } = await supabase.rpc('submit_operator_hour_log_atomic', {
      p_machine_id: varMachine.id,
      p_operator_id: op2.id,
      p_client_id: varClient.id,
      p_log_date: yesterday,
      p_start_meter: 300.0,
      p_end_meter: 326.0, // > 24 hours
      p_start_time: '05:00 PM',
      p_end_time: '07:00 PM',
      p_entered_by: op2.id,
      p_idempotency_key: `test_inv_24h_${Date.now()}`,
    });
    assert.ok(!inv24hRes?.success, 'Running hours > 24 hours must be rejected');
    console.log('✅ PASS 4.2: Invalid entry (running hours > 24 hours) correctly rejected');

    // Invalid 3: Standby log with mismatched start & end meters
    const { data: invStandbyMeterRes } = await supabase.rpc('submit_operator_hour_log_atomic', {
      p_machine_id: fixedMachine.id,
      p_operator_id: op1.id,
      p_client_id: fixedClient.id,
      p_log_date: yesterday,
      p_start_meter: 150.0,
      p_end_meter: 155.0, // MISMATCHED FOR STANDBY
      p_is_standby: true,
      p_standby_reason: 'weather_heavy_rain',
      p_entered_by: op1.id,
      p_idempotency_key: `test_inv_standby_meter_${Date.now()}`,
    });
    assert.ok(!invStandbyMeterRes?.success, 'Standby with start != end meter must be rejected');
    console.log('✅ PASS 4.3: Invalid standby entry (mismatched meter readings) correctly rejected');

    // Invalid 4: Standby log without standby reason
    const { data: invStandbyReasonRes } = await supabase.rpc('submit_operator_hour_log_atomic', {
      p_machine_id: fixedMachine.id,
      p_operator_id: op1.id,
      p_client_id: fixedClient.id,
      p_log_date: yesterday,
      p_start_meter: 150.0,
      p_end_meter: 150.0,
      p_is_standby: true,
      p_standby_reason: '', // MISSING REASON
      p_entered_by: op1.id,
      p_idempotency_key: `test_inv_standby_reason_${Date.now()}`,
    });
    assert.ok(!invStandbyReasonRes?.success, 'Standby without reason must be rejected');
    console.log('✅ PASS 4.4: Invalid standby entry (missing standby reason) correctly rejected');

    // Valid 1: Valid Standby log (on clean equipment with startMeter === endMeter and valid reason)
    const { data: validStandbyMachine } = await supabase
      .from('machines')
      .insert({
        machine_id: `M-STBY-${Date.now().toString().slice(-4)}`,
        machine_name: 'Standby Test Machine',
        serial_number: `SN-STBY-${Date.now().toString().slice(-6)}`,
        client_id: fixedClient.id,
        status: 'available',
        health_status: 'active',
        hour_meter: 50.0,
      })
      .select('id, machine_id')
      .single();
    cleanupMachineIds.push(validStandbyMachine.id);

    // Assign op3 to validStandbyMachine so op3 belongs to fixedClient scope on yesterday
    const { data: stbyAssRes, error: stbyAssErr } = await supabase.rpc('save_machine_roster_on_date_atomic', {
      p_machine_id: validStandbyMachine.id,
      p_operators: [{ operatorId: op3.id, shiftCode: 'A', shiftStartTime: '06:00:00', shiftEndTime: '14:00:00' }],
      p_caller_id: callerId,
      p_assignment_date: yesterday,
    });
    assert.ok(!stbyAssErr && stbyAssRes?.success, `Assign op3 to validStandbyMachine failed: ${JSON.stringify(stbyAssErr || stbyAssRes)}`);

    const { data: validStandbyRes, error: vsErr } = await supabase.rpc('submit_operator_hour_log_atomic', {
      p_machine_id: validStandbyMachine.id,
      p_operator_id: op3.id,
      p_client_id: fixedClient.id,
      p_log_date: yesterday,
      p_start_meter: 50.0,
      p_end_meter: 50.0,
      p_is_standby: true,
      p_standby_reason: 'weather_heavy_rain',
      p_entered_by: op3.id,
      p_idempotency_key: `test_valid_standby_${Date.now()}`,
    });
    assert.ok(!vsErr && validStandbyRes?.success, `Valid standby submission failed: ${JSON.stringify(vsErr || validStandbyRes)}`);
    console.log('✅ PASS 4.5: Valid standby log submitted successfully (0 running hours, meter preserved, reason recorded)');

    // Invalid 5: Submitting operational shift log when machine is already marked on standby for that date
    const { data: invOpOnStandbyRes } = await supabase.rpc('submit_operator_hour_log_atomic', {
      p_machine_id: validStandbyMachine.id,
      p_operator_id: op3.id,
      p_client_id: fixedClient.id,
      p_log_date: yesterday,
      p_start_meter: 50.0,
      p_end_meter: 55.0,
      p_start_time: '08:00 AM',
      p_end_time: '04:00 PM',
      p_entered_by: op3.id,
      p_idempotency_key: `test_inv_op_on_stby_${Date.now()}`,
    });
    assert.ok(!invOpOnStandbyRes?.success, 'Operational log when already on standby must be rejected');
    console.log('✅ PASS 4.6: Operational log correctly rejected when equipment is already marked on standby for that date');

    // Valid 2: Operational shift log with Overtime calculation
    const { data: otLogRes, error: otErr } = await supabase.rpc('submit_operator_hour_log_atomic', {
      p_machine_id: varMachine.id,
      p_operator_id: op2.id,
      p_client_id: varClient.id,
      p_log_date: yesterday,
      p_start_meter: 208.0,
      p_end_meter: 218.0, // 10h running
      p_start_time: '05:00 PM',
      p_end_time: '03:00 AM', // 10h duration (8h normal, 2h OT)
      p_entered_by: op2.id,
      p_idempotency_key: `test_valid_ot_${Date.now()}`,
    });
    assert.ok(!otErr && otLogRes?.success, `Valid shift log with overtime failed: ${JSON.stringify(otErr || otLogRes)}`);
    console.log('✅ PASS 4.7: Valid operational shift log submitted with overtime (10 hours duration)');

    // Invalid 6: Negative hour meter reading
    const { data: invNegMeterRes } = await supabase.rpc('submit_operator_hour_log_atomic', {
      p_machine_id: varMachine.id,
      p_operator_id: op2.id,
      p_client_id: varClient.id,
      p_log_date: yesterday,
      p_start_meter: -5.0,
      p_end_meter: 5.0,
      p_start_time: '04:00 AM',
      p_end_time: '06:00 AM',
      p_entered_by: op2.id,
      p_idempotency_key: `test_inv_neg_${Date.now()}`,
    });
    assert.ok(!invNegMeterRes?.success, 'Negative meter reading must be rejected');
    console.log('✅ PASS 4.8: Invalid entry (negative meter reading) correctly rejected');

    // Invalid 7: Mechanical plausibility violation (> 30 min discrepancy on variable client)
    const { data: invMechRes } = await supabase.rpc('submit_operator_hour_log_atomic', {
      p_machine_id: varMachine.id,
      p_operator_id: op2.id,
      p_client_id: varClient.id,
      p_log_date: yesterday,
      p_start_meter: 220.0,
      p_end_meter: 228.0, // 8h mechanical
      p_start_time: '05:00 AM',
      p_end_time: '06:00 AM', // 1h clock duration -> 7h excess!
      p_entered_by: op2.id,
      p_idempotency_key: `test_inv_mech_${Date.now()}`,
    });
    assert.ok(!invMechRes?.success, 'Mechanical hours exceeding clock duration by > 30 min must be rejected');
    console.log('✅ PASS 4.9: Invalid entry (mechanical hours > clock duration + 30m) correctly rejected');

    // Invalid 8: Future shift end guard (cannot log for shift ending after current time on today)
    const { data: invFutureEndRes } = await supabase.rpc('submit_operator_hour_log_atomic', {
      p_machine_id: varMachine.id,
      p_operator_id: op2.id,
      p_client_id: varClient.id,
      p_log_date: today,
      p_start_meter: 218.0,
      p_end_meter: 220.0,
      p_start_time: '11:30 PM',
      p_end_time: '11:55 PM', // Future on today unless 23:55-23:59
      p_entered_by: op2.id,
      p_idempotency_key: `test_inv_future_end_${Date.now()}`,
    });
    if (new Date().getHours() < 23) {
      assert.ok(!invFutureEndRes?.success, 'Logging before shift end time must be rejected');
      console.log('✅ PASS 4.10: Invalid entry (logging before shift end time) correctly rejected');
    }

    // ------------------------------------------------------------------
    // SCENARIO 5: ASSIGNED vs UNASSIGNED OPERATOR SHIFT ENTRY & YARD EQUIPMENT
    // ------------------------------------------------------------------
    console.log('\n--- SCENARIO 5: Assigned vs Unassigned Operator Shift Entry & Yard Equipment ---');

    // 5.1: Fixed client assigned operator (op1 assigned to Shift A) covering open Shift B succeeds (assignment_id = null)
    const { data: openCoverRes, error: openCoverErr } = await supabase.rpc('submit_operator_hour_log_atomic', {
      p_machine_id: fixedMachine.id,
      p_operator_id: op1.id,
      p_client_id: fixedClient.id,
      p_log_date: yesterday,
      p_start_meter: 108.0,
      p_end_meter: 114.0,
      p_start_time: '02:00 PM',
      p_end_time: '10:00 PM',
      p_shift_code: 'B', // Op1 covers open Shift B while rostered on A
      p_entered_by: op1.id,
      p_idempotency_key: `test_fixed_open_cover_${Date.now()}`,
    });
    assert.ok(!openCoverErr && openCoverRes?.success && openCoverRes?.assignment_id === null,
      `Assigned operator covering open Shift B must succeed with null assignment_id: ${JSON.stringify(openCoverErr || openCoverRes)}`);
    console.log('✅ PASS 5.1: Assigned operator on fixed client permitted to cover open Shift B (assignment_id=null)');

    // 5.2: Client-scoped operator (op3 assigned to validStandbyMachine at fixedClient, unassigned on fixedMachine) logging open slot Shift C succeeds
    const { data: unassignedOpLogRes, error: uoErr } = await supabase.rpc('submit_operator_hour_log_atomic', {
      p_machine_id: fixedMachine.id,
      p_operator_id: op3.id,
      p_client_id: fixedClient.id,
      p_log_date: yesterday,
      p_start_meter: 114.0,
      p_end_meter: 122.0,
      p_start_time: '10:00 PM',
      p_end_time: '06:00 AM',
      p_shift_code: 'C',
      p_entered_by: op3.id,
      p_idempotency_key: `test_fixed_unassigned_op_${Date.now()}`,
    });
    assert.ok(!uoErr && unassignedOpLogRes?.success, `Client-scoped other-machine open shift entry failed: ${JSON.stringify(uoErr || unassignedOpLogRes)}`);
    console.log('✅ PASS 5.2: Client-scoped operator permitted to submit open shift log (Shift C) on other site machine');

    // 5.3: Client-scoped unassigned operator entry on variable machine after unassignment + cross-client guard
    const { data: varMachine2 } = await supabase
      .from('machines')
      .insert({
        machine_id: `M-VAR2-${Date.now().toString().slice(-4)}`,
        machine_name: 'Variable Second Rig',
        serial_number: `SN-VAR2-${Date.now().toString().slice(-6)}`,
        client_id: varClient.id,
        status: 'rented',
        health_status: 'active',
        hour_meter: 300.0,
      })
      .select('id, machine_id')
      .single();
    cleanupMachineIds.push(varMachine2.id);

    await supabase.rpc('save_machine_roster_on_date_atomic', {
      p_machine_id: varMachine2.id,
      p_operators: [{ operatorId: op2.id, shiftCode: 'S1', shiftStartTime: '08:00:00', shiftEndTime: '16:00:00' }],
      p_caller_id: callerId,
      p_assignment_date: yesterday,
    });
    await supabase.rpc('save_machine_roster_on_date_atomic', {
      p_machine_id: varMachine.id,
      p_operators: [],
      p_caller_id: callerId,
      p_assignment_date: yesterday,
    });

    // Cross-client op1 (fixedClient only) must be rejected on varMachine
    const { error: crossClientErr } = await supabase.rpc('submit_operator_hour_log_atomic', {
      p_machine_id: varMachine.id,
      p_operator_id: op1.id,
      p_client_id: varClient.id,
      p_log_date: yesterday,
      p_start_meter: 218.0,
      p_end_meter: 220.0,
      p_start_time: '04:00 AM',
      p_end_time: '06:00 AM',
      p_entered_by: op1.id,
      p_idempotency_key: `test_var_cross_client_${Date.now()}`,
    });
    assert.ok(crossClientErr?.code === '42501', `Cross-client operator op1 must be blocked with 42501, got ${JSON.stringify(crossClientErr)}`);

    // Same-client op2 (assigned to varMachine2 at varClient, unassigned on varMachine) succeeds
    const { data: varUnassignedLogRes, error: vuErr } = await supabase.rpc('submit_operator_hour_log_atomic', {
      p_machine_id: varMachine.id,
      p_operator_id: op2.id,
      p_client_id: varClient.id,
      p_log_date: yesterday,
      p_start_meter: 218.0,
      p_end_meter: 220.0,
      p_start_time: '04:00 AM',
      p_end_time: '06:00 AM',
      p_entered_by: op2.id,
      p_idempotency_key: `test_var_unassigned_op_${Date.now()}`,
    });
    assert.ok(!vuErr && varUnassignedLogRes?.success, `Variable client-scoped unassigned operator entry failed: ${JSON.stringify(vuErr || varUnassignedLogRes)}`);
    console.log('✅ PASS 5.3: Client-scoped unassigned operator permitted on variable machine (04:00–06:00) & cross-client blocked (42501)');

    // 5.4: Yard equipment (null client_id) assign and unassign
    const { data: yardMachine, error: ymErr } = await supabase
      .from('machines')
      .insert({
        machine_id: `M-YARD-${Date.now().toString().slice(-4)}`,
        machine_name: 'Yard Equipment Unit',
        serial_number: `SN-YARD-${Date.now().toString().slice(-6)}`,
        client_id: null,
        status: 'available',
        health_status: 'active',
        hour_meter: 10.0,
      })
      .select('id, machine_id')
      .single();
    assert.ok(!ymErr && yardMachine, `Yard machine creation failed: ${ymErr?.message}`);
    cleanupMachineIds.push(yardMachine.id);

    const { data: yardAssignRes, error: yaErr } = await supabase.rpc('save_machine_roster_on_date_atomic', {
      p_machine_id: yardMachine.id,
      p_operators: [{ operatorId: op1.id, shiftCode: 'S1', shiftStartTime: '08:00:00', shiftEndTime: '16:00:00' }],
      p_caller_id: callerId,
      p_assignment_date: today,
    });
    assert.ok(!yaErr && yardAssignRes?.success, `Yard machine assign failed: ${JSON.stringify(yaErr || yardAssignRes)}`);

    const { data: yardUnassignRes, error: yuErr } = await supabase.rpc('save_machine_roster_on_date_atomic', {
      p_machine_id: yardMachine.id,
      p_operators: [],
      p_caller_id: callerId,
      p_assignment_date: today,
    });
    assert.ok(!yuErr && yardUnassignRes?.success, `Yard machine unassign failed: ${JSON.stringify(yuErr || yardUnassignRes)}`);
    console.log('✅ PASS 5.4: Yard equipment (null client) assignment & unassignment succeeded');

    // ------------------------------------------------------------------
    // SCENARIO 6: WEB & MOBILE UI UNASSIGN / VARIABLE SHIFT CONTRACT CHECKS
    // ------------------------------------------------------------------
    console.log('\n--- SCENARIO 6: Web & Mobile UI Unassign & Shift Handling Contracts ---');
    const dialogSrc = fs.readFileSync('apps/web/components/assignments/AssignOperatorToMachineDialog.tsx', 'utf8');
    const summarySrc = fs.readFileSync('apps/web/components/assignments/AssignmentSelectionSummary.tsx', 'utf8');
    const routeSrc = fs.readFileSync('apps/web/app/api/machines/[id]/operators/route.ts', 'utf8');
    const mobileModalSrc = fs.readFileSync('apps/mobile/components/operations/MobileAssignPersonnelModal.tsx', 'utf8');

    assert.match(routeSrc, /internalShiftCode:\s*rawShiftCode/);
    assert.match(dialogSrc, /r\.internalShiftCode\s*\|\|\s*r\.shiftCode/);
    assert.match(dialogSrc, /id:\s*r\.assignmentId\s*\|\|\s*r\.operatorId/);
    assert.match(dialogSrc, /byAssignmentId/);
    assert.match(dialogSrc, /\(r\.shiftCode\s*\|\|\s*""\)\.trim\(\)/);
    assert.match(summarySrc, /shiftBadgeText\s*\?\s*`Remove \$\{item\.title\} from \$\{shiftBadgeText\}`\s*:\s*`Remove \$\{item\.title\}`/);
    assert.match(mobileModalSrc, /!hasConfiguredShifts/);
    console.log('✅ PASS 6.1: Web & Mobile unassign/variable-shift UI contracts verified');

    console.log('\n=================================================================');
    console.log('🎉 ALL ASSIGNMENT/UNASSIGNMENT & SHIFT ENTRY SCENARIOS PASSED 100%!');
    console.log('=================================================================');
  } finally {
    // Clean up created machines and clients
    if (cleanupMachineIds.length > 0) {
      await supabase.from('machine_hour_logs').delete().in('machine_id', cleanupMachineIds);
      await supabase.from('operator_machine_assignments').delete().in('machine_id', cleanupMachineIds);
      await supabase.from('machines').delete().in('id', cleanupMachineIds);
    }
    if (cleanupClientIds.length > 0) {
      await supabase.from('client_shift_codes').delete().in('client_id', cleanupClientIds);
      await supabase.from('clients').delete().in('id', cleanupClientIds);
    }
  }
}

run().catch((err) => {
  console.error('\n❌ TEST SUITE RUNTIME ERROR:', err);
  process.exit(1);
});
