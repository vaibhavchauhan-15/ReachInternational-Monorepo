import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isUuidString,
  collectAuditEnrichmentIds,
  getAuditActionLabel,
  resolveAuditMachineDisplay,
  buildAuditModificationSummary,
  buildAuditDetailViewModel,
  formatAuditDetailPlainText,
} from './audit-format.ts';

test('isUuidString accurately identifies UUIDs vs readable codes', () => {
  assert.equal(isUuidString('8024e53d-4b46-4fee-b002-c8a58a25f7ef'), true);
  assert.equal(isUuidString('M/C-0004'), false);
  assert.equal(isUuidString('VOL210-2023-004'), false);
  assert.equal(isUuidString(null), false);
});

test('machine.hour_logged formats readable summary, machine display, and hides raw IDs/noise', () => {
  const log = {
    id: '3af134f9-3f00-427e-891a-243d10d532a3',
    action: 'machine.hour_logged',
    entity_type: 'machine',
    entity_id: '8024e53d-4b46-4fee-b002-c8a58a25f7ef',
    entity_name: null,
    actor_name: 'Deepak Patel',
    actor_role: 'operator',
    created_at: '2026-12-28T08:23:20.540167Z',
    metadata: {
      logId: '2400cb5e-52cf-47eb-8667-8f2c9a7863ee',
      endTime: '06:00:00',
      otBasis: 'daily',
      endMeter: 2147,
      condition: 'good',
      enteredBy: '09e5a215-d147-48a0-95ab-76437dc83a43',
      isStandby: false,
      shiftCode: null,
      startTime: '22:00:00',
      startMeter: 2141,
      entrySource: 'operator',
      assignmentId: null,
      runningHours: 6,
      overtimeHours: 0,
      standbyReason: null,
      idempotencyKey: 'test_unassigned_2026-12-24_C_1798446201463',
      clientShiftType: 'variable',
      clientMachineType: 'variable',
      isAssistedOverride: true,
      normalWorkingHours: 8,
    },
    machine_info: {
      id: '8024e53d-4b46-4fee-b002-c8a58a25f7ef',
      machine_id: 'M/C-0004',
      machine_name: 'Volvo EC210D Crawler',
      model: 'Volvo EC210D',
      serial_number: 'VOL210-2023-004',
      manufacturer: 'Volvo CE',
    },
  };

  assert.equal(getAuditActionLabel(log.action), 'Machine Hour Logged');

  const machine = resolveAuditMachineDisplay(log);
  assert.equal(machine.model, 'Volvo EC210D');
  assert.equal(machine.serialNumber, 'VOL210-2023-004');
  assert.equal(machine.machineId, 'M/C-0004');
  assert.equal(machine.inlineLabel, 'Volvo EC210D • SN: VOL210-2023-004 • M/C-0004');

  const summary = buildAuditModificationSummary(log);
  assert.equal(summary, 'Meter 2,141 → 2,147 (6 hrs) • 10:00 PM–6:00 AM • Condition: Good • Assisted entry');
  assert.equal(summary.includes('8024e53d'), false);

  const vm = buildAuditDetailViewModel(log);
  assert.equal(vm.title, 'Machine Hour Logged');
  assert.equal(vm.summary, summary);
  assert.equal(vm.target?.machine?.model, 'Volvo EC210D');
  assert.equal(vm.target?.machine?.serialNumber, 'VOL210-2023-004');
  assert.equal(vm.target?.machine?.machineId, 'M/C-0004');

  const keys = vm.details.map((d) => d.key);
  assert.equal(keys.includes('logId'), false);
  assert.equal(keys.includes('enteredBy'), false);
  assert.equal(keys.includes('idempotencyKey'), false);
  assert.equal(keys.includes('assignmentId'), false);
  assert.equal(keys.includes('otBasis'), false);
  assert.equal(keys.includes('clientShiftType'), false);
  assert.equal(keys.includes('clientMachineType'), false);
  assert.equal(keys.includes('isStandby'), false);
  assert.equal(keys.includes('shift_timing'), true);
  assert.equal(vm.details.find((d) => d.key === 'shift_timing')?.value, '10:00 PM – 6:00 AM');

  const plain = formatAuditDetailPlainText(vm);
  assert.equal(plain.includes('8024e53d'), false);
  assert.equal(plain.includes('2400cb5e'), false);
  assert.equal(plain.includes('3af134f9'), false);
  assert.equal(plain.includes('VOL210-2023-004'), true);
});

test('never leaks raw entity UUID when machine_info is missing', () => {
  const log = {
    action: 'machine.updated',
    entity_type: 'machine',
    entity_id: '8024e53d-4b46-4fee-b002-c8a58a25f7ef',
    entity_name: null,
    metadata: {},
  };
  const summary = buildAuditModificationSummary(log);
  assert.equal(summary.includes('8024e53d'), false);
  assert.equal(summary, 'Machine Updated');
});

test('machine.info_updated filters out type-only noise like 2024 vs "2024"', () => {
  const log = {
    action: 'machine.info_updated',
    entity_type: 'machine',
    entity_id: '8d0011dd-150e-4f71-b166-a8eb9e460480',
    metadata: {
      changes: {
        year_of_mfg: { deleted: false, updated: '2024', previous: 2024 },
        health_status: { deleted: false, updated: 'breakdown', previous: 'active' },
      },
      model: '3DX Super',
      serial_number: 'JCB3DX-2024-001',
    },
    before_state: {
      id: '8d0011dd-150e-4f71-b166-a8eb9e460480',
      model: '3DX Super',
      machine_id: 'M/C-0001',
      year_of_mfg: 2024,
      health_status: 'active',
      serial_number: 'JCB3DX-2024-001',
    },
    after_state: {
      model: '3DX Super',
      updated_at: '2026-12-08T11:54:29.838Z',
      year_of_mfg: '2024',
      health_status: 'breakdown',
      serial_number: 'JCB3DX-2024-001',
    },
  };

  const vm = buildAuditDetailViewModel(log);
  assert.equal(vm.changes.length, 1);
  assert.equal(vm.changes[0].label, 'Health Status');
  assert.equal(vm.changes[0].before, 'Active');
  assert.equal(vm.changes[0].after, 'Breakdown');
  assert.equal(vm.summary, 'Health Status: Active → Breakdown');
});

test('collectAuditEnrichmentIds collects machine, client, site, and user UUIDs', () => {
  const ids = collectAuditEnrichmentIds([
    {
      action: 'machine.hour_logged',
      entity_type: 'machine',
      entity_id: '8024e53d-4b46-4fee-b002-c8a58a25f7ef',
      metadata: {
        enteredBy: '09e5a215-d147-48a0-95ab-76437dc83a43',
        site_id: '67176525-85a9-4f38-b092-c6c3085cf203',
        client_id: '1114121d-71ae-4b51-a2b0-1a1553e2ce9d',
      },
    },
  ]);

  assert.deepEqual(ids.machineIds, ['8024e53d-4b46-4fee-b002-c8a58a25f7ef']);
  assert.deepEqual(ids.userIds, ['09e5a215-d147-48a0-95ab-76437dc83a43']);
  assert.deepEqual(ids.siteIds, ['67176525-85a9-4f38-b092-c6c3085cf203']);
  assert.deepEqual(ids.clientIds, ['1114121d-71ae-4b51-a2b0-1a1553e2ce9d']);
});
