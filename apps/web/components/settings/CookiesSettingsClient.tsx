"use client";

import React, { useState, useSyncExternalStore } from "react";
import {
  AnimatedBarChart3,
  AnimatedBellRing,
  AnimatedDatabase,
  AnimatedShieldCheck,
} from "@/components/ui/animated-icons";
import { Badge } from "@/components/ui/Badge";
import { useToast } from "@/components/ui/Toast";
import {
  SettingsCard,
  SettingsIconBadge,
  type SettingsIconComponent,
  type SettingsIconTone,
} from "./SettingsCard";
import { SettingsShell } from "./SettingsShell";
import { SettingsSectionHeader } from "./SettingsSectionHeader";
import { SettingsToggleCard } from "./SettingsToggleCard";
import { updateConsent } from "@/lib/analytics";
import { haptics } from "@/lib/haptics";

const CONSENT_KEY = "cookie-consent";
const CONSENT_CHANGE_EVENT = "reachinternational-cookie-consent-change";

function subscribeCookieConsent(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key === CONSENT_KEY || e.key === null) callback();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(CONSENT_CHANGE_EVENT, callback);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(CONSENT_CHANGE_EVENT, callback);
  };
}

function getCookieConsentSnapshot(): boolean {
  try {
    return window.localStorage.getItem(CONSENT_KEY) === "accepted";
  } catch {
    return false;
  }
}

function getCookieConsentServerSnapshot(): boolean {
  return false;
}

const ESSENTIAL_CATEGORIES: ReadonlyArray<{
  icon: SettingsIconComponent;
  tone: SettingsIconTone;
  title: string;
  badge: string;
  description: string;
}> = [
  {
    icon: AnimatedShieldCheck,
    tone: "success",
    title: "Authentication & Security Session",
    badge: "ESSENTIAL",
    description:
      "HTTP-only Supabase SSR cookies protecting your session and CSRF integrity.",
  },
  {
    icon: AnimatedDatabase,
    tone: "primary",
    title: "Interface & Accessibility Preferences",
    badge: "ESSENTIAL",
    description:
      "Local browser storage for theme mode, sidebar layout, font size, and haptics.",
  },
  {
    icon: AnimatedBellRing,
    tone: "info",
    title: "Push Delivery Registration",
    badge: "BROWSER",
    description:
      "VAPID push subscription tokens used when browser alerts are enabled.",
  },
];

/**
 * Interactive Cookie & Local Storage Governance page synced cleanly with CookieConsent.tsx.
 */
export function CookiesSettingsClient() {
  const { toast } = useToast();
  const storedConsent = useSyncExternalStore(
    subscribeCookieConsent,
    getCookieConsentSnapshot,
    getCookieConsentServerSnapshot
  );
  const [sessionOverride, setSessionOverride] = useState<boolean | null>(null);
  const analyticsEnabled = sessionOverride ?? storedConsent;

  const handleToggleAnalytics = (granted: boolean) => {
    // Immediate optimistic state update
    setSessionOverride(granted);

    try {
      window.localStorage.setItem(CONSENT_KEY, granted ? "accepted" : "rejected");
      window.dispatchEvent(new Event(CONSENT_CHANGE_EVENT));
      updateConsent(granted);
      setSessionOverride(null);
      haptics.success();
      toast(
        "success",
        granted ? "Analytics Cookies Enabled" : "Analytics Cookies Disabled",
        granted
          ? "Optional performance telemetry is enabled."
          : "Only strictly necessary security and preference storage remain active."
      );
    } catch {
      updateConsent(granted);
      toast(
        "info",
        "Preference Applied for Session",
        "Browser storage is restricted; analytics consent updated for this tab."
      );
    }
  };

  return (
    <SettingsShell
      title="Cookies & Local Storage"
      breadcrumbs={[
        { label: "Settings", href: "/settings" },
        { label: "About App", href: "/settings/aboutapp" },
        { label: "Cookies & Local Storage" },
      ]}
    >
      <section aria-labelledby="cookies-consent-heading">
        <SettingsSectionHeader
          headingId="cookies-consent-heading"
          title="Telemetry & Analytics Consent"
        />

        <SettingsToggleCard
          id="analytics-consent-toggle"
          testId="cookies-analytics-toggle"
          icon={AnimatedBarChart3}
          tone="info"
          highlighted={analyticsEnabled}
          title="Optional Usage Analytics"
          description="Monitor latency and errors without personal records"
          badge={
            analyticsEnabled ? (
              <Badge variant="active" dot>
                ACCEPTED
              </Badge>
            ) : (
              <Badge variant="inactive">ESSENTIAL ONLY</Badge>
            )
          }
          checked={analyticsEnabled}
          onChange={handleToggleAnalytics}
          switchAriaLabel="Toggle Optional Usage Analytics Cookies"
        />
      </section>

      <section aria-labelledby="cookies-essential-heading">
        <SettingsSectionHeader
          headingId="cookies-essential-heading"
          title="Essential Storage & Tokens"
        />

        <div className="flex flex-col gap-3">
          {ESSENTIAL_CATEGORIES.map((item) => (
            <SettingsCard
              key={item.title}
              hoverParent
              padding="row"
              className="flex items-start gap-3.5"
            >
              <SettingsIconBadge icon={item.icon} tone={item.tone} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <h3 className="text-[15px] font-medium text-[var(--color-ink)]">
                    {item.title}
                  </h3>
                  <Badge variant="neutral">{item.badge}</Badge>
                </div>
                <p className="text-[13px] text-[var(--color-mute)] leading-relaxed mt-1 text-pretty">
                  {item.description}
                </p>
              </div>
            </SettingsCard>
          ))}
        </div>
      </section>
    </SettingsShell>
  );
}
