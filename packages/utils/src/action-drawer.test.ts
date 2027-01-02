import test from 'node:test';
import assert from 'node:assert/strict';
import { splitDrawerSubtitle } from './action-drawer.ts';
import { buildShiftActionDrawerConfig } from './operations-roster.ts';
import { buildMachineActionDrawerConfig } from './machine-drawer.ts';

test('splitDrawerSubtitle returns clean non-empty tokens without middots', () => {
  assert.deepEqual(splitDrawerSubtitle('M/C-0001 · S/N: JCB3DX-2024-001'), [
    'M/C-0001',
    'S/N: JCB3DX-2024-001',
  ]);
  assert.deepEqual(splitDrawerSubtitle('EMP-0330'), ['EMP-0330']);
  assert.equal(splitDrawerSubtitle('   '), undefined);
  assert.equal(splitDrawerSubtitle(null), undefined);
});

test('buildShiftActionDrawerConfig produces universal ActionDrawerConfig for assigned & unassigned rows', () => {
  const assigned = buildShiftActionDrawerConfig(
    {
      machine_id: 'm-1',
      machine_code: 'M/C-0001',
      machine_model: 'Tata Hitachi EX200',
      machine_serial_number: 'HIT200-2022-005',
      operator_id: 'op-1',
      operator_name: 'Ramesh Kumar',
      operator_employee_id: 'EMP-0330',
      operator_phone: '9876543210',
      client_name: 'Tata Projects',
      shift_code: 'A',
      status: 'pending',
    },
    { canEnterLog: true, isAdmin: true, hasPhone: true }
  );

  assert.equal(assigned.avatar?.kind, 'initials');
  assert.equal(assigned.avatar?.initials, 'RK');
  assert.equal(assigned.title, 'Ramesh Kumar');
  assert.deepEqual(assigned.subtitleParts, ['EMP-0330']);
  assert.equal(assigned.badge?.label, 'Pending');
  assert.equal(assigned.metadata?.topRow?.[0].label, 'Shift');
  assert.equal(assigned.metadata?.topRow?.[1].label, 'Client');
  assert.equal(assigned.metadata?.bottomRow?.label, 'Equipment');
  assert.equal(assigned.sections.length, 1);
  assert.equal(assigned.sections[0]?.title, 'Contact Operator');
  assert.deepEqual(
    assigned.sections[0]?.items.map((i) => i.id),
    ['call', 'whatsapp']
  );
  assert.equal(assigned.primaryAction?.label, 'Enter Shift');

  const unassigned = buildShiftActionDrawerConfig(
    {
      machine_id: 'm-2',
      machine_model: 'CAT 320D2',
      operator_id: null,
      status: 'unassigned',
      machine_health_status: 'breakdown',
    },
    { canEnterLog: true, isAdmin: false }
  );

  assert.equal(unassigned.avatar?.kind, 'icon');
  assert.equal(unassigned.avatar?.icon, 'alert-circle');
  assert.equal(unassigned.badge?.label, 'Breakdown');
  assert.equal(unassigned.subtitleParts, undefined);
  assert.equal(unassigned.sections.length, 0);
  assert.equal(unassigned.primaryAction?.label, 'Activate & Assign');
  assert.equal(unassigned.primaryAction?.icon, 'wrench');
});

