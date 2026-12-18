"use client";

import React from "react";
import { cn } from "@/lib/utils";

export type SettingsIconTone =
  | "primary"
  | "info"
  | "success"
  | "warning"
  | "danger"
  | "violet"
  | "neutral";

export type SettingsIconComponent = React.ComponentType<{
  size?: number | string;
  strokeWidth?: number | string;
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
}>;

export const SETTINGS_ICON_TONE_CLASSES: Record<SettingsIconTone, string> = {
  primary: "bg-sky-500/12 text-sky-700 dark:bg-sky-400/15 dark:text-sky-300",
  info: "bg-blue-500/12 text-blue-700 dark:bg-blue-400/15 dark:text-blue-300",
  success: "bg-emerald-500/12 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300",
  warning: "bg-amber-500/14 text-amber-800 dark:bg-amber-400/15 dark:text-amber-300",
  danger: "bg-rose-500/12 text-rose-700 dark:text-rose-400/15 dark:text-rose-300",
  violet: "bg-violet-500/12 text-violet-700 dark:bg-violet-400/15 dark:text-violet-300",
  neutral: "bg-[var(--color-hairline-soft)] text-[var(--color-body)]",
};

export interface SettingsIconBadgeProps {
  icon: SettingsIconComponent;
  tone?: SettingsIconTone;
  size?: "sm" | "md";
  className?: string;
  iconClassName?: string;
}

/**
 * Canonical semantic icon container shared by every Settings row, card, and spec tile.
 */
export function SettingsIconBadge({
  icon: Icon,
  tone = "primary",
  size = "md",
  className,
  iconClassName,
}: SettingsIconBadgeProps) {
  return (
    <span
      className={cn(
        "shrink-0 flex items-center justify-center transition-colors",
        size === "sm"
          ? "h-8 w-8 rounded-[8px]"
          : "h-9 w-9 sm:h-10 sm:w-10 rounded-[10px]",
        SETTINGS_ICON_TONE_CLASSES[tone],
        className
      )}
      aria-hidden="true"
    >
      <Icon
        className={cn(
          size === "sm"
            ? "h-4 w-4"
            : "h-[18px] w-[18px] sm:h-[19px] sm:w-[19px]",
          iconClassName
        )}
        strokeWidth={1.85}
        aria-hidden
      />
    </span>
  );
}

export interface SettingsCardProps extends React.HTMLAttributes<HTMLDivElement> {
  highlighted?: boolean;
  interactive?: boolean;
  hoverParent?: boolean;
  padding?: "row" | "panel" | "none";
}

const CARD_PADDING_CLASSES: Record<NonNullable<SettingsCardProps["padding"]>, string> = {
  row: "px-3.5 sm:px-4 py-3 sm:py-3.5 min-h-[60px] sm:min-h-[64px]",
  panel: "p-4 sm:p-5",
  none: "",
};

/**
 * Canonical Geist hairline settings surface container with consistent border, radius,
 * highlight state, and automatic animated-icon hover triggering.
 */
export function SettingsCard({
  highlighted = false,
  interactive = false,
  hoverParent = true,
  padding = "panel",
  className,
  children,
  ...props
}: SettingsCardProps) {
  return (
    <div
      data-hover-parent={hoverParent ? "true" : undefined}
      className={cn(
        "rounded-[var(--radius-md)] border bg-[var(--color-canvas-elevated)] transition-colors duration-150",
        highlighted
          ? "border-[var(--color-primary)]/45 ring-1 ring-[var(--color-primary)]/15"
          : "border-[var(--color-hairline)]",
        interactive &&
          "hover:border-[var(--color-ink)]/25 hover:bg-[var(--color-hairline-soft)]/60 active:scale-[0.995]",
        CARD_PADDING_CLASSES[padding],
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}
