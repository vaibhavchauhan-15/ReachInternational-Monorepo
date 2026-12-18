import React from "react";
import dynamic from "next/dynamic";
import { ArrowDown, Wrench, ShieldCheck } from "lucide-react";
import { Breadcrumb } from "@/components/ui/Breadcrumb";
import { servicesContent } from "@/lib/services/content";
import { Reveal } from "@/components/motion/Reveal";

const AboutHeroScroll = dynamic(
  () => import("@/components/marketing/about/AboutHeroScroll").then((m) => m.AboutHeroScroll)
);

export function ServicesHero() {
  const { hero } = servicesContent;

  return (
    <section
      id="services-hero"
      aria-labelledby="services-hero-title"
      className="relative w-full overflow-hidden border-b border-neutral-200/80 dark:border-neutral-800/80 bg-neutral-50 dark:bg-neutral-950 transition-colors"
    >
      <AboutHeroScroll>
        {/* Desktop Panoramic Background Layer (≥1024px) */}
        <div className="hero-bg-image absolute inset-0 z-0 hidden lg:block pointer-events-none select-none">
          <picture className="absolute inset-0 w-full h-full">
            <source media="(min-width: 1024px)" srcSet={hero.desktopImage} />
            <img
              src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'%3E%3C/svg%3E"
              alt={hero.desktopAlt}
              className="w-full h-full object-cover object-[78%_center]"
              loading="lazy"
            />
          </picture>

          {/* Desktop Light theme scrim */}
          <div
            className="absolute inset-0 pointer-events-none transition-opacity duration-300 dark:opacity-0"
            style={{
              background:
                "linear-gradient(90deg, rgba(250, 250, 250, 0.98) 0%, rgba(250, 250, 250, 0.93) 38%, rgba(250, 250, 250, 0.68) 60%, rgba(250, 250, 250, 0.22) 80%, transparent 100%)",
            }}
            aria-hidden="true"
          />

          {/* Desktop Dark theme scrim */}
          <div
            className="absolute inset-0 pointer-events-none opacity-0 dark:opacity-100 transition-opacity duration-300"
            style={{
              background:
                "linear-gradient(90deg, rgba(10, 10, 10, 0.98) 0%, rgba(10, 10, 10, 0.93) 38%, rgba(10, 10, 10, 0.68) 60%, rgba(10, 10, 10, 0.22) 80%, transparent 100%)",
            }}
            aria-hidden="true"
          />
        </div>

        <div className="hero-text-content max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10 pt-4 pb-12 sm:pb-16 lg:py-24 min-h-[calc(100svh-72px)] flex flex-col justify-between">
          <div>
            {/* Breadcrumb Navigation */}
            <Breadcrumb items={[{ label: "Services" }]} homeHref="/" className="mb-4" />

            <Reveal>
              {/* Headline with CSS Line-Mask Reveal */}
              <h1
                id="services-hero-title"
                className="text-[clamp(2.15rem,4.2vw+1rem,4.35rem)] font-bold tracking-tight text-neutral-900 dark:text-white max-w-3xl leading-[1.08] text-balance"
              >
                <span className="line-mask block">
                  <span className="line-mask-inner" style={{ animationDelay: "0ms" }}>
                    {hero.headlineLine1}
                  </span>
                </span>
                <span className="line-mask block">
                  <span className="line-mask-inner" style={{ animationDelay: "80ms" }}>
                    {hero.headlineLine2}
                  </span>
                </span>
              </h1>

              {/* Sub-Statement */}
              <p className="mt-4 sm:mt-6 text-base sm:text-lg md:text-xl text-neutral-600 dark:text-neutral-300 max-w-2xl leading-relaxed">
                {hero.subStatement}
              </p>

              {/* Warranty Guarantee Highlight Pill */}
              <div className="mt-6 inline-flex items-start sm:items-center gap-2.5 px-4 py-2.5 rounded-2xl sm:rounded-full bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/80 text-emerald-900 dark:text-emerald-200 text-xs sm:text-sm font-medium max-w-2xl">
                <ShieldCheck className="size-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5 sm:mt-0" aria-hidden="true" />
                <span>
                  <strong>Under Warranty:</strong> Free on-site service &amp; engineer visit (spare parts cost excluded)
                </span>
              </div>

              {/* Action Bar */}
              <div className="mt-8 flex flex-wrap items-center gap-4">
                <a
                  href="#book-service"
                  className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-full text-sm font-semibold text-white bg-sky-700 hover:bg-sky-600 shadow-sm transition-all min-h-[44px] min-w-[180px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500"
                >
                  <Wrench className="size-4" aria-hidden="true" />
                  <span>Book Service Engineer</span>
                </a>
                <a
                  href="#warranty-coverage"
                  className="inline-flex items-center justify-center px-6 py-3 rounded-full text-sm font-semibold text-neutral-800 dark:text-neutral-200 bg-white dark:bg-neutral-900/80 border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-all min-h-[44px] min-w-[140px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500"
                >
                  Warranty Policy
                </a>
              </div>
            </Reveal>
          </div>

          {/* Mobile Art-Directed Image (<1024px) */}
          <div className="mt-8 block lg:hidden">
            <div className="relative w-full aspect-[4/5] sm:aspect-[16/9] rounded-xl overflow-hidden border border-neutral-200/80 dark:border-neutral-800/80 bg-neutral-100 dark:bg-neutral-900 shadow-sm">
              <picture className="absolute inset-0 w-full h-full">
                <source media="(max-width: 1023px)" srcSet={hero.mobileImage} />
                <img
                  src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'%3E%3C/svg%3E"
                  alt={hero.mobileAlt}
                  fetchPriority="high"
                  className="w-full h-full object-cover object-center"
                />
              </picture>
              <div
                className="absolute inset-0 bg-gradient-to-t from-black/50 via-transparent to-transparent pointer-events-none"
                aria-hidden="true"
              />
            </div>
          </div>

          {/* Scroll Cue */}
          <div className="pt-8 sm:pt-12 flex items-center gap-2 text-xs font-mono text-neutral-500 dark:text-neutral-400">
            <span className="size-2 rounded-full bg-sky-500 animate-ping inline-block" aria-hidden="true" />
            <span>Scroll to view service coverage &amp; book an engineer</span>
            <ArrowDown className="size-3.5 animate-bounce ml-1 text-sky-600 dark:text-sky-400" aria-hidden="true" />
          </div>
        </div>
      </AboutHeroScroll>
    </section>
  );
}
