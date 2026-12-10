"use client";

const CHUNK_RELOAD_STORAGE_KEY = "reach_chunk_reload_at";
const CHUNK_RELOAD_COOLDOWN_MS = 15_000;

const STALE_CHUNK_ERROR_PATTERNS = [
  "module factory is not available",
  "Loading chunk",
  "ChunkLoadError",
  "Failed to fetch dynamically imported module",
  "Importing a module script failed",
] as const;

/**
 * Returns true when an error was caused by stale client chunk / module factory skew
 * after a dev HMR restart or production deployment rollover.
 */
export function isStaleChunkError(error: Error | null | undefined): boolean {
  if (!error) return false;
  if (error.name === "ChunkLoadError") return true;
  const message = typeof error.message === "string" ? error.message : "";
  return STALE_CHUNK_ERROR_PATTERNS.some((pattern) => message.includes(pattern));
}

/**
 * Triggers a guarded one-shot hard reload when stale chunk skew is detected.
 * Uses sessionStorage with a 15s cooldown to prevent infinite reload loops.
 */
export function attemptChunkErrorReload(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const now = Date.now();
    const rawLast = window.sessionStorage.getItem(CHUNK_RELOAD_STORAGE_KEY);
    const lastReloadAt = rawLast ? Number(rawLast) : 0;
    if (Number.isFinite(lastReloadAt) && lastReloadAt > 0 && now - lastReloadAt < CHUNK_RELOAD_COOLDOWN_MS) {
      return false;
    }
    window.sessionStorage.setItem(CHUNK_RELOAD_STORAGE_KEY, String(now));
    window.location.reload();
    return true;
  } catch {
    return false;
  }
}
