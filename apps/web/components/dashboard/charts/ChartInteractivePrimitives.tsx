"use client";

import React from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import type { DashboardChartTone } from "@reachinternational/types";
import { haptics } from "@/lib/haptics";
import { CHART_TONE_BADGE_CLASS, CHART_TONE_DOT_CLASS } from "./chart-theme";

/**
 * Shared interactive class presets backed by globals.css compositor-only primitives
 * and mirrored on Native Mobile via `@reachinternational/design-tokens` (`INTERACTIVE_RADII`
 * & `INTERACTIVE_MOTION`).
 */
export const CHART_CONTROL_PILL_BASE_CLASS =
  "surface-interactive-pill inline-flex items-center justify-center rounded-full border border-[var(--color-hairline)] bg-[var(--color-canvas)] text-[var(--color-ink)] select-none cursor-pointer";

export const CHART_PILL_ROW_BASE_CLASS =
  "surface-interactive-pill-row w-full flex items-center justify-between gap-2 rounded-full border text-left select-none cursor-pointer";

export const CHART_MULTI_LINE_ROW_BASE_CLASS =
  "surface-interactive-row w-full flex flex-col justify-center rounded-[var(--radius-md)] border text-left select-none cursor-pointer";

export interface ChartMetricPillProps {
  label: string;
  value: string | number;
  tone?: DashboardChartTone;
  href?: string;
  onClick?: () => void;
  className?: string;
}

/**
 * Canonical KPI context pill used across all dashboard analytics cards.
 * Guarantees uniform full-pill corners, dot alignment, contrast tokens, and
 * consistent hover / pressed / click feedback whether interactive or informational.
 */
export const ChartMetricPill = React.memo(function ChartMetricPill({
  label,
  value,
  tone = "neutral",
  href,
  onClick,
  className = "",
}: ChartMetricPillProps) {
  const toneClass = CHART_TONE_BADGE_CLASS[tone];
  const dotClass = CHART_TONE_DOT_CLASS[tone];
  const isInteractive = Boolean(href || onClick);

  const inner = (
    <span
      data-testid="chart-metric-pill"
      className={`surface-metric-pill inline-flex items-center gap-1.5 min-h-[28px] sm:min-h-[26px] px-2.5 py-1 rounded-full border text-[11px] leading-none font-medium whitespace-nowrap select-none ${toneClass} ${
        isInteractive ? "cursor-pointer" : "cursor-default"
      } ${className}`}
    >
      <span aria-hidden="true" className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass}`} />
      <span className="font-medium opacity-90">{label}</span>
      <span className="font-mono font-bold tabular-nums">{value}</span>
    </span>
  );

  if (href) {
    return (
      <Link
        href={href}
        onClick={() => haptics.select()}
        className="surface-metric-pill-link inline-flex items-center rounded-full min-h-[32px] sm:min-h-[26px]"
      >
        {inner}
      </Link>
    );
  }

  if (onClick) {
    return (
      <button
        type="button"
        onClick={() => {
          haptics.select();
          onClick();
        }}
        className="surface-metric-pill-link inline-flex items-center rounded-full min-h-[32px] sm:min-h-[26px] cursor-pointer"
      >
        {inner}
      </button>
    );
  }

  return inner;
});

export interface ChartActionLinkProps {
  href: string;
  label: string;
  className?: string;
}

/**
 * Canonical circular drill-down link button shown in ChartCard headers.
 * Provides consistent full-pill corners, 44px mobile touch target, 32px desktop
 * sizing, touch-safe hover tint, tactile press compression, and diagonal arrow nudge.
 */
export const ChartActionLink = React.memo(function ChartActionLink({
  href,
  label,
  className = "",
}: ChartActionLinkProps) {
  return (
    <Link
      href={href}
      aria-label={label}
      data-testid="chart-action-link"
      onClick={() => haptics.tap()}
      className={`group ${CHART_CONTROL_PILL_BASE_CLASS} min-h-[44px] min-w-[44px] sm:min-h-[32px] sm:min-w-[32px] w-11 h-11 sm:w-8 sm:h-8 shrink-0 text-[var(--color-body)] hover:text-[var(--color-ink)] ${className}`}
    >
      <ArrowUpRight className="w-4 h-4 transition-transform duration-150 ease-[var(--ease-out-cubic)] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 motion-reduce:transform-none" />
    </Link>
  );
});
