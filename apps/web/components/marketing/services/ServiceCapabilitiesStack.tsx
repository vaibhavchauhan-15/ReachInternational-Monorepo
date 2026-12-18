"use client";

import React, { useEffect, useRef } from "react";
import { ArrowRight, ShieldCheck, Wrench, Zap, FileCheck2, Award } from "lucide-react";
import type { ServiceCapabilityItem } from "@/lib/services/content";
import { servicesContent } from "@/lib/services/content";
import { trackEvent } from "@/lib/analytics";

const iconMap: Record<ServiceCapabilityItem["icon"], React.ElementType> = {
  ShieldCheck,
  Wrench,
  Zap,
  FileCheck2,
  Award,
};

export function ServiceCapabilitiesStack() {
  const { capabilities } = servicesContent;
  const containerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return;
    }

    let mm: { revert: () => void } | null = null;

    Promise.all([import("gsap"), import("gsap/ScrollTrigger")]).then(
      ([{ gsap }, { ScrollTrigger }]) => {
        gsap.registerPlugin(ScrollTrigger);
        const matchMedia = gsap.matchMedia();
        mm = matchMedia;

        // Desktop (>=1024px): Sticky Stacking Cards with scale 0.94 + dim scrub
        matchMedia.add("(min-width: 1024px) and (prefers-reduced-motion: no-preference)", () => {
          const cards = container.querySelectorAll<HTMLElement>(".service-capability-card");

          cards.forEach((card, index) => {
            if (index < cards.length - 1) {
              const nextCard = cards[index + 1];

              gsap.to(card, {
                scale: 0.94,
                opacity: 0.75,
                ease: "none",
                scrollTrigger: {
                  trigger: nextCard,
                  start: "top 350px",
                  end: "top 150px",
                  scrub: 0.6,
                },
              });
            }
          });
        });

        // Mobile/Tablet (<1024px): Enter reveals
        matchMedia.add("(max-width: 1023px) and (prefers-reduced-motion: no-preference)", () => {
          const cards = container.querySelectorAll<HTMLElement>(".service-capability-card");
          cards.forEach((card) => {
            gsap.fromTo(
              card,
              { opacity: 0, y: 24 },
              {
                opacity: 1,
                y: 0,
                duration: 0.6,
                ease: "power2.out",
                scrollTrigger: {
                  trigger: card,
                  start: "top 85%",
                  once: true,
                },
              }
            );
          });
        });
      }
    );

    return () => {
      mm?.revert();
    };
  }, []);

  const handleBookCategory = (svc: ServiceCapabilityItem) => {
    trackEvent("service_capability_book_click", {
      service_slug: svc.slug,
      service_type: svc.serviceType,
    });
    window.dispatchEvent(
      new CustomEvent("reach:select-service-type", {
        detail: { serviceType: svc.serviceType },
      })
    );
    const el = document.getElementById("book-service");
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  return (
    <section
      ref={containerRef}
      id="service-capabilities"
      aria-labelledby="service-capabilities-title"
      className="py-16 md:py-24 border-b border-neutral-200/80 dark:border-neutral-800/80 bg-white dark:bg-neutral-950 transition-colors"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="max-w-3xl mb-12 sm:mb-16">
          <span className="text-xs font-mono font-medium tracking-wider uppercase text-sky-700 dark:text-sky-400">
            {capabilities.eyebrow}
          </span>
          <h2
            id="service-capabilities-title"
            className="mt-2 text-2xl sm:text-3xl lg:text-4xl font-bold tracking-tight text-neutral-900 dark:text-white"
          >
            {capabilities.heading}
          </h2>
          <p className="mt-3 text-base sm:text-lg text-neutral-600 dark:text-neutral-400">
            {capabilities.subheading}
          </p>
        </div>

        <div className="space-y-6 lg:space-y-8 relative">
          {capabilities.items.map((svc, idx) => {
            const IconComponent = iconMap[svc.icon] || Wrench;
            return (
              <div
                key={svc.slug}
                className="service-capability-card group relative p-6 sm:p-8 lg:p-10 rounded-2xl border border-neutral-200/80 dark:border-neutral-800/80 bg-white dark:bg-neutral-900 shadow-[0_4px_20px_-4px_rgba(0,0,0,0.06)] hover:border-neutral-300 dark:hover:border-neutral-700 transition-colors lg:sticky"
                style={{
                  top: `calc(100px + ${idx * 28}px)`,
                  transformOrigin: "top center",
                }}
              >
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
                  <div className="flex items-start sm:items-center gap-5 sm:gap-6">
                    <div className="size-14 rounded-xl bg-sky-50 dark:bg-sky-950/70 border border-sky-200/80 dark:border-sky-800/80 flex items-center justify-center text-sky-700 dark:text-sky-400 shrink-0">
                      <IconComponent className="size-7" aria-hidden="true" />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="text-xs font-mono font-bold text-sky-700 dark:text-sky-400">
                          0{idx + 1}
                        </span>
                        <h3 className="text-xl sm:text-2xl font-bold text-neutral-900 dark:text-white">
                          {svc.title}
                        </h3>
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-mono font-medium bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 border border-neutral-200 dark:border-neutral-700">
                          {svc.badge}
                        </span>
                      </div>
                      <p className="mt-2 text-sm sm:text-base text-neutral-600 dark:text-neutral-400 max-w-2xl leading-relaxed">
                        {svc.text}
                      </p>
                    </div>
                  </div>

                  <div className="shrink-0 pt-2 md:pt-0">
                    <button
                      type="button"
                      onClick={() => handleBookCategory(svc)}
                      className="inline-flex items-center gap-2 px-6 py-3 rounded-full text-sm font-semibold text-sky-700 dark:text-sky-400 bg-sky-50 dark:bg-sky-950/60 hover:bg-sky-100 dark:hover:bg-sky-900/60 border border-sky-200/60 dark:border-sky-800/60 transition-colors min-h-[44px] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500"
                    >
                      <span>Book this service</span>
                      <ArrowRight className="size-4 group-hover:translate-x-1 transition-transform" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
