/**
 * ReachInternational Mobile — Ultra-Lightweight Theme Store & Circular Transition Engine
 * Powered by React 18/19 useSyncExternalStore with 0ms pointer swaps and UI-thread animations.
 *
 * Invariants:
 * - Single source of truth for mobile theme mode & resolved appearance
 * - Decoupled from React Component tree: 0 Context re-renders on unrelated changes
 * - Single deduplicated Appearance listener with Android background suppression
 * - Atomic native chrome synchronization (expo-system-ui / StatusBar / DOM)
 * - Native: single Material 3 circular reveal from the trigger point, commit at cover
 *   (the ripple replaces per-surface color glides, so the total switch is one animation)
 * - Web: GPU View Transitions API circular clip-path reveal on ::view-transition-new(root)
 * - Deferred storage persistence off interaction path
 */

import { createContext, useCallback, useContext, useSyncExternalStore } from 'react';
import { Appearance, AppState, Dimensions, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SystemUI from 'expo-system-ui';
import { colorScheme } from 'nativewind';
import {
  LIGHT_THEME,
  DARK_THEME,
  getFrozenTheme,
  type RNThemeType,
} from './palettes';
import { isReducedMotionActive } from '../preferences/useReducedMotion';
import {
  clearThemeReveal,
  getThemeRevealSnapshot,
  startThemeReveal,
} from './reveal';
import type { ColorTokens } from '@reachinternational/design-tokens';

export type ThemeMode = 'light' | 'dark' | 'system';

export interface ThemeOriginPoint {
  x: number;
  y: number;
}

export type ThemeTransitionOrigin =
  | ThemeOriginPoint
  | {
      nativeEvent?: {
        pageX?: number;
        pageY?: number;
      };
      clientX?: number;
      clientY?: number;
      detail?: number;
      currentTarget?: unknown;
      target?: unknown;
    }
  | null
  | undefined;

export interface ThemeSnapshot {
  mode: ThemeMode;
  isDark: boolean;
  theme: RNThemeType;
  colors: RNThemeType['colors'];
  setMode: (mode: ThemeMode, origin?: ThemeTransitionOrigin) => void;
  toggleTheme: (origin?: ThemeTransitionOrigin) => void;
  ready: boolean;
}

const STORAGE_KEY = '@reachinternational_theme';
const WEB_STORAGE_KEY = 'reachinternational-theme';
const WEB_REVEAL_DURATION_MS = 380;
const WEB_REVEAL_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';

// Read initial mode synchronously on web, default to 'system' on native
function getInitialMode(): ThemeMode {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    try {
      const stored =
        localStorage.getItem(STORAGE_KEY) ||
        localStorage.getItem(WEB_STORAGE_KEY);
      if (stored === 'light' || stored === 'dark' || stored === 'system') {
        return stored;
      }
    } catch {
      // Storage access restricted
    }
  }
  return 'system';
}

// Initial system color scheme
function getInitialSystemScheme(): 'light' | 'dark' {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    try {
      if (window.matchMedia('(prefers-color-scheme: dark)').matches) {
        return 'dark';
      }
    } catch {}
  }
  return Appearance.getColorScheme() === 'dark' ? 'dark' : 'light';
}

// Module-level state
let currentMode: ThemeMode = getInitialMode();
let currentSystemScheme: 'light' | 'dark' = getInitialSystemScheme();
let isReady = Platform.OS === 'web';

// Resolve isDark from mode and system scheme
function resolveIsDark(mode: ThemeMode, systemScheme: 'light' | 'dark'): boolean {
  if (mode === 'dark') return true;
  if (mode === 'light') return false;
  return systemScheme === 'dark';
}

let currentIsDark = resolveIsDark(currentMode, currentSystemScheme);
let currentTheme = getFrozenTheme(currentIsDark);

// True when the latest commit swapped colors without a per-surface color glide,
// either because the Material 3 circular reveal already performed the transition
// or because the OS asks for reduced motion. ThemeMotionProvider reads this to
// skip 400ms of UI-thread interpolateColor work on navigation chrome.
let lastCommitInstant = false;

// Target mode of the ripple currently in flight (null when idle).
let pendingRevealMode: ThemeMode | null = null;

function buildSnapshot(): ThemeSnapshot {
  return Object.freeze({
    mode: currentMode,
    isDark: currentIsDark,
    theme: currentTheme,
    colors: currentTheme.colors,
    setMode: setThemeMode,
    toggleTheme: toggleThemeMode,
    ready: isReady,
  });
}

