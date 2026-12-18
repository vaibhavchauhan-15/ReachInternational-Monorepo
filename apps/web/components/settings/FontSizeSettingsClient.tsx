"use client";

import React, { useState } from "react";
import { AnimatedCheck, AnimatedType } from "@/components/ui/animated-icons";
import { FONT_SCALE_PRESETS } from "@reachinternational/design-tokens";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { SettingsCard, SettingsIconBadge } from "./SettingsCard";
import { SettingsShell } from "./SettingsShell";
import { SettingsSectionHeader } from "./SettingsSectionHeader";
import {
  useWebTypeScale,
  type FontScalePreset,
} from "@/lib/preferences/store";
import { haptics } from "@/lib/haptics";
import { cn } from "@/lib/utils";

interface ScaleOptionMeta {
  id: FontScalePreset;
  title: string;
  percentage: string;
  description: string;
}

const SCALE_OPTIONS: ScaleOptionMeta[] = [
  {
    id: "small",
    title: "Small",
    percentage: "92%",
    description: "Compact text for denser views",
  },
  {
    id: "medium",
    title: "Default (Medium)",
    percentage: "100%",
    description: "Balanced default text for daily use",
  },
  {
    id: "large",
    title: "Large",
    percentage: "120%",
    description: "Larger text for easier field reading",
  },
];

/**
 * Live Global Font Size & Shift Log Preview screen mirroring Mobile (apps/mobile/app/(app)/settings/preferences/font-size.tsx).
 */
