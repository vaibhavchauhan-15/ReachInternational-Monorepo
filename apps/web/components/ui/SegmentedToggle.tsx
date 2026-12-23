"use client";

import React, { useId } from "react";
import { LayoutGroup, motion, useReducedMotion } from "framer-motion";
import { cn } from "@/lib/utils";
import { haptics, suppressWebHapticEvent } from "@/lib/haptics";

export interface SegmentedToggleItem<T extends string = string> {
  id: T;
  label: React.ReactNode;
  icon?: React.ReactNode;
  count?: number | string;
  badge?: React.ReactNode;
  disabled?: boolean;
  title?: string;
  testId?: string;
}

export type SegmentedToggleSize = "xs" | "sm" | "md" | "lg";
export type SegmentedToggleTone = "brand" | "ink" | "surface";

export interface SegmentedToggleProps<T extends string = string> {
  items: SegmentedToggleItem<T>[];
  value: T;
  onChange: (value: T, event?: React.MouseEvent<HTMLButtonElement>) => void;
  /** Optional layoutId prefix for Framer Motion spring transition */
  layoutIdPrefix?: string;
  size?: SegmentedToggleSize;
  /** Visual variant: 'brand' (Sky Blue), 'ink' (Monochrome Logs), or 'surface' (Subtle Card Pill) */
  tone?: SegmentedToggleTone;
  /** Layout orientation: "horizontal" (default) or "vertical" */
  orientation?: "horizontal" | "vertical";
  /** If true, forces full width on all viewports */
  fullWidth?: boolean;
  /** If true (default), automatically adapts to equal-width grid on mobile and inline-flex on desktop */
  responsive?: boolean;
  className?: string;
  itemClassName?: string;
  ariaLabel?: string;
  /** Marks the segmented control and its buttons as theme triggers excluded from transition freeze */
  dataThemeToggle?: boolean;
}

const sizeStyles: Record<
  SegmentedToggleSize,
  {
    container: string;
    item: string;
    text: string;
    icon: number;
    badge: string;
    pillRadius: string;
  }
> = {
  xs: {
    container: "p-0.5 rounded-lg",
    item: "py-1 px-2 sm:px-2.5 rounded-md min-h-[32px] sm:min-h-[32px]",
    text: "text-xs font-bold tracking-tight",
    icon: 13,
    badge: "text-xs px-1.5 py-0.5",
    pillRadius: "rounded-md",
  },
  sm: {
    container: "p-0.5 sm:p-1 rounded-lg sm:rounded-xl",
    item: "py-1.5 px-2.5 sm:py-1.5 sm:px-3 rounded-md sm:rounded-lg min-h-[40px] sm:min-h-[36px]",
    text: "text-xs font-semibold tracking-normal",
    icon: 14,
    badge: "text-xs px-1.5 py-0.5",
    pillRadius: "rounded-md sm:rounded-lg",
  },
  md: {
    container: "p-1 sm:p-1.5 rounded-xl sm:rounded-2xl",
    item: "py-2 px-1 min-[360px]:px-2.5 sm:py-2.5 sm:px-4 rounded-lg sm:rounded-xl min-h-[44px] sm:min-h-[44px]",
    text: "text-[11px] min-[360px]:text-sm font-semibold sm:font-bold tracking-normal",
    icon: 15,
    badge: "text-xs px-1.5 py-0.5",
    pillRadius: "rounded-lg sm:rounded-xl",
  },
  lg: {
    container: "p-1 sm:p-2 rounded-xl sm:rounded-2xl",
    item: "py-2.5 px-3.5 sm:py-3 sm:px-5 rounded-lg sm:rounded-xl min-h-[44px] sm:min-h-[46px]",
    text: "text-base sm:text-base font-bold",
    icon: 16,
    badge: "text-xs px-1.5 py-0.5",
    pillRadius: "rounded-lg sm:rounded-xl",
  },
};

const toneStyles: Record<
  SegmentedToggleTone,
  {
    container: string;
    pill: string;
    activeText: string;
    inactiveText: string;
    activeBadge: string;
    inactiveBadge: string;
  }
> = {
  brand: {
    container:
      "bg-neutral-100 dark:bg-neutral-900/90 border border-neutral-200/80 dark:border-neutral-800 shadow-inner",
    pill: "bg-sky-700 dark:bg-sky-700 shadow-sm shadow-sky-700/30 border border-sky-700",
    activeText: "text-white font-semibold sm:font-bold",
    inactiveText:
      "text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white font-medium hover:bg-neutral-200/50 dark:hover:bg-neutral-800/50",
    activeBadge: "bg-white/20 text-white border-white/30",
    inactiveBadge:
      "bg-neutral-200/80 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400 border-neutral-300/60 dark:border-neutral-700/60",
  },
  ink: {
    container:
      "bg-[var(--color-hairline-soft-surface)] border border-[var(--color-hairline)] shadow-2xs",
    pill: "bg-[var(--color-ink)] border border-[var(--color-ink)] shadow-xs",
    activeText: "text-[var(--color-canvas)] font-semibold",
    inactiveText:
      "text-[var(--color-mute)] hover:text-[var(--color-ink)] hover:bg-[var(--color-hairline)]/35 font-medium",
    activeBadge:
      "bg-[var(--color-canvas)]/20 text-[var(--color-canvas)] border-[var(--color-canvas)]/30",
    inactiveBadge:
      "bg-[var(--color-hairline)]/70 text-[var(--color-mute)] border-[var(--color-hairline)]",
  },
  surface: {
    container:
      "bg-[#f0f0f2] dark:bg-[#141414] border border-[var(--color-hairline)] shadow-inner",
    pill: "bg-white dark:bg-[#262626] border border-[#e2e2e4] dark:border-[#383838] shadow-xs",
    activeText: "text-[var(--color-ink)] font-semibold",
    inactiveText:
      "text-[var(--color-mute)] hover:text-[var(--color-ink)] hover:bg-black/5 dark:hover:bg-white/5 font-medium",
    activeBadge: "bg-sky-500/15 text-sky-700 dark:text-sky-400 border-sky-500/30",
    inactiveBadge:
      "bg-neutral-200/80 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400 border-neutral-300/60 dark:border-neutral-700/60",
  },
};

