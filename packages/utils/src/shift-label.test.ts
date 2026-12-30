import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatShiftOverrideWarning,
  formatShiftSlotName,
  getShiftDisplayTitle,
} from './shift.ts';

test('getShiftDisplayTitle prefixes bare shift codes', () => {
  assert.equal(getShiftDisplayTitle({ code: 'A' }), 'Shift A');
  assert.equal(getShiftDisplayTitle({ code: 'S1' }), 'Shift S1');
  assert.equal(getShiftDisplayTitle({ code: ' S1 ' }), 'Shift S1');
});

test('getShiftDisplayTitle keeps already-prefixed codes', () => {
  assert.equal(getShiftDisplayTitle({ code: 'Shift A' }), 'Shift A');
  assert.equal(getShiftDisplayTitle({ code: 'shift S2' }), 'shift S2');
});

test('getShiftDisplayTitle falls back to the client shift name when code is null', () => {
  assert.equal(getShiftDisplayTitle({ code: null, name: 'Morning' }), 'Morning');
  assert.equal(getShiftDisplayTitle({ code: undefined, name: 'Evening Shift' }), 'Evening Shift');
});

test('getShiftDisplayTitle never returns a bare prefix for variable-shift clients', () => {
  // Regression: assigned_shifts[].code/name are NULL for variable-shift clients.
  assert.equal(getShiftDisplayTitle({ code: null, name: null }), 'Variable Shift');
  assert.equal(getShiftDisplayTitle({ code: '', name: '' }), 'Variable Shift');
  assert.equal(getShiftDisplayTitle({ code: '   ' }), 'Variable Shift');
});

test('formatShiftSlotName strips parenthesized descriptors cleanly', () => {
  assert.equal(formatShiftSlotName({ code: 'A', name: 'Shift A (Morning)' }), 'Shift A');
  assert.equal(formatShiftSlotName({ code: 'B', name: 'Shift B (Evening)' }), 'Shift B');
  assert.equal(formatShiftSlotName({ code: 'C', name: 'Shift C (Night)' }), 'Shift C');
  assert.equal(formatShiftSlotName({ code: 'D', name: 'Day Shift' }), 'Day Shift');
  assert.equal(formatShiftSlotName({ code: 'S1', name: '' }), 'Shift S1');
});

test('formatShiftOverrideWarning formats concise unassigned notices', () => {
  assert.equal(
    formatShiftOverrideWarning({ selectedShiftCode: 'C', assignedShiftCodes: ['A'] }),
    'Shift C not assigned (assigned: A).'
  );
  assert.equal(
    formatShiftOverrideWarning({ selectedShiftCode: 'B', assignedShiftCodes: ['A', 'C'] }),
    'Shift B not assigned (assigned: A, C).'
  );
  assert.equal(
    formatShiftOverrideWarning({ selectedShiftCode: 'C', assignedShiftCodes: [], logDate: '2026-11-30' }),
    'Unassigned slot (2026-11-30) · logging Shift C.'
  );
});
