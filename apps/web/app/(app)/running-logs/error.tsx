"use client";

import { useEffect } from "react";
import { ErrorState } from "@/components/ui/ErrorState";

export default function RunningLogsError({
  error,
  retry,
  reset,
}: {
  error: Error & { digest?: string };
  retry?: () => void;
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[RunningLogsError]", error);
  }, [error]);

  return (
    <div className="p-4 sm:p-6 lg:p-8">
      <ErrorState
        title="Unable to load running logs"
        description="We couldn't retrieve daily running hour records. Please try again."
        error={error}
        retry={retry}
        reset={reset}
        showHomeLink
      />
    </div>
  );
}
