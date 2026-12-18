"use client";

import React, { useState } from "react";
import { AnimatedSparkles } from "@/components/ui/animated-icons";
import { Badge, type BadgeProps } from "@/components/ui/Badge";
import { SettingsCard } from "./SettingsCard";
import { SettingsShell } from "./SettingsShell";
import { getAppVersion } from "@/lib/env/client";
import {
  RELEASE_NOTES_HISTORY,
  type ReleaseCategory,
} from "@/lib/settings/release-notes";
import { haptics } from "@/lib/haptics";
import { cn } from "@/lib/utils";

type FilterOption = "all" | ReleaseCategory;

const FILTER_TABS: Array<{ id: FilterOption; label: string }> = [
  { id: "all", label: "All" },
  { id: "feature", label: "Features" },
  { id: "improvement", label: "Improvements" },
  { id: "security", label: "Security" },
  { id: "fix", label: "Fixes" },
];

const CATEGORY_META: Record<
  ReleaseCategory,
  { label: string; variant: BadgeProps["variant"] }
> = {
  feature: { label: "NEW FEATURE", variant: "info" },
  improvement: { label: "IMPROVEMENT", variant: "success" },
  security: { label: "SECURITY", variant: "warning" },
  fix: { label: "BUG FIX", variant: "error" },
};

export interface WhatsNewSettingsClientProps {
  appVersion?: string;
}

/**
 * Web App Release Changelog timeline matching Native Mobile (apps/mobile/app/(app)/settings/about/whats-new.tsx).
 */
export function WhatsNewSettingsClient({ appVersion }: WhatsNewSettingsClientProps) {
  const [filter, setFilter] = useState<FilterOption>("all");
  const currentVersion = appVersion || getAppVersion();

  const filteredReleases = RELEASE_NOTES_HISTORY.map((entry) => ({
    ...entry,
    highlights:
      filter === "all"
        ? entry.highlights
        : entry.highlights.filter((h) => h.category === filter),
  })).filter((entry) => entry.highlights.length > 0);

  return (
    <SettingsShell
      title="What's New"
      breadcrumbs={[
        { label: "Settings", href: "/settings" },
        { label: "About App", href: "/settings/aboutapp" },
        { label: "What's New" },
      ]}
    >
      <div
        role="tablist"
        aria-label="Filter release highlights by category"
        className="flex items-center gap-2 overflow-x-auto pb-1 -mx-1 px-1"
      >
        {FILTER_TABS.map((tab) => {
          const active = filter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                haptics.select();
                setFilter(tab.id);
              }}
              className={cn(
                "inline-flex items-center justify-center rounded-[var(--radius-sm)] border px-3.5 min-h-[44px] sm:min-h-[38px] text-xs font-medium whitespace-nowrap transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-link)]",
                active
                  ? "bg-[var(--color-ink)] text-[var(--color-canvas)] border-[var(--color-ink)]"
                  : "bg-[var(--color-canvas-elevated)] text-[var(--color-mute)] border-[var(--color-hairline)] hover:text-[var(--color-ink)]"
              )}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <div className="flex flex-col gap-4">
        {filteredReleases.map((release, idx) => {
          const isLatest = idx === 0 && filter === "all";
          const isCurrent = release.version === currentVersion;
          return (
            <SettingsCard
              key={release.id}
              hoverParent
              highlighted={isLatest}
              padding="panel"
              className="flex flex-col gap-4"
            >
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-[var(--color-ink)]">
                      {isLatest && (
                        <AnimatedSparkles
                          size={14}
                          className="text-[var(--color-primary)]"
                          aria-hidden="true"
                        />
                      )}
                      v{release.version}
                    </span>
                    <span className="text-xs text-[var(--color-faint)]">•</span>
                    <span className="text-xs font-mono text-[var(--color-mute)]">
                      {release.date}
                    </span>
                  </div>
                  <h2 className="mt-1.5 text-base font-semibold text-[var(--color-ink)]">
                    {release.headline}
                  </h2>
                  <p className="mt-1 text-sm text-[var(--color-mute)] leading-relaxed text-pretty">
                    {release.summary}
                  </p>
                </div>

                {isLatest && (
                  <Badge variant="info" dot>
                    {isCurrent ? "CURRENT WEB BUILD" : "LATEST"}
                  </Badge>
                )}
              </div>

              <div className="flex flex-col gap-2.5 border-t border-[var(--color-hairline)] pt-3.5">
                {release.highlights.map((item) => {
                  const meta = CATEGORY_META[item.category];
                  return (
                    <div
                      key={item.title}
                      className="rounded-[var(--radius-sm)] bg-[var(--color-canvas)] border border-[var(--color-hairline)] p-3.5 flex flex-col gap-1.5"
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="text-sm font-medium text-[var(--color-ink)]">
                          {item.title}
                        </span>
                        <Badge variant={meta.variant}>{meta.label}</Badge>
                      </div>
                      <p className="text-xs text-[var(--color-mute)] leading-relaxed text-pretty">
                        {item.description}
                      </p>
                    </div>
                  );
                })}
              </div>
            </SettingsCard>
          );
        })}
      </div>
    </SettingsShell>
  );
}
