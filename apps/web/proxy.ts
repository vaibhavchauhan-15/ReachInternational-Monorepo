import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { getSupabaseUrl, getSupabasePublishableKey } from "@/lib/env/client";
import { checkRateLimitAsync, getClientIp, RATE_LIMIT_PROFILES } from "@/lib/security/rate-limiter";
import { signInternalUser } from "@/lib/security/internal-auth-token";
import {
  isProtectedRoute as checkProtectedRoute,
  isDeprecatedRoute as checkDeprecatedRoute,
  isAuthRoute as checkAuthRoute,
  isPublicLegalRoute as checkPublicLegalRoute,
  getRoleHomeRoute,
  isRouteAllowedForRole,
  AUTHORIZED_CLIENT_ROLES,
} from "@reachinternational/permissions";

// Bounded 30s server-side cache for authoritative DB roles (prevents trusting client-mutable user_metadata.role)
const PROXY_ROLE_CACHE_TTL_MS = 30_000;
const PROXY_ROLE_CACHE_MAX = 1000;
const proxyRoleCache = new Map<string, { role: string; expiresAt: number }>();

async function resolveAuthoritativeRole(
  supabase: ReturnType<typeof createServerClient>,
  user: { id: string; app_metadata?: Record<string, unknown> }
): Promise<string | undefined> {
  // 1. Server-only app_metadata (immutable by end-users)
  const appRole = typeof user.app_metadata?.role === "string" ? user.app_metadata.role : undefined;
  if (appRole) return appRole;

  // 2. Bounded in-memory cache
  const now = Date.now();
  const cached = proxyRoleCache.get(user.id);
  if (cached && cached.expiresAt > now) {
    return cached.role;
  }

  // 3. Authoritative PK lookup against public.users (RLS allows id = auth.uid())
  try {
    const { data } = await supabase
      .from("users")
      .select("role")
      .eq("id", user.id)
      .maybeSingle();
    const dbRole = typeof data?.role === "string" ? data.role : undefined;
    if (dbRole) {
      if (proxyRoleCache.size >= PROXY_ROLE_CACHE_MAX) {
        const oldestKey = proxyRoleCache.keys().next().value;
        if (oldestKey) proxyRoleCache.delete(oldestKey);
      }
      proxyRoleCache.set(user.id, { role: dbRole, expiresAt: now + PROXY_ROLE_CACHE_TTL_MS });
      return dbRole;
    }
  } catch {
    // Fail closed (undefined) on DB error — never fall back to mutable user_metadata.role
  }
  return undefined;
}

