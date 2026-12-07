/**
 * ReachInternational Mobile — Circular Theme Reveal Store (Material Design 3)
 *
 * Geometry-only state for the theme switch ripple. Deliberately separated from
 * the theme store so the ripple can mount/unmount without touching palette state.
 *
 * Invariants:
 * - One reveal in flight at a time (a newer switch replaces the stale ripple).
 * - Zero per-frame React state: the animated circle is driven on the UI thread,
 *   only the mount/unmount of the layer re-renders.
 * - The origin is resolved to a clamped absolute screen point once, up front.
 */

import { useSyncExternalStore } from 'react';
import { Dimensions, Platform } from 'react-native';

export interface ThemeRevealPoint {
  x: number;
  y: number;
}

export interface ThemeRevealState {
  /** Monotonic id so a stale completion callback can never commit the wrong theme. */
  id: number;
  /** Clamped absolute origin point (px). */
  x: number;
  y: number;
  /** Distance from the origin to the farthest viewport corner (px). */
  radius: number;
  /** Target polarity the ripple is revealing. */
  isDark: boolean;
}

/**
 * Fixed base diameter of the ripple view. The circle is a small GPU-composited
 * layer scaled up with a transform, so no giant bitmaps/layout passes are ever
 * allocated for the reveal.
 */
export const THEME_REVEAL_BASE_DIAMETER = 64;

/**
 * Reveal duration. Material 3 `md.sys.motion.duration.long1` is 400ms; we run 340ms
 * because the switch is now ONE animation (the ripple) instead of a 400ms color glide
 * stacked with per-surface chrome interpolations — so the whole toggle lands faster
 * than the previous combined cost while still reading as a smooth emphasized reveal.
 */
export const THEME_REVEAL_DURATION_MS = 340;

let nextRevealId = 1;
let currentReveal: ThemeRevealState | null = null;

const revealListeners = new Set<() => void>();

function emitReveal(): void {
  revealListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Guard against faulty listeners
    }
  });
}

function getWindowSize(): { width: number; height: number } {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    return {
      width: window.innerWidth || 1,
      height: window.innerHeight || 1,
    };
  }
  const win = Dimensions.get('window');
  return {
    width: win.width > 0 ? win.width : 1,
    height: win.height > 0 ? win.height : 1,
  };
}

/**
 * Starts (or replaces) the circular reveal. Returns the state the layer renders.
 */
export function startThemeReveal(
  origin: ThemeRevealPoint | null,
  isDark: boolean
): ThemeRevealState {
  const { width, height } = getWindowSize();
  const rawX = origin && Number.isFinite(origin.x) ? origin.x : width / 2;
  const rawY = origin && Number.isFinite(origin.y) ? origin.y : height / 2;
  const x = Math.max(0, Math.min(width, rawX));
  const y = Math.max(0, Math.min(height, rawY));
  const radius = Math.hypot(Math.max(x, width - x), Math.max(y, height - y));

  currentReveal = {
    id: nextRevealId++,
    x,
    y,
    radius: radius > 0 ? radius : Math.max(width, height),
    isDark,
  };
  emitReveal();
  return currentReveal;
}

/**
 * Clears the reveal. When `id` is supplied the clear is ignored if a newer
 * reveal has already replaced it (stale animation completion).
 */
export function clearThemeReveal(id?: number): boolean {
  if (!currentReveal) return false;
  if (typeof id === 'number' && currentReveal.id !== id) return false;
  currentReveal = null;
  emitReveal();
  return true;
}

export function subscribeThemeReveal(listener: () => void): () => void {
  revealListeners.add(listener);
  return () => {
    revealListeners.delete(listener);
  };
}

export function getThemeRevealSnapshot(): ThemeRevealState | null {
  return currentReveal;
}

export function isThemeRevealActive(): boolean {
  return currentReveal !== null;
}

/**
 * Subscribes the reveal layer to mount/unmount ripple state.
 * (Stable module snapshot — no allocation while the ripple is idle.)
 */
export function useThemeReveal(): ThemeRevealState | null {
  return useSyncExternalStore(
    subscribeThemeReveal,
    getThemeRevealSnapshot,
    getThemeRevealSnapshot
  );
}
