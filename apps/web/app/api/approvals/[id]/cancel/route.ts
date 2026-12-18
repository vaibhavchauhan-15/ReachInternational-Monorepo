import { NextRequest, NextResponse } from "next/server";
import { cancelApprovalAction } from "@/app/actions/approvals";
import {
  authenticateApprovalsRequest,
  NO_CACHE_HEADERS,
} from "@/lib/server/approvals-auth";
import { isValidUuid, safeApiErrorResponse } from "@/lib/security/http";

export const dynamic = "force-dynamic";

/**
 * POST /api/approvals/[id]/cancel
 * Cancel an open approval request (requester or admin).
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

    const { id } = await params;
    if (!isValidUuid(id)) {
      return NextResponse.json(
        { error: "Invalid approval request identifier." },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const result = await cancelApprovalAction({
      ...body,
      request_id: id,
    });

    if (!result.success) {
      return NextResponse.json({ error: result.error }, { status: 400, headers: NO_CACHE_HEADERS });
    }

    return NextResponse.json(result.data, { headers: NO_CACHE_HEADERS });
  } catch (err: unknown) {
    return safeApiErrorResponse("POST /api/approvals/[id]/cancel", err, "Failed to cancel approval request.");
  }
}
