/**
 * ReachInternational Mobile — Hybrid Search & Users Directory Render-Stability Verification
 *
 * Reproduces the React 19 dev passive-update-loop scenario (`Maximum update depth exceeded`)
 * against the real `useUsersDirectory` and `useHybridSearch` hooks, and verifies across all
 * mobile list screens that:
 * 1. `useUsersDirectory` memoizes `rows` and uses stable module-level empty array fallbacks.
 * 2. `useHybridSearch` manages `seenPool` internally with `getIdRef`, `filterKey`, and an
 *    `Object.is` element-wise bailout — even when callers pass fresh `baseItems` arrays or inline `getId`.
 * 3. Zero mobile list screens/tabs duplicate unbailed `setSeen*Pool` (`Array.from(map.values())`) effects.
 * 4. Real React 19 (`NODE_ENV=development`, `NESTED_PASSIVE_UPDATE_LIMIT=50`) renders stabilize
 *    immediately with zero `"Maximum update depth exceeded"` console errors across 60+ re-renders.
 *
 * Run: node apps/mobile/test/test-hybrid-search-render-stability.mjs
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const mobileRoot = path.resolve(__dirname, '..');
const rootDir = path.resolve(mobileRoot, '../..');
const reqWeb = createRequire(path.join(rootDir, 'apps/web/package.json'));
const reqMobile = createRequire(path.join(mobileRoot, 'package.json'));

function findPnpmPkg(prefix, pkgSubpath) {
  const pnpmDir = path.join(rootDir, 'node_modules/.pnpm');
  const entry = fs.readdirSync(pnpmDir).find((name) => name.startsWith(prefix));
  if (!entry) throw new Error(`Missing pnpm package matching ${prefix}`);
  return path.join(pnpmDir, entry, 'node_modules', pkgSubpath);
}

const esbuild = reqWeb(findPnpmPkg('esbuild@', 'esbuild'));
const { chromium } = reqWeb('@playwright/test');

// ── 1. Static Source Contracts Across Hooks & All 11 Mobile Screens ──────────
const useUsersDirSrc = fs.readFileSync(
  path.join(mobileRoot, 'lib/hooks/useUsersDirectory.ts'),
  'utf8'
);
assert.match(useUsersDirSrc, /const EMPTY_USER_ROWS\s*:\s*never\[\]\s*=\s*\[\]/);
assert.match(useUsersDirSrc, /const EMPTY_USER_SUPERVISORS\s*:\s*never\[\]\s*=\s*\[\]/);
assert.match(useUsersDirSrc, /useMemo<UserDirectoryRow\[\]>/);
assert.match(useUsersDirSrc, /supervisors:\s*firstPage\?\.supervisors\s*\?\?\s*EMPTY_USER_SUPERVISORS/);

const mobileSearchSrc = fs.readFileSync(
  path.join(mobileRoot, 'lib/hooks/useHybridSearch.ts'),
  'utf8'
);
assert.match(mobileSearchSrc, /const getIdRef\s*=\s*useRef\(getId\)/);
assert.match(
  mobileSearchSrc,
  /nextItems\.every\(\(item,\s*idx\)\s*=>\s*Object\.is\(item,\s*prev\.items\[idx\]\)\)/
);
assert.match(mobileSearchSrc, /filterKey\?:\s*string/);
assert.doesNotMatch(
  mobileSearchSrc,
  /dedupeAndIndexHybridPool\(\{[\s\S]*?\}\),\s*\[[^\]]*\bgetId\b[^\]]*\]/,
  'indexedPool useMemo must depend on stable readId, not unstable inline getId'
);

const migratedScreens = [
  'app/(app)/users/index.tsx',
  'app/(app)/machines.tsx',
  'app/(app)/clients/index.tsx',
  'app/(app)/audit/index.tsx',
  'app/(app)/running-logs.tsx',
  'app/(app)/hiring/applications.tsx',
  'app/(app)/hiring/jobs/index.tsx',
  'app/(app)/marketing/equipment/index.tsx',
  'app/(app)/marketing/equipment/enquiries.tsx',
  'app/(app)/admin/sales/rfq/index.tsx',
  'components/operations/MobileOperatorHistoryTab.tsx',
];

for (const relPath of migratedScreens) {
  const src = fs.readFileSync(path.join(mobileRoot, relPath), 'utf8');
  assert.doesNotMatch(
    src,
    /setSeen\w*Pool/,
    `${relPath} must not duplicate manual setSeen*Pool effects`
  );
  assert.match(
    src,
    /useHybridSearch(?:<[^>]+>)?\([\s\S]*?filterKey:/,
    `${relPath} must delegate pool scoping to useHybridSearch({ filterKey })`
  );
}

// ── 2. Real React 19 (Development Mode) Render & Passive-Loop Runtime Check ──
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reach-mobile-loop-qa-'));
const stubRqPath = path.join(tmpDir, 'rq-stub.ts');
const stubSupabasePath = path.join(tmpDir, 'supabase-stub.ts');
const entryPath = path.join(tmpDir, 'entry.tsx');

let mobServer;
let browser;

try {
  fs.writeFileSync(
    stubRqPath,
    `
export const keepPreviousData = {};
export function useQueryClient() {
  return { invalidateQueries: async () => {} };
}
export function useInfiniteQuery() {
  return (globalThis as any).__TEST_INFINITE_QUERY__;
}
`,
    'utf8'
  );

  fs.writeFileSync(
    stubSupabasePath,
    `
export const supabase = { rpc: async () => ({ data: null, error: null }) };
`,
    'utf8'
  );

  fs.writeFileSync(
    entryPath,
    `
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { useUsersDirectory } from ${JSON.stringify(
      path.join(mobileRoot, 'lib/hooks/useUsersDirectory.ts')
    )};
import { useHybridSearch } from ${JSON.stringify(
      path.join(mobileRoot, 'lib/hooks/useHybridSearch.ts')
    )};

const SAMPLE_PAGES = [
  {
    rows: [
      { id: 'u-1', full_name: 'Vaibhav Verma', employee_id: 'EMP-0010', role: 'operator' },
      { id: 'u-2', full_name: 'Aarav Sharma', employee_id: 'EMP-0022', role: 'supervisor' },
    ],
    total: 2,
    summary: null,
    supervisors: [{ id: 's-1', full_name: 'Aarav Sharma', employee_id: 'EMP-0022' }],
    searchQuery: '',
    page: 1,
  },
];

const OTHER_SCOPE_ITEMS = [
  { id: 'u-3', full_name: 'Zoya Khan', employee_id: 'EMP-0099', role: 'admin' },
];

(globalThis as any).__TEST_INFINITE_QUERY__ = {
  data: { pages: SAMPLE_PAGES },
  isLoading: false,
  isFetching: false,
  isRefetching: false,
  isPlaceholderData: false,
  hasNextPage: false,
  fetchNextPage: async () => {},
  refetch: async () => {},
};

const extractFields = (u: any) => [u.full_name, u.employee_id, u.role];

function DirectoryStabilityHarness() {
  const [tick, setTick] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterKey, setFilterKey] = useState('role:all');
  const [unstableWrapper, setUnstableWrapper] = useState(false);

  const dir = useUsersDirectory({
    filters: {
      searchQuery: '',
      roleFilter: 'all',
      statusFilter: 'all',
      stateFilter: 'all',
      supervisorFilter: 'all',
      kycFilter: 'all',
      dateRangeFilter: 'all',
      sortBy: 'name_asc',
    },
    enabled: true,
  });

  // Intentionally recreate an unstable array reference on every render when unstableWrapper=true
  // and pass an unstable inline getId on every render to verify useHybridSearch never loops.
  const baseItems =
    filterKey === 'role:admin'
      ? [...OTHER_SCOPE_ITEMS]
      : unstableWrapper
        ? [...dir.rows]
        : dir.rows;

  const hybrid = useHybridSearch({
    searchQuery,
    committedQuery: '',
    baseItems,
    filterKey,
    serverItems: null,
    serverQuery: '',
    isPlaceholderData: false,
    isFetching: false,
    extractSearchFields: extractFields,
    getId: (u: any) => u.id,
  });

  const rowsHistory = (globalThis as any).__ROWS_HISTORY__ || ((globalThis as any).__ROWS_HISTORY__ = []);
  rowsHistory.push(dir.rows);

  const renderCount = ((globalThis as any).__RENDER_COUNT__ = ((globalThis as any).__RENDER_COUNT__ || 0) + 1);

  (globalThis as any).__HARNESS__ = {
    getState: () => ({
      tick,
      searchQuery,
      filterKey,
      renderCount,
      rowsRefStable: rowsHistory.every((r: any) => r === rowsHistory[0]),
      displayIds: hybrid.displayItems.map((u: any) => u.id),
    }),
    bumpTick: () => setTick((n) => n + 1),
    setUnstableWrapper,
    setSearchQuery,
    setFilterKey,
  };

  return React.createElement(
    'div',
    { 'data-testid': 'probe', 'data-count': String(hybrid.displayItems.length) },
    String(tick)
  );
}

createRoot(document.getElementById('root')!).render(React.createElement(DirectoryStabilityHarness));
`,
    'utf8'
  );

  const bundled = await esbuild.build({
    entryPoints: [entryPath],
    bundle: true,
    write: false,
    format: 'iife',
    jsx: 'automatic',
    plugins: [
      {
        name: 'hook-test-stubs',
        setup(build) {
          build.onResolve({ filter: /^@tanstack\/react-query$/ }, () => ({ path: stubRqPath }));
          build.onResolve({ filter: /^\.\.\/supabase$/ }, () => ({ path: stubSupabasePath }));
        },
      },
    ],
    alias: {
      react: path.dirname(reqMobile.resolve('react/package.json')),
      'react-dom': path.dirname(reqMobile.resolve('react-dom/package.json')),
      '@reachinternational/utils': path.join(rootDir, 'packages/utils/src/index.ts'),
    },
    nodePaths: [path.join(mobileRoot, 'node_modules'), path.join(rootDir, 'node_modules')],
    define: {
      'process.env.NODE_ENV': '"development"',
      __DEV__: 'true',
    },
  });

  const bundleJs = bundled.outputFiles[0].text;
  mobServer = http.createServer((req, res) => {
    if (req.url === '/test.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(bundleJs);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!DOCTYPE html><html><body><div id="root"></div><script src="/test.js"></script></body></html>');
  });
  await new Promise((resolve) => mobServer.listen(0, '127.0.0.1', resolve));
  const { port } = mobServer.address();

  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();

  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
  await page.waitForSelector('[data-testid="probe"]');
  await page.waitForTimeout(100);

  // Verify initial stabilized state and `useUsersDirectory` rows memoization
  for (let i = 0; i < 10; i++) {
    await page.evaluate(() => window.__HARNESS__.bumpTick());
  }
  await page.waitForTimeout(100);

  const afterStable = await page.evaluate(() => window.__HARNESS__.getState());
  assert.equal(afterStable.rowsRefStable, true, 'useUsersDirectory.rows reference must stay identical across re-renders');
  assert.deepEqual(afterStable.displayIds, ['u-1', 'u-2']);
  assert.ok(
    afterStable.renderCount <= 15,
    `Expected <= 15 commits for 10 ticks, got ${afterStable.renderCount}`
  );

  // Stress test with unstable fresh baseItems array + inline getId across > 50 passive flushes
  await page.evaluate(() => window.__HARNESS__.setUnstableWrapper(true));
  const beforeStress = await page.evaluate(() => window.__HARNESS__.getState().renderCount);
  for (let i = 0; i < 60; i++) {
    await page.evaluate(() => window.__HARNESS__.bumpTick());
  }
  await page.waitForTimeout(150);

  const afterStress = await page.evaluate(() => window.__HARNESS__.getState());
  const deltaCommits = afterStress.renderCount - beforeStress;
  assert.ok(
    deltaCommits <= 62,
    `Unstable baseItems wrapper + inline getId caused unexpected cascade commits: ${deltaCommits}`
  );
  assert.deepEqual(afterStress.displayIds, ['u-1', 'u-2']);

  // Verify filterKey switch clears stale pool immediately without leakage
  await page.evaluate(() => {
    window.__HARNESS__.setSearchQuery('Vaibhav');
  });
  await page.waitForTimeout(50);
  const searchBeforeSwitch = await page.evaluate(() => window.__HARNESS__.getState().displayIds);
  assert.deepEqual(searchBeforeSwitch, ['u-1']);

  await page.evaluate(() => {
    window.__HARNESS__.setFilterKey('role:admin');
    window.__HARNESS__.setSearchQuery('Zoya');
  });
  await page.waitForTimeout(50);
  const searchAfterSwitch = await page.evaluate(() => window.__HARNESS__.getState().displayIds);
  assert.deepEqual(searchAfterSwitch, ['u-3']);

  await page.evaluate(() => {
    window.__HARNESS__.setSearchQuery('Vaibhav');
  });
  await page.waitForTimeout(50);
  const oldScopeLeakCheck = await page.evaluate(() => window.__HARNESS__.getState().displayIds);
  assert.deepEqual(
    oldScopeLeakCheck,
    [],
    'Items from previous filterKey must not leak into new scope pool'
  );

  assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join(' | ')}`);
  assert.deepEqual(
    consoleErrors,
    [],
    `Unexpected console errors (must have 0 Maximum update depth exceeded errors): ${consoleErrors.join(' | ')}`
  );

  console.log(
    `ALL MOBILE HYBRID SEARCH & USERS DIRECTORY RENDER STABILITY CHECKS PASSED (renderCount=${afterStress.renderCount}, consoleErrors=0).`
  );
} finally {
  if (browser) await browser.close();
  if (mobServer) mobServer.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
