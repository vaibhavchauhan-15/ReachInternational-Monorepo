import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire, isBuiltin, registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEB_ROOT = path.resolve(__dirname, '../..');
const MONOREPO_ROOT = path.resolve(WEB_ROOT, '../..');

const requireFromWeb = createRequire(path.join(WEB_ROOT, 'package.json'));

// When invoked directly in any host timezone (including IST), spawn isolated child runs
// in UTC and America/Los_Angeles so `new Date()` local methods actually diverge from IST.
if (process.env.PHASE3_TZ_CHILD !== '1') {
  for (const tz of ['UTC', 'America/Los_Angeles']) {
    test(`runs all Phase 3 IST date window tests deterministically under TZ=${tz}`, () => {
      execFileSync(process.execPath, ['--experimental-strip-types', __filename], {
        env: { ...process.env, TZ: tz, PHASE3_TZ_CHILD: '1' },
        stdio: 'inherit',
      });
    });
  }
} else {
  const OP_ID = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
  const MACHINE_ID = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb';
  const CLIENT_ID = 'cccccccc-3333-4333-8333-cccccccccccc';
  const ADMIN_ID = 'dddddddd-4444-4444-8444-dddddddddddd';

  const state = (globalThis.__PHASE3_IST_TEST_STATE__ = {
    currentUser: { id: OP_ID, role: 'operator', full_name: 'Op One', email: 'op@reach.test' },
    filtersCaptured: [],
    rpcCalls: [],
    machineHourLogs: [],
    rejectedReviewLogIds: [],
    replacedLogIds: [],
    users: [],
    failAttendanceRpc: false,
    failSubmitRpc: false,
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
      export function revalidatePath() {}
      export function revalidateTag() {}
      export function updateTag() {}
      export function unstable_cache(fn) { return fn; }
    `,
    '@/lib/dal': `
      export async function getCurrentUser() {
        return globalThis.__PHASE3_IST_TEST_STATE__.currentUser;
      }
      export async function requireRole() {
        return globalThis.__PHASE3_IST_TEST_STATE__.currentUser;
      }
    `,
    '@/lib/cache': `
      export const CACHE_TAGS = { users: 'users', machines: 'machines', dashboard: 'dashboard', dashboardKpis: 'dashboardKpis' };
      export const TAGS = {
        users: 'users',
        clients: 'clients',
        machines: 'machines',
        attendance: 'attendance',
        operations: 'operations',
        operationsLogs: 'operationsLogs',
        todayShiftMonitor: 'todayShiftMonitor',
        clientDetail: (id) => 'client-' + id,
        machineDetail: (id) => 'machine-' + id,
        machineOperations: (id) => 'mops-' + id,
        clientOperations: (id) => 'cops-' + id,
        operatorOperations: (id) => 'oops-' + id,
        dashboardOperator: (id) => 'dops-' + id,
        attendanceDetail: (id, ym) => 'att-' + id + '-' + ym,
        machineLogs: (id) => 'mlogs-' + id,
        userDetail: (id) => 'user-' + id,
      };
      export const CACHE_TIERS = { CLASS_B_FLEET: 60 };
    `,
    '@/lib/audit': `
      export async function logAudit() {}
    `,
    '@/lib/security/idempotency': `
      export async function checkAndStoreIdempotencyKey() {
        return { isDuplicate: false, isProcessing: false, idempotencyKey: 'idem-1', executionToken: 'tok-1' };
      }
      export async function completeIdempotencyKey() {}
      export async function failIdempotencyKey() {}
    `,
    '@/lib/data/operations/supervisor-operators': `
      export async function isOperatorUnderSupervisor() { return true; }
    `,
    '@/lib/queries/operators': `
      export function formatHourLogsData(rows) { return rows; }
      export async function fetchHourLogsResiliently() { return []; }
    `,
    '@/lib/operations/export-filters': `
      export async function countOperationsExportRows() { return 0; }
      export async function fetchOperationsExportBatch() { return []; }
      export function normalizeExportLogRecord(r) { return r; }
    `,
    '@/lib/data/operations': `
      export const OPERATIONS_CACHE_TAGS = {};
      export async function getOperationsClientLogsData() { return {}; }
      export async function getOperationsMachineLogsData() { return {}; }
      export async function getOperationsOperatorLogsData() { return {}; }
      export async function getOperatorHistoryData() { return {}; }
    `,
    '@/lib/data/clients': `
      export async function getClientOperators() { return []; }
      export async function getAvailableOperators() { return []; }
    `,
    '@/lib/data/users/user-shared': `
      export async function getActiveSupervisorsCached() { return []; }
    `,
    '@/lib/supabase/server': `
      export async function createSupabaseServerClient() {
        return globalThis.__PHASE3_IST_MOCK_CLIENT__;
      }
    `,
    '@/lib/supabase/admin': `
      export function createSupabaseAdminClient() {
        return globalThis.__PHASE3_IST_MOCK_CLIENT__;
      }
    `,
  };

  globalThis.__PHASE3_IST_MOCK_CLIENT__ = {
    from(table) {
      const filters = [];
      const exec = () => {
        const s = globalThis.__PHASE3_IST_TEST_STATE__;
        for (const f of filters) {
          s.filtersCaptured.push({ table, ...f });
        }
        if (table === 'users') {
          const idEq = filters.find((f) => f.op === 'eq' && f.col === 'id');
          if (idEq) {
            const found = s.users.find((u) => u.id === idEq.val) || {
              id: idEq.val,
              employee_id: 'EMP-001',
              full_name: 'Operator One',
              role: 'operator',
              shift_start_time: '06:00:00',
              shift_end_time: '14:00:00',
            };
            return { data: found, count: 1, error: null };
          }
          return { data: s.users, count: s.users.length, error: null };
        }
        if (table === 'machine_hour_logs') {
          const replacesIn = filters.find((f) => f.op === 'in' && f.col === 'replaces_log_id');
          if (replacesIn) {
            return {
              data: s.replacedLogIds.map((id) => ({ replaces_log_id: id })),
              error: null,
            };
          }
          const isActiveEq = filters.find((f) => f.op === 'eq' && f.col === 'is_active_slot');
          const rows = s.machineHourLogs.filter((row) => {
            if (isActiveEq && row.is_active_slot !== isActiveEq.val) return false;
            return true;
          });
          return { data: rows, count: rows.length, error: null };
        }
        if (table === 'machine_log_reviews') {
          return {
            data: s.rejectedReviewLogIds.map((id) => ({ log_id: id })),
            error: null,
          };
        }
        return { data: [], count: 0, error: null };
      };

      const builder = {
        select() { return builder; },
        eq(col, val) { filters.push({ op: 'eq', col, val }); return builder; },
        neq(col, val) { filters.push({ op: 'neq', col, val }); return builder; },
        in(col, val) { filters.push({ op: 'in', col, val }); return builder; },
        gte(col, val) { filters.push({ op: 'gte', col, val }); return builder; },
        lte(col, val) { filters.push({ op: 'lte', col, val }); return builder; },
        or(expr) { filters.push({ op: 'or', col: 'or', val: expr }); return builder; },
        ilike(col, val) { filters.push({ op: 'ilike', col, val }); return builder; },
        insert() { return builder; },
        update() { return builder; },
        order() { return builder; },
        range() { return builder; },
        limit() { return builder; },
        maybeSingle() {
          const res = exec();
          return Promise.resolve({
            data: Array.isArray(res.data) ? (res.data[0] ?? null) : res.data,
            error: res.error,
          });
        },
        single() {
          const res = exec();
          const item = Array.isArray(res.data) ? (res.data[0] ?? null) : res.data;
          return Promise.resolve({
            data: item,
            error: item ? res.error : { message: 'Row not found' },
          });
        },
        then(resolve, reject) {
          return Promise.resolve(exec()).then(resolve, reject);
        },
      };
      return builder;
    },
    async rpc(fnName, args) {
      const s = globalThis.__PHASE3_IST_TEST_STATE__;
      s.rpcCalls.push({ fnName, args });
      if (fnName === 'get_attendance_daily_detail' && s.failAttendanceRpc) {
        return { data: null, error: { message: 'Simulated RPC unavailable' } };
      }
      if (fnName === 'assign_client_operator_atomic') {
        return {
          data: {
            success: true,
            assignment_id: 'eeeeeeee-5555-4555-8555-eeeeeeeeeeee',
            operator_name: 'Op One',
            operator_employee_id: 'EMP-001',
            shift_start: '06:00:00',
            shift_end: '14:00:00',
          },
          error: null,
        };
      }
      if (fnName === 'submit_operator_hour_log_atomic') {
        if (s.failSubmitRpc) {
          return { data: null, error: { code: 'PGRST203', message: 'Could not find function overload' } };
        }
        return {
          data: {
            success: true,
            id: 'ffffffff-6666-4666-8666-ffffffffffff',
            log_date: args.p_log_date,
            normal_working_hours: 8,
            overtime_hours: 0,
            running_hours: 8,
          },
          error: null,
        };
      }
      return { data: {}, error: null };
    },
  };

  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (Object.hasOwn(VIRTUAL_MOCKS, specifier)) {
        return {
          url: `virtual-ist-mock://${encodeURIComponent(specifier)}`,
          shortCircuit: true,
          format: 'module',
        };
      }
      if (specifier.startsWith('node:') || isBuiltin(specifier)) {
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
      if (url.startsWith('virtual-ist-mock://')) {
        const key = decodeURIComponent(url.slice('virtual-ist-mock://'.length));
        return {
          format: 'module',
          source: VIRTUAL_MOCKS[key],
          shortCircuit: true,
        };
      }
      return nextLoad(url, context);
    },
  });

  const { submitOperatorHourLogAction } = await import('./operators.ts');
  const { assignClientOperatorAction } = await import('./client-operators.ts');
  const { getHRPayrollSummaryData } = await import('../../lib/data/payroll.ts');
  const { updateOperatorSalaryStatementAction } = await import('./payroll.ts');
  const { getPaginatedMachineHourMeterLogs } = await import('../../lib/data/machines/machine-detail.ts');
  const { getUserList } = await import('../../lib/data/users/user-list.ts');
  const { getAttendanceDetail } = await import('../../lib/data/attendance/attendance-detail.ts');

  async function withFrozenClock(isoTimestamp, fn) {
    const fixedMs = Date.parse(isoTimestamp);
    const RealDate = globalThis.Date;
    class FrozenDate extends RealDate {
      constructor(...args) {
        if (args.length === 0) {
          super(fixedMs);
        } else {
          super(...args);
        }
      }
      static now() {
        return fixedMs;
      }
    }
    globalThis.Date = FrozenDate;
    try {
      return await fn();
    } finally {
      globalThis.Date = RealDate;
    }
  }

  function resetState(userRole = 'operator') {
    state.currentUser = {
      id: userRole === 'operator' ? OP_ID : ADMIN_ID,
      role: userRole,
      full_name: 'Test Actor',
      email: 'actor@reach.test',
    };
    state.filtersCaptured = [];
    state.rpcCalls = [];
    state.machineHourLogs = [];
    state.rejectedReviewLogIds = [];
    state.replacedLogIds = [];
    state.users = [];
    state.failAttendanceRpc = false;
    state.failSubmitRpc = false;
  }

  // 2026-12-31T20:00:00Z === 2027-01-01 01:30:00 IST (already Jan 1, 2027 in India, still Dec 31 in UTC & LA!)
  const IST_NEW_YEAR_NIGHT_UTC = '2026-12-31T20:00:00.000Z';

  test('operators.ts accepts today IST (2027-01-01) and rejects today-8 IST (2026-12-24) even in UTC/LA TZ', async () => {
    await withFrozenClock(IST_NEW_YEAR_NIGHT_UTC, async () => {
      resetState('operator');

      const todayIstRes = await submitOperatorHourLogAction({
        machineId: MACHINE_ID,
        operatorId: OP_ID,
        logDate: '2027-01-01',
        startDate: '2027-01-01',
        endDate: '2027-01-01',
        startTime: '00:10',
        endTime: '01:10',
        startMeter: 100,
        endMeter: 101,
        location: 'Mumbai Site',
        remarks: 'New Year midnight shift',
      });

      assert.equal(
        todayIstRes.errorCode,
        undefined,
        `Today IST (2027-01-01 at 01:30 IST) must be allowed, got ${todayIstRes.errorCode}: ${todayIstRes.error}`
      );
      assert.equal(todayIstRes.success, true);

      // Overlap window bounds in checkShiftOverlapServer must be computed in IST when RPC falls back
      state.filtersCaptured = [];
      state.failSubmitRpc = true;
      await submitOperatorHourLogAction({
        machineId: MACHINE_ID,
        operatorId: OP_ID,
        logDate: '2027-01-01',
        startDate: '2027-01-01',
        endDate: '2027-01-01',
        startTime: '00:10',
        endTime: '01:10',
        startMeter: 100,
        endMeter: 101,
        location: 'Mumbai Site',
        remarks: 'Fallback overlap check',
      });
      state.failSubmitRpc = false;
      const minBound = state.filtersCaptured.find((f) => f.table === 'machine_hour_logs' && f.op === 'gte' && f.col === 'log_date');
      const maxBound = state.filtersCaptured.find((f) => f.table === 'machine_hour_logs' && f.op === 'lte' && f.col === 'log_date');
      assert.equal(minBound?.val, '2026-12-30', '2027-01-01 minus 2 days in IST must be 2026-12-30');
      assert.equal(maxBound?.val, '2027-01-03', '2027-01-01 plus 2 days in IST must be 2027-01-03');

      // 8 days before 2027-01-01 IST is 2026-12-24 -> MUST reject with DATE_OUT_OF_RANGE
      const day8Res = await submitOperatorHourLogAction({
        machineId: MACHINE_ID,
        operatorId: OP_ID,
        logDate: '2026-12-24',
        startDate: '2026-12-24',
        endDate: '2026-12-24',
        startTime: '06:00',
        endTime: '14:00',
        startMeter: 90,
        endMeter: 98,
        location: 'Mumbai Site',
      });
      assert.equal(day8Res.success, false);
      assert.equal(day8Res.errorCode, 'DATE_OUT_OF_RANGE', '2026-12-24 is 8 days before 2027-01-01 IST and must be rejected');
    });
  });

  test('payroll data + action default to current IST month (2027-01-01) at 01:30 IST on Jan 1', async () => {
    await withFrozenClock(IST_NEW_YEAR_NIGHT_UTC, async () => {
      resetState('admin');
      await getHRPayrollSummaryData();
      const readCall = state.rpcCalls.find((c) => c.fnName === 'get_hr_payroll_summary');
      assert.equal(readCall?.args?.p_payroll_month, '2027-01-01');

      state.rpcCalls = [];
      await updateOperatorSalaryStatementAction(OP_ID, '', { notes: 'ok' });
      const updateCall = state.rpcCalls.find((c) => c.fnName === 'update_operator_salary_statement');
      assert.equal(updateCall?.args?.p_payroll_month, '2027-01-01');
    });
  });

  test('client-operators.ts sets optimistic valid_from to IST date (2027-01-01)', async () => {
    await withFrozenClock(IST_NEW_YEAR_NIGHT_UTC, async () => {
      resetState('admin');
      const res = await assignClientOperatorAction({
        clientId: CLIENT_ID,
        operatorId: OP_ID,
        shiftCode: 'A',
      });
      assert.equal(res.success, true);
      assert.equal(res.data?.valid_from, '2027-01-01');
    });
  });

  test('machine-detail.ts datePreset 7d / 30d / month filter using IST dates', async () => {
    await withFrozenClock(IST_NEW_YEAR_NIGHT_UTC, async () => {
      resetState('admin');
      await getPaginatedMachineHourMeterLogs({ machineId: MACHINE_ID, datePreset: '7d' });
      let gteLogDate = state.filtersCaptured.find((f) => f.op === 'gte' && f.col === 'log_date');
      assert.equal(gteLogDate?.val, '2026-12-25', '7d back from 2027-01-01 IST must be 2026-12-25');

      state.filtersCaptured = [];
      await getPaginatedMachineHourMeterLogs({ machineId: MACHINE_ID, datePreset: 'month' });
      gteLogDate = state.filtersCaptured.find((f) => f.op === 'gte' && f.col === 'log_date');
      assert.equal(gteLogDate?.val, '2027-01-01', 'Start of month on 2027-01-01 IST must be 2027-01-01');
    });
  });

  test('user-list.ts dateRange uses exact IST midnight UTC timestamps (T18:30:00Z prior UTC day)', async () => {
    await withFrozenClock(IST_NEW_YEAR_NIGHT_UTC, async () => {
      resetState('admin');
      await getUserList({ dateRange: 'today' });
      let gteCreated = state.filtersCaptured.find((f) => f.table === 'users' && f.op === 'gte' && f.col === 'created_at');
      assert.equal(gteCreated?.val, '2026-12-31T18:30:00.000Z', 'Today in IST on 2027-01-01 starts at 2026-12-31T18:30:00.000Z');

      state.filtersCaptured = [];
      await getUserList({ dateRange: 'this_year' });
      gteCreated = state.filtersCaptured.find((f) => f.table === 'users' && f.op === 'gte' && f.col === 'created_at');
      assert.equal(gteCreated?.val, '2026-12-31T18:30:00.000Z', 'this_year in IST on 2027-01-01 starts at 2027-01-01T00:00:00+05:30');
    });
  });

  test('attendance-detail.ts fallback excludes rejected and replaced shift logs', async () => {
    resetState('admin');
    state.failAttendanceRpc = true;
    state.machineHourLogs = [
      {
        id: '11111111-1111-4111-8111-111111111111',
        machine_id: MACHINE_ID,
        log_date: '2026-12-10',
        start_time: '06:00:00',
        end_time: '14:00:00',
        start_meter: 100,
        end_meter: 108,
        running_hours: 8,
        normal_working_hours: 8,
        overtime_hours: 0,
        breakdown_hours: 0,
        breakdown_minutes: 0,
        is_breakdown: false,
        shift_code: 'A',
        is_active_slot: true,
        machines: { id: MACHINE_ID, machine_id: 'EX-01', machine_name: 'Excavator', model: 'EX', serial_number: 'SN1', manufacturer: 'CAT' },
      },
      {
        id: '22222222-2222-4222-8222-222222222222',
        machine_id: MACHINE_ID,
        log_date: '2026-12-11',
        start_time: '06:00:00',
        end_time: '14:00:00',
        start_meter: 108,
        end_meter: 116,
        running_hours: 8,
        normal_working_hours: 8,
        overtime_hours: 2,
        breakdown_hours: 0,
        breakdown_minutes: 0,
        is_breakdown: false,
        shift_code: 'A',
        is_active_slot: false,
        machines: { id: MACHINE_ID, machine_id: 'EX-01', machine_name: 'Excavator', model: 'EX', serial_number: 'SN1', manufacturer: 'CAT' },
      },
      {
        id: '33333333-3333-4333-8333-333333333333',
        machine_id: MACHINE_ID,
        log_date: '2026-12-12',
        start_time: '06:00:00',
        end_time: '14:00:00',
        start_meter: 116,
        end_meter: 124,
        running_hours: 8,
        normal_working_hours: 8,
        overtime_hours: 1,
        breakdown_hours: 0,
        breakdown_minutes: 0,
        is_breakdown: false,
        shift_code: 'A',
        // Edge case: even if is_active_slot wasn't flipped in legacy/mock data, reviews & replacements exclude it
        is_active_slot: true,
        machines: { id: MACHINE_ID, machine_id: 'EX-01', machine_name: 'Excavator', model: 'EX', serial_number: 'SN1', manufacturer: 'CAT' },
      },
    ];
    state.rejectedReviewLogIds = ['22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333'];

    const res = await getAttendanceDetail(OP_ID, 2026, 12);
    assert.equal(res.summary.presentDays, 1, 'Only active non-rejected log on 2026-12-10 should count');
    assert.equal(res.summary.totalWorkedMinutes, 480);
    assert.equal(res.summary.totalOtMinutes, 0);
  });
}
