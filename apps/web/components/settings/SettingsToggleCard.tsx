"use client";

import React from "react";
import { Switch } from "@/components/ui/Switch";
import { cn } from "@/lib/utils";
import {
  SettingsCard,
  SettingsIconBadge,
  type SettingsIconComponent,
  type SettingsIconTone,
} from "./SettingsCard";

export interface SettingsToggleCardProps {
  id?: string;
  icon: SettingsIconComponent;
  tone?: SettingsIconTone;
  title: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  badge?: React.ReactNode;
  highlighted?: boolean;
  switchAriaLabel?: string;
  switchHaptic?: boolean;
  testId?: string;
  className?: string;
}

/**
 * Interactive preference/channel switch card matching Mobile Settings rows.
 * Uses SettingsCard + SettingsIconBadge + Switch with animated icons on card hover.
 */
export function SettingsToggleCard({
  id,
  icon,
  tone = "primary",
  title,
  description,
  checked,
  onChange,
  disabled = false,
  badge,
  highlighted = false,
  switchAriaLabel,
  switchHaptic = true,
  testId,
  className,
}: SettingsToggleCardProps) {
  return (
    <SettingsCard
      data-testid={testId}
      highlighted={highlighted}
      padding="row"
      className={cn(
        "flex items-center justify-between gap-3 sm:gap-3.5",
        disabled && "opacity-60",
        className
      )}
    >
      <div className="flex items-center gap-3 sm:gap-3.5 min-w-0 flex-1">
        <SettingsIconBadge icon={icon} tone={tone} />

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm sm:text-[15px] font-medium text-[var(--color-ink)] leading-snug">
              {title}
            </span>
            {badge}
          </div>
          <p className="text-xs sm:text-[13px] text-[var(--color-mute)] leading-snug mt-0.5 text-pretty">
            {description}
          </p>
        </div>
      </div>

      <Switch
        id={id}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        disabled={disabled}
        haptic={switchHaptic}
        aria-label={switchAriaLabel || `Toggle ${title}`}
        size="md"
        className="shrink-0 min-h-[44px] min-w-[44px] items-center justify-end"
      />
    </SettingsCard>
  );
}
