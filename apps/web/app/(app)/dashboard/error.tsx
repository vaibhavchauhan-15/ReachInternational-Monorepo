"use client";

import { useEffect } from "react";
import { DashboardErrorState } from "@/components/dashboard/shared";

export default function DashboardError({
  error,
  retry,
  reset,
}: {
  error: Error & { digest?: string };
  retry?: () => void;
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[DashboardError]", error);
  }, [error]);

  return <DashboardErrorState error={error} retry={retry} reset={reset} />;
}
