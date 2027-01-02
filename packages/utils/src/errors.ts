/**
 * ReachInternational Monorepo — Authoritative Centralized Error Sanitizer & Classifier
 * 
 * Invariants:
 * 1. ZERO technical leakage (SQLSTATE, table names, raw constraint names, stack traces).
 * 2. Consistent HTTP status codes and user-facing messages across Web and Native Mobile.
 * 3. Field-level mapping for unique and validation constraints.
 * 4. User enumeration defense.
 */

export type ErrorClassification =
  | "network"
  | "timeout"
  | "server"
  | "permission"
  | "validation"
  | "conflict"
  | "not_found"
  | "generic";

export interface SanitizedDatabaseErrorResult {
  error: string;
  message?: string;
  fieldErrors?: Record<string, string>;
  code?: string;
  statusCode: number;
}

export interface ClassifiedError {
  classification: ErrorClassification;
  title: string;
  message: string;
  statusCode: number;
}

/**
 * Strips raw SQL keywords, internal table references, and technical stack details.
 */
export function sanitizeUserErrorMessage(error: unknown, fallback = "An unexpected error occurred. Please try again."): string {
  if (!error) return fallback;

  const raw =
    typeof error === "string"
      ? error
      : (error as any)?.message || (error as any)?.error_description || String(error);

  const trimmed = raw.trim();
  if (!trimmed) return fallback;

  // Check for database / SQL artifacts
  const lower = trimmed.toLowerCase();
  if (
    lower.includes("user document not found") ||
    lower.includes("document not found with id")
  ) {
    return "Document record not found or has already been reviewed.";
  }
  if (
    lower.includes("(sqlstate") ||
    lower.includes("relation \"") ||
    lower.includes("violates foreign key") ||
    lower.includes("violates check constraint") ||
    lower.includes("duplicate key value") ||
    lower.includes("syntax error at or near") ||
    lower.includes("public.") ||
    lower.includes("pgrst") ||
    lower.includes("column \"")
  ) {
    return sanitizeDatabaseError(error, fallback).error;
  }

  // Cap message length to prevent UI overflow
  if (trimmed.length > 180) {
    return fallback;
  }

  return trimmed;
}

/**
 * Transport / DNS failure signatures.
 *
 * React Native (Hermes) surfaces a dead network or a broken DNS resolver as a native
 * exception string rather than a typed error, e.g. on Android:
 * "fetch failed: java.net.UnknownHostException: Unable to resolve host \"<ref>.supabase.co\": No address associated with hostname"
 * Web surfaces the same class of failure as "TypeError: Failed to fetch".
 */
const NETWORK_ERROR_TOKENS: readonly string[] = [
 "network request failed",
 "failed to fetch",
 "fetch failed",
 "network error",
 "enotfound",
 "eai_again",
 "econnrefused",
 "econnreset",
 "enetunreach",
 "ehostunreach",
 "unknownhost",
 "unable to resolve host",
 "no address associated with hostname",
 "network is unreachable",
 "the internet connection appears to be offline",
 "could not connect to the server",
 "nsurlerrordomain",
];

const NETWORK_ERROR_CODES: ReadonlySet<string> = new Set([
 "NETWORK_ERROR",
 "ENOTFOUND",
 "EAI_AGAIN",
 "ECONNREFUSED",
 "ECONNRESET",
 "ENETUNREACH",
 "EHOSTUNREACH",
]);

/**
 * Detects transport-level failures: offline device, DNS resolution failure, refused or
 * reset connections. These are expected runtime conditions (never defects), so callers
 * degrade to cached UI with a retry affordance instead of treating them as crashes.
 *
 * Cancellation is NOT a network failure — use `isAbortError` for aborted requests.
 */
export function isNetworkError(error: unknown): boolean {
 if (!error) return false;

 const raw =
 typeof error === "string"
 ? error
 : (error as any)?.message || (error as any)?.error_description || "";
 const lower = String(raw).toLowerCase();
 const code = String((error as any)?.code || (error as any)?.status || "").toUpperCase();

 if (NETWORK_ERROR_CODES.has(code)) return true;
 return NETWORK_ERROR_TOKENS.some((token) => lower.includes(token));
}

/**
 * Classifies an error into standard categories with friendly titles and sanitized messages.
 * Cross-platform: Used across Web ErrorState, Mobile ErrorState, and API catch handlers.
 */
