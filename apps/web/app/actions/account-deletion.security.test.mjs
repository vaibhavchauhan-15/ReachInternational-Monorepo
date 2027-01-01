import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire, isBuiltin, registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEB_ROOT = path.resolve(__dirname, '../..');
const MONOREPO_ROOT = path.resolve(WEB_ROOT, '../..');

const requireFromWeb = createRequire(path.join(WEB_ROOT, 'package.json'));

const state = (globalThis.__ACCOUNT_DELETION_TEST_STATE__ = {
  currentUser: null,
  users: [],
  accountDeletionRequests: [],
  profileChangeRequests: [],
  approvalRequests: [],
  operatorAssignments: [],
  machines: [],
  auditLogs: [],
  rpcCalls: [],
  revalidatedPaths: [],
  revalidatedTags: [],
});

function resolveWithExtension(basePath) {
  const candidates = [
    basePath,
    `${basePath}.ts`,
    `${basePath}.tsx`,
    `${basePath}.mts`,
    `${basePath}.js`,
    `${basePath}.mjs`,
    path.join(basePath, 'index.ts'),
    path.join(basePath, 'index.tsx'),
    path.join(basePath, 'index.js'),
    path.join(basePath, 'index.mjs'),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return pathToFileURL(candidate).href;
      }
    } catch {
      // ignore
    }
  }
  return null;
}

