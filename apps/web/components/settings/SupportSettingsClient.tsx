"use client";

import React, { useState } from "react";
import {
  AnimatedArrowUpRight,
  AnimatedBriefcase,
  AnimatedCheck,
  AnimatedCopy,
  AnimatedGlobe,
  AnimatedHeadphones,
  AnimatedMail,
  AnimatedPhone,
  AnimatedTruck,
} from "@/components/ui/animated-icons";
import {
  BRAND_EMAIL,
  BRAND_WEBSITE,
  BRAND_WEBSITE_DISPLAY,
} from "@reachinternational/utils";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import {
  SettingsCard,
  SettingsIconBadge,
  type SettingsIconComponent,
  type SettingsIconTone,
} from "./SettingsCard";
import { SettingsShell } from "./SettingsShell";
import { SettingsSectionHeader } from "./SettingsSectionHeader";
import { haptics } from "@/lib/haptics";

const SUPPORT_CHANNELS: ReadonlyArray<{
  id: string;
  icon: SettingsIconComponent;
  tone: SettingsIconTone;
  title: string;
  subtitle: string;
  phone: string;
  phoneDisplay: string;
  email: string;
}> = [
  {
    id: "rental",
    icon: AnimatedTruck,
    tone: "info",
    title: "Rental Desk",
    subtitle: "Machinery availability & dispatch",
    phone: "+918800040308",
    phoneDisplay: "+91 88000 40308",
    email: "rental@reachinternational.co.in",
  },
  {
    id: "sales",
    icon: AnimatedBriefcase,
    tone: "success",
    title: "Sales Desk",
    subtitle: "Long-term contracts & partnerships",
    phone: "+919867732204",
    phoneDisplay: "+91 98677 32204",
    email: "sale@reachinternational.co.in",
  },
];

/**
 * Direct Support Desks & Contact Channels matching Mobile (apps/mobile/app/(app)/settings/about/support.tsx).
 */
