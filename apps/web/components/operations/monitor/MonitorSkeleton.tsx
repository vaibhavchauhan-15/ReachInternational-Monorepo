import React from "react";

/**
 * Suspense fallback + route loading state. Geometry is identical to the loaded
 * layout (6 KPI cards at h-[84px] → toolbar → roster rows → footer) so swapping
 * in the real roster produces zero layout shift (CLS 0).
 */
export function MonitorSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading shift roster">
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {[1, 2, 3, 4, 5, 6].map((i) => (
          <div
            key={i}
            className="h-[84px] rounded-lg border border-[var(--color-hairline)] dark:border-[#262626] bg-[var(--color-canvas-elevated)] dark:bg-[#171717] p-3 sm:p-3.5 flex flex-col justify-between animate-pulse"
          >
            <div className="flex items-center gap-1.5">
              <div className="h-3.5 w-3.5 rounded-full bg-[var(--color-hairline)] dark:bg-[#262626]" />
              <div className="h-3 w-16 rounded bg-[var(--color-hairline)] dark:bg-[#262626]" />
            </div>
            <div className="h-7 w-12 rounded bg-[var(--color-hairline)] dark:bg-[#262626]" />
          </div>
        ))}
      </div>
      <div className="h-[68px] sm:h-16 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] animate-pulse" />
      <div className="rounded-lg border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] overflow-hidden">
        <div className="h-[30px] border-b border-[var(--color-hairline)] bg-[var(--color-canvas)] animate-pulse" />
        {[1, 2, 3, 4, 5].map((i) => (
          <div
            key={i}
            className="h-[52px] border-b border-[var(--color-hairline)] last:border-b-0 animate-pulse"
          />
        ))}
      </div>
      <div className="h-10 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] animate-pulse" />
    </div>
  );
}
