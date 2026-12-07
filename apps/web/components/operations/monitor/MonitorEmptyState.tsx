"use client";

import React from "react";
import { Calendar, UserPlus, ClipboardCheck } from "lucide-react";
import { Button, EmptyState } from "@/components/ui";
import { formatDate } from "@reachinternational/utils";

export interface MonitorEmptyStateProps {
  isDateFiltered: boolean;
  selectedDate: string;
  onReturnToToday: () => void;
  onAssign: () => void;
}

export const MonitorEmptyState = React.memo(function MonitorEmptyState({
  isDateFiltered,
  selectedDate,
  onReturnToToday,
  onAssign,
}: MonitorEmptyStateProps) {
  return (
    <div className="py-6">
      <EmptyState
        icon={<ClipboardCheck className="w-10 h-10 text-sky-500" />}
        title={isDateFiltered ? `No Shift Logs for ${formatDate(selectedDate)}` : "No Shift Roster Found"}
        description={
          isDateFiltered
            ? `No shift logs were recorded or rostered for ${formatDate(selectedDate)}.`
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
              onClick={onAssign}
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