export function SupportSettingsClient() {
  const { toast } = useToast();
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopy = async (id: string, value: string, label: string) => {
    haptics.tap();
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      toast("success", "Copied to Clipboard", `${label}: ${value}`);
      setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
      }, 2000);
    } catch {
      toast("error", "Copy Unavailable", `Please copy manually: ${value}`);
    }
  };

  return (
    <SettingsShell
      title="Support & Contact"
      breadcrumbs={[
        { label: "Settings", href: "/settings" },
        { label: "About App", href: "/settings/aboutapp" },
        { label: "Support & Contact" },
      ]}
    >
      <section aria-labelledby="support-desks-heading">
        <SettingsSectionHeader
          headingId="support-desks-heading"
          title="Operations & Commercial Desks"
        />

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {SUPPORT_CHANNELS.map((desk) => {
            const copiedPhone = copiedId === `${desk.id}-phone`;
            const copiedEmail = copiedId === `${desk.id}-email`;
            return (
              <SettingsCard
                key={desk.id}
                hoverParent
                padding="row"
                className="flex flex-col gap-3"
              >
                <div className="flex items-start gap-3">
                  <SettingsIconBadge icon={desk.icon} tone={desk.tone} size="sm" />
                  <div className="min-w-0">
                    <h3 className="text-[15px] font-semibold text-[var(--color-ink)] leading-snug">
                      {desk.title}
                    </h3>
                    <p className="text-xs text-[var(--color-mute)] mt-0.5 leading-snug text-pretty">
                      {desk.subtitle}
                    </p>
                  </div>
                </div>

                <div className="flex flex-col gap-2 pt-2 border-t border-[var(--color-hairline)]">
                  <div className="flex items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-[var(--color-hairline)] bg-[var(--color-canvas)] px-3 py-1 min-h-[44px]">
                    <a
                      href={`tel:${desk.phone}`}
                      onClick={() => haptics.tap()}
                      className="interactive-parent inline-flex items-center gap-2 min-h-[36px] text-xs font-mono font-medium text-[var(--color-ink)] hover:text-sky-700 dark:hover:text-sky-400 truncate"
                    >
                      <AnimatedPhone size={14} className="text-sky-700 dark:text-sky-400 shrink-0" aria-hidden="true" />
                      <span>{desk.phoneDisplay}</span>
                    </a>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Copy ${desk.title} phone number`}
                      onClick={() =>
                        handleCopy(`${desk.id}-phone`, desk.phoneDisplay, `${desk.title} Phone`)
                      }
                      className="h-10 w-10 sm:h-8 sm:w-8 shrink-0"
                    >
                      {copiedPhone ? (
                        <AnimatedCheck size={14} className="text-emerald-500" aria-hidden="true" />
                      ) : (
                        <AnimatedCopy size={14} aria-hidden="true" />
                      )}
                    </Button>
                  </div>

                  <div className="flex items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-[var(--color-hairline)] bg-[var(--color-canvas)] px-3 py-1 min-h-[44px]">
                    <a
                      href={`mailto:${desk.email}`}
                      onClick={() => haptics.tap()}
                      className="interactive-parent inline-flex items-center gap-2 min-h-[36px] text-xs font-mono font-medium text-[var(--color-ink)] hover:text-sky-700 dark:hover:text-sky-400 truncate min-w-0"
                    >
                      <AnimatedMail size={14} className="text-sky-700 dark:text-sky-400 shrink-0" aria-hidden="true" />
                      <span className="truncate">{desk.email}</span>
                    </a>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Copy ${desk.title} email`}
                      onClick={() =>
                        handleCopy(`${desk.id}-email`, desk.email, `${desk.title} Email`)
                      }
                      className="h-10 w-10 sm:h-8 sm:w-8 shrink-0"
                    >
                      {copiedEmail ? (
                        <AnimatedCheck size={14} className="text-emerald-500" aria-hidden="true" />
                      ) : (
                        <AnimatedCopy size={14} aria-hidden="true" />
                      )}
                    </Button>
                  </div>
                </div>
              </SettingsCard>
            );
          })}
        </div>
      </section>

      <section aria-labelledby="support-platform-heading">
        <SettingsSectionHeader
          headingId="support-platform-heading"
          title="Technical Support & Official Web"
        />

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <SettingsCard
            hoverParent
            padding="row"
            className="flex items-center justify-between gap-3 min-h-[64px]"
          >
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <SettingsIconBadge icon={AnimatedHeadphones} tone="violet" size="sm" />
              <div className="min-w-0 flex-1">
                <span className="block text-[14px] font-medium text-[var(--color-ink)] leading-tight">
                  General & Technical Support
                </span>
                <a
                  href={`mailto:${BRAND_EMAIL}`}
                  onClick={() => haptics.tap()}
                  className="inline-flex items-center min-h-[28px] max-w-full text-xs font-mono font-medium text-sky-700 dark:text-sky-400 hover:underline truncate"
                >
                  {BRAND_EMAIL}
                </a>
              </div>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              aria-label="Copy general support email"
              icon={
                copiedId === "brand-email" ? (
                  <AnimatedCheck size={14} className="text-emerald-500" />
                ) : (
                  <AnimatedCopy size={14} />
                )
              }
              onClick={() =>
                handleCopy("brand-email", BRAND_EMAIL, "Support Email")
              }
              className="min-h-[44px] sm:min-h-[36px] px-3"
            >
              {copiedId === "brand-email" ? "Copied" : "Copy"}
            </Button>
          </SettingsCard>

          <SettingsCard
            hoverParent
            padding="row"
            className="flex items-center justify-between gap-3 min-h-[64px]"
          >
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <SettingsIconBadge icon={AnimatedGlobe} tone="neutral" size="sm" />
              <div className="min-w-0 flex-1">
                <span className="block text-[14px] font-medium text-[var(--color-ink)] leading-tight">
                  Official Website
                </span>
                <a
                  href={BRAND_WEBSITE}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => haptics.tap()}
                  className="interactive-parent inline-flex items-center gap-1.5 min-h-[28px] max-w-full text-xs font-mono font-medium text-sky-700 dark:text-sky-400 hover:underline truncate"
                >
                  <span className="truncate">{BRAND_WEBSITE_DISPLAY}</span>
                  <AnimatedArrowUpRight size={12} className="shrink-0" aria-hidden="true" />
                </a>
              </div>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              aria-label="Copy official website URL"
              icon={
                copiedId === "brand-web" ? (
                  <AnimatedCheck size={14} className="text-emerald-500" />
                ) : (
                  <AnimatedCopy size={14} />
                )
              }
              onClick={() =>
                handleCopy("brand-web", BRAND_WEBSITE, "Website URL")
              }
              className="min-h-[44px] sm:min-h-[36px] px-3"
            >
              {copiedId === "brand-web" ? "Copied" : "Copy"}
            </Button>
          </SettingsCard>
        </div>
      </section>
    </SettingsShell>
  );
}