export function FontSizeSettingsClient() {
  const { toast } = useToast();
  const { preset, setPreset } = useWebTypeScale();
  const [draftPreset, setDraftPreset] = useState<FontScalePreset | null>(null);
  const selectedPreset = draftPreset ?? preset;

  const previewMultiplier = FONT_SCALE_PRESETS[selectedPreset] ?? 1;
  const hasUnsavedChange = selectedPreset !== preset;

  const handleSelectOption = (optionId: FontScalePreset) => {
    haptics.select();
    setDraftPreset(optionId);
  };

  const handleApplyScale = () => {
    // Optimistically apply globally across the document immediately
    setPreset(selectedPreset);
    setDraftPreset(null);
    haptics.success();
    const chosen = SCALE_OPTIONS.find((item) => item.id === selectedPreset);
    toast(
      "success",
      "Display Scale Saved",
      `Typography updated to ${chosen?.title ?? selectedPreset} (${chosen?.percentage ?? "100%"}).`
    );
  };

  return (
    <SettingsShell
      title="Font Size"
      breadcrumbs={[
        { label: "Settings", href: "/settings" },
        { label: "Preferences", href: "/settings/preference" },
        { label: "Font Size" },
      ]}
    >
      <section aria-labelledby="font-scale-options-heading">
        <SettingsSectionHeader
          headingId="font-scale-options-heading"
          title="Typography Scale"
        />

        <div
          role="radiogroup"
          aria-label="Font size preset"
          className="flex flex-col gap-3"
        >
          {SCALE_OPTIONS.map((option) => {
            const isSelected = selectedPreset === option.id;
            const isCurrentlySaved = preset === option.id;
            return (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={isSelected}
                data-testid={`font-scale-option-${option.id}`}
                onClick={() => handleSelectOption(option.id)}
                className={cn(
                  "interactive-parent w-full text-left flex items-center justify-between gap-3 sm:gap-3.5 rounded-[var(--radius-md)] border bg-[var(--color-canvas-elevated)] px-3.5 sm:px-4 py-3 sm:py-3.5 min-h-[72px] transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-link)]",
                  isSelected
                    ? "border-[var(--color-primary)] ring-1 ring-[var(--color-primary)]/20"
                    : "border-[var(--color-hairline)] hover:border-[var(--color-ink)]/25"
                )}
              >
                <div className="flex items-center gap-3 sm:gap-3.5 min-w-0 flex-1">
                  <SettingsIconBadge
                    icon={AnimatedType}
                    tone={isSelected ? "info" : "neutral"}
                  />

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[15px] font-medium text-[var(--color-ink)] leading-snug">
                        {option.title}
                      </span>
                      <span className="font-mono text-xs text-[var(--color-mute)]">
                        {option.percentage}
                      </span>
                      {isCurrentlySaved && (
                        <Badge variant="active" dot>
                          ACTIVE
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs sm:text-[13px] text-[var(--color-mute)] mt-0.5 leading-snug break-words">
                      {option.description}
                    </p>
                  </div>
                </div>

                <span
                  aria-hidden="true"
                  className={cn(
                    "h-5 w-5 rounded-full border flex items-center justify-center shrink-0 transition-colors",
                    isSelected
                      ? "bg-[var(--color-primary)] border-[var(--color-primary)] text-white"
                      : "border-[var(--color-hairline)] bg-[var(--color-canvas)]"
                  )}
                >
                  {isSelected && <AnimatedCheck size={14} />}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section aria-labelledby="font-scale-preview-heading">
        <SettingsSectionHeader
          headingId="font-scale-preview-heading"
          title="Live Shift Log Preview"
          subtitle="Preview scaled headings, body, and numbers"
        />

        <SettingsCard
          data-testid="font-scale-preview-card"
          data-font-scale={selectedPreset}
          padding="panel"
          style={{ "--font-scale": previewMultiplier } as React.CSSProperties}
          className="flex flex-col gap-3"
        >
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="min-w-0">
              <p
                style={{ fontSize: `${Math.round(16 * previewMultiplier * 10) / 10}px` }}
                className="font-semibold text-[var(--color-ink)] leading-snug"
              >
                CAT 320D Excavator • EMP-0102
              </p>
              <p
                style={{ fontSize: `${Math.round(13 * previewMultiplier * 10) / 10}px` }}
                className="text-[var(--color-mute)] mt-0.5"
              >
                Morning Shift • Mumbai Metro Site B
              </p>
            </div>

            <Badge variant="success" dot>
              VERIFIED
            </Badge>
          </div>

          <div className="h-px bg-[var(--color-hairline)]" />

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div>
              <span
                style={{ fontSize: `${Math.round(11 * previewMultiplier * 10) / 10}px` }}
                className="block font-mono uppercase tracking-[0.06em] text-[var(--color-mute)]"
              >
                Opening Meter
              </span>
              <span
                style={{ fontSize: `${Math.round(14 * previewMultiplier * 10) / 10}px` }}
                className="font-mono font-semibold text-[var(--color-ink)] tabular-nums"
              >
                4,182.0 hrs
              </span>
            </div>

            <div>
              <span
                style={{ fontSize: `${Math.round(11 * previewMultiplier * 10) / 10}px` }}
                className="block font-mono uppercase tracking-[0.06em] text-[var(--color-mute)]"
              >
                Closing Meter
              </span>
              <span
                style={{ fontSize: `${Math.round(14 * previewMultiplier * 10) / 10}px` }}
                className="font-mono font-semibold text-[var(--color-ink)] tabular-nums"
              >
                4,190.5 hrs
              </span>
            </div>

            <div>
              <span
                style={{ fontSize: `${Math.round(11 * previewMultiplier * 10) / 10}px` }}
                className="block font-mono uppercase tracking-[0.06em] text-[var(--color-mute)]"
              >
                Shift Hours
              </span>
              <span
                style={{ fontSize: `${Math.round(14 * previewMultiplier * 10) / 10}px` }}
                className="font-mono font-semibold text-sky-700 dark:text-sky-400 tabular-nums"
              >
                8.5 hrs
              </span>
            </div>
          </div>
        </SettingsCard>
      </section>

      <div className="pt-1">
        <Button
          type="button"
          variant="primary"
          fullWidth
          disabled={!hasUnsavedChange}
          onClick={handleApplyScale}
          data-testid="save-font-scale-button"
        >
          {hasUnsavedChange ? "Save Changes" : "Scale Currently Active"}
        </Button>
      </div>
    </SettingsShell>
  );
}
