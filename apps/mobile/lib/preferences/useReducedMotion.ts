/**
 * ReachInternational Mobile — System Reduced Motion Hook
 * Resolves the OS animation preference (iOS/Android "Remove animations",
 * web `prefers-reduced-motion`) into a boolean flag.
 *
 * Invariants:
 * - Hook order is stable: exactly one hook is called, unconditionally. The previous
 *   implementation wrapped the hook in try/catch and declared useState/useEffect
 *   inside the catch branch, which changes hook order between renders and can throw
 *   "Rendered more hooks than during the previous render" mid-session.
 * - Reanimated stays the single source of truth (it reacts to OS changes), with the
 *   module-level AccessibilityInfo snapshot as a synchronous fallback for non-hook
 *   code paths (e.g. `setThemeMode`).
 */

import { AccessibilityInfo, Platform } from 'react-native';
import { useReducedMotion as useReanimatedReducedMotion } from 'react-native-reanimated';

let systemReducedMotionSync = false;

// Subscribe once for the whole app lifetime; also seeds the sync fallback.
if (Platform.OS !== 'web' && typeof AccessibilityInfo?.isReduceMotionEnabled === 'function') {
  AccessibilityInfo.isReduceMotionEnabled()
    .then((enabled) => {
      systemReducedMotionSync = !!enabled;
    })
    .catch(() => {});

  AccessibilityInfo.addEventListener('reduceMotionChanged', (enabled) => {
    systemReducedMotionSync = !!enabled;
  });
}

/**
 * Returns whether reduced motion is active according to device OS settings.
 * Uses Reanimated's worklet-aware hook when available (stable hook order).
 */
export function useReducedMotion(): boolean {
  const reanimatedValue = useReanimatedReducedMotion();
  return typeof reanimatedValue === 'boolean' ? reanimatedValue : systemReducedMotionSync;
}

/**
 * Synchronous snapshot of the system reduced motion setting for non-hook logic.
 */
export function isReducedMotionActive(): boolean {
  return systemReducedMotionSync;
}
