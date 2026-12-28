import test from "node:test";
import assert from "node:assert/strict";
import {
  PRINT_FIRST_PAGE_MAX_ROWS,
  PRINT_LAST_PAGE_MAX_ROWS,
  PRINT_MAX_EXPANDED_ROW_MM,
  PRINT_MIDDLE_PAGE_MAX_ROWS,
  PRINT_MIN_COMPACT_ROW_MM,
  PRINT_MIN_SHRINK_THRESHOLD_ROWS,
  PRINT_SINGLE_PAGE_MAX_ROWS,
  calculateA4PrintLayout,
  calculateA4RowHeight,
  chunkRowsForA4Pages,
  formatAssignedSupervisorDisplay,
  formatBreakdownCellModel,
  formatReportCityState,
  paginateClientMachineGroups,
  paginateSupervisorLogGroups,
  type ClientMachineInputGroup,
  type PrintableDailyGroup,
} from "./operations-print-layout.ts";

function makeDailyGroups(count: number): PrintableDailyGroup[] {
  return Array.from({ length: count }, (_, idx) => {
    const day = String((idx % 28) + 1).padStart(2, "0");
    return {
      date: `2026-12-${day}`,
      formattedDate: `${day}-Dec-26`,
      shiftsDisplay: "S1",
      operatorsDisplay: `Operator ${idx + 1}`,
      clientName: "Apex Infra Pvt Ltd",
      machineModel: "Volvo EC210D",
      machineSerial: "SN-210D-001",
      totalRunningHours: 8,
      totalWorkingHours: 8,
      totalBreakdownHours: idx % 10 === 0 ? 1 : 0,
      totalMaintenanceMinutes: 0,
    };
  });
}

test("up to 32 rows fit on ONE single A4 page across machine/client/operator", () => {
  for (const count of [0, 1, 2, 3, 5, 12, 22, 28, 30, 31, 32]) {
    const pages = paginateSupervisorLogGroups(makeDailyGroups(count));
    assert.equal(pages.length, 1, `Expected 1 page for ${count} rows`);
    assert.equal(pages[0].isFirstPage, true);
    assert.equal(pages[0].isLastPage, true);
    assert.equal(pages[0].rows.length, count);
  }
  assert.equal(PRINT_SINGLE_PAGE_MAX_ROWS, 32);
});

test("minimum rows (2, 3, 5, 12) NEVER expand past PRINT_MAX_EXPANDED_ROW_MM", () => {
  for (const count of [2, 3, 5, PRINT_MIN_SHRINK_THRESHOLD_ROWS]) {
    const layout = calculateA4PrintLayout({
      rowCount: count,
      isFirstPage: true,
      isLastPage: true,
      hasKpiStrip: true,
      hasTfoot: true,
    });
    assert.equal(layout.rowHeightMm, PRINT_MAX_EXPANDED_ROW_MM);
    assert.equal(layout.shrinkFactor, 0);
    assert.equal(layout.density, "normal");
    assert.equal(layout.isCompactChrome, false);
  }
});

test("row height, font size, and padding progressively shrink as row count increases to 32", () => {
  const layout5 = calculateA4PrintLayout({
    rowCount: 5,
    isFirstPage: true,
    isLastPage: true,
    hasKpiStrip: true,
    hasTfoot: true,
  });
  const layout20 = calculateA4PrintLayout({
    rowCount: 20,
    isFirstPage: true,
    isLastPage: true,
    hasKpiStrip: true,
    hasTfoot: true,
  });
  const layout32 = calculateA4PrintLayout({
    rowCount: 32,
    isFirstPage: true,
    isLastPage: true,
    hasKpiStrip: true,
    hasTfoot: true,
  });
  const layout32Client = calculateA4PrintLayout({
    rowCount: 32,
    isFirstPage: true,
    isLastPage: true,
    hasKpiStrip: true,
    hasMachineBanner: true,
    hasTfoot: true,
  });

  assert.ok(layout20.rowHeightMm < layout5.rowHeightMm);
  assert.ok(layout32.rowHeightMm < layout20.rowHeightMm);
  assert.ok(layout32.fontSizePt < layout20.fontSizePt);
  assert.ok(layout20.fontSizePt < layout5.fontSizePt);
  assert.ok(layout32.cellPaddingYPx < layout5.cellPaddingYPx);
  assert.ok(layout32.rowHeightMm >= PRINT_MIN_COMPACT_ROW_MM);
  assert.ok(layout32Client.rowHeightMm >= PRINT_MIN_COMPACT_ROW_MM);
  assert.equal(layout20.density, "compact");
  assert.equal(layout32.density, "dense");
  assert.equal(layout32.isCompactChrome, true);
  assert.ok(
    32 * layout32.rowHeightMm <= layout32.availableHeightMm + 0.5,
    `32 rows (${32 * layout32.rowHeightMm}mm) must fit inside available height (${layout32.availableHeightMm}mm)`
  );
  assert.ok(
    32 * layout32Client.rowHeightMm <= layout32Client.availableHeightMm + 0.5,
    `32 client rows (${32 * layout32Client.rowHeightMm}mm) must fit inside available height (${layout32Client.availableHeightMm}mm)`
  );
});

