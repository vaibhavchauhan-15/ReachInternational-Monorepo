"use client";

import { useEffect } from "react";
import * as Sentry from "@sentry/nextjs";
import { ErrorState } from "@/components/ui/ErrorState";
import {
  attemptChunkErrorReload,
  isStaleChunkError,
} from "@/lib/chunk-error-recovery";

export default function RootError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const staleChunk = isStaleChunkError(error);

  useEffect(() => {
    if (staleChunk && attemptChunkErrorReload()) {
      return;
    }
    console.error("[RootError]", error);
    Sentry.captureException(error);
  }, [error, staleChunk]);

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <ErrorState
        title="We encountered an unexpected error"
        description="Something interrupted your request. You can try refreshing the page or navigating back."
        error={error}
        reset={staleChunk ? () => window.location.reload() : reset}
        showHomeLink
        className="max-w-lg"
      />
    </div>
  );
}
