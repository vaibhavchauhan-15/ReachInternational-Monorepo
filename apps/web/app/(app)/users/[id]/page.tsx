import { Suspense } from "react";
import { Metadata } from "next";
import { forbidden, notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/dal";
import {
  resolveUserId,
  canInspectUserProfile,
  getAuthorizedUserDetail,
  getUserSummaryKPIs,
  getUserAssignedMachines,
  getUserSupervisedOperators,
  getUserRunningLogs,
  getUserAssignments,
  getUserAuditLogs,
  getActiveSupervisorsCached,
} from "@/lib/data/users";
import { getAuthorizedUserDocumentsData, getDocumentTypesData } from "@/lib/data/documents";
import type { User } from "@/lib/types/database";
import { UserDetailClient } from "./UserDetailClient";
import UserDetailLoading from "./loading";

export async function generateMetadata(props: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const currentUser = await getCurrentUser();
  if (!currentUser) {
    return {
      title: "Employee Profile | ReachInternational Directory",
    };
  }

  const { id: rawId } = await props.params;
  const userId = await resolveUserId(decodeURIComponent(rawId));
  if (!userId) {
    return {
      title: "Employee Not Found | ReachInternational Directory",
    };
  }

  const isAuthorizedStaff = ["super_admin", "admin", "manager", "hr", "supervisor"].includes(
    currentUser.role
  );
  const isSelf = currentUser.id === userId;
  if (!isAuthorizedStaff && !isSelf) {
    return {
      title: "Access Denied | ReachInternational Directory",
    };
  }

  if (!(await canInspectUserProfile(currentUser, userId))) {
    return {
      title: "Access Denied | ReachInternational Directory",
    };
  }

  const user = await getAuthorizedUserDetail(userId, currentUser);
  if (!user) {
    return {
      title: "Employee Not Found | ReachInternational Directory",
    };
  }

  const empCode = user.employee_id || user.id.slice(0, 8);
  return {
    title: `${user.full_name} (${empCode}) | Employee Profile | ReachInternational Directory`,
    description: `Operational profile details, shift assignments, and telemetry running logs for ${user.full_name}.`,
  };
}

export default async function UserDetailPage(props: {
  params: Promise<{ id: string }>;
}) {
  const currentUser = await getCurrentUser();
  if (!currentUser) {
    redirect("/login");
  }

  const { id: rawId } = await props.params;
  const userId = await resolveUserId(decodeURIComponent(rawId));

  if (!userId) {
    notFound();
  }

  // Authorization: Management roles (admin, super_admin, manager, hr, supervisor) or user viewing self
  const isAuthorizedStaff = ["super_admin", "admin", "manager", "hr", "supervisor"].includes(currentUser.role);
  const isSelf = currentUser.id === userId;

  if (!isAuthorizedStaff && !isSelf) {
    forbidden();
  }

  if (!(await canInspectUserProfile(currentUser, userId))) {
    forbidden();
  }

  const user = await getAuthorizedUserDetail(userId, currentUser);

  if (!user) {
    notFound();
  }

  return (
    <Suspense fallback={<UserDetailLoading />}>
      <UserDetailContent userId={userId} user={user} currentUser={currentUser} />
    </Suspense>
  );
}

async function UserDetailContent({
  userId,
  user,
  currentUser,
}: {
  userId: string;
  user: User;
  currentUser: User;
}) {
  const isOperator = user.role === "operator";
  const isSupervisor = user.role === "supervisor";
  const isManagementViewer = ["super_admin", "admin", "manager", "hr"].includes(currentUser.role);

  const [
    kpis,
    machines,
    runningLogs,
    assignments,
    auditLogs,
    documents,
    docTypes,
    supervisors,
    operators,
  ] = await Promise.all([
    getUserSummaryKPIs(userId, user.role),
    getUserAssignedMachines(userId, user.role),
    isOperator ? getUserRunningLogs(userId, 50) : Promise.resolve([]),
    isOperator ? getUserAssignments(userId) : Promise.resolve([]),
    isManagementViewer ? getUserAuditLogs(userId, 50) : Promise.resolve([]),
    getAuthorizedUserDocumentsData(userId, {
      userId: currentUser.id,
      role: currentUser.role,
    }).catch(() => []),
    getDocumentTypesData().catch(() => []),
    getActiveSupervisorsCached().catch(() => []),
    isSupervisor ? getUserSupervisedOperators(userId).catch(() => []) : Promise.resolve([]),
  ]);

  const supervisorOptions = (Array.isArray(supervisors) ? supervisors : []).map((s) => ({
    value: s.id,
    label: s.full_name,
    description: s.role
      ? s.role.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
      : undefined,
    email: s.email ?? null,
    phone: s.phone ?? null,
    role: s.role ?? null,
  }));

  const isSuperAdmin = currentUser.role === "super_admin";
  const canManage = isSuperAdmin || (currentUser.role === "admin" && user.role !== "super_admin");

  return (
    <UserDetailClient
      user={user}
      currentUser={currentUser}
      isSuperAdmin={isSuperAdmin}
      canManage={canManage}
      kpis={kpis}
      machines={machines}
      runningLogs={runningLogs}
      assignments={assignments}
      auditLogs={auditLogs}
      documents={documents}
      documentTypes={docTypes}
      supervisors={supervisorOptions}
      operators={Array.isArray(operators) ? operators : []}
    />
  );
}
