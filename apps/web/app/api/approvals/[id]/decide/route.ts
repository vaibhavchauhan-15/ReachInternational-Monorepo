import { NextRequest, NextResponse } from "next/server";
import { decideApprovalAction } from "@/app/actions/approvals";
import {
  authenticateApprovalsRequest,
  NO_CACHE_HEADERS,
} from "@/lib/server/approvals-auth";
import { isValidUuid, safeApiErrorResponse } from "@/lib/security/http";

export const dynamic = "force-dynamic";

/**
 * POST /api/approvals/[id]/decide
 * Approve or Reject an approval request.
 * Strictly restricted to admin users (super_admin, admin).
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authenticateApprovalsRequest(req);
    if (!auth.user) {
      return NextResponse.json(
        { error: auth.error || "Unauthorized" },
        { status: auth.status, headers: NO_CACHE_HEADERS }
      );
    }

    if (!auth.user.isAdmin) {
      return NextResponse.json(
        { error: "Forbidden: Only admin users can decide approval requests." },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    const { id } = await params;
    if (!isValidUuid(id)) {
      return NextResponse.json(
        { error: "Invalid approval request identifier." },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { error: "Invalid JSON request body." },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }
    // ⚡ Pass pre-authenticated user — eliminates double auth (saves ~200-400ms)
    const result = await decideApprovalAction(
      { ...body, request_id: id },
      { id: auth.user.id, role: auth.user.role }
    );

    if (!result.success) {
      const status = result.isVersionConflict || result.isAlreadyDecided ? 409 : 400;
      return NextResponse.json(
        {
          error: result.error,
          isVersionConflict: result.isVersionConflict,
          isAlreadyDecided: result.isAlreadyDecided,
        },
        { status, headers: NO_CACHE_HEADERS }
      );
    }

    return NextResponse.json(result.data, { headers: NO_CACHE_HEADERS });
  } catch (err: unknown) {
    return safeApiErrorResponse("POST /api/approvals/[id]/decide", err, "Failed to record decision.");
  }
}
