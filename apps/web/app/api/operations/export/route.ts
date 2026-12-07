import { NextRequest, NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getSupabaseUrl, getSupabasePublishableKey } from "@/lib/env/client";
import {
  OPERATIONS_EXPORT_BATCH_SIZE,
  OPERATIONS_EXPORT_GENERATED_AT_HEADER,
  OPERATIONS_EXPORT_MAX_ROWS,
  OPERATIONS_EXPORT_MAX_ROWS_HEADER,
  OPERATIONS_EXPORT_ROW_COUNT_HEADER,
  OperationsExportQuerySchema,
  type OperationsExportQuery,
} from "@reachinternational/validation";
import {
  formatOperationsExportTooManyRowsMessage,
  isAbortError,
  serializeOperationsExportCsvHeader,
  serializeOperationsExportCsvRow,
} from "@reachinternational/utils";
import {
  buildOperationsExportFileName,
  countOperationsExportRows,
  fetchOperationsExportBatch,
  isAuthorizedExportRole,
  toOperationsExportRow,
  type ExportActor,
  type OperationsExportCursor,
} from "@/lib/operations/export-filters";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

const ALLOWED_ORIGIN_PATTERNS = [
  /^https?:\/\/localhost(:\d+)?$/,
  /^https?:\/\/127\.0\.0\.1(:\d+)?$/,
  /^https:\/\/([a-z0-9-]+\.)?reachinternational\.co\.in$/,
  /^https:\/\/([a-z0-9-]+\.)?vercel\.app$/,
];

const EXPOSED_EXPORT_HEADERS = [
  OPERATIONS_EXPORT_ROW_COUNT_HEADER,
  OPERATIONS_EXPORT_MAX_ROWS_HEADER,
  OPERATIONS_EXPORT_GENERATED_AT_HEADER,
  "Content-Disposition",
].join(", ");

function getCorsHeaders(request: NextRequest): Record<string, string> {
  const origin = request.headers.get("origin");
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers":
      "Authorization, Content-Type, X-Requested-With",
    "Access-Control-Expose-Headers": EXPOSED_EXPORT_HEADERS,
    Vary: "Origin",
  };

  if (origin) {
    const allowed =
      (Boolean(process.env.NEXT_PUBLIC_APP_URL) &&
        origin === process.env.NEXT_PUBLIC_APP_URL) ||
      ALLOWED_ORIGIN_PATTERNS.some((pattern) => pattern.test(origin));
    if (allowed) {
      headers["Access-Control-Allow-Origin"] = origin;
      headers["Access-Control-Allow-Credentials"] = "true";
    }
  }

  return headers;
}

function errorResponse(
  request: NextRequest,
  status: number,
  message: string,
  extraBody: Record<string, unknown> = {},
  extraHeaders: Record<string, string> = {}
) {
  return NextResponse.json(
    { success: false, error: message, ...extraBody },
    {
      status,
      headers: {
        ...getCorsHeaders(request),
        ...extraHeaders,
        "Cache-Control": "no-store",
      },
    }
  );
}

type AuthenticatedExportCaller = ExportActor & {
  /** Client bound to the caller's credentials so RLS enforces scope. */
  dataClient: SupabaseClient;
};

async function authenticateExportCaller(
  request: NextRequest
): Promise<AuthenticatedExportCaller | null> {
  const adminClient = createSupabaseAdminClient();

  const resolveRole = async (userId: string): Promise<string | null> => {
    const { data } = await adminClient
      .from("users")
      .select("id, role")
      .eq("id", userId)
      .maybeSingle();
    return data?.role ?? null;
  };

  const authHeader = request.headers.get("authorization");
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const token = authHeader.substring(7).trim();
    if (!token) return null;

    const { data, error } = await adminClient.auth.getUser(token);
    if (error || !data?.user) return null;

    const role = await resolveRole(data.user.id);
    if (!role) return null;

    const dataClient = createClient(
      getSupabaseUrl(),
      getSupabasePublishableKey(),
      {
        auth: { persistSession: false, autoRefreshToken: false },
        global: { headers: { Authorization: `Bearer ${token}` } },
      }
    );

    return { userId: data.user.id, role, dataClient };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.getUser();
    if (error || !data?.user) return null;

    const role = await resolveRole(data.user.id);
    if (!role) return null;

    return { userId: data.user.id, role, dataClient: supabase };
  } catch {
    return null;
  }
}

function exportCountMetadataHeaders(count: number): Record<string, string> {
  return {
    [OPERATIONS_EXPORT_ROW_COUNT_HEADER]: String(count),
    [OPERATIONS_EXPORT_MAX_ROWS_HEADER]: String(OPERATIONS_EXPORT_MAX_ROWS),
    [OPERATIONS_EXPORT_GENERATED_AT_HEADER]: new Date().toISOString(),
  };
}

function exportCsvHeaders(
  params: OperationsExportQuery,
  count: number
): Record<string, string> {
  return {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="${buildOperationsExportFileName(
      params
    )}"`,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...exportCountMetadataHeaders(count),
  };
}

function parseQuery(request: NextRequest) {
  return OperationsExportQuerySchema.safeParse(
    Object.fromEntries(request.nextUrl.searchParams)
  );
}

function tooManyRowsResponse(request: NextRequest, count: number) {
  const message = formatOperationsExportTooManyRowsMessage(
    count,
    OPERATIONS_EXPORT_MAX_ROWS
  );
  return errorResponse(
    request,
    422,
    message,
    {
      totalCount: count,
      maxRows: OPERATIONS_EXPORT_MAX_ROWS,
    },
    exportCountMetadataHeaders(count)
  );
}

