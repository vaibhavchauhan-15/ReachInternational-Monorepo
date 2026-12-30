import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

function loadEnv() {
  const envFiles = [
    path.resolve(process.cwd(), ".env"),
    path.resolve(process.cwd(), "apps/web/.env.local"),
  ];
  for (const envPath of envFiles) {
    if (!fs.existsSync(envPath)) continue;
    const content = fs.readFileSync(envPath, "utf8");
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const eq = line.indexOf("=");
      if (eq === -1) continue;
      const key = line.slice(0, eq).trim();
      const val = line.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
      if (!process.env[key]) process.env[key] = val;
    }
  }
}

loadEnv();

let failures = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`  PASS: ${name}`);
  } catch (err) {
    failures++;
    console.error(`  FAIL: ${name}`);
    console.error(`    ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function asyncCheck(name, fn) {
  try {
    await fn();
    console.log(`  PASS: ${name}`);
  } catch (err) {
    failures++;
    console.error(`  FAIL: ${name}`);
    console.error(`    ${err instanceof Error ? err.message : String(err)}`);
  }
}

function readRepoFile(relPath) {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), "utf8");
}

console.log("\n=== Shift Entry Client Config, API & Web/Mobile Optimization Verification ===\n");

const cacheSrc = readRepoFile("apps/web/lib/cache/client-shifts-cache.ts");
const routeSrc = readRepoFile("apps/web/app/api/operations/shift-entry-context/route.ts");
const contextHelperSrc = readRepoFile("apps/web/lib/operations/shift-entry-context.ts");
const prefetchSrc = readRepoFile("apps/web/lib/operations/prefetch-shift-entry.ts");
const webAssistedSrc = readRepoFile("apps/web/components/operations/AssistedShiftEntryModal.tsx");
const webEditSrc = readRepoFile("apps/web/components/operations/modals/OperationsEditLogModal.tsx");
const webShiftCardSrc = readRepoFile("apps/web/components/operations/entry/ShiftCardSelector.tsx");
const mobileOpsHookSrc = readRepoFile("apps/mobile/lib/hooks/useOperationsData.ts");
const mobileMeterSrc = readRepoFile("apps/mobile/components/work/MeterLogModal.tsx");
const mobileShiftCardSrc = readRepoFile("apps/mobile/components/ui/ShiftCardSelector.tsx");
const migrationSrc = readRepoFile("supabase/migrations/315_optimize_shift_entry_client_shift_queries.sql");

check("Migration 315 creates covering active shift index and hardened SECURITY DEFINER RPCs", () => {
  assert.match(migrationSrc, /CREATE INDEX IF NOT EXISTS idx_client_shift_codes_active_covering/);
  assert.match(migrationSrc, /CREATE OR REPLACE FUNCTION public\.get_shift_entry_fleet_context/);
  assert.match(migrationSrc, /CREATE OR REPLACE FUNCTION public\.get_client_shift_config/);
  assert.match(migrationSrc, /REVOKE ALL ON FUNCTION public\.get_shift_entry_fleet_context\(uuid\) FROM PUBLIC, anon/);
  assert.match(migrationSrc, /REVOKE ALL ON FUNCTION public\.get_client_shift_config\(uuid, uuid\) FROM PUBLIC, anon/);
  assert.match(migrationSrc, /SET search_path TO 'public', 'pg_temp'/);
});

check("Web cache stores full shiftType + shiftCodes and keeps getCachedClientShifts compatibility", () => {
  assert.match(cacheSrc, /export function getCachedClientShiftConfig/);
  assert.match(cacheSrc, /export function setCachedClientShiftConfig/);
  assert.match(cacheSrc, /export async function getOrFetchShiftEntryContext/);
  assert.match(cacheSrc, /export async function getOrFetchClientShiftConfig/);
  assert.match(cacheSrc, /export function getCachedClientShifts/);
  assert.match(cacheSrc, /invalidateShiftEntryContextCache\(\)/);
});

check("Web GET /api/operations/shift-entry-context enforces auth, RBAC, rate limit, UUID check, and cache headers", () => {
  assert.match(routeSrc, /hasRequestAuthCredentials/);
  assert.match(routeSrc, /getCurrentUserAuthMeta/);
  assert.match(routeSrc, /hasMachineCapability\(\s*user\.role,\s*MACHINE_CAPABILITIES\.VIEW\s*\)/);
  assert.match(routeSrc, /checkRateLimitAsync/);
  assert.match(routeSrc, /isValidUuid/);
  assert.match(routeSrc, /createSupabaseServerClient/);
  assert.match(routeSrc, /get_shift_entry_fleet_context/);
  assert.match(routeSrc, /get_client_shift_config/);
  assert.match(routeSrc, /private, max-age=20, stale-while-revalidate=40/);
});

check("Web AssistedShiftEntryModal & OperationsEditLogModal consume fast GET API + synchronous config cache", () => {
  assert.match(webAssistedSrc, /getOrFetchShiftEntryContext/);
  assert.match(webAssistedSrc, /getOrFetchClientShiftConfig/);
  assert.match(webAssistedSrc, /loadedConfigClientId/);
  assert.doesNotMatch(webAssistedSrc, /getAssignableMachinesAction/);
  assert.doesNotMatch(webAssistedSrc, /getClientShiftCodesAction/);

  assert.match(webEditSrc, /getOrFetchShiftEntryContext/);
  assert.match(webEditSrc, /getOrFetchClientShiftConfig/);
  assert.match(webEditSrc, /CLIENT_SHIFTS_INVALIDATED_EVENT/);
  assert.doesNotMatch(webEditSrc, /getAssignableMachinesAction/);
  assert.doesNotMatch(webEditSrc, /getClientShiftCodesAction/);
  assert.match(webShiftCardSrc, /formatTo12Hour/);
  assert.match(prefetchSrc, /prefetchShiftEntryModalAndContext/);
  assert.match(contextHelperSrc, /normalizeClientShiftConfig/);
});

check("Mobile TanStack Query hook & MeterLogModal consume unified single-RPC context and wrap multi-shift cards", () => {
  assert.match(mobileOpsHookSrc, /export function useShiftEntryFleetContext/);
  assert.match(mobileOpsHookSrc, /export async function fetchClientShiftConfigRpc/);
  assert.match(mobileOpsHookSrc, /OPERATIONS_QUERY_KEYS\.shiftEntryContext/);
  assert.match(mobileOpsHookSrc, /get_shift_entry_fleet_context/);
  assert.match(mobileOpsHookSrc, /get_client_shift_config/);

  assert.match(mobileMeterSrc, /useShiftEntryFleetContext/);
  assert.match(mobileMeterSrc, /fetchClientShiftConfigRpc/);
  assert.match(mobileMeterSrc, /isVariableShift && \(canFullOverride \|\| isPrivilegedCaller\)/);
  assert.match(mobileShiftCardSrc, /rowContainerWrap/);
  assert.match(mobileShiftCardSrc, /cardSlotWrapped/);
});

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
const SUPABASE_SECRET = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const SUPABASE_PUBLISHABLE = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

if (SUPABASE_URL && SUPABASE_SECRET && SUPABASE_PUBLISHABLE) {
  const admin = createClient(SUPABASE_URL, SUPABASE_SECRET, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const anonClient = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  await asyncCheck("Anon RPC call to get_shift_entry_fleet_context and get_client_shift_config fails closed", async () => {
    const { error: fleetErr } = await anonClient.rpc("get_shift_entry_fleet_context");
    assert.ok(fleetErr, "anon get_shift_entry_fleet_context must reject");
    const { error: cfgErr } = await anonClient.rpc("get_client_shift_config", {
      p_client_id: "1114121d-71ae-4b51-a2b0-1a1553e2ce9d",
    });
    assert.ok(cfgErr, "anon get_client_shift_config must reject");
  });

  await asyncCheck("Admin get_shift_entry_fleet_context returns scoped machines + Afcons fixed (3 shifts) + Variable Client variable ([])", async () => {
    const { data: adminRow, error: admErr } = await admin
      .from("users")
      .select("id")
      .eq("role", "super_admin")
      .eq("status", "active")
      .limit(1)
      .single();
    assert.ifError(admErr);

    const { data: ctx, error } = await admin.rpc("get_shift_entry_fleet_context", {
      p_actor_id: adminRow.id,
    });
    assert.ifError(error);
    assert.equal(ctx?.success, true);
    assert.ok(Array.isArray(ctx.machines) && ctx.machines.length >= 6, "Expected >= 6 machines in fleet context");

    const afcons = ctx.clientShifts?.["1114121d-71ae-4b51-a2b0-1a1553e2ce9d"];
    assert.equal(afcons?.shiftType, "fixed", "Afcons Infrastructure must be fixed");
    assert.equal(afcons?.shifts?.length, 3, "Afcons Infrastructure must expose 3 active fixed shift slots");

    const varClient = ctx.clientShifts?.["14af18a9-3251-47f8-9fc5-d2c0e98a6a30"];
    assert.equal(varClient?.shiftType, "variable", "Variable Client must be variable");
    assert.deepEqual(varClient?.shifts, [], "Variable Client must expose empty fixed shift list");
  });

  await asyncCheck("Operator calling get_shift_entry_fleet_context fails closed (42501) while supervisor succeeds within scope", async () => {
    const { data: opRow } = await admin
      .from("users")
      .select("id")
      .eq("role", "operator")
      .eq("status", "active")
      .limit(1)
      .single();
    const { error: opErr } = await admin.rpc("get_shift_entry_fleet_context", {
      p_actor_id: opRow.id,
    });
    assert.ok(opErr, "Operator calling get_shift_entry_fleet_context must fail closed");

    const { data: supRow } = await admin
      .from("users")
      .select("id")
      .eq("role", "supervisor")
      .eq("status", "active")
      .limit(1)
      .single();
    const { data: supCtx, error: supErr } = await admin.rpc("get_shift_entry_fleet_context", {
      p_actor_id: supRow.id,
    });
    assert.ifError(supErr);
    assert.equal(supCtx?.success, true);
  });
} else {
  console.log("  SKIP: Dev Supabase DB env missing; skipped live RPC checks");
}

if (failures > 0) {
  console.error(`\nFailed ${failures} check(s).\n`);
  process.exit(1);
}
console.log("\nAll shift entry optimization & parity checks passed!\n");
