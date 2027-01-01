"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getCurrentUserOrNull } from "@/lib/dal";
import { logAudit } from "@/lib/audit";
import { TAGS } from "@/lib/cache/tags";
import { getPendingAccountDeletionForUser } from "@/lib/data/account-deletion";
import { submitToApprovalEngineSafely } from "@/lib/server/approval-engine-bridge";
import { purgeUserStorageAndAuth } from "@/lib/server/account-deletion-purge";
import type {
  AccountDeletionRequest,
  AccountDeletionSource,
  AccountDeletionStatus,
  User,
} from "@reachinternational/types";

export interface AccountDeletionResult {
  success: boolean;
  message?: string;
  error?: string;
  requestId?: string;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isValidUuid(id?: string | null): boolean {
  if (!id || typeof id !== "string") return false;
  return UUID_REGEX.test(id.trim());
}

async function resolveNonPendingDeletionError(
  adminClient: ReturnType<typeof createSupabaseAdminClient>,
  requestId: string,
  userId: string | null | undefined,
  actionLabel: "approve" | "reject" | "cancel"
): Promise<string> {
  let directQuery = adminClient
    .from("account_deletion_requests")
    .select("status")
    .eq("id", requestId);
  if (userId) directQuery = directQuery.eq("user_id", userId);
  const { data: directRow } = await directQuery.maybeSingle();

  let currentStatus = directRow?.status as string | undefined;
  if (!currentStatus) {
    let fallbackQuery = adminClient
      .from("profile_change_requests")
      .select("status")
      .eq("id", requestId);
    if (userId) fallbackQuery = fallbackQuery.eq("user_id", userId);
    const { data: fallbackRow } = await fallbackQuery.maybeSingle();
    currentStatus = fallbackRow?.status as string | undefined;
  }

  if (currentStatus && currentStatus !== "pending") {
    return `Cannot ${actionLabel} an account deletion request that is already ${currentStatus}.`;
  }
  return "Pending account deletion request not found.";
}

async function syncDeletionWithApprovalEngine(params: {
  adminClient: ReturnType<typeof createSupabaseAdminClient>;
  actorId: string;
  requestId: string;
  targetUserId?: string | null;
  decision: "approve" | "reject" | "cancel";
  note?: string;
}): Promise<void> {
  const { adminClient, actorId, requestId, targetUserId, decision, note } = params;
  const subjectIds = Array.from(
    new Set([targetUserId, requestId].filter((id): id is string => Boolean(id)))
  );
  if (subjectIds.length === 0) return;

  try {
    const { data: engineRows } = await adminClient
      .from("approval_requests")
      .select("id, version")
      .eq("type_key", "account_deletion")
      .eq("status", "pending")
      .in("subject_id", subjectIds);

    for (const engineReq of engineRows || []) {
      if (decision === "cancel") {
        const { error: cancelRpcErr } = await adminClient.rpc("approval_cancel", {
          p_request_id: engineReq.id,
          p_note: note || "Cancelled by requester.",
        });
        if (cancelRpcErr) {
          await adminClient
            .from("approval_requests")
            .update({
              status: "cancelled",
              decided_by: actorId,
              decided_at: new Date().toISOString(),
              decision_note: note || "Cancelled by requester.",
              updated_at: new Date().toISOString(),
            })
            .eq("id", engineReq.id)
            .eq("status", "pending");
        }
      } else {
        await adminClient.rpc("approval_decide", {
          p_request_id: engineReq.id,
          p_decision: decision,
          p_note: note,
          p_actor_id: actorId,
          p_expected_version: engineReq.version,
        });
      }
    }
  } catch {
    // Non-blocking approval engine sync
  }
}

/**
 * Submit an Account Deletion Request
 * Callable by authenticated users (in-app web or mobile) or unauthenticated users via the public web portal.
 */
export async function submitAccountDeletionRequestAction(payload: {
  email: string;
  reason?: string;
  fullName?: string;
  source?: AccountDeletionSource;
}): Promise<AccountDeletionResult> {
  try {
    const rawEmail = payload.email?.trim().toLowerCase();
    const SAFE_EMAIL_REGEX = /^[^\s@,"'()\\]+@[^\s@,"'()\\]+\.[^\s@,"'()\\]+$/;
    if (!rawEmail || rawEmail.length > 254 || !SAFE_EMAIL_REGEX.test(rawEmail)) {
      return { success: false, error: "Please provide a valid registered email address." };
    }

    const source: AccountDeletionSource = payload.source || "public_web";
    const reason = payload.reason?.trim() || "User requested account de-provisioning.";

    const adminClient = createSupabaseAdminClient();
    const currentUser = await getCurrentUserOrNull();

    // Resolve user account matching the email
    let matchedUser: Partial<User> | null = currentUser?.email?.toLowerCase() === rawEmail ? currentUser : null;

    if (!matchedUser) {
      const { data: userRow } = await adminClient
        .from("users")
        .select("id, full_name, email, role, phone")
        .eq("email", rawEmail)
        .maybeSingle();

      if (userRow) {
        matchedUser = userRow;
      }
    }

    const userId = matchedUser?.id || currentUser?.id || null;
    const fullName = matchedUser?.full_name || payload.fullName?.trim() || currentUser?.full_name || null;
    const role = matchedUser?.role || currentUser?.role || null;
    const phone = matchedUser?.phone || currentUser?.phone || null;

    // Server-side enforcement: Super Admin accounts cannot be deleted
    if (role === "super_admin" || currentUser?.role === "super_admin") {
      return { success: false, error: "Super Administrator accounts cannot be deleted." };
    }

    // Deduplication check: Parameterized equality checks (avoids raw PostgREST .or() string interpolation)
    const [{ data: existingByEmail }, { data: existingByUser }] = await Promise.all([
      adminClient
        .from("account_deletion_requests")
        .select("id")
        .ilike("email", rawEmail)
        .eq("status", "pending")
        .limit(1)
        .maybeSingle(),
      userId
        ? adminClient
            .from("account_deletion_requests")
            .select("id")
            .eq("user_id", userId)
            .eq("status", "pending")
            .limit(1)
            .maybeSingle()
        : Promise.resolve({ data: null }),
    ]);
    const existingPendingDirect = existingByEmail || existingByUser;

    if (existingPendingDirect) {
      return {
        success: true,
        requestId: existingPendingDirect.id,
        message: "Your account deletion request has already been registered and is pending compliance review.",
      };
    }

    // Dual-path resilience:
    // Path A: Try inserting into public.account_deletion_requests
    const { data: insertedRequest, error: insertErr } = await adminClient
      .from("account_deletion_requests")
      .insert({
        user_id: userId,
        email: rawEmail,
        full_name: fullName,
        phone,
        role,
        reason,
        source,
        status: "pending" as AccountDeletionStatus,
      })
      .select("id")
      .maybeSingle();

    let requestId = insertedRequest?.id;

    // Path B: Fallback to public.profile_change_requests if account_deletion_requests does not exist in schema cache
    if (insertErr) {
      const isMissingTable =
        insertErr.code === "PGRST205" ||
        insertErr.message?.includes("account_deletion_requests");

      if (isMissingTable && userId) {
        // Store in profile_change_requests with structured payload
        const { data: pReq, error: pErr } = await adminClient
          .from("profile_change_requests")
          .insert({
            user_id: userId,
            requester_role: role || "operator",
            current_data: { email: rawEmail },
            requested_data: {
              type: "account_deletion",
              email: rawEmail,
              full_name: fullName,
              phone,
              role,
              reason,
              source,
              requested_at: new Date().toISOString(),
            },
            target_approver_role: "admin",
            status: "pending",
          })
          .select("id")
          .maybeSingle();

        if (pErr) {
          console.error("[AccountDeletion] Fallback insert error:", pErr);
          return {
            success: false,
            error: "Failed to record deletion request. Please contact support at info@reachinternational.co.in",
          };
        }
        requestId = pReq?.id;
      } else {
        console.error("[AccountDeletion] Direct insert error:", insertErr);
        return {
          success: false,
          error: insertErr.message || "Failed to submit account deletion request. Please try again.",
        };
      }
    }

    // Structured Audit Logging
    try {
      await logAudit({
        action: "user.account_deletion_requested",
        entity_type: "account_deletion_request",
        entity_id: requestId || rawEmail,
        user_id: userId || undefined,
        actor_name: fullName || rawEmail,
        actor_role: role || "client",
        metadata: {
          email: rawEmail,
          source,
          reason,
        },
      });
    } catch (auditErr) {
      console.warn("[AccountDeletion] Non-blocking audit log warning:", auditErr);
    }

    // Submit to Centralized Approval Engine
    if (userId) {
      await submitToApprovalEngineSafely({
        type_key: "account_deletion",
        subject_type: "user",
        subject_id: userId,
        subject_label: `${fullName || "User"} (${rawEmail})`,
        requested_by: userId,
        summary: `Account deletion request for ${fullName || rawEmail}`,
        payload: {
          user_id: userId,
          email: rawEmail,
          full_name: fullName,
          role,
          reason,
          source,
        },
      });
    }

    try {
      revalidateTag(TAGS.users, { expire: 0 });
      revalidateTag(TAGS.dashboard, { expire: 0 });
      revalidatePath("/users");
      revalidatePath("/delete-account");
      revalidatePath("/account-deletion-guide");
      revalidatePath("/account-deletion");
    } catch {}

    return {
      success: true,
      requestId,
      message:
        "Your account deletion request has been registered. Our compliance desk will process it within 14 business days.",
    };
  } catch (err: any) {
    console.error("[AccountDeletion] Unexpected error in submitAccountDeletionRequestAction:", err);
    return {
      success: false,
      error: err?.message || "An unexpected error occurred while processing your deletion request.",
    };
  }
}

/**
 * Fetch all pending Account Deletion Requests (Admin / Management)
 */
export async function getAccountDeletionRequestsAction(): Promise<AccountDeletionRequest[]> {
  try {
    const currentUser = await getCurrentUserOrNull();
    if (!currentUser || (currentUser.role !== "admin" && currentUser.role !== "super_admin")) {
      return [];
    }

    const adminClient = createSupabaseAdminClient();
    const requests: AccountDeletionRequest[] = [];

    // 1. Try querying dedicated account_deletion_requests table
    const { data: directData, error: directErr } = await adminClient
      .from("account_deletion_requests")
      .select(`
        id,
        user_id,
        email,
        full_name,
        phone,
        role,
        reason,
        source,
        status,
        admin_notes,
        reviewed_by,
        reviewed_at,
        created_at,
        updated_at,
        user:users!account_deletion_requests_user_id_fkey(id, full_name, email, role, phone)
      `)
      .order("created_at", { ascending: false })
      .limit(200);

    if (!directErr && directData) {
      for (const item of directData) {
        requests.push({
          id: item.id,
          user_id: item.user_id,
          email: item.email,
          full_name: item.full_name || (item.user as any)?.full_name,
          phone: item.phone || (item.user as any)?.phone,
          role: item.role || (item.user as any)?.role,
          reason: item.reason,
          source: (item.source as AccountDeletionSource) || "web",
          status: (item.status as AccountDeletionStatus) || "pending",
          admin_notes: item.admin_notes,
          reviewed_by: item.reviewed_by,
          reviewed_at: item.reviewed_at,
          created_at: item.created_at,
          updated_at: item.updated_at,
          user: item.user as any,
        });
      }
    }

    // 2. Also check profile_change_requests for fallback deletion requests
    const { data: fallbackData } = await adminClient
      .from("profile_change_requests")
      .select(`
        id,
        user_id,
        requester_role,
        requested_data,
        status,
        reviewed_by,
        reviewed_at,
        rejection_reason,
        created_at,
        updated_at,
        user:users!profile_change_requests_user_id_fkey(id, full_name, email, role, phone)
      `)
      .contains("requested_data", { type: "account_deletion" })
      .order("created_at", { ascending: false })
      .limit(200);

    if (fallbackData) {
      for (const fItem of fallbackData) {
        const reqData = fItem.requested_data as Record<string, any>;
        if (reqData && reqData.type === "account_deletion") {
          // Avoid duplicate if already present
          if (!requests.some((r) => r.id === fItem.id)) {
            const u = fItem.user as any;
            requests.push({
              id: fItem.id,
              user_id: fItem.user_id,
              email: reqData.email || u?.email || "Unknown",
              full_name: reqData.full_name || u?.full_name,
              phone: reqData.phone || u?.phone,
              role: reqData.role || fItem.requester_role || u?.role,
              reason: reqData.reason || "Account deletion requested",
              source: (reqData.source as AccountDeletionSource) || "web",
              status: (fItem.status as AccountDeletionStatus) || "pending",
              admin_notes: fItem.rejection_reason,
              reviewed_by: fItem.reviewed_by,
              reviewed_at: fItem.reviewed_at,
              created_at: fItem.created_at,
              updated_at: fItem.updated_at,
              user: u,
            });
          }
        }
      }
    }

    // Sort newest first
    return requests.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  } catch (err) {
    console.error("[AccountDeletion] Error fetching account deletion requests:", err);
    return [];
  }
}

/**
 * Approve Account Deletion Request (Admin Action)
 * Marks user inactive in database, clears sensitive KYC records, updates request status to 'approved', and writes audit log.
 */
export async function approveAccountDeletionRequestAction(
  requestId: string,
  userId?: string | null,
  adminNotes?: string
): Promise<AccountDeletionResult> {
  try {
    const currentUser = await getCurrentUserOrNull();
    if (!currentUser || (currentUser.role !== "admin" && currentUser.role !== "super_admin")) {
      return { success: false, error: "Only administrators can authorize account deletions." };
    }

    const adminClient = createSupabaseAdminClient();
    const now = new Date().toISOString();

    // Resolve target userId and admin notes flexibly
    let effectiveUserId: string | null = null;
    let finalAdminNotes: string = "Approved by administrator. Account de-provisioned.";

    if (userId) {
      if (isValidUuid(userId)) {
        effectiveUserId = userId;
        if (adminNotes && adminNotes.trim()) {
          finalAdminNotes = adminNotes.trim();
        }
      } else {
        finalAdminNotes = userId.trim();
      }
    } else if (adminNotes && adminNotes.trim()) {
      finalAdminNotes = adminNotes.trim();
    }

    if (!effectiveUserId) {
      const { data: reqRow } = await adminClient
        .from("account_deletion_requests")
        .select("user_id, email")
        .eq("id", requestId)
        .maybeSingle();

      if (reqRow?.user_id) {
        effectiveUserId = reqRow.user_id;
      } else if (reqRow?.email) {
        const { data: userByEmail } = await adminClient
          .from("users")
          .select("id")
          .ilike("email", reqRow.email)
          .maybeSingle();
        effectiveUserId = userByEmail?.id || null;
      }
    }

    if (!isValidUuid(requestId)) {
      return { success: false, error: "Invalid deletion request identifier." };
    }

    // 1. Try updating pending direct account_deletion_requests
    const { data: directUpdatedRows, error: directErr } = await adminClient
      .from("account_deletion_requests")
      .update({
        status: "approved",
        admin_notes: finalAdminNotes,
        reviewed_by: currentUser.id,
        reviewed_at: now,
        updated_at: now,
      })
      .eq("id", requestId)
      .eq("status", "pending")
      .select("id, user_id, email");

    if (directErr) {
      return { success: false, error: directErr.message || "Failed to approve deletion request." };
    }

    // 2. Also try updating pending fallback profile_change_requests if relevant
    const { data: fallbackUpdatedRows, error: fallbackErr } = await adminClient
      .from("profile_change_requests")
      .update({
        status: "approved",
        reviewed_by: currentUser.id,
        reviewed_at: now,
        updated_at: now,
      })
      .eq("id", requestId)
      .eq("status", "pending")
      .select("id, user_id");

    if (fallbackErr) {
      return { success: false, error: fallbackErr.message || "Failed to approve deletion request." };
    }

    const totalUpdated = (directUpdatedRows?.length ?? 0) + (fallbackUpdatedRows?.length ?? 0);
    if (totalUpdated === 0) {
      const errorMsg = await resolveNonPendingDeletionError(adminClient, requestId, null, "approve");
      return { success: false, error: errorMsg };
    }

    if (!effectiveUserId) {
      effectiveUserId =
        (directUpdatedRows?.[0]?.user_id as string | undefined) ||
        (fallbackUpdatedRows?.[0]?.user_id as string | undefined) ||
        null;
    }

    // 3. Unified anonymization, auth revocation, and KYC storage purge
    let anonResult: Record<string, any> | null = null;
    if (effectiveUserId) {
      const { data: rpcData, error: rpcErr } = await adminClient.rpc(
        "anonymize_and_deactivate_user_atomic",
        {
          p_target_user_id: effectiveUserId,
          p_actor_id: currentUser.id,
          p_reason: finalAdminNotes,
        }
      );

      if (rpcErr) {
        console.warn("[AccountDeletion] Anonymization RPC note:", rpcErr);
      } else if (rpcData && typeof rpcData === "object") {
        anonResult = rpcData as Record<string, any>;
      }

      if (!anonResult?.anonymized && anonResult?.action !== "anonymized") {
        const { error: userUpdateErr } = await adminClient
          .from("users")
          .update({
            status: "inactive",
            full_name: "Deleted User",
            email: `deleted+${effectiveUserId}@anonymized.local`,
            phone: null,
            phone_normalized: null,
            street: null,
            city: "Redacted",
            district: "Redacted",
            state: "Redacted",
            state_id: null,
            aadhaar_number: null,
            license_number: null,
            bank_account_number: null,
            bank_ifsc_code: null,
            supervisor_id: null,
            complete_profile: false,
            updated_at: now,
          })
          .eq("id", effectiveUserId);

        if (userUpdateErr) {
          console.warn("[AccountDeletion] Note updating user status:", userUpdateErr);
        }
      }

      await purgeUserStorageAndAuth({
        adminClient,
        userId: effectiveUserId,
        requestId,
        storagePaths: anonResult?.storage_paths ?? null,
        authAlreadyAnonymized: Boolean(anonResult?.auth_anonymized),
      });
    } else {
      await adminClient
        .from("account_deletion_requests")
        .update({
          email: `deleted+${requestId}@anonymized.local`,
          full_name: "Deleted User",
          phone: null,
          reason: "Redacted upon account deletion",
          updated_at: now,
        })
        .eq("id", requestId);
    }

    // Structured Audit Log (PII-free)
    try {
      await logAudit({
        action: "user.account_deleted",
        entity_type: "account_deletion_request",
        entity_id: requestId,
        user_id: effectiveUserId || undefined,
        actor_name: currentUser.full_name || "Administrator",
        actor_role: currentUser.role,
        metadata: {
          requestId,
          userId: effectiveUserId,
          piiRedacted: true,
          deactivatedAt: now,
        },
      });
    } catch (auditErr) {
      console.warn("[AccountDeletion] Non-blocking audit log warning:", auditErr);
    }

    try {
      revalidateTag(TAGS.users, { expire: 0 });
      revalidateTag(TAGS.dashboard, { expire: 0 });
      revalidatePath("/users");
    } catch {}

    await syncDeletionWithApprovalEngine({
      adminClient,
      actorId: currentUser.id,
      requestId,
      targetUserId: effectiveUserId,
      decision: "approve",
      note: finalAdminNotes,
    });

    return {
      success: true,
      message: "Account deletion request approved. The user account has been de-provisioned.",
    };
  } catch (err: any) {
    console.error("[AccountDeletion] Error approving deletion request:", err);
    return {
      success: false,
      error: err?.message || "Failed to approve account deletion request.",
    };
  }
}

/**
 * Reject Account Deletion Request (Admin Action)
 */
export async function rejectAccountDeletionRequestAction(
  requestId: string,
  adminNotes?: string
): Promise<AccountDeletionResult> {
  try {
    const currentUser = await getCurrentUserOrNull();
    if (!currentUser || (currentUser.role !== "admin" && currentUser.role !== "super_admin")) {
      return { success: false, error: "Only administrators can reject account deletions." };
    }

    if (!isValidUuid(requestId)) {
      return { success: false, error: "Invalid deletion request identifier." };
    }

    const adminClient = createSupabaseAdminClient();
    const now = new Date().toISOString();
    const rejectionNotes = adminNotes || "Request declined by administrator.";

    // 1. Transition only pending direct rows
    const { data: directUpdatedRows, error: directErr } = await adminClient
      .from("account_deletion_requests")
      .update({
        status: "rejected",
        admin_notes: rejectionNotes,
        reviewed_by: currentUser.id,
        reviewed_at: now,
        updated_at: now,
      })
      .eq("id", requestId)
      .eq("status", "pending")
      .select("id, user_id");

    if (directErr) {
      return { success: false, error: directErr.message || "Failed to reject deletion request." };
    }

    // 2. Transition only pending fallback rows
    const { data: fallbackUpdatedRows, error: fallbackErr } = await adminClient
      .from("profile_change_requests")
      .update({
        status: "rejected",
        rejection_reason: rejectionNotes,
        reviewed_by: currentUser.id,
        reviewed_at: now,
        updated_at: now,
      })
      .eq("id", requestId)
      .eq("status", "pending")
      .select("id, user_id");

    if (fallbackErr) {
      return { success: false, error: fallbackErr.message || "Failed to reject deletion request." };
    }

    const totalUpdated = (directUpdatedRows?.length ?? 0) + (fallbackUpdatedRows?.length ?? 0);
    if (totalUpdated === 0) {
      const errorMsg = await resolveNonPendingDeletionError(adminClient, requestId, null, "reject");
      return { success: false, error: errorMsg };
    }

    const targetUserId =
      (directUpdatedRows?.[0]?.user_id as string | undefined) ||
      (fallbackUpdatedRows?.[0]?.user_id as string | undefined) ||
      null;

    try {
      await logAudit({
        action: "user.account_deletion_rejected",
        entity_type: "account_deletion_request",
        entity_id: requestId,
        actor_name: currentUser.full_name || currentUser.email,
        actor_role: currentUser.role,
        metadata: {
          requestId,
          adminNotes: rejectionNotes,
        },
      });
    } catch {}

    try {
      revalidateTag(TAGS.users, { expire: 0 });
      revalidateTag(TAGS.dashboard, { expire: 0 });
      revalidatePath("/users");
    } catch {}

    await syncDeletionWithApprovalEngine({
      adminClient,
      actorId: currentUser.id,
      requestId,
      targetUserId,
      decision: "reject",
      note: rejectionNotes,
    });

    return {
      success: true,
      message: "Account deletion request has been rejected.",
    };
  } catch (err: any) {
    console.error("[AccountDeletion] Error rejecting deletion request:", err);
    return {
      success: false,
      error: err?.message || "Failed to reject deletion request.",
    };
  }
}

/**
 * Get user's own pending deletion request (if any)
 */
export async function getMyPendingAccountDeletionRequestAction(): Promise<AccountDeletionRequest | null> {
  try {
    const currentUser = await getCurrentUserOrNull();
    if (!currentUser?.id) return null;
    return await getPendingAccountDeletionForUser(currentUser);
  } catch {
    return null;
  }
}

/**
 * Cancel user's own pending deletion request
 */
export async function cancelMyAccountDeletionRequestAction(
  requestId: string
): Promise<AccountDeletionResult> {
  try {
    const currentUser = await getCurrentUserOrNull();
    if (!currentUser?.id) {
      return { success: false, error: "You must be signed in to cancel a deletion request." };
    }

    if (!isValidUuid(requestId)) {
      return { success: false, error: "Invalid deletion request identifier." };
    }

    const adminClient = createSupabaseAdminClient();
    const now = new Date().toISOString();

    const { data: directCancelledRows, error: directErr } = await adminClient
      .from("account_deletion_requests")
      .update({
        status: "cancelled",
        updated_at: now,
      })
      .eq("id", requestId)
      .eq("user_id", currentUser.id)
      .eq("status", "pending")
      .select("id");

    if (directErr) {
      return { success: false, error: directErr.message || "Failed to cancel deletion request." };
    }

    const { data: fallbackCancelledRows, error: fallbackErr } = await adminClient
      .from("profile_change_requests")
      .update({
        status: "cancelled",
        updated_at: now,
      })
      .eq("id", requestId)
      .eq("user_id", currentUser.id)
      .eq("status", "pending")
      .select("id");

    if (fallbackErr) {
      return { success: false, error: fallbackErr.message || "Failed to cancel deletion request." };
    }

    const totalCancelled = (directCancelledRows?.length ?? 0) + (fallbackCancelledRows?.length ?? 0);
    if (totalCancelled === 0) {
      const errorMsg = await resolveNonPendingDeletionError(
        adminClient,
        requestId,
        currentUser.id,
        "cancel"
      );
      return { success: false, error: errorMsg };
    }

    await syncDeletionWithApprovalEngine({
      adminClient,
      actorId: currentUser.id,
      requestId,
      targetUserId: currentUser.id,
      decision: "cancel",
      note: "Cancelled by requester.",
    });

    try {
      revalidateTag(TAGS.users, { expire: 0 });
      revalidateTag(TAGS.dashboard, { expire: 0 });
      revalidatePath("/users");
      revalidatePath("/delete-account");
      revalidatePath("/account-deletion-guide");
      revalidatePath("/account-deletion");
    } catch {}

    return {
      success: true,
      message: "Your account deletion request has been cancelled.",
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Failed to cancel deletion request.",
    };
  }
}
