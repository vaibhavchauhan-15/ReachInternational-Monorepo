import React from "react";
import { cn } from "@/lib/utils";

export interface SettingsSectionHeaderProps {
  title: string;
  subtitle?: string;
  headingId?: string;
  rightSlot?: React.ReactNode;
  className?: string;
}

/**
 * Editorial uppercase Geist Mono section header matching Native Mobile's SettingsSection.
 */
export function SettingsSectionHeader({
  title,
  subtitle,
  headingId,
  rightSlot,
  className,
}: SettingsSectionHeaderProps) {
  return (
    <div className={cn("px-0.5 mb-2.5 flex items-baseline justify-between gap-3", className)}>
      <div className="min-w-0">
        <h2
          id={headingId}
          className="font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--color-mute)] leading-snug"
        >
          {title}
        </h2>
        {subtitle && (
          <p className="mt-0.5 text-xs text-[var(--color-mute)] leading-snug text-pretty break-words">
            {subtitle}
          </p>
        )}
      </div>
      {rightSlot && <div className="shrink-0">{rightSlot}</div>}
    </div>
  );
}
