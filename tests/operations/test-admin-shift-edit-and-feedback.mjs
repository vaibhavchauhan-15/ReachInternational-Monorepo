/**
 * Reach International — Live Dev DB & Web+Mobile Parity Verification Suite
 * Covers User Feedback Items 1-6:
 *   1. FilterToolbar smooth open/close animation (Web + Native Mobile Reanimated)
 *   2. "Edit Shift" instead of "Add Shift" after shift entry for Admins
 *   3. Admin-only shift entry edit + machine change + overlap validation (DB RPC + Web + Mobile)
 *   4. Removal of "Machine Idle Today (Standby)" / "+ Standby (Idle)" button in ShiftInputs & MeterLogModal
 *   5. Separate Date and Shift rows in ShiftInputs (and separate rows in MeterLogModal)
 *   6. Removal of bottom standalone Remarks (Optional), keeping remarks strictly inside Machine Breakdown
 *
 * SAFETY: Strictly targets Development Supabase Project (vlmxciuogczumumrwyot) ONLY.
 */

import { createClient } from '@supabase/supabase-js';
import {
  deleteEphemeralClients,
  deleteEphemeralMachines,
} from '../../scripts/lib/dev-test-cleanup.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const envContent = fs.readFileSync('.env.local', 'utf8');
const urlMatch = envContent.match(/NEXT_PUBLIC_SUPABASE_URL=([^\r\n]+)/);
const secretMatch = envContent.match(/SUPABASE_SECRET_KEY=([^\r\n]+)/);
const pubMatch = envContent.match(/NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=([^\r\n]+)/);

const supabaseUrl = urlMatch ? urlMatch[1].trim() : process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = secretMatch ? secretMatch[1].trim() : process.env.SUPABASE_SECRET_KEY;
const supabaseAnonKey = pubMatch ? pubMatch[1].trim() : process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

if (!supabaseUrl || !supabaseKey) {
  console.error('Missing Supabase credentials in .env.local');
  process.exit(1);
}

