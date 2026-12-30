/**
 * Lightweight intent-prefetch utility for Shift Entry modal & client shift context.
 * Triggered on pointer enter / focus / touch start of Operations Enter/Edit Shift buttons
 * so both the JS chunk and fleet+client shift configs are warm before the user clicks.
 */

import { getOrFetchShiftEntryContext } from "@/lib/cache/client-shifts-cache";

let shiftEntryModalPrefetchPromise: Promise<unknown> | null = null;
let editLogModalPrefetchPromise: Promise<unknown> | null = null;

export function prefetchShiftEntryModalAndContext(): void {
  if (typeof window === "undefined") return;
  if (!shiftEntryModalPrefetchPromise) {
    shiftEntryModalPrefetchPromise = import(
      "@/components/operations/AssistedShiftEntryModal"
    ).catch(() => {
      shiftEntryModalPrefetchPromise = null;
    });
  }
  void getOrFetchShiftEntryContext(false);
}

export function prefetchEditLogModalAndContext(): void {
  if (typeof window === "undefined") return;
  if (!editLogModalPrefetchPromise) {
    editLogModalPrefetchPromise = import(
      "@/components/operations/modals/OperationsEditLogModal"
    ).catch(() => {
      editLogModalPrefetchPromise = null;
    });
  }
  void getOrFetchShiftEntryContext(false);
}
