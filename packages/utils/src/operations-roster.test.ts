// packages/utils/src/operations-roster.test.ts
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  OPERATIONS_STATUS_ORDER,
  OPERATIONS_ROSTER_UNKNOWN_DATE,
  TODAY_SHIFT_KPI_STATUS_VALUES,
  TODAY_SHIFT_KPI_LABELS,
  TODAY_SHIFT_KPI_METRICS,
  EMPTY_TODAY_SHIFT_SUMMARY,
  MONITOR_OPERATOR_NAME_MAX_LENGTH,
  truncateOperatorName,
  formatDrawerShiftLabel,
  buildShiftDrawerViewModel,
  resolveNextMonitorStatus,
  toTodayShiftSummary,
  isRosterRowBreakdown,
  isRosterRowMaintenance,
  getEffectiveOperationsStatus,
  normalizeRosterSearchQuery,
  matchesSearch,
  normalizeRoster,
  dedupeRoster,
  filterRoster,
  sortRoster,
  summarizeRoster,
  groupRosterByMachine,
  groupRosterByDate,
  type OperationsRosterRow,
} from './operations-roster.ts';

type RosterTestRow = OperationsRosterRow & { extra_note?: string };

function makeRow(overrides: Partial<RosterTestRow> = {}): RosterTestRow {
  return {
    machine_id: 'm-1',
    machine_code: 'MC-001',
    machine_serial_number: 'SN-001',
    machine_model: 'Model X',
    client_id: 'c-1',
    client_code: 'CL-001',
    client_name: 'Acme Corp',
    client_city: 'Pune',
    site_name: 'Site A',
    operator_id: 'op-1',
    operator_name: 'Ravi Sharma',
    operator_phone: '9876543210',
    operator_employee_id: 'EMP-001',
    shift_code: 'S1',
    shift_start: '06:00',
    shift_end: '14:00',
    status: 'entered',
    log_id: 'log-1',
    log_date: '2026-02-10',
    created_at: '2026-02-10T06:05:00.000Z',
    current_meter: 1008,
    start_meter: 1000,
    end_meter: 1008,
    running_hours: 8,
    remarks: 'Smooth run',
    machine_status: 'active',
    machine_health_status: 'active',
    client_shift_type: 'fixed',
    extra_note: 'kept',
    ...overrides,
  };
}

// ─── Status vocabulary ───────────────────────────────────────────────────────

test('OPERATIONS_STATUS_ORDER matches the database status vocabulary', () => {
  assert.deepEqual(
    [...OPERATIONS_STATUS_ORDER],
    ['pending', 'entered', 'unassigned', 'breakdown', 'maintenance']
  );
});

// ─── Search normalization ────────────────────────────────────────────────────

test('normalizeRosterSearchQuery trims, lowercases, and strips diacritics', () => {
  assert.equal(normalizeRosterSearchQuery('  JOSÉ   Álvarez  '), 'jose alvarez');
  assert.equal(normalizeRosterSearchQuery('\tRavi\nSharma\t'), 'ravi sharma');
  assert.equal(normalizeRosterSearchQuery(null), '');
  assert.equal(normalizeRosterSearchQuery(undefined), '');
  assert.equal(normalizeRosterSearchQuery('   '), '');
});

test('matchesSearch matches the machine_id field', () => {
  assert.equal(matchesSearch(makeRow(), 'm-1'), true);
});

test('matchesSearch matches the serial field', () => {
  assert.equal(matchesSearch(makeRow(), normalizeRosterSearchQuery('sn-001')), true);
});

test('matchesSearch matches the model field', () => {
  assert.equal(matchesSearch(makeRow(), 'model x'), true);
});

test('matchesSearch matches the location fields (site, location, city)', () => {
  assert.equal(matchesSearch(makeRow(), 'site a'), true);
  assert.equal(matchesSearch(makeRow(), 'pune'), true);
  assert.equal(matchesSearch(makeRow({ site_name: null, location: 'Mumbai Yard' }), 'mumbai'), true);
});

test('matchesSearch matches the remarks field', () => {
  assert.equal(matchesSearch(makeRow(), 'smooth run'), true);
});

test('matchesSearch matches operator name, phone, and employee id', () => {
  assert.equal(matchesSearch(makeRow(), 'ravi'), true);
  assert.equal(matchesSearch(makeRow(), '9876543210'), true);
  assert.equal(matchesSearch(makeRow(), 'emp-001'), true);
});

test('matchesSearch matches client name and code', () => {
  assert.equal(matchesSearch(makeRow(), 'acme'), true);
  assert.equal(matchesSearch(makeRow(), 'cl-001'), true);
});

test('matchesSearch is diacritic-insensitive', () => {
  assert.equal(matchesSearch(makeRow({ operator_name: 'José Álvarez' }), 'jose alvarez'), true);
  assert.equal(
    matchesSearch(makeRow({ client_city: 'Bogotá' }), normalizeRosterSearchQuery('BOGOTA')),
    true
  );
});

test('matchesSearch returns false when no field matches and true for an empty query', () => {
  assert.equal(matchesSearch(makeRow(), 'zzz-not-present'), false);
  assert.equal(matchesSearch(makeRow(), ''), true);
  assert.equal(matchesSearch(makeRow(), null), true);
});

// ─── Status / client / machine / shift filters ───────────────────────────────

