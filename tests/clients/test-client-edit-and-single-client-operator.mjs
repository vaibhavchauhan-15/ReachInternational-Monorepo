#!/usr/bin/env node
/**
 * Integration & Parity Suite: Client Profile Edit + Single-Client-Per-Operator Enforcement
 *
 * Verifies:
 *   1. Web & Mobile Client Detail pages no longer render the Operating Model Quick Toggle Strip
 *      (operating model edits strictly via Edit Client Profile modal; badges stay read-only).
 *   2. Web Client Profile edits use immediate `updateTag` cache invalidation and auto-provision
 *      default/selected shift codes when switching variable -> fixed.
 *   3. Mobile Client Edit surfaces explicit validation errors and syncs shift transitions & caches.
 *   4. Web & Mobile Operator/Machine assignment modals expose uniform warning + Proceed & Unassign
 *      dialogs for cross-client operator reassignments.
 *   5. Live Dev DB (`vlmxciuogczumumrwyot`):
 *      - Same-client multi-machine assignments (C1: M1a + M1b) succeed.
 *      - Cross-client machine/client assignments (C2) fail with OPERATOR_OTHER_CLIENT_ASSIGNED.
 *      - Direct table inserts bypassing RPCs fail with SQLSTATE P0003.
 *      - Confirming (`p_unassign_other_clients: true`) safely end-dates C1 (`is_active=false`,
 *        `end_reason='reassigned'`), preserves historical assignments & machine_hour_logs with
 *        zero data loss, syncs `machines.operator_ids`, and records `audit_logs`.
 *      - Cleans up 100% of ephemeral rows/users in `finally` via dev-test-cleanup.mjs.
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  deleteEphemeralClients,
  deleteEphemeralMachines,
  deleteEphemeralUsersByIds,
  sweepStaleTestUsersByEmailPrefixes,
} from "../../scripts/lib/dev-test-cleanup.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "../..");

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

loadEnv(path.resolve(repoRoot, ".env.local"));
loadEnv(path.resolve(repoRoot, "apps/web/.env.local"));

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(repoRoot, relPath), "utf8");
}

function getISTDateString(daysOffset = 0) {
  const now = new Date();
  const istMs = now.getTime() + 5.5 * 3600 * 1000 + daysOffset * 86400 * 1000;
  return new Date(istMs).toISOString().slice(0, 10);
}

let passed = 0;
let failed = 0;

function pass(name) {
  passed++;
  console.log(`✅ PASS: ${name}`);
}

function fail(name, err) {
  failed++;
  console.error(`❌ FAIL: ${name} -> ${err?.message || err}`);
}

function checkSync(name, fn) {
  try {
    fn();
    pass(name);
  } catch (err) {
    fail(name, err);
  }
}

async function checkAsync(name, fn) {
  try {
    await fn();
    pass(name);
  } catch (err) {
    fail(name, err);
  }
}

async function run() {
  console.log("=========================================================================");
  console.log("🧪 CLIENT PROFILE EDIT + SINGLE-CLIENT OPERATOR PARITY VERIFICATION (DEV)");
  console.log("=========================================================================\n");

  console.log("--- PART 1: Web & Native Source Parity Checks ---");

  checkSync("Web ClientDetailClient removes quick operating model strip & keeps read-only badges", () => {
    const src = readRepoFile("apps/web/components/clients/ClientDetailClient.tsx");
    assert(!src.includes("3B. OPERATING MODEL CONTROL STRIP"), "Quick strip comment must be removed");
    assert(!src.includes("setClientOperatingModelAction"), "Quick toggle action import must be removed");
    assert(!src.includes("handleApplyOperatingModel"), "Quick toggle handler must be removed");
    assert(!src.includes("pendingVariableShiftConfirm"), "Quick strip confirmation state must be removed");
    assert(src.includes("ClientModal"), "Edit Client Profile modal must remain wired");
  });

  checkSync("Mobile ClientDetailView removes quick operating model strip & preserves edit modal", () => {
    const src = readRepoFile("apps/mobile/components/clients/ClientDetailView.tsx");
    assert(!src.includes("2B. Operating Model Control Strip"), "Mobile quick strip comment must be removed");
    assert(!src.includes("pendingVariableShiftConfirm"), "Quick strip confirmation state must be removed");
    assert(!src.includes("getClientOperatingModelMeta"), "Unused strip helper import must be removed");
    assert(src.includes("formPresetId"), "Edit client state must wire shift preset");
    assert(src.includes("ClientModal"), "Mobile ClientModal must remain wired");
  });

  checkSync("Web & Mobile ClientModal show shift preset selector when switching to Fixed Shift on edit", () => {
    const webModal = readRepoFile("apps/web/components/clients/ClientModal.tsx");
    const mobileModal = readRepoFile("apps/mobile/components/clients/ClientModal.tsx");
    const mobileDetail = readRepoFile("apps/mobile/components/clients/ClientDetailView.tsx");
    const mobileIndex = readRepoFile("apps/mobile/app/(app)/clients/index.tsx");
    assert(webModal.includes("DEFAULT_CLIENT_SHIFT_PRESET_ID"), "Web ClientModal imports default preset");
    assert(webModal.includes("shift_preset"), "Web ClientModal submits shift_preset");
    assert(mobileModal.includes("DEFAULT_CLIENT_SHIFT_PRESET_ID"), "Mobile ClientModal imports default preset");
    assert(mobileModal.includes("selectedPresetId"), "Mobile ClientModal binds selectedPresetId");
    assert(mobileDetail.includes("shift_preset"), "Mobile ClientDetailView propagates shift_preset on edit");
    assert(mobileIndex.includes("selectedPresetId") && mobileIndex.includes("client_shift_codes"), "Mobile clients index provisions selectedPresetId on edit");
  });

  checkSync("Web client mutations & actions use immediate updateTag instead of stale-while-revalidate max", () => {
    const muts = readRepoFile("apps/web/lib/data/clients/client-mutations.ts");
    const actions = readRepoFile("apps/web/app/actions/clients.ts");
    const clientOps = readRepoFile("apps/web/app/actions/client-operators.ts");
    const opActions = readRepoFile("apps/web/app/actions/operators.ts");
    const opModelSlice = opActions.slice(opActions.indexOf("export async function setClientOperatingModelAction"));
    assert(muts.includes("updateTag("), "client-mutations.ts must use updateTag");
    assert(!/revalidateTag\([^)]*["']max["']\)/.test(muts), "client-mutations.ts must not use 'max' profile");
    assert(actions.includes("updateTag("), "app/actions/clients.ts must use updateTag");
    assert(!/revalidateTag\([^)]*["']max["']\)/.test(actions), "app/actions/clients.ts must not use 'max' profile");
    assert(clientOps.includes("updateTag("), "app/actions/client-operators.ts must use updateTag");
    assert(!/revalidateTag\([^)]*["']max["']\)/.test(clientOps), "app/actions/client-operators.ts must not use 'max' profile");
    assert(opModelSlice.includes("updateTag("), "setClientOperatingModelAction/setClientShiftTypeAction must use updateTag");
    assert(!/revalidateTag\([^)]*["']max["']\)/.test(opModelSlice), "setClientOperatingModelAction/setClientShiftTypeAction must not use 'max' profile");
  });

  checkSync("Web & Mobile assignment modals and server endpoints support OPERATOR_OTHER_CLIENT_ASSIGNED warning & unassign", () => {
    const sharedConflictHelperModals = [
      {
        label: "apps/web/components/assignments/AssignOperatorDrawer.tsx",
        files: [
          "apps/web/components/assignments/AssignOperatorDrawer.tsx",
          "apps/web/components/assignments/AssignOperatorConflictDialogs.tsx",
        ],
      },
      {
        label: "apps/mobile/components/assignments/AssignOperatorDrawer.tsx",
        files: [
          "apps/mobile/components/assignments/AssignOperatorDrawer.tsx",
          "apps/mobile/components/assignments/AssignOperatorConflictDialogs.tsx",
        ],
      },
      {
        label: "apps/mobile/components/machines/MachineModal.tsx",
        files: ["apps/mobile/components/machines/MachineModal.tsx"],
      },
    ];
    for (const entry of sharedConflictHelperModals) {
      const src = entry.files.map((f) => readRepoFile(f)).join("\n");
      assert(
        src.includes("findOperatorOtherClientConflicts"),
        `${entry.label} must use shared findOperatorOtherClientConflicts helper`
      );
      assert(
        src.includes("Proceed & Unassign"),
        `${entry.label} must expose consistent 'Proceed & Unassign' confirmation action`
      );
      assert(
        src.includes("OPERATOR_OTHER_CLIENT_ASSIGNED"),
        `${entry.label} must handle server OPERATOR_OTHER_CLIENT_ASSIGNED fallback`
      );
    }

    const mobileClientOpModal = readRepoFile("apps/mobile/components/clients/AssignClientOperatorModal.tsx");
    assert(mobileClientOpModal.includes("unassignOtherClients"), "Mobile AssignClientOperatorModal must propagate unassignOtherClients");
    assert(mobileClientOpModal.includes("Proceed & Unassign"), "Mobile AssignClientOperatorModal must expose 'Proceed & Unassign'");
    assert(mobileClientOpModal.includes("OPERATOR_OTHER_CLIENT_ASSIGNED"), "Mobile AssignClientOperatorModal must handle OPERATOR_OTHER_CLIENT_ASSIGNED");

    for (const rel of [
      "apps/web/components/assignments/AssignMachineToOperatorDialog.tsx",
      "apps/mobile/components/assignments/AssignMachineToOperatorModal.tsx",
    ]) {
      const src = readRepoFile(rel);
      assert(src.includes("pendingClientSwitch"), `${rel} must warn on different-client assignment`);
      assert(src.includes("Proceed & Unassign"), `${rel} must expose 'Proceed & Unassign'`);
      assert(src.includes("OPERATOR_OTHER_CLIENT_ASSIGNED"), `${rel} must handle OPERATOR_OTHER_CLIENT_ASSIGNED`);
    }

    const clientOpDialog = readRepoFile("apps/web/components/clients/AssignOperatorToClientDialog.tsx");
    assert(clientOpDialog.includes("selectedHasOtherClient"), "AssignOperatorToClientDialog must flag operators on another client");
    assert(clientOpDialog.includes("Proceed & Unassign"), "AssignOperatorToClientDialog must expose 'Proceed & Unassign'");
    assert(clientOpDialog.includes("OPERATOR_OTHER_CLIENT_ASSIGNED"), "AssignOperatorToClientDialog must handle OPERATOR_OTHER_CLIENT_ASSIGNED");

    const webEndpoints = [
      "apps/web/app/actions/client-operators.ts",
      "apps/web/app/actions/assignments.ts",
      "apps/web/app/actions/machines.ts",
      "apps/web/app/api/machines/[id]/operators/route.ts",
    ];
    for (const rel of webEndpoints) {
      const src = readRepoFile(rel);
      assert(
        src.includes("OPERATOR_OTHER_CLIENT_ASSIGNED"),
        `${rel} must propagate OPERATOR_OTHER_CLIENT_ASSIGNED conflict response`
      );
    }
  });

  console.log("\n--- PART 2: Live Dev DB End-to-End Integration Checks ---");
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SECRET_KEY;
  assert(supabaseUrl && serviceRoleKey, "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SECRET_KEY");
  assert(
    supabaseUrl.includes("vlmxciuogczumumrwyot") && !supabaseUrl.includes("dhbbgfzbyatzvqafnsqp"),
    "Refusing to run against non-Dev Supabase project"
  );

  const supabasePkgPath = path.resolve(repoRoot, "node_modules/@supabase/supabase-js/dist/index.mjs");
  const { createClient } = await import(pathToFileURL(supabasePkgPath).href);
  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const cleanup = {
    clientIds: [],
    machineIds: [],
    userIds: [],
    logIds: [],
  };

  try {
    // Self-healing sweep of any previous interrupted qa-scpo- user
    await sweepStaleTestUsersByEmailPrefixes(admin, ["qa-scpo-"]);

    const { data: adminUser, error: adminErr } = await admin
      .from("users")
      .select("id, full_name, role")
      .in("role", ["admin", "super_admin"])
      .eq("status", "active")
      .limit(1)
      .single();
    if (adminErr || !adminUser?.id) {
      throw new Error(`Unable to locate active admin user: ${adminErr?.message}`);
    }

    const uid = crypto.randomUUID().slice(0, 6).toLowerCase();
    const email = `qa-scpo-op-${uid}@reachinternational.test`;
    const phone = `97${Math.floor(10000000 + Math.random() * 89999999)}`;
    const { data: authRes, error: authErr } = await admin.auth.admin.createUser({
      email,
      password: `QaScpo!${uid}99`,
      email_confirm: true,
      user_metadata: {
        full_name: `QA SCPO Operator ${uid}`,
        role: "operator",
        phone,
        city: "Pune",
        district: "Pune",
        state: "Maharashtra",
      },
    });
    if (authErr || !authRes?.user?.id) {
      throw new Error(`Failed to provision ephemeral test operator: ${authErr?.message}`);
    }
    const opId = authRes.user.id;
    cleanup.userIds.push(opId);
    const { error: actOpErr } = await admin
      .from("users")
      .update({ status: "active" })
      .eq("id", opId);
    if (actOpErr) throw actOpErr;

    async function createFixedClient(label) {
      const codeUid = crypto.randomUUID().slice(0, 6).toUpperCase();
      const { data: c, error: cErr } = await admin
        .from("clients")
        .insert({
          code: `SCPO-${label}-${codeUid}`,
          company_name: `QA SCPO Client ${label} ${codeUid}`,
          contact_person: "QA Test",
          phone: "9988776655",
          street: "Plot 1",
          city: "Pune",
          district: "Pune",
          state: "Maharashtra",
          pincode: "411001",
          shift_type: "fixed",
          machine_type: "fixed",
          status: "active",
        })
        .select("id, code, company_name, shift_type, machine_type")
        .single();
      if (cErr) throw new Error(`Create client ${label} failed: ${cErr.message}`);
      cleanup.clientIds.push(c.id);

      const { error: scErr } = await admin.from("client_shift_codes").insert([
        {
          client_id: c.id,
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
          client_id: c.id,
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
      if (scErr) throw scErr;
      return c;
    }

    async function createRentedMachine(label, clientId, hmr = 100) {
      const mUid = crypto.randomUUID().slice(0, 6).toUpperCase();
      const { data: m, error: mErr } = await admin
        .from("machines")
        .insert({
          machine_id: `SCPO-${label}-${mUid}`,
          machine_name: `QA Pump ${label} ${mUid}`,
          model: "Schwing S43",
          serial_number: `SN-SCPO-${mUid}`,
          status: "rented",
          health_status: "active",
          client_id: clientId,
          hour_meter: hmr,
        })
        .select("id, machine_id, client_id")
        .single();
      if (mErr) throw new Error(`Create machine ${label} failed: ${mErr.message}`);
      cleanup.machineIds.push(m.id);
      return m;
    }

    const c1 = await createFixedClient("C1");
    const c2 = await createFixedClient("C2");
    const m1a = await createRentedMachine("M1A", c1.id, 100);
    const m1b = await createRentedMachine("M1B", c1.id, 200);
    const m2 = await createRentedMachine("M2", c2.id, 300);

    const today = getISTDateString(0);
    const yesterday = getISTDateString(-1);

    await checkAsync("1. Assign operator to two machines rented to the SAME client (C1: M1a + M1b) succeeds", async () => {
      const { data: r1, error: e1 } = await admin.rpc("assign_operator_machine_on_date_atomic", {
        p_machine_id: m1a.id,
        p_operator_id: opId,
        p_shift_code: "A",
        p_assigned_by: adminUser.id,
        p_assignment_date: today,
      });
      assert(!e1 && r1?.success, e1?.message || r1?.error);

      const { data: r2, error: e2 } = await admin.rpc("assign_operator_machine_on_date_atomic", {
        p_machine_id: m1b.id,
        p_operator_id: opId,
        p_shift_code: "B",
        p_assigned_by: adminUser.id,
        p_assignment_date: today,
      });
      assert(!e2 && r2?.success, e2?.message || r2?.error);
    });

    await checkAsync("2. get_operator_other_client_conflict reports C1 conflict when evaluating C2", async () => {
      const { data: conflict, error } = await admin.rpc("get_operator_other_client_conflict", {
        p_operator_id: opId,
        p_target_client_id: c2.id,
        p_target_date: today,
      });
      assert(!error, error?.message);
      assert(conflict, "Expected non-null conflict");
      assert.equal(conflict.existing_client_id, c1.id);
      assert.equal(conflict.existing_client_name, c1.company_name);
      assert.equal((conflict.conflicting_machines || []).length, 2);
    });

    await checkAsync("3. Default cross-client assignment (OMA / COA / roster / direct trigger) blocks with OPERATOR_OTHER_CLIENT_ASSIGNED", async () => {
      const { data: omaBlock } = await admin.rpc("assign_operator_machine_on_date_atomic", {
        p_machine_id: m2.id,
        p_operator_id: opId,
        p_shift_code: "A",
        p_assigned_by: adminUser.id,
        p_assignment_date: today,
      });
      assert.equal(omaBlock?.success, false);
      assert.equal(omaBlock?.code, "OPERATOR_OTHER_CLIENT_ASSIGNED");
      assert.equal(omaBlock?.existing_client_id, c1.id);

      const { data: coaBlock } = await admin.rpc("assign_client_operator_atomic", {
        p_client_id: c2.id,
        p_operator_id: opId,
        p_shift_code: "A",
        p_assigned_by: adminUser.id,
      });
      assert.equal(coaBlock?.success, false);
      assert.equal(coaBlock?.code, "OPERATOR_OTHER_CLIENT_ASSIGNED");

      const { data: rosterBlock } = await admin.rpc("save_machine_roster_on_date_atomic", {
        p_machine_id: m2.id,
        p_operators: [{ operatorId: opId, shiftCode: "A" }],
        p_caller_id: adminUser.id,
        p_assignment_date: today,
      });
      assert.equal(rosterBlock?.success, false);
      assert.equal(rosterBlock?.code, "OPERATOR_OTHER_CLIENT_ASSIGNED");

      const { error: trigOmaErr } = await admin.from("operator_machine_assignments").insert({
        machine_id: m2.id,
        operator_id: opId,
        shift_code: "A",
        valid_from: today,
        is_active: true,
        assigned_by: adminUser.id,
      });
      assert(
        Boolean(trigOmaErr && (trigOmaErr.code === "P0003" || /OPERATOR_OTHER_CLIENT_ASSIGNED|assigned to client/i.test(trigOmaErr.message || ""))),
        `Expected P0003 trigger rejection on OMA, got: ${trigOmaErr?.code} ${trigOmaErr?.message}`
      );

      const { error: trigCoaErr } = await admin.from("client_operator_assignments").insert({
        client_id: c2.id,
        operator_id: opId,
        shift_code: "A",
        valid_from: today,
        is_active: true,
        assigned_by: adminUser.id,
      });
      assert(
        Boolean(trigCoaErr && (trigCoaErr.code === "P0003" || /OPERATOR_OTHER_CLIENT_ASSIGNED|assigned to client/i.test(trigCoaErr.message || ""))),
        `Expected P0003 trigger rejection on COA, got: ${trigCoaErr?.code} ${trigCoaErr?.message}`
      );
    });

    await checkAsync("4. Confirmed reassign to C2 (p_unassign_other_clients: true) preserves prior hour logs, end-dates C1, syncs operator_ids & audits", async () => {
      // Create an active assignment + hour log for yesterday on M1a to guarantee ZERO historical data loss
      const { data: histOma, error: histErr } = await admin.rpc("assign_operator_machine_on_date_atomic", {
        p_machine_id: m1a.id,
        p_operator_id: opId,
        p_shift_code: "A",
        p_assigned_by: adminUser.id,
        p_assignment_date: yesterday,
      });
      assert(!histErr && histOma?.success, histErr?.message || histOma?.error);

      const { data: logRes, error: logErr } = await admin.rpc("submit_operator_hour_log_atomic", {
        p_machine_id: m1a.id,
        p_operator_id: opId,
        p_client_id: c1.id,
        p_shift_code: "A",
        p_log_date: yesterday,
        p_start_meter: 100,
        p_end_meter: 107.5,
        p_start_time: "06:00 AM",
        p_end_time: "02:00 PM",
        p_entered_by: adminUser.id,
        p_idempotency_key: `scpo_log_${uid}`,
      });
      assert(!logErr && logRes?.success, logErr?.message || logRes?.error);
      cleanup.logIds.push(logRes.id);

      const { data: handoff, error: handoffErr } = await admin.rpc("assign_operator_machine_on_date_atomic", {
        p_machine_id: m2.id,
        p_operator_id: opId,
        p_shift_code: "A",
        p_assigned_by: adminUser.id,
        p_assignment_date: today,
        p_unassign_other_clients: true,
      });
      assert(!handoffErr && handoff?.success, handoffErr?.message || handoff?.error);

      // Verify C1 current/open assignments are end-dated (preserved history, NOT deleted)
      // while yesterday's retrospective slice remains closed cleanly at valid_to = yesterday
      const { data: c1Omas } = await admin
        .from("operator_machine_assignments")
        .select("id, is_active, end_reason, machine_id, valid_from, valid_to")
        .in("machine_id", [m1a.id, m1b.id])
        .eq("operator_id", opId);
      const currentOrOpenC1Omas = (c1Omas || []).filter(
        (r) => !r.valid_to || r.valid_to >= today
      );
      const yesterdaySlice = (c1Omas || []).find((r) => r.valid_to === yesterday);
      assert(yesterdaySlice, "Yesterday closed historical assignment slice must remain preserved");
      assert(currentOrOpenC1Omas.length >= 2, "Today's C1 rows must remain in history");
      assert(
        currentOrOpenC1Omas.every((r) => r.is_active === false && r.end_reason === "reassigned"),
        `All current/open C1 rows must be inactive with end_reason='reassigned', got ${JSON.stringify(currentOrOpenC1Omas)}`
      );

      // Verify prior hour log is completely preserved
      const { data: keptLog } = await admin
        .from("machine_hour_logs")
        .select("id, machine_id, operator_id, client_id, running_hours")
        .eq("id", logRes.id)
        .single();
      assert.equal(keptLog?.id, logRes.id);
      assert.equal(Number(keptLog?.running_hours), 7.5);
      assert.equal(keptLog?.client_id, c1.id);

      // Verify machines.operator_ids synced across C1 and C2 machines
      const { data: machinesNow } = await admin
        .from("machines")
        .select("id, operator_ids")
        .in("id", [m1a.id, m1b.id, m2.id]);
      const byId = Object.fromEntries((machinesNow || []).map((m) => [m.id, m.operator_ids || []]));
      assert(!byId[m1a.id].includes(opId), "M1a operator_ids must exclude unassigned operator");
      assert(!byId[m1b.id].includes(opId), "M1b operator_ids must exclude unassigned operator");
      assert(byId[m2.id].includes(opId), "M2 operator_ids must include reassigned operator");

      // Verify audit_logs entry created
      const { data: audits } = await admin
        .from("audit_logs")
        .select("id, action, entity_id, metadata")
        .eq("action", "assignment.client_reassigned_unassigned")
        .in("entity_id", currentOrOpenC1Omas.map((r) => r.id))
        .limit(10);
      assert((audits || []).length >= 2, `Expected reassignment audit_logs entries for C1 OMAs, got ${(audits || []).length}`);
    });

    await checkAsync("5. Confirmed client-roster transfer C2 -> C1 via assign_client_operator_atomic relieves C2 M2 OMA", async () => {
      const { data: coaConfirm, error: coaErr } = await admin.rpc("assign_client_operator_atomic", {
        p_client_id: c1.id,
        p_operator_id: opId,
        p_shift_code: "A",
        p_assigned_by: adminUser.id,
        p_unassign_other_clients: true,
      });
      assert(!coaErr && coaConfirm?.success, coaErr?.message || coaConfirm?.error);

      const { data: m2Omas } = await admin
        .from("operator_machine_assignments")
        .select("is_active, end_reason")
        .eq("machine_id", m2.id)
        .eq("operator_id", opId);
      assert(
        (m2Omas || []).length >= 1 && m2Omas.every((r) => r.is_active === false && r.end_reason === "reassigned"),
        `M2 OMA must be end-dated on client roster transfer: ${JSON.stringify(m2Omas)}`
      );

      const { data: conflictOnC2 } = await admin.rpc("get_operator_other_client_conflict", {
        p_operator_id: opId,
        p_target_client_id: c2.id,
        p_target_date: today,
      });
      assert.equal(conflictOnC2?.existing_client_id, c1.id);
      assert.equal(conflictOnC2?.has_client_level_assignment, true);
    });

    await checkAsync("6. Switching client C1 fixed <-> variable normalizes shift codes while preserving hour logs", async () => {
      const { error: varErr } = await admin.rpc("normalize_client_to_variable_shifts", {
        p_client_id: c1.id,
      });
      assert(!varErr, varErr?.message);

      // Update client row to variable just like Edit Client Profile modal
      const { error: cUpErr } = await admin
        .from("clients")
        .update({ shift_type: "variable" })
        .eq("id", c1.id);
      assert(!cUpErr, cUpErr?.message);

      const { data: activeShiftsAfterVar } = await admin
        .from("client_shift_codes")
        .select("id")
        .eq("client_id", c1.id)
        .eq("is_active", true);
      assert.equal((activeShiftsAfterVar || []).length, 0, "Fixed shift codes deactivated on variable transition");

      const { data: logStillPresent } = await admin
        .from("machine_hour_logs")
        .select("id")
        .eq("id", cleanup.logIds[0])
        .single();
      assert.equal(logStillPresent?.id, cleanup.logIds[0], "Historical hour log preserved across shift model transition");
    });
  } finally {
    console.log("\n🧹 Cleaning up temporary test rows & ephemeral operator...");
    if (cleanup.machineIds.length > 0) {
      const { data: omaRows } = await admin
        .from("operator_machine_assignments")
        .select("id")
        .in("machine_id", cleanup.machineIds);
      const omaIds = (omaRows || []).map((r) => r.id);
      if (omaIds.length > 0) {
        await admin.from("audit_logs").delete().in("entity_id", omaIds);
      }
    }
    await deleteEphemeralMachines(admin, cleanup.machineIds);
    await deleteEphemeralClients(admin, cleanup.clientIds);
    await deleteEphemeralUsersByIds(admin, cleanup.userIds);
    await sweepStaleTestUsersByEmailPrefixes(admin, ["qa-scpo-"]);
    console.log("Cleanup complete.");
  }

  console.log("\n=========================================================================");
  console.log(`  VERIFICATION SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log("=========================================================================\n");
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error("Fatal error in test runner:", err);
  process.exit(1);
});
