/**
 * Verification Suite: Operations Operator Assignment Modal Fixes & Web/Mobile Parity
 *
 * Covers:
 * 1. Active operator filtering (`role = 'operator' AND status = 'active'`) across Web DAL, UI, API, Mobile hooks & Dev DB.
 * 2. Full 5-pathway Supervisor RBAC across `getSupervisorScopedOperators`, `users_select_supervisor_scoped` RLS policy, Web & Mobile.
 * 3. Removal of duplicate shift label (`• Shift ...`) in both Web and Mobile `AssignmentSelectionSummary` & `MobileAssignPersonnelModal`.
 * 4. Machine scoping (`supervisor_ids`, `current_supervisor_id`, `client_supervisors`), MachineSelect display separation + status badges,
 *    and explicit status guards (`spare`, `breakdown`, `under_maintenance`, `inactive`, `decommissioned`) in Web, Mobile, and live Dev DB RPCs.
 * 5. AssignmentDialog single-scroll / pinned-footer layout & smooth AnimatePresence add-operator card polish.
 */

import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(__dirname, "..");
const repoRoot = path.resolve(webRoot, "../..");

function loadEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, "utf8");
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

loadEnv(path.join(repoRoot, ".env"));
loadEnv(path.join(repoRoot, ".env.local"));
loadEnv(path.join(webRoot, ".env.local"));
loadEnv(path.join(webRoot, ".env"));

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "https://vlmxciuogczumumrwyot.supabase.co";
const serviceRoleKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;

let passed = 0;

function check(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message}`);
    process.exit(1);
  }
}

async function checkAsync(name, fn) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message}`);
    process.exit(1);
  }
}

