/**
 * Reach International — Dev DB Integration & Security Suite
 * Tests Migration 316: `get_admin_machine_logsheet_data` & `admin_batch_save_machine_logsheet`
 *
 * SAFETY: Strictly targets Development Supabase Project (`vlmxciuogczumumrwyot`) ONLY.
 * Uses canonical seeded active accounts (no user flooding) and cleans up all temporary
 * test clients, machines, assignments, logs, and notifications in `finally`.
 */

import { createClient } from "@supabase/supabase-js";
import assert from "node:assert/strict";
import { loadDevSupabaseEnv } from "../../scripts/lib/load-dev-env.mjs";
import {
  deleteEphemeralClients,
  deleteEphemeralMachines,
} from "../../scripts/lib/dev-test-cleanup.mjs";

const { supabaseUrl, serviceKey: supabaseKey } = loadDevSupabaseEnv({
  requireServiceKey: true,
});

const supabase = createClient(supabaseUrl, supabaseKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

function toIstDate(offsetDays = 0) {
  const now = new Date();
  const istMs = now.getTime() + 5.5 * 3600 * 1000 + offsetDays * 86400 * 1000;
  return new Date(istMs).toISOString().slice(0, 10);
}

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

async function expectRpcError(promise, pattern, label) {
  const { data, error } = await promise;
  assert(
    error,
    `${label}: expected RPC error matching ${pattern}, got success: ${JSON.stringify(data)}`
  );
  const combined = `${error.code || ""} ${error.message || ""} ${error.details || ""}`;
  assert(pattern.test(combined), `${label}: expected ${pattern}, got "${combined}"`);
  return error;
}

async function run() {
  const tag = String(Date.now()).slice(-6);
  const cleanupClients = [];
  const cleanupMachines = [];

  const d1 = toIstDate(-5);
  const d2 = toIstDate(-4);
  const dPrev = toIstDate(-6);

  console.log("========================================================================");
  console.log("  ADMIN MONTHLY LOGSHEET EDITOR — DEV DB INTEGRATION & SECURITY SUITE");
  console.log("========================================================================\n");

  try {
    // Self-healing sweep of any interrupted prior run fixtures
    const { data: staleClients } = await supabase
      .from("clients")
      .select("id")
      .ilike("company_name", "__LOGSHEET_TEST_%");
    const { data: staleMachines } = await supabase
      .from("machines")
      .select("id")
      .ilike("machine_id", "LS-TST-%");
    if ((staleMachines || []).length > 0) {
      await deleteEphemeralMachines(
        supabase,
        staleMachines.map((m) => m.id)
      );
    }
    if ((staleClients || []).length > 0) {
      await deleteEphemeralClients(
        supabase,
        staleClients.map((c) => c.id)
      );
    }

    // Resolve canonical seeded accounts by role
    const { data: seedUsers, error: userErr } = await supabase
      .from("users")
      .select("id, role, full_name, status")
      .eq("status", "active");
    if (userErr) throw new Error(`Load seeded users: ${userErr.message}`);

    const superAdmin = seedUsers.find((u) => u.role === "super_admin");
    const admin = seedUsers.find((u) => u.role === "admin");
    const manager = seedUsers.find((u) => u.role === "manager");
    const supervisor = seedUsers.find((u) => u.role === "supervisor");
    const operators = seedUsers.filter((u) => u.role === "operator");

    assert(superAdmin && admin && manager && supervisor && operators.length >= 3, "Need seeded super_admin, admin, manager, supervisor, and >=3 operators on Dev DB");
    const op1 = operators[0];
    const op2 = operators[1];
    const op3 = operators[2];

    // Provision minimal disposable client + 2 machines + fixed shift codes
    const { data: client, error: clErr } = await supabase
      .from("clients")
      .insert({
        company_name: `__LOGSHEET_TEST_CLIENT_${tag}`,
        code: `LT-${tag}`,
        contact_person: "Logsheet QA",
        phone: "+919876543211",
        gstin: "27AAAAA0000A1Z5",
        pan_number: "AAAAA0000A",
        street: "Test Sector 1",
        city: "Mumbai",
        district: "Mumbai",
        state: "Maharashtra",
        status: "active",
        shift_type: "fixed",
      })
      .select("*")
      .single();
    if (clErr) throw new Error(`Create client failed: ${clErr.message}`);
    cleanupClients.push(client.id);

    const { error: scErr } = await supabase.from("client_shift_codes").insert([
      {
        client_id: client.id,
        code: "A",
        name: "Shift A",
        start_time: "06:00:00",
        end_time: "14:00:00",
        crosses_midnight: false,
        scheduled_minutes: 480,
        normal_minutes: 480,
        display_order: 1,
        is_active: true,
      },
      {
        client_id: client.id,
        code: "B",
        name: "Shift B",
        start_time: "14:00:00",
        end_time: "22:00:00",
        crosses_midnight: false,
        scheduled_minutes: 480,
        normal_minutes: 480,
        display_order: 2,
        is_active: true,
      },
      {
        client_id: client.id,
        code: "C",
        name: "Shift C",
        start_time: "22:00:00",
        end_time: "06:00:00",
        crosses_midnight: true,
        scheduled_minutes: 480,
        normal_minutes: 480,
        display_order: 3,
        is_active: true,
      },
    ]);
    if (scErr) throw new Error(`Insert shift codes failed: ${scErr.message}`);

    const { data: m1, error: m1Err } = await supabase
      .from("machines")
      .insert({
        machine_id: `LS-TST-1-${tag}`,
        machine_name: "Test Logsheet Excavator 1",
        model: "20B-9F",
        serial_number: `0867-${tag}`,
        status: "rented",
        health_status: "active",
        client_id: client.id,
        hour_meter: 13200,
      })
      .select("*")
      .single();
    if (m1Err) throw new Error(`Create machine 1 failed: ${m1Err.message}`);
    cleanupMachines.push(m1.id);

    const { data: m2, error: m2Err } = await supabase
      .from("machines")
      .insert({
        machine_id: `LS-TST-2-${tag}`,
        machine_name: "Test Logsheet Excavator 2",
        model: "3DX",
        serial_number: `0999-${tag}`,
        status: "rented",
        health_status: "active",
        client_id: client.id,
        hour_meter: 500,
      })
      .select("*")
      .single();
    if (m2Err) throw new Error(`Create machine 2 failed: ${m2Err.message}`);
    cleanupMachines.push(m2.id);

    // Seed an assignment for Shift B on m1 (Pending slot test) + assign op1 to m2 (second rented machine of client)
    const { error: assErr } = await supabase
      .from("operator_machine_assignments")
      .insert([
        {
          machine_id: m1.id,
          operator_id: op2.id,
          shift_code: "B",
          shift_start_time: "14:00:00",
          shift_end_time: "22:00:00",
          valid_from: d1,
          valid_to: null,
          is_active: true,
          assigned_by: admin.id,
        },
        {
          machine_id: m2.id,
          operator_id: op1.id,
          shift_code: "A",
          shift_start_time: "06:00:00",
          shift_end_time: "14:00:00",
          valid_from: d1,
          valid_to: null,
          is_active: true,
          assigned_by: admin.id,
        },
      ]);
    if (assErr) throw new Error(`Create assignment failed: ${assErr.message}`);

    const { data: seedLogs, error: seedLogErr } = await supabase
      .from("machine_hour_logs")
      .insert([
        {
          machine_id: m1.id,
          operator_id: op1.id,
          client_id: client.id,
          log_date: dPrev,
          end_date: dPrev,
          start_time: "22:00:00",
          end_time: "06:00:00",
          start_meter: 13200,
          end_meter: 13204.5,
          shift: "Shift C",
          shift_code: "C",
          entered_by: admin.id,
          entry_source: "admin",
        },
        {
          // Inflated meter reading to verify hour_meter recalibration downward when fixed
          machine_id: m1.id,
          operator_id: op1.id,
          client_id: client.id,
          log_date: d1,
          end_date: d1,
          start_time: "06:00:00",
          end_time: "14:00:00",
          start_meter: 13204.5,
          end_meter: 13228.5,
          shift: "Shift A",
          shift_code: "A",
          entered_by: admin.id,
          entry_source: "admin",
        },
        {
          // Machine 2 log during Shift C on d1 to trigger cross-machine operator overlap in rollback test
          machine_id: m2.id,
          operator_id: op2.id,
          client_id: client.id,
          log_date: d1,
          end_date: d2,
          start_time: "22:00:00",
          end_time: "06:00:00",
          start_meter: 500,
          end_meter: 505,
          shift: "Shift C",
          shift_code: "C",
          entered_by: admin.id,
          entry_source: "admin",
        },
      ])
      .select("id, machine_id, log_date, shift_code, start_meter, end_meter");
    if (seedLogErr) throw new Error(`Seed logs failed: ${seedLogErr.message}`);

    const d1ShiftALog = seedLogs.find(
      (l) => l.machine_id === m1.id && l.log_date === d1
    );
    assert(d1ShiftALog, "d1 Shift A log must exist");

    // 1. Strict RBAC Enforcement
    await test("1. Strict RBAC: Manager, Supervisor, and Operator rejected with 42501", async () => {
      for (const nonAdmin of [manager, supervisor, op1]) {
        await expectRpcError(
          supabase.rpc("get_admin_machine_logsheet_data", {
            p_machine_id: m1.id,
            p_start_date: d1,
            p_end_date: d2,
            p_actor_id: nonAdmin.id,
          }),
          /42501|Forbidden/i,
          `read denied for ${nonAdmin.role}`
        );

        await expectRpcError(
          supabase.rpc("admin_batch_save_machine_logsheet", {
            p_payload: {
              actor_id: nonAdmin.id,
              machine_id: m1.id,
              rows: [
                {
                  log_id: d1ShiftALog.id,
                  log_date: d1,
                  operator_id: op1.id,
                  shift_code: "A",
                  start_time: "06:00",
                  end_time: "14:00",
                  start_meter: 13204.5,
                  end_meter: 13209.5,
                  overtime_hours: 0,
                },
              ],
            },
          }),
          /42501|Forbidden/i,
          `save denied for ${nonAdmin.role}`
        );
      }
    });

    // 2. Read RPC verification for Admin & Super Admin
    await test("2. Read RPC returns machine, shift_codes, assignments, previous_closing, and logs", async () => {
      for (const actor of [admin, superAdmin]) {
        const { data, error } = await supabase.rpc(
          "get_admin_machine_logsheet_data",
          {
            p_machine_id: m1.id,
            p_start_date: d1,
            p_end_date: d2,
            p_actor_id: actor.id,
          }
        );
        assert.ifError(error);
        assert.equal(data.machine.id, m1.id);
        assert.equal(data.client.id, client.id);
        assert.equal(data.shift_codes.length, 3);
        assert.equal(data.assignments.length, 1);
        assert(Array.isArray(data.client_operators), "client_operators must be an array");
        const scopedIds = new Set(data.client_operators.map((op) => op.id));
        assert(scopedIds.has(op1.id), "client_operators must include operator assigned to client's second rented machine");
        assert(scopedIds.has(op2.id), "client_operators must include operator assigned to current rented machine");
        assert(!scopedIds.has(op3.id), "client_operators must exclude unrelated operators not assigned to client or its rented machines");
        assert.equal(Number(data.previous_closing.end_meter), 13204.5);
        assert.equal(data.logs.length, 1);
        assert.equal(data.logs[0].id, d1ShiftALog.id);
      }
    });

    // 3. Atomic batch SAVE: edit existing inflated log + fill pending Shift B + fill unassigned Shift C + audit + suppress notifs
    await test("3. Batch save atomically updates existing log, inserts pending/unassigned slots, and recalibrates machines.hour_meter", async () => {
      const notifBeforeCountRes = await supabase
        .from("notifications")
        .select("id", { count: "exact", head: true })
        .in("user_id", [op1.id, op2.id]);
      const notifBefore = notifBeforeCountRes.count ?? 0;

      const { data: saveRes, error } = await supabase.rpc(
        "admin_batch_save_machine_logsheet",
        {
          p_payload: {
            actor_id: admin.id,
            machine_id: m1.id,
            batch_id: `qa_batch_${tag}`,
            rows: [
              {
                // Update Shift A from 13228.5 down to 13208.5
                log_id: d1ShiftALog.id,
                log_date: d1,
                operator_id: op2.id,
                shift_code: "A",
                start_time: "06:00",
                end_time: "14:00",
                start_meter: 13204.5,
                end_meter: 13208.5,
                overtime_hours: 1.5,
                remarks: "Corrected Reading",
              },
              {
                // Fill previously Pending Shift B
                log_id: null,
                log_date: d1,
                operator_id: op1.id,
                shift_code: "B",
                start_time: "14:00",
                end_time: "22:00",
                start_meter: 13208.5,
                end_meter: 13213.0,
                overtime_hours: 0,
                remarks: "Evening work",
              },
              {
                // Fill previously Unassigned Shift C (op1 also holds Shift C? allowed since op2 is on m2 Shift C!)
                log_id: null,
                log_date: d1,
                operator_id: op1.id,
                shift_code: "C",
                start_time: "22:00",
                end_time: "06:00",
                start_meter: 13213.0,
                end_meter: 13216.2,
                overtime_hours: 2,
                remarks: "OT",
              },
            ],
          },
        }
      );

      assert.ifError(error);
      assert.equal(saveRes.success, true);
      assert.equal(saveRes.updated_count, 1);
      assert.equal(saveRes.inserted_count, 2);
      assert.equal(Number(saveRes.machine_hour_meter), 13216.2);

      const { data: mAfter } = await supabase
        .from("machines")
        .select("hour_meter")
        .eq("id", m1.id)
        .single();
      assert.equal(Number(mAfter.hour_meter), 13216.2);

      const notifAfterRes = await supabase
        .from("notifications")
        .select("id", { count: "exact", head: true })
        .in("user_id", [op1.id, op2.id]);
      assert.equal(
        notifAfterRes.count ?? 0,
        notifBefore,
        "Batch save must suppress per-row notification spam"
      );

      const { data: auditRows } = await supabase
        .from("audit_logs")
        .select("action, entity_id")
        .eq("action", "machine.logsheet_batch_saved")
        .eq("entity_id", m1.id);
      assert((auditRows || []).length >= 1, "Consolidated audit log must exist");
    });

    // 4. Swap safety: swap Shift A and Shift B in one single batch!
    await test("4. Swap safety: swapping two existing shifts A <-> B succeeds atomically", async () => {
      const { data: curData, error: readErr } = await supabase.rpc(
        "get_admin_machine_logsheet_data",
        {
          p_machine_id: m1.id,
          p_start_date: d1,
          p_end_date: d1,
          p_actor_id: superAdmin.id,
        }
      );
      assert.ifError(readErr);
      const logA = curData.logs.find((l) => l.shift_code === "A");
      const logB = curData.logs.find((l) => l.shift_code === "B");
      assert(logA && logB, "Expected active logs A and B on d1");

      const { data: swapRes, error: swapErr } = await supabase.rpc(
        "admin_batch_save_machine_logsheet",
        {
          p_payload: {
            actor_id: superAdmin.id,
            machine_id: m1.id,
            rows: [
              {
                // Move logA -> Shift B with OP1
                log_id: logA.id,
                log_date: d1,
                operator_id: op1.id,
                shift_code: "B",
                start_time: "14:00",
                end_time: "22:00",
                start_meter: 13208.5,
                end_meter: 13213.0,
                overtime_hours: 0,
              },
              {
                // Move logB -> Shift A with OP2
                log_id: logB.id,
                log_date: d1,
                operator_id: op2.id,
                shift_code: "A",
                start_time: "06:00",
                end_time: "14:00",
                start_meter: 13204.5,
                end_meter: 13208.5,
                overtime_hours: 0,
              },
            ],
          },
        }
      );
      assert.ifError(swapErr);
      assert.equal(swapRes.updated_count, 2);
      assert.equal(swapRes.inserted_count, 0);
    });

    // 5. Atomic Rollback Guarantee
    await test("5. Atomicity: one overlapping row rolls back entire batch (zero partial writes)", async () => {
      const { data: beforeData } = await supabase.rpc(
        "get_admin_machine_logsheet_data",
        {
          p_machine_id: m1.id,
          p_start_date: d1,
          p_end_date: d2,
          p_actor_id: admin.id,
        }
      );
      const countBefore = beforeData.logs.length;

      // Attempt batch with Row 1 valid update + Row 2 colliding OP2 on d1 Shift C (OP2 is on m2 Shift C!)
      await expectRpcError(
        supabase.rpc("admin_batch_save_machine_logsheet", {
          p_payload: {
            actor_id: admin.id,
            machine_id: m1.id,
            rows: [
              {
                log_id: beforeData.logs[0].id,
                log_date: d1,
                operator_id: beforeData.logs[0].operator_id,
                shift_code: beforeData.logs[0].shift_code,
                start_time: beforeData.logs[0].start_time,
                end_time: beforeData.logs[0].end_time,
                start_meter: beforeData.logs[0].start_meter,
                end_meter: Number(beforeData.logs[0].start_meter) + 7.7,
                overtime_hours: 0,
              },
              {
                log_id: null,
                log_date: d1,
                operator_id: op2.id,
                shift_code: "C",
                start_time: "22:00",
                end_time: "06:00",
                start_meter: 13216.2,
                end_meter: 13220.0,
                overtime_hours: 0,
              },
            ],
          },
        }),
        /overlap|duplicate|conflict|23514|23505/i,
        "overlap triggers rollback"
      );

      const { data: afterData } = await supabase.rpc(
        "get_admin_machine_logsheet_data",
        {
          p_machine_id: m1.id,
          p_start_date: d1,
          p_end_date: d2,
          p_actor_id: admin.id,
        }
      );
      assert.equal(afterData.logs.length, countBefore);
      assert.equal(
        Number(afterData.logs[0].end_meter),
        Number(beforeData.logs[0].end_meter),
        "First row must roll back cleanly when second row fails"
      );
    });
  } finally {
    if (cleanupMachines.length > 0) {
      await deleteEphemeralMachines(supabase, cleanupMachines);
    }
    if (cleanupClients.length > 0) {
      await deleteEphemeralClients(supabase, cleanupClients);
    }
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error("Fatal suite error:", err);
  process.exit(1);
});
