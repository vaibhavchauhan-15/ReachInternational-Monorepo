import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SEARCH_DEBOUNCE_MS,
  MAX_SEARCH_QUERY_LENGTH,
  normalizeSearchQuery,
  sanitizeSearchInput,
  tokenizeSearchQuery,
  buildSmartSearchTokenClauses,
  buildSmartSearchOrClause,
  extractMonitorRowSearchFields,
  dedupeAndIndexHybridPool,
  dedupeHybridItems,
  queryPreIndexedHybridSearch,
  mergeHybridSearchDisplay,
  filterItemsBySearch,
} from "./search.ts";
import { getMonitorRowIdentityKey } from "./shift.ts";

test("DEFAULT_SEARCH_DEBOUNCE_MS is ~250ms and sanitizeSearchInput neutralizes operators", () => {
  assert.equal(DEFAULT_SEARCH_DEBOUNCE_MS, 250);
  assert.equal(sanitizeSearchInput("  raj,(test)%_*\n  kumar "), "raj test kumar");
  assert.equal(sanitizeSearchInput("a".repeat(300)).length, MAX_SEARCH_QUERY_LENGTH);
  assert.deepEqual(tokenizeSearchQuery("  Raj   JCB   raj "), ["Raj", "JCB"]);
});

test("buildSmartSearchTokenClauses uses fast prefix on 1-char and multi-token AND on spaces", () => {
  assert.deepEqual(buildSmartSearchTokenClauses("", ["full_name", "phone"]), []);
  assert.deepEqual(
    buildSmartSearchTokenClauses("r", ["full_name", "phone", "city"], { prefixColumns: ["full_name"] }),
    ["full_name.ilike.r%"]
  );
  assert.deepEqual(
    buildSmartSearchTokenClauses("vikram jcb", ["operator_name", "machine_code"]),
    [
      "operator_name.ilike.%vikram%,machine_code.ilike.%vikram%",
      "operator_name.ilike.%jcb%,machine_code.ilike.%jcb%",
    ]
  );
  assert.equal(
    buildSmartSearchOrClause("jcb", ["machine_id", "model"]),
    "machine_id.ilike.%jcb%,model.ilike.%jcb%"
  );
});

test("extractMonitorRowSearchFields includes all 10 monitor searchable dimensions", () => {
  const fields = extractMonitorRowSearchFields({
    operator_name: "Vikram Singh",
    operator_phone: "+91 9812345678",
    operator_employee_id: "EMP-001",
    machine_code: "M-04",
    machine_serial_number: "SN999",
    machine_model: "JCB 3DX",
    client_name: "Tata Infra",
    client_code: "TATA",
    client_city: "Pune",
    site_name: "Yard A",
  });
  assert.equal(fields.length, 10);
  assert.equal(fields[0], "Vikram Singh");
  assert.equal(fields[9], "Yard A");
});

test("mergeHybridSearchDisplay gives 0ms instant local results then seamlessly switches to server results", () => {
  const page1 = [
    { id: "1", name: "Mohan Singh", code: "M-01" },
    { id: "2", name: "Rajesh Kumar", code: "JCB-02" },
  ];
  const page2Extra = [
    { id: "3", name: "Ramesh Yadav", code: "JCB-09" },
  ];

  // 1. Blank query returns baseItems untouched
  const blank = mergeHybridSearchDisplay({
    localQuery: "",
    committedQuery: "",
    baseItems: page1,
    serverItems: page2Extra,
    extractSearchFields: (r) => [r.name, r.code],
  });
  assert.equal(blank.isSearchActive, false);
  assert.equal(blank.displayItems.length, 2);

  // 2. While user is still typing ("ra" local, "" committed): 0ms local filter across base + cachedPool
  const typing = mergeHybridSearchDisplay({
    localQuery: "ra",
    committedQuery: "",
    baseItems: page1,
    cachedPool: page2Extra,
    serverItems: null,
    extractSearchFields: (r) => [r.name, r.code],
  });
  assert.equal(typing.isSearchActive, true);
  assert.equal(typing.isShowingServerResults, false);
  assert.deepEqual(typing.displayItems.map((i) => i.id), ["2", "3"]);

  // 3. Multi-word query works instantaneously ("ramesh jcb")
  const multi = mergeHybridSearchDisplay({
    localQuery: "ramesh jcb",
    committedQuery: "",
    baseItems: page1,
    cachedPool: page2Extra,
    serverItems: null,
    extractSearchFields: (r) => [r.name, r.code],
  });
  assert.deepEqual(multi.displayItems.map((i) => i.id), ["3"]);

  // 4. Once server catches up (case-insensitively), authoritative server results win
  const synced = mergeHybridSearchDisplay({
    localQuery: "JCB",
    committedQuery: "jcb",
    baseItems: page1,
    serverItems: [...page2Extra, ...page2Extra],
    extractSearchFields: (r) => [r.name, r.code],
  });
  assert.equal(synced.isShowingServerResults, true);
  assert.deepEqual(synced.displayItems.map((i) => i.id), ["3"]);
});

