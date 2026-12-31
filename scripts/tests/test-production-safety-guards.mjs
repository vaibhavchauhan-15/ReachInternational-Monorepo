#!/usr/bin/env node
/**
 * Production Safety Guard Verification Suite (100% Offline, Zero DB/Network Connections).
 *
 * Exercises:
 *   1. Exact allowlist matching (vlmxciuogczumumrwyot, localhost, 127.0.0.1 — never substrings)
 *   2. Target checks across Supabase URLs, Management API project refs, DB connection strings, and JWT refs
 *   3. Disagreement detection across URL / ref / DB URL / keys
 *   4. Env file isolation (.env.local + apps/web/.env.local only; never .env) & final process.env validation
 *   5. Production-capable scripts defaulting to dry-run + strict --confirm-production=dhbbgfzbyatzvqafnsqp (no env override)
 *   6. Playwright E2E helper & webServer Dev target checks
 *   7. Subprocess refusal of Dev-only scripts when given non-Dev or Production targets (with network kill-switch)
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');
const BLOCK_NETWORK_URL = pathToFileURL(path.join(__dirname, 'helpers/block-network.mjs')).href;
const GUARD_MOD_PATH = path.join(ROOT_DIR, 'scripts/lib/load-dev-env.mjs');
const CLEANUP_MOD_PATH = path.join(ROOT_DIR, 'scripts/lib/dev-test-cleanup.mjs');
const E2E_ENV_PATH = path.join(ROOT_DIR, 'apps/web/e2e/helpers/env.ts');
const PLAYWRIGHT_CFG_PATH = path.join(ROOT_DIR, 'apps/web/playwright.config.ts');

const DEV_REF = 'vlmxciuogczumumrwyot';
const PROD_REF = 'dhbbgfzbyatzvqafnsqp';
const DEV_URL = `https://${DEV_REF}.supabase.co`;
const PROD_URL = `https://${PROD_REF}.supabase.co`;

const GUARD_ERR_RE = /\b(ABORT|Refusing|not in the allowed|disagree|Missing|Missing target|Invalid|unsafe|mismatch)\b/i;

/** Builds an unsigned synthetic JWT at runtime so static secret scanners stay clean. */
function makeMockJwt(payload) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.synthetic_test_sig_unused`;
}

function makeTempWorkspace(files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reach-guard-test-'));
  for (const [relPath, content] of Object.entries(files)) {
    const abs = path.join(dir, relPath);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
  return dir;
}

function runScriptWithBlockedNetwork(relScriptPath, { args = [], env = {}, cwd = ROOT_DIR } = {}) {
  const absScript = path.join(ROOT_DIR, relScriptPath);
  const cleanEnv = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    ComSpec: process.env.ComSpec,
    HOME: process.env.HOME,
    USERPROFILE: process.env.USERPROFILE,
    TEMP: process.env.TEMP,
    TMP: process.env.TMP,
    ...env,
  };

  try {
    const stdout = execFileSync(
      process.execPath,
      ['--import', BLOCK_NETWORK_URL, absScript, ...args],
      { cwd, env: cleanEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
    );
    return { status: 0, stdout: stdout || '', stderr: '' };
  } catch (err) {
    return {
      status: err.status ?? 1,
      stdout: err.stdout ? String(err.stdout) : '',
      stderr: err.stderr ? String(err.stderr) : String(err.message || ''),
    };
  }
}

test('1. Shared module exports exact allowlist & validation helpers', async () => {
  const mod = await import(pathToFileURL(GUARD_MOD_PATH).href);
  assert.equal(typeof mod.loadDevSupabaseEnv, 'function');
  assert.equal(typeof mod.loadDevManagementEnv, 'function');
  assert.equal(typeof mod.assertDevEnvSafe, 'function');
  assert.equal(typeof mod.validateDevTargetUrl, 'function');
  assert.equal(typeof mod.validateDevProjectRef, 'function');
  assert.equal(typeof mod.validateDevDatabaseUrl, 'function');
  assert.equal(typeof mod.validateDevAppBaseUrl, 'function');
  assert.equal(typeof mod.assertSafeClientTarget, 'function');
  assert.equal(typeof mod.assertSafeBaseUrl, 'function');
  assert.equal(typeof mod.loadProductionCapableEnv, 'function');
  assert.equal(typeof mod.assertProductionConfirmation, 'function');
  assert.equal(typeof mod.assertWebServerDevTarget, 'function');
});

test('2. Exact hostname and project ref allowlist (rejects substrings & unknown hosts)', async () => {
  const mod = await import(pathToFileURL(GUARD_MOD_PATH).href);

  // Allowed exact hosts / refs
  assert.doesNotThrow(() => mod.validateDevTargetUrl(DEV_URL, 'NEXT_PUBLIC_SUPABASE_URL'));
  assert.doesNotThrow(() => mod.validateDevTargetUrl('http://localhost:54321', 'SUPABASE_URL'));
  assert.doesNotThrow(() => mod.validateDevTargetUrl('http://127.0.0.1:54321', 'SUPABASE_URL'));
  assert.doesNotThrow(() => mod.validateDevProjectRef(DEV_REF, 'SUPABASE_PROJECT_REF'));
  assert.doesNotThrow(() => mod.validateDevAppBaseUrl('http://localhost:3000', 'QA_BASE_URL'));
  assert.doesNotThrow(() => mod.validateDevAppBaseUrl('http://127.0.0.1:3000', 'QA_BASE_URL'));

  // Rejected substring spoofs & disallowed targets
  assert.throws(() => mod.validateDevTargetUrl(PROD_URL, 'NEXT_PUBLIC_SUPABASE_URL'), GUARD_ERR_RE);
  assert.throws(
    () => mod.validateDevTargetUrl(`https://${DEV_REF}.attacker.com`, 'NEXT_PUBLIC_SUPABASE_URL'),
    GUARD_ERR_RE
  );
  assert.throws(
    () => mod.validateDevTargetUrl(`https://evil-${DEV_REF}.supabase.co`, 'NEXT_PUBLIC_SUPABASE_URL'),
    GUARD_ERR_RE
  );
  assert.throws(() => mod.validateDevTargetUrl('http://localhost.attacker.com', 'SUPABASE_URL'), GUARD_ERR_RE);
  assert.throws(() => mod.validateDevTargetUrl('http://127.0.0.1.nip.io', 'SUPABASE_URL'), GUARD_ERR_RE);
  assert.throws(() => mod.validateDevTargetUrl('https://stagingxyz.supabase.co', 'SUPABASE_URL'), GUARD_ERR_RE);
  assert.throws(() => mod.validateDevProjectRef(PROD_REF, 'DEV_REF'), GUARD_ERR_RE);
  assert.throws(() => mod.validateDevProjectRef(`${DEV_REF}-copy`, 'DEV_REF'), GUARD_ERR_RE);
  assert.throws(() => mod.validateDevAppBaseUrl('https://www.reachinternational.co.in', 'QA_BASE_URL'), GUARD_ERR_RE);
  assert.throws(() => mod.validateDevAppBaseUrl('http://localhost.evil.com:3000', 'QA_BASE_URL'), GUARD_ERR_RE);
});

