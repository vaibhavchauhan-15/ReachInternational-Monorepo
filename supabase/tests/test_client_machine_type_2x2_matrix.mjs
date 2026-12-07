/**
 * Reach International — 2x2 Client Machine Type × Shift Type Verification Suite
 *
 * Tests all 4 scenarios on the live Development database (vlmxciuogczumumrwyot):
 *   1. Fixed Machine + Fixed Shift:
 *      - Only assigned machine(s) & assigned shift(s) allowed for operators
 *      - Unassigned client rented machine REJECTED (FORBIDDEN_FIXED_MACHINE_SCOPE)
 *      - Unassigned fixed shift REJECTED (FORBIDDEN_FIXED_SHIFT_OVERRIDE)
 *      - Direct insert bypass blocked by trg_enforce_operator_client_matrix
 *   2. Variable Machine + Fixed Shift:
 *      - Any operational rented machine of assigned client ALLOWED
 *      - Fixed shift remains locked to supervisor-assigned shift (unassigned shift REJECTED)
 *      - External client machine REJECTED (FORBIDDEN_VARIABLE_MACHINE_SCOPE)
 *   3. Fixed Machine + Variable Shift:
 *      - Only assigned machine(s) allowed; operator enters custom start/end times (shift_code = NULL)
 *      - Unassigned rented machine of same client REJECTED
 *   4. Variable Machine + Variable Shift:
 *      - Any operational rented machine of assigned client ALLOWED + custom start/end times
 *   5. Assisted Override & RPC Read Optimization:
 *      - Supervisor/Admin assisted override continues working cleanly across modes
 *      - get_client_detail_overview(p_client_id), get_clients_directory_summary(), and set_client_operating_model()
 */

