import { type NextRequest } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getResetPasswordRedirectUrl } from "@/lib/env/client";
import { isAllowedCorsOrigin } from "@/lib/security/cors";
import { checkRateLimitAsync, getClientIp, RATE_LIMIT_PROFILES } from "@/lib/security/rate-limiter";
import { noCacheJson } from "@/lib/security/http";

export const dynamic = "force-dynamic";

const GENERIC_RESET_SUCCESS_MESSAGE =
  "If an active account exists for this email address, password reset instructions have been sent. Please check your inbox.";

export async function POST(request: NextRequest) {
  try {
    const clientIp = getClientIp(request);
    const ipLimit = await checkRateLimitAsync(`${clientIp}:forgot_api`, RATE_LIMIT_PROFILES.AUTH_STRICT);
    if (!ipLimit.success) {
      return noCacheJson(
        { success: false, error: "Too many password reset requests. Please try again shortly." },
        { status: 429, headers: { "Retry-After": String(ipLimit.resetSeconds) } }
      );
    }

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const email = typeof body?.email === "string" ? body.email.trim() : "";

    if (!email) {
      return noCacheJson(
        { success: false, error: "Email address is required." },
        { status: 400 }
      );
    }

    const emailLower = email.toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(emailLower)) {
      return noCacheJson(
        { success: false, error: "Please enter a valid email address." },
        { status: 400 }
      );
    }

    const emailLimit = await checkRateLimitAsync(`forgot_api_email:${emailLower}`, RATE_LIMIT_PROFILES.AUTH_STRICT);
    if (!emailLimit.success) {
      return noCacheJson(
        { success: false, error: "Too many password reset requests. Please try again shortly." },
        { status: 429, headers: { "Retry-After": String(emailLimit.resetSeconds) } }
      );
    }

    // 1. Lookup account in Supabase (public.users)
    const adminSupabase = createSupabaseAdminClient();
    const { data: existingUser, error: lookupError } = await adminSupabase
      .from("users")
      .select("id, email, status")
      .ilike("email", emailLower)
      .maybeSingle();

    if (lookupError) {
      console.error("[ForgotPassword] Database error in account lookup:", lookupError.message);
    }

    // 2. User Enumeration Defense: If user does not exist or is not active, return generic success
    if (!existingUser || existingUser.status !== "active") {
      return noCacheJson({
        success: true,
        message: GENERIC_RESET_SUCCESS_MESSAGE,
      });
    }

    // 3. User is approved and active: send password reset email via Supabase Auth
    const supabase = await createSupabaseServerClient();
    let safeOrigin: string | undefined;
    const reqOrigin = request.headers.get("origin");
    if (reqOrigin && isAllowedCorsOrigin(reqOrigin)) {
      safeOrigin = reqOrigin;
    } else {
      const referer = request.headers.get("referer");
      if (referer) {
        try {
          const refOrigin = new URL(referer).origin;
          if (isAllowedCorsOrigin(refOrigin)) {
            safeOrigin = refOrigin;
          }
        } catch {
          // Ignore malformed Referer header
        }
      }
      if (!safeOrigin && isAllowedCorsOrigin(request.nextUrl.origin)) {
        safeOrigin = request.nextUrl.origin;
      }
    }
    const resetRedirectUrl = getResetPasswordRedirectUrl(safeOrigin);

    const { error: resetError } = await supabase.auth.resetPasswordForEmail(
      existingUser.email || emailLower,
      {
        redirectTo: resetRedirectUrl,
      }
    );

    if (resetError) {
      console.error("[ForgotPassword] Supabase resetPasswordForEmail error:", resetError.message);
    }

    return noCacheJson({
      success: true,
      message: GENERIC_RESET_SUCCESS_MESSAGE,
    });
  } catch (err: unknown) {
    console.error("[ForgotPassword] Unexpected exception in /api/auth/forgot-password:", err);
    return noCacheJson(
      {
        success: false,
        error: "An unexpected error occurred. Please try again.",
      },
      { status: 500 }
    );
  }
}
