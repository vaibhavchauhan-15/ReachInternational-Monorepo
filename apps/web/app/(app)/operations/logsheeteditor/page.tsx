import { Suspense } from "react";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { isAdminRole } from "@reachinternational/permissions";
import { requirePermission, getCurrentUser } from "@/lib/dal";
import { LogsheetEditorSection } from "@/components/operations/logsheet-editor/LogsheetEditorSection";
import { LogsheetEditorSkeleton } from "@/components/operations/logsheet-editor";
import {
  parseLogsheetUrlState,
  type MonitorSearchParams,
} from "@/lib/operations/monitor-state";

export const metadata: Metadata = {
  title: "Monthly Machine Logsheet Editor | Reach International",
  description:
    "Desktop administrative logsheet editor for monthly shift and hour meter reconciliation",
  robots: { index: false, follow: false },
};

export default async function LogsheetEditorPage(props: {
  searchParams?: Promise<MonitorSearchParams>;
}) {
  await requirePermission("machine.view");
  const user = await getCurrentUser();
  if (!user) {
    redirect("/login");
  }
  if (!isAdminRole(user.role)) {
    redirect("/operations");
  }

  const searchParams = await props.searchParams;
  const logsheetState = parseLogsheetUrlState(searchParams);

  return (
    <Suspense fallback={<LogsheetEditorSkeleton />}>
      <LogsheetEditorSection urlState={logsheetState} />
    </Suspense>
  );
}
