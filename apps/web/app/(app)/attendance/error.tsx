"use client";

import { useEffect } from "react";
import { ErrorState } from "@/components/ui/ErrorState";

export default function AttendanceError({
  error,
  retry,
  reset,
}: {
  error: Error & { digest?: string };
  retry?: () => void;
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[AttendanceError]", error);
  }, [error]);

  return (
    <div className="p-4 sm:p-6 lg:p-8">
      <ErrorState
        title="Unable to load attendance records"
        description="We couldn't retrieve monthly attendance logs. Please verify your connection and try again."
        error={error}
        retry={retry}
        reset={reset}
      />
    </div>
  );
}
