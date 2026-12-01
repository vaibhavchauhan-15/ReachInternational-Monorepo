import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getShiftDisplayTitle } from './shift.ts';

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
