"use client";

import { useEffect } from "react";
import { ErrorState } from "@/components/ui/ErrorState";

interface RouteErrorFallbackProps {
  logTag: string;
  title: string;
  description: string;
  error: unknown;
  retry?: () => void;
  reset: () => void;
  showHomeLink?: boolean;
}

export function RouteErrorFallback({
  logTag,
  title,
  description,
  error,
  retry,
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
        retry={retry}
        reset={reset}
        showHomeLink={showHomeLink}
      />
    </div>
  );
}
