import test from "node:test";
import assert from "node:assert/strict";
import {
  buildOperationsSearchOrClause,
  normalizeOperationsSearchTerm,
  operationsSearchPattern,
  OPERATIONS_SEARCH_MIN_LENGTH,
} from "./search.ts";

test("blank and whitespace-only terms are a no-op", () => {
  assert.equal(normalizeOperationsSearchTerm(null), null);
  assert.equal(normalizeOperationsSearchTerm("   "), null);
  assert.equal(normalizeOperationsSearchTerm("\n\t  \r"), null);
  assert.equal(buildOperationsSearchOrClause({ term: "   " }), null);
});

test("terms shorter than the documented minimum are ignored", () => {
  assert.equal(OPERATIONS_SEARCH_MIN_LENGTH, 2);
  assert.equal(normalizeOperationsSearchTerm("a"), null);
  assert.equal(normalizeOperationsSearchTerm(" ab "), "ab");
});

test("case is preserved and whitespace runs collapse", () => {
  assert.equal(normalizeOperationsSearchTerm("  Volvo   XC90  "), "Volvo XC90");
  assert.equal(operationsSearchPattern("Volvo"), "%Volvo%");
});

test("PostgREST structural characters and LIKE wildcards are neutralised", () => {
  const payload = 'a,b(c)%d_e"f\\g\nh';
  const term = normalizeOperationsSearchTerm(payload);
  assert.ok(term);
  assert.equal(/[,()"\\%_*]/.test(term), false);
  const clause = buildOperationsSearchOrClause({ term: payload });
  assert.ok(clause);
  assert.equal(clause.includes("remarks.ilike.%a b c d e f g h%"), true);
  // No injected group or extra field survives.
  assert.equal(clause.includes("d_e"), false);
  assert.equal(clause.includes("g\n"), false);
});

test("single term ORs the same four text fields on Web and Native", () => {
  const clause = buildOperationsSearchOrClause({ term: "pump" })!;
  assert.deepEqual(clause.split(","), [
    "remarks.ilike.%pump%",
    "location.ilike.%pump%",
    "shift.ilike.%pump%",
    "shift_code.ilike.%pump%",
  ]);
});

test("entity ids are deduplicated and appended in stable order", () => {
  const clause = buildOperationsSearchOrClause({
    term: "acme",
    machineIds: ["m2", "m1", "m2"],
    operatorIds: ["u1"],
    clientIds: ["c1", "c1"],
  })!;
  assert.equal(clause.endsWith("machine_id.in.(m2,m1),operator_id.in.(u1),client_id.in.(c1)"), true);
});

test("clause is null when only ids would be present and term is blank", () => {
  assert.equal(buildOperationsSearchOrClause({ term: " ", machineIds: ["m1"] }), null);
});
