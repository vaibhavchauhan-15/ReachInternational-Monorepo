/**
 * ReachInternational Web — Canonical Semantic Haptic & Vibration API
 * Single source of truth for Web tactile feedback following HAPTIC-MATRIX.md.
 * Binds to W3C Vibration API (Android Chrome / mobile browsers) with exact durations.
 * Silent on iOS Safari and desktop browsers where Vibration API is unavailable.
 */

import {
  type SemanticHapticKind as DesignTokenHapticKind,
  WEB_HAPTIC_PATTERNS as TOKEN_WEB_PATTERNS,
} from '@reachinternational/design-tokens';
import { sharedHapticLimiter } from '@reachinternational/utils';

export type SemanticHapticKind = DesignTokenHapticKind;
export type LegacyHapticKind = 'light' | 'success' | 'warning' | 'error' | 'none';
export type HapticKind = SemanticHapticKind | LegacyHapticKind;

export const WEB_HAPTIC_PATTERNS = TOKEN_WEB_PATTERNS;

let mockVibrate: ((duration: number) => boolean) | null = null;
let isVibrationDisabledForTesting = false;

export function isVibrationSupported(): boolean {
  if (isVibrationDisabledForTesting) return false;
  if (mockVibrate !== null) return true;
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  return typeof navigator.vibrate === 'function';
}

export function shouldAllowWebHaptic(kind: string, now: number = Date.now()): boolean {
  return sharedHapticLimiter.shouldFire(kind as SemanticHapticKind, now);
}

export function recordWebHapticFired(kind: string, now: number = Date.now()): void {
  sharedHapticLimiter.recordFired(kind as SemanticHapticKind, now);
}

export function resetWebHapticRateLimiter(): void {
  sharedHapticLimiter.reset();
}

function fireWeb(kind: SemanticHapticKind): boolean {
  if (!isVibrationSupported()) return false;
  if (!shouldAllowWebHaptic(kind)) return false;

  const ms = WEB_HAPTIC_PATTERNS[kind];
  if (!ms || ms <= 0) return false;

  recordWebHapticFired(kind);

  try {
    if (mockVibrate) {
      return mockVibrate(ms);
    }
    return navigator.vibrate(ms);
  } catch {
    return false;
  }
}

export const haptics = {
  /**
   * Standard button, icon button, nav tab press (10ms)
   */
  tap: () => fireWeb('tap'),

  /**
   * Dropdown option, segmented toggle, filter chip, card press (15ms)
   */
  select: () => fireWeb('select'),

  /**
   * Switch or checkbox toggle (20ms on, 15ms off)
   */
  toggle: (on?: boolean) => fireWeb(on === false ? 'toggleOff' : 'toggleOn'),
  toggleOn: () => fireWeb('toggleOn'),
  toggleOff: () => fireWeb('toggleOff'),

  /**
   * Long-press (silent on Web to avoid sounding like alarms/ringtones)
   */
  longPress: () => fireWeb('longPress'),

  /**
   * Drag handle picked up (15ms)
   */
  dragStart: () => fireWeb('dragStart'),

  /**
   * Reorder item dropped / swipe commit (20ms)
   */
  dragEnd: () => fireWeb('dragEnd'),

  /**
   * Pull-to-refresh armed threshold (silent on Web)
   */
  threshold: () => fireWeb('threshold'),

  /**
   * Server mutation confirmed (35ms single pulse)
   */
  confirm: () => fireWeb('confirm'),

  /**
   * Validation / server failure (50ms single pulse)
   */
  reject: () => fireWeb('reject'),

  /**
   * Destructive modal / collision alert (30ms single pulse)
   */
  warning: () => fireWeb('warning'),

  // ─── Backward compatibility aliases ───
  light: () => fireWeb('tap'),
  success: () => fireWeb('confirm'),
  error: () => fireWeb('reject'),
  none: () => false,
};

// Test hooks
export const _resetThrottleForTesting = () => {
  resetWebHapticRateLimiter();
  mockVibrate = null;
  isVibrationDisabledForTesting = false;
};

export const _setMockVibrateForTesting = (fn: ((duration: number) => boolean) | null) => {
  mockVibrate = fn;
};

export const _setVibrationSupportedForTesting = (supported: boolean) => {
  isVibrationDisabledForTesting = !supported;
};

export default haptics;
