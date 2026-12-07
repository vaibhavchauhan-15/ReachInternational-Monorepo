"use client";

/**
 * Mobile-only (< 768px) Synchronized Collapsible Scroll Chrome Store.
 *
 * Uses direct DOM attribute updates (`html[data-mobile-chrome="collapsed"]`)
 * rather than React state so vertical scrolling runs at 60/120fps with zero
 * React re-renders. Desktop viewports (>= 768px) never attach listeners or set
 * the collapsed attribute.
 */

export const MOBILE_CHROME_HIDE_DELTA = 14;
export const MOBILE_CHROME_SHOW_DELTA = 10;
export const MOBILE_CHROME_TOP_REVEAL_Y = 24;
export const MOBILE_CHROME_HIDE_MIN_Y = 48;
export const MOBILE_CHROME_MIN_OVERFLOW = 48;

let isCollapsed = false;
const activeLocks = new Set<string>();

let lastScrollY = 0;
let upAccumulator = 0;
let downAccumulator = 0;
let hasSample = false;

export interface MobileScrollSample {
  y: number;
  lastY: number;
  hasSample: boolean;
  upAccum: number;
  downAccum: number;
  locked: boolean;
  /** Total scrollable content height in px (optional for backwards compatibility with unit tests) */
  contentHeight?: number;
  /** Layout viewport height in px (optional for backwards compatibility with unit tests) */
  viewportHeight?: number;
}

export interface MobileScrollMetrics {
  contentHeight?: number;
  viewportHeight?: number;
}

export interface MobileScrollDecision {
  nextCollapsed: boolean | null;
  lastY: number;
  hasSample: boolean;
  upAccum: number;
  downAccum: number;
}

/**
 * Pure hysteresis evaluator shared between browser scroll handler and unit tests.
 */
export function evaluateMobileScrollChromeTransition(
  input: MobileScrollSample
): MobileScrollDecision {
  const hasFiniteBounds =
    typeof input.contentHeight === "number" &&
    Number.isFinite(input.contentHeight) &&
    input.contentHeight > 0 &&
    typeof input.viewportHeight === "number" &&
    Number.isFinite(input.viewportHeight) &&
    input.viewportHeight > 0;

  const maxScroll = hasFiniteBounds
    ? Math.max(0, input.contentHeight! - input.viewportHeight!)
    : null;

  // Clamp rubber-band overscroll at both top (< 0) and bottom (> maxScroll)
  const y =
    maxScroll !== null
      ? Math.max(0, Math.min(input.y, maxScroll))
      : Math.max(0, input.y);

  // Never hide or leave chrome hidden on short/barely-scrollable pages
  if (maxScroll !== null && maxScroll < MOBILE_CHROME_MIN_OVERFLOW) {
    return {
      nextCollapsed: false,
      lastY: y,
      hasSample: true,
      upAccum: 0,
      downAccum: 0,
    };
  }

  if (input.locked) {
    return {
      nextCollapsed: false,
      lastY: y,
      hasSample: true,
      upAccum: 0,
      downAccum: 0,
    };
  }

  if (!input.hasSample) {
    return {
      nextCollapsed: y <= MOBILE_CHROME_TOP_REVEAL_Y ? false : null,
      lastY: y,
      hasSample: true,
      upAccum: 0,
      downAccum: 0,
    };
  }

  // Ignore micro-jitter <= 0.5px
  const dy = y - input.lastY;
  if (y <= MOBILE_CHROME_TOP_REVEAL_Y) {
    return {
      nextCollapsed: false,
      lastY: y,
      hasSample: true,
      upAccum: 0,
      downAccum: 0,
    };
  }

  if (Math.abs(dy) < 0.5) {
    return {
      nextCollapsed: null,
      lastY: input.lastY,
      hasSample: true,
      upAccum: input.upAccum,
      downAccum: input.downAccum,
    };
  }

  if (dy > 0) {
    const downAccum = input.downAccum + dy;
    const shouldHide =
      y >= MOBILE_CHROME_HIDE_MIN_Y && downAccum >= MOBILE_CHROME_HIDE_DELTA;
    return {
      nextCollapsed: shouldHide ? true : null,
      lastY: y,
      hasSample: true,
      upAccum: 0,
      downAccum: shouldHide ? 0 : downAccum,
    };
  }

  // Scrolling upward
  const upAccum = input.upAccum + Math.abs(dy);
  const shouldShow = upAccum >= MOBILE_CHROME_SHOW_DELTA;
  return {
    nextCollapsed: shouldShow ? false : null,
    lastY: y,
    hasSample: true,
    upAccum: shouldShow ? 0 : upAccum,
    downAccum: 0,
  };
}

function syncDomAttribute(collapsed: boolean): void {
  if (typeof document === "undefined" || !document.documentElement) return;
  if (collapsed && activeLocks.size === 0) {
    document.documentElement.setAttribute("data-mobile-chrome", "collapsed");
  } else {
    document.documentElement.removeAttribute("data-mobile-chrome");
  }
}

export function isMobileScrollChromeCollapsed(): boolean {
  return isCollapsed;
}

export function showMobileScrollChrome(): void {
  upAccumulator = 0;
  downAccumulator = 0;
  if (isCollapsed) {
    isCollapsed = false;
  }
  syncDomAttribute(false);
}

export function resetMobileScrollChromeSample(): void {
  lastScrollY = 0;
  upAccumulator = 0;
  downAccumulator = 0;
  hasSample = false;
  showMobileScrollChrome();
}

export function lockMobileScrollChrome(lockId: string): void {
  activeLocks.add(lockId);
  showMobileScrollChrome();
}

export function unlockMobileScrollChrome(lockId: string): void {
  activeLocks.delete(lockId);
  if (activeLocks.size === 0 && isCollapsed) {
    syncDomAttribute(true);
  }
}

export function handleMobileScrollPosition(
  y: number,
  metrics?: MobileScrollMetrics
): boolean {
  const decision = evaluateMobileScrollChromeTransition({
    y,
    lastY: lastScrollY,
    hasSample,
    upAccum: upAccumulator,
    downAccum: downAccumulator,
    locked: activeLocks.size > 0,
    contentHeight: metrics?.contentHeight,
    viewportHeight: metrics?.viewportHeight,
  });

  lastScrollY = decision.lastY;
  hasSample = decision.hasSample;
  upAccumulator = decision.upAccum;
  downAccumulator = decision.downAccum;

  if (decision.nextCollapsed !== null && decision.nextCollapsed !== isCollapsed) {
    isCollapsed = decision.nextCollapsed;
    syncDomAttribute(isCollapsed);
  }

  return isCollapsed;
}

/** Test-only reset hook */
export function _resetMobileScrollChromeForTesting(): void {
  isCollapsed = false;
  activeLocks.clear();
  lastScrollY = 0;
  upAccumulator = 0;
  downAccumulator = 0;
  hasSample = false;
  syncDomAttribute(false);
}
