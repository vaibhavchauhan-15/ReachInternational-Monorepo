/**
 * ReachInternational Mobile — Scroll Chrome & Offline Banner External Stores
 *
 * Pure JS state machines + `useSyncExternalStore` bindings so:
 * - Scroll hide/unhide decisions happen with zero per-frame React re-renders
 * - Discrete visibility changes (`visible <-> hidden`) synchronize `MobileHeader`
 *   and `MobileBottomNav` across the entire app
 * - `MobileHeader` reads `OfflineBanner` visibility without subscribing to raw
 *   offline queue arrays on every screen
 */

import { useSyncExternalStore } from 'react';

export const SCROLL_CHROME_HIDE_DELTA = 14;
export const SCROLL_CHROME_SHOW_DELTA = 10;
export const SCROLL_CHROME_TOP_REVEAL_Y = 18;
export const SCROLL_CHROME_HIDE_MIN_Y = 36;
export const SCROLL_CHROME_MIN_OVERFLOW = 48;

export interface ScrollTrackerState {
  lastY: number;
  accumulatedDelta: number;
  hasSample: boolean;
}

export interface ScrollSample {
  y: number;
  contentHeight?: number;
  layoutHeight?: number;
  isHorizontal?: boolean;
}

export type ScrollChromeAction = 'show' | 'hide' | null;

export function createInitialScrollTrackerState(): ScrollTrackerState {
  return {
    lastY: 0,
    accumulatedDelta: 0,
    hasSample: false,
  };
}

/**
 * Pure directional scroll evaluator with overscroll clamping & hysteresis.
 * - Scrolling main content upward (`y` increasing, `dy > 0`) => `'hide'`
 * - Scrolling main content downward (`y` decreasing, `dy < 0`) => `'show'`
 * - Near top (`y <= 18`) or non-overflowing content => `'show'`
 */
export function evaluateScrollChromeTransition(
  state: ScrollTrackerState,
  sample: ScrollSample
): ScrollChromeAction {
  if (sample.isHorizontal) {
    return null;
  }

  const contentHeight = sample.contentHeight ?? 0;
  const layoutHeight = sample.layoutHeight ?? 0;
  let clampedY = Math.max(0, sample.y);

  if (contentHeight > 0 && layoutHeight > 0) {
    const maxScroll = Math.max(0, contentHeight - layoutHeight);
    if (maxScroll < SCROLL_CHROME_MIN_OVERFLOW) {
      state.lastY = clampedY;
      state.accumulatedDelta = 0;
      state.hasSample = true;
      return 'show';
    }
    clampedY = Math.min(clampedY, maxScroll);
  }

  if (clampedY <= SCROLL_CHROME_TOP_REVEAL_Y) {
    state.lastY = clampedY;
    state.accumulatedDelta = 0;
    state.hasSample = true;
    return 'show';
  }

  if (!state.hasSample) {
    state.lastY = clampedY;
    state.accumulatedDelta = 0;
    state.hasSample = true;
    return null;
  }

  const dy = clampedY - state.lastY;
  state.lastY = clampedY;

  if (Math.abs(dy) < 0.5) {
    return null;
  }

  // Reset accumulator on direction reversal so small jitters don't fight intent
  if ((dy > 0 && state.accumulatedDelta < 0) || (dy < 0 && state.accumulatedDelta > 0)) {
    state.accumulatedDelta = dy;
  } else {
    state.accumulatedDelta += dy;
  }

  if (
    state.accumulatedDelta >= SCROLL_CHROME_HIDE_DELTA &&
    clampedY >= SCROLL_CHROME_HIDE_MIN_Y
  ) {
    state.accumulatedDelta = 0;
    return 'hide';
  }

  if (state.accumulatedDelta <= -SCROLL_CHROME_SHOW_DELTA) {
    state.accumulatedDelta = 0;
    return 'show';
  }

  return null;
}

// ---------------------------------------------------------------------------
// Global Chrome Visibility Store (Shared by Header & MobileBottomNav)
// ---------------------------------------------------------------------------

let chromeVisible = true;
const chromeListeners = new Set<() => void>();
const chromeLocks = new Set<string>();

function notifyChromeListeners(): void {
  chromeListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Guard against faulty subscribers
    }
  });
}

export function getScrollChromeVisibleSnapshot(): boolean {
  return chromeVisible;
}

export function subscribeScrollChromeVisible(listener: () => void): () => void {
  chromeListeners.add(listener);
  return () => {
    chromeListeners.delete(listener);
  };
}

export function isScrollChromeLocked(): boolean {
  return chromeLocks.size > 0;
}

export function showScrollChrome(): void {
  if (chromeVisible) return;
  chromeVisible = true;
  notifyChromeListeners();
}

export function hideScrollChrome(): void {
  if (chromeLocks.size > 0) return;
  if (!chromeVisible) return;
  chromeVisible = false;
  notifyChromeListeners();
}

export function lockScrollChrome(lockId: string): void {
  if (!lockId) return;
  chromeLocks.add(lockId);
  showScrollChrome();
}

export function unlockScrollChrome(lockId: string): void {
  if (!lockId) return;
  chromeLocks.delete(lockId);
}

export function useIsScrollChromeVisible(): boolean {
  return useSyncExternalStore(
    subscribeScrollChromeVisible,
    getScrollChromeVisibleSnapshot,
    getScrollChromeVisibleSnapshot
  );
}

// ---------------------------------------------------------------------------
// Global Offline Banner Visibility Store (Avoids Queue Hooks in Every Header)
// ---------------------------------------------------------------------------

let offlineBannerVisible = false;
const offlineBannerListeners = new Set<() => void>();

function notifyOfflineBannerListeners(): void {
  offlineBannerListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Guard against faulty subscribers
    }
  });
}

export function getOfflineBannerVisibleSnapshot(): boolean {
  return offlineBannerVisible;
}

export function subscribeOfflineBannerVisible(listener: () => void): () => void {
  offlineBannerListeners.add(listener);
  return () => {
    offlineBannerListeners.delete(listener);
  };
}

export function setOfflineBannerVisible(visible: boolean): void {
  if (offlineBannerVisible === visible) return;
  offlineBannerVisible = visible;
  notifyOfflineBannerListeners();
}

export function useIsOfflineBannerVisible(): boolean {
  return useSyncExternalStore(
    subscribeOfflineBannerVisible,
    getOfflineBannerVisibleSnapshot,
    getOfflineBannerVisibleSnapshot
  );
}

/** Testing helper: resets module stores deterministically */
export function _resetScrollChromeForTesting(): void {
  chromeVisible = true;
  chromeLocks.clear();
  chromeListeners.clear();
  offlineBannerVisible = false;
  offlineBannerListeners.clear();
}
