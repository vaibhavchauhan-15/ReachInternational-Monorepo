"use client";

import { ReactNode } from "react";
import { Check } from "lucide-react";
import { AnimatedLock } from "@/components/ui/animated-icons";

export interface FormSectionCardProps {
  id?: string;
  stepNumber: number | string;
  title: string;
  description?: string;
  icon?: ReactNode;
  isMandatory?: boolean;
  isCompleted?: boolean;
  isReadOnly?: boolean;
  headerAction?: ReactNode;
  children: ReactNode;
  className?: string;
}

/**
 * Reusable Form Section Container
 * Displays section step number, optional icon, title, completion checkmark,
 * read-only badge, and card-level hover micro-interaction via data-hover-parent.
 */
export function FormSectionCard({
  id,
  stepNumber,
  title,
  description,
  icon,
  isMandatory = true,
  isCompleted = false,
  isReadOnly = false,
  headerAction,
  children,
  className = "",
}: FormSectionCardProps) {
  return (
    <div
      id={id}
      className={`rounded-xl border bg-[var(--color-canvas)]/70 p-4 sm:p-5 space-y-3.5 transition-colors duration-200 ${
        isCompleted && !isReadOnly
          ? "border-emerald-500/45 dark:border-emerald-400/40"
          : "border-[var(--color-hairline)]"
      } ${className}`}
    >
      {/* Header Row */}
      <div className="flex items-center justify-between pb-3 border-b border-[var(--color-hairline)] gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          {/* Step Number Indicator — Always preserves step number */}
          <span
            className={`flex items-center justify-center w-5 h-5 rounded-md text-[10px] font-mono font-semibold shrink-0 transition-colors ${
              isCompleted && !isReadOnly
                ? "bg-emerald-500 text-white"
                : isReadOnly
                ? "bg-neutral-500/10 text-neutral-600 dark:text-neutral-400 border border-neutral-500/20"
                : "bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20"
            }`}
          >
            {stepNumber}
          </span>

          {/* Section Icon if provided */}
          {icon && (
            <span className="shrink-0 flex items-center justify-center">
              {icon}
            </span>
          )}

          <div className="min-w-0">
            <h3 className="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-[var(--color-ink)] truncate">
              {title}
            </h3>
            {description && (
              <p className="text-[10px] sm:text-[11px] text-[var(--color-mute)] truncate">
                {description}
              </p>
            )}
          </div>
        </div>

        {/* Right Badges & Actions */}
        <div className="flex items-center gap-1.5 shrink-0">
          {headerAction}

          {/* View Only Chip with Lock Icon */}
          {isReadOnly ? (
            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-neutral-500/10 text-neutral-600 dark:text-neutral-400 border border-neutral-500/20"
              title="View Only Section"
            >
              <AnimatedLock size={10} className="w-2.5 h-2.5 text-neutral-500 shrink-0" />
              <span>View Only</span>
            </span>
          ) : (
            <>
              {/* Completed Green Tick Badge (icon only, no redundant text) */}
              {isCompleted && (
                <span
                  role="img"
                  className="inline-flex items-center justify-center w-5 h-5 rounded-md bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 shrink-0"
                  title="Section Completed"
                  aria-label="Completed"
                >
                  <Check className="w-3 h-3 stroke-[2.5]" aria-hidden="true" />
                </span>
              )}

              {/* Optional Badge only when explicitly non-mandatory */}
              {!isMandatory && (
                <span className="inline-flex items-center px-1.5 sm:px-2 py-0.5 rounded text-[10px] font-semibold bg-neutral-500/10 text-neutral-600 dark:text-neutral-400 border border-neutral-500/20">
                  Optional
                </span>
              )}
            </>
          )}
        </div>
      </div>

      {/* Body Content */}
      <div>{children}</div>
    </div>
  );
}
