"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  Activity,
  ArrowRight,
  BarChart3,
  CalendarCheck2,
  Check,
  ClipboardCheck,
  Copy,
  ExternalLink,
  ShieldCheck,
  Smartphone,
  Truck,
  Wifi,
} from "lucide-react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
  useToast,
} from "@/components/ui";
import {
  trackAppDownloadPageView,
  trackAppPlayStoreClicked,
} from "@/lib/app-promotion/analytics";
import {
  ANDROID_APP_INFO,
  APP_PROMO_SCREENSHOTS,
  DOWNLOAD_APP_FAQS,
} from "@/lib/app-promotion/config";
import {
  createSafeStorageAdapter,
  markDownloadPageVisited,
} from "@/lib/app-promotion/frequency";
import { haptics } from "@/lib/haptics";

function GooglePlayMark({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path
        d="M3.61 1.814L13.793 12 3.61 22.186a1.73 1.73 0 0 1-.61-1.328V3.142c0-.517.226-.997.61-1.328Z"
        fill="#34A853"
      />
      <path
        d="M17.295 8.498L13.793 12l3.502 3.502 3.95-2.248c.79-.45.79-1.584 0-2.034l-3.95-2.722Z"
        fill="#FBBC04"
      />
      <path
        d="M17.295 15.502L13.793 12 3.61 22.186c.42.357 1.015.442 1.547.14l12.138-6.824Z"
        fill="#EA4335"
      />
      <path
        d="M3.61 1.814L13.793 12l3.502-3.502L5.157 1.674c-.532-.302-1.127-.217-1.547.14Z"
        fill="#4285F4"
      />
    </svg>
  );
}

const CAPABILITIES = [
  {
    icon: ClipboardCheck,
    title: "Daily Shift & Hour Logging",
    description:
      "Capture start and closing HMR readings, active shift transitions, idle logs, and breakdown reports straight from site.",
  },
  {
    icon: Truck,
    title: "Fleet & Machine Directory",
    description:
      "Inspect equipment models, serial numbers, cumulative meter hours, site allocations, and operator custody in seconds.",
  },
  {
    icon: BarChart3,
    title: "Operational Dashboard",
    description:
      "View role-tailored shift summaries, fleet utilization snapshots, and pending approvals without waiting for a desktop session.",
  },
  {
    icon: CalendarCheck2,
    title: "Attendance & Muster Tracking",
    description:
      "Review scheduled shifts, present/absent/half-day records, and monthly hour totals across operators and field supervisors.",
  },
  {
    icon: Wifi,
    title: "Field-Ready Connectivity",
    description:
      "Engineered for industrial sites and low-signal zones with resilient request queueing, fast pull-to-refresh, and instant sync.",
  },
  {
    icon: ShieldCheck,
    title: "Hardware-Backed Security",
    description:
      "Sign in with your Reach International account protected by Android Keystore credential storage and role-based access control.",
  },
] as const;

const INSTALL_STEPS = [
  {
    step: "01",
    title: "Open Google Play",
    description:
      "Tap Download on Google Play below to go straight to the official Reach Ops store listing verified under com.reachinternational.app.",
  },
  {
    step: "02",
    title: "Install on Android",
    description:
      "Tap Install in Google Play. Updates and integrity checks are managed automatically through the official Play Store.",
  },
  {
    step: "03",
    title: "Sign in with Reach credentials",
    description:
      "Log in with your existing Reach International email or phone account to access your assigned sites, machines, and logs.",
  },
] as const;

function resolveSafeContinueHref(): string {
  if (typeof window === "undefined") return "/";

  try {
    const referrer = document.referrer;
    if (referrer) {
      const refUrl = new URL(referrer);
      if (
        refUrl.origin === window.location.origin &&
        refUrl.pathname.startsWith("/") &&
        !refUrl.pathname.startsWith("//") &&
        refUrl.pathname !== ANDROID_APP_INFO.downloadPagePath
      ) {
        return refUrl.pathname;
      }
    }
  } catch {
    // Ignore malformed referrer
  }

  try {
    const sessionStore = createSafeStorageAdapter("session");
    const rawPaths = sessionStore.getItem("reach_app_promo_session_paths");
    if (rawPaths) {
      const parsed: unknown = JSON.parse(rawPaths);
      if (Array.isArray(parsed)) {
        const lastNonDownload = [...parsed]
          .reverse()
          .find(
            (p): p is string =>
              typeof p === "string" &&
              p.startsWith("/") &&
              !p.startsWith("//") &&
              p !== ANDROID_APP_INFO.downloadPagePath
          );
        if (lastNonDownload) return lastNonDownload;
      }
    }
  } catch {
    // Fallback to home
  }

  return "/";
}