test('3. Database connection strings and JWT refs validated + disagreements abort', async () => {
  const mod = await import(pathToFileURL(GUARD_MOD_PATH).href);

  // Allowed DB strings
  assert.doesNotThrow(() =>
    mod.validateDevDatabaseUrl(`postgresql://postgres:pw@db.${DEV_REF}.supabase.co:5432/postgres`, 'DATABASE_URL')
  );
  assert.doesNotThrow(() =>
    mod.validateDevDatabaseUrl(
      `postgresql://postgres.${DEV_REF}:pw@aws-0-ap-south-1.pooler.supabase.com:6543/postgres`,
      'POSTGRES_URL'
    )
  );
  assert.doesNotThrow(() =>
    mod.validateDevDatabaseUrl('postgresql://postgres:postgres@127.0.0.1:54322/postgres', 'DATABASE_URL')
  );

  // Disallowed DB strings
  assert.throws(
    () => mod.validateDevDatabaseUrl(`postgresql://postgres:pw@db.${PROD_REF}.supabase.co:5432/postgres`, 'DATABASE_URL'),
    GUARD_ERR_RE
  );
  assert.throws(
    () =>
      mod.validateDevDatabaseUrl(
        `postgresql://postgres.${PROD_REF}:pw@aws-0-ap-south-1.pooler.supabase.com:6543/postgres`,
        'DATABASE_URL'
      ),
    GUARD_ERR_RE
  );
  assert.throws(
    () =>
      mod.validateDevDatabaseUrl(
        'postgresql://postgres.otherref:pw@aws-0-ap-south-1.pooler.supabase.com:6543/postgres',
        'DATABASE_URL'
      ),
    GUARD_ERR_RE
  );
  assert.throws(
    () => mod.validateDevDatabaseUrl('postgresql://postgres:pw@prod.db.internal:5432/postgres', 'DATABASE_URL'),
    GUARD_ERR_RE
  );

  // Disagreement: Dev URL + Prod JWT key
  assert.throws(
    () =>
      mod.assertDevEnvSafe({
        env: {
          NEXT_PUBLIC_SUPABASE_URL: DEV_URL,
          SUPABASE_SECRET_KEY: makeMockJwt({ iss: 'supabase', ref: PROD_REF, role: 'anon' }),
        },
        processEnv: {},
      }),
    GUARD_ERR_RE
  );

  // Disagreement: Dev URL + local DATABASE_URL
  assert.throws(
    () =>
      mod.assertDevEnvSafe({
        env: {
          NEXT_PUBLIC_SUPABASE_URL: DEV_URL,
          DATABASE_URL: 'postgresql://postgres:pw@127.0.0.1:54322/postgres',
        },
        processEnv: {},
      }),
    GUARD_ERR_RE
  );

  // Disagreement: Dev NEXT_PUBLIC_SUPABASE_URL + Prod SUPABASE_URL
  assert.throws(
    () =>
      mod.assertDevEnvSafe({
        env: {
          NEXT_PUBLIC_SUPABASE_URL: DEV_URL,
          SUPABASE_URL: PROD_URL,
        },
        processEnv: {},
      }),
    GUARD_ERR_RE
  );

  // Disagreement: Dev URL + non-matching Management ref
  assert.throws(
    () =>
      mod.assertDevEnvSafe({
        env: {
          NEXT_PUBLIC_SUPABASE_URL: DEV_URL,
          SUPABASE_PROJECT_REF: PROD_REF,
        },
        processEnv: {},
      }),
    GUARD_ERR_RE
  );
});

