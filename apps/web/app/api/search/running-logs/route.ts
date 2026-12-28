import { NextRequest } from "next/server";
import { withSearchApiGuard } from "@/lib/api/search-route";
import {
  getOperationsClientLogsData,
  getOperationsMachineLogsData,
  getOperationsOperatorLogsData,
} from "@/lib/data/operations";
import { AUTHORIZED_RUNNING_LOG_ROLES } from "@reachinternational/permissions";
import { sanitizeSearchInput } from "@reachinternational/utils";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return withSearchApiGuard(
    request,
    "GET /api/search/running-logs",
    (user) => (AUTHORIZED_RUNNING_LOG_ROLES as readonly string[]).includes(user.role),
    async () => {
      const sp = request.nextUrl.searchParams;
      const view = sp.get("view") || "machine";
      const search = sanitizeSearchInput(sp.get("search") || sp.get("q") || "");
      const page = Math.max(1, Number.parseInt(sp.get("page") || "1", 10) || 1);
      const pageSize = Math.min(
        1000,
        Math.max(1, Number.parseInt(sp.get("pageSize") || "1000", 10) || 1000)
      );
      const month = sp.get("month") || undefined;
      const customStart = sp.get("start") || undefined;
      const customEnd = sp.get("end") || undefined;
      const sort = sp.get("sort") || undefined;

      if (view === "client") {
        const clientId = sp.get("client") || undefined;
        const machineId = sp.get("machine") || undefined;
        const site = sp.get("site") || undefined;
        return {
          view: "client",
          data: await getOperationsClientLogsData({
            clientId,
            machineId,
            site,
            month,
            customStart,
            customEnd,
            search: search || undefined,
            sort,
            page,
            pageSize,
            fetchLogs: Boolean(search) || sp.get("fetchLogs") === "true",
          }),
        };
      }

      if (view === "operator") {
        const operatorId = sp.get("operator") || undefined;
        return {
          view: "operator",
          data: await getOperationsOperatorLogsData({
            operatorId,
            month,
            customStart,
            customEnd,
            search: search || undefined,
            sort,
            page,
            pageSize,
          }),
        };
      }

      const machineId = sp.get("machine") || undefined;
      return {
        view: "machine",
        data: await getOperationsMachineLogsData({
          machineId,
          month,
          customStart,
          customEnd,
          search: search || undefined,
          sort,
          page,
          pageSize,
        }),
      };
    }
  );
}
