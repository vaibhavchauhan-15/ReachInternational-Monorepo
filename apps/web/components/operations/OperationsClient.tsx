"use client";

import React, { useCallback } from "react";
import { isAdminRole } from "@reachinternational/permissions";
import type { MorphOriginSource } from "@/components/ui/MorphSurface";
import { prefetchTodayShiftExportModal } from "@/lib/operations/prefetch-export-modal";
import { OperationsHeader } from "./OperationsHeader";

declare global {
  interface Window {
    __reachPendingExportIntent?: {
      origin: MorphOriginSource | null;
      ts: number;
    } | null;
  }
}

/**
 * Client shell for the operations page: it owns the header actions and nothing else.
 * The roster itself is a server-rendered child (`MonitorSection` inside Suspense), so
 * this component never fetches, filters or sorts — it only dispatches the header events
 * that the mounted monitor tab listens for.
 */
export interface OperationsClientProps {
  userRole?: string;
  children: React.ReactNode;
}

export function OperationsClient({ userRole, children }: OperationsClientProps) {
  const canAssign = userRole !== "operator" && userRole !== "client";
  const showLogsheetEditor = isAdminRole(userRole);

  const handleAssignOperator = useCallback((origin?: MorphOriginSource | null) => {
    void import("@/lib/operations/prefetch-assign-drawer").then((m) =>
      m.prefetchAssignDrawer()
    );
    const detail = { origin: origin ?? null };
    if (typeof window !== "undefined") {
      (window as unknown as { __reachPendingQuickAssign?: typeof detail }).__reachPendingQuickAssign =
        detail;
      window.dispatchEvent(new CustomEvent("reach:quick-assign", { detail }));
    }
  }, []);
  const handleOpenPrintModal = useCallback((origin?: MorphOriginSource | null) => {
    prefetchTodayShiftExportModal();
    const evt = new CustomEvent("reach:export-print", {
      cancelable: true,
      detail: { origin: origin ?? null },
    });
    const notHandled = window.dispatchEvent(evt);
    // If MonitorSection is still streaming/hydrating when clicked, buffer intent briefly
    if (notHandled) {
      window.__reachPendingExportIntent = {
        origin: origin ?? null,
        ts: Date.now(),
      };
    } else {
      window.__reachPendingExportIntent = null;
    }
  }, []);

  return (
    <div className="w-full flex flex-col gap-4 sm:gap-6">
      <OperationsHeader
        title="Today's Shift Logs"
        breadcrumbs={[{ label: "Operations" }]}
        logsheetEditorHref={
          showLogsheetEditor ? "/operations/logsheeteditor" : undefined
        }
        onAssignOperator={canAssign ? handleAssignOperator : undefined}
        onOpenPrintModal={handleOpenPrintModal}
        onPrefetchExport={prefetchTodayShiftExportModal}
      />
      {children}
    </div>
  );
}
