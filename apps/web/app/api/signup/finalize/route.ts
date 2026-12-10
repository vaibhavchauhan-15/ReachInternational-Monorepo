import { NextRequest, NextResponse } from "next/server";
import { verifyUploadSessionToken } from "@/lib/security/upload-session";
import { finalizeStagedSignupDocuments } from "@/lib/server/finalize-signup-documents";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { submitToApprovalEngineSafely } from "@/lib/server/approval-engine-bridge";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_UNAUTH_FINALIZE_AGE_MS = 15 * 60 * 1000; // 15 minutes

export async function POST(req: NextRequest) {
  try {
    const adminSupabase = createSupabaseAdminClient();
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
    }

    const { session, userId } = body as { session?: string; userId?: string };

    if (!session || typeof session !== "string") {
      return NextResponse.json({ error: "Session token is required" }, { status: 400 });
    }

    if (!userId || typeof userId !== "string" || !UUID_REGEX.test(userId.trim())) {
      return NextResponse.json({ error: "Valid User ID is required" }, { status: 400 });
    }

    // Verify session token authenticity and expiry
    const verification = verifyUploadSessionToken(session);
    if (!verification.valid) {
      return NextResponse.json(
        { error: verification.error || "Invalid or expired upload session" },
        { status: 403 }
      );
    }

    // Check if caller holds an authenticated cookie session for this userId
    let isAuthenticatedOwner = false;
    try {
      const serverSupabase = await createSupabaseServerClient();
      const { data: sessData } = await serverSupabase.auth.getUser();
      if (sessData?.user?.id === userId) {
        isAuthenticatedOwner = true;
      }
    } catch {
      // Unauthenticated immediate post-signup flow
    }

    // Verify user exists with resilient retry (trigger may take a moment to commit)
    let userRow: any = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      const { data, error } = await adminSupabase
        .from("users")
        .select("id, full_name, email, phone, role, status, created_at, supervisor_id, street, city, district, state, machine_category")
        .eq("id", userId)
        .maybeSingle();

      if (data && !error) {
        userRow = { ...data, address: data.street };
        break;
      }
      if (attempt < 4) {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }

    if (!userRow) {
      // Fallback: check auth user metadata directly if public.users is delayed
      const { data: authUser } = await adminSupabase.auth.admin.getUserById(userId);
      if (authUser?.user) {
        const meta = authUser.user.user_metadata || {};
        userRow = {
          id: userId,
          full_name: meta.full_name || authUser.user.email,
          email: authUser.user.email,
          phone: meta.phone,
          role: meta.role || "operator",
          status: "pending",
          created_at: authUser.user.created_at,
          supervisor_id: meta.supervisor_id || null,
          address: meta.street || meta.address || null,
          city: meta.city || null,
          district: meta.district || null,
          state: meta.state || null,
          machine_category: meta.machine_category || null,
        };
      }
    }

    if (!userRow) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    // SECURITY: Prevent unauthenticated callers from attaching documents or triggering approvals on arbitrary existing/active accounts
    if (!isAuthenticatedOwner) {
      const createdAtMs = userRow.created_at ? new Date(userRow.created_at).getTime() : 0;
      const isFreshPending =
        userRow.status === "pending" &&
        createdAtMs > 0 &&
        Date.now() - createdAtMs <= MAX_UNAUTH_FINALIZE_AGE_MS;

      if (!isFreshPending) {
        return NextResponse.json(
          { error: "Forbidden: signup finalization window expired or account already active" },
          { status: 403 }
        );
      }
    }

    // Move staging documents to canonical user_files
    const result = await finalizeStagedSignupDocuments({
      userId,
      stagingUuid: verification.uuid,
    });

    if (!result.success) {
      return NextResponse.json(
        { error: result.error || "Failed to finalize staged documents" },
        { status: 500 }
      );
    }

    // Submit registration approval and document verification requests concurrently
    const approvalTasks: Promise<unknown>[] = [
      submitToApprovalEngineSafely({
        type_key: "registration",
        subject_type: "user",
        subject_id: userId,
        subject_label: `${userRow.full_name || "User"} (${userRow.role})`,
        requested_by: userId,
        summary: `New registration: ${userRow.full_name || "User"} (${userRow.role})`,
        payload: {
          user_id: userId,
          full_name: userRow.full_name,
          email: userRow.email,
          phone: userRow.phone,
          role: userRow.role,
          supervisor_id: userRow.supervisor_id,
          address: userRow.address,
          city: userRow.city,
          district: userRow.district,
          state: userRow.state,
          machine_category: userRow.machine_category,
        },
      }),
    ];

    if (result.documents && result.documents.length > 0) {
      for (const doc of result.documents) {
        approvalTasks.push(
          submitToApprovalEngineSafely({
            type_key: "document_verify",
            subject_type: "document",
            subject_id: doc.id,
            subject_label: `${doc.docType.toUpperCase()} - ${userRow.full_name || "User"}`,
            requested_by: userId,
            summary: `Initial verification for ${doc.docType} (${userRow.full_name || "User"})`,
            payload: {
              document_id: doc.id,
              user_id: userId,
              document_type_code: doc.docType,
              storage_path: doc.mainPath,
              thumb_path: doc.thumbPath,
              size_bytes: doc.sizeBytes,
            },
          })
        );
      }
    }

    await Promise.allSettled(approvalTasks);

    return NextResponse.json({
      success: true,
      finalizedCount: result.finalizedCount,
      documents: result.documents,
    });
  } catch (err: unknown) {
    console.error("[API:signup:finalize] Fatal error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
