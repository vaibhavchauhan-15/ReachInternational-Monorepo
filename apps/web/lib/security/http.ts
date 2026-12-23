import { NextResponse, type NextRequest } from "next/server";

/**
 * Strict HTTP cache-prevention headers for signed URLs, auth/session payloads,
 * mutations, and operational cron/webhook endpoints.
 */
export const NO_CACHE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
  Pragma: "no-cache",
  Expires: "0",
} as const;

const UUID_V1_TO_5_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidUuid(value?: string | null): value is string {
  if (!value || typeof value !== "string") return false;
  return UUID_V1_TO_5_REGEX.test(value.trim());
}

export function noCacheJson(
  body: unknown,
  init: Omit<ResponseInit, "headers"> & { headers?: Record<string, string> } = {}
) {
  return NextResponse.json(body, {
    ...init,
    headers: {
      ...NO_CACHE_HEADERS,
      ...(init.headers || {}),
    },
  });
}

/**
 * Fast-path check for whether an API request carries a Bearer token or any
 * Supabase SSR session cookie (`sb-*`), allowing unauthenticated requests to fail
 * closed with 401 before allocating privileged/SSR Supabase clients.
 */
export function hasRequestAuthCredentials(request: NextRequest): boolean {
  const authHeader = request.headers.get("authorization");
  if (authHeader && authHeader.startsWith("Bearer ") && authHeader.slice(7).trim().length > 0) {
    return true;
  }
  return request.cookies.getAll().some((cookie) => cookie.name.startsWith("sb-"));
}

export function safeApiErrorResponse(
  logTag: string,
  err: unknown,
  publicMessage = "Internal server error.",
  status = 500,
  extraBody: Record<string, unknown> = {}
) {
  console.error(`[${logTag}]`, err);
  return noCacheJson(
    {
      ...extraBody,
      error: publicMessage,
    },
    { status }
  );
}
