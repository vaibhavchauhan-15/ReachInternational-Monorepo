"use client";

import React, { useEffect, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { attachWebHapticsRuntime } from "@/lib/haptics";
import { ensureWebPreferencesInitialized } from "@/lib/preferences/storage";

export type Theme = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export type ThemeTransitionOrigin =
  | { x: number; y: number }
  | Element
  | {
      currentTarget?: EventTarget | null;
      target?: EventTarget | null;
      clientX?: number;
      clientY?: number;
      detail?: number;
    }
  | null
  | undefined;

export interface ThemeContextType {
  theme: Theme;
  resolvedTheme: ResolvedTheme;
  isDark: boolean;
  setTheme: (theme: Theme, origin?: ThemeTransitionOrigin) => void;
  toggleTheme: (origin?: ThemeTransitionOrigin) => void;
}

const STORAGE_KEY = "reachinternational-theme";
const REVEAL_DURATION_MS = 380;
const REVEAL_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";

const listeners = new Set<() => void>();

let storeInitialized = false;
let currentTheme: Theme = "system";
let currentResolvedTheme: ResolvedTheme = "light";
let mediaQuery: MediaQueryList | null = null;
let activeViewTransition: { skipTransition?: () => void } | null = null;

function isValidTheme(value: string | null): value is Theme {
  return value === "light" || value === "dark" || value === "system";
}

function getSystemDark(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  if (!mediaQuery) {
    mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
  }
  return mediaQuery.matches;
}

function resolvePolarity(theme: Theme, systemDark: boolean): ResolvedTheme {
  return theme === "dark" || (theme === "system" && systemDark) ? "dark" : "light";
}

function applyDomTheme(resolved: ResolvedTheme): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const isDark = resolved === "dark";
  if (root.classList.contains("dark") !== isDark) {
    root.classList.toggle("dark", isDark);
  }
  if (root.style.colorScheme !== resolved) {
    root.style.colorScheme = resolved;
  }
  // NOTE: never write an inline body background here. `body` already resolves
  // `background-color: var(--color-canvas)`, and `.dark` re-declares the token, so a
  // manual inline write only adds a redundant style invalidation on every switch.
}

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

function buildSnapshot(theme: Theme, resolvedTheme: ResolvedTheme): ThemeContextType {
  return Object.freeze({
    theme,
    resolvedTheme,
    isDark: resolvedTheme === "dark",
    setTheme,
    toggleTheme,
  });
}

let cachedSnapshot: ThemeContextType = buildSnapshot("system", "light");
const SERVER_SNAPSHOT: ThemeContextType = cachedSnapshot;

function updateSnapshot(theme: Theme, resolved: ResolvedTheme): boolean {
  if (theme === currentTheme && resolved === currentResolvedTheme) {
    return false;
  }
  currentTheme = theme;
  currentResolvedTheme = resolved;
  cachedSnapshot = buildSnapshot(theme, resolved);
  return true;
}

function ensureStoreInitialized(): void {
  if (storeInitialized || typeof window === "undefined") return;
  storeInitialized = true;

  let stored: Theme = "system";
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (isValidTheme(raw)) {
      stored = raw;
    }
  } catch {
    // Storage access blocked
  }

  const systemDark = getSystemDark();
  const resolved = resolvePolarity(stored, systemDark);
  currentTheme = stored;
  currentResolvedTheme = resolved;
  cachedSnapshot = buildSnapshot(stored, resolved);
  applyDomTheme(resolved);

  const handleMediaChange = () => {
    if (currentTheme !== "system") return;
    const nextResolved = resolvePolarity("system", getSystemDark());
    if (updateSnapshot("system", nextResolved)) {
      applyDomTheme(nextResolved);
      notifyListeners();
    }
  };

  if (mediaQuery) {
    if (typeof mediaQuery.addEventListener === "function") {
      mediaQuery.addEventListener("change", handleMediaChange);
    } else if (typeof mediaQuery.addListener === "function") {
      mediaQuery.addListener(handleMediaChange);
    }
  }

  window.addEventListener("storage", (e: StorageEvent) => {
    if (e.key !== STORAGE_KEY) return;
    const nextTheme: Theme = isValidTheme(e.newValue) ? e.newValue : "system";
    const nextResolved = resolvePolarity(nextTheme, getSystemDark());
    if (updateSnapshot(nextTheme, nextResolved)) {
      applyDomTheme(nextResolved);
      notifyListeners();
    }
  });
}

