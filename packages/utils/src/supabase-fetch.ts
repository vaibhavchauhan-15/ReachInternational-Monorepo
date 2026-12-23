import { isAbortError, isNetworkError } from "./errors.ts";

export function chunkIds<T>(ids: readonly T[], chunkSize = 150): T[][] {
  if (!Array.isArray(ids) || ids.length === 0) return [];
  const safeSize = Math.max(1, Math.floor(chunkSize));
  const out: T[][] = [];
  for (let i = 0; i < ids.length; i += safeSize) {
    out.push(ids.slice(i, i + safeSize));
  }
  return out;
}

/**
 * Explicit allowlist of strictly read-only PostgreSQL RPC endpoints invoked via PostgREST POST.
 * Non-allowlisted POST/PUT/PATCH/DELETE requests are NEVER retried automatically so writes stay 100% idempotency-safe.
 */
export const READ_ONLY_SUPABASE_RPCS: ReadonlySet<string> = new Set([
  "approval_counts",
  "approval_get",
  "approval_list",
  "check_user_can_access_machine",
  "find_similar_sites",
  "is_operator_under_supervisor",
  "notification_list",
  "notification_unread_count",
  "get_active_supervisors_public",
  "get_admin_dashboard",
  "get_attendance_daily_detail",
  "get_attendance_monthly_summary",
  "get_audit_tab_counts",
  "get_client_detail_kpi_stats",
  "get_client_detail_overview",
  "get_client_sites_dropdown",
  "get_client_with_sites",
  "get_clients_directory_summary",
  "get_hiring_summary",
  "get_hr_dashboard",
  "get_hr_payroll_summary",
  "get_machine_hour_log_summary",
  "get_machines_directory_summary",
  "get_manager_dashboard",
  "get_operation_logs",
  "get_operations_summary",
  "get_operator_assigned_machines",
  "get_operator_dashboard",
  "get_operator_entry_context",
  "get_public_job_by_slug",
  "get_public_job_filters",
  "get_public_job_slugs",
  "get_public_jobs",
  "get_shift_tasks",
  "get_super_admin_dashboard",
  "get_supervisor_dashboard",
  "get_supervisor_operators",
  "get_today_shift_log_monitor",
  "get_today_shift_log_monitor_export",
  "get_today_shift_log_monitor_paginated",
  "get_today_shift_monitor_summary",
  "get_user_aggregates",
  "get_user_assigned_machines",
  "get_user_edit_bootstrap",
  "get_user_summary_kpis",
  "get_users_directory",
  "get_users_directory_summary",
]);

const RETRYABLE_HTTP_STATUSES: ReadonlySet<number> = new Set([
  408, // Request Timeout
  502, // Bad Gateway
  503, // Service Unavailable
  504, // Gateway Timeout
  520, // Cloudflare Unknown Error
  521, // Cloudflare Web Server Is Down
  522, // Cloudflare Connection Timed Out
  523, // Cloudflare Origin Is Unreachable
  524, // Cloudflare A Timeout Occurred
]);

function resolveRequestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (typeof URL !== "undefined" && input instanceof URL) return input.toString();
  if (typeof Request !== "undefined" && input instanceof Request) return input.url;
  return String((input as { url?: unknown })?.url ?? input);
}

function resolveRequestMethod(input: RequestInfo | URL, init?: RequestInit): string {
  if (init?.method) return init.method.toUpperCase();
  if (typeof Request !== "undefined" && input instanceof Request && input.method) {
    return input.method.toUpperCase();
  }
  return "GET";
}

