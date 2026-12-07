/**
 * ReachInternational Mobile — Synchronous Menu Overlay Store
 * Powered by useSyncExternalStore for O(1) instant open/close transitions
 * with zero Context provider overhead or unrelated tree re-renders.
 */

import { useSyncExternalStore } from 'react';

let isOpen = false;
const listeners = new Set<() => void>();

function notify(): void {
  listeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Guard against faulty subscribers
    }
  });
}

export function getMenuOpenSnapshot(): boolean {
  return isOpen;
}

export function subscribeMenuOpen(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function openMenu(): void {
  if (isOpen) return;
  isOpen = true;
  notify();
}

export function closeMenu(): void {
  if (!isOpen) return;
  isOpen = false;
  notify();
}

export function toggleMenu(): void {
  isOpen = !isOpen;
  notify();
}

export function useIsMenuOpen(): boolean {
  return useSyncExternalStore(subscribeMenuOpen, getMenuOpenSnapshot, getMenuOpenSnapshot);
}

/** Testing helper: resets module state deterministically */
export function _resetMenuForTesting(): void {
  isOpen = false;
  listeners.clear();
}
