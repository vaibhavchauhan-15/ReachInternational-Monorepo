import "server-only";

import { isAdminRole } from "@reachinternational/permissions";
import {
  getCalendarMonthRange,
  getBillingCycleRange,
  type LogsheetEditorPayload,
} from "@reachinternational/utils";
import { getCurrentUser } from "@/lib/dal";
import {
  getAdminLogsheetBootstrap,
  getAdminMachineLogsheet,
} from "@/lib/data/operations/logsheet-editor";
import type { LogsheetUrlState } from "@/lib/operations/monitor-state";
import { LogsheetEditorClient } from "./LogsheetEditorClient";

export interface LogsheetEditorSectionProps {
  urlState: LogsheetUrlState;
}

/**
 * Server Component section for `/operations?tab=logsheet`.
 * Strictly enforces Admin / Super Admin role before loading bootstrap catalogs.
 */
export async function LogsheetEditorSection({
  urlState,
}: LogsheetEditorSectionProps) {
  const user = await getCurrentUser();
  if (!user || !isAdminRole(user.role)) {
    return null;
  }

  const bootstrap = await getAdminLogsheetBootstrap();

  const initialMode = urlState.mode ?? "month";
  const [curYear, curMonth] = bootstrap.todayIst.split("-").map(Number);

  let startDate = urlState.startDate;
  let endDate = urlState.endDate;
  if (!startDate || !endDate || startDate > endDate) {
    const computed =
      initialMode === "cycle"
        ? getBillingCycleRange(curYear, curMonth, bootstrap.todayIst)
        : getCalendarMonthRange(curYear, curMonth, bootstrap.todayIst);
    startDate = computed.startDate;
    endDate = computed.endDate;
  }

  // Validate preselected client / machine against loaded catalogs
  const validClientId =
    urlState.clientId &&
    bootstrap.clients.some((c) => c.id === urlState.clientId)
      ? urlState.clientId
      : "";

  const validMachine =
    urlState.machineId &&
    bootstrap.machines.find(
      (m) =>
        m.id === urlState.machineId &&
        (!validClientId || m.client_id === validClientId)
    );

  const resolvedClientId =
    validClientId || (validMachine ? validMachine.client_id ?? "" : "");
  const resolvedMachineId = validMachine ? validMachine.id : "";

  let initialPayload: LogsheetEditorPayload | null = null;
  let initialError: string | null = null;

  if (resolvedMachineId && startDate && endDate) {
    try {
      initialPayload = await getAdminMachineLogsheet({
        machineId: resolvedMachineId,
        startDate,
        endDate,
      });
    } catch (err) {
      initialError =
        err instanceof Error
          ? err.message
          : "Failed to load machine logsheet entries.";
    }
  }

  return (
    <LogsheetEditorClient
      bootstrap={bootstrap}
      initialClientId={resolvedClientId}
      initialMachineId={resolvedMachineId}
      initialPeriodMode={initialMode}
      initialStartDate={startDate}
      initialEndDate={endDate}
      initialPayload={initialPayload}
      initialError={initialError}
    />
  );
}
