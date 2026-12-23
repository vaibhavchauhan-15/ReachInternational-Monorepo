"use client";

import { useEffect } from "react";
import { ErrorState } from "@/components/ui/ErrorState";

export default function ApprovalsError({
  error,
  retry,
  reset,
}: {
  error: Error & { digest?: string };
  retry?: () => void;
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[ApprovalsError]", error);
  }, [error]);

  return (
    <div className="p-4 sm:p-6 lg:p-8">
      <ErrorState
        title="Unable to load approvals"
        description="We couldn't retrieve the approvals queue. Please try again."
        error={error}
        retry={retry}
        reset={reset}
        showHomeLink
      />
    </div>
  );
}
