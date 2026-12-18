import React from "react";
import dynamic from "next/dynamic";
import { ShieldCheck, Wrench, CheckCircle2, Info } from "lucide-react";
import { servicesContent } from "@/lib/services/content";
import { Reveal } from "@/components/motion/Reveal";

const ScrubWords = dynamic(
  () => import("@/components/motion/ScrubWords").then((m) => m.ScrubWords)
);

export function WarrantyCoverage() {
  const { warranty } = servicesContent;

  return (
    <section
      id="warranty-coverage"
      aria-labelledby="warranty-coverage-title"
      className="scroll-mt-24 py-16 md:py-24 border-b border-neutral-200/80 dark:border-neutral-800/80 bg-neutral-50/50 dark:bg-neutral-950/40 transition-colors"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <Reveal>
          <div className="max-w-3xl mb-12 sm:mb-14">
            <span className="text-xs font-mono font-medium tracking-wider uppercase text-sky-700 dark:text-sky-400">
              {warranty.eyebrow}
            </span>
            <h2
              id="warranty-coverage-title"
              className="mt-2 text-2xl sm:text-3xl lg:text-4xl font-bold tracking-tight text-neutral-900 dark:text-white leading-[1.18]"
            >
              {warranty.heading}
            </h2>
            <p className="mt-5 text-xl sm:text-2xl font-semibold text-neutral-800 dark:text-neutral-100 leading-snug tracking-tight">
              <ScrubWords
                text={warranty.leadStatement}
                wordClassName="transition-colors duration-150"
              />
            </p>
            <p className="mt-4 text-base text-neutral-600 dark:text-neutral-400 leading-relaxed">
              {warranty.supportingCopy}
            </p>
          </div>
        </Reveal>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 sm:gap-8">
          {/* Card 1: Under Warranty */}
          <Reveal variant="scale" delay={0}>
            <div className="h-full p-7 sm:p-9 rounded-2xl border border-emerald-200/90 dark:border-emerald-900/60 bg-white dark:bg-neutral-900/70 shadow-[0_1px_2px_rgba(0,0,0,0.04)] hover:border-emerald-300 dark:hover:border-emerald-800 transition-all flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-3 flex-wrap mb-5">
                  <div className="size-12 rounded-xl bg-emerald-50 dark:bg-emerald-950/70 border border-emerald-200/80 dark:border-emerald-800/80 flex items-center justify-center text-emerald-700 dark:text-emerald-400">
                    <ShieldCheck className="size-6" aria-hidden="true" />
                  </div>
                  <span className="px-3 py-1 rounded-full text-[11px] font-mono font-semibold uppercase tracking-wider bg-emerald-50 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                    {warranty.underWarrantyCard.badge}
                  </span>
                </div>

                <h3 className="text-2xl font-bold text-neutral-900 dark:text-white tracking-tight">
                  {warranty.underWarrantyCard.title}
                </h3>
                <p className="mt-2 text-sm sm:text-base text-neutral-600 dark:text-neutral-400">
                  {warranty.underWarrantyCard.subtitle}
                </p>

                <p className="mt-6 mb-3 text-xs font-mono font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                  {warranty.underWarrantyCard.includedTitle}
                </p>
                <ul className="space-y-3">
                  {warranty.underWarrantyCard.included.map((item) => (
                    <li key={item} className="flex items-start gap-2.5">
                      <CheckCircle2
                        className="size-4.5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <span className="text-sm text-neutral-700 dark:text-neutral-200 leading-relaxed">
                        {item}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Spare Parts Exclusion Callout */}
              <div className="mt-7 p-4 sm:p-5 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/60">
                <div className="flex items-start gap-2.5">
                  <Info className="size-4.5 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <p className="text-xs font-mono font-semibold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                      {warranty.underWarrantyCard.excludedTitle}
                    </p>
                    <p className="mt-1 text-xs sm:text-sm text-amber-950 dark:text-amber-100 leading-relaxed">
                      {warranty.underWarrantyCard.excludedNote}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </Reveal>

          {/* Card 2: Out of Warranty & AMC */}
          <Reveal variant="scale" delay={90}>
            <div className="h-full p-7 sm:p-9 rounded-2xl border border-neutral-200/90 dark:border-neutral-800/90 bg-white dark:bg-neutral-900/70 shadow-[0_1px_2px_rgba(0,0,0,0.04)] hover:border-neutral-300 dark:hover:border-neutral-700 transition-all flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-3 flex-wrap mb-5">
                  <div className="size-12 rounded-xl bg-sky-50 dark:bg-sky-950/70 border border-sky-200/80 dark:border-sky-800/80 flex items-center justify-center text-sky-700 dark:text-sky-400">
                    <Wrench className="size-6" aria-hidden="true" />
                  </div>
                  <span className="px-3 py-1 rounded-full text-[11px] font-mono font-semibold uppercase tracking-wider bg-sky-50 dark:bg-sky-950/70 text-sky-800 dark:text-sky-300 border border-sky-200 dark:border-sky-800">
                    {warranty.outOfWarrantyCard.badge}
                  </span>
                </div>

                <h3 className="text-2xl font-bold text-neutral-900 dark:text-white tracking-tight">
                  {warranty.outOfWarrantyCard.title}
                </h3>
                <p className="mt-2 text-sm sm:text-base text-neutral-600 dark:text-neutral-400">
                  {warranty.outOfWarrantyCard.subtitle}
                </p>

                <p className="mt-6 mb-3 text-xs font-mono font-semibold uppercase tracking-wider text-sky-700 dark:text-sky-400">
                  {warranty.outOfWarrantyCard.includedTitle}
                </p>
                <ul className="space-y-3">
                  {warranty.outOfWarrantyCard.included.map((item) => (
                    <li key={item} className="flex items-start gap-2.5">
                      <CheckCircle2
                        className="size-4.5 text-sky-700 dark:text-sky-400 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <span className="text-sm text-neutral-700 dark:text-neutral-200 leading-relaxed">
                        {item}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-7 p-4 sm:p-5 rounded-xl bg-neutral-50 dark:bg-neutral-950/60 border border-neutral-200/80 dark:border-neutral-800/80">
                <p className="text-xs font-mono font-semibold uppercase tracking-wider text-neutral-600 dark:text-neutral-400">
                  {warranty.outOfWarrantyCard.noteTitle}
                </p>
                <p className="mt-1 text-xs sm:text-sm text-neutral-700 dark:text-neutral-300 leading-relaxed">
                  {warranty.outOfWarrantyCard.noteText}
                </p>
              </div>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
}
