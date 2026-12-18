import { NextRequest } from "next/server";
import { withSearchApiGuard } from "@/lib/api/search-route";
import { getUserList } from "@/lib/data/users";
import { sanitizeSearchInput } from "@reachinternational/utils";

export const dynamic = "force-dynamic";

const ALLOWED_ROLES = new Set(["super_admin", "admin", "manager", "hr", "supervisor"]);

export async function GET(request: NextRequest) {
  return withSearchApiGuard(
    request,
    "GET /api/search/users",
    (user) => ALLOWED_ROLES.has(user.role),
    async () => {
      const sp = request.nextUrl.searchParams;
      const search = sanitizeSearchInput(sp.get("search") || sp.get("q") || "");
      const page = Math.max(1, Number.parseInt(sp.get("page") || "1", 10) || 1);
      const pageSize = Math.min(
        100,
        Math.max(1, Number.parseInt(sp.get("pageSize") || "50", 10) || 50)
      );

      return getUserList({
        search: search || undefined,
        role: sp.get("role") || "all",
        status: sp.get("status") || "all",
        kyc: sp.get("kyc") || "all",
        state: sp.get("state") || "all",
        supervisor: sp.get("supervisor") || "all",
        dateRange: sp.get("dateRange") || "all",
        sort: sp.get("sort") || "newest",
        page,
        pageSize,
      });
    }
  );
}
