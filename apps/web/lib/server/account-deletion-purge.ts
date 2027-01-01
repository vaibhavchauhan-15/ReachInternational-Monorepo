import "server-only";
import crypto from "node:crypto";

export interface StoragePathsToPurge {
  user_files?: string[];
  doc_staging?: string[];
}

export interface PurgeUserStorageAndAuthParams {
  adminClient: {
    from: (table: string) => any;
    storage?: {
      from: (bucket: string) => {
        list: (prefix?: string, options?: { limit?: number }) => Promise<{ data: Array<{ name: string; id?: string | null }> | null; error: { message?: string } | null }>;
        remove: (paths: string[]) => Promise<{ data: unknown; error: { message?: string } | null }>;
      };
    };
    auth?: {
      admin?: {
        updateUserById?: (id: string, attributes: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }>;
      };
    };
  };
  userId: string;
  requestId?: string | null;
  storagePaths?: StoragePathsToPurge | null;
  authAlreadyAnonymized?: boolean;
}

export interface PurgeUserStorageAndAuthResult {
  success: boolean;
  removedUserFiles: number;
  removedStagingFiles: number;
  errors: string[];
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const REMOVE_CHUNK_SIZE = 100;
const MAX_LIST_DEPTH = 4;

function isSafeStoragePath(rawPath: unknown): rawPath is string {
  if (typeof rawPath !== "string") return false;
  const trimmed = rawPath.trim().replace(/^\/+/, "");
  if (!trimmed || trimmed.includes("..") || trimmed.endsWith("/.emptyFolderPlaceholder")) {
    return false;
  }
  return true;
}

function normalizePath(rawPath: string): string {
  return rawPath.trim().replace(/^\/+/, "");
}

async function listBucketFilesRecursively(
  adminClient: PurgeUserStorageAndAuthParams["adminClient"],
  bucket: "user_files" | "doc_staging",
  prefix: string,
  depth = 0
): Promise<string[]> {
  if (depth > MAX_LIST_DEPTH || !adminClient.storage) return [];

  try {
    const { data, error } = await adminClient.storage.from(bucket).list(prefix, { limit: 1000 });
    if (error || !Array.isArray(data) || data.length === 0) {
      return [];
    }

    const collected: string[] = [];
    for (const item of data) {
      if (!item?.name || item.name === ".emptyFolderPlaceholder") continue;
      const fullPath = `${prefix}/${item.name}`;
      if (item.id === null || item.id === undefined) {
        const nested = await listBucketFilesRecursively(adminClient, bucket, fullPath, depth + 1);
        collected.push(...nested);
      } else if (isSafeStoragePath(fullPath)) {
        collected.push(normalizePath(fullPath));
      }
    }
    return collected;
  } catch {
    return [];
  }
}

async function removePathsInChunks(
  adminClient: PurgeUserStorageAndAuthParams["adminClient"],
  bucket: "user_files" | "doc_staging",
  paths: Set<string>,
  errors: string[]
): Promise<number> {
  const uniquePaths = Array.from(paths);
  if (uniquePaths.length === 0 || !adminClient.storage) return 0;

  let removedCount = 0;
  for (let i = 0; i < uniquePaths.length; i += REMOVE_CHUNK_SIZE) {
    const chunk = uniquePaths.slice(i, i + REMOVE_CHUNK_SIZE);
    try {
      const { error } = await adminClient.storage.from(bucket).remove(chunk);
      if (error) {
        errors.push(`${bucket}: ${error.message || "Storage removal failed"}`);
      } else {
        removedCount += chunk.length;
      }
    } catch (err) {
      errors.push(`${bucket}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return removedCount;
}

/**
 * Purges all KYC/staged files from Supabase Storage buckets (`user_files`, `doc_staging`),
 * enforces Auth lock/anonymization fallback when not already performed in SQL,
 * and marks pending `deletion.execute` approval_outbox rows processed.
 */
export async function purgeUserStorageAndAuth(
  params: PurgeUserStorageAndAuthParams
): Promise<PurgeUserStorageAndAuthResult> {
  const { adminClient, userId, requestId, storagePaths, authAlreadyAnonymized } = params;

  if (!userId || !UUID_REGEX.test(userId.trim())) {
    return {
      success: false,
      removedUserFiles: 0,
      removedStagingFiles: 0,
      errors: ["Invalid user ID format."],
    };
  }

  const normalizedUserId = userId.trim();
  const errors: string[] = [];
  const userFilesSet = new Set<string>();
  const docStagingSet = new Set<string>();

  for (const p of storagePaths?.user_files || []) {
    if (isSafeStoragePath(p)) userFilesSet.add(normalizePath(p));
  }
  for (const p of storagePaths?.doc_staging || []) {
    if (isSafeStoragePath(p)) docStagingSet.add(normalizePath(p));
  }

  // Fallback DB lookup in case caller did not pass SQL pre-deletion paths or rows remain
  try {
    const [{ data: dbDocs }, { data: dbStaging }] = await Promise.all([
      adminClient
        .from("user_documents")
        .select("storage_path, thumb_path")
        .eq("user_id", normalizedUserId),
      adminClient
        .from("document_change_requests")
        .select("staging_path, staging_thumb_path")
        .eq("user_id", normalizedUserId),
    ]);

    for (const row of dbDocs || []) {
      if (isSafeStoragePath(row?.storage_path)) userFilesSet.add(normalizePath(row.storage_path));
      if (isSafeStoragePath(row?.thumb_path)) userFilesSet.add(normalizePath(row.thumb_path));
    }
    for (const row of dbStaging || []) {
      if (isSafeStoragePath(row?.staging_path)) docStagingSet.add(normalizePath(row.staging_path));
      if (isSafeStoragePath(row?.staging_thumb_path)) docStagingSet.add(normalizePath(row.staging_thumb_path));
    }
  } catch {
    // Non-blocking fallback lookup
  }

  // Scan user storage prefixes recursively in parallel across both buckets
  const prefixScans = await Promise.all([
    listBucketFilesRecursively(adminClient, "user_files", `documents/${normalizedUserId}`),
    listBucketFilesRecursively(adminClient, "user_files", `user-documents/${normalizedUserId}`),
    listBucketFilesRecursively(adminClient, "doc_staging", `replace/${normalizedUserId}`),
    listBucketFilesRecursively(adminClient, "doc_staging", `signup/${normalizedUserId}`),
  ]);

  for (const p of [...prefixScans[0], ...prefixScans[1]]) {
    userFilesSet.add(p);
  }
  for (const p of [...prefixScans[2], ...prefixScans[3]]) {
    docStagingSet.add(p);
  }

  const [removedUserFiles, removedStagingFiles] = await Promise.all([
    removePathsInChunks(adminClient, "user_files", userFilesSet, errors),
    removePathsInChunks(adminClient, "doc_staging", docStagingSet, errors),
  ]);

  // Defense-in-depth auth anonymization/ban fallback when SQL did not run
  if (!authAlreadyAnonymized && adminClient.auth?.admin?.updateUserById) {
    try {
      const randomPassword = crypto.randomBytes(36).toString("base64url");
      const { error: authErr } = await adminClient.auth.admin.updateUserById(normalizedUserId, {
        email: `deleted+${normalizedUserId}@anonymized.local`,
        password: randomPassword,
        email_confirm: false,
        phone_confirm: false,
        ban_duration: "876000h",
        user_metadata: {},
        app_metadata: { account_deleted: true },
      });
      if (authErr) {
        errors.push(`auth: ${authErr.message || "Auth anonymization fallback failed"}`);
      }
    } catch (authCatch) {
      errors.push(`auth: ${authCatch instanceof Error ? authCatch.message : String(authCatch)}`);
    }
  }

  // Mark pending deletion.execute outbox rows processed for this user / request
  try {
    const nowIso = new Date().toISOString();
    if (requestId && UUID_REGEX.test(requestId)) {
      await adminClient
        .from("approval_outbox")
        .update({ processed_at: nowIso })
        .eq("topic", "deletion.execute")
        .eq("request_id", requestId)
        .is("processed_at", null);
    }

    const { data: pendingOutbox } = await adminClient
      .from("approval_outbox")
      .select("id, request_id, payload")
      .eq("topic", "deletion.execute")
      .is("processed_at", null);

    for (const item of pendingOutbox || []) {
      const itemUserId = item?.payload?.user_id;
      if (itemUserId === normalizedUserId || (requestId && item?.request_id === requestId)) {
        await adminClient
          .from("approval_outbox")
          .update({ processed_at: nowIso })
          .eq("id", item.id);
      }
    }
  } catch {
    // Non-blocking outbox cleanup
  }

  return {
    success: errors.length === 0,
    removedUserFiles,
    removedStagingFiles,
    errors,
  };
}
