import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { TAGS } from "@/lib/cache/tags";
import type { OperatorDashboardDTO } from "./types";
import { createScopedDashboardLoader } from "./cached-rpc";

const DEFAULT_OPERATOR_DASHBOARD: OperatorDashboardDTO = {
  hasMachine: false,
  hasClient: false,
  today: {
    entryStatus: "pending",
    lastHmr: null,
    submittedCount: 0,
    totalAssignedCount: 0,
    totalRunningHoursToday: 0,
  },
  assigned_shifts: [],
  alerts: [],
};

let operatorRpcSupportsAlertsParam: boolean | null = null;

async function fetchOperatorDashboardCompatible(
  supabase: SupabaseClient,
  operatorId: string
): Promise<{ data: OperatorDashboardDTO | null; error: { message?: string; code?: string } | null }> {
  if (operatorRpcSupportsAlertsParam === false) {
    const oneArg = await supabase.rpc("get_operator_dashboard", {
      p_operator_id: operatorId,
    });
    return {
      data: (oneArg.data as OperatorDashboardDTO) || DEFAULT_OPERATOR_DASHBOARD,
      error: oneArg.error,
    };
  }

  const twoArg = await supabase.rpc("get_operator_dashboard", {
    p_operator_id: operatorId,
    p_include_alerts: false,
  });

  if (!twoArg.error) {
    operatorRpcSupportsAlertsParam = true;
    return {
      data: (twoArg.data as OperatorDashboardDTO) || DEFAULT_OPERATOR_DASHBOARD,
      error: null,
    };
  }

  const msg = `${twoArg.error.message || ""} ${twoArg.error.code || ""}`;
  const isSignatureMismatch =
    twoArg.error.code === "PGRST202" ||
    msg.includes("Could not find the function") ||
    msg.includes("p_include_alerts");

  if (isSignatureMismatch) {
    operatorRpcSupportsAlertsParam = false;
    const oneArg = await supabase.rpc("get_operator_dashboard", {
      p_operator_id: operatorId,
    });
    return {
      data: (oneArg.data as OperatorDashboardDTO) || DEFAULT_OPERATOR_DASHBOARD,
      error: oneArg.error,
    };
  }

  return { data: null, error: twoArg.error };
}

export const getOperatorDashboard = createScopedDashboardLoader<OperatorDashboardDTO>({
  name: "getOperatorDashboard",
  cacheKeyPrefix: "dashboard-operator-v2",
  rpcFn: fetchOperatorDashboardCompatible,
  fallback: DEFAULT_OPERATOR_DASHBOARD,
  getPerUserTags: (operatorId) => [
    TAGS.dashboardOperator(operatorId),
    TAGS.userDashboard(operatorId),
  ],
});
