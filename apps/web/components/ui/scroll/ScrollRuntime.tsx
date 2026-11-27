"use client";

import { useEffect } from "react";
import { retainRootScrollListener, releaseRootScrollListener } from "./useScrollArea";

/**
 * Global scroll activity tracker.
 * Listens to scroll events with { capture: true, passive: true },
 * adds [data-scrolling] to any active scroll container, and removes it
 * after 1 second of inactivity.
 */
export function ScrollRuntime() {
  useEffect(() => {
    retainRootScrollListener();
    return () => {
      releaseRootScrollListener();
    };
  }, []);

  return null;
}
