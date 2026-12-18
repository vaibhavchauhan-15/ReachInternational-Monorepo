import { NextRequest } from "next/server";
import { withSearchApiGuard } from "@/lib/api/search-route";
import { getClientList } from "@/lib/data/clients";
import { AUTHORIZED_CLIENT_ROLES } from "@reachinternational/permissions";
import { sanitizeSearchInput } from "@reachinternational/utils";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return withSearchApiGuard(
    request,
    "GET /api/search/clients",
    (user) => (AUTHORIZED_CLIENT_ROLES as readonly string[]).includes(user.role),
    async () => {
      const sp = request.nextUrl.searchParams;
      const search = sanitizeSearchInput(sp.get("search") || sp.get("q") || "");
      const page = Math.max(1, Number.parseInt(sp.get("page") || "1", 10) || 1);
      const pageSize = Math.min(
        100,
        Math.max(1, Number.parseInt(sp.get("pageSize") || "25", 10) || 25)
      );

      const rawStatus = sp.get("status");
      const status =
        rawStatus === "active" || rawStatus === "inactive" ? rawStatus : "all";
      const rawShiftType = sp.get("shiftType");
      const shiftType =
        rawShiftType === "fixed" || rawShiftType === "variable" ? rawShiftType : "all";
      const rawMachineType = sp.get("machineType");
      const machineType =
        rawMachineType === "fixed" || rawMachineType === "variable"
          ? rawMachineType
          : "all";

      return getClientList({
        search: search || undefined,
        status,
        city: sp.get("city") || "all",
        state: sp.get("state") || "all",
        district: sp.get("district") || "all",
        shiftType,
        machineType,
        sortField: sp.get("sortField") || undefined,
        sortOrder: sp.get("sortOrder") === "desc" ? "desc" : "asc",
        page,
        pageSize,
      });
    }
  );
}
