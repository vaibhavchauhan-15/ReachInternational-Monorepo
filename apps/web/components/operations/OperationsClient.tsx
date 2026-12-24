"use client";

import React, { useCallback } from "react";
import type { MorphOriginSource } from "@/components/ui/MorphSurface";
import { OperationsHeader } from "./OperationsHeader";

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

  const handleAssignOperator = useCallback(() => {
    window.dispatchEvent(new CustomEvent("reach:quick-assign"));
  }, []);
  const handleOpenPrintModal = useCallback((origin?: MorphOriginSource | null) => {
    window.dispatchEvent(
      new CustomEvent("reach:export-print", { detail: { origin: origin ?? null } })
    );
  }, []);

  return (
    <div className="w-full flex flex-col gap-4 sm:gap-6">
      <OperationsHeader
        title="Today's Shift Logs"
        breadcrumbs={[{ label: "Operations" }]}
        onAssignOperator={canAssign ? handleAssignOperator : undefined}
        onOpenPrintModal={handleOpenPrintModal}
      />
      {children}
    </div>
  );
}
