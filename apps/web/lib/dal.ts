import "server-only";
import { cache } from "react";
import { unstable_cache } from "next/cache";
import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { tryCreateSupabaseAdminClient } from "@/lib/supabase/admin";
import { hasSupabaseConfig, getSupabaseUrl, getSupabasePublishableKey } from "@/lib/env/client";
import { hasSupabaseSecretKey } from "@/lib/env/server";
import { CACHE_TAGS } from "@/lib/cache";
import type { User, UserRole } from "@/lib/types/database";
import { roleHasPermission, getRoleHomeRoute } from "@reachinternational/permissions";


import { cookies, headers } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { createResilientSupabaseFetch } from "@reachinternational/utils";
import { verifyInternalUser } from "@/lib/security/internal-auth-token";

const API_AUTH_BURST_TTL_MS = 8_000;
const API_AUTH_BURST_MAX = 200;
interface ApiSessionBurstEntry {
  userId: string;
  email: string;
  expiresAt: number;
}
const apiAuthBurstCache = new Map<string, ApiSessionBurstEntry>();
const apiAuthInFlight = new Map<string, Promise<{ userId: string; email: string } | null>>();

const dalResilientFetch = createResilientSupabaseFetch({
  timeoutMs: 5_000,
  maxRetries: 1,
  logPrefix: "[DAL Auth]",
});

async function hashAuthCookies(cookiesList: Array<{ name: string; value: string }>): Promise<string> {
  const normalized = cookiesList
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((c) => `${c.name}=${c.value}`)
    .join(";");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalized));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export const verifyApiSessionBurst = cache(async () => {
  // 1. Check signed edge-verified user headers first if available
  try {
    const headersList = await headers();
    const edgeUserId = headersList.get("x-internal-user-id");
    const edgeUserEmail = headersList.get("x-internal-user-email") || "";
    const edgeUserSig = headersList.get("x-internal-user-sig");

    if (edgeUserId && edgeUserSig) {
      const isValid = await verifyInternalUser(edgeUserId, edgeUserEmail, edgeUserSig);
      if (isValid) {
        return { isAuth: true, userId: edgeUserId, email: edgeUserEmail };
      }
    }
  } catch {
    // Fall through to cookie-hash burst verification
  }

  const cookieStore = await cookies();
  const allCookies = cookieStore.getAll();
  const sbCookies = allCookies.filter((c) => c.name.startsWith("sb-"));
  if (sbCookies.length === 0) {
    redirect("/login");
  }

  const cookieHash = await hashAuthCookies(sbCookies);
  const now = Date.now();
  const cached = apiAuthBurstCache.get(cookieHash);
  if (cached && cached.expiresAt > now) {
    return { isAuth: true, userId: cached.userId, email: cached.email };
  }

  let pending = apiAuthInFlight.get(cookieHash);
  if (!pending) {
    pending = (async () => {
      let didRefresh = false;
      const supabase = createServerClient(getSupabaseUrl(), getSupabasePublishableKey(), {
        global: { fetch: dalResilientFetch },
        cookies: {
          getAll() {
            return allCookies;
          },
          setAll(cookiesToSet) {
            if (cookiesToSet.length > 0) didRefresh = true;
            try {
              cookiesToSet.forEach(({ name, value, options }) =>
                cookieStore.set(name, value, options)
              );
            } catch {
              // Ignore in read-only cookie contexts
            }
          },
        },
      });
      try {
        const { data, error } = await supabase.auth.getUser();
        if (error || !data?.user) return null;
        const resolved = { userId: data.user.id, email: data.user.email || "" };
        if (!didRefresh) {
          if (apiAuthBurstCache.size >= API_AUTH_BURST_MAX) {
            const oldestKey = apiAuthBurstCache.keys().next().value;
            if (oldestKey) apiAuthBurstCache.delete(oldestKey);
          }
          apiAuthBurstCache.set(cookieHash, {
            userId: resolved.userId,
            email: resolved.email,
            expiresAt: Date.now() + API_AUTH_BURST_TTL_MS,
          });
        }
        return resolved;
      } catch {
        return null;
      }
    })().finally(() => {
      apiAuthInFlight.delete(cookieHash);
    });
    apiAuthInFlight.set(cookieHash, pending);
  }

  const resolved = await pending;
  if (!resolved) {
    redirect("/login");
  }
  return { isAuth: true, userId: resolved.userId, email: resolved.email };
});

