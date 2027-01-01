import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveMigrationPath } from '../lib/migration-path.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MONOREPO_ROOT = path.resolve(__dirname, '../..');
const MIGRATION_319_PATH = resolveMigrationPath('319_phase3_ist_date_windows_payroll_and_deletion_guards.sql', MONOREPO_ROOT);

test('migration 319 enforces IST date boundaries, excludes rejected/replaced logs, and locks deletion state transitions', () => {
  const sql = fs.readFileSync(MIGRATION_319_PATH, 'utf8');
  const sqlWithoutLineComments = sql.replace(/--.*$/gm, '');

  assert.match(sql, /^\s*--[\s\S]*\bBEGIN;/m, 'Migration must start transaction with BEGIN');
  assert.match(sql, /\bCOMMIT;\s*$/m, 'Migration must end transaction with COMMIT');
  assert.match(sql, /NOTIFY pgrst,\s*'reload schema';/, 'Migration must reload PostgREST schema');

  // Zero bare CURRENT_DATE references in executable SQL definitions or defaults
  assert.equal(/\bCURRENT_DATE\b/i.test(sqlWithoutLineComments), false, 'Migration 319 must not introduce any UTC CURRENT_DATE usage');

  // Exact single-signature checks (must not silently drop/overload unintended signatures)
  const expectedFunctions = [
    'public.enforce_machine_hour_log_operator_date_window()',
    'public.auto_calculate_machine_hour_log_overtime()',
    'public.get_hr_payroll_summary(',
    'public.get_attendance_daily_detail(',
    'public.get_attendance_monthly_summary(',
    'public.get_operator_entry_context(',
    'public._get_today_shift_log_monitor_impl(',
    'public._get_today_shift_monitor_summary_impl(',
    'public.get_today_shift_monitor_summary(',
    'public.get_today_shift_log_monitor(',
    'public.get_today_shift_log_monitor_export(',
    'public.get_today_shift_monitor_page(',
    'public.get_today_shift_log_monitor_paginated(',
    'public.approve_account_deletion_request_atomic(',
    'public.reject_account_deletion_request_atomic(',
  ];
  for (const fn of expectedFunctions) {
    assert.ok(sql.includes(fn), `Expected updated function definition: ${fn}`);
  }

  // Verify payroll & attendance bodies filter rejected/replaced/inactive logs
  const extractSection = (startMarker, endMarker) => {
    const startIdx = sql.indexOf(startMarker);
    assert.ok(startIdx !== -1, `Missing marker: ${startMarker}`);
    const endIdx = endMarker ? sql.indexOf(endMarker, startIdx + startMarker.length) : sql.length;
    assert.ok(endIdx !== -1, `Missing end marker: ${endMarker}`);
    return sql.slice(startIdx, endIdx);
  };

  for (const section of [
    extractSection('CREATE OR REPLACE FUNCTION public.get_hr_payroll_summary(', 'REVOKE ALL ON FUNCTION public.get_hr_payroll_summary'),
    extractSection('CREATE OR REPLACE FUNCTION public.get_attendance_daily_detail(', 'REVOKE ALL ON FUNCTION public.get_attendance_daily_detail'),
    extractSection('CREATE OR REPLACE FUNCTION public.get_attendance_monthly_summary(', 'REVOKE ALL ON FUNCTION public.get_attendance_monthly_summary'),
  ]) {
    assert.match(section, /COALESCE\(mhl\.is_active_slot,\s*true\)\s*=\s*true/);
    assert.match(section, /machine_log_reviews[\s\S]*status\s*=\s*'rejected'/);
    assert.match(section, /replaces_log_id\s*=\s*mhl\.id/);
  }

  // Verify deletion atomic functions use FOR UPDATE and AND status = 'pending'
  for (const delSection of [
    extractSection('CREATE OR REPLACE FUNCTION public.approve_account_deletion_request_atomic(', 'CREATE OR REPLACE FUNCTION public.reject_account_deletion_request_atomic('),
    extractSection('CREATE OR REPLACE FUNCTION public.reject_account_deletion_request_atomic(', 'REVOKE ALL ON FUNCTION public.approve_account_deletion_request_atomic'),
  ]) {
    assert.match(delSection, /FROM public\.account_deletion_requests[\s\S]*FOR UPDATE/);
    assert.match(delSection, /FROM public\.profile_change_requests[\s\S]*FOR UPDATE/);
    assert.match(delSection, /UPDATE public\.account_deletion_requests[\s\S]*AND status = 'pending'/);
    assert.match(delSection, /UPDATE public\.profile_change_requests[\s\S]*AND status = 'pending'/);
    assert.match(delSection, /GET DIAGNOSTICS/);
  }
});
