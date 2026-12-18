"use client";

import React from "react";
import Link from "next/link";
import { ArrowRight, Phone, Wrench } from "lucide-react";
import { servicesContent } from "@/lib/services/content";
import { Reveal } from "@/components/motion/Reveal";
import { trackEvent } from "@/lib/analytics";

export function ServiceCTA() {
  const { cta } = servicesContent;

  return (
    <section
      id="services-cta"
      aria-labelledby="services-cta-title"
      className="section-content-visibility pt-20 pb-28 md:py-32 bg-neutral-900 text-white relative overflow-hidden"
    >
      {/* Architectural Hairline Dot Grid Overlay */}
      <div
        aria-hidden="true"
        className="absolute inset-0 pointer-events-none opacity-[0.06]"
        style={{
          backgroundImage: "radial-gradient(rgba(255, 255, 255, 0.9) 1px, transparent 1px)",
          backgroundSize: "24px 24px",
        }}
      />

      {/* Ambient Glow Accent */}
      <div
        className="cta-glow-animate absolute top-0 right-1/4 w-[600px] h-[360px] rounded-full blur-3xl pointer-events-none"
        style={{ backgroundColor: "#0284c7" }}
        aria-hidden="true"
      />

      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 text-center relative z-10">
        <Reveal delay={0}>
          <span className="text-xs font-mono font-medium tracking-wider uppercase text-sky-400">
            {cta.eyebrow}
          </span>
          <h2
            id="services-cta-title"
            className="mt-3 text-3xl sm:text-4xl md:text-5xl lg:text-6xl font-bold tracking-tight text-white leading-[1.12] text-balance"
          >
            {cta.heading}
          </h2>
        </Reveal>

        <Reveal delay={80}>
          <p className="mt-5 text-base sm:text-lg md:text-xl text-neutral-300 max-w-2xl mx-auto leading-relaxed">
            {cta.subheading}
          </p>
        </Reveal>

        <Reveal delay={160}>
          <div className="mt-10 flex flex-wrap items-center justify-center gap-4">
            <a
              href="#book-service"
              onClick={() => trackEvent("services_cta_book", { location: "services_bottom_cta" })}
              className="inline-flex items-center justify-center gap-2 px-8 py-3.5 rounded-full text-sm font-semibold text-white bg-sky-600 hover:bg-sky-500 shadow-md hover:shadow-lg transition-all min-h-[48px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500"
            >
              <Wrench className="size-4" aria-hidden="true" />
              <span>Book Service Engineer</span>
            </a>
            <a
              href={`tel:${cta.phoneTel}`}
              onClick={() => trackEvent("services_cta_call", { location: "services_bottom_cta" })}
              className="inline-flex items-center justify-center gap-2 px-8 py-3.5 rounded-full text-sm font-semibold text-white border border-neutral-700 hover:bg-neutral-800 transition-all min-h-[48px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500"
            >
              <Phone className="size-4" aria-hidden="true" />
              <span>Call {cta.phoneDisplay}</span>
            </a>
          </div>
        </Reveal>

        <Reveal delay={240}>
          <div className="mt-8">
            <Link
              href="/equipment"
              className="text-xs sm:text-sm text-neutral-400 hover:text-white transition-colors underline-offset-4 hover:underline py-2 inline-flex items-center gap-1.5 min-h-[44px]"
            >
              <span>Explore Sold &amp; Rental Equipment Fleet</span>
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </Link>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
