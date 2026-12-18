"use client";

import React from "react";
import {
  AnimatedSlidersHorizontal,
  AnimatedSmartphone,
  AnimatedType,
} from "@/components/ui/animated-icons";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { SettingsCard, SettingsIconBadge } from "./SettingsCard";
import { SettingsShell } from "./SettingsShell";
import { SettingsNavCard } from "./SettingsNavCard";
import { SettingsToggleCard } from "./SettingsToggleCard";
import { useWebPreferences, type FontScalePreset } from "@/lib/preferences/store";
import { haptics } from "@/lib/haptics";

const FONT_SCALE_LABELS: Record<FontScalePreset, string> = {
  small: "Small (92%)",
  medium: "Default (100%)",
  large: "Large (120%)",
};

/**
 * Categorized Display & Tactile Preferences matching Native Mobile (apps/mobile/app/(app)/settings/preferences/index.tsx).
 */
export function PreferencesSettingsClient() {
  const { fontScale, hapticsEnabled, setHapticsEnabled } = useWebPreferences();

  return (
    <SettingsShell
      title="Preferences"
      breadcrumbs={[
        { label: "Settings", href: "/settings" },
        { label: "Preferences" },
      ]}
    >
      <div className="flex flex-col gap-3" role="group" aria-label="Preference options">
        <SettingsCard hoverParent padding="row" className="flex flex-col gap-3.5 sm:gap-4">
          <div className="flex items-center gap-3 sm:gap-3.5">
            <SettingsIconBadge icon={AnimatedSlidersHorizontal} tone="violet" />
            <div className="min-w-0 flex-1">
              <h2 className="text-sm sm:text-[15px] font-medium text-[var(--color-ink)] leading-snug">
                Theme Mode
              </h2>
              <p className="text-xs sm:text-[13px] text-[var(--color-mute)] leading-snug mt-0.5 text-pretty">
                Choose Light, Dark, or System
              </p>
            </div>
          </div>

          <ThemeToggle
            variant="segmented"
            fullWidth
            segmentedSize="md"
            itemTestIdPrefix="preference-theme"
            className="w-full"
          />
        </SettingsCard>

        <SettingsNavCard
          href="/settings/preference/font-size"
          icon={AnimatedType}
          tone="primary"
          title="Font Size"
          subtitle="Adjust display text size"
          valueText={FONT_SCALE_LABELS[fontScale]}
          testId="preference-font-size-link"
        />

        <SettingsToggleCard
          id="haptics-preference-toggle"
          testId="preference-haptics-toggle"
          icon={AnimatedSmartphone}
          tone="success"
          title="Haptic Feedback"
          description="Tactile vibration on taps"
          checked={hapticsEnabled}
          switchHaptic={false}
          onChange={(checked) => {
            setHapticsEnabled(checked);
            if (checked) {
              haptics.confirm();
            }
          }}
          switchAriaLabel="Toggle Haptic Feedback"
        />
      </div>
    </SettingsShell>
  );
}
