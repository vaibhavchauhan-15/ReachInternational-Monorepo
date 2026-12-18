import { NextRequest, NextResponse } from "next/server";
import { getApprovalsListDAL } from "@/lib/dal/approvals";
import { submitApprovalAction } from "@/app/actions/approvals";
import { ApprovalListQuerySchema } from "@reachinternational/validation";
import {
  authenticateApprovalsRequest,
  NO_CACHE_HEADERS,
} from "@/lib/server/approvals-auth";
import { safeApiErrorResponse } from "@/lib/security/http";

export const dynamic = "force-dynamic";

/**
 * GET /api/approvals
 * Keyset-paginated approvals queue.
 * Strictly restricted to admin users (super_admin, admin).
 */
export async function GET(req: NextRequest) {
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
        { error: "Forbidden: Approvals queue is restricted to admin users." },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    const { searchParams } = new URL(req.url);
    const queryObj: Record<string, any> = {};
    if (searchParams.get("status")) queryObj.status = searchParams.get("status");
    if (searchParams.get("type_key")) queryObj.type_key = searchParams.get("type_key");
    if (searchParams.get("cursor_created_at")) queryObj.cursor_created_at = searchParams.get("cursor_created_at");
    if (searchParams.get("cursor_id")) queryObj.cursor_id = searchParams.get("cursor_id");
    if (searchParams.get("limit")) queryObj.limit = parseInt(searchParams.get("limit")!, 10);

    const parsed = ApprovalListQuerySchema.safeParse(queryObj);
    if (!parsed.success) {
      // Deny by default: never silently fall back to page 1 for a malformed cursor.
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid pagination query parameters." },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }
    const params = parsed.data;

    const { data, next_cursor, has_more, pending_total, error } = await getApprovalsListDAL(params, {
      id: auth.user.id,
      role: auth.user.role,
    });

    if (error) {
      return NextResponse.json({ error }, { status: 400, headers: NO_CACHE_HEADERS });
    }

    return NextResponse.json(
      {
        items: data,
        data,
        next_cursor,
        has_more,
        pending_total,
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: unknown) {
    return safeApiErrorResponse("GET /api/approvals", err, "Failed to load approval requests.");
  }
}

/**
 * POST /api/approvals
 * Submit a request to the central approval engine.
 */
export async function POST(req: NextRequest) {
  try {
    const auth = await authenticateApprovalsRequest(req);
    if (!auth.user) {
      return NextResponse.json(
        { error: auth.error || "Unauthorized" },
        { status: auth.status, headers: NO_CACHE_HEADERS }
      );
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { error: "Invalid JSON request body." },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }
    const result = await submitApprovalAction(body);

    if (!result.success) {
      return NextResponse.json({ error: result.error }, { status: 400, headers: NO_CACHE_HEADERS });
    }

    return NextResponse.json(result.data, { status: 201, headers: NO_CACHE_HEADERS });
  } catch (err: unknown) {
    return safeApiErrorResponse("POST /api/approvals", err, "Failed to submit approval request.");
  }
}