const mixedRows: RosterTestRow[] = [
  makeRow({ machine_id: 'm-1', log_id: 'log-1', status: 'entered' }),
  makeRow({
    machine_id: 'm-2',
    machine_code: 'MC-002',
    log_id: null,
    status: 'pending',
    operator_id: 'op-2',
    operator_name: 'Neha',
  }),
  makeRow({
    machine_id: 'm-3',
    machine_code: 'MC-003',
    log_id: null,
    status: 'unassigned',
    operator_id: null,
    operator_name: null,
    client_id: null,
    client_name: null,
  }),
  makeRow({ machine_id: 'm-4', machine_code: 'MC-004', machine_health_status: 'breakdown' }),
  makeRow({
    machine_id: 'm-5',
    machine_code: 'MC-005',
    machine_status: 'under_maintenance',
    machine_health_status: 'active',
  }),
];

test('filterRoster filters by every canonical status', () => {
  assert.deepEqual(filterRoster(mixedRows, { status: 'all' }).map((r) => r.machine_id), [
    'm-1',
    'm-2',
    'm-3',
    'm-4',
    'm-5',
  ]);
  assert.deepEqual(filterRoster(mixedRows, { status: 'pending' }).map((r) => r.machine_id), ['m-2']);
  assert.deepEqual(filterRoster(mixedRows, { status: 'entered' }).map((r) => r.machine_id), [
    'm-1',
    'm-4',
    'm-5',
  ]);
  assert.deepEqual(filterRoster(mixedRows, { status: 'unassigned' }).map((r) => r.machine_id), [
    'm-3',
  ]);
  assert.deepEqual(filterRoster(mixedRows, { status: 'breakdown' }).map((r) => r.machine_id), [
    'm-4',
  ]);
  assert.deepEqual(filterRoster(mixedRows, { status: 'maintenance' }).map((r) => r.machine_id), [
    'm-5',
  ]);
});

test('filterRoster filters by client id, name selector, and unassigned selector', () => {
  const rows = [
    makeRow({ machine_id: 'm-1', client_id: 'c-1', client_name: 'Acme Corp' }),
    makeRow({ machine_id: 'm-2', client_id: 'c-2', client_name: 'Beta Ltd' }),
    makeRow({ machine_id: 'm-3', client_id: null, client_name: 'Available / Unassigned' }),
  ];
  assert.deepEqual(filterRoster(rows, { clientId: 'c-2' }).map((r) => r.machine_id), ['m-2']);
  assert.deepEqual(filterRoster(rows, { clientId: 'name:Beta Ltd' }).map((r) => r.machine_id), [
    'm-2',
  ]);
  assert.deepEqual(filterRoster(rows, { clientId: 'unassigned' }).map((r) => r.machine_id), [
    'm-3',
  ]);
  assert.equal(filterRoster(rows, { clientId: 'all' }).length, 3);
});

test('filterRoster filters by machine uuid or display code', () => {
  assert.deepEqual(filterRoster(mixedRows, { machineId: 'm-3' }).map((r) => r.machine_id), [
    'm-3',
  ]);
  assert.deepEqual(filterRoster(mixedRows, { machineId: 'MC-004' }).map((r) => r.machine_id), [
    'm-4',
  ]);
});

test('filterRoster filters by shift code and VARIABLE shifts', () => {
  const rows = [
    makeRow({ machine_id: 'm-1', shift_code: 'S1' }),
    makeRow({ machine_id: 'm-2', shift_code: 'S2' }),
    makeRow({ machine_id: 'm-3', shift_code: null, client_shift_type: 'variable' }),
  ];
  assert.deepEqual(filterRoster(rows, { shift: 'S2' }).map((r) => r.machine_id), ['m-2']);
  assert.deepEqual(filterRoster(rows, { shift: 'shift s2' }).map((r) => r.machine_id), ['m-2']);
  assert.deepEqual(filterRoster(rows, { shift: 'VARIABLE' }).map((r) => r.machine_id), ['m-3']);
  assert.equal(filterRoster(rows, { shift: 'all' }).length, 3);
});

test('filterRoster searches across fields and combines filters', () => {
  const rows = [
    makeRow({ machine_id: 'm-1', operator_name: 'Ravi Sharma', shift_code: 'S1' }),
    makeRow({ machine_id: 'm-2', operator_name: 'Neha Patil', shift_code: 'S1' }),
    makeRow({ machine_id: 'm-3', operator_name: 'Neha Patil', shift_code: 'S2' }),
  ];
  assert.deepEqual(filterRoster(rows, { query: 'neha' }).map((r) => r.machine_id), ['m-2', 'm-3']);
  assert.deepEqual(filterRoster(rows, { query: 'neha', shift: 'S1' }).map((r) => r.machine_id), [
    'm-2',
  ]);
});

test('filterRoster never mutates the input array', () => {
  const rows = mixedRows;
  const snapshot = rows.map((r) => r.machine_id);
  filterRoster(rows, { status: 'pending', query: 'neha' });
  assert.deepEqual(rows.map((r) => r.machine_id), snapshot);
});

// ─── normalizeRoster ─────────────────────────────────────────────────────────