export function SegmentedToggle<T extends string = string>({
  items,
  value,
  onChange,
  layoutIdPrefix,
  size = "md",
  tone = "brand",
  orientation = "horizontal",
  fullWidth = false,
  responsive = true,
  className = "",
  itemClassName = "",
  ariaLabel,
  dataThemeToggle = false,
}: SegmentedToggleProps<T>) {
  const autoId = useId();
  const shouldReduceMotion = useReducedMotion();
  const effectiveLayoutId = `${layoutIdPrefix || "segmented-toggle"}-${autoId}`;
  const config = sizeStyles[size];
  const palette = toneStyles[tone];
  const isVertical = orientation === "vertical";

  // Derive responsive grid columns for mobile based on item count (up to 4)
  const mobileColsClass =
    items.length === 2
      ? "grid-cols-2"
      : items.length === 3
      ? "grid-cols-3"
      : items.length === 4
      ? "grid-cols-4"
      : "grid-flow-col auto-cols-max overflow-x-auto";

  const containerLayoutClass = isVertical
    ? fullWidth
      ? "w-full flex flex-col"
      : "inline-flex flex-col"
    : fullWidth
    ? `w-full grid ${mobileColsClass} sm:grid sm:${mobileColsClass}`
    : responsive
    ? `w-full grid ${mobileColsClass} sm:w-auto sm:inline-flex sm:items-center sm:gap-1`
    : `inline-flex items-center gap-1`;

  return (
    <LayoutGroup id={effectiveLayoutId}>
      <div
        role="tablist"
        aria-label={ariaLabel || "Segmented navigation toggle"}
        data-theme-toggle={dataThemeToggle ? "true" : undefined}
        className={cn(
          "relative self-start select-none transition-colors",
          palette.container,
          config.container,
          containerLayoutClass,
          className
        )}
      >
        {items.map((item) => {
          const isActive = item.id === value;

          return (
            <button
              key={item.id}
              role="tab"
              aria-selected={isActive}
              aria-disabled={item.disabled}
              data-theme-toggle={dataThemeToggle ? "true" : undefined}
              data-testid={item.testId}
              type="button"
              disabled={item.disabled}
              title={item.title}
              onClick={(e) => {
                if (item.disabled) {
                  suppressWebHapticEvent(e);
                  return;
                }
                if (item.id !== value) {
                  haptics.select();
                  onChange(item.id, e);
                } else {
                  suppressWebHapticEvent(e);
                }
              }}
              className={cn(
                "group group/tab interactive-parent relative flex items-center justify-center transition-colors cursor-pointer text-center select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/50",
                isVertical ? "flex-1 min-h-0 py-0 px-0.5" : config.item,
                config.text,
                isActive ? palette.activeText : palette.inactiveText,
                item.disabled && "opacity-40 cursor-not-allowed pointer-events-none",
                itemClassName
              )}
            >
              {isActive && (
                <motion.div
                  layoutId={effectiveLayoutId}
                  initial={false}
                  className={cn(
                    "absolute inset-0 z-0 pointer-events-none",
                    palette.pill,
                    isVertical ? "rounded-[5px] sm:rounded-md" : config.pillRadius
                  )}
                  transition={
                    shouldReduceMotion
                      ? { duration: 0 }
                      : { type: "spring", stiffness: 420, damping: 34, mass: 0.85 }
                  }
                />
              )}

              <motion.span
                whileTap={isActive || item.disabled || shouldReduceMotion ? undefined : { scale: 0.97 }}
                transition={{ duration: 0.08 }}
                className={cn(
                  "relative z-10 flex items-center justify-center gap-1 leading-none max-w-full min-w-0",
                  isVertical
                    ? "px-0"
                    : size === "xs"
                    ? "px-0.5"
                    : fullWidth
                    ? "gap-0.5 min-[360px]:gap-1 sm:gap-1.5 px-0 min-[360px]:px-0.5 sm:px-1.5"
                    : "sm:gap-1.5 px-1 sm:px-2"
                )}
              >
                {item.icon && (
                  <span className="shrink-0 flex items-center justify-center">
                    {item.icon}
                  </span>
                )}

                <span className="truncate">{item.label}</span>

                {item.badge}

                {item.count !== undefined && (
                  <span
                    className={cn(
                      "ml-1 rounded-full font-mono font-bold shrink-0 border",
                      config.badge,
                      isActive ? palette.activeBadge : palette.inactiveBadge
                    )}
                  >
                    {item.count}
                  </span>
                )}
              </motion.span>
            </button>
          );
        })}
      </div>
    </LayoutGroup>
  );
}
