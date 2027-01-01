#!/usr/bin/env node
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const args = process.argv.slice(2);
const FAST_ONLY = args.includes('--fast');
const categoryArg = args.find((a) => a.startsWith('--category='));
const filterArg = args.find((a) => a.startsWith('--filter='));
const jsonArg = args.find((a) => a.startsWith('--json='));

const CATEGORY_FILTER = categoryArg
  ? new Set(categoryArg.slice('--category='.length).split(',').map((s) => s.trim()).filter(Boolean))
  : null;
const NAME_REGEX = filterArg ? new RegExp(filterArg.slice('--filter='.length), 'i') : null;
const JSON_OUTPUT = jsonArg ? path.resolve(ROOT_DIR, jsonArg.slice('--json='.length)) : null;

const SUITES = [
  {
    name: 'Static Secret & Client-Boundary Hygiene',
    cmd: 'node',
    args: ['scripts/qa-secret-scan.mjs', '--strict'],
    domain: 'Secret Scanning, Client/Mobile Boundary Safety',
    category: 'security',
    requiresDb: false,
  },
  {
    name: 'Production Safety & Env Guard Suite',
    cmd: 'node',
    args: ['scripts/tests/test-production-safety-guards.mjs'],
    domain: 'Prod Refusal Allowlist, Confirmation Flags & Dev Env Isolation',
    category: 'security',
    requiresDb: false,
  },
  {
    name: 'Phase 3 IST & Payroll Contract Suite',
    cmd: 'node',
    args: ['scripts/tests/test-phase3-migration-319-contract.mjs'],
    domain: 'IST Date Windows, Payroll Exclusion & Deletion Status Contracts',
    category: 'operations',
    requiresDb: false,
  },
  {
    name: 'Phase 4 Account Deletion Contract Suite',
    cmd: 'node',
    args: ['scripts/tests/test-phase4-migration-320-contract.mjs'],
    domain: 'Unified PII/KYC/Auth/Storage Erasure & Audit Preservation',
    category: 'security',
    requiresDb: false,
  },
  {
    name: 'Phase 6 Migration Baseline & Overload Guard Suite',
    cmd: 'node',
    args: ['scripts/tests/test-phase6-migrations-and-overloads.mjs'],
    domain: 'Baseline Schema Replayability, Rollback Hygiene & Single-Signature RPCs',
    category: 'db',
    requiresDb: false,
  },
  {
    name: 'Security & Rules Link Integrity',
    cmd: 'node',
    args: ['scripts/verify-security-links.mjs'],
    domain: 'Documentation, Rules & Link Integrity',
    category: 'rules',
    requiresDb: false,
  },
  {
    name: 'Parity Rules & Skills Compliance',
    cmd: 'node',
    args: ['scripts/test-parity-rules-and-skills.mjs'],
    domain: '100% Web/Mobile Parity, Design Tokens & Skills',
    category: 'parity',
    requiresDb: false,
  },
  {
    name: 'Mobile Typography Guard',
    cmd: 'node',
    args: ['scripts/check-typography.mjs'],
    domain: 'Native Mobile Typography (<Text variant="...">)',
    category: 'mobile',
    requiresDb: false,
  },
  {
    name: 'Mobile Touch & Soft Haptics Guard',
    cmd: 'node',
    args: ['scripts/test-touch-haptics.mjs'],
    domain: 'Native Touch Targets (44px) & Haptics',
    category: 'mobile',
    requiresDb: false,
  },
  {
    name: 'Shared Design Tokens Suite',
    cmd: 'pnpm',
    args: ['--filter', '@reachinternational/design-tokens', 'test'],
    domain: 'Typography Variants, Colors & Delete Motion Tokens',
    category: 'packages',
    requiresDb: false,
  },
  {
    name: 'Shared Permissions RBAC Suite',
    cmd: 'pnpm',
    args: ['--filter', '@reachinternational/permissions', 'test'],
    domain: '6 Canonical + 2 Extended Roles, Route Guards & Operations',
    category: 'packages',
    requiresDb: false,
  },
  {
    name: 'Shared Validation Schemas Suite',
    cmd: 'pnpm',
    args: ['--filter', '@reachinternational/validation', 'test'],
    domain: 'Zod Schemas, Payloads, Passwords & Validation',
    category: 'packages',
    requiresDb: false,
  },
  {
    name: 'Dashboard Analytics Web/Mobile Parity Suite',
    cmd: 'node',
    args: ['tests/dashboard/test-dashboard-analytics-parity.mjs'],
    domain: 'Dashboard Visual Analytics, Timeframes & Web/Mobile Parity',
    category: 'parity',
    requiresDb: false,
  },
  {
    name: 'Live Dashboard Visual Analytics Suite',
    cmd: 'node',
    args: ['tests/dashboard/test-live-dashboard-analytics.mjs'],
    domain: '6-Role Dashboard Analytics RPCs & Live Dev DB Payloads',
    category: 'db',
    requiresDb: true,
  },
  {
    name: 'Bulk Logsheet Import Engine Suite',
    cmd: 'node',
    args: ['--test', '--experimental-strip-types', 'tests/logsheet-import/test-logsheet-import-engine.mjs'],
    domain: 'XLSX Parsing, Field Validation & Duplicate Detection',
    category: 'operations',
    requiresDb: false,
  },
  {
    name: 'Bulk Logsheet Import Security Suite',
    cmd: 'node',
    args: ['--test', 'tests/logsheet-import/test-logsheet-import-security.mjs'],
    domain: 'Admin-Only RBAC, Credential Hygiene & Server Enforcement',
    category: 'security',
    requiresDb: false,
  },
  {
    name: 'Bulk Logsheet Import Database Suite',
    cmd: 'node',
    args: ['tests/logsheet-import/test-logsheet-import-db.mjs'],
    domain: 'Atomic Import RPC, Idempotency, Rollback & Audit (Live Dev DB)',
    category: 'db',
    requiresDb: true,
  },
  {
    name: 'Shared Utils Suite',
    cmd: 'pnpm',
    args: ['--filter', '@reachinternational/utils', 'test'],
    domain: 'Calculations, Overlaps, Sanitization & Errors',
    category: 'packages',
    requiresDb: false,
  },
  {
    name: 'Web Unit & Security Suite',
    cmd: 'pnpm',
    args: ['--filter', '@reachinternational/web', 'test'],
    domain: 'Web APIs, RBAC, DAL, Uploads, Exports & Actions Unit Tests (27 suites)',
    category: 'web',
    requiresDb: false,
  },
  {
    name: 'Mobile Offline Library Unit Suite',
    cmd: 'pnpm',
    args: ['--filter', '@reachinternational/mobile', 'test:unit'],
    domain: 'OfflineQueueManager, SyncCoordinator, Optimistic Rollback & Attendance IST',
    category: 'mobile',
    requiresDb: false,
  },
  {
    name: 'Client Edit & Single-Client Operator Suite',
    cmd: 'node',
    args: ['tests/clients/test-client-edit-and-single-client-operator.mjs'],
    domain: 'Client Profile Editing, Single-Client Enforcement & Web/Mobile Parity',
    category: 'db',
    requiresDb: true,
  },
  {
    name: 'Unified Approval Engine Exhaustive Verification Suite',
    cmd: 'node',
    args: ['tests/approvals/test-approval-engine-exhaustive.mjs'],
    domain: 'State Machine, Dual-Control, Concurrency, RBAC & Outbox',
    category: 'approvals',
    requiresDb: true,
  },
  {
    name: 'Native Mobile Unified Approvals Suite',
    cmd: 'node',
    args: ['apps/mobile/test/test-unified-approval-engine.mjs'],
    domain: 'Universal Queue, BottomSheet, Touch Targets, Haptics & Parity',
    category: 'mobile',
    requiresDb: false,
  },
  {
    name: 'Admin-Only Approvals & Scalability Verification Suite',
    cmd: 'node',
    args: ['--experimental-strip-types', 'tests/approvals/test-admin-only-approvals.mjs'],
    domain: 'Admin-Only Route Guards, Dual Auth, RLS & Composite Indexes',
    category: 'approvals',
    requiresDb: false,
  },
  {
    name: 'Machine Hour Logs RLS Scope & InitPlan Suite',
    cmd: 'node',
    args: ['supabase/tests/test_machine_hour_logs_rls_scope_and_plans.mjs'],
    domain: 'RLS Scope Semijoins, InitPlan Hoisting, Negative Authorization & Delete Denial',
    category: 'security',
    requiresDb: true,
  },
  {
    name: 'Operations Security & RLS Regression Suite',
    cmd: 'node',
    args: ['supabase/tests/test_operations_security_rls_regression.mjs'],
    domain: 'Operations Hub RLS Policies, Role Escalation, PII Masking & SQLi Immunity',
    category: 'security',
    requiresDb: true,
  },
  {
    name: 'Bulk Approve All Engine & Document Invariants Suite',
    cmd: 'node',
    args: ['tests/approvals/test-approve-all-engine.mjs'],
    domain: 'Approve All, User Activation, Documents Pending Invariant & Parity',
    category: 'approvals',
    requiresDb: true,
  },
  {
    name: 'PostgreSQL pgTAP Business Rules & RLS Suite',
    cmd: 'node',
    args: ['supabase/tests/run_pgtap_suite.mjs'],
    domain: 'pgTAP Constraints, Payroll Math, Exclusion Locks & Role-Simulated RLS',
    category: 'db',
    requiresDb: true,
  },
  {
    name: 'Mobile Offline Verification Suite (49 suites)',
    cmd: 'node',
    args: ['apps/mobile/test/index.mjs', '--fast'],
    domain: 'Native Mobile Components, Screens, Offline Sync, UI & Workflows (49 offline suites)',
    category: 'mobile',
    requiresDb: false,
  },
  {
    name: 'Operations Streaming CSV Export Suite',
    cmd: 'node',
    args: ['apps/web/scripts/test-operations-export.mjs'],
    domain: 'Streaming CSV Route, RLS Scope, Row-Count Truncation, Print Pagination & Web/Native Parity',
    category: 'operations',
    requiresDb: false,
  },
  {
    name: 'Web CORS Security Verification',
    cmd: 'node',
    args: ['apps/web/scripts/test-cors-security.mjs'],
    domain: 'Web API Boundaries, Allowed Origins & Credentials',
    category: 'security',
    requiresDb: false,
  },
  {
    name: 'Web Navigation Feedback Suite',
    cmd: 'node',
    args: ['apps/web/scripts/test-navigation-feedback.mjs'],
    domain: 'Web Navigation, Actions & LiquidMetal CTA',
    category: 'web',
    requiresDb: false,
  },
  {
    name: 'Sidebar Collapsed Alignment Suite',
    cmd: 'node',
    args: ['scripts/test-sidebar-collapsed-alignment.mjs'],
    domain: 'Sidebar Collapsed Vertical Icon Alignment & Submenu Parity',
    category: 'web',
    requiresDb: false,
  },
  {
    name: 'RFQ System & Database Verification',
    cmd: 'node',
    args: ['supabase/tests/run_rfq_test.mjs'],
    domain: 'RFQ Schema, RLS, Buckets, RPC & Idempotency',
    category: 'db',
    requiresDb: true,
  },
  {
    name: 'Web Running Logs & Client Select Suite',
    cmd: 'node',
    args: ['apps/web/scripts/test-running-logs-remarks-and-client-select.mjs'],
    domain: 'Remarks Filtering, S00 Client Site Integration & UI Parity',
    category: 'web',
    requiresDb: false,
  },
  {
    name: 'Web Assignment Standardization Suite',
    cmd: 'node',
    args: ['apps/web/scripts/test-assignment-standardization.mjs'],
    domain: 'Assignment Dialogs, Roles, Overlap Guards & Error Handling',
    category: 'web',
    requiresDb: false,
  },
  {
    name: 'Web Shift Filter & Timing Sort Suite',
    cmd: 'node',
    args: ['apps/web/scripts/test-shift-filter-and-timing-sort.mjs'],
    domain: 'Shift Filter, Timing Sort, Active Roster Sync & Optimistic UI',
    category: 'web',
    requiresDb: false,
  },
  {
    name: 'Web Dashboard Standardization Suite',
    cmd: 'node',
    args: ['apps/web/scripts/test-dashboard-standardization.mjs'],
    domain: 'Dashboard Layout, High-Contrast CTAs & 6 Role Views',
    category: 'web',
    requiresDb: false,
  },
  {
    name: 'Web Machine Client Modal Suite',
    cmd: 'node',
    args: ['apps/web/scripts/test-machine-client-modal.mjs'],
    domain: 'Machine/Client Hierarchy & Multi-Site Auto Assignment',
    category: 'web',
    requiresDb: false,
  },
  {
    name: 'Web Machines RBAC Guard Suite',
    cmd: 'node',
    args: ['apps/web/scripts/test-machines-web-rbac.mjs'],
    domain: 'Capability Matrix, Route/Action 403, UI Mounting & Migration Guards',
    category: 'security',
    requiresDb: false,
  },
  {
    name: 'Web Contact & SEO Discoverability Suite',
    cmd: 'node',
    args: ['apps/web/scripts/test-contact-page.mjs'],
    domain: 'Contact Information, Schema.org JSON-LD & SEO Meta',
    category: 'web',
    requiresDb: false,
  },
  {
    name: 'Push Notifications Dispatcher Suite',
    cmd: 'node',
    args: ['apps/web/scripts/test-push-dispatcher.mjs'],
    domain: 'Bearer Auth, Channels, Payloads, Kill-Switches & Outbox Status',
    category: 'push',
    requiresDb: false,
  },
  {
    name: 'Push Notifications Phase 1 SQL Pipeline Suite',
    cmd: 'node',
    args: ['supabase/tests/test_push_notifications_phase1_sql.mjs'],
    domain: 'Outbox Schema, Slot Detection, Dedupe, Recheck, Quiet Hours & RPCs (26 tests)',
    category: 'push',
    requiresDb: true,
  },
  {
    name: 'Push Notifications Reminders, Producers & Observability Suite',
    cmd: 'node',
    args: ['supabase/tests/test_push_notifications_phase5_6.mjs'],
    domain: 'Reminder Scanners, BD1/AS1 Triggers, RLS Denial & Observability Views',
    category: 'push',
    requiresDb: true,
  },
  {
    name: 'Web Push Notifications Full Lifecycle Suite',
    cmd: 'node',
    args: ['apps/web/test/test-web-push-notifications.mjs'],
    domain: 'Service Worker /sw.js, WebPush VAPID, Tab Focus & Shell Skip',
    category: 'push',
    requiresDb: false,
  },
  {
    name: 'Native Mobile Push Notifications Lifecycle Suite',
    cmd: 'node',
    args: ['apps/mobile/test/test-mobile-push-notifications.mjs'],
    domain: '4 Android Channels, Notification Icon, Deep Linking & Device RPCs',
    category: 'push',
    requiresDb: true,
  },
  {
    name: 'Push Notifications Live End-to-End Pipeline Suite',
    cmd: 'node',
    args: ['scripts/test-push-end-to-end.mjs'],
    domain: 'Dual-Platform Registration, Enqueue, Batch Claim, Dispatch & Outbox Status',
    category: 'push',
    requiresDb: true,
  },
  {
    name: 'Cross-Platform Shift Assignment Push Suite',
    cmd: 'node',
    args: ['scripts/test-cross-platform-shift-assignment-push.mjs'],
    domain: 'Web/Mobile Supervisor to Web/Mobile Operator Shift Assignment & Dual Delivery',
    category: 'push',
    requiresDb: true,
  },
  {
    name: 'Push Notifications Hardening & Negative Security Suite',
    cmd: 'node',
    args: ['tests/push/test-push-hardening.mjs'],
    domain: 'SSRF Guards, Claim Concurrency, Multi-Device Independence, TTL, Quiet Hours & Zero-PII',
    category: 'push',
    requiresDb: true,
  },
  {
    name: 'Vercel Cron Hobby Plan Compliance Suite',
    cmd: 'node',
    args: ['scripts/test-vercel-cron-hobby-compliance.mjs'],
    domain: 'Vercel Free Tier Cron Schedules (<=1/day) & Route Integrity',
    category: 'deploy',
    requiresDb: false,
  },
  {
    name: 'Netlify Deployment Configuration Suite',
    cmd: 'node',
    args: ['scripts/test-netlify-deployment-config.mjs'],
    domain: 'Netlify Monorepo Build, Scheduled Functions & Platform Parity',
    category: 'deploy',
    requiresDb: false,
  },
  {
    name: 'Shift Entry Comprehensive Verification Suite',
    cmd: 'node',
    args: ['tests/operations/test-shift-entry-comprehensive.mjs'],
    domain: 'Multi-Shift, Multi-Machine, Date Independence & Unassigned Guard (16 tests)',
    category: 'operations',
    requiresDb: true,
  },
  {
    name: 'Date-Based Operator Assignment Suite',
    cmd: 'node',
    args: ['tests/operations/test-date-based-assignment.mjs'],
    domain: 'Date Picker (Today..+7), Per-Date Independence, Duplicate Prevention & Web/Native Parity',
    category: 'operations',
    requiresDb: true,
  },
  {
    name: 'In-App Notifications RBAC & Keyset Suite',
    cmd: 'node',
    args: ['supabase/tests/test_notifications_rbac_negatives.mjs'],
    domain: 'In-App Inbox RLS, Keyset Cursor, Keyset Tie-Breaker & Unread Count',
    category: 'security',
    requiresDb: true,
  },
];

