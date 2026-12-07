"use client";

import React from "react";
import type { TodayShiftMonitorRow } from "@reachinternational/types";
import type { User } from "@/lib/types/database";
import { getRowKey } from "@/lib/operations/monitor-format";
import { TodayShiftMonitorCard } from "../TodayShiftMonitorCard";

export interface MonitorCardsProps {
  rows: TodayShiftMonitorRow[];
  searchQuery: string;
  canEnterLog: boolean;
  isAdmin?: boolean;
  operators?: User[];
  selectedDate?: string;
  isPending: boolean;
  onInitiateAssign: (row: TodayShiftMonitorRow) => void;
  onEnterLog: (row: TodayShiftMonitorRow) => void;
}

/** Mobile (≤640 px) + tablet touch-card list. Presentation only. */
export const MonitorCards = React.memo(function MonitorCards({
  rows,
  searchQuery,
  canEnterLog,
  isAdmin = false,
  operators = [],
  selectedDate,
  isPending,
  onInitiateAssign,
  onEnterLog,
}: MonitorCardsProps) {
  return (
    <div className="block lg:hidden space-y-2" aria-busy={isPending}>
      {rows.length === 0 ? (
        <div className="text-center text-muted-foreground text-xs py-8">No matching shifts found</div>
      ) : (
        rows.map((row, idx) => (
          <TodayShiftMonitorCard
            key={getRowKey(row, idx)}
            row={row}
            idx={idx}
            searchQuery={searchQuery}
            canEnterLog={canEnterLog}
            isAdmin={isAdmin}
            onInitiateAssign={onInitiateAssign}
            onEnterLog={onEnterLog}
            selectedDate={selectedDate}
            operators={operators}
          />
        ))
      )}

      {isPending && rows.length > 0 && (
        <div aria-hidden="true" className="h-[220px] rounded-lg border border-[var(--color-hairline)] bg-[var(--color-canvas)] animate-pulse" />
      )}
    </div>
  );
});