test('normalizeRoster trims, derives status, and flattens nested relations', () => {
  const rows = [
    makeRow({
      machine_id: '  m-9  ',
      machine_code: null,
      machine_serial_number: null,
      machine_model: null,
      client_id: null,
      client_name: null,
      client_code: null,
      client_city: null,
      operator_name: null,
      operator_phone: null,
      operator_employee_id: null,
      status: null,
      machine_health_status: null,
      log_id: null,
      shift_code: '  shift s2  ',
      machine: {
        machine_id: 'MC-009',
        serial_number: 'SN-009',
        model: 'Model Z',
        health_status: 'Under-Maintenance',
      },
      client: {
        client_name: 'Gamma Ltd',
        code: 'CL-009',
        city: 'Nashik',
        shift_type: 'fixed',
      },
      operator: { full_name: 'Asha Rao', phone: '9000000000', employee_id: 'EMP-009' },
    }),
  ];

  const [normalized] = normalizeRoster(rows);
  assert.equal(normalized.machine_id, 'm-9');
  assert.equal(normalized.machine_code, 'MC-009');
  assert.equal(normalized.machine_serial_number, 'SN-009');
  assert.equal(normalized.machine_model, 'Model Z');
  assert.equal(normalized.client_name, 'Gamma Ltd');
  assert.equal(normalized.client_code, 'CL-009');
  assert.equal(normalized.client_city, 'Nashik');
  assert.equal(normalized.operator_name, 'Asha Rao');
  assert.equal(normalized.operator_phone, '9000000000');
  assert.equal(normalized.operator_employee_id, 'EMP-009');
  assert.equal(normalized.shift_code, 'S2');
  assert.equal(normalized.status, 'pending');
  assert.equal(normalized.machine_health_status, 'under_maintenance');
});

test('normalizeRoster drops rows without a machine id and keeps extra fields', () => {
  const rows = [makeRow(), makeRow({ machine_id: '   ' })];
  const normalized = normalizeRoster(rows);
  assert.equal(normalized.length, 1);
  assert.equal(normalized[0]!.extra_note, 'kept');
});

test('normalizeRoster clears the shift code for variable-shift clients', () => {
  const [normalized] = normalizeRoster([
    makeRow({ shift_code: 'S1', client_shift_type: 'variable' }),
  ]);
  assert.equal(normalized!.shift_code, null);
});

test('normalizeRoster coerces numeric strings and keeps the input intact', () => {
  const rows = [
    makeRow({
      running_hours: '7.5' as unknown as number,
      start_meter: '100' as unknown as number,
      end_meter: '107.5' as unknown as number,
    }),
  ];
  const originalRunning = rows[0]!.running_hours;
  const normalized = normalizeRoster(rows);
  assert.equal(normalized[0]!.running_hours, 7.5);
  assert.equal(normalized[0]!.start_meter, 100);
  assert.equal(normalized[0]!.end_meter, 107.5);
  assert.equal(rows[0]!.running_hours, originalRunning);
});

// ─── dedupeRoster ───────────────────────────────────────────────────────────

test('dedupeRoster collapses duplicate machine + shift tuples keeping the entered row', () => {
  const rows = [
    makeRow({
      machine_id: 'm-1',
      shift_code: 'S1',
      status: 'pending',
      log_id: null,
      operator_id: 'op-1',
      created_at: '2026-02-10T06:00:00.000Z',
    }),
    makeRow({
      machine_id: 'm-1',
      shift_code: 'S1',
      status: 'entered',
      log_id: 'log-1',
      operator_id: 'op-1',
      created_at: '2026-02-10T07:00:00.000Z',
    }),
    makeRow({
      machine_id: 'm-1',
      shift_code: 'S1',
      status: 'unassigned',
      log_id: null,
      operator_id: null,
      created_at: '2026-02-10T05:00:00.000Z',
    }),
  ];
  const deduped = dedupeRoster(rows);
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0]!.status, 'entered');
  assert.equal(deduped[0]!.log_id, 'log-1');
});

test('dedupeRoster keeps distinct machines and shift codes', () => {
  const rows = [
    makeRow({ machine_id: 'm-1', shift_code: 'S1' }),
    makeRow({ machine_id: 'm-1', shift_code: 'S2', log_id: 'log-2' }),
    makeRow({ machine_id: 'm-2', shift_code: 'S1', log_id: 'log-3' }),
  ];
  assert.equal(dedupeRoster(rows).length, 3);
});

test('dedupeRoster returns empty for empty or null input', () => {
  assert.deepEqual(dedupeRoster([]), []);
  assert.deepEqual(dedupeRoster(null), []);
});

// ─── sortRoster ─────────────────────────────────────────────────────────────

function sortFixture(): RosterTestRow[] {
  return [
    makeRow({
      machine_id: 'm-b',
      machine_code: 'MC-B',
      shift_code: 'S2',
      shift_start: '14:00',
      log_date: '2026-02-10',
      running_hours: 6,
      current_meter: 200,
      created_at: '2026-02-10T14:05:00.000Z',
    }),
    makeRow({
      machine_id: 'm-a',
      machine_code: 'MC-A',
      shift_code: 'S1',
      shift_start: '06:00',
      log_date: '2026-02-10',
      running_hours: 8,
      current_meter: 100,
      created_at: '2026-02-10T06:05:00.000Z',
    }),
    makeRow({
      machine_id: 'm-c',
      machine_code: 'MC-C',
      shift_code: 'S1',
      shift_start: '06:00',
      log_date: '2026-02-11',
      running_hours: 4,
      current_meter: 300,
      created_at: '2026-02-11T06:05:00.000Z',
    }),
  ];
}