const VIRTUAL_MOCKS = {
  'server-only': `export {};`,
  'next/cache': `
    export function revalidatePath(p) {
      globalThis.__ACCOUNT_DELETION_TEST_STATE__.revalidatedPaths.push(p);
    }
    export function revalidateTag(t) {
      globalThis.__ACCOUNT_DELETION_TEST_STATE__.revalidatedTags.push(t);
    }
    export function unstable_cache(fn) { return fn; }
  `,
  '@/lib/dal': `
    export async function getCurrentUserOrNull() {
      return globalThis.__ACCOUNT_DELETION_TEST_STATE__.currentUser;
    }
  `,
  '@/lib/audit': `
    export async function logAudit(entry) {
      globalThis.__ACCOUNT_DELETION_TEST_STATE__.auditLogs.push(entry);
    }
  `,
  '@/lib/cache/tags': `
    export const TAGS = { users: 'users', dashboard: 'dashboard' };
  `,
  '@/lib/server/approval-engine-bridge': `
    export async function submitToApprovalEngineSafely(payload) {
      globalThis.__ACCOUNT_DELETION_TEST_STATE__.rpcCalls.push({ fn: 'submitToApprovalEngineSafely', payload });
      return { success: true };
    }
  `,
  '@/lib/supabase/admin': `
    function matchFilters(row, filters) {
      return filters.every((f) => {
        const val = row[f.col];
        if (f.op === 'eq') return val === f.val;
        if (f.op === 'ilike') return String(val ?? '').toLowerCase() === String(f.val ?? '').toLowerCase();
        if (f.op === 'in') return f.val.includes(val);
        if (f.op === 'arrayContains') {
          return String(val ?? '').includes(f.val);
        }
        if (f.op === 'contains') {
          return Object.entries(f.val || {}).every(([k, v]) => val && val[k] === v);
        }
        return true;
      });
    }

    function getTableRows(table) {
      const s = globalThis.__ACCOUNT_DELETION_TEST_STATE__;
      if (table === 'account_deletion_requests') return s.accountDeletionRequests;
      if (table === 'profile_change_requests') return s.profileChangeRequests;
      if (table === 'approval_requests') return s.approvalRequests;
      if (table === 'users') return s.users;
      if (table === 'operator_machine_assignments') return s.operatorAssignments;
      if (table === 'machines') return s.machines;
      return [];
    }

    function createBuilder(table) {
      const filters = [];
      let updateValues = null;
      let wantSelect = false;
      let singleMode = null;

      const exec = () => {
        const rows = getTableRows(table);
        const matched = rows.filter((r) => matchFilters(r, filters));

        if (updateValues !== null) {
          for (const row of matched) {
            Object.assign(row, updateValues);
          }
          const resultRows = matched.map((r) => ({ ...r }));
          if (singleMode === 'maybeSingle') {
            return { data: resultRows[0] ?? null, error: null };
          }
          if (singleMode === 'single') {
            return resultRows.length === 1
              ? { data: resultRows[0], error: null }
              : { data: null, error: { message: 'Expected single row' } };
          }
          return { data: wantSelect ? resultRows : null, error: null };
        }

        const cloned = matched.map((r) => ({ ...r }));
        if (singleMode === 'maybeSingle') {
          return { data: cloned[0] ?? null, error: null };
        }
        if (singleMode === 'single') {
          return cloned.length === 1
            ? { data: cloned[0], error: null }
            : { data: null, error: { message: 'Not found' } };
        }
        return { data: cloned, error: null };
      };

      const builder = {
        select() {
          wantSelect = true;
          return builder;
        },
        update(vals) {
          updateValues = vals;
          return builder;
        },
        eq(col, val) {
          filters.push({ op: 'eq', col, val });
          return builder;
        },
        ilike(col, val) {
          filters.push({ op: 'ilike', col, val });
          return builder;
        },
        in(col, val) {
          filters.push({ op: 'in', col, val });
          return builder;
        },
        contains(col, val) {
          filters.push({ op: val?.type ? 'contains' : 'arrayContains', col, val });
          return builder;
        },
        maybeSingle() {
          singleMode = 'maybeSingle';
          return Promise.resolve(exec());
        },
        single() {
          singleMode = 'single';
          return Promise.resolve(exec());
        },
        then(resolve, reject) {
          return Promise.resolve(exec()).then(resolve, reject);
        },
      };
      return builder;
    }

    export function createSupabaseAdminClient() {
      return {
        from(table) {
          return createBuilder(table);
        },
        async rpc(fnName, args) {
          const s = globalThis.__ACCOUNT_DELETION_TEST_STATE__;
          s.rpcCalls.push({ fn: fnName, args });
          if (fnName === 'approval_decide') {
            const req = s.approvalRequests.find((r) => r.id === args.p_request_id);
            if (!req || req.status !== 'pending') {
              return { data: { success: false, error: 'Already decided' }, error: null };
            }
            req.status = args.p_decision === 'approve' ? 'approved' : 'rejected';
            req.version += 1;
            return { data: { success: true }, error: null };
          }
          if (fnName === 'approval_cancel') {
            const req = s.approvalRequests.find((r) => r.id === args.p_request_id);
            if (!req || req.status !== 'pending') {
              return { data: { success: false, error: 'Cannot cancel non-pending request' }, error: null };
            }
            req.status = 'cancelled';
            req.version += 1;
            return { data: { success: true }, error: null };
          }
          return { data: null, error: null };
        },
      };
    }
  `,
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (Object.hasOwn(VIRTUAL_MOCKS, specifier)) {
      return {
        url: `virtual-deletion-mock://${encodeURIComponent(specifier)}`,
        shortCircuit: true,
        format: 'module',
      };
    }

    if (isBuiltin(specifier)) {
      return nextResolve(specifier, context);
    }

    if (specifier.startsWith('@/')) {
      const target = resolveWithExtension(path.join(WEB_ROOT, specifier.slice(2)));
      if (target) return { url: target, shortCircuit: true };
    }

    if (specifier.startsWith('@reachinternational/')) {
      const pkg = specifier.slice('@reachinternational/'.length);
      const target = resolveWithExtension(path.join(MONOREPO_ROOT, 'packages', pkg, 'src/index.ts'));
      if (target) return { url: target, shortCircuit: true };
    }

    if ((specifier.startsWith('./') || specifier.startsWith('../')) && context.parentURL?.startsWith('file:')) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const target = resolveWithExtension(path.resolve(parentDir, specifier));
      if (target) return { url: target, shortCircuit: true };
    }

    return {
      url: pathToFileURL(requireFromWeb.resolve(specifier)).href,
      shortCircuit: true,
    };
  },
  load(url, context, nextLoad) {
    if (url.startsWith('virtual-deletion-mock://')) {
      const key = decodeURIComponent(url.slice('virtual-deletion-mock://'.length));
      return {
        format: 'module',
        source: VIRTUAL_MOCKS[key],
        shortCircuit: true,
      };
    }
    return nextLoad(url, context);
  },
});

const actions = await import('./account-deletion.ts');

const ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const OTHER_USER_ID = '33333333-3333-4333-8333-333333333333';