const getCachedUserAuthMeta = unstable_cache(
  async (userId: string): Promise<{ id: string; role: UserRole; status: string } | null> => {
    const supabase = tryCreateSupabaseAdminClient();
    if (!supabase) {
      throw new Error("[DAL] Admin client unavailable for auth meta lookup.");
    }
    const { data, error } = await supabase
      .from("users")
      .select("id, role, status")
      .eq("id", userId)
      .single();

    if (error) {
      if (error.code === "PGRST116") return null;
      throw new Error(`Failed to fetch auth meta: ${error.message || error.code}`);
    }
    return data ? { id: data.id, role: data.role as UserRole, status: data.status } : null;
  },
  ["dal-user-auth-meta-v1"],
  { revalidate: 60, tags: [CACHE_TAGS.users] }
);

/**
 * Slim, PII-free user meta resolver for read-only capability API routes.
 * Uses the 8s cookie-hash burst cache and selects ONLY `id, role, status`.
 */
export const getCurrentUserAuthMeta = cache(
  async (): Promise<Pick<User, "id" | "role" | "status" | "email"> | null> => {
    const session = await verifyApiSessionBurst();
    if (!session?.userId) return null;

    let meta: { id: string; role: UserRole; status: string } | null = null;
    let cacheErrored = false;
    if (hasSupabaseSecretKey()) {
      try {
        meta = await getCachedUserAuthMeta(session.userId);
      } catch {
        cacheErrored = true;
      }
    }

    if (!meta && (!hasSupabaseSecretKey() || cacheErrored)) {
      const serverClient = await createSupabaseServerClient();
      const { data: rowData, error: rowError } = await serverClient
        .from("users")
        .select("id, role, status")
        .eq("id", session.userId)
        .single();
      if (rowError) {
        if (rowError.code === "PGRST116") return null;
        throw new Error(`Failed to load user auth meta: ${rowError.message}`);
      }
      if (rowData) {
        meta = {
          id: rowData.id,
          role: rowData.role as UserRole,
          status: rowData.status,
        };
      }
    }

    if (!meta) return null;
    return {
      id: meta.id,
      role: meta.role,
      status: meta.status as User["status"],
      email: session.email,
    };
  }
);

export const verifySession = cache(async () => {
  // 1. Fast-path: Check cryptographically signed edge-verified user headers
  // Eliminates duplicate outbound network roundtrips to Supabase Auth on authenticated page loads.
  try {
    const headersList = await headers();
    const edgeUserId = headersList.get("x-internal-user-id");
    const edgeUserEmail = headersList.get("x-internal-user-email") || "";
    const edgeUserSig = headersList.get("x-internal-user-sig");

    if (edgeUserId && edgeUserSig) {
      const isValid = await verifyInternalUser(edgeUserId, edgeUserEmail, edgeUserSig);
      if (isValid) {
        return { isAuth: true, userId: edgeUserId, email: edgeUserEmail };
      }
    }
  } catch {
    // Fall through to direct Supabase auth verification if headers() is unavailable
  }

  // 2. Direct Supabase auth verification (Server Actions, direct mutations, fallback)
  const supabase = await createSupabaseServerClient();
  let user = null;
  try {
    const { data, error } = await supabase.auth.getUser();
    if (error) {
      const errObj = error as { status?: number; code?: string };
      if (errObj?.status === 429 || errObj?.code === "over_request_rate_limit") {
        console.warn("[DAL] Supabase auth rate limit reached (429) in verifySession.");
      }
    } else {
      user = data?.user ?? null;
    }
  } catch (err: unknown) {
    const errObj = err as { status?: number; code?: string; name?: string };
    if (errObj?.status === 429 || errObj?.code === "over_request_rate_limit" || errObj?.name === "AuthApiError") {
      console.warn("[DAL] Supabase auth rate limit exception (429) caught in verifySession.");
    } else {
      console.error("[DAL] Unexpected error in verifySession:", err);
    }
  }

  if (!user) {
    redirect("/login");
  }

  return { isAuth: true, userId: user.id, email: user.email! };
});

