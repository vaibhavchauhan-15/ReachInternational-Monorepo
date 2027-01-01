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

const state = (globalThis.__PHASE4_ERASURE_TEST_STATE__ = {
  currentUser: null,
  users: [],
  userDocuments: [],
  documentChangeRequests: [],
  accountDeletionRequests: [],
  profileChangeRequests: [],
  approvalRequests: [],
  approvalOutbox: [],
  auditLogs: [],
  rpcCalls: [],
  authAdminDeleteCalls: [],
  authAdminUpdateCalls: [],
  removedStorage: { user_files: [], doc_staging: [] },
  storageBuckets: { user_files: {}, doc_staging: {} },
  revalidatedPaths: [],
  revalidatedTags: [],
});

function resolveWithExtension(basePath) {
  for (const candidate of [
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
  ]) {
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

function makeSupabaseClientMock(isAdmin = false) {
  function getTableRows(table) {
    const s = globalThis.__PHASE4_ERASURE_TEST_STATE__;
    if (table === 'users') return s.users;
    if (table === 'user_documents') return s.userDocuments;
    if (table === 'document_change_requests') return s.documentChangeRequests;
    if (table === 'account_deletion_requests') return s.accountDeletionRequests;
    if (table === 'profile_change_requests') return s.profileChangeRequests;
    if (table === 'approval_requests') return s.approvalRequests;
    if (table === 'approval_outbox') return s.approvalOutbox;
    return [];
  }

  function matchFilters(row, filters) {
    return filters.every((f) => {
      const val = row[f.col];
      if (f.op === 'eq') return val === f.val;
      if (f.op === 'ilike') return String(val ?? '').toLowerCase() === String(f.val ?? '').toLowerCase();
      if (f.op === 'in') return f.val.includes(val);
      if (f.op === 'is') return (f.val === null ? val == null : val === f.val);
      if (f.op === 'contains') {
        return Object.entries(f.val || {}).every(([k, v]) => val && val[k] === v);
      }
      return true;
    });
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
        const resRows = matched.map((r) => ({ ...r }));
        if (singleMode === 'maybeSingle') return { data: resRows[0] ?? null, error: null };
        if (singleMode === 'single') {
          return resRows.length === 1 ? { data: resRows[0], error: null } : { data: null, error: { message: 'Expected single row' } };
        }
        return { data: wantSelect ? resRows : null, error: null };
      }

      const cloned = matched.map((r) => ({ ...r }));
      if (singleMode === 'maybeSingle') return { data: cloned[0] ?? null, error: null };
      if (singleMode === 'single') {
        return cloned.length === 1 ? { data: cloned[0], error: null } : { data: null, error: { message: 'Not found' } };
      }
      return { data: cloned, error: null };
    };

    const builder = {
      select() { wantSelect = true; return builder; },
      update(vals) { updateValues = vals; return builder; },
      eq(col, val) { filters.push({ op: 'eq', col, val }); return builder; },
      ilike(col, val) { filters.push({ op: 'ilike', col, val }); return builder; },
      in(col, val) { filters.push({ op: 'in', col, val }); return builder; },
      is(col, val) { filters.push({ op: 'is', col, val }); return builder; },
      contains(col, val) { filters.push({ op: 'contains', col, val }); return builder; },
      order() { return builder; },
      limit() { return builder; },
      maybeSingle() { singleMode = 'maybeSingle'; return Promise.resolve(exec()); },
      single() { singleMode = 'single'; return Promise.resolve(exec()); },
      then(resolve, reject) { return Promise.resolve(exec()).then(resolve, reject); },
    };
    return builder;
  }

  return {
    from(table) {
      return createBuilder(table);
    },
    storage: {
      from(bucket) {
        return {
          async list(prefix) {
            const s = globalThis.__PHASE4_ERASURE_TEST_STATE__;
            return { data: s.storageBuckets[bucket]?.[prefix] ?? [], error: null };
          },
          async remove(paths) {
            const s = globalThis.__PHASE4_ERASURE_TEST_STATE__;
            s.removedStorage[bucket].push(...paths);
            return { data: paths.map((name) => ({ name })), error: null };
          },
        };
      },
    },
    auth: {
      admin: {
        async deleteUser(id) {
          globalThis.__PHASE4_ERASURE_TEST_STATE__.authAdminDeleteCalls.push(id);
          return { data: { user: null }, error: null };
        },
        async updateUserById(id, attrs) {
          globalThis.__PHASE4_ERASURE_TEST_STATE__.authAdminUpdateCalls.push({ id, attrs });
          return { data: { user: { id } }, error: null };
        },
      },
    },
    async rpc(fnName, args) {
      const s = globalThis.__PHASE4_ERASURE_TEST_STATE__;
      s.rpcCalls.push({ fn: fnName, args, isAdmin });

      if (fnName === 'anonymize_and_deactivate_user_atomic' || fnName === 'delete_or_deactivate_user_atomic') {
        const targetId = args.p_target_user_id;
        const user = s.users.find((u) => u.id === targetId);
        if (!user) return { data: null, error: { message: 'Target user not found' } };
        const userDocs = s.userDocuments
          .filter((d) => d.user_id === targetId)
          .flatMap((d) => [d.storage_path, d.thumb_path].filter(Boolean));
        const stagingDocs = s.documentChangeRequests
          .filter((d) => d.user_id === targetId)
          .flatMap((d) => [d.staging_path, d.staging_thumb_path].filter(Boolean));
        user.status = 'inactive';
        user.full_name = 'Deleted User';
        user.email = `deleted+${targetId}@anonymized.local`;
        user.aadhaar_number = null;
        user.license_number = null;
        s.userDocuments = s.userDocuments.filter((d) => d.user_id !== targetId);
        s.documentChangeRequests = s.documentChangeRequests.filter((d) => d.user_id !== targetId);
        return {
          data: {
            success: true,
            action: 'anonymized',
            user_id: targetId,
            auth_anonymized: true,
            storage_paths: { user_files: userDocs, doc_staging: stagingDocs },
            message: 'Account anonymized and deactivated.',
          },
          error: null,
        };
      }

      if (fnName === 'bulk_delete_or_deactivate_users_atomic') {
        const processedUsers = [];
        for (const uid of args.p_user_ids || []) {
          const user = s.users.find((u) => u.id === uid);
          if (user) {
            const userDocs = s.userDocuments
              .filter((d) => d.user_id === uid)
              .flatMap((d) => [d.storage_path, d.thumb_path].filter(Boolean));
            const stagingDocs = s.documentChangeRequests
              .filter((d) => d.user_id === uid)
              .flatMap((d) => [d.staging_path, d.staging_thumb_path].filter(Boolean));
            user.status = 'inactive';
            user.full_name = 'Deleted User';
            user.email = `deleted+${uid}@anonymized.local`;
            s.userDocuments = s.userDocuments.filter((d) => d.user_id !== uid);
            s.documentChangeRequests = s.documentChangeRequests.filter((d) => d.user_id !== uid);
            processedUsers.push({
              user_id: uid,
              storage_paths: { user_files: userDocs, doc_staging: stagingDocs },
            });
          }
        }
        return {
          data: {
            success: processedUsers.length > 0,
            total_requested: (args.p_user_ids || []).length,
            success_count: processedUsers.length,
            failed_count: (args.p_user_ids || []).length - processedUsers.length,
            processed_users: processedUsers,
            message: `Processed ${processedUsers.length} account(s).`,
          },
          error: null,
        };
      }

      if (fnName === 'approval_decide') {
        const req = s.approvalRequests.find((r) => r.id === args.p_request_id);
        if (!req || req.status !== 'pending') {
          return { data: { success: false, error: 'Already decided' }, error: null };
        }
        req.status = args.p_decision === 'approve' ? 'approved' : 'rejected';
        req.version += 1;
        if (req.type_key === 'account_deletion' && req.status === 'approved') {
          const uid = req.payload?.user_id || req.subject_id || req.requested_by;
          const user = s.users.find((u) => u.id === uid);
          if (user) {
            user.status = 'inactive';
            user.full_name = 'Deleted User';
            user.email = `deleted+${uid}@anonymized.local`;
          }
        }
        return { data: { success: true, status: req.status, version: req.version }, error: null };
      }

      return { data: { success: true }, error: null };
    },
  };
}

