"use client";

import { RouteErrorFallback } from "@/components/ui/RouteErrorFallback";

export default function AttendanceDetailError({
  error,
  retry,
  reset,
}: {
  error: Error & { digest?: string };
  retry?: () => void;
  reset: () => void;
}) {
  return (
    <RouteErrorFallback
      logTag="AttendanceDetailError"
      title="Unable to load attendance record"
      description="We couldn't retrieve the attendance sheet for this operator. Please try again."
      error={error}
      retry={retry}
      reset={reset}
    />
  );
}