test('sortRoster date-asc orders by date then shift timing', () => {
  const sorted = sortRoster(sortFixture(), 'date-asc');
  assert.deepEqual(sorted.map((r) => r.machine_id), ['m-a', 'm-b', 'm-c']);
});

test('sortRoster date-desc orders newest date and latest shift first', () => {
  const sorted = sortRoster(sortFixture(), 'date-desc');
  assert.deepEqual(sorted.map((r) => r.machine_id), ['m-c', 'm-b', 'm-a']);
});

test('sortRoster hours-asc and hours-desc order by running hours', () => {
  assert.deepEqual(sortRoster(sortFixture(), 'hours-asc').map((r) => r.machine_id), [
    'm-c',
    'm-b',
    'm-a',
  ]);
  assert.deepEqual(sortRoster(sortFixture(), 'hours-desc').map((r) => r.machine_id), [
    'm-a',
    'm-b',
    'm-c',
  ]);
});

test('sortRoster meter-asc and meter-desc order by current meter', () => {
  assert.deepEqual(sortRoster(sortFixture(), 'meter-asc').map((r) => r.machine_id), [
    'm-a',
    'm-b',
    'm-c',
  ]);
  assert.deepEqual(sortRoster(sortFixture(), 'meter-desc').map((r) => r.machine_id), [
    'm-c',
    'm-b',
    'm-a',
  ]);
});

test('sortRoster keeps null numeric values last in both directions', () => {
  const rows = [
    makeRow({
      machine_id: 'm-null',
      running_hours: null,
      start_meter: null,
      end_meter: null,
      current_meter: null,
    }),
    makeRow({ machine_id: 'm-low', running_hours: 2, current_meter: 50 }),
    makeRow({ machine_id: 'm-high', running_hours: 9, current_meter: 900 }),
  ];
  assert.deepEqual(sortRoster(rows, 'hours-asc').map((r) => r.machine_id), [
    'm-low',
    'm-high',
    'm-null',
  ]);
  assert.deepEqual(sortRoster(rows, 'hours-desc').map((r) => r.machine_id), [
    'm-high',
    'm-low',
    'm-null',
  ]);
  assert.deepEqual(sortRoster(rows, 'meter-desc').map((r) => r.machine_id), [
    'm-high',
    'm-low',
    'm-null',
  ]);
});

test('sortRoster is stable for equal keys with no timestamps', () => {
  const rows = [
    makeRow({
      machine_id: 'm-1',
      log_date: null,
      shift_start: null,
      created_at: null,
      id: null,
      log_id: null,
    }),
    makeRow({
      machine_id: 'm-2',
      log_date: null,
      shift_start: null,
      created_at: null,
      id: null,
      log_id: null,
    }),
    makeRow({
      machine_id: 'm-3',
      log_date: null,
      shift_start: null,
      created_at: null,
      id: null,
      log_id: null,
    }),
  ];
  assert.deepEqual(sortRoster(rows, 'date-asc').map((r) => r.machine_id), ['m-1', 'm-2', 'm-3']);
  assert.deepEqual(sortRoster(rows, 'date-desc').map((r) => r.machine_id), ['m-1', 'm-2', 'm-3']);
});

test('sortRoster tie-breaks equal primary keys by created_at DESC then id ASC', () => {
  const rows = [
    makeRow({
      machine_id: 'm-old',
      running_hours: 5,
      created_at: '2026-02-10T06:00:00.000Z',
      id: 'row-a',
    }),
    makeRow({
      machine_id: 'm-new',
      running_hours: 5,
      created_at: '2026-02-10T09:00:00.000Z',
      id: 'row-b',
    }),
    makeRow({
      machine_id: 'm-mid-a',
      running_hours: 5,
      created_at: '2026-02-10T07:00:00.000Z',
      id: 'row-a',
    }),
    makeRow({
      machine_id: 'm-mid-b',
      running_hours: 5,
      created_at: '2026-02-10T07:00:00.000Z',
      id: 'row-b',
    }),
  ];
  assert.deepEqual(sortRoster(rows, 'hours-asc').map((r) => r.machine_id), [
    'm-new',
    'm-mid-a',
    'm-mid-b',
    'm-old',
  ]);
});

test('sortRoster falls back to date-desc for unknown keys and accepts legacy aliases', () => {
  const ascending = sortRoster(sortFixture(), 'time_asc');
  assert.deepEqual(ascending.map((r) => r.machine_id), ['m-a', 'm-b', 'm-c']);
  const fallback = sortRoster(sortFixture(), 'not-a-key');
  assert.deepEqual(fallback.map((r) => r.machine_id), ['m-c', 'm-b', 'm-a']);
});

test('sortRoster does not mutate the input array', () => {
  const rows = sortFixture();
  const snapshot = rows.map((r) => r.machine_id);
  sortRoster(rows, 'hours-asc');
  assert.deepEqual(rows.map((r) => r.machine_id), snapshot);
});

// ─── summarizeRoster ────────────────────────────────────────────────────────

