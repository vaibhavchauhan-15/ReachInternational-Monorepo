import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  HMR_ERROR_CODES,
  isZeroRunningHoursEntry,
  isZeroRunningHoursWithoutReason,
  resolveChronologicalHmrBoundsFromLogs,
  stripBreakdownPrefixForRemarks,
  validateHmrEntryBounds,
  type HmrTimelineLogCandidate,
} from "./hmr-bounds.ts";

describe("hmr-bounds utilities", () => {
  it("strips breakdown duration prefix before checking remark length", () => {
    assert.equal(stripBreakdownPrefixForRemarks(null), "");
    assert.equal(
      stripBreakdownPrefixForRemarks("[Breakdown Duration: 1h:00min] Hydraulic hose burst"),
      "Hydraulic hose burst"
    );
    assert.equal(stripBreakdownPrefixForRemarks("[Breakdown Duration: 1h]"), "");
  });

  it("identifies non-breakdown, non-standby zero running hours requiring a >= 5 char remark", () => {
    assert.equal(
      isZeroRunningHoursEntry({ startMeter: 100, endMeter: 100, isStandby: false, isBreakdown: false }),
      true
    );
    assert.equal(
      isZeroRunningHoursEntry({ startMeter: 100, endMeter: 100, isStandby: true, isBreakdown: false }),
      false
    );
    assert.equal(
      isZeroRunningHoursEntry({ startMeter: 100, endMeter: 100, isStandby: false, isBreakdown: true }),
      false
    );

    assert.equal(
      isZeroRunningHoursWithoutReason({
        startMeter: 100,
        endMeter: 100,
        isStandby: false,
        isBreakdown: false,
        remarks: "ok",
      }),
      true
    );
    assert.equal(
      isZeroRunningHoursWithoutReason({
        startMeter: 100,
        endMeter: 100,
        isStandby: false,
        isBreakdown: false,
        remarks: "[Breakdown Duration: 1h]   ",
      }),
      true
    );
    assert.equal(
      isZeroRunningHoursWithoutReason({
        startMeter: 100,
        endMeter: 100,
        isStandby: false,
        isBreakdown: false,
        remarks: "Client halted lifting for power shut",
      }),
      false
    );
  });

  it("resolves exact chronological prev_log and next_log for Shift A backfill after Shift B", () => {
    const machineId = "mach-1";
    const logs: HmrTimelineLogCandidate[] = [
      {
        id: "dec24-c",
        machine_id: machineId,
        log_date: "2026-12-24",
        start_time: "22:00",
        end_time: "06:00",
        start_meter: 992,
        end_meter: 1000,
        shift_code: "C",
      },
      {
        id: "dec25-b",
        machine_id: machineId,
        log_date: "2026-12-25",
        start_time: "14:00",
        end_time: "22:00",
        start_meter: 1008,
        end_meter: 1016,
        shift_code: "B",
      },
    ];

    // Inserting Dec 25 Shift A between Dec 24 Shift C and Dec 25 Shift B
    const boundsA = resolveChronologicalHmrBoundsFromLogs({
      logs,
      machineId,
      logDate: "2026-12-25",
      startTime: "06:00",
      shiftCode: "A",
      machineHourMeter: 1016,
    });
    assert.equal(boundsA.prev_log?.id, "dec24-c");
    assert.equal(boundsA.min_start_meter, 1000);
    assert.equal(boundsA.recommended_start_meter, 1000);
    assert.equal(boundsA.next_log?.id, "dec25-b");
    assert.equal(boundsA.max_end_meter, 1008);
    assert.equal(boundsA.has_legacy_chain_inversion, false);

    // Inserting Dec 25 Shift C after Shift B already exists
    const boundsC = resolveChronologicalHmrBoundsFromLogs({
      logs,
      machineId,
      logDate: "2026-12-25",
      startTime: "22:00",
      shiftCode: "C",
      machineHourMeter: 1016,
    });
    assert.equal(boundsC.prev_log?.id, "dec25-b");
    assert.equal(boundsC.min_start_meter, 1016);
    assert.equal(boundsC.recommended_start_meter, 1016);
    assert.equal(boundsC.next_log, null);
    assert.equal(boundsC.max_end_meter, null);

    // Editing an earlier date before any existing log sets has_future_logs_only and clears stale future machine_hour_meter
    const boundsBeforeAll = resolveChronologicalHmrBoundsFromLogs({
      logs,
      machineId,
      logDate: "2026-12-24",
      startTime: "06:00",
      shiftCode: "A",
      machineHourMeter: 1016,
    });
    assert.equal(boundsBeforeAll.prev_log, null);
    assert.equal(boundsBeforeAll.next_log?.id, "dec24-c");
    assert.equal(boundsBeforeAll.max_end_meter, 992);
    assert.equal(boundsBeforeAll.has_future_logs_only, true);
    assert.equal(boundsBeforeAll.recommended_start_meter, null);
  });

  it("enforces role-based continuity lock, staff remarks, next-shift ceiling, and zero-HMR remarks", () => {
    const bounds = {
      min_start_meter: 1000,
      max_end_meter: 1008,
      has_legacy_chain_inversion: false,
      prev_log: null,
      next_log: null,
    };

    // Regression fails for both operator and staff
    const reg = validateHmrEntryBounds({
      startMeter: 999,
      endMeter: 1005,
      isStaffRole: true,
      bounds,
    });
    assert.equal(reg.isValid, false);
    assert.equal(reg.blockingCode, HMR_ERROR_CODES.CONTINUITY_REGRESSION);

    // Forward jump blocks operators even with remarks
    const opGap = validateHmrEntryBounds({
      startMeter: 1002,
      endMeter: 1008,
      isStaffRole: false,
      remarks: "Walked machine",
      bounds,
    });
    assert.equal(opGap.isValid, false);
    assert.equal(opGap.blockingCode, HMR_ERROR_CODES.CONTINUITY_MISMATCH);

    // Forward jump requires >=5 char remark for staff, then succeeds with warning
    const staffNoRemark = validateHmrEntryBounds({
      startMeter: 1002,
      endMeter: 1008,
      isStaffRole: true,
      remarks: "",
      bounds,
    });
    assert.equal(staffNoRemark.isValid, false);
    assert.equal(staffNoRemark.blockingCode, HMR_ERROR_CODES.GAP_REMARKS_REQUIRED);

    const staffOk = validateHmrEntryBounds({
      startMeter: 1002,
      endMeter: 1008,
      isStaffRole: true,
      remarks: "Relocation tested offline",
      bounds,
    });
    assert.equal(staffOk.isValid, true);
    assert.equal(staffOk.isGapOverriddenByStaff, true);
    assert.ok(staffOk.continuityWarning);

    // Exceeding next shift Start HMR blocks entry
    const overlapNext = validateHmrEntryBounds({
      startMeter: 1000,
      endMeter: 1009,
      isStaffRole: true,
      bounds,
    });
    assert.equal(overlapNext.isValid, false);
    assert.equal(overlapNext.blockingCode, HMR_ERROR_CODES.NEXT_SHIFT_OVERLAP);

    // Zero running hours without Breakdown/Standby requires >=5 char remark
    const zeroNoRemark = validateHmrEntryBounds({
      startMeter: 1000,
      endMeter: 1000,
      isStaffRole: false,
      isBreakdown: false,
      isStandby: false,
      remarks: "",
      bounds,
    });
    assert.equal(zeroNoRemark.isValid, false);
    assert.equal(zeroNoRemark.blockingCode, HMR_ERROR_CODES.ZERO_HMR_REMARKS_REQUIRED);

    const zeroWithRemark = validateHmrEntryBounds({
      startMeter: 1000,
      endMeter: 1000,
      isStaffRole: false,
      isBreakdown: false,
      isStandby: false,
      remarks: "Power shut at site",
      bounds,
    });
    assert.equal(zeroWithRemark.isValid, true);
    assert.ok(zeroWithRemark.continuityWarning);

    // Negative / over max cap (>1,000,000) / invalid NaN bounds
    const neg = validateHmrEntryBounds({
      startMeter: -1,
      endMeter: 5,
      isStaffRole: true,
    });
    assert.equal(neg.isValid, false);
    assert.equal(neg.blockingCode, "INVALID_METER");

    const overMax = validateHmrEntryBounds({
      startMeter: 1000001,
      endMeter: 1000005,
      isStaffRole: true,
    });
    assert.equal(overMax.isValid, false);
    assert.equal(overMax.blockingCode, "METER_LIMIT_EXCEEDED");
  });
});
