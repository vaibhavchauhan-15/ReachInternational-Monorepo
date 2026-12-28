import { Suspense } from "react";
import { Metadata } from "next";
import { forbidden, notFound, redirect } from "next/navigation";
import { getCurrentUser, requireRole } from "@/lib/dal";
import {
  resolveClientId,
  getClientDetail,
  getClientDetailLocation,
  getClientSummary,
  getClientMachines,
  getClientRunningLogs,
  getClientAssignments,
  getClientHistory,
  getClientAuditLogs,
  getClientShiftCodes,
  getClientSites,
  getClientSupervisors,
  getClientOperators,
  checkSupervisorClientAccess,
} from "@/lib/data/clients";
import { INDIAN_STATES } from "@reachinternational/utils";
import { ClientDetailClient } from "@/components/clients/ClientDetailClient";
import ClientDetailLoading from "./loading";

export async function generateMetadata(props: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const currentUser = await getCurrentUser();
  if (
    !currentUser ||
    !["super_admin", "admin", "manager", "supervisor", "sales"].includes(currentUser.role)
  ) {
    return {
      title: "Client Profile | ReachInternational CRM",
    };
  }

  const { id: rawId } = await props.params;
  const clientId = await resolveClientId(decodeURIComponent(rawId));
  if (!clientId) {
    return {
      title: "Client Not Found | ReachInternational CRM",
    };
  }

  if (currentUser.role === "supervisor") {
    const hasAccess = await checkSupervisorClientAccess(clientId, currentUser.id);
    if (!hasAccess) {
      return {
        title: "Access Denied | ReachInternational CRM",
      };
    }
  }

  const detail = await getClientDetail(clientId);
  if (!detail.client) {
    return {
      title: "Client Not Found | ReachInternational CRM",
    };
  }
  const companyName = detail.client.company_name || detail.client.code || "Client";
  return {
    title: `${companyName} (${detail.client.code || ""}) | Client Profile | ReachInternational CRM`,
    description: `Detailed operational overview, deployed fleet machinery, operator assignments, and shift running logs for ${companyName}.`,
  };
}

const VALID_CLIENT_DETAIL_TABS = new Set([
  "machines",
  "sites",
  "logs",
  "assignments",
  "personnel",
  "shifts",
  "history",
  "audit",
]);

export default async function ClientDetailPage(props: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ tab?: string; action?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) {
    redirect("/login");
  }
  await requireRole("super_admin", "admin", "manager", "supervisor", "sales");

  const [{ id: rawId }, resolvedSearchParams] = await Promise.all([
    props.params,
    props.searchParams ? props.searchParams : Promise.resolve({} as { tab?: string; action?: string }),
  ]);
  const clientId = await resolveClientId(decodeURIComponent(rawId));

  if (!clientId) {
    notFound();
  }

  const rawTab = typeof resolvedSearchParams?.tab === "string" ? resolvedSearchParams.tab : undefined;
  const rawAction = typeof resolvedSearchParams?.action === "string" ? resolvedSearchParams.action : undefined;
  const initialTab =
    rawTab && VALID_CLIENT_DETAIL_TABS.has(rawTab)
      ? (rawTab === "personnel" ? "assignments" : (rawTab as "machines" | "sites" | "logs" | "assignments" | "shifts" | "history" | "audit"))
      : rawAction === "assign-supervisor"
      ? "assignments"
      : "machines";

  // Enforce supervisor client-level assignment authorization
  if (user.role === "supervisor") {
    const hasAccess = await checkSupervisorClientAccess(clientId, user.id);
    if (!hasAccess) {
      forbidden();
    }
  }

  // Verify base client existence before streaming so HTTP 404/403 status codes remain exact
  const detailRes = await getClientDetail(clientId, { includeMachines: false });
  if (!detailRes.client) {
    notFound();
  }

  return (
    <Suspense fallback={<ClientDetailLoading />}>
      <ClientDetailContent
        clientId={clientId}
        client={detailRes.client}
        userRole={user.role}
        userId={user.id}
        initialTab={initialTab}
        initialAction={rawAction}
      />
    </Suspense>
  );
}

async function ClientDetailContent({
  clientId,
  client,
  userRole,
  userId,
  initialTab,
  initialAction,
}: {
  clientId: string;
  client: NonNullable<Awaited<ReturnType<typeof getClientDetail>>["client"]>;
  userRole: string;
  userId: string;
  initialTab: "machines" | "sites" | "logs" | "assignments" | "shifts" | "history" | "audit";
  initialAction?: string;
}) {
  const [
    locationData,
    summaryData,
    machines,
    logs,
    assignments,
    history,
    auditLogs,
    shiftCodes,
    sites,
    supervisors,
    clientOperators,
  ] = await Promise.all([
    getClientDetailLocation(clientId),
    getClientSummary(clientId),
    getClientMachines(clientId),
    getClientRunningLogs(clientId, 50),
    getClientAssignments(clientId),
    getClientHistory(clientId),
    getClientAuditLogs(clientId, 50),
    getClientShiftCodes(clientId),
    getClientSites(clientId),
    getClientSupervisors(clientId),
    getClientOperators(clientId),
  ]);

  return (
    <ClientDetailClient
      client={client}
      locationData={locationData}
      summaryData={summaryData}
      initialMachines={machines}
      initialLogs={logs}
      initialAssignments={assignments}
      initialHistory={history}
      initialAuditLogs={auditLogs}
      initialShiftCodes={shiftCodes}
      initialSites={sites}
      initialSupervisors={supervisors}
      initialOperators={clientOperators}
      states={[...INDIAN_STATES]}
      currentUserRole={userRole}
      currentUserId={userId}
      initialTab={initialTab}
      initialAction={initialAction}
    />
  );
}

