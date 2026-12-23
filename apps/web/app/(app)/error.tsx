"use client";

import { useEffect, useTransition } from "react";
import * as Sentry from "@sentry/nextjs";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, RotateCcw, Home, Loader2 } from "lucide-react";
import { Button } from "@/components/ui";
import {
  attemptChunkErrorReload,
  isStaleChunkError,
} from "@/lib/chunk-error-recovery";

export default function AppError({
  error,
  retry,
  reset,
}: {
  error: Error & { digest?: string };
  retry?: () => void;
  reset: () => void;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const staleChunk = isStaleChunkError(error);

  useEffect(() => {
    if (staleChunk && attemptChunkErrorReload()) {
      return;
    }
    Sentry.captureException(error);
    // Log safe diagnostics to client console without leaking secrets to the DOM
    console.error("[AppError] Captured unhandled error boundary exception:", {
      message: error.message,
      digest: error.digest,
      timestamp: new Date().toISOString(),
    });
  }, [error, staleChunk]);

  const handleRetry = () => {
    if (isPending) return;
    if (staleChunk) {
      window.location.reload();
      return;
    }
    startTransition(() => {
      if (retry) {
        retry();
      } else {
        router.refresh();
        reset();
      }
    });
  };

  return (
    <div className="min-h-[60vh] flex items-center justify-center p-4 sm:p-6">
      <div className="max-w-md w-full rounded-2xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-6 sm:p-8 text-center shadow-sm">
        <div className="inline-flex h-12 w-12 items-center justify-center rounded-xl bg-rose-500/10 text-rose-500 mb-4">
          <AlertCircle className="h-6 w-6" />
        </div>

        <h2 className="text-base sm:text-lg font-bold text-[var(--color-ink)] mb-2">
          Unable to load section
        </h2>

        <p className="text-xs sm:text-sm text-[var(--color-ink-muted)] mb-6">
          A temporary issue occurred while loading this view. Your existing data remains safe.
        </p>

        {error.digest && (
          <div className="mb-6 px-3 py-1.5 rounded-lg bg-[var(--color-canvas)] border border-[var(--color-hairline)] text-[11px] font-mono text-[var(--color-ink-muted)] inline-block">
            Ref: {error.digest}
          </div>
        )}

        <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
          <Button
            variant="primary"
            disabled={isPending}
            icon={isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
            onClick={handleRetry}
            className="w-full sm:w-auto min-h-[44px] justify-center"
          >
            {isPending ? "Retrying..." : "Try again"}
          </Button>

          <Link
            href="/dashboard"
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] text-xs font-semibold text-[var(--color-ink)] hover:bg-[var(--color-canvas)] transition-colors min-h-[44px]"
          >
            <Home className="h-4 w-4" />
            Back to Dashboard
          </Link>
        </div>
      </div>
    </div>
  );
}
