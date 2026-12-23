"use client";

import { RouteErrorFallback } from "@/components/ui/RouteErrorFallback";

export default function ClientDetailError({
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
      logTag="ClientDetailError"
      title="Unable to load client details"
      description="We couldn't retrieve this client profile or site assignments. Please retry or return to the directory."
      error={error}
      retry={retry}
      reset={reset}
    />
  );
}
