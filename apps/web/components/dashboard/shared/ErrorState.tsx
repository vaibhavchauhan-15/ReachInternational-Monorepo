"use client";

import React, { useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, RotateCcw, Loader2 } from "lucide-react";
import { classifyError } from "@reachinternational/utils";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";

interface DashboardErrorStateProps {
  error?: unknown;
  retry?: () => void;
  reset?: () => void;
  title?: string;
  message?: string;
}

export function DashboardErrorState({
  error,
  retry,
  reset,
  title = "Failed to load dashboard data",
  message = "An error occurred while communicating with the telemetry service. Please try reloading.",
}: DashboardErrorStateProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const classified = error ? classifyError(error) : null;
  const displayMessage =
    classified && (classified.classification === "network" || classified.classification === "timeout")
      ? classified.message
      : message;
  const digest =
    error && typeof error === "object" && "digest" in error && typeof (error as { digest?: unknown }).digest === "string"
      ? (error as { digest: string }).digest
      : null;
  const canRetry = Boolean(retry || reset);

  const handleRetry = () => {
    if (isPending) return;
    if (retry) {
      startTransition(() => {
        retry();
      });
    } else if (reset) {
      startTransition(() => {
        router.refresh();
        reset();
      });
    }
  };

  return (
    <div className="max-w-xl mx-auto py-10 px-4">
      <Card className="p-6 sm:p-8 text-center space-y-4 border-rose-500/20 bg-[var(--color-canvas-elevated)] rounded-[var(--radius-md)] shadow-whisper">
        <div className="w-12 h-12 mx-auto rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center">
          <AlertTriangle className="w-6 h-6" />
        </div>

        <div>
          <h2 className="text-base sm:text-lg font-bold text-[var(--color-ink)]">
            {title}
          </h2>
          <p className="text-xs sm:text-sm text-[var(--color-mute)] mt-1.5 max-w-sm mx-auto leading-normal">
            {displayMessage}
          </p>
          {digest && (
            <p className="mt-2 font-mono text-[11px] text-[var(--color-mute)]">
              Ref: {digest}
            </p>
          )}
        </div>

        {canRetry && (
          <div className="pt-2">
            <Button
              onClick={handleRetry}
              disabled={isPending}
              variant="outline"
              size="sm"
              className="inline-flex items-center gap-2 border-[var(--color-hairline)] min-h-[44px] px-4 text-xs font-semibold"
            >
              {isPending ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RotateCcw className="w-3.5 h-3.5" />
              )}
              <span>{isPending ? "Retrying..." : "Retry"}</span>
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}
