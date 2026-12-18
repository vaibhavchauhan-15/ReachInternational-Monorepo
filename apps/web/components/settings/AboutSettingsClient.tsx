"use client";

import React from "react";
import {
  AnimatedBuilding2,
  AnimatedCpu,
  AnimatedFileLock,
  AnimatedFileText,
  AnimatedGlobeLock,
  AnimatedHeadphones,
  AnimatedSparkles,
} from "@/components/ui/animated-icons";
import { SettingsShell } from "./SettingsShell";
import { SettingsSectionHeader } from "./SettingsSectionHeader";
import { SettingsNavCard } from "./SettingsNavCard";
import { getAppVersion } from "@/lib/env/client";

export interface AboutSettingsClientProps {
  appVersion?: string;
}

/**
 * Categorized About App Hub matching Native Mobile (apps/mobile/app/(app)/settings/about/index.tsx):
 * APPLICATION & RELEASE, GOVERNANCE & COMPLIANCE, and SUPPORT & OPERATIONS.
 */
export function AboutSettingsClient({ appVersion }: AboutSettingsClientProps) {
  const version = appVersion || getAppVersion();

  return (
    <SettingsShell
      title="About App"
      breadcrumbs={[
        { label: "Settings", href: "/settings" },
        { label: "About App" },
      ]}
    >
      <section aria-labelledby="about-release-heading">
        <SettingsSectionHeader
          headingId="about-release-heading"
          title="Application & Release"
        />
        <div className="flex flex-col gap-3">
          <SettingsNavCard
            href="/settings/aboutapp/whats-new"
            icon={AnimatedSparkles}
            tone="violet"
            title="What's New"
            subtitle="Latest web updates and releases"
            valueText={`v${version}`}
            testId="about-whats-new"
          />

          <SettingsNavCard
            href="/settings/aboutapp/app-info"
            icon={AnimatedCpu}
            tone="info"
            title="App Info"
            subtitle="Web version, stack & runtime specs"
            testId="about-app-info"
          />

          <SettingsNavCard
            href="/settings/aboutapp/about-us"
            icon={AnimatedBuilding2}
            tone="primary"
            title="About Us"
            subtitle="Company profile, leadership & fleet"
            testId="about-us"
          />
        </div>
      </section>

      <section aria-labelledby="about-governance-heading">
        <SettingsSectionHeader
          headingId="about-governance-heading"
          title="Governance & Compliance"
        />
        <div className="flex flex-col gap-3">
          <SettingsNavCard
            href="/privacy"
            icon={AnimatedFileLock}
            tone="success"
            title="Privacy Policy"
            subtitle="Data protection and privacy terms"
            testId="about-privacy"
          />

          <SettingsNavCard
            href="/terms"
            icon={AnimatedFileText}
            tone="neutral"
            title="Terms of Service"
            subtitle="Platform usage terms and rules"
            testId="about-terms"
          />

          <SettingsNavCard
            href="/settings/aboutapp/cookies"
            icon={AnimatedGlobeLock}
            tone="warning"
            title="Cookies & Local Storage"
            subtitle="Analytics consent & local storage"
            testId="about-cookies"
          />
        </div>
      </section>

      <section aria-labelledby="about-support-heading">
        <SettingsSectionHeader
          headingId="about-support-heading"
          title="Support & Operations"
        />
        <SettingsNavCard
          href="/settings/aboutapp/support"
          icon={AnimatedHeadphones}
          tone="info"
          title="Support & Contact"
          subtitle="Rental, sales & technical support"
          testId="about-support"
        />
      </section>
    </SettingsShell>
  );
}
