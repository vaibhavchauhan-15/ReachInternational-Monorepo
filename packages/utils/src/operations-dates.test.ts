import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_MONITOR_RANGE_DAYS,
  clampDateRangeDays,
  countDateRangeDays,
  formatOperationsMonthLabel,
  isValidIsoCalendarDate,
  resolveOperationsDateRange,
} from "./operations-dates.ts";
import {
  dedupeShiftMonitorRows,
  getMonitorRangeRowIdentityKey,
  getMonitorRowIdentityKey,
} from "./shift.ts";

test("isValidIsoCalendarDate validates strict calendar dates", () => {
  assert.equal(isValidIsoCalendarDate("2026-12-31"), true);
  assert.equal(isValidIsoCalendarDate("2024-02-29"), true);
  assert.equal(isValidIsoCalendarDate("2025-02-29"), false);
  assert.equal(isValidIsoCalendarDate("2026-02-31"), false);
  assert.equal(isValidIsoCalendarDate("31-12-2026"), false);
  assert.equal(isValidIsoCalendarDate(null), false);
});

test("countDateRangeDays & clampDateRangeDays enforce 31-day monitor cap", () => {
  assert.equal(countDateRangeDays("2026-12-01", "2026-12-01"), 1);
  assert.equal(countDateRangeDays("2026-12-25", "2026-12-31"), 7);
  assert.equal(countDateRangeDays("2026-12-31", "2026-12-25"), 0);

  const ok = clampDateRangeDays("2026-12-01", "2026-12-31", MAX_MONITOR_RANGE_DAYS);
  assert.deepEqual(ok, { startDate: "2026-12-01", endDate: "2026-12-31", clamped: false });

  const clamped = clampDateRangeDays("2026-11-01", "2026-12-31", MAX_MONITOR_RANGE_DAYS);
  assert.deepEqual(clamped, { startDate: "2026-11-01", endDate: "2026-12-01", clamped: true });
  assert.equal(countDateRangeDays(clamped.startDate, clamped.endDate), 31);
});

test("resolveOperationsDateRange resolves explicit YYYY-MM months and formats labels", () => {
  const febLeap = resolveOperationsDateRange({ month: "2024-02" });
  assert.equal(febLeap.startDate, "2024-02-01");
  assert.equal(febLeap.endDate, "2024-03-01");
  assert.equal(febLeap.endDateInclusive, "2024-02-29");
  assert.equal(febLeap.endOperator, "lt");

  const dec = resolveOperationsDateRange({ month: "2025-12" });
  assert.equal(dec.startDate, "2025-12-01");
  assert.equal(dec.endDate, "2026-01-01");
  assert.equal(dec.endDateInclusive, "2025-12-31");

  assert.equal(formatOperationsMonthLabel("all"), "All Months");
  assert.equal(formatOperationsMonthLabel("custom"), "Custom Range");
  assert.equal(formatOperationsMonthLabel("2025-11"), "November 2025");
  assert.equal(formatOperationsMonthLabel("09"), "September");
});

test("dedupeShiftMonitorRows preserves multi-date rows while keeping single-day keys intact", () => {
  const single = { machine_id: "m-1", shift_code: "S1", status: "pending" };
  assert.equal(getMonitorRowIdentityKey(single), "m-1-S1");

  const day1 = { machine_id: "m-1", shift_code: "S1", log_date: "2026-12-30", status: "pending" };
  const day2 = { machine_id: "m-1", shift_code: "S1", log_date: "2026-12-31", status: "entered", log_id: "l-1" };
  assert.equal(getMonitorRangeRowIdentityKey(day1), "2026-12-30|m-1-S1");
  assert.equal(getMonitorRangeRowIdentityKey(day2), "2026-12-31|m-1-S1");

  const deduped = dedupeShiftMonitorRows([day1, day2]);
  assert.equal(deduped.length, 2);
});
