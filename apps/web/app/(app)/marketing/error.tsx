"use client";

import { useEffect } from "react";
import { ErrorState } from "@/components/ui/ErrorState";

export default function MarketingWorkspaceError({
  error,
  retry,
  reset,
}: {
  error: Error & { digest?: string };
  retry?: () => void;
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[MarketingWorkspaceError]", error);
  }, [error]);

  return (
    <div className="p-4 sm:p-6 lg:p-8">
      <ErrorState
        title="Unable to load marketing catalog"
        description="We couldn't retrieve catalog equipment or enquiries. Please try again."
        error={error}
        retry={retry}
        reset={reset}
        showHomeLink
      />
    </div>
  );
}
