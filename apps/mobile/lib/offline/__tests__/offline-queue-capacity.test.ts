import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MOBILE_ROOT = path.resolve(__dirname, '../../..');
const MONOREPO_ROOT = path.resolve(MOBILE_ROOT, '../..');

// In-memory AsyncStorage, NetInfo, and Supabase test state shared across virtual stubs
const storageMap = new Map();
const mobileTestState = (globalThis.__OFFLINE_QUEUE_TEST_STATE__ = {
  storageMap,
  isConnected: false,
  isInternetReachable: false,
  rpcCalls: [],
  rpcError: null,
  insertError: null,
});

function resolveWithExtension(basePath) {
  const candidates = [
    basePath,
    `${basePath}.ts`,
    `${basePath}.tsx`,
    `${basePath}.js`,
    `${basePath}.mjs`,
    path.join(basePath, 'index.ts'),
    path.join(basePath, 'index.js'),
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
  '@react-native-async-storage/async-storage': `
    const s = () => globalThis.__OFFLINE_QUEUE_TEST_STATE__.storageMap;
    export default {
      async getItem(key) {
        return s().has(key) ? s().get(key) : null;
      },
      async setItem(key, val) {
        s().set(key, String(val));
      },
      async removeItem(key) {
        s().delete(key);
      },
    };
  `,
  '@react-native-community/netinfo': `
    export default {
      addEventListener() {
        return () => {};
      },
      async fetch() {
        const st = globalThis.__OFFLINE_QUEUE_TEST_STATE__;
        return {
          isConnected: st.isConnected,
          isInternetReachable: st.isInternetReachable,
        };
      },
    };
  `,
  'react-native': `
    export const AppState = {
      addEventListener() {
        return { remove() {} };
      },
    };
  `,
  '../supabase': `
    const st = () => globalThis.__OFFLINE_QUEUE_TEST_STATE__;
    export const supabase = {
      auth: {
        async getUser() {
          return { data: { user: { id: 'op-test-1' } }, error: null };
        },
      },
      async rpc(fnName, params) {
        const state = st();
        state.rpcCalls.push({ fnName, params });
        if (state.rpcError) {
          return { data: null, error: state.rpcError };
        }
        return { data: { success: true }, error: null };
      },
      from() {
        const builder = {
          insert() {
            return Promise.resolve({
              data: null,
              error: st().insertError || { message: 'insert blocked in test' },
            });
          },
          update() {
            return { eq: () => Promise.resolve({ data: null, error: null }) };
          },
        };
        return builder;
      },
    };
  `,
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (VIRTUAL_STUBS[specifier]) {
      return { url: `mobile-stub:${specifier}`, shortCircuit: true };
    }
    if (specifier === '@reachinternational/utils') {
      return {
        url: pathToFileURL(path.join(MONOREPO_ROOT, 'packages/utils/src/index.ts')).href,
        shortCircuit: true,
      };
    }
    if (specifier === '@reachinternational/types') {
      return {
        url: pathToFileURL(path.join(MONOREPO_ROOT, 'packages/types/src/index.ts')).href,
        shortCircuit: true,
      };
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
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith('mobile-stub:')) {
      const key = url.slice('mobile-stub:'.length);
      return {
        format: 'module',
        source: VIRTUAL_STUBS[key],
        shortCircuit: true,
      };
    }
    return nextLoad(url, context);
  },
});

const {
  OfflineQueueManager,
  OfflineQueueFullError,
  MAX_QUEUE_CAPACITY,
  QUEUE_STORAGE_KEY,
} = await import(pathToFileURL(path.join(__dirname, '../OfflineQueueManager.ts')).href);
const { parseOperationalErrorMessage } = await import('@reachinternational/utils');

function shiftPayload(n) {
  const day = String(((n - 1) % 28) + 1).padStart(2, '0');
  const shiftIdx = Math.floor((n - 1) / 28) + 1;
  return {
    machine_id: `machine-${n}`,
    machine_code: `SL-${String(n).padStart(3, '0')}`,
    operator_id: `operator-${n}`,
    entered_by: 'op-test-1',
    log_date: `2026-12-${day}`,
    shift_code: `S${shiftIdx}`,
    start_meter: 100 + n,
    end_meter: 108 + n,
    start_time: '08:00',
    end_time: '16:00',
  };
}