// Cache the profile-row lookup across requests (keyed by userId), tagged `users`
// so every app/actions/users.ts mutation + refresh.ts already invalidates it.
// auth.getUser() above still validates the token on every request.
// Throws on transient database errors so Next.js unstable_cache never caches `null`.
const USER_PROFILE_COLUMNS =
  "id, full_name, phone, role, status, city, district, state, state_id, aadhaar_number, license_number, bank_account_number, bank_ifsc_code, street, shift_start_time, shift_end_time, machine_category, complete_profile, email, daily_rate, ot_hourly_rate, monthly_salary, supervisor_id, created_at, updated_at";

const getCachedUserRow = unstable_cache(
  async (userId: string) => {
    const supabase = tryCreateSupabaseAdminClient();
    if (!supabase) {
      throw new Error("[DAL] Admin client unavailable for cached user lookup.");
    }
    const { data, error } = await supabase
      .from("users")
      .select(USER_PROFILE_COLUMNS)
      .eq("id", userId)
      .single();

    if (error) {
      // Fail closed if the auth user has no profile row in public.users —
      // never auto-activate or trust client-mutable user_metadata.role.
      if (error.code === "PGRST116") {
        console.warn("[DAL] Missing public.users profile row for userId:", userId);
        return null;
      }

      console.error("[DAL] Error fetching user row for userId " + userId + ":", error.message || error.code || error);
      throw new Error(`Failed to fetch user profile: ${error.message || error.code || "Database error"}`);
    }

    if (!data) {
      console.warn("[DAL] User row not found in public.users for userId:", userId);
      return null;
    }

    return {
      ...data,
      address: data.street || null,
    };
  },
  ["dal-user-row-v12"],
  { revalidate: 60, tags: [CACHE_TAGS.users] }
);

export function isProfileIncomplete(user: User): boolean {
  if (typeof user.complete_profile === "boolean") {
    return !user.complete_profile;
  }
  return user.complete_profile !== "yes";
}

export const getCurrentUser = cache(async (): Promise<User | null> => {
  const session = await verifySession();
  if (!session?.userId) return null;

  let data = null;
  let cacheErrored = false;
  if (hasSupabaseSecretKey()) {
    try {
      data = await getCachedUserRow(session.userId);
    } catch (err) {
      cacheErrored = true;
      console.warn("[DAL] getCachedUserRow error, falling back to direct server client:", err);
    }
  }

  // Fallback to per-request authenticated Supabase client (operates via RLS: auth.uid() = id)
  if (!data && (!hasSupabaseSecretKey() || cacheErrored)) {
    const serverClient = await createSupabaseServerClient();
    const { data: rowData, error: rowError } = await serverClient
      .from("users")
      .select(USER_PROFILE_COLUMNS)
      .eq("id", session.userId)
      .single();

    if (rowError) {
      if (rowError.code === "PGRST116") {
        return null;
      }
      console.error("[DAL] Direct server client fallback failed:", rowError.message || rowError);
      throw new Error(`Failed to load user profile: ${rowError.message || "Database error"}`);
    }

    if (rowData) {
      data = {
        ...rowData,
        address: rowData.street || null,
      };
    }
  }

  if (!data) return null;
  return { ...data, email: session.email } as User;
});

export function protectOperatorRoute(role?: string) {
  if (role === "operator") {
    redirect(getRoleHomeRoute("operator"));
  }
}

export function protectDisabledRoute(role?: string) {
  redirect(getRoleHomeRoute(role));
}

export const getCurrentUserRole = cache(async (): Promise<UserRole | null> => {
  const user = await getCurrentUser();
  return user?.role ?? null;
});

