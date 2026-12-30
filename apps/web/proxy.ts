import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { createResilientSupabaseFetch } from "@reachinternational/utils";
import { getSupabaseUrl, getSupabasePublishableKey } from "@/lib/env/client";

const proxyResilientFetch = createResilientSupabaseFetch({
  timeoutMs: 2_200,
  mutationTimeoutMs: 4_500,
  maxRetries: 1,
  baseDelayMs: 100,
  logPrefix: "[Auth Proxy Fetch]",
});

function syncCookiesToRequestHeaders(
  request: NextRequest,
  requestHeaders: Headers
): void {
  const serialized = request.cookies
    .getAll()
    .map((c) => `${c.name}=${c.value}`)
    .join("; ");
  if (serialized) {
    requestHeaders.set("cookie", serialized);
  } else {
    requestHeaders.delete("cookie");
  }
}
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
const proxyRoleCache = new Map<string, { role?: string; status?: string; expiresAt: number }>();

// Bounded 8s burst cache + in-flight coalescing for verified GET/HEAD auth sessions
// Eliminates redundant GoTrue HTTPS calls during parallel <Link> prefetch storms.
interface RefreshedCookie {
  name: string;
  value: string;
  options?: Record<string, unknown>;
}
interface ProxyAuthResolution {
  userId: string;
  email: string;
  role: string | undefined;
  status: string | undefined;
  refreshedCookies: RefreshedCookie[];
}
interface CachedProxyAuth {
  userId: string;
  email: string;
  role: string | undefined;
  status: string | undefined;
  expiresAt: number;
}
const PROXY_AUTH_BURST_TTL_MS = 8_000;
const PROXY_AUTH_BURST_MAX = 200;
const proxyAuthBurstCache = new Map<string, CachedProxyAuth>();
const proxyAuthInFlight = new Map<string, Promise<ProxyAuthResolution | null>>();

