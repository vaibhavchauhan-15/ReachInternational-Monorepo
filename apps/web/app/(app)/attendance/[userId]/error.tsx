"use client";

import { RouteErrorFallback } from "@/components/ui/RouteErrorFallback";

export default function AttendanceDetailError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <RouteErrorFallback
      logTag="AttendanceDetailError"
      title="Unable to load attendance record"
      description="We couldn't retrieve the attendance sheet for this operator. Please try again."
      error={error}
      reset={reset}
    />
  );
}
