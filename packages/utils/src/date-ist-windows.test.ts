import test from 'node:test';
import assert from 'node:assert/strict';
import type { NotificationItem } from '@reachinternational/types';
import { getISTDateString, addDaysToDateStr } from './date.ts';
import { groupNotificationsByDate } from './notifications.ts';

test('notifications groupNotificationsByDate uses IST even if Intl toLocaleDateString throws', () => {
  const realToLocaleDateString = Date.prototype.toLocaleDateString;
  // Simulate Android Hermes builds without ICU timeZone support where toLocaleDateString throws
  Date.prototype.toLocaleDateString = function patchedToLocale() {
    throw new RangeError('Unsupported timeZone');
  };

  try {
    // 2026-12-31T20:00:00Z === 2027-01-01 01:30 IST
    const nowMs = Date.parse('2026-12-31T20:00:00.000Z');
    const items: NotificationItem[] = [
      {
        id: 'ist-jan-1',
        created_at: '2026-12-31T19:00:00.000Z', // 2027-01-01 00:30 IST -> Today
        title: 'Today IST item',
        body: 'Body',
        category: 'system',
        priority: 'normal',
        severity: 'info',
        is_read: false,
        read_at: null,
        route_key: 'operations',
        route_params: {},
        deep_link: '/operations',
        metadata: {},
      },
      {
        id: 'ist-dec-31',
        created_at: '2026-12-31T18:00:00.000Z', // 2026-12-31 23:30 IST -> Yesterday
        title: 'Yesterday IST item',
        body: 'Body',
        category: 'system',
        priority: 'normal',
        severity: 'info',
        is_read: false,
        read_at: null,
        route_key: 'operations',
        route_params: {},
        deep_link: '/operations',
        metadata: {},
      },
    ];

    const groups = groupNotificationsByDate(items, nowMs);
    assert.equal(groups.length, 2);
    assert.equal(groups[0].label, 'Today');
    assert.equal(groups[0].items[0].id, 'ist-jan-1');
    assert.equal(groups[1].label, 'Yesterday');
    assert.equal(groups[1].items[0].id, 'ist-dec-31');
  } finally {
    Date.prototype.toLocaleDateString = realToLocaleDateString;
  }
});

test('getISTDateString falls back cleanly to +05:30 offset if Intl throws', () => {
  const realDateTimeFormat = Intl.DateTimeFormat;
  Intl.DateTimeFormat = function ThrowingDTF() {
    throw new RangeError('ICU data unavailable');
  } as unknown as typeof Intl.DateTimeFormat;
  try {
    // 2026-12-31T18:35:00Z -> 2027-01-01 00:05 IST
    assert.equal(getISTDateString('2026-12-31T18:35:00.000Z'), '2027-01-01');
    // 2026-12-31T18:25:00Z -> 2026-12-31 23:55 IST
    assert.equal(getISTDateString('2026-12-31T18:25:00.000Z'), '2026-12-31');
    assert.equal(addDaysToDateStr('2027-01-01', -7), '2026-12-25');
  } finally {
    Intl.DateTimeFormat = realDateTimeFormat;
  }
});

test('utils exports Phase 3 IST calendar diff, month string, and IST midnight helpers', async () => {
  const utils = await import('./index.ts');
  assert.equal(typeof utils.getISTMonthString, 'function', 'getISTMonthString must be exported');
  assert.equal(typeof utils.getCalendarDateDiffDaysIST, 'function', 'getCalendarDateDiffDaysIST must be exported');
  assert.equal(typeof utils.getISTStartOfDayISOString, 'function', 'getISTStartOfDayISOString must be exported');

  // 2026-12-31T18:35:00Z === 2027-01-01 00:05 IST
  assert.equal(utils.getISTMonthString('2026-12-31T18:35:00.000Z'), '2027-01');
  assert.equal(utils.getISTMonthString('2026-12-31T18:25:00.000Z'), '2026-12');
  assert.equal(utils.getCalendarDateDiffDaysIST('2026-12-25', '2026-12-31T18:35:00.000Z'), 7);
  assert.equal(utils.getCalendarDateDiffDaysIST('2026-12-24', '2026-12-31T18:35:00.000Z'), 8);
  assert.equal(utils.getCalendarDateDiffDaysIST('2027-01-02', '2026-12-31T18:35:00.000Z'), -1);
  assert.equal(utils.getISTStartOfDayISOString('2027-01-01'), '2026-12-31T18:30:00.000Z');
});