export async function OPTIONS(request: NextRequest) {
  const cors = getCorsHeaders(request);
  const origin = request.headers.get("origin");
  if (origin && !cors["Access-Control-Allow-Origin"]) {
    return new NextResponse(null, { status: 403, headers: cors });
  }
  return new NextResponse(null, { status: 204, headers: cors });
}

/**
 * HEAD /api/operations/export — returns the exact matching row count in HTTP
 * headers so the UI can display "N rows will be exported" before streaming.
 */
export async function HEAD(request: NextRequest) {
  const caller = await authenticateExportCaller(request);
  if (!caller) {
    return errorResponse(request, 401, "Unauthorized. Authentication is required.");
  }
  if (!isAuthorizedExportRole(caller.role)) {
    return errorResponse(
      request,
      403,
      "Forbidden. Insufficient permissions for operational export."
    );
  }

  const parsed = parseQuery(request);
  if (!parsed.success) {
    return errorResponse(
      request,
      400,
      parsed.error.issues[0]?.message ?? "Invalid export parameters"
    );
  }

  try {
    const count = await countOperationsExportRows(
      caller.dataClient,
      parsed.data,
      caller,
      { signal: request.signal }
    );
    if (count > OPERATIONS_EXPORT_MAX_ROWS) {
      return tooManyRowsResponse(request, count);
    }
    return new NextResponse(null, {
      status: 200,
      headers: {
        ...getCorsHeaders(request),
        ...exportCsvHeaders(parsed.data, count),
      },
    });
  } catch (error) {
    if (request.signal.aborted || isAbortError(error)) {
      return new NextResponse(null, { status: 499 });
    }
    return errorResponse(
      request,
      500,
      error instanceof Error ? error.message : "Failed to count export rows"
    );
  }
}

/**
 * GET /api/operations/export — streams a complete CSV ordered by
 * (log_date, created_at, id) in keyset-paginated batches of 1,000 rows.
 *
 * Memory stays flat regardless of result size. When the caller exceeds
 * OPERATIONS_EXPORT_MAX_ROWS the request fails loudly with the true count —
 * exports are never silently truncated.
 */
export async function GET(request: NextRequest) {
  const caller = await authenticateExportCaller(request);
  if (!caller) {
    return errorResponse(request, 401, "Unauthorized. Authentication is required.");
  }
  if (!isAuthorizedExportRole(caller.role)) {
    return errorResponse(
      request,
      403,
      "Forbidden. Insufficient permissions for operational export."
    );
  }

  const parsed = parseQuery(request);
  if (!parsed.success) {
    return errorResponse(
      request,
      400,
      parsed.error.issues[0]?.message ?? "Invalid export parameters"
    );
  }
  const params = parsed.data;

  let totalCount: number;
  try {
    totalCount = await countOperationsExportRows(
      caller.dataClient,
      params,
      caller,
      { signal: request.signal }
    );
  } catch (error) {
    if (request.signal.aborted || isAbortError(error)) {
      return errorResponse(request, 499, "Export request aborted.");
    }
    return errorResponse(
      request,
      500,
      error instanceof Error ? error.message : "Failed to count export rows"
    );
  }

  if (totalCount > OPERATIONS_EXPORT_MAX_ROWS) {
    return tooManyRowsResponse(request, totalCount);
  }

  const sortAsc = params.sort === "date-asc";
  const encoder = new TextEncoder();
  let cancelled = false;
  let closed = false;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const safeClose = () => {
        if (closed) return;
        closed = true;
        try {
          controller.close();
        } catch {
          // Ignore double close when stream is cancelled mid-flight.
        }
      };

      const safeError = (err: unknown) => {
        if (closed) return;
        closed = true;
        try {
          controller.error(
            err instanceof Error ? err : new Error("Export stream failed")
          );
        } catch {
          // Ignore if controller was already cancelled/closed.
        }
      };

      const onAbort = () => {
        cancelled = true;
        safeClose();
      };
      request.signal.addEventListener("abort", onAbort, { once: true });

      try {
        controller.enqueue(encoder.encode(serializeOperationsExportCsvHeader()));

        let cursor: OperationsExportCursor | null = null;

        for (;;) {
          if (cancelled || request.signal.aborted) {
            safeClose();
            return;
          }

          const rows = await fetchOperationsExportBatch(
            caller.dataClient,
            params,
            caller,
            {
              limit: OPERATIONS_EXPORT_BATCH_SIZE,
              ascending: sortAsc,
              cursor,
              signal: request.signal,
            }
          );

          if (cancelled || request.signal.aborted) {
            safeClose();
            return;
          }

          if (rows.length === 0) break;

          let chunk = "";
          for (const row of rows) {
            chunk +=
              serializeOperationsExportCsvRow(toOperationsExportRow(row)) +
              "\r\n";
          }
          if (chunk.length > 0 && !cancelled && !closed) {
            controller.enqueue(encoder.encode(chunk));
          }

          const last = rows[rows.length - 1];
          cursor = {
            logDate: String(last.log_date),
            createdAt: String(last.created_at),
            id: String(last.id),
          };

          if (rows.length < OPERATIONS_EXPORT_BATCH_SIZE) break;

          // Yield cleanly so cancellation can land between 1,000-row batches.
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }

        safeClose();
      } catch (error) {
        if (cancelled || request.signal.aborted || isAbortError(error)) {
          safeClose();
          return;
        }
        safeError(error);
      } finally {
        request.signal.removeEventListener("abort", onAbort);
      }
    },
    cancel() {
      cancelled = true;
      closed = true;
    },
  });

  return new NextResponse(stream, {
    status: 200,
    headers: {
      ...getCorsHeaders(request),
      ...exportCsvHeaders(params, totalCount),
    },
  });
}
