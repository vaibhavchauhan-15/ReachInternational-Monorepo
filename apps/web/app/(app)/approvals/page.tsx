import { Suspense } from "react";
import { requireRole } from "@/lib/dal";
import { getApprovalsListDAL, getApprovalCountsDAL } from "@/lib/dal/approvals";
import type { User } from "@/lib/types/database";
import { ApprovalsClientShell } from "./ApprovalsClientShell";
import ApprovalsLoading from "./loading";

export const metadata = {
  title: "Approvals & Verifications | Reach International",
  description: "Unified approvals queue and audit trail for user onboarding, documents, profile changes, and fleet operations.",
};

export const dynamic = "force-dynamic";

export default async function ApprovalsPage({
  searchParams,
}: {
  searchParams: Promise<{ type?: string; status?: string; id?: string }>;
}) {
  const user = await requireRole("admin");

  return (
    <Suspense fallback={<ApprovalsLoading />}>
      <ApprovalsContent user={user} searchParams={searchParams} />
    </Suspense>
  );
}

async function ApprovalsContent({
  user,
  searchParams,
}: {
  user: User;
  searchParams: Promise<{ type?: string; status?: string; id?: string }>;
}) {
  const sp = await searchParams;
  const initialStatus = (sp.status as any) || "pending";
  const initialType = sp.type || undefined;
  const selectedId = sp.id || null;

  const [approvalsRes, { data: initialCounts }] = await Promise.all([
    getApprovalsListDAL({
      status: initialStatus,
      type_key: initialType,
      limit: 20,
    }),
    getApprovalCountsDAL(),
  ]);

  return (
    <ApprovalsClientShell
      currentUser={user}
      initialItems={approvalsRes.data || []}
      initialCursor={approvalsRes.next_cursor || null}
      initialHasMore={approvalsRes.has_more}
      initialPendingTotal={approvalsRes.pending_total}
      initialCounts={initialCounts || { total: 0, by_type: {} }}
      initialStatus={initialStatus}
      initialType={initialType}
      selectedRequestId={selectedId}
    />
  );
}