function getElementCenter(el: Element | null | undefined): { x: number; y: number } | null {
  if (!el || typeof el.getBoundingClientRect !== "function") return null;
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return null;
  return {
    x: rect.left + rect.width / 2,
    y: rect.top + rect.height / 2,
  };
}

function resolveOriginPoint(origin?: ThemeTransitionOrigin): { x: number; y: number } {
  const vw = typeof window !== "undefined" ? window.innerWidth : 0;
  const vh = typeof window !== "undefined" ? window.innerHeight : 0;
  const clamp = (x: number, y: number) => ({
    x: Math.max(0, Math.min(vw, x)),
    y: Math.max(0, Math.min(vh, y)),
  });

  if (origin) {
    if ("x" in origin && "y" in origin && typeof origin.x === "number" && typeof origin.y === "number") {
      if (Number.isFinite(origin.x) && Number.isFinite(origin.y)) {
        return clamp(origin.x, origin.y);
      }
    }

    if (typeof Element !== "undefined" && origin instanceof Element) {
      const center = getElementCenter(origin);
      if (center) return clamp(center.x, center.y);
    }

    if (typeof origin === "object" && !(typeof Element !== "undefined" && origin instanceof Element)) {
      const evtOrigin = origin as {
        currentTarget?: EventTarget | null;
        target?: EventTarget | null;
        clientX?: number;
        clientY?: number;
        detail?: number;
      };
      const isKeyboardActivation =
        evtOrigin.detail === 0 || (evtOrigin.clientX === 0 && evtOrigin.clientY === 0);

      if (!isKeyboardActivation && typeof evtOrigin.clientX === "number" && typeof evtOrigin.clientY === "number") {
        if (Number.isFinite(evtOrigin.clientX) && Number.isFinite(evtOrigin.clientY)) {
          return clamp(evtOrigin.clientX, evtOrigin.clientY);
        }
      }

      const candidate =
        (typeof Element !== "undefined" && evtOrigin.currentTarget instanceof Element ? evtOrigin.currentTarget : null) ??
        (typeof Element !== "undefined" && evtOrigin.target instanceof Element ? evtOrigin.target : null);
      const center = getElementCenter(candidate);
      if (center) return clamp(center.x, center.y);
    }
  }

  if (typeof document !== "undefined") {
    const active = document.activeElement;
    if (active instanceof Element && active !== document.body && active !== document.documentElement) {
      const toggleEl = active.closest("[data-theme-toggle]") ?? active;
      const center = getElementCenter(toggleEl);
      if (center) return clamp(center.x, center.y);
    }
    const fallbackToggle = document.querySelector("[data-theme-toggle]");
    const center = getElementCenter(fallbackToggle);
    if (center) return clamp(center.x, center.y);
  }

  return { x: vw / 2, y: vh / 2 };
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return true;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function commitInstant(nextTheme: Theme, nextResolved: ResolvedTheme): void {
  const root = document.documentElement;
  root.classList.add("theme-changing");
  applyDomTheme(nextResolved);
  updateSnapshot(nextTheme, nextResolved);
  notifyListeners();
  requestAnimationFrame(() => {
    root.classList.remove("theme-changing");
  });
}

export function setTheme(newTheme: Theme, origin?: ThemeTransitionOrigin): void {
  ensureStoreInitialized();

  try {
    localStorage.setItem(STORAGE_KEY, newTheme);
  } catch {
    // Storage access blocked
  }

  const nextResolved = resolvePolarity(newTheme, getSystemDark());
  const polarityChanged = nextResolved !== currentResolvedTheme;

  if (!polarityChanged) {
    if (updateSnapshot(newTheme, nextResolved)) {
      notifyListeners();
    }
    return;
  }

  if (typeof document === "undefined") return;

  type DocumentWithViewTransition = Document & {
    startViewTransition?: (cb: () => void) => {
      ready: Promise<void>;
      finished: Promise<void>;
      skipTransition?: () => void;
    };
  };

  const doc = document as DocumentWithViewTransition;
  const canAnimate =
    typeof doc.startViewTransition === "function" &&
    doc.visibilityState !== "hidden" &&
    !prefersReducedMotion();

  if (!canAnimate) {
    commitInstant(newTheme, nextResolved);
    return;
  }

  const root = document.documentElement;

  if (activeViewTransition) {
    try {
      activeViewTransition.skipTransition?.();
    } catch {
      // Ignore already finished transitions
    }
    root.classList.remove("theme-changing");
    activeViewTransition = null;
  }

  const { x, y } = resolveOriginPoint(origin);
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const endRadius = Math.hypot(Math.max(x, vw - x), Math.max(y, vh - y));

  let transition: ReturnType<NonNullable<DocumentWithViewTransition["startViewTransition"]>>;
  try {
    transition = doc.startViewTransition!(() => {
      root.classList.add("theme-changing");
      applyDomTheme(nextResolved);
      updateSnapshot(newTheme, nextResolved);
      try {
        flushSync(() => {
          notifyListeners();
        });
      } catch {
        notifyListeners();
      }
    });
  } catch {
    root.classList.remove("theme-changing");
    commitInstant(newTheme, nextResolved);
    return;
  }

  activeViewTransition = transition;

  transition.ready
    .then(() => {
      if (activeViewTransition !== transition) return;
      root.classList.remove("theme-changing");

      root.animate(
        {
          clipPath: [
            `circle(0px at ${x}px ${y}px)`,
            `circle(${endRadius}px at ${x}px ${y}px)`,
          ],
        },
        {
          duration: REVEAL_DURATION_MS,
          easing: REVEAL_EASING,
          pseudoElement: "::view-transition-new(root)",
        }
      );
    })
    .catch(() => {
      if (activeViewTransition === transition) {
        root.classList.remove("theme-changing");
      }
    });

  transition.finished
    .finally(() => {
      if (activeViewTransition === transition) {
        root.classList.remove("theme-changing");
        activeViewTransition = null;
      }
    })
    .catch(() => {});
}

export function toggleTheme(origin?: ThemeTransitionOrigin): void {
  ensureStoreInitialized();
  const nextTheme: Theme = currentResolvedTheme === "dark" ? "light" : "dark";
  setTheme(nextTheme, origin);
}

function subscribeTheme(listener: () => void): () => void {
  ensureStoreInitialized();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getClientSnapshot(): ThemeContextType {
  ensureStoreInitialized();
  return cachedSnapshot;
}

function getServerSnapshot(): ThemeContextType {
  return SERVER_SNAPSHOT;
}

function getClientResolvedSnapshot(): ResolvedTheme {
  ensureStoreInitialized();
  return currentResolvedTheme;
}

function getServerResolvedSnapshot(): ResolvedTheme {
  return "light";
}

/**
 * Zero-cost provider shim. Theme state lives in the module store above and is read
 * through useSyncExternalStore, so a React context here would only add a stable-but-
 * stale reconciliation node over the whole app for no benefit.
 */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    ensureStoreInitialized();
    ensureWebPreferencesInitialized();
    return attachWebHapticsRuntime();
  }, []);

  return <>{children}</>;
}

export function useTheme(): ThemeContextType {
  return useSyncExternalStore(subscribeTheme, getClientSnapshot, getServerSnapshot);
}

export function useResolvedTheme(): ResolvedTheme {
  return useSyncExternalStore(
    subscribeTheme,
    getClientResolvedSnapshot,
    getServerResolvedSnapshot
  );
}
