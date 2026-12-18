import { NextRequest, NextResponse } from "next/server";
import { getCurrentUserOrNull } from "@/lib/dal";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { checkRateLimitAsync } from "@/lib/security/rate-limiter";
import { NO_CACHE_HEADERS, noCacheJson, safeApiErrorResponse } from "@/lib/security/http";

export const dynamic = "force-dynamic";

const RATE_LIMIT_RFQ_DOWNLOAD = {
  windowMs: 60 * 1000,
  maxRequests: 60,
};

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUserOrNull();
    if (!user) {
      return noCacheJson({ error: "Unauthorized" }, { status: 401 });
    }
    if (
      user.status !== "active" ||
      !["super_admin", "admin", "manager", "sales"].includes(user.role)
    ) {
      return noCacheJson(
        { error: "Access denied. Insufficient permissions to download RFQ attachments." },
        { status: 403 }
      );
    }

    const rateLimit = await checkRateLimitAsync(
      `${user.id}:rfq_download`,
      RATE_LIMIT_RFQ_DOWNLOAD
    );
    if (!rateLimit.success) {
      return noCacheJson(
        { error: "Too many download requests. Please try again shortly." },
        {
          status: 429,
          headers: { "Retry-After": String(rateLimit.resetSeconds) },
        }
      );
    }

    const { searchParams } = new URL(req.url);
    const storagePath = (searchParams.get("path") || "").trim();
    if (
      !storagePath ||
      storagePath.length > 512 ||
      !storagePath.startsWith("rfq/") ||
      storagePath.includes("..") ||
      storagePath.includes("\\")
    ) {
      return noCacheJson(
        { error: "Invalid or missing RFQ storage path parameter" },
        { status: 400 }
      );
    }

    const supabaseAdmin = createSupabaseAdminClient();
    const { data, error } = await supabaseAdmin.storage
      .from("rfq-attachments")
      .createSignedUrl(storagePath, 60);

    if (error || !data?.signedUrl) {
      return safeApiErrorResponse(
        "GET /api/rfq/download",
        error,
        "Failed to generate signed download URL."
      );
    }

    return NextResponse.redirect(data.signedUrl, { headers: NO_CACHE_HEADERS });
  } catch (err: unknown) {
    return safeApiErrorResponse("GET /api/rfq/download", err, "Unexpected server error.");
  }
}
