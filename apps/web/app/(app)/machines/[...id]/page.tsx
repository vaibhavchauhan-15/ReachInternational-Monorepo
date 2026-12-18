import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/dal";
import type { User } from "@/lib/types/database";
import {
  getMachineById,
  getMachineActiveRental,
  getActiveSupervisorsOnly,
  getActiveOperatorsForUser,
} from "@/lib/data/machines";
import { getClientOptions } from "@/lib/queries/clients";
import { MachineDetailSkeleton } from "@/components/ui";
import { isOperatorMachineView } from "@reachinternational/permissions";
import {
  MACHINE_CAPABILITIES,
  canAccessMachineRecord,
  canAccessMachinesRoute,
  requireMachinesPageAccess,
} from "@/lib/machines/authorization";
import { MachineClientView } from "./MachineClientView";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function isValidUuid(id?: string | null): boolean {
  return typeof id === "string" && UUID_REGEX.test(id.trim());
}

interface MachineDetailPageProps {
  params: Promise<{ id: string | string[] }>;
}

export async function generateMetadata({ params }: MachineDetailPageProps): Promise<Metadata> {
  // Do not leak machine details in the document title to roles without access.
  const user = await getCurrentUser();
  if (!user || !canAccessMachinesRoute(user.role)) {
    return { title: "Machines" };
  }
  const resolvedParams = await params;
  const segments = Array.isArray(resolvedParams.id) ? resolvedParams.id : [resolvedParams.id];
  const rawId = segments.join("/");
  const decodedId = decodeURIComponent(rawId);
  try {
    const machine = await getMachineById(decodedId);
    if (!machine) {
      return { title: "Machine Not Found" };
    }
    if (!(await canAccessMachineRecord(user, machine.id))) {
      return { title: "Machines" };
    }
    return {
      title: `${machine.machine_id || "Machine"} — ${machine.model || "Equipment Details"}`,
    };
  } catch {
    return { title: "Machine Details" };
  }
}

async function MachineDetailContent({
  machine,
  user,
  auth,
}: {
  machine: NonNullable<Awaited<ReturnType<typeof getMachineById>>>;
  user: User;
  auth: Awaited<ReturnType<typeof requireMachinesPageAccess>>["auth"];
}) {
  const isOperatorView = isOperatorMachineView(user.role);

  const canViewRates = auth.can(MACHINE_CAPABILITIES.RENTAL_RATES_VIEW);
  const canAssignOperator = auth.can(MACHINE_CAPABILITIES.ASSIGN_OPERATOR);
  const canAssignSupervisor = auth.can(MACHINE_CAPABILITIES.ASSIGN_SUPERVISOR);
  const canAssignClient = auth.can(MACHINE_CAPABILITIES.ASSIGN_CLIENT);
  const canEdit = auth.can(MACHINE_CAPABILITIES.EDIT_SPECS);
  const canDelete = auth.can(MACHINE_CAPABILITIES.DELETE);

  // Parallel fetch. Operators never fetch rental/client/personnel option data.
  const [activeRental, supervisors, operators, clients] = await Promise.all([
    isOperatorView
      ? Promise.resolve(null)
      : getMachineActiveRental(machine.id, { includeRate: canViewRates }),
    canAssignSupervisor ? getActiveSupervisorsOnly() : Promise.resolve([]),
    canAssignOperator ? getActiveOperatorsForUser(user.id, user.role) : Promise.resolve([]),
    canAssignClient || canEdit ? getClientOptions() : Promise.resolve([]),
  ]);

  return (
    <MachineClientView
      machine={machine}
      activeRental={activeRental}
      supervisors={supervisors}
      operators={operators}
      clients={clients}
      capabilities={auth.capabilities}
      canEdit={canEdit}
      canDelete={canDelete}
      canAssignOperator={canAssignOperator}
      isAssignedEngineer={false}
      currentUserId={user.id}
      userRole={user.role}
    />
  );
}

export default async function MachineDetailPage({ params }: MachineDetailPageProps) {
  // Route guard: HR/sales/marketing are redirected to their home route.
  const { user, auth } = await requireMachinesPageAccess();

  const resolvedParams = await params;
  const segments = Array.isArray(resolvedParams.id)
    ? resolvedParams.id
    : [resolvedParams.id];
  const lastSegment = segments[segments.length - 1];

  let rawId = segments.join("/");
  if (lastSegment === "edit" && segments.length > 1) {
    rawId = segments.slice(0, -1).join("/");
  }
  const decodedId = decodeURIComponent(rawId);

  // If accessed by UUID, automatically redirect to human-readable machine_id (e.g. /machines/M/C-0001)
  if (isValidUuid(decodedId)) {
    const machine = await getMachineById(decodedId);
    if (!machine) {
      notFound();
    }
    if (machine.machine_id) {
      redirect(`/machines/${machine.machine_id}`);
    }
  }

  // Resolve record existence and scope before streaming Suspense shell so HTTP 404/307 status headers apply cleanly.
  const isOperatorView = isOperatorMachineView(user.role);
  const machine = await getMachineById(decodedId, {
    includeClientCompliance: !isOperatorView,
  });

  if (!machine) {
    notFound();
  }

  const inScope = await canAccessMachineRecord(user, machine.id);
  if (!inScope) {
    redirect("/machines");
  }

  return (
    <Suspense fallback={<MachineDetailSkeleton />}>
      <MachineDetailContent machine={machine} user={user} auth={auth} />
    </Suspense>
  );
}