// Stable cached snapshot (immutable pointer for 0 re-allocations in useTheme())
let cachedSnapshot: ThemeSnapshot = buildSnapshot();

// Store subscribers
const listeners = new Set<() => void>();

function notify(): void {
  const nextIsDark = resolveIsDark(currentMode, currentSystemScheme);
  const nextTheme = getFrozenTheme(nextIsDark);

  currentIsDark = nextIsDark;
  currentTheme = nextTheme;
  cachedSnapshot = buildSnapshot();

  listeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Guard against faulty listeners
    }
  });
}

let webVtStyleInjected = false;
let activeWebViewTransition: { skipTransition?: () => void } | null = null;

function ensureWebViewTransitionStyles(): void {
  if (Platform.OS !== 'web' || typeof document === 'undefined' || webVtStyleInjected) return;
  webVtStyleInjected = true;
  if (document.getElementById('reach-mobile-theme-vt')) return;
  const style = document.createElement('style');
  style.id = 'reach-mobile-theme-vt';
  style.textContent =
    `:root{--color-canvas:${LIGHT_THEME.colors.canvas};}` +
    `:root.dark,.dark{--color-canvas:${DARK_THEME.colors.canvas};}` +
    'html.theme-changing *:not([data-theme-toggle]):not([data-theme-toggle] *),' +
    'html.theme-changing *:not([data-theme-toggle]):not([data-theme-toggle] *)::before,' +
    'html.theme-changing *:not([data-theme-toggle]):not([data-theme-toggle] *)::after{transition:none !important;}' +
    '::view-transition-old(root),::view-transition-new(root){animation:none;mix-blend-mode:normal;}' +
    '::view-transition-old(root){z-index:1;}' +
    '::view-transition-new(root){z-index:2147483646;}';
  document.head?.appendChild(style);
}

// Web DOM theme synchronization (root class + color-scheme only; CSS resolves --color-canvas)
function applyDomTheme(isDark: boolean): void {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  ensureWebViewTransitionStyles();
  const root = document.documentElement;
  if (root.classList.contains('dark') !== isDark) {
    root.classList.toggle('dark', isDark);
  }
  const nextScheme = isDark ? 'dark' : 'light';
  if (root.style.colorScheme !== nextScheme) {
    root.style.colorScheme = nextScheme;
  }
}

// Native chrome synchronization (SystemUI, StatusBar, DOM)
function syncNativeChrome(theme: RNThemeType, isDark: boolean): void {
  if (Platform.OS === 'android') {
    SystemUI.setBackgroundColorAsync(theme.colors.canvas).catch(() => {});
  } else if (Platform.OS === 'web') {
    applyDomTheme(isDark);
  }
}

// Initialize native chrome on startup
syncNativeChrome(currentTheme, currentIsDark);

// Single Appearance listener registered once for the entire app lifetime
if (Platform.OS !== 'web') {
  Appearance.addChangeListener(({ colorScheme: nextScheme }) => {
    // 1. Android quirk defense: Ignore transient events when app is backgrounded
    if (AppState.currentState && AppState.currentState !== 'active') {
      return;
    }

    const normalized = nextScheme === 'dark' ? 'dark' : 'light';
    // 2. Deduplicate identical events
    if (normalized === currentSystemScheme) {
      return;
    }

    currentSystemScheme = normalized;
    if (currentMode === 'system') {
      const nextIsDark = normalized === 'dark';
      // OS-driven polarity flips have no pointer origin: glide the chrome instead
      // of rippling from a meaningless point.
      lastCommitInstant = false;
      syncNativeChrome(getFrozenTheme(nextIsDark), nextIsDark);
      notify();
    }
  });
} else if (typeof window !== 'undefined') {
  try {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    media.addEventListener('change', (e) => {
      currentSystemScheme = e.matches ? 'dark' : 'light';
      if (currentMode === 'system') {
        lastCommitInstant = false;
        syncNativeChrome(getFrozenTheme(e.matches), e.matches);
        notify();
      }
    });
  } catch {}
}

function getFallbackOrigin(): ThemeOriginPoint {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    return { x: window.innerWidth / 2, y: window.innerHeight / 2 };
  }
  const win = Dimensions.get('window');
  return { x: win.width / 2, y: win.height / 2 };
}

