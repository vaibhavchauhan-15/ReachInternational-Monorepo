import { FONT_SCALE_PRESETS, type FontScalePreset } from "@reachinternational/design-tokens";

export type { FontScalePreset };

export const WEB_FONT_SCALE_STORAGE_KEY = "reachinternational-font-scale";
export const WEB_HAPTICS_STORAGE_KEY = "reachinternational-haptics-enabled";

export interface WebPreferencesState {
  hapticsEnabled: boolean;
  fontScale: FontScalePreset;
}

const DEFAULT_STATE: WebPreferencesState = {
  hapticsEnabled: true,
  fontScale: "medium",
};

let currentState: WebPreferencesState = DEFAULT_STATE;
let hydratedFromStorage = false;
const listeners = new Set<() => void>();

function normalizeFontScale(raw: string | null | undefined): FontScalePreset {
  if (raw === "small" || raw === "medium" || raw === "large") {
    return raw;
  }
  return "medium";
}

export function applyFontScaleToDocument(preset: FontScalePreset): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const scale = FONT_SCALE_PRESETS[preset] ?? 1;
  root.setAttribute("data-font-scale", preset);
  root.style.setProperty("--font-scale", String(scale));
}

function hydrateFromLocalStorage(): void {
  if (hydratedFromStorage || typeof window === "undefined") return;
  hydratedFromStorage = true;

  try {
    const rawHaptics = window.localStorage.getItem(WEB_HAPTICS_STORAGE_KEY);
    const rawScale = window.localStorage.getItem(WEB_FONT_SCALE_STORAGE_KEY);

    const hapticsEnabled = rawHaptics === null ? true : rawHaptics !== "false";
    const fontScale = normalizeFontScale(rawScale);

    currentState = { hapticsEnabled, fontScale };
    applyFontScaleToDocument(fontScale);
  } catch {
    currentState = DEFAULT_STATE;
  }
}

let storageListenerAttached = false;

export function ensureWebPreferencesInitialized(): void {
  hydrateFromLocalStorage();
  if (storageListenerAttached || typeof window === "undefined") return;
  storageListenerAttached = true;

  window.addEventListener("storage", (event) => {
    if (
      event.key !== WEB_HAPTICS_STORAGE_KEY &&
      event.key !== WEB_FONT_SCALE_STORAGE_KEY
    ) {
      return;
    }

    hydratedFromStorage = false;
    hydrateFromLocalStorage();
    for (const listener of listeners) {
      listener();
    }
  });
}

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function getWebPreferencesSnapshot(): WebPreferencesState {
  ensureWebPreferencesInitialized();
  return currentState;
}

export function getWebPreferencesServerSnapshot(): WebPreferencesState {
  return DEFAULT_STATE;
}

export function subscribeWebPreferences(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function isWebHapticsEnabled(): boolean {
  if (typeof window === "undefined") return currentState.hapticsEnabled;
  return getWebPreferencesSnapshot().hapticsEnabled;
}

export function setWebHapticsEnabled(enabled: boolean): void {
  hydrateFromLocalStorage();
  if (currentState.hapticsEnabled === enabled) return;

  currentState = { ...currentState, hapticsEnabled: enabled };
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(WEB_HAPTICS_STORAGE_KEY, String(enabled));
    } catch {
      // ignore quota/private-mode storage failure
    }
  }
  notifyListeners();
}

export function getWebFontScalePreset(): FontScalePreset {
  if (typeof window === "undefined") return "medium";
  return getWebPreferencesSnapshot().fontScale;
}

export function setWebFontScalePreset(preset: FontScalePreset): void {
  hydrateFromLocalStorage();
  const normalized = normalizeFontScale(preset);
  applyFontScaleToDocument(normalized);

  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(WEB_FONT_SCALE_STORAGE_KEY, normalized);
    } catch {
      // ignore quota/private-mode storage failure
    }
  }

  if (currentState.fontScale !== normalized) {
    currentState = { ...currentState, fontScale: normalized };
    notifyListeners();
  }
}