async function hashSupabaseCookies(
  cookies: Array<{ name: string; value: string }>
): Promise<string> {
  const normalized = cookies
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((c) => `${c.name}=${c.value}`)
    .join(";");
  const encoded = new TextEncoder().encode(normalized);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function resolveAuthoritativeProfile(
  supabase: ReturnType<typeof createServerClient>,
  user: { id: string; app_metadata?: Record<string, unknown> }
): Promise<{ role?: string; status?: string }> {
  // 1. Server-only app_metadata (immutable by end-users; still verify status in public.users)
  const appRole = typeof user.app_metadata?.role === "string" ? user.app_metadata.role : undefined;

  // 2. Bounded in-memory cache
  const now = Date.now();
  const cached = proxyRoleCache.get(user.id);
  if (cached && cached.expiresAt > now) {
    return { role: cached.role ?? appRole, status: cached.status };
  }

  // 3. Authoritative PK lookup against public.users (RLS allows id = auth.uid())
  try {
    const { data } = await supabase
      .from("users")
      .select("role, status")
      .eq("id", user.id)
      .maybeSingle();
    const dbRole = typeof data?.role === "string" ? data.role : appRole;
    const dbStatus = typeof data?.status === "string" ? data.status : undefined;
    if (dbRole || dbStatus) {
      if (proxyRoleCache.size >= PROXY_ROLE_CACHE_MAX) {
        const oldestKey = proxyRoleCache.keys().next().value;
        if (oldestKey) proxyRoleCache.delete(oldestKey);
      }
      proxyRoleCache.set(user.id, {
        role: dbRole,
        status: dbStatus,
        expiresAt: now + PROXY_ROLE_CACHE_TTL_MS,
      });
      return { role: dbRole, status: dbStatus };
    }
  } catch {
    // Fail closed (undefined) on DB error — never fall back to mutable user_metadata.role
  }
  return appRole ? { role: appRole } : {};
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

  if (!isServerAction) {
    if (!isRscPrefetch) {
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

  // Step 2: Fast-Path Cookie & Route Auth Check
  // 1) Guests with zero Supabase cookies (`sb-*`) pay 0ms / 0 GoTrue network roundtrips.
  // 2) Pure public marketing/legal routes (excluding `/` and `/delete-account`) skip edge GoTrue checks.
  // 3) Read-only GET/HEAD requests coalesce concurrent prefetch bursts and reuse an 8s verified session cache.
  const allCookies = request.cookies.getAll();
  const sbCookies = allCookies.filter((c) => c.name.startsWith("sb-"));
  const hasSbCookie = sbCookies.length > 0;
  const needsAuthResolution =
    isProtectedRoute ||
    isDeprecatedRoute ||
    isAuthRoute ||
    path === "/" ||
    path === "/delete-account";

  let authenticatedUser: { id: string; email?: string } | null = null;
  let authoritativeRole: string | undefined;
  let authoritativeStatus: string | undefined;

  if (hasSbCookie && (needsAuthResolution || isServerAction)) {
    const isReadOnlyGetOrHead = request.method === "GET" || request.method === "HEAD";
    const canUseBurstCache = !isServerAction && isReadOnlyGetOrHead;

    const verifyViaSupabase = async (): Promise<ProxyAuthResolution | null> => {
      const refreshedCookies: RefreshedCookie[] = [];
      const supabase = createServerClient(
        getSupabaseUrl(),
        getSupabasePublishableKey(),
        {
          global: {
            fetch: proxyResilientFetch,
          },
          cookies: {
            getAll() {
              return request.cookies.getAll();
            },
            setAll(cookiesToSet) {
              cookiesToSet.forEach(({ name, value, options }) => {
                request.cookies.set(name, value);
                refreshedCookies.push({ name, value, options });
              });
              syncCookiesToRequestHeaders(request, requestHeaders);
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
      // Wrapped in a cleaned-up 5000ms timeout guard to prevent network hangs.
      let authTimeoutId: ReturnType<typeof setTimeout> | undefined;
      try {
        const getUserWithTimeout = Promise.race([
          supabase.auth.getUser(),
          new Promise<never>((_, reject) => {
            authTimeoutId = setTimeout(
              () => reject(new Error("Auth verification timeout")),
              5000
            );
          }),
        ]);

        const {
          data: { user },
          error: userError,
        } = await getUserWithTimeout;

        if (!userError && user) {
          const authProfile = isServerAction
            ? {}
            : await resolveAuthoritativeProfile(supabase, user);
          return {
            userId: user.id,
            email: user.email || "",
            role: authProfile.role,
            status: authProfile.status,
            refreshedCookies,
          };
        }
      } catch (err: unknown) {
        const error = err as {
          message?: string;
          status?: number;
          code?: string;
          name?: string;
        };
        if (error?.message === "Auth verification timeout") {
          console.warn(
            "[Auth Proxy] Supabase auth getUser timed out after 5000ms. Proceeding without active session."
          );
        } else if (
          error?.status === 429 ||
          error?.code === "over_request_rate_limit" ||
          error?.name === "AuthApiError"
        ) {
          console.warn(
            "[Auth Proxy] Supabase auth rate limit reached (429). Continuing with request processing."
          );
        } else {
          console.error("[Auth Proxy] Error verifying user:", err);
        }
      } finally {
        if (authTimeoutId) clearTimeout(authTimeoutId);
      }
      return null;
    };

    let resolved: ProxyAuthResolution | null = null;
    if (canUseBurstCache) {
      const cookieHash = await hashSupabaseCookies(sbCookies);
      const now = Date.now();
      const cached = proxyAuthBurstCache.get(cookieHash);
      if (cached && cached.expiresAt > now) {
        resolved = {
          userId: cached.userId,
          email: cached.email,
          role: cached.role,
          status: cached.status,
          refreshedCookies: [],
        };
      } else {
        let pending = proxyAuthInFlight.get(cookieHash);
        if (!pending) {
          pending = verifyViaSupabase()
            .then((result) => {
              if (result && result.refreshedCookies.length === 0) {
                if (proxyAuthBurstCache.size >= PROXY_AUTH_BURST_MAX) {
                  const oldestKey = proxyAuthBurstCache.keys().next().value;
                  if (oldestKey) proxyAuthBurstCache.delete(oldestKey);
                }
                proxyAuthBurstCache.set(cookieHash, {
                  userId: result.userId,
                  email: result.email,
                  role: result.role,
                  status: result.status,
                  expiresAt: Date.now() + PROXY_AUTH_BURST_TTL_MS,
                });
              }
              return result;
            })
            .finally(() => {
              proxyAuthInFlight.delete(cookieHash);
            });
          proxyAuthInFlight.set(cookieHash, pending);
        }
        resolved = await pending;
        if (resolved && resolved.refreshedCookies.length > 0) {
          resolved.refreshedCookies.forEach(({ name, value }) => {
            request.cookies.set(name, value);
          });
          syncCookiesToRequestHeaders(request, requestHeaders);
          response = NextResponse.next({
            request: {
              headers: requestHeaders,
            },
          });
          resolved.refreshedCookies.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options as any)
          );
        }
      }
    } else {
      resolved = await verifyViaSupabase();
    }

    if (resolved) {
      authenticatedUser = { id: resolved.userId, email: resolved.email };
      authoritativeRole = resolved.role;
      authoritativeStatus = resolved.status;
    }
  }

  // Inject cryptographically signed edge-verified user credentials into downstream request headers
  // to avoid redundant auth roundtrips in downstream Server Components (lib/dal.ts verifySession)
  if (authenticatedUser) {
    try {
      const authSig = await signInternalUser(
        authenticatedUser.id,
        authenticatedUser.email || ""
      );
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
  // mutations, and authorization in App Router.
  if (isServerAction) {
    return response;
  }

  // Helper to preserve response cookies (session tokens refreshed by Supabase Auth) on redirects
  const createRedirectResponse = (targetPath: string) => {
    const redirectRes = NextResponse.redirect(new URL(targetPath, request.nextUrl));
    response.cookies.getAll().forEach((c) => {
      redirectRes.cookies.set(c.name, c.value, c);
    });
    // Never cache auth/role redirects in SW, CDN, or browser HTTP caches
    redirectRes.headers.set(
      "Cache-Control",
      "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0"
    );
    redirectRes.headers.set("Pragma", "no-cache");
    redirectRes.headers.set("Expires", "0");
    redirectRes.headers.set("CDN-Cache-Control", "no-store");
    redirectRes.headers.set("Vercel-CDN-Cache-Control", "no-store");
    return redirectRes;
  };

  // Redirect legacy /hr/* visits directly to /payroll/* (preserving query params, removing tab)
  if (path === "/hr" || path.startsWith("/hr/")) {
    const targetUrl = new URL(request.nextUrl);
    targetUrl.pathname = targetUrl.pathname.replace(/^\/hr(\/|$)/, "/payroll$1");
    targetUrl.searchParams.delete("tab");
    return createRedirectResponse(targetUrl.pathname + (targetUrl.search || ""));
  }

  const isInactiveSession =
    Boolean(authenticatedUser) &&
    Boolean(authoritativeStatus) &&
    authoritativeStatus !== "active";

  const inactiveRedirectUrl =
    authoritativeStatus === "pending"
      ? "/login?error=account_pending"
      : "/login?error=account_inactive";

  // Single-hop gate: redirect unauthenticated or non-active user accessing protected route to /login
  if (isProtectedRoute && !authenticatedUser) {
    return createRedirectResponse("/login");
  }
  if (isProtectedRoute && isInactiveSession) {
    return createRedirectResponse(inactiveRedirectUrl);
  }

  // Resolve authenticated user's configured Home route from centralized configuration
  const roleHome = getRoleHomeRoute(authoritativeRole as any);

  // Check if request to auth route carries an error/message or active recovery flow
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
  if (
    (path === "/reset-password" || path === "/login") &&
    (request.nextUrl.searchParams.has("code") ||
      request.nextUrl.searchParams.has("token_hash"))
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

  // Surface status message when an inactive/pending session hits /login without an error param
  if (path === "/login" && isInactiveSession && !hasAuthErrorParam) {
    return createRedirectResponse(inactiveRedirectUrl);
  }

  // Redirect authenticated active user visiting auth entry routes to role Home (1 hop)
  if (
    isAuthRoute &&
    authenticatedUser &&
    !isInactiveSession &&
    !hasAuthErrorParam &&
    !isRecoveryFlow
  ) {
    return createRedirectResponse(roleHome);
  }

  // Redirect authenticated user visiting deprecated routes or root '/' to role Home (or inactive login notice)
  if ((isDeprecatedRoute || path === "/") && authenticatedUser) {
    return createRedirectResponse(isInactiveSession ? inactiveRedirectUrl : roleHome);
  }

  // Restrict unauthorized roles from accessing /clients directly
  if ((path === "/clients" || path.startsWith("/clients/")) && authoritativeRole) {
    if (!AUTHORIZED_CLIENT_ROLES.includes(authoritativeRole as any)) {
      return createRedirectResponse(roleHome);
    }
  }

  // Restrict operator role from accessing /running-logs directly (redirect to /operations entry hub)
  if (
    (path === "/running-logs" || path.startsWith("/running-logs/")) &&
    authoritativeRole === "operator"
  ) {
    return createRedirectResponse("/operations");
  }

  // Enforce role-based route access for authenticated users visiting protected routes
  if (isProtectedRoute && authoritativeRole) {
    if (!isRouteAllowedForRole(path, authoritativeRole as any)) {
      return createRedirectResponse(roleHome);
    }
  }

  // Canonical single-hop alias & query normalizations (run after auth/RBAC checks)
  if (path === "/rfq" || path.startsWith("/rfq/")) {
    const targetUrl = new URL(request.nextUrl);
    targetUrl.pathname = targetUrl.pathname.replace(/^\/rfq(\/|$)/, "/admin/sales/rfq$1");
    return createRedirectResponse(targetUrl.pathname + (targetUrl.search || ""));
  }

  if (path === "/admin" || path === "/admin/sales") {
    const targetUrl = new URL(request.nextUrl);
    targetUrl.pathname = "/admin/sales/rfq";
    return createRedirectResponse(targetUrl.pathname + (targetUrl.search || ""));
  }

  if (path === "/dashboard/logs" || path.startsWith("/dashboard/logs/")) {
    const targetUrl = new URL(request.nextUrl);
    targetUrl.pathname = "/operations";
    targetUrl.searchParams.delete("tab");
    return createRedirectResponse(targetUrl.pathname + (targetUrl.search || ""));
  }

  if (path === "/hiring") {
    const targetUrl = new URL(request.nextUrl);
    targetUrl.pathname = "/hiring/jobs";
    return createRedirectResponse(targetUrl.pathname + (targetUrl.search || ""));
  }

  if (path === "/marketing") {
    const targetUrl = new URL(request.nextUrl);
    targetUrl.pathname = "/marketing/equipment";
    return createRedirectResponse(targetUrl.pathname + (targetUrl.search || ""));
  }

  if (path === "/payroll" && request.nextUrl.searchParams.has("tab")) {
    const targetUrl = new URL(request.nextUrl);
    targetUrl.searchParams.delete("tab");
    return createRedirectResponse(targetUrl.pathname + (targetUrl.search || ""));
  }

  if (path === "/operations" && request.nextUrl.searchParams.get("tab") === "logs") {
    const targetUrl = new URL(request.nextUrl);
    if (authoritativeRole !== "operator") {
      targetUrl.pathname = "/running-logs";
    }
    targetUrl.searchParams.delete("tab");
    return createRedirectResponse(targetUrl.pathname + (targetUrl.search || ""));
  }

  if (
    path === "/operations" &&
    (request.nextUrl.searchParams.get("tab") === "today" ||
      request.nextUrl.searchParams.get("tab") === "entry")
  ) {
    const targetUrl = new URL(request.nextUrl);
    targetUrl.searchParams.delete("tab");
    return createRedirectResponse(targetUrl.pathname + (targetUrl.search || ""));
  }

  if (path === "/operations" && request.nextUrl.searchParams.get("tab") === "logsheet") {
    const targetUrl = new URL(request.nextUrl);
    targetUrl.searchParams.delete("tab");
    if (authoritativeRole === "super_admin" || authoritativeRole === "admin") {
      targetUrl.pathname = "/operations/logsheeteditor";
    }
    return createRedirectResponse(targetUrl.pathname + (targetUrl.search || ""));
  }

  if (path === "/running-logs" && request.nextUrl.searchParams.has("tab")) {
    const targetUrl = new URL(request.nextUrl);
    targetUrl.searchParams.delete("tab");
    return createRedirectResponse(targetUrl.pathname + (targetUrl.search || ""));
  }

  if (path === "/machines" && request.nextUrl.searchParams.has("tab")) {
    const targetUrl = new URL(request.nextUrl);
    targetUrl.searchParams.delete("tab");
    return createRedirectResponse(targetUrl.pathname + (targetUrl.search || ""));
  }

  if (path === "/clients" && request.nextUrl.searchParams.has("tab")) {
    const targetUrl = new URL(request.nextUrl);
    targetUrl.searchParams.delete("tab");
    return createRedirectResponse(targetUrl.pathname + (targetUrl.search || ""));
  }

  return response;
}

export const config = {
  matcher: [
    // Next.js 16 strips Flight headers (`next-router-prefetch`) before calling `proxy()`,
    // so router `<Link>` prefetches must be filtered at the matcher layer via `missing`.
    {
      source:
        "/((?!api|_next/static|_next/image|favicon.ico|manifest.webmanifest|robots.txt|sitemap.xml|\\.well-known/.*|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff|woff2|ttf)$).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
