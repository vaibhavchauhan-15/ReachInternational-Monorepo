import { NextRequest } from "next/server";
import crypto from "node:crypto";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { checkRateLimitAsync } from "@/lib/security/rate-limiter";
import { noCacheJson } from "@/lib/security/http";
import { DOCUMENT_ERROR_MESSAGES, isDocType } from "@reachinternational/utils";

export const dynamic = "force-dynamic";

const ALLOWED_EXTENSIONS = new Set([
  "jpg",
  "jpeg",
  "png",
  "webp",
  "heic",
  "heif",
  "pdf",
  "doc",
  "docx",
  "txt",
]);

const RATE_LIMIT_PROFILE_UPLOAD = {
  windowMs: 60 * 60 * 1000, // 1 hour
  maxRequests: 20,          // 20 per hour per user
};

export async function POST(req: NextRequest) {
  try {
    const adminSupabase = createSupabaseAdminClient();
    let user: { id: string } | null = null;

    // 1. Check Authorization: Bearer <token> (Native mobile / API clients)
    const authHeader = req.headers.get("authorization");
    if (authHeader?.startsWith("Bearer ")) {
      const token = authHeader.substring(7).trim();
      const { data, error } = await adminSupabase.auth.getUser(token);
      if (!error && data?.user) {
        user = data.user;
      }
    }

    // 2. Fall back to Next.js cookie-based Supabase session (Web browser)
    if (!user) {
      const supabase = await createSupabaseServerClient();
      const { data, error: authErr } = await supabase.auth.getUser();
      if (!authErr && data?.user) {
        user = data.user;
      }
    }

    if (!user) {
      return noCacheJson({ error: "Unauthorized" }, { status: 401 });
    }

    // 3. Parse & validate payload
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return noCacheJson({ error: "Invalid JSON payload" }, { status: 400 });
    }

    const { docType: rawDocType, fileExt: rawExt, purpose } = body as {
      docType?: unknown;
      fileExt?: unknown;
      purpose?: unknown;
    };

    const normalizedDocType =
      rawDocType === "bank_passbook" ? "bank_document" : rawDocType;

    if (!isDocType(normalizedDocType)) {
      return noCacheJson(
        { error: DOCUMENT_ERROR_MESSAGES.INVALID_DOC_TYPE },
        { status: 400 }
      );
    }

    if (purpose !== "profile_edit" && purpose !== "onboarding") {
      return noCacheJson(
        { error: "Invalid upload purpose." },
        { status: 400 }
      );
    }

    const cleanExt =
      typeof rawExt === "string"
        ? rawExt.replace(/^\./, "").trim().toLowerCase()
        : "";
    if (!cleanExt || !ALLOWED_EXTENSIONS.has(cleanExt)) {
      return noCacheJson(
        { error: "Unsupported file extension for document upload." },
        { status: 400 }
      );
    }

    // 4. Verify caller account eligibility
    const { data: userProfile, error: profileErr } = await adminSupabase
      .from("users")
      .select("status, complete_profile")
      .eq("id", user.id)
      .maybeSingle();

    const isEligible =
      Boolean(userProfile) &&
      (userProfile?.status === "active" ||
        (purpose === "onboarding" &&
          userProfile?.complete_profile === false &&
          userProfile?.status !== "inactive"));

    if (profileErr || !isEligible) {
      return noCacheJson(
        { error: "Only active user accounts can upload profile documents." },
        { status: 403 }
      );
    }

    // 5. Rate limit per user
    const rateLimitResult = await checkRateLimitAsync(
      `${user.id}:profile_upload_url`,
      RATE_LIMIT_PROFILE_UPLOAD
    );

    if (!rateLimitResult.success) {
      return noCacheJson(
        {
          error: "Too Many Requests",
          message: "Upload limit reached. Maximum 20 uploads per hour.",
          retryAfter: rateLimitResult.resetSeconds,
        },
        {
          status: 429,
          headers: {
            "Retry-After": String(rateLimitResult.resetSeconds),
          },
        }
      );
    }

    // 6. Server-derived user-scoped storage path in user_files
    const storagePath =
      purpose === "onboarding"
        ? `documents/${user.id}/${normalizedDocType}.${cleanExt}`
        : `documents/${user.id}/${normalizedDocType}_pending_${Date.now()}_${crypto.randomUUID().slice(0, 8)}.${cleanExt}`;

    const { data, error: signErr } = await adminSupabase.storage
      .from("user_files")
      .createSignedUploadUrl(storagePath, { upsert: true });

    if (signErr || !data) {
      console.error("[ProfileUploadUrl] Failed to sign upload URL:", signErr);
      return noCacheJson(
        { error: "Failed to prepare secure upload URL." },
        { status: 500 }
      );
    }

    return noCacheJson({
      success: true,
      path: data.path || storagePath,
      token: data.token,
      signedUrl: data.signedUrl,
    });
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    console.error("[ProfileUploadUrl] Fatal error:", errorMsg);
    return noCacheJson({ error: "Internal server error" }, { status: 500 });
  }
}
