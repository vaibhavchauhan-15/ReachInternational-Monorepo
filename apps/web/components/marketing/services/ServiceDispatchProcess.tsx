import React from "react";
import { ClipboardCheck, ShieldCheck, MapPin, CheckCircle2 } from "lucide-react";
import { servicesContent, type ServiceDispatchStep } from "@/lib/services/content";
import { Reveal } from "@/components/motion/Reveal";

const iconMap: Record<ServiceDispatchStep["icon"], React.ElementType> = {
  ClipboardCheck,
  ShieldCheck,
  MapPin,
  CheckCircle2,
};

export function ServiceDispatchProcess() {
  const { process, supportedBrands } = servicesContent;

  return (
    <section
      id="dispatch-process"
      aria-labelledby="dispatch-process-title"
      className="section-content-visibility py-16 md:py-24 border-b border-neutral-200/80 dark:border-neutral-800/80 bg-neutral-50/50 dark:bg-neutral-950/40 transition-colors"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-16 items-start">
          {/* Left Column: Sticky Pitch on Desktop (≥1024px) */}
          <div className="lg:col-span-5 lg:sticky lg:top-28 h-fit">
            <Reveal delay={0}>
              <span className="text-xs font-mono font-medium tracking-wider uppercase text-sky-700 dark:text-sky-400">
                {process.eyebrow}
              </span>
              <h2
                id="dispatch-process-title"
                className="mt-2 text-2xl sm:text-3xl lg:text-4xl font-bold tracking-tight text-neutral-900 dark:text-white leading-[1.2]"
              >
                {process.heading}
              </h2>
              <p className="mt-4 text-base sm:text-lg text-neutral-600 dark:text-neutral-400 leading-relaxed">
                {process.subheading}
              </p>

              <div className="mt-8 p-6 rounded-xl border border-sky-200/60 dark:border-sky-800/50 bg-sky-50/50 dark:bg-sky-950/30">
                <p className="text-xs font-mono uppercase text-sky-800 dark:text-sky-300 font-semibold">
                  {process.slaHighlightTitle}
                </p>
                <p className="mt-1.5 text-sm text-neutral-700 dark:text-neutral-300 leading-relaxed">
                  {process.slaHighlightText}
                </p>
              </div>

              <div className="mt-6">
                <p className="text-xs font-mono uppercase tracking-wider text-neutral-500 dark:text-neutral-400 mb-2.5">
                  Supported OEM Machinery
                </p>
                <div className="flex flex-wrap gap-2">
                  {supportedBrands.map((brand) => (
                    <span
                      key={brand}
                      className="px-3 py-1 rounded-full text-xs font-semibold bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-neutral-800 dark:text-neutral-200"
                    >
                      {brand}
                    </span>
                  ))}
                </div>
              </div>
            </Reveal>
          </div>

          {/* Right Column: Staggered Dispatch Steps */}
          <div className="lg:col-span-7 space-y-6">
            {process.steps.map((item, idx) => {
              const IconComponent = iconMap[item.icon] || CheckCircle2;
              return (
                <Reveal key={item.step} delay={idx * 80}>
                  <div className="p-6 sm:p-8 rounded-2xl border border-neutral-200/80 dark:border-neutral-800/80 bg-white dark:bg-neutral-900/70 shadow-[0_1px_2px_rgba(0,0,0,0.04)] hover:border-neutral-300 dark:hover:border-neutral-700 transition-all flex items-start gap-5 sm:gap-6">
                    <div className="size-12 rounded-xl bg-sky-50 dark:bg-sky-950/70 border border-sky-200/80 dark:border-sky-800/80 flex items-center justify-center text-sky-700 dark:text-sky-400 shrink-0 mt-0.5">
                      <IconComponent className="size-6" aria-hidden="true" />
                    </div>
                    <div>
                      <span className="text-xs font-mono font-semibold uppercase tracking-wider text-sky-700 dark:text-sky-400">
                        {item.step}
                      </span>
                      <h3 className="mt-1 text-lg sm:text-xl font-bold text-neutral-900 dark:text-white">
                        {item.title}
                      </h3>
                      <p className="mt-2 text-sm sm:text-base text-neutral-600 dark:text-neutral-400 leading-relaxed">
                        {item.description}
                      </p>
                    </div>
                  </div>
                </Reveal>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
