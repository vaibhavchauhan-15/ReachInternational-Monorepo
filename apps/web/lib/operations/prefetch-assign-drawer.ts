/**
 * Lightweight intent-prefetch utility for the AssignOperatorDrawer chunk.
 * Triggered on pointer enter / focus / touch start of Operations assign triggers
 * so the JS chunk is warm before the user clicks, while keeping ssr: false.
 */

let assignDrawerPrefetchPromise: Promise<unknown> | null = null;

export function prefetchAssignDrawer(): void {
  if (typeof window === "undefined") return;
  if (!assignDrawerPrefetchPromise) {
    assignDrawerPrefetchPromise = import(
      "@/components/assignments/AssignOperatorDrawer"
    ).catch(() => {
      // Allow retry if a transient network/chunk error occurred.
      assignDrawerPrefetchPromise = null;
    });
  }
}
