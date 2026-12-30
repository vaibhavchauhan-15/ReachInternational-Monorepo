/**
 * Lightweight intent-prefetch helpers for Operations Export Modal chunks.
 * Triggered on pointer enter / focus / touch start of Export triggers so the
 * modal JS chunk is warm before the user clicks, while keeping ssr: false.
 */

let todayShiftExportPrefetchPromise: Promise<unknown> | null = null;
let runningLogsExportPrefetchPromise: Promise<unknown> | null = null;

export function prefetchTodayShiftExportModal(): void {
  if (typeof window === "undefined") return;
  if (!todayShiftExportPrefetchPromise) {
    todayShiftExportPrefetchPromise = import(
      "@/components/operations/TodayShiftExportModal"
    ).catch(() => {
      todayShiftExportPrefetchPromise = null;
    });
  }
}

export function prefetchRunningLogsExportModal(): void {
  if (typeof window === "undefined") return;
  if (!runningLogsExportPrefetchPromise) {
    runningLogsExportPrefetchPromise = import(
      "@/components/operations/PrintableSupervisorLogsModal"
    ).catch(() => {
      runningLogsExportPrefetchPromise = null;
    });
  }
}
