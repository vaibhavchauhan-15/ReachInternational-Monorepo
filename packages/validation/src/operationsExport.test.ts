import test from "node:test";
import assert from "node:assert/strict";
import {
  OPERATIONS_EXPORT_BATCH_SIZE,
  OPERATIONS_EXPORT_GENERATED_AT_HEADER,
  OPERATIONS_EXPORT_MAX_ROWS,
  OPERATIONS_EXPORT_MAX_ROWS_HEADER,
  OPERATIONS_EXPORT_PREVIEW_ROWS,
  OPERATIONS_EXPORT_ROW_COUNT_HEADER,
  OperationsExportQuerySchema,
  parseOperationsExportQuery,
} from "./operationsExport.ts";
import {
  OPERATIONS_EXPORT_BATCH_SIZE as UTILS_BATCH_SIZE,
  OPERATIONS_EXPORT_MAX_ROWS as UTILS_MAX_ROWS,
  OPERATIONS_EXPORT_PREVIEW_ROWS as UTILS_PREVIEW_ROWS,
  buildOperationsExportFilterBadges,
  buildOperationsExportQueryString,
  formatOperationsExportCountLabel,
  formatOperationsExportProgressLabel,
  formatOperationsExportTooManyRowsMessage,
  normalizeOptionalExportId,
  resolveOperationsDateRange,
} from "@reachinternational/utils";

test("export constants are identical between utils and validation", () => {
  assert.equal(OPERATIONS_EXPORT_MAX_ROWS, UTILS_MAX_ROWS);
  assert.equal(OPERATIONS_EXPORT_BATCH_SIZE, UTILS_BATCH_SIZE);
  assert.equal(OPERATIONS_EXPORT_PREVIEW_ROWS, UTILS_PREVIEW_ROWS);
  assert.equal(OPERATIONS_EXPORT_MAX_ROWS, 50_000);
  assert.equal(OPERATIONS_EXPORT_BATCH_SIZE, 1_000);
  assert.equal(OPERATIONS_EXPORT_PREVIEW_ROWS, 5_000);
  assert.equal(OPERATIONS_EXPORT_ROW_COUNT_HEADER, "X-Export-Row-Count");
  assert.equal(OPERATIONS_EXPORT_MAX_ROWS_HEADER, "X-Export-Max-Rows");
  assert.equal(OPERATIONS_EXPORT_GENERATED_AT_HEADER, "X-Export-Generated-At");
});

test("parseOperationsExportQuery strips empty strings and 'all' UUID sentinels", () => {
  const sp = new URLSearchParams({
    viewMode: "client",
    entityId: "all",
    clientId: "",
    clientMachineId: "all",
    site: "all",
    month: "all",
    customStartDate: "",
    customEndDate: "",
    condition: "all",
    sort: "date-asc",
  });

  const parsed = parseOperationsExportQuery(sp);
  assert.equal(parsed.viewMode, "client");
  assert.equal(parsed.entityId, undefined);
  assert.equal(parsed.clientId, undefined);
  assert.equal(parsed.clientMachineId, undefined);
  assert.equal(parsed.site, undefined);
  assert.equal(parsed.customStartDate, undefined);
  assert.equal(parsed.customEndDate, undefined);
});

test("OperationsExportQuerySchema rejects malformed GUIDs and inverted custom dates", () => {
  const badGuid = OperationsExportQuerySchema.safeParse({
    viewMode: "machine",
    machineId: "not-a-guid",
  });
  assert.equal(badGuid.success, false);

  const missingCustom = OperationsExportQuerySchema.safeParse({
    viewMode: "all",
    month: "custom",
    customStartDate: "2026-12-01",
  });
  assert.equal(missingCustom.success, false);

  const invertedCustom = OperationsExportQuerySchema.safeParse({
    viewMode: "all",
    month: "custom",
    customStartDate: "2026-12-10",
    customEndDate: "2026-12-01",
  });
  assert.equal(invertedCustom.success, false);
});

