import test from "node:test";
import assert from "node:assert/strict";
import {
  findOperatorOtherClientConflicts,
  formatOperatorClientConflictMessage,
  type OperatorClientAssignmentRef,
} from "./shift.ts";

test("allows multiple machines rented to the same client with zero conflicts", () => {
  const activeAssignments: OperatorClientAssignmentRef[] = [
    {
      operatorId: "op-1",
      operatorName: "Ravi Kumar",
      clientId: "client-c1",
      clientName: "Apex Infra",
      machineId: "m-1",
      machineCode: "M1",
      shiftCode: "A",
      source: "machine",
    },
    {
      operatorId: "op-1",
      operatorName: "Ravi Kumar",
      clientId: "client-c1",
      clientName: "Apex Infra",
      machineId: "m-2",
      machineCode: "M2",
      shiftCode: "B",
      source: "machine",
    },
    {
      operatorId: "op-1",
      operatorName: "Ravi Kumar",
      clientId: "client-c1",
      clientName: "Apex Infra",
      machineId: null,
      source: "client",
    },
  ];

  const conflicts = findOperatorOtherClientConflicts({
    operatorIds: ["op-1"],
    targetClientId: "client-c1",
    activeAssignments,
  });

  assert.deepEqual(conflicts, []);
});

test("detects conflict when operator has machine assignment on a different client", () => {
  const activeAssignments: OperatorClientAssignmentRef[] = [
    {
      operatorId: "op-1",
      operatorName: "Deepak Patel",
      clientId: "client-c1",
      clientName: "Client One",
      machineId: "m-1",
      machineCode: "M1",
      shiftCode: "A",
      source: "machine",
    },
    // Duplicate ref to verify machine deduplication
    {
      operatorId: "op-1",
      operatorName: "Deepak Patel",
      clientId: "client-c1",
      clientName: "Client One",
      machineId: "m-1",
      machineCode: "M1",
      shiftCode: "A",
      source: "machine",
    },
  ];

  const conflicts = findOperatorOtherClientConflicts({
    operatorIds: ["op-1"],
    targetClientId: "client-c2",
    activeAssignments,
  });

  assert.equal(conflicts.length, 1);
  assert.deepEqual(conflicts[0], {
    operatorId: "op-1",
    operatorName: "Deepak Patel",
    existingClientId: "client-c1",
    existingClientName: "Client One",
    conflictingMachines: [
      {
        machineId: "m-1",
        machineCode: "M1",
        shiftCode: "A",
      },
    ],
    hasClientLevelAssignment: false,
  });
});

test("detects conflict for client-level roster assignment (coa) and combined coa + oma", () => {
  const activeAssignments: OperatorClientAssignmentRef[] = [
    {
      operatorId: "op-coa",
      operatorName: "Suresh Yadav",
      clientId: "client-c1",
      clientName: "Client One",
      machineId: null,
      source: "client",
    },
    {
      operatorId: "op-both",
      operatorName: "Manoj Verma",
      clientId: "client-c1",
      clientName: "Client One",
      machineId: null,
      source: "client",
    },
    {
      operatorId: "op-both",
      operatorName: "Manoj Verma",
      clientId: "client-c1",
      clientName: "Client One",
      machineId: "m-10",
      machineCode: "M10",
      source: "machine",
    },
  ];

  const conflicts = findOperatorOtherClientConflicts({
    operatorIds: ["op-coa", "op-both", "op-coa"],
    targetClientId: "client-c2",
    activeAssignments,
  });

  assert.equal(conflicts.length, 2);
  assert.equal(conflicts[0]?.operatorId, "op-coa");
  assert.equal(conflicts[0]?.hasClientLevelAssignment, true);
  assert.deepEqual(conflicts[0]?.conflictingMachines, []);

  assert.equal(conflicts[1]?.operatorId, "op-both");
  assert.equal(conflicts[1]?.hasClientLevelAssignment, true);
  assert.deepEqual(conflicts[1]?.conflictingMachines, [
    { machineId: "m-10", machineCode: "M10", shiftCode: null },
  ]);
});

test("ignores excluded machines, unrented target client, and unrented assignments", () => {
  const activeAssignments: OperatorClientAssignmentRef[] = [
    {
      operatorId: "op-1",
      operatorName: "Karan",
      clientId: "client-c1",
      clientName: "Client One",
      machineId: "m-excluded",
      machineCode: "MEX",
      source: "machine",
    },
    {
      operatorId: "op-1",
      operatorName: "Karan",
      clientId: null,
      clientName: null,
      machineId: "m-yard",
      machineCode: "MYARD",
      source: "machine",
    },
  ];

  assert.deepEqual(
    findOperatorOtherClientConflicts({
      operatorIds: ["op-1"],
      targetClientId: "client-c2",
      activeAssignments,
      excludeMachineIds: ["m-excluded"],
    }),
    []
  );

  assert.deepEqual(
    findOperatorOtherClientConflicts({
      operatorIds: ["op-1"],
      targetClientId: null,
      activeAssignments,
    }),
    []
  );

  assert.deepEqual(
    findOperatorOtherClientConflicts({
      operatorIds: [],
      targetClientId: "client-c2",
      activeAssignments,
    }),
    []
  );
});

test("formats clear warning messages for UI confirmation dialogs", () => {
  const withMachines = formatOperatorClientConflictMessage(
    {
      operatorId: "op-1",
      operatorName: "Deepak Patel",
      existingClientId: "c1",
      existingClientName: "Client Alpha",
      conflictingMachines: [
        { machineId: "m1", machineCode: "M-001", shiftCode: "A" },
        { machineId: "m2", machineCode: "M-002", shiftCode: "B" },
      ],
      hasClientLevelAssignment: true,
    },
    "Client Beta"
  );

  assert.equal(
    withMachines,
    "Deepak Patel is currently assigned to Client Alpha (M-001, M-002). Each operator can only be assigned to one client at a time. Proceed to unassign them from Client Alpha before assigning to Client Beta?"
  );

  const clientOnly = formatOperatorClientConflictMessage({
    operatorId: "op-2",
    operatorName: "",
    existingClientId: "c1",
    existingClientName: "",
    conflictingMachines: [],
    hasClientLevelAssignment: true,
  });

  assert.equal(
    clientOnly,
    "This operator is currently assigned to another client. Each operator can only be assigned to one client at a time. Proceed to unassign them from another client before assigning?"
  );
});
