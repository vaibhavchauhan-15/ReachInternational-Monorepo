"use client";

import React from "react";
import { Calendar, UserPlus, ClipboardCheck, RotateCcw, SearchX } from "lucide-react";
import { Button, EmptyState, captureMorphOrigin, type MorphOriginSource } from "@/components/ui";
import { formatDate } from "@reachinternational/utils";

export interface MonitorEmptyStateProps {
  isDateFiltered: boolean;
  selectedDate: string;
  endDate?: string;
  searchQuery?: string;
  hasActiveFilters?: boolean;
  onClearSearch?: () => void;
  onResetFilters?: () => void;
  onReturnToToday: () => void;
  onAssign: (origin?: MorphOriginSource | null) => void;
}

export const MonitorEmptyState = React.memo(function MonitorEmptyState({
  isDateFiltered,
  selectedDate,
  endDate,
  searchQuery = "",
  hasActiveFilters = false,
  onClearSearch,
  onResetFilters,
  onReturnToToday,
  onAssign,
}: MonitorEmptyStateProps) {
  const hasSearch = searchQuery.trim() !== "";
  const isRange = Boolean(endDate && endDate > selectedDate);
  const datePeriodLabel = isRange && endDate
    ? `${formatDate(selectedDate)} – ${formatDate(endDate)}`
    : formatDate(selectedDate);

  if (hasSearch && onClearSearch) {
    return (
      <div className="py-6">
        <EmptyState
          icon={<SearchX className="w-10 h-10 text-muted-foreground" />}
          title="No Matching Shifts"
          description={`No shift assignments found matching "${searchQuery}". Try adjusting your keywords or clearing the search.`}
          action={
            <Button
              variant="outline"
              size="sm"
              onClick={onClearSearch}
              className="mt-2 flex items-center gap-1.5 min-h-[44px] lg:min-h-0 px-4 text-xs font-semibold cursor-pointer"
            >
              <RotateCcw size={14} />
              <span>Clear Search</span>
            </Button>
          }
        />
      </div>
    );
  }

  if (hasActiveFilters && onResetFilters) {
    return (
      <div className="py-6">
        <EmptyState
          icon={<ClipboardCheck className="w-10 h-10 text-sky-500" />}
          title="No Shifts for Active Filters"
          description="No shift assignments match your selected filter criteria. Reset filters to see all shifts."
          action={
            <Button
              variant="outline"
              size="sm"
              onClick={onResetFilters}
              className="mt-2 flex items-center gap-1.5 min-h-[44px] lg:min-h-0 px-4 text-xs font-semibold cursor-pointer"
            >
              <RotateCcw size={14} />
              <span>Reset Filters</span>
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="py-6">
      <EmptyState
        icon={<ClipboardCheck className="w-10 h-10 text-sky-500" />}
        title={isDateFiltered ? `No Shift Logs for ${datePeriodLabel}` : "No Shift Roster Found"}
        description={
          isDateFiltered
            ? `No shift logs were recorded or rostered for ${datePeriodLabel}.`
            : "No active machines with assigned operators and shift codes found for today."
        }
        action={
          isDateFiltered ? (
            <Button
              variant="outline"
              size="sm"
              onClick={onReturnToToday}
              className="mt-2 flex items-center gap-1.5 min-h-[44px] lg:min-h-0 px-4 text-xs font-semibold cursor-pointer"
            >
              <Calendar size={14} />
              <span>Return to Today</span>
            </Button>
          ) : (
            <Button
              variant="primary"
              size="sm"
              onClick={(e) => onAssign(captureMorphOrigin(e))}
              className="mt-2 flex items-center gap-1.5 min-h-[44px] lg:min-h-0 px-4 text-xs font-semibold cursor-pointer"
            >
              <UserPlus size={14} />
              <span>Assign Personnel</span>
            </Button>
          )
        }
      />
    </div>
  );
});
