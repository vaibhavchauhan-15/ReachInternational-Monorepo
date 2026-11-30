/**
 * Variable-Shift Clients & Machine Standby Architecture — Comprehensive Test Suite
 * Verifies Migration 250 on Supabase Dev DB (vlmxciuogczumumrwyot).
 * Tests all 12 core acceptance criteria:
 * 1. Fixed client uniqueness & 1-tap flow
 * 2. Variable client multi-log per slot support
 * 3. Continuous interval collision rejection on equipment
 * 4. Read-time cumulative overtime window calculation across split shifts
 * 5. Overnight shift crossing midnight
 * 6. Full-day standby entry & auto-flagging for review
 * 7. Standby meter mismatch rejection
 * 8. Standby + operational mutual exclusivity
 * 9. Mechanical plausibility rejection (> 30 min drift)
 * 10. Decoupled supervisor review flow & immutable machine_hour_logs
 * 11. Rejected log exclusion from effective payroll/running hours (is_payable = false)
 * 12. 7-day retrospective window enforcement
 */

import fs from "fs";
import path from "path";
import { fileURLToPath, pathToFileURL } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Helper to load .env.local
function loadEnv(filePath) {
  if (fs.existsSync(filePath)) {
    const content = fs.readFileSync(filePath, "utf-8");
    for (const line of content.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const idx = trimmed.indexOf("=");
      if (idx !== -1) {
        const key = trimmed.slice(0, idx).trim();
        let val = trimmed.slice(idx + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        if (!process.env[key]) {
          process.env[key] = val;
        }
      }
    }
  }
}

loadEnv(path.resolve(__dirname, "../../.env"));
loadEnv(path.resolve(__dirname, "../../.env.local"));
loadEnv(path.resolve(__dirname, "../../apps/web/.env"));
loadEnv(path.resolve(__dirname, "../../apps/web/.env.local"));

const supabasePkgPath = path.resolve(__dirname, "../../node_modules/@supabase/supabase-js/dist/index.mjs");
const { createClient } = await import(pathToFileURL(supabasePkgPath).href);

const supabaseUrl =
  process.env.NEXT_PUBLIC_SUPABASE_URL ||
  process.env.SUPABASE_URL ||
  "https://vlmxciuogczumumrwyot.supabase.co";

const supabaseKey =
  process.env.SUPABASE_SECRET_KEY ||
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_SERVICE_KEY;

if (!supabaseKey) {
  console.error("❌ SUPABASE_SECRET_KEY / SUPABASE_SERVICE_ROLE_KEY missing from environment.");
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseKey, {
  auth: { persistSession: false },
});

function getISTDateString(offsetDays = 0) {
  // IST offset is UTC + 5h30m = 19800000ms
  const d = new Date(Date.now() + 19800000 + offsetDays * 86400000);
  return d.toISOString().split("T")[0];
}

async function runTestSuite() {
  console.log("=================================================================");
  console.log("🚀 TESTING VARIABLE-SHIFT CLIENTS & MACHINE STANDBY ARCHITECTURE");
  console.log("=================================================================\n");

  let passed = 0;
  let failed = 0;

  function assert(condition, testName, extra = "") {
    if (condition) {
      console.log(`✅ PASS: ${testName}`);
      passed++;
    } else {
      console.error(`❌ FAIL: ${testName} ${extra}`);
      failed++;
    }
  }

  const createdMachineIds = [];
  const createdClientIds = [];
  const createdAssignmentIds = [];

  try {
    const todayIST = getISTDateString(0);
    const yesterdayIST = getISTDateString(-1);
    const twoDaysAgoIST = getISTDateString(-2);
    const eightDaysAgoIST = getISTDateString(-8);

    console.log(`[Environment] Today IST: ${todayIST}, Yesterday IST: ${yesterdayIST}, Two Days Ago: ${twoDaysAgoIST}`);

    // Fetch busy operators who have active shift ranges
    const { data: busyRanges } = await supabase
      .from("operator_shift_ranges")
      .select("operator_id")
      .eq("is_active", true);
    const busyOpIds = new Set((busyRanges || []).map((r) => r.operator_id));

    // Fetch 5 distinct clean operators without active shift ranges
    const { data: allOperators } = await supabase
      .from("users")
      .select("id, full_name, role")
      .eq("role", "operator");

    const cleanOperators = (allOperators || []).filter((op) => !busyOpIds.has(op.id));
    assert(cleanOperators && cleanOperators.length >= 5, `Fetched ${cleanOperators?.length} distinct clean operators for isolated test lanes`);
    const [opFixed, opVar1, opVar2, opOvernight, opStandby] = cleanOperators;

    // Fetch Super Admin for review RPC
    const { data: superAdmins } = await supabase
      .from("users")
      .select("id, full_name, role")
      .eq("role", "super_admin")
      .limit(1);
    const testSupervisor = superAdmins?.[0];
    assert(!!testSupervisor, `Found active super admin reviewer: ${testSupervisor?.full_name} (${testSupervisor?.id})`);

    // Helper to assign operator to equipment
    async function assignOperator(mId, opUser, shiftCode = "S1", shiftStart = "06:00:00", shiftEnd = "14:00:00") {
      const { data: ass, error: aErr } = await supabase
        .from("operator_machine_assignments")
        .insert({
          machine_id: mId,
          operator_id: opUser.id,
          shift_start_time: shiftStart,
          shift_end_time: shiftEnd,
          is_active: true,
          assigned_by: testSupervisor.id,
          assigned_at: new Date().toISOString(),
          valid_from: "2026-01-01",
          valid_to: null,
          shift_code: shiftCode,
        })
        .select()
        .single();

      if (aErr) {
        console.warn(`[Assignment Warning for ${opUser.full_name} on ${mId}]:`, aErr.message);
      }
      if (ass?.id) {
        createdAssignmentIds.push(ass.id);
      }
      return ass;
    }

    // 1. Create a Fixed Client
    const { data: fixedClient, error: fcErr } = await supabase
      .from("clients")
      .insert({
        company_name: `Test Fixed Client ${Date.now().toString().slice(-4)}`,
        code: `FC-${Date.now().toString().slice(-4)}`,
        contact_person: "Contact Person",
        phone: "+919876543210",
        gstin: "08AAAAA0000A1Z5",
        pan_number: "AAAAA0000A",
        street: "123 Industrial Area",
        city: "Mumbai",
        district: "Mumbai",
        state: "Maharashtra",
        pincode: "400001",
        shift_type: "fixed",
        status: "active",
      })
      .select()
      .single();
    assert(!fcErr && !!fixedClient && fixedClient.shift_type === "fixed", "Created test client with shift_type = 'fixed'", fcErr?.message);
    if (fixedClient) createdClientIds.push(fixedClient.id);

    // 2. Create a Variable Client
    const { data: variableClient, error: vcErr } = await supabase
      .from("clients")
      .insert({
        company_name: `Test Variable Client ${Date.now().toString().slice(-4)}`,
        code: `VC-${Date.now().toString().slice(-4)}`,
        contact_person: "Contact Person",
        phone: "+919876543210",
        gstin: "08AAAAA0000A1Z5",
        pan_number: "AAAAA0000A",
        street: "456 Tech Park",
        city: "Jaipur",
        district: "Jaipur",
        state: "Rajasthan",
        pincode: "302001",
        shift_type: "variable",
        status: "active",
      })
      .select()
      .single();
    assert(!vcErr && !!variableClient && variableClient.shift_type === "variable", "Created test client with shift_type = 'variable'", vcErr?.message);
    if (variableClient) createdClientIds.push(variableClient.id);

    // 3. Create Machines for tests & assign unique operators
    const { data: machineFixed, error: mfErr } = await supabase
      .from("machines")
      .insert({
        machine_id: `M-FIX-${Date.now().toString().slice(-4)}`,
        machine_name: "Fixed Client Test Excavator",
        serial_number: `SN-F-${Date.now().toString().slice(-6)}`,
        client_id: fixedClient.id,
        status: "available",
        health_status: "active",
        hour_meter: 100,
      })
      .select()
      .single();
    assert(!mfErr && !!machineFixed, "Created machine for fixed client", mfErr?.message);
    if (machineFixed) {
      createdMachineIds.push(machineFixed.id);
      await assignOperator(machineFixed.id, opFixed, "S1", "06:00:00", "14:00:00");
    }

    const { data: machineVar1, error: mv1Err } = await supabase
      .from("machines")
      .insert({
        machine_id: `M-VAR1-${Date.now().toString().slice(-4)}`,
        machine_name: "Variable Client Test Excavator 1",
        serial_number: `SN-V1-${Date.now().toString().slice(-6)}`,
        client_id: variableClient.id,
        status: "available",
        health_status: "active",
        hour_meter: 200,
      })
      .select()
      .single();
    assert(!mv1Err && !!machineVar1, "Created machine 1 for variable client", mv1Err?.message);
    if (machineVar1) {
      createdMachineIds.push(machineVar1.id);
      await assignOperator(machineVar1.id, opVar1, "S1", "06:00:00", "22:00:00");
    }

    const { data: machineVar2, error: mv2Err } = await supabase
      .from("machines")
      .insert({
        machine_id: `M-VAR2-${Date.now().toString().slice(-4)}`,
        machine_name: "Variable Client Test Excavator 2",
        serial_number: `SN-V2-${Date.now().toString().slice(-6)}`,
        client_id: variableClient.id,
        status: "available",
        health_status: "active",
        hour_meter: 300,
      })
      .select()
      .single();
    assert(!mv2Err && !!machineVar2, "Created machine 2 for variable client", mv2Err?.message);
    if (machineVar2) {
      createdMachineIds.push(machineVar2.id);
      await assignOperator(machineVar2.id, opVar2, "S1", "06:00:00", "22:00:00");
    }

    // =========================================================================
    // TEST 1: Fixed Client Shift Slot Uniqueness Guard (409 / Conflict)
    // =========================================================================
    console.log("\n--- TEST 1: Fixed Client Shift Slot Uniqueness ---");
    const { data: fixLog1, error: fixLog1Err } = await supabase.rpc("submit_operator_hour_log_atomic", {
      p_machine_id: machineFixed.id,
      p_operator_id: opFixed.id,
      p_client_id: fixedClient.id,
      p_shift_code: "S1",
      p_log_date: yesterdayIST,
      p_end_date: yesterdayIST,
      p_start_datetime: `${yesterdayIST}T06:00:00+05:30`,
      p_end_datetime: `${yesterdayIST}T14:00:00+05:30`,
      p_start_meter: 100,
      p_end_meter: 108,
      p_start_time: "06:00 AM",
      p_end_time: "02:00 PM",
      p_idempotency_key: `fix_log_1_${Date.now()}`,
    });
    assert(!fixLog1Err && fixLog1?.success, "Fixed client S1 initial submission succeeded", fixLog1Err?.message);

    // Attempt second submission on same machine, date, and shift_code
    const { data: fixLogDup, error: fixLogDupErr } = await supabase.rpc("submit_operator_hour_log_atomic", {
      p_machine_id: machineFixed.id,
      p_operator_id: opFixed.id,
      p_client_id: fixedClient.id,
      p_shift_code: "S1",
      p_log_date: yesterdayIST,
      p_end_date: yesterdayIST,
      p_start_datetime: `${yesterdayIST}T06:00:00+05:30`,
      p_end_datetime: `${yesterdayIST}T14:00:00+05:30`,
      p_start_meter: 108,
      p_end_meter: 116,
      p_start_time: "06:00 AM",
      p_end_time: "02:00 PM",
      p_idempotency_key: `fix_log_dup_${Date.now()}`,
    });
    const isDupRejected = !!fixLogDupErr || (fixLogDup && !fixLogDup.success);
    assert(isDupRejected, "Fixed client S1 duplicate slot submission was correctly REJECTED");

    // =========================================================================
    // TEST 2: Variable Client Multi-log Per Slot (Slot code reuse allowed)
    // =========================================================================
    console.log("\n--- TEST 2: Variable Client Multi-Log Per Slot ---");
    // Log 1: S1 slot, morning 08:00 - 12:00 (4h)
    const { data: varLog1, error: varLog1Err } = await supabase.rpc("submit_operator_hour_log_atomic", {
      p_machine_id: machineVar1.id,
      p_operator_id: opVar1.id,
      p_client_id: variableClient.id,
      p_shift_code: "S1",
      p_log_date: yesterdayIST,
      p_end_date: yesterdayIST,
      p_start_datetime: `${yesterdayIST}T08:00:00+05:30`,
      p_end_datetime: `${yesterdayIST}T12:00:00+05:30`,
      p_start_meter: 200,
      p_end_meter: 204,
      p_start_time: "08:00 AM",
      p_end_time: "12:00 PM",
      p_idempotency_key: `var_log_1_${Date.now()}`,
    });
    assert(!varLog1Err && varLog1?.success, "Variable client S1 morning log succeeded", varLog1Err?.message);

    // Log 2: S1 slot again on same machine & date, afternoon 14:00 - 18:00 (4h)
    const { data: varLog2, error: varLog2Err } = await supabase.rpc("submit_operator_hour_log_atomic", {
      p_machine_id: machineVar1.id,
      p_operator_id: opVar1.id,
      p_client_id: variableClient.id,
      p_shift_code: "S1",
      p_log_date: yesterdayIST,
      p_end_date: yesterdayIST,
      p_start_datetime: `${yesterdayIST}T14:00:00+05:30`,
      p_end_datetime: `${yesterdayIST}T18:00:00+05:30`,
      p_start_meter: 204,
      p_end_meter: 208,
      p_start_time: "02:00 PM",
      p_end_time: "06:00 PM",
      p_idempotency_key: `var_log_2_${Date.now()}`,
    });
    assert(!varLog2Err && varLog2?.success, "Variable client S1 afternoon log succeeded (multi-log on same slot allowed)", varLog2Err?.message);

    // =========================================================================
    // TEST 3: Continuous Interval Collision Rejection on Equipment
    // =========================================================================
    console.log("\n--- TEST 3: Continuous Interval Collision Rejection ---");
    // Attempt to log overlapping interval on machineVar1: 10:00 - 15:00 (overlaps morning 08:00-12:00 and afternoon 14:00-18:00)
    const { data: overlapLog, error: overlapErr } = await supabase.rpc("submit_operator_hour_log_atomic", {
      p_machine_id: machineVar1.id,
      p_operator_id: opVar1.id,
      p_client_id: variableClient.id,
      p_shift_code: "S2",
      p_log_date: yesterdayIST,
      p_end_date: yesterdayIST,
      p_start_datetime: `${yesterdayIST}T10:00:00+05:30`,
      p_end_datetime: `${yesterdayIST}T15:00:00+05:30`,
      p_start_meter: 204,
      p_end_meter: 209,
      p_start_time: "10:00 AM",
      p_end_time: "03:00 PM",
      p_idempotency_key: `overlap_log_${Date.now()}`,
    });
    const isOverlapRejected = !!overlapErr || (overlapLog && !overlapLog.success);
    assert(isOverlapRejected, "Overlapping continuous interval on equipment was correctly REJECTED by Postgres", overlapErr?.message);

    // =========================================================================
    // TEST 4: Read-Time Cumulative Daily Overtime Across Split Shifts
    // =========================================================================
    console.log("\n--- TEST 4: Read-Time Cumulative Overtime Window Function ---");
    // On machineVar2, create 2 split shifts for opVar2 on yesterdayIST:
    // Shift 1: 06:00 - 11:00 (5h) on S1
    // Shift 2: 15:00 - 20:00 (5h) on S1 (multi-log on same assigned slot)
    // Total for day: 10 hours. Expected: 8h regular, 2h overtime.
    // Shift 1 should get 5h regular, 0h overtime.
    // Shift 2 should get 3h regular, 2h overtime.
    const { data: split1, error: split1Err } = await supabase.rpc("submit_operator_hour_log_atomic", {
      p_machine_id: machineVar2.id,
      p_operator_id: opVar2.id,
      p_client_id: variableClient.id,
      p_shift_code: "S1",
      p_log_date: yesterdayIST,
      p_end_date: yesterdayIST,
      p_start_datetime: `${yesterdayIST}T06:00:00+05:30`,
      p_end_datetime: `${yesterdayIST}T11:00:00+05:30`,
      p_start_meter: 300,
      p_end_meter: 305,
      p_start_time: "06:00 AM",
      p_end_time: "11:00 AM",
      p_idempotency_key: `split_1_${Date.now()}`,
    });
    assert(!split1Err && split1?.success, "Split shift 1 (5h) submitted successfully", split1Err?.message);

    const { data: split2, error: split2Err } = await supabase.rpc("submit_operator_hour_log_atomic", {
      p_machine_id: machineVar2.id,
      p_operator_id: opVar2.id,
      p_client_id: variableClient.id,
      p_shift_code: "S1",
      p_log_date: yesterdayIST,
      p_end_date: yesterdayIST,
      p_start_datetime: `${yesterdayIST}T15:00:00+05:30`,
      p_end_datetime: `${yesterdayIST}T20:00:00+05:30`,
      p_start_meter: 305,
      p_end_meter: 310,
      p_start_time: "03:00 PM",
      p_end_time: "08:00 PM",
      p_idempotency_key: `split_2_${Date.now()}`,
    });
    assert(!split2Err && split2?.success, "Split shift 2 (5h) submitted successfully", split2Err?.message);

    // Query machine_hour_log_effective to verify SQL window function results
    const { data: effectiveRows, error: effErr } = await supabase
      .from("machine_hour_log_effective")
      .select("id, start_datetime, running_hours, normal_working_hours, overtime_hours, ot_basis")
      .eq("machine_id", machineVar2.id)
      .eq("log_date", yesterdayIST)
      .order("start_datetime", { ascending: true });

    assert(!effErr && effectiveRows && effectiveRows.length === 2, "Queried machine_hour_log_effective view", effErr?.message);
    if (effectiveRows && effectiveRows.length === 2) {
      const row1 = effectiveRows[0];
      const row2 = effectiveRows[1];

      assert(Number(row1.running_hours) === 5 && Number(row1.normal_working_hours) === 5 && Number(row1.overtime_hours) === 0,
        `Shift 1 OT: regular=${row1.normal_working_hours}h, OT=${row1.overtime_hours}h (Expected 5h reg, 0h OT)`);

      assert(Number(row2.running_hours) === 5 && Number(row2.normal_working_hours) === 3 && Number(row2.overtime_hours) === 2,
        `Shift 2 OT: regular=${row2.normal_working_hours}h, OT=${row2.overtime_hours}h (Expected 3h reg, 2h OT)`);
    }

    // =========================================================================
    // TEST 5: Overnight Shift Crossing Midnight
    // =========================================================================
    console.log("\n--- TEST 5: Overnight Shift Crossing Midnight ---");
    const { data: machineOvernight, error: moErr } = await supabase
      .from("machines")
      .insert({
        machine_id: `M-ON-${Date.now().toString().slice(-4)}`,
        machine_name: "Overnight Test Machine",
        serial_number: `SN-ON-${Date.now().toString().slice(-6)}`,
        client_id: variableClient.id,
        status: "available",
        health_status: "active",
        hour_meter: 400,
      })
      .select()
      .single();
    if (machineOvernight) {
      createdMachineIds.push(machineOvernight.id);
      await assignOperator(machineOvernight.id, opOvernight, "S3", "20:00:00", "04:00:00");
    }

    const { data: onLog, error: onErr } = await supabase.rpc("submit_operator_hour_log_atomic", {
      p_machine_id: machineOvernight.id,
      p_operator_id: opOvernight.id,
      p_client_id: variableClient.id,
      p_shift_code: "S3",
      p_log_date: twoDaysAgoIST,
      p_end_date: yesterdayIST,
      p_start_datetime: `${twoDaysAgoIST}T20:00:00+05:30`,
      p_end_datetime: `${yesterdayIST}T04:00:00+05:30`,
      p_start_meter: 400,
      p_end_meter: 408,
      p_start_time: "08:00 PM",
      p_end_time: "04:00 AM",
      p_idempotency_key: `overnight_${Date.now()}`,
    });
    assert(!onErr && onLog?.success, "Overnight shift (20:00 - 04:00) submitted successfully", onErr?.message);

    // =========================================================================
    // TEST 6 & 7: Full-Day Standby Entry & Review Flagging & Meter Match Guard
    // =========================================================================
    console.log("\n--- TEST 6 & 7: Full-Day Standby Entry & Review Flagging ---");
    const { data: machineStandby, error: msErr } = await supabase
      .from("machines")
      .insert({
        machine_id: `M-SBY-${Date.now().toString().slice(-4)}`,
        machine_name: "Standby Test Machine",
        serial_number: `SN-SBY-${Date.now().toString().slice(-6)}`,
        client_id: variableClient.id,
        status: "available",
        health_status: "active",
        hour_meter: 500,
      })
      .select()
      .single();
    if (machineStandby) {
      createdMachineIds.push(machineStandby.id);
      await assignOperator(machineStandby.id, opStandby, "S1", "06:00:00", "14:00:00");
    }

    // Sub-test 7: Standby with meter advance -> MUST BE REJECTED
    const { data: sbyBad, error: sbyBadErr } = await supabase.rpc("submit_operator_hour_log_atomic", {
      p_machine_id: machineStandby.id,
      p_operator_id: opStandby.id,
      p_client_id: variableClient.id,
      p_log_date: yesterdayIST,
      p_is_standby: true,
      p_standby_reason: "weather_heavy_rain",
      p_start_meter: 500,
      p_end_meter: 505, // INVALID: meters must be identical
      p_idempotency_key: `sby_bad_${Date.now()}`,
    });
    const isSbyBadRejected = !!sbyBadErr || (sbyBad && !sbyBad.success);
    assert(isSbyBadRejected, "Standby with end_meter > start_meter was correctly REJECTED (23514 / check constraint)");

    // Sub-test 6: Valid Standby -> MUST SUCCEED and be flagged for review
    const { data: sbyGood, error: sbyGoodErr } = await supabase.rpc("submit_operator_hour_log_atomic", {
      p_machine_id: machineStandby.id,
      p_operator_id: opStandby.id,
      p_client_id: variableClient.id,
      p_log_date: yesterdayIST,
      p_is_standby: true,
      p_standby_reason: "weather_heavy_rain",
      p_start_meter: 500,
      p_end_meter: 500,
      p_remarks: "[Standby: weather_heavy_rain]",
      p_idempotency_key: `sby_good_${Date.now()}`,
    });
    assert(!sbyGoodErr && sbyGood?.success, "Valid standby log submitted successfully", sbyGoodErr?.message);

    // Verify machine_log_reviews table has record for this log
    const sbyLogId = sbyGood?.log_id;
    assert(!!sbyLogId, `Standby log ID generated: ${sbyLogId}`);

    const { data: revRecord, error: revErr } = await supabase
      .from("machine_log_reviews")
      .select("*")
      .eq("log_id", sbyLogId)
      .maybeSingle();

    assert(!revErr && !!revRecord && revRecord.status === "flagged",
      "machine_log_reviews entry created with status = 'flagged'", revErr?.message);

    // Verify machine_hour_log_effective shows is_standby = true and review_status = 'flagged'
    const { data: effSby, error: effSbyErr } = await supabase
      .from("machine_hour_log_effective")
      .select("is_standby, review_status, running_hours")
      .eq("id", sbyLogId)
      .maybeSingle();

    assert(!effSbyErr && effSby?.is_standby === true && effSby?.review_status === "flagged" && Number(effSby?.running_hours) === 0,
      "machine_hour_log_effective reflects standby=true, review_status='flagged', running_hours=0", effSbyErr?.message);

    // =========================================================================
    // TEST 8: Standby + Operational Mutual Exclusivity Rejection
    // =========================================================================
    console.log("\n--- TEST 8: Standby + Operational Mutual Exclusivity ---");
    // Attempt to log an operational shift on machineStandby on yesterdayIST (which has standby)
    const { data: opAfterSby, error: opAfterSbyErr } = await supabase.rpc("submit_operator_hour_log_atomic", {
      p_machine_id: machineStandby.id,
      p_operator_id: opStandby.id,
      p_client_id: variableClient.id,
      p_shift_code: "S1",
      p_log_date: yesterdayIST,
      p_start_datetime: `${yesterdayIST}T08:00:00+05:30`,
      p_end_datetime: `${yesterdayIST}T16:00:00+05:30`,
      p_start_meter: 500,
      p_end_meter: 508,
      p_start_time: "08:00 AM",
      p_end_time: "04:00 PM",
      p_idempotency_key: `op_after_sby_${Date.now()}`,
    });
    const isOpAfterSbyRejected = !!opAfterSbyErr || (opAfterSby && !opAfterSby.success);
    assert(isOpAfterSbyRejected, "Operational log on machine with standby log on same date was correctly REJECTED", opAfterSbyErr?.message);

    // =========================================================================
    // TEST 9: Mechanical Plausibility Rejection (> 30 min drift)
    // =========================================================================
    console.log("\n--- TEST 9: Mechanical Plausibility Rejection ---");
    // Duration: 2 hours (120 min), Meter run: 4.0 hours (240 min)
    // Drift: 240 - 120 = 120 min (> 30 min tolerance) -> MUST BE REJECTED with 23514
    const { data: mechBad, error: mechBadErr } = await supabase.rpc("submit_operator_hour_log_atomic", {
      p_machine_id: machineVar1.id,
      p_operator_id: opVar1.id,
      p_client_id: variableClient.id,
      p_shift_code: "S3",
      p_log_date: todayIST,
      p_end_date: todayIST,
      p_start_datetime: `${todayIST}T08:00:00+05:30`,
      p_end_datetime: `${todayIST}T10:00:00+05:30`, // 2 hours duration
      p_start_meter: 208,
      p_end_meter: 212, // 4 hours mechanical run! (120 min drift)
      p_start_time: "08:00 AM",
      p_end_time: "10:00 AM",
      p_idempotency_key: `mech_bad_${Date.now()}`,
    });
    const isMechBadRejected = !!mechBadErr || (mechBad && !mechBad.success);
    assert(isMechBadRejected, "Mechanical run time exceeding duration by > 30 min was correctly REJECTED by trigger invariant", mechBadErr?.message);

    // =========================================================================
    // TEST 10 & 11: Decoupled Supervisor Review & Rejection Pay Exclusion
    // =========================================================================
    console.log("\n--- TEST 10 & 11: Supervisor Review Flow & Immutability ---");
    // 10. Approve standby log via review_machine_log RPC
    const { data: appRes, error: appErr } = await supabase.rpc("review_machine_log", {
      p_log_id: sbyLogId,
      p_status: "approved",
      p_notes: "Heavy rain confirmed with site manager.",
      p_reviewer_id: testSupervisor.id,
    });
    assert(!appErr && appRes?.success, "Supervisor approved standby log via review_machine_log RPC", appErr?.message);

    // Check review record
    const { data: revAfterApp } = await supabase
      .from("machine_log_reviews")
      .select("status, review_notes")
      .eq("log_id", sbyLogId)
      .single();
    assert(revAfterApp?.status === "approved", "Review outcome updated to 'approved' in machine_log_reviews table");

    // 11. Reject varLog1 via review_machine_log RPC
    const varLog1Id = varLog1?.log_id;
    assert(!!varLog1Id, `Variable log 1 ID exists: ${varLog1Id}`);

    const { data: rejRes, error: rejErr } = await supabase.rpc("review_machine_log", {
      p_log_id: varLog1Id,
      p_status: "rejected",
      p_notes: "Operator recorded incorrect timings.",
      p_reviewer_id: testSupervisor.id,
    });
    assert(!rejErr && rejRes?.success, "Supervisor rejected log via review_machine_log RPC", rejErr?.message);

    // Check machine_hour_log_effective: rejected log must have is_payable = false
    const { data: effRej, error: effRejErr } = await supabase
      .from("machine_hour_log_effective")
      .select("is_payable, running_hours, normal_working_hours, overtime_hours, review_status")
      .eq("id", varLog1Id)
      .single();

    assert(!effRejErr && effRej?.is_payable === false && effRej?.review_status === "rejected",
      `Rejected log excluded from effective payable hours (is_payable=${effRej?.is_payable}, review_status=${effRej?.review_status})`, effRejErr?.message);

    // Verify machine_hour_logs row was NOT directly modified (Immutability check)
    const { data: rawLog } = await supabase
      .from("machine_hour_logs")
      .select("id, running_hours")
      .eq("id", varLog1Id)
      .single();
    assert(Number(rawLog?.running_hours) === 4, "Underlying machine_hour_logs record remains immutable (running_hours=4)");

    // =========================================================================
    // TEST 12: 7-Day Retrospective Window Enforcement
    // =========================================================================
    console.log("\n--- TEST 12: 7-Day Retrospective Window Enforcement ---");
    // Attempt log on eightDaysAgoIST -> MUST BE REJECTED by trigger
    const { data: retroBad, error: retroBadErr } = await supabase.rpc("submit_operator_hour_log_atomic", {
      p_machine_id: machineVar1.id,
      p_operator_id: opVar1.id,
      p_client_id: variableClient.id,
      p_shift_code: "S1",
      p_log_date: eightDaysAgoIST,
      p_end_date: eightDaysAgoIST,
      p_start_datetime: `${eightDaysAgoIST}T08:00:00+05:30`,
      p_end_datetime: `${eightDaysAgoIST}T16:00:00+05:30`,
      p_start_meter: 200,
      p_end_meter: 208,
      p_start_time: "08:00 AM",
      p_end_time: "04:00 PM",
      p_idempotency_key: `retro_bad_${Date.now()}`,
    });
    const isRetroBadRejected = !!retroBadErr || (retroBad && !retroBad.success);
    assert(isRetroBadRejected, `Log on date ${eightDaysAgoIST} (> 7 days old) was correctly REJECTED by retrospective window constraint`, retroBadErr?.message);

  } catch (err) {
    console.error("Unhandled error during test suite:", err);
    failed++;
  } finally {
    // Cleanup temporary machines and clients
    console.log("\n--- CLEANUP ---");
    for (const aId of createdAssignmentIds) {
      await supabase.from("operator_machine_assignments").delete().eq("id", aId);
    }
    for (const mId of createdMachineIds) {
      await supabase.from("machine_hour_logs").delete().eq("machine_id", mId);
      await supabase.from("machines").delete().eq("id", mId);
    }
    for (const cId of createdClientIds) {
      await supabase.from("clients").delete().eq("id", cId);
    }
    console.log(`Cleaned up ${createdAssignmentIds.length} assignments, ${createdMachineIds.length} test machines, and ${createdClientIds.length} test clients.`);
  }

  console.log("\n=================================================================");
  console.log(`📊 TEST SUITE SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log("=================================================================\n");

  if (failed > 0) {
    process.exit(1);
  }
}

runTestSuite();