export function classifyError(error: unknown): ClassifiedError {
  if (!error) {
    return {
      classification: "generic",
      title: "Unable to Load Data",
      message: "An unexpected issue occurred. Please check your connection and try again.",
      statusCode: 500,
    };
  }

  const rawMessage =
    typeof error === "string"
      ? error
      : (error as any)?.message || (error as any)?.error_description || String(error);

  const lower = rawMessage.toLowerCase();
  const code = String((error as any)?.code || (error as any)?.status || "");

  // 1. Network / Offline (offline device, DNS failure, refused/reset connection)
  if (
    isNetworkError(error) ||
    lower.includes("network") ||
    lower.includes("offline") ||
    lower.includes("failed to fetch") ||
    lower.includes("connection") ||
    lower.includes("internet") ||
    lower.includes("enotfound") ||
    code === "NETWORK_ERROR"
  ) {
    return {
      classification: "network",
      title: "No Internet Connection",
      message: "Please check your network connection and try again.",
      statusCode: 503,
    };
  }

  // 2. Timeout
  if (
    lower.includes("timeout") ||
    lower.includes("timed out") ||
    lower.includes("aborted") ||
    code === "ETIMEDOUT" ||
    code === "408"
  ) {
    return {
      classification: "timeout",
      title: "Request Timed Out",
      message: "The server took too long to respond. Please verify your connection and try again.",
      statusCode: 504,
    };
  }

  // 3. Permission / Forbidden
  if (
    lower.includes("permission") ||
    lower.includes("forbidden") ||
    lower.includes("unauthorized") ||
    lower.includes("row-level security") ||
    lower.includes("access denied") ||
    code === "42501" ||
    code === "403" ||
    code === "401"
  ) {
    return {
      classification: "permission",
      title: "Access Restricted",
      message: "You do not have authorization to view or modify this resource.",
      statusCode: 403,
    };
  }

  // 4. Resource Not Found
  if (
    code === "404" ||
    code === "PGRST116" ||
    lower.includes("not found") ||
    lower.includes("does not exist")
  ) {
    return {
      classification: "not_found",
      title: "Resource Not Found",
      message: "The requested record could not be found or has been removed.",
      statusCode: 404,
    };
  }

  // 5. Conflict / Duplicate
  if (
    code === "409" ||
    code === "23505" ||
    lower.includes("conflict") ||
    lower.includes("already exists") ||
    lower.includes("duplicate")
  ) {
    return {
      classification: "conflict",
      title: "Duplicate Record",
      message: "A record with these details already exists.",
      statusCode: 409,
    };
  }

  // 6. Validation Error
  if (
    code === "400" ||
    code === "23514" ||
    code === "23502" ||
    code === "22P02" ||
    lower.includes("validation") ||
    lower.includes("invalid")
  ) {
    return {
      classification: "validation",
      title: "Validation Failed",
      message: "Please review the highlighted fields and correct the errors before submitting.",
      statusCode: 400,
    };
  }

  // 7. Server / Database Error
  if (
    code.startsWith("5") ||
    code === "P0001" ||
    lower.includes("internal server") ||
    lower.includes("database error")
  ) {
    return {
      classification: "server",
      title: "Service Temporarily Unavailable",
      message: "An internal operational error occurred. Our team has been notified.",
      statusCode: 500,
    };
  }

  // 8. Generic Sanitized
  return {
    classification: "generic",
    title: "Unable to Process Request",
    message: sanitizeUserErrorMessage(error),
    statusCode: 500,
  };
}

/**
 * Detects whether an error or signal was caused by an aborted/cancelled request.
 * Useful to prevent unnecessary console.error logs or error alerts when components unmount
 * or queries are cancelled.
 */
export function isAbortError(error: unknown, signal?: AbortSignal | null): boolean {
  if (signal?.aborted) return true;
  if (!error) return false;
  if (typeof error === "object") {
    const err = error as any;
    if (err.name === "AbortError") return true;
    const msg = typeof err.message === "string" ? err.message : "";
    const hint = typeof err.hint === "string" ? err.hint : "";
    const details = typeof err.details === "string" ? err.details : "";
    const code = String(err.code || "");
    if (
      msg.toLowerCase().includes("abort") ||
      msg.includes("signal is aborted") ||
      hint.toLowerCase().includes("abort") ||
      hint.includes("manual cancellation") ||
      details.toLowerCase().includes("abort") ||
      details.includes("signal is aborted") ||
      code === "20"
    ) {
      return true;
    }
  }
  if (typeof error === "string") {
    const lower = error.toLowerCase();
    return lower.includes("abort") || lower.includes("signal is aborted");
  }
  return false;
}

