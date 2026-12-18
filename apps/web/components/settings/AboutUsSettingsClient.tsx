"use client";

import React from "react";
import Link from "next/link";
import {
  AnimatedArrowRight,
  AnimatedBanknote,
  AnimatedCheckCircle2,
  AnimatedCompass,
  AnimatedShield,
  AnimatedTruck,
  AnimatedUsers,
  AnimatedZap,
} from "@/components/ui/animated-icons";
import { BRAND_TAGLINE } from "@reachinternational/utils";
import { Badge } from "@/components/ui/Badge";
import {
  SettingsCard,
  SettingsIconBadge,
  type SettingsIconComponent,
  type SettingsIconTone,
} from "./SettingsCard";
import { SettingsShell } from "./SettingsShell";
import { SettingsSectionHeader } from "./SettingsSectionHeader";
import { haptics } from "@/lib/haptics";

const FLEET_PILLARS: ReadonlyArray<{
  icon: SettingsIconComponent;
  title: string;
  description: string;
  tone: SettingsIconTone;
}> = [
  {
    icon: AnimatedShield,
    title: "Safe",
    description:
      "Preventive maintenance checks and certified operators on every site.",
    tone: "success",
  },
  {
    icon: AnimatedZap,
    title: "Quick",
    description:
      "Rapid fleet mobilization, standby coverage, and live shift telemetry.",
    tone: "info",
  },
  {
    icon: AnimatedBanknote,
    title: "Cost-Effective",
    description:
      "Predictable contract billing and accurate machine hour reporting.",
    tone: "warning",
  },
];

const LEADERSHIP_TEAM = [
  {
    name: "Mr. Vishal",
    role: "Director & Fleet Operations",
    bio: "Oversees multi-state fleet readiness, preventive upkeep standards, and infrastructure project execution.",
  },
  {
    name: "Mr. Dhruv Sharma",
    role: "Director & Enterprise Growth",
    bio: "Drives strategic client partnerships, digital workforce governance, and Pan-India machinery deployment.",
  },
] as const;

const FLEET_SOLUTIONS = [
  "Hydraulic Excavators",
  "Motor Graders",
  "Soil Compactors",
  "Tandem Rollers",
  "Crawler Cranes",
  "Transit Mixers & Dumpers",
] as const;

/**
 * Company Heritage, Leadership & Fleet Solutions matching Mobile (apps/mobile/app/(app)/settings/about/about-us.tsx).
 */
export function AboutUsSettingsClient() {
  return (
    <SettingsShell
      title="About Us"
      subtitle="Reach International delivers reliable heavy earthmoving machinery and trained operational teams across India."
      breadcrumbs={[
        { label: "Settings", href: "/settings" },
        { label: "About App", href: "/settings/aboutapp" },
        { label: "About Us" },
      ]}
    >
      <SettingsCard padding="panel" className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-sky-700 dark:text-sky-400">
            {BRAND_TAGLINE}
          </span>
          <Badge variant="info">HEAVY FLEET OPERATIONS</Badge>
        </div>
        <p className="text-sm text-[var(--color-body)] leading-relaxed text-pretty">
          Reach International partners with leading highway, metro rail, mining, and industrial contractors across India—providing dependable heavy equipment backed by real-time operational logging, attendance discipline, and responsive on-site maintenance.
        </p>
      </SettingsCard>

      <section aria-labelledby="about-us-pillars-heading">
        <SettingsSectionHeader
          headingId="about-us-pillars-heading"
          title="Operating Pillars"
        />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {FLEET_PILLARS.map((pillar) => (
            <SettingsCard
              key={pillar.title}
              hoverParent
              padding="row"
              className="flex flex-col gap-2.5"
            >
              <SettingsIconBadge icon={pillar.icon} tone={pillar.tone} size="sm" />
              <h3 className="text-[15px] font-semibold text-[var(--color-ink)]">
                {pillar.title}
              </h3>
              <p className="text-xs text-[var(--color-mute)] leading-relaxed text-pretty">
                {pillar.description}
              </p>
            </SettingsCard>
          ))}
        </div>
      </section>

      <section aria-labelledby="about-us-leadership-heading">
        <SettingsSectionHeader
          headingId="about-us-leadership-heading"
          title="Leadership"
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {LEADERSHIP_TEAM.map((leader) => (
            <SettingsCard
              key={leader.name}
              hoverParent
              padding="row"
              className="flex items-start gap-3.5"
            >
              <SettingsIconBadge icon={AnimatedUsers} tone="info" />
              <div className="min-w-0">
                <h3 className="text-[15px] font-semibold text-[var(--color-ink)]">
                  {leader.name}
                </h3>
                <p className="text-xs font-mono text-sky-700 dark:text-sky-400 mt-0.5">
                  {leader.role}
                </p>
                <p className="text-xs text-[var(--color-mute)] mt-1.5 leading-relaxed text-pretty">
                  {leader.bio}
                </p>
              </div>
            </SettingsCard>
          ))}
        </div>
      </section>

      <section aria-labelledby="about-us-vision-heading">
        <SettingsSectionHeader
          headingId="about-us-vision-heading"
          title="Vision & Mission"
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <SettingsCard hoverParent padding="row" className="flex flex-col gap-2">
            <div className="flex items-center gap-2 text-[var(--color-ink)] font-semibold text-sm">
              <AnimatedCompass size={16} className="text-[var(--color-primary)] shrink-0" aria-hidden="true" />
              <span>Our Vision</span>
            </div>
            <p className="text-xs text-[var(--color-mute)] leading-relaxed text-pretty">
              Set the benchmark for transparent, safe, and tech-enabled heavy machinery operations across India&apos;s critical infrastructure corridors.
            </p>
          </SettingsCard>
          <SettingsCard hoverParent padding="row" className="flex flex-col gap-2">
            <div className="flex items-center gap-2 text-[var(--color-ink)] font-semibold text-sm">
              <AnimatedCheckCircle2 size={16} className="text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
              <span>Our Mission</span>
            </div>
            <p className="text-xs text-[var(--color-mute)] leading-relaxed text-pretty">
              Eliminate unplanned downtime through proactive servicing, empowered operators, and real-time digital shift accountability.
            </p>
          </SettingsCard>
        </div>
      </section>

      <section aria-labelledby="about-us-fleet-heading">
        <SettingsSectionHeader
          headingId="about-us-fleet-heading"
          title="Core Fleet Solutions"
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {FLEET_SOLUTIONS.map((solution) => (
            <SettingsCard
              key={solution}
              hoverParent
              padding="none"
              className="flex items-center gap-2.5 px-3.5 py-3 text-sm font-medium text-[var(--color-ink)]"
            >
              <AnimatedTruck
                size={16}
                className="text-[var(--color-primary)] shrink-0"
                aria-hidden="true"
              />
              <span>{solution}</span>
            </SettingsCard>
          ))}
        </div>
      </section>

      <Link
        href="/settings/aboutapp/support"
        onClick={() => haptics.tap()}
        className="interactive-parent flex items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--color-primary)]/30 bg-sky-500/[0.06] hover:bg-sky-500/[0.11] px-4 py-3.5 min-h-[56px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-link)]"
      >
        <div>
          <span className="block text-sm font-semibold text-[var(--color-ink)]">
            Need Rental or Sales Assistance?
          </span>
          <span className="block text-xs text-[var(--color-mute)] mt-0.5 text-pretty">
            Connect directly with our Rental, Sales, or Technical Team
          </span>
        </div>
        <AnimatedArrowRight size={16} className="text-[var(--color-primary)] shrink-0" aria-hidden="true" />
      </Link>
    </SettingsShell>
  );
}
