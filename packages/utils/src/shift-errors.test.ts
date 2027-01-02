import test from "node:test";
import assert from "node:assert/strict";
import { parseOperationalErrorMessage, checkCandidateMachineShiftOverlap } from "./shift.ts";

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

test("maps admin-only and machine shift overlap errors cleanly", () => {
  const forbidden = parseOperationalErrorMessage(
    { code: "42501", message: "FORBIDDEN_ADMIN_ONLY: Only administrators can modify shift entries." },
    context
  );
  assert.equal(forbidden.code, "FORBIDDEN_ADMIN_ONLY");
  assert.equal(forbidden.title, "Management Access Required");

  const machineOverlap = parseOperationalErrorMessage(
    { code: "23514", message: "MACHINE_SHIFT_OVERLAP: Machine M-101 already has an overlapping shift from 08:00 AM to 04:00 PM." },
    context
  );
  assert.equal(machineOverlap.title, "Shift Overlap Detected");
  assert.equal(machineOverlap.code, "SHIFT_OVERLAP");
});

test("checkCandidateMachineShiftOverlap detects variable time overlap, fixed slot conflict, operator overlap, and allows non-overlapping", () => {
  const existingOnMachine = [
    {
      id: "log-1",
      machine_id: "m-2",
      machine_code: "M-002",
      log_date: "2026-12-06",
      start_time: "08:00:00",
      end_time: "14:00:00",
      shift_code: "A",
    },
  ];
  const existingOnOperator = [
    {
      id: "log-op",
      machine_id: "m-3",
      machine_code: "M-003",
      log_date: "2026-12-06",
      start_time: "19:00:00",
      end_time: "22:00:00",
      shift_code: null,
    },
  ];

  // 1. Overlapping interval on target machine -> time_overlap
  const overlapRes = checkCandidateMachineShiftOverlap({
    machineLogs: existingOnMachine,
    operatorLogs: existingOnOperator,
    targetMachineId: "m-2",
    targetMachineCode: "M-002",
    startDate: "2026-12-06",
    startTime: "12:00 PM",
    endTime: "06:00 PM",
    isVariableShift: true,
  });
  assert.equal(overlapRes.hasOverlap, true);
  assert.equal(overlapRes.reason, "time_overlap");

  // 2. Fixed shift slot duplicate on target machine (even at different hour strings) -> slot_conflict or time_overlap
  const slotRes = checkCandidateMachineShiftOverlap({
    machineLogs: existingOnMachine,
    operatorLogs: [],
    targetMachineId: "m-2",
    targetMachineCode: "M-002",
    startDate: "2026-12-06",
    startTime: "03:00 PM",
    endTime: "05:00 PM",
    shiftCode: "A",
    isVariableShift: false,
  });
  assert.equal(slotRes.hasOverlap, true);
  assert.equal(slotRes.reason, "slot_conflict");

  // 3. Operator concurrent overlap across machines -> operator_overlap
  const opRes = checkCandidateMachineShiftOverlap({
    machineLogs: [],
    operatorLogs: existingOnOperator,
    targetMachineId: "m-2",
    targetMachineCode: "M-002",
    startDate: "2026-12-06",
    startTime: "08:00 PM",
    endTime: "11:00 PM",
    isVariableShift: true,
  });
  assert.equal(opRes.hasOverlap, true);
  assert.equal(opRes.reason, "operator_overlap");

  // 4. Editing the same log excludes excludeLogId cleanly
  const selfRes = checkCandidateMachineShiftOverlap({
    machineLogs: existingOnMachine,
    operatorLogs: existingOnOperator,
    targetMachineId: "m-2",
    targetMachineCode: "M-002",
    excludeLogId: "log-1",
    startDate: "2026-12-06",
    startTime: "08:00 AM",
    endTime: "02:00 PM",
    shiftCode: "A",
    isVariableShift: false,
  });
  assert.equal(selfRes.hasOverlap, false);

  // 5. Boundary-adjacent shift [14:00, 18:00) does NOT overlap [08:00, 14:00)
  const adjacentRes = checkCandidateMachineShiftOverlap({
    machineLogs: existingOnMachine,
    operatorLogs: existingOnOperator,
    targetMachineId: "m-2",
    targetMachineCode: "M-002",
    startDate: "2026-12-06",
    startTime: "02:00 PM",
    endTime: "06:00 PM",
    isVariableShift: true,
  });
  assert.equal(adjacentRes.hasOverlap, false);
});

