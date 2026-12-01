import test from "node:test";
import assert from "node:assert/strict";
import { parseOperationalErrorMessage } from "./shift.ts";

const context = {
  logDate: "2026-11-27",
  startTime: "10:00 AM",
  endTime: "09:00 PM",
  shiftCode: "B",
  startMeter: 120.5,
  endMeter: 131.5,
  assignedShifts: ["A", "B"],
};

test("maps same-machine overlap 23514 to Shift Already Entered", () => {
  const parsed = parseOperationalErrorMessage(
    {
      code: "23514",
      message: "Shift time overlap detected: The requested shift (27-11-2026 10:00 AM to 27-11-2026 09:00 PM) on Machine overlaps with an existing log (27-11-2026 09:00 AM to 27-11-2026 06:00 PM). A new log must start at or after the previous log's end time.",
    },
    context
  );
  assert.equal(parsed.title, "Shift Already Entered");
  assert.equal(parsed.code, "SHIFT_OVERLAP");
  assert.match(parsed.message, /10:00 AM to 09:00 PM/);
  assert.match(parsed.message, /27-11-2026/);
  assert.doesNotMatch(parsed.message, /SQLSTATE|constraint|previous log/i);
});

test("maps operator cross-machine overlap to Operator Shift Conflict", () => {
  const parsed = parseOperationalErrorMessage(
    {
      code: "23514",
      message: "Operator shift overlap: Operator is already logged on equipment M-101 during overlapping hours (10:00 AM to 09:00 PM). An operator cannot operate multiple machines concurrently.",
    },
    context
  );
  assert.equal(parsed.title, "Operator Shift Conflict");
  assert.equal(parsed.code, "OPERATOR_OVERLAP");
  assert.match(parsed.message, /another machine/);
});

test("maps fixed-shift duplicate to short date-specific message", () => {
  const parsed = parseOperationalErrorMessage(
    {
      code: "23514",
      message: "A log for Shift B on date 2026-11-27 has already been recorded for this equipment (Start: 100, End: 110). Duplicate entries are not permitted.",
    },
    context
  );
  assert.equal(parsed.title, "Shift Already Entered");
  assert.equal(parsed.code, "SHIFT_DUPLICATE");
  assert.equal(parsed.message, "Shift B is already recorded on this equipment on 27-11-2026.");
});

test("maps operator duplicate on another machine", () => {
  const parsed = parseOperationalErrorMessage(
    { code: "23514", message: "Operator has already submitted a log for Shift B on machine M-202 on 2026-11-27. An operator cannot operate two machines during the same shift." },
    context
  );
  assert.equal(parsed.title, "Shift Already Entered");
  assert.equal(parsed.code, "OPERATOR_DUPLICATE");
  assert.equal(parsed.message, "This operator already logged Shift B on another machine on 27-11-2026.");
});

test("maps shift in progress with end time", () => {
  const parsed = parseOperationalErrorMessage(
    { message: "Cannot log before shift end. (end_dt=2026-11-27 21:00:00+05:30, now=2026-11-27 20:00:00+05:30)" },
    context
  );
  assert.equal(parsed.title, "Shift In Progress");
  assert.equal(parsed.code, "SHIFT_IN_PROGRESS");
  assert.match(parsed.message, /09:00 PM/);
  assert.doesNotMatch(parsed.message, /end_dt|now=/);
});

test("maps meter regression without exposing database text", () => {
  const parsed = parseOperationalErrorMessage(
    { code: "23514", message: "new row violates check constraint chk_machine_hour_logs_meter_range: end meter cannot be less than start meter" },
    context
  );
  assert.equal(parsed.title, "Meter Reading Error");
  assert.equal(parsed.code, "METER_REGRESSION");
  assert.match(parsed.message, /120.5/);
});

test("maps excess hours and negative meter", () => {
  const excess = parseOperationalErrorMessage(
    { code: "23514", message: "Shift duration (25.5 hours) cannot exceed 24 hours in a single log." },
    context
  );
  assert.equal(excess.title, "Too Many Hours");
  assert.equal(excess.code, "EXCESS_HOURS");

  const negative = parseOperationalErrorMessage(
    { code: "23514", message: "new row violates check constraint chk_machine_hour_logs_start_meter_positive" },
    context
  );
  assert.equal(negative.title, "Meter Reading Error");
  assert.equal(negative.code, "INVALID_METER");
});

test("maps standby conflicts, reason, and meter rules", () => {
  const standbyExists = parseOperationalErrorMessage(
    { code: "23514", message: "Cannot record shift log: Equipment is already marked as full-day standby on date 2026-11-27." },
    context
  );
  assert.equal(standbyExists.title, "Standby Already Entered");

  const shiftsExist = parseOperationalErrorMessage(
    { code: "23514", message: "Cannot record standby: Equipment already has recorded operational shift logs on date 2026-11-27." },
    context
  );
  assert.equal(shiftsExist.title, "Shifts Already Entered");

  const reason = parseOperationalErrorMessage(
    { code: "23514", message: "Standby reason is mandatory for standby shift logs." },
    context
  );
  assert.equal(reason.title, "Standby Reason Required");

  const meter = parseOperationalErrorMessage(
    { code: "23514", message: "Standby log error: End meter (130) must equal start meter (120) on standby days." },
    context
  );
  assert.equal(meter.title, "Invalid Standby Meter");
});

test("maps date, authorization, and network failures", () => {
  const oldDate = parseOperationalErrorMessage(
    { code: "23514", message: "Operators can only record or update logs within the previous 7 days." },
    context
  );
  assert.equal(oldDate.title, "Date Not Allowed");

  const expiredQueue = parseOperationalErrorMessage(
    { code: "EXPIRED_7_DAYS", message: "Shift log has expired: logged date (2026-11-01) is outside the 7-day allowable window. Contact administrator." },
    context
  );
  assert.equal(expiredQueue.title, "Date Not Allowed");
  assert.equal(expiredQueue.code, "DATE_OUT_OF_RANGE");

  const unauthorized = parseOperationalErrorMessage(
    { code: "42501", message: "permission denied for function submit_operator_hour_log_atomic" },
    context
  );
  assert.equal(unauthorized.title, "Access Denied");
  assert.equal(unauthorized.code, "UNAUTHORIZED");

  const network = parseOperationalErrorMessage(new TypeError("Failed to fetch"), context);
  assert.equal(network.title, "Connection Lost");
  assert.equal(network.code, "NETWORK_ERROR");
});

test("never leaks raw SQL or stack details for unknown failures", () => {
  const parsed = parseOperationalErrorMessage(
    { code: "XX000", message: "error: relation \"machine_hour_logs\" does not exist (SQLSTATE 42P01) CONTEXT: SQL statement" },
    context
  );
  assert.equal(parsed.title, "Couldn't Submit Shift");
  assert.doesNotMatch(parsed.message, /relation|SQLSTATE|CONTEXT|machine_hour_logs/i);
});

test("maps maintenance-window overlap to Equipment Unavailable", () => {
  const parsed = parseOperationalErrorMessage(new Error("Shift overlaps with an approved maintenance window."), context);
  assert.equal(parsed.title, "Equipment Unavailable");
  assert.equal(parsed.code, "EQUIPMENT_UNAVAILABLE");
});

test("maps unknown shift overlap wording to a clean equipment conflict", () => {
  const parsed = parseOperationalErrorMessage(new Error("Shift overlaps with an existing booking on this equipment."), context);
  assert.equal(parsed.title, "Shift Already Entered");
  assert.match(parsed.message, /choose a different time/i);
});