test('4. Dev loader reads ONLY .env.local and apps/web/.env.local (never .env) and checks final process.env', async (t) => {
  const mod = await import(pathToFileURL(GUARD_MOD_PATH).href);
  const devJwt = makeMockJwt({ iss: 'supabase', ref: DEV_REF, role: 'anon' });

  const tmp = makeTempWorkspace({
    '.env': `NEXT_PUBLIC_SUPABASE_URL=${DEV_URL}\nSUPABASE_SECRET_KEY=${devJwt}\n`,
    '.env.local': `NEXT_PUBLIC_SUPABASE_URL=${DEV_URL}\n`,
    'apps/web/.env.local': `SUPABASE_SECRET_KEY=${devJwt}\n`,
  });
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  // Must ignore root .env completely: if only root .env has SUPABASE_SECRET_KEY, fail missing!
  const tmpOnlyDotEnv = makeTempWorkspace({
    '.env': `NEXT_PUBLIC_SUPABASE_URL=${DEV_URL}\nSUPABASE_SECRET_KEY=${devJwt}\n`,
  });
  t.after(() => fs.rmSync(tmpOnlyDotEnv, { recursive: true, force: true }));

  assert.throws(
    () => mod.loadDevSupabaseEnv({ rootDir: tmpOnlyDotEnv, processEnv: {}, requireServiceKey: true }),
    /Missing SUPABASE_SECRET_KEY/i
  );

  // Combining .env.local + apps/web/.env.local succeeds when clean
  const loaded = mod.loadDevSupabaseEnv({ rootDir: tmp, processEnv: {}, requireServiceKey: true });
  assert.equal(loaded.supabaseUrl, DEV_URL);
  assert.equal(loaded.serviceKey, devJwt);

  // Final process.env check aborts if SUPABASE_URL or NEXT_PUBLIC_SUPABASE_URL targets production
  assert.throws(
    () =>
      mod.loadDevSupabaseEnv({
        rootDir: tmp,
        processEnv: { SUPABASE_URL: PROD_URL },
        requireServiceKey: true,
      }),
    GUARD_ERR_RE
  );
});

