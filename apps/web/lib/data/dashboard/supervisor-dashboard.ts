import "server-only";

import type { SupervisorDashboardDTO } from "./types";
import { createScopedDashboardLoader } from "./cached-rpc";

const DEFAULT_SUPERVISOR_DASHBOARD: SupervisorDashboardDTO = {
  assignedMachines: 0,
  assignedOperators: 0,
  agedPending: 0,
  todayLogs: {
    submitted: 0,
    pending: 0,
  },
  breakdowns: 0,
  overtimeEntries: 0,
  alerts: [],
};

export const getSupervisorDashboard = createScopedDashboardLoader<SupervisorDashboardDTO>({
  name: "getSupervisorDashboard",
  cacheKeyPrefix: "dashboard-supervisor-v2",
  rpcFn: async (supabase, supervisorId) => {
    const { data, error } = await supabase.rpc("get_supervisor_dashboard", {
      p_supervisor_id: supervisorId,
    });
    return { data: (data as SupervisorDashboardDTO | null) ?? null, error };
  },
  fallback: DEFAULT_SUPERVISOR_DASHBOARD,
});