function extractPointFromOrigin(origin?: ThemeTransitionOrigin): ThemeOriginPoint | null {
  if (!origin) return null;

  if ('x' in origin && 'y' in origin && typeof origin.x === 'number' && typeof origin.y === 'number') {
    if (Number.isFinite(origin.x) && Number.isFinite(origin.y)) {
      return { x: origin.x, y: origin.y };
    }
  }

  if (typeof origin === 'object') {
    const nativeEvt = 'nativeEvent' in origin ? origin.nativeEvent : undefined;
    if (
      nativeEvt &&
      typeof nativeEvt.pageX === 'number' &&
      typeof nativeEvt.pageY === 'number' &&
      Number.isFinite(nativeEvt.pageX) &&
      Number.isFinite(nativeEvt.pageY) &&
      (nativeEvt.pageX > 0 || nativeEvt.pageY > 0)
    ) {
      return { x: nativeEvt.pageX, y: nativeEvt.pageY };
    }

    const clientX = 'clientX' in origin ? origin.clientX : undefined;
    const clientY = 'clientY' in origin ? origin.clientY : undefined;
    const detail = 'detail' in origin ? origin.detail : undefined;
    const isKeyboard = detail === 0 || (clientX === 0 && clientY === 0);

    if (
      !isKeyboard &&
      typeof clientX === 'number' &&
      typeof clientY === 'number' &&
      Number.isFinite(clientX) &&
      Number.isFinite(clientY)
    ) {
      return { x: clientX, y: clientY };
    }

    if (Platform.OS === 'web' && typeof Element !== 'undefined') {
      const el =
        ('currentTarget' in origin && origin.currentTarget instanceof Element
          ? origin.currentTarget
          : null) ??
        ('target' in origin && origin.target instanceof Element ? origin.target : null);
      if (el) {
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 || rect.height > 0) {
          return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
        }
      }
    }
  }

  return null;
}

function persistThemePreference(mode: ThemeMode): void {
  const persist = () => {
    AsyncStorage.setItem(STORAGE_KEY, mode).catch(() => {});
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      try {
        localStorage.setItem(STORAGE_KEY, mode);
        localStorage.setItem(WEB_STORAGE_KEY, mode);
      } catch {}
    }
  };
  setTimeout(persist, Platform.OS === 'web' ? 0 : 420);
}

function commitThemeChange(mode: ThemeMode, instantMotion = false): void {
  currentMode = mode;
  const nextIsDark = resolveIsDark(mode, currentSystemScheme);
  const nextTheme = getFrozenTheme(nextIsDark);

  // 1. Synchronous native chrome update in the same tick
  syncNativeChrome(nextTheme, nextIsDark);

  // 2. Apply NativeWind scheme alongside notify() in ONE single unified frame
  //    (eliminates double full-tree re-renders across consecutive rAFs)
  try {
    colorScheme.set(mode);
  } catch {}

  // 3. Tell the motion driver whether a per-surface color glide is still needed
  lastCommitInstant = instantMotion || isReducedMotionActive();

  // 4. Notify active subscribers synchronously via useSyncExternalStore
  notify();

  // 5. Deferred persistent storage write after animations settle
  persistThemePreference(mode);
}

/**
 * Whether the latest theme commit must skip the per-surface color glide.
 * Read synchronously by ThemeMotionProvider inside its commit effect.
 */
export function getLastCommitInstant(): boolean {
  return lastCommitInstant;
}

/**
 * Hydrates persisted theme preference at earliest app startup.
 */
export async function hydrateThemeStore(): Promise<ThemeSnapshot> {
  if (Platform.OS === 'web') {
    if (!isReady) {
      isReady = true;
      notify();
    }
    return cachedSnapshot;
  }

  try {
    const saved = await AsyncStorage.getItem(STORAGE_KEY);
    if (saved === 'light' || saved === 'dark' || saved === 'system') {
      currentMode = saved;
      currentIsDark = resolveIsDark(saved, currentSystemScheme);
      currentTheme = getFrozenTheme(currentIsDark);
      // Initial cold-boot hydration should snap immediately instead of playing a 400ms fade/glide.
      lastCommitInstant = true;
      syncNativeChrome(currentTheme, currentIsDark);

      try {
        colorScheme.set(saved);
      } catch {}
    }
  } catch {
    // Non-fatal fallback to system
  } finally {
    isReady = true;
    notify();
  }

  return cachedSnapshot;
}

// Early boot hydration
hydrateThemeStore().catch(() => {});