test('summarizeRoster returns zeroed counts for empty input', () => {
  const summary = summarizeRoster([]);
  assert.deepEqual(summary, {
    total: 0,
    entered: 0,
    pending: 0,
    unassigned: 0,
    breakdown: 0,
    maintenance: 0,
    uniqueMachines: 0,
    uniqueOperators: 0,
    totalRunningHours: 0,
    byStatus: { pending: 0, entered: 0, unassigned: 0, breakdown: 0, maintenance: 0 },
  });
});

test('summarizeRoster counts a single row', () => {
  const summary = summarizeRoster([makeRow()]);
  assert.equal(summary.total, 1);
  assert.equal(summary.entered, 1);
  assert.equal(summary.pending, 0);
  assert.equal(summary.unassigned, 0);
  assert.equal(summary.uniqueMachines, 1);
  assert.equal(summary.uniqueOperators, 1);
  assert.equal(summary.totalRunningHours, 8);
});

test('summarizeRoster counts a mixed roster', () => {
  const summary = summarizeRoster(mixedRows);
  assert.equal(summary.total, 5);
  assert.equal(summary.entered, 3);
  assert.equal(summary.pending, 1);
  assert.equal(summary.unassigned, 1);
  assert.equal(summary.breakdown, 1);
  assert.equal(summary.maintenance, 1);
  assert.equal(summary.uniqueMachines, 5);
  assert.deepEqual(summary.byStatus, {
    pending: 1,
    entered: 3,
    unassigned: 1,
    breakdown: 1,
    maintenance: 1,
  });
});

test('summarizeRoster handles a breakdown-only roster', () => {
  const rows = [
    makeRow({ machine_id: 'm-1', machine_health_status: 'breakdown' }),
    makeRow({ machine_id: 'm-2', machine_health_status: 'breakdown', is_breakdown: true }),
  ];
  const summary = summarizeRoster(rows);
  assert.equal(summary.total, 2);
  assert.equal(summary.breakdown, 2);
  assert.equal(summary.maintenance, 0);
  assert.equal(summary.entered, 2);
});

test('summarizeRoster tolerates null input', () => {
  assert.equal(summarizeRoster(null).total, 0);
});

test('summarizeRoster and filterRoster exclude unlogged breakdown/maintenance rows from pending and unassigned (screenshot regression)', () => {
  const screenshotRoster: RosterTestRow[] = [
    makeRow({
      machine_id: 'm-bd',
      machine_code: 'M/C-0001',
      operator_id: 'op-vaibhav',
      operator_name: 'VAIBHAV CHAuhannn',
      log_id: null,
      status: 'pending',
      machine_status: 'rented',
      machine_health_status: 'breakdown',
    }),
    makeRow({
      machine_id: 'm-u1',
      machine_code: 'M/C-0002',
      operator_id: null,
      operator_name: null,
      log_id: null,
      status: 'unassigned',
      machine_status: 'rented',
      machine_health_status: 'active',
    }),
    makeRow({
      machine_id: 'm-u2',
      machine_code: 'M/C-0003',
      operator_id: null,
      operator_name: null,
      log_id: null,
      status: 'unassigned',
      machine_status: 'rented',
      machine_health_status: 'active',
    }),
    makeRow({
      machine_id: 'm-u3',
      machine_code: 'M/C-0004',
      operator_id: null,
      operator_name: null,
      log_id: null,
      status: 'unassigned',
      machine_status: 'rented',
      machine_health_status: 'active',
    }),
    makeRow({
      machine_id: 'm-p1',
      machine_code: 'M/C-0005',
      operator_id: 'op-ramesh',
      operator_name: 'Ramesh Kumar',
      log_id: null,
      status: 'pending',
      machine_status: 'rented',
      machine_health_status: 'active',
    }),
    makeRow({
      machine_id: 'm-p2',
      machine_code: 'M/C-0006',
      operator_id: 'op-amit',
      operator_name: 'Amit Verma',
      log_id: null,
      status: 'pending',
      machine_status: 'rented',
      machine_health_status: 'active',
    }),
    makeRow({
      machine_id: 'm-mnt-assigned',
      machine_code: 'M/C-0007',
      operator_id: 'op-mnt',
      operator_name: 'Maint Op',
      log_id: null,
      status: 'pending',
      machine_status: 'under_maintenance',
      machine_health_status: 'under_maintenance',
    }),
    makeRow({
      machine_id: 'm-mnt-unassigned',
      machine_code: 'M/C-0008',
      operator_id: null,
      operator_name: null,
      log_id: null,
      status: 'unassigned',
      machine_status: 'rented',
      machine_health_status: 'under_maintenance',
    }),
    makeRow({
      machine_id: 'm-bd-unassigned',
      machine_code: 'M/C-0009',
      operator_id: null,
      operator_name: null,
      log_id: null,
      status: 'unassigned',
      machine_status: 'rented',
      machine_health_status: 'breakdown',
    }),
  ];

  const summary = summarizeRoster(screenshotRoster);
  assert.equal(summary.total, 9);
  assert.equal(summary.entered, 0);
  assert.equal(summary.pending, 2);
  assert.equal(summary.unassigned, 3);
  assert.equal(summary.breakdown, 2);
  assert.equal(summary.maintenance, 2);

  assert.deepEqual(filterRoster(screenshotRoster, { status: 'pending' }).map((r) => r.machine_id), [
    'm-p1',
    'm-p2',
  ]);
  assert.deepEqual(filterRoster(screenshotRoster, { status: 'unassigned' }).map((r) => r.machine_id), [
    'm-u1',
    'm-u2',
    'm-u3',
  ]);
  assert.deepEqual(filterRoster(screenshotRoster, { status: 'breakdown' }).map((r) => r.machine_id), [
    'm-bd',
    'm-bd-unassigned',
  ]);
  assert.deepEqual(filterRoster(screenshotRoster, { status: 'maintenance' }).map((r) => r.machine_id), [
    'm-mnt-assigned',
    'm-mnt-unassigned',
  ]);

  assert.equal(getEffectiveOperationsStatus(screenshotRoster[0]!), 'breakdown');
  assert.equal(getEffectiveOperationsStatus(screenshotRoster[4]!), 'pending');
  assert.equal(getEffectiveOperationsStatus(screenshotRoster[1]!), 'unassigned');
  assert.equal(getEffectiveOperationsStatus(screenshotRoster[6]!), 'maintenance');
  assert.equal(isRosterRowBreakdown(screenshotRoster[0]!), true);
  assert.equal(isRosterRowMaintenance(screenshotRoster[6]!), true);
  // Breakdown takes precedence over under_maintenance if both are somehow set
  const bothRow = makeRow({
    machine_id: 'm-both',
    log_id: null,
    status: 'pending',
    machine_health_status: 'breakdown',
    machine_status: 'under_maintenance',
  });
  assert.equal(isRosterRowBreakdown(bothRow), true);
  assert.equal(isRosterRowMaintenance(bothRow), false);
  assert.equal(getEffectiveOperationsStatus(bothRow), 'breakdown');
});

