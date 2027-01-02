import test from "node:test";
import assert from "node:assert/strict";
import {
  sanitizeDatabaseError,
  classifyError,
  sanitizeUserErrorMessage,
  isAbortError,
 isNetworkError,
} from "./errors.ts";

test("classifyError: identifies network errors correctly", () => {
  const res = classifyError(new Error("Failed to fetch"));
  assert.equal(res.classification, "network");
  assert.equal(res.statusCode, 503);
});

test("classifyError: identifies timeout errors correctly", () => {
  const res = classifyError({ message: "Request timed out", code: "ETIMEDOUT" });
  assert.equal(res.classification, "timeout");
  assert.equal(res.statusCode, 504);
});

test("classifyError: identifies permission/RLS errors correctly", () => {
  const res = classifyError({ code: "42501", message: "row-level security policy violation" });
  assert.equal(res.classification, "permission");
  assert.equal(res.statusCode, 403);
});

test("classifyError: identifies 404/PGRST116 as not_found", () => {
  const res = classifyError({ code: "PGRST116", message: "0 rows returned" });
  assert.equal(res.classification, "not_found");
  assert.equal(res.statusCode, 404);
});

test("classifyError: identifies duplicate key (23505) as conflict", () => {
  const res = classifyError({ code: "23505", message: "duplicate key value" });
  assert.equal(res.classification, "conflict");
  assert.equal(res.statusCode, 409);
});

test("sanitizeDatabaseError: sanitizes RLS 42501 error without leaking schema", () => {
  const res = sanitizeDatabaseError({
    code: "42501",
    message: "new row violates row-level security policy for table machines",
  });
  assert.equal(res.statusCode, 403);
  assert.ok(res.error.includes("Permission denied"));
  assert.ok(!res.error.includes("row-level security"));
});

test("sanitizeDatabaseError: sanitizes 23505 unique constraint for machine_id", () => {
  const res = sanitizeDatabaseError({
    code: "23505",
    message: 'duplicate key value violates unique constraint "machines_machine_id_key"',
  });
  assert.equal(res.statusCode, 409);
  assert.ok(res.error.includes("Machine ID already exists"));
  assert.ok(res.fieldErrors?.machine_id !== undefined);
});

test("sanitizeDatabaseError: sanitizes 23505 unique constraint for client GSTIN", () => {
  const res = sanitizeDatabaseError({
    code: "23505",
    message: 'duplicate key value violates unique constraint "clients_gstin_key"',
  });
  assert.equal(res.statusCode, 409);
  assert.ok(res.error.includes("GSTIN is already registered"));
  assert.ok(res.fieldErrors?.gstin !== undefined);
});

test("sanitizeDatabaseError: sanitizes 23503 foreign key constraint without leaking constraint names", () => {
  const res = sanitizeDatabaseError({
    code: "23503",
    message: 'update or delete on table "machines" violates foreign key constraint "fk_machine"',
  });
  assert.equal(res.statusCode, 409);
  assert.ok(res.error.includes("Cannot complete operation"));
  assert.ok(!res.error.includes("fk_machine"));
});

test("sanitizeDatabaseError: sanitizes 23514 check constraint for hour meter range", () => {
  const res = sanitizeDatabaseError({
    code: "23514",
    message: 'violates check constraint "chk_machine_hour_logs_meter_range"',
  });
  assert.equal(res.statusCode, 400);
  assert.ok(
    res.error.includes("Ending hour meter reading cannot be less than starting hour meter reading")
  );
});

test("sanitizeUserErrorMessage: scrubs raw SQL syntax messages", () => {
  const msg = sanitizeUserErrorMessage('error: (SQLSTATE 42601) syntax error at or near "SELECT"');
  assert.ok(!msg.includes("SQLSTATE"));
  assert.ok(!msg.includes("SELECT"));
});

test("sanitizeUserErrorMessage: normalizes User document not found with UUID", () => {
  const msg = sanitizeUserErrorMessage("User document not found with ID 09d89890-3769-4979-b6d6-9c4a4f125374");
  assert.equal(msg, "Document record not found or has already been reviewed.");
});

test("sanitizeDatabaseError: normalizes P0001 User document not found", () => {
  const res = sanitizeDatabaseError({
    code: "P0001",
    message: "User document not found with ID 09d89890-3769-4979-b6d6-9c4a4f125374",
  });
  assert.equal(res.error, "Document record not found or has already been reviewed.");
  assert.equal(res.statusCode, 404);
});

