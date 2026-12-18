"use client";

import React from "react";
import { Breadcrumb, type BreadcrumbItem } from "@/components/ui/Breadcrumb";
import { cn } from "@/lib/utils";

export type SettingsBreadcrumbItem = BreadcrumbItem;

export interface SettingsShellProps {
  title: string;
  subtitle?: string;
  breadcrumbs?: SettingsBreadcrumbItem[];
  headerAccessory?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

/**
 * Centered settings workspace container matching Native Mobile (maxWidth: 896 / max-w-4xl).
 * Displays desktop/tablet breadcrumbs (hidden on mobile where MobilePageHeader shows Back + Title)
 * and clean Geist typography rhythm across all /settings/* routes.
 */
export function SettingsShell({
  title,
  subtitle,
  breadcrumbs,
  headerAccessory,
  children,
  className,
}: SettingsShellProps) {
  const effectiveBreadcrumbs =
    breadcrumbs && breadcrumbs.length > 0 ? breadcrumbs : [{ label: title }];

  return (
    <div
      className={cn(
        "w-full max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 pt-4 sm:pt-6 pb-28 md:pb-12",
        className
      )}
    >
      <Breadcrumb
        items={effectiveBreadcrumbs}
        homeHref="/dashboard"
        className="mb-4"
      />

      <header className="mb-5 sm:mb-6 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl sm:text-[28px] font-semibold tracking-[-0.025em] text-[var(--color-ink)] leading-tight">
            {title}
          </h1>
          {subtitle && (
            <p className="mt-1.5 text-sm text-[var(--color-mute)] leading-relaxed max-w-2xl">
              {subtitle}
            </p>
          )}
        </div>
        {headerAccessory && (
          <div className="shrink-0 flex items-center gap-2 pt-0.5">{headerAccessory}</div>
        )}
      </header>

      <div className="flex flex-col gap-6">{children}</div>
    </div>
  );
}
