import test from "node:test";
import assert from "node:assert/strict";
import {
  getClientOperatingModelMeta,
  parseOperationalErrorMessage,
  resolveOperatorEntryConstraints,
} from "./shift.ts";
import { serializeClientFilter } from "./client-keys.ts";

test("Scenario 1: Fixed Machine + Fixed Shift locks both machine and shift for operator", () => {
  const c = resolveOperatorEntryConstraints({
    clientShiftType: "fixed",
    clientMachineType: "fixed",
    assignedMachineCount: 1,
    siteMachineCount: 2,
    assignedShiftCodes: ["A"],
    isAssistedOverride: false,
  });
  assert.equal(c.quadrant, "fixed_fixed");
  assert.equal(c.machineType, "fixed");
  assert.equal(c.shiftType, "fixed");
  assert.equal(c.isMachineLocked, true);
  assert.equal(c.canChangeMachine, false);
  assert.equal(c.isRestrictedToAssignedMachines, true);
  assert.equal(c.isShiftLocked, true);
  assert.equal(c.canEditShiftTimes, false);
  assert.deepEqual(c.allowedShiftCodes, ["A"]);
});

test("Scenario 1b: Fixed Machine with multiple assigned machines unlocks dropdown among assigned subset", () => {
  const c = resolveOperatorEntryConstraints({
    clientShiftType: "fixed",
    clientMachineType: "fixed",
    assignedMachineCount: 2,
    siteMachineCount: 5,
    assignedShiftCodes: ["A"],
    isAssistedOverride: false,
  });
  assert.equal(c.machineType, "fixed");
  assert.equal(c.isMachineLocked, false);
  assert.equal(c.canChangeMachine, true);
  assert.equal(c.isRestrictedToAssignedMachines, true);
  assert.equal(c.isShiftLocked, true);
});

test("Scenario 2: Variable Machine + Fixed Shift allows any rented client machine while locking fixed shift", () => {
  const c = resolveOperatorEntryConstraints({
    clientShiftType: "fixed",
    clientMachineType: "variable",
    assignedMachineCount: 1,
    siteMachineCount: 4,
    assignedShiftCodes: ["A"],
    isAssistedOverride: false,
  });
  assert.equal(c.quadrant, "variable_machine_fixed_shift");
  assert.equal(c.machineType, "variable");
  assert.equal(c.shiftType, "fixed");
  assert.equal(c.isMachineLocked, false);
  assert.equal(c.canChangeMachine, true);
  assert.equal(c.isRestrictedToAssignedMachines, false);
  assert.equal(c.isShiftLocked, true);
  assert.deepEqual(c.allowedShiftCodes, ["A"]);
});

test("Scenario 3: Fixed Machine + Variable Shift locks machine while allowing flexible times", () => {
  const c = resolveOperatorEntryConstraints({
    clientShiftType: "variable",
    clientMachineType: "fixed",
    assignedMachineCount: 1,
    siteMachineCount: 3,
    assignedShiftCodes: [],
    isAssistedOverride: false,
  });
  assert.equal(c.quadrant, "fixed_machine_variable_shift");
  assert.equal(c.machineType, "fixed");
  assert.equal(c.shiftType, "variable");
  assert.equal(c.isMachineLocked, true);
  assert.equal(c.isRestrictedToAssignedMachines, true);
  assert.equal(c.isShiftLocked, false);
  assert.equal(c.canEditShiftTimes, true);
  assert.deepEqual(c.allowedShiftCodes, []);
});

test("Scenario 4: Variable Machine + Variable Shift opens both client fleet and shift start/end times", () => {
  const c = resolveOperatorEntryConstraints({
    clientShiftType: "variable",
    clientMachineType: "variable",
    assignedMachineCount: 1,
    siteMachineCount: 4,
    assignedShiftCodes: [],
    isAssistedOverride: false,
  });
  assert.equal(c.quadrant, "variable_variable");
  assert.equal(c.machineType, "variable");
  assert.equal(c.shiftType, "variable");
  assert.equal(c.isMachineLocked, false);
  assert.equal(c.canChangeMachine, true);
  assert.equal(c.isRestrictedToAssignedMachines, false);
  assert.equal(c.isShiftLocked, false);
  assert.equal(c.canEditShiftTimes, true);
});

test("Privileged supervisor/manager overrides remain unlocked", () => {
  const c = resolveOperatorEntryConstraints({
    clientShiftType: "fixed",
    clientMachineType: "fixed",
    assignedMachineCount: 1,
    siteMachineCount: 3,
    assignedShiftCodes: ["A"],
    isAssistedOverride: true,
  });
  assert.equal(c.isRestrictedToAssignedMachines, false);
  assert.equal(c.isMachineLocked, false);
  assert.equal(c.isShiftLocked, false);
});

test("getClientOperatingModelMeta returns distinct metadata for all 4 quadrants", () => {
  const summaries = [
    getClientOperatingModelMeta("fixed", "fixed").summaryLabel,
    getClientOperatingModelMeta("variable", "fixed").summaryLabel,
    getClientOperatingModelMeta("fixed", "variable").summaryLabel,
    getClientOperatingModelMeta("variable", "variable").summaryLabel,
  ];
  assert.equal(new Set(summaries).size, 4);
});

test("parseOperationalErrorMessage translates matrix violation errors cleanly", () => {
  const fixedMachineErr = parseOperationalErrorMessage({
    code: "42501",
    details: "FORBIDDEN_FIXED_MACHINE_SCOPE",
    message: "Fixed-machine clients only allow shift logs for your supervisor-assigned equipment.",
  });
  assert.equal(fixedMachineErr.code, "FORBIDDEN_FIXED_MACHINE_SCOPE");
  assert.equal(fixedMachineErr.title, "Machine Locked");

  const fixedShiftErr = parseOperationalErrorMessage({
    code: "23514",
    details: "FORBIDDEN_FIXED_SHIFT_OVERRIDE",
    message: "You are assigned to Shift A on this fixed-shift client and cannot change shift.",
  });
  assert.equal(fixedShiftErr.code, "FORBIDDEN_FIXED_SHIFT_OVERRIDE");
  assert.equal(fixedShiftErr.title, "Shift Locked");
});

test("serializeClientFilter encodes shiftType and machineType deterministically", () => {
  const k1 = serializeClientFilter({ status: "active", machineType: "variable", shiftType: "fixed" });
  const k2 = serializeClientFilter({ status: "active", machineType: "fixed", shiftType: "variable" });
  assert.notEqual(k1, k2);
  assert.match(k1, /machineType=variable/);
  assert.match(k1, /shiftType=fixed/);
});
