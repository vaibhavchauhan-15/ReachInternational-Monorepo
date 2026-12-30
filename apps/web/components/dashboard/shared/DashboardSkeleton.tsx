import React from "react";
import type { DashboardRole } from "@reachinternational/types";
import { Skeleton } from "@/components/ui/Skeleton";
import { Card } from "@/components/ui/Card";

export function DashboardShellSkeleton({
  kpiCount = 6,
  role,
}: {
  kpiCount?: number;
  role?: DashboardRole;
}) {
  const rowCardCount = Math.max(2, Math.min(kpiCount - 2, 4));
  const isOperator = role === "operator";
  return (
    <div className="w-full max-w-7xl mx-auto space-y-4 sm:space-y-5 animate-pulse">
      {/* Header Skeleton */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between pb-3 border-b border-[var(--color-hairline)]">
        <div>
          <Skeleton className="h-7 w-48 sm:w-64 rounded-md" />
        </div>
        <Skeleton className="hidden sm:block h-8 w-44 rounded-md" />
      </div>

      {isOperator ? (
        <div className="space-y-4">
          <Card className="p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <Skeleton className="h-5 w-44 rounded" />
              <Skeleton className="h-6 w-24 rounded-full" />
            </div>
            <Skeleton className="h-14 w-full rounded-[var(--radius-sm)]" />
          </Card>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-3 sm:gap-3.5 lg:gap-4">
            <Card className="md:col-span-2 lg:col-span-7 p-4 sm:p-5 space-y-4">
              <Skeleton className="h-5 w-40 rounded" />
              <Skeleton className="h-44 w-full rounded-[var(--radius-sm)]" />
            </Card>
            <Card className="md:col-span-1 lg:col-span-5 p-4 sm:p-5 space-y-4">
              <Skeleton className="h-5 w-36 rounded" />
              <Skeleton className="h-44 w-full rounded-[var(--radius-sm)]" />
            </Card>
            {[0, 1, 2].map((i) => (
              <Card key={i} className="md:col-span-1 lg:col-span-4 p-4 sm:p-5 space-y-4">
                <Skeleton className="h-5 w-36 rounded" />
                <Skeleton className="h-36 w-full rounded-[var(--radius-sm)]" />
              </Card>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
        <Skeleton className="h-3.5 w-52 rounded" />
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-3 sm:gap-3.5 lg:gap-4">
          <Card className="md:col-span-2 lg:col-span-7 p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--color-hairline)]">
              <Skeleton className="h-5 w-48 rounded" />
              <div className="flex items-center gap-2">
                <Skeleton className="h-7 w-20 rounded-full" />
                <Skeleton className="h-7 w-16 rounded-full" />
              </div>
            </div>
            <Skeleton className="h-44 w-full rounded-[var(--radius-sm)]" />
          </Card>

          <Card className="md:col-span-2 lg:col-span-5 p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--color-hairline)]">
              <Skeleton className="h-5 w-40 rounded" />
              <div className="flex items-center gap-2">
                <Skeleton className="h-7 w-20 rounded-full" />
                <Skeleton className="h-7 w-14 rounded-full" />
              </div>
            </div>
            <Skeleton className="h-44 w-full rounded-[var(--radius-sm)]" />
          </Card>

          {Array.from({ length: rowCardCount }).map((_, idx) => (
            <Card key={idx} className="md:col-span-1 lg:col-span-6 p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--color-hairline)]">
                <Skeleton className="h-5 w-44 rounded" />
                <div className="flex items-center gap-2">
                  <Skeleton className="h-7 w-20 rounded-full" />
                  <Skeleton className="h-7 w-16 rounded-full" />
                </div>
              </div>
              <Skeleton className="h-44 w-full rounded-[var(--radius-sm)]" />
            </Card>
          ))}
        </div>
        </div>
      )}
    </div>
  );
}