// ─── Grouping ───────────────────────────────────────────────────────────────

test('groupRosterByMachine groups rows per machine in first-appearance order', () => {
  const rows = [
    makeRow({ machine_id: 'm-1', machine_code: 'MC-001', shift_code: 'S1', log_id: 'log-1' }),
    makeRow({ machine_id: 'm-2', machine_code: 'MC-002', shift_code: 'S1', log_id: 'log-2' }),
    makeRow({
      machine_id: 'm-1',
      machine_code: 'MC-001',
      shift_code: 'S2',
      log_id: 'log-3',
      shift_start: '14:00',
    }),
  ];
  const groups = groupRosterByMachine(rows);
  assert.equal(groups.length, 2);
  assert.equal(groups[0]!.machineId, 'm-1');
  assert.equal(groups[0]!.machineCode, 'MC-001');
  assert.equal(groups[0]!.machineSerialNumber, 'SN-001');
  assert.equal(groups[0]!.machineModel, 'Model X');
  assert.equal(groups[0]!.clientName, 'Acme Corp');
  assert.equal(groups[0]!.rows.length, 2);
  assert.equal(groups[0]!.summary.total, 2);
  assert.equal(groups[1]!.machineId, 'm-2');
  assert.equal(groups[1]!.rows.length, 1);
});

test('groupRosterByMachine returns empty for empty input', () => {
  assert.deepEqual(groupRosterByMachine([]), []);
  assert.deepEqual(groupRosterByMachine(undefined), []);
});

test('groupRosterByDate groups rows by IST log date and puts unknown last', () => {
  const rows = [
    makeRow({ machine_id: 'm-1', log_date: '2026-02-10' }),
    makeRow({ machine_id: 'm-2', log_date: '2026-02-10T00:00:00.000Z' }),
    makeRow({ machine_id: 'm-3', log_date: null }),
    makeRow({ machine_id: 'm-4', log_date: '2026-02-11T05:30:00.000Z' }),
  ];
  const groups = groupRosterByDate(rows);
  assert.deepEqual(groups.map((g) => g.date), [
    '2026-02-10',
    '2026-02-11',
    OPERATIONS_ROSTER_UNKNOWN_DATE,
  ]);
  assert.equal(groups[0]!.rows.length, 2);
  assert.equal(groups[0]!.summary.total, 2);
  assert.equal(groups[1]!.rows.length, 1);
  assert.equal(groups[2]!.rows.length, 1);
});

test('groupRosterByDate keeps a single group for a single date', () => {
  const groups = groupRosterByDate([
    makeRow(),
    makeRow({ machine_id: 'm-2', log_date: '2026-02-10' }),
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0]!.date, '2026-02-10');
  assert.equal(groups[0]!.summary.total, 2);
});

// ─── Today Shift Monitor KPI Strip Shared Contract ───────────────────────────

test('TODAY_SHIFT_KPI_METRICS exposes canonical order, labels, tones, and status keys', () => {
  assert.deepEqual(
    TODAY_SHIFT_KPI_METRICS.map((m) => ({
      key: m.key,
      status: m.status,
      label: m.label,
      tone: m.tone,
    })),
    [
      { key: 'total', status: 'all', label: TODAY_SHIFT_KPI_LABELS.total, tone: 'neutral' },
      { key: 'entered', status: 'entered', label: TODAY_SHIFT_KPI_LABELS.entered, tone: 'success' },
      { key: 'pending', status: 'pending', label: TODAY_SHIFT_KPI_LABELS.pending, tone: 'warning' },
      { key: 'unassigned', status: 'unassigned', label: TODAY_SHIFT_KPI_LABELS.unassigned, tone: 'error' },
      { key: 'breakdown', status: 'breakdown', label: TODAY_SHIFT_KPI_LABELS.breakdown, tone: 'error' },
      { key: 'maintenance', status: 'maintenance', label: TODAY_SHIFT_KPI_LABELS.maintenance, tone: 'info' },
    ]
  );
  assert.deepEqual(
    TODAY_SHIFT_KPI_METRICS.map((m) => m.status),
    [...TODAY_SHIFT_KPI_STATUS_VALUES]
  );
});

