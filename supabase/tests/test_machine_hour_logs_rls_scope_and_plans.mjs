#!/usr/bin/env node
/**
 * Migration 269 - machine_hour_logs RLS scope + InitPlan regression suite.
 *
 * Proves that the rewritten policies on public.machine_hour_logs:
 *   1. keep the EXACT same logical predicate (no policy was weakened),
 *   2. are enforced end-to-end through PostgREST with real user JWTs (not service role),
 *   3. deny every negative authorization case in the security review matrix.
 *
 * The suite creates isolated fixtures (auth users + clients + machines + assignments + logs)
 * under the RLS269- marker and removes every one of them in a finally block.
 *
 * Run: node supabase/tests/test_machine_hour_logs_rls_scope_and_plans.mjs
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createClient } from '@supabase/supabase-js';
import {
  deleteEphemeralClients,
  deleteEphemeralMachines,
  deleteEphemeralUsersByIds,
  sweepStaleTestUsersByEmailPrefixes,
} from '../../scripts/lib/dev-test-cleanup.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function loadEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, 'utf-8');
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf('=');
    if (idx === -1) continue;
    const key = trimmed.slice(0, idx).trim();
    let val = trimmed.slice(idx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

loadEnv(path.resolve(__dirname, '../../.env'));
loadEnv(path.resolve(__dirname, '../../.env.local'));
loadEnv(path.resolve(__dirname, '../../apps/web/.env.local'));

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
const SECRET_KEY = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const ANON_KEY =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ||
  SECRET_KEY;

if (!SUPABASE_URL || !SECRET_KEY) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SECRET_KEY in environment.');
  process.exit(1);
}

const admin = createClient(SUPABASE_URL, SECRET_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const MARKER = 'RLS269';
const PASSWORD = `Rls269!${Math.random().toString(36).slice(2)}aA1`;
// Logs are anchored to completed IST days so the "cannot log before shift end" trigger can
// never fire based on the wall-clock hour the suite happens to run at.
const DAY = (offset) => new Date(Date.now() - offset * 86_400_000).toISOString().slice(0, 10);
const TODAY = DAY(0);
const D1 = DAY(1);   // fixture logs
const D2 = DAY(2);   // authorized assisted / fleet-wide inserts
const VALID_FROM = DAY(5);

let passed = 0;
let failed = 0;
function assert(condition, name, extra = '') {
  if (condition) {
    console.log(`PASS: ${name}`);
    passed++;
  } else {
    console.error(`FAIL: ${name} ${extra}`);
    failed++;
  }
}

const state = {
  authUserIds: [],
  userIds: [],
  clientIds: [],
  machineIds: [],
  assignmentIds: [],
  csIds: [],
  logIds: [],
  reviewIds: [],
};

async function createActor(role, slug) {
  const email = `${MARKER.toLowerCase()}-${slug}-${Date.now()}@test.invalid`;
  // public.handle_new_user() mirrors auth.users into public.users and only accepts the
  // canonical signup roles, so admin/super_admin are created through the "operator" path and
  // promoted with the service role afterwards.
  const signupRole = role === 'admin' || role === 'super_admin' ? 'operator' : role;
  const { data: created, error: authErr } = await admin.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
    user_metadata: {
      full_name: `${MARKER} ${slug}`,
      role: signupRole,
      city: 'Mumbai',
      district: 'Mumbai',
      state: 'Maharashtra',
    },
  });
  if (authErr || !created?.user) throw new Error(`createUser(${slug}): ${authErr?.message}`);
  state.authUserIds.push(created.user.id);
  state.userIds.push(created.user.id);

  const { data: existing } = await admin
    .from('users')
    .select('id')
    .eq('id', created.user.id)
    .maybeSingle();

  if (!existing) {
    const { error: rowErr } = await admin.from('users').insert({
      id: created.user.id,
      email,
      full_name: `${MARKER} ${slug}`,
      role: signupRole,
      status: 'active',
      city: 'Mumbai',
      district: 'Mumbai',
      state: 'Maharashtra',
    });
    if (rowErr) throw new Error(`users insert(${slug}): ${rowErr.message}`);
  }

  // The signup trigger creates most accounts as 'pending'; authorization tests need active
  // accounts, and admin/super_admin must be promoted past the signup-role allow-list.
  const { error: promoteErr } = await admin
    .from('users')
    .update({ role, status: 'active' })
    .eq('id', created.user.id);
  if (promoteErr) throw new Error(`users promote(${slug}): ${promoteErr.message}`);

  const userClient = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: session, error: signErr } = await userClient.auth.signInWithPassword({ email, password: PASSWORD });
  if (signErr || !session?.session) throw new Error(`signIn(${slug}): ${signErr?.message}`);

  return createClient(SUPABASE_URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${session.session.access_token}` } },
  });
}

async function cleanup() {
  // Self-healing sweep: an interrupted run must not leave fixtures that block the next run.
  const emailPrefix = `${MARKER.toLowerCase()}-`;
  if (state.reviewIds.length) await admin.from('machine_log_reviews').delete().in('id', state.reviewIds);
  await admin.from('machine_log_reviews').delete().like('review_notes', `${MARKER}%`);
  if (state.logIds.length) await admin.from('machine_hour_logs').delete().in('id', state.logIds);
  await admin.from('machine_hour_logs').delete().like('remarks', `${MARKER}%`);
  if (state.assignmentIds.length) await admin.from('operator_machine_assignments').delete().in('id', state.assignmentIds);
  if (state.csIds.length) await admin.from('client_supervisors').delete().in('id', state.csIds);

  const { data: staleMachines } = await admin.from('machines').select('id').like('machine_id', `${MARKER}%`);
  const allMachineIds = [...new Set([...state.machineIds, ...(staleMachines || []).map((m) => m.id)])];
  await deleteEphemeralMachines(admin, allMachineIds);

  const { data: staleClients } = await admin.from('clients').select('id').like('code', `${MARKER}%`);
  const allClientIds = [...new Set([...state.clientIds, ...(staleClients || []).map((c) => c.id)])];
  await deleteEphemeralClients(admin, allClientIds);

  await deleteEphemeralUsersByIds(admin, [...state.userIds, ...state.authUserIds]);
  await sweepStaleTestUsersByEmailPrefixes(admin, [emailPrefix]);
}

async function run() {
  console.log('=================================================================');
  console.log(' Migration 269: machine_hour_logs RLS scope + InitPlan suite');
  console.log('=================================================================');

  await cleanup();
  state.authUserIds = []; state.userIds = []; state.clientIds = [];
  state.machineIds = []; state.assignmentIds = []; state.csIds = []; state.logIds = [];
  state.reviewIds = [];
  state.reviewIds = [];

  // ---------------------------------------------------------------- fixtures
  const op1 = await createActor('operator', 'op1');
  const op2 = await createActor('operator', 'op2');
  const sup = await createActor('supervisor', 'sup');
  const mgr = await createActor('manager', 'mgr');
  const adm = await createActor('admin', 'adm');
  const hr = await createActor('hr', 'hr');
  const sa = await createActor('super_admin', 'sa');

  const ids = (i) => state.userIds[i];
  const [OP1, OP2, SUP, MGR, ADM, HR, SA] = state.userIds;

  const { data: clients, error: clientErr } = await admin.from('clients').insert([
    { code: `${MARKER}-A`, company_name: `${MARKER} Client A`, street: 'Test Street 1', city: 'Mumbai', state: 'Maharashtra' },
    { code: `${MARKER}-B`, company_name: `${MARKER} Client B`, street: 'Test Street 2', city: 'Pune', state: 'Maharashtra' },
  ]).select('id, code');
  if (clientErr) throw new Error(`clients insert: ${clientErr.message}`);
  state.clientIds = clients.map((c) => c.id);
  const [CLIENT_A, CLIENT_B] = state.clientIds;

  const { data: machines, error: machineErr } = await admin.from('machines').insert([
    { machine_id: `${MARKER}-MA`, machine_name: `${MARKER} Machine A`, serial_number: `${MARKER}-SNA`, client_id: CLIENT_A, current_supervisor_id: SUP, health_status: 'active' },
    { machine_id: `${MARKER}-MC`, machine_name: `${MARKER} Machine C`, serial_number: `${MARKER}-SNC`, client_id: CLIENT_A, health_status: 'active' },
    { machine_id: `${MARKER}-MB`, machine_name: `${MARKER} Machine B`, serial_number: `${MARKER}-SNB`, client_id: CLIENT_B, health_status: 'active' },
  ]).select('id, machine_id');
  if (machineErr) throw new Error(`machines insert: ${machineErr.message}`);
  state.machineIds = machines.map((m) => m.id);
  const [MACHINE_A, MACHINE_C, MACHINE_B] = state.machineIds;

  const { data: cs, error: csErr } = await admin.from('client_supervisors')
    .insert({ client_id: CLIENT_A, supervisor_id: SUP }).select('id');
  if (csErr) throw new Error(`client_supervisors insert: ${csErr.message}`);
  state.csIds = cs.map((r) => r.id);

  const { data: oma, error: omaErr } = await admin.from('operator_machine_assignments').insert([
    { machine_id: MACHINE_A, operator_id: OP1, shift_start_time: '06:00:00', shift_end_time: '07:00:00', is_active: true, assigned_by: SUP, valid_from: VALID_FROM },
    { machine_id: MACHINE_C, operator_id: OP1, shift_start_time: '13:00:00', shift_end_time: '17:00:00', is_active: true, assigned_by: SUP, valid_from: VALID_FROM },
    { machine_id: MACHINE_B, operator_id: OP2, shift_start_time: '06:00:00', shift_end_time: '07:00:00', is_active: true, assigned_by: SA, valid_from: VALID_FROM },
    { machine_id: MACHINE_B, operator_id: OP2, shift_start_time: '08:00:00', shift_end_time: '12:00:00', is_active: true, assigned_by: SA, valid_from: VALID_FROM },
  ]).select('id');
  if (omaErr) throw new Error(`operator_machine_assignments insert: ${omaErr.message}`);
  state.assignmentIds = oma.map((r) => r.id);

  const { data: logs, error: logErr } = await admin.from('machine_hour_logs').insert([
    { machine_id: MACHINE_A, operator_id: OP1, client_id: CLIENT_A, log_date: D1, entered_by: OP1, remarks: `${MARKER} L1`, start_meter: 100, end_meter: 110, start_time: '06:00', end_time: '07:00' },
    { machine_id: MACHINE_C, operator_id: OP1, client_id: CLIENT_A, log_date: D1, entered_by: OP1, remarks: `${MARKER} L3`, start_meter: 200, end_meter: 210, start_time: '13:00', end_time: '17:00' },
    { machine_id: MACHINE_B, operator_id: OP2, client_id: CLIENT_B, log_date: D1, entered_by: OP2, remarks: `${MARKER} L2`, start_meter: 300, end_meter: 310, start_time: '06:00', end_time: '07:00' },
  ]).select('id, remarks');
  if (logErr) throw new Error(`machine_hour_logs insert: ${logErr.message}`);
  state.logIds = logs.map((l) => l.id);
  const L1 = logs.find((l) => l.remarks.endsWith('L1'))?.id;
  const L2 = logs.find((l) => l.remarks.endsWith('L2'))?.id;
  const L3 = logs.find((l) => l.remarks.endsWith('L3'))?.id;
  assert(!!L1 && !!L2 && !!L3, 'Fixtures created: 3 logs across 2 clients / 3 machines');

  // trg_auto_flag_machine_hour_log_reviews() files one review per inserted log, so the
  // fixture reviews already exist - read them back instead of inserting duplicates.
  const { data: reviews, error: reviewErr } = await admin
    .from('machine_log_reviews')
    .select('id, log_id, status')
    .in('log_id', [L1, L2, L3]);
  if (reviewErr) throw new Error(`machine_log_reviews select: ${reviewErr.message}`);
  state.reviewIds = reviews.map((r) => r.id);
  assert(
    reviews.length === 3 && new Set(reviews.map((r) => r.log_id)).size === 3,
    `Fixtures created: one auto-flagged review per log (got ${reviews.length})`,
  );
  const expectedStatus = (logId) => reviews.find((r) => r.log_id === logId)?.status;

  // NOTE: the policy-definition guard (no per-row helper calls, no USING (true)) is asserted
  // by supabase/tests/verify_269_rls_scope_policies.sql because pg_catalog is not exposed
  // through PostgREST. This suite proves the behaviour with real user JWTs.

  // -------------------------------------------------------- read matrix
  const countLogs = async (client, filterColumn, filterValue) => {
    const q = client.from('machine_hour_logs').select('id, remarks', { count: 'exact' });
    const { data, error } = filterColumn ? await q.eq(filterColumn, filterValue) : await q;
    return { rows: data ?? [], error, count: data?.length ?? 0 };
  };

  const op1All = await countLogs(op1);
  assert(!op1All.error, 'Operator can read machine_hour_logs (RLS applied)', op1All.error?.message);
  assert(op1All.count === 2, `Operator sees exactly own 2 logs (got ${op1All.count})`);
  const op1SeeL2 = await countLogs(op1, 'id', L2);
  assert(op1SeeL2.count === 0, "NEGATIVE: operator cannot read another operator's log");

  const op2All = await countLogs(op2);
  assert(op2All.count === 1, `Operator 2 sees exactly own 1 log (got ${op2All.count})`);
  const op2SeeL1 = await countLogs(op2, 'id', L1);
  assert(op2SeeL1.count === 0, 'NEGATIVE: operator cannot read a log from an unsupervised machine');

  const supAll = await countLogs(sup);
  assert(!supAll.error, 'Supervisor can read machine_hour_logs', supAll.error?.message);
  assert(supAll.count === 2, `Supervisor sees supervised client + direct machine logs only (got ${supAll.count})`);
  const supSeeL2 = await countLogs(sup, 'id', L2);
  assert(supSeeL2.count === 0, 'NEGATIVE: supervisor cannot read an unsupervised client/machine log');
  const supSeeL1 = await countLogs(sup, 'id', L1);
  assert(supSeeL1.count === 1, 'Supervisor reads a directly supervised machine log');
  const supSeeL3 = await countLogs(sup, 'id', L3);
  assert(supSeeL3.count === 1, 'Supervisor reads a client-inherited machine log');

  // parity: the number the RLS-filtered supervisor sees must equal the number the
  // documented predicate returns when evaluated with service role.
  const { count: expectedSup } = await admin
    .from('machine_hour_logs')
    .select('id', { count: 'exact', head: true })
    .in('machine_id', [MACHINE_A, MACHINE_C]);
  assert(expectedSup === supAll.count, `Predicate parity: supervisor count ${supAll.count} == expected ${expectedSup}`);

  for (const [label, client] of [['manager', mgr], ['admin', adm], ['hr', hr], ['super_admin', sa]]) {
    const res = await countLogs(client);
    assert(!res.error && res.count >= 3, `${label} can read the whole fleet (got ${res.count})`, res.error?.message);
  }


  // ---------------------------------------------- read-model (view) exposure
  // Migration 270: public.machine_hour_log_effective must now execute with caller rights
  // (security_invoker) and machine_log_reviews select must be scoped to visible logs.
  const countView = async (client) => {
    const { data, error } = await client.from('machine_hour_log_effective').select('id', { count: 'exact' });
    return { rows: data ?? [], error, count: data?.length ?? 0 };
  };

  for (const [label, client] of [['operator', op1], ['operator 2', op2], ['supervisor', sup], ['manager', mgr], ['admin', adm], ['hr', hr], ['super_admin', sa]]) {
    const base = await countLogs(client);
    const view = await countView(client);
    assert(!view.error && view.count === base.count, `View parity: ${label} sees ${base.count} rows through machine_hour_log_effective`, view.error?.message);
  }

  const op1ViewReview = await op1.from('machine_hour_log_effective').select('id, review_status').eq('id', L1);
  assert(
    !op1ViewReview.error && op1ViewReview.data?.[0]?.review_status === expectedStatus(L1),
    'Review status still resolves through the view for the log owner',
    op1ViewReview.error?.message,
  );
  const op2ViewL1 = await op2.from('machine_hour_log_effective').select('id').eq('id', L1);
  assert((op2ViewL1.data ?? []).length === 0, 'NEGATIVE: operator cannot read a foreign log through the view');

  const op2ForeignReview = await op2.from('machine_log_reviews').select('id').eq('log_id', L1);
  assert((op2ForeignReview.data ?? []).length === 0, 'NEGATIVE: operator cannot read reviews of invisible logs');
  const op2OwnReview = await op2.from('machine_log_reviews').select('id').eq('log_id', L2);
  assert((op2OwnReview.data ?? []).length === 1, 'Operator reads the review of a visible own log');

  // Migration 283 replaced FOR ALL on machine_log_reviews with command-specific policies so SELECT
  // inherits the parent machine_hour_logs visibility scope: management roles (mgr/adm/hr/sa) read
  // every review row, while supervisors only read reviews belonging to logs inside their scope.
  const { data: allReviewRows, error: allReviewErr } = await admin.from('machine_log_reviews').select('id');
  assert(!allReviewErr, 'Control: service role reads machine_log_reviews', allReviewErr?.message);
  const expectedAllReviews = allReviewRows?.length ?? 0;
  for (const [label, client] of [['manager', mgr], ['admin', adm], ['hr', hr], ['super_admin', sa]]) {
    const res = await client.from('machine_log_reviews').select('id');
    assert(
      (res.data ?? []).length === expectedAllReviews,
      `${label} direct review read matches management visibility (${expectedAllReviews} rows)`,
      res.error?.message,
    );
  }
  const supScopedReview = await sup.from('machine_log_reviews').select('id').eq('log_id', L1);
  assert((supScopedReview.data ?? []).length === 1, 'Supervisor reads review of in-scope log L1');
  const supForeignReview = await sup.from('machine_log_reviews').select('id').eq('log_id', L2);
  assert((supForeignReview.data ?? []).length === 0, 'NEGATIVE: supervisor cannot read review of out-of-scope log L2');
  const supViewForeign = await sup.from('machine_hour_log_effective').select('id').eq('id', L2);
  assert((supViewForeign.data ?? []).length === 0, 'NEGATIVE: supervisor cannot reach a foreign log through the view');

  const anonClient = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const anonView = await countView(anonClient);
  assert(
    !!anonView.error && (anonView.error.code === '42501' || /permission denied/i.test(anonView.error.message)),
    'NEGATIVE: anon holds no SELECT on machine_hour_log_effective',
    anonView.error?.message,
  );

  const viewUpdate = await mgr.from('machine_hour_log_effective').update({ remarks: `${MARKER} tampered` }).eq('id', L1).select('id');
  assert(!!viewUpdate.error, 'NEGATIVE: read model is not updatable', viewUpdate.error?.message);

  // ------------------------------------------------------ write matrix
  const insertLog = (client, machineId, operatorId, remarks, startTime = '08:00', endTime = '12:00', logDate = TODAY) =>
    client.from('machine_hour_logs').insert({
      machine_id: machineId,
      operator_id: operatorId,
      log_date: logDate,
      entered_by: operatorId,
      remarks,
      start_meter: 500,
      end_meter: 510,
      start_time: startTime,
      end_time: endTime,
    });

  const hrInsert = await insertLog(hr, MACHINE_A, OP1, `${MARKER} hr-write`);
  assert(!!hrInsert.error, 'NEGATIVE: HR is read-only and cannot insert a log', hrInsert.error?.message);

  const op1Foreign = await insertLog(op1, MACHINE_A, OP2, `${MARKER} op1-spoof`);
  assert(!!op1Foreign.error, 'NEGATIVE: operator cannot insert a log for another operator', op1Foreign.error?.message);

  const op1Outside = await insertLog(op1, MACHINE_B, OP1, `${MARKER} op1-outside`);
  assert(!!op1Outside.error, 'NEGATIVE: operator cannot insert a log on an unassigned machine', op1Outside.error?.message);

  const supUnsupervised = await insertLog(sup, MACHINE_A, OP2, `${MARKER} sup-unsupervised`);
  assert(!!supUnsupervised.error, 'NEGATIVE: supervised entry outside supervision scope is rejected', supUnsupervised.error?.message);

  const supOutsideMachine = await insertLog(sup, MACHINE_B, OP1, `${MARKER} sup-outside-machine`);
  assert(!!supOutsideMachine.error, 'NEGATIVE: supervisor cannot write on an unsupervised machine', supOutsideMachine.error?.message);

  const supAllowed = await insertLog(sup, MACHINE_C, OP1, `${MARKER} sup-assisted-ok`, '13:00', '17:00', D2);
  assert(!supAllowed.error, 'Supervisor can write for a supervised operator (assisted entry)', supAllowed.error?.message);

  const mgrInsert = await insertLog(mgr, MACHINE_B, OP2, `${MARKER} mgr-ok`, '08:00', '12:00', D2);
  assert(!mgrInsert.error, 'Manager can write fleet-wide', mgrInsert.error?.message);

  // ------------------------------------------------------ delete matrix
  // machine_hour_logs has NO DELETE policy in the pre-269 schema and none is added by 269,
  // so a direct client delete must affect 0 rows for EVERY role - including super_admin.
  const deleteLog = (client, id) => client.from('machine_hour_logs').delete().eq('id', id).select('id');
  for (const [label, client] of [['operator', op1], ['supervisor', sup], ['manager', mgr], ['admin', adm], ['hr', hr]]) {
    const res = await deleteLog(client, L3);
    assert(!!res.error || (res.data ?? []).length === 0, `NEGATIVE: ${label} cannot delete a machine_hour_log`, res.error?.message);
  }

  // ------------------------------------------------- spoofed actor claim
  const spoof = await op1.rpc('assert_operations_actor', { p_claimed_actor_id: OP2 });
  assert(
    !!spoof.error && (spoof.error.code === '42501' || /FORBIDDEN/i.test(spoof.error.message)),
    'NEGATIVE: spoofed actor parameter rejected by assert_operations_actor',
    spoof.error?.message,
  );
  const legitActor = await op1.rpc('assert_operations_actor', { p_claimed_actor_id: OP1 });
  assert(!legitActor.error, 'assert_operations_actor accepts the real caller identity', legitActor.error?.message);

  const saDelete = await deleteLog(sa, L2);
  assert(
    !!saDelete.error || (saDelete.data ?? []).length === 0,
    'NEGATIVE: super_admin cannot delete a log directly under RLS (no DELETE policy; deletes are service-role/RPC only)',
    saDelete.error?.message,
  );

  const stillThere = await admin.from('machine_hour_logs').select('id').eq('id', L2);
  assert((stillThere.data ?? []).length === 1, 'Log L2 still present after all delete attempts');
}

try {
  await run();
} catch (err) {
  console.error(`FATAL: ${err.message}`);
  failed++;
} finally {
  await cleanup();
  console.log('-----------------------------------------------------------------');
  console.log(`RESULT: ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}