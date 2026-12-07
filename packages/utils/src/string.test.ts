import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractNormalizedPhone10,
  formatUserLocation,
  getUserInitials,
} from './string.ts';

test('formatUserLocation deduplicates identical city and state names case-insensitively', () => {
  assert.equal(formatUserLocation('Delhi', 'New Delhi', 'Delhi'), 'Delhi');
  assert.equal(formatUserLocation('  delhi ', null, 'DELHI'), 'delhi');
  assert.equal(formatUserLocation('Gurugram', 'Gurugram', 'Haryana'), 'Gurugram, Haryana');
  assert.equal(formatUserLocation('', 'Patna', 'Bihar'), 'Patna, Bihar');
  assert.equal(formatUserLocation('', 'Patna', 'patna'), 'Patna');
  assert.equal(formatUserLocation(null, null, 'Maharashtra'), 'Maharashtra');
  assert.equal(formatUserLocation('', '', ''), '');
});

test('extractNormalizedPhone10 matches postgres extract_normalized_phone behavior', () => {
  assert.equal(extractNormalizedPhone10('+91 98765 00021'), '9876500021');
  assert.equal(extractNormalizedPhone10('09876500021'), '9876500021');
  assert.equal(extractNormalizedPhone10('9876500021'), '9876500021');
  assert.equal(extractNormalizedPhone10('12345'), null);
  assert.equal(extractNormalizedPhone10(null), null);
});

test('getUserInitials extracts first and last word initials cleanly', () => {
  assert.equal(getUserInitials('Admin User Dev'), 'AD');
  assert.equal(getUserInitials('Deepak Patel'), 'DP');
  assert.equal(getUserInitials('Priya'), 'PR');
  assert.equal(getUserInitials(''), 'U');
});
