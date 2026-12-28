import test from "node:test";
import assert from "node:assert/strict";
import {
  PRINT_FIRST_PAGE_MAX_ROWS,
  PRINT_LAST_PAGE_MAX_ROWS,
  PRINT_MAX_EXPANDED_ROW_MM,
  PRINT_MIDDLE_PAGE_MAX_ROWS,
  PRINT_MIN_COMPACT_ROW_MM,
  calculateA4PrintLayout,
  calculateA4RowHeight,
  formatBreakdownCellModel,
  paginateClientMachineGroups,
  paginateSupervisorLogGroups,
  type ClientMachineInputGroup,
  type PrintableDailyGroup,
} from "./print-pagination.ts";

function makeDailyGroups(count: number): PrintableDailyGroup[] {
  return Array.from({ length: count }, (_, idx) => {
    const day = String((idx % 28) + 1).padStart(2, "0");
    return {
      date: `2026-11-${day}`,
      formattedDate: `${day}-11-2026`,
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

test("fits 2, 3, 5, and 32 rows on a single A4 page with clamped min/max row sizing", () => {
  for (const count of [2, 3, 5, 32]) {
    const pages = paginateSupervisorLogGroups(makeDailyGroups(count));
    assert.equal(pages.length, 1);
    assert.equal(pages[0].isFirstPage, true);
    assert.equal(pages[0].isLastPage, true);
  }

  const sparse = calculateA4PrintLayout({
    rowCount: 3,
    isFirstPage: true,
    isLastPage: true,
    hasKpiStrip: true,
    hasTfoot: true,
  });
  const dense = calculateA4PrintLayout({
    rowCount: 32,
    isFirstPage: true,
    isLastPage: true,
    hasKpiStrip: true,
    hasTfoot: true,
  });
  assert.equal(sparse.rowHeightMm, PRINT_MAX_EXPANDED_ROW_MM);
  assert.ok(dense.rowHeightMm >= PRINT_MIN_COMPACT_ROW_MM);
  assert.ok(dense.rowHeightMm < sparse.rowHeightMm);
  assert.ok(dense.fontSizePt < sparse.fontSizePt);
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

test("boundary split at 33 rows splits cleanly across 2 pages", () => {
  const rows = makeDailyGroups(PRINT_FIRST_PAGE_MAX_ROWS + 1);
  const pages = paginateSupervisorLogGroups(rows);
  assert.equal(pages.length, 2);
  assert.equal(pages[0].rows.length + pages[1].rows.length, rows.length);
  assert.ok(pages[1].rows.length <= PRINT_LAST_PAGE_MAX_ROWS);
});

test("paginates 500 client-grouped rows with global Page X of Y numbering", () => {
  const machines: ClientMachineInputGroup<PrintableDailyGroup>[] = Array.from(
    { length: 5 },
    (_, mIdx) => {
      const dailyGroups = makeDailyGroups(100);
      return {
        machineId: `machine-${mIdx + 1}`,
        machineObj: {
          id: `machine-${mIdx + 1}`,
          machine_id: `EX-0${mIdx + 1}`,
          model: "Volvo EC210D",
          serial_number: `SN-${mIdx + 1}`,
        },
        dailyGroups,
        sumDayRT: 800,
        sumWorkingHours: 800,
        sumBreakdownHours: 10,
      };
    }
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
