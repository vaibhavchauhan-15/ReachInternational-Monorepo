"use client";

import { RouteErrorFallback } from "@/components/ui/RouteErrorFallback";

export default function MachineDetailError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <RouteErrorFallback
      logTag="MachineDetailError"
      title="Unable to load machine workspace"
      description="We couldn't retrieve this machine's telemetry, service logs, or assignment details. Please try again."
      error={error}
      reset={reset}
    />
  );
}