const subscribeNoop = () => () => {};
const getServerContinueHref = () => "/";

export function DownloadAppLanding() {
  const { toast } = useToast();
  const [selectedScreenIndex, setSelectedScreenIndex] = useState(0);
  const [copiedLink, setCopiedLink] = useState(false);
  const continueHref = useSyncExternalStore(
    subscribeNoop,
    resolveSafeContinueHref,
    getServerContinueHref
  );
  const hasTrackedVisitRef = useRef(false);

  const activeScreen =
    APP_PROMO_SCREENSHOTS[selectedScreenIndex] ?? APP_PROMO_SCREENSHOTS[0];

  useEffect(() => {
    markDownloadPageVisited();

    if (!hasTrackedVisitRef.current) {
      hasTrackedVisitRef.current = true;
      trackAppDownloadPageView(ANDROID_APP_INFO.downloadPagePath);
    }
  }, []);

  const handlePlayStoreClick = (
    location: "hero" | "bottom_cta" | "install_guide"
  ) => {
    haptics.confirm();
    trackAppPlayStoreClicked(location);
  };

  const handleCopyPlayStoreLink = async () => {
    haptics.tap();
    trackAppPlayStoreClicked("copy_link");

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(ANDROID_APP_INFO.playStoreUrl);
        setCopiedLink(true);
        toast(
          "success",
          "Google Play link copied",
          ANDROID_APP_INFO.playStoreUrl
        );
        window.setTimeout(() => setCopiedLink(false), 2500);
        return;
      }
    } catch {
      // Fallback below
    }

    toast(
      "info",
      "Copy the official Google Play link",
      ANDROID_APP_INFO.playStoreUrl
    );
  };

  return (
    <div className="bg-[#fafafa] dark:bg-[#0a0a0a]">
      {/* Section 1: Hero & Interactive Phone Preview */}
      <section
        aria-labelledby="download-app-heading"
        className="relative overflow-hidden border-b border-border bg-background"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-72 bg-[radial-gradient(ellipse_at_top,rgba(2,132,199,0.08),transparent_65%)] dark:bg-[radial-gradient(ellipse_at_top,rgba(14,165,233,0.12),transparent_65%)]"
        />

        <div className="relative mx-auto max-w-7xl px-4 py-10 sm:px-6 sm:py-16 lg:px-8 lg:py-20">
          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-12">
            {/* Left Copy & CTAs */}
            <div className="lg:col-span-7">
              <div className="mb-6 flex flex-wrap items-center gap-3">
                <div className="rounded-2xl border border-border bg-elevated p-1 shadow-xs">
                  <Image
                    src={ANDROID_APP_INFO.iconPath}
                    alt={`${ANDROID_APP_INFO.name} official Android icon`}
                    width={52}
                    height={52}
                    priority
                    className="h-13 w-13 rounded-xl object-cover"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-50 px-2.5 py-0.5 text-xs font-medium text-[#0369a1] dark:bg-sky-950/60 dark:text-[#38bdf8]">
                      <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
                      Official Android App
                    </span>
                    <span className="inline-flex items-center rounded-full border border-border bg-muted/60 px-2.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground">
                      v{ANDROID_APP_INFO.version}
                    </span>
                  </div>
                  <span className="text-xs font-medium text-muted-foreground">
                    Published by {ANDROID_APP_INFO.organization} on Google Play
                  </span>
                </div>
              </div>

              <h1
                id="download-app-heading"
                className="text-3xl font-semibold tracking-tight text-foreground sm:text-5xl sm:leading-[1.08]"
              >
                Your fleet operations.{" "}
                <span className="text-[#0369a1] dark:text-[#38bdf8]">
                  Connected anywhere.
                </span>
              </h1>

              <p className="mt-4 max-w-2xl text-base leading-relaxed text-muted-foreground sm:text-lg">
                Stay connected with your machinery fleet, daily shift hour logs,
                site attendance, and operational teams with{" "}
                <span className="font-medium text-foreground">
                  {ANDROID_APP_INFO.name}
                </span>
                —the official Android application by Reach International.
              </p>

              {/* Primary CTA Row */}
              <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
                <a
                  href={ANDROID_APP_INFO.playStoreUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => handlePlayStoreClick("hero")}
                  data-testid="playstore-cta-hero"
                  className="inline-flex min-h-[48px] items-center justify-center gap-3 rounded-xl bg-[#171717] px-6 py-3 text-sm font-semibold text-white shadow-xs transition-all hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 dark:bg-[#ededed] dark:text-[#0a0a0a]"
                >
                  <GooglePlayMark className="h-5 w-5 shrink-0" />
                  <span>Download on Google Play</span>
                  <ExternalLink
                    className="h-4 w-4 shrink-0 opacity-75"
                    aria-hidden="true"
                  />
                </a>

                <Link
                  href={continueHref}
                  onClick={() => haptics.tap()}
                  data-testid="continue-web-cta-hero"
                  className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-border bg-elevated px-5 py-3 text-sm font-medium text-foreground transition-colors hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                >
                  <span>Continue using the web application</span>
                  <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                </Link>
              </div>

              {/* Package ID & Copy URL Utility Row */}
              <div className="mt-5 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                <button
                  type="button"
                  onClick={handleCopyPlayStoreLink}
                  data-testid="copy-playstore-link"
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium text-foreground transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {copiedLink ? (
                    <Check
                      className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400"
                      aria-hidden="true"
                    />
                  ) : (
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>
                    {copiedLink ? "Play Store link copied" : "Copy Play Store link"}
                  </span>
                </button>

                <div className="flex flex-wrap items-center gap-2">
                  <span>Package:</span>
                  <code className="rounded-md border border-border bg-muted/70 px-2 py-1 font-mono text-[11px] text-foreground">
                    {ANDROID_APP_INFO.packageId}
                  </code>
                </div>
              </div>

              <div className="mt-6 rounded-xl border border-border bg-card/60 p-4 text-xs leading-relaxed text-muted-foreground">
                <span className="font-semibold text-foreground">
                  Platform note:
                </span>{" "}
                Available exclusively for Android via the official Google Play
                Store. Reviewing this page from desktop or iOS? Copy the Play
                Store link above to share with your Android field device, or
                continue seamlessly on Reach Web.
              </div>
            </div>

            {/* Right Interactive App Screenshot Showcase */}
            <div className="lg:col-span-5">
              <div className="mx-auto max-w-[380px]">
                {/* Tab Switcher */}
                <div
                  role="tablist"
                  aria-label="Reach Ops mobile screen previews"
                  className="mb-4 flex flex-wrap justify-center gap-1.5"
                >
                  {APP_PROMO_SCREENSHOTS.map((screen, index) => {
                    const isSelected = index === selectedScreenIndex;
                    return (
                      <button
                        key={screen.id}
                        type="button"
                        role="tab"
                        aria-selected={isSelected}
                        data-testid={`screen-tab-${screen.id}`}
                        onClick={() => {
                          haptics.tap();
                          setSelectedScreenIndex(index);
                        }}
                        className={`min-h-[44px] shrink-0 rounded-lg border px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                          isSelected
                            ? "border-[#171717] bg-[#171717] text-white dark:border-[#ededed] dark:bg-[#ededed] dark:text-[#0a0a0a]"
                            : "border-border bg-card text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                        }`}
                      >
                        {screen.tabLabel}
                      </button>
                    );
                  })}
                </div>

                {/* Hardware Device Frame */}
                <div className="rounded-[2.1rem] border border-neutral-800 bg-[#171717] p-2.5 shadow-[0_20px_50px_rgba(0,0,0,0.16)] dark:border-neutral-700 dark:shadow-[0_24px_60px_rgba(0,0,0,0.55)]">
                  <div className="mx-auto mb-2 h-1.5 w-16 rounded-full bg-neutral-700" />
                  <div className="relative aspect-[9/20] w-full overflow-hidden rounded-[1.5rem] bg-[#0a0a0a]">
                    <Image
                      key={activeScreen.id}
                      src={activeScreen.src}
                      alt={`${activeScreen.title} screen in Reach Ops Android app`}
                      width={activeScreen.width}
                      height={activeScreen.height}
                      priority={selectedScreenIndex === 0}
                      className="h-full w-full object-cover object-top"
                    />
                  </div>
                </div>

                {/* Active Screen Caption */}
                <div className="mt-4 rounded-xl border border-border bg-card p-3.5 text-center">
                  <p className="text-xs font-semibold text-foreground">
                    {activeScreen.title}
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    {activeScreen.caption}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: Core Capabilities Grid */}
      <section
        aria-labelledby="capabilities-heading"
        className="mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8"
      >
        <div className="max-w-2xl">
          <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1 text-xs font-medium text-muted-foreground">
            <Activity className="h-3.5 w-3.5 text-[#0369a1] dark:text-[#38bdf8]" aria-hidden="true" />
            Built for field teams
          </div>
          <h2
            id="capabilities-heading"
            className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl"
          >
            Everything your site operations need in one Android app
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground sm:text-base">
            Every workflow matches the web platform—using your existing
            permissions, machines, clients, and shift logs in real time.
          </p>
        </div>

        <div className="mt-10 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {CAPABILITIES.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className="rounded-xl border border-border bg-card p-6 transition-colors hover:border-neutral-300 dark:hover:border-neutral-700"
              >
                <div className="mb-4 inline-flex h-10 w-10 items-center justify-center rounded-lg border border-border bg-muted/50 text-[#0369a1] dark:text-[#38bdf8]">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </div>
                <h3 className="text-base font-semibold tracking-tight text-foreground">
                  {item.title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                  {item.description}
                </p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Section 3: Installation Steps */}
      <section
        aria-labelledby="install-guide-heading"
        className="border-y border-border bg-background"
      >
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div className="max-w-xl">
              <h2
                id="install-guide-heading"
                className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl"
              >
                Up and running in three steps
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground sm:text-base">
                Official Google Play distribution ensures verified app signing
                and automatic updates.
              </p>
            </div>
            <a
              href={ANDROID_APP_INFO.playStoreUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => handlePlayStoreClick("install_guide")}
              className="inline-flex min-h-[44px] items-center gap-2 text-sm font-medium text-[#0369a1] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-[#38bdf8]"
            >
              <span>View Play Store listing</span>
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
            </a>
          </div>

          <div className="mt-8 grid grid-cols-1 gap-4 md:grid-cols-3">
            {INSTALL_STEPS.map((item) => (
              <div
                key={item.step}
                className="rounded-xl border border-border bg-card p-6"
              >
                <span className="font-mono text-xs font-semibold text-[#0369a1] dark:text-[#38bdf8]">
                  STEP {item.step}
                </span>
                <h3 className="mt-2 text-base font-semibold text-foreground">
                  {item.title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                  {item.description}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Section 4: FAQ */}
      <section
        aria-labelledby="download-faq-heading"
        className="mx-auto max-w-4xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8"
      >
        <div className="mb-8 text-center">
          <h2
            id="download-faq-heading"
            className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl"
          >
            Frequently asked questions
          </h2>
          <p className="mt-2 text-sm text-muted-foreground sm:text-base">
            Key details about Android availability, security, and web sync.
          </p>
        </div>

        <Accordion
          type="single"
          collapsible
          variant="card"
          indicator="plus"
          defaultValue="faq-0"
        >
          {DOWNLOAD_APP_FAQS.map((faq, idx) => (
            <AccordionItem key={faq.q} value={`faq-${idx}`}>
              <AccordionTrigger className="text-left text-sm sm:text-base">
                {faq.q}
              </AccordionTrigger>
              <AccordionContent className="text-sm leading-relaxed">
                {faq.a}
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </section>

      {/* Section 5: Bottom CTA */}
      <section className="border-t border-border bg-background">
        <div className="mx-auto max-w-5xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
          <div className="flex flex-col items-start justify-between gap-6 rounded-2xl border border-border bg-card p-6 sm:p-8 lg:flex-row lg:items-center">
            <div className="max-w-xl">
              <h2 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
                Ready for faster site reporting on Android?
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                Install {ANDROID_APP_INFO.name} from Google Play, or stay right
                here in the Reach web application.
              </p>
            </div>

            <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
              <a
                href={ANDROID_APP_INFO.playStoreUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => handlePlayStoreClick("bottom_cta")}
                data-testid="playstore-cta-bottom"
                className="inline-flex min-h-[48px] items-center justify-center gap-2.5 rounded-xl bg-[#171717] px-5 py-3 text-sm font-semibold text-white transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-[#ededed] dark:text-[#0a0a0a]"
              >
                <GooglePlayMark className="h-4 w-4 shrink-0" />
                <span>Download on Google Play</span>
                <ExternalLink className="h-4 w-4 shrink-0 opacity-75" aria-hidden="true" />
              </a>

              <Link
                href={continueHref}
                onClick={() => haptics.tap()}
                data-testid="continue-web-cta-bottom"
                className="inline-flex min-h-[48px] items-center justify-center rounded-xl border border-border bg-elevated px-5 py-3 text-sm font-medium text-foreground transition-colors hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Continue to Web App
              </Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