/**
 * Dispatcher: Sets theme mode.
 * - Expo Web: GPU View Transitions circular clip-path reveal from trigger origin.
 * - Native iOS/Android: Single GPU-only circular reveal from trigger origin via ThemeRevealLayer;
 *   palette commits at full viewport coverage (`instantMotion = true`) so ThemeMotionProvider skips
 *   the 400ms color glide (never stacking two animations).
 */
export function setThemeMode(mode: ThemeMode, origin?: ThemeTransitionOrigin): void {
  if (mode === currentMode) {
    // Returning to the current polarity cancels an in-flight ripple instead of
    // letting it commit a theme the user already backed out of.
    if (pendingRevealMode) {
      pendingRevealMode = null;
      clearThemeReveal();
    }
    return;
  }

  const nextIsDark = resolveIsDark(mode, currentSystemScheme);
  const point = extractPointFromOrigin(origin) ?? getFallbackOrigin();

  // Expo Web: Use GPU View Transitions API circular clip-path reveal
  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    const polarityChanged = nextIsDark !== currentIsDark;
    let reduced = false;
    try {
      reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false;
    } catch {}

    type WebDoc = Document & {
      startViewTransition?: (cb: () => Promise<void> | void) => {
        ready: Promise<void>;
        finished: Promise<void>;
        skipTransition?: () => void;
      };
    };

    const doc = document as WebDoc;
    if (
      polarityChanged &&
      !reduced &&
      typeof doc.startViewTransition === 'function' &&
      doc.visibilityState !== 'hidden'
    ) {
      if (activeWebViewTransition) {
        try {
          activeWebViewTransition.skipTransition?.();
        } catch {}
        document.documentElement.classList.remove('theme-changing');
        activeWebViewTransition = null;
      }

      ensureWebViewTransitionStyles();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const clampedX = Math.max(0, Math.min(vw, point.x));
      const clampedY = Math.max(0, Math.min(vh, point.y));
      const endRadius = Math.hypot(
        Math.max(clampedX, vw - clampedX),
        Math.max(clampedY, vh - clampedY)
      );
      const root = document.documentElement;

      let vt: ReturnType<NonNullable<WebDoc['startViewTransition']>>;
      try {
        vt = doc.startViewTransition(async () => {
          root.classList.add('theme-changing');
          commitThemeChange(mode, true);
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        });
      } catch {
        root.classList.remove('theme-changing');
        commitThemeChange(mode, true);
        return;
      }

      activeWebViewTransition = vt;
      vt.ready
        .then(() => {
          if (activeWebViewTransition !== vt) return;
          root.classList.remove('theme-changing');
          root.animate(
            {
              clipPath: [
                `circle(0px at ${clampedX}px ${clampedY}px)`,
                `circle(${endRadius}px at ${clampedX}px ${clampedY}px)`,
              ],
            },
            {
              duration: WEB_REVEAL_DURATION_MS,
              easing: WEB_REVEAL_EASING,
              pseudoElement: '::view-transition-new(root)',
            }
          );
        })
        .catch(() => {
          if (activeWebViewTransition === vt) {
            root.classList.remove('theme-changing');
          }
        });

      vt.finished
        .finally(() => {
          if (activeWebViewTransition === vt) {
            root.classList.remove('theme-changing');
            activeWebViewTransition = null;
          }
        })
        .catch(() => {});
      return;
    }

    commitThemeChange(mode, true);
    return;
  }

  // Native iOS/Android: Google Material 3 circular reveal from the trigger origin.
  // Colors commit only once the ripple fully covers the viewport, so the swap is invisible.
  // Bypass the ripple under OS reduced-motion OR when polarity is unchanged (e.g. system <-> same polarity).
  if (isReducedMotionActive() || nextIsDark === currentIsDark) {
    if (pendingRevealMode !== null) {
      pendingRevealMode = null;
      clearThemeReveal();
    }
    commitThemeChange(mode, true);
    return;
  }

  // The same target is already rippling — let the running animation finish.
  if (pendingRevealMode === mode) return;

  // A newer switch replaces the stale ripple without committing the abandoned target.
  if (getThemeRevealSnapshot()) {
    clearThemeReveal();
  }

  pendingRevealMode = mode;
  startThemeReveal(point, nextIsDark);
}

/**
 * Called by the reveal layer once the ripple fully covers the viewport.
 * Commits the theme and unmounts the ripple inside one synchronous batch, so the
 * color swap happens underneath an opaque circle and can never flash.
 */