/**
 * Intercepts PostgreSQL, PostgREST, and Supabase RPC database exceptions
 * and returns safe, user-friendly messages and field-level error maps.
 */
export function sanitizeDatabaseError(
  error: unknown,
  fallback = "Failed to complete operation. Please check your inputs and try again."
): SanitizedDatabaseErrorResult {
  const res = _sanitizeDatabaseErrorRaw(error, fallback);
  return {
    ...res,
    message: res.error,
  };
}

function _sanitizeDatabaseErrorRaw(
  error: unknown,
  fallback = "Failed to complete operation. Please check your inputs and try again."
): Omit<SanitizedDatabaseErrorResult, "message"> {
  if (!error) {
    return { error: fallback, statusCode: 500 };
  }

  const err = error as { code?: string; message?: string; details?: string; hint?: string };
  const code = String(err.code || "").trim();
  const msg = String(err.message || "");
  const details = String(err.details || "");
  const combined = `${msg} ${details}`.toLowerCase();

  // 1. Permission / RLS Violations (42501)
  if (code === "42501" || combined.includes("row-level security") || combined.includes("permission denied")) {
    return {
      error: "Permission denied: Your account role does not have authorization to perform this action.",
      code: "42501",
      statusCode: 403,
    };
  }

  // 2. Unique Constraint Violations (23505)
  if (code === "23505" || combined.includes("duplicate key") || combined.includes("unique constraint")) {
    // Machine ID
    if (combined.includes("machines_machine_id_key") || combined.includes("machine_id")) {
      return {
        error: "A machine with this Machine ID already exists in the inventory.",
        fieldErrors: { machine_id: "Machine ID is already registered." },
        code: "23505",
        statusCode: 409,
      };
    }

    // Serial Number
    if (combined.includes("serial_number") || combined.includes("idx_machines_serial_number")) {
      return {
        error: "A machine with this Serial Number already exists in the inventory.",
        fieldErrors: { serial_number: "Serial Number is already registered." },
        code: "23505",
        statusCode: 409,
      };
    }

    // Client GSTIN
    if (combined.includes("gstin") || combined.includes("clients_gstin_key")) {
      return {
        error: "A client with this GSTIN is already registered in the system.",
        fieldErrors: { gstin: "GSTIN is already registered." },
        code: "23505",
        statusCode: 409,
      };
    }

    // Client Company Name / Code
    if (combined.includes("company_name") || combined.includes("client_code")) {
      return {
        error: "A client with this name or code already exists in the directory.",
        fieldErrors: { companyName: "Client company name is already registered." },
        code: "23505",
        statusCode: 409,
      };
    }

    // Client Site Name / Code
    if (combined.includes("client_sites") || combined.includes("site_code")) {
      return {
        error: "A client site with this name or code already exists for this client.",
        fieldErrors: { site_name: "Site name or code already registered." },
        code: "23505",
        statusCode: 409,
      };
    }

    // User Email / Phone
    if (combined.includes("users_email_key") || combined.includes("email")) {
      return {
        error: "An account with this email address already exists.",
        fieldErrors: { email: "Email is already registered." },
        code: "23505",
        statusCode: 409,
      };
    }
    if (combined.includes("phone")) {
      return {
        error: "An account with this mobile phone number already exists.",
        fieldErrors: { phone: "Phone number is already registered." },
        code: "23505",
        statusCode: 409,
      };
    }

    // Machine Shift Logs — Operator Duplicate Shift
    if (combined.includes("uq_machine_hour_logs_operator_date_shift")) {
      return {
        error: "Operator has already recorded a log for this shift today. An operator cannot run multiple machines during the same shift.",
        code: "23505",
        statusCode: 409,
      };
    }

    // Machine Shift Logs — Machine Duplicate Shift
    if (
      combined.includes("uq_machine_hour_logs_machine_date_shift") ||
      combined.includes("idx_mhl_assignment_log_date_unique")
    ) {
      return {
        error: "This shift is already logged for this machine on the selected date.",
        code: "23505",
        statusCode: 409,
      };
    }

    if (combined.includes("uq_machine_hour_logs_machine_date_standby")) {
      return {
        error: "Standby is already logged for this machine on the selected date.",
        code: "23505",
        statusCode: 409,
      };
    }

    // Idempotency Key
    if (combined.includes("idempotency_key")) {
      return {
        error: "This shift log entry has already been processed. Please refresh to view latest records.",
        code: "23505",
        statusCode: 409,
      };
    }

    return {
      error: "A record with these unique details already exists in the system.",
      code: "23505",
      statusCode: 409,
    };
  }

  // 3. Foreign Key Violations (23503)
  if (code === "23503" || combined.includes("foreign key constraint") || combined.includes("is not present in table")) {
    if (combined.includes("machines_site_fk") || combined.includes("mhl_site_fk")) {
      return {
        error: "The selected deployment site is not associated with this client. Please select a valid site.",
        fieldErrors: { site_id: "Selected site does not belong to the assigned client." },
        code: "23503",
        statusCode: 400,
      };
    }
    if (combined.includes("machines") || combined.includes("machine_id")) {
      return {
        error: "Cannot complete operation: Active shift logs or assignments are attached to this machine.",
        code: "23503",
        statusCode: 409,
      };
    }
    if (combined.includes("clients") || combined.includes("client_id")) {
      return {
        error: "Cannot complete operation: Machinery or sites are actively associated with this client.",
        code: "23503",
        statusCode: 409,
      };
    }
    if (combined.includes("users") || combined.includes("user_id") || combined.includes("operator_id")) {
      return {
        error: "The referenced employee or personnel record could not be found or has active assignments.",
        code: "23503",
        statusCode: 409,
      };
    }
    return {
      error: "Cannot delete or modify this record because related dependent records exist.",
      code: "23503",
      statusCode: 409,
    };
  }

  // 4. Check Constraint Violations (23514)
  if (code === "23514" || combined.includes("violates check constraint")) {
    if (combined.includes("machines_site_needs_client") || combined.includes("site_needs_client")) {
      return {
        error: "A client must be assigned before designating a deployment site. Please assign a client or clear the site.",
        fieldErrors: { client_id: "Client is required when a deployment site is specified.", site_id: "Site requires a client." },
        code: "23514",
        statusCode: 400,
      };
    }
    if (combined.includes("check_machines_serial_number_not_empty") || combined.includes("serial_number_not_empty")) {
      return {
        error: "Serial number is mandatory and cannot be empty.",
        fieldErrors: { serial_number: "Serial number is required." },
        code: "23514",
        statusCode: 400,
      };
    }
    if (
      combined.includes("hmr_continuity_regression") ||
      combined.includes("below previous shift") ||
      combined.includes("cannot be less than previous")
    ) {
      return {
        error: "Start HMR cannot be below the previous shift's Close.",
        fieldErrors: { startMeter: "Below prior shift's Close." },
        code: "23514",
        statusCode: 400,
      };
    }
    if (
      combined.includes("hmr_continuity_mismatch") ||
      combined.includes("must match previous")
    ) {
      return {
        error: "Start HMR must match prior Close. Ask supervisor to adjust.",
        fieldErrors: { startMeter: "Must match prior Close." },
        code: "23514",
        statusCode: 400,
      };
    }
    if (combined.includes("hmr_gap_remarks_required")) {
      return {
        error: "Explain the HMR jump from prior Close in Remarks (min 5 chars).",
        fieldErrors: { remarks: "Explain HMR gap (min 5 chars)." },
        code: "23514",
        statusCode: 400,
      };
    }
    if (combined.includes("hmr_next_shift_overlap") || combined.includes("exceeds subsequent")) {
      return {
        error: "Closing HMR exceeds the next shift's Start HMR.",
        fieldErrors: { endMeter: "Exceeds next shift's Start." },
        code: "23514",
        statusCode: 400,
      };
    }
    if (
      combined.includes("zero_hmr_breakdown_required") ||
      combined.includes("only allowed when breakdown is enabled")
    ) {
      return {
        error: "Start and End HMR can be the same only if Breakdown is enabled.",
        fieldErrors: { endMeter: "Same as Start HMR requires Breakdown." },
        code: "23514",
        statusCode: 400,
      };
    }
    if (
      combined.includes("zero_hmr_remarks_required") ||
      combined.includes("zero_hmr_remarks_too_short") ||
      combined.includes("chk_mhl_non_breakdown_zero_hmr_remarks")
    ) {
      return {
        error: "Start and End HMR can be the same only if Breakdown is enabled.",
        fieldErrors: { endMeter: "Same as Start HMR requires Breakdown." },
        code: "23514",
        statusCode: 400,
      };
    }
    if (combined.includes("exceeds maximum allowed limit") || combined.includes("1000000")) {
      return {
        error: "Meter reading cannot exceed 1,000,000 hrs.",
        fieldErrors: { endMeter: "Cannot exceed 1,000,000 hrs." },
        code: "23514",
        statusCode: 400,
      };
    }
    if (
      combined.includes("meter_range") ||
      combined.includes("chk_end_meter_gte_start") ||
      combined.includes("cannot be less than start meter")
    ) {
      return {
        error: "Ending hour meter reading cannot be less than starting hour meter reading.",
        fieldErrors: { endMeter: "Ending meter must be greater than or equal to starting meter." },
        code: "23514",
        statusCode: 400,
      };
    }
    if (combined.includes("max_running_hours") || combined.includes("cannot exceed 24 hours")) {
      return {
        error: "A single shift cannot exceed 24 hours.",
        fieldErrors: { endMeter: "Running hours cannot exceed 24 hours." },
        code: "23514",
        statusCode: 400,
      };
    }
    if (combined.includes("machine_hour_logs_datetime_order")) {
      return {
        error: "Shift end time must be after start time.",
        code: "23514",
        statusCode: 400,
      };
    }
    if (combined.includes("chk_mhl_maintenance_bounds")) {
      return {
        error: "Maintenance allowance cannot exceed breakdown time.",
        code: "23514",
        statusCode: 400,
      };
    }
    if (combined.includes("meter_positive") || combined.includes("hour_meter_positive")) {
      return {
        error: "Hour meter reading cannot be negative.",
        fieldErrors: { endMeter: "Meter reading must be positive." },
        code: "23514",
        statusCode: 400,
      };
    }
    if (combined.includes("before shift end") || combined.includes("cannot log before shift end")) {
      return {
        error: "Shift has not ended yet. Shift logs can only be recorded after your shift concludes.",
        code: "23514",
        statusCode: 400,
      };
    }
    if (combined.includes("status_check")) {
      return {
        error: "Invalid status value provided. Please choose a valid status option.",
        code: "23514",
        statusCode: 400,
      };
    }
    return {
      error: "The entered values violate business validation rules. Please verify your inputs.",
      code: "23514",
      statusCode: 400,
    };
  }

  // 5. Not Null Violations (23502)
  if (code === "23502" || combined.includes("null value in column")) {
    return {
      error: "Mandatory details are missing. Please complete all required fields.",
      code: "23502",
      statusCode: 400,
    };
  }

  // 6. Invalid Syntax / UUID / Integer Format (22P02)
  if (code === "22P02" || combined.includes("invalid input syntax")) {
    return {
      error: "Invalid input format provided. Please check numeric and identifier values.",
      code: "22P02",
      statusCode: 400,
    };
  }

  // 7. PostgREST 0-row query error (PGRST116)
  if (code === "PGRST116" || combined.includes("0 rows")) {
    return {
      error: "The requested record was not found or has been removed.",
      code: "PGRST116",
      statusCode: 404,
    };
  }

  // 8. Custom Postgres Raise Exceptions (P0001)
  if (code === "P0001") {
    const lowerMsg = msg.toLowerCase();
    if (lowerMsg.includes("user document not found") || lowerMsg.includes("document not found")) {
      return {
        error: "Document record not found or has already been reviewed.",
        code: "P0001",
        statusCode: 404,
      };
    }
    if (lowerMsg.includes("already in terminal state") || lowerMsg.includes("already decided")) {
      return {
        error: "This request was already decided by an administrator.",
        code: "P0001",
        statusCode: 409,
      };
    }
    if (lowerMsg.includes("concurrency conflict") || lowerMsg.includes("expected version")) {
      return {
        error: "This request was modified by another user. Please refresh.",
        code: "P0001",
        statusCode: 409,
      };
    }
    if (lowerMsg.includes("is not authorized") || lowerMsg.includes("access denied")) {
      return {
        error: "Your role is not authorized to decide this request.",
        code: "P0001",
        statusCode: 403,
      };
    }

    // Strip raw UUIDs or technical identifiers from cleanMsg to prevent technical leakage
    let cleanMsg = msg
      .replace(/^error:\s*/i, "")
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "")
      .replace(/\s+/g, " ")
      .trim();

    if (cleanMsg.length > 140) {
      cleanMsg = "A database business rule check failed. Please review your entries.";
    }
    return {
      error: cleanMsg || "Operation failed business validation checks.",
      code: "P0001",
      statusCode: 400,
    };
  }

  return {
    error: fallback,
    statusCode: 500,
  };
}