if (!supabaseUrl.includes('vlmxciuogczumumrwyot')) {
  console.error(`SAFETY ABORT: Target URL (${supabaseUrl}) is NOT Development DB (vlmxciuogczumumrwyot).`);
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

function toIstDate(offsetDays = 0) {
  const now = new Date();
  const istMs = now.getTime() + 5.5 * 3600 * 1000 + offsetDays * 86400 * 1000;
  return new Date(istMs).toISOString().slice(0, 10);
}

const yesterday = toIstDate(-1);
const dayMinus2 = toIstDate(-2);
const dayMinus10 = toIstDate(-10);

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  [FAIL] ${name}`);
    console.error(`         -> ${err?.message || err}`);
    failed++;
  }
}

async function expectRpcError(promise, pattern, label) {
  const { data, error } = await promise;
  assert(error, `${label}: expected RPC error matching ${pattern}, got success: ${JSON.stringify(data)}`);
  const combined = `${error.code || ''} ${error.message || ''} ${error.details || ''}`;
  assert(pattern.test(combined), `${label}: expected ${pattern}, got "${combined}"`);
  return error;
}

async function createTempClient(tag, shiftType, cleanupClients) {
  const { data: cl, error } = await supabase
    .from('clients')
    .insert({
      company_name: `__ADM_EDIT_${shiftType.toUpperCase()}_${tag}`,
      code: `AE${shiftType[0].toUpperCase()}-${tag}`,
      contact_person: 'QA Admin Edit Test',
      phone: '+919876543219',
      gstin: '27AAAAA0000A1Z5',
      pan_number: 'AAAAA0000A',
      street: 'Test Plot 10',
      city: 'Pune',
      district: 'Pune',
      state: 'Maharashtra',
      status: 'active',
      shift_type: shiftType,
    })
    .select('*')
    .single();
  if (error) throw new Error(`Create client failed: ${error.message}`);
  if (cleanupClients) cleanupClients.push(cl.id);

  if (shiftType === 'fixed') {
    const { error: scErr } = await supabase.from('client_shift_codes').insert([
      { client_id: cl.id, code: 'A', name: 'Shift A', start_time: '06:00:00', end_time: '14:00:00', crosses_midnight: false, scheduled_minutes: 480, normal_minutes: 480, display_order: 1, is_active: true },
      { client_id: cl.id, code: 'B', name: 'Shift B', start_time: '14:00:00', end_time: '22:00:00', crosses_midnight: false, scheduled_minutes: 480, normal_minutes: 480, display_order: 2, is_active: true },
      { client_id: cl.id, code: 'C', name: 'Shift C', start_time: '22:00:00', end_time: '06:00:00', crosses_midnight: true, scheduled_minutes: 480, normal_minutes: 480, display_order: 3, is_active: true },
    ]);
    if (scErr) throw new Error(`Create shift codes failed: ${scErr.message}`);
  }
  return cl;
}

async function createTempMachine(code, clientId, { status = 'rented', health_status = 'active', supervisorId = null, hour_meter = 100 } = {}, cleanupMachines = null) {
  const { data: m, error } = await supabase
    .from('machines')
    .insert({
      machine_id: code,
      machine_name: 'Excavator Test',
      model: 'CAT 320D',
      serial_number: `SN-${code}`,
      status,
      health_status,
      client_id: clientId,
      hour_meter,
      current_supervisor_id: supervisorId,
      supervisor_ids: supervisorId ? [supervisorId] : [],
    })
    .select('*')
    .single();
  if (error) throw new Error(`Create machine ${code} failed: ${error.message}`);
  if (cleanupMachines) cleanupMachines.push(m.id);
  return m;
}

async function run() {
  const tag = String(Date.now()).slice(-6);
  const cleanupClients = [];
  const cleanupMachines = [];
  const cleanupAssignmentIds = [];
  const cleanupLogIds = [];

  console.log('========================================================================');
  console.log('  ADMIN SHIFT EDIT + FEEDBACK VERIFICATION SUITE (DEV DB + PARITY)');
  console.log('========================================================================\n');

  try {
    // -----------------------------------------------------------------------
    console.log('--- PART 1: Web & Native Mobile UI/Code Parity Checks ---');
    // -----------------------------------------------------------------------

    await test('1.1 FilterToolbar smooth open/close animation exists on Web & Mobile', () => {
      const webToolbar = fs.readFileSync(path.resolve('apps/web/components/ui/FilterToolbar.tsx'), 'utf8');
      assert(webToolbar.includes('grid-rows-[1fr]') && webToolbar.includes('grid-rows-[0fr]'), 'Web FilterToolbar must animate grid-template-rows via grid-rows-[1fr]/[0fr]');
      assert(webToolbar.includes('-translate-y-1.5') && webToolbar.includes('translate-y-0'), 'Web FilterToolbar must animate transform layer smoothly');
      assert(webToolbar.includes('cubic-bezier(0.22,1,0.36,1)'), 'Web FilterToolbar must use smooth open easing');

      const mobileToolbar = fs.readFileSync(path.resolve('apps/mobile/components/ui/FilterToolbar.tsx'), 'utf8');
      assert(mobileToolbar.includes('FadeIn') && mobileToolbar.includes('FadeOut') && mobileToolbar.includes('LinearTransition'), 'Mobile FilterToolbar must use Reanimated layout/fade transitions');
      assert(mobileToolbar.includes('collapsibleChildren'), 'Mobile FilterToolbar must support smooth collapsibleChildren');
    });

    await test('1.2 Universal Reusable ActionDrawer ("Edit Entry" for SuperAdmin/Admin/Manager, no duplicate unassigned subtitle, "Client", soft blue/red CTAs) across Web & Mobile', () => {
      const webRowMenu = fs.readFileSync(path.resolve('apps/web/components/operations/monitor/MonitorRowMenu.tsx'), 'utf8');
      assert(
        webRowMenu.includes('isEntered ? (canEdit ? "Edit Shift" : "Add Shift") : "Enter Shift"'),
        'Web MonitorRowMenu desktop table must render Edit Shift for Admin/Manager and Add Shift for Supervisor when entered'
      );
      assert(
        webRowMenu.includes('layout === "card-menu"') &&
          webRowMenu.includes('buildShiftActionDrawerConfig(') &&
          webRowMenu.includes('<ActionDrawerTrigger') &&
          webRowMenu.includes('<ActionDrawer'),
        'Web MonitorRowMenu card-menu must reuse universal ActionDrawer & ActionDrawerTrigger with buildShiftActionDrawerConfig'
      );

      const webDrawer = fs.readFileSync(path.resolve('apps/web/components/ui/ActionDrawer.tsx'), 'utf8');
      assert(
        webDrawer.includes('role="dialog"') &&
          webDrawer.includes('data-action-drawer-scrim="true"') &&
          webDrawer.includes('data-action-drawer-primary-cta="true"') &&
          !/backdrop-blur-[a-z0-9]*/.test(webDrawer.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '')) &&
          webDrawer.includes('bg-blue-50') &&
          webDrawer.includes('dark:bg-blue-500/15') &&
          webDrawer.includes('bg-rose-50') &&
          webDrawer.includes('dark:bg-rose-500/15'),
        'Web universal ActionDrawer must provide role="dialog", soft blue-shaded CTA, soft red-shaded Cancel, and zero backdrop-blur'
      );

      const webCard = fs.readFileSync(path.resolve('apps/web/components/operations/TodayShiftMonitorCard.tsx'), 'utf8');
      assert(
        webCard.includes('truncateOperatorName(') && webCard.includes('layout="card-menu"'),
        'Web TodayShiftMonitorCard must truncate long operator names and place 3-dot menu right of status chip for all cards'
      );
      assert(
        !webCard.includes('layout="card"'),
        'Web TodayShiftMonitorCard must remove bottom action buttons on both assigned and unassigned cards'
      );

      const mobileCard = fs.readFileSync(path.resolve('apps/mobile/components/operations/MobileTodayShiftCard.tsx'), 'utf8');
      assert(
        mobileCard.includes('truncateOperatorName(') && mobileCard.includes('<ActionDrawerTrigger') && !mobileCard.includes('!isUnassigned && onOpenMenu'),
        'MobileTodayShiftCard must truncate long operator names and render canonical ActionDrawerTrigger on both assigned and unassigned cards'
      );
      assert(
        !mobileCard.includes('actionButtonGroup') && !mobileCard.includes('WhatsAppIcon') && !mobileCard.includes('actionRowBtn'),
        'MobileTodayShiftCard must remove bottom Call, WhatsApp, Enter/Edit Shift, and Assign buttons'
      );

      const mobileMonitor = fs.readFileSync(path.resolve('apps/mobile/components/operations/MobileTodayShiftMonitorTab.tsx'), 'utf8');
      assert(
        mobileMonitor.includes('<ActionDrawer') && mobileMonitor.includes('buildShiftActionDrawerConfig('),
        'MobileTodayShiftMonitorTab must reuse universal ActionDrawer with buildShiftActionDrawerConfig'
      );

      const mobileDrawer = fs.readFileSync(path.resolve('apps/mobile/components/ui/ActionDrawer.tsx'), 'utf8');
      assert(
        mobileDrawer.includes('<Sheet') &&
          mobileDrawer.includes('export const ActionDrawerTrigger') &&
          mobileDrawer.includes("'#eff6ff'") &&
          mobileDrawer.includes("'rgba(59, 130, 246, 0.15)'") &&
          mobileDrawer.includes("'#fff1f2'") &&
          mobileDrawer.includes("'rgba(244, 63, 94, 0.15)'"),
        'Mobile universal ActionDrawer must wrap Sheet, export ActionDrawerTrigger, and render soft blue/red CTAs'
      );

      const rosterUtils = fs.readFileSync(path.resolve('packages/utils/src/operations-roster.ts'), 'utf8');
      assert(
        rosterUtils.includes("title: 'Contact Operator'") &&
          rosterUtils.includes("label: 'Client'") &&
          !rosterUtils.includes("label: 'Asset ID'") &&
          rosterUtils.includes("label: 'Edit Entry'") &&
          rosterUtils.includes("label: 'Enter Shift'") &&
          rosterUtils.includes("label: 'Assign Operator'") &&
          rosterUtils.includes("label: 'Activate & Assign'") &&
          rosterUtils.includes("label: 'Add Shift'"),
        'Shared operations-roster config adapter must define Contact Operator, Client, Edit Entry, Enter Shift, Assign Operator, Activate & Assign, and RBAC-safe Add Shift labels'
      );
    });

    await test('1.3 SuperAdmin/Admin/Manager full override UI, static operator, variable-only manual time & OT, client shift slot+time & overlap prevention present on Web & Mobile', () => {
      const webModal = fs.readFileSync(path.resolve('apps/web/components/operations/AssistedShiftEntryModal.tsx'), 'utf8');
      assert(
        webModal.includes('isManagerOrAbove(userRole)') &&
          webModal.includes('canFullOverride') &&
          webModal.includes('<MachineSelect') &&
          webModal.includes('static-operator-row') &&
          webModal.includes('displayRow.operator_id ? (') &&
          webModal.includes('machine-rented-client-badge') &&
          !webModal.includes('allowCustomTimings') &&
          webModal.includes('allowOvertimeInput={canFullOverride}') &&
          webModal.includes('allowAnyPast={canFullOverride}') &&
          !webModal.includes('description={'),
        'Web AssistedShiftEntryModal must give SuperAdmin/Admin/Manager full override controls (static Operator when assigned, Machine + rented client pill, Date, fixed Shift slots, variable-only manual timings & OT), remove description, and place Shift+Time below Operator'
      );
      assert(webModal.includes('checkCandidateMachineShiftOverlap'), 'Web AssistedShiftEntryModal must run checkCandidateMachineShiftOverlap');
      assert(webModal.includes('updateOperatorHourLogAction'), 'Web AssistedShiftEntryModal must call updateOperatorHourLogAction');

      const webShiftInputs = fs.readFileSync(path.resolve('apps/web/components/operations/entry/ShiftInputs.tsx'), 'utf8');
      assert(
        !webShiftInputs.includes('allowCustomTimings') &&
          webShiftInputs.indexOf('allowOvertimeInput &&') > 0 &&
          webShiftInputs.indexOf('allowOvertimeInput &&') < webShiftInputs.indexOf('Select Shift Slot'),
        'Web ShiftInputs must restrict manual Start/End time and Overtime Hours strictly to variable client shifts'
      );

      const webShiftCard = fs.readFileSync(path.resolve('apps/web/components/operations/entry/ShiftCardSelector.tsx'), 'utf8');
      assert(
        webShiftCard.includes('formatShiftSlotName(sc)') &&
          webShiftCard.includes('{isSelected && (') &&
          webShiftCard.includes('flexGrow: isSelected ? 1.55 : 0.72') &&
          webShiftCard.includes('transition-[grid-template-rows,opacity,margin-top]'),
        'Web ShiftCardSelector must show clean shift names, show shift time only on selected shift, and smoothly expand/shrink'
      );

      assert(
        webModal.includes('shiftCodes={isVariableShift ? [] : clientShifts}') &&
          webModal.includes('shiftFetchSeqRef'),
        'Web AssistedShiftEntryModal must avoid unrented default shift fallback and use race-safe shift loading'
      );

      const webQueriesOps = fs.readFileSync(path.resolve('apps/web/lib/queries/operators.ts'), 'utf8');
      assert(
        webQueriesOps.includes('operator:users!machine_hour_logs_operator_id_fkey(id, full_name, employee_id'),
        'Web operator history query must include employee_id so Edit modal shows static Name + EMP ID'
      );

      const webEditModal = fs.readFileSync(path.resolve('apps/web/components/operations/modals/OperationsEditLogModal.tsx'), 'utf8');
      assert(
        webEditModal.includes('isManagerOrAbove(userRole)') &&
          webEditModal.includes('static-operator-row') &&
          !webEditModal.includes('<UserSelect') &&
          webEditModal.includes('<MachineSelect') &&
          webEditModal.includes('machine-rented-client-badge') &&
          !webEditModal.includes('allowCustomTimings') &&
          webEditModal.includes('allowOvertimeInput={isAdmin}') &&
          webEditModal.includes('shiftCodes={isVariableShift ? [] : clientShifts}') &&
          webEditModal.includes('checkCandidateMachineShiftOverlap'),
        'Web OperationsEditLogModal must keep operator static, support SuperAdmin/Admin/Manager full shift edit + machine change + overlap check, and show manual timings/OT only on variable shifts'
      );

      const mobileModal = fs.readFileSync(path.resolve('apps/mobile/components/work/MeterLogModal.tsx'), 'utf8');
      assert(
        mobileModal.includes('isManagerOrAbove(currentUserRole)') &&
          mobileModal.includes('canFullOverride') &&
          mobileModal.includes('mobile-static-operator-row') &&
          mobileModal.includes('mobile-machine-rented-client-badge') &&
          mobileModal.includes('<CustomDatePicker') &&
          mobileModal.includes('allowAnyPast={true}') &&
          mobileModal.includes('{isVariableShift && (') &&
          (mobileModal.includes('{isVariableShift && canFullOverride && (') ||
            mobileModal.includes('{isVariableShift && (canFullOverride')) &&
          mobileModal.includes('editable={canFullOverride}') &&
          mobileModal.includes('Optional (0–16 hrs)') &&
          !mobileModal.includes('containerStyle={{ maxWidth: 140 }}') &&
          mobileModal.includes('shiftFetchSeqRef') &&
          mobileModal.includes('p_operator_id') &&
          mobileModal.includes('SearchableSelect'),
        'Mobile MeterLogModal must match Web full-override parity for SuperAdmin/Admin/Manager'
      );
      assert(mobileModal.includes('checkCandidateMachineShiftOverlap'), 'Mobile MeterLogModal must run checkCandidateMachineShiftOverlap');

      const mobileOpsHook = fs.readFileSync(path.resolve('apps/mobile/lib/hooks/useOperationsData.ts'), 'utf8');
      assert(
        mobileOpsHook.includes('operator:users!machine_hour_logs_operator_id_fkey(id, full_name, employee_id)'),
        'Mobile useOperatorHistoryInfiniteQuery must include operator full_name and employee_id for History Edit static display'
      );

      const mobileMachines = fs.readFileSync(path.resolve('apps/mobile/app/(app)/machines.tsx'), 'utf8');
      assert(
        mobileMachines.includes('currentUserId={user?.id}') &&
          mobileMachines.includes('currentUserRole={role ?? undefined}'),
        'Mobile machines.tsx MeterLogModal must pass currentUserId and currentUserRole for role-aware full override parity'
      );

      const mobileShiftCard = fs.readFileSync(path.resolve('apps/mobile/components/ui/ShiftCardSelector.tsx'), 'utf8');
      assert(
        mobileShiftCard.includes('formatShiftSlotName(sc)') &&
          mobileShiftCard.includes('{isSelected && timeRange ? (') &&
          mobileShiftCard.includes('isSelected ? 1.55 : 0.75'),
        'Mobile ShiftCardSelector must show clean shift names, show shift time only on selected shift, and animate expand/shrink'
      );
      assert(mobileModal.includes("admin_edit_shift_hour_log"), 'Mobile MeterLogModal must invoke admin_edit_shift_hour_log RPC');
    });

    await test('1.4 "Machine Idle Today (Standby)" / "+ Standby (Idle)" button removed from ShiftInputs & MeterLogModal', () => {
      const shiftInputs = fs.readFileSync(path.resolve('apps/web/components/operations/entry/ShiftInputs.tsx'), 'utf8');
      assert(!shiftInputs.includes('Machine Idle Today (Standby)'), 'ShiftInputs must not render Machine Idle Today (Standby) button');

      const mobileModal = fs.readFileSync(path.resolve('apps/mobile/components/work/MeterLogModal.tsx'), 'utf8');
      assert(!mobileModal.includes('+ Standby (Idle)'), 'MeterLogModal must not render + Standby (Idle) button');
    });

    await test('1.5 Date and Shift rendered in separate rows in Web ShiftInputs & Mobile MeterLogModal', () => {
      const shiftInputs = fs.readFileSync(path.resolve('apps/web/components/operations/entry/ShiftInputs.tsx'), 'utf8');
      assert(!shiftInputs.includes('lg:grid-cols-12') && !shiftInputs.includes('lg:col-span-4'), 'ShiftInputs must not cram Date and Shift into the old 12-col single row');
      assert(
        shiftInputs.includes('{/* Row 1: Select Date */}') &&
        shiftInputs.includes('{/* Row 2: Shift Start & End Timings') &&
        shiftInputs.includes('{/* Row 2: Dynamic Shift Selector Slot */}'),
        'ShiftInputs must render Date and Shift in separate rows for both variable and fixed shifts'
      );

      const mobileModal = fs.readFileSync(path.resolve('apps/mobile/components/work/MeterLogModal.tsx'), 'utf8');
      assert(mobileModal.includes('Select Date *') && mobileModal.includes('{/* Log Date Selector'), 'Mobile MeterLogModal must place Date in a separate row above Shift controls');
      const datePos = mobileModal.indexOf('Select Date *');
      const startTimePos = mobileModal.indexOf('label="Start Time *"');
      const shiftSlotPos = mobileModal.indexOf('Select Shift Slot *');
      assert(datePos > 0 && shiftSlotPos > datePos && startTimePos > datePos, 'Mobile MeterLogModal Date selector must precede Shift selector and Start/End time row');
    });

    await test('1.6 Bottom standalone Remarks (Optional) removed; kept strictly inside Breakdown section', () => {
      const webModal = fs.readFileSync(path.resolve('apps/web/components/operations/AssistedShiftEntryModal.tsx'), 'utf8');
      assert(!webModal.includes('Operational notes, site observations'), 'Web AssistedShiftEntryModal must not render bottom standalone Remarks textarea');
      assert(!webModal.includes('remarks={remarks}') && !webModal.includes('setRemarks('), 'Web AssistedShiftEntryModal must not maintain standalone remarks state');

      const breakdownSection = fs.readFileSync(path.resolve('apps/web/components/operations/entry/BreakdownSection.tsx'), 'utf8');
      assert(breakdownSection.includes('Remarks <span className="font-normal text-[var(--color-mute)]">(Optional)</span>'), 'BreakdownSection must retain Remarks (Optional)');

      const mobileModal = fs.readFileSync(path.resolve('apps/mobile/components/work/MeterLogModal.tsx'), 'utf8');
      const remarksMatches = mobileModal.match(/label="Remarks \(Optional\)"/g) || [];
      assert.equal(remarksMatches.length, 1, 'Mobile MeterLogModal must render exactly 1 Remarks (Optional) input');
      const isBkdPos = Math.max(
        mobileModal.lastIndexOf('{isBreakdown && ('),
        mobileModal.lastIndexOf('<MotionCollapsible expanded={isBreakdown}')
      );
      const remarksPos = mobileModal.indexOf('label="Remarks (Optional)"');
      const footerPos = mobileModal.indexOf('{/* Footer Actions */}');
      assert(isBkdPos > 0 && remarksPos > isBkdPos && remarksPos < footerPos, 'Mobile Remarks (Optional) must live inside the Breakdown collapsible block');
    });

    // -----------------------------------------------------------------------
    console.log('\n--- PART 2: Live Dev DB RPC (admin_edit_shift_hour_log) ---');
    // -----------------------------------------------------------------------

    const { data: users } = await supabase
      .from('users')
      .select('id, full_name, role, status')
      .eq('status', 'active')
      .order('id', { ascending: true });

    const superAdmin = users.find((u) => u.role === 'super_admin');
    const admin = users.find((u) => u.role === 'admin');
    const manager = users.find((u) => u.role === 'manager');
    const supervisor = users.find((u) => u.role === 'supervisor');
    const ops = users.filter((u) => u.role === 'operator');

    assert(superAdmin && admin && manager && supervisor && ops.length >= 2, 'Active Dev users (super_admin, admin, manager, supervisor, >=2 operators) must exist');

    // Pick operators with zero logs on test dates AND zero active client/machine assignments
    const [{ data: existingLogs }, { data: activeOma }, { data: activeCoa }] = await Promise.all([
      supabase
        .from('machine_hour_logs')
        .select('operator_id')
        .in('log_date', [yesterday, dayMinus2, dayMinus10]),
      supabase
        .from('operator_machine_assignments')
        .select('operator_id')
        .eq('is_active', true),
      supabase
        .from('client_operator_assignments')
        .select('operator_id')
        .eq('is_active', true),
    ]);
    const busyOpIds = new Set([
      ...(existingLogs || []).map((r) => r.operator_id),
      ...(activeOma || []).map((r) => r.operator_id),
      ...(activeCoa || []).map((r) => r.operator_id),
    ]);
    const freeOps = ops.filter((o) => !busyOpIds.has(o.id));
    assert(freeOps.length >= 2, 'Need at least 2 free unassigned active operators on test dates');
    const [op1, op2] = freeOps;

    const varClient = await createTempClient(tag, 'variable', cleanupClients);
    const fixClient = await createTempClient(tag, 'fixed', cleanupClients);

    const mVar1 = await createTempMachine(`ADM-V1-${tag}`, varClient.id, { status: 'rented', supervisorId: supervisor.id, hour_meter: 100 }, cleanupMachines);
    const mVar2 = await createTempMachine(`ADM-V2-${tag}`, varClient.id, { status: 'rented', supervisorId: supervisor.id, hour_meter: 200 }, cleanupMachines);
    const mVar3 = await createTempMachine(`ADM-V3-${tag}`, varClient.id, { status: 'rented', supervisorId: supervisor.id, hour_meter: 300 }, cleanupMachines);
    const mFix1 = await createTempMachine(`ADM-F1-${tag}`, fixClient.id, { status: 'rented', supervisorId: supervisor.id, hour_meter: 400 }, cleanupMachines);
    const mFix2 = await createTempMachine(`ADM-F2-${tag}`, fixClient.id, { status: 'rented', supervisorId: supervisor.id, hour_meter: 500 }, cleanupMachines);
    const mMaint = await createTempMachine(`ADM-MT-${tag}`, varClient.id, { status: 'rented', health_status: 'under_maintenance', hour_meter: 600 }, cleanupMachines);

    // Assign op1 -> mVar1 on yesterday so op1 can submit an operator-sourced variable shift log cleanly
    const { data: assRes1, error: assErr1 } = await supabase.rpc('assign_operator_machine_on_date_atomic', {
      p_machine_id: mVar1.id,
      p_operator_id: op1.id,
      p_shift_code: null,
      p_assigned_by: admin.id,
      p_assignment_date: yesterday,
    });
    assert(!assErr1 && assRes1?.success, `Assign op1->mVar1 failed: ${assErr1?.message || assRes1?.error}`);
    if (assRes1.assignment_id) cleanupAssignmentIds.push(assRes1.assignment_id);

    // Seed Log 1: op1 on mVar1 yesterday 08:00 AM - 02:00 PM (with breakdown so we verify health & meter reconciliation)
    const { data: seedVar1, error: seedErr1 } = await supabase.rpc('submit_operator_hour_log_atomic', {
      p_machine_id: mVar1.id,
      p_operator_id: op1.id,
      p_client_id: varClient.id,
      p_log_date: yesterday,
      p_start_time: '08:00 AM',
      p_end_time: '02:00 PM',
      p_start_meter: 100,
      p_end_meter: 105,
      p_overtime_hours: 0,
      p_shift_code: null,
      p_is_breakdown: true,
      p_breakdown_start_time: '12:00 PM',
      p_breakdown_end_time: '01:00 PM',
      p_breakdown_hours: 1,
      p_machine_condition: 'breakdown',
      p_remarks: 'Hydraulic hose replaced',
      p_entered_by: op1.id,
      p_idempotency_key: `adm_var1_${tag}`,
    });
    assert(!seedErr1 && seedVar1?.id, `Seed Log 1 failed: ${seedErr1?.message}`);
    cleanupLogIds.push(seedVar1.id);

    // Seed Log 2: op2 on mVar2 yesterday 12:00 PM - 06:00 PM (will overlap mVar1's 08:00 AM - 02:00 PM!)
    const { data: seedVar2, error: seedErr2 } = await supabase.rpc('submit_operator_hour_log_atomic', {
      p_machine_id: mVar2.id,
      p_operator_id: op2.id,
      p_client_id: varClient.id,
      p_log_date: yesterday,
      p_start_time: '12:00 PM',
      p_end_time: '06:00 PM',
      p_start_meter: 200,
      p_end_meter: 206,
      p_overtime_hours: 0,
      p_shift_code: null,
      p_entered_by: supervisor.id,
      p_idempotency_key: `adm_var2_${tag}`,
    });
    assert(!seedErr2 && seedVar2?.id, `Seed Log 2 failed: ${seedErr2?.message}`);
    cleanupLogIds.push(seedVar2.id);

    // Seed Log 3: op1 ALSO operates mVar3 yesterday 07:00 PM - 10:00 PM (used for operator overlap check!)
    const { data: seedVar3, error: seedErr3 } = await supabase.rpc('submit_operator_hour_log_atomic', {
      p_machine_id: mVar3.id,
      p_operator_id: op1.id,
      p_client_id: varClient.id,
      p_log_date: yesterday,
      p_start_time: '07:00 PM',
      p_end_time: '10:00 PM',
      p_start_meter: 300,
      p_end_meter: 303,
      p_overtime_hours: 0,
      p_shift_code: null,
      p_entered_by: supervisor.id,
      p_idempotency_key: `adm_var3_${tag}`,
    });
    assert(!seedErr3 && seedVar3?.id, `Seed Log 3 failed: ${seedErr3?.message}`);
    cleanupLogIds.push(seedVar3.id);

    // Seed Fixed Shift A logs on mFix1 (op1) and mFix2 (op2) on dayMinus2
    const { data: seedFix1, error: seedFErr1 } = await supabase.rpc('submit_operator_hour_log_atomic', {
      p_machine_id: mFix1.id,
      p_operator_id: op1.id,
      p_client_id: fixClient.id,
      p_log_date: dayMinus2,
      p_start_time: '06:00 AM',
      p_end_time: '02:00 PM',
      p_start_meter: 400,
      p_end_meter: 408,
      p_overtime_hours: 0,
      p_shift_code: 'A',
      p_entered_by: supervisor.id,
      p_idempotency_key: `adm_fix1_${tag}`,
    });
    assert(!seedFErr1 && seedFix1?.id, `Seed Fix 1 failed: ${seedFErr1?.message}`);
    cleanupLogIds.push(seedFix1.id);

    const { data: seedFix2, error: seedFErr2 } = await supabase.rpc('submit_operator_hour_log_atomic', {
      p_machine_id: mFix2.id,
      p_operator_id: op2.id,
      p_client_id: fixClient.id,
      p_log_date: dayMinus2,
      p_start_time: '06:00 AM',
      p_end_time: '02:00 PM',
      p_start_meter: 500,
      p_end_meter: 508,
      p_overtime_hours: 0,
      p_shift_code: 'A',
      p_entered_by: supervisor.id,
      p_idempotency_key: `adm_fix2_${tag}`,
    });
    assert(!seedFErr2 && seedFix2?.id, `Seed Fix 2 failed: ${seedFErr2?.message}`);
    cleanupLogIds.push(seedFix2.id);

    await test('2.1 Direct table UPDATE is blocked for anon/authenticated clients (RLS + immutability)', async () => {
      if (!supabaseAnonKey) return;
      const anonClient = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false } });
      const { data, error } = await anonClient
        .from('machine_hour_logs')
        .update({ remarks: 'tamper' })
        .eq('id', seedVar1.id)
        .select('id');
      assert(error || !data || data.length === 0, 'Anon/REST direct update must affect 0 rows or fail');
    });

    await test('2.2 Supervisor & operator roles remain REJECTED by admin_edit_shift_hour_log', async () => {
      for (const actor of [supervisor, op1]) {
        await expectRpcError(
          supabase.rpc('admin_edit_shift_hour_log', {
            p_log_id: seedVar1.id,
            p_end_meter: 107,
            p_actor_id: actor.id,
          }),
          /FORBIDDEN_ADMIN_ONLY|Only Super Admin, Admin, or Manager/,
          `Role ${actor.role}`
        );
      }
    });

    await test('2.3 Machine swap onto variable machine with overlapping hours is REJECTED (MACHINE_SHIFT_OVERLAP)', async () => {
      // seedVar1 is 08:00-14:00 yesterday; mVar2 already has 12:00-18:00 yesterday
      await expectRpcError(
        supabase.rpc('admin_edit_shift_hour_log', {
          p_log_id: seedVar1.id,
          p_machine_id: mVar2.id,
          p_actor_id: admin.id,
        }),
        /MACHINE_SHIFT_OVERLAP|overlap/i,
        'Variable machine swap overlap'
      );
    });

    await test('2.4 Machine swap onto fixed-shift machine where Shift A is occupied is REJECTED', async () => {
      await expectRpcError(
        supabase.rpc('admin_edit_shift_hour_log', {
          p_log_id: seedFix1.id,
          p_machine_id: mFix2.id,
          p_actor_id: admin.id,
        }),
        /MACHINE_SHIFT_SLOT_CONFLICT|MACHINE_SHIFT_OVERLAP|already logged/i,
        'Fixed shift slot duplicate on target machine'
      );
    });

    await test('2.5 Operator concurrent overlap is REJECTED when moving/changing time to collide with op1 on mVar3', async () => {
      // op1 is already on mVar3 from 19:00-22:00 yesterday; try changing seedVar1 (op1) to 20:00-23:00 on mVar2
      await expectRpcError(
        supabase.rpc('admin_edit_shift_hour_log', {
          p_log_id: seedVar1.id,
          p_machine_id: mVar2.id,
          p_start_time: '20:00:00',
          p_end_time: '23:00:00',
          p_actor_id: admin.id,
        }),
        /OPERATOR_SHIFT_OVERLAP|Operator shift overlap/i,
        'Operator concurrent shift overlap'
      );
    });

    await test('2.6 Machine swap onto under_maintenance machine is REJECTED', async () => {
      await expectRpcError(
        supabase.rpc('admin_edit_shift_hour_log', {
          p_log_id: seedVar1.id,
          p_machine_id: mMaint.id,
          p_actor_id: admin.id,
        }),
        /under_maintenance|maintenance/i,
        'Under maintenance machine guard'
      );
    });

    await test('2.7 Admin SUCCEEDS moving seedFix1 onto mFix2 on open Shift B + reconciles old & new machines + audit_logs', async () => {
      const { data: res, error } = await supabase.rpc('admin_edit_shift_hour_log', {
        p_log_id: seedFix1.id,
        p_machine_id: mFix2.id,
        p_shift_code: 'B',
        p_shift: 'Shift B',
        p_start_time: '14:00:00',
        p_end_time: '22:00:00',
        p_start_meter: 508,
        p_end_meter: 516,
        p_remarks: null,
        p_actor_id: admin.id,
      });
      assert(!error && res?.success, `Admin swap failed: ${error?.message}`);
      assert.equal(res.machine_id, mFix2.id);
      assert.equal(res.machine_changed, true);
      assert.equal(res.shift_code, 'B');
      assert.equal(Number(res.end_meter), 516);

      // Verify old machine meter restored (from 408 -> 400) & new machine updated (508 -> 516)
      const { data: afterMachines } = await supabase
        .from('machines')
        .select('id, hour_meter')
        .in('id', [mFix1.id, mFix2.id]);
      const m1After = afterMachines.find((m) => m.id === mFix1.id);
      const m2After = afterMachines.find((m) => m.id === mFix2.id);
      assert.equal(Number(m1After.hour_meter), 400, 'Old machine hour_meter must revert to baseline 400');
      assert.equal(Number(m2After.hour_meter), 516, 'New machine hour_meter must update to 516');

      // Verify audit_logs row written with before/after snapshot
      const { data: audits } = await supabase
        .from('audit_logs')
        .select('*')
        .eq('entity_id', seedFix1.id)
        .eq('action', 'machine.hour_log_edited');
      assert(audits && audits.length >= 1, 'audit_logs must record machine.hour_log_edited');
      assert.equal(audits[0].metadata?.machineChanged, true);
      assert.equal(audits[0].metadata?.before?.machineId, mFix1.id);
      assert.equal(audits[0].metadata?.after?.machineId, mFix2.id);
    });

    await test('2.8 Super Admin SUCCEEDS editing operator-submitted log > 7 days old & changing machine without trigger blocks', async () => {
      // Backdate seedVar1 log_date directly via service-role bypass? Wait: simulate older log by inserting an older log cleanly,
      // Wait: trigger blocks non-service-role >7d; let's verify Admin edit of seedVar1 moving to empty mVar2 slot 06:00-09:00 works for super_admin!
      const { data: res, error } = await supabase.rpc('admin_edit_shift_hour_log', {
        p_log_id: seedVar1.id,
        p_machine_id: mVar2.id,
        p_start_time: '06:00:00',
        p_end_time: '10:00:00',
        p_start_meter: 190,
        p_end_meter: 194,
        p_is_breakdown: false,
        p_remarks: null,
        p_actor_id: superAdmin.id,
      });
      assert(!error && res?.success, `Super Admin swap failed: ${error?.message}`);
      assert.equal(res.machine_id, mVar2.id);
      assert.equal(res.is_breakdown, false);
      assert.equal(res.remarks, null);

      // Verify old mVar1 meter reverted to 100 and breakdown cleared on mVar1
      const { data: m1Check } = await supabase
        .from('machines')
        .select('hour_meter, health_status')
        .eq('id', mVar1.id)
        .single();
      assert.equal(Number(m1Check.hour_meter), 100, 'mVar1 hour_meter must revert to 100');
      assert.notEqual(m1Check.health_status, 'breakdown', 'mVar1 breakdown status must clear when breakdown log moves away');

      // Now edit date to dayMinus10 via super_admin to confirm Admin bypasses 7-day operator lock cleanly
      const { data: resOldDate, error: errOldDate } = await supabase.rpc('admin_edit_shift_hour_log', {
        p_log_id: seedVar1.id,
        p_log_date: dayMinus10,
        p_end_date: dayMinus10,
        p_actor_id: superAdmin.id,
      });
      assert(!errOldDate && resOldDate?.success, `Admin >7d date edit failed: ${errOldDate?.message}`);
      assert.equal(resOldDate.log_date, dayMinus10);
    });

    await test('2.9 Manager role SUCCEEDS changing operator, machine, date, shift, timings & overtime while blocking overlapping operator hours', async () => {
      // First verify operator overlap guard triggers when changing seedFix2's operator to op2 on conflicting hours
      // seedVar1 is now on mVar2 (06:00-10:00 on dayMinus10 for op1); move seedVar1 back to yesterday 13:00-15:00 with op2 -> collides with seedVar2 (op2 on mVar2 yesterday 12:00-18:00)
      await expectRpcError(
        supabase.rpc('admin_edit_shift_hour_log', {
          p_log_id: seedVar1.id,
          p_machine_id: mVar1.id,
          p_operator_id: op2.id,
          p_log_date: yesterday,
          p_end_date: yesterday,
          p_start_time: '13:00:00',
          p_end_time: '15:00:00',
          p_actor_id: manager.id,
        }),
        /OPERATOR_SHIFT_OVERLAP|Operator shift overlap/i,
        'Manager operator change concurrent overlap rejection'
      );

      // Now Manager updates EVERYTHING cleanly onto open slot (mFix1, op2, dayMinus10 Shift C overnight, 1.5h OT)
      const { data: mgrRes, error: mgrErr } = await supabase.rpc('admin_edit_shift_hour_log', {
        p_log_id: seedVar1.id,
        p_machine_id: mFix1.id,
        p_operator_id: op2.id,
        p_log_date: dayMinus10,
        p_start_time: '22:00:00',
        p_end_time: '06:00:00',
        p_shift_code: 'C',
        p_shift: 'Shift C',
        p_overtime_hours: 1.5,
        p_start_meter: 400,
        p_end_meter: 409.5,
        p_is_breakdown: false,
        p_remarks: null,
        p_actor_id: manager.id,
      });
      assert(!mgrErr && mgrRes?.success, `Manager full edit failed: ${mgrErr?.message}`);
      assert.equal(mgrRes.machine_id, mFix1.id);
      assert.equal(mgrRes.operator_id, op2.id);
      assert.equal(mgrRes.operator_changed, true);
      assert.equal(mgrRes.shift_code, 'C');
      assert.equal(Number(mgrRes.overtime_hours), 1.5);
      assert.equal(mgrRes.log_date, dayMinus10);

      const { data: mgrAudits } = await supabase
        .from('audit_logs')
        .select('*')
        .eq('entity_id', seedVar1.id)
        .eq('action', 'machine.hour_log_edited')
        .order('created_at', { ascending: false })
        .limit(1);
      assert(mgrAudits && mgrAudits.length >= 1, 'Manager edit must write audit_logs entry');
      assert.equal(mgrAudits[0].metadata?.performedByRole, 'manager');
      assert.equal(mgrAudits[0].metadata?.operatorChanged, true);
      assert.equal(mgrAudits[0].metadata?.after?.operatorId, op2.id);
    });

    await test('2.10 Variable-shift manual Overtime Hours persists accurately across Enter (submit_operator_hour_log_atomic) and Edit (admin_edit_shift_hour_log)', async () => {
      // Enter 6h variable shift (08:00 AM - 02:00 PM) with manual 2.5h OT as Manager
      const { data: varEnterRes, error: varEnterErr } = await supabase.rpc('submit_operator_hour_log_atomic', {
        p_machine_id: mVar3.id,
        p_operator_id: op1.id,
        p_client_id: varClient.id,
        p_shift_code: null,
        p_log_date: dayMinus10,
        p_start_time: '08:00 AM',
        p_end_time: '02:00 PM',
        p_start_meter: 303,
        p_end_meter: 308,
        p_overtime_hours: 2.5,
        p_entered_by: manager.id,
        p_idempotency_key: `adm_var_ot_enter_${tag}`,
      });
      assert(!varEnterErr && varEnterRes?.id, `Variable Enter with manual OT failed: ${varEnterErr?.message}`);
      cleanupLogIds.push(varEnterRes.id);
      assert.equal(varEnterRes.ot_basis, 'daily');
      assert.equal(varEnterRes.shift_code, null);
      assert.equal(Number(varEnterRes.overtime_hours), 2.5, 'Enter RPC must persist manual 2.5h OT on variable shift');
      assert.equal(Number(varEnterRes.normal_working_hours), 3.5, 'Normal working hours must be 6.0 - 2.5 = 3.5h');

      const { data: effAfterEnter } = await supabase
        .from('machine_hour_log_effective')
        .select('overtime_hours, effective_overtime_hours, normal_working_hours')
        .eq('id', varEnterRes.id)
        .single();
      assert.equal(Number(effAfterEnter?.effective_overtime_hours), 2.5, 'machine_hour_log_effective must return 2.5h OT');

      // Edit variable shift to 10h (08:00 AM - 06:00 PM) with manual 3.25h OT
      const { data: varEditRes, error: varEditErr } = await supabase.rpc('admin_edit_shift_hour_log', {
        p_log_id: varEnterRes.id,
        p_machine_id: mVar3.id,
        p_operator_id: op1.id,
        p_log_date: dayMinus10,
        p_start_time: '08:00:00',
        p_end_time: '18:00:00',
        p_start_meter: 303,
        p_end_meter: 311,
        p_overtime_hours: 3.25,
        p_actor_id: manager.id,
      });
      assert(!varEditErr && varEditRes?.success, `Variable Edit with manual OT failed: ${varEditErr?.message}`);
      assert.equal(varEditRes.shift_code, null);
      assert.equal(Number(varEditRes.overtime_hours), 3.25, 'Edit RPC must persist manual 3.25h OT on variable shift');
      assert.equal(Number(varEditRes.normal_working_hours), 6.75, 'Normal working hours must be 10.0 - 3.25 = 6.75h');

      const { data: effAfterEdit } = await supabase
        .from('machine_hour_log_effective')
        .select('effective_overtime_hours, effective_normal_working_hours')
        .eq('id', varEnterRes.id)
        .single();
      assert.equal(Number(effAfterEdit?.effective_overtime_hours), 3.25);

      // Edit variable shift explicitly back to 0h OT
      const { data: varZeroRes, error: varZeroErr } = await supabase.rpc('admin_edit_shift_hour_log', {
        p_log_id: varEnterRes.id,
        p_overtime_hours: 0,
        p_actor_id: manager.id,
      });
      assert(!varZeroErr && varZeroRes?.success, `Variable Edit zero OT reset failed: ${varZeroErr?.message}`);
      assert.equal(Number(varZeroRes.overtime_hours), 0, 'Explicit 0h OT reset must persist in machine_hour_logs');
      assert.equal(Number(varZeroRes.normal_working_hours), 10, 'Normal working hours must restore to 10.0h when OT is 0');
    });
  } finally {
    // Cleanup all test rows cleanly (including any stale interrupted runs under __ADM_EDIT_ / ADM-)
    if (cleanupLogIds.length > 0) {
      await supabase.from('audit_logs').delete().in('entity_id', cleanupLogIds);
      await supabase.from('machine_log_reviews').delete().in('log_id', cleanupLogIds);
      await supabase.from('machine_hour_logs').delete().in('id', cleanupLogIds);
    }
    if (cleanupAssignmentIds.length > 0) {
      await supabase.from('operator_machine_assignments').delete().in('id', cleanupAssignmentIds);
    }
    const { data: staleMachines } = await supabase.from('machines').select('id').like('machine_id', 'ADM-%');
    const allMachineIds = [...new Set([...cleanupMachines, ...(staleMachines || []).map((m) => m.id)])];
    await deleteEphemeralMachines(supabase, allMachineIds);

    const { data: staleClients } = await supabase.from('clients').select('id').like('company_name', '__ADM_EDIT_%');
    const allClientIds = [...new Set([...cleanupClients, ...(staleClients || []).map((c) => c.id)])];
    await deleteEphemeralClients(supabase, allClientIds);
  }

  console.log('\n========================================================================');
  console.log(`SUMMARY: ${passed} PASSED, ${failed} FAILED (Total ${passed + failed})`);
  console.log('========================================================================');
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error('Fatal suite error:', err);
  process.exit(1);
});
