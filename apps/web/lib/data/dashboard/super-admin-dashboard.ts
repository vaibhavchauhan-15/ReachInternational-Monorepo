import "server-only";

import type { SuperAdminDashboardDTO } from "./types";
import { createGlobalDashboardLoader } from "./cached-rpc";

const DEFAULT_SUPER_ADMIN_DASHBOARD: SuperAdminDashboardDTO = {
  totalUsers: 0,
  inactiveUsers: 0,
  activeMachines: 0,
  totalClients: 0,
  activeAssignments: 0,
  todayLogs: 0,
  recentAuditActions: 0,
  alerts: [],
};

export const getSuperAdminDashboard = createGlobalDashboardLoader<SuperAdminDashboardDTO>({
  name: "getSuperAdminDashboard",
  cacheKey: "dashboard-super-admin-v3",
  rpcName: "get_super_admin_dashboard",
  fallback: DEFAULT_SUPER_ADMIN_DASHBOARD,
});
