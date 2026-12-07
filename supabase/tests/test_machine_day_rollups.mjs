#!/usr/bin/env node
/**
 * Migration 276 - machine_day_rollups consistency + summary latency suite.
 *
 * Proves:
 *   1. the set-based trigger keeps machine_day_rollups equal to the raw
 *      aggregate after INSERT, UPDATE (hours/breakdown/is_active_slot) and DELETE;
 *   2. two concurrent INSERT transactions into the same rollup key both land;
 *   3. get_operations_summary and get_today_shift_monitor_summary p95 <= 30 ms.
 *
 * Fixtures use location 'BENCH276' on 2020 dates and are removed in a finally
 * block. Non-rollup triggers are disabled only for the duration of the fixture
 * writes so business triggers cannot reject synthetic rows; the rollup triggers
 * under test stay enabled.
 *
 * Run: node supabase/tests/test_machine_day_rollups.mjs
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function loadEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  for (const line of fs.readFileSync(filePath, 'utf-8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf('=');
    if (idx === -1) continue;
    const key = trimmed.slice(0, idx).trim();
    let val = trimmed.slice(idx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    if (!process.env[key]) process.env[key] = val;
  }
}

loadEnv(path.resolve(__dirname, '../../.env'));
loadEnv(path.resolve(__dirname, '../../.env.local'));
loadEnv(path.resolve(__dirname, '../../apps/web/.env.local'));

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
const PROJECT_REF = process.env.SUPABASE_PROJECT_REF || (SUPABASE_URL || '').match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1];
const DEV_PROJECT_REF = 'vlmxciuogczumumrwyot';
if (!TOKEN || !PROJECT_REF) {
  console.error('Missing SUPABASE_ACCESS_TOKEN or project ref (NEXT_PUBLIC_SUPABASE_URL).');
  process.exit(1);
}
if (PROJECT_REF !== DEV_PROJECT_REF) {
  console.error(`Refusing to run: expected Dev project ${DEV_PROJECT_REF}, got ${PROJECT_REF}.`);
  process.exit(1);
}

async function sql(query) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${PROJECT_REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(text.slice(0, 1200));
  return text ? JSON.parse(text) : [];
}

let passed = 0;
let failed = 0;
function assert(condition, name, extra = '') {
  if (condition) { console.log(`PASS: ${name}`); passed++; }
  else { console.error(`FAIL: ${name} ${extra}`); failed++; }
}

const DAY_A = '2020-01-01';
const DAY_B = '2020-01-02';
const DAY_C = '2020-01-03';
const disabledTriggers = [];
let fixtureMachine = null;
let fixtureOperator = null;
let fixtureManager = null;

async function disableNonRollupTriggers() {
  const rows = await sql(`SELECT tgname FROM pg_trigger WHERE tgrelid = 'public.machine_hour_logs'::regclass AND NOT tgisinternal AND tgname NOT LIKE 'trg_mhl_rollup%' ORDER BY tgname`);
  for (const row of rows) disabledTriggers.push(row.tgname);
  if (disabledTriggers.length) {
    await sql(disabledTriggers.map((t) => `ALTER TABLE public.machine_hour_logs DISABLE TRIGGER "${t}";`).join('\n'));
  }
}

async function enableTriggers() {
  if (!disabledTriggers.length) return;
  await sql(disabledTriggers.map((t) => `ALTER TABLE public.machine_hour_logs ENABLE TRIGGER "${t}";`).join('\n'));
}

function insertLog({ date, start, end, hours = 10, ot = 0, breakdown = false, active = true, shift = 'S1' }) {
  return sql(`INSERT INTO public.machine_hour_logs (machine_id, operator_id, log_date, start_datetime, end_datetime, start_meter, end_meter, overtime_hours, normal_working_hours, is_breakdown, location, shift_code, entry_source, is_active_slot, ot_basis)
    VALUES ('${fixtureMachine}', '${fixtureOperator}', date '${date}', timestamptz '${date} ${start}+05:30', timestamptz '${date} ${end}+05:30', 0, ${hours}, ${ot}, 8, ${breakdown}, 'BENCH276', '${shift}', 'admin', ${active}, 'stored') RETURNING id`);
}

async function rollupMismatches() {
  return sql(`WITH raw AS (
      SELECT machine_id, log_date, operator_id, client_id, location,
             count(*)::integer AS log_count,
             count(*) FILTER (WHERE is_active_slot)::integer AS active_log_count,
             COALESCE(sum(running_hours), 0) AS running_hours,
             COALESCE(sum(overtime_hours), 0) AS ot_hours,
             COALESCE(sum(COALESCE(NULLIF(normal_working_hours, 0), 8.0) + COALESCE(overtime_hours, 0)), 0) AS working_hours,
             count(*) FILTER (WHERE is_breakdown)::integer AS breakdown_count
      FROM public.machine_hour_logs
      WHERE machine_id = '${fixtureMachine}' AND log_date IN (date '${DAY_A}', date '${DAY_B}', date '${DAY_C}')
      GROUP BY machine_id, log_date, operator_id, client_id, location
    )
    SELECT count(*)::integer AS mismatches
    FROM raw r
    FULL JOIN public.machine_day_rollups d
      ON d.machine_id = r.machine_id AND d.log_date = r.log_date
     AND d.log_date IN (date '${DAY_A}', date '${DAY_B}', date '${DAY_C}')
     AND d.operator_id IS NOT DISTINCT FROM r.operator_id
     AND d.client_id IS NOT DISTINCT FROM r.client_id
     AND d.location IS NOT DISTINCT FROM r.location
    WHERE (r.machine_id = '${fixtureMachine}' OR (d.machine_id = '${fixtureMachine}' AND d.log_date IN (date '${DAY_A}', date '${DAY_B}', date '${DAY_C}')))
      AND (r.log_count IS DISTINCT FROM d.log_count
       OR r.active_log_count IS DISTINCT FROM d.active_log_count
       OR r.running_hours IS DISTINCT FROM d.running_hours
       OR r.ot_hours IS DISTINCT FROM d.ot_hours
       OR r.working_hours IS DISTINCT FROM d.working_hours
       OR r.breakdown_count IS DISTINCT FROM d.breakdown_count)`);
}

async function p95(query) {
  const rows = await sql(`BEGIN; CREATE TEMP TABLE _rollup_t(i int, ms numeric); DO $do$ DECLARE t0 timestamptz; BEGIN FOR i IN 1..11 LOOP t0 := clock_timestamp(); PERFORM ${query}; INSERT INTO _rollup_t VALUES (i, round(extract(epoch from clock_timestamp() - t0) * 1000, 2)); END LOOP; END $do$; SELECT round(percentile_cont(0.95) within group (order by ms)::numeric, 2) AS p95 FROM _rollup_t WHERE i > 1; COMMIT;`);
  return Number(rows[0].p95);
}

async function main() {
  const ctx = await sql(`SELECT
      (SELECT m.id FROM public.machines m WHERE m.client_id IS NOT NULL ORDER BY m.created_at LIMIT 1) AS machine_id,
      (SELECT u.id FROM public.users u WHERE u.role = 'operator' ORDER BY u.created_at LIMIT 1) AS operator_id,
      (SELECT u.id FROM public.users u WHERE u.role = 'manager' ORDER BY u.created_at LIMIT 1) AS manager_id`);
  fixtureMachine = ctx[0].machine_id;
  fixtureOperator = ctx[0].operator_id;
  fixtureManager = ctx[0].manager_id;
  assert(!!fixtureMachine && !!fixtureOperator && !!fixtureManager, 'fixtures resolved (machine, operator, manager)');

  try {
    await disableNonRollupTriggers();
    // Make sure a previous aborted run left nothing behind before measuring.
    await sql(`DELETE FROM public.machine_hour_logs WHERE machine_id = '${fixtureMachine}' AND log_date IN (date '${DAY_A}', date '${DAY_B}', date '${DAY_C}')`);
    await insertLog({ date: DAY_A, start: '08:00', end: '10:00', hours: 10, ot: 1, shift: 'A8' });
    await insertLog({ date: DAY_A, start: '10:00', end: '12:00', hours: 10, ot: 2, breakdown: true, shift: 'A10' });
    await insertLog({ date: DAY_B, start: '08:00', end: '10:00', hours: 10, ot: 3, shift: 'B8' });
    const seeded = await sql(`SELECT COUNT(*)::integer AS raw_rows FROM public.machine_hour_logs WHERE machine_id = '${fixtureMachine}' AND log_date IN (date '${DAY_A}', date '${DAY_B}', date '${DAY_C}')`);
    assert(Number(seeded[0].raw_rows) === 3, 'fixture writes landed in machine_hour_logs', JSON.stringify(seeded));
    let m = await rollupMismatches();
    assert(m[0].mismatches === 0, 'rollup equals raw aggregate after INSERT', JSON.stringify(m));

    await sql(`UPDATE public.machine_hour_logs SET overtime_hours = 5, is_breakdown = true, end_meter = 14 WHERE machine_id = '${fixtureMachine}' AND log_date = date '${DAY_A}' AND start_datetime = timestamptz '${DAY_A} 08:00+05:30'`);
    m = await rollupMismatches();
    assert(m[0].mismatches === 0, 'rollup equals raw aggregate after UPDATE (hours + breakdown)', JSON.stringify(m));

    await sql(`UPDATE public.machine_hour_logs SET is_active_slot = false WHERE machine_id = '${fixtureMachine}' AND log_date = date '${DAY_B}'`);
    m = await rollupMismatches();
    assert(m[0].mismatches === 0, 'rollup equals raw aggregate after UPDATE (is_active_slot)', JSON.stringify(m));

    await sql(`DELETE FROM public.machine_hour_logs WHERE machine_id = '${fixtureMachine}' AND log_date = date '${DAY_B}'`);
    m = await rollupMismatches();
    assert(m[0].mismatches === 0, 'rollup equals raw aggregate after DELETE', JSON.stringify(m));

    const before = await sql(`SELECT log_count FROM public.machine_day_rollups WHERE machine_id = '${fixtureMachine}' AND log_date = date '${DAY_C}' AND operator_id = '${fixtureOperator}'`);
    const beforeCount = before[0]?.log_count ?? 0;
    const [a, b] = await Promise.all([
      sql(`BEGIN; ${`INSERT INTO public.machine_hour_logs (machine_id, operator_id, log_date, start_datetime, end_datetime, start_meter, end_meter, overtime_hours, normal_working_hours, is_breakdown, location, shift_code, entry_source, is_active_slot, ot_basis) VALUES ('${fixtureMachine}', '${fixtureOperator}', date '${DAY_C}', timestamptz '${DAY_C} 08:00+05:30', timestamptz '${DAY_C} 09:00+05:30', 0, 10, 1, 8, false, 'BENCH276', 'C08', 'admin', true, 'stored');`} SELECT pg_sleep(0.4); COMMIT;`),
      sql(`BEGIN; ${`INSERT INTO public.machine_hour_logs (machine_id, operator_id, log_date, start_datetime, end_datetime, start_meter, end_meter, overtime_hours, normal_working_hours, is_breakdown, location, shift_code, entry_source, is_active_slot, ot_basis) VALUES ('${fixtureMachine}', '${fixtureOperator}', date '${DAY_C}', timestamptz '${DAY_C} 09:00+05:30', timestamptz '${DAY_C} 10:00+05:30', 0, 10, 2, 8, false, 'BENCH276', 'C09', 'admin', true, 'stored');`} SELECT pg_sleep(0.4); COMMIT;`),
    ]);
    const after = await sql(`SELECT log_count FROM public.machine_day_rollups WHERE machine_id = '${fixtureMachine}' AND log_date = date '${DAY_C}' AND operator_id = '${fixtureOperator}'`);
    m = await rollupMismatches();
    assert(m[0].mismatches === 0, 'rollup equals raw aggregate after concurrent INSERTs', JSON.stringify({ m, beforeCount, afterCount: after[0]?.log_count }));
    assert(Number(after[0]?.log_count ?? 0) === beforeCount + 2, 'concurrent INSERTs both incremented the same rollup row', JSON.stringify({ beforeCount, afterCount: after[0]?.log_count }));

    const opsP95 = await p95(`public.get_operations_summary(NULL, '${fixtureMachine}', NULL, NULL, date '${DAY_A}', date '${DAY_C}')`);
    const todayP95 = await p95(`public.get_today_shift_monitor_summary('${fixtureManager}', date '${DAY_A}', NULL)`);
    assert(opsP95 <= 30, 'get_operations_summary p95 <= 30 ms', `p95=${opsP95}`);
    assert(todayP95 <= 30, 'get_today_shift_monitor_summary p95 <= 30 ms', `p95=${todayP95}`);
    console.log(`P95: ops=${opsP95}ms today=${todayP95}ms`);

    const direct = await sql(`SELECT count(*)::integer AS allowed FROM public.machine_day_rollups`);
    assert(Number(direct[0]?.allowed ?? -1) > 0, 'rollup table readable by migration owner (postgres)', JSON.stringify(direct));
  } finally {
    try {
      await sql(`DELETE FROM public.machine_hour_logs WHERE machine_id = '${fixtureMachine}' AND log_date IN (date '${DAY_A}', date '${DAY_B}', date '${DAY_C}') AND location = 'BENCH276'`);
    } finally {
      await enableTriggers();
    }
  }

  const residue = await sql(`SELECT (SELECT count(*) FROM public.machine_hour_logs WHERE location = 'BENCH276')::integer AS logs, (SELECT count(*) FROM public.machine_day_rollups WHERE location = 'BENCH276')::integer AS rollups`);
  assert(residue[0].logs === 0 && residue[0].rollups === 0, 'fixture logs and rollup rows cleaned up', JSON.stringify(residue));

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((error) => { console.error(error); process.exit(1); });