test("33 rows splits cleanly without creating a 1-row orphan page", () => {
  const chunks = chunkRowsForA4Pages(makeDailyGroups(33));
  assert.equal(chunks.length, 2);
  assert.equal(chunks[0].length + chunks[1].length, 33);
  assert.ok(chunks[0].length >= 16 && chunks[1].length >= 16);
});

test("paginates 500 daily rows cleanly across A4 pages without drops or overflows", () => {
  const rows = makeDailyGroups(500);
  const pages = paginateSupervisorLogGroups(rows);

  assert.ok(pages.length >= 14 && pages.length <= 16);
  assert.equal(pages[0].isFirstPage, true);
  assert.equal(pages[0].isLastPage, false);
  assert.equal(pages[pages.length - 1].isFirstPage, false);
  assert.equal(pages[pages.length - 1].isLastPage, true);

  let totalSeen = 0;
  pages.forEach((page, i) => {
    assert.equal(page.pageIndex, i);
    assert.equal(page.pageNumber, i + 1);
    assert.equal(page.totalPages, pages.length);

    if (page.isFirstPage) {
      assert.ok(page.rows.length <= PRINT_FIRST_PAGE_MAX_ROWS);
    } else if (page.isLastPage) {
      assert.ok(page.rows.length <= PRINT_LAST_PAGE_MAX_ROWS);
    } else {
      assert.ok(page.rows.length <= PRINT_MIDDLE_PAGE_MAX_ROWS);
    }

    const { rowHeightMm } = calculateA4RowHeight({
      rowCount: page.rows.length,
      isFirstPage: page.isFirstPage,
      isLastPage: page.isLastPage,
      hasKpiStrip: page.isFirstPage,
      hasTfoot: page.isLastPage,
    });
    assert.ok(
      rowHeightMm >= PRINT_MIN_COMPACT_ROW_MM &&
        rowHeightMm <= PRINT_MAX_EXPANDED_ROW_MM
    );

    totalSeen += page.rows.length;
  });

  assert.equal(totalSeen, 500);
});

test("paginates 500 client-grouped rows with global Page X of Y numbering", () => {
  const machines: ClientMachineInputGroup<PrintableDailyGroup>[] = Array.from(
    { length: 5 },
    (_, mIdx) => ({
      machineId: `machine-${mIdx + 1}`,
      machineObj: {
        id: `machine-${mIdx + 1}`,
        machine_id: `EX-0${mIdx + 1}`,
        model: "Volvo EC210D",
        serial_number: `SN-${mIdx + 1}`,
      },
      dailyGroups: makeDailyGroups(100),
      sumDayRT: 800,
      sumWorkingHours: 800,
      sumBreakdownHours: 10,
    })
  );

  const pages = paginateClientMachineGroups(machines);
  assert.ok(pages.length >= 15);
  assert.equal(pages[0].isFirstPage, true);
  assert.equal(pages[pages.length - 1].isLastPage, true);

  let totalGroupedRows = 0;
  pages.forEach((p, idx) => {
    assert.equal(p.pageNumber, idx + 1);
    assert.equal(p.totalPages, pages.length);
    totalGroupedRows += p.dailyGroups.length;
  });
  assert.equal(totalGroupedRows, 500);
});

test("formatBreakdownCellModel formats zero, maintenance, mixed, and pure breakdown cleanly", () => {
  assert.deepEqual(formatBreakdownCellModel(0, 0), { kind: "zero", text: "0h" });
  assert.deepEqual(formatBreakdownCellModel(1.5, 90), {
    kind: "maintenance",
    text: "MT 1h 30m",
  });
  assert.deepEqual(formatBreakdownCellModel(2.5, 60), {
    kind: "mixed",
    maintText: "MT 1h",
    bdText: "1h 30m",
  });
  assert.deepEqual(formatBreakdownCellModel(2.5, 0), {
    kind: "breakdown",
    text: "2h 30m",
  });
});

test("formatReportCityState formats strictly city and state without street or district", () => {
  assert.equal(formatReportCityState("Thane", "Maharashtra"), "Thane, Maharashtra");
  assert.equal(formatReportCityState("  Pune  ", "  Maharashtra "), "Pune, Maharashtra");
  assert.equal(formatReportCityState("Delhi", "Delhi"), "Delhi");
  assert.equal(formatReportCityState("Mumbai", null), "Mumbai");
  assert.equal(formatReportCityState("", "Gujarat"), "Gujarat");
  assert.equal(formatReportCityState(null, undefined), "");
});

test("formatAssignedSupervisorDisplay never falls back to exporter and formats lists cleanly", () => {
  assert.equal(formatAssignedSupervisorDisplay(undefined, true), "Loading…");
  assert.equal(formatAssignedSupervisorDisplay([], false), "—");
  assert.equal(formatAssignedSupervisorDisplay(["Vikram Singh"], false), "Vikram Singh");
  assert.equal(
    formatAssignedSupervisorDisplay(["Vikram Singh", "Rajesh Rao"], false),
    "Vikram Singh, Rajesh Rao"
  );
  assert.equal(
    formatAssignedSupervisorDisplay(["Vikram Singh", "Rajesh Rao", "Amit Das"], false),
    "Vikram Singh +2"
  );
});
