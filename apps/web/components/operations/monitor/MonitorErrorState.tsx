"use client";

import React from "react";
import { ErrorState } from "@/components/ui";

export interface MonitorErrorStateProps {
  error: string;
  onRetry: () => void | Promise<void>;
}

export const MonitorErrorState = React.memo(function MonitorErrorState({
  error,
  onRetry,
}: MonitorErrorStateProps) {
  return (
    <div className="py-6">
      <ErrorState
        title="Failed to Load Shift Roster"
        description={error}
        onRetry={onRetry}
      />
    </div>
  );
});
