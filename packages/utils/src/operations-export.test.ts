import assert from "node:assert/strict";
import { test } from "node:test";
import {
  OPERATIONS_EXPORT_CSV_HEADERS,
  buildOperationsExportFileName,
  escapeCsvCell,
  serializeOperationsExportCsvHeader,
  serializeOperationsExportCsvRow,
  serializeOperationsExportCsvRows,
  type OperationsExportRow,
} from "./operations-export.ts";

const baseRow: OperationsExportRow = {
  id: "11111111-1111-1111-1111-111111111111",
  log_date: "2026-02-14T00:00:00.000Z",
  machine_code: "MC-1042",
  machine_model: "JCB 3DX",
  serial_number: "SN-9931",
  client_name: "Acme Constructions",
  client_code: "ACME",
  operator_name: "Ravi Kumar",
  operator_phone: "9876543210",
  supervisor_name: "Sita Devi",
  shift: "Morning",
  shift_code: "S1",
  start_meter: 1200.5,
  end_meter: 1210.5,
  running_hours: 10,
  overtime_hours: 1.5,
  normal_working_hours: 8.5,
  start_time: "08:00",
  end_time: "18:00",
  location: "Sector 21",
  site: "Gurugram",
  machine_condition: "Operational",
  is_breakdown: false,
  remarks: "Routine shift",
  idempotency_key: "key-1",
  created_at: "2026-02-14T12:00:00.000Z",
};

test("escapeCsvCell leaves plain values untouched", () => {
  assert.equal(escapeCsvCell("plain text"), "plain text");
  assert.equal(escapeCsvCell(42), "42");
  assert.equal(escapeCsvCell(null), "");
  assert.equal(escapeCsvCell(undefined), "");
});

test("escapeCsvCell neutralizes formula injection", () => {
  assert.equal(escapeCsvCell("=SUM(A1)"), "'=SUM(A1)");
  assert.equal(escapeCsvCell("+1"), "'+1");
  assert.equal(escapeCsvCell("-2"), "'-2");
  assert.equal(escapeCsvCell("@cmd"), "'@cmd");
});

test("escapeCsvCell quotes commas, quotes and line breaks per RFC 4180", () => {
  assert.equal(escapeCsvCell("a,b"), "\"a,b\"");
  assert.equal(escapeCsvCell('he said "hi"'), '"he said ""hi"""');
  assert.equal(escapeCsvCell("line1\nline2"), "\"line1\nline2\"");
});

test("header is stable and ends with CRLF", () => {
  const header = serializeOperationsExportCsvHeader();
  assert.ok(header.endsWith("\r\n"));
  assert.deepEqual(header.trimEnd().split(","), [...OPERATIONS_EXPORT_CSV_HEADERS]);
});

test("row serialization keeps every column aligned with the header", () => {
  const line = serializeOperationsExportCsvRow(baseRow);
  const cells = line.split(",");
  assert.equal(cells.length, OPERATIONS_EXPORT_CSV_HEADERS.length);
  assert.equal(cells[0], "2026-02-14");
  assert.equal(cells[1], "MC-1042");
  assert.equal(cells[20], "Operational");
  assert.equal(cells[21], "No");
});

test("row serialization maps breakdown flags and nullable cells", () => {
  const line = serializeOperationsExportCsvRow({
    ...baseRow,
    is_breakdown: true,
    breakdown_duration: "2h 30m",
    overtime_hours: null,
  });
  const cells = line.split(",");
  assert.equal(cells[14], "");
  assert.equal(cells[21], "Yes");
  assert.equal(cells[24], "2h 30m");
});

test("serializeOperationsExportCsvRows emits one CRLF-terminated line per row", () => {
  assert.equal(serializeOperationsExportCsvRows([]), "");
  const csv = serializeOperationsExportCsvRows([baseRow, baseRow]);
  assert.equal(csv.split("\r\n").filter(Boolean).length, 2);
});

test("file name is deterministic and filesystem-safe", () => {
  assert.equal(
    buildOperationsExportFileName("Acme Constructions", "2026-02-01", "2026-02-28"),
    "Acme-Constructions-running-logs-2026-02-01-to-2026-02-28.csv"
  );
  assert.equal(buildOperationsExportFileName(""), "operations-running-logs.csv");
  assert.equal(
    buildOperationsExportFileName("Acme", "2026-02-01"),
    "Acme-running-logs-from-2026-02-01.csv"
  );
});
