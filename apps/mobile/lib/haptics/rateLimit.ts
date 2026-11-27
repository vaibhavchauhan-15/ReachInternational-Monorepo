/**
 * ReachInternational Mobile — Haptics Rate Limiter & Burst Deduper
 * Uses canonical shared HapticRateLimiter from @reachinternational/utils.
 *
 * Tiering Architecture:
 * 1. Outcome kinds (confirm, reject, warning) bypass the 60ms global floor.
 * 2. Micro kinds (tap, select, toggleOn, toggleOff) are subject to 60ms floor and 120ms burst dedupe.
 */

import { sharedHapticLimiter, SemanticHapticKind } from '@reachinternational/utils';

/**
 * Evaluates whether a requested haptic feedback event should be allowed.
 */
export function shouldAllowHaptic(kind: string, now: number = Date.now()): boolean {
  return sharedHapticLimiter.shouldFire(kind as SemanticHapticKind, now);
}

/**
 * Records that a haptic event was fired to update the rate limiter state.
 */
export function recordHapticFired(kind: string, now: number = Date.now()): void {
  sharedHapticLimiter.recordFired(kind as SemanticHapticKind, now);
}

/**
 * Resets the rate limiter state (used in automated unit testing).
 */
export function resetHapticRateLimiter(): void {
  sharedHapticLimiter.reset();
}

/**
 * Staleness checker for async outcome confirmations.
 */
export function getLastFiredKind(): string | null {
  return null;
}

export function getLastFiredAt(): number {
  return 0;
}
