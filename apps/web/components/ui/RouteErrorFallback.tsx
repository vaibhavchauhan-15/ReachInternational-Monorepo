"use client";

import { useEffect } from "react";
import { ErrorState } from "@/components/ui/ErrorState";

interface RouteErrorFallbackProps {
  logTag: string;
  title: string;
  description: string;
  error: Error & { digest?: string };
  reset: () => void;
  showHomeLink?: boolean;
}

export function RouteErrorFallback({
  logTag,
  title,
  description,
  error,
  reset,
  showHomeLink = true,
}: RouteErrorFallbackProps) {
  useEffect(() => {
    console.error(`[${logTag}]`, error);
  }, [logTag, error]);

  return (
    <div className="p-4 sm:p-6 lg:p-8">
      <ErrorState
        title={title}
        description={description}
        error={error}
        reset={reset}
        showHomeLink={showHomeLink}
      />
    </div>
  );
}
