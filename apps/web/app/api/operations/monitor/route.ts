import { NextRequest } from "next/server";
import { withSearchApiGuard } from "@/lib/api/search-route";
import {
  MONITOR_PAGE_SIZE,
  parseMonitorUrlState,
  type MonitorSearchParams,
} from "@/lib/operations/monitor-state";
import { getTodayShiftMonitorPage } from "@/lib/data/operations/today-shift-monitor";
import { getISTDateString } from "@reachinternational/utils";
import { MACHINE_CAPABILITIES, hasMachineCapability } from "@reachinternational/permissions";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return withSearchApiGuard(
    request,
    "GET /api/operations/monitor",
    (user) =>
      user.role !== "operator" &&
      hasMachineCapability(user.role, MACHINE_CAPABILITIES.VIEW),
    async ({ user }) => {
      const sp = request.nextUrl.searchParams;
      const raw: MonitorSearchParams = {};
      sp.forEach((value, key) => {
        raw[key] = value;
      });
      const state = parseMonitorUrlState(raw);
      const rawPageSize = Number.parseInt(sp.get("pageSize") || "", 10);
      const pageSize =
        Number.isFinite(rawPageSize) && rawPageSize >= 1 && rawPageSize <= 100
          ? rawPageSize
          : MONITOR_PAGE_SIZE;

      const pageData = await getTodayShiftMonitorPage({
        actorId: user.id,
        logDate: state.date ?? getISTDateString(),
        endDate: state.endDate,
        search: state.q || undefined,
        clientId: state.client,
        shiftCode: state.shift,
        status: state.status,
        sort: state.sort,
        page: state.page,
        pageSize,
      });

      return {
        state,
        page: pageData,
      };
    }
  );
}
