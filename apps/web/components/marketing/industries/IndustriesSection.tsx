'use client';

import React from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { cn } from '@/lib/utils';
import { Reveal } from '@/components/motion/Reveal';
import { primaryIndustries, type PrimaryIndustry } from '@/lib/data/industries';
export { primaryIndustries, type PrimaryIndustry };

// ============================================================================
// Main Industries Section Component
// ============================================================================

export function IndustriesSection() {
  return (
    <section
      id="industries"
      className="w-full py-16 md:py-24 relative overflow-hidden bg-[var(--surface-base,#ffffff)] dark:bg-[#0a0a0a] transition-colors duration-300"
      style={{
        borderBottom: '1px solid var(--border-subtle, #ebebeb)',
      }}
    >
      {/* Background ambient lighting accents */}
      <div
        className="absolute top-0 left-1/2 -translate-x-1/2 w-[800px] h-[350px] bg-gradient-to-b from-[#0284c7]/8 via-[#0284c7]/3 to-transparent rounded-full blur-3xl pointer-events-none -z-10 dark:from-[#0284c7]/12 dark:via-transparent"
        aria-hidden="true"
      />

      <div className="max-w-wide mx-auto px-4 md:px-6 lg:px-8">
        {/* ── Section Header ────────────────────────────────────────────── */}
        <Reveal className="flex flex-col items-center text-center max-w-3xl mx-auto mb-10 md:mb-14">
          <p className="text-xs font-mono font-medium uppercase tracking-[0.14em] text-sky-700 dark:text-sky-400 mb-2.5">
            05 / Sector Specialization
          </p>
          <h2 className="text-3xl sm:text-4xl lg:text-[2.75rem] font-semibold tracking-[-0.03em] text-neutral-950 dark:text-neutral-50">
            Industries We Power Across India
          </h2>

          <p className="text-base sm:text-lg mt-3 md:mt-4 leading-relaxed text-neutral-600 dark:text-neutral-400 max-w-2xl">
            Aerial access platforms and material handling fleets tailored for sectoral safety and zero-downtime operations.
          </p>
        </Reveal>

        {/* ── Primary Hero Cards Grid ──────────────────────────────────── */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 lg:gap-7">
          {primaryIndustries.map((ind, idx) => (
            <Reveal
              key={ind.id}
              delay={(idx % 3) * 85}
              className="h-full"
            >
              <Link
                id={`industry-${ind.id}`}
                href={ind.href || '/equipment'}
                className={cn(
                  'group h-full scroll-mt-24 rounded-2xl md:rounded-3xl p-2 sm:p-2.5 flex flex-col justify-between transition-all duration-500',
                  'bg-white dark:bg-[#121212]',
                  'border border-neutral-200/90 dark:border-neutral-800/90',
                  'hover:border-sky-500/40 dark:hover:border-sky-400/40',
                  'shadow-[0_2px_8px_rgba(0,0,0,0.04)] dark:shadow-[0_4px_20px_rgba(0,0,0,0.4)]',
                  'hover:shadow-[0_12px_32px_-8px_rgba(2,132,199,0.14)] dark:hover:shadow-[0_12px_32px_-8px_rgba(0,0,0,0.8)]',
                  'hover:-translate-y-1.5 active:scale-[0.99] focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#0284c7]'
                )}
              >
                {/* Visual Stage (Image Container) */}
                <div className="relative aspect-[16/10] w-full rounded-xl md:rounded-2xl overflow-hidden bg-neutral-100 dark:bg-neutral-800 ring-1 ring-black/5 dark:ring-white/10">
                  <Image
                    src={ind.image}
                    alt={`${ind.label} industrial operations with Reach International access equipment`}
                    fill
                    sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                    priority={idx < 3}
                    className="object-cover transition-transform duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:scale-106 dark:brightness-[0.90] dark:contrast-[1.04] dark:group-hover:brightness-100"
                  />
                  <div className="absolute top-3 left-3 px-2.5 py-1 rounded-full text-[11px] font-mono font-medium bg-white/90 dark:bg-neutral-950/85 text-neutral-800 dark:text-neutral-200 border border-neutral-200/80 dark:border-neutral-700/80 backdrop-blur-xs shadow-2xs">
                    {ind.stats}
                  </div>
                </div>

                {/* Content Stage */}
                <div className="p-4 sm:p-5 flex flex-col justify-between flex-1">
                  <div>
                    <p className="text-[11px] font-mono font-medium uppercase tracking-[0.12em] text-sky-700 dark:text-sky-400 mb-1.5">
                      {ind.eyebrow}
                    </p>
                    <h3 className="text-xl font-semibold tracking-tight text-neutral-950 dark:text-white group-hover:text-sky-700 dark:group-hover:text-[#38bdf8] transition-colors duration-200">
                      {ind.label}
                    </h3>
                    <p className="text-sm text-neutral-600 dark:text-neutral-400 line-clamp-3 leading-relaxed mt-2">
                      {ind.desc}
                    </p>

                    {/* Equipment Match Chips */}
                    <div className="mt-4 flex flex-wrap gap-1.5">
                      {ind.equipment.map((eq) => (
                        <span
                          key={eq}
                          className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-neutral-100 dark:bg-neutral-800/80 text-neutral-700 dark:text-neutral-300 border border-neutral-200/70 dark:border-neutral-700/60"
                        >
                          {eq}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Bottom Action Row */}
                  <div className="pt-4 mt-5 border-t border-neutral-100 dark:border-neutral-800/90 flex items-center">
                    <div className="flex items-center gap-1.5 text-xs text-neutral-500 dark:text-neutral-400">
                      <span className="font-medium text-neutral-600 dark:text-neutral-400">Fleet:</span>
                      <span className="font-semibold text-neutral-700 dark:text-neutral-300">
                        {ind.brands.join(' • ')}
                      </span>
                    </div>
                  </div>
                </div>
              </Link>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

export default IndustriesSection;