test("maps no-fixed-shift-assigned 23514 error to specific No Shift Assigned instead of generic Shift Entry Rejected", () => {
  const parsed = parseOperationalErrorMessage(
    {
      code: "23514",
      details: "FORBIDDEN_FIXED_SHIFT_OVERRIDE",
      message: "Not authorized: No fixed shift is assigned to you for this equipment on 2026-11-27.",
    },
    context
  );
  assert.equal(parsed.title, "No Shift Assigned");
  assert.equal(parsed.code, "SHIFT_NOT_ASSIGNED");
  assert.match(parsed.message, /27-11-2026/);
  assert.match(parsed.message, /supervisor/i);
  assert.doesNotMatch(parsed.message, /conflicts with the machine shift rules/i);
});

test("maps detail-only FORBIDDEN_FIXED_SHIFT_OVERRIDE and scope details even when message differs", () => {
  const shiftLocked = parseOperationalErrorMessage(
    {
      code: "23514",
      details: "FORBIDDEN_FIXED_SHIFT_OVERRIDE",
      message: "Not authorized: Fixed-shift restriction triggered.",
    },
    context
  );
  assert.equal(shiftLocked.title, "Shift Locked");
  assert.equal(shiftLocked.code, "FORBIDDEN_FIXED_SHIFT_OVERRIDE");
  assert.match(shiftLocked.message, /Shift A, B/);

  const varMachineScope = parseOperationalErrorMessage(
    {
      code: "42501",
      details: "FORBIDDEN_VARIABLE_MACHINE_SCOPE",
      message: "Not authorized.",
    },
    context
  );
  assert.equal(varMachineScope.title, "Equipment Out of Scope");
  assert.equal(varMachineScope.code, "OUT_OF_SCOPE");

  const supScope = parseOperationalErrorMessage(
    {
      code: "42501",
      details: "FORBIDDEN_SUPERVISOR_SCOPE",
      message: "Not authorized.",
    },
    context
  );
  assert.equal(supScope.title, "Supervisor Scope");
  assert.equal(supScope.code, "SUPERVISOR_SCOPE");
});

test("maps all PostgreSQL check, unique, and foreign-key constraints on machine_hour_logs to short specific errors", () => {
  const endMeterChk = parseOperationalErrorMessage(
    { code: "23514", message: 'new row for relation "machine_hour_logs" violates check constraint "chk_end_meter_gte_start"' },
    context
  );
  assert.equal(endMeterChk.title, "Meter Reading Error");
  assert.equal(endMeterChk.code, "METER_REGRESSION");

  const dtOrderChk = parseOperationalErrorMessage(
    { code: "23514", message: 'new row for relation "machine_hour_logs" violates check constraint "machine_hour_logs_datetime_order"' },
    context
  );
  assert.equal(dtOrderChk.title, "Invalid Shift Time");
  assert.equal(dtOrderChk.code, "INVALID_SHIFT_TIME");

  const maintBoundsChk = parseOperationalErrorMessage(
    { code: "23514", message: 'new row for relation "machine_hour_logs" violates check constraint "chk_mhl_maintenance_bounds"' },
    context
  );
  assert.equal(maintBoundsChk.title, "Invalid Breakdown Time");
  assert.equal(maintBoundsChk.code, "INVALID_BREAKDOWN");

  const standbyReasonChk = parseOperationalErrorMessage(
    { code: "23514", message: 'new row violates check constraint "machine_hour_logs_standby_reason_check"' },
    context
  );
  assert.equal(standbyReasonChk.title, "Standby Reason Required");

  const standbyDup = parseOperationalErrorMessage(
    { code: "23505", message: 'duplicate key value violates unique constraint "uq_machine_hour_logs_machine_date_standby"' },
    context
  );
  assert.equal(standbyDup.title, "Standby Already Entered");

  const assignmentDup = parseOperationalErrorMessage(
    { code: "23505", message: 'duplicate key value violates unique constraint "idx_mhl_assignment_log_date_unique"' },
    context
  );
  assert.equal(assignmentDup.title, "Shift Already Entered");
  assert.equal(assignmentDup.code, "SHIFT_DUPLICATE");

  const superseded = parseOperationalErrorMessage(
    { code: "23514", details: "LOG_ALREADY_REPLACED", message: "This shift log entry has already been superseded." },
    context
  );
  assert.equal(superseded.title, "Log Already Replaced");
  assert.equal(superseded.code, "REPLACEMENT_CONFLICT");

  const logNotFound = parseOperationalErrorMessage(
    { code: "P0002", details: "LOG_NOT_FOUND", message: "Shift log entry not found." },
    context
  );
  assert.equal(logNotFound.title, "Log Not Found");
  assert.equal(logNotFound.code, "LOG_NOT_FOUND");
});

