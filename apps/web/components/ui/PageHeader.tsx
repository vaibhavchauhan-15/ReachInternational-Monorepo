"use client";

import { ReactNode } from "react";
import { Breadcrumb, type BreadcrumbItem } from "./Breadcrumb";
import { FadeIn } from "./Motion";

export type { BreadcrumbItem };

interface PageHeaderProps {
  title: string;
  description?: string;
  breadcrumbs?: BreadcrumbItem[];
  badge?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

export function PageHeader({
  title,
  description,
  breadcrumbs = [],
  badge,
  actions,
  className = "",
}: PageHeaderProps) {
  return (
    <FadeIn className={`hidden md:flex flex-col gap-2 mb-6 ${className}`}>
      {/* Breadcrumbs */}
      {breadcrumbs.length > 0 && (
        <Breadcrumb items={breadcrumbs} homeHref="/dashboard" />
      )}

      {/* Main Title Row — actions drop below the title until there is desktop room */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between lg:gap-4 w-full">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
          <h1 className="text-xl sm:text-2xl md:text-[32px] md:leading-[1.25] font-bold text-[var(--color-ink)] tracking-tight truncate leading-tight">{title}</h1>
          {badge}
        </div>

        {actions && <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0 lg:justify-end">{actions}</div>}
      </div>

      {description && <p className="body-md text-[var(--color-body)] max-w-3xl">{description}</p>}
    </FadeIn>
  );
}