test("sanitizeDatabaseError: normalizes P0001 terminal state conflict", () => {
  const res = sanitizeDatabaseError({
    code: "P0001",
    message: "Request is already in terminal state approved",
  });
  assert.equal(res.error, "This request was already decided by an administrator.");
  assert.equal(res.statusCode, 409);
});

test("sanitizeUserErrorMessage: preserves safe plain text messages", () => {
  const msg = sanitizeUserErrorMessage("Please check your email address.");
  assert.equal(msg, "Please check your email address.");
});

test("isAbortError: detects Supabase postgrest AbortError correctly", () => {
  const supabaseAbortError = {
    message: "AbortError: signal is aborted without reason",
    details: "AbortError: signal is aborted without reason\n    at Object.onCancel",
    hint: "Request was aborted (timeout or manual cancellation)",
    code: "",
  };
  assert.equal(isAbortError(supabaseAbortError), true);
});

test("isAbortError: detects signal.aborted = true even if error is generic", () => {
  const controller = new AbortController();
  controller.abort();
  assert.equal(isAbortError(new Error("Generic error"), controller.signal), true);
});

test("isAbortError: detects DOMException AbortError", () => {
  const domAbort = new DOMException("The user aborted a request.", "AbortError");
  assert.equal(isAbortError(domAbort), true);
});

test("isNetworkError: detects Android Hermes UnknownHostException (DNS failure)", () => {
 const dnsFailure = new Error(
 'fetch failed: java.net.UnknownHostException: Unable to resolve host "vlmxciuogczumumrwyot.supabase.co": No address associated with hostname'
 );
 assert.equal(isNetworkError(dnsFailure), true);
});

test("isNetworkError: detects web and iOS transport failures", () => {
 assert.equal(isNetworkError(new TypeError("Network request failed")), true);
 assert.equal(isNetworkError(new Error("TypeError: Failed to fetch")), true);
 assert.equal(isNetworkError(new Error("The Internet connection appears to be offline.")), true);
 assert.equal(isNetworkError({ code: "ENOTFOUND", message: "lookup failed" }), true);
});

test("isNetworkError: returns false for database, permission, validation, and abort errors", () => {
 assert.equal(isNetworkError({ code: "42501", message: "row-level security policy violation" }), false);
 assert.equal(isNetworkError({ code: "23505", message: "duplicate key value violates unique constraint" }), false);
 assert.equal(isNetworkError(new DOMException("The user aborted a request.", "AbortError")), false);
 assert.equal(isNetworkError(null), false);
 assert.equal(isNetworkError(undefined), false);
});

test("classifyError: classifies Android DNS/UnknownHost failures as network without leaking the host", () => {
 const res = classifyError(
 new Error(
 'fetch failed: java.net.UnknownHostException: Unable to resolve host "vlmxciuogczumumrwyot.supabase.co": No address associated with hostname'
 )
 );
 assert.equal(res.classification, "network");
 assert.equal(res.statusCode, 503);
 assert.ok(!res.message.includes("supabase.co"));
 assert.ok(!res.message.includes("UnknownHost"));
});

test("isAbortError: returns false for actual database or network errors", () => {
  assert.equal(isAbortError({ code: "42501", message: "permission denied" }), false);
  assert.equal(isAbortError(new Error("Failed to fetch")), false);
  assert.equal(isAbortError(null), false);
  assert.equal(isAbortError(undefined), false);
});

test("sanitizeDatabaseError: maps chronological HMR continuity and zero-HMR check codes cleanly", () => {
  const reg = sanitizeDatabaseError({ code: "23514", details: "HMR_CONTINUITY_REGRESSION", message: "regression" });
  assert.equal(reg.statusCode, 400);
  assert.ok(reg.fieldErrors?.startMeter);

  const overlap = sanitizeDatabaseError({ code: "23514", details: "HMR_NEXT_SHIFT_OVERLAP", message: "overlap" });
  assert.equal(overlap.statusCode, 400);
  assert.ok(overlap.fieldErrors?.endMeter);

  const zero = sanitizeDatabaseError({ code: "23514", details: "ZERO_HMR_BREAKDOWN_REQUIRED", message: "breakdown required" });
  assert.equal(zero.statusCode, 400);
  assert.ok(zero.fieldErrors?.endMeter);

  const zeroLegacy = sanitizeDatabaseError({ code: "23514", details: "ZERO_HMR_REMARKS_REQUIRED", message: "remarks" });
  assert.equal(zeroLegacy.statusCode, 400);
  assert.ok(zeroLegacy.fieldErrors?.endMeter);
});
