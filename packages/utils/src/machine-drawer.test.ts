import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMachineDrawerViewModel,
  normalizeMachineHealthKey,
  normalizeMachineRentalKey,
  type MachineDrawerMachineInput,
  type MachineDrawerOptions,
} from './machine-drawer.ts';

const baseMachine = (
  overrides: Partial<MachineDrawerMachineInput> = {}
): MachineDrawerMachineInput => ({
  id: 'uuid-1',
  machine_id: 'M/C-0001',
  model: 'Tata Hitachi EX200',
  serial_number: 'HIT200-2022-005',
  status: 'rented',
  health_status: 'active',
  hour_meter: 1245.5,
  client: { company_name: 'Tata Projects Limited', code: 'TPL' },
  ...overrides,
});

const adminOptions: MachineDrawerOptions = {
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
  hasDetailsHandler: true,
  hasDeleteHandler: true,
};

test('normalizeMachineHealthKey & normalizeMachineRentalKey normalize safely', () => {
  assert.equal(normalizeMachineHealthKey('breakdown'), 'breakdown');
  assert.equal(normalizeMachineHealthKey('under-maintenance'), 'under_maintenance');
  assert.equal(normalizeMachineHealthKey('Maintenance'), 'under_maintenance');
  assert.equal(normalizeMachineHealthKey('SPARE'), 'spare');
  assert.equal(normalizeMachineHealthKey(null), 'active');
  assert.equal(normalizeMachineHealthKey('unknown'), 'active');

  assert.equal(normalizeMachineRentalKey('rented'), 'rented');
  assert.equal(normalizeMachineRentalKey('RENTED'), 'rented');
  assert.equal(normalizeMachineRentalKey('available'), 'available');
  assert.equal(normalizeMachineRentalKey(null), 'available');
});

test('Active + Rented admin card promotes Assign Operator and keeps zero duplicate actions', () => {
  const vm = buildMachineDrawerViewModel(baseMachine(), adminOptions);
  assert.equal(vm.title, 'Tata Hitachi EX200');
  assert.equal(vm.subtitle, 'M/C-0001 · S/N: HIT200-2022-005');
  assert.equal(vm.badgeLabel, 'Rented');
  assert.equal(vm.badgeVariant, 'info');
  assert.equal(vm.secondaryMetaLabel, 'HEALTH');
  assert.equal(vm.secondaryMetaValue, 'Active');
  assert.equal(vm.clientLabel, 'CLIENT');
  assert.equal(vm.clientValue, 'Tata Projects Limited');
  assert.equal(vm.statusBanner, null);
  assert.deepEqual(
    vm.quickActions.map((a) => a.kind),
    ['view_logs', 'view_audit']
  );
  assert.deepEqual(vm.primaryAction, {
    kind: 'assign_operator',
    label: 'Assign Operator',
    tone: 'primary',
  });
  assert.deepEqual(
    vm.manageActions.map((a) => a.kind),
    ['edit_machine', 'assign_supervisor', 'change_client']
  );
  assert.equal(vm.deleteAction?.kind, 'delete_machine');
});

test('Active + Available admin card promotes Assign Client and shows Available in Yard', () => {
  const vm = buildMachineDrawerViewModel(
    baseMachine({ status: 'available', client: null, customer_name: null }),
    adminOptions
  );
  assert.equal(vm.badgeLabel, 'Available');
  assert.equal(vm.badgeVariant, 'neutral');
  assert.equal(vm.clientValue, 'Available in Yard');
  assert.equal(vm.statusBanner, null);
  assert.deepEqual(vm.primaryAction, {
    kind: 'assign_client',
    label: 'Assign Client',
    tone: 'primary',
  });
  assert.deepEqual(
    vm.manageActions.map((a) => a.kind),
    ['edit_machine', 'assign_supervisor', 'assign_operator']
  );
});

test('Breakdown (Rented & Available) promotes Update Status with error banner', () => {
  const rentedBd = buildMachineDrawerViewModel(
    baseMachine({ health_status: 'breakdown', status: 'rented' }),
    adminOptions
  );
  assert.equal(rentedBd.badgeLabel, 'Breakdown');
  assert.equal(rentedBd.badgeVariant, 'error');
  assert.equal(rentedBd.secondaryMetaLabel, 'RENTAL');
  assert.equal(rentedBd.secondaryMetaValue, 'Rented');
  assert.equal(rentedBd.statusBanner?.tone, 'error');
  assert.equal(rentedBd.statusBanner?.text, 'Breakdown reported at client site');
  assert.equal(rentedBd.primaryAction?.label, 'Update Status');
  assert.equal(rentedBd.primaryAction?.kind, 'edit_machine');
  assert.deepEqual(
    rentedBd.manageActions.map((a) => a.kind),
    ['assign_supervisor', 'assign_operator', 'change_client']
  );

  const availBd = buildMachineDrawerViewModel(
    baseMachine({ health_status: 'breakdown', status: 'available', client: null }),
    adminOptions
  );
  assert.equal(availBd.statusBanner?.text, 'Breakdown — machine out of service');
  assert.equal(availBd.secondaryMetaValue, 'Available');
  assert.deepEqual(
    availBd.manageActions.map((a) => a.kind),
    ['assign_supervisor', 'assign_operator', 'assign_client']
  );
});

