import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { buildCorsHeaders } from "@/lib/security/cors";
import { NO_CACHE_HEADERS, hasRequestAuthCredentials } from "@/lib/security/http";
import type { UserRole } from "@reachinternational/permissions";

/**
 * Resolves strict CORS headers for `/api/users/*` supporting trusted web,
 * Vercel preview, local Metro dev origins, and Bearer mobile requests.
 */
export function getUsersCorsHeaders(
  request?: NextRequest | Request | null,
  allowedMethods: string = "GET, POST, OPTIONS"
): Record<string, string> {
  return buildCorsHeaders(request, { methods: allowedMethods });
}

export function usersApiJson(
  body: unknown,
  init: { status?: number; request?: NextRequest | Request | null; methods?: string } = {}
) {
  return NextResponse.json(body, {
    status: init.status ?? 200,
    headers: {
      ...NO_CACHE_HEADERS,
      ...getUsersCorsHeaders(init.request, init.methods),
    },
  });
}

export interface AuthenticatedUsersCaller {
  id: string;
  role: UserRole;
  full_name: string;
  email: string;
}

export type AuthenticateUsersApiResult =
  | {
      ok: true;
      caller: AuthenticatedUsersCaller;
      adminSupabase: ReturnType<typeof createSupabaseAdminClient>;
    }
  | {
      ok: false;
      status: 401 | 403;
      error: string;
    };

/**
 * Authenticates a Bearer JWT (native mobile / external API client) or SSR cookie
 * session and enforces `users.status === "active"`, distinguishing missing/invalid
 * sessions (401) from inactive/suspended/missing user profiles (403).
 */
export async function authenticateUsersApiCaller(
  request: NextRequest
): Promise<AuthenticateUsersApiResult> {
  if (!hasRequestAuthCredentials(request)) {
    return { ok: false, status: 401, error: "Unauthorized. Authentication is required." };
  }

  const adminSupabase = createSupabaseAdminClient();
  const authHeader = request.headers.get("authorization");

  let authUserId: string | null = null;

  if (authHeader?.startsWith("Bearer ")) {
    const token = authHeader.slice(7).trim();
    if (!token) {
      return { ok: false, status: 401, error: "Unauthorized. Authentication is required." };
    }
    const { data, error } = await adminSupabase.auth.getUser(token);
    if (error || !data.user) {
      return { ok: false, status: 401, error: "Unauthorized. Authentication is required." };
    }
    authUserId = data.user.id;
  } else {
    try {
      const supabase = await createSupabaseServerClient();
      const { data, error } = await supabase.auth.getUser();
      if (error || !data.user) {
        return { ok: false, status: 401, error: "Unauthorized. Authentication is required." };
      }
      authUserId = data.user.id;
    } catch {
      return { ok: false, status: 401, error: "Unauthorized. Authentication is required." };
    }
  }

  const { data: profile, error: profileErr } = await adminSupabase
    .from("users")
    .select("id, role, status, full_name, email")
    .eq("id", authUserId)
    .maybeSingle();

  if (profileErr || !profile || profile.status !== "active") {
    return {
      ok: false,
      status: 403,
      error: "Forbidden. Caller account is inactive or profile not found.",
    };
  }

  return {
    ok: true,
    caller: {
      id: profile.id,
      role: String(profile.role).toLowerCase() as UserRole,
      full_name: profile.full_name || "",
      email: profile.email || "",
    },
    adminSupabase,
  };
}

/**
 * Authenticates a Bearer JWT (native mobile / external API client) or SSR cookie
 * session in a single fast lookup and resolves the caller's canonical DB role.
 */
export async function authenticateUsersApiRequest(request: NextRequest): Promise<{
  caller: AuthenticatedUsersCaller;
  adminSupabase: ReturnType<typeof createSupabaseAdminClient>;
} | null> {
  const result = await authenticateUsersApiCaller(request);
  if (!result.ok) {
    return null;
  }
  return {
    caller: result.caller,
    adminSupabase: result.adminSupabase,
  };
}