function redirectForInactiveStatus(status: string): never {
  redirect(
    status === "pending"
      ? "/login?error=account_pending"
      : "/login?error=account_inactive"
  );
}

export const requireRole = cache(async (...roles: UserRole[]) => {
  const user = await getCurrentUser();

  if (!user) {
    redirect("/login");
  }

  if (user.status !== "active") {
    redirectForInactiveStatus(user.status);
  }

  // Super admin bypasses role checks
  if (user.role === "super_admin") {
    return user;
  }

  if (!roles.includes(user.role)) {
    redirect(getRoleHomeRoute(user.role));
  }

  return user;
});

export const requirePermission = cache(async (permissionCode: string) => {
  const user = await getCurrentUser();

  if (!user) {
    redirect("/login");
  }

  if (user.status !== "active") {
    redirectForInactiveStatus(user.status);
  }

  if (!roleHasPermission(user.role, permissionCode)) {
    redirect(getRoleHomeRoute(user.role));
  }

  return user;
});

export const requireAnyPermission = cache(async (...permissionCodes: string[]) => {
  const user = await getCurrentUser();

  if (!user) {
    redirect("/login");
  }

  if (user.status !== "active") {
    redirectForInactiveStatus(user.status);
  }

  if (user.role === "super_admin") return user;

  const hasAny = permissionCodes.some((code) => roleHasPermission(user.role, code));
  if (!hasAny) {
    redirect(getRoleHomeRoute(user.role));
  }

  return user;
});


export const getUserBranchIds = cache(async (): Promise<string[] | null> => {
  return null;
});

export const getCurrentUserOrNull = cache(async (): Promise<User | null> => {
  // 1. Fast-path: Check cryptographically signed edge-verified user headers from proxy.ts
  // Eliminates duplicate outbound network roundtrips to Supabase Auth on initial page loads.
  try {
    const headersList = await headers();
    const edgeUserId = headersList.get("x-internal-user-id");
    const edgeUserEmail = headersList.get("x-internal-user-email") || "";
    const edgeUserSig = headersList.get("x-internal-user-sig");

    if (edgeUserId && edgeUserSig) {
      const isValid = await verifyInternalUser(edgeUserId, edgeUserEmail, edgeUserSig);
      if (isValid) {
        let data = null;
        if (hasSupabaseSecretKey()) {
          data = await getCachedUserRow(edgeUserId);
        } else {
          const serverClient = await createSupabaseServerClient();
          const { data: rowData } = await serverClient
            .from("users")
            .select(USER_PROFILE_COLUMNS)
            .eq("id", edgeUserId)
            .maybeSingle();
          if (rowData) {
            data = { ...rowData, address: rowData.street || null };
          }
        }
        if (data) {
          return { ...data, email: edgeUserEmail || data.email || "" } as User;
        }
      }
    }
  } catch {
    // Fall through to direct Supabase auth verification if headers() is unavailable or cache lookup failed
  }

  // 2. Direct Supabase auth verification fallback
  if (!hasSupabaseConfig()) return null;
  const supabase = await createSupabaseServerClient();
  let user = null;
  try {
    const { data, error } = await supabase.auth.getUser();
    if (!error) {
      user = data?.user ?? null;
    }
  } catch (err: unknown) {
    const errObj = err as { status?: number; code?: string; name?: string };
    if (errObj?.status === 429 || errObj?.code === "over_request_rate_limit" || errObj?.name === "AuthApiError") {
      console.warn("[DAL] Supabase auth rate limit caught in getCurrentUserOrNull.");
    }
  }

  if (!user) return null;

  let data = null;
  if (hasSupabaseSecretKey()) {
    try {
      data = await getCachedUserRow(user.id);
    } catch {
      // Fallback below
    }
  }
  if (!data) {
    const { data: rowData } = await supabase
      .from("users")
      .select(USER_PROFILE_COLUMNS)
      .eq("id", user.id)
      .maybeSingle();
    if (rowData) {
      data = { ...rowData, address: rowData.street || null };
    }
  }
  if (!data) return null;

  return { ...data, email: user.email || data.email || "" } as User;
});