test("maps Zod validation, session expiry, and mechanical mismatch errors to short clear messages", () => {
  const missingStart = parseOperationalErrorMessage(new Error("Starting hour meter reading is required"), context);
  assert.equal(missingStart.title, "Start Meter Required");

  const missingEnd = parseOperationalErrorMessage(new Error("Ending hour meter reading is required"), context);
  assert.equal(missingEnd.title, "End Meter Required");

  const identicalTimes = parseOperationalErrorMessage(new Error("Start time and end time cannot be identical."), context);
  assert.equal(identicalTimes.title, "Invalid Shift Time");
  assert.equal(identicalTimes.message, "Shift start and end time cannot be the same.");

  const bkdIdentical = parseOperationalErrorMessage(new Error("Breakdown start time and end time cannot be identical."), context);
  assert.equal(bkdIdentical.title, "Invalid Breakdown Time");

  const mechanical = parseOperationalErrorMessage(
    { code: "23514", message: "Mechanical mismatch: Recorded running meter (9 h), breakdown (60 m), and standby (0 m) exceed shift duration (480 m) by more than 30 minutes." },
    context
  );
  assert.equal(mechanical.title, "Hours Exceed Shift Time");
  assert.equal(mechanical.code, "MECHANICAL_MISMATCH");

  const expiredJwt = parseOperationalErrorMessage({ code: "PGRST301", message: "JWT expired" }, context);
  assert.equal(expiredJwt.title, "Session Expired");
  assert.equal(expiredJwt.code, "SESSION_EXPIRED");
});

test("preserves clean human-readable 23514 business rule message instead of masking with vague generic text", () => {
  const customRule = parseOperationalErrorMessage(
    { code: "23514", message: "Select a site location before logging hours." },
    context
  );
  assert.equal(customRule.title, "Check Shift Details");
  assert.equal(customRule.message, "Select a site location before logging hours.");
});

test("maps chronological HMR continuity, next-shift overlap, and zero-HMR remark errors cleanly", () => {
  const reg = parseOperationalErrorMessage(
    { code: "23514", details: "HMR_CONTINUITY_REGRESSION", message: "Opening HMR cannot be lower than the previous shift's closing HMR (1008)." },
    context
  );
  assert.equal(reg.code, "HMR_CONTINUITY_REGRESSION");
  assert.equal(reg.title, "Opening HMR Too Low");

  const mismatch = parseOperationalErrorMessage(
    { code: "23514", details: "HMR_CONTINUITY_MISMATCH", message: "Opening HMR must match the previous shift's closing HMR." },
    context
  );
  assert.equal(mismatch.code, "HMR_CONTINUITY_MISMATCH");

  const gapRemark = parseOperationalErrorMessage(
    { code: "23514", details: "HMR_GAP_REMARKS_REQUIRED", message: "Remark required" },
    context
  );
  assert.equal(gapRemark.code, "HMR_GAP_REMARKS_REQUIRED");

  const overlap = parseOperationalErrorMessage(
    { code: "23514", details: "HMR_NEXT_SHIFT_OVERLAP", message: "Closing HMR exceeds next shift's opening HMR." },
    context
  );
  assert.equal(overlap.code, "HMR_NEXT_SHIFT_OVERLAP");

  const zeroShort = parseOperationalErrorMessage(
    { code: "23514", details: "ZERO_HMR_REMARKS_TOO_SHORT", message: "Too short" },
    context
  );
  assert.equal(zeroShort.code, "ZERO_HMR_REMARKS_TOO_SHORT");

  const zeroBkd = parseOperationalErrorMessage(
    { code: "23514", details: "ZERO_HMR_BREAKDOWN_REQUIRED", message: "Same Start & End HMR (0.0 running hours) is only allowed when Breakdown is enabled." },
    context
  );
  assert.equal(zeroBkd.code, "ZERO_HMR_BREAKDOWN_REQUIRED");
  assert.equal(zeroBkd.title, "Breakdown Required for Same HMR");

  // Message-only fallbacks when DETAIL code is omitted
  const msgOnlyReg = parseOperationalErrorMessage(
    { code: "23514", message: "Opening HMR (120.00) cannot be less than previous Shift A closing HMR (130.00 on 2026-12-31)." },
    context
  );
  assert.equal(msgOnlyReg.code, "HMR_CONTINUITY_REGRESSION");
  assert.match(msgOnlyReg.message, /120\.00/);
  assert.match(msgOnlyReg.message, /130\.00/);

  const msgOnlyNext = parseOperationalErrorMessage(
    { code: "23514", message: "Closing HMR (308.00) exceeds subsequent shift opening HMR (300.00 on 2026-12-31)." },
    context
  );
  assert.equal(msgOnlyNext.code, "HMR_NEXT_SHIFT_OVERLAP");
  assert.match(msgOnlyNext.message, /308\.00/);
  assert.match(msgOnlyNext.message, /300\.00/);

  const overCap = parseOperationalErrorMessage(
    { message: "Meter reading exceeds maximum allowed limit (1,000,000 hrs)" },
    context
  );
  assert.equal(overCap.code, "METER_LIMIT_EXCEEDED");
});
