"use client";

import { useSyncExternalStore } from "react";
import { FONT_SCALE_PRESETS, type FontScalePreset } from "@reachinternational/design-tokens";
import {
  getWebPreferencesServerSnapshot,
  getWebPreferencesSnapshot,
  setWebFontScalePreset,
  setWebHapticsEnabled,
  subscribeWebPreferences,
} from "./storage";

export type { FontScalePreset };

export function useWebPreferences() {
  const state = useSyncExternalStore(
    subscribeWebPreferences,
    getWebPreferencesSnapshot,
    getWebPreferencesServerSnapshot
  );

  return {
    hapticsEnabled: state.hapticsEnabled,
    fontScale: state.fontScale,
    fontScaleMultiplier: FONT_SCALE_PRESETS[state.fontScale] ?? 1,
    setHapticsEnabled: setWebHapticsEnabled,
    setFontScale: setWebFontScalePreset,
  };
}

export function useWebTypeScale() {
  const { fontScale, fontScaleMultiplier, setFontScale } = useWebPreferences();
  return {
    preset: fontScale,
    scale: fontScaleMultiplier,
    setPreset: setFontScale,
  };
}

export { setWebHapticsEnabled, setWebFontScalePreset };
