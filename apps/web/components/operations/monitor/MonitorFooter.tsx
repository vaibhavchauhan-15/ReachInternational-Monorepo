"use client";

import React from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui";

export interface MonitorFooterProps {
  shownEnd: number;
  totalCount: number;
  hasMore: boolean;
  isPending: boolean;
  onLoadMore: () => void;
}

/**
 * Roster pagination footer. The count is day-wide (from the RPC summary), never derived
 * from the visible window, and the status line is announced politely so screen readers
 * hear "Showing 50 of 200" after every Load more without stealing focus.
 */
export const MonitorFooter = React.memo(function MonitorFooter({
  shownEnd,
  totalCount,
  hasMore,
  isPending,
  onLoadMore,
}: MonitorFooterProps) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-1 py-1">
      <p
        className="text-[11px] sm:text-xs text-muted-foreground font-medium"
        aria-live="polite"
        aria-atomic="true"
      >
        Showing <span className="font-mono font-semibold text-[var(--color-ink)]">{Math.min(shownEnd, totalCount)}</span> of{" "}
        <span className="font-mono font-semibold text-[var(--color-ink)]">{totalCount}</span> shifts
      </p>

      {hasMore && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onLoadMore}
          disabled={isPending}
          aria-busy={isPending}
          className="min-h-[44px] lg:min-h-9 px-4 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <span>{isPending ? "Loading more..." : "Load more"}</span>
          <ChevronDown size={14} className="shrink-0" />
        </Button>
      )}
    </div>
  );
});
