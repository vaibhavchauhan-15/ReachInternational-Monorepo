import "server-only";

import type { HRDashboardDTO } from "./types";
import { createGlobalDashboardLoader } from "./cached-rpc";

const DEFAULT_HR_DASHBOARD: HRDashboardDTO = {
  totalEmployees: 0,
  inactiveUsers: 0,
  profileCompletePct: 0,
  activeOperators: 0,
  todayLogsCount: 0,
  openRoles: 0,
  newApplications: 0,
  alerts: [],
};

export const getHRDashboard = createGlobalDashboardLoader<HRDashboardDTO>({
  name: "getHRDashboard",
  cacheKey: "dashboard-hr-v2",
  rpcName: "get_hr_dashboard",
  fallback: DEFAULT_HR_DASHBOARD,
});