function extractRpcName(urlStr: string): string | null {
  try {
    const parsed = new URL(urlStr, "https://supabase.local");
    const match = parsed.pathname.match(/\/rest\/v1\/rpc\/([a-zA-Z0-9_]+)$/);
    return match ? match[1] : null;
  } catch {
    const match = urlStr.match(/\/rest\/v1\/rpc\/([a-zA-Z0-9_]+)(?:[?#]|$)/);
    return match ? match[1] : null;
  }
}

/**
 * Determines whether a Supabase HTTP request is a strictly idempotent read
 * that can safely be retried on transient socket/gateway failures.
 */
export function isIdempotentSupabaseReadRequest(
  input: RequestInfo | URL,
  init?: RequestInit
): boolean {
  const method = resolveRequestMethod(input, init);
  if (method === "GET" || method === "HEAD") {
    return true;
  }
  if (method === "POST") {
    const rpcName = extractRpcName(resolveRequestUrl(input));
    return Boolean(rpcName && READ_ONLY_SUPABASE_RPCS.has(rpcName));
  }
  return false;
}

export function isRetryableSupabaseStatus(status: number): boolean {
  return RETRYABLE_HTTP_STATUSES.has(status);
}

function isRetryableTransportError(err: unknown): boolean {
  if (!err) return false;
  if (isNetworkError(err)) return true;

  const obj = err as { name?: unknown; code?: unknown; message?: unknown; cause?: unknown };
  const name = typeof obj.name === "string" ? obj.name : "";
  const code = typeof obj.code === "string" ? obj.code.toUpperCase() : "";
  const msg = typeof obj.message === "string" ? obj.message.toLowerCase() : "";

  if (name === "TimeoutError" || code === "ETIMEDOUT") {
    return true;
  }

  // Node undici / browser / Hermes generic fetch rejections
  if (
    err instanceof TypeError &&
    (msg.includes("fetch failed") ||
      msg.includes("network request failed") ||
      msg.includes("failed to fetch") ||
      msg.includes("load failed"))
  ) {
    return true;
  }

  if (obj.cause && obj.cause !== err) {
    return isRetryableTransportError(obj.cause);
  }

  return false;
}

function createAbortError(message = "The operation was aborted."): Error {
  const err = new Error(message);
  err.name = "AbortError";
  return err;
}

function createTimeoutError(timeoutMs: number): Error & { code: string } {
  const err = new Error(`Request timed out after ${timeoutMs}ms`) as Error & { code: string };
  err.name = "TimeoutError";
  err.code = "ETIMEDOUT";
  return err;
}

async function sleepWithSignal(ms: number, signal?: AbortSignal | null): Promise<void> {
  if (signal?.aborted) {
    throw createAbortError();
  }

  await new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timerId);
      reject(createAbortError());
    };

    const timerId = setTimeout(() => {
      if (signal) {
        signal.removeEventListener("abort", onAbort);
      }
      resolve();
    }, ms);

    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

export interface ResilientSupabaseFetchOptions {
  /** Timeout applied per attempt for idempotent read requests (default 15s). */
  timeoutMs?: number;
  /** Timeout applied to non-idempotent write/auth mutations (default 30s). */
  mutationTimeoutMs?: number;
  /** Maximum number of retries after initial failure for idempotent reads (default 2). */
  maxRetries?: number;
  /** Base delay in ms for exponential backoff with jitter (default 150ms). */
  baseDelayMs?: number;
  /** Custom underlying fetch implementation (defaults to globalThis.fetch). */
  fetchImpl?: typeof fetch;
  /** Optional log prefix for retry warnings. */
  logPrefix?: string;
}

/**
 * Wraps `fetch` with per-attempt AbortController timeouts and automatic jittered
 * retries strictly for idempotent Supabase read requests (`GET`, `HEAD`, and allowlisted read-only RPCs).
 */
export function createResilientSupabaseFetch(
  options: ResilientSupabaseFetchOptions = {}
): typeof fetch {
  const readTimeoutMs = options.timeoutMs ?? 15_000;
  const mutationTimeoutMs = options.mutationTimeoutMs ?? 30_000;
  const maxRetries = Math.max(0, options.maxRetries ?? 2);
  const baseDelayMs = Math.max(25, options.baseDelayMs ?? 150);
  const logPrefix = options.logPrefix ?? "[SupabaseFetch]";

  return async function resilientSupabaseFetch(
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> {
    const baseFetch = options.fetchImpl ?? globalThis.fetch;
    const isIdempotent = isIdempotentSupabaseReadRequest(input, init);
    const totalAttempts = isIdempotent ? maxRetries + 1 : 1;
    const effectiveTimeoutMs = isIdempotent ? readTimeoutMs : mutationTimeoutMs;
    const callerSignal =
      init?.signal ??
      (typeof Request !== "undefined" && input instanceof Request ? input.signal : undefined);

    for (let attempt = 0; attempt < totalAttempts; attempt++) {
      if (callerSignal?.aborted) {
        throw createAbortError();
      }

      const attemptController = new AbortController();
      let didTimeout = false;

      const onCallerAbort = () => {
        attemptController.abort();
      };
      if (callerSignal) {
        callerSignal.addEventListener("abort", onCallerAbort, { once: true });
      }

      const timeoutId =
        effectiveTimeoutMs > 0
          ? setTimeout(() => {
              didTimeout = true;
              attemptController.abort();
            }, effectiveTimeoutMs)
          : undefined;

      try {
        const requestTarget =
          typeof Request !== "undefined" && input instanceof Request && attempt < totalAttempts - 1
            ? input.clone()
            : input;

        const response = await baseFetch(requestTarget, {
          ...init,
          signal: attemptController.signal,
        });

        if (
          isIdempotent &&
          attempt < totalAttempts - 1 &&
          isRetryableSupabaseStatus(response.status)
        ) {
          const status = response.status;
          try {
            await response.body?.cancel();
          } catch {
            // ignore stream cleanup failure
          }
          const jitter = Math.floor(Math.random() * 80);
          const delayMs = baseDelayMs * Math.pow(2, attempt) + jitter;
          console.warn(
            `${logPrefix} Transient HTTP ${status} on idempotent read (attempt ${attempt + 1}/${totalAttempts}); retrying in ${delayMs}ms.`
          );
          await sleepWithSignal(delayMs, callerSignal);
          continue;
        }

        return response;
      } catch (err) {
        if (callerSignal?.aborted) {
          throw err;
        }

        const normalizedErr = didTimeout ? createTimeoutError(effectiveTimeoutMs) : err;

        if (
          isIdempotent &&
          attempt < totalAttempts - 1 &&
          !isAbortError(normalizedErr, callerSignal) &&
          isRetryableTransportError(normalizedErr)
        ) {
          const jitter = Math.floor(Math.random() * 80);
          const delayMs = baseDelayMs * Math.pow(2, attempt) + jitter;
          console.warn(
            `${logPrefix} Transient transport failure on idempotent read (attempt ${attempt + 1}/${totalAttempts}):`,
            normalizedErr instanceof Error ? normalizedErr.message : String(normalizedErr)
          );
          await sleepWithSignal(delayMs, callerSignal);
          continue;
        }

        throw normalizedErr;
      } finally {
        if (timeoutId !== undefined) {
          clearTimeout(timeoutId);
        }
        if (callerSignal) {
          callerSignal.removeEventListener("abort", onCallerAbort);
        }
      }
    }

    throw new Error(`${logPrefix} Exhausted all retry attempts without returning a response.`);
  };
}
