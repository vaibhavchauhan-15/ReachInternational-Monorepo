"use client";

import React, { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, RotateCcw, Home, Loader2 } from "lucide-react";
import { classifyError } from "@reachinternational/utils";
import { Button } from "./Button";

export interface ErrorStateProps {
  title?: string;
  description?: string;
  error?: unknown;
  retry?: () => void;
  reset?: () => void;
  onRetry?: () => void | Promise<void>;
  action?: React.ReactNode;
  showHomeLink?: boolean;
  className?: string;
}

const DEFAULT_DESCRIPTION =
  "An unexpected error occurred while loading this view. Please try again or return to the dashboard.";

const NEXT_RSC_BOILERPLATE_RE =
  /an error occurred in the server components render|omitted in production builds/i;

function resolveErrorDescription(error: unknown, customDescription?: string): string {
  const hasCustomDescription =
    typeof customDescription === "string" &&
    customDescription.trim().length > 0 &&
    customDescription !== DEFAULT_DESCRIPTION;

  const rawMessage =
    typeof error === "string"
      ? error.trim()
      : error && typeof error === "object" && "message" in error && typeof (error as { message?: unknown }).message === "string"
      ? String((error as { message: string }).message).trim()
      : "";

  const isNextBoilerplate = !rawMessage || NEXT_RSC_BOILERPLATE_RE.test(rawMessage);
  const classified = error ? classifyError(error) : null;

  if (hasCustomDescription) {
    // Surface transient network/timeout hints clearly while preserving the route's friendly context.
    if (classified && (classified.classification === "network" || classified.classification === "timeout")) {
      return classified.message;
    }
    return customDescription;
  }

  if (typeof error === "string" && rawMessage && !isNextBoilerplate) {
    return classified && classified.classification !== "generic" ? classified.message : rawMessage;
  }

  if (classified) {
    return classified.message;
  }

  return customDescription || DEFAULT_DESCRIPTION;
}

export function ErrorState({
  title = "Something went wrong",
  description = DEFAULT_DESCRIPTION,
  error,
  retry,
  reset,
  onRetry,
  action,
  showHomeLink = false,
  className = "",
}: ErrorStateProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [isAsyncRetrying, setIsAsyncRetrying] = useState(false);

  const canRetry = Boolean(onRetry || retry || reset);
  const isRetrying = isPending || isAsyncRetrying;
  const displayMessage = resolveErrorDescription(error, description);
  const digest =
    error && typeof error === "object" && "digest" in error && typeof (error as { digest?: unknown }).digest === "string"
      ? (error as { digest: string }).digest
      : null;

  const handleRetryClick = async () => {
    if (isRetrying) return;
    if (onRetry) {
      setIsAsyncRetrying(true);
      try {
        await onRetry();
      } finally {
        setIsAsyncRetrying(false);
      }
      return;
    }
    if (retry) {
      startTransition(() => {
        retry();
      });
      return;
    }
    if (reset) {
      startTransition(() => {
        router.refresh();
        reset();
      });
    }
  };

  return (
    <div
      role="alert"
      aria-live="assertive"
      className={`flex min-h-[320px] w-full flex-col items-center justify-center rounded-xl border border-[var(--color-hairline,#ebebeb)] dark:border-[#262626] bg-[var(--color-surface,#ffffff)] dark:bg-[#171717] p-8 text-center shadow-sm ${className}`}
    >
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-rose-500/10 text-rose-600 dark:text-rose-400">
        <AlertTriangle className="h-6 w-6" aria-hidden="true" />
      </div>

      <h3 className="mt-4 text-base font-semibold text-[var(--color-ink,#171717)] dark:text-[#fafafa]">
        {title}
      </h3>

      <p className="mt-1.5 max-w-md text-sm text-[var(--color-mute,#737373)] dark:text-[#a3a3a3]">
        {displayMessage}
      </p>

      {digest && (
        <p className="mt-2 font-mono text-[11px] text-[var(--color-mute,#737373)] dark:text-[#a3a3a3]">
          Ref: {digest}
        </p>
      )}

      {(canRetry || action || showHomeLink) && (
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          {canRetry && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isRetrying}
              onClick={() => {
                void handleRetryClick();
              }}
              className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-2 border-[var(--color-hairline,#ebebeb)] dark:border-[#262626]"
            >
              {isRetrying ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
              )}
              <span>{isRetrying ? "Retrying..." : "Try Again"}</span>
            </Button>
          )}

          {action}

          {showHomeLink && (
            <Link
              href="/dashboard"
              className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-2 rounded-md border border-[var(--color-hairline,#ebebeb)] dark:border-[#262626] bg-[var(--color-canvas,#fafafa)] dark:bg-[#0a0a0a] px-3 py-1.5 text-xs font-medium text-[var(--color-ink,#171717)] dark:text-[#fafafa] transition hover:bg-[var(--color-hairline-soft-surface,#f5f5f5)]"
            >
              <Home className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Back to Dashboard</span>
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
