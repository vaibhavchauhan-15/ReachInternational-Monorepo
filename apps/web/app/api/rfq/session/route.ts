import { NextRequest } from "next/server";
import crypto from "crypto";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  checkRateLimitAsync,
  getClientIp,
  RATE_LIMIT_PROFILES,
} from "@/lib/security/rate-limiter";
import { isValidUuid, noCacheJson } from "@/lib/security/http";

export const dynamic = "force-dynamic";

const MIME_TO_SAFE_EXT: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
};

const MAX_FILE_SIZE_BYTES = 10485760; // 10MB
const MAX_FILES_PER_REQUEST = 5;

interface FileRequest {
  filename: string;
  mime_type: string;
  size_bytes: number;
}

export async function POST(req: NextRequest) {
  try {
    const clientIp = getClientIp(req);
    const rl = await checkRateLimitAsync(
      `rfq-upload-session:${clientIp}`,
      RATE_LIMIT_PROFILES.SIGNUP_SESSION
    );
    if (!rl.success) {
      return noCacheJson(
        { error: "Too many upload session requests. Please try again later." },
        { status: 429, headers: { "Retry-After": String(rl.resetSeconds) } }
      );
    }

    const body = (await req.json().catch(() => null)) as { files?: FileRequest[]; draft_id?: string } | null;
    const files: FileRequest[] = body?.files || [];
    const rawDraftId = typeof body?.draft_id === "string" ? body.draft_id.trim() : "";
    const draftId: string = isValidUuid(rawDraftId) ? rawDraftId : crypto.randomUUID();

    if (!Array.isArray(files) || files.length === 0) {
      return noCacheJson(
        { error: "No files specified for upload session." },
        { status: 400 }
      );
    }

    if (files.length > MAX_FILES_PER_REQUEST) {
      return noCacheJson(
        { error: `Maximum ${MAX_FILES_PER_REQUEST} files per quote request.` },
        { status: 400 }
      );
    }

    // Validate files
    for (const f of files) {
      if (!f || typeof f.filename !== "string" || typeof f.mime_type !== "string" || typeof f.size_bytes !== "number") {
        return noCacheJson(
          { error: "Invalid file descriptor in upload session request." },
          { status: 400 }
        );
      }
      if (!MIME_TO_SAFE_EXT[f.mime_type]) {
        return noCacheJson(
          {
            error: `File "${f.filename}" has unsupported type: ${f.mime_type}. Allowed: PDF, JPG, PNG, DOCX, XLSX.`,
          },
          { status: 400 }
        );
      }
      if (f.size_bytes <= 0 || f.size_bytes > MAX_FILE_SIZE_BYTES) {
        return noCacheJson(
          {
            error: `File "${f.filename}" must be non-empty and under the 10MB limit.`,
          },
          { status: 400 }
        );
      }
    }

    const supabase = createSupabaseAdminClient();
    const signedResults = await Promise.all(
      files.map(async (f) => {
        const fileId = crypto.randomUUID();
        const ext = MIME_TO_SAFE_EXT[f.mime_type];
        const storagePath = `rfq/${draftId}/${fileId}.${ext}`;
        const { data, error } = await supabase.storage
          .from("rfq-attachments")
          .createSignedUploadUrl(storagePath);
        return { f, fileId, storagePath, data, error };
      })
    );

    const uploads = [];
    for (const item of signedResults) {
      if (item.error || !item.data) {
        console.error("[RFQ Upload Session] Error creating signed upload URL:", item.error);
        return noCacheJson(
          { error: "Failed to generate upload URL. Please try again." },
          { status: 500 }
        );
      }

      uploads.push({
        id: item.fileId,
        filename: item.f.filename,
        storage_path: item.storagePath,
        signedUrl: item.data.signedUrl,
        token: item.data.token,
      });
    }

    return noCacheJson({
      draft_id: draftId,
      uploads,
    });
  } catch (error) {
    console.error("[RFQ Upload Session] Unexpected error:", error);
    return noCacheJson(
      { error: "Internal server error preparing upload session." },
      { status: 500 }
    );
  }
}