test("resolveOperationsDateRange supports relative presets identically across platforms", () => {
  const today = resolveOperationsDateRange({ month: "today" });
  assert.ok(today.startDate && /^\d{4}-\d{2}-\d{2}$/.test(today.startDate));
  assert.equal(today.startDate, today.endDate);
  assert.equal(today.endOperator, "lte");

  const yesterday = resolveOperationsDateRange({ month: "yesterday" });
  assert.ok(yesterday.startDate && yesterday.startDate < today.startDate!);
  assert.equal(yesterday.startDate, yesterday.endDate);

  const week = resolveOperationsDateRange({ month: "week" });
  assert.ok(week.startDate && week.startDate < today.startDate!);
  assert.equal(week.endDate, today.endDate);

  const currentAlias = resolveOperationsDateRange({ month: "month" });
  const explicitCurrent = resolveOperationsDateRange({ month: "current" });
  assert.equal(currentAlias.startDate, explicitCurrent.startDate);
  assert.equal(currentAlias.endDate, explicitCurrent.endDate);
  assert.equal(currentAlias.endOperator, explicitCurrent.endOperator);

  const explicitYm = resolveOperationsDateRange({
    month: "2025-11",
  });
  assert.deepEqual(explicitYm, {
    startDate: "2025-11-01",
    endDate: "2025-12-01",
    endDateInclusive: "2025-11-30",
    endOperator: "lt",
    month: "2025-11",
    isCustom: false,
    isAll: false,
  });

  const parsedYm = parseOperationsExportQuery({
    viewMode: "client",
    month: "2025-11",
  });
  assert.equal(parsedYm.month, "2025-11");
  assert.equal(
    OperationsExportQuerySchema.safeParse({ viewMode: "client", month: "2025-11" }).success,
    true
  );
});

test("Web and Native query serialization emit identical parameters for identical filters", () => {
  const clientUuid = "11111111-1111-4111-8111-111111111111";
  const sharedInput = {
    viewMode: "client",
    entityId: clientUuid,
    clientId: clientUuid,
    site: "Pune Site A",
    clientMachineId: "all",
    month: "today",
    search: "Volvo EX200",
    condition: "breakdown",
    sort: "date-desc",
  };

  const qsA = buildOperationsExportQueryString(sharedInput);
  const qsB = buildOperationsExportQueryString({
    ...sharedInput,
    clientMachineId: undefined,
  });

  assert.equal(qsA, qsB);
  const parsed = parseOperationsExportQuery(new URLSearchParams(qsA));
  assert.equal(parsed.clientId, clientUuid);
  assert.equal(parsed.clientMachineId, undefined);
  assert.equal(parsed.month, "today");
  assert.equal(parsed.condition, "breakdown");
  assert.equal(parsed.sort, "date-desc");
  assert.equal(parsed.search, "Volvo EX200");
});

test("normalizeOptionalExportId & shared UI copy helpers produce consistent labels", () => {
  assert.equal(normalizeOptionalExportId("all"), undefined);
  assert.equal(normalizeOptionalExportId("11111111-1111-4111-8111-111111111111"), "11111111-1111-4111-8111-111111111111");
  assert.equal(formatOperationsExportCountLabel(0), "0 matching rows");
  assert.equal(formatOperationsExportCountLabel(1250), "1,250 rows ready to export");
  assert.ok(formatOperationsExportTooManyRowsMessage(50_001).includes("50,001"));
  assert.equal(
    formatOperationsExportProgressLabel(2500, 10000),
    "Streaming 2,500 of 10,000 rows (25%)"
  );

  const badges = buildOperationsExportFilterBadges({
    viewMode: "client",
    clientName: "Apex Infra",
    site: "Navi Mumbai",
    month: "today",
    condition: "breakdown",
    search: "EX200",
    sort: "date-asc",
  });
  assert.ok(badges.some((b) => b.key === "scope" && b.value === "Apex Infra"));
  assert.ok(badges.some((b) => b.key === "site" && b.value === "Navi Mumbai"));
  assert.ok(badges.some((b) => b.key === "condition" && b.value === "Breakdown Only"));
});
