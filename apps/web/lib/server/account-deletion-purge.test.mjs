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

const VIRTUAL_MOCKS = {
  'server-only': `export {};`,
};

function resolveWithExtension(basePath) {
  for (const candidate of [
    basePath,
    `${basePath}.ts`,
    `${basePath}.tsx`,
    `${basePath}.js`,
    `${basePath}.mjs`,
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

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (Object.hasOwn(VIRTUAL_MOCKS, specifier)) {
      return {
        url: `virtual-purge-mock://${encodeURIComponent(specifier)}`,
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
    if (url.startsWith('virtual-purge-mock://')) {
      const key = decodeURIComponent(url.slice('virtual-purge-mock://'.length));
      return { format: 'module', source: VIRTUAL_MOCKS[key], shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { purgeUserStorageAndAuth } = await import('./account-deletion-purge.ts');

const USER_ID = '22222222-2222-4222-8222-222222222222';
const REQUEST_ID = '44444444-4444-4444-8444-444444444444';

function createMockAdminClient(options = {}) {
  const removed = { user_files: [], doc_staging: [] };
  const outboxUpdates = [];
  const authUpdates = [];

  const buckets = options.buckets ?? {
    user_files: {
      [`documents/${USER_ID}`]: [
        { name: 'aadhaar', id: null },
        { name: 'legacy.jpg', id: 'f1' },
      ],
      [`documents/${USER_ID}/aadhaar`]: [
        { name: 'front.jpg', id: 'f2' },
        { name: 'front_thumb.jpg', id: 'f3' },
      ],
      [`user-documents/${USER_ID}`]: [{ name: 'license.jpg', id: 'f4' }],
    },
    doc_staging: {
      [`replace/${USER_ID}`]: [{ name: 'license', id: null }],
      [`replace/${USER_ID}/license`]: [{ name: 'draft.jpg', id: 'f5' }],
      [`signup/${USER_ID}`]: [{ name: 'aadhaar.jpg', id: 'f6' }],
    },
  };

  const dbDocs = options.userDocuments ?? [
    { user_id: USER_ID, storage_path: `documents/${USER_ID}/aadhaar/front.jpg`, thumb_path: `documents/${USER_ID}/aadhaar/front_thumb.jpg` },
  ];
  const dbStaging = options.docChangeRequests ?? [
    { user_id: USER_ID, staging_path: `replace/${USER_ID}/license/draft.jpg`, staging_thumb_path: null },
  ];

  const makeQuery = (table) => {
    const filters = [];
    let updateVals = null;
    const exec = () => {
      if (table === 'approval_outbox' && updateVals) {
        outboxUpdates.push({ updateVals, filters: [...filters] });
        return { data: null, error: null };
      }
      if (table === 'user_documents') {
        return { data: dbDocs.filter((r) => filters.every((f) => r[f.col] === f.val)), error: null };
      }
      if (table === 'document_change_requests') {
        return { data: dbStaging.filter((r) => filters.every((f) => r[f.col] === f.val)), error: null };
      }
      return { data: [], error: null };
    };
    const b = {
      select() { return b; },
      update(vals) { updateVals = vals; return b; },
      is(col, val) { filters.push({ op: 'is', col, val }); return b; },
      eq(col, val) { filters.push({ op: 'eq', col, val }); return b; },
      then(resolve, reject) { return Promise.resolve(exec()).then(resolve, reject); },
    };
    return b;
  };

  return {
    removed,
    outboxUpdates,
    authUpdates,
    from(table) {
      return makeQuery(table);
    },
    storage: {
      from(bucket) {
        return {
          async list(prefix) {
            const items = buckets[bucket]?.[prefix] ?? [];
            return { data: items, error: null };
          },
          async remove(paths) {
            removed[bucket].push([...paths]);
            return { data: paths.map((name) => ({ name })), error: null };
          },
        };
      },
    },
    auth: {
      admin: {
        async updateUserById(id, attrs) {
          authUpdates.push({ id, attrs });
          return { data: { user: { id } }, error: null };
        },
      },
    },
  };
}

test('purgeUserStorageAndAuth removes all recursive user_files and doc_staging paths without duplicates and marks outbox processed', async () => {
  const adminClient = createMockAdminClient();
  const res = await purgeUserStorageAndAuth({
    adminClient,
    userId: USER_ID,
    requestId: REQUEST_ID,
    storagePaths: {
      user_files: [
        `documents/${USER_ID}/aadhaar/front.jpg`,
        `documents/${USER_ID}/extra/pan.jpg`,
        '../escape-attempt.jpg',
      ],
      doc_staging: [`signup/${USER_ID}/aadhaar.jpg`],
    },
  });

  assert.equal(res.success, true);

  const removedUserFiles = adminClient.removed.user_files.flat();
  const removedStagingFiles = adminClient.removed.doc_staging.flat();

  assert.deepEqual(
    removedUserFiles.sort(),
    [
      `documents/${USER_ID}/aadhaar/front.jpg`,
      `documents/${USER_ID}/aadhaar/front_thumb.jpg`,
      `documents/${USER_ID}/extra/pan.jpg`,
      `documents/${USER_ID}/legacy.jpg`,
      `user-documents/${USER_ID}/license.jpg`,
    ].sort(),
    'Must deduplicate DB + SQL storagePaths + recursive bucket listings and block path traversal'
  );

  assert.deepEqual(
    removedStagingFiles.sort(),
    [
      `replace/${USER_ID}/license/draft.jpg`,
      `signup/${USER_ID}/aadhaar.jpg`,
    ].sort(),
    'Must remove all staged files across replace/ and signup/'
  );

  assert.equal(adminClient.outboxUpdates.length > 0, true, 'Must mark deletion.execute outbox rows processed');
});

test('purgeUserStorageAndAuth chunks removals >100 items safely and rejects invalid UUIDs', async () => {
  const manyPaths = Array.from({ length: 125 }, (_, i) => `documents/${USER_ID}/doc_${i}.jpg`);
  const adminClient = createMockAdminClient({
    buckets: { user_files: {}, doc_staging: {} },
    userDocuments: [],
    docChangeRequests: [],
  });

  const res = await purgeUserStorageAndAuth({
    adminClient,
    userId: USER_ID,
    storagePaths: { user_files: manyPaths, doc_staging: [] },
  });

  assert.equal(res.success, true);
  assert.equal(res.removedUserFiles, 125);
  assert.equal(adminClient.removed.user_files.length, 2, 'Must batch >100 removals into chunks of 100');
  assert.equal(adminClient.removed.user_files[0].length, 100);
  assert.equal(adminClient.removed.user_files[1].length, 25);

  const bad = await purgeUserStorageAndAuth({ adminClient, userId: 'not-a-uuid' });
  assert.equal(bad.success, false);
});
