import { NextRequest } from "next/server";
import { revalidateTag } from "next/cache";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { TAGS } from "@/lib/cache";
import { noCacheJson, safeApiErrorResponse } from "@/lib/security/http";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const authHeader = req.headers.get("authorization");
    // Fail closed: without an explicit CRON_SECRET the endpoint must never run.
    // Never fall back to the service-role key as a bearer token.
    const cronSecret = process.env.CRON_SECRET;

    if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
      return noCacheJson({ error: "Unauthorized" }, { status: 401 });
    }

    const admin = createSupabaseAdminClient();
    const { data, error } = await admin.rpc("close_expired_job_postings");

    if (error) {
      return safeApiErrorResponse(
        "cron:close-expired-jobs:rpc",
        error,
        "Failed to close expired job postings."
      );
    }

    const count = Number(data || 0);
    if (count > 0) {
      revalidateTag(TAGS.hiringList, { expire: 0 });
      revalidateTag(TAGS.hiringKpis, { expire: 0 });
      revalidateTag(TAGS.careersList, { expire: 0 });
    }

    return noCacheJson({
      success: true,
      closed_count: count,
      timestamp: new Date().toISOString(),
    });
  } catch (err: unknown) {
    return safeApiErrorResponse("cron:close-expired-jobs", err, "Internal error");
  }
}

export async function GET(req: NextRequest) {
  return POST(req);
}