const selectedSuites = SUITES.filter((suite) => {
  if (FAST_ONLY && suite.requiresDb) return false;
  if (CATEGORY_FILTER && !CATEGORY_FILTER.has(suite.category)) return false;
  if (NAME_REGEX && !NAME_REGEX.test(suite.name) && !NAME_REGEX.test(suite.domain)) return false;
  return true;
});

console.log('\n================================================================');
console.log('  REACHINTERNATIONAL MONOREPO — COMPREHENSIVE TEST RUNNER       ');
console.log(`  Selected Suites: ${selectedSuites.length}/${SUITES.length}${FAST_ONLY ? ' (--fast)' : ''}`);
console.log('================================================================\n');

let passedCount = 0;
let failedCount = 0;
const results = [];

for (const suite of selectedSuites) {
  process.stdout.write(`▶ Running: ${suite.name} (${suite.domain})... `);
  const start = Date.now();
  const res = spawnSync(suite.cmd, suite.args, {
    cwd: ROOT_DIR,
    shell: true,
    encoding: 'utf8',
  });
  const duration = ((Date.now() - start) / 1000).toFixed(2);

  if (res.status === 0) {
    passedCount++;
    console.log(`\x1b[32mPASS\x1b[0m [${duration}s]`);
    results.push({ name: suite.name, category: suite.category, status: 'PASS', duration });
  } else {
    failedCount++;
    console.log(`\x1b[31mFAIL\x1b[0m [${duration}s]`);
    console.error(res.stdout || res.stderr);
    results.push({
      name: suite.name,
      category: suite.category,
      status: 'FAIL',
      duration,
      error: res.stderr || res.stdout,
    });
  }
}

if (JSON_OUTPUT) {
  fs.mkdirSync(path.dirname(JSON_OUTPUT), { recursive: true });
  fs.writeFileSync(
    JSON_OUTPUT,
    JSON.stringify({ total: selectedSuites.length, passed: passedCount, failed: failedCount, results }, null, 2)
  );
}

console.log('\n================================================================');
console.log(`  TEST RESULTS: ${passedCount}/${selectedSuites.length} SUITES PASSED`);
console.log('================================================================');

if (failedCount > 0) {
  console.log(`\x1b[31m  FAILURE: ${failedCount} suite(s) failed.\x1b[0m\n`);
  process.exit(1);
} else {
  console.log('\x1b[32m  SUCCESS: 100% SUITES PASSED CLEANLY ACROSS ALL PACKAGES & MODULES.\x1b[0m\n');
  process.exit(0);
}
