import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveMigrationPath } from '../lib/migration-path.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MONOREPO_ROOT = path.resolve(__dirname, '../..');

const MIGRATION_320 = fs.readFileSync(
  resolveMigrationPath('320_phase4_unified_account_deletion_erasure.sql', MONOREPO_ROOT),
  'utf8'
);

const MIGRATION_320_SQL_ONLY = MIGRATION_320
  .split(/\r?\n/)
  .filter((line) => !line.trimStart().startsWith('--'))
  .join('\n');

test('Migration 320 eliminates invalid pending_deletion and public.employees references', () => {
  assert.doesNotMatch(
    MIGRATION_320_SQL_ONLY,
    /'pending_deletion'/,
    'Executable SQL must never assign invalid status pending_deletion to public.users'
  );
  assert.doesNotMatch(
    MIGRATION_320_SQL_ONLY,
    /public\.employees/,
    'Executable SQL must not reference removed public.employees table'
  );
  assert.match(
    MIGRATION_320,
    /CREATE OR REPLACE FUNCTION public\.anonymize_and_deactivate_user_atomic\(/,
    'Must define unified anonymize_and_deactivate_user_atomic RPC'
  );
});

test('Migration 320 locks down execute privileges on internal erasure helpers', () => {
  assert.match(
    MIGRATION_320,
    /REVOKE ALL ON FUNCTION public\.anonymize_and_deactivate_user_atomic\(UUID, UUID, TEXT\) FROM PUBLIC, anon, authenticated;/
  );
  assert.match(
    MIGRATION_320,
    /GRANT EXECUTE ON FUNCTION public\.anonymize_and_deactivate_user_atomic\(UUID, UUID, TEXT\) TO service_role;/
  );
  assert.match(
    MIGRATION_320,
    /REVOKE ALL ON FUNCTION public\.approval_apply_account_deletion\(uuid\) FROM anon, PUBLIC, authenticated;/
  );
  assert.match(
    MIGRATION_320,
    /GRANT EXECUTE ON FUNCTION public\.approval_apply_account_deletion\(uuid\) TO service_role;/
  );
});

test('Migration 320 scrubs KYC/banking/auth/push/notifications while preserving statutory hour logs & payroll totals', () => {
  for (const snippet of [
    'DELETE FROM public.user_documents',
    'DELETE FROM public.document_change_requests',
    'DELETE FROM public.push_devices',
    'DELETE FROM public.notifications',
    'DELETE FROM public.user_notification_preferences',
    'DELETE FROM public.idempotency_keys',
    'UPDATE public.operator_payrolls',
    'SET bank_account_number = NULL',
    'DELETE FROM auth.refresh_tokens',
    'DELETE FROM auth.sessions',
    'DELETE FROM auth.mfa_factors',
    'DELETE FROM auth.identities',
    'UPDATE auth.users',
    'banned_until =',
    'account_deleted',
  ]) {
    assert.ok(
      MIGRATION_320.includes(snippet),
      `Expected erasure step missing from Migration 320: ${snippet}`
    );
  }

  assert.doesNotMatch(
    MIGRATION_320,
    /DELETE FROM public\.machine_hour_logs/i,
    'Must retain anonymized machine_hour_logs'
  );
  assert.doesNotMatch(
    MIGRATION_320,
    /DELETE FROM public\.operator_payrolls/i,
    'Must retain anonymized operator_payrolls ledger totals'
  );
});

test('Web and Mobile approvals panels reflect immediate erasure parity (no stale 7-day cooling-off copy)', () => {
  const webPanel = fs.readFileSync(
    path.join(MONOREPO_ROOT, 'apps/web/app/(app)/approvals/components/ApprovalDetailPanel.tsx'),
    'utf8'
  );
  const mobileSheet = fs.readFileSync(
    path.join(MONOREPO_ROOT, 'apps/mobile/components/approvals/ApprovalDetailBottomSheet.tsx'),
    'utf8'
  );

  assert.doesNotMatch(webPanel, /7 days|grace window/i);
  assert.doesNotMatch(mobileSheet, /7-day cooling off/i);
  assert.match(webPanel, /immediately erased/i);
  assert.match(mobileSheet, /immediately erased/i);
});
