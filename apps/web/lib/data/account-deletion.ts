import "server-only";

import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { AccountDeletionRequest, User } from "@reachinternational/types";

/**
 * Pure server-side lookup of a user's active pending account deletion request.
 * Shared by `/delete-account` SSR rendering and `getMyPendingAccountDeletionRequestAction`.
 */
export async function getPendingAccountDeletionForUser(
  user: Pick<User, "id" | "email" | "full_name" | "role">
): Promise<AccountDeletionRequest | null> {
  try {
    if (!user?.id) return null;
    const adminClient = createSupabaseAdminClient();

    const { data: directReq } = await adminClient
      .from("account_deletion_requests")
      .select(
        "id, user_id, email, full_name, phone, role, reason, source, status, admin_notes, reviewed_by, reviewed_at, created_at, updated_at"
      )
      .eq("user_id", user.id)
      .eq("status", "pending")
      .maybeSingle();

    if (directReq) {
      return directReq as AccountDeletionRequest;
    }

    const { data: fallbackReq } = await adminClient
      .from("profile_change_requests")
      .select("id, user_id, requested_data, status, created_at, updated_at")
      .eq("user_id", user.id)
      .eq("status", "pending")
      .contains("requested_data", { type: "account_deletion" })
      .maybeSingle();

    if (fallbackReq && (fallbackReq.requested_data as Record<string, unknown> | null)?.type === "account_deletion") {
      const rd = fallbackReq.requested_data as Record<string, unknown>;
      return {
        id: fallbackReq.id,
        user_id: fallbackReq.user_id,
        email: (typeof rd.email === "string" && rd.email) || user.email || "",
        full_name: (typeof rd.full_name === "string" && rd.full_name) || user.full_name || "",
        role: user.role,
        reason: typeof rd.reason === "string" ? rd.reason : undefined,
        source: (typeof rd.source === "string" ? rd.source : "web") as AccountDeletionRequest["source"],
        status: "pending",
        created_at: fallbackReq.created_at,
        updated_at: fallbackReq.updated_at,
      };
    }

    return null;
  } catch {
    return null;
  }
}
