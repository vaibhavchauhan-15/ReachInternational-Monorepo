import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isBuiltin, registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MOBILE_ROOT = path.resolve(__dirname, '../../..');
const MONOREPO_ROOT = path.resolve(MOBILE_ROOT, '../..');

const state = (globalThis.__MOBILE_ATTENDANCE_TEST_STATE__ = {
  machineHourLogs: [],
  rejectedReviewLogIds: [],
  replacedLogIds: [],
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
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return pathToFileURL(candidate).href;
      }
    } catch {}
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '../supabase') {
      return { url: 'virtual-mobile-supabase://client', shortCircuit: true, format: 'module' };
    }
    if (specifier.startsWith('node:') || isBuiltin(specifier)) {
      return nextResolve(specifier, context);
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
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === 'virtual-mobile-supabase://client') {
      return {
        format: 'module',
        shortCircuit: true,
        source: `
          export const supabase = {
            from(table) {
              const filters = [];
              const exec = () => {
                const s = globalThis.__MOBILE_ATTENDANCE_TEST_STATE__;
                if (table === 'users') {
                  return {
                    data: {
                      id: 'op-1',
                      employee_id: 'EMP-1',
                      full_name: 'Operator One',
                      role: 'operator',
                      shift_start_time: '06:00:00',
                      shift_end_time: '14:00:00',
                    },
                    error: null,
                  };
                }
                if (table === 'machine_hour_logs') {
                  const repFilter = filters.find((f) => f.op === 'in' && f.col === 'replaces_log_id');
                  if (repFilter) {
                    return { data: s.replacedLogIds.map((id) => ({ replaces_log_id: id })), error: null };
                  }
                  const activeEq = filters.find((f) => f.op === 'eq' && f.col === 'is_active_slot');
                  const rows = s.machineHourLogs.filter((r) => !activeEq || r.is_active_slot === activeEq.val);
                  return { data: rows, error: null };
                }
                if (table === 'machine_log_reviews') {
                  return { data: s.rejectedReviewLogIds.map((id) => ({ log_id: id })), error: null };
                }
                return { data: [], error: null };
              };
              const builder = {
                select() { return builder; },
                eq(col, val) { filters.push({ op: 'eq', col, val }); return builder; },
                in(col, val) { filters.push({ op: 'in', col, val }); return builder; },
                gte(col, val) { filters.push({ op: 'gte', col, val }); return builder; },
                lte(col, val) { filters.push({ op: 'lte', col, val }); return builder; },
                order() { return builder; },
                maybeSingle() { return Promise.resolve(exec()); },
                then(resolve, reject) { return Promise.resolve(exec()).then(resolve, reject); },
              };
              return builder;
            },
            async rpc() {
              return { data: null, error: { message: 'RPC unavailable' } };
            },
          };
        `,
      };
    }
    return nextLoad(url, context);
  },
});

const { getAttendanceDailyDetail } = await import('../attendance.ts');
const { cancelPendingAccountDeletionRequest } = await import('../accountDeletion.ts');

function createDeletionMockClient(rowsByTable) {
  return {
    from(table) {
      const filters = [];
      let updateVals = null;
      const exec = () => {
        const list = rowsByTable[table] || [];
        const matched = list.filter((row) => filters.every((f) => row[f.col] === f.val));
        if (updateVals) {
          for (const row of matched) Object.assign(row, updateVals);
        }
        return { data: matched.map((r) => ({ id: r.id })), error: null };
      };
      const builder = {
        update(vals) { updateVals = vals; return builder; },
        eq(col, val) { filters.push({ col, val }); return builder; },
        select() { return Promise.resolve(exec()); },
      };
      return builder;
    },
  };
}

test('mobile cancelPendingAccountDeletionRequest blocks non-pending statuses and cancels pending', async () => {
  for (const terminalStatus of ['approved', 'rejected', 'cancelled']) {
    const tables = {
      account_deletion_requests: [{ id: 'del-1', user_id: 'op-1', status: terminalStatus }],
      profile_change_requests: [],
    };
    const res = await cancelPendingAccountDeletionRequest(createDeletionMockClient(tables), 'del-1', 'op-1');
    assert.equal(res.success, false, `Must reject cancelling ${terminalStatus} deletion request`);
    assert.equal(tables.account_deletion_requests[0].status, terminalStatus);
  }

  const pendingTables = {
    account_deletion_requests: [{ id: 'del-2', user_id: 'op-1', status: 'pending' }],
    profile_change_requests: [],
  };
  const okRes = await cancelPendingAccountDeletionRequest(createDeletionMockClient(pendingTables), 'del-2', 'op-1');
  assert.equal(okRes.success, true);
  assert.equal(pendingTables.account_deletion_requests[0].status, 'cancelled');
});

test('mobile getAttendanceDailyDetail fallback excludes rejected and replaced logs', async () => {
  state.machineHourLogs = [
    {
      id: 'log-active',
      machine_id: 'm1',
      log_date: '2026-12-10',
      start_time: '06:00:00',
      end_time: '14:00:00',
      start_meter: 10,
      end_meter: 18,
      running_hours: 8,
      normal_working_hours: 8,
      overtime_hours: 0,
      breakdown_hours: 0,
      breakdown_minutes: 0,
      is_breakdown: false,
      shift_code: 'A',
      is_active_slot: true,
      machines: { id: 'm1', machine_id: 'EX-1', machine_name: 'Excavator', model: 'EX', serial_number: 'S1', manufacturer: 'CAT' },
    },
    {
      id: 'log-rejected',
      machine_id: 'm1',
      log_date: '2026-12-11',
      start_time: '06:00:00',
      end_time: '14:00:00',
      start_meter: 18,
      end_meter: 26,
      running_hours: 8,
      normal_working_hours: 8,
      overtime_hours: 2,
      breakdown_hours: 0,
      breakdown_minutes: 0,
      is_breakdown: false,
      shift_code: 'A',
      is_active_slot: false,
      machines: { id: 'm1', machine_id: 'EX-1', machine_name: 'Excavator', model: 'EX', serial_number: 'S1', manufacturer: 'CAT' },
    },
    {
      id: 'log-replaced',
      machine_id: 'm1',
      log_date: '2026-12-12',
      start_time: '06:00:00',
      end_time: '14:00:00',
      start_meter: 26,
      end_meter: 34,
      running_hours: 8,
      normal_working_hours: 8,
      overtime_hours: 1,
      breakdown_hours: 0,
      breakdown_minutes: 0,
      is_breakdown: false,
      shift_code: 'A',
      is_active_slot: true,
      machines: { id: 'm1', machine_id: 'EX-1', machine_name: 'Excavator', model: 'EX', serial_number: 'S1', manufacturer: 'CAT' },
    },
  ];
  state.rejectedReviewLogIds = ['log-rejected'];
  state.replacedLogIds = ['log-replaced'];

  const res = await getAttendanceDailyDetail('op-1', 2026, 12, 1, 31);
  assert.equal(res.summary.presentDays, 1, 'Only non-rejected non-replaced active log should count');
  assert.equal(res.summary.totalWorkedMinutes, 480);
  assert.equal(res.summary.totalOtMinutes, 0);
});
