import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDailyShiftOperators,
  compareLogsByShiftOrder,
  getOperationShiftOrderWeight,
  matchesClientSiteFilter,
  resolveOperationShiftCode,
} from "./operations-daily-logs.ts";

test("shift order weight orders S1/A < S2/B < S3/C < C2 < S4/D", () => {
  assert.ok(
    getOperationShiftOrderWeight({ shift_code: "A" }) <
      getOperationShiftOrderWeight({ shift_code: "B" })
  );
  assert.ok(
    getOperationShiftOrderWeight({ shift_code: "B" }) <
      getOperationShiftOrderWeight({ shift_code: "C" })
  );
  assert.ok(
    getOperationShiftOrderWeight({ shift_code: "C" }) <
      getOperationShiftOrderWeight({ shift_code: "C2" })
  );
  assert.ok(
    getOperationShiftOrderWeight({ shift_code: "C2" }) <
      getOperationShiftOrderWeight({ shift_code: "D" })
  );
  assert.equal(resolveOperationShiftCode({ shift_code: "Shift C2" }), "C2");
  assert.equal(resolveOperationShiftCode({ shift: "Shift A" }), "A");
});

test("buildDailyShiftOperators repeats identical operator names 1:1 per shift in shift order", () => {
  const unsorted = [
    { id: "l3", shift_code: "C", start_time: "18:00", operator: { full_name: "Ramesh Kumar" } },
    { id: "l2", shift_code: "B", start_time: "12:00", operator: { full_name: "VAIBHAV CHAuhannn" } },
    { id: "l1", shift_code: "A", start_time: "06:00", operator: { full_name: "VAIBHAV CHAuhannn" } },
  ];

  const sorted = [...unsorted].sort(compareLogsByShiftOrder);
  const res = buildDailyShiftOperators(sorted);

  assert.equal(res.shiftsDisplay, "A/B/C");
  assert.deepEqual(res.operatorNames, [
    "VAIBHAV CHAuhannn",
    "VAIBHAV CHAuhannn",
    "Ramesh Kumar",
  ]);
  assert.equal(
    res.operatorsDisplay,
    "VAIBHAV CHAuhannn, VAIBHAV CHAuhannn, Ramesh Kumar"
  );
});

test("buildDailyShiftOperators handles same operator across A, B, and C2 (3 shifts)", () => {
  const logs = [
    { id: "1", shift_code: "A", operator: { full_name: "VAIBHAV CHAuhannn" } },
    { id: "2", shift_code: "B", operator: { full_name: "VAIBHAV CHAuhannn" } },
    { id: "3", shift_code: "C2", operator: { full_name: "VAIBHAV CHAuhannn" } },
  ].sort(compareLogsByShiftOrder);

  const res = buildDailyShiftOperators(logs);
  assert.equal(res.shiftsDisplay, "A/B/C2");
  assert.equal(res.operatorNames.length, 3);
  assert.deepEqual(res.operatorNames, [
    "VAIBHAV CHAuhannn",
    "VAIBHAV CHAuhannn",
    "VAIBHAV CHAuhannn",
  ]);
});

test("matchesClientSiteFilter handles explicit site_id UUID and legacy site_id=null location rows", () => {
  const siteId = "11111111-1111-4111-8111-111111111111";
  const otherSiteId = "22222222-2222-4222-8222-222222222222";
  const siteRecord = {
    id: siteId,
    site_name: "Unit 1",
    street: "Plot 45, Industrial Area",
    city: "Rayagada",
    is_default: true,
  };

  assert.equal(
    matchesClientSiteFilter({ site_id: siteId, location: "Other" }, siteId, siteRecord),
    true
  );
  assert.equal(
    matchesClientSiteFilter({ site_id: otherSiteId, location: "Rayagada" }, siteId, siteRecord),
    false
  );
  assert.equal(
    matchesClientSiteFilter(
      { site_id: null, location: "Plot 45, Industrial Area, Rayagada" },
      siteId,
      siteRecord,
      { totalClientSitesCount: 2 }
    ),
    true
  );
  assert.equal(
    matchesClientSiteFilter(
      { site_id: null, location: "Unrelated Town" },
      siteId,
      siteRecord,
      { totalClientSitesCount: 2 }
    ),
    false
  );
  assert.equal(
    matchesClientSiteFilter({ site_id: null, location: "" }, siteId, siteRecord, {
      totalClientSitesCount: 1,
    }),
    true
  );
});
