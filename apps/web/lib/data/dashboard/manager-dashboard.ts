import "server-only";

import type { ManagerDashboardDTO } from "./types";
import { createGlobalDashboardLoader } from "./cached-rpc";

const DEFAULT_MANAGER_DASHBOARD: ManagerDashboardDTO = {
  machineUtilization: {
    total: 0,
    rented: 0,
    spare: 0,
    breakdown: 0,
  },
  operationsToday: {
    totalLogs: 0,
    totalHours: 0,
  },
  totalClients: 0,
  activeAssignments: 0,
  alerts: [],
};

export const getManagerDashboard = createGlobalDashboardLoader<ManagerDashboardDTO>({
  name: "getManagerDashboard",
  cacheKey: "dashboard-manager-v3",
  rpcName: "get_manager_dashboard",
  fallback: DEFAULT_MANAGER_DASHBOARD,
});
