import { NextRequest } from "next/server";
import { withSearchApiGuard } from "@/lib/api/search-route";
import { getAuditLogsFiltered } from "@/lib/queries/audit-logs";
import { sanitizeSearchInput } from "@reachinternational/utils";

export const dynamic = "force-dynamic";

const ALLOWED_AUDIT_ROLES = new Set([
  "super_admin",
  "admin",
  "manager",
  "supervisor",
  "hr",
]);

export async function GET(request: NextRequest) {
  return withSearchApiGuard(
    request,
    "GET /api/search/audit",
    (user) => ALLOWED_AUDIT_ROLES.has(user.role),
    async () => {
      const sp = request.nextUrl.searchParams;
      const search = sanitizeSearchInput(sp.get("search") || sp.get("q") || "");
      const page = Math.max(1, Number.parseInt(sp.get("page") || "1", 10) || 1);
      const limit = Math.min(
        100,
        Math.max(1, Number.parseInt(sp.get("limit") || "50", 10) || 50)
      );

      const rawRange = sp.get("dateRange") || "all";
      const dateRange =
        rawRange === "today" ||
        rawRange === "7days" ||
        rawRange === "30days" ||
        rawRange === "custom"
          ? rawRange
          : "all";

      return getAuditLogsFiltered({
        tab: sp.get("tab") || "all",
        search: search || undefined,
        category: sp.get("category") || undefined,
        severity: sp.get("severity") || "all",
        role: sp.get("role") || "all",
        dateRange,
        startDate: sp.get("startDate") || undefined,
        endDate: sp.get("endDate") || undefined,
        page,
        limit,
        includeMeta: false,
      });
    }
  );
}