test('5. dev-test-cleanup assertSafeDevTarget fails closed when URL is empty', async () => {
  const cleanup = await import(pathToFileURL(CLEANUP_MOD_PATH).href);
  assert.throws(() => cleanup.assertSafeDevTarget({}), GUARD_ERR_RE);
  assert.throws(() => cleanup.assertSafeDevTarget({ supabaseUrl: '' }), GUARD_ERR_RE);
  assert.throws(() => cleanup.assertSafeDevTarget({ supabaseUrl: PROD_URL }), GUARD_ERR_RE);
  assert.doesNotThrow(() => cleanup.assertSafeDevTarget({ supabaseUrl: DEV_URL }));
});

test('6. Production-capable scripts default to dry-run and require --confirm-production=dhbbgfzbyatzvqafnsqp', (t) => {
  // 6a. pipeline-logsheet-import.mjs with --push against Production (without --confirm-production)
  const sampleCsvDir = makeTempWorkspace({
    'sample.csv':
      'Log Date,Operator Employee ID,Operator Name,Shift Code,Start Time,End Time,Start HMR,End HMR\n2026-01-01,EMP1,Test,S1,06:00,14:00,100,108\n',
  });
  t.after(() => fs.rmSync(sampleCsvDir, { recursive: true, force: true }));
  const sampleCsv = path.join(sampleCsvDir, 'sample.csv');

  const resNoFlag = runScriptWithBlockedNetwork('scripts/pipeline-logsheet-import.mjs', {
    args: ['--file', sampleCsv, '--push'],
    env: {
      SUPABASE_PROJECT_REF: PROD_REF,
      SUPABASE_ACCESS_TOKEN: 'sbp_dummy_test_token',
    },
  });
  assert.notEqual(resNoFlag.status, 0, 'pipeline --push against prod must exit non-zero without confirmation');
  assert.doesNotMatch(resNoFlag.stderr + resNoFlag.stdout, /NETWORK_BLOCKED_IN_TEST/);
  assert.match(resNoFlag.stderr + resNoFlag.stdout, /--confirm-production=dhbbgfzbyatzvqafnsqp/);

  // Env var override must NEVER bypass confirmation
  const resEnvBypass = runScriptWithBlockedNetwork('scripts/pipeline-logsheet-import.mjs', {
    args: ['--file', sampleCsv, '--push'],
    env: {
      SUPABASE_PROJECT_REF: PROD_REF,
      SUPABASE_ACCESS_TOKEN: 'sbp_dummy_test_token',
      ALLOW_PROD_ENV: '1',
      CONFIRM_PRODUCTION: PROD_REF,
    },
  });
  assert.notEqual(resEnvBypass.status, 0, 'env vars must not bypass CLI confirmation');
  assert.doesNotMatch(resEnvBypass.stderr + resEnvBypass.stdout, /NETWORK_BLOCKED_IN_TEST/);
  assert.match(resEnvBypass.stderr + resEnvBypass.stdout, /--confirm-production=dhbbgfzbyatzvqafnsqp/);

  // Mismatched confirmation vs Dev ref must abort cleanly
  const resMismatch = runScriptWithBlockedNetwork('scripts/pipeline-logsheet-import.mjs', {
    args: ['--file', sampleCsv, '--push', `--confirm-production=${PROD_REF}`],
    env: {
      SUPABASE_PROJECT_REF: DEV_REF,
      SUPABASE_ACCESS_TOKEN: 'sbp_dummy_test_token',
    },
  });
  assert.notEqual(resMismatch.status, 0, 'mismatched --confirm-production must abort');
  assert.doesNotMatch(resMismatch.stderr + resMismatch.stdout, /NETWORK_BLOCKED_IN_TEST/);

  // 6b. heal-corrupted-production-documents.mjs
  const healTmp = makeTempWorkspace({
    '.env.production': `NEXT_PUBLIC_SUPABASE_URL=${PROD_URL}\nSUPABASE_SECRET_KEY=${makeMockJwt({ ref: PROD_REF, role: 'anon' })}\n`,
  });
  t.after(() => fs.rmSync(healTmp, { recursive: true, force: true }));

  // Default (no --execute) logs DRY RUN mode cleanly before read call
  const healDryRun = runScriptWithBlockedNetwork('apps/web/scripts/heal-corrupted-production-documents.mjs', {
    args: [],
    cwd: healTmp,
    env: {},
  });
  assert.match(healDryRun.stdout + healDryRun.stderr, /DRY[\s_-]*RUN/i, 'heal script must default to dry-run mode');

  // With --execute and NO confirmation flag -> refuse before network even if ALLOW_PROD_ENV=1
  const healNoConfirm = runScriptWithBlockedNetwork('apps/web/scripts/heal-corrupted-production-documents.mjs', {
    args: ['--execute'],
    cwd: healTmp,
    env: { ALLOW_PROD_ENV: '1' },
  });
  assert.notEqual(healNoConfirm.status, 0, 'heal --execute must require --confirm-production even with ALLOW_PROD_ENV=1');
  assert.doesNotMatch(healNoConfirm.stderr + healNoConfirm.stdout, /NETWORK_BLOCKED_IN_TEST/);
  assert.match(healNoConfirm.stderr + healNoConfirm.stdout, /--confirm-production=dhbbgfzbyatzvqafnsqp/);
});

