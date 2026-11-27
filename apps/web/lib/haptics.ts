/**
 * ReachInternational Web — Canonical Semantic Haptic & Vibration API
 * Single source of truth for Web tactile feedback following HAPTIC-MATRIX.md.
 * Binds to W3C Vibration API (Android Chrome / mobile browsers) with exact durations.
 * Silent on iOS Safari and desktop browsers where Vibration API is unavailable.
 */

export type SemanticHapticKind =
  | 'tap'
  | 'select'
  | 'toggle'
  | 'toggleOn'
  | 'toggleOff'
  | 'longPress'
  | 'dragStart'
  | 'dragEnd'
  | 'threshold'
  | 'confirm'
  | 'reject'
  | 'warning';

export type LegacyHapticKind = 'light' | 'success' | 'warning' | 'error' | 'none';
export type HapticKind = SemanticHapticKind | LegacyHapticKind;

/**
 * Exact matrix millisecond vibration patterns for Android Chrome
 * 0 indicates intentional silence (e.g. longPress / threshold to prevent alarm sounds)
 */
export const WEB_HAPTIC_PATTERNS: Record<SemanticHapticKind, number> = {
  tap: 10,
  select: 15,
  toggle: 20,
  toggleOn: 20,
  toggleOff: 15,
  longPress: 0,
  dragStart: 15,
  dragEnd: 20,
  threshold: 0,
  confirm: 35,
  reject: 50,
  warning: 30,
};

const MIN_INTERVAL_MS = 60;
const DEDUPE_SAME_KIND_MS = 120;

let lastFiredAt = -1000;
let lastFiredKind: string | null = null;
let mockVibrate: ((duration: number) => boolean) | null = null;
let isVibrationDisabledForTesting = false;

export function isVibrationSupported(): boolean {
  if (isVibrationDisabledForTesting) return false;
  if (mockVibrate !== null) return true;
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  return typeof navigator.vibrate === 'function';
}

export function shouldAllowWebHaptic(kind: string, now: number = Date.now()): boolean {
  if (now - lastFiredAt < MIN_INTERVAL_MS) {
    return false;
  }
  if (kind === lastFiredKind && now - lastFiredAt < DEDUPE_SAME_KIND_MS) {
    return false;
  }
  return true;
}

export function recordWebHapticFired(kind: string, now: number = Date.now()): void {
  lastFiredAt = now;
  lastFiredKind = kind;
}

export function resetWebHapticRateLimiter(): void {
  lastFiredAt = -1000;
  lastFiredKind = null;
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