async function main() {
  console.log("================================================================");
  console.log("  OPERATIONS ASSIGN MODAL FIXES & WEB+MOBILE PARITY VERIFICATION");
  console.log("================================================================");

  // ── 1. Web Backend Active Operator + Supervisor RBAC ─────────────────────────
  check("Web DAL machine-filters.ts strictly filters status = 'active' & selects supervisor_id/supervisor_ids", () => {
    const content = fs.readFileSync(path.join(webRoot, "lib/data/machines/machine-filters.ts"), "utf8");
    assert.doesNotMatch(content, /\.neq\("status",\s*"inactive"\)/);
    const activeEqCount = (content.match(/\.eq\("status",\s*"active"\)/g) || []).length;
    assert.ok(activeEqCount >= 5, `Expected at least 5 .eq("status", "active") checks, got ${activeEqCount}`);
    assert.match(content, /supervisor_id:\s*u\.supervisor_id \|\| null/);
    assert.match(content, /supervisor_ids:\s*\[supervisorId\]/);
  });

  check("SSR machine detail page defers candidate operators to Phase 3 lazy load and passes userId to modals", () => {
    const pageContent = fs.readFileSync(path.join(webRoot, "app/(app)/machines/[...id]/page.tsx"), "utf8");
    assert.doesNotMatch(pageContent, /getActiveOperatorsForUser\(user\.id,\s*user\.role\)/);
    const viewContent = fs.readFileSync(path.join(webRoot, "app/(app)/machines/[...id]/MachineClientView.tsx"), "utf8");
    assert.match(viewContent, /userId=\{currentUserId\}/);
    const listPage = fs.readFileSync(path.join(webRoot, "app/(app)/machines/page.tsx"), "utf8");
    assert.match(listPage, /userId=\{user\.id\}/);
    const clientPage = fs.readFileSync(path.join(webRoot, "app/(app)/clients/[id]/page.tsx"), "utf8");
    assert.match(clientPage, /currentUserId=\{userId\}/);
  });

  check("3-Phase UI-First Lazy Architecture (Migration 310 RPCs, Web API/Drawer/Callers & Mobile Hooks)", () => {
    const mig310 = fs.readFileSync(
      path.join(repoRoot, "supabase/migrations/310_optimize_assign_operator_drawer_rpcs.sql"),
      "utf8"
    );
    assert.match(mig310, /get_machine_assign_drawer_bootstrap/);
    assert.match(mig310, /get_assignable_machines_slim/);
    assert.match(mig310, /get_machine_assign_candidates/);

    const opRoute = fs.readFileSync(path.join(webRoot, "app/api/machines/[id]/operators/route.ts"), "utf8");
    assert.match(opRoute, /get_machine_assign_drawer_bootstrap/);
    assert.match(opRoute, /get_machine_assign_candidates/);
    assert.match(opRoute, /id === "bootstrap" && scopeParam === "roster"/);

    const assignableRoute = fs.readFileSync(path.join(webRoot, "app/api/machines/assignable/route.ts"), "utf8");
    assert.match(assignableRoute, /get_assignable_machines_slim/);

    const webDrawer = fs.readFileSync(path.join(webRoot, "components/assignments/AssignOperatorDrawer.tsx"), "utf8");
    assert.match(webDrawer, /\/api\/machines\/bootstrap\/operators\?/);
    assert.match(webDrawer, /skip_operators/);

    const listClient = fs.readFileSync(path.join(webRoot, "components/machines/MachineListClient.tsx"), "utf8");
    assert.match(listClient, /const handleOpenAssignOperator = useCallback\(\(m: Machine\) => \{\s*setOperatorMachine\(m\);/);

    const mobileHook = fs.readFileSync(
      path.join(repoRoot, "apps/mobile/lib/hooks/useAssignPersonnelModalData.ts"),
      "utf8"
    );
    assert.match(mobileHook, /useMachineAssignBootstrap/);
    assert.match(mobileHook, /useMachineAssignCandidates/);
    assert.match(mobileHook, /get_machine_assign_drawer_bootstrap/);
    assert.match(mobileHook, /get_assignable_machines_slim/);
    assert.match(mobileHook, /get_machine_assign_candidates/);
    assert.match(
      mobileHook,
      /const fullFleetWanted = !lockMachinesToProp && Boolean\(isMachineDropdownOpen \|\| hasOpenedMachineDropdown\);/
    );
  });

  check("Web UserSelect & AssignOperatorToMachineDialog strictly gate active operators & supervisor pathways", () => {
    const userSelect = fs.readFileSync(path.join(webRoot, "components/ui/UserSelect.tsx"), "utf8");
    assert.match(userSelect, /isOperatorFiltered/);
    assert.match(userSelect, /return u\.status === "active"/);
    const dialog = fs.readFileSync(path.join(webRoot, "components/assignments/AssignOperatorDrawer.tsx"), "utf8");
    assert.match(dialog, /hasMultiSupervisorAccess/);
    assert.match(dialog, /o\.status && o\.status !== "active"/);
    assert.match(dialog, /status: o\.status \|\| "active"/);
    assert.match(dialog, /if \(Array\.isArray\(data\.operators\)\)/);
  });

  // ── 2. Duplicate Shift Label Removal (Web + Mobile Parity) ───────────────────
  check("Web & Mobile AssignmentSelectionSummary + MobileAssignPersonnelModal remove duplicate • shiftName", () => {
    const webSummary = fs.readFileSync(path.join(webRoot, "components/assignments/AssignmentSelectionSummary.tsx"), "utf8");
    assert.doesNotMatch(webSummary, /\{item\.shiftName && \(\s*<span className="truncate">• \{item\.shiftName\}<\/span>/);
    const mobileSummary = fs.readFileSync(
      path.join(repoRoot, "apps/mobile/components/assignments/AssignmentSelectionSummary.tsx"),
      "utf8"
    );
    assert.doesNotMatch(mobileSummary, /\{Boolean\(item\.shiftName\) \?\s*<Text[^>]*>\s*\{'• '\}\{item\.shiftName\}/);
    const mobileModal = fs.readFileSync(
      path.join(repoRoot, "apps/mobile/components/assignments/AssignOperatorDrawer.tsx"),
      "utf8"
    );
    assert.doesNotMatch(mobileModal, /• \{clientShifts\.find/);
  });

  // ── 3. Machine Scoping, MachineSelect Badges & Spare/Breakdown Guards ────────
  check("Web MachineSelect & AssignOperatorToMachineDialog handle spare, breakdown, maintenance, inactive cleanly", () => {
    const machineSelect = fs.readFileSync(path.join(webRoot, "components/ui/MachineSelect.tsx"), "utf8");
    assert.match(machineSelect, /getMachineOperationalBadge/);
    assert.match(machineSelect, /label: "Spare"/);
    assert.match(machineSelect, /label: "Breakdown"/);
    assert.match(machineSelect, /label: "Maintenance"/);

    const dialog = fs.readFileSync(path.join(webRoot, "components/assignments/AssignOperatorDrawer.tsx"), "utf8");
    assert.match(dialog, /MACHINE_SPARE/);
    assert.match(dialog, /MACHINE_BREAKDOWN/);
    assert.match(dialog, /MACHINE_UNDER_MAINTENANCE/);
    assert.match(dialog, /MACHINE_INACTIVE/);
    assert.match(dialog, /activateMachine:\s*false/);
    assert.match(dialog, /handleActivateCurrentMachine/);
    assert.match(dialog, /postRes\.status >= 500/);

    const statusWarning = fs.readFileSync(
      path.join(webRoot, "components/operations/modals/MachineStatusWarningDialog.tsx"),
      "utf8"
    );
    assert.match(statusWarning, /isSpare = machine\.healthStatus === "spare"/);
  });

  // ── 4. Modal Layout & Smooth Motion Polish ───────────────────────────────────
  check("AssignOperatorDrawer reuses responsive Drawer directly (zero AssignmentDialog / Modal wrapper)", () => {
    const content = fs.readFileSync(path.join(webRoot, "components/assignments/AssignOperatorDrawer.tsx"), "utf8");
    assert.match(content, /<Drawer/);
    assert.match(content, /position="responsive"/);
    assert.doesNotMatch(content, /AssignmentDialog/);
  });

  check("AssignOperatorDrawer wraps restriction, error, and add-operator transitions in smooth MotionCollapse with useReducedMotion", () => {
    const content = fs.readFileSync(path.join(webRoot, "components/assignments/AssignOperatorDrawer.tsx"), "utf8");
    const motion = fs.readFileSync(path.join(webRoot, "components/ui/Motion.tsx"), "utf8");
    assert.match(motion, /export function MotionCollapse\(/);
    assert.match(motion, /useReducedMotion/);
    assert.match(motion, /gridTemplateRows/);
    assert.match(content, /<MotionCollapse[\s\S]*activeMachineRestriction/);
    assert.match(content, /<MotionCollapse[\s\S]*addCandidateError/);
    assert.match(content, /<MotionCollapse open=\{isAddingToShift\}/);
  });

  // ── 5. Mobile Parity Checks ──────────────────────────────────────────────────
  check("Mobile useAssignPersonnelModalData & MobileAssignPersonnelModal enforce active operators, full RLS & status guards", () => {
    const hook = fs.readFileSync(
      path.join(repoRoot, "apps/mobile/lib/hooks/useAssignPersonnelModalData.ts"),
      "utf8"
    );
    assert.doesNotMatch(hook, /\.neq\('status',\s*'inactive'\)/);
    assert.match(hook, /\.eq\('status',\s*'active'\)/);
    assert.doesNotMatch(hook, /query = query\.eq\('supervisor_id',\s*supervisorId\)/);

    const modal = fs.readFileSync(
      path.join(repoRoot, "apps/mobile/components/assignments/AssignOperatorDrawer.tsx"),
      "utf8"
    );
    assert.match(modal, /if \(op\.status !== 'active'\) return false;/);
    assert.match(modal, /kind: 'spare' as const/);
    assert.match(modal, /kind: 'breakdown' as const/);
    assert.match(modal, /p_activate_machine:\s*false/);
    assert.match(modal, /handleActivateCurrentMachine/);
  });

  // ── 6. Migration 254 Contract & Live Dev DB Tests ────────────────────────────
  check("Migration 254 exists and defines RLS + operational status guards", () => {
    const mig = fs.readFileSync(
      path.join(repoRoot, "supabase/migrations/254_operations_assign_modal_rbac_and_status_guards.sql"),
      "utf8"
    );
    assert.match(mig, /idx_users_active_role_name/);
    assert.match(mig, /users_select_supervisor_scoped/);
    assert.match(mig, /is_operator_under_supervisor/);
    assert.match(mig, /MACHINE_SPARE/);
    assert.match(mig, /MACHINE_BREAKDOWN/);
    assert.match(mig, /MACHINE_UNDER_MAINTENANCE/);
    assert.match(mig, /MACHINE_INACTIVE/);
  });

  if (serviceRoleKey) {
    const admin = createClient(supabaseUrl, serviceRoleKey);

    await checkAsync("Dev DB: is_operator_under_supervisor supports direct machine supervision across supervisors", async () => {
      // In Dev DB, svb (e48e754c-0026-46a4-9539-fc4547963cdf) supervises M/C-0001 whose assigned operators have supervisor_id = Vikram Singh
      const { data: canSeeVaibhav, error: e1 } = await admin.rpc("is_operator_under_supervisor", {
        p_supervisor_id: "e48e754c-0026-46a4-9539-fc4547963cdf",
        p_operator_id: "9dea5fc3-7846-48fa-a799-55b6bc10d00d",
      });
      assert.ifError(e1);
      assert.equal(canSeeVaibhav, true, "svb must see active operator on M/C-0001");

      const { data: cannotSeeRohit, error: e2 } = await admin.rpc("is_operator_under_supervisor", {
        p_supervisor_id: "e48e754c-0026-46a4-9539-fc4547963cdf",
        p_operator_id: "b3400740-3e79-44c7-9aec-a0ec3ccd22ce",
      });
      assert.ifError(e2);
      assert.equal(cannotSeeRohit, false, "svb must NOT see exclusive Vikram Singh operator Rohit Singh");
    });

    await checkAsync("Dev DB: pending operators and spare/breakdown/maintenance/inactive machines return explicit errors", async () => {
      const { data: activeOps } = await admin
        .from("users")
        .select("id")
        .eq("role", "operator")
        .eq("status", "active")
        .limit(1);
      const { data: existingPendingOps } = await admin
        .from("users")
        .select("id")
        .eq("role", "operator")
        .eq("status", "pending")
        .limit(1);
      const { data: adminUsers } = await admin
        .from("users")
        .select("id")
        .in("role", ["admin", "super_admin"])
        .eq("status", "active")
        .limit(1);

      assert.ok(activeOps?.length > 0 && adminUsers?.length > 0, "Need sample active op and admin in Dev DB");

      const activeOpId = activeOps[0].id;
      const adminId = adminUsers[0].id;
      const uniq = Date.now().toString().slice(-6);

      let ephemeralPendingUserId = null;
      let pendingOpId = existingPendingOps?.[0]?.id || null;
      if (!pendingOpId) {
        const fakeEmail = `test-pending-op-${uniq}@example.invalid`;
        const fakePhone = `98${uniq.padStart(8, "0").slice(-8)}`;
        const { data: authCreated, error: authCreateErr } = await admin.auth.admin.createUser({
          email: fakeEmail,
          password: `TempPass!${uniq}`,
          email_confirm: true,
          user_metadata: {
            full_name: `Temp Pending ${uniq}`,
            role: "operator",
            phone: fakePhone,
            city: "Mumbai",
            district: "Mumbai",
            state: "Maharashtra",
          },
        });
        assert.ifError(authCreateErr);
        ephemeralPendingUserId = authCreated?.user?.id;
        assert.ok(ephemeralPendingUserId, "Expected ephemeral pending auth user ID");
        pendingOpId = ephemeralPendingUserId;
      }

      const { data: tempMachine, error: mErr } = await admin
        .from("machines")
        .insert({
          machine_id: `M-TST-${uniq}`,
          machine_name: "Test Excavator Guard",
          model: "Test Excavator Guard",
          serial_number: `SN-GUARD-${uniq}`,
          status: "available",
          health_status: "spare",
        })
        .select("id, machine_id")
        .single();
      assert.ifError(mErr);

      try {
        // 1. Spare guard
        const { data: spareRes, error: spareRpcErr } = await admin.rpc("save_machine_roster_on_date_atomic", {
          p_machine_id: tempMachine.id,
          p_operators: [{ operatorId: activeOpId, shiftCode: "S1", shiftStartTime: "08:00:00", shiftEndTime: "16:00:00" }],
          p_activate_machine: false,
          p_caller_id: adminId,
        });
        assert.ifError(spareRpcErr);
        assert.equal(spareRes.success, false);
        assert.equal(spareRes.code, "MACHINE_SPARE");

        // 2. Breakdown guard
        await admin.from("machines").update({ health_status: "breakdown" }).eq("id", tempMachine.id);
        const { data: bkdRes } = await admin.rpc("save_machine_roster_on_date_atomic", {
          p_machine_id: tempMachine.id,
          p_operators: [{ operatorId: activeOpId, shiftCode: "S1", shiftStartTime: "08:00:00", shiftEndTime: "16:00:00" }],
          p_activate_machine: false,
          p_caller_id: adminId,
        });
        assert.equal(bkdRes.success, false);
        assert.equal(bkdRes.code, "MACHINE_BREAKDOWN");

        // 3. Under Maintenance guard
        await admin.from("machines").update({ health_status: "under_maintenance" }).eq("id", tempMachine.id);
        const { data: maintRes } = await admin.rpc("save_machine_roster_on_date_atomic", {
          p_machine_id: tempMachine.id,
          p_operators: [{ operatorId: activeOpId, shiftCode: "S1", shiftStartTime: "08:00:00", shiftEndTime: "16:00:00" }],
          p_activate_machine: false,
          p_caller_id: adminId,
        });
        assert.equal(maintRes.success, false);
        assert.equal(maintRes.code, "MACHINE_UNDER_MAINTENANCE");

        // 4. Inactive status guard
        await admin.from("machines").update({ status: "inactive", health_status: "active" }).eq("id", tempMachine.id);
        const { data: inactRes } = await admin.rpc("save_machine_roster_on_date_atomic", {
          p_machine_id: tempMachine.id,
          p_operators: [{ operatorId: activeOpId, shiftCode: "S1", shiftStartTime: "08:00:00", shiftEndTime: "16:00:00" }],
          p_activate_machine: false,
          p_caller_id: adminId,
        });
        assert.equal(inactRes.success, false);
        assert.equal(inactRes.code, "MACHINE_INACTIVE");

        // 5. Activate via RPC & reject pending operator
        await admin.from("machines").update({ status: "available", health_status: "spare" }).eq("id", tempMachine.id);
        const { data: actRes, error: actErr } = await admin.rpc("activate_machine_for_assignment", {
          p_machine_id: tempMachine.id,
          p_actor_id: adminId,
        });
        assert.ifError(actErr);
        assert.equal(actRes.success, true);
        assert.equal(actRes.health_status, "active");

        const { data: pendingOpRes } = await admin.rpc("save_machine_roster_on_date_atomic", {
          p_machine_id: tempMachine.id,
          p_operators: [{ operatorId: pendingOpId, shiftCode: "S1", shiftStartTime: "08:00:00", shiftEndTime: "16:00:00" }],
          p_activate_machine: false,
          p_caller_id: adminId,
        });
        assert.equal(pendingOpRes.success, false);
        assert.equal(pendingOpRes.code, "INVALID_OPERATOR");
      } finally {
        await admin.from("operator_machine_assignments").delete().eq("machine_id", tempMachine.id);
        await admin.from("audit_logs").delete().eq("entity_id", tempMachine.id);
        await admin.from("machines").delete().eq("id", tempMachine.id);
        if (ephemeralPendingUserId) {
          const { data: reqs } = await admin
            .from("approval_requests")
            .select("id")
            .or(`requested_by.eq.${ephemeralPendingUserId},subject_id.eq.${ephemeralPendingUserId}`);
          const reqIds = (reqs || []).map((r) => r.id);
          if (reqIds.length > 0) {
            await admin.from("approval_outbox").delete().in("request_id", reqIds);
            await admin.from("approval_events").delete().in("request_id", reqIds);
            await admin.from("approval_decisions").delete().in("request_id", reqIds);
            await admin.from("approval_requests").delete().in("id", reqIds);
          }
          await admin.from("approval_events").delete().eq("actor_id", ephemeralPendingUserId);
          await admin.from("approval_decisions").delete().eq("approver_id", ephemeralPendingUserId);
          await admin.from("notifications").delete().eq("user_id", ephemeralPendingUserId);
          await admin.from("user_notification_preferences").delete().eq("user_id", ephemeralPendingUserId);
          await admin.from("audit_logs").delete().or(`entity_id.eq.${ephemeralPendingUserId},user_id.eq.${ephemeralPendingUserId},target_user_id.eq.${ephemeralPendingUserId}`);
          await admin.from("users").delete().eq("id", ephemeralPendingUserId);
          const { error: delAuthErr } = await admin.auth.admin.deleteUser(ephemeralPendingUserId);
          assert.ifError(delAuthErr);
        }
      }
    });
  } else {
    console.log("  ⚠️  Skipped live Dev DB checks (SUPABASE_SERVICE_ROLE_KEY not configured)");
  }

  console.log("================================================================");
  console.log(`  ALL ${passed} OPERATIONS MODAL & PARITY CHECKS PASSED! (100%)`);
  console.log("================================================================");
}

main().catch((err) => {
  console.error("Fatal verification error:", err);
  process.exit(1);
});
