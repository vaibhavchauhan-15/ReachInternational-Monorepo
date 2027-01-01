import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildLogsheetDraftRows,
  calculateLogsheetVariableOvertime,
  getBillingCycleRange,
  getCalendarMonthRange,
  isLogsheetRowDirty,
  normalizeLogsheetShiftKey,
  validateLogsheetDraftRows,
  type LogsheetEditorPayload,
} from "./logsheet-editor.ts";

describe("logsheet-editor utilities", () => {
  it("normalizes shift keys consistently with SQL logsheet_shift_key", () => {
    assert.equal(normalizeLogsheetShiftKey("A"), "s1");
    assert.equal(normalizeLogsheetShiftKey("Shift B"), "s2");
    assert.equal(normalizeLogsheetShiftKey("c"), "s3");
    assert.equal(normalizeLogsheetShiftKey("4"), "s4");
    assert.equal(normalizeLogsheetShiftKey("S1"), "s1");
    assert.equal(normalizeLogsheetShiftKey("C2"), "c2");
  });

  it("computes calendar month and 26th-25th billing cycle ranges clamped to today IST", () => {
    assert.deepEqual(getCalendarMonthRange(2026, 12, "2026-12-20"), {
      startDate: "2026-12-01",
      endDate: "2026-12-20",
    });
    assert.deepEqual(getBillingCycleRange(2026, 12, "2026-12-29"), {
      startDate: "2026-11-26",
      endDate: "2026-12-25",
    });
  });

  it("builds entered + pending + unassigned chronological rows with zero hidden rows", () => {
    const payload: LogsheetEditorPayload = {
      today_ist: "2026-12-29",
      machine: {
        id: "11111111-1111-4111-8111-111111111111",
        machine_id: "M/C-0002",
        machine_name: "HYUNDAI 20B-9F",
        model: "20B-9F",
        serial_number: "0867",
        hour_meter: 13218.2,
        status: "rented",
        health_status: "active",
        client_id: "22222222-2222-4222-8222-222222222222",
        site_id: null,
        city: "Rayagada",
        state: "Odisha",
      },
      client: {
        id: "22222222-2222-4222-8222-222222222222",
        code: "JKP",
        company_name: "JK Paper Ltd.",
        shift_type: "fixed",
        machine_type: "fixed",
        city: "Rayagada",
        state: "Odisha",
        maintenance_allowance_minutes: 0,
      },
      previous_closing: {
        log_id: "99999999-9999-4999-8999-999999999999",
        log_date: "2026-11-30",
        end_meter: 13253.1,
        shift_code: "B",
      },
      shift_codes: [
        {
          id: "sc-a",
          code: "A",
          name: "Shift A (Morning)",
          start_time: "06:00",
          end_time: "14:00",
          crosses_midnight: false,
          scheduled_minutes: 480,
          normal_minutes: 480,
          display_order: 1,
        },
        {
          id: "sc-b",
          code: "B",
          name: "Shift B (Evening)",
          start_time: "14:00",
          end_time: "22:00",
          crosses_midnight: false,
          scheduled_minutes: 480,
          normal_minutes: 480,
          display_order: 2,
        },
        {
          id: "sc-c",
          code: "C",
          name: "Shift C (Night)",
          start_time: "22:00",
          end_time: "06:00",
          crosses_midnight: true,
          scheduled_minutes: 480,
          normal_minutes: 480,
          display_order: 3,
        },
      ],
      assignments: [
        {
          id: "ass-1",
          operator_id: "op-b",
          operator_name: "Dipak D",
          operator_employee_id: "EMP-0102",
          operator_status: "active",
          shift_code: "B",
          shift_start_time: "14:00",
          shift_end_time: "22:00",
          crosses_midnight: false,
          valid_from: "2026-12-01",
          valid_to: "2026-12-02",
          is_active: true,
        },
      ],
      logs: [
        {
          id: "log-dec1-a",
          machine_id: "11111111-1111-4111-8111-111111111111",
          operator_id: "op-a",
          operator_name: "Pritesh",
          operator_employee_id: "EMP-0101",
          operator_status: "active",
          client_id: "22222222-2222-4222-8222-222222222222",
          site_id: null,
          assignment_id: null,
          log_date: "2026-12-01",
          end_date: "2026-12-01",
          start_time: "06:00",
          end_time: "14:00",
          start_meter: 13256.6,
          end_meter: 13261.1,
          running_hours: 4.5,
          normal_working_hours: 8,
          overtime_hours: 0,
          ot_basis: "stored",
          shift: "Shift A",
          shift_code: "A",
          is_breakdown: false,
          breakdown_start_time: null,
          breakdown_end_time: null,
          breakdown_duration: null,
          breakdown_hours: 0,
          breakdown_minutes: 0,
          machine_condition: "good",
          is_standby: false,
          standby_reason: null,
          standby_minutes: 0,
          location: "Rayagada",
          remarks: null,
          entered_by: null,
          entered_by_name: null,
          entry_source: "operator",
          conflict_flag: false,
          conflict_status: null,
          created_at: "2026-12-01T14:05:00Z",
        },
      ],
    };

    const rows = buildLogsheetDraftRows(payload, "2026-12-01", "2026-12-01");
    assert.equal(rows.length, 3);
    assert.equal(rows[0].baseKind, "entered");
    assert.equal(rows[0].shiftCode, "A");
    assert.equal(rows[1].baseKind, "pending");
    assert.equal(rows[1].shiftCode, "B");
    assert.equal(rows[1].operatorId, "op-b");
    assert.equal(rows[2].baseKind, "unassigned");
    assert.equal(rows[2].shiftCode, "C");
    assert.equal(rows[2].operatorId, null);

    // Untouched rows should NOT be marked dirty
    for (const r of rows) {
      assert.equal(isLogsheetRowDirty(r), false);
    }

    const validation = validateLogsheetDraftRows(rows, {
      shiftType: "fixed",
      previousClosingMeter: 13253.1,
      nowMs: Date.parse("2026-12-29T10:00:00Z"),
    });
    assert.equal(validation.stats.dirtyCount, 0);
    assert.equal(validation.stats.enteredCount, 1);
    assert.equal(validation.stats.pendingCount, 1);
    assert.equal(validation.stats.unassignedCount, 1);
    assert.ok(validation.continuityWarnings[rows[0].rowKey]?.includes("+3.50h"));

    // Editing an unassigned row marks it dirty and validates required fields
    rows[2].operatorId = "op-c";
    assert.equal(isLogsheetRowDirty(rows[2]), true);
    const vMissingMeters = validateLogsheetDraftRows(rows, {
      shiftType: "fixed",
      previousClosingMeter: 13253.1,
      nowMs: Date.parse("2026-12-29T10:00:00Z"),
    });
    assert.equal(vMissingMeters.stats.dirtyCount, 1);
    assert.equal(vMissingMeters.stats.errorCount, 1);

    // Gap > 0.05 without a remark fails validation; adding a remark passes
    rows[2].startMeterInput = "13265.5";
    rows[2].endMeterInput = "13268.5";
    const vGapMissingRemark = validateLogsheetDraftRows(rows, {
      shiftType: "fixed",
      previousClosingMeter: 13253.1,
      nowMs: Date.parse("2026-12-29T10:00:00Z"),
    });
    assert.equal(vGapMissingRemark.stats.errorCount, 1);

    rows[2].remarks = "Gap verified";
    const vValid = validateLogsheetDraftRows(rows, {
      shiftType: "fixed",
      previousClosingMeter: 13253.1,
      nowMs: Date.parse("2026-12-29T10:00:00Z"),
    });
    assert.equal(vValid.stats.dirtyCount, 1);
    assert.equal(vValid.stats.errorCount, 0);
    assert.equal(vValid.stats.totalRunningHours, 7.5);

    // Zero running hours without Breakdown/Standby requires a remark >= 5 chars
    rows[2].startMeterInput = "13261.1";
    rows[2].endMeterInput = "13261.1";
    rows[2].remarks = "ok";
    const vZeroInvalid = validateLogsheetDraftRows(rows, {
      shiftType: "fixed",
      previousClosingMeter: 13253.1,
      nowMs: Date.parse("2026-12-29T10:00:00Z"),
    });
    assert.equal(vZeroInvalid.stats.errorCount, 1);

    rows[2].remarks = "Power outage stopped machine";
    const vZeroValid = validateLogsheetDraftRows(rows, {
      shiftType: "fixed",
      previousClosingMeter: 13253.1,
      nowMs: Date.parse("2026-12-29T10:00:00Z"),
    });
    assert.equal(vZeroValid.stats.errorCount, 0);
  });

  it("calculates variable-shift OT from start/end times and validates breakdown start/end times", () => {
    const payload: LogsheetEditorPayload = {
      today_ist: "2026-12-29",
      machine: {
        id: "11111111-1111-4111-8111-111111111111",
        machine_id: "M/C-0010",
        machine_name: "JCB 3DX",
        model: "3DX",
        serial_number: "9900",
        hour_meter: 100,
        status: "rented",
        health_status: "active",
        client_id: "33333333-3333-4333-8333-333333333333",
        site_id: null,
        city: "Pune",
        state: "Maharashtra",
      },
      client: {
        id: "33333333-3333-4333-8333-333333333333",
        code: "VAR-1",
        company_name: "Variable Client",
        shift_type: "variable",
        machine_type: "fixed",
        city: "Pune",
        state: "Maharashtra",
        maintenance_allowance_minutes: 0,
      },
      previous_closing: null,
      shift_codes: [],
      assignments: [],
      logs: [],
    };

    const rows = buildLogsheetDraftRows(payload, "2026-11-01", "2026-11-01");
    assert.equal(rows.length, 1);
    const row = rows[0];
    row.operatorId = "op-1";
    row.startMeterInput = "100";
    row.endMeterInput = "108";

    // 09:00 -> 19:30 = 10.5h -> 2.5h OT
    assert.equal(
      calculateLogsheetVariableOvertime(rows, row.rowKey, "09:00", "19:30"),
      "2.5"
    );
    // Overnight 22:00 -> 08:00 = 10h -> 2h OT
    assert.equal(
      calculateLogsheetVariableOvertime(rows, row.rowKey, "22:00", "08:00"),
      "2"
    );
    // Standard 8h 09:00 -> 17:00 = 0h OT
    assert.equal(
      calculateLogsheetVariableOvertime(rows, row.rowKey, "09:00", "17:00"),
      "0"
    );

    // Breakdown toggle enabled without start/end times triggers validation error
    row.isBreakdown = true;
    row.breakdownStartTime = "";
    row.breakdownEndTime = "";
    const missingBkd = validateLogsheetDraftRows(rows, {
      shiftType: "variable",
      previousClosingMeter: null,
      nowMs: Date.parse("2026-12-29T10:00:00Z"),
    });
    assert.equal(missingBkd.stats.errorCount, 1);
    assert.ok(
      missingBkd.rowErrors[row.rowKey]?.some((e) =>
        e.includes("Enter breakdown times")
      )
    );

    // Valid breakdown inside shift window passes
    row.breakdownStartTime = "11:00";
    row.breakdownEndTime = "12:30";
    const validBkd = validateLogsheetDraftRows(rows, {
      shiftType: "variable",
      previousClosingMeter: null,
      nowMs: Date.parse("2026-12-29T10:00:00Z"),
    });
    assert.equal(validBkd.stats.errorCount, 0);
  });
});
