"use client";

import React from "react";
import type { TodayShiftMonitorRow } from "@reachinternational/types";
import type { User } from "@/lib/types/database";
import type { MorphOriginSource } from "@/components/ui/MorphSurface";
import { getRowKey } from "@/lib/operations/monitor-format";
import { TodayShiftMonitorCard } from "../TodayShiftMonitorCard";

export interface MonitorCardsProps {
  rows: TodayShiftMonitorRow[];
  searchQuery: string;
  canEnterLog: boolean;
  isAdmin?: boolean;
  canEditEntry?: boolean;
  operators?: User[];
  selectedDate?: string;
  isRangeMode?: boolean;
  isPending: boolean;
  onInitiateAssign: (row: TodayShiftMonitorRow, origin?: MorphOriginSource | null) => void;
  onEnterLog: (row: TodayShiftMonitorRow, origin?: MorphOriginSource | null) => void;
  onAddShift?: (row: TodayShiftMonitorRow, origin?: MorphOriginSource | null) => void;
  onReviewFlag?: (row: TodayShiftMonitorRow, origin?: MorphOriginSource | null) => void;
}

/** Mobile (≤640 px) + tablet touch-card list. Presentation only. */
export const MonitorCards = React.memo(function MonitorCards({
  rows,
  searchQuery,
  canEnterLog,
  isAdmin = false,
  canEditEntry,
  operators = [],
  selectedDate,
  isRangeMode = false,
  isPending,
  onInitiateAssign,
  onEnterLog,
  onAddShift,
  onReviewFlag,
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
            canEditEntry={canEditEntry}
            onInitiateAssign={onInitiateAssign}
            onEnterLog={onEnterLog}
            onAddShift={onAddShift}
            onReviewFlag={onReviewFlag}
            selectedDate={selectedDate}
            showDate={isRangeMode}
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
