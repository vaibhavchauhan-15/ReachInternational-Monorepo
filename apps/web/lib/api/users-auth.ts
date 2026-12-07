import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { UserRole } from "@reachinternational/permissions";

const ALLOWED_ORIGIN_PATTERNS = [
  /^https?:\/\/localhost(:\d+)?$/,
  /^https?:\/\/127\.0\.0\.1(:\d+)?$/,
  /^https:\/\/([a-z0-9-]+\.)?reachinternational\.co\.in$/,
  /^https:\/\/([a-z0-9-]+\.)?vercel\.app$/,
];

/**
 * Resolves strict CORS headers for `/api/users/*` supporting trusted web,
 * Vercel preview, local Metro dev origins, and Bearer mobile requests.
 */
export function getUsersCorsHeaders(
  request?: NextRequest | Request | null,
  allowedMethods: string = "GET, POST, OPTIONS"
): Record<string, string> {
  const origin = request?.headers?.get("origin") || null;
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || "";

  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": allowedMethods,
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Requested-With",
    Vary: "Origin",
  };

  if (origin) {
    const isAllowed =
      (Boolean(appUrl) && origin === appUrl) ||
      ALLOWED_ORIGIN_PATTERNS.some((pattern) => pattern.test(origin));

    if (isAllowed) {
      headers["Access-Control-Allow-Origin"] = origin;
      headers["Access-Control-Allow-Credentials"] = "true";
    }
  }

  return headers;
}

export function usersApiJson(
  body: unknown,
  init: { status?: number; request?: NextRequest | Request | null; methods?: string } = {}
) {
  return NextResponse.json(body, {
    status: init.status ?? 200,
    headers: getUsersCorsHeaders(init.request, init.methods),
  });
}

export interface AuthenticatedUsersCaller {
  id: string;
  role: UserRole;
  full_name: string;
  email: string;
}

/**
 * Authenticates a Bearer JWT (native mobile / external API client) or SSR cookie
 * session in a single fast lookup and resolves the caller's canonical DB role.
 */
export async function authenticateUsersApiRequest(request: NextRequest): Promise<{
  caller: AuthenticatedUsersCaller;
  adminSupabase: ReturnType<typeof createSupabaseAdminClient>;
} | null> {
  const adminSupabase = createSupabaseAdminClient();
  const authHeader = request.headers.get("authorization");

  let authUserId: string | null = null;

  if (authHeader?.startsWith("Bearer ")) {
    const token = authHeader.slice(7).trim();
    if (!token) return null;
    const { data, error } = await adminSupabase.auth.getUser(token);
    if (error || !data.user) return null;
    authUserId = data.user.id;
  } else {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) return null;
    authUserId = data.user.id;
  }

  const { data: profile, error: profileErr } = await adminSupabase
    .from("users")
    .select("id, role, status, full_name, email")
    .eq("id", authUserId)
    .maybeSingle();

  if (profileErr || !profile || profile.status !== "active") {
    return null;
  }

  return {
    caller: {
      id: profile.id,
      role: String(profile.role).toLowerCase() as UserRole,
      full_name: profile.full_name || "",
      email: profile.email || "",
    },
    adminSupabase,
  };
}
