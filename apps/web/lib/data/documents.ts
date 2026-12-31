import "server-only";

import { cache } from "react";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { verifyDocumentViewerAuthorization } from "@/lib/server/admin-documents";

export interface UserDocumentPendingReplacement {
  id: string;
  staging_path: string;
  staging_thumb_path?: string | null;
  signed_url?: string | null;
  thumb_signed_url?: string | null;
  created_at: string;
  status: "pending";
}

export interface UserDocumentRejectedReplacement {
  id: string;
  staging_path: string;
  staging_thumb_path?: string | null;
  signed_url?: string | null;
  thumb_signed_url?: string | null;
  rejection_reason: string;
  reviewed_at?: string | null;
  created_at: string;
}

export interface UserDocument {
  id: string;
  user_id: string;
  document_type_code: string;
  storage_path: string;
  thumb_path?: string | null;
  mime_type: string;
  file_size_bytes: number;
  verification_status?: "pending" | "verified" | "rejected";
  verified_by?: string | null;
  verified_at?: string | null;
  rejection_reason?: string | null;
  created_at: string;
  updated_at: string;
  signed_url?: string | null;
  thumb_signed_url?: string | null;
  is_pending_request?: boolean;
  pending_request_id?: string;
  pending_replacement?: UserDocumentPendingReplacement | null;
  has_pending_replacement?: boolean;
  rejected_replacement?: UserDocumentRejectedReplacement | null;
  has_rejected_replacement?: boolean;
}

export interface DocumentType {
  code: string;
  label: string;
  visibility: string;
  allowed_mime_types: string[];
  max_size_bytes: number;
}

export const getDocumentTypesData = cache(async (): Promise<DocumentType[]> => {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("user_document_types")
    .select("code, label, visibility, allowed_mime_types, max_size_bytes")
    .not("code", "in", '("profile_photo","bank_passbook")')
    .order("code");

  if (error || !data) return [];
  return (data as DocumentType[]).filter(
    (d) => d.code !== "profile_photo" && d.code !== "bank_passbook"
  );
});

/**
 * Pure server-side DAL query to fetch user documents + active replacement
 * requests with short-lived batch signed URLs. Caller authorization must be
 * passed cleanly (`viewer`) so both RSC pages and Bearer-authenticated API
 * handlers can call this without Server Action cookie coupling.
 */
