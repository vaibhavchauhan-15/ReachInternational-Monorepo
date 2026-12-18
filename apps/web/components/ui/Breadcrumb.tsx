"use client";

import React from "react";
import Link from "next/link";
import { AnimatedChevronRight, AnimatedHome } from "./animated-icons";

export interface BreadcrumbItem {
  label: string;
  href?: string;
  icon?: React.ReactNode;
}

export interface BreadcrumbProps {
  items: BreadcrumbItem[];
  showHome?: boolean;
  homeHref?: string;
  homeLabel?: string;
  tone?: "default" | "inverse";
  className?: string;
}

export function Breadcrumb({
  items,
  showHome = true,
  homeHref = "/dashboard",
  homeLabel = "Home",
  tone = "default",
  className = "",
}: BreadcrumbProps) {
  if (!showHome && items.length === 0) {
    return null;
  }

  const textMutedClass =
    tone === "inverse" ? "text-white/80" : "text-[var(--color-mute)]";
  const linkHoverClass =
    tone === "inverse"
      ? "hover:text-white focus-visible:ring-white/80"
      : "hover:text-[var(--color-ink)] focus-visible:ring-[var(--color-link)]";
  const textCurrentClass =
    tone === "inverse" ? "text-white" : "text-[var(--color-ink)]";
  const chevronClass =
    tone === "inverse" ? "text-white/45" : "text-[var(--color-faint)]";

  return (
    <nav
      aria-label="Breadcrumb"
      className={`hidden md:flex items-center min-w-0 max-w-full ${className}`.trim()}
    >
      <ol
        className={`flex flex-wrap items-center gap-1.5 min-w-0 max-w-full text-xs leading-[1.35] ${textMutedClass}`}
      >
        {showHome && (
          <li className="inline-flex items-center gap-1.5 min-w-0 shrink-0">
            {items.length === 0 ? (
              <span
                aria-current="page"
                title={homeLabel}
                className={`inline-flex items-center gap-1 font-medium truncate max-w-[200px] md:max-w-[280px] lg:max-w-[400px] ${textCurrentClass}`}
              >
                <span aria-hidden="true" className="shrink-0 inline-flex items-center">
                  <AnimatedHome size={13} />
                </span>
                <span className="truncate">{homeLabel}</span>
              </span>
            ) : (
              <Link
                href={homeHref}
                aria-label={homeLabel}
                title={homeLabel}
                className={`inline-flex items-center gap-1 rounded-xs px-0.5 py-0.5 -mx-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 ${linkHoverClass}`}
              >
                <span aria-hidden="true" className="shrink-0 inline-flex items-center">
                  <AnimatedHome size={13} />
                </span>
                <span>{homeLabel}</span>
              </Link>
            )}
          </li>
        )}

        {items.map((item, idx) => {
          const isLast = idx === items.length - 1;

          return (
            <li
              key={`${idx}-${item.label}`}
              className="inline-flex items-center gap-1.5 min-w-0"
            >
              {(showHome || idx > 0) && (
                <span
                  aria-hidden="true"
                  className={`shrink-0 inline-flex items-center ${chevronClass}`}
                >
                  <AnimatedChevronRight size={12} />
                </span>
              )}

              {item.href && !isLast ? (
                <Link
                  href={item.href}
                  title={item.label}
                  className={`inline-flex items-center gap-1 min-w-0 max-w-[140px] md:max-w-[200px] lg:max-w-[260px] rounded-xs px-0.5 py-0.5 -mx-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 ${linkHoverClass}`}
                >
                  {item.icon ? (
                    <span aria-hidden="true" className="shrink-0 inline-flex items-center">
                      {item.icon}
                    </span>
                  ) : null}
                  <span className="truncate">{item.label}</span>
                </Link>
              ) : (
                <span
                  {...(isLast ? { "aria-current": "page" as const } : {})}
                  title={item.label}
                  className={`inline-flex items-center gap-1 min-w-0 max-w-[180px] md:max-w-[260px] lg:max-w-[400px] xl:max-w-[520px] truncate ${
                    isLast ? `font-medium ${textCurrentClass}` : textMutedClass
                  }`}
                >
                  {item.icon ? (
                    <span aria-hidden="true" className="shrink-0 inline-flex items-center">
                      {item.icon}
                    </span>
                  ) : null}
                  <span className="truncate">{item.label}</span>
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
