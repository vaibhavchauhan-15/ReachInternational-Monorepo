#!/usr/bin/env node
/**
 * Phase 6 Contract & Replay Readiness Suite (100% Offline, Zero DB Connections).
 *
 * Verifies:
 *   1. supabase/config.toml exists with PG 17 config and seed settings.
 *   2. supabase/.temp/project-ref and linked-project.json NEVER point to Production (dhbbgfzbyatzvqafnsqp).
 *   3. supabase/migrations/ contains ZERO rollback files, ZERO duplicate version prefixes,
 *      only valid CLI 14-digit timestamp filenames (YYYYMMDDHHMMSS_name.sql),
 *      and starts from a single clean baseline migration.
 *   4. Unintended duplicate RPC overloads are cleaned up (DROP FUNCTION IF EXISTS + single canonical signature),
 *      leaving only intentional overload wrappers (check_user_can_access_client 1-arg RLS helper).
 *   5. CI workflow (.github/workflows/ci.yml) validates clean local Supabase replay + overload check.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');
const MIGRATIONS_DIR = path.join(ROOT_DIR, 'supabase', 'migrations');
const ARCHIVE_DIR = path.join(ROOT_DIR, 'supabase', 'migrations_archive');
const ROLLBACKS_DIR = path.join(ROOT_DIR, 'supabase', 'rollbacks');
const CONFIG_TOML = path.join(ROOT_DIR, 'supabase', 'config.toml');
const TEMP_DIR = path.join(ROOT_DIR, 'supabase', '.temp');
const CI_YML = path.join(ROOT_DIR, '.github', 'workflows', 'ci.yml');

const PROD_REF = 'dhbbgfzbyatzvqafnsqp';

const INTENTIONAL_OVERLOADS = new Set([
  'check_user_can_access_client', // 1-arg RLS wrapper -> 2-arg helper
]);

const MUST_BE_SINGLE_SIGNATURE = [
  'review_machine_log',
  'bulk_update_operator_payroll_rates',
  'update_operator_payroll_rates',
  'get_attendance_daily_detail',
  'approval_decide',
  'complete_user_onboarding_atomic',
  'register_push_device',
  'submit_operator_hour_log_atomic',
  'anonymize_and_deactivate_user_atomic',
  'get_hr_payroll_summary',
];

test('1. supabase/config.toml exists with Postgres 17 configuration', () => {
  assert.equal(fs.existsSync(CONFIG_TOML), true, 'supabase/config.toml must exist for local CLI replay');
  const toml = fs.readFileSync(CONFIG_TOML, 'utf8');
  assert.match(toml, /major_version\s*=\s*17/, 'supabase/config.toml must target Postgres 17');
  assert.match(toml, /\[db\]/, 'supabase/config.toml must define [db] section');
});

test('2. supabase/.temp local CLI link never targets Production', () => {
  if (fs.existsSync(TEMP_DIR)) {
    const projectRefPath = path.join(TEMP_DIR, 'project-ref');
    if (fs.existsSync(projectRefPath)) {
      const ref = fs.readFileSync(projectRefPath, 'utf8').trim();
      assert.notEqual(ref, PROD_REF, 'supabase/.temp/project-ref must NEVER point to Production');
    }
    const linkedPath = path.join(TEMP_DIR, 'linked-project.json');
    if (fs.existsSync(linkedPath)) {
      const txt = fs.readFileSync(linkedPath, 'utf8');
      assert.equal(txt.includes(PROD_REF), false, 'supabase/.temp/linked-project.json must NEVER reference Production');
    }
  }
});

test('3. supabase/migrations/ has zero rollbacks, zero duplicate prefixes, and valid 14-digit baseline layout', () => {
  assert.equal(fs.existsSync(MIGRATIONS_DIR), true);
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  assert.ok(files.length >= 1, 'At least baseline migration must exist in supabase/migrations/');

  const rollbacks = files.filter((f) => /rollback/i.test(f));
  assert.deepEqual(rollbacks, [], `Rollback files must live in supabase/rollbacks/, found: ${rollbacks.join(', ')}`);

  const badNames = files.filter((f) => !/^\d{14}_[a-z0-9_]+\.sql$/.test(f));
  assert.deepEqual(badNames, [], `All active migrations must use 14-digit CLI timestamps: ${badNames.join(', ')}`);

  const versions = files.map((f) => f.split('_')[0]);
  const dupVersions = versions.filter((v, i) => versions.indexOf(v) !== i);
  assert.deepEqual(dupVersions, [], `Duplicate migration version prefixes found: ${dupVersions.join(', ')}`);

  assert.equal(files[0], '00000000000001_baseline.sql', 'First migration must be clean baseline');
  assert.equal(fs.existsSync(ARCHIVE_DIR), true, 'Historical migrations must be preserved in supabase/migrations_archive/');
  const archived = fs.readdirSync(ARCHIVE_DIR).filter((f) => f.endsWith('.sql'));
  assert.ok(archived.length >= 300, 'Archived historical migrations must be preserved for audit/test reference');

  const rollbackFiles = fs.readdirSync(ROLLBACKS_DIR).filter((f) => f.endsWith('.sql'));
  assert.ok(rollbackFiles.length >= 49, 'All rollback scripts (original 37 + moved 13) must live in supabase/rollbacks/');
});

test('4. Baseline and active migrations have zero unintended overloaded public RPCs and contain core Phase 3/4 objects', () => {
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  assert.ok(files.includes('00000000000001_baseline.sql'), '00000000000001_baseline.sql must exist');

  const baseline = fs.readFileSync(path.join(MIGRATIONS_DIR, '00000000000001_baseline.sql'), 'utf8');
  assert.ok(baseline.length > 50_000, 'Baseline must contain full extracted schema DDL');

  // Verify core tables, buckets, and Phase 3/4 functions are present
  for (const required of [
    'CREATE TABLE public.users',
    'CREATE TABLE public.machines',
    'CREATE TABLE public.clients',
    'CREATE TABLE public.machine_hour_logs',
    'CREATE TABLE public.approval_requests',
    'CREATE TABLE public.account_deletion_requests',
    'CREATE TABLE public.notifications',
    'CREATE TABLE public.push_devices',
    'doc_staging',
    'user_files',
    'anonymize_and_deactivate_user_atomic',
    'get_hr_payroll_summary',
  ]) {
    assert.ok(baseline.includes(required), `Baseline missing required object/symbol: ${required}`);
  }

  // Verify each must-be-single-signature RPC has only 1 active parameter signature across baseline/active migrations
  const signaturesByFn = new Map();
  const fnRe = /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.([a-z0-9_]+)\s*\(([\s\S]*?)\)\s*RETURNS/gi;
  const dropRe = /DROP\s+FUNCTION\s+(?:IF\s+EXISTS\s+)?public\.([a-z0-9_]+)\s*\(([^)]*)\)/gi;

  for (const file of files) {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    for (const m of sql.matchAll(dropRe)) {
      const fnName = m[1].toLowerCase();
      const normSig = m[2].replace(/\s+/g, ' ').replace(/\bDEFAULT\b[\s\S]*?(?=,|$)/gi, '').trim().toLowerCase();
      const set = signaturesByFn.get(fnName);
      if (set) set.delete(normSig);
    }
    for (const m of sql.matchAll(fnRe)) {
      const fnName = m[1].toLowerCase();
      const normSig = m[2]
        .replace(/--[^\n]*/g, '')
        .split(',')
        .map((p) => p.replace(/\bDEFAULT\b[\s\S]*/i, '').trim())
        .filter(Boolean)
        .map((p) => {
          const parts = p.split(/\s+/);
          // strip optional param name / IN / OUT when normalizing arity/types cleanly
          return parts[parts.length - 1].toLowerCase();
        })
        .join(',');
      if (!signaturesByFn.has(fnName)) signaturesByFn.set(fnName, new Set());
      signaturesByFn.get(fnName).add(normSig);
    }
  }

  for (const fn of MUST_BE_SINGLE_SIGNATURE) {
    const sigs = signaturesByFn.get(fn);
    assert.ok(sigs && sigs.size === 1, `Expected 1 active signature for ${fn}, got ${sigs ? sigs.size : 0}: ${sigs ? [...sigs].join(' | ') : ''}`);
  }

  for (const [fn, sigs] of signaturesByFn.entries()) {
    if (INTENTIONAL_OVERLOADS.has(fn)) continue;
    assert.equal(sigs.size, 1, `Unintended overload in active migrations for public.${fn}: ${[...sigs].join(' | ')}`);
  }

  // get_attendance_daily_detail must support optional 3-arg & 5-arg callers via defaults
  const attMatch = baseline.match(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.get_attendance_daily_detail\(([\s\S]*?)\)\s*RETURNS/i);
  assert.ok(attMatch, 'get_attendance_daily_detail must exist in baseline');
  assert.match(attMatch[1], /p_page\s+integer\s+DEFAULT\s+1/i);
  assert.match(attMatch[1], /p_page_size\s+integer\s+DEFAULT\s+31/i);
});

test('5. CI workflow includes local Supabase replay & overload check', () => {
  const ci = fs.readFileSync(CI_YML, 'utf8');
  assert.match(ci, /supabase\/setup-cli/i, 'CI must install Supabase CLI for local migration replay check');
  assert.match(ci, /supabase db reset|supabase start/i, 'CI must test migration replay on local Supabase');
  assert.match(ci, /pg_proc|overload/i, 'CI must check for unintended duplicate RPC overloads after replay');
});
