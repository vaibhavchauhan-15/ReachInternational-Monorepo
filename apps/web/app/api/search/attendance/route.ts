import { NextRequest } from "next/server";
import { withSearchApiGuard } from "@/lib/api/search-route";
import { getAttendanceSummary } from "@/lib/data/attendance/attendance-summary";
import { sanitizeSearchInput } from "@reachinternational/utils";

export const dynamic = "force-dynamic";

const ALLOWED_ATTENDANCE_ROLES = new Set([
  "super_admin",
  "admin",
  "hr",
  "manager",
  "supervisor",
]);

export async function GET(request: NextRequest) {
  return withSearchApiGuard(
    request,
    "GET /api/search/attendance",
    (user) => ALLOWED_ATTENDANCE_ROLES.has(user.role),
    async () => {
      const sp = request.nextUrl.searchParams;
      const now = new Date();
      const year = Number.parseInt(sp.get("year") || "", 10) || now.getFullYear();
      const month = Number.parseInt(sp.get("month") || "", 10) || now.getMonth() + 1;
      const search = sanitizeSearchInput(sp.get("search") || sp.get("q") || "");
      const page = Math.max(1, Number.parseInt(sp.get("page") || "1", 10) || 1);
      const pageSize = Math.min(
        100,
        Math.max(1, Number.parseInt(sp.get("pageSize") || "25", 10) || 25)
      );

      return getAttendanceSummary({
        year,
        month,
        role: sp.get("role") || null,
        search: search || null,
        status: sp.get("status") || null,
        overtime: sp.get("overtime") || null,
        state: sp.get("state") || null,
        sortBy: sp.get("sortBy") || null,
        page,
        pageSize,
      });
    }
  );
}