export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  const isProtectedRoute = checkProtectedRoute(path);
  const isDeprecatedRoute = checkDeprecatedRoute(path);
  const isAuthRoute = checkAuthRoute(path);
  const isPublicLegal = checkPublicLegalRoute(path);
  const isPublicRoute = isAuthRoute || isPublicLegal;


  // Step 1: LPDoS Edge Rate Limiting Guard
  // Skip Next.js Server Actions (`next-action` header) and read-only RSC prefetches
  // to avoid corrupting client dispatchers or penalizing hover prefetches.
  // Note: `/api/*` is excluded by `config.matcher` — API routes enforce `checkRateLimitAsync` directly.
  const isServerAction = request.headers.has("next-action");
  const isRscPrefetch =
    request.method === "GET" &&
    (request.headers.get("next-router-prefetch") === "1" ||
      request.headers.get("purpose") === "prefetch");

  if (!isServerAction && !isRscPrefetch) {
    const clientIp = getClientIp(request);
    const isAuthMutation = isPublicRoute && request.method !== "GET";

    let rateLimitProfile = RATE_LIMIT_PROFILES.GENERAL_ROUTES;
    let rateLimitKey = `${clientIp}:gen`;

    if (isAuthMutation) {
      rateLimitProfile = RATE_LIMIT_PROFILES.AUTH_STRICT;
      rateLimitKey = `${clientIp}:auth`;
    } else if (request.method !== "GET" && request.method !== "HEAD" && request.method !== "OPTIONS") {
      rateLimitProfile = RATE_LIMIT_PROFILES.MUTATION_API;
      rateLimitKey = `${clientIp}:mut`;
    }

    const rateLimitResult = await checkRateLimitAsync(rateLimitKey, rateLimitProfile);
    if (!rateLimitResult.success) {
      const rateHeaders = {
        "Retry-After": String(rateLimitResult.resetSeconds),
        "X-RateLimit-Limit": String(rateLimitResult.limit),
        "X-RateLimit-Remaining": "0",
      };
      const acceptsHtml = request.headers.get("accept")?.includes("text/html");
      if (acceptsHtml) {
        return new NextResponse(
          `<!doctype html><html lang="en"><head><meta charset="utf-8"/><title>429 Too Many Requests</title></head><body style="font-family:system-ui,sans-serif;max-width:480px;margin:4rem auto;padding:1.5rem;color:#171717"><h1 style="font-size:1.25rem;margin-bottom:.5rem">Too Many Requests</h1><p style="color:#525252;line-height:1.5">You have sent too many requests in a short period. Please wait ${rateLimitResult.resetSeconds} seconds and refresh.</p></body></html>`,
          {
            status: 429,
            headers: {
              ...rateHeaders,
              "Content-Type": "text/html; charset=utf-8",
            },
          }
        );
      }
      return new NextResponse(
        JSON.stringify({
          error: "Too Many Requests",
          message: "Request rate limit exceeded. LPDoS / Brute-force safeguard active.",
          retryAfter: rateLimitResult.resetSeconds,
        }),
        {
          status: 429,
          headers: {
            ...rateHeaders,
            "Content-Type": "application/json",
          },
        }
      );
    }
  }

  const requestHeaders = new Headers(request.headers);
  requestHeaders.delete("x-internal-user-id");
  requestHeaders.delete("x-internal-user-email");
  requestHeaders.delete("x-internal-user-sig");

  let response = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });

  const supabase = createServerClient(
    getSupabaseUrl(),
    getSupabasePublishableKey(),
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({
            request: {
              headers: requestHeaders,
            },
          });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // SECURITY: Use getUser() instead of getSession() — getUser() validates the JWT
  // against the Supabase Auth server, preventing forged/tampered JWT cookie attacks.
  // Wrapped in a 5000ms timeout guard to prevent network hangs from stalling proxy requests.
  let authenticatedUser = null;
  try {
    const getUserWithTimeout = Promise.race([
      supabase.auth.getUser(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("Auth verification timeout")), 5000)
      ),
    ]);

    const { data: { user }, error: userError } = await getUserWithTimeout;
    if (!userError && user) {
      authenticatedUser = user;
    }
  } catch (err: unknown) {
    const error = err as { message?: string; status?: number; code?: string; name?: string };
    if (error?.message === "Auth verification timeout") {
      console.warn("[Auth Proxy] Supabase auth getUser timed out after 5000ms. Proceeding without active session.");
    } else if (error?.status === 429 || error?.code === "over_request_rate_limit" || error?.name === "AuthApiError") {
      console.warn("[Auth Proxy] Supabase auth rate limit reached (429). Continuing with request processing.");
    } else {
      console.error("[Auth Proxy] Error verifying user:", err);
    }
  }

  // Inject cryptographically signed edge-verified user credentials into downstream request headers
  // to avoid redundant auth roundtrips in downstream Server Components (lib/dal.ts verifySession)
  if (authenticatedUser) {
    try {
      const authSig = await signInternalUser(authenticatedUser.id, authenticatedUser.email || "");
      requestHeaders.set("x-internal-user-id", authenticatedUser.id);
      requestHeaders.set("x-internal-user-email", authenticatedUser.email || "");
      requestHeaders.set("x-internal-user-sig", authSig);

      const existingCookies = response.cookies.getAll();
      response = NextResponse.next({
        request: {
          headers: requestHeaders,
        },
      });
      existingCookies.forEach((c) => response.cookies.set(c));
    } catch (sigErr) {
      console.error("[Auth Proxy] Error signing internal auth headers:", sigErr);
    }
  }

  // React Server Actions (requests carrying 'next-action' header) handle their own redirects,
  // mutations, and authorization in App Router. Intercepting a Server Action with an HTTP 30x redirect
  // causes Next.js React DOM action dispatcher to crash with "An unexpected response was received from the server."
  if (isServerAction) {
    return response;
  }

  const authoritativeRole = authenticatedUser
    ? await resolveAuthoritativeRole(supabase, authenticatedUser)
    : undefined;

  // Helper to preserve response cookies (session tokens refreshed by Supabase Auth) on redirects
  const createRedirectResponse = (targetPath: string) => {
    const redirectRes = NextResponse.redirect(new URL(targetPath, request.nextUrl));
    response.cookies.getAll().forEach((c) => {
      redirectRes.cookies.set(c.name, c.value, c);
    });
    // Critical: Never allow Service Workers, PWA offline caches, CDNs, or browser HTTP caches to cache navigation redirects
    redirectRes.headers.set("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0");
    redirectRes.headers.set("Pragma", "no-cache");
    redirectRes.headers.set("Expires", "0");
    redirectRes.headers.set("CDN-Cache-Control", "no-store");
    redirectRes.headers.set("Vercel-CDN-Cache-Control", "no-store");
    return redirectRes;
  };

  // Redirect legacy /hr visits directly to /payroll (preserving query params like month, removing obsolete tab=payroll)
  if (path === "/hr" || path.startsWith("/hr/")) {
    const targetUrl = new URL(request.nextUrl);
    targetUrl.pathname = targetUrl.pathname.replace(/^\/hr(\/|$)/, "/payroll$1");
    targetUrl.searchParams.delete("tab");
    return createRedirectResponse(targetUrl.pathname + (targetUrl.search || ""));
  }

  // Normalize /payroll by stripping obsolete ?tab= parameter (e.g., from old bookmarks or next.config redirect preservation)
  if (path === "/payroll" && request.nextUrl.searchParams.has("tab")) {
    const targetUrl = new URL(request.nextUrl);
    targetUrl.searchParams.delete("tab");
    return createRedirectResponse(targetUrl.pathname + (targetUrl.search || ""));
  }

  // Redirect legacy /operations?tab=logs to dedicated /running-logs route (preserving query params)
  if (path === "/operations" && request.nextUrl.searchParams.get("tab") === "logs") {
    // If the authenticated user is an operator, do NOT redirect to /running-logs; strip tab and remain on /operations
    if (authoritativeRole === "operator") {
      const targetUrl = new URL(request.nextUrl);
      targetUrl.searchParams.delete("tab");
      return createRedirectResponse(targetUrl.pathname + (targetUrl.search || ""));
    }
    const targetUrl = new URL(request.nextUrl);
    targetUrl.pathname = "/running-logs";
    targetUrl.searchParams.delete("tab");
    return createRedirectResponse(targetUrl.pathname + (targetUrl.search || ""));
  }

  // Normalize /operations by stripping obsolete ?tab=today / ?tab=entry parameter
  if (path === "/operations" && (request.nextUrl.searchParams.get("tab") === "today" || request.nextUrl.searchParams.get("tab") === "entry")) {
    const targetUrl = new URL(request.nextUrl);
    targetUrl.searchParams.delete("tab");
    return createRedirectResponse(targetUrl.pathname + (targetUrl.search || ""));
  }

  // Normalize /running-logs by stripping obsolete ?tab= parameter
  if (path === "/running-logs" && request.nextUrl.searchParams.has("tab")) {
    const targetUrl = new URL(request.nextUrl);
    targetUrl.searchParams.delete("tab");
    return createRedirectResponse(targetUrl.pathname + (targetUrl.search || ""));
  }

  // Restrict operator role from accessing /running-logs directly (redirect to /operations entry hub)
  if ((path === "/running-logs" || path.startsWith("/running-logs/")) && authoritativeRole === "operator") {
    return createRedirectResponse("/operations");
  }

  // Normalize /machines by stripping obsolete ?tab= parameter
  if (path === "/machines" && request.nextUrl.searchParams.has("tab")) {
    const targetUrl = new URL(request.nextUrl);
    targetUrl.searchParams.delete("tab");
    return createRedirectResponse(targetUrl.pathname + (targetUrl.search || ""));
  }

  // Normalize /clients by stripping obsolete ?tab= parameter
  if (path === "/clients" && request.nextUrl.searchParams.has("tab")) {
    const targetUrl = new URL(request.nextUrl);
    targetUrl.searchParams.delete("tab");
    return createRedirectResponse(targetUrl.pathname + (targetUrl.search || ""));
  }

  // Redirect /rfq to /admin/sales/rfq
  if (path === "/rfq" || path.startsWith("/rfq/")) {
    const targetUrl = new URL(request.nextUrl);
    targetUrl.pathname = targetUrl.pathname.replace(/^\/rfq(\/|$)/, "/admin/sales/rfq$1");
    return createRedirectResponse(targetUrl.pathname + (targetUrl.search || ""));
  }

  // Redirect unauthenticated user accessing protected or deprecated route to /login
  if (isProtectedRoute && !authenticatedUser) {
    return createRedirectResponse("/login");
  }

  // Check if request to public route carries an error/message parameter
  const hasAuthErrorParam =
    request.nextUrl.searchParams.has("error") ||
    request.nextUrl.searchParams.has("message") ||
    request.nextUrl.searchParams.has("reason") ||
    request.nextUrl.searchParams.has("status");

  const isRecoveryFlow =
    request.nextUrl.searchParams.get("type") === "recovery" ||
    request.nextUrl.searchParams.has("code") ||
    request.nextUrl.searchParams.has("token_hash") ||
    request.nextUrl.searchParams.has("reset") ||
    path.startsWith("/reset-password");

  // Intercept recovery code/token_hash arriving at /reset-password or /login
  // and route through /api/auth/callback for server-side PKCE code exchange
  if (
    (path === "/reset-password" || path === "/login") &&
    (request.nextUrl.searchParams.has("code") || request.nextUrl.searchParams.has("token_hash"))
  ) {
    const callbackUrl = new URL("/api/auth/callback", request.nextUrl);
    request.nextUrl.searchParams.forEach((val, key) => {
      callbackUrl.searchParams.set(key, val);
    });
    if (!callbackUrl.searchParams.has("next")) {
      callbackUrl.searchParams.set("next", "/reset-password");
    }
    return createRedirectResponse(callbackUrl.pathname + callbackUrl.search);
  }

  // Resolve authenticated user's configured Home route from centralized configuration
  const roleHome = getRoleHomeRoute(authoritativeRole as any);

  // Redirect authenticated user visiting auth entry routes (/login, /signup, /forgot-password, /reset-password) to role Home
  // UNLESS they arrived with an error/status parameter or are in an active recovery flow.
  // Public legal routes (/privacy, /terms, /account-deletion) remain accessible to both authenticated and guest users.
  if (isAuthRoute && authenticatedUser && !hasAuthErrorParam && !isRecoveryFlow) {
    return createRedirectResponse(roleHome);
  }

  // Redirect authenticated user visiting deprecated routes or root '/' to role Home
  if ((isDeprecatedRoute || path === "/") && authenticatedUser) {
    return createRedirectResponse(roleHome);
  }

  // Restrict unauthorized roles from accessing /clients directly (only super_admin, admin, manager, supervisor allowed)
  if ((path === "/clients" || path.startsWith("/clients/")) && authoritativeRole) {
    if (!AUTHORIZED_CLIENT_ROLES.includes(authoritativeRole as any)) {
      return createRedirectResponse(roleHome);
    }
  }

  // Enforce role-based route access for authenticated users visiting protected routes
  if (isProtectedRoute && authoritativeRole) {
    if (!isRouteAllowedForRole(path, authoritativeRole as any)) {
      return createRedirectResponse(roleHome);
    }
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!api|_next/static|_next/image|favicon.ico|manifest.webmanifest|robots.txt|sitemap.xml|\\.well-known/.*|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff|woff2|ttf)$).*)",
  ],
};
