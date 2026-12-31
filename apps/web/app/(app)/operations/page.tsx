import { Suspense } from "react";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { isAdminRole } from "@reachinternational/permissions";
import { requirePermission, getCurrentUser } from "@/lib/dal";
import { getOperatorEntryContext } from "@/lib/queries/operator-entry";
import { OperationsClient } from "@/components/operations/OperationsClient";
import { OperatorEntryClient } from "@/components/operations/entry/OperatorEntryClient";
import { MonitorSection } from "@/components/operations/monitor/MonitorSection";
import { MonitorSkeleton } from "@/components/operations/monitor/MonitorSkeleton";
import {
  parseLogsheetUrlState,
  parseMonitorTab,
  parseMonitorUrlState,
  type MonitorSearchParams,
} from "@/lib/operations/monitor-state";

export const metadata: Metadata = {
  title: "Today's Shift Logs | Reach International",
  description:
    "Real-time daily shift roster, operator submissions, and operational coverage monitor",
  robots: { index: false, follow: false },
};

export default async function OperationsPage(props: {
  searchParams?: Promise<MonitorSearchParams>;
}) {
  await requirePermission("machine.view");
  const user = await getCurrentUser();
  if (!user) {
    redirect("/login");
  }

  const searchParams = await props.searchParams;
  // URL is the single source of truth. Every value is validated here on the server;
  // invalid date / UUID / sort / status / page values fall back to defaults instead of
  // being forwarded to the RPC.
  const state = parseMonitorUrlState(searchParams);
  const tab = parseMonitorTab(searchParams);

  // Fast path: operators only ever render the lightweight entry/history surface.
  if (user.role === "operator") {
    const entryContext = await getOperatorEntryContext(
      user.id,
      state.date,
      state.machine
    );
    return (
      <OperatorEntryClient
        initialContext={entryContext}
        user={user}
        initialTab={tab === "history" ? "history" : "entry"}
      />
    );
  }

  // Legacy bookmark compatibility: redirect `/operations?tab=logsheet` to `/operations/logsheeteditor`
  if (tab === "logsheet") {
    if (!isAdminRole(user.role)) {
      redirect("/operations");
    }
    const logsheetState = parseLogsheetUrlState(searchParams);
    const sp = new URLSearchParams();
    if (logsheetState.clientId) sp.set("lsclient", logsheetState.clientId);
    if (logsheetState.machineId) sp.set("lsmachine", logsheetState.machineId);
    if (logsheetState.mode) sp.set("lsmode", logsheetState.mode);
    if (logsheetState.startDate) sp.set("lsfrom", logsheetState.startDate);
    if (logsheetState.endDate) sp.set("lsto", logsheetState.endDate);
    const qs = sp.toString();
    redirect(qs ? `/operations/logsheeteditor?${qs}` : "/operations/logsheeteditor");
  }

  // Supervisors+ stream the roster inside a Suspense boundary keyed ONLY by DATE
  // so typing in Search or switching status/client/shift/sort/page NEVER unmounts
  // the mounted toolbar/input or flashes back to MonitorSkeleton.
  const suspenseKey = `${state.date ?? "today"}|${state.endDate ?? ""}`;
  return (
    <OperationsClient userRole={user.role}>
      <Suspense key={suspenseKey} fallback={<MonitorSkeleton />}>
        <MonitorSection user={user} userRole={user.role} state={state} />
      </Suspense>
    </OperationsClient>
  );
}