export async function getAuthorizedUserDocumentsData(
  targetUserId: string,
  viewer: { userId: string; role: string }
): Promise<UserDocument[]> {
  if (!targetUserId || !viewer?.userId) return [];

  const adminSupabase = createSupabaseAdminClient();
  const normalizedRole = (viewer.role || "").toLowerCase().trim();
  const isOwner = viewer.userId === targetUserId;
  const isFieldSupervisory = normalizedRole === "manager" || normalizedRole === "supervisor";

  const authCheck = await verifyDocumentViewerAuthorization(
    adminSupabase,
    { id: viewer.userId, role: viewer.role },
    targetUserId,
    !isOwner && isFieldSupervisory ? "driving_license" : undefined
  );

  if (!authCheck.authorized) {
    return [];
  }

  let docsQuery = adminSupabase
    .from("user_documents")
    .select(
      "id, user_id, document_type_code, storage_path, thumb_path, mime_type, file_size_bytes, verification_status, verified_by, verified_at, rejection_reason, created_at, updated_at"
    )
    .eq("user_id", targetUserId)
    .order("document_type_code");

  let changeReqsQuery = adminSupabase
    .from("document_change_requests")
    .select(
      "id, user_id, document_type_code, staging_path, staging_thumb_path, status, rejection_reason, reviewed_at, created_at"
    )
    .eq("user_id", targetUserId)
    .in("status", ["pending", "rejected"])
    .order("created_at", { ascending: false });

  if (authCheck.restrictedToLicense) {
    docsQuery = docsQuery.eq("document_type_code", "driving_license");
    changeReqsQuery = changeReqsQuery.eq("document_type_code", "driving_license");
  }

  const [docsRes, changeReqsRes] = await Promise.all([docsQuery, changeReqsQuery]);

  const docs = docsRes.data || [];
  const changeReqs = changeReqsRes.data || [];

  const userFilesPaths = [
    ...docs.map((d) => d.storage_path).filter(Boolean),
    ...docs.map((d) => d.thumb_path).filter(Boolean),
  ];
  const stagingPaths = [
    ...changeReqs.map((r) => r.staging_path).filter(Boolean),
    ...changeReqs.map((r) => r.staging_thumb_path).filter(Boolean),
  ];

  const [userFilesSignedRes, stagingSignedRes] = await Promise.all([
    userFilesPaths.length > 0
      ? adminSupabase.storage
          .from("user_files")
          .createSignedUrls(Array.from(new Set(userFilesPaths)), 3600)
      : { data: [] },
    stagingPaths.length > 0
      ? adminSupabase.storage
          .from("doc_staging")
          .createSignedUrls(Array.from(new Set(stagingPaths)), 3600)
      : { data: [] },
  ]);

  const userFilesMap = new Map<string, string>();
  if (userFilesSignedRes.data) {
    for (const item of userFilesSignedRes.data) {
      if (item?.signedUrl && item.path) userFilesMap.set(item.path, item.signedUrl);
    }
  }

  const stagingMap = new Map<string, string>();
  if (stagingSignedRes.data) {
    for (const item of stagingSignedRes.data) {
      if (item?.signedUrl && item.path) stagingMap.set(item.path, item.signedUrl);
    }
  }

  const changeReqMap = new Map<string, (typeof changeReqs)[number]>();
  for (const cr of changeReqs) {
    if (!changeReqMap.has(cr.document_type_code)) {
      changeReqMap.set(cr.document_type_code, cr);
    }
  }

  const result: UserDocument[] = [];
  const coveredTypes = new Set<string>();

  for (const doc of docs) {
    coveredTypes.add(doc.document_type_code);
    const cr = changeReqMap.get(doc.document_type_code);

    let pendingReplacement: UserDocumentPendingReplacement | null = null;
    let rejectedReplacement: UserDocumentRejectedReplacement | null = null;

    if (cr) {
      if (cr.status === "pending") {
        pendingReplacement = {
          id: cr.id,
          staging_path: cr.staging_path,
          staging_thumb_path: cr.staging_thumb_path,
          signed_url: stagingMap.get(cr.staging_path) || null,
          thumb_signed_url: cr.staging_thumb_path ? stagingMap.get(cr.staging_thumb_path) || null : null,
          created_at: cr.created_at,
          status: "pending",
        };
      } else if (cr.status === "rejected") {
        rejectedReplacement = {
          id: cr.id,
          staging_path: cr.staging_path,
          staging_thumb_path: cr.staging_thumb_path,
          signed_url: stagingMap.get(cr.staging_path) || null,
          thumb_signed_url: cr.staging_thumb_path ? stagingMap.get(cr.staging_thumb_path) || null : null,
          rejection_reason: cr.rejection_reason || "Document replacement rejected by administrator.",
          reviewed_at: cr.reviewed_at,
          created_at: cr.created_at,
        };
      }
    }

    result.push({
      ...doc,
      signed_url: userFilesMap.get(doc.storage_path) || null,
      thumb_signed_url: doc.thumb_path ? userFilesMap.get(doc.thumb_path) || null : null,
      pending_replacement: pendingReplacement,
      has_pending_replacement: Boolean(pendingReplacement),
      rejected_replacement: rejectedReplacement,
      has_rejected_replacement: Boolean(rejectedReplacement),
    });
  }

  for (const cr of changeReqs) {
    if (!coveredTypes.has(cr.document_type_code)) {
      coveredTypes.add(cr.document_type_code);
      result.push({
        id: cr.id,
        user_id: targetUserId,
        document_type_code: cr.document_type_code,
        storage_path: cr.staging_path,
        thumb_path: cr.staging_thumb_path,
        mime_type: "image/jpeg",
        file_size_bytes: 0,
        verification_status: "pending",
        created_at: cr.created_at,
        updated_at: cr.created_at,
        signed_url: stagingMap.get(cr.staging_path) || null,
        thumb_signed_url: cr.staging_thumb_path ? stagingMap.get(cr.staging_thumb_path) || null : null,
        is_pending_request: true,
        pending_request_id: cr.id,
        pending_replacement: null,
        has_pending_replacement: true,
      });
    }
  }

  return result;
}
