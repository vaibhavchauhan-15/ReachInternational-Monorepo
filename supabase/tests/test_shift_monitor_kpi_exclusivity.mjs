#!/usr/bin/env node
/**
 * Migration 305 — Today's Shift Monitor KPI Status Exclusivity Verification Suite
 *
 * Verifies on Dev Supabase (`vlmxciuogczumumrwyot`):
 *   1. Live Dev roster summary (`get_today_shift_monitor_summary`) and filtered pages
 *      (`get_today_shift_monitor_page`) exclude unlogged breakdown and maintenance
 *      machines from `pending` and `unassigned`, while entered logs retain health
 *      overlays (`entered` + `breakdown` / `maintenance`).
 *   2. Inside an explicit ROLLBACK transaction (`BEGIN; ... ROLLBACK;`), synthetic
 *      fixture combinations covering date 2021-01-15:
 *        - unlogged assigned + breakdown          -> counts in breakdown, NOT pending
 *        - unlogged assigned + under_maintenance  -> counts in maintenance, NOT pending
 *        - unlogged assigned + healthy            -> counts in pending
 *        - unlogged unassigned + breakdown        -> counts in breakdown, NOT unassigned
 *        - unlogged unassigned + under_maintenance-> counts in maintenance, NOT unassigned
 *        - unlogged unassigned + healthy          -> counts in unassigned
 *        - entered log + breakdown                -> counts in entered AND breakdown
 *        - entered log + under_maintenance        -> counts in entered AND maintenance
 *      produce exact summary totals and exact page filter counts across all 6 buckets,
 *      with zero leftover test rows written to Dev DB.
 *
 * Run: node supabase/tests/test_shift_monitor_kpi_exclusivity.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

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
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

loadEnv(path.resolve(__dirname, '../../.env'));
loadEnv(path.resolve(__dirname, '../../.env.local'));
loadEnv(path.resolve(__dirname, '../../apps/web/.env.local'));

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
const PROJECT_REF =
  process.env.SUPABASE_PROJECT_REF ||
  (SUPABASE_URL || '').match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1];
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

async function run() {
  console.log('================================================================');
  console.log('  TEST: MIGRATION 305 SHIFT MONITOR KPI STATUS EXCLUSIVITY');
  console.log('================================================================');

  // 1. Live Dev invariants on today's IST roster
  const [adminRow] = await sql(`
    SELECT id FROM public.users
    WHERE status = 'active' AND role IN ('admin', 'super_admin', 'manager')
    ORDER BY employee_id NULLS LAST
    LIMIT 1
  `);
  assert.ok(adminRow?.id, 'Expected at least one active admin/manager in Dev DB');

  const [liveSummaryRes] = await sql(`
    SELECT public.get_today_shift_monitor_summary('${adminRow.id}'::uuid) AS summary
  `);
  const s = liveSummaryRes.summary;
  console.log('Live Dev today summary:', JSON.stringify(s));
  assert.equal(typeof s.total, 'number');
  assert.equal(typeof s.entered, 'number');
  assert.equal(typeof s.pending, 'number');
  assert.equal(typeof s.unassigned, 'number');
  assert.equal(typeof s.breakdown, 'number');
  assert.equal(typeof s.maintenance, 'number');

  // Verify each filtered page totalCount matches its summary KPI count AND zero unlogged
  // breakdown/maintenance rows leak into pending or unassigned.
  for (const [status, expectedCount] of [
    ['all', s.total],
    ['entered', s.entered],
    ['pending', s.pending],
    ['unassigned', s.unassigned],
    ['breakdown', s.breakdown],
    ['maintenance', s.maintenance],
  ]) {
    const [pageRes] = await sql(`
      SELECT public.get_today_shift_monitor_page(
        '${adminRow.id}'::uuid,
        NULL,
        NULL,
        '${status}',
        NULL,
        NULL,
        'time_asc',
        1,
        200
      ) AS payload
    `);
    const payload = pageRes.payload;
    const totalCount = payload.total_count ?? payload.totalCount;
    assert.equal(
      totalCount,
      expectedCount,
      `Live page total_count for '${status}' (${totalCount}) must match summary.${status} (${expectedCount})`
    );
    const rows = payload.rows || [];
    if (status === 'pending') {
      const leaks = rows.filter(
        (r) =>
          r.machine_health_status === 'breakdown' ||
          r.machine_health_status === 'under_maintenance' ||
          r.machine_status === 'under_maintenance'
      );
      assert.equal(leaks.length, 0, `pending page must contain zero breakdown/maintenance rows`);
    }
    if (status === 'unassigned') {
      const leaks = rows.filter(
        (r) =>
          r.machine_health_status === 'breakdown' ||
          r.machine_health_status === 'under_maintenance' ||
          r.machine_status === 'under_maintenance'
      );
      assert.equal(leaks.length, 0, `unassigned page must contain zero breakdown/maintenance rows`);
    }
  }
  console.log('PASS: Live Dev summary counters and filtered pages strictly match across all 6 KPIs');

  // 2. Exhaustive state-matrix check inside an atomic ROLLBACK transaction
  // Creates temporary synthetic client/operators/machines/logs on date 2099-01-15 inside
  // BEGIN ... ROLLBACK so Dev DB remains 100% untouched afterwards.
  const txRows = await sql(`
    BEGIN;

    CREATE TEMP TABLE tmp_kpi_test_ids (
      key text PRIMARY KEY,
      val uuid NOT NULL
    ) ON COMMIT DROP;

    DO $$
    DECLARE
      v_actor_id uuid;
      v_client_id uuid;
      v_site_id uuid;
      v_state_id integer;
      v_op_pending uuid;
      v_op_brk uuid;
      v_op_mnt uuid;
      v_op_ent_brk uuid;
      v_op_ent_mnt uuid;
      v_ops uuid[];
      v_m_pending uuid := gen_random_uuid();
      v_m_brk_asgn uuid := gen_random_uuid();
      v_m_mnt_asgn uuid := gen_random_uuid();
      v_m_unasgn uuid := gen_random_uuid();
      v_m_brk_unasgn uuid := gen_random_uuid();
      v_m_mnt_unasgn uuid := gen_random_uuid();
      v_m_ent_brk uuid := gen_random_uuid();
      v_m_ent_mnt uuid := gen_random_uuid();
      v_date date := date '2021-01-15';
      v_ts_start timestamptz := timestamptz '2021-01-15 08:00:00+05:30';
      v_ts_end timestamptz := timestamptz '2021-01-15 16:00:00+05:30';
    BEGIN
      SELECT id INTO v_actor_id FROM public.users
      WHERE status = 'active' AND role IN ('admin', 'super_admin')
      ORDER BY employee_id NULLS LAST
      LIMIT 1;

      SELECT state_id INTO v_state_id FROM public.client_sites WHERE state_id IS NOT NULL LIMIT 1;

      SELECT ARRAY(
        SELECT u.id FROM public.users u
        WHERE u.status = 'active'
          AND u.role = 'operator'
          AND NOT EXISTS (
            SELECT 1 FROM public.operator_machine_assignments oma
            WHERE oma.operator_id = u.id AND oma.is_active
          )
          AND NOT EXISTS (
            SELECT 1 FROM public.client_operator_assignments coa
            WHERE coa.operator_id = u.id AND coa.is_active
          )
        ORDER BY u.employee_id NULLS LAST
        LIMIT 5
      ) INTO v_ops;
      IF COALESCE(array_length(v_ops, 1), 0) < 1 THEN
        RAISE EXCEPTION 'Expected at least 1 free active operator in Dev DB';
      END IF;
      v_op_pending := v_ops[1];
      v_op_brk := v_ops[1 + (1 % array_length(v_ops, 1))];
      v_op_mnt := v_ops[1 + (2 % array_length(v_ops, 1))];
      v_op_ent_brk := v_ops[1 + (3 % array_length(v_ops, 1))];
      v_op_ent_mnt := v_ops[1 + (4 % array_length(v_ops, 1))];

      INSERT INTO public.clients (
        id, company_name, code, client_id, city, state, street, shift_type, machine_type, status
      )
      VALUES (
        gen_random_uuid(), 'TEST305_KPI_CLIENT', 'CLI-99305', 'CLI-99305',
        'Mumbai', 'Maharashtra', '101 Test St', 'fixed', 'fixed', 'active'
      )
      RETURNING id INTO v_client_id;

      INSERT INTO public.client_sites (
        id, client_id, site_name, street, city, district, state_id, pincode, status
      )
      VALUES (
        gen_random_uuid(), v_client_id, 'Site 305', '101 Test St', 'Mumbai',
        'Mumbai', v_state_id, '400001', 'active'
      )
      RETURNING id INTO v_site_id;

      INSERT INTO public.client_shift_codes (
        client_id, code, name, start_time, end_time, scheduled_minutes, normal_minutes, is_active
      )
      VALUES
        (v_client_id, 'S1', 'Shift S1', '08:00:00', '16:00:00', 480, 480, true),
        (v_client_id, 'S2', 'Shift S2', '16:00:00', '22:00:00', 360, 360, true);

      -- 8 machines spanning all combinations:
      -- 1) assigned healthy pending
      -- 2) assigned breakdown unlogged
      -- 3) assigned under_maintenance unlogged
      -- 4) unassigned healthy
      -- 5) unassigned breakdown
      -- 6) unassigned under_maintenance
      -- 7) entered + breakdown overlay
      -- 8) entered + under_maintenance overlay
      INSERT INTO public.machines (
        id, machine_id, machine_name, model, serial_number, client_id, site_id,
        status, health_status, hour_meter, current_operator_id, operator_ids
      )
      VALUES
        (v_m_pending, 'M/C-99301', 'Test Pending', 'CAT', 'SN99301', v_client_id, v_site_id, 'rented', 'active', 100, v_op_pending, ARRAY[v_op_pending]),
        (v_m_brk_asgn, 'M/C-99302', 'Test Brk Asgn', 'CAT', 'SN99302', v_client_id, v_site_id, 'rented', 'breakdown', 100, v_op_brk, ARRAY[v_op_brk]),
        (v_m_mnt_asgn, 'M/C-99303', 'Test Mnt Asgn', 'CAT', 'SN99303', v_client_id, v_site_id, 'rented', 'under_maintenance', 100, v_op_mnt, ARRAY[v_op_mnt]),
        (v_m_unasgn, 'M/C-99304', 'Test Unasgn', 'CAT', 'SN99304', v_client_id, v_site_id, 'rented', 'active', 100, NULL, '{}'::uuid[]),
        (v_m_brk_unasgn, 'M/C-99305', 'Test Brk Unasgn', 'CAT', 'SN99305', v_client_id, v_site_id, 'rented', 'breakdown', 100, NULL, '{}'::uuid[]),
        (v_m_mnt_unasgn, 'M/C-99306', 'Test Mnt Unasgn', 'CAT', 'SN99306', v_client_id, v_site_id, 'rented', 'under_maintenance', 100, NULL, '{}'::uuid[]),
        (v_m_ent_brk, 'M/C-99307', 'Test Ent Brk', 'CAT', 'SN99307', v_client_id, v_site_id, 'rented', 'breakdown', 108, v_op_ent_brk, ARRAY[v_op_ent_brk]),
        (v_m_ent_mnt, 'M/C-99308', 'Test Ent Mnt', 'CAT', 'SN99308', v_client_id, v_site_id, 'rented', 'under_maintenance', 106, v_op_ent_mnt, ARRAY[v_op_ent_mnt]);

      INSERT INTO public.operator_machine_assignments (
        operator_id, machine_id, shift_code, shift_start_time, shift_end_time,
        assigned_by, is_active, valid_from, valid_to
      )
      VALUES
        (v_op_pending, v_m_pending, 'S1', '08:00:00', '16:00:00', v_actor_id, true, v_date, NULL),
        (v_op_brk, v_m_brk_asgn, 'S1', '08:00:00', '16:00:00', v_actor_id, true, v_date, NULL),
        (v_op_mnt, v_m_mnt_asgn, 'S1', '08:00:00', '16:00:00', v_actor_id, true, v_date, NULL),
        (v_op_ent_brk, v_m_ent_brk, 'S1', '08:00:00', '16:00:00', v_actor_id, true, v_date, NULL),
        (v_op_ent_mnt, v_m_ent_mnt, 'S2', '16:00:00', '22:00:00', v_actor_id, true, v_date, NULL);

      INSERT INTO public.machine_hour_logs (
        machine_id, operator_id, client_id, site_id, log_date,
        start_time, end_time, start_datetime, end_datetime,
        start_meter, end_meter, overtime_hours, normal_working_hours,
        is_breakdown, location, shift_code, entry_source, is_active_slot, ot_basis
      )
      VALUES
        (v_m_ent_brk, v_op_ent_brk, v_client_id, v_site_id, v_date, '08:00:00', '16:00:00', v_ts_start, v_ts_end, 100, 108, 0, 8, true, 'Site 305', 'S1', 'admin', true, 'stored'),
        (v_m_ent_mnt, v_op_ent_mnt, v_client_id, v_site_id, v_date, '16:00:00', '22:00:00', timestamptz '2021-01-15 16:00:00+05:30', timestamptz '2021-01-15 22:00:00+05:30', 100, 106, 0, 6, false, 'Site 305', 'S2', 'admin', true, 'stored');

      INSERT INTO tmp_kpi_test_ids (key, val) VALUES
        ('actor', v_actor_id),
        ('client', v_client_id);
    END $$;

    SELECT
      public.get_today_shift_monitor_summary(
        (SELECT val FROM tmp_kpi_test_ids WHERE key = 'actor'),
        date '2021-01-15',
        (SELECT val FROM tmp_kpi_test_ids WHERE key = 'client')
      ) AS summary,
      public.get_today_shift_monitor_page(
        p_actor_id => (SELECT val FROM tmp_kpi_test_ids WHERE key = 'actor'),
        p_log_date => date '2021-01-15',
        p_client_id => (SELECT val FROM tmp_kpi_test_ids WHERE key = 'client'),
        p_status => 'pending',
        p_sort => 'time_asc',
        p_page => 1,
        p_page_size => 50
      ) AS pending_page,
      public.get_today_shift_monitor_page(
        p_actor_id => (SELECT val FROM tmp_kpi_test_ids WHERE key = 'actor'),
        p_log_date => date '2021-01-15',
        p_client_id => (SELECT val FROM tmp_kpi_test_ids WHERE key = 'client'),
        p_status => 'unassigned',
        p_sort => 'time_asc',
        p_page => 1,
        p_page_size => 50
      ) AS unassigned_page,
      public.get_today_shift_monitor_page(
        p_actor_id => (SELECT val FROM tmp_kpi_test_ids WHERE key = 'actor'),
        p_log_date => date '2021-01-15',
        p_client_id => (SELECT val FROM tmp_kpi_test_ids WHERE key = 'client'),
        p_status => 'entered',
        p_sort => 'time_asc',
        p_page => 1,
        p_page_size => 50
      ) AS entered_page,
      public.get_today_shift_monitor_page(
        p_actor_id => (SELECT val FROM tmp_kpi_test_ids WHERE key = 'actor'),
        p_log_date => date '2021-01-15',
        p_client_id => (SELECT val FROM tmp_kpi_test_ids WHERE key = 'client'),
        p_status => 'breakdown',
        p_sort => 'time_asc',
        p_page => 1,
        p_page_size => 50
      ) AS breakdown_page,
      public.get_today_shift_monitor_page(
        p_actor_id => (SELECT val FROM tmp_kpi_test_ids WHERE key = 'actor'),
        p_log_date => date '2021-01-15',
        p_client_id => (SELECT val FROM tmp_kpi_test_ids WHERE key = 'client'),
        p_status => 'maintenance',
        p_sort => 'time_asc',
        p_page => 1,
        p_page_size => 50
      ) AS maintenance_page;

    ROLLBACK;
  `);

  const result = txRows.find((r) => r && r.summary);
  assert.ok(result, 'Expected summary query output from ROLLBACK transaction');
  const synthSummary = result.summary;
  console.log('Synthetic matrix summary:', JSON.stringify(synthSummary));

  // Total 8 machines:
  // - entered: 2 (v_m_ent_brk, v_m_ent_mnt)
  // - pending: 1 (v_m_pending ONLY; v_m_brk_asgn & v_m_mnt_asgn excluded)
  // - unassigned: 1 (v_m_unasgn ONLY; v_m_brk_unasgn & v_m_mnt_unasgn excluded)
  // - breakdown: 3 (v_m_brk_asgn, v_m_brk_unasgn, v_m_ent_brk)
  // - maintenance: 3 (v_m_mnt_asgn, v_m_mnt_unasgn, v_m_ent_mnt)
  assert.equal(synthSummary.total, 8, 'synthetic total');
  assert.equal(synthSummary.entered, 2, 'synthetic entered');
  assert.equal(synthSummary.pending, 1, 'synthetic pending (excludes unlogged brk & mnt)');
  assert.equal(synthSummary.unassigned, 1, 'synthetic unassigned (excludes unlogged brk & mnt)');
  assert.equal(synthSummary.breakdown, 3, 'synthetic breakdown');
  assert.equal(synthSummary.maintenance, 3, 'synthetic maintenance');

  assert.deepEqual(
    (result.pending_page.rows || []).map((r) => r.machine_code),
    ['M/C-99301'],
    'pending page returns strictly M/C-99301'
  );
  assert.deepEqual(
    (result.unassigned_page.rows || []).map((r) => r.machine_code),
    ['M/C-99304'],
    'unassigned page returns strictly M/C-99304'
  );
  assert.equal(result.entered_page.total_count ?? result.entered_page.totalCount, 2, 'entered page totalCount === 2');
  assert.equal(result.breakdown_page.total_count ?? result.breakdown_page.totalCount, 3, 'breakdown page totalCount === 3');
  assert.equal(result.maintenance_page.total_count ?? result.maintenance_page.totalCount, 3, 'maintenance page totalCount === 3');

  // Double-check zero leftover fixture rows in Dev DB
  const leftovers = await sql(`
    SELECT count(*)::int AS cnt FROM public.clients WHERE code = 'CLI-99305'
  `);
  assert.equal(leftovers[0].cnt, 0, 'ROLLBACK left zero test client rows in Dev DB');

  console.log('PASS: Exhaustive 8-state synthetic matrix passed and rolled back with 0 Dev DB rows leaked');
}

run().catch((err) => {
  console.error('FAILED:', err);
  process.exit(1);
});
