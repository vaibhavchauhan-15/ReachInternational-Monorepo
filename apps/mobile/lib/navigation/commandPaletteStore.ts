/**
 * ReachInternational Mobile — Global Command Palette State Store
 *
 * Lightweight external store powered by React's `useSyncExternalStore`.
 * Allows any MobileHeader or screen trigger to open/close the single global
 * `<MobileCommandPaletteHost />` mounted at the `(app)` shell level without
 * mounting 50+ redundant Command Palette instances across individual screens.
 */

import { useSyncExternalStore } from 'react';

type Listener = () => void;

let commandPaletteOpen = false;
const listeners = new Set<Listener>();

function emitChange(): void {
  listeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Ignore individual subscriber errors to keep external store consistent
    }
  });
}

export function subscribeCommandPalette(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getCommandPaletteOpenSnapshot(): boolean {
  return commandPaletteOpen;
}

export function getCommandPaletteServerSnapshot(): boolean {
  return false;
}

export function openCommandPalette(): void {
  if (commandPaletteOpen) return;
  commandPaletteOpen = true;
  emitChange();
}

export function closeCommandPalette(): void {
  if (!commandPaletteOpen) return;
  commandPaletteOpen = false;
  emitChange();
}

export function toggleCommandPalette(): void {
  commandPaletteOpen = !commandPaletteOpen;
  emitChange();
}

export function useIsCommandPaletteOpen(): boolean {
  return useSyncExternalStore(
    subscribeCommandPalette,
    getCommandPaletteOpenSnapshot,
    getCommandPaletteServerSnapshot
  );
}
