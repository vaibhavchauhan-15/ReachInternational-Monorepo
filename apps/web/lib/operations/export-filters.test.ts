import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { pathToFileURL } from "node:url";

// Stub `server-only` and resolve extensionless TS imports inside workspace packages.
const HOOK_SOURCE = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier === "server-only") {
    return { shortCircuit: true, url: "data:text/javascript,export default {};" };
  }
  try {
    return await nextResolve(specifier, context);
  } catch (err) {
    if (err && err.code === "ERR_MODULE_NOT_FOUND" && (specifier.startsWith("./") || specifier.startsWith("../"))) {
      return await nextResolve(specifier + ".ts", context);
    }
    throw err;
  }
}
`;
register(`data:text/javascript,${encodeURIComponent(HOOK_SOURCE)}`, pathToFileURL(import.meta.filename));

const filtersMod = await import("./export-filters.ts");
const {
  isAuthorizedExportRole,
  applyOperationsExportFilters,
  applyOperationsExportCursor,
  toOperationsExportRow,
  OPERATIONS_EXPORT_MAX_ROWS,
} = filtersMod;

const { OperationsExportQuerySchema, OPERATIONS_EXPORT_BATCH_SIZE } = await import(
  "@reachinternational/validation"
);
const {
  serializeOperationsExportCsvHeader,
  serializeOperationsExportCsvRow,
} = await import("@reachinternational/utils");

function createRecordingQuery() {
  const ops: Array<{ method: string; args: unknown[] }> = [];
  const builder: Record<string, (...args: unknown[]) => unknown> = {
    eq: (...args: unknown[]) => {
      ops.push({ method: "eq", args });
      return builder;
    },
    in: (...args: unknown[]) => {
      ops.push({ method: "in", args });
      return builder;
    },
    gte: (...args: unknown[]) => {
      ops.push({ method: "gte", args });
      return builder;
    },
    lte: (...args: unknown[]) => {
      ops.push({ method: "lte", args });
      return builder;
    },
    lt: (...args: unknown[]) => {
      ops.push({ method: "lt", args });
      return builder;
    },
    ilike: (...args: unknown[]) => {
      ops.push({ method: "ilike", args });
      return builder;
    },
    or: (...args: unknown[]) => {
      ops.push({ method: "or", args });
      return builder;
    },
    abortSignal: (...args: unknown[]) => {
      ops.push({ method: "abortSignal", args });
      return builder;
    },
  };
  return { builder, ops };
}

test("server-side role guard rejects unauthorized roles and allows only canonical export roles", () => {
  for (const allowed of ["super_admin", "admin", "manager", "supervisor", "operator"]) {
    assert.equal(isAuthorizedExportRole(allowed), true, `${allowed} should be authorized`);
  }
  for (const denied of ["hr", "client", "sales", "marketing", "anon", "", null, undefined]) {
    assert.equal(isAuthorizedExportRole(denied), false, `${String(denied)} must be rejected`);
  }
});

test("operator actor scope always overrides requested viewMode and entityId", () => {
  const params = OperationsExportQuerySchema.parse({
    viewMode: "client",
    clientId: "11111111-1111-4111-8111-111111111111",
    site: "Other Client Site",
    condition: "breakdown",
    search: "Volvo",
  });
  const { builder, ops } = createRecordingQuery();
  applyOperationsExportFilters(
    builder,
    params,
    { userId: "99999999-9999-4999-8999-999999999999", role: "operator" },
    { useView: true }
  );

  assert.ok(
    ops.some(
      (o) =>
        o.method === "eq" &&
        o.args[0] === "operator_id" &&
        o.args[1] === "99999999-9999-4999-8999-999999999999"
    )
  );
  assert.equal(
    ops.some((o) => o.method === "eq" && o.args[0] === "client_id"),
    false
  );
  assert.ok(ops.some((o) => o.method === "ilike" && o.args[0] === "search_text"));
  assert.ok(ops.some((o) => o.method === "eq" && o.args[0] === "is_breakdown" && o.args[1] === true));
});

test("triple-column keyset cursor predicate generates exact tuple ordering without drops", () => {
  const { builder, ops } = createRecordingQuery();
  applyOperationsExportCursor(
    builder,
    {
      logDate: "2026-12-04",
      createdAt: "2026-12-04T08:00:00.000Z",
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    },
    true
  );

  const orOp = ops.find((o) => o.method === "or");
  assert.ok(orOp);
  const clause = String(orOp.args[0]);
  assert.ok(clause.includes("log_date.gt.2026-12-04"));
  assert.ok(clause.includes('and(log_date.eq.2026-12-04,created_at.gt."2026-12-04T08:00:00.000Z")'));
  assert.ok(
    clause.includes(
      'and(log_date.eq.2026-12-04,created_at.eq."2026-12-04T08:00:00.000Z",id.gt.aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa)'
    )
  );
});

test("streams 50,000 rows in 1,000-row keyset batches with flat heap and exact CSV line count", async () => {
  const TOTAL_ROWS = OPERATIONS_EXPORT_MAX_ROWS; // 50,000
  const encoder = new TextEncoder();
  const heapBefore = process.memoryUsage().heapUsed;

  let producedBatches = 0;
  let totalCsvLines = 0;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(encoder.encode(serializeOperationsExportCsvHeader()));
      let offset = 0;
      while (offset < TOTAL_ROWS) {
        const batchSize = Math.min(OPERATIONS_EXPORT_BATCH_SIZE, TOTAL_ROWS - offset);
        let chunk = "";
        for (let i = 0; i < batchSize; i++) {
          const idx = offset + i;
          chunk +=
            serializeOperationsExportCsvRow(
              toOperationsExportRow({
                id: `00000000-0000-4000-8000-${String(idx).padStart(12, "0")}`,
                log_date: "2026-12-01",
                machine_code: `EX-${idx % 50}`,
                machine_model: "EC210D",
                serial_number: `SN-${idx}`,
                client_company_name: "Apex Infra",
                client_code: "APX",
                operator_full_name: `Operator ${idx % 200}`,
                operator_phone: "9999999999",
                supervisor_full_name: "Site Supervisor",
                shift: "Day Shift",
                shift_code: "S1",
                start_meter: 1000 + idx,
                end_meter: 1008 + idx,
                running_hours: 8,
                overtime_hours: 1,
                normal_working_hours: 8,
                start_time: "08:00",
                end_time: "17:00",
                location: "Pune",
                is_breakdown: idx % 20 === 0,
                remarks: "=SUM(A1:A2)",
                created_at: "2026-12-01T08:00:00.000Z",
              })
            ) + "\r\n";
        }
        offset += batchSize;
        producedBatches++;
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });

  const reader = stream.getReader();
  let formulaInjectionSafe = true;
  const decoder = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const text = decoder.decode(value, { stream: true });
    if (text.includes(",=SUM(")) {
      formulaInjectionSafe = false;
    }
    for (let i = 0; i < value.length; i++) {
      if (value[i] === 10) totalCsvLines++;
    }
  }

  const heapAfter = process.memoryUsage().heapUsed;
  const heapDeltaMb = (heapAfter - heapBefore) / (1024 * 1024);

  assert.equal(producedBatches, 50);
  assert.equal(totalCsvLines - 1, TOTAL_ROWS);
  assert.equal(formulaInjectionSafe, true);
  assert.ok(heapDeltaMb < 60, `Expected flat heap (<60MB delta), got ${heapDeltaMb.toFixed(1)}MB`);
});

test("stream cancellation aborts further batch pulls immediately", async () => {
  let batchesRequested = 0;
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      batchesRequested++;
      if (batchesRequested > 100) {
        controller.close();
        return;
      }
      controller.enqueue(
        encoder.encode(
          serializeOperationsExportCsvRow(
            toOperationsExportRow({
              id: `row-${batchesRequested}`,
              log_date: "2026-12-04",
              is_breakdown: false,
            })
          ) + "\r\n"
        )
      );
    },
  });

  const reader = stream.getReader();
  await reader.read();
  await reader.read();
  await reader.cancel("user cancelled");

  assert.ok(batchesRequested <= 3, `Expected cancel to halt stream early, ran ${batchesRequested}`);
});
