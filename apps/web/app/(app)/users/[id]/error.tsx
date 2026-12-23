"use client";

import { RouteErrorFallback } from "@/components/ui/RouteErrorFallback";

export default function UserDetailError({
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
      logTag="UserDetailError"
      title="Unable to load employee profile"
      description="We couldn't retrieve this personnel record. Please check your connection and try again."
      error={error}
      retry={retry}
      reset={reset}
    />
  );
}
