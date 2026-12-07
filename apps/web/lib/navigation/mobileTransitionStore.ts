"use client";

import { useSyncExternalStore } from "react";
import { NAV_ITEMS } from "@reachinternational/permissions";
import { resolveParentRoute } from "@/lib/navigation";

export type MobileTransitionDirection =
  | "forward"
  | "back"
  | "tab-left"
  | "tab-right"
  | "fade"
  | "none";

export interface MobileNavState {
  /** Sequence counter incremented on commit so CSS animations replay cleanly */
  sequence: number;
  direction: MobileTransitionDirection;
  activePath: string;
  isNavigating: boolean;
  /** True only after navigation exceeds PROGRESS_DELAY_MS so fast hits never flicker */
  showProgressBar: boolean;
}

const PROGRESS_DELAY_MS = 85;
const INTENT_TTL_MS = 4000;

/** Canonical tab rank derived directly from @reachinternational/permissions NAV_ITEMS */
const PRIMARY_TAB_RANK: Record<string, number> = (() => {
  const rank: Record<string, number> = {};
  NAV_ITEMS.forEach((item, index) => {
    rank[normalizePath(item.href)] = index;
  });
  rank["/profile"] = NAV_ITEMS.length;
  return rank;
})();

export function normalizePath(hrefOrPath: string): string {
  const noQuery = hrefOrPath.split("?")[0]?.split("#")[0] || "/";
  if (noQuery.length > 1 && noQuery.endsWith("/")) {
    return noQuery.slice(0, -1);
  }
  return noQuery || "/";
}

function getPathSegments(path: string): string[] {
  return normalizePath(path).split("/").filter(Boolean);
}

function resolveTabRank(path: string): number | undefined {
  const norm = normalizePath(path);
  if (norm in PRIMARY_TAB_RANK) return PRIMARY_TAB_RANK[norm];
  const segments = getPathSegments(norm);
  if (segments.length > 0) {
    const root = `/${segments[0]}`;
    if (root in PRIMARY_TAB_RANK) return PRIMARY_TAB_RANK[root];
  }
  return undefined;
}

/**
 * Classifies the natural directional animation between `fromPath` and `toPath`.
 */
export function classifyMobileRouteDirection(
  fromPath: string,
  toPath: string,
  explicitDirection?: MobileTransitionDirection
): MobileTransitionDirection {
  const fromNorm = normalizePath(fromPath);
  const toNorm = normalizePath(toPath);

  if (explicitDirection && explicitDirection !== "none") {
    return explicitDirection;
  }

  if (fromNorm === toNorm) {
    return "fade";
  }

  const fromDepth = getPathSegments(fromNorm).length;
  const toDepth = getPathSegments(toNorm).length;

  // True hierarchical descendant drill-down (e.g. /machines -> /machines/123, /dashboard -> /dashboard/logs)
  if (
    toNorm.startsWith(`${fromNorm}/`) ||
    (toDepth > 1 && resolveParentRoute(toNorm) === fromNorm)
  ) {
    return "forward";
  }

  // True hierarchical ancestor return (e.g. /machines/123 -> /machines, /dashboard/logs -> /dashboard)
  if (
    fromNorm.startsWith(`${toNorm}/`) ||
    (fromDepth > 1 && resolveParentRoute(fromNorm) === toNorm)
  ) {
    return "back";
  }

  // Distinct peer top-level routes: glide along canonical tab order
  if (fromDepth <= 1 && toDepth <= 1) {
    const fromRank = resolveTabRank(fromNorm);
    const toRank = resolveTabRank(toNorm);
    if (fromRank !== undefined && toRank !== undefined && fromRank !== toRank) {
      return toRank > fromRank ? "tab-left" : "tab-right";
    }
    return "fade";
  }

  if (toDepth > fromDepth) return "forward";
  if (toDepth < fromDepth) return "back";
  return "fade";
}

let state: MobileNavState = {
  sequence: 0,
  direction: "none",
  activePath: "/dashboard",
  isNavigating: false,
  showProgressBar: false,
};

let pendingIntent: {
  targetPath: string;
  direction: MobileTransitionDirection;
  timestamp: number;
} | null = null;

let progressTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

function clearProgressTimer(): void {
  if (progressTimer !== null) {
    clearTimeout(progressTimer);
    progressTimer = null;
  }
}

/**
 * Call synchronously on link/back tap before Next.js starts transitioning.
 * Pre-classifies transition direction and starts a debounced progress bar timer.
 */
export function markMobileNavIntent(
  targetHref: string,
  explicitDirection?: MobileTransitionDirection
): void {
  const targetPath = normalizePath(targetHref);
  const currentPath = normalizePath(state.activePath);

  if (targetPath === currentPath && !hrefHasDifferentQuery(targetHref)) {
    return;
  }

  const direction = classifyMobileRouteDirection(
    currentPath,
    targetPath,
    explicitDirection
  );

  pendingIntent = {
    targetPath,
    direction,
    timestamp: Date.now(),
  };

  clearProgressTimer();
  state = {
    ...state,
    isNavigating: true,
    showProgressBar: false,
  };
  notify();

  progressTimer = setTimeout(() => {
    progressTimer = null;
    if (state.isNavigating && !state.showProgressBar) {
      state = {
        ...state,
        showProgressBar: true,
      };
      notify();
    }
  }, PROGRESS_DELAY_MS);
}

function hrefHasDifferentQuery(href: string): boolean {
  if (typeof window === "undefined") return false;
  const qIndex = href.indexOf("?");
  if (qIndex === -1) return false;
  return href.slice(qIndex) !== window.location.search;
}

/**
 * Called by MobileRouteTransitionShell when `usePathname()` commits the new route.
 */
export function commitMobileRouteChange(nextPathname: string): MobileNavState {
  const nextPath = normalizePath(nextPathname);
  const prevPath = normalizePath(state.activePath);

  clearProgressTimer();

  if (nextPath === prevPath) {
    if (state.isNavigating || state.showProgressBar) {
      state = {
        ...state,
        isNavigating: false,
        showProgressBar: false,
      };
      notify();
    }
    return state;
  }

  const now = Date.now();
  let direction: MobileTransitionDirection;

  if (
    pendingIntent &&
    now - pendingIntent.timestamp <= INTENT_TTL_MS &&
    (pendingIntent.targetPath === nextPath ||
      pendingIntent.direction === "back" ||
      pendingIntent.direction === "forward")
  ) {
    direction = pendingIntent.direction;
  } else {
    direction = classifyMobileRouteDirection(prevPath, nextPath);
  }

  pendingIntent = null;
  state = {
    sequence: state.sequence + 1,
    direction,
    activePath: nextPath,
    isNavigating: false,
    showProgressBar: false,
  };
  notify();
  return state;
}

/** Initialize the first observed path without playing an entrance animation */
export function syncInitialMobilePath(initialPathname: string): void {
  const norm = normalizePath(initialPathname);
  if (state.sequence === 0 && state.activePath !== norm) {
    state = {
      ...state,
      activePath: norm,
    };
  }
}

export function clearMobileNavPending(): void {
  clearProgressTimer();
  pendingIntent = null;
  if (state.isNavigating || state.showProgressBar) {
    state = {
      ...state,
      isNavigating: false,
      showProgressBar: false,
    };
    notify();
  }
}

export function getMobileNavSnapshot(): MobileNavState {
  return state;
}

const SERVER_SNAPSHOT: MobileNavState = {
  sequence: 0,
  direction: "none",
  activePath: "/dashboard",
  isNavigating: false,
  showProgressBar: false,
};

export function subscribeMobileNav(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useMobileNavState(): MobileNavState {
  return useSyncExternalStore(
    subscribeMobileNav,
    getMobileNavSnapshot,
    () => SERVER_SNAPSHOT
  );
}

/** Test-only reset helper for deterministic VM tests */
export function _resetMobileTransitionForTesting(initialPath = "/dashboard"): void {
  clearProgressTimer();
  pendingIntent = null;
  state = {
    sequence: 0,
    direction: "none",
    activePath: normalizePath(initialPath),
    isNavigating: false,
    showProgressBar: false,
  };
  listeners.clear();
}
