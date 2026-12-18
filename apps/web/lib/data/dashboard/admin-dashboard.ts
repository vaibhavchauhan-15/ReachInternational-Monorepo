import "server-only";

import type { AdminDashboardDTO } from "./types";
import { createGlobalDashboardLoader } from "./cached-rpc";

const DEFAULT_ADMIN_DASHBOARD: AdminDashboardDTO = {
  totalMachines: 0,
  activeUsers: 0,
  totalClients: 0,
  activeAssignments: 0,
  todayLogs: 0,
  operationalKpis: {
    breakdowns: 0,
    overtimeEntries: 0,
  },
  alerts: [],
};

export const getAdminDashboard = createGlobalDashboardLoader<AdminDashboardDTO>({
  name: "getAdminDashboard",
  cacheKey: "dashboard-admin-v2",
  rpcName: "get_admin_dashboard",
  fallback: DEFAULT_ADMIN_DASHBOARD,
});