test('7. E2E helper & webServer guard rejects production process.env, .env, and non-local QA_BASE_URL', async (t) => {
  const mod = await import(pathToFileURL(GUARD_MOD_PATH).href);
  const webTmp = makeTempWorkspace({
    'apps/web/.env.local': `NEXT_PUBLIC_SUPABASE_URL=${DEV_URL}\n`,
    'apps/web/.env': `NEXT_PUBLIC_SUPABASE_URL=${PROD_URL}\n`,
  });
  t.after(() => fs.rmSync(webTmp, { recursive: true, force: true }));

  // Next.js loads apps/web/.env automatically during pnpm dev/start, so webServer check must abort if it contains prod!
  assert.throws(
    () =>
      mod.assertWebServerDevTarget({
        rootDir: webTmp,
        webRoot: path.join(webTmp, 'apps/web'),
        processEnv: {},
        baseURL: 'http://localhost:3000',
      }),
    GUARD_ERR_RE
  );

  // Rejects production QA_BASE_URL
  assert.throws(
    () =>
      mod.assertWebServerDevTarget({
        rootDir: ROOT_DIR,
        webRoot: path.join(ROOT_DIR, 'apps/web'),
        processEnv: {},
        baseURL: 'https://www.reachinternational.co.in',
      }),
    GUARD_ERR_RE
  );

  // Rejects production env in process.env even when apps/web/.env is clean
  const cleanWebTmp = makeTempWorkspace({
    '.env.local': `NEXT_PUBLIC_SUPABASE_URL=${DEV_URL}\n`,
    'apps/web/.env.local': `NEXT_PUBLIC_SUPABASE_URL=${DEV_URL}\n`,
  });
  t.after(() => fs.rmSync(cleanWebTmp, { recursive: true, force: true }));

  assert.throws(
    () =>
      mod.assertWebServerDevTarget({
        rootDir: cleanWebTmp,
        webRoot: path.join(cleanWebTmp, 'apps/web'),
        processEnv: { SUPABASE_URL: PROD_URL },
        baseURL: 'http://localhost:3000',
      }),
    GUARD_ERR_RE
  );

  // Verify e2e/helpers/env.ts rejects SUPABASE_URL targeting production even when ALLOW_PROD_ENV=1
  const probeScript = `
    import { getDevSupabaseConfig } from ${JSON.stringify(pathToFileURL(E2E_ENV_PATH).href)};
    getDevSupabaseConfig();
  `;
  const e2eTmpScript = path.join(cleanWebTmp, 'probe.mjs');
  fs.writeFileSync(e2eTmpScript, probeScript, 'utf8');
  let errOut = '';
  let failed = false;
  try {
    execFileSync(process.execPath, ['--experimental-strip-types', '--import', BLOCK_NETWORK_URL, e2eTmpScript], {
      cwd: ROOT_DIR,
      env: { ...process.env, SUPABASE_URL: PROD_URL, ALLOW_PROD_ENV: '1' },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    failed = true;
    errOut = String(err.stderr || '') + String(err.stdout || '');
  }
  assert.equal(failed, true, 'e2e/helpers/env.ts must throw when SUPABASE_URL points to production');
  assert.match(errOut, GUARD_ERR_RE, `Expected safety guard error from env.ts, got:\n${errOut}`);
  assert.doesNotMatch(errOut, /NETWORK_BLOCKED_IN_TEST/);

  // Verify apps/web/playwright.config.ts actually invokes assertWebServerDevTarget / loadQaEnv
  const pwSrc = fs.readFileSync(PLAYWRIGHT_CFG_PATH, 'utf8');
  assert.match(pwSrc, /assertWebServerDevTarget|loadQaEnv/);
});

test('8. Representative Dev-only scripts refuse Production targets offline before any network call', () => {
  const prodJwt = makeMockJwt({ iss: 'supabase', ref: PROD_REF, role: 'anon' });

  const prodEnv = {
    NEXT_PUBLIC_SUPABASE_URL: PROD_URL,
    SUPABASE_URL: PROD_URL,
    EXPO_PUBLIC_SUPABASE_URL: PROD_URL,
    SUPABASE_SECRET_KEY: prodJwt,
    SUPABASE_SERVICE_ROLE_KEY: prodJwt,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: prodJwt,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: prodJwt,
    EXPO_PUBLIC_SUPABASE_ANON_KEY: prodJwt,
    SUPABASE_ACCESS_TOKEN: 'sbp_dummy_test_token',
    DEV_REF: PROD_REF,
    SUPABASE_PROJECT_REF: PROD_REF,
    QA_BASE_URL: 'https://www.reachinternational.co.in',
    MONITOR_BASE_URL: 'https://www.reachinternational.co.in',
  };

  const devOnlyScripts = [
    'supabase/exec_migration.mjs',
    'supabase/scripts/049_apply_migration.mjs',
    'supabase/scripts/backfill_all_approvals.mjs',
    'supabase/scripts/backfill_document_verification.mjs',
    'supabase/admin.mjs',
    'supabase/seed_dummy_data.mjs',
    'supabase/verify_seed.mjs',
    'supabase/verify_careers.mjs',
    'apps/web/scripts/seed_locations.mjs',
    'apps/web/scripts/seed_all_relational_locations.mjs',
    'apps/web/scripts/seed_relational_hierarchy.mjs',
    'apps/web/scripts/seed_villages.mjs',
    'apps/web/scripts/test-careers-public.mjs',
    'apps/web/scripts/test-machine-detail-navigation.mjs',
    'apps/web/scripts/test-phase6-signup-action.mjs',
    'apps/web/scripts/test-phase7-document-read-replace.mjs',
    'apps/web/scripts/test-phase8-admin-verification.mjs',
    'apps/web/scripts/measure-operations-monitor.mjs',
    'performance/load-test/scripts/operations-load-test.mjs',
    'performance/load-test/scripts/operations-performance-agent.mjs',
    'apps/mobile/test/test-machines-rbac.mjs',
    'apps/mobile/test/test-mobile-document-upload-staging.mjs',
    'scripts/reverify-all-components.mjs',
    'scripts/qa-lighthouse.mjs',
    'scripts/qa-pipeline.mjs',
    'tests/operations/test-date-based-assignment.mjs',
    'tests/dashboard/test-live-dashboard-analytics.mjs',
    'supabase/tests/test_operations_security_rls_regression.mjs',
    'supabase/tests/qa/operations-data-integrity.mjs',
  ];

  for (const scriptPath of devOnlyScripts) {
    const res = runScriptWithBlockedNetwork(scriptPath, { env: prodEnv });
    const combined = `${res.stdout}\n${res.stderr}`;
    assert.notEqual(
      res.status,
      0,
      `${scriptPath} must exit non-zero when given Production targets`
    );
    assert.doesNotMatch(
      combined,
      /NETWORK_BLOCKED_IN_TEST/,
      `${scriptPath} attempted a network call before refusing Production! Output:\n${combined.slice(0, 500)}`
    );
    assert.match(
      combined,
      GUARD_ERR_RE,
      `${scriptPath} did not emit a safety-guard refusal message. Output:\n${combined.slice(0, 500)}`
    );
  }
});
