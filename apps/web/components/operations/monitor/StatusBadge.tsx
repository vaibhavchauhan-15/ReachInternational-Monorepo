"use client";

import React from "react";
import { Badge } from "@/components/ui";
import type { TodayShiftMonitorRow } from "@reachinternational/types";
import { getMonitorRowFlags } from "@/lib/operations/monitor-format";

export interface StatusBadgeProps {
  row: Pick<
    TodayShiftMonitorRow,
    "status" | "operator_id" | "machine_health_status" | "machine_status"
  >;
  className?: string;
}

/** Single source of truth for the roster status pill across table + cards. */
export const StatusBadge = React.memo(function StatusBadge({
  row,
  className = "",
}: StatusBadgeProps) {
  const { isUnassigned, isEntered, isBreakdown, isMaintenance } = getMonitorRowFlags(row);
  const variant = isEntered ? "success" : isBreakdown ? "error" : "warning";

  return (
    <Badge
      variant={variant}
      dot
      className={`text-[10px] px-1.5 py-0.5 ${
        isBreakdown
          ? "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
          : isMaintenance || isUnassigned
            ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
            : ""
      } ${className}`}
    >
      {isEntered
        ? "Entered"
        : isBreakdown
          ? "Breakdown"
          : isMaintenance
            ? "Maintenance"
            : isUnassigned
              ? "Unassigned"
              : "Pending"}
    </Badge>
  );
});
