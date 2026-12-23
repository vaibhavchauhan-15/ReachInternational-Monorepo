"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Home } from "lucide-react";
import { ErrorState } from "@/components/ui/ErrorState";

export default function MarketingError({
  error,
  retry,
  reset,
}: {
  error: Error & { digest?: string };
  retry?: () => void;
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[MarketingError]", error);
  }, [error]);

  return (
    <div className="mx-auto max-w-3xl px-4 py-16 sm:px-6 lg:px-8">
      <ErrorState
        title="Unable to load page"
        description="A temporary issue occurred while loading this page. Please try again or return to the homepage."
        error={error}
        retry={retry}
        reset={reset}
        action={
          <Link
            href="/"
            className="inline-flex items-center gap-2 rounded-md border border-[var(--color-hairline,#ebebeb)] dark:border-[#262626] bg-[var(--color-canvas,#fafafa)] dark:bg-[#0a0a0a] px-3 py-1.5 text-xs font-medium text-[var(--color-ink,#171717)] dark:text-[#fafafa] transition hover:bg-[var(--color-hairline-soft-surface,#f5f5f5)]"
          >
            <Home className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to Home</span>
          </Link>
        }
      />
    </div>
  );
}
