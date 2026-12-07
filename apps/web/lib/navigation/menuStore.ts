"use client";

import { useSyncExternalStore } from "react";

const MOBILE_MEDIA_QUERY = "(max-width: 767px)";

let isMenuOpen = false;
const listeners = new Set<() => void>();

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function getMenuOpenSnapshot(): boolean {
  return isMenuOpen;
}

export function subscribeMenuOpen(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function openMenu(): void {
  if (isMenuOpen) return;
  isMenuOpen = true;
  notifyListeners();
}

export function closeMenu(): void {
  if (!isMenuOpen) return;
  isMenuOpen = false;
  notifyListeners();
}

export function toggleMenu(): void {
  isMenuOpen = !isMenuOpen;
  notifyListeners();
}

/** React hook subscribing only to the lightweight boolean open state. */
export function useIsMenuOpen(): boolean {
  return useSyncExternalStore(
    subscribeMenuOpen,
    getMenuOpenSnapshot,
    () => false
  );
}

// ---------------------------------------------------------------------------
// Mobile-only viewport subscription (< 768px / Tailwind md breakpoint)
// Ensures desktop viewports incur zero DOM nodes, zero listeners, zero overlays.
// ---------------------------------------------------------------------------

function subscribeMobileViewport(listener: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  const mql = window.matchMedia(MOBILE_MEDIA_QUERY);
  const handleChange = () => {
    if (!mql.matches && isMenuOpen) {
      closeMenu();
    }
    listener();
  };
  if (typeof mql.addEventListener === "function") {
    mql.addEventListener("change", handleChange);
    return () => mql.removeEventListener("change", handleChange);
  }
  mql.addListener(handleChange);
  return () => mql.removeListener(handleChange);
}

function getMobileViewportSnapshot(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia(MOBILE_MEDIA_QUERY).matches;
}

function getMobileViewportServerSnapshot(): boolean {
  return false;
}

/**
 * Returns true only when rendering in a mobile browser viewport (< 768px).
 * Desktop and SSR safely receive false so no mobile overlay mounts on desktop.
 */
export function useIsMobileViewport(): boolean {
  return useSyncExternalStore(
    subscribeMobileViewport,
    getMobileViewportSnapshot,
    getMobileViewportServerSnapshot
  );
}

/** Test-only reset hook to ensure clean isolation between unit checks. */
export function _resetMenuForTesting(): void {
  isMenuOpen = false;
  listeners.clear();
}
