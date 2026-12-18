"use client";

import React from "react";
import Link from "next/link";
import { AnimatedChevronRight } from "@/components/ui/animated-icons";
import { cn } from "@/lib/utils";
import { haptics } from "@/lib/haptics";
import { markMobileNavIntent } from "@/lib/navigation/mobileTransitionStore";
import {
  SETTINGS_ICON_TONE_CLASSES,
  SettingsIconBadge,
  type SettingsIconComponent,
  type SettingsIconTone,
} from "./SettingsCard";

export { SETTINGS_ICON_TONE_CLASSES, type SettingsIconTone, type SettingsIconComponent };

export interface SettingsNavCardProps {
  href: string;
  icon: SettingsIconComponent;
  tone?: SettingsIconTone;
  title: string;
  subtitle: string;
  badge?: React.ReactNode;
  valueText?: string;
  disabled?: boolean;
  onPressDisabled?: () => void;
  testId?: string;
  className?: string;
}

/**
 * Interactive categorized navigation row matching Native Mobile's Settings hub cards.
 * Uses SettingsIconBadge, crisp 1px Geist hairline, >=44px touch target,
 * and automatic parent-hover animated icons.
 */
export function SettingsNavCard({
  href,
  icon,
  tone = "primary",
  title,
  subtitle,
  badge,
  valueText,
  disabled = false,
  onPressDisabled,
  testId,
  className,
}: SettingsNavCardProps) {
  const innerContent = (
    <>
      <SettingsIconBadge icon={icon} tone={tone} />

      <span className="flex-1 min-w-0 text-left">
        <span className="flex items-center gap-2 min-w-0 flex-wrap">
          <span className="text-sm sm:text-[15px] font-medium text-[var(--color-ink)] leading-snug truncate">
            {title}
          </span>
          {badge}
        </span>
        <span className="block text-xs sm:text-[13px] text-[var(--color-mute)] leading-snug mt-0.5 text-pretty">
          {subtitle}
        </span>
      </span>

      {valueText && (
        <span className="text-xs font-mono text-[var(--color-mute)] shrink-0 hidden sm:inline max-w-[180px] md:max-w-[260px] truncate">
          {valueText}
        </span>
      )}

      <AnimatedChevronRight
        size={16}
        className={cn(
          "h-4 w-4 shrink-0 transition-transform duration-150",
          disabled
            ? "text-[var(--color-faint)] opacity-50"
            : "text-[var(--color-faint)] group-hover:text-[var(--color-ink)] group-hover:translate-x-0.5"
        )}
        aria-hidden
      />
    </>
  );

  const sharedClasses = cn(
    "group w-full flex items-center gap-3 sm:gap-3.5 rounded-[var(--radius-md)] border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] px-3.5 sm:px-4 py-3 sm:py-3.5 min-h-[60px] sm:min-h-[64px] transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-link)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-canvas)]",
    disabled
      ? "opacity-65 cursor-not-allowed"
      : "hover:border-[var(--color-ink)]/25 hover:bg-[var(--color-hairline-soft)]/60 active:scale-[0.995]",
    className
  );

  if (disabled) {
    return (
      <button
        type="button"
        data-testid={testId}
        onClick={() => {
          haptics.warning();
          onPressDisabled?.();
        }}
        className={sharedClasses}
        aria-disabled="true"
      >
        {innerContent}
      </button>
    );
  }

  return (
    <Link
      href={href}
      data-testid={testId}
      onClick={() => {
        haptics.tap();
        markMobileNavIntent(href, "forward");
      }}
      className={sharedClasses}
    >
      {innerContent}
    </Link>
  );
}
