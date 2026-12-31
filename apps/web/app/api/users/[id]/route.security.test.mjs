import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEB_ROOT = path.resolve(__dirname, '../../../..');
const MONOREPO_ROOT = path.resolve(WEB_ROOT, '../..');

const requireFromWeb = createRequire(path.join(WEB_ROOT, 'package.json'));

// Shared mutable fake state accessed by mocked Supabase / Next modules inside the test process
const state = (globalThis.__USER_DETAIL_ROUTE_TEST_STATE__ = {
  bearerTokens: new Map(), // token -> { id }
  cookieUser: null, // { id } | null
  users: [],
  userSupervisors: [],
  clientSupervisors: [],
  machines: [],
  operatorAssignments: [],
  machineHourLogs: [],
  userDocuments: [],
  documentChangeRequests: [],
  documentTypes: [
    {
      code: 'aadhaar',
      label: 'Aadhaar Card',
      visibility: 'private',
      allowed_mime_types: ['image/jpeg', 'application/pdf'],
      max_size_bytes: 5242880,
    },
    {
      code: 'driving_license',
      label: 'Driving License',
      visibility: 'restricted',
      allowed_mime_types: ['image/jpeg', 'application/pdf'],
      max_size_bytes: 5242880,
    },
    {
      code: 'bank_document',
      label: 'Bank Document',
      visibility: 'private',
      allowed_mime_types: ['image/jpeg', 'application/pdf'],
      max_size_bytes: 5242880,
    },
  ],
  auditLogs: [],
  passwordUpdates: [],
  lastRpcCalls: [],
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

const VIRTUAL_STUBS = {
  'server-only': `export {};`,
  react: `
    export const cache = (fn) => fn;
    export default { cache };
  `,
  'next/cache': `
    export const unstable_cache = (fn) => fn;
    export const revalidateTag = () => {};
    export const revalidatePath = () => {};
  `,
  'next/server': `
    export class NextRequest extends Request {
      constructor(input, init = {}) {
        super(input, init);
        this.nextUrl = new URL(typeof input === 'string' ? input : input.url);
        const rawCookie = this.headers.get('cookie') || '';
        const parsed = new Map();
        for (const part of rawCookie.split(';')) {
          const idx = part.indexOf('=');
          if (idx > 0) {
            parsed.set(part.slice(0, idx).trim(), part.slice(idx + 1).trim());
          }
        }
        this.cookies = {
          getAll: () => Array.from(parsed.entries()).map(([name, value]) => ({ name, value })),
          get: (name) => (parsed.has(name) ? { name, value: parsed.get(name) } : undefined),
        };
      }
    }
    export class NextResponse extends Response {
      static json(data, init = {}) {
        const headers = new Headers(init.headers || {});
        if (!headers.has('content-type')) {
          headers.set('content-type', 'application/json');
        }
        return new NextResponse(JSON.stringify(data), { ...init, headers });
      }
    }
  `,
  '@/lib/dal': `
    export async function getCurrentUser() {
      const s = globalThis.__USER_DETAIL_ROUTE_TEST_STATE__;
      if (!s.cookieUser) return null;
      return s.users.find((u) => u.id === s.cookieUser.id) || null;
    }
    export async function requireRole(...roles) {
      const user = await getCurrentUser();
      if (!user || user.status !== 'active' || !roles.includes(user.role)) {
        const err = new Error('NEXT_REDIRECT');
        err.digest = 'NEXT_REDIRECT;replace;/login;307';
        throw err;
      }
      return user;
    }
    export async function getCurrentUserRole() {
      const u = await getCurrentUser();
      return u ? u.role : null;
    }
  `,
  '@/lib/audit': `
    export async function logAudit(entry) {
      globalThis.__USER_DETAIL_ROUTE_TEST_STATE__.auditLogs.push(entry);
    }
  `,
  '@/app/actions/users': `
    export async function generateUserFormattedPassword(fullName) {
      const first = (String(fullName || 'User').trim().split(/\\s+/)[0] || 'User');
      return first + '@1234';
    }
  `,
  '@/lib/supabase/server': `
    export async function createSupabaseServerClient() {
      const s = globalThis.__USER_DETAIL_ROUTE_TEST_STATE__;
      return {
        auth: {
          async getUser() {
            if (!s.cookieUser) {
              return { data: { user: null }, error: null };
            }
            return { data: { user: { id: s.cookieUser.id } }, error: null };
          },
        },
        from(table) {
          return globalThis.__USER_DETAIL_CREATE_QUERY__(table);
        },
      };
    }
  `,
  '@/lib/supabase/admin': `
    export function createSupabaseAdminClient() {
      const s = globalThis.__USER_DETAIL_ROUTE_TEST_STATE__;
      return {
        auth: {
          async getUser(token) {
            const matched = s.bearerTokens.get(token);
            if (!matched) {
              return { data: { user: null }, error: { message: 'Invalid JWT' } };
            }
            return { data: { user: { id: matched.id } }, error: null };
          },
          admin: {
            async updateUserById(userId, attrs) {
              s.passwordUpdates.push({ userId, attrs });
              return { data: { user: { id: userId } }, error: null };
            },
          },
        },
        storage: {
          from(bucket) {
            return {
              async createSignedUrls(paths) {
                return {
                  data: paths.map((p) => ({
                    path: p,
                    signedUrl: 'https://vlmxciuogczumumrwyot.supabase.co/signed/' + bucket + '/' + encodeURIComponent(p),
                  })),
                  error: null,
                };
              },
            };
          },
        },
        async rpc(fnName, params) {
          s.lastRpcCalls.push({ fnName, params });
          if (fnName === 'is_operator_under_supervisor') {
            const { p_supervisor_id, p_operator_id } = params || {};
            const target = s.users.find((u) => u.id === p_operator_id);
            if (!target) return { data: false, error: null };
            const viaDirect = target.supervisor_id === p_supervisor_id;
            const viaJunction = s.userSupervisors.some(
              (r) => r.user_id === p_operator_id && r.supervisor_id === p_supervisor_id
            );
            const viaMachine = s.machines.some((m) => {
              const supMatch =
                m.current_supervisor_id === p_supervisor_id ||
                (Array.isArray(m.supervisor_ids) && m.supervisor_ids.includes(p_supervisor_id)) ||
                (m.client_id &&
                  s.clientSupervisors.some(
                    (cs) => cs.client_id === m.client_id && cs.supervisor_id === p_supervisor_id
                  ));
              if (!supMatch) return false;
              const opDirect =
                m.current_operator_id === p_operator_id ||
                (Array.isArray(m.operator_ids) && m.operator_ids.includes(p_operator_id));
              const opAssign = s.operatorAssignments.some(
                (a) => a.machine_id === m.id && a.operator_id === p_operator_id && a.is_active
              );
              return opDirect || opAssign;
            });
            return { data: Boolean(viaDirect || viaJunction || viaMachine), error: null };
          }
          if (fnName === 'get_user_assigned_machines') {
            const uid = params?.target_user_id;
            const matched = s.machines
              .filter(
                (m) =>
                  m.current_operator_id === uid ||
                  m.current_supervisor_id === uid ||
                  (Array.isArray(m.operator_ids) && m.operator_ids.includes(uid)) ||
                  (Array.isArray(m.supervisor_ids) && m.supervisor_ids.includes(uid))
              )
              .map((m) => ({
                id: m.id,
                machine_id: m.machine_id,
                machine_name: m.machine_name || m.model,
                model: m.model,
                status: m.status,
              }));
            return { data: matched, error: null };
          }
          if (fnName === 'get_user_summary_kpis') {
            return {
              data: [
                {
                  assigned_machines_count: 1,
                  total_running_hours: 8,
                  total_days_worked: 1,
                  documents_count: s.userDocuments.filter((d) => d.user_id === params?.target_user_id).length,
                  supervised_operators_count: 0,
                  supervised_shifts_count: 0,
                },
              ],
              error: null,
            };
          }
          if (fnName === 'get_user_supervised_operators') {
            const uid = params?.target_supervisor_id;
            const ops = s.users
              .filter((u) => u.role === 'operator' && u.supervisor_id === uid)
              .map((u) => ({
                id: u.id,
                employee_id: u.employee_id,
                full_name: u.full_name,
                email: u.email,
                phone: u.phone,
                role: u.role,
                status: u.status,
              }));
            return { data: ops, error: null };
          }
          return { data: null, error: null };
        },
        from(table) {
          return globalThis.__USER_DETAIL_CREATE_QUERY__(table);
        },
      };
    }
  `,
};

function matchesCondition(row, op) {
  if (op.type === 'eq') return row[op.col] === op.val;
  if (op.type === 'ilike') {
    return String(row[op.col] ?? '').toLowerCase() === String(op.val ?? '').toLowerCase();
  }
  if (op.type === 'in') return Array.isArray(op.vals) && op.vals.includes(row[op.col]);
  if (op.type === 'not') {
    if (op.operator === 'in') {
      const inner = String(op.val || '')
        .replace(/^\(|\)$/g, '')
        .split(',')
        .map((x) => x.replace(/^["']|["']$/g, '').trim());
      return !inner.includes(String(row[op.col] ?? ''));
    }
    return true;
  }
  if (op.type === 'or') {
    const clauses = String(op.expr || '').split(',');
    return clauses.some((clause) => {
      const mEq = clause.match(/^([^.]+)\.eq\.(.+)$/);
      if (mEq) return String(row[mEq[1]]) === mEq[2];
      const mCs = clause.match(/^([^.]+)\.cs\.\{(.+)\}$/);
      if (mCs) return Array.isArray(row[mCs[1]]) && row[mCs[1]].includes(mCs[2]);
      return false;
    });
  }
  return true;
}

globalThis.__USER_DETAIL_CREATE_QUERY__ = function createQuery(table) {
  const filters = [];
  let headOnly = false;
  let wantSingle = false;
  let limitCount = null;
  let wantCount = false;

  function getRows() {
    const tableMap = {
      users: state.users,
      user_supervisors: state.userSupervisors,
      client_supervisors: state.clientSupervisors,
      machines: state.machines,
      operator_machine_assignments: state.operatorAssignments,
      machine_hour_logs: state.machineHourLogs,
      user_documents: state.userDocuments,
      document_change_requests: state.documentChangeRequests,
      user_document_types: state.documentTypes,
      audit_logs: state.auditLogs,
    };
    const rows = (tableMap[table] || []).filter((r) => filters.every((f) => matchesCondition(r, f)));
    return limitCount !== null ? rows.slice(0, limitCount) : rows;
  }

  function exec() {
    const rows = getRows();
    if (wantSingle) {
      if (rows.length === 0) {
        return { data: null, error: { code: 'PGRST116', message: '0 rows' } };
      }
      return { data: rows[0], error: null };
    }
    return {
      data: headOnly ? null : rows,
      count: wantCount ? rows.length : undefined,
      error: null,
    };
  }

  const builder = {
    select(_cols, opts) {
      if (opts?.head) headOnly = true;
      if (opts?.count) wantCount = true;
      return builder;
    },
    eq(col, val) {
      filters.push({ type: 'eq', col, val });
      return builder;
    },
    ilike(col, val) {
      filters.push({ type: 'ilike', col, val });
      return builder;
    },
    in(col, vals) {
      filters.push({ type: 'in', col, vals });
      return builder;
    },
    not(col, operator, val) {
      filters.push({ type: 'not', col, operator, val });
      return builder;
    },
    or(expr) {
      filters.push({ type: 'or', expr });
      return builder;
    },
    order() {
      return builder;
    },
    limit(n) {
      limitCount = n;
      return builder;
    },
    async maybeSingle() {
      const rows = getRows();
      return { data: rows[0] || null, error: null };
    },
    async single() {
      wantSingle = true;
      return exec();
    },
    then(onFulfilled, onRejected) {
      return Promise.resolve(exec()).then(onFulfilled, onRejected);
    },
  };

  return builder;
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (VIRTUAL_STUBS[specifier]) {
      return { url: `virtual-stub:${specifier}`, shortCircuit: true };
    }
    if (specifier.startsWith('@/')) {
      const rel = specifier.slice(2);
      const resolved = resolveWithExtension(path.join(WEB_ROOT, rel));
      if (resolved) return { url: resolved, shortCircuit: true };
    }
    if (specifier === '@reachinternational/permissions') {
      const resolved = pathToFileURL(
        path.join(MONOREPO_ROOT, 'packages/permissions/src/index.ts')
      ).href;
      return { url: resolved, shortCircuit: true };
    }
    if (specifier === '@reachinternational/utils') {
      const resolved = pathToFileURL(
        path.join(MONOREPO_ROOT, 'packages/utils/src/index.ts')
      ).href;
      return { url: resolved, shortCircuit: true };
    }
    if (specifier === '@reachinternational/types') {
      const resolved = pathToFileURL(
        path.join(MONOREPO_ROOT, 'packages/types/src/index.ts')
      ).href;
      return { url: resolved, shortCircuit: true };
    }
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      context.parentURL?.startsWith('file:') &&
      !context.parentURL.includes(`${path.sep}node_modules${path.sep}`) &&
      !context.parentURL.includes('/node_modules/')
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const resolved = resolveWithExtension(path.resolve(parentDir, specifier));
      if (resolved) return { url: resolved, shortCircuit: true };
    }
    if (specifier === '@supabase/supabase-js') {
      return {
        url: pathToFileURL(requireFromWeb.resolve('@supabase/supabase-js')).href,
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith('virtual-stub:')) {
      const key = url.slice('virtual-stub:'.length);
      return {
        format: 'module',
        source: VIRTUAL_STUBS[key],
        shortCircuit: true,
      };
    }
    return nextLoad(url, context);
  },
});

const { GET, POST } = await import(pathToFileURL(path.join(__dirname, 'route.ts')).href);
const { NextRequest } = await import('next/server');
const { getAuthorizedUserDocumentsData } = await import(
  pathToFileURL(path.join(WEB_ROOT, 'lib/data/documents.ts')).href
);

function seedFixture() {
  state.bearerTokens.clear();
  state.cookieUser = null;
  state.auditLogs.length = 0;
  state.passwordUpdates.length = 0;
  state.lastRpcCalls.length = 0;

  const IDS = {
    superAdmin: '11111111-1111-4111-8111-111111111111',
    adminActive: '22222222-2222-4222-8222-222222222222',
    adminInactive: '33333333-3333-4333-8333-333333333333',
    supA: '44444444-4444-4444-8444-444444444444',
    supB: '55555555-5555-4555-8555-555555555555',
    supInactive: '66666666-6666-4666-8666-666666666666',
    opTeamDirect: '77777777-7777-4777-8777-777777777777',
    opTeamMachine: '88888888-8888-4888-8888-888888888888',
    opOther: '99999999-9999-4999-8999-999999999999',
  };

  state.users = [
    {
      id: IDS.superAdmin,
      employee_id: 'EMP-0001',
      full_name: 'Super Admin',
      email: 'super@test.local',
      role: 'super_admin',
      status: 'active',
      aadhaar_number: '111122223333',
      monthly_salary: 90000,
    },
    {
      id: IDS.adminActive,
      employee_id: 'EMP-0002',
      full_name: 'Active Admin',
      email: 'admin@test.local',
      role: 'admin',
      status: 'active',
      aadhaar_number: '222233334444',
      monthly_salary: 70000,
    },
    {
      id: IDS.adminInactive,
      employee_id: 'EMP-0003',
      full_name: 'Suspended Admin',
      email: 'suspended@test.local',
      role: 'admin',
      status: 'inactive',
    },
    {
      id: IDS.supA,
      employee_id: 'EMP-0004',
      full_name: 'Supervisor A',
      email: 'supa@test.local',
      role: 'supervisor',
      status: 'active',
      aadhaar_number: '444455556666',
    },
    {
      id: IDS.supB,
      employee_id: 'EMP-0005',
      full_name: 'Supervisor B',
      email: 'supb@test.local',
      role: 'supervisor',
      status: 'active',
      aadhaar_number: '555566667777',
      monthly_salary: 45000,
    },
    {
      id: IDS.supInactive,
      employee_id: 'EMP-0006',
      full_name: 'Pending Supervisor',
      email: 'suppending@test.local',
      role: 'supervisor',
      status: 'pending',
    },
    {
      id: IDS.opTeamDirect,
      employee_id: 'EMP-0007',
      full_name: 'Team Operator Direct',
      email: 'op1@test.local',
      role: 'operator',
      status: 'active',
      supervisor_id: IDS.supA,
      aadhaar_number: '777788889999',
      monthly_salary: 25000,
      bank_account_number: '999988887777',
    },
    {
      id: IDS.opTeamMachine,
      employee_id: 'EMP-0008',
      full_name: 'Team Operator Machine',
      email: 'op2@test.local',
      role: 'operator',
      status: 'active',
      supervisor_id: null,
      aadhaar_number: '888899990000',
    },
    {
      id: IDS.opOther,
      employee_id: 'EMP-0009',
      full_name: 'Other Team Operator',
      email: 'op3@test.local',
      role: 'operator',
      status: 'active',
      supervisor_id: IDS.supB,
      aadhaar_number: '999900001111',
      monthly_salary: 26000,
    },
  ];

  state.machines = [
    {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      machine_id: 'SL-101',
      machine_name: 'Scissor Lift 101',
      model: 'JLG-1930ES',
      status: 'active',
      current_supervisor_id: IDS.supA,
      supervisor_ids: [IDS.supA],
      current_operator_id: IDS.opTeamMachine,
      operator_ids: [IDS.opTeamMachine],
    },
  ];

  state.userDocuments = [
    {
      id: 'doc-op1-aadhaar',
      user_id: IDS.opTeamDirect,
      document_type_code: 'aadhaar',
      storage_path: 'op1/aadhaar.jpg',
      thumb_path: 'op1/aadhaar_thumb.jpg',
      mime_type: 'image/jpeg',
      file_size_bytes: 12000,
      verification_status: 'verified',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'doc-op1-dl',
      user_id: IDS.opTeamDirect,
      document_type_code: 'driving_license',
      storage_path: 'op1/dl.jpg',
      thumb_path: 'op1/dl_thumb.jpg',
      mime_type: 'image/jpeg',
      file_size_bytes: 11000,
      verification_status: 'verified',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'doc-op1-bank',
      user_id: IDS.opTeamDirect,
      document_type_code: 'bank_document',
      storage_path: 'op1/bank.jpg',
      thumb_path: 'op1/bank_thumb.jpg',
      mime_type: 'image/jpeg',
      file_size_bytes: 10000,
      verification_status: 'verified',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'doc-op3-dl',
      user_id: IDS.opOther,
      document_type_code: 'driving_license',
      storage_path: 'op3/dl.jpg',
      thumb_path: null,
      mime_type: 'image/jpeg',
      file_size_bytes: 9000,
      verification_status: 'verified',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ];

  state.bearerTokens.set('tok-super-admin', { id: IDS.superAdmin });
  state.bearerTokens.set('tok-admin-active', { id: IDS.adminActive });
  state.bearerTokens.set('tok-admin-inactive', { id: IDS.adminInactive });
  state.bearerTokens.set('tok-sup-a', { id: IDS.supA });
  state.bearerTokens.set('tok-sup-b', { id: IDS.supB });
  state.bearerTokens.set('tok-sup-pending', { id: IDS.supInactive });
  state.bearerTokens.set('tok-op-team', { id: IDS.opTeamDirect });
  state.bearerTokens.set('tok-op-other', { id: IDS.opOther });

  return IDS;
}

async function callGet(targetId, { token, cookieUserId, tab = 'overview' } = {}) {
  const headers = new Headers();
  if (token) headers.set('authorization', `Bearer ${token}`);
  if (cookieUserId) {
    headers.set('cookie', 'sb-test-auth-token=fake');
    state.cookieUser = { id: cookieUserId };
  } else {
    state.cookieUser = null;
  }
  const req = new NextRequest(`http://localhost:3000/api/users/${targetId}?tab=${tab}`, {
    method: 'GET',
    headers,
  });
  const res = await GET(req, { params: Promise.resolve({ id: targetId }) });
  state.cookieUser = null;
  const body = await res.json();
  return { status: res.status, body };
}

async function callPost(targetId, { token, cookieUserId, action = 'reset-password' } = {}) {
  const headers = new Headers({ 'content-type': 'application/json' });
  if (token) headers.set('authorization', `Bearer ${token}`);
  if (cookieUserId) {
    headers.set('cookie', 'sb-test-auth-token=fake');
    state.cookieUser = { id: cookieUserId };
  } else {
    state.cookieUser = null;
  }
  const req = new NextRequest(`http://localhost:3000/api/users/${targetId}`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ action }),
  });
  const res = await POST(req, { params: Promise.resolve({ id: targetId }) });
  state.cookieUser = null;
  const body = await res.json();
  return { status: res.status, body };
}

test('1. Unauthenticated callers receive 401 on GET and POST', async () => {
  const IDS = seedFixture();
  const g = await callGet(IDS.opTeamDirect);
  assert.equal(g.status, 401);
  const p = await callPost(IDS.opTeamDirect);
  assert.equal(p.status, 401);
});

test('2. Inactive and pending callers are blocked with 403 on GET and POST', async () => {
  const IDS = seedFixture();

  const inactiveGet = await callGet(IDS.opTeamDirect, { token: 'tok-admin-inactive', tab: 'overview' });
  assert.equal(inactiveGet.status, 403, 'Inactive admin GET must be rejected with 403');
  assert.equal(inactiveGet.body.success, false);

  const pendingGet = await callGet(IDS.supInactive, { token: 'tok-sup-pending', tab: 'overview' });
  assert.equal(pendingGet.status, 403, 'Pending supervisor self GET must be rejected with 403');

  const inactiveCookieGet = await callGet(IDS.opTeamDirect, {
    cookieUserId: IDS.adminInactive,
    tab: 'overview',
  });
  assert.equal(inactiveCookieGet.status, 403, 'Inactive admin SSR-cookie GET must be rejected with 403');

  const inactivePost = await callPost(IDS.opTeamDirect, { token: 'tok-admin-inactive' });
  assert.equal(inactivePost.status, 403, 'Inactive admin POST password reset must be rejected with 403');
  assert.equal(state.passwordUpdates.length, 0);

  const inactiveCookiePost = await callPost(IDS.opTeamDirect, { cookieUserId: IDS.adminInactive });
  assert.equal(inactiveCookiePost.status, 403, 'Inactive admin SSR-cookie POST must be rejected with 403');
});

test('3. Supervisor is blocked (403) from inspecting unassigned operators, other supervisors, and admins across all tabs', async () => {
  const IDS = seedFixture();

  for (const tab of ['overview', 'machines', 'logs', 'assignments', 'attendance', 'documents']) {
    const resOtherOp = await callGet(IDS.opOther, { token: 'tok-sup-a', tab });
    assert.equal(
      resOtherOp.status,
      403,
      `Supervisor A must get 403 on unassigned operator (tab=${tab}), got ${resOtherOp.status}`
    );
  }

  for (const target of [IDS.supB, IDS.adminActive, IDS.superAdmin]) {
    const resOtherRole = await callGet(target, { token: 'tok-sup-a', tab: 'overview' });
    assert.equal(
      resOtherRole.status,
      403,
      `Supervisor A must get 403 inspecting ${target}, got ${resOtherRole.status}`
    );
  }

  const resOpsTab = await callGet(IDS.supB, { token: 'tok-sup-a', tab: 'operators' });
  assert.equal(resOpsTab.status, 403, 'Supervisor A must not inspect Supervisor B operator roster');
});

test('4. Supervisor CAN inspect supervised operators (direct & machine pathways), with documents restricted to driving_license only', async () => {
  const IDS = seedFixture();

  const directOverview = await callGet(IDS.opTeamDirect, { token: 'tok-sup-a', tab: 'overview' });
  assert.equal(directOverview.status, 200);
  assert.equal(directOverview.body.user.id, IDS.opTeamDirect);
  assert.equal(directOverview.body.user.monthly_salary, undefined, 'Salary must be stripped for supervisor');
  assert.equal(directOverview.body.user.bank_account_number, undefined, 'Bank account must be stripped');
  assert.match(String(directOverview.body.user.aadhaar_number || ''), /^XXXX XXXX 9999$/);
  assert.deepEqual(directOverview.body.supervisors, []);

  const machineOverview = await callGet(IDS.opTeamMachine, { token: 'tok-sup-a', tab: 'overview' });
  assert.equal(machineOverview.status, 200, 'Supervisor must access operator supervised via machine assignment');

  const supDocs = await callGet(IDS.opTeamDirect, { token: 'tok-sup-a', tab: 'documents' });
  assert.equal(supDocs.status, 200);
  assert.deepEqual(
    supDocs.body.documents.map((d) => d.document_type_code),
    ['driving_license'],
    'Supervisor must ONLY see driving_license for supervised operator (never aadhaar or bank_document)'
  );

  const supAudit = await callGet(IDS.opTeamDirect, { token: 'tok-sup-a', tab: 'audit' });
  assert.equal(supAudit.status, 403);
});

test('5. Operator self-view via Bearer token works cleanly for overview, machines, and own documents without SSR cookie redirect', async () => {
  const IDS = seedFixture();

  const selfOverview = await callGet(IDS.opTeamDirect, { token: 'tok-op-team', tab: 'overview' });
  assert.equal(selfOverview.status, 200, 'Operator Bearer self overview must succeed without SSR cookie NEXT_REDIRECT');
  assert.equal(selfOverview.body.user.id, IDS.opTeamDirect);
  assert.equal(selfOverview.body.user.aadhaar_number, '777788889999');

  const selfMachines = await callGet(IDS.opTeamDirect, { token: 'tok-op-team', tab: 'machines' });
  assert.equal(selfMachines.status, 200);

  const selfDocs = await callGet(IDS.opTeamDirect, { token: 'tok-op-team', tab: 'documents' });
  assert.equal(selfDocs.status, 200);
  assert.equal(selfDocs.body.documents.length, 3, 'Operator sees all 3 of their own documents');

  const crossOp = await callGet(IDS.opOther, { token: 'tok-op-team', tab: 'overview' });
  assert.equal(crossOp.status, 403, 'Operator cannot inspect another operator');
});

test('6. getAuthorizedUserDocumentsData enforces team membership and driving_license-only scoping', async () => {
  const IDS = seedFixture();

  const nonTeamDocs = await getAuthorizedUserDocumentsData(IDS.opOther, {
    userId: IDS.supA,
    role: 'supervisor',
  });
  assert.deepEqual(nonTeamDocs, [], 'Non-team supervisor gets zero documents from DAL');

  const teamSupDocs = await getAuthorizedUserDocumentsData(IDS.opTeamDirect, {
    userId: IDS.supA,
    role: 'supervisor',
  });
  assert.deepEqual(
    teamSupDocs.map((d) => d.document_type_code),
    ['driving_license']
  );

  const adminDocs = await getAuthorizedUserDocumentsData(IDS.opTeamDirect, {
    userId: IDS.adminActive,
    role: 'admin',
  });
  assert.equal(adminDocs.length, 3);
});

test('7. POST password reset RBAC: supervisor forbidden, admin cannot reset super_admin, active admin succeeds for operator', async () => {
  const IDS = seedFixture();

  const supPost = await callPost(IDS.opTeamDirect, { token: 'tok-sup-a' });
  assert.equal(supPost.status, 403);

  const adminOnSuper = await callPost(IDS.superAdmin, { token: 'tok-admin-active' });
  assert.equal(adminOnSuper.status, 403);

  const adminSelf = await callPost(IDS.adminActive, { token: 'tok-admin-active' });
  assert.equal(adminSelf.status, 400);

  const adminOk = await callPost(IDS.opTeamDirect, { token: 'tok-admin-active' });
  assert.equal(adminOk.status, 200);
  assert.equal(state.passwordUpdates.length, 1);
});
