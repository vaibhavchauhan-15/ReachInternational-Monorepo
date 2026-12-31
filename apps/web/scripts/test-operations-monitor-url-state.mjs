import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import assert from "node:assert";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(__dirname, "..");

// Load the canonical URL-state module as real executable code (not a source regex).
const stateSource = fs.readFileSync(
  path.join(webRoot, "lib/operations/monitor-state.ts"),
  "utf8"
);
const stateJs = ts.transpileModule(stateSource, {
  compilerOptions: {
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
const stateModule = await import(
  `data:text/javascript;base64,${Buffer.from(stateJs, "utf8").toString("base64")}`
);
const {
  MONITOR_PAGE_SIZE,
  MONITOR_MAX_PAGE,
  MONITOR_MAX_QUERY_LENGTH,
  DEFAULT_MONITOR_SORT,
  DEFAULT_MONITOR_STATUS,
  parseMonitorUrlState,
  buildMonitorSearchParams,
  monitorStateKey,
  isDefaultMonitorState,
  isValidMonitorDate,
  isValidMonitorUuid,
  normalizeMonitorShiftCode,
} = stateModule;

let totalPassed = 0;
function check(description, fn) {
  try {
    fn();
    totalPassed++;
    console.log(`✔ [PASS] ${description}`);
  } catch (err) {
    console.error(`✖ [FAIL] ${description}`);
    console.error(err);
    process.exit(1);
  }
}

const UUID_A = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
const UUID_B = "9c858901-8a57-4791-81fe-4c455b099bc9";
const FULL_STATE = {
  date: "2026-02-14",
  endDate: undefined,
  machine: UUID_A,
  client: UUID_B,
  shift: "S2",
  status: "pending",
  q: "john doe",
  sort: "time_desc",
  page: 3,
};

console.log("================================================================");
console.log("  TEST: OPERATIONS MONITOR URL STATE & RSC ARCHITECTURE");
console.log("================================================================");

check("page size is 50 rows and the URL carries exactly one canonical state object", () => {
  assert.strictEqual(MONITOR_PAGE_SIZE, 50);
  assert.strictEqual(DEFAULT_MONITOR_SORT, "time_asc");
  assert.strictEqual(DEFAULT_MONITOR_STATUS, "all");
  const parsed = parseMonitorUrlState({});
  assert.deepStrictEqual(Object.keys(parsed).sort(), [
    "client", "date", "endDate", "machine", "page", "q", "shift", "sort", "status",
  ]);
  assert.ok(isDefaultMonitorState(parsed));
});

check("URL round-trip: date + machine + client + shift + status + q + sort + page survive build → parse", () => {
  const params = buildMonitorSearchParams(FULL_STATE);
  const roundTripped = parseMonitorUrlState(Object.fromEntries(params));
  assert.deepStrictEqual(roundTripped, FULL_STATE);
  assert.strictEqual(roundTripped.page, 3);
  assert.strictEqual(roundTripped.sort, "time_desc");
});

check("Back/Forward: any restored URL reproduces the identical canonical state (lossless and idempotent)", () => {
  const urls = [
    "",
    `date=2026-02-14`,
    `machine=${UUID_A}&client=${UUID_B}`,
    `shift=S1&status=entered&sort=machine_asc&page=7`,
    `from=2026-12-25&to=2026-12-31`,
    `q=acme+corp&page=2`,
    `date=2026-02-14&machine=${UUID_A}&client=${UUID_B}&shift=S2&status=pending&q=john+doe&sort=time_desc&page=3`,
  ];
  for (const url of urls) {
    const first = parseMonitorUrlState(Object.fromEntries(new URLSearchParams(url)));
    const second = parseMonitorUrlState(
      Object.fromEntries(buildMonitorSearchParams(first))
    );
    assert.deepStrictEqual(second, first, `state must be stable for "${url}"`);
    assert.strictEqual(monitorStateKey(second), monitorStateKey(first));
  }
});

check("Defaults are omitted from the URL so a reset restores the bare /operations URL", () => {
  const defaults = parseMonitorUrlState({});
  assert.strictEqual(buildMonitorSearchParams(defaults).toString(), "");
});

check("Invalid dates are rejected server-side and fall back to today", () => {
  for (const bad of ["2024-02-31", "2025-02-29", "2024-13-01", "2024-00-10", "01/02/2024", "2024-1-1", "abcd-ef-gh", "1800-01-01"]) {
    assert.strictEqual(parseMonitorUrlState({ date: bad }).date, undefined, `"${bad}" must be rejected`);
  }
  assert.strictEqual(isValidMonitorDate("2024-02-29"), true);
  assert.strictEqual(parseMonitorUrlState({ date: "2024-02-29" }).date, "2024-02-29");
});

check("Invalid machine/client UUIDs are rejected instead of being forwarded to the RPC", () => {
  for (const bad of ["not-a-uuid", "123", UUID_A.slice(0, -1), `${UUID_A}x`, "3f2504e0-4f89-41d3-9a0c-0305e82c33"]) {
    assert.strictEqual(parseMonitorUrlState({ machine: bad }).machine, undefined, `"${bad}" must be rejected`);
    assert.strictEqual(parseMonitorUrlState({ client: bad }).client, undefined, `"${bad}" must be rejected`);
  }
  assert.strictEqual(isValidMonitorUuid(UUID_A.toUpperCase()), true);
  assert.strictEqual(parseMonitorUrlState({ machine: UUID_A.toUpperCase() }).machine, UUID_A.toUpperCase());
});

check("Status / sort / page are enumerated and bounded; unknown values fall back to defaults", () => {
  assert.strictEqual(parseMonitorUrlState({ status: "breakdown" }).status, "breakdown");
  assert.strictEqual(parseMonitorUrlState({ status: "maintenance" }).status, "maintenance");
  assert.strictEqual(parseMonitorUrlState({ status: "unknown_status" }).status, "all");
  assert.strictEqual(parseMonitorUrlState({ status: "ENTERED" }).status, "entered");
  assert.strictEqual(parseMonitorUrlState({ sort: "drop" }).sort, "time_asc");
  assert.strictEqual(parseMonitorUrlState({ sort: "MACHINE_DESC" }).sort, "machine_desc");
  assert.strictEqual(parseMonitorUrlState({ page: "0" }).page, 1);
  assert.strictEqual(parseMonitorUrlState({ page: "-3" }).page, 1);
  assert.strictEqual(parseMonitorUrlState({ page: "abc" }).page, 1);
  assert.strictEqual(parseMonitorUrlState({ page: "1e9" }).page, 1);
  assert.strictEqual(parseMonitorUrlState({ page: "3" }).page, 3);
  assert.strictEqual(parseMonitorUrlState({ page: "999999" }).page, MONITOR_MAX_PAGE);
});

check("Search query is bounded and control characters cannot reach the RPC", () => {
  assert.strictEqual(parseMonitorUrlState({ q: "  a\u0000b   c  " }).q, "a b c");
  assert.strictEqual(parseMonitorUrlState({ q: "x".repeat(500) }).q.length, MONITOR_MAX_QUERY_LENGTH);
  assert.strictEqual(normalizeMonitorShiftCode("shift s1"), "S1");
  assert.strictEqual(normalizeMonitorShiftCode("variable"), "VARIABLE");
  assert.strictEqual(normalizeMonitorShiftCode("all"), undefined);
});

check("RSC page: URL is parsed once server-side and the roster is streamed inside Suspense", () => {
  const pageContent = fs.readFileSync(
    path.join(webRoot, "app/(app)/operations/page.tsx"),
    "utf8"
  );
  assert.match(pageContent, /await requirePermission\("machine\.view"\)/);
  assert.match(pageContent, /const searchParams = await props\.searchParams/);
  assert.match(pageContent, /const state = parseMonitorUrlState\(searchParams\)/);
  assert.match(pageContent, /<Suspense key=\{suspenseKey\} fallback=\{<MonitorSkeleton \/>\}>/);
  const clampedRange = parseMonitorUrlState({ from: "2026-11-01", to: "2026-12-31" });
  assert.strictEqual(clampedRange.date, "2026-11-01");
  assert.strictEqual(clampedRange.endDate, "2026-12-01");
  assert.match(pageContent, /const suspenseKey = `\$\{state\.date \?\? "today"\}\|\$\{state\.endDate \?\? ""\}`/);
  // No eager operator fan-out on the roster-critical path.
  assert.doesNotMatch(pageContent, /getActiveOperatorsForUser/);
});

check("Single fetch per (date, filters, page): RSC loads initial/filtered pages while hybrid search uses abortable /api/operations/monitor", () => {
  const sectionContent = fs.readFileSync(
    path.join(webRoot, "components/operations/monitor/MonitorSection.tsx"),
    "utf8"
  );
  assert.match(sectionContent, /import "server-only"/);
  assert.match(sectionContent, /getTodayShiftMonitorPage\(/);
  assert.match(sectionContent, /page: state\.page/);
  assert.match(sectionContent, /pageSize: MONITOR_PAGE_SIZE/);

  const tabContent = fs.readFileSync(
    path.join(webRoot, "components/operations/TodayShiftMonitorTab.tsx"),
    "utf8"
  );
  assert.doesNotMatch(tabContent, /getTodayShiftMonitorPage|get_today_shift_log_monitor|bypassCache/);
  assert.match(tabContent, /useHybridSearch/);
  assert.match(tabContent, /\/api\/operations\/monitor/);
  assert.doesNotMatch(tabContent, /router\.(push|replace)\(/);
  assert.match(tabContent, /useMonitorUrlWriter\(/);
  assert.match(tabContent, /write\(\{ page: page\.page \+ 1 \}\)/);

  const dalContent = fs.readFileSync(
    path.join(webRoot, "lib/data/operations/today-shift-monitor.ts"),
    "utf8"
  );
  // unstable_cache lives at module scope (never inside a function body) and is deduped
  // per request with cache().
  assert.match(dalContent, /^const getCachedShiftMonitorPage = unstable_cache\(/m);
  assert.match(dalContent, /export const getTodayShiftMonitorPage = cache\(/);
  assert.doesNotMatch(dalContent, /bypassCache/);
});

check("Skeleton geometry matches the loaded layout (CLS 0) and the footer announces progress", () => {
  const skeleton = fs.readFileSync(
    path.join(webRoot, "components/operations/monitor/MonitorSkeleton.tsx"),
    "utf8"
  );
  assert.doesNotMatch(skeleton, /"use client"/);
  assert.match(skeleton, /grid-cols-2 sm:grid-cols-3 lg:grid-cols-6/);
  assert.match(skeleton, /h-\[84px\]/);
  assert.match(skeleton, /h-\[68px\] sm:h-16/);
  assert.match(skeleton, /h-\[30px\]/);
  assert.match(skeleton, /h-\[52px\]/);
  assert.match(skeleton, /h-10/);
  assert.match(skeleton, /aria-busy="true"/);

  const footer = fs.readFileSync(
    path.join(webRoot, "components/operations/monitor/MonitorFooter.tsx"),
    "utf8"
  );
  assert.match(footer, /aria-live="polite"/);
  assert.match(footer, /aria-atomic="true"/);
  assert.match(footer, /Showing /);
  assert.match(footer, /of /);
  assert.match(footer, /Loading more/);
});

check("KPI status exclusivity & Web parity: monitor helpers, card, export modal, Excel export & empty state consume shared @reachinternational/utils rules", () => {
  const formatSrc = fs.readFileSync(path.join(webRoot, "lib/operations/monitor-format.ts"), "utf8");
  assert.match(formatSrc, /getEffectiveOperationsStatus/);
  assert.match(formatSrc, /isRosterRowBreakdown/);
  assert.match(formatSrc, /isRosterRowMaintenance/);

  const cardSrc = fs.readFileSync(path.join(webRoot, "components/operations/TodayShiftMonitorCard.tsx"), "utf8");
  assert.match(cardSrc, /getMonitorRowFlags/);
  assert.match(cardSrc, /isEntered && isBreakdown/);

  const exportModalSrc = fs.readFileSync(path.join(webRoot, "components/operations/TodayShiftExportModal.tsx"), "utf8");
  assert.match(exportModalSrc, /summarizeRoster\(rows\)/);
  assert.match(exportModalSrc, /getEffectiveOperationsStatus\(r\)/);

  const exportExcelSrc = fs.readFileSync(path.join(webRoot, "lib/utils/today-shift-export.ts"), "utf8");
  assert.match(exportExcelSrc, /summarizeRoster\(rows\)/);
  assert.match(exportExcelSrc, /getEffectiveOperationsStatus\(r\)/);

  const emptyStateSrc = fs.readFileSync(path.join(webRoot, "components/operations/monitor/MonitorEmptyState.tsx"), "utf8");
  assert.match(emptyStateSrc, /No Matching Shifts/);
  assert.match(emptyStateSrc, /No Shifts for Active Filters/);
});

check("Operations Monitor feedback fixes: DB-backed Client dropdown, uniform toolbar triggers, Activate & Assign CTA, Operator '-', no Machine Breakdown chip, single-line Timing", () => {
  // Runtime check on buildMonitorClientOptions via CJS VM execution
  const optionsSrc = fs.readFileSync(path.join(webRoot, "lib/operations/monitor-options.ts"), "utf8");
  const optionsJs = ts.transpileModule(optionsSrc, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const optionsMod = { exports: {} };
  const fakeReq = (id) => {
    if (id === "@reachinternational/utils") return { TODAY_SHIFT_KPI_LABELS: { total: "Total", pending: "Pending", entered: "Entered", unassigned: "Unassigned", breakdown: "Breakdown", maintenance: "Maintenance" } };
    return {};
  };
  new vm.Script(`(function(exports,require,module){${optionsJs}})`).runInThisContext()(optionsMod.exports, fakeReq, optionsMod);

  const clientOpts = optionsMod.exports.buildMonitorClientOptions(
    [{ client_id: "c1", client_name: "Afcons Infrastructure" }],
    [
      { id: "c1", company_name: "Afcons Infrastructure", status: "active" },
      { id: "c2", company_name: "Larsen & Toubro ECC", status: "active" },
      { id: "c3", company_name: "NCC Limited", status: "active" },
      { id: "c4", company_name: "Reliance Infrastructure EPC", status: "active" },
      { id: "c5", company_name: "Tata Projects Limited", status: "active" },
      { id: "c6", company_name: "Variable Client", status: "active" },
      { id: "c7", company_name: "Inactive Legacy Client", status: "inactive" },
    ]
  );
  assert.strictEqual(clientOpts[0].value, "all");
  assert.strictEqual(clientOpts[0].count, 6);
  assert.deepStrictEqual(
    clientOpts.slice(1).map((o) => o.label),
    [
      "Afcons Infrastructure",
      "Larsen & Toubro ECC",
      "NCC Limited",
      "Reliance Infrastructure EPC",
      "Tata Projects Limited",
      "Variable Client",
    ]
  );

  // Historical inactive client present on loaded rows is still retained
  const histOpts = optionsMod.exports.buildMonitorClientOptions(
    [{ client_id: "c7", client_name: "Inactive Legacy Client" }],
    [
      { id: "c1", company_name: "Afcons Infrastructure", status: "active" },
      { id: "c7", company_name: "Inactive Legacy Client", status: "inactive" },
    ]
  );
  assert.strictEqual(histOpts[0].count, 2);
  assert.ok(histOpts.some((o) => o.value === "c7"));

  const sectionSrc = fs.readFileSync(path.join(webRoot, "components/operations/monitor/MonitorSection.tsx"), "utf8");
  assert.match(sectionSrc, /getClientOptions\(\)/);
  assert.match(sectionSrc, /clients=\{activeClients\}/);

  const toolbarSrc = fs.readFileSync(path.join(webRoot, "components/operations/monitor/MonitorToolbar.tsx"), "utf8");
  assert.match(toolbarSrc, /variant="toolbar"/);
  const matchingUnifiedButtons = toolbarSrc.match(/h-11 lg:h-9 px-3 py-0 rounded-lg text-xs font-semibold/g) || [];
  assert.strictEqual(matchingUnifiedButtons.length, 3, "Status, Client, and Shift dropdowns must share uniform height/padding classes");

  const tableSrc = fs.readFileSync(path.join(webRoot, "components/operations/monitor/MonitorTable.tsx"), "utf8");
  assert.match(tableSrc, /isUnassigned \?\s*\(\s*<span className="text-muted-foreground\/60">-<\/span>/);
  assert.doesNotMatch(tableSrc, /Unassigned \(Breakdown\)/);
  assert.doesNotMatch(tableSrc, />\s*Breakdown\s*<\/span>/);
  assert.match(tableSrc, /className="px-3 py-2 text-muted-foreground text-\[10px\] whitespace-nowrap tabular-nums"/);

  const menuSrc = fs.readFileSync(path.join(webRoot, "components/operations/monitor/MonitorRowMenu.tsx"), "utf8");
  assert.match(menuSrc, /variant=\{isBreakdown \? "danger-sm" : "primary-sm"\}/);
  assert.match(menuSrc, /"Activate & Assign"/);
  assert.doesNotMatch(menuSrc, /Activate & Assign \$\{/);
});

console.log("================================================================");
console.log(`  ALL ${totalPassed} MONITOR URL & RSC ARCHITECTURE CHECKS PASSED! (100%)`);
console.log("================================================================");