test('resolveNextMonitorStatus toggles active status filters cleanly', () => {
  assert.equal(resolveNextMonitorStatus('all', 'entered'), 'entered');
  assert.equal(resolveNextMonitorStatus('entered', 'entered'), 'all');
  assert.equal(resolveNextMonitorStatus('entered', 'pending'), 'pending');
  assert.equal(resolveNextMonitorStatus('breakdown', 'breakdown'), 'all');
  assert.equal(resolveNextMonitorStatus('maintenance', 'all'), 'all');
  assert.equal(resolveNextMonitorStatus('all', 'all'), 'all');
});

test('toTodayShiftSummary normalizes partial and missing metrics to finite counts', () => {
  assert.deepEqual(toTodayShiftSummary(null), EMPTY_TODAY_SHIFT_SUMMARY);
  assert.deepEqual(
    toTodayShiftSummary({ total: 12, entered: 5, pending: 4 }),
    { total: 12, entered: 5, pending: 4, unassigned: 0, breakdown: 0, maintenance: 0 }
  );
});

test('truncateOperatorName enforces max threshold and appends ellipsis cleanly', () => {
  assert.equal(MONITOR_OPERATOR_NAME_MAX_LENGTH, 20);
  assert.equal(truncateOperatorName('Ramesh Kumar'), 'Ramesh Kumar');
  assert.equal(truncateOperatorName('  Ramesh   Kumar  '), 'Ramesh Kumar');
  assert.equal(truncateOperatorName('Abhishek Kumar Yadav'), 'Abhishek Kumar Yadav');
  assert.equal(truncateOperatorName('Ramesh Kumar Vishwakarma'), 'Ramesh Kumar Vish...');
  assert.equal(truncateOperatorName('Ramesh Kumar Vishwakarma').length, 20);
  assert.equal(truncateOperatorName('Ramesh Kumar     Vishwakarma'), 'Ramesh Kumar Vish...');
  assert.equal(truncateOperatorName('Abhishek Kumar   Sharma', 19), 'Abhishek Kumar S...');
  assert.equal(truncateOperatorName('Ramesh Kumar Sharma', 16), 'Ramesh Kumar...');
  assert.equal(truncateOperatorName(null), '');
  assert.equal(truncateOperatorName('   '), '');
});

test('formatDrawerShiftLabel handles edge cases consistently', () => {
  assert.equal(formatDrawerShiftLabel('A', 'fixed'), 'Shift A');
  assert.equal(formatDrawerShiftLabel('S1', 'fixed'), 'Shift S1');
  assert.equal(formatDrawerShiftLabel('SHIFT B', 'fixed'), 'Shift B');
  assert.equal(formatDrawerShiftLabel('Shift S2', 'fixed'), 'Shift S2');
  assert.equal(formatDrawerShiftLabel('S1', 'variable'), 'Variable Shift');
  assert.equal(formatDrawerShiftLabel(null, 'variable'), 'Variable Shift');
  assert.equal(formatDrawerShiftLabel(null, 'fixed'), '—');
});

