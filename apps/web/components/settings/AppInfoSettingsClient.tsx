"use client";

import React from "react";
import {
  AnimatedBell,
  AnimatedBuilding2,
  AnimatedGlobe,
  AnimatedLayers,
  AnimatedPackage,
  AnimatedShieldCheck,
} from "@/components/ui/animated-icons";
import {
  SettingsCard,
  SettingsIconBadge,
  type SettingsIconComponent,
  type SettingsIconTone,
} from "./SettingsCard";
import { SettingsShell } from "./SettingsShell";
import { SettingsSectionHeader } from "./SettingsSectionHeader";
import { getAppVersion } from "@/lib/env/client";

export interface AppInfoSettingsClientProps {
  appVersion?: string;
}

/**
 * Runtime & Architecture Spec Sheet matching Native Mobile (apps/mobile/app/(app)/settings/about/app-info.tsx).
 */
export function AppInfoSettingsClient({ appVersion }: AppInfoSettingsClientProps) {
  const version = appVersion || getAppVersion();

  const specs: Array<{
    icon: SettingsIconComponent;
    tone: SettingsIconTone;
    label: string;
    value: string;
    mono: boolean;
  }> = [
    {
      icon: AnimatedPackage,
      tone: "info",
      label: "Application Version",
      value: `v${version}`,
      mono: true,
    },
    {
      icon: AnimatedGlobe,
      tone: "primary",
      label: "Web Runtime",
      value: "Next.js 16 App Router + React 19",
      mono: false,
    },
    {
      icon: AnimatedLayers,
      tone: "violet",
      label: "Design System",
      value: "Vercel Geist System",
      mono: false,
    },
    {
      icon: AnimatedShieldCheck,
      tone: "success",
      label: "Identity & Security",
      value: "Supabase Auth SSR + PostgreSQL RLS",
      mono: false,
    },
    {
      icon: AnimatedBell,
      tone: "warning",
      label: "Alert Delivery",
      value: "Web Push VAPID + Realtime Channels",
      mono: false,
    },
    {
      icon: AnimatedBuilding2,
      tone: "neutral",
      label: "Organization",
      value: "Reach International",
      mono: false,
    },
  ];

  return (
    <SettingsShell
      title="App Info"
      breadcrumbs={[
        { label: "Settings", href: "/settings" },
        { label: "About App", href: "/settings/aboutapp" },
        { label: "App Info" },
      ]}
    >
      <section aria-labelledby="app-info-specs-heading">
        <SettingsSectionHeader
          headingId="app-info-specs-heading"
          title="Platform Specifications"
        />

        <SettingsCard
          padding="none"
          className="divide-y divide-[var(--color-hairline)] overflow-hidden"
        >
          {specs.map((row) => (
            <div
              key={row.label}
              data-hover-parent
              className="flex items-center justify-between gap-4 px-4 py-3.5 min-h-[56px] flex-wrap sm:flex-nowrap"
            >
              <div className="flex items-center gap-3 min-w-0">
                <SettingsIconBadge icon={row.icon} tone={row.tone} size="sm" />
                <span className="text-sm font-medium text-[var(--color-mute)]">
                  {row.label}
                </span>
              </div>
              <span
                className={`text-sm font-medium text-[var(--color-ink)] sm:text-right ${
                  row.mono ? "font-mono" : ""
                }`}
              >
                {row.value}
              </span>
            </div>
          ))}
        </SettingsCard>
      </section>
    </SettingsShell>
  );
}
