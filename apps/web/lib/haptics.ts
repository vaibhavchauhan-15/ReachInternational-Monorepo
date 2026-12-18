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
import { isWebHapticsEnabled } from './preferences/storage';

export type SemanticHapticKind = DesignTokenHapticKind;
export type LegacyHapticKind = 'light' | 'success' | 'warning' | 'error' | 'none';
export type HapticKind = SemanticHapticKind | LegacyHapticKind;

export const WEB_HAPTIC_PATTERNS = TOKEN_WEB_PATTERNS;

let mockVibrate: ((duration: number) => boolean) | null = null;
let isVibrationDisabledForTesting = false;
let hapticAttemptSeq = 0;
let handledInCurrentDispatch = false;
let dispatchResetScheduled = false;
const handledNativeEvents = new WeakSet<Event>();

function markCurrentDispatchHandled(nativeEvent?: Event | null): void {
  hapticAttemptSeq += 1;
  handledInCurrentDispatch = true;
  if (nativeEvent) {
    handledNativeEvents.add(nativeEvent);
  }
  if (!dispatchResetScheduled && typeof queueMicrotask === 'function') {
    dispatchResetScheduled = true;
    queueMicrotask(() => {
      handledInCurrentDispatch = false;
      dispatchResetScheduled = false;
    });
  }
}

export function getWebHapticAttemptSeq(): number {
  return hapticAttemptSeq;
}

export function suppressWebHapticEvent(
  event?: Event | { nativeEvent?: Event | null } | null
): void {
  const nativeEvent =
    event && typeof event === 'object' && 'nativeEvent' in event
      ? event.nativeEvent
      : (event as Event | null | undefined);
  markCurrentDispatchHandled(nativeEvent ?? null);
}

function hasBrowserUserActivation(): boolean {
  if (mockVibrate !== null) return true;
  if (typeof navigator === 'undefined') return false;
  const ua = (navigator as Navigator & { userActivation?: { hasBeenActive?: boolean } }).userActivation;
  if (ua && typeof ua.hasBeenActive === 'boolean') {
    return ua.hasBeenActive;
  }
  return true;
}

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
  markCurrentDispatchHandled();
  if (!isWebHapticsEnabled()) return false;
  if (!isVibrationSupported()) return false;
  if (!hasBrowserUserActivation()) return false;
  if (!shouldAllowWebHaptic(kind)) return false;

  const ms = WEB_HAPTIC_PATTERNS[kind];
  if (!ms || ms <= 0) return false;

  try {
    const fired = mockVibrate ? mockVibrate(ms) : navigator.vibrate(ms);
    if (fired) {
      recordWebHapticFired(kind);
    }
    return Boolean(fired);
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
  none: () => {
    markCurrentDispatchHandled();
    return false;
  },
};

const INTERACTIVE_HAPTIC_SELECTOR = [
  'button',
  'a[href]',
  'summary',
  '[role="button"]',
  '[role="tab"]',
  '[role="menuitem"]',
  '[role="option"]',
  '[role="radio"]',
  '[role="checkbox"]',
  '[role="switch"]',
  'input[type="checkbox"]',
  'input[type="radio"]',
  '[data-haptic]',
].join(', ');

function resolveInteractiveTarget(event: Event): Element | null {
  if (typeof event.composedPath === 'function') {
    const path = event.composedPath();
    for (let i = 0; i < path.length; i++) {
      const node = path[i];
      if (node && typeof (node as Element).matches === 'function') {
        const el = node as Element;
        if (el.tagName === 'LABEL') {
          const labelEl = el as HTMLLabelElement;
          if (labelEl.control) {
            return null;
          }
        }
        if (el.matches(INTERACTIVE_HAPTIC_SELECTOR)) {
          return el;
        }
      }
    }
  }

  const rawTarget = event.target as Element | null;
  if (!rawTarget || typeof rawTarget.closest !== 'function') return null;

  const enclosingLabel = rawTarget.closest('label') as HTMLLabelElement | null;
  if (enclosingLabel && enclosingLabel.control && rawTarget !== enclosingLabel.control) {
    return null;
  }

  return rawTarget.closest(INTERACTIVE_HAPTIC_SELECTOR);
}

function isInteractiveElementDisabledOrSuppressed(el: Element): boolean {
  if (el.closest('[disabled], [aria-disabled="true"], [data-haptic="false"], [data-haptic="none"]')) {
    return true;
  }
  const tag = el.tagName;
  if (tag === 'BUTTON' || tag === 'INPUT') {
    const btn = el as HTMLButtonElement | HTMLInputElement;
    if (btn.disabled) return true;
    const typeAttr = (btn.getAttribute('type') || '').toLowerCase();
    const isImplicitFormSubmit = tag === 'BUTTON' && typeAttr === '' && Boolean((btn as HTMLButtonElement).form);
    if (typeAttr === 'submit' || isImplicitFormSubmit || btn.hasAttribute('formaction')) {
      return true;
    }
  }
  return false;
}

export function handleGlobalWebHapticClick(event: Event): boolean {
  if (handledNativeEvents.has(event) || handledInCurrentDispatch) {
    handledNativeEvents.add(event);
    handledInCurrentDispatch = false;
    return false;
  }
  if (!isWebHapticsEnabled()) return false;

  const interactiveEl = resolveInteractiveTarget(event);
  if (!interactiveEl || isInteractiveElementDisabledOrSuppressed(interactiveEl)) {
    return false;
  }

  handledNativeEvents.add(event);

  const explicit = interactiveEl.getAttribute('data-haptic') as HapticKind | null;
  if (explicit) {
    if (explicit in haptics && typeof haptics[explicit] === 'function') {
      return haptics[explicit]();
    }
    return false;
  }

  const role = interactiveEl.getAttribute('role');
  const tag = interactiveEl.tagName;
  const inputType = tag === 'INPUT' ? (interactiveEl as HTMLInputElement).type : '';

  if (tag === 'INPUT' && inputType === 'checkbox') {
    return haptics.toggle((interactiveEl as HTMLInputElement).checked);
  }
  if (tag === 'INPUT' && inputType === 'radio') {
    return haptics.select();
  }
  if (role === 'switch' || role === 'checkbox') {
    return haptics.toggle(interactiveEl.getAttribute('aria-checked') === 'true');
  }
  if (role === 'tab' || role === 'option' || role === 'menuitem' || role === 'radio') {
    return haptics.select();
  }

  return haptics.tap();
}

export function attachWebHapticsRuntime(): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }

  const onClick = (event: Event) => {
    handleGlobalWebHapticClick(event);
  };

  window.addEventListener('click', onClick, { passive: true });
  return () => {
    window.removeEventListener('click', onClick);
  };
}

// Test hooks
export const _resetThrottleForTesting = () => {
  resetWebHapticRateLimiter();
  mockVibrate = null;
  isVibrationDisabledForTesting = false;
  hapticAttemptSeq = 0;
  handledInCurrentDispatch = false;
  dispatchResetScheduled = false;
};

export const _setMockVibrateForTesting = (fn: ((duration: number) => boolean) | null) => {
  mockVibrate = fn;
};

export const _setVibrationSupportedForTesting = (supported: boolean) => {
  isVibrationDisabledForTesting = !supported;
};

export default haptics;