test("getMonitorRowIdentityKey prevents duplicate unlogged monitor rows regardless of list position", () => {
  const unloggedBreakdownRow = {
    machine_id: "m-1",
    shift_code: "S1",
    operator_id: "op-vaibhav",
    operator_name: "VAIBHAV CHauhannn",
    log_id: null,
    status: "pending",
    client_shift_type: "fixed",
  };
  const otherRows = [
    { machine_id: "m-2", shift_code: "S1", operator_id: null, operator_name: "Unassigned", log_id: null, client_shift_type: "fixed" },
    { machine_id: "m-3", shift_code: "S1", operator_id: null, operator_name: "Unassigned", log_id: null, client_shift_type: "fixed" },
  ];

  assert.equal(
    getMonitorRowIdentityKey(unloggedBreakdownRow),
    "m-1-S1"
  );

  // Even when the same unlogged row appears at different indices across base/cached/server arrays,
  // deduplication emits exactly 1 match (zero duplicate rows).
  const indexed = dedupeAndIndexHybridPool({
    baseItems: [...otherRows, unloggedBreakdownRow],
    cachedPool: [unloggedBreakdownRow, ...otherRows],
    serverItems: [{ ...unloggedBreakdownRow }],
    extractSearchFields: extractMonitorRowSearchFields,
    getId: (row) => getMonitorRowIdentityKey(row),
  });
  const result = queryPreIndexedHybridSearch({
    localQuery: "vaibhav",
    committedQuery: "",
    baseItems: [...otherRows, unloggedBreakdownRow],
    indexedPool: indexed,
    getId: (row) => getMonitorRowIdentityKey(row),
  });

  assert.equal(result.displayItems.length, 1);
  assert.equal(result.displayItems[0]?.operator_name, "VAIBHAV CHauhannn");
});

test("mergeHybridSearchDisplay ignores stale serverItems when serverQuery mismatches localQuery", () => {
  const allRows = [
    { id: "1", name: "Unassigned", machine: "M/C-0002" },
    { id: "2", name: "Ramesh Kumar", machine: "M/C-0005" },
    { id: "3", name: "VAIBHAV CHauhannn", machine: "M/C-0001" },
  ];

  // Simulates React Query keepPreviousData / debounced committedQuery advancing before network resolves:
  // serverItems still holds all 3 unfiltered rows from `serverQuery: ""`, while localQuery is "vaibhav".
  const inFlight = mergeHybridSearchDisplay({
    localQuery: "vaibhav",
    committedQuery: "vaibhav",
    baseItems: allRows,
    serverItems: allRows,
    serverQuery: "",
    extractSearchFields: (r) => [r.name, r.machine],
  });

  assert.equal(inFlight.isSearchActive, true);
  assert.equal(inFlight.isShowingServerResults, false);
  assert.deepEqual(inFlight.displayItems.map((r) => r.id), ["3"]);

  // Once server response arrives for "vaibhav", server results take over cleanly
  const resolved = mergeHybridSearchDisplay({
    localQuery: "vaibhav",
    committedQuery: "vaibhav",
    baseItems: allRows,
    serverItems: [allRows[2]],
    serverQuery: "VAIBHAV",
    extractSearchFields: (r) => [r.name, r.machine],
  });

  assert.equal(resolved.isShowingServerResults, true);
  assert.deepEqual(resolved.displayItems.map((r) => r.id), ["3"]);
});

test("dedupeHybridItems never duplicates objects lacking `.id` across shifting pools", () => {
  const payrollRowA = { operator_id: "op-1", full_name: "VAIBHAV CHauhannn" };
  const payrollRowB = { operator_id: "op-2", full_name: "Ramesh Kumar" };
  const anonObj = { label: "Boom Lift" };

  const dedupedPayroll = dedupeHybridItems([
    [payrollRowA, payrollRowB],
    [payrollRowB, { ...payrollRowA }],
  ]);
  assert.equal(dedupedPayroll.length, 2);

  // Even plain objects without id/operator_id/employee_id sharing object ref never duplicate
  const dedupedAnon = dedupeHybridItems([[anonObj], [{ label: "Other" }, anonObj]]);
  assert.equal(dedupedAnon.length, 2);
});

test("filterItemsBySearch supports diacritics, multi-token AND, and +91 phone digit matching", () => {
  const operators = [
    { id: "1", full_name: "José Martínez", phone: "85110 81037", emp: "EMP-0471" },
    { id: "2", full_name: "VAIBHAV CHauhannn", phone: "+91 85110 81037", emp: "EMP-0472" },
    { id: "3", full_name: "Amit Verma", phone: "9820012345", emp: "EMP-0334" },
  ];

  const extract = (o: (typeof operators)[number]) => [o.full_name, o.phone, o.emp];

  assert.deepEqual(
    filterItemsBySearch(operators, "jose 0471", extract).map((o) => o.id),
    ["1"]
  );
  assert.deepEqual(
    filterItemsBySearch(operators, "+918511081037 vaibhav", extract).map((o) => o.id),
    ["2"]
  );
  assert.deepEqual(
    filterItemsBySearch(operators, "8511081037", extract).map((o) => o.id),
    ["1", "2"]
  );
  assert.equal(normalizeSearchQuery("  José   MARTÍNEZ "), "jose martinez");
});