const VIRTUAL_MOCKS = {
  'server-only': `export {};`,
  'next/cache': `
    export function revalidatePath(p) { globalThis.__PHASE4_ERASURE_TEST_STATE__.revalidatedPaths.push(p); }
    export function revalidateTag(t) { globalThis.__PHASE4_ERASURE_TEST_STATE__.revalidatedTags.push(t); }
    export function unstable_cache(fn) { return fn; }
  `,
  '@/lib/dal': `
    export async function getCurrentUserOrNull() { return globalThis.__PHASE4_ERASURE_TEST_STATE__.currentUser; }
    export async function getCurrentUser() { return globalThis.__PHASE4_ERASURE_TEST_STATE__.currentUser; }
    export async function verifySession() {
      const u = globalThis.__PHASE4_ERASURE_TEST_STATE__.currentUser;
      return u ? { isAuth: true, userId: u.id, role: u.role } : { isAuth: false };
    }
    export async function requireRole(...roles) {
      const u = globalThis.__PHASE4_ERASURE_TEST_STATE__.currentUser;
      if (!u || !roles.includes(u.role)) throw new Error('Unauthorized');
      return u;
    }
  `,
  '@/lib/audit': `
    export async function logAudit(entry) { globalThis.__PHASE4_ERASURE_TEST_STATE__.auditLogs.push(entry); }
  `,
  '@/lib/cache': `
    export const CACHE_TAGS = { users: 'users', dashboard: 'dashboard', machineMeta: 'machineMeta' };
  `,
  '@/lib/cache/tags': `
    export const TAGS = {
      users: 'users',
      documents: 'documents',
      dashboard: 'dashboard',
      dashboardKpis: 'dashboardKpis',
      approvals: 'approvals',
      approvalsList: 'approvalsList',
      approvalsCounts: 'approvalsCounts',
      approvalDetail: (id) => 'approval:' + id,
    };
  `,
  '@/lib/server/approval-engine-bridge': `
    export async function submitToApprovalEngineSafely() { return { success: true }; }
  `,
  '@/lib/dal/approvals': `
    export async function getApprovalsListDAL() { return { items: [], counts: {} }; }
  `,
  '@/lib/data/users': `
    export async function getUserAssignedMachines() { return []; }
    export async function getUserAssignments() { return []; }
    export async function getUserSupervisedOperators() { return []; }
    export function canInspectUserProfile() { return true; }
    export async function getAuthorizedUserDetail() { return null; }
  `,
  '@/lib/queries/users': `
    export async function getUserList() { return []; }
  `,
  '@/lib/data/account-deletion': `
    export async function getPendingAccountDeletionForUser() { return null; }
  `,
  '@/lib/server/document-replacement': `
    export async function transferAndApplyDocumentReplacement() { return { success: true }; }
  `,
  '@/lib/supabase/server': `
    export async function createSupabaseServerClient() {
      return globalThis.__PHASE4_CREATE_CLIENT__(false);
    }
  `,
  '@/lib/supabase/admin': `
    export function createSupabaseAdminClient() {
      return globalThis.__PHASE4_CREATE_CLIENT__(true);
    }
  `,
};