function resetState(status = 'pending', table = 'accountDeletionRequests') {
  state.currentUser = {
    id: ADMIN_ID,
    role: 'admin',
    full_name: 'Admin User',
    email: 'admin@reach.test',
  };
  state.users = [
    { id: USER_ID, role: 'operator', status: 'active', full_name: 'Op User', email: 'op@reach.test' },
    { id: OTHER_USER_ID, role: 'operator', status: 'active', full_name: 'Other Op', email: 'other@reach.test' },
  ];
  state.accountDeletionRequests = [];
  state.profileChangeRequests = [];
  state.approvalRequests = [
    {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      type_key: 'account_deletion',
      subject_id: USER_ID,
      status: status === 'pending' ? 'pending' : status,
      version: 1,
    },
  ];
  state.operatorAssignments = [];
  state.machines = [];
  state.auditLogs = [];
  state.rpcCalls = [];
  state.revalidatedPaths = [];
  state.revalidatedTags = [];

  const reqId = '44444444-4444-4444-8444-444444444444';
  if (table === 'accountDeletionRequests') {
    state.accountDeletionRequests.push({
      id: reqId,
      user_id: USER_ID,
      email: 'op@reach.test',
      status,
      admin_notes: status === 'approved' ? 'Original approved note' : 'Original state note',
      updated_at: '2026-12-30T10:00:00.000Z',
    });
  } else {
    state.profileChangeRequests.push({
      id: reqId,
      user_id: USER_ID,
      requested_data: { type: 'account_deletion', email: 'op@reach.test', full_name: 'Op User' },
      status,
      updated_at: '2026-12-30T10:00:00.000Z',
    });
  }
  return reqId;
}

test('rejectAccountDeletionRequestAction rejects transitions from non-pending statuses', async () => {
  for (const terminalStatus of ['approved', 'rejected', 'cancelled']) {
    const reqId = resetState(terminalStatus, 'accountDeletionRequests');
    const res = await actions.rejectAccountDeletionRequestAction(reqId, 'Late overwrite attempt');

    assert.equal(res.success, false, `Must block rejecting a ${terminalStatus} request`);
    assert.equal(state.accountDeletionRequests[0].status, terminalStatus, 'Row status must remain unchanged');
    assert.equal(state.accountDeletionRequests[0].admin_notes, terminalStatus === 'approved' ? 'Original approved note' : 'Original state note');
    assert.equal(state.auditLogs.length, 0, 'Blocked reject must not emit audit log');
  }
});

test('cancelMyAccountDeletionRequestAction blocks cancelling non-pending requests across both tables', async () => {
  for (const terminalStatus of ['approved', 'rejected', 'cancelled']) {
    for (const table of ['accountDeletionRequests', 'profileChangeRequests']) {
      const reqId = resetState(terminalStatus, table);
      state.currentUser = {
        id: USER_ID,
        role: 'operator',
        full_name: 'Op User',
        email: 'op@reach.test',
      };

      const res = await actions.cancelMyAccountDeletionRequestAction(reqId);
      assert.equal(res.success, false, `Must block cancelling a ${terminalStatus} request in ${table}`);
      assert.equal(state[table][0].status, terminalStatus, `Row in ${table} must stay ${terminalStatus}`);
    }
  }
});

test('approveAccountDeletionRequestAction blocks re-approving non-pending requests and does not deactivate user', async () => {
  for (const terminalStatus of ['approved', 'rejected', 'cancelled']) {
    const reqId = resetState(terminalStatus, 'accountDeletionRequests');
    const res = await actions.approveAccountDeletionRequestAction(reqId, USER_ID, 'Duplicate approve');

    assert.equal(res.success, false, `Must block approving a ${terminalStatus} request`);
    assert.equal(state.accountDeletionRequests[0].status, terminalStatus);
    assert.equal(state.users[0].status, 'active', 'User must not be deactivated on blocked transition');
  }
});

test('pending request reject, cancel, and approve succeed and synchronize approval_requests (subject_id = userId)', async () => {
  // 1. Approve pending
  const req1 = resetState('pending', 'accountDeletionRequests');
  const approveRes = await actions.approveAccountDeletionRequestAction(req1, USER_ID, 'Confirmed');
  assert.equal(approveRes.success, true);
  assert.equal(state.accountDeletionRequests[0].status, 'approved');
  assert.equal(state.users[0].status, 'inactive');
  assert.equal(state.approvalRequests[0].status, 'approved', 'Pending approval_requests row (keyed by subject_id = userId) must sync');

  // 2. Reject pending
  const req2 = resetState('pending', 'accountDeletionRequests');
  const rejectRes = await actions.rejectAccountDeletionRequestAction(req2, 'Invalid identity');
  assert.equal(rejectRes.success, true);
  assert.equal(state.accountDeletionRequests[0].status, 'rejected');
  assert.equal(state.approvalRequests[0].status, 'rejected', 'Pending approval_requests row must sync on reject');

  // 3. Cancel pending
  const req3 = resetState('pending', 'accountDeletionRequests');
  state.currentUser = {
    id: USER_ID,
    role: 'operator',
    full_name: 'Op User',
    email: 'op@reach.test',
  };
  const cancelRes = await actions.cancelMyAccountDeletionRequestAction(req3);
  assert.equal(cancelRes.success, true);
  assert.equal(state.accountDeletionRequests[0].status, 'cancelled');
  assert.equal(state.approvalRequests[0].status, 'cancelled', 'Pending approval_requests row must sync on cancel');
});
