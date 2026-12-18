import { NextRequest } from "next/server";
import { processPendingApprovalOutboxItems } from "@/lib/server/approvals-outbox";
import { noCacheJson, safeApiErrorResponse } from "@/lib/security/http";

export const dynamic = "force-dynamic";

/**
 * Transactional Approval Outbox Worker
 * Triggered periodically via QStash / Cron or on fast-path commit to process
 * pending side-effects (push notifications, emails, file movements, and account deletion).
 */
export async function POST(req: NextRequest) {
  try {
    // Fail closed: without an explicit CRON_SECRET the worker must never run.
    const authHeader = req.headers.get("authorization");
    const cronSecret = process.env.CRON_SECRET;
    if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
      return noCacheJson({ error: "Unauthorized" }, { status: 401 });
    }

    const res = await processPendingApprovalOutboxItems(25);
    if (!res.success) {
      return safeApiErrorResponse(
        "POST /api/approvals/outbox",
        res.error,
        "Failed to process approval outbox."
      );
    }
    return noCacheJson(res);
  } catch (err: unknown) {
    return safeApiErrorResponse(
      "POST /api/approvals/outbox",
      err,
      "Failed to process approval outbox."
    );
  }
}

export async function GET(req: NextRequest) {
  return POST(req);
}