test('Under Maintenance promotes Update Status with warning banner and respects supervisor update handler', () => {
  const supVm = buildMachineDrawerViewModel(
    baseMachine({ health_status: 'under_maintenance', status: 'rented' }),
    {
      canEditSpecs: false,
      canUpdateStatus: true,
      canAssignSupervisor: false,
      canAssignOperator: true,
      canAssignClient: true,
      canViewAudit: true,
      canDelete: false,
      hasUpdateStatusHandler: true,
      hasAssignOperatorHandler: true,
      hasAssignClientHandler: true,
      hasLogsHandler: true,
      hasAuditHandler: true,
    }
  );
  assert.equal(supVm.badgeLabel, 'Maintenance');
  assert.equal(supVm.badgeVariant, 'warning');
  assert.equal(supVm.statusBanner?.tone, 'warning');
  assert.deepEqual(supVm.primaryAction, {
    kind: 'update_status',
    label: 'Update Status',
    tone: 'primary',
  });
  assert.deepEqual(
    supVm.manageActions.map((a) => a.kind),
    ['assign_operator', 'change_client']
  );
  assert.equal(supVm.deleteAction, null);
});

test('Spare cards promote Deploy to Client when available and Assign Operator when rented', () => {
  const spareAvail = buildMachineDrawerViewModel(
    baseMachine({ health_status: 'spare', status: 'available', client: null }),
    adminOptions
  );
  assert.equal(spareAvail.badgeLabel, 'Spare');
  assert.equal(spareAvail.badgeVariant, 'spare');
  assert.equal(spareAvail.statusBanner?.tone, 'info');
  assert.deepEqual(spareAvail.primaryAction, {
    kind: 'assign_client',
    label: 'Deploy to Client',
    tone: 'primary',
  });
  assert.deepEqual(
    spareAvail.manageActions.map((a) => a.kind),
    ['edit_machine', 'assign_supervisor', 'assign_operator']
  );

  const spareRented = buildMachineDrawerViewModel(
    baseMachine({ health_status: 'spare', status: 'rented' }),
    adminOptions
  );
  assert.equal(spareRented.badgeLabel, 'Spare');
  assert.deepEqual(spareRented.primaryAction, {
    kind: 'assign_operator',
    label: 'Assign Operator',
    tone: 'primary',
  });
  assert.deepEqual(
    spareRented.manageActions.map((a) => a.kind),
    ['edit_machine', 'assign_supervisor', 'change_client']
  );
});

test('Operator view restricts drawer to Log Entry, Running Logs, and View Details only', () => {
  const opVm = buildMachineDrawerViewModel(
    baseMachine({ worksite_name: 'L&T Metro Site' }),
    {
      isOperatorView: true,
      canEditSpecs: true, // even if mistakenly passed, operator view strips management actions
      canDelete: true,
      canAssignOperator: true,
      canViewAudit: true,
      canLogEntry: true,
      hasLogEntryHandler: true,
      hasLogsHandler: true,
      hasDetailsHandler: true,
      hasEditHandler: true,
      hasDeleteHandler: true,
    }
  );
  assert.equal(opVm.clientLabel, 'WORKSITE');
  assert.equal(opVm.clientValue, 'L&T Metro Site');
  assert.deepEqual(
    opVm.quickActions.map((a) => a.kind),
    ['view_logs', 'view_details']
  );
  assert.deepEqual(opVm.primaryAction, {
    kind: 'log_entry',
    label: 'Log Entry',
    tone: 'primary',
  });
  assert.deepEqual(opVm.manageActions, []);
  assert.equal(opVm.deleteAction, null);
});

test('Avoids duplicate serial prefix and omits actions lacking handlers', () => {
  const minimalVm = buildMachineDrawerViewModel(
    baseMachine({
      model: null,
      serial_number: 'S/N: ABC-123',
      hour_meter: null,
    }),
    {
      hasLogsHandler: true,
      hasDetailsHandler: true,
    }
  );
  assert.equal(minimalVm.title, 'M/C-0001');
  assert.equal(minimalVm.subtitle, 'S/N: ABC-123');
  assert.equal(minimalVm.hmrValue, '0 hrs');
  assert.equal(minimalVm.primaryAction, null);
  assert.deepEqual(minimalVm.manageActions, []);
  assert.equal(minimalVm.deleteAction, null);
  assert.deepEqual(
    minimalVm.quickActions.map((a) => a.kind),
    ['view_logs', 'view_details']
  );
});