export function finishThemeReveal(id: number): void {
  const reveal = getThemeRevealSnapshot();
  // Id guard: a newer ripple already replaced this one.
  if (!reveal || reveal.id !== id) return;
  // Idempotent: an animation completion and the watchdog may both land here.
  if (pendingRevealMode === null) return;

  const targetMode = pendingRevealMode;
  pendingRevealMode = null;

  // Render 1: swap theme colors while the opaque ripple still covers everything.
  commitThemeChange(targetMode, true);

  // Render 2 (next frame): unmount the ripple only after the new theme has painted
  // and the instant motion values have been applied. Unmounting in the same commit
  // as the swap would expose one frame of stale canvas/interpolated chrome.
  requestAnimationFrame(() => {
    clearThemeReveal(id);
  });
}

/**
 * Convenience helper to toggle between light and dark polarity from a trigger origin.
 */
export function toggleThemeMode(origin?: ThemeTransitionOrigin): void {
  const nextMode: ThemeMode = currentIsDark ? 'light' : 'dark';
  setThemeMode(nextMode, origin);
}

/**
 * Triggers a theme change using event pointer coordinates if present, or measures fallbackRef center
 * (useful for keyboard activation or menu triggers without pointer coordinates).
 */
export function triggerThemeWithOrigin(
  next: ThemeMode | 'toggle',
  origin?: ThemeTransitionOrigin,
  fallbackRef?: {
    current?: {
      measureInWindow?: (cb: (x: number, y: number, width: number, height: number) => void) => void;
      getBoundingClientRect?: () => DOMRect;
    } | null;
  } | null
): void {
  const targetMode: ThemeMode =
    next === 'toggle' ? (currentIsDark ? 'light' : 'dark') : next;

  const directPoint = extractPointFromOrigin(origin);
  if (directPoint) {
    setThemeMode(targetMode, directPoint);
    return;
  }

  const node = fallbackRef?.current;
  if (node && typeof node.measureInWindow === 'function') {
    try {
      node.measureInWindow((x, y, width, height) => {
        if (Number.isFinite(x) && Number.isFinite(y) && (width > 0 || height > 0)) {
          setThemeMode(targetMode, { x: x + width / 2, y: y + height / 2 });
        } else {
          setThemeMode(targetMode);
        }
      });
      return;
    } catch {}
  }

  if (Platform.OS === 'web' && node && typeof node.getBoundingClientRect === 'function') {
    const rect = node.getBoundingClientRect();
    if (rect.width > 0 || rect.height > 0) {
      setThemeMode(targetMode, { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
      return;
    }
  }

  setThemeMode(targetMode);
}

// Snapshot getters
export function getThemeSnapshot(): ThemeSnapshot {
  return cachedSnapshot;
}

export function getIsDark(): boolean {
  return currentIsDark;
}

export function getThemeMode(): ThemeMode {
  return currentMode;
}

export function getTheme(): RNThemeType {
  return currentTheme;
}

export function getThemeColors(): RNThemeType['colors'] {
  return currentTheme.colors;
}

export function isThemeReady(): boolean {
  return isReady;
}

/**
 * Store subscription helper for useSyncExternalStore
 */
export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// SCENE-SCOPED THEME STORE (Prevents Offscreen Warm Tabs From Re-Rendering)
// ═══════════════════════════════════════════════════════════════════════════

export interface ScopedThemeStore {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => ThemeSnapshot;
  getIsDark: () => boolean;
  getMode: () => ThemeMode;
  getColors: () => RNThemeType['colors'];
  getColor: <K extends keyof ColorTokens>(key: K) => ColorTokens[K];
  getSelector: <T>(selector: (theme: RNThemeType) => T) => T;
}

const GLOBAL_SCOPED_THEME_STORE: ScopedThemeStore = {
  subscribe: subscribeTheme,
  getSnapshot: getThemeSnapshot,
  getIsDark,
  getMode: getThemeMode,
  getColors: getThemeColors,
  getColor: (key) => currentTheme.colors[key],
  getSelector: (selector) => selector(currentTheme),
};

export const SceneThemeStoreContext = createContext<ScopedThemeStore>(GLOBAL_SCOPED_THEME_STORE);

export function createSceneThemeStore(): ScopedThemeStore & { setActive: (active: boolean) => void } {
  let active = true;
  let frozenSnapshot = cachedSnapshot;
  const localListeners = new Set<() => void>();
  let unsubGlobal: (() => void) | null = null;

  const emitLocal = () => {
    localListeners.forEach((listener) => {
      try {
        listener();
      } catch {}
    });
  };

  const handleGlobalChange = () => {
    if (!active) return;
    frozenSnapshot = cachedSnapshot;
    emitLocal();
  };

  const ensureGlobalSub = () => {
    if (active && localListeners.size > 0 && !unsubGlobal) {
      unsubGlobal = subscribeTheme(handleGlobalChange);
    } else if ((!active || localListeners.size === 0) && unsubGlobal) {
      unsubGlobal();
      unsubGlobal = null;
    }
  };

  return {
    subscribe(listener) {
      localListeners.add(listener);
      ensureGlobalSub();
      return () => {
        localListeners.delete(listener);
        ensureGlobalSub();
      };
    },
    getSnapshot: () => (active ? cachedSnapshot : frozenSnapshot),
    getIsDark: () => (active ? currentIsDark : frozenSnapshot.isDark),
    getMode: () => (active ? currentMode : frozenSnapshot.mode),
    getColors: () => (active ? currentTheme.colors : frozenSnapshot.colors),
    getColor: (key) => (active ? currentTheme.colors[key] : frozenSnapshot.colors[key]),
    getSelector: (selector) => selector(active ? currentTheme : frozenSnapshot.theme),
    setActive(nextActive: boolean) {
      if (active === nextActive) return;
      active = nextActive;
      if (!nextActive) {
        frozenSnapshot = cachedSnapshot;
      }
      ensureGlobalSub();
      if (nextActive && frozenSnapshot !== cachedSnapshot) {
        frozenSnapshot = cachedSnapshot;
        emitLocal();
      }
    },
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// FINE-GRAINED SELECTOR HOOKS
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Subscribes ONLY to isDark boolean. Zero re-renders when mode toggles between
 * system and dark/light if the resolved boolean does not change, and zero
 * re-renders while inside an offscreen warm tab.
 */
export function useIsDark(): boolean {
  const sceneStore = useContext(SceneThemeStoreContext);
  return useSyncExternalStore(sceneStore.subscribe, sceneStore.getIsDark, sceneStore.getIsDark);
}

/**
 * Subscribes to the theme mode ('light' | 'dark' | 'system').
 */
export function useThemeMode(): ThemeMode {
  const sceneStore = useContext(SceneThemeStoreContext);
  return useSyncExternalStore(sceneStore.subscribe, sceneStore.getMode, sceneStore.getMode);
}

/**
 * Subscribes to the frozen theme colors object pointer.
 */
export function useThemeColors(): RNThemeType['colors'] {
  const sceneStore = useContext(SceneThemeStoreContext);
  return useSyncExternalStore(sceneStore.subscribe, sceneStore.getColors, sceneStore.getColors);
}

/**
 * Fine-grained selector for a single color token.
 */
export function useThemeColor<K extends keyof ColorTokens>(tokenKey: K): ColorTokens[K] {
  const sceneStore = useContext(SceneThemeStoreContext);
  const getSelectedColor = useCallback(() => sceneStore.getColor(tokenKey), [sceneStore, tokenKey]);
  return useSyncExternalStore(sceneStore.subscribe, getSelectedColor, getSelectedColor);
}

/**
 * Conditional fine-grained selector for any derived value from theme.
 * When `enabled` is false, returns undefined without ever re-rendering on theme changes.
 */
export function useThemeSelector<T>(
  selector: (theme: RNThemeType) => T,
  enabled = true
): T | undefined {
  const sceneStore = useContext(SceneThemeStoreContext);
  const getValue = useCallback(
    () => (enabled ? sceneStore.getSelector(selector) : undefined),
    [sceneStore, enabled, selector]
  );
  return useSyncExternalStore(sceneStore.subscribe, getValue, getValue);
}

/**
 * Returns stable setThemeMode callback (0 re-renders on theme change).
 */
export function useSetThemeMode(): (mode: ThemeMode, origin?: ThemeTransitionOrigin) => void {
  return setThemeMode;
}

/**
 * Returns stable toggleThemeMode callback (0 re-renders on theme change).
 */
export function useToggleTheme(): (origin?: ThemeTransitionOrigin) => void {
  return toggleThemeMode;
}

/**
 * Backward-compatible zero-allocation drop-in hook replacing heavy Context consumers.
 */
export function useTheme(): ThemeSnapshot {
  const sceneStore = useContext(SceneThemeStoreContext);
  return useSyncExternalStore(
    sceneStore.subscribe,
    sceneStore.getSnapshot,
    sceneStore.getSnapshot
  );
}
