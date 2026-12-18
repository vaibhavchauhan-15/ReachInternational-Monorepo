import { NextRequest, NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  authenticateApprovalsRequest,
  NO_CACHE_HEADERS,
} from "@/lib/server/approvals-auth";
import { canVerifyDocument } from "@reachinternational/permissions";
import { checkRateLimitAsync, getClientIp } from "@/lib/security/rate-limiter";
import { verifyDocumentViewerAuthorization } from "@/lib/server/admin-documents";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const RATE_LIMIT_VIEW = {
  windowMs: 60 * 1000,
  maxRequests: 120,
};

interface ResolvedDocFile {
  entityId: string;
  entityType: "user_documents" | "document_change_requests" | "approval_requests";
  bucket: "user_files" | "doc_staging";
  storagePath: string;
  thumbPath: string | null;
  targetUserId: string | null;
  docType: string | null;
  mimeType: string;
  fileName: string | null;
  fileSizeBytes: number;
  verificationStatus: string;
}

/**
 * GET /api/approvals/documents/[docId]/view
 *
 * Dual-auth (Cookie session or Bearer JWT) on-demand signed URL resolver for
 * Web Lightbox & Mobile Viewer Modal. Resolves BOTH staged replacement images
 * (`doc_staging` via `approval_requests` / `document_change_requests`) AND
 * canonical vault files (`user_files` via `user_documents`).
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ docId: string }> }
) {
  try {
    const auth = await authenticateApprovalsRequest(req);
    if (!auth.user) {
      return NextResponse.json(
        { error: auth.error || "Unauthorized" },
        { status: auth.status, headers: NO_CACHE_HEADERS }
      );
    }

    const viewer = { id: auth.user.id, role: auth.user.role };
    const isPrivileged =
      ["super_admin", "admin", "hr"].includes(auth.user.role) ||
      canVerifyDocument(viewer);

    if (!isPrivileged) {
      return NextResponse.json(
        { error: "Forbidden: Only authorized reviewers can inspect documents." },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    const rateLimit = await checkRateLimitAsync(
      `${auth.user.id}:approval_doc_view`,
      RATE_LIMIT_VIEW
    );
    if (!rateLimit.success) {
      return NextResponse.json(
        { error: "Too Many Requests" },
        {
          status: 429,
          headers: {
            ...NO_CACHE_HEADERS,
            "Retry-After": String(rateLimit.resetSeconds),
          },
        }
      );
    }

    const { docId } = await params;
    const { searchParams } = new URL(req.url);
    const userIdHint = searchParams.get("userId") || undefined;
    const docTypeHint = searchParams.get("docType") || undefined;
    const isReplacement =
      searchParams.get("isReplacement") === "1" ||
      searchParams.get("isReplacement") === "true";

    if (!docId || !UUID_REGEX.test(docId)) {
      return NextResponse.json(
        { error: "Invalid document identifier." },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const adminSupabase = createSupabaseAdminClient();
    let resolved: ResolvedDocFile | null = null;

    // 1. Check approval_requests first (covers document_replace staged pointers & document_verify fallback)
    const { data: appReq } = await adminSupabase
      .from("approval_requests")
      .select("id, type_key, subject_id, requested_by, status, payload")
      .eq("id", docId)
      .maybeSingle();

    if (appReq) {
      const p = (appReq.payload || {}) as Record<string, any>;
      if (appReq.type_key === "document_replace" && p.staging_path) {
        resolved = {
          entityId: appReq.id,
          entityType: "approval_requests",
          bucket: "doc_staging",
          storagePath: String(p.staging_path).replace(/^\/+/, ""),
          thumbPath: p.staging_thumb_path
            ? String(p.staging_thumb_path).replace(/^\/+/, "")
            : null,
          targetUserId: p.user_id || appReq.requested_by || userIdHint || null,
          docType: p.document_type_code || docTypeHint || null,
          mimeType: p.mime_type || "image/jpeg",
          fileName: p.file_name || `${p.document_type_code || "document"}.jpg`,
          fileSizeBytes: Number(p.file_size_bytes || 0),
          verificationStatus: appReq.status === "approved" ? "verified" : appReq.status,
        };
      } else if (p.document_id && !isReplacement) {
        const { data: linkedDoc } = await adminSupabase
          .from("user_documents")
          .select(
            "id, user_id, document_type_code, storage_path, thumb_path, mime_type, file_size_bytes, file_name, verification_status"
          )
          .eq("id", p.document_id)
          .maybeSingle();

        if (linkedDoc?.storage_path) {
          resolved = {
            entityId: linkedDoc.id,
            entityType: "user_documents",
            bucket: "user_files",
            storagePath: linkedDoc.storage_path.replace(/^\/+/, ""),
            thumbPath: linkedDoc.thumb_path
              ? linkedDoc.thumb_path.replace(/^\/+/, "")
              : null,
            targetUserId: linkedDoc.user_id,
            docType: linkedDoc.document_type_code,
            mimeType: linkedDoc.mime_type || "image/jpeg",
            fileName: linkedDoc.file_name || null,
            fileSizeBytes: Number(linkedDoc.file_size_bytes || 0),
            verificationStatus: linkedDoc.verification_status || "pending",
          };
        }
      } else if (p.storage_path && !isReplacement) {
        resolved = {
          entityId: appReq.id,
          entityType: "approval_requests",
          bucket: "user_files",
          storagePath: String(p.storage_path).replace(/^\/+/, ""),
          thumbPath: p.thumb_path ? String(p.thumb_path).replace(/^\/+/, "") : null,
          targetUserId: p.user_id || appReq.requested_by || userIdHint || null,
          docType: p.document_type_code || docTypeHint || null,
          mimeType: p.mime_type || "image/jpeg",
          fileName: p.file_name || null,
          fileSizeBytes: Number(p.file_size_bytes || 0),
          verificationStatus: appReq.status === "approved" ? "verified" : appReq.status,
        };
      }
    }

    // 2. Check document_change_requests directly (staged replacements referenced by DCR ID)
    if (!resolved) {
      const { data: cr } = await adminSupabase
        .from("document_change_requests")
        .select(
          "id, user_id, document_type_code, staging_path, staging_thumb_path, status"
        )
        .eq("id", docId)
        .maybeSingle();

      if (cr?.staging_path) {
        resolved = {
          entityId: cr.id,
          entityType: "document_change_requests",
          bucket: "doc_staging",
          storagePath: cr.staging_path.replace(/^\/+/, ""),
          thumbPath: cr.staging_thumb_path
            ? cr.staging_thumb_path.replace(/^\/+/, "")
            : null,
          targetUserId: cr.user_id,
          docType: cr.document_type_code,
          mimeType: "image/jpeg",
          fileName: `${cr.document_type_code}_replacement.jpg`,
          fileSizeBytes: 0,
          verificationStatus: cr.status === "approved" ? "verified" : cr.status,
        };
      }
    }

    // 3. Check user_documents (never for staged replacements)
    if (!resolved && !isReplacement) {
      let udQuery = adminSupabase
        .from("user_documents")
        .select(
          "id, user_id, document_type_code, storage_path, thumb_path, mime_type, file_size_bytes, file_name, verification_status"
        )
        .eq("id", docId)
        .maybeSingle();

      const { data: ud } = await udQuery;

      const resolvedUd =
        ud ||
        (userIdHint && docTypeHint
          ? (
              await adminSupabase
                .from("user_documents")
                .select(
                  "id, user_id, document_type_code, storage_path, thumb_path, mime_type, file_size_bytes, file_name, verification_status"
                )
                .eq("user_id", userIdHint)
                .eq("document_type_code", docTypeHint)
                .maybeSingle()
            ).data
          : null);

      if (resolvedUd?.storage_path) {
        resolved = {
          entityId: resolvedUd.id,
          entityType: "user_documents",
          bucket: "user_files",
          storagePath: resolvedUd.storage_path.replace(/^\/+/, ""),
          thumbPath: resolvedUd.thumb_path
            ? resolvedUd.thumb_path.replace(/^\/+/, "")
            : null,
          targetUserId: resolvedUd.user_id,
          docType: resolvedUd.document_type_code,
          mimeType: resolvedUd.mime_type || "image/jpeg",
          fileName: resolvedUd.file_name || null,
          fileSizeBytes: Number(resolvedUd.file_size_bytes || 0),
          verificationStatus: resolvedUd.verification_status || "pending",
        };
      }
    }

    if (!resolved || !resolved.storagePath) {
      return NextResponse.json(
        { error: "Document preview not found or file has already been processed." },
        { status: 404, headers: NO_CACHE_HEADERS }
      );
    }

    if (resolved.targetUserId) {
      const { authorized } = await verifyDocumentViewerAuthorization(
        adminSupabase,
        viewer,
        resolved.targetUserId,
        resolved.docType || undefined
      );
      if (!authorized) {
        return NextResponse.json(
          { error: "Forbidden: You are not authorized to inspect this user's document." },
          { status: 403, headers: NO_CACHE_HEADERS }
        );
      }
    }

    // 4. Generate short-lived 120s pre-signed URLs for original & thumbnail
    const paths = [resolved.storagePath, resolved.thumbPath].filter(
      (p): p is string => Boolean(p)
    );
    const { data: signedEntries, error: signErr } = await adminSupabase.storage
      .from(resolved.bucket)
      .createSignedUrls(paths, 120);

    if (signErr || !Array.isArray(signedEntries)) {
      return NextResponse.json(
        { error: "Unable to sign document file in storage." },
        { status: 404, headers: NO_CACHE_HEADERS }
      );
    }

    const signedByPath = new Map<string, string>();
    for (const entry of signedEntries) {
      if (entry?.path && entry.signedUrl && !entry.error) {
        signedByPath.set(entry.path, entry.signedUrl);
      }
    }

    const signedUrl = signedByPath.get(resolved.storagePath) || null;
    const thumbSignedUrl = resolved.thumbPath
      ? signedByPath.get(resolved.thumbPath) || signedUrl
      : signedUrl;

    if (!signedUrl) {
      return NextResponse.json(
        { error: "Document binary is missing from storage." },
        { status: 404, headers: NO_CACHE_HEADERS }
      );
    }

    // 5. Write ONE audit log row (never logging signed URLs)
    await adminSupabase.from("audit_logs").insert({
      user_id: auth.user.id,
      action: "document.view",
      entity_type: resolved.entityType,
      entity_id: resolved.entityId,
      target_user_id: resolved.targetUserId,
      ip_address: getClientIp(req),
      metadata: {
        kind: "full",
        bucket: resolved.bucket,
        document_type: resolved.docType,
        is_staging: resolved.bucket === "doc_staging",
        viewer_role: auth.user.role,
      },
    });

    return NextResponse.json(
      {
        success: true,
        signedUrl,
        thumbSignedUrl,
        mimeType: resolved.mimeType,
        fileName: resolved.fileName,
        fileSizeBytes: resolved.fileSizeBytes,
        verificationStatus: resolved.verificationStatus,
        isStaging: resolved.bucket === "doc_staging",
        expiresIn: 120,
      },
      { status: 200, headers: NO_CACHE_HEADERS }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[ApprovalsDocView] Error:", msg);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