test('buildShiftDrawerViewModel resolves all card drawer scenarios consistently', () => {
  // 1. Assigned Pending
  const pending = buildShiftDrawerViewModel(
    makeRow({
      operator_name: 'Ramesh Kumar',
      operator_employee_id: 'EMP-0330',
      shift_code: 'A',
      client_name: 'Tata Projects Limited',
      machine_model: 'Tata Hitachi EX200',
      machine_serial_number: 'HIT200-2022-005',
      status: 'pending',
      log_id: null,
    }),
    { canEnterLog: true, isAdmin: true }
  );
  assert.equal(pending.avatarKind, 'operator');
  assert.equal(pending.initials, 'RK');
  assert.equal(pending.title, 'Ramesh Kumar');
  assert.equal(pending.subtitle, 'EMP-0330');
  assert.equal(pending.badgeLabel, 'Pending');
  assert.equal(pending.badgeVariant, 'warning');
  assert.equal(pending.shiftValue, 'Shift A');
  assert.equal(pending.clientValue, 'Tata Projects Limited');
  assert.equal(pending.equipmentModel, 'Tata Hitachi EX200');
  assert.equal(pending.equipmentSerial, 'HIT200-2022-005');
  assert.equal(pending.showContactActions, true);
  assert.deepEqual(pending.primaryAction, { kind: 'enter', label: 'Enter Shift' });

  // 2. Assigned Entered (Admin -> Edit Entry; Non-Admin -> Add Shift)
  const enteredAdmin = buildShiftDrawerViewModel(
    makeRow({ status: 'entered', log_id: 'log-1' }),
    { canEnterLog: true, isAdmin: true }
  );
  assert.equal(enteredAdmin.badgeLabel, 'Entered');
  assert.deepEqual(enteredAdmin.primaryAction, { kind: 'edit', label: 'Edit Entry' });

  const enteredManager = buildShiftDrawerViewModel(
    makeRow({ status: 'entered', log_id: 'log-1' }),
    { canEnterLog: true, isAdmin: false, canEditEntry: true }
  );
  assert.deepEqual(enteredManager.primaryAction, { kind: 'edit', label: 'Edit Entry' });

  const enteredSupervisor = buildShiftDrawerViewModel(
    makeRow({ status: 'entered', log_id: 'log-1' }),
    { canEnterLog: true, isAdmin: false }
  );
  assert.deepEqual(enteredSupervisor.primaryAction, { kind: 'add', label: 'Add Shift' });

  // 3. Assigned Standby
  const standby = buildShiftDrawerViewModel(
    makeRow({ status: 'entered', log_id: 'log-1', is_standby: true }),
    { canEnterLog: true, isAdmin: true }
  );
  assert.equal(standby.badgeLabel, 'Standby');
  assert.equal(standby.badgeVariant, 'warning');
  assert.deepEqual(standby.primaryAction, { kind: 'edit', label: 'Edit Entry' });

  // 4. Unassigned healthy machine -> no duplicate header subtitle (Shift / Model / Serial live in card below) + no contact section + Assign Operator
  const unassigned = buildShiftDrawerViewModel(
    makeRow({
      operator_id: null,
      operator_name: null,
      operator_employee_id: null,
      status: 'unassigned',
      log_id: null,
      shift_code: 'S1',
      machine_model: 'CAT 320D2',
      machine_serial_number: 'CAT320-2023-002',
      client_name: 'Variable Client',
      client_shift_type: 'fixed',
    }),
    { canEnterLog: true, isAdmin: true }
  );
  assert.equal(unassigned.isUnassigned, true);
  assert.equal(unassigned.avatarKind, 'unassigned');
  assert.equal(unassigned.title, 'Unassigned Machine');
  assert.equal(unassigned.subtitle, null);
  assert.equal(unassigned.shiftValue, 'Shift S1');
  assert.equal(unassigned.equipmentModel, 'CAT 320D2');
  assert.equal(unassigned.equipmentSerial, 'CAT320-2023-002');
  assert.equal(unassigned.clientValue, 'Variable Client');
  assert.equal(unassigned.showContactActions, false);
  assert.deepEqual(unassigned.primaryAction, { kind: 'assign', label: 'Assign Operator' });

  // 5. Unassigned Breakdown & Maintenance -> Activate & Assign
  const breakdown = buildShiftDrawerViewModel(
    makeRow({
      operator_id: null,
      status: 'unassigned',
      log_id: null,
      machine_health_status: 'breakdown',
      shift_code: 'S2',
      machine_model: 'Volvo EC210D',
      machine_serial_number: 'VOL-004',
    }),
    { canEnterLog: true, isAdmin: false }
  );
  assert.equal(breakdown.avatarKind, 'breakdown');
  assert.equal(breakdown.badgeLabel, 'Breakdown');
  assert.equal(breakdown.subtitle, null);
  assert.equal(breakdown.shiftValue, 'Shift S2');
  assert.equal(breakdown.equipmentModel, 'Volvo EC210D');
  assert.equal(breakdown.equipmentSerial, 'VOL-004');
  assert.deepEqual(breakdown.primaryAction, { kind: 'activate_assign', label: 'Activate & Assign' });

  const maintenance = buildShiftDrawerViewModel(
    makeRow({
      operator_id: null,
      status: 'unassigned',
      log_id: null,
      machine_health_status: 'under_maintenance',
      client_name: null,
      shift_code: null,
      client_shift_type: 'variable',
      machine_model: 'CAT 320D2',
      machine_serial_number: 'CAT 320D2',
    }),
    { canEnterLog: true, isAdmin: true }
  );
  assert.equal(maintenance.avatarKind, 'maintenance');
  assert.equal(maintenance.badgeLabel, 'Maintenance');
  assert.equal(maintenance.clientValue, 'Unassigned');
  assert.equal(maintenance.equipmentSerial, null);
  assert.equal(maintenance.subtitle, null);
  assert.equal(maintenance.shiftValue, 'Variable Shift');
  assert.deepEqual(maintenance.primaryAction, { kind: 'activate_assign', label: 'Activate & Assign' });

  // 6. Read-only (canEnterLog = false) hides mutation CTA cleanly
  const readOnly = buildShiftDrawerViewModel(
    makeRow({ status: 'pending', log_id: null }),
    { canEnterLog: false, isAdmin: false }
  );
  assert.equal(readOnly.primaryAction, null);
  assert.equal(readOnly.showContactActions, true);
});

test('filterRoster filters by flagged review status consistently', () => {
  const cleanEntered = makeRow({ log_id: 'log-clean', status: 'entered', is_flagged_for_review: false, review_status: null });
  const flaggedGap = makeRow({
    machine_id: 'm-2',
    log_id: 'log-flagged',
    status: 'entered',
    is_flagged_for_review: true,
    review_status: 'flagged',
    review_reasons: ['hmr_continuity_gap'],
  });
  const approvedLog = makeRow({
    machine_id: 'm-3',
    log_id: 'log-approved',
    status: 'entered',
    is_flagged_for_review: false,
    review_status: 'approved',
  });

  const filtered = filterRoster([cleanEntered, flaggedGap, approvedLog], { status: 'flagged' });
  assert.deepEqual(filtered.map((r) => r.log_id), ['log-flagged']);
});