import fs from "fs";
import path from "path";
import crypto from "crypto";
import { fileURLToPath, pathToFileURL } from "url";
import {
  deleteEphemeralClients,
  deleteEphemeralMachines,
  deleteEphemeralUsersByIds,
  sweepStaleTestUsersByEmailPrefixes,
} from "../../scripts/lib/dev-test-cleanup.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function loadEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, "utf-8");
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const idx = trimmed.indexOf("=");
    if (idx === -1) continue;
    const key = trimmed.slice(0, idx).trim();
    let val = trimmed.slice(idx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

loadEnv(path.resolve(__dirname, "../../.env.local"));
loadEnv(path.resolve(__dirname, "../../apps/web/.env.local"));

const supabasePkgPath = path.resolve(__dirname, "../../node_modules/@supabase/supabase-js/dist/index.mjs");
const { createClient } = await import(pathToFileURL(supabasePkgPath).href);

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SECRET_KEY;

if (!supabaseUrl || !serviceRoleKey) {
  console.error("❌ Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SECRET_KEY");
  process.exit(1);
}

// Strict Dev Isolation Guard
if (!supabaseUrl.includes("vlmxciuogczumumrwyot") || supabaseUrl.includes("dhbbgfzbyatzvqafnsqp")) {
  console.error("❌ ABORT: Test must only execute against Development DB (vlmxciuogczumumrwyot).");
  process.exit(1);
}

const adminClient = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

function getISTDateString(daysOffset = 0) {
  const now = new Date();
  const istMs = now.getTime() + 5.5 * 3600 * 1000 + daysOffset * 86400 * 1000;
  return new Date(istMs).toISOString().slice(0, 10);
}

let passed = 0;
let failed = 0;

function pass(msg) {
  passed++;
  console.log(`✅ PASS: ${msg}`);
}

function fail(msg, detail) {
  failed++;
  console.error(`❌ FAIL: ${msg}`, detail ? `-> ${detail}` : "");
}

function assert(cond, msg, detail) {
  if (cond) pass(msg);
  else fail(msg, detail);
}

const cleanup = {
  logIds: [],
  omaIds: [],
  coaIds: [],
  machineIds: [],
  clientIds: [],
  userIds: [],
};

async function createTestClient(tag, shiftType, machineType) {
  const uid = crypto.randomUUID().slice(0, 6).toUpperCase();
  const { data, error } = await adminClient
    .from("clients")
    .insert({
      code: `T2X2-${uid}`,
      company_name: `Test 2x2 ${tag} ${uid}`,
      contact_person: "Test QA",
      phone: "9999900000",
      street: "QA Yard",
      city: "Mumbai",
      district: "Mumbai",
      state: "Maharashtra",
      pincode: "400001",
      shift_type: shiftType,
      machine_type: machineType,
      status: "active",
    })
    .select("id, code, company_name, shift_type, machine_type")
    .single();
  if (error) throw new Error(`Create client failed (${tag}): ${error.message}`);
  cleanup.clientIds.push(data.id);

  if (shiftType === "fixed") {
    const { error: scErr } = await adminClient.from("client_shift_codes").insert([
      {
        client_id: data.id,
        code: "A",
        name: "Shift A",
        start_time: "06:00:00",
        end_time: "14:00:00",
        scheduled_minutes: 480,
        normal_minutes: 480,
        crosses_midnight: false,
        display_order: 1,
        is_active: true,
      },
      {
        client_id: data.id,
        code: "B",
        name: "Shift B",
        start_time: "14:00:00",
        end_time: "22:00:00",
        scheduled_minutes: 480,
        normal_minutes: 480,
        crosses_midnight: false,
        display_order: 2,
        is_active: true,
      },
    ]);
    if (scErr) throw new Error(`Create shift codes failed: ${scErr.message}`);
  }
  return data;
}

async function createTestMachine(label, clientId, hmr = 100) {
  const uid = crypto.randomUUID().slice(0, 6).toUpperCase();
  const { data, error } = await adminClient
    .from("machines")
    .insert({
      machine_id: `QA-${label}-${uid}`,
      machine_name: `QA Crane ${label} ${uid}`,
      model: "GJJ-SC200",
      serial_number: `SN-${uid}`,
      status: "rented",
      health_status: "active",
      client_id: clientId,
      hour_meter: hmr,
    })
    .select("id, machine_id, client_id, status, hour_meter")
    .single();
  if (error) throw new Error(`Create machine failed (${label}): ${error.message}`);
  cleanup.machineIds.push(data.id);
  return data;
}

try {
  console.log("=================================================================");
  console.log("🚀 TESTING 2×2 CLIENT OPERATING MODEL (MACHINE × SHIFT MATRIX)");
  console.log("=================================================================");

  const yesterday = getISTDateString(-1);
  const twoDaysAgo = getISTDateString(-2);

  // Locate 4 idle active operators (no active OMA, no active COA, no logs on yesterday/twoDaysAgo)
  const { data: allOps, error: opErr } = await adminClient
    .from("users")
    .select("id, full_name")
    .eq("role", "operator")
    .eq("status", "active")
    .limit(1000);
  if (opErr) throw opErr;

  const { data: activeOmas } = await adminClient
    .from("operator_machine_assignments")
    .select("operator_id")
    .eq("is_active", true);
  const { data: activeCoas } = await adminClient
    .from("client_operator_assignments")
    .select("operator_id")
    .eq("is_active", true);
  const busyOpIds = new Set([
    ...(activeOmas || []).map((r) => r.operator_id),
    ...(activeCoas || []).map((r) => r.operator_id),
  ]);
  const cleanOps = (allOps || []).filter((o) => !busyOpIds.has(o.id)).slice(0, 4);

  // Provision ephemeral isolated operators if fewer than 4 idle operators exist in Dev DB
  while (cleanOps.length < 4) {
    const uid = crypto.randomUUID().slice(0, 6).toLowerCase();
    const email = `qa-2x2-op-${uid}@reachinternational.test`;
    const phone = `98${Math.floor(10000000 + Math.random() * 89999999)}`;
    const fullName = `QA 2x2 Operator ${cleanOps.length + 1} ${uid}`;
    const { data: createdAuth, error: authErr } = await adminClient.auth.admin.createUser({
      email,
      password: `Qa2x2!${uid}Pass`,
      email_confirm: true,
      user_metadata: {
        full_name: fullName,
        role: "operator",
        phone,
        city: "Mumbai",
        district: "Mumbai",
        state: "Maharashtra",
      },
    });
    if (authErr || !createdAuth?.user?.id) {
      throw new Error(`Provision ephemeral test operator failed: ${authErr?.message}`);
    }
    const opId = createdAuth.user.id;
    cleanup.userIds.push(opId);

    const { error: upsertErr } = await adminClient
      .from("users")
      .update({ status: "active" })
      .eq("id", opId);
    if (upsertErr) {
      throw new Error(`Activate ephemeral test operator failed: ${upsertErr.message}`);
    }
    cleanOps.push({ id: opId, full_name: fullName });
  }

  assert(cleanOps.length >= 4, `Provisioned/located ${cleanOps.length} isolated clean operators`);
  const [opFF, opVF, opFV, opVV] = cleanOps;

  const { data: adminUser } = await adminClient
    .from("users")
    .select("id, full_name, role")
    .in("role", ["super_admin", "admin"])
    .eq("status", "active")
    .limit(1)
    .single();
  assert(Boolean(adminUser?.id), `Found active admin actor: ${adminUser?.full_name}`);

  // Create 4 quadrant clients + 2 rented machines each
  const cFF = await createTestClient("FF", "fixed", "fixed");
  const cVF = await createTestClient("VF", "fixed", "variable");
  const cFV = await createTestClient("FV", "variable", "fixed");
  const cVV = await createTestClient("VV", "variable", "variable");

  const [mFF1, mFF2] = [await createTestMachine("FF1", cFF.id), await createTestMachine("FF2", cFF.id)];
  const [mVF1, mVF2] = [await createTestMachine("VF1", cVF.id), await createTestMachine("VF2", cVF.id)];
  const [mFV1, mFV2] = [await createTestMachine("FV1", cFV.id), await createTestMachine("FV2", cFV.id)];
  const [mVV1, mVV2] = [await createTestMachine("VV1", cVV.id), await createTestMachine("VV2", cVV.id)];

  pass("Provisioned all 4 quadrant clients and 8 rented test machines");

  // Helper to assign OMA cleanly
  async function assignOma(machineId, operatorId, shiftCode, start = "06:00:00", end = "14:00:00") {
    const { data, error } = await adminClient
      .from("operator_machine_assignments")
      .insert({
        machine_id: machineId,
        operator_id: operatorId,
        shift_code: shiftCode,
        shift_start_time: start,
        shift_end_time: end,
        valid_from: twoDaysAgo,
        is_active: true,
        assigned_by: adminUser.id,
      })
      .select("id")
      .single();
    if (error) throw new Error(`OMA insert failed: ${error.message}`);
    cleanup.omaIds.push(data.id);
    return data.id;
  }

  // Assign operators:
  // - Q1 (FF): OMA on mFF1 Shift A ONLY
  await assignOma(mFF1.id, opFF.id, "A");
  // - Q2 (VF): Client operator assignment on cVF Shift A (via assign_client_operator_atomic) + verify
  const { data: coaVfRes, error: coaVfErr } = await adminClient.rpc("assign_client_operator_atomic", {
    p_client_id: cVF.id,
    p_operator_id: opVF.id,
    p_shift_code: "A",
    p_assigned_by: adminUser.id,
  });
  assert(!coaVfErr && coaVfRes?.success && coaVfRes?.shift_code === "A", "Q2 COA assigned with fixed shift A");
  if (coaVfRes?.id) cleanup.coaIds.push(coaVfRes.id);

  // - Q3 (FV): OMA on mFV1 with shift_code = NULL
  await assignOma(mFV1.id, opFV.id, null, "08:00:00", "16:00:00");
  // - Q4 (VV): Client operator assignment on cVV (variable shift -> shift_code = NULL)
  const { data: coaVvRes, error: coaVvErr } = await adminClient.rpc("assign_client_operator_atomic", {
    p_client_id: cVV.id,
    p_operator_id: opVV.id,
    p_shift_code: "A",
    p_assigned_by: adminUser.id,
  });
  assert(!coaVvErr && coaVvRes?.success && coaVvRes?.shift_code === null, "Q4 COA normalized shift_code to null on variable shift");
  if (coaVvRes?.id) cleanup.coaIds.push(coaVvRes.id);

  // --- TEST 0: Overview & Summary RPCs ---
  const { data: overviewFF } = await adminClient.rpc("get_client_detail_overview", { p_client_id: cFF.id });
  assert(
    overviewFF?.client?.machine_type === "fixed" &&
      overviewFF?.client?.shift_type === "fixed" &&
      overviewFF?.counts?.machine_count === 2,
    "get_client_detail_overview returns accurate operating model & machine_count=2 in 1 call"
  );

  const { data: summaryData } = await adminClient.rpc("get_clients_directory_summary");
  assert(
    Number(summaryData?.quadrant_counts?.fixed_fixed || 0) >= 1 &&
      Number(summaryData?.quadrant_counts?.variable_machine_fixed_shift || 0) >= 1 &&
      Number(summaryData?.quadrant_counts?.fixed_machine_variable_shift || 0) >= 1 &&
      Number(summaryData?.quadrant_counts?.variable_variable || 0) >= 1,
    "get_clients_directory_summary reports all 4 operating model quadrant counts"
  );

  // --- TEST 1: Quadrant 1 (Fixed Machine + Fixed Shift) ---
  console.log("\n--- TEST 1: Fixed Machine + Fixed Shift ---");
  const { data: ctxFF } = await adminClient.rpc("_get_operator_entry_context_impl", {
    p_operator_id: opFF.id,
    p_target_date: yesterday,
  });
  assert(
    ctxFF?.client_machine_type === "fixed" &&
      ctxFF?.client_shift_type === "fixed" &&
      (ctxFF?.site_machines || []).length === 1 &&
      ctxFF?.site_machines?.[0]?.id === mFF1.id &&
      JSON.stringify(ctxFF?.assigned_shift_codes) === JSON.stringify(["A"]),
    "Q1 context strictly scopes operator to ONLY mFF1 and shift ['A']"
  );

  const { data: ffOk, error: ffOkErr } = await adminClient.rpc("submit_operator_hour_log_atomic", {
    p_machine_id: mFF1.id,
    p_operator_id: opFF.id,
    p_client_id: cFF.id,
    p_shift_code: "A",
    p_log_date: yesterday,
    p_start_meter: 100,
    p_end_meter: 106,
    p_start_time: "06:00 AM",
    p_end_time: "02:00 PM",
    p_entered_by: opFF.id,
  });
  assert(!ffOkErr && ffOk?.success && ffOk?.shift_code === "A", "Q1 logging on assigned mFF1 + assigned Shift A SUCCEEDED");
  if (ffOk?.id) cleanup.logIds.push(ffOk.id);

  // Reject Q1 wrong fixed shift (B)
  const { error: ffWrongShiftErr } = await adminClient.rpc("submit_operator_hour_log_atomic", {
    p_machine_id: mFF1.id,
    p_operator_id: opFF.id,
    p_client_id: cFF.id,
    p_shift_code: "B",
    p_log_date: twoDaysAgo,
    p_start_meter: 94,
    p_end_meter: 99,
    p_start_time: "02:00 PM",
    p_end_time: "10:00 PM",
    p_entered_by: opFF.id,
  });
  assert(
    Boolean(ffWrongShiftErr && (ffWrongShiftErr.details?.includes("FORBIDDEN_FIXED_SHIFT_OVERRIDE") || ffWrongShiftErr.message?.includes("cannot change shift"))),
    "Q1 logging on unassigned Shift B was REJECTED"
  );

  // Reject Q1 wrong machine on SAME client (mFF2)
  const { error: ffWrongMachineErr } = await adminClient.rpc("submit_operator_hour_log_atomic", {
    p_machine_id: mFF2.id,
    p_operator_id: opFF.id,
    p_client_id: cFF.id,
    p_shift_code: "A",
    p_log_date: twoDaysAgo,
    p_start_meter: 100,
    p_end_meter: 104,
    p_start_time: "06:00 AM",
    p_end_time: "02:00 PM",
    p_entered_by: opFF.id,
  });
  assert(
    Boolean(ffWrongMachineErr && (ffWrongMachineErr.details?.includes("FORBIDDEN_FIXED_MACHINE_SCOPE") || ffWrongMachineErr.message?.includes("Fixed-machine"))),
    "Q1 logging on unassigned rented machine mFF2 of same client was REJECTED"
  );

  // Direct table INSERT trigger defense check (bypassing RPC)
  const { error: ffTriggerErr } = await adminClient.from("machine_hour_logs").insert({
    machine_id: mFF2.id,
    operator_id: opFF.id,
    client_id: cFF.id,
    log_date: twoDaysAgo,
    start_meter: 100,
    end_meter: 102,
    start_time: "06:00:00",
    end_time: "14:00:00",
    shift_code: "A",
    entry_source: "operator",
    entered_by: opFF.id,
    idempotency_key: `trg_test_${crypto.randomUUID()}`,
  });
  assert(
    Boolean(ffTriggerErr && ffTriggerErr.message?.includes("Fixed-machine")),
    "Q1 direct table INSERT bypassing RPC blocked by trg_enforce_operator_client_matrix"
  );

  // --- TEST 2: Quadrant 2 (Variable Machine + Fixed Shift) ---
  console.log("\n--- TEST 2: Variable Machine + Fixed Shift ---");
  const { data: ctxVF } = await adminClient.rpc("_get_operator_entry_context_impl", {
    p_operator_id: opVF.id,
    p_target_date: yesterday,
  });
  const vfSiteIds = new Set((ctxVF?.site_machines || []).map((m) => m.id));
  assert(
    ctxVF?.client_machine_type === "variable" &&
      ctxVF?.client_shift_type === "fixed" &&
      vfSiteIds.has(mVF1.id) &&
      vfSiteIds.has(mVF2.id) &&
      JSON.stringify(ctxVF?.assigned_shift_codes) === JSON.stringify(["A"]),
    "Q2 context exposes ALL client rented machines (mVF1 & mVF2) while keeping assigned shift ['A']"
  );

  // Log on second client machine mVF2 with assigned shift A -> ALLOWED
  const { data: vfOk, error: vfOkErr } = await adminClient.rpc("submit_operator_hour_log_atomic", {
    p_machine_id: mVF2.id,
    p_operator_id: opVF.id,
    p_client_id: cVF.id,
    p_shift_code: "A",
    p_log_date: yesterday,
    p_start_meter: 100,
    p_end_meter: 107,
    p_start_time: "06:00 AM",
    p_end_time: "02:00 PM",
    p_entered_by: opVF.id,
  });
  assert(
    !vfOkErr && vfOk?.success && vfOk?.shift_code === "A",
    "Q2 logging on client fleet mVF2 + assigned Shift A SUCCEEDED",
    vfOkErr?.message || JSON.stringify(vfOk)
  );
  if (vfOk?.id) cleanup.logIds.push(vfOk.id);

  // Attempt unassigned shift B on Q2 machine -> REJECTED
  const { error: vfWrongShiftErr } = await adminClient.rpc("submit_operator_hour_log_atomic", {
    p_machine_id: mVF1.id,
    p_operator_id: opVF.id,
    p_client_id: cVF.id,
    p_shift_code: "B",
    p_log_date: twoDaysAgo,
    p_start_meter: 100,
    p_end_meter: 105,
    p_start_time: "02:00 PM",
    p_end_time: "10:00 PM",
    p_entered_by: opVF.id,
  });
  assert(
    Boolean(vfWrongShiftErr && (vfWrongShiftErr.details?.includes("FORBIDDEN_FIXED_SHIFT_OVERRIDE") || vfWrongShiftErr.message?.includes("cannot change shift"))),
    "Q2 attempt to switch to unassigned Shift B was REJECTED"
  );

  // Attempt cross-client machine mVV1 -> REJECTED
  const { error: vfCrossClientErr } = await adminClient.rpc("submit_operator_hour_log_atomic", {
    p_machine_id: mVV1.id,
    p_operator_id: opVF.id,
    p_client_id: cVV.id,
    p_shift_code: null,
    p_log_date: twoDaysAgo,
    p_start_meter: 100,
    p_end_meter: 105,
    p_start_time: "08:00 AM",
    p_end_time: "01:00 PM",
    p_entered_by: opVF.id,
  });
  assert(Boolean(vfCrossClientErr), "Q2 operator blocked from logging another client's equipment (mVV1)");

  // --- TEST 3: Quadrant 3 (Fixed Machine + Variable Shift) ---
  console.log("\n--- TEST 3: Fixed Machine + Variable Shift ---");
  const { data: ctxFV } = await adminClient.rpc("_get_operator_entry_context_impl", {
    p_operator_id: opFV.id,
    p_target_date: yesterday,
  });
  assert(
    ctxFV?.client_machine_type === "fixed" &&
      ctxFV?.client_shift_type === "variable" &&
      (ctxFV?.site_machines || []).length === 1 &&
      ctxFV?.site_machines?.[0]?.id === mFV1.id,
    "Q3 context locks equipment strictly to mFV1 with variable shift timing"
  );

  const { data: fvOk, error: fvOkErr } = await adminClient.rpc("submit_operator_hour_log_atomic", {
    p_machine_id: mFV1.id,
    p_operator_id: opFV.id,
    p_client_id: cFV.id,
    p_shift_code: null,
    p_log_date: yesterday,
    p_start_meter: 100,
    p_end_meter: 104,
    p_start_time: "09:15 AM",
    p_end_time: "01:45 PM",
    p_entered_by: opFV.id,
  });
  assert(
    !fvOkErr && fvOk?.success && fvOk?.shift_code === null && fvOk?.ot_basis === "daily",
    "Q3 logging custom shift time (09:15 AM - 01:45 PM) on assigned mFV1 SUCCEEDED"
  );
  if (fvOk?.id) cleanup.logIds.push(fvOk.id);

  // Reject Q3 unassigned same-client machine mFV2
  const { error: fvWrongMachineErr } = await adminClient.rpc("submit_operator_hour_log_atomic", {
    p_machine_id: mFV2.id,
    p_operator_id: opFV.id,
    p_client_id: cFV.id,
    p_shift_code: null,
    p_log_date: twoDaysAgo,
    p_start_meter: 100,
    p_end_meter: 104,
    p_start_time: "08:00 AM",
    p_end_time: "12:30 PM",
    p_entered_by: opFV.id,
  });
  assert(
    Boolean(fvWrongMachineErr && (fvWrongMachineErr.details?.includes("FORBIDDEN_FIXED_MACHINE_SCOPE") || fvWrongMachineErr.message?.includes("Fixed-machine"))),
    "Q3 unassigned same-client machine mFV2 was REJECTED"
  );

  // --- TEST 4: Quadrant 4 (Variable Machine + Variable Shift) ---
  console.log("\n--- TEST 4: Variable Machine + Variable Shift ---");
  const { data: ctxVV } = await adminClient.rpc("_get_operator_entry_context_impl", {
    p_operator_id: opVV.id,
    p_target_date: yesterday,
  });
  const vvSiteIds = new Set((ctxVV?.site_machines || []).map((m) => m.id));
  assert(
    ctxVV?.client_machine_type === "variable" &&
      ctxVV?.client_shift_type === "variable" &&
      vvSiteIds.has(mVV1.id) &&
      vvSiteIds.has(mVV2.id),
    "Q4 context allows both client rented machines (mVV1 & mVV2) + custom shift hours"
  );

  const { data: vv1Ok, error: vv1Err } = await adminClient.rpc("submit_operator_hour_log_atomic", {
    p_machine_id: mVV1.id,
    p_operator_id: opVV.id,
    p_client_id: cVV.id,
    p_shift_code: null,
    p_log_date: yesterday,
    p_start_meter: 100,
    p_end_meter: 104,
    p_start_time: "07:30 AM",
    p_end_time: "12:00 PM",
    p_entered_by: opVV.id,
  });
  assert(!vv1Err && vv1Ok?.success && vv1Ok?.shift_code === null, "Q4 machine mVV1 custom shift log SUCCEEDED");
  if (vv1Ok?.id) cleanup.logIds.push(vv1Ok.id);

  const { data: vv2Ok, error: vv2Err } = await adminClient.rpc("submit_operator_hour_log_atomic", {
    p_machine_id: mVV2.id,
    p_operator_id: opVV.id,
    p_client_id: cVV.id,
    p_shift_code: null,
    p_log_date: yesterday,
    p_start_meter: 100,
    p_end_meter: 103.5,
    p_start_time: "01:30 PM",
    p_end_time: "05:30 PM",
    p_entered_by: opVV.id,
  });
  assert(!vv2Err && vv2Ok?.success && vv2Ok?.shift_code === null, "Q4 machine mVV2 non-overlapping custom shift log SUCCEEDED");
  if (vv2Ok?.id) cleanup.logIds.push(vv2Ok.id);

  // --- TEST 5: Supervisor / Admin Assisted Override Preservation ---
  console.log("\n--- TEST 5: Assisted Entry Override Preservation ---");
  const { data: supOk, error: supErr } = await adminClient.rpc("submit_operator_hour_log_atomic", {
    p_machine_id: mFF2.id,
    p_operator_id: opFF.id,
    p_client_id: cFF.id,
    p_shift_code: "B",
    p_log_date: twoDaysAgo,
    p_start_meter: 100,
    p_end_meter: 105,
    p_start_time: "02:00 PM",
    p_end_time: "10:00 PM",
    p_entered_by: adminUser.id,
  });
  assert(
    !supErr && supOk?.success && supOk?.entry_source !== "operator" && supOk?.is_assisted_override === true,
    "Privileged admin/supervisor assisted override still permitted across unassigned machine/shift"
  );
  if (supOk?.id) cleanup.logIds.push(supOk.id);

} catch (err) {
  console.error("❌ UNEXPECTED TEST ERROR:", err);
  failed++;
} finally {
  console.log("\n--- CLEANUP ---");
  if (cleanup.logIds.length > 0) {
    await adminClient.from("audit_logs").delete().in("entity_id", cleanup.machineIds);
    await adminClient.from("machine_log_reviews").delete().in("log_id", cleanup.logIds);
    await adminClient.from("machine_hour_logs").delete().in("id", cleanup.logIds);
  }
  if (cleanup.omaIds.length > 0) {
    await adminClient.from("operator_machine_assignments").delete().in("id", cleanup.omaIds);
  }
  if (cleanup.coaIds.length > 0) {
    await adminClient.from("client_operator_assignments").delete().in("id", cleanup.coaIds);
  }
  const { data: staleMachines } = await adminClient.from("machines").select("id").like("machine_id", "Q2X2-%");
  await deleteEphemeralMachines(adminClient, [
    ...cleanup.machineIds,
    ...(staleMachines || []).map((m) => m.id),
  ]);

  const { data: staleClients } = await adminClient.from("clients").select("id").like("code", "Q2X2-%");
  await deleteEphemeralClients(adminClient, [
    ...cleanup.clientIds,
    ...(staleClients || []).map((c) => c.id),
  ]);

  await deleteEphemeralUsersByIds(adminClient, cleanup.userIds);
  await sweepStaleTestUsersByEmailPrefixes(adminClient, ["qa-2x2-op-"]);

  console.log(
    `Cleaned ${cleanup.logIds.length} logs, ${cleanup.omaIds.length} OMAs, ${cleanup.coaIds.length} COAs, ${cleanup.machineIds.length} machines, ${cleanup.clientIds.length} clients, ${cleanup.userIds.length} ephemeral users.`
  );
  console.log("\n=================================================================");
  console.log(`📊 2×2 MATRIX TEST SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log("=================================================================");
  process.exit(failed > 0 ? 1 : 0);
}