test('1. Does NOT silently drop oldest pending log when queue reaches MAX_QUEUE_CAPACITY (50)', async () => {
  const manager = OfflineQueueManager.getInstance();
  await manager.clearQueue();
  mobileTestState.storageMap.clear();

  const enqueued = [];
  for (let i = 1; i <= MAX_QUEUE_CAPACITY; i++) {
    enqueued.push(await manager.enqueue('SUBMIT_HOUR_LOG', shiftPayload(i)));
  }

  assert.equal((await manager.getQueue()).length, MAX_QUEUE_CAPACITY);

  await assert.rejects(
    () => manager.enqueue('SUBMIT_HOUR_LOG', shiftPayload(MAX_QUEUE_CAPACITY + 1)),
    (err) => {
      assert.equal(err?.code, 'QUEUE_FULL');
      return true;
    },
    'Enqueueing 51st pending mutation must reject with QUEUE_FULL instead of dropping item #1'
  );

  const afterQueue = await manager.getQueue();
  assert.equal(afterQueue.length, MAX_QUEUE_CAPACITY);
  assert.equal(afterQueue[0].id, enqueued[0].id, 'Oldest pending mutation MUST NOT be dropped');
  assert.equal(
    afterQueue[afterQueue.length - 1].id,
    enqueued[enqueued.length - 1].id,
    'Existing 50th mutation must remain preserved'
  );

  const persisted = JSON.parse(mobileTestState.storageMap.get(QUEUE_STORAGE_KEY) || '[]');
  assert.equal(persisted.length, MAX_QUEUE_CAPACITY);
  assert.equal(persisted[0].id, enqueued[0].id);
});

test('2. Protects failed, conflict, and syncing entries at capacity (never evicts unsynced failures)', async () => {
  const manager = OfflineQueueManager.getInstance();
  await manager.clearQueue();

  // Seed 1 failed (retry_count: 3), 1 conflict, 1 syncing, and 47 pending entries = 50 total
  const failedItem = await manager.enqueue('SUBMIT_HOUR_LOG', shiftPayload(1));
  await manager.updateMutation(failedItem.id, {
    status: 'failed',
    retry_count: 3,
    last_error: 'Outside 7-day window',
  });

  const conflictItem = await manager.enqueue('SUBMIT_HOUR_LOG', shiftPayload(2));
  await manager.updateMutation(conflictItem.id, {
    status: 'conflict',
    last_error: 'Shift overlaps existing entry',
  });

  const syncingItem = await manager.enqueue('SUBMIT_HOUR_LOG', shiftPayload(3));
  await manager.updateMutation(syncingItem.id, { status: 'syncing' });

  for (let i = 4; i <= MAX_QUEUE_CAPACITY; i++) {
    await manager.enqueue('SUBMIT_HOUR_LOG', shiftPayload(i));
  }

  await assert.rejects(
    () => manager.enqueue('SUBMIT_HOUR_LOG', shiftPayload(99)),
    (err) => err?.code === 'QUEUE_FULL'
  );

  const queue = await manager.getQueue();
  assert.equal(queue.length, MAX_QUEUE_CAPACITY);
  assert.ok(queue.some((i) => i.id === failedItem.id), 'Failed item (retry >= 3) must NOT be silently discarded');
  assert.ok(queue.some((i) => i.id === conflictItem.id), 'Conflict item must NOT be silently discarded');
  assert.ok(queue.some((i) => i.id === syncingItem.id), 'Syncing item must NOT be silently discarded');
});

test('3. Updating an existing duplicate shift log at capacity 50 updates in-place without evicting anything or failing', async () => {
  const manager = OfflineQueueManager.getInstance();
  await manager.clearQueue();

  const items = [];
  for (let i = 1; i <= MAX_QUEUE_CAPACITY; i++) {
    items.push(await manager.enqueue('SUBMIT_HOUR_LOG', shiftPayload(i)));
  }

  const updated = await manager.enqueue('SUBMIT_HOUR_LOG', {
    ...shiftPayload(10),
    end_meter: 120,
    remarks: 'Updated meter offline',
  });

  const queue = await manager.getQueue();
  assert.equal(queue.length, MAX_QUEUE_CAPACITY);
  assert.equal(queue[0].id, items[0].id, 'First item must NOT be evicted when updating duplicate #10');
  assert.equal(updated.id, items[9].id, 'Duplicate check must match item #10 in-place');
  assert.equal(updated.payload.end_meter, 120);
  assert.equal(updated.payload.remarks, 'Updated meter offline');
});

test('4. Prunes stale synced entries if present at capacity before rejecting', async () => {
  const manager = OfflineQueueManager.getInstance();
  await manager.clearQueue();

  const staleSynced = await manager.enqueue('SUBMIT_HOUR_LOG', shiftPayload(1));
  await manager.updateMutation(staleSynced.id, { status: 'synced' });

  for (let i = 2; i <= MAX_QUEUE_CAPACITY; i++) {
    await manager.enqueue('SUBMIT_HOUR_LOG', shiftPayload(i));
  }

  const newEntry = await manager.enqueue('SUBMIT_HOUR_LOG', shiftPayload(MAX_QUEUE_CAPACITY + 1));
  assert.ok(newEntry.id);

  const queue = await manager.getQueue();
  assert.equal(queue.length, MAX_QUEUE_CAPACITY);
  assert.equal(queue.some((i) => i.id === staleSynced.id), false, 'Already-synced entry can be pruned');
  assert.ok(queue.some((i) => i.id === newEntry.id));
});

test('5. OfflineQueueFullError formats cleanly via parseOperationalErrorMessage', () => {
  const err = new OfflineQueueFullError(MAX_QUEUE_CAPACITY);
  const parsed = parseOperationalErrorMessage(err);
  assert.equal(parsed.title, 'Offline Queue Full');
  assert.equal(parsed.code, 'QUEUE_FULL');
  assert.match(parsed.message, /50/);
});