test('buildMachineActionDrawerConfig maps all 9 feedback items consistently across card types', () => {
  const breakdown = buildMachineActionDrawerConfig(
    {
      id: 'uuid-1',
      machine_id: 'M/C-0001',
      model: '3DX Super',
      serial_number: 'JCB3DX-2024-001',
      status: 'rented',
      health_status: 'breakdown',
      hour_meter: 2903.22,
      client: { company_name: 'Variable Client' },
      operators: [{ id: 'op-1', full_name: 'Vaibhav Chauhan' }],
      supervisors: [{ id: 'sup-1', full_name: 'Vikram Singh' }],
    },
    {
      canEditSpecs: true,
      canAssignSupervisor: true,
      canAssignOperator: true,
      canAssignClient: true,
      canViewAudit: true,
      canDelete: true,
      hasEditHandler: true,
      hasAssignSupervisorHandler: true,
      hasAssignOperatorHandler: true,
      hasAssignClientHandler: true,
      hasLogsHandler: true,
      hasAuditHandler: true,
      hasDeleteHandler: true,
    }
  );

  // Clean header: no avatar icon, ID chip + Breakdown + Rented badges, inline Model + Serial
  assert.equal(breakdown.avatar, null);
  assert.equal(breakdown.eyebrow, 'M/C-0001');
  assert.deepEqual(
    breakdown.badges?.map((b) => b.label),
    ['Breakdown', 'Rented']
  );
  assert.equal(breakdown.title, '3DX Super');
  assert.deepEqual(breakdown.subtitleParts, ['S/N: JCB3DX-2024-001']);
  assert.equal(breakdown.titleInlineSubtitle, true);
  // Status alert banner removed
  assert.equal(breakdown.banner, null);
  // Metadata: SUPERVISOR (left, vertical list) | OPERATOR (right, vertical list) | CLIENT
  assert.deepEqual(breakdown.metadata?.topRow, [
    { label: 'Supervisor', value: 'Vikram Singh', values: ['Vikram Singh'] },
    { label: 'Operator', value: 'Vaibhav Chauhan', values: ['Vaibhav Chauhan'] },
  ]);
  assert.deepEqual(breakdown.metadata?.bottomRow, {
    label: 'Client',
    value: 'Variable Client',
  });
  // Balanced 2x2 MANAGE MACHINE grid: Assign Supervisor | Assign Operator / Change Client | Update Machine
  assert.deepEqual(
    breakdown.sections.map((s) => s.id),
    ['records', 'manage']
  );
  assert.deepEqual(
    breakdown.sections[1]?.items.map((i) => i.label),
    ['Assign Supervisor', 'Assign Operator', 'Change Client', 'Update Machine']
  );
  // Delete Machine & Cancel at bottom as separate rows
  assert.equal(breakdown.primaryAction, null);
  assert.equal(breakdown.secondaryAction?.id, 'delete_machine');
  assert.equal(breakdown.secondaryAction?.label, 'Delete Machine');
  assert.equal(breakdown.cancelLabel, 'Cancel');

  // Multiple supervisors & operators dedupe case-insensitively into vertical `values`
  const multiAssigned = buildMachineActionDrawerConfig(
    {
      id: 'uuid-multi',
      machine_id: 'M/C-0009',
      model: 'EX200',
      serial_number: 'EX-009',
      status: 'rented',
      health_status: 'active',
      supervisors: [
        { id: 's1', full_name: 'Vikram Singh' },
        { id: 's2', full_name: 'svb' },
        { id: 's3', full_name: 'vikram singh' },
      ],
      operators: [
        { id: 'o1', full_name: 'Ramesh Kumar' },
        { id: 'o2', full_name: 'Amit Verma' },
        { id: 'o3', full_name: 'Suresh Patel' },
      ],
    },
    { hasLogsHandler: true }
  );
  assert.deepEqual(multiAssigned.metadata?.topRow, [
    { label: 'Supervisor', value: 'Vikram Singh, svb', values: ['Vikram Singh', 'svb'] },
    {
      label: 'Operator',
      value: 'Ramesh Kumar, Amit Verma, Suresh Patel',
      values: ['Ramesh Kumar', 'Amit Verma', 'Suresh Patel'],
    },
  ]);

  // Unassigned operator & supervisor show em-dash placeholders with no vertical list
  const unassignedAvail = buildMachineActionDrawerConfig(
    {
      id: 'uuid-2',
      machine_id: 'M/C-0002',
      model: 'CAT 320D2',
      serial_number: 'CAT-002',
      status: 'available',
      health_status: 'active',
      client: null,
    },
    {
      canEditSpecs: true,
      canAssignClient: true,
      hasEditHandler: true,
      hasAssignClientHandler: true,
      hasLogsHandler: true,
      hasAuditHandler: true,
      canViewAudit: true,
    }
  );
  assert.deepEqual(
    unassignedAvail.badges?.map((b) => b.label),
    ['Active', 'Available']
  );
  assert.deepEqual(unassignedAvail.metadata?.topRow, [
    { label: 'Supervisor', value: '—', values: undefined },
    { label: 'Operator', value: '—', values: undefined },
  ]);
  assert.equal(unassignedAvail.metadata?.bottomRow?.value, 'Available in Yard');
  assert.deepEqual(
    unassignedAvail.sections[1]?.items.map((i) => i.label),
    ['Assign Client', 'Update Machine']
  );
});

test('buildShiftActionDrawerConfig exposes Add Another Shift and Review Flagged HMR for entered rows', () => {
  const enteredFlagged = buildShiftActionDrawerConfig(
    {
      machine_id: 'm-1',
      machine_code: 'M/C-0001',
      operator_id: 'op-1',
      operator_name: 'Ramesh Kumar',
      shift_code: 'A',
      status: 'entered',
      log_id: 'log-1',
      is_flagged_for_review: true,
      review_status: 'flagged',
      review_reasons: ['hmr_continuity_gap'],
    },
    { canEnterLog: true, canEditEntry: true, hasPhone: false }
  );

  assert.equal(enteredFlagged.primaryAction?.label, 'Edit Entry');
  const shiftSection = enteredFlagged.sections.find((s) => s.id === 'shift_actions');
  assert.ok(shiftSection);
  assert.deepEqual(
    shiftSection.items.map((i) => i.id),
    ['add_shift', 'review_log']
  );

  const supervisorFlagged = buildShiftActionDrawerConfig(
    {
      machine_id: 'm-1',
      machine_code: 'M/C-0001',
      operator_id: 'op-1',
      operator_name: 'Ramesh Kumar',
      shift_code: 'A',
      status: 'entered',
      log_id: 'log-1',
      is_flagged_for_review: true,
      review_status: 'flagged',
    },
    { canEnterLog: true, canEditEntry: false, isAdmin: false }
  );
  const supShiftSection = supervisorFlagged.sections.find((s) => s.id === 'shift_actions');
  assert.deepEqual(
    supShiftSection?.items.map((i) => i.id),
    ['review_log']
  );
});
