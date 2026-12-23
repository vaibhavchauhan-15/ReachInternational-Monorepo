"use client";

import { RouteErrorFallback } from "@/components/ui/RouteErrorFallback";

export default function AuditDetailError({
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
      logTag="AuditDetailError"
      title="Unable to load audit event"
      description="We couldn't retrieve this audit event payload. Please retry or return to the audit log."
      error={error}
      retry={retry}
      reset={reset}
    />
  );
}
