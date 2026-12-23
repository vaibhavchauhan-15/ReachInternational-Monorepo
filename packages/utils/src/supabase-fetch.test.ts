import test from "node:test";
import assert from "node:assert/strict";
import {
  chunkIds,
  createResilientSupabaseFetch,
  isIdempotentSupabaseReadRequest,
} from "./supabase-fetch.ts";

test("isIdempotentSupabaseReadRequest classifies GET, HEAD, allowlisted read RPCs vs mutations safely", () => {
  assert.equal(
    isIdempotentSupabaseReadRequest("https://example.supabase.co/rest/v1/users?select=id"),
    true
  );
  assert.equal(
    isIdempotentSupabaseReadRequest("https://example.supabase.co/rest/v1/users", { method: "HEAD" }),
    true
  );
  assert.equal(
    isIdempotentSupabaseReadRequest(
      "https://example.supabase.co/rest/v1/rpc/get_today_shift_log_monitor_paginated",
      { method: "POST" }
    ),
    true
  );
  assert.equal(
    isIdempotentSupabaseReadRequest(
      "https://example.supabase.co/rest/v1/rpc/get_operation_logs",
      { method: "POST" }
    ),
    true
  );
  assert.equal(
    isIdempotentSupabaseReadRequest(
      "https://example.supabase.co/rest/v1/rpc/approval_list",
      { method: "POST" }
    ),
    true
  );

  // Mutations must NEVER be retried automatically
  assert.equal(
    isIdempotentSupabaseReadRequest(
      "https://example.supabase.co/rest/v1/rpc/submit_operator_hour_log_atomic",
      { method: "POST" }
    ),
    false
  );
  assert.equal(
    isIdempotentSupabaseReadRequest(
      "https://example.supabase.co/rest/v1/rpc/approval_decide",
      { method: "POST" }
    ),
    false
  );
  assert.equal(
    isIdempotentSupabaseReadRequest("https://example.supabase.co/rest/v1/users", {
      method: "POST",
    }),
    false
  );
  assert.equal(
    isIdempotentSupabaseReadRequest("https://example.supabase.co/rest/v1/users?id=eq.1", {
      method: "PATCH",
    }),
    false
  );
  assert.equal(
    isIdempotentSupabaseReadRequest("https://example.supabase.co/rest/v1/users?id=eq.1", {
      method: "DELETE",
    }),
    false
  );
});

test("createResilientSupabaseFetch retries transient network errors and 5xx on allowlisted read RPCs", async () => {
  let attempts = 0;
  const resilient = createResilientSupabaseFetch({
    timeoutMs: 2000,
    maxRetries: 2,
    baseDelayMs: 25,
    fetchImpl: async () => {
      attempts++;
      if (attempts === 1) {
        const err = new TypeError("fetch failed") as TypeError & { cause?: unknown };
        err.cause = { code: "UND_ERR_SOCKET" };
        throw err;
      }
      if (attempts === 2) {
        return new Response("Bad Gateway", { status: 502 });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    },
  });

  const res = await resilient(
    "https://example.supabase.co/rest/v1/rpc/get_today_shift_log_monitor_paginated",
    { method: "POST", body: "{}" }
  );
  assert.equal(attempts, 3);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
});

test("createResilientSupabaseFetch retries timed-out GET requests and fails cleanly if exhausted", async () => {
  let attempts = 0;
  const resilient = createResilientSupabaseFetch({
    timeoutMs: 40,
    maxRetries: 1,
    baseDelayMs: 25,
    fetchImpl: async (_input, init) => {
      attempts++;
      if (attempts === 1) {
        await new Promise((_, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const err = new Error("Aborted");
            err.name = "AbortError";
            reject(err);
          });
        });
      }
      return new Response(JSON.stringify({ recovered: true }), { status: 200 });
    },
  });

  const res = await resilient("https://example.supabase.co/rest/v1/machines?select=id", {
    method: "GET",
  });
  assert.equal(attempts, 2);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { recovered: true });
});

test("createResilientSupabaseFetch NEVER retries mutating writes even on 503 or socket failure", async () => {
  let attempts = 0;
  const resilient = createResilientSupabaseFetch({
    timeoutMs: 1000,
    maxRetries: 2,
    baseDelayMs: 25,
    fetchImpl: async () => {
      attempts++;
      return new Response("Service Unavailable", { status: 503 });
    },
  });

  const res = await resilient(
    "https://example.supabase.co/rest/v1/rpc/submit_operator_hour_log_atomic",
    { method: "POST", body: "{}" }
  );
  assert.equal(attempts, 1);
  assert.equal(res.status, 503);
});

test("createResilientSupabaseFetch stops immediately when caller signal is aborted", async () => {
  let attempts = 0;
  const controller = new AbortController();
  const resilient = createResilientSupabaseFetch({
    timeoutMs: 2000,
    maxRetries: 2,
    baseDelayMs: 25,
    fetchImpl: async (_input, init) => {
      attempts++;
      controller.abort();
      if (init?.signal?.aborted) {
        const err = new Error("Aborted");
        err.name = "AbortError";
        throw err;
      }
      return new Response("ok", { status: 200 });
    },
  });

  await assert.rejects(
    () =>
      resilient("https://example.supabase.co/rest/v1/users?select=id", {
        signal: controller.signal,
      }),
    (err: Error) => err.name === "AbortError"
  );
  assert.equal(attempts, 1);
});

test("chunkIds partitions slices into safe PostgREST batches", () => {
  assert.deepEqual(chunkIds([], 100), []);
  assert.deepEqual(chunkIds(["a", "b", "c", "d", "e"], 2), [
    ["a", "b"],
    ["c", "d"],
    ["e"],
  ]);
});