globalThis.__PHASE4_CREATE_CLIENT__ = makeSupabaseClientMock;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (Object.hasOwn(VIRTUAL_MOCKS, specifier)) {
      return {
        url: `virtual-phase4-mock://${encodeURIComponent(specifier)}`,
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
    if (url.startsWith('virtual-phase4-mock://')) {
      const key = decodeURIComponent(url.slice('virtual-phase4-mock://'.length));
      return { format: 'module', source: VIRTUAL_MOCKS[key], shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const accountDeletionActions = await import('./account-deletion.ts');
const userActions = await import('./users.ts');
const approvalActions = await import('./approvals.ts');
const { processPendingApprovalOutboxItems } = await import('../../lib/server/approvals-outbox.ts');

const ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const USER2_ID = '33333333-3333-4333-8333-333333333333';
const REQ_ID = '44444444-4444-4444-8444-444444444444';
const APPROVAL_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function resetFixture() {
  state.currentUser = {
    id: ADMIN_ID,
    role: 'admin',
    full_name: 'Admin User',
    email: 'admin@reach.test',
  };
  state.users = [
    {
      id: USER_ID,
      role: 'operator',
      status: 'active',
      full_name: 'Sensitive Operator',
      email: 'sensitive.op@reach.test',
      phone: '9876543210',
      aadhaar_number: '123456789012',
      license_number: 'DL0120200001234',
    },
    {
      id: USER2_ID,
      role: 'operator',
      status: 'active',
      full_name: 'Second Operator',
      email: 'second.op@reach.test',
      phone: '9123456780',
      aadhaar_number: '210987654321',
      license_number: 'MH0120200009999',
    },
  ];
  state.userDocuments = [
    {
      id: 'd1',
      user_id: USER_ID,
      storage_path: `documents/${USER_ID}/aadhaar/card.jpg`,
      thumb_path: `documents/${USER_ID}/aadhaar/card_thumb.jpg`,
    },
    {
      id: 'd2',
      user_id: USER2_ID,
      storage_path: `documents/${USER2_ID}/license/dl.jpg`,
      thumb_path: null,
    },
  ];
  state.documentChangeRequests = [
    {
      id: 'c1',
      user_id: USER_ID,
      staging_path: `replace/${USER_ID}/aadhaar/pending.jpg`,
      staging_thumb_path: null,
    },
  ];
  state.accountDeletionRequests = [
    {
      id: REQ_ID,
      user_id: USER_ID,
      email: 'sensitive.op@reach.test',
      full_name: 'Sensitive Operator',
      phone: '9876543210',
      status: 'pending',
    },
  ];
  state.profileChangeRequests = [];
  state.approvalRequests = [
    {
      id: APPROVAL_ID,
      type_key: 'account_deletion',
      subject_id: USER_ID,
      requested_by: USER_ID,
      payload: {
        user_id: USER_ID,
        email: 'sensitive.op@reach.test',
        full_name: 'Sensitive Operator',
        storage_paths: {
          user_files: [`documents/${USER_ID}/aadhaar/card.jpg`, `documents/${USER_ID}/aadhaar/card_thumb.jpg`],
          doc_staging: [`replace/${USER_ID}/aadhaar/pending.jpg`],
        },
      },
      status: 'pending',
      version: 1,
    },
  ];
  state.approvalOutbox = [];
  state.auditLogs = [];
  state.rpcCalls = [];
  state.authAdminDeleteCalls = [];
  state.authAdminUpdateCalls = [];
  state.removedStorage = { user_files: [], doc_staging: [] };
  state.storageBuckets = {
    user_files: {
      [`documents/${USER_ID}`]: [{ name: 'aadhaar', id: null }],
      [`documents/${USER_ID}/aadhaar`]: [
        { name: 'card.jpg', id: 'f1' },
        { name: 'card_thumb.jpg', id: 'f2' },
      ],
    },
    doc_staging: {
      [`replace/${USER_ID}/aadhaar`]: [{ name: 'pending.jpg', id: 'f3' }],
    },
  };
  state.revalidatedPaths = [];
  state.revalidatedTags = [];
}

test('approveAccountDeletionRequestAction invokes unified anonymization RPC and purges KYC storage files', async () => {
  resetFixture();
  const res = await accountDeletionActions.approveAccountDeletionRequestAction(REQ_ID, USER_ID, 'Verified identity');
  assert.equal(res.success, true);

  assert.ok(
    state.rpcCalls.some((c) => c.fn === 'anonymize_and_deactivate_user_atomic' && c.args.p_target_user_id === USER_ID),
    'Must invoke anonymize_and_deactivate_user_atomic RPC'
  );
  assert.ok(
    state.removedStorage.user_files.includes(`documents/${USER_ID}/aadhaar/card.jpg`),
    'Must delete KYC files from user_files bucket'
  );
  assert.ok(
    state.removedStorage.doc_staging.includes(`replace/${USER_ID}/aadhaar/pending.jpg`),
    'Must delete staged files from doc_staging bucket'
  );
});

test('deleteUser calls delete_or_deactivate_user_atomic AND purges KYC/staged storage even on anonymize/deactivate', async () => {
  resetFixture();
  const res = await userActions.deleteUser(USER_ID);
  assert.equal(res.error, undefined);

  assert.ok(
    state.rpcCalls.some((c) => c.fn === 'delete_or_deactivate_user_atomic' && c.args.p_target_user_id === USER_ID),
    'Must invoke delete_or_deactivate_user_atomic'
  );
  assert.ok(
    state.removedStorage.user_files.includes(`documents/${USER_ID}/aadhaar/card.jpg`),
    'deleteUser must remove user_files storage objects'
  );
  assert.ok(
    state.removedStorage.doc_staging.includes(`replace/${USER_ID}/aadhaar/pending.jpg`),
    'deleteUser must remove doc_staging storage objects'
  );
  assert.equal(state.authAdminDeleteCalls.length, 0, 'Must not invoke cascading auth.admin.deleteUser');
});

test('bulkDeleteUsers routes via bulk_delete_or_deactivate_users_atomic without cascading auth.admin.deleteUser or plaintext deleted_emails PII', async () => {
  resetFixture();
  const res = await userActions.bulkDeleteUsers([USER_ID, USER2_ID]);
  assert.equal(res.error, undefined);
  assert.equal(res.successCount, 2);

  assert.equal(state.authAdminDeleteCalls.length, 0, 'bulkDeleteUsers must never call cascading auth.admin.deleteUser');
  assert.ok(
    state.rpcCalls.some((c) => c.fn === 'bulk_delete_or_deactivate_users_atomic'),
    'bulkDeleteUsers must call bulk_delete_or_deactivate_users_atomic RPC'
  );
  assert.ok(
    state.removedStorage.user_files.includes(`documents/${USER_ID}/aadhaar/card.jpg`) &&
      state.removedStorage.user_files.includes(`documents/${USER2_ID}/license/dl.jpg`),
    'bulkDeleteUsers must purge storage files for all processed users'
  );

  const auditStr = JSON.stringify(state.auditLogs);
  assert.equal(auditStr.includes('sensitive.op@reach.test'), false, 'Audit log must not contain target deleted_emails PII');
  assert.equal(auditStr.includes('second.op@reach.test'), false, 'Audit log must not contain second target email PII');
  assert.equal(auditStr.includes('admin@reach.test'), false, 'Audit log must not store deleted_by_email PII');
});

test('decideApprovalAction for account_deletion approve purges storage files via purgeUserStorageAndAuth', async () => {
  resetFixture();
  const res = await approvalActions.decideApprovalAction({
    request_id: APPROVAL_ID,
    decision: 'approve',
    note: 'Approved from unified approvals queue',
    expected_version: 1,
  });

  assert.equal(res.success, true);
  assert.ok(
    state.removedStorage.user_files.includes(`documents/${USER_ID}/aadhaar/card.jpg`),
    'decideApprovalAction approve for account_deletion must purge user_files'
  );
  assert.ok(
    state.removedStorage.doc_staging.includes(`replace/${USER_ID}/aadhaar/pending.jpg`),
    'decideApprovalAction approve for account_deletion must purge doc_staging'
  );
});

test('processPendingApprovalOutboxItems handles deletion.execute AND skips in-app notification creation for approved account_deletion', async () => {
  resetFixture();
  state.approvalOutbox = [
    {
      id: 'outbox-1',
      request_id: APPROVAL_ID,
      topic: 'deletion.execute',
      payload: {
        user_id: USER_ID,
        storage_paths: {
          user_files: [`documents/${USER_ID}/aadhaar/card.jpg`],
          doc_staging: [`replace/${USER_ID}/aadhaar/pending.jpg`],
        },
      },
      attempts: 0,
      last_error: null,
      created_at: '2026-12-30T10:00:00.000Z',
      processed_at: null,
    },
    {
      id: 'outbox-2',
      request_id: APPROVAL_ID,
      topic: 'approval.decided',
      payload: {
        type_key: 'account_deletion',
        decision: 'approve',
        status: 'approved',
        requested_by: USER_ID,
        request_id: APPROVAL_ID,
      },
      attempts: 0,
      last_error: null,
      created_at: '2026-12-30T10:00:01.000Z',
      processed_at: null,
    },
  ];

  const outRes = await processPendingApprovalOutboxItems(10);
  assert.equal(outRes.success, true);
  assert.equal(outRes.processed, 2);

  assert.ok(
    state.removedStorage.user_files.includes(`documents/${USER_ID}/aadhaar/card.jpg`),
    'deletion.execute outbox handler must purge user_files'
  );
  assert.ok(
    state.approvalOutbox.every((item) => item.processed_at !== null),
    'Outbox items including deletion.execute must be marked processed_at'
  );
  assert.equal(
    state.rpcCalls.some((c) => c.fn === 'enqueue_notification'),
    false,
    'Must not re-create notifications row for a deleted account after approval'
  );
});
