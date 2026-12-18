import { NextRequest } from "next/server";
import { withSearchApiGuard } from "@/lib/api/search-route";
import { getMachineList } from "@/lib/data/machines";
import { MACHINE_CAPABILITIES, hasMachineCapability } from "@reachinternational/permissions";
import { sanitizeSearchInput } from "@reachinternational/utils";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return withSearchApiGuard(
    request,
    "GET /api/search/machines",
    (user) => hasMachineCapability(user.role, MACHINE_CAPABILITIES.FLEET_VIEW),
    async () => {
      const sp = request.nextUrl.searchParams;
      const search = sanitizeSearchInput(sp.get("search") || sp.get("q") || "");
      const page = Math.max(1, Number.parseInt(sp.get("page") || "1", 10) || 1);
      const pageSize = Math.min(
        100,
        Math.max(1, Number.parseInt(sp.get("pageSize") || "50", 10) || 50)
      );

      const res = await getMachineList({
        search: search || undefined,
        status: sp.get("status") || "all",
        health_status: sp.get("health_status") || "all",
        current_supervisor_id: sp.get("current_supervisor_id") || "all",
        client_id: sp.get("client_id") || "all",
        sortField: sp.get("sortField") || "machine_id",
        sortOrder: sp.get("sortOrder") === "desc" ? "desc" : "asc",
        page,
        pageSize,
      });

      return res;
    }
  );
}
